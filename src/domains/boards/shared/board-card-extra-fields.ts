import type { FieldType, Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import {
  isCatalogueMultiKey,
  projectCustomMultiSelectValue,
} from '../../activities/core/multi-select-value.js';

export const CARD_EXTRA_FIELDS_KEY = 'cardExtraFields';
export const CARD_EXTRA_FIELDS_MAX = 3;

/** Standard card / layout fields — not offered as card extras (Q743.8 A). */
export const CARD_FIELD_EXCLUDED_KEYS = new Set([
  'SUMMARY',
  'DESCRIPTION',
  'ACTIVITY_TYPE',
  'TYPE',
  'PRIORITY',
  'ASSIGNEE',
  'STATUS',
]);

export type BoardCardExtraFieldsV1 = {
  version: 1;
  fieldIds: string[];
};

export type BoardCardFieldDisplay = {
  fieldId: string;
  key: string;
  name: string;
  kind: 'text' | 'option' | 'chips';
  text?: string | null;
  chips?: Array<{ label: string; color?: string | null }>;
  /** True when value missing — UI shows muted "None". */
  empty?: boolean;
};

type ActivityForCardFields = {
  id: string;
  tags?: unknown;
  summary?: string | null;
  description?: string | null;
  startDate?: Date | string | null;
  dueDate?: Date | string | null;
  parentId?: string | null;
  parent?: { id: string; key: string; summary?: string | null } | null;
  reporter?: { fullName?: string | null; email?: string | null } | null;
  assignee?: { fullName?: string | null; email?: string | null } | null;
  priorityOption?: { name?: string | null } | null;
  activityType?: { name?: string | null; key?: string | null } | null;
  currentStatus?: { name?: string | null } | null;
};

export class BoardCardExtraFieldsError extends Error {
  constructor(
    message: string,
    public readonly code: 'VALIDATION' = 'VALIDATION',
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = 'BoardCardExtraFieldsError';
  }
}

function isUuidLike(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

/** Read path: missing/invalid → empty list. */
export function parseBoardCardExtraFields(raw: unknown): BoardCardExtraFieldsV1 {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { version: 1, fieldIds: [] };
  }
  const root = raw as Record<string, unknown>;
  const block =
    'fieldIds' in root && Array.isArray(root.fieldIds)
      ? root
      : (root[CARD_EXTRA_FIELDS_KEY] as Record<string, unknown> | undefined);
  if (!block || typeof block !== 'object' || Array.isArray(block)) {
    return { version: 1, fieldIds: [] };
  }
  const ids = Array.isArray(block.fieldIds)
    ? block.fieldIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : [];
  const unique: string[] = [];
  for (const id of ids) {
    if (!unique.includes(id)) unique.push(id);
    if (unique.length >= CARD_EXTRA_FIELDS_MAX) break;
  }
  return { version: 1, fieldIds: unique };
}

/** Strict validate for create/PATCH. */
export function validateBoardCardExtraFieldsInput(input: unknown): BoardCardExtraFieldsV1 {
  if (input == null) return { version: 1, fieldIds: [] };
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new BoardCardExtraFieldsError('cardExtraFields must be an object');
  }
  const record = input as Record<string, unknown>;
  const ids = Array.isArray(record.fieldIds)
    ? record.fieldIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : [];
  const unique: string[] = [];
  for (const id of ids) {
    if (!isUuidLike(id)) {
      throw new BoardCardExtraFieldsError('cardExtraFields.fieldIds must be UUIDs');
    }
    if (!unique.includes(id)) unique.push(id);
  }
  if (unique.length > CARD_EXTRA_FIELDS_MAX) {
    throw new BoardCardExtraFieldsError(`At most ${CARD_EXTRA_FIELDS_MAX} card fields allowed`);
  }
  return { version: 1, fieldIds: unique };
}

export function mergeConfigurationWithCardExtraFields(
  existing: unknown,
  cardExtraFields: BoardCardExtraFieldsV1,
): Prisma.InputJsonValue {
  const out: Record<string, unknown> =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : {};
  if (cardExtraFields.fieldIds.length === 0) {
    delete out[CARD_EXTRA_FIELDS_KEY];
  } else {
    out[CARD_EXTRA_FIELDS_KEY] = {
      version: 1,
      fieldIds: cardExtraFields.fieldIds,
    };
  }
  return out as Prisma.InputJsonValue;
}

function tagsFromJson(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((t) => (typeof t === 'string' ? t.trim() : ''))
    .filter(Boolean);
}

