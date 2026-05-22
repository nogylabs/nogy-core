import prisma from '../../../platform/persistence/prisma.js';
import { SprintServiceError, loadSprintWithBoardOrThrow } from './sprints.service.js';

export const RETRO_COLUMN_KEYS = ['WENT_WELL', 'TO_IMPROVE', 'ACTION_ITEMS', 'SHOUTOUTS'] as const;
export type RetroColumnKey = (typeof RETRO_COLUMN_KEYS)[number];

function assertColumnKey(key: string) {
  if (!RETRO_COLUMN_KEYS.includes(key as RetroColumnKey)) {
    throw new SprintServiceError('Invalid retro columnKey', 'VALIDATION_ERROR', 400);
  }
}

function retroToJson(row: {
  id: string;
  sprintId: string;
  columnKey: string;
  content: string;
  isAnonymous: boolean;
  createdById: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: row.id,
    sprintId: row.sprintId,
    columnKey: row.columnKey,
    content: row.content,
    isAnonymous: row.isAnonymous,
    createdById: row.createdById,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listRetroCards(sprintId: string) {
  await loadSprintWithBoardOrThrow(sprintId);
  const rows = await prisma.sprintRetroCard.findMany({
    where: { sprintId },
    orderBy: { createdAt: 'asc' },
  });
  return rows.map(retroToJson);
}

export async function createRetroCard(
  sprintId: string,
  input: { columnKey: string; content: string; isAnonymous?: boolean },
  createdById?: string,
) {
  await loadSprintWithBoardOrThrow(sprintId);
  assertColumnKey(input.columnKey);
  if (!input.content?.trim()) {
    throw new SprintServiceError('Retro content is required', 'VALIDATION_ERROR', 400);
  }
  const row = await prisma.sprintRetroCard.create({
    data: {
      sprintId,
      columnKey: input.columnKey,
      content: input.content.trim(),
      isAnonymous: input.isAnonymous ?? true,
      createdById: createdById ?? null,
    },
  });
  return retroToJson(row);
}

export async function updateRetroCard(
  sprintId: string,
  cardId: string,
  patch: { columnKey?: string; content?: string; isAnonymous?: boolean },
) {
  await loadSprintWithBoardOrThrow(sprintId);
  const existing = await prisma.sprintRetroCard.findFirst({ where: { id: cardId, sprintId } });
  if (!existing) {
    throw new SprintServiceError('Retro card not found', 'RETRO_NOT_FOUND', 404);
  }
  if (patch.columnKey !== undefined) assertColumnKey(patch.columnKey);
  const row = await prisma.sprintRetroCard.update({
    where: { id: cardId },
    data: {
      ...(patch.columnKey !== undefined ? { columnKey: patch.columnKey } : {}),
      ...(patch.content !== undefined ? { content: patch.content.trim() } : {}),
      ...(patch.isAnonymous !== undefined ? { isAnonymous: patch.isAnonymous } : {}),
    },
  });
  return retroToJson(row);
}

export async function deleteRetroCard(sprintId: string, cardId: string) {
  await loadSprintWithBoardOrThrow(sprintId);
  const existing = await prisma.sprintRetroCard.findFirst({ where: { id: cardId, sprintId } });
  if (!existing) {
    throw new SprintServiceError('Retro card not found', 'RETRO_NOT_FOUND', 404);
  }
  await prisma.sprintRetroCard.delete({ where: { id: cardId } });
}
