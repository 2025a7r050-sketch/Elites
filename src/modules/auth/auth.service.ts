import crypto from 'node:crypto';
import { prisma } from '../../config/database';
import { env } from '../../config/env';
import { redis } from '../../config/redis';
import {
  ConflictError,
  ServiceUnavailableError,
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
import { sanitizePlainText } from '../../utils/sanitize';
import type {
  CompleteProfileInput,
  RequestOtpInput,
  VerifyOtpInput,
} from './auth.schema';
import { emailProvider } from './email.provider';
import { googleProvider, verifyGoogleIdToken } from './google.provider';

export { verifyGoogleIdToken };

export const SAFE_USER_SELECT = {
  id: true,
  email: true,
  emailVerified: true,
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

const otpChallengeKey = (email: string) => `otp:challenge:${email}`;
const otpCooldownKey = (email: string) => `otp:cooldown:${email}`;

function hashOtpCode(email: string, code: string): string {
  return crypto
    .createHmac('sha256', env.JWT_REFRESH_SECRET)
    .update(`${email}:${code}`)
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

type RefreshTokenWriter = Pick<typeof prisma, 'refreshToken'>;

async function issueSessionTokens(
  user: { id: string; username: string },
  dbClient: RefreshTokenWriter = prisma,
) {
  const refreshToken = generateOpaqueRefreshToken();
  const tokenHash = hashRefreshToken(refreshToken);
  const refreshExpiresAt = computeRefreshExpiry();

  await dbClient.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash,
      expiresAt: refreshExpiresAt,
    },
  });

  const accessToken = signAccessToken({
    id: user.id,
    username: user.username,
  });

  return {
    accessToken,
    refreshToken,
    refreshExpiresAt,
  };
}

function parseValidHttpsUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && parsed.hostname.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

function generateUniqueGoogleUsername(emailLocalPart: string): string {
  const cleaned = emailLocalPart
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '');

  const base =
    cleaned
      .slice(0, 25)
      .replace(/[._-]+$/g, '') || 'user';

  const suffix = crypto.randomBytes(3).toString('hex');
  return `${base}_${suffix}`;
}

function isUsernameUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const err = error as { code?: unknown; meta?: { target?: unknown } };
  if (err.code !== 'P2002') return false;
  const target = err.meta?.target;
  if (Array.isArray(target)) {
    return target.includes('username');
  }
  if (typeof target === 'string') {
    return target.includes('username');
  }
  return true;
}

