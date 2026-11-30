import { Router } from 'express';
import { ActivityEventType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { authenticateToken, requireActivityPermission } from '../../../platform/auth/auth-middleware.js';
import { assertActivitiesPermission, assertActivityPermission, assertWorkspacePermission } from '../../../platform/authz/activity-authz.js';
import { generateJiraRank, getHighestRank, calculateRankBetween } from '../lib/rank.js';
import { buildCompletionEvents, createActivityEvent, isDoneStatus } from '../services/activity-events.service.js';
import { propagateParentStoryStatusFromAgentTask } from '../core/parent-status-propagation.js';
import {
  emitActivityAssigned,
  emitActivityCompleted,
  emitActivityCreated,
  emitActivityDeleted,
  emitActivityStatusChange,
} from '../../notifications/activity-notification-emitters.js';
import { enrichActivityShallowUsers } from '../../identity/user-avatar-enrichment.service.js';
import {
  createActivityRecord,
  timedPrismaTransaction,
} from '../services/activity-create.service.js';
import { allocateNextActivityKey } from '../services/activity-key-allocation.service.js';
import { buildActivityExcerpt } from '../../search/services/search-document.service.js';
import { touchActivityRecency } from '../services/activity-recency.service.js';
import {
  assertPriorityOptionInEffectiveScheme,
  getDefaultPriorityOptionForWorkspace,
} from '../../priorities/priority-scheme.service.js';
import { resolveInitialActivityStatusForWorkspaceType } from '../services/resolve-initial-activity-status.service.js';
import { applyActivityTypeChange } from '../services/activity-type-change.service.js';
import { incrementActivityTypeUsage } from '../../workspaces/services/workspace-metadata.js';
import { syncActivitySprintMemberships } from '../services/activity-sprint-field.service.js';
import { SprintServiceError } from '../../boards/shared/sprints.service.js';
import { updateActivityFieldsShared } from '../services/update-activity-fields.shared.js';
import { purgeArchivedActivity, ActivityArchiveError } from '../services/activity-archive.service.js';
import { assertDeleteArchivedItems } from '../../../platform/authz/archive-authz.js';
import { assertCan } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import {
  listMoveTargetWorkspaces,
  moveActivitiesToWorkspace,
} from '../services/activity-move-workspace.service.js';

/**
 * Coerce activity planning dates for Prisma `DateTime`.
 * UI and curl often send calendar `YYYY-MM-DD`; Prisma requires a full ISO instant — normalize to UTC midnight.
 * Also accepts full ISO-8601 datetime strings.
 */
function coerceActivityPlanningDateTime(input: unknown): Date | null | 'invalid' {
  if (input == null || input === '') return null;
  if (input instanceof Date) {
    return Number.isNaN(input.getTime()) ? 'invalid' : input;
  }
  if (typeof input !== 'string') return 'invalid';
  const trimmed = input.trim();
  if (!trimmed) return null;
  const ymd = trimmed.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    const d = new Date(`${ymd}T00:00:00.000Z`);
    return Number.isNaN(d.getTime()) ? 'invalid' : d;
  }
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? 'invalid' : d;
}

const router = Router();

// GET /api/activities/move-targets — workspaces where the viewer can CREATE_ACTIVITIES (NGB-065)
router.get('/move-targets', authenticateToken, async (req, res) => {
  try {
    const actorId = (req as any).user.userId as string;
    const actorRole = (req as any).user.globalRole as string | undefined;
    const workspaces = await listMoveTargetWorkspaces(actorId, actorRole);
    return res.json({ workspaces });
  } catch (error) {
    console.error('List move targets error:', error);
    return res.status(500).json({ error: 'Failed to list move targets' });
  }
});

