import type { NextFunction, Request, Response } from 'express';
import { type ZodType } from 'zod';
import { ValidationError } from '../utils/errors';

export interface ValidationSchemas<
  TBody = unknown,
  TQuery = unknown,
  TParams = unknown,
> {
  body?: ZodType<TBody>;
  query?: ZodType<TQuery>;
  params?: ZodType<TParams>;
}

export function validate<TBody = unknown, TQuery = unknown, TParams = unknown>(
  schemas: ValidationSchemas<TBody, TQuery, TParams>,
) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const validated: { body?: TBody; query?: TQuery; params?: TParams } = {};
    const issues: Array<{ location: 'body' | 'query' | 'params'; path: string; message: string }> = [];

    if (schemas.params) {
      const result = schemas.params.safeParse(req.params);
      if (!result.success) {
        for (const issue of result.error.issues) {
          issues.push({
            location: 'params',
            path: issue.path.join('.'),
            message: issue.message,
          });
        }
      } else {
        validated.params = result.data;
      }
    }

    if (schemas.query) {
      const result = schemas.query.safeParse(req.query);
      if (!result.success) {
        for (const issue of result.error.issues) {
          issues.push({
            location: 'query',
            path: issue.path.join('.'),
            message: issue.message,
          });
        }
      } else {
        validated.query = result.data;
      }
    }

    if (schemas.body) {
      const result = schemas.body.safeParse(req.body);
      if (!result.success) {
        for (const issue of result.error.issues) {
          issues.push({
            location: 'body',
            path: issue.path.join('.'),
            message: issue.message,
          });
        }
      } else {
        validated.body = result.data;
        req.body = result.data;
      }
    }

    if (issues.length > 0) {
      throw new ValidationError('Request validation failed', issues);
    }

    req.validated = {
      ...req.validated,
      ...validated,
    };

    next();
  };
}

export function getValidatedBody<T>(req: Request): T {
  return (req.validated?.body ?? req.body) as T;
}

export function getValidatedQuery<T>(req: Request): T {
  return (req.validated?.query ?? req.query) as T;
}

export function getValidatedParams<T>(req: Request): T {
  return (req.validated?.params ?? req.params) as T;
}
