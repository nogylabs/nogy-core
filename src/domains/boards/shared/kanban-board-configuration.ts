import type { Prisma } from '@prisma/client';
import {
  mergeConfigurationWithDataSource,
  parseBoardDataSource,
  validateBoardDataSourceInput,
  type BoardDataSourceV1,
} from './board-data-source.js';
import {
  mergeConfigurationWithCardExtraFields,
  parseBoardCardExtraFields,
  validateBoardCardExtraFieldsInput,
  type BoardCardExtraFieldsV1,
} from './board-card-extra-fields.js';

/** Kanban-specific keys in `Board.configuration` (NG-115 Ph5). */
export const KANBAN_CONFIG_DEFAULT_ASSIGNEE_FILTER = 'defaultAssigneeFilterCurrentUser';

export type KanbanBoardConfiguration = {
  defaultAssigneeFilterCurrentUser?: boolean;
  dataSource?: BoardDataSourceV1 | Record<string, unknown>;
  cardExtraFields?: BoardCardExtraFieldsV1 | Record<string, unknown>;
};

export function parseKanbanBoardConfiguration(raw: unknown): KanbanBoardConfiguration {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const record = raw as Record<string, unknown>;
  return {
    defaultAssigneeFilterCurrentUser: record[KANBAN_CONFIG_DEFAULT_ASSIGNEE_FILTER] === true,
    dataSource: parseBoardDataSource(raw),
    cardExtraFields: parseBoardCardExtraFields(raw),
  };
}

export function mergeKanbanBoardConfiguration(
  existing: unknown,
  patch: Partial<KanbanBoardConfiguration>
): Prisma.InputJsonValue {
  let out: Record<string, unknown> =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : {};

  if (patch.defaultAssigneeFilterCurrentUser === true) {
    out[KANBAN_CONFIG_DEFAULT_ASSIGNEE_FILTER] = true;
  } else if (patch.defaultAssigneeFilterCurrentUser === false) {
    delete out[KANBAN_CONFIG_DEFAULT_ASSIGNEE_FILTER];
  }

  if (patch.dataSource !== undefined) {
    const validated = validateBoardDataSourceInput(patch.dataSource);
    out = mergeConfigurationWithDataSource(out, validated) as Record<string, unknown>;
  }

  if (patch.cardExtraFields !== undefined) {
    const validated = validateBoardCardExtraFieldsInput(patch.cardExtraFields);
    out = mergeConfigurationWithCardExtraFields(out, validated) as Record<string, unknown>;
  }

  return out as Prisma.InputJsonValue;
}

export function defaultKanbanConfigurationForNewBoard(
  onboardingDesk: boolean,
  dataSource?: BoardDataSourceV1,
): Prisma.InputJsonValue {
  const base = mergeKanbanBoardConfiguration({}, {
    defaultAssigneeFilterCurrentUser: onboardingDesk,
  });
  return mergeConfigurationWithDataSource(base, dataSource ?? { version: 1, mode: 'ALL' });
}

export function isDefaultAssigneeFilterCurrentUser(raw: unknown): boolean {
  return parseKanbanBoardConfiguration(raw).defaultAssigneeFilterCurrentUser === true;
}