// POST /api/activities/move-to-workspace — true move; same id, new key (NGB-065)
router.post('/move-to-workspace', authenticateToken, async (req, res) => {
  try {
    const actorId = (req as any).user.userId as string;
    const actorRole = (req as any).user.globalRole as string | undefined;
    const body = (req.body || {}) as {
      activityIds?: unknown;
      targetWorkspaceId?: unknown;
      activityTypeId?: unknown;
      statusId?: unknown;
      parentId?: unknown;
    };
    const activityIds = Array.isArray(body.activityIds)
      ? body.activityIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
    const parentId =
      body.parentId === null || body.parentId === ''
        ? null
        : typeof body.parentId === 'string'
          ? body.parentId
          : undefined;
    const result = await moveActivitiesToWorkspace({
      activityIds,
      targetWorkspaceId: typeof body.targetWorkspaceId === 'string' ? body.targetWorkspaceId : '',
      activityTypeId: typeof body.activityTypeId === 'string' ? body.activityTypeId : '',
      statusId: typeof body.statusId === 'string' ? body.statusId : '',
      parentId,
      actorId,
      actorRole,
    });
    return res.json(result);
  } catch (error) {
    if (error instanceof WorkspaceAuthzError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('Move to workspace error:', error);
    return res.status(500).json({ error: 'Failed to move activities' });
  }
});

// POST /api/activities/:id/clone - Clone activity (optionally subtree and attachments)
router.post('/:id/clone', authenticateToken, requireActivityPermission('VIEW_ACTIVITIES'), requireActivityPermission('CREATE_ACTIVITIES'), async (req, res) => {
  try {
    const { id } = req.params;
    const {
      summary,
      description,
      withChildren = false,
      withAttachments = false,
    } = (req.body || {}) as {
      summary?: string;
      description?: string | null;
      withChildren?: boolean;
      withAttachments?: boolean;
    };

    const currentUserId = (req as any).user.userId as string;

    const source = await prisma.activity.findUnique({
      where: { id },
      select: {
        id: true,
        workspaceId: true,
        activityTypeId: true,
        currentStatusId: true,
        assigneeId: true,
        summary: true,
        description: true,
        estimateMode: true,
        estimateMinutes: true,
        trackingMode: true,
        effectiveEstimateMinutes: true,
        workspace: {
          select: {
            slug: true,
            screenSchemeId: true,
            _count: { select: { activities: true } },
          },
        },
      },
    });

    if (!source) return res.status(404).json({ error: 'Activity not found' });
    if (!source.workspace.screenSchemeId) {
      return res.status(400).json({ error: 'Workspace must have a Screen Scheme configured before cloning activities' });
    }

    const allInWorkspace = withChildren
      ? await prisma.activity.findMany({
          where: { workspaceId: source.workspaceId },
          select: {
            id: true,
            parentId: true,
            activityTypeId: true,
            currentStatusId: true,
            assigneeId: true,
            summary: true,
            description: true,
            estimateMode: true,
            estimateMinutes: true,
            trackingMode: true,
            effectiveEstimateMinutes: true,
          },
        })
      : [];

    const childrenByParent = new Map<string, typeof allInWorkspace>();
    if (withChildren) {
      allInWorkspace.forEach((a) => {
        if (!a.parentId) return;
        const arr = childrenByParent.get(a.parentId) || [];
        arr.push(a);
        childrenByParent.set(a.parentId, arr);
      });
    }

    const toClone: Array<{
      srcId: string;
      srcParentId: string | null;
      activityTypeId: string;
      currentStatusId: string;
      assigneeId: string | null;
      summary: string;
      description: string | null;
      estimateMode: 'MANUAL' | 'ROLLUP' | null;
      estimateMinutes: number | null;
      trackingMode: 'AUTOMATIC' | 'MANUAL_ONLY' | 'ROLLUP_ONLY';
      effectiveEstimateMinutes: number | null;
    }> = [];

    const walk = (srcId: string, srcParentId: string | null) => {
      const row =
        srcId === source.id
          ? {
              id: source.id,
              parentId: source ? null : null,
              activityTypeId: source.activityTypeId,
              currentStatusId: source.currentStatusId,
              assigneeId: source.assigneeId || null,
              summary: source.summary,
              description: source.description || null,
              estimateMode: source.estimateMode,
              estimateMinutes: source.estimateMinutes,
              trackingMode: source.trackingMode,
              effectiveEstimateMinutes: source.effectiveEstimateMinutes,
            }
          : allInWorkspace.find((a) => a.id === srcId);
      if (!row) return;
      toClone.push({
        srcId: row.id,
        srcParentId,
        activityTypeId: row.activityTypeId,
        currentStatusId: row.currentStatusId,
        assigneeId: row.assigneeId || null,
        summary: row.summary,
        description: row.description || null,
        estimateMode: (row as any).estimateMode ?? 'MANUAL',
        estimateMinutes: (row as any).estimateMinutes ?? null,
        trackingMode: (row as any).trackingMode ?? 'AUTOMATIC',
        effectiveEstimateMinutes: (row as any).effectiveEstimateMinutes ?? null,
      });
      const kids = childrenByParent.get(row.id) || [];
      kids.forEach((k) => walk(k.id, row.id));
    };

    walk(source.id, null);

    const created = await prisma.$transaction(async (tx) => {
      const existingActivities = await tx.activity.findMany({
        where: { workspaceId: source.workspaceId },
        select: { rank: true },
        orderBy: { rank: 'desc' },
        take: 1,
      });
      const existingRanks = existingActivities.map((a) => a.rank).filter((r) => r !== null) as string[];
      let nextRank = getHighestRank(existingRanks);

      const idMap = new Map<string, string>();

      for (const item of toClone) {
        const isRoot = item.srcId === source.id;
        const newKey = await allocateNextActivityKey(tx, source.workspace.slug, source.workspaceId);
        const newSummary = isRoot
          ? (summary && summary.trim() ? summary.trim() : `${item.summary} (clone)`)
          : `${item.summary} (clone)`;
        const newDescription = isRoot
          ? (description !== undefined ? (description || null) : item.description)
          : item.description;

        const newParentId = item.srcParentId ? idMap.get(item.srcParentId) || null : null;

        const createdRow = await tx.activity.create({
          data: {
            key: newKey,
            workspaceId: source.workspaceId,
            activityTypeId: item.activityTypeId,
            currentStatusId: item.currentStatusId,
            summary: newSummary,
            description: newDescription,
            descriptionSearchExcerpt: buildActivityExcerpt(newDescription),
            creatorId: currentUserId,
            reporterId: currentUserId,
            assigneeId: item.assigneeId,
            parentId: newParentId,
            rank: nextRank,
            estimateMode: item.estimateMode ?? 'MANUAL',
            estimateMinutes: item.estimateMinutes,
            trackingMode: item.trackingMode ?? 'AUTOMATIC',
            effectiveEstimateMinutes: item.effectiveEstimateMinutes,
          },
          select: { id: true, key: true, summary: true, workspaceId: true, reporterId: true, assigneeId: true },
        });

        idMap.set(item.srcId, createdRow.id);

        await createActivityEvent(tx, {
          activityId: createdRow.id,
          actorId: currentUserId,
          type: ActivityEventType.CREATED,
          meta: { key: createdRow.key, clonedFromId: source.id },
        });

        await emitActivityCreated(tx, {
          activityId: createdRow.id,
          workspaceId: createdRow.workspaceId,
          key: createdRow.key,
          summary: createdRow.summary,
          reporterId: createdRow.reporterId,
          assigneeId: createdRow.assigneeId,
          actorUserId: currentUserId,
        });

        // bump rank for subsequent inserts (keeps deterministic ordering)
        nextRank = getHighestRank([nextRank]);
      }

      const newRootId = idMap.get(source.id)!;

      if (withAttachments) {
        const links = await tx.storedFileLink.findMany({
          where: {
            ownerType: 'ACTIVITY',
            ownerId: source.id,
            kind: 'ATTACHMENT',
          },
          select: {
            fileId: true,
            position: true,
            isPrimary: true,
          },
        });

        for (const l of links) {
          await tx.storedFileLink.create({
            data: {
              fileId: l.fileId,
              ownerType: 'ACTIVITY',
              ownerId: newRootId,
              kind: 'ATTACHMENT',
              position: l.position,
              isPrimary: l.isPrimary,
            },
          });
        }
      }

      return { rootId: newRootId };
    });

    return res.json({ ok: true, id: created.rootId });
  } catch (error) {
    console.error('Clone activity error:', error);
    return res.status(500).json({ error: 'Failed to clone activity' });
  }
});

// PATCH /api/activities/:id/sprint-memberships — sync SprintActivity rows (NG-402-P1)
router.patch('/:id/sprint-memberships', authenticateToken, requireActivityPermission('EDIT_ACTIVITIES'), async (req, res) => {
  try {
    const { id } = req.params;
    const body = (req.body || {}) as { addSprintIds?: string[]; removeSprintIds?: string[] };
    const actorUserId = (req as any).user.userId as string;

    const activity = await prisma.activity.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!activity) return res.status(404).json({ error: 'Activity not found' });

    const value = await syncActivitySprintMemberships(
      id,
      {
        addSprintIds: Array.isArray(body.addSprintIds) ? body.addSprintIds : [],
        removeSprintIds: Array.isArray(body.removeSprintIds) ? body.removeSprintIds : [],
      },
      actorUserId,
    );
    return res.json({ value });
  } catch (err) {
    if (err instanceof SprintServiceError) {
      return res.status(err.statusCode).json({ error: err.message, code: err.code });
    }
    console.error('Sync sprint memberships error:', err);
    return res.status(500).json({ error: 'Failed to update sprint memberships' });
  }
});

