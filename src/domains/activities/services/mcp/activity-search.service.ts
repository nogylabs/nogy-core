import prisma from '../../../../platform/persistence/prisma.js';
import { listDiscoverableWorkspaceIds } from '../../../../platform/authz/workspace-authz.service.js';
import { runActivitySearchQuery } from '../../../search/services/run-activity-search-query.service.js';
import { decodeCursor, type CursorValue } from '../../../search/shared/cursor.js';
import {
  isSearchFilterableFieldType,
  type CustomFieldFilter,
  type LabelsFilterOperator,
} from '../../../search/shared/field-filters.js';

/**
 * NGDEV-362-P1 — MCP activity search adapter.
 * Delegates filtering/pagination to `runActivitySearchQuery` (same engine as GET /api/search).
 * Projects AI-friendly field shapes from `activityRowSelect` (+ optional customFields batch).
 */

export class ActivitySearchValidationError extends Error {
  statusCode = 422;
  details?: unknown;
  constructor(message: string, details?: unknown) {
    super(message);
    this.name = 'ActivitySearchValidationError';
    this.details = details;
  }
}

const LABEL_OPERATORS: readonly LabelsFilterOperator[] = [
  'containsAny',
  'containsAll',
  'containsNone',
];

/** Rich projection tokens (Phase 1) + legacy lean aliases. */
const ALLOWED_FIELDS = [
  'key',
  'summary',
  'description',
  'status',
  'statusKey',
  'activityType',
  'typeKey',
  'workspaceId',
  'parentId',
  'assignee',
  'assigneeId',
  'reporter',
  'reporterId',
  'priority',
  'labels',
  'customFields',
  'updatedAt',
] as const;
type AllowedField = (typeof ALLOWED_FIELDS)[number];

const DEFAULT_FIELDS: AllowedField[] = ['key', 'summary', 'status', 'activityType'];

export type ActivitySearchLabelsFilter = {
  operator: LabelsFilterOperator;
  values: string[];
};

export type ActivitySearchCustomFieldInput = {
  fieldId?: string;
  fieldKey?: string;
  values: string[];
};

export type ActivitySearchParams = {
  actorId: string;
  globalRole?: string;
  workspaceIds?: string[];
  statusKeys?: string[];
  typeKeys?: string[];
  assigneeIds?: string[];
  reporterIds?: string[];
  parentIds?: string[];
  priorityIds?: string[];
  labels?: ActivitySearchLabelsFilter;
  customFields?: ActivitySearchCustomFieldInput[];
  q?: string;
  updatedAfter?: string;
  updatedBefore?: string;
  pageSize?: number;
  cursor?: string;
  fields?: string[];
};

export type ActivitySearchResult = {
  items: Array<Record<string, unknown> & { id: string }>;
  nextCursor: string | null;
  totalCount: number;
  pageSize: number;
};

function cleanStringArray(input?: string[]): string[] {
  if (!Array.isArray(input)) return [];
  return input.map((s) => (typeof s === 'string' ? s.trim() : '')).filter((s) => s.length > 0);
}

function selectFields(params: ActivitySearchParams): AllowedField[] {
  const requested = cleanStringArray(params.fields);
  if (requested.length === 0) return [...DEFAULT_FIELDS];
  const selected = requested.filter((f): f is AllowedField =>
    (ALLOWED_FIELDS as readonly string[]).includes(f),
  );
  return selected.length > 0 ? selected : [...DEFAULT_FIELDS];
}

/** Accept shared UI cursor or legacy MCP `{ value, id }` (implies updatedAt desc). */
export function decodeMcpSearchCursor(raw?: string): CursorValue | null {
  if (!raw) return null;
  const shared = decodeCursor(raw);
  if (shared) return shared;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')) as {
      value?: string;
      id?: string;
      sortBy?: string;
    };
    if (typeof parsed?.value === 'string' && typeof parsed?.id === 'string') {
      return { sortBy: 'updatedAt', value: parsed.value, id: parsed.id };
    }
  } catch {
    /* ignore */
  }
  return null;
}

function compactUser(u: { id: string; email: string; fullName: string | null } | null | undefined) {
  if (!u) return null;
  return { id: u.id, email: u.email, fullName: u.fullName ?? null };
}

