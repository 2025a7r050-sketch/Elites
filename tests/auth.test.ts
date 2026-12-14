import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { memDb } from './helpers/mockModules';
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
