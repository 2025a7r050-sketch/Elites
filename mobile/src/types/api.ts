export type GroupRole = 'OWNER' | 'ADMIN' | 'MEMBER';
export type MessageType = 'TEXT' | 'IMAGE' | 'VIDEO' | 'SYSTEM';

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  isOnline: boolean;
  lastSeen: string | null;
}

export interface AuthUser extends PublicUser {
  email: string;
  emailVerified?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MessageDto {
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
  createdAt: string;
  updatedAt: string;
  sender: PublicUser;
  clientNonce?: string;
}

export interface GroupSummary {
  id: string;
  name: string;
  description: string | null;
  avatarUrl: string | null;
  createdById: string;
  createdAt: string;
  updatedAt: string;
  myRole: GroupRole;
  joinedAt: string;
  memberCount: number;
  lastMessage: MessageDto | null;
}

export interface GroupMemberDto {
  id: string;
  groupId: string;
  userId: string;
  role: GroupRole;
  joinedAt: string;
  user: PublicUser;
}

export interface GroupDetails {
  id: string;
  name: string;
  description: string | null;
  avatarUrl: string | null;
  createdById: string;
  createdAt: string;
  updatedAt: string;
  memberCount: number;
  members: GroupMemberDto[];
}

export interface PresignMediaResponse {
  uploadUrl: string;
  mediaKey: string;
  mediaType: 'IMAGE' | 'VIDEO';
  mimeType: string;
  fileSizeBytes: number;
  expiresInSeconds: number;
  requiredHeaders: Record<string, string>;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}