/** Exported for unit tests — maps one activityRowSelect row into MCP projection. */
export function projectActivitySearchRow(
  row: any,
  fields: AllowedField[],
  customByActivity?: Map<string, Array<{ fieldId: string; value: unknown }>>,
): Record<string, unknown> & { id: string } {
  const out: Record<string, unknown> & { id: string } = { id: row.id };
  const want = new Set(fields);

  if (want.has('key')) out.key = row.key;
  if (want.has('summary')) out.summary = row.summary;
  if (want.has('description')) out.description = row.description ?? null;
  if (want.has('workspaceId')) out.workspaceId = row.workspace?.id ?? row.workspaceId ?? null;
  if (want.has('parentId')) out.parentId = row.parentId ?? null;
  if (want.has('updatedAt')) {
    const stamp = row.updatedAt;
    out.updatedAt = stamp instanceof Date ? stamp.toISOString() : stamp ?? null;
  }

  if (want.has('status')) {
    out.status = row.currentStatus
      ? {
          key: row.currentStatus.key,
          name: row.currentStatus.name,
          category: row.currentStatus.category,
        }
      : null;
  }
  if (want.has('statusKey')) out.statusKey = row.currentStatus?.key ?? null;

  if (want.has('activityType')) {
    out.activityType = row.activityType
      ? { key: row.activityType.key, name: row.activityType.name }
      : null;
  }
  if (want.has('typeKey')) out.typeKey = row.activityType?.key ?? null;

  if (want.has('assignee')) out.assignee = compactUser(row.assignee);
  if (want.has('assigneeId')) out.assigneeId = row.assignee?.id ?? row.assigneeId ?? null;

  if (want.has('reporter')) out.reporter = compactUser(row.reporter);
  if (want.has('reporterId')) out.reporterId = row.reporter?.id ?? row.reporterId ?? null;

  if (want.has('priority')) {
    out.priority = row.priorityOption
      ? {
          id: row.priorityOption.id,
          key: row.priorityOption.key,
          name: row.priorityOption.name,
          color: row.priorityOption.color ?? null,
          weight: row.priorityOption.weight ?? null,
        }
      : null;
  }

  if (want.has('labels')) {
    const tags = Array.isArray(row.tags) ? row.tags : [];
    out.labels = tags.map(String);
  }

  if (want.has('customFields')) {
    out.customFields = customByActivity?.get(row.id) ?? [];
  }

  return out;
}

async function resolveCustomFieldFilters(
  inputs: ActivitySearchCustomFieldInput[] | undefined,
): Promise<CustomFieldFilter[]> {
  if (!inputs || inputs.length === 0) return [];

  const byId: Array<{ fieldId: string; values: string[] }> = [];
  const keysToResolve: Array<{ fieldKey: string; values: string[] }> = [];

  for (const raw of inputs) {
    if (!raw || typeof raw !== 'object') continue;
    const values = cleanStringArray(raw.values);
    if (values.length === 0) continue;
    const fieldId = typeof raw.fieldId === 'string' ? raw.fieldId.trim() : '';
    const fieldKey = typeof raw.fieldKey === 'string' ? raw.fieldKey.trim() : '';
    if (fieldId) byId.push({ fieldId, values });
    else if (fieldKey) keysToResolve.push({ fieldKey, values });
  }

  if (keysToResolve.length > 0) {
    const defs = await prisma.fieldDefinition.findMany({
      where: { key: { in: keysToResolve.map((k) => k.fieldKey) } },
      select: { id: true, key: true, type: true },
    });
    const byKey = new Map(defs.map((d) => [d.key.toUpperCase(), d]));
    for (const item of keysToResolve) {
      const def = byKey.get(item.fieldKey.toUpperCase());
      if (!def) {
        throw new ActivitySearchValidationError('Unknown custom field key', {
          fieldKey: item.fieldKey,
        });
      }
      byId.push({ fieldId: def.id, values: item.values });
    }
  }

  if (byId.length === 0) return [];

  const defs = await prisma.fieldDefinition.findMany({
    where: { id: { in: byId.map((f) => f.fieldId) } },
    select: { id: true, type: true },
  });
  const typeById = new Map(defs.map((d) => [d.id, d.type]));

  const out: CustomFieldFilter[] = [];
  for (const token of byId) {
    const type = typeById.get(token.fieldId);
    if (!type || !isSearchFilterableFieldType(type)) {
      throw new ActivitySearchValidationError('customFields entry is not searchable', {
        fieldId: token.fieldId,
        type: type ?? null,
        allowedTypes: ['SINGLE_SELECT', 'MULTI_SELECT', 'USER_SINGLE', 'USER_MULTI'],
      });
    }
    out.push({ fieldId: token.fieldId, type, values: token.values });
  }
  return out;
}

