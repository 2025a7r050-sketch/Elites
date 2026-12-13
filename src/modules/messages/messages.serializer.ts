import type { Message, MessageType } from '@prisma/client';
import { mediaService } from '../media/media.service';

export interface MessageSenderDto {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  isOnline: boolean;
  lastSeen: Date | null;
}

export type MessageWithSender = Message & {
  sender: MessageSenderDto;
};

export interface SerializedMessage {
  id: string;
  groupId: string;
  senderId: string;
  type: MessageType;
  content: string | null;
  mediaKey: string | null;
  mediaUrl: string | null;
  mediaMimeType: string | null;
  mediaSizeBytes: number | null;
  thumbnailKey: string | null;
  thumbnailUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
  sender: MessageSenderDto;
  clientNonce?: string;
}

export async function serializeMessage(
  message: MessageWithSender,
  clientNonce?: string,
): Promise<SerializedMessage> {
  const [signedMediaUrl, signedThumbnailUrl] = await Promise.all([
    mediaService.getSignedReadUrl(message.mediaUrl),
    mediaService.getSignedReadUrl(message.thumbnailUrl),
  ]);

  return {
    id: message.id,
    groupId: message.groupId,
    senderId: message.senderId,
    type: message.type,
    content: message.content,
    mediaKey: message.mediaUrl,
    mediaUrl: signedMediaUrl,
    mediaMimeType: message.mediaMimeType,
    mediaSizeBytes: message.mediaSizeBytes,
    thumbnailKey: message.thumbnailUrl,
    thumbnailUrl: signedThumbnailUrl,
    createdAt: message.createdAt,
    updatedAt: message.updatedAt,
    sender: message.sender,
    ...(clientNonce !== undefined ? { clientNonce } : {}),
  };
}