function personLabel(user: { fullName?: string | null; email?: string | null } | null | undefined): string {
  if (!user) return '';
  return user.fullName?.trim() || user.email?.trim() || '';
}

function dateOnly(value: Date | string | null | undefined): string {
  if (!value) return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return '';
    return trimmed.slice(0, 10);
  }
  return value.toISOString().slice(0, 10);
}

function dateTimeLabel(value: Date | string | null | undefined): string {
  if (!value) return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return '';
    return trimmed.replace('T', ' ').slice(0, 16);
  }
  return value.toISOString().replace('T', ' ').slice(0, 16);
}

function emptyRow(
  field: { id: string; key: string; name: string },
): BoardCardFieldDisplay {
  return {
    fieldId: field.id,
    key: field.key,
    name: field.name,
    kind: 'text',
    text: 'None',
    empty: true,
  };
}

function textRow(
  field: { id: string; key: string; name: string },
  text: string,
  kind: 'text' | 'option' = 'text',
): BoardCardFieldDisplay {
  const trimmed = text.trim();
  if (!trimmed) return emptyRow(field);
  return {
    fieldId: field.id,
    key: field.key,
    name: field.name,
    kind,
    text: trimmed,
  };
}

function chipsRow(
  field: { id: string; key: string; name: string },
  chips: Array<{ label: string; color?: string | null }>,
): BoardCardFieldDisplay {
  const cleaned = chips.filter((c) => c.label.trim());
  if (cleaned.length === 0) return emptyRow(field);
  return {
    fieldId: field.id,
    key: field.key,
    name: field.name,
    kind: 'chips',
    chips: cleaned,
  };
}

type ValueRow = {
  activityId: string;
  fieldId: string;
  stringValue: string | null;
  textValue: string | null;
  numberValue: number | null;
  boolValue: boolean | null;
  dateValue: Date | null;
  dateTimeValue: Date | null;
  urlValue: string | null;
  option: { label: string; color: string | null } | null;
  user: { fullName: string | null; email: string | null } | null;
  multiOptions: Array<{ option: { label: string; color: string | null } }>;
  multiUsers: Array<{ user: { fullName: string | null; email: string | null } }>;
};

function displayFromValueRow(
  field: {
    id: string;
    key: string;
    name: string;
    type: FieldType;
    options?: Array<{ id: string; label: string; color: string | null }>;
  },
  row: ValueRow | undefined,
): BoardCardFieldDisplay {
  if (!row) return emptyRow(field);

  if (field.type === 'MULTI_SELECT' || row.multiOptions.length > 0) {
    if (row.multiOptions.length > 0) {
      return chipsRow(
        field,
        row.multiOptions.map((m) => ({
          label: m.option.label?.trim() || '',
          color: m.option.color ?? null,
        })),
      );
    }
    if (isCatalogueMultiKey(field.key)) {
      return chipsRow(field, []);
    }
    const projected = projectCustomMultiSelectValue({
      multiOptionIds: [],
      stringValue: row.stringValue,
      options: field.options ?? [],
    });
    if (Array.isArray(projected) && projected.length > 0) {
      return chipsRow(
        field,
        projected.map((token) => {
          const option = (field.options ?? []).find(
            (item) => item.id === token || item.label === token,
          );
          return {
            label: option?.label?.trim() || String(token),
            color: option?.color ?? null,
          };
        }),
      );
    }
    return chipsRow(field, []);
  }

  if (field.type === 'USER_MULTI' || row.multiUsers.length > 0) {
    const labels = row.multiUsers.map((m) => personLabel(m.user)).filter(Boolean);
    return labels.length > 0
      ? textRow(field, labels.join(', '))
      : emptyRow(field);
  }

  switch (field.type) {
    case 'SINGLE_SELECT':
    case 'PRIORITY':
      return textRow(field, row.option?.label || row.stringValue || '', 'option');
    case 'USER_SINGLE':
      return textRow(field, personLabel(row.user));
    case 'TOGGLE':
      if (row.boolValue === true) return textRow(field, 'Yes');
      if (row.boolValue === false) return textRow(field, 'No');
      return emptyRow(field);
    case 'NUMBER':
      return row.numberValue == null ? emptyRow(field) : textRow(field, String(row.numberValue));
    case 'DATE':
      return textRow(field, dateOnly(row.dateValue));
    case 'DATETIME':
      return textRow(field, dateTimeLabel(row.dateTimeValue));
    case 'URL':
      return textRow(field, row.urlValue || row.stringValue || '');
    default:
      return textRow(field, row.stringValue || row.textValue || '');
  }
}

