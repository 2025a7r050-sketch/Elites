import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { verifyIdTokenMock } = vi.hoisted(() => ({
  verifyIdTokenMock: vi.fn(),
}));

vi.mock('google-auth-library', () => ({
  OAuth2Client: class MockOAuth2Client {
    verifyIdToken = verifyIdTokenMock;
  },
}));

import { env } from '../src/config/env';
import { verifyGoogleIdToken } from '../src/modules/auth/auth.service';
import { ServiceUnavailableError, UnauthorizedError } from '../src/utils/errors';

describe('Google ID Token Verifier', () => {
  const originalClientIds = [...env.GOOGLE_CLIENT_IDS];

  beforeEach(() => {
    vi.clearAllMocks();
    env.GOOGLE_CLIENT_IDS = ['web-client.apps.googleusercontent.com'];
  });

  afterEach(() => {
    env.GOOGLE_CLIENT_IDS = [...originalClientIds];
  });

  it('throws ServiceUnavailableError when GOOGLE_CLIENT_IDS is empty', async () => {
    env.GOOGLE_CLIENT_IDS = [];
    await expect(verifyGoogleIdToken('any-token-value')).rejects.toThrow(ServiceUnavailableError);
    expect(verifyIdTokenMock).not.toHaveBeenCalled();
  });

  it('verifies ID token with configured GOOGLE_CLIENT_IDS audiences and returns payload', async () => {
    env.GOOGLE_CLIENT_IDS = [
      'web-client.apps.googleusercontent.com',
      'android-client.apps.googleusercontent.com',
    ];
    const payload = {
      sub: '1234567890',
      email: 'user@example.com',
      email_verified: true,
      aud: 'web-client.apps.googleusercontent.com',
    };
    verifyIdTokenMock.mockResolvedValueOnce({
      getPayload: () => payload,
    });

    const result = await verifyGoogleIdToken('valid-google-jwt-token');
    expect(verifyIdTokenMock).toHaveBeenCalledWith({
      idToken: 'valid-google-jwt-token',
      audience: [
        'web-client.apps.googleusercontent.com',
        'android-client.apps.googleusercontent.com',
      ],
    });
    expect(result).toEqual(payload);
  });

  it('throws UnauthorizedError when OAuth2Client rejects or payload is missing', async () => {
    verifyIdTokenMock.mockRejectedValueOnce(new Error('Token used too late'));
    await expect(verifyGoogleIdToken('expired-token')).rejects.toThrow(UnauthorizedError);

    verifyIdTokenMock.mockResolvedValueOnce({
      getPayload: () => undefined,
    });
    await expect(verifyGoogleIdToken('empty-payload-token')).rejects.toThrow(UnauthorizedError);
  });
});
