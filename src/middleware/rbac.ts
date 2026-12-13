import type { GroupRole } from '@prisma/client';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import { ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from '../utils/errors';

const uuidSchema = z.uuid();

async function loadGroupMembership(req: Request) {
  if (!req.user) {
    throw new UnauthorizedError();
  }

  const groupId = req.params.groupId;
  const parsedGroupId = uuidSchema.safeParse(groupId);
  if (!parsedGroupId.success) {
    throw new ValidationError('Invalid groupId parameter');
  }

  const membership = await prisma.groupMember.findUnique({
    where: {
      groupId_userId: {
        groupId: parsedGroupId.data,
        userId: req.user.id,
      },
    },
    select: {
      id: true,
      groupId: true,
      userId: true,
      role: true,
    },
  });

  if (!membership) {
    const groupExists = await prisma.group.findUnique({
      where: { id: parsedGroupId.data },
      select: { id: true },
    });

    if (!groupExists) {
      throw new NotFoundError('Group not found');
    }
    throw new ForbiddenError('You are not a member of this group');
  }

  req.groupMembership = membership;
  return membership;
}

export async function requireGroupMember(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  if (!req.groupMembership || req.groupMembership.groupId !== req.params.groupId) {
    await loadGroupMembership(req);
  }
  next();
}

export function requireGroupRole(...allowedRoles: GroupRole[]) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const membership =
      req.groupMembership && req.groupMembership.groupId === req.params.groupId
        ? req.groupMembership
        : await loadGroupMembership(req);

    if (!allowedRoles.includes(membership.role)) {
      throw new ForbiddenError('You do not have permission to perform this action in this group');
    }

    next();
  };
}