// POST /api/activities/:id/children - Create a child activity (optional activityTypeId)
router.post('/:id/children', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { summary, activityTypeId } = req.body as { summary?: string; activityTypeId?: string };

    if (!summary || !summary.trim()) {
      return res.status(400).json({ error: 'summary is required' });
    }

    const parent = await prisma.activity.findUnique({
      where: { id },
      select: {
        id: true,
        workspaceId: true,
        activityTypeId: true,
        workspace: {
          select: {
            slug: true,
            screenSchemeId: true,
            activityTypeSchemeId: true,
            _count: { select: { activities: true } },
          },
        },
      },
    });

    if (!parent) return res.status(404).json({ error: 'Parent activity not found' });

    const actorId = (req as any).user.userId as string;
    const actorRole = (req as any).user.globalRole as string | undefined;
    try {
      await assertCan(actorId, actorRole, parent.workspaceId, 'CREATE_ACTIVITIES', { directResource: true });
    } catch (err) {
      if (err instanceof WorkspaceAuthzError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      throw err;
    }

    if (!parent.workspace.screenSchemeId) {
      return res.status(400).json({ error: 'Workspace must have a Screen Scheme configured before creating activities' });
    }
    if (!parent.workspace.activityTypeSchemeId) {
      return res.status(400).json({ error: 'Workspace must have an Activity Type Scheme configured before creating child activities' });
    }

    // Find parent's level in scheme
    const parentAssignment = await prisma.activityTypeSchemeAssignment.findFirst({
      where: {
        typeId: parent.activityTypeId,
        schemeLevel: { schemeId: parent.workspace.activityTypeSchemeId },
      },
      include: { schemeLevel: true },
    });

    if (!parentAssignment) {
      return res.status(400).json({ error: 'Parent activity type not available in this workspace scheme' });
    }

    const childLevel = parentAssignment.schemeLevel.level - 1;
    if (childLevel < 0) {
      return res.status(400).json({ error: 'Parent activity type has no allowed child level' });
    }

    const childAssignments = await prisma.activityTypeSchemeAssignment.findMany({
      where: {
        schemeLevel: {
          schemeId: parent.workspace.activityTypeSchemeId,
          level: childLevel,
        },
      },
      orderBy: { orderIndex: 'asc' },
      select: { typeId: true },
    });

    if (childAssignments.length === 0) {
      return res.status(400).json({ error: 'No activity type configured for child level' });
    }

    let resolvedTypeId = childAssignments[0].typeId;
    if (activityTypeId) {
      const match = childAssignments.find((a) => a.typeId === activityTypeId);
      if (!match) {
        return res.status(400).json({ error: 'activityTypeId is not allowed for child level' });
      }
      resolvedTypeId = match.typeId;
    }

    const currentUserId = (req as any).user.userId;
    const reporterId = currentUserId;

    const resolvedInitial = await resolveInitialActivityStatusForWorkspaceType({
      workspaceId: parent.workspaceId,
      activityTypeId: resolvedTypeId,
    });
    const todoStatus = await prisma.activityStatus.findFirst({ where: { key: 'TODO' } });
    const preferredStatusId = resolvedInitial?.id ?? todoStatus?.id;
    if (!preferredStatusId) {
      return res.status(500).json({ error: 'Default status not found. Please seed activity statuses.' });
    }
    const initialStatusRow =
      (await prisma.activityStatus.findUnique({ where: { id: preferredStatusId } })) ?? todoStatus;
    if (!initialStatusRow) {
      return res.status(500).json({ error: 'Default status not found. Please seed activity statuses.' });
    }

    const existingActivities = await prisma.activity.findMany({
      where: { workspaceId: parent.workspaceId },
      select: { rank: true },
      orderBy: { rank: 'desc' },
      take: 1,
    });
    const existingRanks = existingActivities.map((a) => a.rank).filter((r) => r !== null) as string[];
    const newRank = getHighestRank(existingRanks);
    const completedAt = isDoneStatus(initialStatusRow) ? new Date() : null;

    const { resolveCreateDefaults } = await import(
      '../services/time-tracking/estimate-rollup.service.js'
    );
    const timeDefaults = await resolveCreateDefaults({
      workspaceId: parent.workspaceId,
      activityTypeId: resolvedTypeId,
    });

    const created = await prisma.$transaction(async (tx) => {
      const activityKey = await allocateNextActivityKey(
        tx,
        parent.workspace.slug,
        parent.workspaceId,
      );
      const row = await tx.activity.create({
        data: {
          key: activityKey,
          workspaceId: parent.workspaceId,
          activityTypeId: resolvedTypeId,
          currentStatusId: initialStatusRow.id,
          summary: summary.trim(),
          creatorId: currentUserId,
          reporterId,
          parentId: parent.id,
          rank: newRank,
          completedAt,
          estimateMode: timeDefaults.estimateMode,
          estimateMinutes: timeDefaults.estimateMinutes,
          trackingMode: timeDefaults.trackingMode,
          effectiveEstimateMinutes:
            timeDefaults.estimateMode === 'MANUAL' ? timeDefaults.estimateMinutes : null,
        },
        select: {
          id: true,
          key: true,
          summary: true,
          workspaceId: true,
          reporterId: true,
          assigneeId: true,
          updatedAt: true,
          parentId: true,
          activityType: { select: { key: true, name: true, icon: true, color: true } },
          assignee: { select: { id: true, email: true, fullName: true } },
          reporter: { select: { id: true, email: true, fullName: true } },
          currentStatus: { select: { id: true, key: true, name: true, color: true, category: true } },
          priorityOption: { select: { id: true, key: true, name: true, color: true, weight: true } },
        },
      });
      await emitActivityCreated(tx, {
        activityId: row.id,
        workspaceId: row.workspaceId,
        key: row.key,
        summary: row.summary,
        reporterId: row.reporterId,
        assigneeId: row.assigneeId,
        actorUserId: currentUserId,
      });
      return row;
    });

    await enrichActivityShallowUsers(created);
    res.json(created);
  } catch (error) {
    console.error('Create child activity error:', error);
    res.status(500).json({ error: 'Failed to create child activity' });
  }
});

