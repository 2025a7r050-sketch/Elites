import type { NextFunction, Request, Response } from 'express';
import {
  RateLimiterMemory,
  RateLimiterRedis,
  RateLimiterRes,
  type RateLimiterAbstract,
} from 'rate-limiter-flexible';
import { redis } from '../config/redis';
import { TooManyRequestsError } from '../utils/errors';

interface CreateRateLimiterOptions {
  keyPrefix: string;
  points: number;
  durationSeconds: number;
  blockDurationSeconds?: number;
  keyExtractor?: (req: Request) => string;
}

export function createRedisRateLimiter(options: {
  keyPrefix: string;
  points: number;
  durationSeconds: number;
  blockDurationSeconds?: number;
}): RateLimiterAbstract {
  const insuranceLimiter = new RateLimiterMemory({
    keyPrefix: `${options.keyPrefix}:mem`,
    points: options.points,
    duration: options.durationSeconds,
    blockDuration: options.blockDurationSeconds ?? 0,
  });

  return new RateLimiterRedis({
    storeClient: redis,
    keyPrefix: options.keyPrefix,
    points: options.points,
    duration: options.durationSeconds,
    blockDuration: options.blockDurationSeconds ?? 0,
    insuranceLimiter,
  });
}

function isRateLimiterRes(err: unknown): err is RateLimiterRes {
  return (
    err instanceof RateLimiterRes ||
    (typeof err === 'object' &&
      err !== null &&
      'msBeforeNext' in err &&
      typeof (err as { msBeforeNext: unknown }).msBeforeNext === 'number')
  );
}

export function createRateLimitMiddleware(options: CreateRateLimiterOptions) {
  const limiter = createRedisRateLimiter(options);
  const extractKey =
    options.keyExtractor ?? ((req: Request) => req.user?.id ?? req.ip ?? 'unknown');

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const key = extractKey(req);

    try {
      const result = await limiter.consume(key, 1);
      res.setHeader('X-RateLimit-Limit', String(options.points));
      res.setHeader('X-RateLimit-Remaining', String(result.remainingPoints));
      res.setHeader(
        'X-RateLimit-Reset',
        String(Math.ceil((Date.now() + result.msBeforeNext) / 1000)),
      );
      next();
    } catch (error) {
      if (isRateLimiterRes(error)) {
        const retryAfterSeconds = Math.max(1, Math.ceil(error.msBeforeNext / 1000));
        res.setHeader('Retry-After', String(retryAfterSeconds));
        res.setHeader('X-RateLimit-Limit', String(options.points));
        res.setHeader('X-RateLimit-Remaining', '0');
        throw new TooManyRequestsError(
          'Rate limit exceeded. Please retry later.',
          retryAfterSeconds,
        );
      }
      next(error);
    }
  };
}

// Strict auth limiter: 10 requests / minute per IP
export const authRateLimiter = createRateLimitMiddleware({
  keyPrefix: 'rl:auth',
  points: 10,
  durationSeconds: 60,
  keyExtractor: (req) => req.ip ?? 'unknown',
});

// Moderate media presign limiter: 20 requests / minute per user
export const presignRateLimiter = createRateLimitMiddleware({
  keyPrefix: 'rl:presign',
  points: 20,
  durationSeconds: 60,
  keyExtractor: (req) => req.user?.id ?? req.ip ?? 'unknown',
});

// Baseline API limiter: 120 requests / minute per user/IP
export const apiRateLimiter = createRateLimitMiddleware({
  keyPrefix: 'rl:api',
  points: 120,
  durationSeconds: 60,
});

// Per-user / per-socket message throttling: 30 messages / 10 seconds
export const socketMessageLimiter = createRedisRateLimiter({
  keyPrefix: 'rl:ws:msg',
  points: 30,
  durationSeconds: 10,
});
