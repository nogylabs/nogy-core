import type { Prisma } from '@prisma/client';

/** Kanban-specific keys in `Board.configuration` (NG-115 Ph5). */
export const KANBAN_CONFIG_DEFAULT_ASSIGNEE_FILTER = 'defaultAssigneeFilterCurrentUser';

export type KanbanBoardConfiguration = {
  defaultAssigneeFilterCurrentUser?: boolean;
};

export function parseKanbanBoardConfiguration(raw: unknown): KanbanBoardConfiguration {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const record = raw as Record<string, unknown>;
  return {
    defaultAssigneeFilterCurrentUser: record[KANBAN_CONFIG_DEFAULT_ASSIGNEE_FILTER] === true,
  };
}

export function mergeKanbanBoardConfiguration(
  existing: unknown,
  patch: Partial<KanbanBoardConfiguration>
): Prisma.InputJsonValue {
  const base = parseKanbanBoardConfiguration(existing);
  const next: KanbanBoardConfiguration = { ...base, ...patch };
  const out: Record<string, unknown> =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : {};
  if (next.defaultAssigneeFilterCurrentUser === true) {
    out[KANBAN_CONFIG_DEFAULT_ASSIGNEE_FILTER] = true;
  } else {
    delete out[KANBAN_CONFIG_DEFAULT_ASSIGNEE_FILTER];
  }
  return out as Prisma.InputJsonValue;
}

export function defaultKanbanConfigurationForNewBoard(onboardingDesk: boolean): Prisma.InputJsonValue {
  return mergeKanbanBoardConfiguration({}, {
    defaultAssigneeFilterCurrentUser: onboardingDesk,
  });
}

export function isDefaultAssigneeFilterCurrentUser(raw: unknown): boolean {
  return parseKanbanBoardConfiguration(raw).defaultAssigneeFilterCurrentUser === true;
}
