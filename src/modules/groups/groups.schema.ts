import { z } from 'zod';
import { sanitizePlainText } from '../../utils/sanitize';

export const groupParamsSchema = z.object({
  groupId: z.uuid('Invalid groupId'),
});

export const groupMemberParamsSchema = z.object({
  groupId: z.uuid('Invalid groupId'),
  userId: z.uuid('Invalid userId'),
});

export const createGroupSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Group name is required')
    .max(100, 'Group name cannot exceed 100 characters')
    .transform(sanitizePlainText)
    .refine((val) => val.length >= 1, 'Group name cannot be empty after sanitization'),
  description: z
    .string()
    .trim()
    .max(500, 'Group description cannot exceed 500 characters')
    .transform(sanitizePlainText)
    .optional(),
  avatarUrl: z.url('Invalid avatar URL').max(500).optional(),
  memberIds: z
    .array(z.uuid('Each memberId must be a valid UUID'))
    .max(100, 'Cannot add more than 100 initial members at once')
    .optional(),
});

export const addMembersSchema = z
  .union([
    z.object({
      userIds: z
        .array(z.uuid('Each userId must be a valid UUID'))
        .min(1, 'At least one userId is required')
        .max(50, 'Cannot add more than 50 members per request'),
    }),
    z.object({
      userId: z.uuid('Invalid userId'),
    }),
  ])
  .transform((data) => ('userIds' in data ? { userIds: data.userIds } : { userIds: [data.userId] }));

export const updateMemberRoleSchema = z.object({
  role: z.enum(['OWNER', 'ADMIN', 'MEMBER'], {
    error: 'Role must be OWNER, ADMIN, or MEMBER',
  }),
});

export type CreateGroupInput = z.infer<typeof createGroupSchema>;
export type AddMembersInput = z.infer<typeof addMembersSchema>;
export type UpdateMemberRoleInput = z.infer<typeof updateMemberRoleSchema>;
