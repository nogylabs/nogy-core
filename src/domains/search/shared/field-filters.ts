/** NG-740 — custom field filter tokens for GET /api/search (`ff` query param). */

export const SEARCH_FILTERABLE_FIELD_TYPES = [
  'SINGLE_SELECT',
  'MULTI_SELECT',
  'USER_SINGLE',
  'USER_MULTI',
] as const;

export type SearchFilterableFieldType = (typeof SEARCH_FILTERABLE_FIELD_TYPES)[number];

export type CustomFieldFilter = {
  fieldId: string;
  type: SearchFilterableFieldType;
  values: string[];
};

export type ParsedFieldFilterToken = {
  fieldId: string;
  values: string[];
};

/** `ff=fieldId:v1|v2;fieldId2:v3` */
export function parseFieldFilterParam(raw: unknown): ParsedFieldFilterToken[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const out: ParsedFieldFilterToken[] = [];
  const seen = new Set<string>();
  for (const chunk of raw.split(';')) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(':');
    if (colon <= 0) continue;
    const fieldId = trimmed.slice(0, colon).trim();
    if (!fieldId || seen.has(fieldId)) continue;
    const values = trimmed
      .slice(colon + 1)
      .split('|')
      .map((v) => v.trim())
      .filter(Boolean);
    if (values.length === 0) continue;
    seen.add(fieldId);
    out.push({ fieldId, values });
  }
  return out;
}

export function encodeFieldFilterParam(filters: Array<{ fieldId: string; values: string[] }>): string {
  return filters
    .filter((f) => f.fieldId && f.values.length > 0)
    .map((f) => `${f.fieldId}:${f.values.join('|')}`)
    .join(';');
}

export function isSearchFilterableFieldType(type: string): type is SearchFilterableFieldType {
  return (SEARCH_FILTERABLE_FIELD_TYPES as readonly string[]).includes(type);
}

export function buildCustomFieldWhereClauses(filters: CustomFieldFilter[]): any[] {
  const clauses: any[] = [];
  for (const filter of filters) {
    if (!filter.values.length) continue;
    switch (filter.type) {
      case 'SINGLE_SELECT':
        clauses.push({
          fieldValues: {
            some: { fieldId: filter.fieldId, optionId: { in: filter.values } },
          },
        });
        break;
      case 'MULTI_SELECT':
        clauses.push({
          fieldValues: {
            some: {
              fieldId: filter.fieldId,
              multiOptions: { some: { optionId: { in: filter.values } } },
            },
          },
        });
        break;
      case 'USER_SINGLE':
        clauses.push({
          fieldValues: {
            some: { fieldId: filter.fieldId, userId: { in: filter.values } },
          },
        });
        break;
      case 'USER_MULTI':
        clauses.push({
          fieldValues: {
            some: {
              fieldId: filter.fieldId,
              multiUsers: { some: { userId: { in: filter.values } } },
            },
          },
        });
        break;
      default:
        break;
    }
  }
  return clauses;
}

export function buildLabelsWhereClause(labels: string[]): any | null {
  if (labels.length === 0) return null;
  return {
    OR: labels.map((label) => ({
      tags: { array_contains: [label] },
    })),
  };
}

/** NGDEV-362-P1 — structured label operators for MCP searchActivities. */
export type LabelsFilterOperator = 'containsAny' | 'containsAll' | 'containsNone';

export function buildLabelsOperatorWhere(
  operator: LabelsFilterOperator,
  values: string[],
): any | null {
  const labels = values.map((v) => (typeof v === 'string' ? v.trim() : '')).filter((v) => v.length > 0);
  if (labels.length === 0) return null;

  const anyClause = {
    OR: labels.map((label) => ({
      tags: { array_contains: [label] },
    })),
  };

  if (operator === 'containsAny') return anyClause;
  if (operator === 'containsAll') {
    return {
      AND: labels.map((label) => ({
        tags: { array_contains: [label] },
      })),
    };
  }
  // containsNone
  return { NOT: anyClause };
}
