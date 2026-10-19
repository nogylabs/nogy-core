import prisma from '../../../platform/persistence/prisma.js';
import {
  assertWorkspaceReadable,
  getEffectiveWorkspaceRole,
  listDiscoverableWorkspaceIds,
} from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { loadSchemeLevelProfile } from '../../activities/services/cross-workspace-parent.validation.js';

export type McpActor = { userId: string; globalRole: string | undefined };

function mapUserRole(role: Awaited<ReturnType<typeof getEffectiveWorkspaceRole>>): string {
  switch (role) {
    case 'INSTANCE_SYSTEM_ADMIN':
      return 'SYSTEM_ADMIN';
    case 'INSTANCE_ADMIN':
      return 'ADMIN';
    case 'WORKSPACE_OWNER':
      return 'OWNER';
    case 'WORKSPACE_MANAGER':
      return 'MANAGER';
    case 'WORKSPACE_MEMBER':
      return 'MEMBER';
    case 'WORKSPACE_GUEST_IMPLICIT':
      return 'GUEST';
    default:
      return 'NONE';
  }
}

export async function mcpListWorkspaces(actor: McpActor) {
  const ids = await listDiscoverableWorkspaceIds(actor.userId, actor.globalRole);
  if (!ids.length) return [];

  const rows = await prisma.workspace.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, slug: true, type: true },
    orderBy: { createdAt: 'asc' },
  });

  const out = [];
  for (const row of rows) {
    const role = await getEffectiveWorkspaceRole(actor.userId, actor.globalRole, row.id);
    out.push({
      workspaceId: row.id,
      name: row.name,
      key: row.slug,
      type: row.type,
      userRole: mapUserRole(role),
    });
  }
  return out;
}

export async function mcpGetWorkspaceSummary(workspaceId: string, actor: McpActor) {
  await assertWorkspaceReadable(actor.userId, actor.globalRole, workspaceId);

  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      id: true,
      name: true,
      slug: true,
      type: true,
      screenScheme: {
        select: {
          activityTypeScheme: {
            select: {
              levels: {
                select: {
                  level: true,
                  assignments: {
                    select: {
                      type: { select: { id: true, key: true, name: true } },
                    },
                    orderBy: { orderIndex: 'asc' },
                  },
                },
                orderBy: { level: 'asc' },
              },
            },
          },
          fieldScheme: {
            select: {
              fields: {
                select: {
                  field: {
                    select: {
                      id: true,
                      key: true,
                      name: true,
                      type: true,
                      isSystem: true,
                      options: {
                        select: { id: true, key: true, label: true },
                        orderBy: { orderIndex: 'asc' },
                        take: 20,
                      },
                    },
                  },
                },
                orderBy: { orderIndex: 'asc' },
              },
            },
          },
        },
      },
      activityFlowSchema: {
        select: {
          assignments: {
            select: {
              activityType: { select: { key: true, name: true } },
            },
          },
        },
      },
    },
  });

  if (!workspace) {
    throw new WorkspaceAuthzError('Workspace not found', 404);
  }

  const role = await getEffectiveWorkspaceRole(actor.userId, actor.globalRole, workspaceId);
  const typeScheme = workspace.screenScheme?.activityTypeScheme;
  const activityTypes =
    typeScheme?.levels.flatMap((lvl) =>
      lvl.assignments.map((a) => ({
        activityTypeKey: a.type.key,
        name: a.type.name,
        level: lvl.level,
      })),
    ) ?? [];

  const hierarchySummary =
    typeScheme?.levels.map((lvl) => ({
      level: lvl.level,
      activityTypeKeys: lvl.assignments.map((a) => a.type.key),
    })) ?? [];

  const fields =
    workspace.screenScheme?.fieldScheme?.fields.map((sf) => {
      const f = sf.field;
      const editable = f.key !== 'PRIORITY';
      return {
        key: f.key,
        name: f.name,
        type: f.type,
        editable,
        readOnly: !editable,
        options:
          f.options.length > 0
            ? f.options.map((o) => ({ id: o.id, key: o.key, name: o.label }))
            : undefined,
      };
    }) ?? [];

  return {
    workspaceId: workspace.id,
    name: workspace.name,
    key: workspace.slug,
    type: workspace.type,
    userRole: mapUserRole(role),
    activityTypes,
    hierarchySummary,
    availableFields: fields,
    enabledModules: {
      wiki: true,
      whiteboard: true,
      boards: true,
    },
    permissionHints: {
      canAccessWorkspaceSettings: role !== 'NONE' && role !== 'WORKSPACE_GUEST_IMPLICIT',
    },
  };
}

export async function mcpGetWorkspaceHierarchySchema(workspaceId: string, actor: McpActor) {
  await assertWorkspaceReadable(actor.userId, actor.globalRole, workspaceId);

  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { id: true, type: true, activityTypeSchemeId: true },
  });
  if (!workspace) throw new WorkspaceAuthzError('Workspace not found', 404);
  if (!workspace.activityTypeSchemeId) {
    return { workspaceId, workspaceType: workspace.type, levels: [], rootAllowedTypeKeys: [] as string[] };
  }

  const profile = await loadSchemeLevelProfile(workspace.activityTypeSchemeId);
  const assignments = await prisma.activityTypeSchemeAssignment.findMany({
    where: { schemeLevel: { schemeId: workspace.activityTypeSchemeId } },
    include: {
      schemeLevel: true,
      type: { select: { key: true, name: true } },
    },
    orderBy: [{ schemeLevel: { level: 'desc' } }, { orderIndex: 'asc' }],
  });

  const byLevel = new Map<number, typeof assignments>();
  for (const a of assignments) {
    const lvl = a.schemeLevel.level;
    const bucket = byLevel.get(lvl) ?? [];
    bucket.push(a);
    byLevel.set(lvl, bucket);
  }

  const levels = [...byLevel.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([level, rows]) => {
      const childLevel = level - 1;
      const childTypes = byLevel.get(childLevel)?.map((r) => r.type.key) ?? [];
      const parentLevel = level + 1;
      const parentTypes = byLevel.get(parentLevel)?.map((r) => r.type.key) ?? [];
      return {
        level,
        activityTypeKeys: rows.map((r) => r.type.key),
        displayNames: rows.map((r) => r.type.name),
        allowedChildTypeKeys: childTypes,
        allowedParentTypeKeys: parentTypes,
      };
    });

  const rootAllowedTypeKeys =
    profile != null
      ? assignments.filter((a) => a.schemeLevel.level === profile.maxLevel).map((a) => a.type.key)
      : [];

  return {
    workspaceId: workspace.id,
    workspaceType: workspace.type,
    levels,
    rootAllowedTypeKeys,
  };
}
