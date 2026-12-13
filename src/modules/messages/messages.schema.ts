import { z } from 'zod';

export const groupIdParamSchema = z.object({
  groupId: z.uuid('Invalid groupId'),
});

export const messageParamsSchema = z.object({
  groupId: z.uuid('Invalid groupId'),
  messageId: z.uuid('Invalid messageId'),
});

export const listMessagesQuerySchema = z.object({
  cursor: z.uuid('Invalid cursor message ID').optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const sendMessageBodySchema = z
  .object({
    type: z.enum(['TEXT', 'IMAGE', 'VIDEO']).default('TEXT'),
    content: z.string().max(4000, 'Message content cannot exceed 4000 characters').optional(),
    mediaKey: z.string().trim().min(1).max(512).optional(),
    thumbnailKey: z.string().trim().min(1).max(512).optional(),
    clientNonce: z.string().trim().min(1).max(64).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === 'TEXT') {
      if (!data.content || data.content.trim().length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['content'],
          message: 'Text messages must include non-empty content',
        });
      }
      if (data.mediaKey) {
        ctx.addIssue({
          code: 'custom',
          path: ['mediaKey'],
          message: 'TEXT messages cannot include mediaKey',
        });
      }
    } else if (!data.mediaKey) {
      ctx.addIssue({
        code: 'custom',
        path: ['mediaKey'],
        message: `${data.type} messages require a verified mediaKey`,
      });
    }
  });

export const socketSendMessageSchema = sendMessageBodySchema.and(
  z.object({
    groupId: z.uuid('Invalid groupId'),
  }),
);

export const socketDeleteMessageSchema = messageParamsSchema;

export type ListMessagesQuery = z.infer<typeof listMessagesQuerySchema>;
export type SendMessageBody = z.infer<typeof sendMessageBodySchema>;
export type SocketSendMessageInput = z.infer<typeof socketSendMessageSchema>;