// POST /api/activities/:id/link-children — same-WS eligible + Portfolio leaf bridge (NG-779-P7.1, best-effort)
router.post(
  '/:id/link-children',
  authenticateToken,
  requireActivityPermission('EDIT_ACTIVITIES'),
  async (req, res) => {
    try {
      const { id: parentId } = req.params;
      const actorId = (req as any).user.userId as string;
      const globalRole = (req as any).user.globalRole as string | undefined;
      const body = (req.body || {}) as { activityIds?: unknown };
      const activityIds = Array.isArray(body.activityIds)
        ? [...new Set(body.activityIds.filter((x): x is string => typeof x === 'string' && x.length > 0))]
        : [];

      if (!activityIds.length) {
        return res.status(400).json({ error: 'activityIds must be a non-empty array' });
      }
      if (activityIds.length > 50) {
        return res.status(400).json({ error: 'activityIds exceeds maximum of 50' });
      }

      const {
        resolveLinkChildParent,
        linkOneChildToParent,
      } = await import('../services/link-subworkspace-children.service.js');
      const { CrossWorkspaceParentError } = await import(
        '../services/cross-workspace-parent.validation.js'
      );

      let parentWorkspaceId: string;
      try {
        ({ workspaceId: parentWorkspaceId } = await resolveLinkChildParent(parentId));
      } catch (err: unknown) {
        if (err instanceof CrossWorkspaceParentError || (err as any)?.name === 'CrossWorkspaceParentError') {
          const e = err as { statusCode?: number; message: string };
          return res.status(e.statusCode ?? 400).json({ error: e.message });
        }
        throw err;
      }

      try {
        await assertCan(actorId, globalRole, parentWorkspaceId, 'EDIT_ACTIVITIES', {
          directResource: true,
        });
      } catch (e) {
        if (e instanceof WorkspaceAuthzError) {
          return res.status(e.statusCode).json({ error: e.message });
        }
        throw e;
      }

      const linked: Array<{
        id: string;
        key: string;
        summary: string;
        workspaceId: string;
        activityType?: unknown;
        currentStatus?: unknown;
        assignee?: unknown;
        priorityOption?: unknown;
      }> = [];
      const failed: Array<{ id: string; error: string }> = [];

      for (const childId of activityIds) {
        try {
          await assertActivityPermission(
            { userId: actorId, globalRole },
            childId,
            'EDIT_ACTIVITIES',
          );
          const row = await linkOneChildToParent({
            parentActivityId: parentId,
            childActivityId: childId,
            actorId,
          });
          linked.push(row);
        } catch (err: unknown) {
          if (err instanceof WorkspaceAuthzError) {
            failed.push({ id: childId, error: err.message });
            continue;
          }
          if (err instanceof CrossWorkspaceParentError || (err as any)?.name === 'CrossWorkspaceParentError') {
            failed.push({ id: childId, error: (err as Error).message });
            continue;
          }
          failed.push({
            id: childId,
            error: err instanceof Error ? err.message : 'Failed to link activity',
          });
        }
      }

      return res.json({ linked, failed });
    } catch (error) {
      console.error('Link children error:', error);
      return res.status(500).json({ error: 'Failed to link children' });
    }
  }
);

// PATCH /api/activities/:id/parent - Set/clear parent relationship with scheme-level validation
router.patch('/:id/parent', authenticateToken, requireActivityPermission('EDIT_ACTIVITIES'), async (req, res) => {
  try {
    const { id } = req.params;
    const { parentId } = (req.body || {}) as { parentId?: string | null };
    const actorId = (req as any).user.userId as string;

    const activity = await prisma.activity.findUnique({
      where: { id },
      select: {
        id: true,
        workspaceId: true,
        parentId: true,
        activityTypeId: true,
        parent: {
          select: {
            id: true,
            key: true,
            summary: true,
          },
        },
        workspace: { select: { activityTypeSchemeId: true } },
      },
    });
    if (!activity) return res.status(404).json({ error: 'Activity not found' });
    if (!activity.workspace.activityTypeSchemeId) {
      return res.status(400).json({ error: 'Workspace has no activity type scheme configured' });
    }

    const normalizedParentId = parentId === '' ? null : parentId ?? null;
    if (normalizedParentId === id) {
      return res.status(400).json({ error: 'Invalid parent: cannot set parent to self' });
    }

    let nextParent: { id: string; key: string; summary: string; workspaceId: string; activityTypeId: string } | null = null;
    if (normalizedParentId) {
      nextParent = await prisma.activity.findUnique({
        where: { id: normalizedParentId },
        select: { id: true, key: true, summary: true, workspaceId: true, activityTypeId: true },
      });
      if (!nextParent) return res.status(404).json({ error: 'Parent activity not found' });
      try {
        await assertActivityPermission(
          { userId: actorId, globalRole: (req as any).user.globalRole },
          nextParent.id,
          'VIEW_ACTIVITIES',
        );
      } catch (e) {
        if (e instanceof WorkspaceAuthzError) return res.status(e.statusCode).json({ error: e.message });
        throw e;
      }
    }

    if (nextParent) {
      try {
        const { validateActivityParentAssignment } = await import(
          '../services/cross-workspace-parent.validation.js'
        );
        await validateActivityParentAssignment({
          childWorkspaceId: activity.workspaceId,
          childActivityTypeId: activity.activityTypeId,
          childActivityId: activity.id,
          parentActivityId: nextParent.id,
        });
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'CrossWorkspaceParentError') {
          const e = err as { statusCode?: number };
          return res.status(e.statusCode ?? 400).json({ error: err.message });
        }
        throw err;
      }
    }

    const previousParentId = activity.parentId;
    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.activity.update({
        where: { id: activity.id },
        data: { parentId: normalizedParentId },
        select: {
          id: true,
          key: true,
          summary: true,
          parentId: true,
          parent: {
            select: {
              id: true,
              key: true,
              summary: true,
              activityType: { select: { key: true, name: true, icon: true, color: true } },
            },
          },
        },
      });

      await createActivityEvent(tx, {
        activityId: activity.id,
        type: ActivityEventType.FIELD_CHANGED,
        actorId,
        fieldKey: 'parentId',
        fromValue: activity.parent ? { id: activity.parent.id, key: activity.parent.key, summary: activity.parent.summary } : null,
        toValue: row.parent ? { id: row.parent.id, key: row.parent.key, summary: row.parent.summary } : null,
        meta: { fieldName: 'Parent' },
      });

      return row;
    });

    try {
      const { recomputeActivitySpentCaches } = await import(
        '../services/time-tracking/spent-aggregate.service.js'
      );
      const { refreshEffectiveEstimate } = await import(
        '../services/time-tracking/estimate-rollup.service.js'
      );
      await recomputeActivitySpentCaches(activity.id);
      if (previousParentId) await recomputeActivitySpentCaches(previousParentId);
      if (normalizedParentId) await recomputeActivitySpentCaches(normalizedParentId);
      await refreshEffectiveEstimate(activity.id);
      if (previousParentId) await refreshEffectiveEstimate(previousParentId);
      if (normalizedParentId) await refreshEffectiveEstimate(normalizedParentId);
    } catch (recomputeErr) {
      console.warn('parent change time recompute failed', recomputeErr);
    }

    return res.json({ ok: true, parentId: updated.parentId, parent: updated.parent });
  } catch (error) {
    console.error('Update parent error:', error);
    return res.status(500).json({ error: 'Failed to update parent' });
  }
});

