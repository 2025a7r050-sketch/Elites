import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../utils/errors';
import { verifyAccessToken } from '../utils/jwt';

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = req.header('authorization');
  if (!authHeader) {
    throw new UnauthorizedError('Missing Authorization header');
  }

  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0]?.toLowerCase() !== 'bearer' || !parts[1]) {
    throw new UnauthorizedError('Invalid Authorization header format');
  }

  const payload = verifyAccessToken(parts[1]);
  req.user = {
    id: payload.sub,
    username: payload.username,
  };

  next();
}
