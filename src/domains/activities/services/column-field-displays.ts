import type { FieldType } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import {
  isCatalogueMultiKey,
  projectCustomMultiSelectValue,
} from '../core/multi-select-value.js';

const COLUMN_NAME_ALIASES: Record<string, string> = {
  'due date': 'Due date',
};

function columnName(name: string): string {
  return COLUMN_NAME_ALIASES[name.trim().toLowerCase()] ?? name.trim();
}

function personLabel(user: { fullName: string | null; email: string | null } | null | undefined): string {
  if (!user) return '';
  return user.fullName?.trim() || user.email?.trim() || '';
}

function dateOnly(value: Date | null | undefined): string {
  if (!value) return '';
  return value.toISOString().slice(0, 10);
}

function dateTimeLabel(value: Date | null | undefined): string {
  if (!value) return '';
  return value.toISOString().replace('T', ' ').slice(0, 16);
}

type FieldValueRow = {
  activityId: string;
  stringValue: string | null;
  textValue: string | null;
  numberValue: number | null;
  boolValue: boolean | null;
  dateValue: Date | null;
  dateTimeValue: Date | null;
  urlValue: string | null;
  field: {
    name: string;
    type: FieldType;
    key?: string;
    options?: Array<{ id: string; label: string }>;
  };
  option: { label: string } | null;
  user: { fullName: string | null; email: string | null } | null;
  multiOptions: Array<{ option: { label: string } }>;
  multiUsers: Array<{ user: { fullName: string | null; email: string | null } }>;
};

function displayFor(row: FieldValueRow): string {
  if (row.multiOptions.length > 0) {
    return row.multiOptions.map((entry) => entry.option.label).filter(Boolean).join(', ');
  }
  if (row.field.type === 'MULTI_SELECT' && !isCatalogueMultiKey(row.field.key) && row.stringValue) {
    const projected = projectCustomMultiSelectValue({
      multiOptionIds: [],
      stringValue: row.stringValue,
      options: row.field.options ?? [],
    });
    if (Array.isArray(projected)) {
      const labels = projected.map((token) => {
        const option = (row.field.options ?? []).find(
          (item) => item.id === token || item.label === token,
        );
        return option?.label?.trim() || String(token);
      });
      return labels.filter(Boolean).join(', ');
    }
  }
  if (row.multiUsers.length > 0) {
    return row.multiUsers.map((entry) => personLabel(entry.user)).filter(Boolean).join(', ');
  }

  switch (row.field.type) {
    case 'SINGLE_SELECT':
    case 'PRIORITY':
      return row.option?.label?.trim() || row.stringValue?.trim() || '';
    case 'USER_SINGLE':
      return personLabel(row.user);
    case 'TOGGLE':
      if (row.boolValue === true) return 'Yes';
      if (row.boolValue === false) return 'No';
      return '';
    case 'NUMBER':
      return row.numberValue == null ? '' : String(row.numberValue);
    case 'DATE':
      return dateOnly(row.dateValue);
    case 'DATETIME':
      return dateTimeLabel(row.dateTimeValue);
    case 'URL':
      return row.urlValue?.trim() || row.stringValue?.trim() || '';
    default:
      return row.stringValue?.trim() || row.textValue?.trim() || '';
  }
}

export async function loadColumnFieldDisplays(activityIds: string[]): Promise<Map<string, Record<string, string>>> {
  const ids = [...new Set(activityIds.filter(Boolean))];
  const out = new Map<string, Record<string, string>>();
  ids.forEach((id) => out.set(id, {}));
  if (ids.length === 0) return out;

  const rows = await prisma.activityFieldValue.findMany({
    where: { activityId: { in: ids } },
    select: {
      activityId: true,
      stringValue: true,
      textValue: true,
      numberValue: true,
      boolValue: true,
      dateValue: true,
      dateTimeValue: true,
      urlValue: true,
      field: {
        select: {
          name: true,
          type: true,
          key: true,
          options: { select: { id: true, label: true } },
        },
      },
      option: { select: { label: true } },
      user: { select: { fullName: true, email: true } },
      multiOptions: {
        orderBy: { orderIndex: 'asc' },
        select: { option: { select: { label: true } } },
      },
      multiUsers: {
        select: { user: { select: { fullName: true, email: true } } },
      },
    },
  });

  for (const row of rows) {
    const text = displayFor(row);
    const name = columnName(row.field.name);
    if (!name || !text) continue;
    const bucket = out.get(row.activityId) ?? {};
    bucket[name] = text;
    out.set(row.activityId, bucket);
  }
  return out;
}

export async function withColumnFieldDisplays<T extends { id: string }>(
  rows: T[],
): Promise<Array<T & { columnValues: Record<string, string> }>> {
  const displays = await loadColumnFieldDisplays(rows.map((row) => row.id));
  return rows.map((row) => ({
    ...row,
    columnValues: displays.get(row.id) ?? {},
  }));
}
