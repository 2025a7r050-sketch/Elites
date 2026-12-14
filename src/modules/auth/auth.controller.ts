import type { CookieOptions, Request, Response } from 'express';
import { env } from '../../config/env';
import { getValidatedBody } from '../../middleware/validate';
import type {
  CompleteProfileInput,
  GoogleSignInInput,
  RequestOtpInput,
  VerifyOtpInput,
} from './auth.schema';
import { authService } from './auth.service';

export const REFRESH_COOKIE_NAME = 'elites_refresh_token';

function getRefreshCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAME_SITE,
    path: '/api/v1/auth',
    maxAge: env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000,
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };
}

function getClearCookieOptions(): CookieOptions {
  const { maxAge: _maxAge, ...base } = getRefreshCookieOptions();
  return base;
}

function readRefreshCookie(req: Request): string | undefined {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const raw = cookies?.[REFRESH_COOKIE_NAME];
  return typeof raw === 'string' && raw.length > 0 ? raw : undefined;
}

export const authController = {
  async requestOtp(req: Request, res: Response): Promise<void> {
    const input = getValidatedBody<RequestOtpInput>(req);
    const result = await authService.requestOtp(input);

    res.status(200).json({
      success: true,
      data: result,
    });
  },

  async verifyOtp(req: Request, res: Response): Promise<void> {
    const input = getValidatedBody<VerifyOtpInput>(req);
    const result = await authService.verifyOtp(input);

    if (result.needsOnboarding) {
      res.status(200).json({
        success: true,
        data: {
          needsOnboarding: true,
          onboardingToken: result.onboardingToken,
        },
      });
      return;
    }

    res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, getRefreshCookieOptions());
    res.status(200).json({
      success: true,
      data: {
        needsOnboarding: false,
        user: result.user,
        accessToken: result.accessToken,
      },
    });
  },

  async completeProfile(req: Request, res: Response): Promise<void> {
    const input = getValidatedBody<CompleteProfileInput>(req);
    const result = await authService.completeProfile(input);

    res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, getRefreshCookieOptions());
    res.status(201).json({
      success: true,
      data: {
        user: result.user,
        accessToken: result.accessToken,
      },
    });
  },

  async signInWithGoogle(req: Request, res: Response): Promise<void> {
    const { idToken } = getValidatedBody<GoogleSignInInput>(req);
    const result = await authService.signInWithGoogle(idToken);

    res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, getRefreshCookieOptions());
    res.status(result.isNewUser ? 201 : 200).json({
      success: true,
      data: {
        user: result.user,
        accessToken: result.accessToken,
      },
    });
  },

  async refresh(req: Request, res: Response): Promise<void> {
    const rawRefreshToken = readRefreshCookie(req);

    try {
      const result = await authService.refresh(rawRefreshToken);
      res.cookie(REFRESH_COOKIE_NAME, result.refreshToken, getRefreshCookieOptions());
      res.status(200).json({
        success: true,
        data: {
          user: result.user,
          accessToken: result.accessToken,
        },
      });
    } catch (error) {
      res.clearCookie(REFRESH_COOKIE_NAME, getClearCookieOptions());
      throw error;
    }
  },

  async logout(req: Request, res: Response): Promise<void> {
    const rawRefreshToken = readRefreshCookie(req);
    await authService.logout(rawRefreshToken);

    res.clearCookie(REFRESH_COOKIE_NAME, getClearCookieOptions());
    res.status(200).json({
      success: true,
      data: {
        message: 'Logged out successfully',
      },
    });
  },
};
