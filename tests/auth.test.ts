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

describe('Auth & Refresh Token Rotation', () => {
  const app = createApp();

  beforeEach(() => {
    memDb.reset();
  });

  it('registers a user with Argon2id hash, issues JWT access token, and sets HTTP-only refresh cookie', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({
        username: 'Alice_01',
        email: 'Alice@Example.com',
        password: 'StrongPassword123',
        displayName: 'Alice <b>Dev</b>',
      })
      .expect(201);

    expect(res.body.success).toBe(true);
    expect(res.body.data.accessToken).toEqual(expect.any(String));
    expect(res.body.data.user.username).toBe('alice_01');
    expect(res.body.data.user.email).toBe('alice@example.com');
    expect(res.body.data.user.displayName).toBe('Alice Dev');
    expect(res.body.data.user.passwordHash).toBeUndefined();

    extractRefreshCookie(res.headers['set-cookie'] as unknown as string[]);

    const storedUser = memDb.users[0]!;
    expect(storedUser.passwordHash).toMatch(/^\$argon2id\$/);
  });

  it('prevents duplicate registration with 409 Conflict', async () => {
    await request(app)
      .post('/api/v1/auth/register')
      .send({
        username: 'alice',
        email: 'alice@example.com',
        password: 'StrongPassword123',
        displayName: 'Alice',
      })
      .expect(201);

    const dup = await request(app)
      .post('/api/v1/auth/register')
      .send({
        username: 'alice',
        email: 'other@example.com',
        password: 'StrongPassword123',
        displayName: 'Alice 2',
      })
      .expect(409);

    expect(dup.body.error.code).toBe('CONFLICT');
  });

  it('rotates refresh tokens and revokes all user sessions on replay/reuse attack', async () => {
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .send({
        username: 'bob',
        email: 'bob@example.com',
        password: 'StrongPassword123',
        displayName: 'Bob',
      })
      .expect(201);

    const firstCookie = extractRefreshCookie(reg.headers['set-cookie'] as unknown as string[]);

    // Rotate once (valid)
    const refresh1 = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', firstCookie)
      .expect(200);

    const secondCookie = extractRefreshCookie(
      refresh1.headers['set-cookie'] as unknown as string[],
    );
    expect(secondCookie).not.toBe(firstCookie);
    expect(refresh1.body.data.accessToken).toEqual(expect.any(String));

    // Replay the old (already rotated) refresh token -> theft detection!
    const replayRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', firstCookie)
      .expect(401);

    expect(replayRes.body.error.code).toBe('TOKEN_REUSE_DETECTED');

    // Even the newer second token must now be revoked across all sessions!
    await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', secondCookie)
      .expect(401);
  });

  it('authenticates via login, revokes token on logout, and enforces 10 req/min rate limit', async () => {
    await request(app)
      .post('/api/v1/auth/register')
      .send({
        username: 'carol',
        email: 'carol@example.com',
        password: 'StrongPassword123',
        displayName: 'Carol',
      })
      .expect(201);

    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({
        email: 'carol@example.com',
        password: 'StrongPassword123',
      })
      .expect(200);

    const cookie = extractRefreshCookie(loginRes.headers['set-cookie'] as unknown as string[]);

    await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', cookie)
      .expect(200);

    await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookie)
      .expect(401);

    // Exhaust auth rate limit (4 requests already made from this IP; 6 more reaches 10, 11th is blocked)
    for (let i = 0; i < 6; i += 1) {
      await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'carol@example.com', password: 'WrongPassword1' })
        .expect(401);
    }

    const blocked = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'carol@example.com', password: 'WrongPassword1' })
      .expect(429);

    expect(blocked.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(blocked.headers['retry-after']).toBeDefined();
  });
});
