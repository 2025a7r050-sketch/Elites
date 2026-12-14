import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { memDb } from './helpers/mockModules';
import { env, loadEnv } from '../src/config/env';
import { createApp } from '../src/app';
import { errorHandler } from '../src/middleware/errorHandler';
import { sanitizeMessageText } from '../src/utils/sanitize';

describe('Environment Validation, XSS Sanitization & Security Headers', () => {
  beforeEach(() => {
    memDb.reset();
  });

  it('rejects identical JWT access and refresh secrets', () => {
    expect(() =>
      loadEnv({
        ...process.env,
        JWT_ACCESS_SECRET: 'same-secret-value-over-32-characters-long',
        JWT_REFRESH_SECRET: 'same-secret-value-over-32-characters-long',
      }),
    ).toThrow(/JWT_REFRESH_SECRET must differ/);
  });

  it('rejects SameSite=none without COOKIE_SECURE=true', () => {
    expect(() =>
      loadEnv({
        ...process.env,
        NODE_ENV: 'development',
        COOKIE_SAME_SITE: 'none',
        COOKIE_SECURE: 'false',
      }),
    ).toThrow(/COOKIE_SECURE=true/);
  });

  it('validates Email OTP provider defaults and required resend/smtp credentials', () => {
    const defaults = loadEnv({
      ...process.env,
      EMAIL_PROVIDER: undefined,
      EMAIL_FROM: undefined,
      SMTP_PORT: undefined,
      SMTP_SECURE: undefined,
      OTP_ECHO_IN_CONSOLE_MODE: undefined,
    });
    expect(defaults.EMAIL_PROVIDER).toBe('console');
    expect(defaults.EMAIL_FROM).toBe('Elites <onboarding@resend.dev>');
    expect(defaults.SMTP_PORT).toBe(587);
    expect(defaults.SMTP_SECURE).toBe(false);
    expect(defaults.OTP_ECHO_IN_CONSOLE_MODE).toBe(false);

    expect(() =>
      loadEnv({
        ...process.env,
        EMAIL_PROVIDER: 'resend',
        RESEND_API_KEY: '',
      }),
    ).toThrow(/RESEND_API_KEY is required/);

    const resendEnv = loadEnv({
      ...process.env,
      EMAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 're_test_key_12345',
    });
    expect(resendEnv.EMAIL_PROVIDER).toBe('resend');
    expect(resendEnv.RESEND_API_KEY).toBe('re_test_key_12345');

    expect(() =>
      loadEnv({
        ...process.env,
        EMAIL_PROVIDER: 'smtp',
        SMTP_HOST: 'smtp.gmail.com',
        SMTP_USER: '',
        SMTP_PASS: '',
      }),
    ).toThrow(/SMTP_HOST, SMTP_USER, and SMTP_PASS are required/);

    const smtpEnv = loadEnv({
      ...process.env,
      EMAIL_PROVIDER: 'smtp',
      SMTP_HOST: 'smtp.gmail.com',
      SMTP_PORT: '465',
      SMTP_SECURE: 'true',
      SMTP_USER: 'elites@gmail.com',
      SMTP_PASS: 'app-password',
    });
    expect(smtpEnv.EMAIL_PROVIDER).toBe('smtp');
    expect(smtpEnv.SMTP_PORT).toBe(465);
    expect(smtpEnv.SMTP_SECURE).toBe(true);
  });

  it('parses GOOGLE_CLIENT_IDS into trimmed unique string[] with [] default', () => {
    const unsetEnv = loadEnv({
      ...process.env,
      GOOGLE_CLIENT_IDS: undefined,
    });
    expect(unsetEnv.GOOGLE_CLIENT_IDS).toEqual([]);

    const emptyEnv = loadEnv({
      ...process.env,
      GOOGLE_CLIENT_IDS: '  ,  ',
    });
    expect(emptyEnv.GOOGLE_CLIENT_IDS).toEqual([]);

    const configuredEnv = loadEnv({
      ...process.env,
      GOOGLE_CLIENT_IDS: ' web-id.apps.googleusercontent.com , android-id.apps.googleusercontent.com , web-id.apps.googleusercontent.com ',
    });
    expect(configuredEnv.GOOGLE_CLIENT_IDS).toEqual([
      'web-id.apps.googleusercontent.com',
      'android-id.apps.googleusercontent.com',
    ]);
  });

  it('strips dangerous HTML tags/scripts and escapes angle brackets in text messages', () => {
    const clean = sanitizeMessageText(
      '<script>alert("xss")</script>Hello <b>Elites</b><img src=x onerror=alert(1)>',
    );
    expect(clean).toBe('Hello Elites');

    const pureXss = sanitizeMessageText('<svg onload=alert(1)></svg>');
    expect(pureXss).toBe('');

    const math = sanitizeMessageText('2 < 3 & 4 > 1');
    expect(math).toBe('2 &lt; 3 &amp; 4 &gt; 1');
  });

  it('sets hardened Helmet headers, removes X-Powered-By, and enforces CORS origin allowlist', async () => {
    const app = createApp();

    const liveRes = await request(app).get('/health/live').expect(200);
    expect(liveRes.headers['x-powered-by']).toBeUndefined();
    expect(liveRes.headers['x-content-type-options']).toBe('nosniff');
    expect(liveRes.headers['x-frame-options']).toBe('DENY');
    expect(liveRes.headers['x-request-id']).toBeTruthy();

    const readyRes = await request(app).get('/health/ready').expect(200);
    expect(readyRes.body.data.status).toBe('ready');

    const corsDenied = await request(app)
      .get('/health/live')
      .set('Origin', 'https://evil.attacker.example')
      .expect(403);
    expect(corsDenied.body.error.code).toBe('FORBIDDEN');
  });

  it('returns 404 JSON without leaking stack traces on unknown routes', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/nonexistent').expect(404);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.body.error.stack).toBeUndefined();
  });

  it('masks internal errors, SQL errors, and stack traces in production mode', async () => {
    const app = createApp();
    const malformed = await request(app)
      .post('/api/v1/auth/otp/request')
      .set('Content-Type', 'application/json')
      .send('{bad-json')
      .expect(400);
    expect(malformed.body.error.message).toBe('Malformed JSON request payload');

    const prevEnv = env.NODE_ENV;
    (env as { NODE_ENV: string }).NODE_ENV = 'production';
    try {
      const jsonSpy = vi.fn();
      const statusSpy = vi.fn().mockReturnValue({ json: jsonSpy });
      const req = { requestId: 'req-prod-1', path: '/test', method: 'GET' } as any;
      const res = { status: statusSpy, setHeader: vi.fn() } as any;

      errorHandler(
        new Error('SELECT * FROM users WHERE password_hash = $1 at /var/app/src/db.ts:42'),
        req,
        res,
        vi.fn(),
      );

      expect(statusSpy).toHaveBeenCalledWith(500);
      expect(jsonSpy).toHaveBeenCalledWith({
        success: false,
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: 'An internal server error occurred',
          requestId: 'req-prod-1',
        },
      });
    } finally {
      (env as { NODE_ENV: string }).NODE_ENV = prevEnv;
    }
  });
});
