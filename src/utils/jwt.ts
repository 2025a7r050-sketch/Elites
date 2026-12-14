import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { UnauthorizedError } from './errors';

export interface AccessTokenPayload {
  sub: string;
  username: string;
  type: 'access';
  jti: string;
}

const JWT_ISSUER = 'elites-api';
const JWT_AUDIENCE = 'elites-client';
const ONBOARDING_AUDIENCE = 'elites-onboarding';

export function signOnboardingToken(phoneNumber: string): string {
  return jwt.sign(
    {
      sub: phoneNumber,
      type: 'onboarding',
    },
    env.JWT_ACCESS_SECRET,
    {
      expiresIn: '10m',
      jwtid: crypto.randomUUID(),
      issuer: JWT_ISSUER,
      audience: ONBOARDING_AUDIENCE,
    },
  );
}

export function verifyOnboardingToken(token: string): { phoneNumber: string } {
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      issuer: JWT_ISSUER,
      audience: ONBOARDING_AUDIENCE,
    });

    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      decoded.type !== 'onboarding' ||
      typeof decoded.sub !== 'string'
    ) {
      throw new UnauthorizedError('Invalid onboarding token');
    }

    return { phoneNumber: decoded.sub };
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      throw error;
    }
    if (error instanceof jwt.TokenExpiredError) {
      throw new UnauthorizedError('Onboarding session expired. Please verify OTP again.', 'TOKEN_EXPIRED');
    }
    throw new UnauthorizedError('Invalid onboarding token');
  }
}

export function signAccessToken(user: { id: string; username: string }): string {
  return jwt.sign(
    {
      sub: user.id,
      username: user.username,
      type: 'access',
    },
    env.JWT_ACCESS_SECRET,
    {
      expiresIn: env.JWT_ACCESS_EXPIRES_IN as jwt.SignOptions['expiresIn'],
      jwtid: crypto.randomUUID(),
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    },
  );
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });

    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      decoded.type !== 'access' ||
      typeof decoded.sub !== 'string' ||
      typeof decoded.username !== 'string' ||
      typeof decoded.jti !== 'string'
    ) {
      throw new UnauthorizedError('Invalid access token payload');
    }

    return {
      sub: decoded.sub,
      username: decoded.username,
      type: 'access',
      jti: decoded.jti,
    };
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      throw error;
    }
    if (error instanceof jwt.TokenExpiredError) {
      throw new UnauthorizedError('Access token expired', 'TOKEN_EXPIRED');
    }
    throw new UnauthorizedError('Invalid access token');
  }
}

export function generateOpaqueRefreshToken(): string {
  return crypto.randomBytes(48).toString('base64url');
}

export function hashRefreshToken(rawToken: string): string {
  return crypto.createHmac('sha256', env.JWT_REFRESH_SECRET).update(rawToken).digest('hex');
}
