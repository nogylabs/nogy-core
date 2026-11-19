import prisma from '../../../../platform/persistence/prisma.js';
import { assertWorkspaceReadable } from '../../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../../platform/authz/workspace-authz.errors.js';
import { ActivitySearchValidationError } from './activity-search.service.js';

/**
 * NGDEV-362-P1 — searchable field contract for MCP agents.
 * Complements getWorkspaceSummary.availableFields with operators + valueIdentifier.
 *
 * Honesty rule: only mark `searchable: true` for filters that `mcpSearchActivities`
 * actually applies today. Unsupported scoping args must fail closed (not void).
 */

export type ActivitySearchSchemaField = {
  key: string;
  name: string;
  type: string;
  searchable: boolean;
  operators: string[];
  valueIdentifier: string;
  options?: Array<{ id: string; key: string; name: string }>;
  optionsLookupRequired?: boolean;
  builtIn?: boolean;
};

export type ActivitySearchSchemaResult = {
  workspaceId: string;
  filterComposition: {
    acrossGroups: 'AND';
    withinMultiValue: 'explicitOperator';
  };
  sortFields: string[];
  fields: ActivitySearchSchemaField[];
};

const BUILT_INS: ActivitySearchSchemaField[] = [
  {
    key: 'ACTIVITY_TYPE',
    name: 'Activity type',
    type: 'ACTIVITY_TYPE',
    searchable: true,
    operators: ['eq', 'in', 'notIn'],
    valueIdentifier: 'typeKey',
    builtIn: true,
    optionsLookupRequired: true,
  },
  {
    key: 'STATUS',
    name: 'Status',
    type: 'STATUS',
    searchable: true,
    operators: ['eq', 'in', 'notIn'],
    valueIdentifier: 'statusKey',
    builtIn: true,
    optionsLookupRequired: true,
  },
  {
    key: 'ASSIGNEE',
    name: 'Assignee',
    type: 'USER_SINGLE',
    searchable: true,
    operators: ['eq', 'in', 'notIn'],
    valueIdentifier: 'userId',
    builtIn: true,
    optionsLookupRequired: true,
  },
  {
    key: 'REPORTER',
    name: 'Reporter',
    type: 'USER_SINGLE',
    searchable: true,
    operators: ['eq', 'in', 'notIn'],
    valueIdentifier: 'userId',
    builtIn: true,
    optionsLookupRequired: true,
  },
  {
    key: 'LABELS',
    name: 'Labels',
    type: 'LABELS',
    searchable: true,
    operators: ['containsAny', 'containsAll', 'containsNone'],
    valueIdentifier: 'text',
    builtIn: true,
  },
  {
    key: 'PRIORITY',
    name: 'Priority',
    type: 'PRIORITY',
    searchable: true,
    operators: ['eq', 'in', 'notIn'],
    valueIdentifier: 'optionId',
    builtIn: true,
    optionsLookupRequired: true,
  },
  {
    key: 'QUERY',
    name: 'Text query',
    type: 'TEXT',
    searchable: true,
    operators: ['contains'],
    valueIdentifier: 'text',
    builtIn: true,
  },
];

/** Scheme field types wired through runActivitySearchQuery / customFields (NGDEV-362-P1). */
const SEARCHABLE_SCHEME_TYPES = new Set([
  'SINGLE_SELECT',
  'MULTI_SELECT',
  'USER_SINGLE',
  'USER_MULTI',
  'PRIORITY',
  'LABELS',
]);

function operatorsForFieldType(type: string): { operators: string[]; valueIdentifier: string; optionsLookupRequired?: boolean } {
  switch (type) {
    case 'SINGLE_SELECT':
    case 'PRIORITY':
      return { operators: ['eq', 'in', 'notIn'], valueIdentifier: 'optionId', optionsLookupRequired: false };
    case 'MULTI_SELECT':
      return { operators: ['containsAny', 'containsAll', 'containsNone'], valueIdentifier: 'optionId', optionsLookupRequired: false };
    case 'USER_SINGLE':
      return { operators: ['eq', 'in', 'notIn'], valueIdentifier: 'userId', optionsLookupRequired: true };
    case 'USER_MULTI':
      return { operators: ['containsAny', 'containsAll', 'containsNone'], valueIdentifier: 'userId', optionsLookupRequired: true };
    case 'DATE':
    case 'DATETIME':
      return { operators: ['eq', 'gte', 'lte', 'between'], valueIdentifier: 'date' };
    case 'NUMBER':
      return { operators: ['eq', 'gte', 'lte', 'between'], valueIdentifier: 'number' };
    case 'LABELS':
      return { operators: ['containsAny', 'containsAll', 'containsNone'], valueIdentifier: 'text' };
    case 'TEXT':
    case 'LONG_TEXT':
      return { operators: ['contains'], valueIdentifier: 'text' };
    default:
      return { operators: ['eq'], valueIdentifier: 'text', optionsLookupRequired: true };
  }
}

