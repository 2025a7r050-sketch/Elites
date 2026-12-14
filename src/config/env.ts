import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const booleanStringSchema = z
  .enum(['true', 'false', '1', '0'])
  .transform((val) => val === 'true' || val === '1');

const trustProxySchema = z
  .string()
  .default('false')
  .transform((val): boolean | number => {
    const normalized = val.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false' || normalized === '') return false;
    const num = Number(normalized);
    if (Number.isInteger(num) && num >= 0) {
      return num;
    }
    throw new Error('TRUST_PROXY must be "true", "false", or a non-negative integer');
  });

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    TRUST_PROXY: trustProxySchema,
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    CORS_ORIGINS: z
      .string()
      .default('http://localhost:3000,http://localhost:5173')
      .transform((val) =>
        val
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      )
      .refine((origins) => origins.length > 0, {
        message: 'CORS_ORIGINS must specify at least one valid origin',
      }),

    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    REDIS_URL: z.string().min(1, 'REDIS_URL is required').default('redis://localhost:6379'),

    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
    JWT_ACCESS_EXPIRES_IN: z.string().min(1).default('15m'),
    JWT_REFRESH_EXPIRES_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    OTP_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
    OTP_COOLDOWN_SECONDS: z.coerce.number().int().min(10).max(300).default(30),
    OTP_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(10).default(5),
    OTP_ECHO_IN_CONSOLE_MODE: booleanStringSchema.default(false),
    SMS_PROVIDER: z.enum(['console', 'twilio', 'webhook']).default('console'),
    SMS_WEBHOOK_URL: z.url().optional().or(z.literal('').transform(() => undefined)),
    SMS_WEBHOOK_SECRET: z.string().min(16).optional().or(z.literal('').transform(() => undefined)),
    TWILIO_ACCOUNT_SID: z.string().min(1).optional().or(z.literal('').transform(() => undefined)),
    TWILIO_AUTH_TOKEN: z.string().min(1).optional().or(z.literal('').transform(() => undefined)),
    TWILIO_FROM_NUMBER: z.string().min(1).optional().or(z.literal('').transform(() => undefined)),

    COOKIE_SECURE: booleanStringSchema.optional(),
    COOKIE_SAME_SITE: z.enum(['strict', 'lax', 'none']).default('lax'),
    COOKIE_DOMAIN: z.string().trim().min(1).optional(),

    S3_REGION: z.string().min(1).default('us-east-1'),
    S3_BUCKET: z.string().min(1, 'S3_BUCKET is required'),
    S3_ACCESS_KEY_ID: z.string().min(1, 'S3_ACCESS_KEY_ID is required'),
    S3_SECRET_ACCESS_KEY: z.string().min(1, 'S3_SECRET_ACCESS_KEY is required'),
    S3_ENDPOINT: z.url().optional().or(z.literal('').transform(() => undefined)),
    S3_FORCE_PATH_STYLE: booleanStringSchema.default(false),
    CDN_BASE_URL: z.url().optional().or(z.literal('').transform(() => undefined)),

    PRESIGN_PUT_TTL_SECONDS: z.coerce.number().int().min(10).max(300).default(60),
    PRESIGN_GET_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
    MAX_IMAGE_SIZE_BYTES: z.coerce
      .number()
      .int()
      .positive()
      .default(10 * 1024 * 1024),
    MAX_VIDEO_SIZE_BYTES: z.coerce
      .number()
      .int()
      .positive()
      .default(100 * 1024 * 1024),
  })
  .superRefine((data, ctx) => {
    if (data.JWT_ACCESS_SECRET === data.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_REFRESH_SECRET'],
        message: 'JWT_REFRESH_SECRET must differ from JWT_ACCESS_SECRET',
      });
    }
    const cookieSecure = data.COOKIE_SECURE ?? data.NODE_ENV === 'production';
    if (data.COOKIE_SAME_SITE === 'none' && !cookieSecure) {
      ctx.addIssue({
        code: 'custom',
        path: ['COOKIE_SAME_SITE'],
        message: 'COOKIE_SAME_SITE="none" requires COOKIE_SECURE=true',
      });
    }
    if (
      data.SMS_PROVIDER === 'twilio' &&
      (!data.TWILIO_ACCOUNT_SID || !data.TWILIO_AUTH_TOKEN || !data.TWILIO_FROM_NUMBER)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_PROVIDER'],
        message:
          'TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER are required when SMS_PROVIDER=twilio',
      });
    }
    if (data.SMS_PROVIDER === 'webhook' && !data.SMS_WEBHOOK_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_WEBHOOK_URL'],
        message: 'SMS_WEBHOOK_URL is required when SMS_PROVIDER=webhook',
      });
    }
  });

export type EnvConfig = Omit<z.infer<typeof envSchema>, 'COOKIE_SECURE'> & {
  COOKIE_SECURE: boolean;
};

export function loadEnv(source: Record<string, string | undefined> = process.env): EnvConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${formatted}`);
  }

  return {
    ...parsed.data,
    COOKIE_SECURE: parsed.data.COOKIE_SECURE ?? parsed.data.NODE_ENV === 'production',
  };
}

export const env: EnvConfig = loadEnv();
