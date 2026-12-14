import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../../config/env';
import { ServiceUnavailableError } from '../../utils/errors';
import { logger } from '../../utils/logger';

function maskEmail(email: string): string {
  const atIndex = email.indexOf('@');
  if (atIndex <= 0) return '****';
  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1);
  const prefix = local.length <= 2 ? (local[0] ?? '*') : local.slice(0, 2);
  return `${prefix}***@${domain}`;
}

function buildOtpEmailContent(code: string, ttlSeconds: number) {
  const ttlMinutes = Math.ceil(ttlSeconds / 60);
  const unit = ttlMinutes === 1 ? 'minute' : 'minutes';
  const subject = 'Your Elites verification code';
  const text = `Your Elites verification code is ${code}.\n\nThis code expires in ${ttlMinutes} ${unit}.\n\nIf you did not request this code, you can safely ignore this email.`;
  const html = `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; color: #111827;">
  <h2 style="margin: 0 0 12px; font-size: 20px; font-weight: 600;">Elites Verification Code</h2>
  <p style="margin: 0 0 16px; font-size: 15px; line-height: 1.5; color: #374151;">
    Enter the following 6-digit code to sign in to your Elites account:
  </p>
  <div style="margin: 20px 0; padding: 16px; background-color: #f3f4f6; border-radius: 8px; text-align: center; font-size: 32px; font-weight: 700; letter-spacing: 6px; font-family: monospace; color: #111827;">
    ${code}
  </div>
  <p style="margin: 0 0 8px; font-size: 13px; color: #6b7280;">
    This code expires in ${ttlMinutes} ${unit}.
  </p>
  <p style="margin: 0; font-size: 13px; color: #6b7280;">
    If you did not request this code, you can safely ignore this email.
  </p>
</div>
`.trim();

  return { subject, text, html };
}

let cachedTransporter: Transporter | null = null;
let cachedTransporterKey = '';

function getSmtpTransporter(): Transporter {
  const host = env.SMTP_HOST!;
  const port = env.SMTP_PORT;
  const secure = env.SMTP_SECURE;
  const user = env.SMTP_USER!;
  const pass = env.SMTP_PASS!;
  const key = `${host}:${port}:${secure}:${user}:${pass}`;

  if (!cachedTransporter || cachedTransporterKey !== key) {
    cachedTransporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: {
        user,
        pass,
      },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
    cachedTransporterKey = key;
  }

  return cachedTransporter;
}

export const emailProvider = {
  async sendOtp(email: string, code: string, ttlSeconds: number): Promise<void> {
    if (env.EMAIL_PROVIDER === 'console') {
      logger.info(
        {
          provider: 'console',
          email: maskEmail(email),
          ttlSeconds,
          otpCode: code,
        },
        'Dispatched OTP verification code (console email provider)',
      );
      return;
    }

    const { subject, text, html } = buildOtpEmailContent(code, ttlSeconds);

    if (env.EMAIL_PROVIDER === 'resend') {
      const apiKey = env.RESEND_API_KEY!;
      try {
        const response = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: env.EMAIL_FROM,
            to: [email],
            subject,
            html,
            text,
          }),
          signal: AbortSignal.timeout(10_000),
        });

        if (!response.ok) {
          logger.error(
            { status: response.status, email: maskEmail(email) },
            'Resend email delivery failed',
          );
          throw new ServiceUnavailableError('Failed to deliver verification email');
        }
      } catch (error) {
        if (error instanceof ServiceUnavailableError) {
          throw error;
        }
        logger.error(
          {
            errorMessage: error instanceof Error ? error.message : String(error),
            email: maskEmail(email),
          },
          'Resend email request failed',
        );
        throw new ServiceUnavailableError('Failed to deliver verification email');
      }
      return;
    }

    if (env.EMAIL_PROVIDER === 'smtp') {
      try {
        const transporter = getSmtpTransporter();
        await transporter.sendMail({
          from: env.EMAIL_FROM,
          to: email,
          subject,
          text,
          html,
        });
      } catch (error) {
        logger.error(
          {
            errorMessage: error instanceof Error ? error.message : String(error),
            email: maskEmail(email),
            host: env.SMTP_HOST,
            port: env.SMTP_PORT,
          },
          'SMTP email delivery failed',
        );
        throw new ServiceUnavailableError('Failed to deliver verification email');
      }
    }
  },
};