// DELETE /api/activities/:id - Purge archived activity only (NGF-044)
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const actorId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string | undefined;

    const snap = await prisma.activity.findUnique({
      where: { id },
      select: {
        id: true,
        workspaceId: true,
        archivedAt: true,
      },
    });
    if (!snap) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    if (!snap.archivedAt) {
      return res.status(403).json({
        error: 'Active activities cannot be permanently deleted. Archive the activity first, then purge from the workspace Archive page.',
        code: 'ARCHIVE_REQUIRED',
      });
    }

    try {
      await assertDeleteArchivedItems(actorId, globalRole, snap.workspaceId);
    } catch (err) {
      if (err instanceof WorkspaceAuthzError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      throw err;
    }

    await purgeArchivedActivity({ activityId: id, actorId });
    return res.json({ ok: true });
  } catch (error) {
    if (error instanceof ActivityArchiveError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('Delete activity error:', error);
    return res.status(500).json({ error: 'Failed to delete activity' });
  }
});

// POST /api/activities - Create activity (Authenticated users only)
router.post('/', authenticateToken, async (req, res) => {
  try {
    const {
      workspaceId,
      activityTypeId,
      summary,
      description,
      parentId,
      assigneeId,
      reporterId: requestedReporterId,
      startDate,
      dueDate,
      tags,
      customFields,
      priorityOptionId: requestedPriorityOptionId,
    } = req.body;

    // Validate required fields
    if (!workspaceId || !activityTypeId || !summary) {
      return res.status(400).json({ error: 'workspaceId, activityTypeId, and summary are required' });
    }

    // Get workspace to validate and generate key
    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: {
        id: true,
        slug: true,
        screenSchemeId: true,
        activityTypeSchemeId: true,
        _count: {
          select: {
            activities: true,
          },
        },
      },
    });

    if (!workspace) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    const actorId = (req as any).user.userId as string;
    const actorRole = (req as any).user.globalRole as string | undefined;
    try {
      await assertCan(actorId, actorRole, workspaceId, 'CREATE_ACTIVITIES', { directResource: true });
    } catch (err) {
      if (err instanceof WorkspaceAuthzError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      throw err;
    }

    if (!workspace.screenSchemeId) {
      return res.status(400).json({ error: 'Workspace must have a Screen Scheme configured before creating activities' });
    }

    // Validate activity type belongs to workspace's type scheme
    if (workspace.activityTypeSchemeId) {
      const typeInScheme = await prisma.activityTypeSchemeAssignment.findFirst({
        where: {
          typeId: activityTypeId,
          schemeLevel: {
            schemeId: workspace.activityTypeSchemeId,
          },
        },
      });

      if (!typeInScheme) {
        return res.status(400).json({ error: 'Activity type not available in this workspace' });
      }
    }

    // Get reporter (current user) from JWT token
    const currentUserId = (req as any).user.userId;
    const reporterId = requestedReporterId || currentUserId;

    // Validate parentId (optional)
    const normalizedParentId = parentId === '' ? null : parentId ?? null;
    let parentRow: { id: string; activityTypeId: string; workspaceId: string } | null = null;
    if (normalizedParentId) {
      parentRow = await prisma.activity.findUnique({
        where: { id: normalizedParentId },
        select: { id: true, activityTypeId: true, workspaceId: true },
      });
      if (!parentRow) return res.status(404).json({ error: 'Parent activity not found' });
    }

    if (normalizedParentId) {
      try {
        const { validateActivityParentAssignment, CrossWorkspaceParentError } = await import(
          '../services/cross-workspace-parent.validation.js'
        );
        await validateActivityParentAssignment({
          childWorkspaceId: workspaceId,
          childActivityTypeId: activityTypeId,
          parentActivityId: normalizedParentId,
        });
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'CrossWorkspaceParentError') {
          const e = err as { statusCode?: number };
          return res.status(e.statusCode ?? 400).json({ error: err.message });
        }
        throw err;
      }
    }

    const resolvedInitial = await resolveInitialActivityStatusForWorkspaceType({
      workspaceId,
      activityTypeId,
    });
    const todoStatus = await prisma.activityStatus.findFirst({
      where: { key: 'TODO' },
    });
    const preferredStatusId = resolvedInitial?.id ?? todoStatus?.id;
    if (!preferredStatusId) {
      return res.status(500).json({ error: 'Default status not found. Please seed activity statuses.' });
    }
    const initialStatusRow =
      (await prisma.activityStatus.findUnique({ where: { id: preferredStatusId } })) ?? todoStatus;
    if (!initialStatusRow) {
      return res.status(500).json({ error: 'Default status not found. Please seed activity statuses.' });
    }

    const completedAt = isDoneStatus(initialStatusRow) ? new Date() : null;

    const existingActivities = await prisma.activity.findMany({
      where: { workspaceId },
      select: { rank: true },
      orderBy: { rank: 'desc' },
      take: 1,
    });

    const existingRanks = existingActivities.map(a => a.rank).filter(r => r !== null) as string[];
    const newRank = getHighestRank(existingRanks);

    let resolvedPriorityOptionId: string | null =
      typeof requestedPriorityOptionId === 'string' && requestedPriorityOptionId
        ? requestedPriorityOptionId
        : null;
    if (resolvedPriorityOptionId) {
      const check = await assertPriorityOptionInEffectiveScheme(workspaceId, resolvedPriorityOptionId);
      if (!check.ok) {
        return res.status(400).json({ error: check.message });
      }
    } else {
      const def = await getDefaultPriorityOptionForWorkspace(workspaceId);
      resolvedPriorityOptionId = def?.id ?? null;
    }

    const coercedStart = coerceActivityPlanningDateTime(startDate ?? null);
    if (coercedStart === 'invalid') {
      return res.status(400).json({ error: 'Invalid startDate' });
    }
    const coercedDue = coerceActivityPlanningDateTime(dueDate ?? null);
    if (coercedDue === 'invalid') {
      return res.status(400).json({ error: 'Invalid dueDate' });
    }
    if (coercedStart && coercedDue && coercedDue < coercedStart) {
      return res.status(400).json({ error: 'Due date must be on or after start date' });
    }

    const assigneeIdNorm = assigneeId || null;

    const activity = await timedPrismaTransaction(prisma, async (tx) =>
      createActivityRecord(tx, {
        workspaceId,
        workspaceSlug: workspace.slug,
        activityTypeId,
        summary,
        description: description || null,
        creatorId: currentUserId,
        reporterId,
        assigneeId: assigneeIdNorm,
        parentId: normalizedParentId,
        rank: newRank,
        startDate: coercedStart,
        dueDate: coercedDue,
        completedAt,
        currentStatusId: initialStatusRow.id,
        statusSnapshot: initialStatusRow,
        tags: Array.isArray(tags) ? tags : undefined,
        priorityOptionId: resolvedPriorityOptionId,
        actorUserId: currentUserId,
        customFields: Array.isArray(customFields)
          ? customFields.map((cf: any) => ({
              fieldId: cf.fieldId,
              stringValue: cf.stringValue || null,
              textValue: cf.textValue || null,
              numberValue: cf.numberValue != null ? parseFloat(cf.numberValue) : null,
              boolValue: cf.boolValue != null ? cf.boolValue : null,
              dateValue: cf.dateValue || null,
              dateTimeValue: cf.dateTimeValue || null,
              urlValue: cf.urlValue || null,
              optionId: cf.optionId || null,
              userId: cf.userId || null,
              multiOptionIds: cf.multiOptionIds,
              multiUserIds: cf.multiUserIds,
            }))
          : [],
      }),
    );

    await enrichActivityShallowUsers(activity);
    if (activity.activityType?.key) {
      await incrementActivityTypeUsage(workspaceId, activity.activityType.key);
    }
    res.status(201).json({
      success: true,
      activity,
    });
  } catch (error: any) {
    console.error('Create activity error:', error);
    if (error?.name === 'ActivityKeyAllocationError') {
      return res.status(error.statusCode || 503).json({ error: error.message });
    }
    if (error.code === 'P2002') {
      res.status(400).json({ error: 'Activity key already exists' });
    } else {
      res.status(500).json({ error: 'Failed to create activity' });
    }
  }
});

