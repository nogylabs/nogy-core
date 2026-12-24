/**
 * Human-readable MCP field values.
 * Scalar columns stay as stored. Labels are additive.
 * Custom multiple-select search values project option ids.
 */

import {
  isCatalogueMultiKey,
  projectCustomMultiSelectValue,
} from '../../core/multi-select-value.js';

export const MCP_FIELD_OPTION_CAP = 200;

export type McpOptionPair = {
  id: string;
  key: string | null;
  label: string | null;
};

export type McpUserPair = {
  id: string;
  fullName: string | null;
  email: string | null;
};

export type McpFieldPresentation = {
  fieldKey: string | null;
  fieldName: string | null;
  fieldType: string | null;
  optionLabel: string | null;
  options?: McpOptionPair[];
  users?: McpUserPair[];
};

type OptionRow = { id: string; key: string; label: string } | null;
type UserRow = { id: string; email: string | null; fullName: string | null } | null;

export type StoredMcpFieldValue = {
  activityId: string;
  fieldId: string;
  stringValue: string | null;
  textValue: string | null;
  numberValue: number | null;
  boolValue: boolean | null;
  dateValue: Date | null;
  dateTimeValue: Date | null;
  urlValue: string | null;
  optionId: string | null;
  userId: string | null;
  field: {
    key: string;
    name: string;
    type: string;
    options?: Array<{ id: string; key: string; label: string }>;
  } | null;
  option: OptionRow;
  user: UserRow;
  multiOptions: Array<{ optionId: string; orderIndex: number; option: OptionRow }>;
  multiUsers: Array<{ userId: string; user: UserRow }>;
};

export type McpActivityFieldValueRow = StoredMcpFieldValue & {
  id: string;
  createdAt: Date;
  updatedAt: Date;
};

export type McpSearchCustomField = McpFieldPresentation & {
  fieldId: string;
  value: unknown;
};

export const mcpStoredFieldValueSelect = {
  activityId: true,
  fieldId: true,
  stringValue: true,
  textValue: true,
  numberValue: true,
  boolValue: true,
  dateValue: true,
  dateTimeValue: true,
  urlValue: true,
  optionId: true,
  userId: true,
  field: {
    select: {
      key: true,
      name: true,
      type: true,
      options: { select: { id: true, key: true, label: true }, orderBy: { orderIndex: 'asc' as const } },
    },
  },
  option: { select: { id: true, key: true, label: true } },
  user: { select: { id: true, email: true, fullName: true } },
  multiOptions: {
    orderBy: { orderIndex: 'asc' as const },
    select: {
      optionId: true,
      orderIndex: true,
      option: { select: { id: true, key: true, label: true } },
    },
  },
  multiUsers: {
    select: {
      userId: true,
      user: { select: { id: true, email: true, fullName: true } },
    },
  },
};

function optionPair(id: string, option: OptionRow): McpOptionPair {
  return {
    id,
    key: option?.key ?? null,
    label: option?.label ?? null,
  };
}

function userPair(id: string, user: UserRow): McpUserPair {
  return {
    id,
    fullName: user?.fullName ?? null,
    email: user?.email ?? null,
  };
}

/** Search `value` precedence matches the pre-NG-780 projection, including ISO dates. */
function customMultiSelectIds(row: StoredMcpFieldValue): string[] {
  const multiOptions = [...row.multiOptions].sort((a, b) => a.orderIndex - b.orderIndex);
  if (multiOptions.length > 0) return multiOptions.map((o) => o.optionId);
  if (row.field?.type !== 'MULTI_SELECT' || isCatalogueMultiKey(row.field.key)) return [];
  const projected = projectCustomMultiSelectValue({
    multiOptionIds: [],
    stringValue: row.stringValue,
    options: row.field.options ?? [],
  });
  return Array.isArray(projected) ? projected.map(String) : [];
}

export function mcpSearchFieldValue(row: StoredMcpFieldValue): unknown {
  const multiOptions = [...row.multiOptions].sort((a, b) => a.orderIndex - b.orderIndex);
  if (multiOptions.length > 0) return multiOptions.map((o) => o.optionId);
  const recovered = customMultiSelectIds(row);
  if (recovered.length > 0) return recovered;
  if (row.multiUsers.length > 0) return row.multiUsers.map((u) => u.userId);
  if (row.optionId != null) return row.optionId;
  if (row.userId != null) return row.userId;
  if (row.stringValue != null) return row.stringValue;
  if (row.textValue != null) return row.textValue;
  if (row.numberValue != null) return row.numberValue;
  if (row.dateTimeValue != null) return row.dateTimeValue.toISOString();
  if (row.dateValue != null) return row.dateValue.toISOString();
  if (row.boolValue != null) return row.boolValue;
  return null;
}

export function presentMcpFieldValue(row: StoredMcpFieldValue): McpFieldPresentation {
  const multiOptions = [...row.multiOptions].sort((a, b) => a.orderIndex - b.orderIndex);
  const presentation: McpFieldPresentation = {
    fieldKey: row.field?.key ?? null,
    fieldName: row.field?.name ?? null,
    fieldType: row.field?.type ?? null,
    optionLabel: null,
  };

  if (multiOptions.length > 0) {
    presentation.options = multiOptions.map((o) => optionPair(o.optionId, o.option));
    return presentation;
  }
  const recoveredIds = customMultiSelectIds(row);
  if (recoveredIds.length > 0) {
    const catalog = row.field?.options ?? [];
    presentation.options = recoveredIds.map((id) => {
      const option = catalog.find((item) => item.id === id) ?? null;
      return optionPair(id, option);
    });
    return presentation;
  }
  if (row.multiUsers.length > 0) {
    presentation.users = row.multiUsers.map((u) => userPair(u.userId, u.user));
    return presentation;
  }
  if (row.optionId != null) {
    presentation.optionLabel = row.option?.label ?? null;
    presentation.options = [optionPair(row.optionId, row.option)];
    return presentation;
  }
  if (row.userId != null) {
    presentation.users = [userPair(row.userId, row.user)];
  }
  return presentation;
}

export function toMcpSearchCustomField(row: StoredMcpFieldValue): McpSearchCustomField {
  return {
    fieldId: row.fieldId,
    value: mcpSearchFieldValue(row),
    ...presentMcpFieldValue(row),
  };
}

export function toMcpActivityFieldValue(row: McpActivityFieldValueRow) {
  const presentation = presentMcpFieldValue(row);
  return {
    id: row.id,
    activityId: row.activityId,
    fieldId: row.fieldId,
    stringValue: row.stringValue,
    textValue: row.textValue,
    numberValue: row.numberValue,
    boolValue: row.boolValue,
    dateValue: row.dateValue,
    dateTimeValue: row.dateTimeValue,
    urlValue: row.urlValue,
    optionId: row.optionId,
    userId: row.userId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    fieldKey: presentation.fieldKey,
    fieldName: presentation.fieldName,
    fieldType: presentation.fieldType,
    optionLabel: presentation.optionLabel,
    ...(presentation.options ? { options: presentation.options } : {}),
    ...(presentation.users ? { users: presentation.users } : {}),
  };
}

export function capFieldOptions<T>(options: T[], cap = MCP_FIELD_OPTION_CAP): { options: T[]; truncated: boolean } {
  if (options.length <= cap) return { options, truncated: false };
  return { options: options.slice(0, cap), truncated: true };
}