export const authService = {
  async requestOtp(input: RequestOtpInput) {
    const { email } = input;
    const cooldownKey = otpCooldownKey(email);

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
      codeHash: hashOtpCode(email, code),
      attempts: 0,
      expiresAt,
    };

    const challengeKey = otpChallengeKey(email);
    await redis.set(
      challengeKey,
      JSON.stringify(challenge),
      'EX',
      env.OTP_TTL_SECONDS,
    );
    await redis.set(cooldownKey, '1', 'EX', env.OTP_COOLDOWN_SECONDS);

    try {
      await emailProvider.sendOtp(email, code, env.OTP_TTL_SECONDS);
    } catch (error) {
      await redis.del(challengeKey, cooldownKey).catch(() => undefined);
      throw error;
    }

    return {
      message: 'Verification code sent',
      expiresInSeconds: env.OTP_TTL_SECONDS,
      retryAfterSeconds: env.OTP_COOLDOWN_SECONDS,
      ...(env.EMAIL_PROVIDER === 'console' &&
      (env.NODE_ENV === 'development' || env.OTP_ECHO_IN_CONSOLE_MODE)
        ? { devOtp: code }
        : {}),
    };
  },

  async verifyOtp(input: VerifyOtpInput) {
    const { email, code } = input;
    const cKey = otpChallengeKey(email);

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

    const incomingHash = hashOtpCode(email, code);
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
    await redis.del(cKey, otpCooldownKey(email));

    const existingUser = await prisma.user.findUnique({
      where: { email },
      select: SAFE_USER_SELECT,
    });

    if (!existingUser) {
      const onboardingToken = signOnboardingToken(email);
      return {
        needsOnboarding: true as const,
        onboardingToken,
      };
    }

    const verifiedUser = existingUser.emailVerified
      ? existingUser
      : await prisma.user.update({
          where: { id: existingUser.id },
          data: { emailVerified: true },
          select: SAFE_USER_SELECT,
        });

    const tokens = await issueSessionTokens(verifiedUser);

    return {
      needsOnboarding: false as const,
      user: verifiedUser,
      ...tokens,
    };
  },

  async completeProfile(input: CompleteProfileInput) {
    const { email } = verifyOnboardingToken(input.onboardingToken);

    const existing = await prisma.user.findFirst({
      where: {
        OR: [{ email }, { username: input.username }],
      },
      select: { id: true, email: true, username: true },
    });

    if (existing) {
      if (existing.email === email) {
        throw new ConflictError('An account for this email address already exists');
      }
      throw new ConflictError('That username is already taken');
    }

    const result = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email,
          emailVerified: true,
          username: input.username,
          displayName: input.displayName,
          avatarUrl: input.avatarUrl ?? null,
        },
        select: SAFE_USER_SELECT,
      });

      const tokens = await issueSessionTokens(created, tx);
      return { user: created, ...tokens };
    });

    return result;
  },

  async signInWithGoogle(idToken: string) {
    if (env.GOOGLE_CLIENT_IDS.length === 0) {
      throw new ServiceUnavailableError('Google Sign-In is not configured on the server');
    }

    const payload = await googleProvider.verifyIdToken(idToken);

    if (!payload.sub || !payload.email) {
      throw new UnauthorizedError('Google ID token is missing required account claims');
    }
    if (payload.sub.length > 64) {
      throw new UnauthorizedError('Invalid Google subject identifier');
    }
    if (payload.email_verified !== true) {
      throw new UnauthorizedError('Google account email is not verified');
    }

    const email = payload.email.trim().toLowerCase();
    if (!email || email.length > 255 || !email.includes('@')) {
      throw new UnauthorizedError('Google account email is invalid');
    }

    const matches = await prisma.user.findMany({
      where: {
        OR: [{ googleSub: payload.sub }, { email }],
      },
      select: {
        ...SAFE_USER_SELECT,
        googleSub: true,
      },
    });

    const existingByGoogleSub = matches.find((u) => u.googleSub === payload.sub);
    if (existingByGoogleSub) {
      const { googleSub: _googleSub, ...safeUser } = existingByGoogleSub;
      const tokens = await issueSessionTokens(safeUser);
      return {
        isNewUser: false as const,
        user: safeUser,
        ...tokens,
      };
    }

    const safePicture = parseValidHttpsUrl(payload.picture);
    const existingByEmail = matches[0];
    if (existingByEmail) {
      if (existingByEmail.googleSub && existingByEmail.googleSub !== payload.sub) {
        throw new ConflictError('Account is linked to a different Google identity');
      }

      const updatedUser = await prisma.user.update({
        where: { id: existingByEmail.id },
        data: {
          googleSub: payload.sub,
          emailVerified: true,
          ...(existingByEmail.avatarUrl === null && safePicture
            ? { avatarUrl: safePicture }
            : {}),
        },
        select: SAFE_USER_SELECT,
      });

      const tokens = await issueSessionTokens(updatedUser);
      return {
        isNewUser: false as const,
        user: updatedUser,
        ...tokens,
      };
    }

    const emailLocalPart = email.split('@')[0] ?? 'user';
    const sanitizedDisplayName = sanitizePlainText(payload.name ?? emailLocalPart);
    const fallbackDisplayName = sanitizePlainText(emailLocalPart);
    const displayName =
      (sanitizedDisplayName || fallbackDisplayName || 'Elites User').slice(0, 64).trim() ||
      'Elites User';

    const MAX_USERNAME_ATTEMPTS = 5;
    for (let attempt = 0; attempt < MAX_USERNAME_ATTEMPTS; attempt += 1) {
      const username = generateUniqueGoogleUsername(emailLocalPart);
      try {
        const result = await prisma.$transaction(async (tx) => {
          const created = await tx.user.create({
            data: {
              email,
              googleSub: payload.sub,
              emailVerified: true,
              username,
              displayName,
              avatarUrl: safePicture,
            },
            select: SAFE_USER_SELECT,
          });

          const tokens = await issueSessionTokens(created, tx);
          return {
            isNewUser: true as const,
            user: created,
            ...tokens,
          };
        });

        return result;
      } catch (error) {
        if (isUsernameUniqueViolation(error) && attempt < MAX_USERNAME_ATTEMPTS - 1) {
          continue;
        }
        throw error;
      }
    }

    throw new ConflictError('Could not allocate a unique username');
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
