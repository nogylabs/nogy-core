import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { can, listDiscoverableWorkspaceIds } from '../../../platform/authz/workspace-authz.service.js';
import { diffCanonicalMentions, occurrenceForAddedTarget } from '../../../shared/mentions/mention-diff.js';
import {
  emitTagActivityReference,
  emitUserMentioned,
  type MentionSourceKind,
} from '../../notifications/mention-notification-emitters.js';
import {
  applyTagActivityReference,
  type TagReferenceWarning,
} from '../../relationships/tag-activity-reference.service.js';

export class MentionValidationError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 422, code = 'MENTION_VALIDATION') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export type CommitMentionSideEffectsInput = {
  sourceKind: MentionSourceKind;
  sourceId: string;
  workspaceId: string;
  parentActivityId?: string | null;
  previousMarkdown: string | null | undefined;
  nextMarkdown: string | null | undefined;
  actorUserId: string;
  actorGlobalRole?: string;
  actionId?: string | null;
};

export type CommitMentionSideEffectsResult = {
  mutationId: string;
  addedUserCount: number;
  addedActivityCount: number;
  /** Newly mentioned user ids (for Q788.4 ACTIVITY_COMMENTED suppress). */
  addedUserIds: string[];
  relationshipWarnings: TagReferenceWarning[];
};

async function assertMentionableUserIds(
  workspaceId: string,
  userIds: string[],
): Promise<void> {
  if (userIds.length === 0) return;
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      ownerUserId: true,
      memberships: {
        where: { role: { in: ['GUEST', 'MEMBER', 'MANAGER'] }, userId: { in: userIds } },
        select: { userId: true },
      },
    },
  });
  if (!ws) throw new MentionValidationError('Workspace not found', 404, 'NOT_FOUND');

  const allowed = new Set<string>([ws.ownerUserId, ...ws.memberships.map((m) => m.userId)]);

  const extras = await prisma.user.findMany({
    where: {
      id: { in: userIds },
      lifecycleStatus: 'ACTIVE',
      globalRole: { in: ['ADMIN', 'SYSTEM_ADMIN'] },
    },
    select: { id: true, globalRole: true },
  });
  for (const u of extras) {
    if (await can(u.id, u.globalRole, workspaceId, 'VIEW_ACTIVITIES')) {
      allowed.add(u.id);
    }
  }

  const active = await prisma.user.findMany({
    where: { id: { in: userIds }, lifecycleStatus: 'ACTIVE' },
    select: { id: true },
  });
  const activeSet = new Set(active.map((u) => u.id));

  for (const id of userIds) {
    if (!activeSet.has(id) || !allowed.has(id)) {
      throw new MentionValidationError('One or more mentioned users are not eligible', 422);
    }
  }
}

async function assertReadableActivityIds(
  actorUserId: string,
  actorGlobalRole: string | undefined,
  activityIds: string[],
): Promise<void> {
  if (activityIds.length === 0) return;
  const discoverable = new Set(await listDiscoverableWorkspaceIds(actorUserId, actorGlobalRole));
  const rows = await prisma.activity.findMany({
    where: { id: { in: activityIds } },
    select: { id: true, workspaceId: true },
  });
  if (rows.length !== activityIds.length) {
    throw new MentionValidationError('One or more referenced activities were not found', 422);
  }
  for (const row of rows) {
    if (!discoverable.has(row.workspaceId)) {
      throw new MentionValidationError('One or more referenced activities are not accessible', 422);
    }
    if (!(await can(actorUserId, actorGlobalRole, row.workspaceId, 'VIEW_ACTIVITIES'))) {
      throw new MentionValidationError('One or more referenced activities are not accessible', 422);
    }
  }
}

/**
 * Parse → validate new targets → emit durable intents → apply REFERENCE edges (Q788.7 aware).
 * Must run inside the same Prisma transaction that persists content.
 */
export async function commitMentionSideEffects(
  tx: Prisma.TransactionClient,
  input: CommitMentionSideEffectsInput,
): Promise<CommitMentionSideEffectsResult> {
  const empty: CommitMentionSideEffectsResult = {
    mutationId: '',
    addedUserCount: 0,
    addedActivityCount: 0,
    addedUserIds: [],
    relationshipWarnings: [],
  };
  const previous = input.previousMarkdown ?? '';
  const next = input.nextMarkdown ?? '';
  if (previous === next) return empty;

  const diff = diffCanonicalMentions(previous, next);
  if (diff.addedUserIds.length === 0 && diff.addedActivityIds.length === 0) return empty;

  await assertMentionableUserIds(input.workspaceId, diff.addedUserIds);
  await assertReadableActivityIds(input.actorUserId, input.actorGlobalRole, diff.addedActivityIds);

  const mutationId = randomUUID();

  for (const recipientUserId of diff.addedUserIds) {
    const occurrenceId = occurrenceForAddedTarget(diff, 'user', recipientUserId);
    if (!occurrenceId) continue;
    await emitUserMentioned(tx, {
      sourceKind: input.sourceKind,
      sourceId: input.sourceId,
      workspaceId: input.workspaceId,
      parentActivityId: input.parentActivityId,
      actorUserId: input.actorUserId,
      recipientUserId,
      mutationId,
      episodeId: randomUUID(),
      occurrenceId,
      actionId: input.actionId,
    });
  }

  for (const targetActivityId of diff.addedActivityIds) {
    const occurrenceId = occurrenceForAddedTarget(diff, 'activity', targetActivityId);
    if (!occurrenceId) continue;
    await emitTagActivityReference(tx, {
      sourceKind: input.sourceKind,
      sourceId: input.sourceId,
      workspaceId: input.workspaceId,
      parentActivityId: input.parentActivityId,
      actorUserId: input.actorUserId,
      targetActivityId,
      mutationId,
      occurrenceId,
    });

    // NG-788-P4 — apply edge in the same txn (worker retries only if this fails before commit).
    // Owner lock: permission / other-edge skips are silent (no relationshipWarnings in API).
    await applyTagActivityReference({
      db: tx,
      sourceKind: input.sourceKind,
      sourceId: input.sourceId,
      parentActivityId: input.parentActivityId,
      targetActivityId,
      actorUserId: input.actorUserId,
      actorGlobalRole: input.actorGlobalRole,
    });
  }

  return {
    mutationId,
    addedUserCount: diff.addedUserIds.length,
    addedActivityCount: diff.addedActivityIds.length,
    addedUserIds: [...diff.addedUserIds],
    relationshipWarnings: [],
  };
}
