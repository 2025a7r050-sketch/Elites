import { OAuth2Client, type TokenPayload } from 'google-auth-library';
import { env } from '../../config/env';
import { ServiceUnavailableError, UnauthorizedError } from '../../utils/errors';
import { logger } from '../../utils/logger';

const googleOAuthClient = new OAuth2Client();

export async function verifyGoogleIdToken(idToken: string): Promise<TokenPayload> {
  if (env.GOOGLE_CLIENT_IDS.length === 0) {
    throw new ServiceUnavailableError('Google Sign-In is not configured on the server');
  }

  let ticket;
  try {
    ticket = await googleOAuthClient.verifyIdToken({
      idToken,
      audience: env.GOOGLE_CLIENT_IDS,
    });
  } catch (error) {
    logger.warn(
      { errorMessage: error instanceof Error ? error.message : String(error) },
      'Google ID token verification failed',
    );
    throw new UnauthorizedError('Invalid or expired Google ID token');
  }

  const payload = ticket.getPayload();
  if (!payload) {
    throw new UnauthorizedError('Invalid Google ID token');
  }

  return payload;
}

export const googleProvider = {
  verifyIdToken: verifyGoogleIdToken,
};
