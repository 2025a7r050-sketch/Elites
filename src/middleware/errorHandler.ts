import { Prisma } from '@prisma/client';
import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { env } from '../config/env';
import { AppError, NotFoundError, TooManyRequestsError } from '../utils/errors';
import { logger } from '../utils/logger';

export function notFoundHandler(req: Request, _res: Response, _next: NextFunction): void {
  throw new NotFoundError(`Route ${req.method} ${req.path} not found`);
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const requestId = req.requestId;

  if (err instanceof TooManyRequestsError) {
    res.setHeader('Retry-After', String(err.retryAfterSeconds));
  }

  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      logger.error({ err, requestId, path: req.path, method: req.method }, err.message);
    } else {
      logger.warn(
        { code: err.code, statusCode: err.statusCode, requestId, path: req.path },
        err.message,
      );
    }

    res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
        ...(requestId ? { requestId } : {}),
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    const issues = err.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    logger.warn({ issues, requestId, path: req.path }, 'Zod validation error');
    res.status(400).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        details: issues,
        ...(requestId ? { requestId } : {}),
      },
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    logger.warn(
      { prismaCode: err.code, requestId, path: req.path },
      'Prisma known request error',
    );

    if (err.code === 'P2002') {
      res.status(409).json({
        success: false,
        error: {
          code: 'CONFLICT',
          message: 'A resource with the same unique identifier already exists',
          ...(requestId ? { requestId } : {}),
        },
      });
      return;
    }

    if (err.code === 'P2003') {
      res.status(400).json({
        success: false,
        error: {
          code: 'BAD_REQUEST',
          message: 'Referenced resource does not exist',
          ...(requestId ? { requestId } : {}),
        },
      });
      return;
    }

    if (err.code === 'P2025') {
      res.status(404).json({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Requested resource was not found',
          ...(requestId ? { requestId } : {}),
        },
      });
      return;
    }
  }

  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({
      success: false,
      error: {
        code: 'BAD_REQUEST',
        message: 'Malformed JSON request payload',
        ...(requestId ? { requestId } : {}),
      },
    });
    return;
  }

  logger.error({ err, requestId, path: req.path, method: req.method }, 'Unhandled error');

  const message =
    env.NODE_ENV === 'production'
      ? 'An internal server error occurred'
      : err instanceof Error
        ? err.message
        : 'An internal server error occurred';

  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message,
      ...(requestId ? { requestId } : {}),
    },
  });
}
