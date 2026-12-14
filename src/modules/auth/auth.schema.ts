import { z } from 'zod';
import { sanitizePlainText } from '../../utils/sanitize';

const USERNAME_REGEX = /^[a-zA-Z0-9_.-]+$/;

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(
    z
      .email('Please enter a valid email address')
      .max(255, 'Email address cannot exceed 255 characters'),
  );

export const requestOtpSchema = z.object({
  email: emailSchema,
});

export const verifyOtpSchema = z.object({
  email: emailSchema,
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

export const googleSignInSchema = z.object({
  idToken: z
    .string()
    .trim()
    .min(10, 'Invalid Google ID token')
    .max(4096, 'Google ID token is too long'),
});

export type RequestOtpInput = z.infer<typeof requestOtpSchema>;
export type VerifyOtpInput = z.infer<typeof verifyOtpSchema>;
export type CompleteProfileInput = z.infer<typeof completeProfileSchema>;
export type GoogleSignInInput = z.infer<typeof googleSignInSchema>;
