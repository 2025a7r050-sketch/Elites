import crypto from 'node:crypto';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { prisma } from '../../config/database';
import { env } from '../../config/env';
import { s3Client } from '../../config/s3';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  PayloadTooLargeError,
  UnsupportedMediaTypeError,
} from '../../utils/errors';
import { logger } from '../../utils/logger';
import type { AllowedMediaMimeType, PresignMediaInput } from './media.schema';

export type MediaCategory = 'IMAGE' | 'VIDEO';

interface MimeRule {
  category: MediaCategory;
  ext: string;
  maxBytes: number;
}

const MIME_RULES: Record<AllowedMediaMimeType, MimeRule> = {
  'image/jpeg': { category: 'IMAGE', ext: 'jpg', maxBytes: env.MAX_IMAGE_SIZE_BYTES },
  'image/png': { category: 'IMAGE', ext: 'png', maxBytes: env.MAX_IMAGE_SIZE_BYTES },
  'image/webp': { category: 'IMAGE', ext: 'webp', maxBytes: env.MAX_IMAGE_SIZE_BYTES },
  'image/gif': { category: 'IMAGE', ext: 'gif', maxBytes: env.MAX_IMAGE_SIZE_BYTES },
  'video/mp4': { category: 'VIDEO', ext: 'mp4', maxBytes: env.MAX_VIDEO_SIZE_BYTES },
  'video/webm': { category: 'VIDEO', ext: 'webm', maxBytes: env.MAX_VIDEO_SIZE_BYTES },
  'video/quicktime': { category: 'VIDEO', ext: 'mov', maxBytes: env.MAX_VIDEO_SIZE_BYTES },
};

const UUID_REGEX_PART = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

function isValidMediaKeyForGroup(groupId: string, mediaKey: string, extensions: string[]): boolean {
  const escapedGroupId = groupId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `^groups/${escapedGroupId}/${UUID_REGEX_PART}\\.(${extensions.join('|')})$`,
    'i',
  );
  return pattern.test(mediaKey);
}

function isS3NotFoundError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e.name === 'NotFound' || e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404;
}

export const mediaService = {
  async createPresignedUpload(userId: string, input: PresignMediaInput) {
    const membership = await prisma.groupMember.findUnique({
      where: {
        groupId_userId: {
          groupId: input.groupId,
          userId,
        },
      },
      select: { id: true },
    });

    if (!membership) {
      const groupExists = await prisma.group.findUnique({
        where: { id: input.groupId },
        select: { id: true },
      });
      if (!groupExists) {
        throw new NotFoundError('Group not found');
      }
      throw new ForbiddenError('You must be a member of the group to upload media');
    }

    const rule = MIME_RULES[input.mimeType];
    if (!rule) {
      throw new UnsupportedMediaTypeError('Unsupported media MIME type');
    }

    if (input.fileSizeBytes > rule.maxBytes) {
      throw new PayloadTooLargeError(
        `${rule.category} file exceeds maximum allowed size of ${rule.maxBytes} bytes`,
      );
    }

    const mediaKey = `groups/${input.groupId}/${crypto.randomUUID()}.${rule.ext}`;

    const putCommand = new PutObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: mediaKey,
      ContentType: input.mimeType,
      ContentLength: input.fileSizeBytes,
    });

    const uploadUrl = await getSignedUrl(s3Client, putCommand, {
      expiresIn: env.PRESIGN_PUT_TTL_SECONDS,
    });

    return {
      uploadUrl,
      mediaKey,
      mediaType: rule.category,
      mimeType: input.mimeType,
      fileSizeBytes: input.fileSizeBytes,
      expiresInSeconds: env.PRESIGN_PUT_TTL_SECONDS,
      requiredHeaders: {
        'Content-Type': input.mimeType,
      },
    };
  },

  async verifyUploadedGroupMedia(
    groupId: string,
    mediaKey: string,
    expectedCategory: MediaCategory,
  ): Promise<{ mediaKey: string; mimeType: string; sizeBytes: number }> {
    const allowedExtensions = ['jpg', 'png', 'webp', 'gif', 'mp4', 'webm', 'mov'];
    if (!isValidMediaKeyForGroup(groupId, mediaKey, allowedExtensions)) {
      throw new ForbiddenError('Media key does not belong to this group or is malformed');
    }

    let head;
    try {
      head = await s3Client.send(
        new HeadObjectCommand({
          Bucket: env.S3_BUCKET,
          Key: mediaKey,
        }),
      );
    } catch (error) {
      if (isS3NotFoundError(error)) {
        throw new BadRequestError('Media object not found in storage; upload it before sending');
      }
      logger.error({ err: error, mediaKey, groupId }, 'Failed to verify media object in S3');
      throw new BadRequestError('Unable to verify uploaded media in storage');
    }

    const contentType = head.ContentType?.split(';')[0]?.trim().toLowerCase();
    if (!contentType || !(contentType in MIME_RULES)) {
      throw new UnsupportedMediaTypeError('Stored object has an unsupported Content-Type');
    }

    const rule = MIME_RULES[contentType as AllowedMediaMimeType];
    if (rule.category !== expectedCategory) {
      throw new BadRequestError(
        `Uploaded object MIME type (${contentType}) does not match message type ${expectedCategory}`,
      );
    }

    const sizeBytes = head.ContentLength ?? 0;
    if (sizeBytes <= 0) {
      throw new BadRequestError('Uploaded media object cannot be empty');
    }
    if (sizeBytes > rule.maxBytes) {
      throw new PayloadTooLargeError(
        `Uploaded ${rule.category} exceeds maximum allowed size of ${rule.maxBytes} bytes`,
      );
    }

    return {
      mediaKey,
      mimeType: contentType,
      sizeBytes,
    };
  },

  async verifyUploadedThumbnail(groupId: string, thumbnailKey: string): Promise<string> {
    if (!isValidMediaKeyForGroup(groupId, thumbnailKey, ['jpg', 'png', 'webp'])) {
      throw new ForbiddenError('Thumbnail key does not belong to this group or is malformed');
    }

    let head;
    try {
      head = await s3Client.send(
        new HeadObjectCommand({
          Bucket: env.S3_BUCKET,
          Key: thumbnailKey,
        }),
      );
    } catch (error) {
      if (isS3NotFoundError(error)) {
        throw new BadRequestError('Thumbnail object not found in storage');
      }
      throw new BadRequestError('Unable to verify uploaded thumbnail in storage');
    }

    const contentType = head.ContentType?.split(';')[0]?.trim().toLowerCase();
    if (
      !contentType ||
      !['image/jpeg', 'image/png', 'image/webp'].includes(contentType)
    ) {
      throw new UnsupportedMediaTypeError('Thumbnail must be a JPEG, PNG, or WebP image');
    }

    const sizeBytes = head.ContentLength ?? 0;
    if (sizeBytes <= 0 || sizeBytes > env.MAX_IMAGE_SIZE_BYTES) {
      throw new PayloadTooLargeError('Thumbnail file size is invalid');
    }

    return thumbnailKey;
  },

  async getSignedReadUrl(mediaKey: string | null): Promise<string | null> {
    if (!mediaKey) {
      return null;
    }

    const command = new GetObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: mediaKey,
    });

    return getSignedUrl(s3Client, command, {
      expiresIn: env.PRESIGN_GET_TTL_SECONDS,
    });
  },
};
