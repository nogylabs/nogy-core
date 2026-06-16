import prisma from '../../../../platform/persistence/prisma.js';
import {
  assertPriorityOptionInEffectiveScheme,
  getDefaultPriorityOptionForWorkspace,
} from '../../../priorities/priority-scheme.service.js';

export const MCP_BLOCKED_FIELD_KEYS = new Set([
  'id',
  'key',
  'workspaceid',
  'createdat',
  'createdby',
  'updatedat',
  'activitytypekey',
  'activitytypeid',
  'status',
  'statusid',
  'statuskey',
  'workflowstatus',
  'currentstatusid',
  'parentid',
  'parentactivityid',
  'externalsource',
  'externalrequestid',
  'reporterid',
  'creatorid',
  'rank',
  'archivedat',
]);

export type McpFieldPatch = {
  summary?: string;
  assigneeId?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
  tags?: string[];
  priorityOptionId?: string | null;
  fieldUpdates?: Record<string, unknown>;
};

export type McpFieldValidationResult =
  | { ok: true; patch: McpFieldPatch }
  | { ok: false; message: string; invalidKeys?: string[] };

type WorkspaceFieldMeta = {
  fieldId: string;
  key: string;
  type: string;
  editable: boolean;
};

async function loadWorkspaceEditableFields(workspaceId: string): Promise<WorkspaceFieldMeta[]> {
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      screenScheme: {
        select: {
          fieldScheme: {
            select: {
              fields: {
                select: {
                  field: {
                    select: { id: true, key: true, type: true, isSystem: true },
                  },
                },
                orderBy: { orderIndex: 'asc' },
              },
            },
          },
        },
      },
    },
  });

  const rows = workspace?.screenScheme?.fieldScheme?.fields ?? [];
  return rows
    .map((r) => r.field)
    .filter(Boolean)
    .map((f) => ({
      fieldId: f!.id,
      key: f!.key,
      type: f!.type,
      editable: f!.key !== 'PRIORITY',
    }));
}

function normalizeFieldKey(key: string): string {
  return key.trim();
}

async function resolvePriorityOptionId(
  workspaceId: string,
  raw: unknown,
): Promise<{ ok: true; id: string | null } | { ok: false; message: string }> {
  if (raw == null || raw === '') {
    const def = await getDefaultPriorityOptionForWorkspace(workspaceId);
    return { ok: true, id: def?.id ?? null };
  }
  if (typeof raw !== 'string') {
    return { ok: false, message: 'priority must be a string key or id' };
  }
  const byId = await prisma.priorityOption.findUnique({ where: { id: raw }, select: { id: true } });
  if (byId) {
    const check = await assertPriorityOptionInEffectiveScheme(workspaceId, byId.id);
    if (!check.ok) return { ok: false, message: check.message };
    return { ok: true, id: byId.id };
  }
  const byKey = await prisma.priorityOption.findFirst({
    where: { key: raw },
    select: { id: true },
  });
  if (!byKey) return { ok: false, message: `Unknown priority: ${raw}` };
  const check = await assertPriorityOptionInEffectiveScheme(workspaceId, byKey.id);
  if (!check.ok) return { ok: false, message: check.message };
  return { ok: true, id: byKey.id };
}

export async function validateMcpActivityFields(params: {
  workspaceId: string;
  fields: Record<string, unknown> | null | undefined;
  allowSummary?: boolean;
}): Promise<McpFieldValidationResult> {
  const fields = params.fields;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
    return { ok: true, patch: {} };
  }

  const invalidKeys: string[] = [];
  for (const key of Object.keys(fields)) {
    const norm = normalizeFieldKey(key).toLowerCase();
    if (MCP_BLOCKED_FIELD_KEYS.has(norm)) invalidKeys.push(key);
  }
  if (invalidKeys.length) {
    return {
      ok: false,
      message: 'Fields contain disallowed keys',
      invalidKeys,
    };
  }

  const patch: McpFieldPatch = {};
  const fieldUpdates: Record<string, unknown> = {};
  const editable = await loadWorkspaceEditableFields(params.workspaceId);
  const editableByKey = new Map(editable.map((f) => [f.key.toLowerCase(), f]));

  for (const [rawKey, value] of Object.entries(fields)) {
    const key = normalizeFieldKey(rawKey);
    const lower = key.toLowerCase();

    if (lower === 'summary') {
      if (!params.allowSummary) {
        return { ok: false, message: 'summary must be updated via updateActivityFields only', invalidKeys: [key] };
      }
      if (typeof value !== 'string' || !value.trim()) {
        return { ok: false, message: 'summary must be a non-empty string' };
      }
      patch.summary = value.trim();
      continue;
    }

    if (lower === 'assigneeid' || lower === 'assigneeuserid') {
      if (value == null || value === '') {
        patch.assigneeId = null;
      } else if (typeof value === 'string') {
        patch.assigneeId = value;
      } else {
        return { ok: false, message: 'assigneeUserId must be a string uuid or null' };
      }
      continue;
    }

    if (lower === 'priority' || lower === 'priorityoptionid') {
      const resolved = await resolvePriorityOptionId(params.workspaceId, value);
      if (!resolved.ok) return { ok: false, message: resolved.message };
      patch.priorityOptionId = resolved.id;
      continue;
    }

    if (lower === 'startdate') {
      patch.startDate = value == null || value === '' ? null : String(value);
      continue;
    }

    if (lower === 'duedate') {
      patch.dueDate = value == null || value === '' ? null : String(value);
      continue;
    }

    if (lower === 'tags' || lower === 'labels') {
      patch.tags = Array.isArray(value) ? value.map(String) : [];
      continue;
    }

    const meta = editableByKey.get(lower);
    if (!meta) {
      invalidKeys.push(key);
      continue;
    }
    if (!meta.editable) {
      invalidKeys.push(key);
      continue;
    }
    fieldUpdates[meta.fieldId] = value;
  }

  if (invalidKeys.length) {
    return { ok: false, message: 'Unknown or read-only field keys', invalidKeys };
  }

  if (Object.keys(fieldUpdates).length) {
    patch.fieldUpdates = fieldUpdates;
  }

  return { ok: true, patch };
}
