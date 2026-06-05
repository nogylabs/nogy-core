import {
  assertCan,
  assertWorkspaceReadable,
  can,
} from '../../platform/authz/workspace-authz.service.js';

export type WhiteboardActor = {
  userId: string;
  globalRole: string | undefined;
};

export async function assertWhiteboardView(actor: WhiteboardActor, workspaceId: string): Promise<void> {
  await assertWorkspaceReadable(actor.userId, actor.globalRole, workspaceId);
  await assertCan(actor.userId, actor.globalRole, workspaceId, 'VIEW_WHITEBOARD', { directResource: true });
}

export async function assertWhiteboardEdit(actor: WhiteboardActor, workspaceId: string): Promise<void> {
  await assertWorkspaceReadable(actor.userId, actor.globalRole, workspaceId);
  await assertCan(actor.userId, actor.globalRole, workspaceId, 'EDIT_WHITEBOARD', { directResource: true });
}

export async function assertWhiteboardManage(actor: WhiteboardActor, workspaceId: string): Promise<void> {
  await assertWorkspaceReadable(actor.userId, actor.globalRole, workspaceId);
  await assertCan(actor.userId, actor.globalRole, workspaceId, 'MANAGE_WHITEBOARD', { directResource: true });
}

export async function canWhiteboardEdit(actor: WhiteboardActor, workspaceId: string): Promise<boolean> {
  return can(actor.userId, actor.globalRole, workspaceId, 'EDIT_WHITEBOARD');
}

export async function canWhiteboardManage(actor: WhiteboardActor, workspaceId: string): Promise<boolean> {
  return can(actor.userId, actor.globalRole, workspaceId, 'MANAGE_WHITEBOARD');
}
