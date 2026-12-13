import argon2 from 'argon2';
import { prisma } from '../../config/database';
import { env } from '../../config/env';
import { ConflictError, UnauthorizedError } from '../../utils/errors';
import {
  generateOpaqueRefreshToken,
  hashRefreshToken,
  signAccessToken,
} from '../../utils/jwt';
import { logger } from '../../utils/logger';
import type { LoginInput, RegisterInput } from './auth.schema';

const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 1,
} as const satisfies argon2.HashOptions;

// Precomputed valid Argon2id hash used to equalize timing when a login account does not exist.
const DUMMY_ARGON2_HASH =
  '$argon2id$v=19$m=65536,t=3,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export const SAFE_USER_SELECT = {
  id: true,
  username: true,
  email: true,
  displayName: true,
  avatarUrl: true,
  isOnline: true,
  lastSeen: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const PUBLIC_USER_SELECT = {
  id: true,
  username: true,
  displayName: true,
  avatarUrl: true,
  isOnline: true,
  lastSeen: true,
} as const;

function computeRefreshExpiry(): Date {
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + env.JWT_REFRESH_EXPIRES_DAYS);
  return expiresAt;
}

export const authService = {
  async register(input: RegisterInput) {
    const existing = await prisma.user.findFirst({
      where: {
        OR: [{ email: input.email }, { username: input.username }],
      },
      select: { id: true },
    });

    if (existing) {
      throw new ConflictError('An account with that email or username already exists');
    }

    const passwordHash = await argon2.hash(input.password, ARGON2_OPTIONS);
    const rawRefreshToken = generateOpaqueRefreshToken();
    const tokenHash = hashRefreshToken(rawRefreshToken);
    const refreshExpiresAt = computeRefreshExpiry();

    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          username: input.username,
          email: input.email,
          passwordHash,
          displayName: input.displayName,
          avatarUrl: input.avatarUrl ?? null,
        },
        select: SAFE_USER_SELECT,
      });

      await tx.refreshToken.create({
        data: {
          userId: created.id,
          tokenHash,
          expiresAt: refreshExpiresAt,
        },
      });

      return created;
    });

    const accessToken = signAccessToken({ id: user.id, username: user.username });

    return {
      user,
      accessToken,
      refreshToken: rawRefreshToken,
      refreshExpiresAt,
    };
  },

  async login(input: LoginInput) {
    const loginIdentifier = (input.identifier ?? input.email ?? input.username)!.toLowerCase();

    const userRecord = await prisma.user.findFirst({
      where: {
        OR: [{ email: loginIdentifier }, { username: loginIdentifier }],
      },
      select: {
        ...SAFE_USER_SELECT,
        passwordHash: true,
      },
    });

    const hashToVerify = userRecord?.passwordHash ?? DUMMY_ARGON2_HASH;
    const isPasswordValid = await argon2.verify(hashToVerify, input.password).catch(() => false);

    if (!userRecord || !isPasswordValid) {
      throw new UnauthorizedError('Invalid credentials');
    }

    const rawRefreshToken = generateOpaqueRefreshToken();
    const tokenHash = hashRefreshToken(rawRefreshToken);
    const refreshExpiresAt = computeRefreshExpiry();

    await prisma.refreshToken.create({
      data: {
        userId: userRecord.id,
        tokenHash,
        expiresAt: refreshExpiresAt,
      },
    });

    const accessToken = signAccessToken({
      id: userRecord.id,
      username: userRecord.username,
    });

    const { passwordHash: _omitted, ...safeUser } = userRecord;

    return {
      user: safeUser,
      accessToken,
      refreshToken: rawRefreshToken,
      refreshExpiresAt,
    };
  },

  async refresh(rawRefreshToken: string | undefined) {
    if (!rawRefreshToken) {
      throw new UnauthorizedError('Missing refresh token');
    }

    const incomingHash = hashRefreshToken(rawRefreshToken);
    const existing = await prisma.refreshToken.findUnique({
      where: { tokenHash: incomingHash },
      include: {
        user: {
          select: SAFE_USER_SELECT,
        },
      },
    });

    if (!existing) {
      throw new UnauthorizedError('Invalid refresh token');
    }

    // Reuse of an already-rotated/revoked token indicates potential theft; revoke all sessions.
    if (existing.revokedAt !== null) {
      await prisma.refreshToken.updateMany({
        where: { userId: existing.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      logger.warn(
        { userId: existing.userId, tokenId: existing.id },
        'Refresh token reuse detected; revoked all active sessions for user',
      );
      throw new UnauthorizedError(
        'Refresh token reuse detected. All sessions have been revoked.',
        'TOKEN_REUSE_DETECTED',
      );
    }

    const now = new Date();
    if (existing.expiresAt <= now) {
      await prisma.refreshToken.updateMany({
        where: { id: existing.id, revokedAt: null },
        data: { revokedAt: now },
      });
      throw new UnauthorizedError('Refresh token expired', 'TOKEN_EXPIRED');
    }

    const newRawRefreshToken = generateOpaqueRefreshToken();
    const newTokenHash = hashRefreshToken(newRawRefreshToken);
    const refreshExpiresAt = computeRefreshExpiry();

    await prisma.$transaction(async (tx) => {
      const revoked = await tx.refreshToken.updateMany({
        where: {
          id: existing.id,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });

      if (revoked.count !== 1) {
        await tx.refreshToken.updateMany({
          where: { userId: existing.userId, revokedAt: null },
          data: { revokedAt: now },
        });
        throw new UnauthorizedError(
          'Refresh token reuse detected. All sessions have been revoked.',
          'TOKEN_REUSE_DETECTED',
        );
      }

      await tx.refreshToken.create({
        data: {
          userId: existing.userId,
          tokenHash: newTokenHash,
          expiresAt: refreshExpiresAt,
        },
      });
    });

    const accessToken = signAccessToken({
      id: existing.user.id,
      username: existing.user.username,
    });

    return {
      user: existing.user,
      accessToken,
      refreshToken: newRawRefreshToken,
      refreshExpiresAt,
    };
  },

  async logout(rawRefreshToken: string | undefined): Promise<void> {
    if (!rawRefreshToken) {
      return;
    }

    const tokenHash = hashRefreshToken(rawRefreshToken);
    await prisma.refreshToken.updateMany({
      where: {
        tokenHash,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  },
};