// PATCH /api/activities/reorder-bulk - Bulk reorder activities
// MUST come before /:identifier routes to avoid route matching conflicts
router.patch('/reorder-bulk', authenticateToken, async (req, res) => {
  try {
    const { activityIds, workspaceId } = req.body;

    if (!Array.isArray(activityIds)) {
      return res.status(400).json({ error: 'activityIds must be an array' });
    }

    if (!workspaceId) {
      return res.status(400).json({ error: 'workspaceId is required' });
    }

    if (activityIds.length === 0) {
      return res.json({ success: true });
    }

    // NGDEV-467: caller must be able to edit in this workspace, and every id must belong to it.
    try {
      const actor = { userId: (req as any).user.userId, globalRole: (req as any).user.globalRole };
      await assertWorkspacePermission(actor, workspaceId, 'EDIT_ACTIVITIES');
      const rows = await assertActivitiesPermission(actor, activityIds, 'EDIT_ACTIVITIES');
      if (rows.some((r) => r.workspaceId !== workspaceId)) {
        return res.status(400).json({ error: 'All activities must belong to workspaceId' });
      }
    } catch (e) {
      if (e instanceof WorkspaceAuthzError) return res.status(e.statusCode).json({ error: e.message });
      throw e;
    }

    // Get all activities in workspace ordered by rank
    const allActivities = await prisma.activity.findMany({
      where: { workspaceId },
      select: { id: true, rank: true },
      orderBy: [
        { rank: 'asc' },
        { createdAt: 'desc' },
      ],
    });

    // Create sets for quick lookup
    const reorderedSet = new Set(activityIds);
    const isFullReorder = activityIds.length === allActivities.length;

    if (isFullReorder) {
      // Full reorder: all activities are being reordered
      const updates: Array<{ id: string; rank: string }> = [];
      for (let i = 0; i < activityIds.length; i++) {
        const activityId = activityIds[i];
        const beforeRank = i > 0 ? updates[i - 1].rank : null;
        const afterRank = null;
        const newRank = i === 0 
          ? generateJiraRank(1)
          : calculateRankBetween(beforeRank, afterRank);
        updates.push({ id: activityId, rank: newRank });
      }

      await prisma.$transaction(
        updates.map(({ id, rank }) =>
          prisma.activity.update({
            where: { id },
            data: { rank },
          })
        )
      );
    } else {
      // Partial reorder: only some activities are being reordered (page-level)
      const updates: Array<{ id: string; rank: string }> = [];
      
      const existingRanks = allActivities
        .map(a => a.rank)
        .filter((r): r is string => r !== null);
      
      const startRank = existingRanks.length > 0
        ? getHighestRank(existingRanks)
        : generateJiraRank(1);
      
      for (let i = 0; i < activityIds.length; i++) {
        const activityId = activityIds[i];
        const beforeRank = i > 0 ? updates[i - 1].rank : null;
        const afterRank = null;
        const newRank = i === 0 
          ? startRank
          : calculateRankBetween(beforeRank, afterRank);
        updates.push({ id: activityId, rank: newRank });
      }

      await prisma.$transaction(
        updates.map(({ id, rank }) =>
          prisma.activity.update({
            where: { id },
            data: { rank },
          })
        )
      );
    }

    res.json({ success: true });
  } catch (error: any) {
    console.error('Bulk reorder activities error:', error);
    res.status(500).json({ error: 'Failed to bulk reorder activities' });
  }
});

