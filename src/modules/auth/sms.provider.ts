import crypto from 'node:crypto';
import { env } from '../../config/env';
import { ServiceUnavailableError } from '../../utils/errors';
import { logger } from '../../utils/logger';

function maskPhoneNumber(phone: string): string {
  if (phone.length <= 4) return '****';
  return `${phone.slice(0, 3)}****${phone.slice(-3)}`;
}

export const smsProvider = {
  async sendOtp(phoneNumber: string, code: string, ttlSeconds: number): Promise<void> {
    if (env.SMS_PROVIDER === 'console') {
      logger.info(
        {
          provider: 'console',
          phone: maskPhoneNumber(phoneNumber),
          ttlSeconds,
          ...(env.NODE_ENV !== 'production' ? { otpCode: code } : {}),
        },
        'Dispatched OTP verification code (console SMS provider)',
      );
      return;
    }

    if (env.SMS_PROVIDER === 'twilio') {
      const sid = env.TWILIO_ACCOUNT_SID!;
      const token = env.TWILIO_AUTH_TOKEN!;
      const from = env.TWILIO_FROM_NUMBER!;

      const params = new URLSearchParams({
        To: phoneNumber,
        From: from,
        Body: `Your Elites verification code is ${code}. It expires in ${Math.ceil(ttlSeconds / 60)} minutes.`,
      });

      const response = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: params.toString(),
        },
      );

      if (!response.ok) {
        logger.error(
          { status: response.status, phone: maskPhoneNumber(phoneNumber) },
          'Twilio SMS delivery failed',
        );
        throw new ServiceUnavailableError('Failed to deliver verification SMS');
      }
      return;
    }

    if (env.SMS_PROVIDER === 'webhook') {
      const payload = JSON.stringify({ phoneNumber, code, ttlSeconds });
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };

      if (env.SMS_WEBHOOK_SECRET) {
        headers['X-Elites-Signature'] = crypto
          .createHmac('sha256', env.SMS_WEBHOOK_SECRET)
          .update(payload)
          .digest('hex');
      }

      const response = await fetch(env.SMS_WEBHOOK_URL!, {
        method: 'POST',
        headers,
        body: payload,
      });

      if (!response.ok) {
        logger.error(
          { status: response.status, phone: maskPhoneNumber(phoneNumber) },
          'SMS webhook delivery failed',
        );
        throw new ServiceUnavailableError('Failed to deliver verification SMS');
      }
    }
  },
};
