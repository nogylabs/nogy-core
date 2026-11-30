import { isAdminOrSystemAdmin } from '../../access-control/policies/index.js';
import {
  assertWorkspaceReadable,
  getEffectiveWorkspaceRole,
} from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import prisma from '../../../platform/persistence/prisma.js';
import { ProtectedConfigurationError } from './workspace-config-edit.errors.js';

export type WorkspaceConfigKind =
  | 'SCREEN'
  | 'FIELD_SCHEME'
  | 'ACTIVITY_TYPE_SCHEME'
  | 'ACTIVITY_FLOW_SCHEMA'
  | 'SCREEN_SCHEME';

export type ConfigMutateOperation = 'READ' | 'UPDATE' | 'DELETE';

export type ConfigEditCapability = {
  canEdit: boolean;
  isShared: boolean;
  isProtected: boolean;
  reasonCode: 'PROTECTED_RESOURCE' | 'SHARED_RESOURCE' | null;
  updatedAt: string;
};

type Actor = { userId: string; globalRole?: string | null };

type ResourceMeta = { isDefault: boolean; updatedAt: Date };

async function loadResourceMeta(
  kind: WorkspaceConfigKind,
  id: string,
): Promise<ResourceMeta | null> {
  if (kind === 'SCREEN') {
    return prisma.screen.findUnique({
      where: { id },
      select: { isDefault: true, updatedAt: true },
    });
  }
  if (kind === 'FIELD_SCHEME') {
    return prisma.fieldScheme.findUnique({
      where: { id },
      select: { isDefault: true, updatedAt: true },
    });
  }
  if (kind === 'ACTIVITY_TYPE_SCHEME') {
    return prisma.activityTypeScheme.findUnique({
      where: { id },
      select: { isDefault: true, updatedAt: true },
    });
  }
  if (kind === 'ACTIVITY_FLOW_SCHEMA') {
    return prisma.activityFlowSchema.findUnique({
      where: { id },
      select: { isDefault: true, updatedAt: true },
    });
  }
  return prisma.screenScheme.findUnique({
    where: { id },
    select: { isDefault: true, updatedAt: true },
  });
}

export async function countDistinctWorkspaces(
  kind: WorkspaceConfigKind,
  id: string,
): Promise<number> {
  if (kind === 'SCREEN') {
    const assignments = await prisma.screenAssignment.findMany({
      where: { screenId: id },
      select: { screenSchemeId: true },
      distinct: ['screenSchemeId'],
    });
    const screenSchemeIds = assignments.map((a) => a.screenSchemeId);
    if (screenSchemeIds.length === 0) {
      return 0;
    }
    return prisma.workspace.count({
      where: { screenSchemeId: { in: screenSchemeIds } },
    });
  }

  if (kind === 'FIELD_SCHEME') {
    const screenSchemes = await prisma.screenScheme.findMany({
      where: { fieldSchemeId: id },
      select: { id: true },
    });
    const screenSchemeIds = screenSchemes.map((s) => s.id);
    if (screenSchemeIds.length === 0) {
      return 0;
    }
    return prisma.workspace.count({
      where: { screenSchemeId: { in: screenSchemeIds } },
    });
  }

  if (kind === 'ACTIVITY_TYPE_SCHEME') {
    return prisma.workspace.count({
      where: { activityTypeSchemeId: id },
    });
  }

  if (kind === 'ACTIVITY_FLOW_SCHEMA') {
    return prisma.workspace.count({
      where: { activityFlowSchemaId: id },
    });
  }

  return prisma.workspace.count({
    where: { screenSchemeId: id },
  });
}

export async function isConfigAssignedToWorkspace(
  kind: WorkspaceConfigKind,
  id: string,
  workspaceId: string,
): Promise<boolean> {
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      screenSchemeId: true,
      activityTypeSchemeId: true,
      activityFlowSchemaId: true,
      screenScheme: { select: { fieldSchemeId: true, activityTypeSchemeId: true } },
    },
  });
  if (!workspace) {
    return false;
  }

  if (kind === 'ACTIVITY_TYPE_SCHEME') {
    return (
      workspace.activityTypeSchemeId === id ||
      workspace.screenScheme?.activityTypeSchemeId === id
    );
  }

  if (kind === 'ACTIVITY_FLOW_SCHEMA') {
    return workspace.activityFlowSchemaId === id;
  }

  if (kind === 'SCREEN_SCHEME') {
    return workspace.screenSchemeId === id;
  }

  if (!workspace.screenSchemeId) {
    return false;
  }
  if (kind === 'FIELD_SCHEME') {
    return workspace.screenScheme?.fieldSchemeId === id;
  }
  const assignment = await prisma.screenAssignment.findFirst({
    where: { screenSchemeId: workspace.screenSchemeId, screenId: id },
    select: { id: true },
  });
  return Boolean(assignment);
}

function denyProtected(): never {
  throw new ProtectedConfigurationError();
}

