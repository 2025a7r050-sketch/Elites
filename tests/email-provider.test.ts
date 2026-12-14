import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { sendMailMock, createTransportMock, loggerInfoMock, loggerErrorMock } = vi.hoisted(() => {
  const sendMail = vi.fn();
  return {
    sendMailMock: sendMail,
    createTransportMock: vi.fn(() => ({ sendMail })),
    loggerInfoMock: vi.fn(),
    loggerErrorMock: vi.fn(),
  };
});

vi.mock('nodemailer', () => ({
  default: {
    createTransport: createTransportMock,
  },
}));

vi.mock('../src/utils/logger', () => ({
  logger: {
    info: loggerInfoMock,
    error: loggerErrorMock,
  },
}));

import { env } from '../src/config/env';
import { emailProvider } from '../src/modules/auth/email.provider';

describe('Email OTP Provider (console | resend | smtp)', () => {
  const originalFetch = globalThis.fetch;
  const originalEnvSnapshot = {
    EMAIL_PROVIDER: env.EMAIL_PROVIDER,
    EMAIL_FROM: env.EMAIL_FROM,
    RESEND_API_KEY: env.RESEND_API_KEY,
    SMTP_HOST: env.SMTP_HOST,
    SMTP_PORT: env.SMTP_PORT,
    SMTP_SECURE: env.SMTP_SECURE,
    SMTP_USER: env.SMTP_USER,
    SMTP_PASS: env.SMTP_PASS,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(env, originalEnvSnapshot);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    Object.assign(env, originalEnvSnapshot);
  });

  it('logs masked email and OTP code in console mode', async () => {
    env.EMAIL_PROVIDER = 'console';
    await emailProvider.sendOtp('alice.dev@example.com', '123456', 300);

    expect(loggerInfoMock).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'console',
        email: 'al***@example.com',
        ttlSeconds: 300,
        otpCode: '123456',
      }),
      expect.stringContaining('console email provider'),
    );
  });

  it('dispatches email via Resend REST API and throws ServiceUnavailableError on failure', async () => {
    env.EMAIL_PROVIDER = 'resend';
    env.EMAIL_FROM = 'Elites <onboarding@resend.dev>';
    env.RESEND_API_KEY = 're_test_secret';

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await emailProvider.sendOtp('user@example.com', '654321', 300);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer re_test_secret',
      'Content-Type': 'application/json',
    });
    const parsedBody = JSON.parse(init.body as string);
    expect(parsedBody).toMatchObject({
      from: 'Elites <onboarding@resend.dev>',
      to: ['user@example.com'],
      subject: 'Your Elites verification code',
    });
    expect(parsedBody.html).toContain('654321');
    expect(parsedBody.text).toContain('654321');

    fetchMock.mockResolvedValueOnce({ ok: false, status: 502 });
    await expect(emailProvider.sendOtp('user@example.com', '654321', 300)).rejects.toThrow(
      /Failed to deliver verification email/,
    );
    expect(loggerErrorMock).toHaveBeenCalled();
  });

  it('dispatches HTML & text email via Nodemailer SMTP and throws ServiceUnavailableError on failure', async () => {
    env.EMAIL_PROVIDER = 'smtp';
    env.EMAIL_FROM = 'Elites <no-reply@example.com>';
    env.SMTP_HOST = 'smtp.gmail.com';
    env.SMTP_PORT = 587;
    env.SMTP_SECURE = false;
    env.SMTP_USER = 'elites@gmail.com';
    env.SMTP_PASS = 'smtp-app-pass';

    sendMailMock.mockResolvedValueOnce({ messageId: '<msg-1>' });

    await emailProvider.sendOtp('recipient@example.com', '987654', 300);

    expect(createTransportMock).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.gmail.com',
        port: 587,
        secure: false,
        auth: {
          user: 'elites@gmail.com',
          pass: 'smtp-app-pass',
        },
      }),
    );
    expect(sendMailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'Elites <no-reply@example.com>',
        to: 'recipient@example.com',
        subject: 'Your Elites verification code',
        text: expect.stringContaining('987654'),
        html: expect.stringContaining('987654'),
      }),
    );

    sendMailMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await expect(emailProvider.sendOtp('recipient@example.com', '987654', 300)).rejects.toThrow(
      /Failed to deliver verification email/,
    );
    expect(loggerErrorMock).toHaveBeenCalled();
  });
});