export async function getActivitySearchSchema(params: {
  actorId: string;
  globalRole?: string;
  workspaceId: string;
  activityTypeKey?: string;
  boardId?: string;
}): Promise<ActivitySearchSchemaResult> {
  await assertWorkspaceReadable(params.actorId, params.globalRole, params.workspaceId);

  const workspace = await prisma.workspace.findUnique({
    where: { id: params.workspaceId },
    select: {
      id: true,
      screenScheme: {
        select: {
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
                      options: {
                        select: { id: true, key: true, label: true },
                        orderBy: { orderIndex: 'asc' },
                        take: 40,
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
    },
  });
  if (!workspace) throw new WorkspaceAuthzError('Workspace not found', 404);

  // Fail closed: do not silently ignore scoping the engine does not apply yet.
  if (typeof params.boardId === 'string' && params.boardId.trim()) {
    throw new ActivitySearchValidationError(
      'boardId is not supported on getActivitySearchSchema',
      { param: 'boardId' },
    );
  }
  if (typeof params.activityTypeKey === 'string' && params.activityTypeKey.trim()) {
    throw new ActivitySearchValidationError(
      'activityTypeKey schema scoping is not supported (field applicability narrowing)',
      { param: 'activityTypeKey' },
    );
  }

  const schemeFields: ActivitySearchSchemaField[] =
    workspace.screenScheme?.fieldScheme?.fields.map(({ field: f }) => {
      const meta = operatorsForFieldType(f.type);
      const inlineOptions =
        f.options.length > 0
          ? f.options.map((o) => ({ id: o.id, key: o.key, name: o.label }))
          : undefined;
      const keyUpper = f.key.toUpperCase();
      const searchable =
        SEARCHABLE_SCHEME_TYPES.has(f.type) || keyUpper === 'LABELS' || keyUpper === 'TAGS';
      return {
        key: f.key,
        name: f.name,
        type: f.type,
        searchable,
        operators: meta.operators,
        valueIdentifier: meta.valueIdentifier,
        options: inlineOptions,
        optionsLookupRequired: meta.optionsLookupRequired ?? (!inlineOptions || inlineOptions.length === 0),
        builtIn: false,
      };
    }) ?? [];

  // Prefer built-ins for STATUS/ASSIGNEE/LABELS; drop scheme duplicates by key.
  const builtInKeys = new Set(BUILT_INS.map((f) => f.key.toUpperCase()));
  const dedupedScheme = schemeFields.filter((f) => !builtInKeys.has(f.key.toUpperCase()));

  // Enrich STATUS / ACTIVITY_TYPE with compact option lists when small.
  const [statuses, types] = await Promise.all([
    prisma.activityStatus.findMany({
      select: { id: true, key: true, name: true },
      orderBy: { createdAt: 'asc' },
      take: 50,
    }),
    prisma.activityType.findMany({
      select: { id: true, key: true, name: true },
      orderBy: { name: 'asc' },
      take: 50,
    }),
  ]);

  const fields = BUILT_INS.map((f) => {
    if (f.key === 'STATUS') {
      return {
        ...f,
        options: statuses.map((s) => ({ id: s.id, key: s.key, name: s.name })),
        optionsLookupRequired: false,
      };
    }
    if (f.key === 'ACTIVITY_TYPE') {
      return {
        ...f,
        options: types.map((t) => ({ id: t.id, key: t.key, name: t.name })),
        optionsLookupRequired: false,
      };
    }
    return f;
  }).concat(dedupedScheme);

  return {
    workspaceId: params.workspaceId,
    filterComposition: {
      acrossGroups: 'AND',
      withinMultiValue: 'explicitOperator',
    },
    sortFields: ['updatedAt', 'key', 'summary'],
    fields,
  };
}
