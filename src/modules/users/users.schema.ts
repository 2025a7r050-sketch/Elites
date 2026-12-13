import { z } from 'zod';

export const searchUsersQuerySchema = z.object({
  q: z.string().trim().min(1, 'Search query "q" is required').max(64),
  cursor: z.uuid('Invalid cursor UUID').optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type SearchUsersQuery = z.infer<typeof searchUsersQuerySchema>;