// PATCH /api/activities/reorder-tree - Reorder/reparent one activity within a hierarchy
// MUST come before /:id route
router.patch('/reorder-tree', authenticateToken, async (req, res) => {
  try {
    const { workspaceId, draggedId, targetId, mode } = req.body as {
      workspaceId?: string;
      draggedId?: string;
      targetId?: string;
      mode?: 'before' | 'after' | 'inside';
    };

    if (!workspaceId || !draggedId || !targetId || !mode) {
      return res.status(400).json({ error: 'workspaceId, draggedId, targetId, and mode are required' });
    }

    const actorId = (req as any).user.userId as string;
    const globalRole = (req as any).user.globalRole as string | undefined;

    const [dragged, target] = await Promise.all([
      prisma.activity.findUnique({
        where: { id: draggedId },
        select: { id: true, parentId: true, rank: true, activityTypeId: true, workspaceId: true },
      }),
      prisma.activity.findUnique({
        where: { id: targetId },
        select: { id: true, parentId: true, rank: true, activityTypeId: true, workspaceId: true },
      }),
    ]);

    if (!dragged || !target) return res.status(404).json({ error: 'Activity not found' });

    await assertActivityPermission({ userId: actorId, globalRole }, dragged.id, 'EDIT_ACTIVITIES');
    await assertActivityPermission({ userId: actorId, globalRole }, target.id, 'EDIT_ACTIVITIES');

    const newParentId = mode === 'inside' ? target.id : (target.parentId || null);
    const rankWorkspaceId = dragged.workspaceId;

    if (dragged.workspaceId !== target.workspaceId) {
      if (mode !== 'inside') {
        return res.status(400).json({
          error: 'Cross-workspace link only supports drop inside (not reorder before/after)',
        });
      }
      try {
        const { validateActivityParentAssignment } = await import(
          '../services/cross-workspace-parent.validation.js'
        );
        await validateActivityParentAssignment({
          childWorkspaceId: dragged.workspaceId,
          childActivityTypeId: dragged.activityTypeId,
          childActivityId: dragged.id,
          parentActivityId: target.id,
        });
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'CrossWorkspaceParentError') {
          const e = err as { statusCode?: number };
          return res.status(e.statusCode ?? 400).json({ error: err.message });
        }
        throw err;
      }
    } else {
      const workspace = await prisma.workspace.findUnique({
        where: { id: dragged.workspaceId },
        select: { activityTypeSchemeId: true },
      });

      if (!workspace?.activityTypeSchemeId) {
        return res.status(400).json({ error: 'Workspace has no activity type scheme configured' });
      }

      const assignments = await prisma.activityTypeSchemeAssignment.findMany({
        where: {
          schemeLevel: { schemeId: workspace.activityTypeSchemeId },
        },
        include: { schemeLevel: true },
      });

      const typeIdToLevel = new Map<string, number>();
      assignments.forEach((a) => typeIdToLevel.set(a.typeId, a.schemeLevel.level));

      const draggedLevel = typeIdToLevel.get(dragged.activityTypeId);
      const targetLevel = typeIdToLevel.get(target.activityTypeId);

      if (draggedLevel == null || targetLevel == null) {
        return res.status(400).json({ error: 'Unable to resolve activity type levels for this workspace scheme' });
      }

      if (newParentId === null) {
        // ok — orphan
      } else if (mode === 'inside') {
        if (targetLevel !== draggedLevel + 1) {
          return res.status(400).json({
            error: 'Invalid reparent: parent must be exactly one scheme level above child',
          });
        }
      } else {
        if (draggedLevel !== targetLevel) {
          return res.status(400).json({ error: 'Invalid reorder: activities must be at the same scheme level' });
        }
        if ((dragged.parentId || null) !== (target.parentId || null)) {
          return res.status(400).json({ error: 'Invalid reorder: activities must share the same parent' });
        }
      }
    }

    if (newParentId) {
      let cursorId: string | null = newParentId;
      let steps = 0;
      while (cursorId && steps < 50) {
        if (cursorId === dragged.id) {
          return res.status(400).json({ error: 'Invalid reparent: cannot move an activity under itself/descendant' });
        }
        const row: { parentId: string | null } | null = await prisma.activity.findUnique({
          where: { id: cursorId },
          select: { parentId: true },
        });
        cursorId = row?.parentId ?? null;
        steps++;
      }
    }

    const siblings = await prisma.activity.findMany({
      where: { workspaceId: rankWorkspaceId, parentId: newParentId },
      select: { id: true, rank: true, createdAt: true },
      orderBy: [{ rank: 'asc' }, { createdAt: 'desc' }],
    });

    const withoutDragged = siblings.filter((s) => s.id !== dragged.id);
    const targetIndex = withoutDragged.findIndex((s) => s.id === target.id);

    const insertIndex =
      mode === 'inside'
        ? withoutDragged.length
        : mode === 'before'
          ? Math.max(0, targetIndex)
          : Math.min(withoutDragged.length, targetIndex + 1);

    const beforeRank = insertIndex > 0 ? (withoutDragged[insertIndex - 1].rank as string | null) : null;
    const afterRank = insertIndex < withoutDragged.length ? (withoutDragged[insertIndex].rank as string | null) : null;
    const newRank = insertIndex === 0 ? generateJiraRank(1) : calculateRankBetween(beforeRank, afterRank);

    const previousParentId = dragged.parentId;
    const updated = await prisma.activity.update({
      where: { id: dragged.id },
      data: { parentId: newParentId, rank: newRank },
      select: { id: true, key: true, parentId: true, rank: true },
    });

    if ((previousParentId || null) !== (newParentId || null)) {
      try {
        const { recomputeActivitySpentCaches } = await import(
          '../services/time-tracking/spent-aggregate.service.js'
        );
        const { refreshEffectiveEstimate } = await import(
          '../services/time-tracking/estimate-rollup.service.js'
        );
        await recomputeActivitySpentCaches(dragged.id);
        if (previousParentId) await recomputeActivitySpentCaches(previousParentId);
        if (newParentId) await recomputeActivitySpentCaches(newParentId);
        await refreshEffectiveEstimate(dragged.id);
        if (previousParentId) await refreshEffectiveEstimate(previousParentId);
        if (newParentId) await refreshEffectiveEstimate(newParentId);
      } catch (recomputeErr) {
        console.warn('reorder-tree time recompute failed', recomputeErr);
      }
    }

    res.json({ success: true, activity: updated });
  } catch (error) {
    if (error instanceof WorkspaceAuthzError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('Reorder tree error:', error);
    res.status(500).json({ error: 'Failed to reorder activity' });
  }
});

