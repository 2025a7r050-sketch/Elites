import { Prisma, type GroupRole } from '@prisma/client';
import { prisma } from '../../config/database';
import { realtimeEmitter } from '../../sockets/emitter';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../utils/errors';
import { PUBLIC_USER_SELECT } from '../auth/auth.service';
import { serializeMessage } from '../messages/messages.serializer';
import { presenceService } from '../users/presence.service';
import type { CreateGroupInput } from './groups.schema';

const ROLE_ORDER: Record<GroupRole, number> = {
  OWNER: 0,
  ADMIN: 1,
  MEMBER: 2,
};

export const groupsService = {
  async createGroup(creatorId: string, input: CreateGroupInput) {
    const uniqueMemberIds = Array.from(
      new Set((input.memberIds ?? []).filter((id) => id !== creatorId)),
    );

    if (uniqueMemberIds.length > 0) {
      const existingUsers = await prisma.user.findMany({
        where: { id: { in: uniqueMemberIds } },
        select: { id: true },
      });

      if (existingUsers.length !== uniqueMemberIds.length) {
        throw new BadRequestError('One or more specified memberIds do not exist');
      }
    }

    const creator = await prisma.user.findUnique({
      where: { id: creatorId },
      select: { id: true, displayName: true },
    });

    if (!creator) {
      throw new NotFoundError('Creator account not found');
    }

    const result = await prisma.$transaction(async (tx) => {
      const group = await tx.group.create({
        data: {
          name: input.name,
          description: input.description ?? null,
          avatarUrl: input.avatarUrl ?? null,
          createdById: creatorId,
          members: {
            create: [
              { userId: creatorId, role: 'OWNER' },
              ...uniqueMemberIds.map((userId) => ({
                userId,
                role: 'MEMBER' as const,
              })),
            ],
          },
        },
        include: {
          members: {
            include: {
              user: { select: PUBLIC_USER_SELECT },
            },
          },
        },
      });

      const systemMessage = await tx.message.create({
        data: {
          groupId: group.id,
          senderId: creatorId,
          type: 'SYSTEM',
          content: `${creator.displayName} created the group`,
        },
        include: {
          sender: { select: PUBLIC_USER_SELECT },
        },
      });

      return { group, systemMessage };
    });

    const allMemberIds = [creatorId, ...uniqueMemberIds];
    await realtimeEmitter.joinUsersToGroupRoom(result.group.id, allMemberIds);

    const serializedSystemMessage = await serializeMessage(result.systemMessage);
    realtimeEmitter.emitMemberAdded(result.group.id, {
      groupId: result.group.id,
      addedBy: creatorId,
      members: result.group.members,
    });
    realtimeEmitter.emitNewMessage(result.group.id, serializedSystemMessage);

    return {
      ...result.group,
      lastMessage: serializedSystemMessage,
    };
  },

  async listUserGroups(userId: string) {
    const groups = await prisma.group.findMany({
      where: {
        members: {
          some: { userId },
        },
      },
      include: {
        members: {
          where: { userId },
          select: { role: true, joinedAt: true },
        },
        _count: {
          select: { members: true },
        },
        messages: {
          where: { deletedAt: null },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
          include: {
            sender: { select: PUBLIC_USER_SELECT },
          },
        },
      },
    });

    const formatted = await Promise.all(
      groups.map(async (group) => {
        const latestMsg = group.messages[0] ?? null;
        const lastMessage = latestMsg ? await serializeMessage(latestMsg) : null;
        const myMembership = group.members[0];

        return {
          id: group.id,
          name: group.name,
          description: group.description,
          avatarUrl: group.avatarUrl,
          createdById: group.createdById,
          createdAt: group.createdAt,
          updatedAt: group.updatedAt,
          myRole: myMembership?.role ?? 'MEMBER',
          joinedAt: myMembership?.joinedAt ?? group.createdAt,
          memberCount: group._count.members,
          lastMessage,
        };
      }),
    );

    formatted.sort((a, b) => {
      const aTime = (a.lastMessage?.createdAt ?? a.createdAt).getTime();
      const bTime = (b.lastMessage?.createdAt ?? b.createdAt).getTime();
      return bTime - aTime;
    });

    return formatted;
  },

  async getGroupDetails(groupId: string) {
    const group = await prisma.group.findUnique({
      where: { id: groupId },
      include: {
        members: {
          include: {
            user: { select: PUBLIC_USER_SELECT },
          },
          orderBy: { joinedAt: 'asc' },
        },
      },
    });

    if (!group) {
      throw new NotFoundError('Group not found');
    }

    const userIds = group.members.map((m) => m.userId);
    const onlineMap = await presenceService.getOnlineStatusMap(userIds);

    const members = group.members
      .map((member) => ({
        id: member.id,
        groupId: member.groupId,
        userId: member.userId,
        role: member.role,
        joinedAt: member.joinedAt,
        user: {
          ...member.user,
          isOnline: onlineMap.get(member.userId) ?? member.user.isOnline,
        },
      }))
      .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);

    return {
      id: group.id,
      name: group.name,
      description: group.description,
      avatarUrl: group.avatarUrl,
      createdById: group.createdById,
      createdAt: group.createdAt,
      updatedAt: group.updatedAt,
      memberCount: members.length,
      members,
    };
  },

  async addMembers(groupId: string, actorId: string, userIds: string[]) {
    const uniqueUserIds = Array.from(new Set(userIds));

    const existingUsers = await prisma.user.findMany({
      where: { id: { in: uniqueUserIds } },
      select: { id: true, displayName: true },
    });

    if (existingUsers.length !== uniqueUserIds.length) {
      throw new BadRequestError('One or more specified users do not exist');
    }

    const actor = await prisma.user.findUnique({
      where: { id: actorId },
      select: { displayName: true },
    });

    const result = await prisma.$transaction(async (tx) => {
      const existingMembers = await tx.groupMember.findMany({
        where: {
          groupId,
          userId: { in: uniqueUserIds },
        },
        select: { userId: true },
      });

      const existingSet = new Set(existingMembers.map((m) => m.userId));
      const newUserIds = uniqueUserIds.filter((id) => !existingSet.has(id));

      if (newUserIds.length === 0) {
        throw new ConflictError('All specified users are already members of this group');
      }

      await tx.groupMember.createMany({
        data: newUserIds.map((userId) => ({
          groupId,
          userId,
          role: 'MEMBER',
        })),
        skipDuplicates: true,
      });

      const addedMembers = await tx.groupMember.findMany({
        where: {
          groupId,
          userId: { in: newUserIds },
        },
        include: {
          user: { select: PUBLIC_USER_SELECT },
        },
      });

      const addedNames = addedMembers.map((m) => m.user.displayName).join(', ');
      const actorName = actor?.displayName ?? 'An admin';

      const systemMessage = await tx.message.create({
        data: {
          groupId,
          senderId: actorId,
          type: 'SYSTEM',
          content: `${actorName} added ${addedNames} to the group`,
        },
        include: {
          sender: { select: PUBLIC_USER_SELECT },
        },
      });

      return { addedMembers, newUserIds, systemMessage };
    });

    await realtimeEmitter.joinUsersToGroupRoom(groupId, result.newUserIds);

    const serializedSystemMessage = await serializeMessage(result.systemMessage);
    realtimeEmitter.emitMemberAdded(groupId, {
      groupId,
      addedBy: actorId,
      members: result.addedMembers,
    });
    realtimeEmitter.emitNewMessage(groupId, serializedSystemMessage);

    return {
      addedMembers: result.addedMembers,
    };
  },

  async removeMember(
    groupId: string,
    actor: { userId: string; role: GroupRole },
    targetUserId: string,
  ) {
    const isSelfLeave = actor.userId === targetUserId;

    if (!isSelfLeave && actor.role !== 'OWNER' && actor.role !== 'ADMIN') {
      throw new ForbiddenError('Only group owners or admins can remove other members');
    }

    const result = await prisma.$transaction(
      async (tx) => {
        const targetMember = await tx.groupMember.findUnique({
          where: {
            groupId_userId: {
              groupId,
              userId: targetUserId,
            },
          },
          include: {
            user: { select: { id: true, displayName: true } },
          },
        });

        if (!targetMember) {
          throw new NotFoundError('Target user is not a member of this group');
        }

        if (!isSelfLeave && actor.role === 'ADMIN' && targetMember.role !== 'MEMBER') {
          throw new ForbiddenError('Admins cannot remove owners or other admins');
        }

        if (targetMember.role === 'OWNER') {
          const ownerCount = await tx.groupMember.count({
            where: {
              groupId,
              role: 'OWNER',
            },
          });

          if (ownerCount <= 1) {
            throw new ConflictError(
              'Cannot remove the last owner without transferring ownership first',
            );
          }
        }

        await tx.groupMember.delete({
          where: {
            groupId_userId: {
              groupId,
              userId: targetUserId,
            },
          },
        });

        const actorUser = isSelfLeave
          ? targetMember.user
          : await tx.user.findUnique({
              where: { id: actor.userId },
              select: { displayName: true },
            });

        const systemContent = isSelfLeave
          ? `${targetMember.user.displayName} left the group`
          : `${actorUser?.displayName ?? 'An admin'} removed ${targetMember.user.displayName} from the group`;

        const systemMessage = await tx.message.create({
          data: {
            groupId,
            senderId: actor.userId,
            type: 'SYSTEM',
            content: systemContent,
          },
          include: {
            sender: { select: PUBLIC_USER_SELECT },
          },
        });

        return { systemMessage };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    const serializedSystemMessage = await serializeMessage(result.systemMessage);
    realtimeEmitter.emitMemberRemoved(groupId, {
      groupId,
      userId: targetUserId,
      removedBy: actor.userId,
      isSelfLeave,
    });
    realtimeEmitter.emitNewMessage(groupId, serializedSystemMessage);
    await realtimeEmitter.leaveUserFromGroupRoom(groupId, targetUserId);

    return {
      groupId,
      userId: targetUserId,
      removed: true,
    };
  },

  async updateMemberRole(
    groupId: string,
    actorId: string,
    targetUserId: string,
    newRole: GroupRole,
  ) {
    const result = await prisma.$transaction(
      async (tx) => {
        const targetMember = await tx.groupMember.findUnique({
          where: {
            groupId_userId: {
              groupId,
              userId: targetUserId,
            },
          },
          include: {
            user: { select: PUBLIC_USER_SELECT },
          },
        });

        if (!targetMember) {
          throw new NotFoundError('Target user is not a member of this group');
        }

        if (targetMember.role === newRole) {
          return {
            member: targetMember,
            systemMessage: null,
          };
        }

        if (targetMember.role === 'OWNER' && newRole !== 'OWNER') {
          const ownerCount = await tx.groupMember.count({
            where: {
              groupId,
              role: 'OWNER',
            },
          });

          if (ownerCount <= 1) {
            throw new ConflictError(
              'Cannot demote the last owner. Promote another member to OWNER first.',
            );
          }
        }

        const updatedMember = await tx.groupMember.update({
          where: {
            groupId_userId: {
              groupId,
              userId: targetUserId,
            },
          },
          data: { role: newRole },
          include: {
            user: { select: PUBLIC_USER_SELECT },
          },
        });

        const systemMessage = await tx.message.create({
          data: {
            groupId,
            senderId: actorId,
            type: 'SYSTEM',
            content: `${updatedMember.user.displayName}'s role was changed to ${newRole}`,
          },
          include: {
            sender: { select: PUBLIC_USER_SELECT },
          },
        });

        return {
          member: updatedMember,
          systemMessage,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    if (result.systemMessage) {
      const serializedSystemMessage = await serializeMessage(result.systemMessage);
      realtimeEmitter.emitMemberRoleUpdated(groupId, {
        groupId,
        userId: targetUserId,
        role: newRole,
        updatedBy: actorId,
      });
      realtimeEmitter.emitNewMessage(groupId, serializedSystemMessage);
    }

    return result.member;
  },
};
