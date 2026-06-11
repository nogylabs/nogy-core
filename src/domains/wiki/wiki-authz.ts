import {
  assertCan,
  assertWorkspaceReadable,
  can,
} from '../../platform/authz/workspace-authz.service.js';

export type WikiActor = {
  userId: string;
  globalRole: string | undefined;
};

export async function assertWikiView(actor: WikiActor, workspaceId: string): Promise<void> {
  await assertWorkspaceReadable(actor.userId, actor.globalRole, workspaceId);
  await assertCan(actor.userId, actor.globalRole, workspaceId, 'VIEW_WIKI', { directResource: true });
}

export async function assertWikiEdit(actor: WikiActor, workspaceId: string): Promise<void> {
  await assertWorkspaceReadable(actor.userId, actor.globalRole, workspaceId);
  await assertCan(actor.userId, actor.globalRole, workspaceId, 'EDIT_WIKI', { directResource: true });
}

export async function assertWikiManage(actor: WikiActor, workspaceId: string): Promise<void> {
  await assertWorkspaceReadable(actor.userId, actor.globalRole, workspaceId);
  await assertCan(actor.userId, actor.globalRole, workspaceId, 'MANAGE_WIKI', { directResource: true });
}

export async function canWikiEdit(actor: WikiActor, workspaceId: string): Promise<boolean> {
  return can(actor.userId, actor.globalRole, workspaceId, 'EDIT_WIKI');
}

export async function canWikiManage(actor: WikiActor, workspaceId: string): Promise<boolean> {
  return can(actor.userId, actor.globalRole, workspaceId, 'MANAGE_WIKI');
}

export async function canWikiComment(actor: WikiActor, workspaceId: string): Promise<boolean> {
  return can(actor.userId, actor.globalRole, workspaceId, 'COMMENT_WIKI');
}
