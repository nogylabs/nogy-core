import prisma from '../persistence/prisma.js';
import { WorkspaceAuthzError } from './workspace-authz.errors.js';
import { assertCan, assertWorkspaceReadable } from './workspace-authz.service.js';
import type { PermissionKey } from './workspace-authz.types.js';

/**
 * NGDEV-467 / NGB-108 — activity-scoped authorization.
 *
 * Every endpoint that reads or writes an activity must check the caller's permission on the
 * activity's **own** workspace (never a workspace id supplied by the caller).
 */

export type AuthzActor = { userId: string; globalRole?: string };

export type ActivityAuthzContext = { id: string; workspaceId: string };

export async function assertActivityPermission(
  actor: AuthzActor,
  activityId: string,
  permission: PermissionKey,
): Promise<ActivityAuthzContext> {
  if (typeof activityId !== 'string' || !activityId) {
    throw new WorkspaceAuthzError('Activity not found', 404);
  }
  const activity = await prisma.activity.findUnique({
    where: { id: activityId },
    select: { id: true, workspaceId: true },
  });
  if (!activity) {
    throw new WorkspaceAuthzError('Activity not found', 404);
  }
  await assertWorkspaceReadable(actor.userId, actor.globalRole, activity.workspaceId);
  await assertCan(actor.userId, actor.globalRole, activity.workspaceId, permission, { directResource: true });
  return activity;
}

/** Bulk variant: every listed activity must exist and the actor must hold `permission` in each workspace. */
export async function assertActivitiesPermission(
  actor: AuthzActor,
  activityIds: unknown[],
  permission: PermissionKey,
): Promise<ActivityAuthzContext[]> {
  const ids = [...new Set(activityIds.filter((id): id is string => typeof id === 'string' && id.length > 0))];
  if (ids.length === 0) return [];
  const rows = await prisma.activity.findMany({
    where: { id: { in: ids } },
    select: { id: true, workspaceId: true },
  });
  if (rows.length !== ids.length) {
    throw new WorkspaceAuthzError('Activity not found', 404);
  }
  const workspaceIds = [...new Set(rows.map((r) => r.workspaceId))];
  for (const workspaceId of workspaceIds) {
    await assertWorkspaceReadable(actor.userId, actor.globalRole, workspaceId);
    await assertCan(actor.userId, actor.globalRole, workspaceId, permission, { directResource: true });
  }
  return rows;
}

/** Workspace-level check for list endpoints that take a workspace id directly. */
export async function assertWorkspacePermission(
  actor: AuthzActor,
  workspaceId: string,
  permission: PermissionKey,
): Promise<void> {
  if (typeof workspaceId !== 'string' || !workspaceId) {
    throw new WorkspaceAuthzError('Workspace not found', 404);
  }
  await assertWorkspaceReadable(actor.userId, actor.globalRole, workspaceId);
  await assertCan(actor.userId, actor.globalRole, workspaceId, permission, { directResource: true });
}

/** Board-scoped check: workspace always comes from the board row. */
export async function assertBoardPermission(
  actor: AuthzActor,
  boardId: string,
  permission: PermissionKey,
): Promise<{ id: string; workspaceId: string }> {
  const board =
    typeof boardId === 'string' && boardId
      ? await prisma.board.findUnique({ where: { id: boardId }, select: { id: true, workspaceId: true } })
      : null;
  if (!board) {
    throw new WorkspaceAuthzError('Board not found', 404);
  }
  await assertCan(actor.userId, actor.globalRole, board.workspaceId, permission, { directResource: true });
  return board;
}
