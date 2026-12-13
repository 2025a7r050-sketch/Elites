import type { GroupRole } from '@prisma/client';

export interface AuthenticatedUser {
  id: string;
  username: string;
}

export interface GroupMembershipContext {
  id: string;
  groupId: string;
  userId: string;
  role: GroupRole;
}

export interface ValidatedRequestParts {
  body?: unknown;
  query?: unknown;
  params?: unknown;
}

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      user?: AuthenticatedUser;
      groupMembership?: GroupMembershipContext;
      validated?: ValidatedRequestParts;
    }
  }
}

export {};
