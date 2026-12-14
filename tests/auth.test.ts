import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { memDb } from './helpers/mockModules';
import { env } from '../src/config/env';
import { createApp } from '../src/app';

function extractRefreshCookie(setCookieHeader: string[] | undefined): string {
  expect(setCookieHeader).toBeDefined();
  const cookieLine = setCookieHeader!.find((c) => c.startsWith('elites_refresh_token='));
  expect(cookieLine).toBeDefined();
  expect(cookieLine).toContain('HttpOnly');
  expect(cookieLine).toContain('Path=/api/v1/auth');
  return cookieLine!.split(';')[0]!;
}

describe('Email + OTP Auth & Refresh Token Rotation', () => {
  const app = createApp();

  beforeEach(() => {
    memDb.reset();
  });

  it('onboards a new user via email + 6-digit OTP without pre-auth enumeration and sets HTTP-only refresh cookie', async () => {
    const reqRes = await request(app)
      .post('/api/v1/auth/otp/request')
      .send({ email: '  Alice.Dev@Example.COM  ' })
      .expect(200);

    expect(reqRes.body.success).toBe(true);
    expect(reqRes.body.data.expiresInSeconds).toBe(300);
    // Zero enumeration & no devOtp leaked in non-development mode
    expect(reqRes.body.data.needsOnboarding).toBeUndefined();
    expect(reqRes.body.data.devOtp).toBeUndefined();

    const sent = memDb.sentOtps.find((o) => o.email === 'alice.dev@example.com');
    expect(sent).toBeDefined();
    expect(sent!.code).toMatch(/^\d{6}$/);

    // Verify OTP -> returns onboardingToken for new email
    const verifyRes = await request(app)
      .post('/api/v1/auth/otp/verify')
      .send({ email: 'alice.dev@example.com', code: sent!.code })
      .expect(200);

    expect(verifyRes.body.data.needsOnboarding).toBe(true);
    expect(verifyRes.body.data.onboardingToken).toEqual(expect.any(String));

    // OTP cannot be replayed a second time
    await request(app)
      .post('/api/v1/auth/otp/verify')
      .send({ email: 'alice.dev@example.com', code: sent!.code })
      .expect(401);

    // Complete profile -> creates user + issues tokens
    const completeRes = await request(app)
      .post('/api/v1/auth/otp/complete-profile')
      .send({
        onboardingToken: verifyRes.body.data.onboardingToken,
        username: 'Alice_01',
        displayName: 'Alice <b>Dev</b>',
      })
      .expect(201);

    expect(completeRes.body.data.accessToken).toEqual(expect.any(String));
    expect(completeRes.body.data.user.email).toBe('alice.dev@example.com');
    expect(completeRes.body.data.user.emailVerified).toBe(true);
    expect(completeRes.body.data.user.googleSub).toBeUndefined();
    expect(completeRes.body.data.user.username).toBe('alice_01');
    expect(completeRes.body.data.user.displayName).toBe('Alice Dev');
    extractRefreshCookie(completeRes.headers['set-cookie'] as unknown as string[]);
  });

  it('rejects malformed email addresses with 400 validation error', async () => {
    const res = await request(app)
      .post('/api/v1/auth/otp/request')
      .send({ email: 'not-an-email' })
      .expect(400);

    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('logs in returning users directly after OTP verification and enforces resend cooldown', async () => {
    const email = 'bob@example.com';

    // Register initial user
    await request(app)
      .post('/api/v1/auth/otp/request')
      .send({ email })
      .expect(200);
    const code1 = memDb.sentOtps[0]!.code;

    // Immediate resend hits 30s cooldown
    const cooldownRes = await request(app)
      .post('/api/v1/auth/otp/request')
      .send({ email })
      .expect(429);
    expect(cooldownRes.body.error.code).toBe('RATE_LIMIT_EXCEEDED');

    const v1 = await request(app)
      .post('/api/v1/auth/otp/verify')
      .send({ email, code: code1 })
      .expect(200);

    await request(app)
      .post('/api/v1/auth/otp/complete-profile')
      .send({
        onboardingToken: v1.body.data.onboardingToken,
        username: 'bob_dev',
        displayName: 'Bob',
      })
      .expect(201);

    // Returning user logs in directly via OTP (cooldown was cleared on verify)
    await request(app)
      .post('/api/v1/auth/otp/request')
      .send({ email })
      .expect(200);
    const code2 = memDb.sentOtps[1]!.code;

    const loginVerify = await request(app)
      .post('/api/v1/auth/otp/verify')
      .send({ email, code: code2 })
      .expect(200);

    expect(loginVerify.body.data.needsOnboarding).toBe(false);
    expect(loginVerify.body.data.user.email).toBe(email);
    expect(loginVerify.body.data.user.username).toBe('bob_dev');
    expect(loginVerify.body.data.accessToken).toEqual(expect.any(String));
    extractRefreshCookie(loginVerify.headers['set-cookie'] as unknown as string[]);
  });

  it('invalidates OTP after maximum wrong attempts to block brute force', async () => {
    const email = 'lockout@example.com';
    await request(app)
      .post('/api/v1/auth/otp/request')
      .send({ email })
      .expect(200);
    const realCode = memDb.sentOtps[0]!.code;
    const wrongCode = realCode === '000000' ? '111111' : '000000';

    for (let i = 0; i < 5; i += 1) {
      await request(app)
        .post('/api/v1/auth/otp/verify')
        .send({ email, code: wrongCode })
        .expect(401);
    }

    // Even the real code is rejected now because the challenge was burned
    await request(app)
      .post('/api/v1/auth/otp/verify')
      .send({ email, code: realCode })
      .expect(401);
  });

  it('rotates refresh tokens, revokes all sessions on replay attack, and enforces 10 req/min rate limit', async () => {
    const email = 'carol@example.com';
    await request(app)
      .post('/api/v1/auth/otp/request')
      .send({ email })
      .expect(200);
    const vRes = await request(app)
      .post('/api/v1/auth/otp/verify')
      .send({ email, code: memDb.sentOtps[0]!.code })
      .expect(200);
    const reg = await request(app)
      .post('/api/v1/auth/otp/complete-profile')
      .send({
        onboardingToken: vRes.body.data.onboardingToken,
        username: 'carol',
        displayName: 'Carol',
      })
      .expect(201);

    const firstCookie = extractRefreshCookie(reg.headers['set-cookie'] as unknown as string[]);

    const refresh1 = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', firstCookie)
      .expect(200);
    const secondCookie = extractRefreshCookie(
      refresh1.headers['set-cookie'] as unknown as string[],
    );
    expect(secondCookie).not.toBe(firstCookie);

    // Replay old token -> revokes all sessions
    const replay = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', firstCookie)
      .expect(401);
    expect(replay.body.error.code).toBe('TOKEN_REUSE_DETECTED');

    await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', secondCookie)
      .expect(401);

    // 6 requests done so far; 4 more reach 10, 11th hits 429
    for (let i = 0; i < 4; i += 1) {
      await request(app)
        .post('/api/v1/auth/otp/request')
        .send({ email: `ratelimit${i}@example.com` })
        .expect(200);
    }

    const blocked = await request(app)
      .post('/api/v1/auth/otp/request')
      .send({ email: 'ratelimit-blocked@example.com' })
      .expect(429);
    expect(blocked.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });
});

describe('Google Sign-In (/api/v1/auth/google)', () => {
  const app = createApp();
  const TEST_GOOGLE_CLIENT_ID = 'test-web-client-id.apps.googleusercontent.com';
  const originalGoogleClientIds = [...env.GOOGLE_CLIENT_IDS];

  beforeEach(() => {
    memDb.reset();
    env.GOOGLE_CLIENT_IDS = [TEST_GOOGLE_CLIENT_ID];
  });

  afterEach(() => {
    vi.restoreAllMocks();
    env.GOOGLE_CLIENT_IDS = [...originalGoogleClientIds];
  });

  it('returns 503 SERVICE_UNAVAILABLE when GOOGLE_CLIENT_IDS is empty', async () => {
    env.GOOGLE_CLIENT_IDS = [];

    const res = await request(app)
      .post('/api/v1/auth/google')
      .send({ idToken: 'valid-length-google-id-token' })
      .expect(503);

    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(res.body.error.message).toContain('not configured');
  });

  it('rejects malformed requests, invalid tokens, audience mismatch, and unverified emails', async () => {
    // Zod min(10) validation
    const shortRes = await request(app)
      .post('/api/v1/auth/google')
      .send({ idToken: 'short' })
      .expect(400);
    expect(shortRes.body.error.code).toBe('VALIDATION_ERROR');

    // Unknown/invalid token
    const invalidRes = await request(app)
      .post('/api/v1/auth/google')
      .send({ idToken: 'unknown-token-123456' })
      .expect(401);
    expect(invalidRes.body.error.code).toBe('UNAUTHORIZED');

    // Audience mismatch
    memDb.googleIdTokens.set('wrong-aud-token-1234', {
      sub: 'google-sub-aud',
      email: 'aud@example.com',
      email_verified: true,
      aud: 'different-client-id.apps.googleusercontent.com',
    });
    await request(app)
      .post('/api/v1/auth/google')
      .send({ idToken: 'wrong-aud-token-1234' })
      .expect(401);

    // Unverified Google email
    memDb.googleIdTokens.set('unverified-token-1234', {
      sub: 'google-sub-unverified',
      email: 'unverified@example.com',
      email_verified: false,
      aud: TEST_GOOGLE_CLIENT_ID,
    });
    const unverifiedRes = await request(app)
      .post('/api/v1/auth/google')
      .send({ idToken: 'unverified-token-1234' })
      .expect(401);
    expect(unverifiedRes.body.error.code).toBe('UNAUTHORIZED');
  });

  it('creates a new user (201), sanitizes displayName, generates valid username, and allows returning login (200) + refresh rotation', async () => {
    memDb.googleIdTokens.set('new-google-user-token', {
      sub: 'google-sub-new-1',
      email: '  New.Google+tag@Example.COM  ',
      email_verified: true,
      name: '<script>alert(1)</script>New <b>Google</b> User',
      picture: 'https://lh3.googleusercontent.com/a/avatar-new=s96-c',
      aud: TEST_GOOGLE_CLIENT_ID,
    });

    const createRes = await request(app)
      .post('/api/v1/auth/google')
      .send({ idToken: 'new-google-user-token' })
      .expect(201);

    expect(createRes.body.success).toBe(true);
    expect(createRes.body.data.accessToken).toEqual(expect.any(String));
    const createdUser = createRes.body.data.user;
    expect(createdUser.email).toBe('new.google+tag@example.com');
    expect(createdUser.emailVerified).toBe(true);
    expect(createdUser.googleSub).toBeUndefined();
    expect(createdUser.displayName).toBe('New Google User');
    expect(createdUser.username).toMatch(/^[a-z0-9_.-]{3,32}$/);
    expect(createdUser.username).toMatch(/^new\.google_tag_[0-9a-f]{6}$/);
    expect(createdUser.avatarUrl).toBe('https://lh3.googleusercontent.com/a/avatar-new=s96-c');
    const cookie1 = extractRefreshCookie(createRes.headers['set-cookie'] as unknown as string[]);

    expect(memDb.users[0]!.googleSub).toBe('google-sub-new-1');

    // Returning user matched by googleSub returns 200 and same user id
    const returningRes = await request(app)
      .post('/api/v1/auth/google')
      .send({ idToken: 'new-google-user-token' })
      .expect(200);

    expect(returningRes.body.data.user.id).toBe(createdUser.id);
    expect(returningRes.body.data.accessToken).toEqual(expect.any(String));
    extractRefreshCookie(returningRes.headers['set-cookie'] as unknown as string[]);

    // Refresh token rotation works seamlessly
    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie1)
      .expect(200);
    const cookie2 = extractRefreshCookie(refreshRes.headers['set-cookie'] as unknown as string[]);
    expect(cookie2).not.toBe(cookie1);
  });

  it('ignores non-https picture URLs and retries on rare P2002 username collisions', async () => {
    memDb.users.push({
      id: crypto.randomUUID(),
      email: 'existing-collision@example.com',
      googleSub: null,
      emailVerified: true,
      username: 'collider_aaaaaa',
      displayName: 'Existing',
      avatarUrl: null,
      isOnline: false,
      lastSeen: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const realRandomBytes = crypto.randomBytes.bind(crypto);
    let usernameSuffixCalls = 0;
    const randomBytesSpy = vi.spyOn(crypto, 'randomBytes').mockImplementation(((size: number) => {
      if (size === 3) {
        usernameSuffixCalls += 1;
        return usernameSuffixCalls === 1
          ? Buffer.from('aaaaaa', 'hex')
          : Buffer.from('bbbbbb', 'hex');
      }
      return realRandomBytes(size);
    }) as typeof crypto.randomBytes);

    memDb.googleIdTokens.set('collision-token-1234', {
      sub: 'google-sub-collision',
      email: 'collider@example.com',
      email_verified: true,
      name: '   <svg onload=alert(1)></svg>  ',
      picture: 'http://insecure.example.com/avatar.png',
      aud: TEST_GOOGLE_CLIENT_ID,
    });

    const res = await request(app)
      .post('/api/v1/auth/google')
      .send({ idToken: 'collision-token-1234' })
      .expect(201);

    expect(randomBytesSpy).toHaveBeenCalled();
    expect(res.body.data.user.username).toBe('collider_bbbbbb');
    expect(res.body.data.user.displayName).toBe('collider');
    expect(res.body.data.user.avatarUrl).toBeNull();
  });

  it('links an existing Email OTP user (200) and rejects conflicting googleSub with 409', async () => {
    const email = 'otp.user@example.com';

    await request(app).post('/api/v1/auth/otp/request').send({ email }).expect(200);
    const otpVerify = await request(app)
      .post('/api/v1/auth/otp/verify')
      .send({ email, code: memDb.sentOtps[0]!.code })
      .expect(200);
    const otpComplete = await request(app)
      .post('/api/v1/auth/otp/complete-profile')
      .send({
        onboardingToken: otpVerify.body.data.onboardingToken,
        username: 'otp_user_1',
        displayName: 'OTP User',
      })
      .expect(201);
    const otpUserId = otpComplete.body.data.user.id as string;

    // Link Google account matching existing email
    memDb.googleIdTokens.set('link-otp-user-token', {
      sub: 'google-sub-otp-linked',
      email: 'OTP.User@Example.COM',
      email_verified: true,
      name: 'OTP Google Name',
      picture: 'https://lh3.googleusercontent.com/linked-avatar.png',
      aud: TEST_GOOGLE_CLIENT_ID,
    });

    const linkedRes = await request(app)
      .post('/api/v1/auth/google')
      .send({ idToken: 'link-otp-user-token' })
      .expect(200);

    expect(linkedRes.body.data.user.id).toBe(otpUserId);
    expect(linkedRes.body.data.user.username).toBe('otp_user_1');
    expect(linkedRes.body.data.user.emailVerified).toBe(true);
    expect(linkedRes.body.data.user.avatarUrl).toBe(
      'https://lh3.googleusercontent.com/linked-avatar.png',
    );
    expect(memDb.users[0]!.googleSub).toBe('google-sub-otp-linked');
    extractRefreshCookie(linkedRes.headers['set-cookie'] as unknown as string[]);

    // Conflicting googleSub for same email -> 409 CONFLICT
    memDb.googleIdTokens.set('conflict-google-token', {
      sub: 'google-sub-attacker',
      email,
      email_verified: true,
      aud: TEST_GOOGLE_CLIENT_ID,
    });

    const conflictRes = await request(app)
      .post('/api/v1/auth/google')
      .send({ idToken: 'conflict-google-token' })
      .expect(409);

    expect(conflictRes.body.error.code).toBe('CONFLICT');
    expect(conflictRes.body.error.message).toContain('different Google identity');

    // Existing Email OTP user with an existing custom avatar keeps their avatarUrl upon linking
    const customEmail = 'custom.avatar@example.com';
    await request(app).post('/api/v1/auth/otp/request').send({ email: customEmail }).expect(200);
    const customVerify = await request(app)
      .post('/api/v1/auth/otp/verify')
      .send({ email: customEmail, code: memDb.sentOtps[1]!.code })
      .expect(200);
    await request(app)
      .post('/api/v1/auth/otp/complete-profile')
      .send({
        onboardingToken: customVerify.body.data.onboardingToken,
        username: 'custom_avatar_user',
        displayName: 'Custom Avatar',
        avatarUrl: 'https://cdn.example.com/custom.png',
      })
      .expect(201);

    memDb.googleIdTokens.set('link-keep-avatar-token', {
      sub: 'google-sub-keep-avatar',
      email: customEmail,
      email_verified: true,
      picture: 'https://lh3.googleusercontent.com/should-not-overwrite.png',
      aud: TEST_GOOGLE_CLIENT_ID,
    });

    const keepAvatarRes = await request(app)
      .post('/api/v1/auth/google')
      .send({ idToken: 'link-keep-avatar-token' })
      .expect(200);

    expect(keepAvatarRes.body.data.user.avatarUrl).toBe('https://cdn.example.com/custom.png');
  });
});