async function loadCustomFieldValues(
  activityIds: string[],
): Promise<Map<string, Array<{ fieldId: string; value: unknown }>>> {
  const map = new Map<string, Array<{ fieldId: string; value: unknown }>>();
  if (activityIds.length === 0) return map;

  const rows = await prisma.activityFieldValue.findMany({
    where: { activityId: { in: activityIds } },
    select: {
      activityId: true,
      fieldId: true,
      stringValue: true,
      textValue: true,
      numberValue: true,
      dateValue: true,
      dateTimeValue: true,
      optionId: true,
      userId: true,
      boolValue: true,
      multiOptions: { select: { optionId: true } },
      multiUsers: { select: { userId: true } },
    },
  });

  for (const r of rows) {
    let value: unknown = null;
    if (r.multiOptions.length > 0) value = r.multiOptions.map((o) => o.optionId);
    else if (r.multiUsers.length > 0) value = r.multiUsers.map((u) => u.userId);
    else if (r.optionId != null) value = r.optionId;
    else if (r.userId != null) value = r.userId;
    else if (r.stringValue != null) value = r.stringValue;
    else if (r.textValue != null) value = r.textValue;
    else if (r.numberValue != null) value = r.numberValue;
    else if (r.dateTimeValue != null) value = r.dateTimeValue.toISOString();
    else if (r.dateValue != null) value = r.dateValue.toISOString();
    else if (r.boolValue != null) value = r.boolValue;

    const list = map.get(r.activityId) ?? [];
    list.push({ fieldId: r.fieldId, value });
    map.set(r.activityId, list);
  }
  return map;
}

export async function mcpSearchActivities(params: ActivitySearchParams): Promise<ActivitySearchResult> {
  const pageSize = Number.isFinite(params.pageSize as number)
    ? Math.min(Math.max(Math.floor(params.pageSize as number), 1), 200)
    : 50;

  const discoverable = await listDiscoverableWorkspaceIds(params.actorId, params.globalRole);
  if (discoverable.length === 0) {
    return { items: [], nextCursor: null, totalCount: 0, pageSize };
  }

  const allowed = new Set(discoverable);
  const filterWorkspaceIds = cleanStringArray(params.workspaceIds);
  const effectiveWorkspaceIds =
    filterWorkspaceIds.length > 0 ? filterWorkspaceIds.filter((id) => allowed.has(id)) : discoverable;
  if (effectiveWorkspaceIds.length === 0) {
    return { items: [], nextCursor: null, totalCount: 0, pageSize };
  }

  let labelsOperator: LabelsFilterOperator = 'containsAny';
  let labelsValues: string[] = [];
  if (params.labels != null) {
    const op = params.labels.operator;
    if (!LABEL_OPERATORS.includes(op as LabelsFilterOperator)) {
      throw new ActivitySearchValidationError('Invalid labels.operator', {
        allowed: LABEL_OPERATORS,
        received: op,
      });
    }
    labelsValues = cleanStringArray(params.labels.values);
    if (labelsValues.length === 0) {
      throw new ActivitySearchValidationError('labels.values must be a non-empty string array');
    }
    labelsOperator = op as LabelsFilterOperator;
  }

  const customFieldFilters = await resolveCustomFieldFilters(params.customFields);

  let updatedAfter: Date | null = null;
  let updatedBefore: Date | null = null;
  if (params.updatedAfter) {
    const t = Date.parse(params.updatedAfter);
    if (Number.isNaN(t)) {
      throw new ActivitySearchValidationError('updatedAfter must be a valid ISO datetime');
    }
    updatedAfter = new Date(t);
  }
  if (params.updatedBefore) {
    const t = Date.parse(params.updatedBefore);
    if (Number.isNaN(t)) {
      throw new ActivitySearchValidationError('updatedBefore must be a valid ISO datetime');
    }
    updatedBefore = new Date(t);
  }

  const instanceSettings = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { defaultTimezone: true },
  });
  const instanceTimezone = instanceSettings?.defaultTimezone || 'UTC';

  const fields = selectFields(params);
  const { items: rows, totalCount, nextCursor } = await runActivitySearchQuery({
    effectiveWorkspaceIds,
    q: typeof params.q === 'string' ? params.q : '',
    assigneeIds: cleanStringArray(params.assigneeIds),
    reporterIds: cleanStringArray(params.reporterIds),
    typeKeys: cleanStringArray(params.typeKeys),
    statusKeys: cleanStringArray(params.statusKeys),
    statusCategories: [],
    duePreset: null,
    openOnly: false,
    priorityIds: cleanStringArray(params.priorityIds),
    labels: labelsValues,
    labelsOperator,
    parentIds: cleanStringArray(params.parentIds),
    updatedAfter,
    updatedBefore,
    customFieldFilters,
    instanceTimezone,
    pageSize,
    sortBy: 'updatedAt',
    sortOrder: 'desc',
    cursor: decodeMcpSearchCursor(params.cursor),
  });

  let customByActivity: Map<string, Array<{ fieldId: string; value: unknown }>> | undefined;
  if (fields.includes('customFields')) {
    customByActivity = await loadCustomFieldValues(rows.map((r: any) => r.id));
  }

  const items = rows.map((row: any) => projectActivitySearchRow(row, fields, customByActivity));

  return { items, nextCursor, totalCount, pageSize };
}