function displayFromActivityColumn(
  field: { id: string; key: string; name: string; type: FieldType },
  activity: ActivityForCardFields,
): BoardCardFieldDisplay | null {
  switch (field.key) {
    case 'PARENT': {
      const parent = activity.parent;
      if (!parent) return emptyRow(field);
      const label = parent.key?.trim() || parent.summary?.trim() || '';
      return textRow(field, label);
    }
    case 'REPORTER':
      return textRow(field, personLabel(activity.reporter));
    case 'ASSIGNEE':
      return textRow(field, personLabel(activity.assignee));
    case 'SUMMARY':
      return textRow(field, activity.summary || '');
    case 'DESCRIPTION':
      return textRow(field, activity.description || '');
    case 'PRIORITY':
      return textRow(field, activity.priorityOption?.name || '', 'option');
    case 'STATUS':
      return textRow(field, activity.currentStatus?.name || '', 'option');
    case 'ACTIVITY_TYPE':
    case 'TYPE':
      return textRow(field, activity.activityType?.name || activity.activityType?.key || '');
    case 'LABELS':
      return chipsRow(
        field,
        tagsFromJson(activity.tags).map((label) => ({ label, color: null })),
      );
    case 'DUE_DATE':
      return textRow(field, dateOnly(activity.dueDate));
    case 'START_DATE':
      return textRow(field, dateOnly(activity.startDate));
    default:
      return null;
  }
}

/**
 * Resolve display rows for configured card fields (ordered by fieldIds).
 * Empty values → row with empty:true / text "None" (Q743.3 B).
 */
export async function enrichActivitiesWithCardFields<T extends ActivityForCardFields>(
  activities: T[],
  configuration: unknown,
): Promise<Array<T & { cardFields: BoardCardFieldDisplay[] }>> {
  const { fieldIds } = parseBoardCardExtraFields(configuration);
  if (fieldIds.length === 0 || activities.length === 0) {
    return activities.map((a) => ({ ...a, cardFields: [] as BoardCardFieldDisplay[] }));
  }

  const fields = await prisma.fieldDefinition.findMany({
    where: { id: { in: fieldIds } },
    select: {
      id: true,
      key: true,
      name: true,
      type: true,
      options: { select: { id: true, label: true, color: true } },
    },
  });
  const byId = new Map(fields.map((f) => [f.id, f]));
  const orderedMeta = fieldIds.map((id) => byId.get(id)).filter(Boolean) as typeof fields;
  if (orderedMeta.length === 0) {
    return activities.map((a) => ({ ...a, cardFields: [] as BoardCardFieldDisplay[] }));
  }

  const activityIds = activities.map((a) => a.id);
  const activityBackedKeys = new Set([
    'PARENT',
    'REPORTER',
    'ASSIGNEE',
    'SUMMARY',
    'DESCRIPTION',
    'PRIORITY',
    'STATUS',
    'ACTIVITY_TYPE',
    'TYPE',
    'LABELS',
    'DUE_DATE',
    'START_DATE',
  ]);
  const customIds = orderedMeta.filter((f) => !activityBackedKeys.has(f.key)).map((f) => f.id);

  const valueRows: ValueRow[] =
    customIds.length === 0
      ? []
      : await prisma.activityFieldValue.findMany({
          where: { activityId: { in: activityIds }, fieldId: { in: customIds } },
          select: {
            activityId: true,
            fieldId: true,
            stringValue: true,
            textValue: true,
            numberValue: true,
            boolValue: true,
            dateValue: true,
            dateTimeValue: true,
            urlValue: true,
            option: { select: { label: true, color: true } },
            user: { select: { fullName: true, email: true } },
            multiOptions: {
              orderBy: { orderIndex: 'asc' },
              select: { option: { select: { label: true, color: true } } },
            },
            multiUsers: {
              select: { user: { select: { fullName: true, email: true } } },
            },
          },
        });

  const valuesByActivity = new Map<string, Map<string, ValueRow>>();
  for (const row of valueRows) {
    let m = valuesByActivity.get(row.activityId);
    if (!m) {
      m = new Map();
      valuesByActivity.set(row.activityId, m);
    }
    m.set(row.fieldId, row);
  }

  return activities.map((activity) => {
    const cardFields: BoardCardFieldDisplay[] = [];
    const valueMap = valuesByActivity.get(activity.id);

    for (const field of orderedMeta) {
      const fromActivity = displayFromActivityColumn(field, activity);
      if (fromActivity) {
        cardFields.push(fromActivity);
        continue;
      }
      cardFields.push(displayFromValueRow(field, valueMap?.get(field.id)));
    }

    return { ...activity, cardFields };
  });
}
