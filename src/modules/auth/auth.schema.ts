import { z } from 'zod';
import { sanitizePlainText } from '../../utils/sanitize';

const PASSWORD_COMPLEXITY_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/;
const USERNAME_REGEX = /^[a-zA-Z0-9_.-]+$/;

export const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters')
    .max(32, 'Username cannot exceed 32 characters')
    .regex(USERNAME_REGEX, 'Username may only contain letters, numbers, underscores, dots, or hyphens')
    .transform((val) => val.toLowerCase()),
  email: z
    .email('Invalid email address')
    .trim()
    .max(255)
    .transform((val) => val.toLowerCase()),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password cannot exceed 128 characters')
    .regex(
      PASSWORD_COMPLEXITY_REGEX,
      'Password must include at least one uppercase letter, one lowercase letter, and one digit',
    ),
  displayName: z
    .string()
    .trim()
    .min(1, 'Display name is required')
    .max(64, 'Display name cannot exceed 64 characters')
    .transform(sanitizePlainText)
    .refine((val) => val.length >= 1, 'Display name cannot be empty after sanitization'),
  avatarUrl: z.url('Invalid avatar URL').max(500).optional(),
});

export const loginSchema = z
  .object({
    identifier: z.string().trim().min(1).max(255).optional(),
    email: z.string().trim().min(1).max(255).optional(),
    username: z.string().trim().min(1).max(32).optional(),
    password: z.string().min(1, 'Password is required').max(128),
  })
  .refine((data) => Boolean(data.identifier || data.email || data.username), {
    message: 'Either email, username, or identifier is required',
    path: ['identifier'],
  });

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
