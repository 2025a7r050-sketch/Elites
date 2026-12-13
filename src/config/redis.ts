import Redis, { type RedisOptions } from 'ioredis';
import { env } from './env';
import { logger } from '../utils/logger';

export function createRedisClient(name: string, options: Partial<RedisOptions> = {}): Redis {
  const client = new Redis(env.REDIS_URL, {
    connectionName: `elites:${name}`,
    lazyConnect: true,
    maxRetriesPerRequest: 3,
    retryStrategy(times) {
      return Math.min(times * 100, 3000);
    },
    ...options,
  });

  client.on('connect', () => {
    logger.info({ redisClient: name }, 'Redis connected');
  });

  client.on('error', (err) => {
    logger.error({ err, redisClient: name }, 'Redis error');
  });

  return client;
}

export const redis = createRedisClient('main');

export async function connectRedis(): Promise<void> {
  if (redis.status === 'wait') {
    await redis.connect();
  }
}

export async function disconnectRedis(): Promise<void> {
  if (redis.status !== 'end') {
    await redis.quit().catch(() => {
      redis.disconnect();
    });
  }
}

export async function checkRedisHealth(): Promise<boolean> {
  try {
    const pong = await redis.ping();
    return pong === 'PONG';
  } catch (error) {
    logger.error({ err: error }, 'Redis health check failed');
    return false;
  }
}
