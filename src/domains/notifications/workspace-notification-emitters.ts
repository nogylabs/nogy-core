import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import { emitPendingDomainEvent } from './domain-event.service.js';

export async function emitWorkspaceUserAdded(
  tx: Prisma.TransactionClient,
  input: { workspaceId: string; actorUserId: string; affectedUserId: string; role: string },
) {
  return emitPendingDomainEvent(tx, {
    type: 'WORKSPACE_USER_ADDED',
    integrationEventId: randomUUID(),
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    payload: { affectedUserId: input.affectedUserId, role: input.role },
  });
}

export async function emitWorkspaceUserRemoved(
  tx: Prisma.TransactionClient,
  input: { workspaceId: string; actorUserId: string; affectedUserId: string },
) {
  return emitPendingDomainEvent(tx, {
    type: 'WORKSPACE_USER_REMOVED',
    integrationEventId: randomUUID(),
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    payload: { affectedUserId: input.affectedUserId },
  });
}

export async function emitWorkspaceRoleChanged(
  tx: Prisma.TransactionClient,
  input: {
    workspaceId: string;
    actorUserId: string;
    affectedUserId: string;
    previousRole: string;
    newRole: string;
  },
) {
  if (input.previousRole === input.newRole) return null;
  return emitPendingDomainEvent(tx, {
    type: 'WORKSPACE_ROLE_CHANGED',
    integrationEventId: randomUUID(),
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    payload: {
      affectedUserId: input.affectedUserId,
      previousRole: input.previousRole,
      newRole: input.newRole,
    },
  });
}

export async function emitWorkspaceOwnerChanged(
  tx: Prisma.TransactionClient,
  input: { workspaceId: string; actorUserId: string; previousOwnerUserId: string; newOwnerUserId: string },
) {
  return emitPendingDomainEvent(tx, {
    type: 'WORKSPACE_OWNER_CHANGED',
    integrationEventId: randomUUID(),
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    payload: {
      previousOwnerUserId: input.previousOwnerUserId,
      newOwnerUserId: input.newOwnerUserId,
    },
  });
}
