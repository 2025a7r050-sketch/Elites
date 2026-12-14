import { z } from 'zod';
import { sanitizePlainText } from '../../utils/sanitize';

const E164_PHONE_REGEX = /^\+[1-9]\d{6,14}$/;
const USERNAME_REGEX = /^[a-zA-Z0-9_.-]+$/;

const phoneNumberSchema = z
  .string()
  .trim()
  .transform((val) => val.replace(/[\s()-]/g, ''))
  .refine(
    (val) => E164_PHONE_REGEX.test(val),
    'Phone number must be in valid international E.164 format (e.g. +919876543210)',
  );

export const requestOtpSchema = z.object({
  phoneNumber: phoneNumberSchema,
});

export const verifyOtpSchema = z.object({
  phoneNumber: phoneNumberSchema,
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Verification code must be a 6-digit number'),
});

export const completeProfileSchema = z.object({
  onboardingToken: z.string().min(1, 'onboardingToken is required'),
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters')
    .max(32, 'Username cannot exceed 32 characters')
    .regex(
      USERNAME_REGEX,
      'Username may only contain letters, numbers, underscores, dots, or hyphens',
    )
    .transform((val) => val.toLowerCase()),
  displayName: z
    .string()
    .trim()
    .min(1, 'Display name is required')
    .max(64, 'Display name cannot exceed 64 characters')
    .transform(sanitizePlainText)
    .refine((val) => val.length >= 1, 'Display name cannot be empty after sanitization'),
  avatarUrl: z.url('Invalid avatar URL').max(500).optional(),
});

export type RequestOtpInput = z.infer<typeof requestOtpSchema>;
export type VerifyOtpInput = z.infer<typeof verifyOtpSchema>;
export type CompleteProfileInput = z.infer<typeof completeProfileSchema>;