/** Allow workspace configure roles to read assigned configs (including shared, for read-only modal). */
export async function assertCanReadConfig(params: {
  kind: WorkspaceConfigKind;
  id: string;
  workspaceId?: string;
  actor: Actor;
}): Promise<void> {
  const meta = await loadResourceMeta(params.kind, params.id);
  if (!meta) {
    throw new WorkspaceAuthzError('Configuration not found', 404);
  }

  const globalAdmin = isAdminOrSystemAdmin(params.actor.globalRole ?? undefined);
  if (!params.workspaceId) {
    if (!globalAdmin) {
      throw new WorkspaceAuthzError('Administrator access required', 403);
    }
    return;
  }

  await assertWorkspaceReadable(
    params.actor.userId,
    params.actor.globalRole ?? undefined,
    params.workspaceId,
  );

  const assigned = await isConfigAssignedToWorkspace(
    params.kind,
    params.id,
    params.workspaceId,
  );
  if (!assigned) {
    throw new WorkspaceAuthzError('Configuration is not assigned to this workspace', 403);
  }

  if (globalAdmin) return;

  const wsRole = await getEffectiveWorkspaceRole(
    params.actor.userId,
    params.actor.globalRole ?? undefined,
    params.workspaceId,
  );

  if (wsRole === 'WORKSPACE_OWNER' || wsRole === 'WORKSPACE_MANAGER') {
    return;
  }

  throw new WorkspaceAuthzError('Insufficient permissions', 403);
}

export async function assertCanMutateManual(params: {
  kind: WorkspaceConfigKind;
  id: string;
  workspaceId?: string;
  actor: Actor;
  operation: ConfigMutateOperation;
}): Promise<void> {
  const meta = await loadResourceMeta(params.kind, params.id);
  if (!meta) {
    throw new WorkspaceAuthzError('Configuration not found', 404);
  }

  if (meta.isDefault) {
    denyProtected();
  }

  const globalAdmin = isAdminOrSystemAdmin(params.actor.globalRole ?? undefined);
  const distinct = await countDistinctWorkspaces(params.kind, params.id);
  const isShared = distinct > 1;

  if (!params.workspaceId) {
    if (!globalAdmin) {
      throw new WorkspaceAuthzError('Administrator access required', 403);
    }
    return;
  }

  await assertWorkspaceReadable(
    params.actor.userId,
    params.actor.globalRole ?? undefined,
    params.workspaceId,
  );

  const assigned = await isConfigAssignedToWorkspace(
    params.kind,
    params.id,
    params.workspaceId,
  );
  if (!assigned) {
    throw new WorkspaceAuthzError('Configuration is not assigned to this workspace', 403);
  }

  if (globalAdmin) {
    return;
  }

  const wsRole = await getEffectiveWorkspaceRole(
    params.actor.userId,
    params.actor.globalRole ?? undefined,
    params.workspaceId,
  );

  if (wsRole === 'WORKSPACE_MEMBER' || wsRole === 'WORKSPACE_GUEST_IMPLICIT') {
    throw new WorkspaceAuthzError('Insufficient permissions', 403);
  }

  if (wsRole === 'WORKSPACE_OWNER' || wsRole === 'WORKSPACE_MANAGER') {
    if (isShared) {
      throw new WorkspaceAuthzError(
        'Shared configuration can only be edited by administrators',
        403,
      );
    }
    return;
  }

  throw new WorkspaceAuthzError('Insufficient permissions', 403);
}

export async function getConfigEditCapability(params: {
  kind: WorkspaceConfigKind;
  id: string;
  workspaceId: string;
  actor: Actor;
}): Promise<ConfigEditCapability> {
  const meta = await loadResourceMeta(params.kind, params.id);
  if (!meta) {
    return {
      canEdit: false,
      isShared: false,
      isProtected: false,
      reasonCode: null,
      updatedAt: new Date(0).toISOString(),
    };
  }

  const distinct = await countDistinctWorkspaces(params.kind, params.id);
  const isShared = distinct > 1;
  const isProtected = meta.isDefault;

  if (isProtected) {
    return {
      canEdit: false,
      isShared,
      isProtected: true,
      reasonCode: 'PROTECTED_RESOURCE',
      updatedAt: meta.updatedAt.toISOString(),
    };
  }

  const assigned = await isConfigAssignedToWorkspace(
    params.kind,
    params.id,
    params.workspaceId,
  );

  if (!assigned) {
    return {
      canEdit: false,
      isShared,
      isProtected: false,
      reasonCode: null,
      updatedAt: meta.updatedAt.toISOString(),
    };
  }

  const globalAdmin = isAdminOrSystemAdmin(params.actor.globalRole ?? undefined);
  let canEdit = false;
  let reasonCode: ConfigEditCapability['reasonCode'] = null;

  if (globalAdmin) {
    canEdit = true;
  } else {
    const wsRole = await getEffectiveWorkspaceRole(
      params.actor.userId,
      params.actor.globalRole ?? undefined,
      params.workspaceId,
    );

    if (wsRole === 'WORKSPACE_OWNER' || wsRole === 'WORKSPACE_MANAGER') {
      if (isShared) {
        reasonCode = 'SHARED_RESOURCE';
      } else {
        canEdit = true;
      }
    }
  }

  if (isShared && !canEdit && !reasonCode) {
    reasonCode = 'SHARED_RESOURCE';
  }

  return {
    canEdit,
    isShared,
    isProtected: false,
    reasonCode,
    updatedAt: meta.updatedAt.toISOString(),
  };
}

export async function rejectProtectedResourceMutation(
  kind: WorkspaceConfigKind,
  id: string,
): Promise<void> {
  const meta = await loadResourceMeta(kind, id);
  if (!meta) {
    throw new WorkspaceAuthzError('Configuration not found', 404);
  }
  if (meta.isDefault) {
    denyProtected();
  }
}

export async function rejectProtectedScreenSchemeMutation(id: string): Promise<void> {
  const scheme = await prisma.screenScheme.findUnique({
    where: { id },
    select: { isDefault: true },
  });
  if (!scheme) {
    throw new WorkspaceAuthzError('Screen scheme not found', 404);
  }
  if (scheme.isDefault) {
    denyProtected();
  }
}