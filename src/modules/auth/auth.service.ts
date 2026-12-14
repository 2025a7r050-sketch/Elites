import crypto from 'node:crypto';
import { prisma } from '../../config/database';
import { env } from '../../config/env';
import { redis } from '../../config/redis';
import {
  ConflictError,
  TooManyRequestsError,
  UnauthorizedError,
} from '../../utils/errors';
import {
  generateOpaqueRefreshToken,
  hashRefreshToken,
  signAccessToken,
  signOnboardingToken,
  verifyOnboardingToken,
} from '../../utils/jwt';
import { logger } from '../../utils/logger';
import type {
  CompleteProfileInput,
  RequestOtpInput,
  VerifyOtpInput,
} from './auth.schema';
import { smsProvider } from './sms.provider';

export const SAFE_USER_SELECT = {
  id: true,
  phoneNumber: true,
  username: true,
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

interface StoredOtpChallenge {
  codeHash: string;
  attempts: number;
  expiresAt: number;
}

const otpChallengeKey = (phoneNumber: string) => `otp:challenge:${phoneNumber}`;
const otpCooldownKey = (phoneNumber: string) => `otp:cooldown:${phoneNumber}`;

function hashOtpCode(phoneNumber: string, code: string): string {
  return crypto
    .createHmac('sha256', env.JWT_REFRESH_SECRET)
    .update(`${phoneNumber}:${code}`)
    .digest('hex');
}

function timingSafeHexEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function computeRefreshExpiry(): Date {
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + env.JWT_REFRESH_EXPIRES_DAYS);
  return expiresAt;
}

export const authService = {
  async requestOtp(input: RequestOtpInput) {
    const { phoneNumber } = input;
    const cooldownKey = otpCooldownKey(phoneNumber);

    const existingCooldown = await redis.get(cooldownKey);
    if (existingCooldown) {
      throw new TooManyRequestsError(
        'Please wait before requesting another verification code',
        env.OTP_COOLDOWN_SECONDS,
      );
    }

    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = Date.now() + env.OTP_TTL_SECONDS * 1000;

    const challenge: StoredOtpChallenge = {
      codeHash: hashOtpCode(phoneNumber, code),
      attempts: 0,
      expiresAt,
    };

    await redis.set(
      otpChallengeKey(phoneNumber),
      JSON.stringify(challenge),
      'EX',
      env.OTP_TTL_SECONDS,
    );
    await redis.set(cooldownKey, '1', 'EX', env.OTP_COOLDOWN_SECONDS);

    await smsProvider.sendOtp(phoneNumber, code, env.OTP_TTL_SECONDS);

    return {
      message: 'Verification code sent',
      expiresInSeconds: env.OTP_TTL_SECONDS,
      retryAfterSeconds: env.OTP_COOLDOWN_SECONDS,
      ...(env.SMS_PROVIDER === 'console' &&
      (env.NODE_ENV === 'development' || env.OTP_ECHO_IN_CONSOLE_MODE)
        ? { devOtp: code }
        : {}),
    };
  },

  async verifyOtp(input: VerifyOtpInput) {
    const { phoneNumber, code } = input;
    const cKey = otpChallengeKey(phoneNumber);

    const rawChallenge = await redis.get(cKey);
    if (!rawChallenge) {
      throw new UnauthorizedError('Verification code expired or not requested');
    }

    let challenge: StoredOtpChallenge;
    try {
      challenge = JSON.parse(rawChallenge) as StoredOtpChallenge;
    } catch {
      await redis.del(cKey);
      throw new UnauthorizedError('Invalid verification session');
    }

    if (Date.now() >= challenge.expiresAt) {
      await redis.del(cKey);
      throw new UnauthorizedError('Verification code expired');
    }

    const incomingHash = hashOtpCode(phoneNumber, code);
    const isMatch = timingSafeHexEquals(incomingHash, challenge.codeHash);

    if (!isMatch) {
      const nextAttempts = challenge.attempts + 1;
      if (nextAttempts >= env.OTP_MAX_ATTEMPTS) {
        await redis.del(cKey);
        throw new UnauthorizedError(
          'Maximum verification attempts exceeded. Please request a new code.',
        );
      }

      const remainingTtlSeconds = Math.max(
        1,
        Math.ceil((challenge.expiresAt - Date.now()) / 1000),
      );
      await redis.set(
        cKey,
        JSON.stringify({
          ...challenge,
          attempts: nextAttempts,
        }),
        'EX',
        remainingTtlSeconds,
      );

      throw new UnauthorizedError('Invalid verification code');
    }

    // Consume OTP challenge & cooldown once verified
    await redis.del(cKey, otpCooldownKey(phoneNumber));

    const existingUser = await prisma.user.findUnique({
      where: { phoneNumber },
      select: SAFE_USER_SELECT,
    });

    if (!existingUser) {
      const onboardingToken = signOnboardingToken(phoneNumber);
      return {
        needsOnboarding: true as const,
        onboardingToken,
      };
    }

    const rawRefreshToken = generateOpaqueRefreshToken();
    const tokenHash = hashRefreshToken(rawRefreshToken);
    const refreshExpiresAt = computeRefreshExpiry();

    await prisma.refreshToken.create({
      data: {
        userId: existingUser.id,
        tokenHash,
        expiresAt: refreshExpiresAt,
      },
    });

    const accessToken = signAccessToken({
      id: existingUser.id,
      username: existingUser.username,
    });

    return {
      needsOnboarding: false as const,
      user: existingUser,
      accessToken,
      refreshToken: rawRefreshToken,
      refreshExpiresAt,
    };
  },

  async completeProfile(input: CompleteProfileInput) {
    const { phoneNumber } = verifyOnboardingToken(input.onboardingToken);

    const existing = await prisma.user.findFirst({
      where: {
        OR: [{ phoneNumber }, { username: input.username }],
      },
      select: { id: true, phoneNumber: true, username: true },
    });

    if (existing) {
      if (existing.phoneNumber === phoneNumber) {
        throw new ConflictError('An account for this phone number already exists');
      }
      throw new ConflictError('That username is already taken');
    }

    const rawRefreshToken = generateOpaqueRefreshToken();
    const tokenHash = hashRefreshToken(rawRefreshToken);
    const refreshExpiresAt = computeRefreshExpiry();

    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          phoneNumber,
          username: input.username,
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
