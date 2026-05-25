import type { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';

export const WORKSPACE_METADATA_ACTIVITY_TYPE_USAGE = 'activityTypeUsage';

export type WorkspaceMetadata = {
  activityTypeUsage?: Record<string, number>;
};

type MetadataClient = {
  workspace: {
    findUnique: typeof prisma.workspace.findUnique;
    update: typeof prisma.workspace.update;
  };
};

export function parseWorkspaceMetadata(raw: unknown): WorkspaceMetadata {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const record = raw as Record<string, unknown>;
  const usageRaw = record[WORKSPACE_METADATA_ACTIVITY_TYPE_USAGE];
  const activityTypeUsage: Record<string, number> = {};
  if (usageRaw && typeof usageRaw === 'object' && !Array.isArray(usageRaw)) {
    for (const [key, val] of Object.entries(usageRaw as Record<string, unknown>)) {
      if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
        activityTypeUsage[key] = Math.floor(val);
      }
    }
  }
  return { activityTypeUsage };
}

export function mergeWorkspaceMetadata(existing: unknown, patch: Partial<WorkspaceMetadata>): Prisma.InputJsonValue {
  const base = parseWorkspaceMetadata(existing);
  const nextUsage = { ...base.activityTypeUsage, ...patch.activityTypeUsage };
  const out: Record<string, unknown> =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : {};
  if (Object.keys(nextUsage).length > 0) {
    out[WORKSPACE_METADATA_ACTIVITY_TYPE_USAGE] = nextUsage;
  } else {
    delete out[WORKSPACE_METADATA_ACTIVITY_TYPE_USAGE];
  }
  return out as Prisma.InputJsonValue;
}

export async function incrementActivityTypeUsage(
  workspaceId: string,
  typeKey: string,
  client: MetadataClient = prisma,
): Promise<void> {
  const key = typeKey?.trim();
  if (!key) return;

  const workspace = await client.workspace.findUnique({
    where: { id: workspaceId },
    select: { metadata: true },
  });
  if (!workspace) return;

  const parsed = parseWorkspaceMetadata(workspace.metadata);
  const usage = { ...parsed.activityTypeUsage };
  usage[key] = (usage[key] ?? 0) + 1;

  await client.workspace.update({
    where: { id: workspaceId },
    data: {
      metadata: mergeWorkspaceMetadata(workspace.metadata, { activityTypeUsage: usage }),
    },
  });
}

export function getActivityTypeUsageCount(metadata: unknown, typeKey: string): number {
  const parsed = parseWorkspaceMetadata(metadata);
  const n = parsed.activityTypeUsage?.[typeKey];
  return typeof n === 'number' && n > 0 ? n : 0;
}
