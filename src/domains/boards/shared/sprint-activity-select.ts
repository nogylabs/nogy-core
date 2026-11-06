/** Shared activity projection for sprint/backlog lists (NG-501). */
export const SPRINT_ACTIVITY_LIST_SELECT = {
  id: true,
  key: true,
  summary: true,
  rank: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
  parentId: true,
  startDate: true,
  dueDate: true,
  tags: true,
  parent: {
    select: {
      id: true,
      key: true,
      summary: true,
    },
  },
  activityType: {
    select: {
      id: true,
      key: true,
      name: true,
      icon: true,
      color: true,
    },
  },
  currentStatus: {
    select: {
      id: true,
      key: true,
      name: true,
      color: true,
      category: true,
    },
  },
  priorityOptionId: true,
  priorityOption: {
    select: {
      id: true,
      key: true,
      name: true,
      color: true,
      weight: true,
    },
  },
  reporter: {
    select: {
      id: true,
      email: true,
      fullName: true,
    },
  },
  assignee: {
    select: {
      id: true,
      email: true,
      fullName: true,
    },
  },
} as const;

export type SprintActivityListRow = {
  id: string;
  key: string;
  summary: string;
  rank: string | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  parentId: string | null;
  startDate: Date | null;
  dueDate: Date | null;
  tags: unknown;
  parent: { id: string; key: string; summary: string } | null;
  activityType: {
    id: string;
    key: string;
    name: string;
    icon: string | null;
    color: string | null;
  };
  currentStatus: {
    id: string;
    key: string;
    name: string;
    color: string | null;
    category: string;
  };
  priorityOptionId: string | null;
  priorityOption: {
    id: string;
    key: string;
    name: string;
    color: string | null;
    weight: number;
  } | null;
  reporter: { id: string; email: string; fullName: string | null };
  assignee: { id: string; email: string; fullName: string | null } | null;
};

export function activityToSprintDto(
  row: SprintActivityListRow,
  storyPoints: number,
  membership?: {
    committedAtStart: boolean;
    addedAfterStart: boolean;
    storyPointsSnapshot: number | null;
  },
) {
  return {
    id: row.id,
    key: row.key,
    summary: row.summary,
    rank: row.rank,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    parentId: row.parentId,
    startDate: row.startDate?.toISOString() ?? null,
    dueDate: row.dueDate?.toISOString() ?? null,
    parent: row.parent,
    tags: row.tags,
    activityType: row.activityType,
    currentStatus: row.currentStatus,
    priorityOptionId: row.priorityOptionId,
    priorityOption: row.priorityOption,
    reporter: row.reporter,
    assignee: row.assignee,
    storyPoints,
    completedAt: row.completedAt?.toISOString() ?? null,
    membership: membership ?? null,
  };
}