// PATCH /api/activities/:id/move-to-status - Move activity to new status (validates workflow transitions)
router.patch('/:id/move-to-status', authenticateToken, requireActivityPermission('TRANSITION_ACTIVITIES'), async (req, res) => {
  try {
    const { id } = req.params;
    const { statusId } = req.body;

    if (!statusId) {
      return res.status(400).json({ error: 'statusId is required' });
    }

    const activity = await prisma.activity.findUnique({
      where: { id },
      include: {
        currentStatus: true,
        workspace: {
          include: {
            activityFlowSchema: {
              include: {
                assignments: {
                  include: {
                    flow: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!activity) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    const targetStatus = await prisma.activityStatus.findUnique({
      where: { id: statusId },
    });

    if (!targetStatus) {
      return res.status(404).json({ error: 'Target status not found' });
    }

    // Validate transition exists in workflow
    if (activity.workspace.activityFlowSchema) {
      const assignment = activity.workspace.activityFlowSchema.assignments.find(
        a => a.activityTypeId === activity.activityTypeId
      );

      if (assignment && assignment.flow.latestPublishedVersionId) {
        const flowVersion = await prisma.activityFlowVersion.findUnique({
          where: { id: assignment.flow.latestPublishedVersionId },
          include: {
            nodes: {
              include: {
                status: true,
              },
            },
            transitions: {
              include: {
                fromNode: {
                  include: {
                    status: true,
                  },
                },
                toNode: {
                  include: {
                    status: true,
                  },
                },
              },
            },
          },
        });

        if (flowVersion) {
          const currentStatusNode = flowVersion.nodes.find(
            node => node.statusId === activity.currentStatusId
          );

          if (currentStatusNode) {
            const targetNode = flowVersion.nodes.find((n) => n.statusId === statusId);
            const hasValidTransition = flowVersion.transitions.some(
              (t) =>
                t.fromNodeId === currentStatusNode.id && t.toNode.statusId === statusId
            );
            const globalEntryOk = Boolean(targetNode?.isGlobalEntry);

            if (!hasValidTransition && !globalEntryOk) {
              return res.status(400).json({
                error:
                  'Invalid status transition: no workflow transition exists from current status to target status',
              });
            }
          }
        }
      }
    }

    const actorId = (req as any).user.userId;
    const nextCompletedAt = isDoneStatus(targetStatus)
      ? activity.completedAt || new Date()
      : null;

    const { syncSessionsOnStatusChange } = await import(
      '../services/time-tracking/work-session.service.js'
    );

    const updatedActivity = await prisma.$transaction(async (tx) => {
      const updated = await tx.activity.update({
        where: { id },
        data: {
          currentStatusId: statusId,
          completedAt: nextCompletedAt,
        },
        include: {
          activityType: {
            select: {
              key: true,
              name: true,
              icon: true,
              color: true,
            },
          },
          currentStatus: {
            select: {
              id: true,
              key: true,
              name: true,
              color: true,
              category: true,
            },
          },
          reporter: {
            select: {
              id: true,
              email: true,
              fullName: true,
            },
          },
          assignee: {
            select: {
              id: true,
              email: true,
              fullName: true,
            },
          },
        },
      });

      await syncSessionsOnStatusChange({
        activityId: id,
        trackingMode: (activity as any).trackingMode || 'AUTOMATIC',
        fromCategory: activity.currentStatus?.category,
        toCategory: targetStatus.category,
        tx,
      });

      await touchActivityRecency(tx, id, 'STATUS');
      await createActivityEvent(tx, {
        activityId: id,
        type: ActivityEventType.STATUS_CHANGED,
        actorId,
        fieldKey: 'currentStatus',
        fromValue: activity.currentStatus,
        toValue: targetStatus,
      });

      if (activity.currentStatusId !== statusId) {
        await emitActivityStatusChange(tx, {
          activityId: id,
          workspaceId: activity.workspaceId,
          key: activity.key,
          summary: activity.summary,
          reporterId: activity.reporterId,
          assigneeId: activity.assigneeId,
          actorUserId: actorId,
          fromStatusName: activity.currentStatus.name,
          toStatusName: targetStatus.name,
        });
      }

      const completionEventsList = buildCompletionEvents({
        activityId: id,
        actorId,
        previousCompletedAt: activity.completedAt,
        nextCompletedAt,
      });
      for (const completionEvent of completionEventsList) {
        await createActivityEvent(tx, completionEvent);
      }
      if (completionEventsList.some((e) => e.type === ActivityEventType.COMPLETED_SET)) {
        await emitActivityCompleted(tx, {
          activityId: updated.id,
          workspaceId: activity.workspaceId,
          key: updated.key,
          summary: updated.summary,
          reporterId: updated.reporter.id,
          assigneeId: updated.assignee?.id ?? null,
          actorUserId: actorId,
        });
      }

      await propagateParentStoryStatusFromAgentTask(tx, {
        childActivityId: id,
        actorUserId: actorId,
      });

      return updated;
    });

    await enrichActivityShallowUsers(updatedActivity);
    res.json(updatedActivity);
  } catch (error: any) {
    console.error('Move activity to status error:', error);
    res.status(500).json({ error: 'Failed to move activity to new status' });
  }
});

// PATCH /api/activities/:id - Update activity fields
router.patch('/:id', authenticateToken, requireActivityPermission('EDIT_ACTIVITIES'), async (req, res) => {
  try {
    const { id } = req.params;
    const actorId = (req as any).user.userId;
    const result = await updateActivityFieldsShared({
      activityId: id,
      actorUserId: actorId,
      actorGlobalRole: (req as any).user.globalRole,
      patch: req.body,
    });
    if (!result.ok) {
      return res.status(result.status).json({ error: result.message });
    }
    return res.json(result.activity);
  } catch (error: any) {
    console.error('Update activity error:', error);
    return res.status(500).json({ error: 'Failed to update activity' });
  }
});

// PATCH /api/activities/:id/reorder - Update activity rank for drag-and-drop ordering
router.patch('/:id/reorder', authenticateToken, requireActivityPermission('EDIT_ACTIVITIES'), async (req, res) => {
  try {
    const { id } = req.params;
    const { rank } = req.body;

    if (!rank && rank !== null) {
      return res.status(400).json({ error: 'rank is required' });
    }

    const activity = await prisma.activity.findUnique({
      where: { id },
    });

    if (!activity) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    await prisma.activity.update({
      where: { id },
      data: { rank: rank || null },
    });

    res.json({ success: true });
  } catch (error: any) {
    console.error('Reorder activity error:', error);
    res.status(500).json({ error: 'Failed to reorder activity' });
  }
});

export default router;
