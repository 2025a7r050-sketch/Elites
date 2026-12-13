import { z } from 'zod';

export const ALLOWED_MEDIA_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
] as const;

export type AllowedMediaMimeType = (typeof ALLOWED_MEDIA_MIME_TYPES)[number];

export const presignMediaSchema = z.object({
  groupId: z.uuid('Invalid groupId'),
  fileName: z
    .string()
    .trim()
    .min(1, 'fileName is required')
    .max(255, 'fileName cannot exceed 255 characters')
    .refine(
      (name) => !name.includes('/') && !name.includes('\\') && !name.includes('..') && !name.includes('\0'),
      'fileName contains invalid path characters',
    ),
  mimeType: z.enum(ALLOWED_MEDIA_MIME_TYPES, {
    error: 'Unsupported MIME type. Allowed: jpeg, png, webp, gif, mp4, webm, quicktime',
  }),
  fileSizeBytes: z.number().int().positive('fileSizeBytes must be a positive integer'),
});

export type PresignMediaInput = z.infer<typeof presignMediaSchema>;
