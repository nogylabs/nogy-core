import prisma from '../../platform/persistence/prisma.js';
import type { Prisma } from '@prisma/client';
import type {
  PriorityOptionDto,
  PriorityOptionUsageDto,
  PriorityRemapInput,
  PrioritySchemeGetResponse,
  PrioritySchemePutOptionInput,
} from './priority-scheme.types.js';

const SYSTEM_SCHEME_NAME = 'System default priorities';

export function sortPriorityOptions<T extends { weight: number; name: string }>(options: T[]): T[] {
  return [...options].sort((a, b) => {
    if (b.weight !== a.weight) return b.weight - a.weight;
    return a.name.localeCompare(b.name);
  });
}

function toDto(row: {
  id: string;
  key: string;
  name: string;
  color: string | null;
  weight: number;
  isDefault: boolean;
}): PriorityOptionDto {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    color: row.color,
    weight: row.weight,
    isDefault: row.isDefault,
  };
}

export async function getOrCreateSystemPriorityScheme() {
  const existing = await prisma.priorityScheme.findFirst({
    where: { isSystemDefault: true, workspaceId: null, isActive: true },
    include: { options: true },
  });
  if (existing) return existing;

  return prisma.priorityScheme.create({
    data: {
      name: SYSTEM_SCHEME_NAME,
      isSystemDefault: true,
      isActive: true,
      options: {
        create: [
          { key: 'LOWEST', name: 'Lowest', color: '#9CA3AF', weight: 0, isDefault: false },
          { key: 'LOW', name: 'Low', color: '#3B82F6', weight: 10, isDefault: false },
          { key: 'MEDIUM', name: 'Medium', color: '#EAB308', weight: 20, isDefault: true },
          { key: 'HIGH', name: 'High', color: '#F97316', weight: 30, isDefault: false },
          { key: 'CRITICAL', name: 'Critical', color: '#B42318', weight: 40, isDefault: false },
        ],
      },
    },
    include: { options: true },
  });
}

export async function resolvePrioritySchemeForWorkspace(workspaceId: string) {
  const custom = await prisma.priorityScheme.findFirst({
    where: { workspaceId, isActive: true, isSystemDefault: false },
    include: { options: true },
    orderBy: { updatedAt: 'desc' },
  });
  if (custom) return custom;
  return getOrCreateSystemPriorityScheme();
}

export async function getDefaultPriorityOptionForWorkspace(workspaceId: string) {
  const scheme = await resolvePrioritySchemeForWorkspace(workspaceId);
  const def = scheme.options.find((o) => o.isDefault) ?? sortPriorityOptions(scheme.options)[0];
  return def ?? null;
}

export async function assertPriorityOptionInEffectiveScheme(
  workspaceId: string,
  priorityOptionId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const scheme = await resolvePrioritySchemeForWorkspace(workspaceId);
  const allowed = scheme.options.some((o) => o.id === priorityOptionId);
  if (!allowed) {
    return { ok: false, message: 'priorityOptionId is not valid for this workspace' };
  }
  return { ok: true };
}

export async function getSystemPrioritySchemeView(): Promise<PrioritySchemeGetResponse> {
  const scheme = await getOrCreateSystemPriorityScheme();
  return {
    success: true,
    mode: 'DEFAULTS',
    schemeId: scheme.id,
    options: sortPriorityOptions(scheme.options).map(toDto),
  };
}

export async function getWorkspacePrioritySchemeView(
  workspaceId: string,
): Promise<PrioritySchemeGetResponse> {
  const system = await getOrCreateSystemPriorityScheme();
  const custom = await prisma.priorityScheme.findFirst({
    where: { workspaceId, isActive: true, isSystemDefault: false },
    include: { options: true },
    orderBy: { updatedAt: 'desc' },
  });

  if (!custom) {
    return {
      success: true,
      mode: 'DEFAULTS',
      schemeId: system.id,
      options: sortPriorityOptions(system.options).map(toDto),
    };
  }

  return {
    success: true,
    mode: 'CUSTOM',
    schemeId: custom.id,
    options: sortPriorityOptions(custom.options).map(toDto),
  };
}

function validatePutOptions(inputs: PrioritySchemePutOptionInput[]): void {
  if (!inputs.length) throw new Error('At least one priority option is required');
  const defaultCount = inputs.filter((o) => o.isDefault).length;
  if (defaultCount !== 1) throw new Error('Exactly one option must be marked as default');
  const keys = new Set<string>();
  for (const o of inputs) {
    if (!o.name?.trim()) throw new Error('Option name is required');
    if (typeof o.weight !== 'number' || !Number.isFinite(o.weight) || o.weight < 0) {
      throw new Error('Option weight must be a non-negative number');
    }
    if (o.key) {
      const k = o.key.trim().toUpperCase();
      if (keys.has(k)) throw new Error(`Duplicate option key: ${k}`);
      keys.add(k);
    }
  }
}

export async function getPriorityOptionUsage(
  schemeId: string,
  optionIds: string[],
  workspaceId?: string,
): Promise<PriorityOptionUsageDto[]> {
  if (!optionIds.length) return [];
  const valid = await prisma.priorityOption.findMany({
    where: { schemeId, id: { in: optionIds } },
    select: { id: true },
  });
  const validIds = new Set(valid.map((o) => o.id));
  const usages: PriorityOptionUsageDto[] = [];
  for (const optionId of optionIds) {
    if (!validIds.has(optionId)) continue;
    const activityCount = await prisma.activity.count({
      where: {
        priorityOptionId: optionId,
        ...(workspaceId ? { workspaceId } : {}),
      },
    });
    usages.push({ optionId, activityCount });
  }
  return usages;
}

export async function getSystemPriorityOptionUsage(optionIds: string[]): Promise<PriorityOptionUsageDto[]> {
  const scheme = await getOrCreateSystemPriorityScheme();
  return getPriorityOptionUsage(scheme.id, optionIds);
}

export async function getWorkspacePriorityOptionUsage(
  workspaceId: string,
  optionIds: string[],
): Promise<PriorityOptionUsageDto[]> {
  const custom = await prisma.priorityScheme.findFirst({
    where: { workspaceId, isActive: true, isSystemDefault: false },
    select: { id: true },
  });
  if (!custom) return [];
  return getPriorityOptionUsage(custom.id, optionIds, workspaceId);
}

function validatePriorityRemaps(
  remaps: PriorityRemapInput[] | undefined,
  toDelete: Array<{ id: string; name: string }>,
  incomingIds: Set<string>,
  usageById: Map<string, number>,
): void {
  const toDeleteIds = new Set(toDelete.map((d) => d.id));
  const remapByFrom = new Map<string, string>();
  for (const r of remaps ?? []) {
    if (!r.fromOptionId || !r.toOptionId) {
      throw new Error('Each remap must include fromOptionId and toOptionId');
    }
    if (remapByFrom.has(r.fromOptionId)) {
      throw new Error('Duplicate remap for the same removed priority');
    }
    remapByFrom.set(r.fromOptionId, r.toOptionId);
    if (!toDeleteIds.has(r.fromOptionId)) {
      throw new Error('Remap fromOptionId must refer to a priority being removed');
    }
    if (!incomingIds.has(r.toOptionId)) {
      throw new Error('Remap target must remain in the saved priority list');
    }
    if (r.fromOptionId === r.toOptionId) {
      throw new Error('Remap target cannot be the same as the removed priority');
    }
  }
  for (const row of toDelete) {
    const count = usageById.get(row.id) ?? 0;
    if (count > 0 && !remapByFrom.has(row.id)) {
      throw new Error(
        `Remap required for "${row.name}" — ${count} activit${count === 1 ? 'y' : 'ies'} use this priority`,
      );
    }
  }
}

async function applyPriorityRemaps(
  tx: Prisma.TransactionClient,
  remaps: PriorityRemapInput[],
  activityScope?: { workspaceId: string },
): Promise<void> {
  for (const r of remaps) {
    await tx.activity.updateMany({
      where: { priorityOptionId: r.fromOptionId, ...activityScope },
      data: { priorityOptionId: r.toOptionId },
    });
  }
}

async function syncSchemeOptions(
  tx: Prisma.TransactionClient,
  schemeId: string,
  inputs: PrioritySchemePutOptionInput[],
  remaps: PriorityRemapInput[] | undefined,
  activityScope?: { workspaceId: string },
  newOptionKeyPrefix?: string,
): Promise<void> {
  const existing = await tx.priorityOption.findMany({ where: { schemeId } });
  const existingById = new Map(existing.map((o) => [o.id, o]));
  const incomingIds = new Set(inputs.filter((i) => i.id).map((i) => i.id!));

  const toDelete = existing.filter((e) => !incomingIds.has(e.id));
  for (const row of toDelete) {
    if (row.isDefault) throw new Error('Cannot remove the default priority option');
  }

  const usageById = new Map<string, number>();
  for (const row of toDelete) {
    const inUse = await tx.activity.count({
      where: { priorityOptionId: row.id, ...activityScope },
    });
    usageById.set(row.id, inUse);
  }
  validatePriorityRemaps(remaps, toDelete, incomingIds, usageById);

  if (remaps?.length) {
    await applyPriorityRemaps(tx, remaps, activityScope);
  }

  if (toDelete.length) {
    await tx.priorityOption.deleteMany({ where: { id: { in: toDelete.map((d) => d.id) } } });
  }

  for (const input of inputs) {
    if (input.id && existingById.has(input.id)) {
      const prev = existingById.get(input.id)!;
      await tx.priorityOption.update({
        where: { id: input.id },
        data: {
          name: input.name.trim(),
          color: input.color ?? null,
          weight: Math.round(input.weight),
          isDefault: Boolean(input.isDefault),
          key: prev.key,
        },
      });
    } else {
      const key =
        input.key?.trim().toUpperCase() ||
        `${newOptionKeyPrefix ?? 'CUSTOM'}_${input.name.trim().toUpperCase().replace(/\s+/g, '_').slice(0, 40)}_${Date.now()}`;
      await tx.priorityOption.create({
        data: {
          schemeId,
          key,
          name: input.name.trim(),
          color: input.color ?? null,
          weight: Math.round(input.weight),
          isDefault: Boolean(input.isDefault),
        },
      });
    }
  }
}

export async function putSystemPriorityScheme(
  inputs: PrioritySchemePutOptionInput[],
  remaps?: PriorityRemapInput[],
): Promise<PrioritySchemeGetResponse> {
  validatePutOptions(inputs);
  const scheme = await getOrCreateSystemPriorityScheme();

  await prisma.$transaction(async (tx) => {
    await syncSchemeOptions(tx, scheme.id, inputs, remaps, undefined, 'CUSTOM');
  });

  return getSystemPrioritySchemeView();
}

async function cloneSystemOptionsToWorkspaceScheme(workspaceId: string) {
  const system = await getOrCreateSystemPriorityScheme();
  await prisma.priorityScheme.updateMany({
    where: { workspaceId, isActive: true },
    data: { isActive: false },
  });

  const created = await prisma.priorityScheme.create({
    data: {
      workspaceId,
      name: `Workspace priorities`,
      isSystemDefault: false,
      isActive: true,
      options: {
        create: sortPriorityOptions(system.options).map((o) => ({
          key: o.key,
          name: o.name,
          color: o.color,
          weight: o.weight,
          isDefault: o.isDefault,
        })),
      },
    },
    include: { options: true },
  });
  return created;
}

export async function customizeWorkspacePriorityScheme(
  workspaceId: string,
): Promise<PrioritySchemeGetResponse> {
  const existing = await prisma.priorityScheme.findFirst({
    where: { workspaceId, isActive: true, isSystemDefault: false },
  });
  if (existing) return getWorkspacePrioritySchemeView(workspaceId);
  await cloneSystemOptionsToWorkspaceScheme(workspaceId);
  return getWorkspacePrioritySchemeView(workspaceId);
}

export async function resetWorkspacePrioritySchemeToDefaults(workspaceId: string): Promise<void> {
  await prisma.priorityScheme.updateMany({
    where: { workspaceId, isActive: true, isSystemDefault: false },
    data: { isActive: false },
  });
}

export async function putWorkspacePrioritySchemeCustom(
  workspaceId: string,
  inputs: PrioritySchemePutOptionInput[],
  remaps?: PriorityRemapInput[],
): Promise<PrioritySchemeGetResponse> {
  validatePutOptions(inputs);
  const view = await getWorkspacePrioritySchemeView(workspaceId);
  if (view.mode !== 'CUSTOM') {
    throw new Error('Workspace uses system defaults. Use POST …/customize before saving custom priorities.');
  }
  const schemeId = view.schemeId;
  if (!schemeId) throw new Error('No workspace priority scheme');

  await prisma.$transaction(async (tx) => {
    await syncSchemeOptions(
      tx,
      schemeId,
      inputs,
      remaps,
      { workspaceId },
      `WS_${workspaceId.slice(0, 8)}`,
    );
  });

  return getWorkspacePrioritySchemeView(workspaceId);
}

export async function mapSchemeOptionsForActivityFields(
  workspaceId: string,
): Promise<Array<{ id: string; label: string; color: string | null }>> {
  const scheme = await resolvePrioritySchemeForWorkspace(workspaceId);
  return sortPriorityOptions(scheme.options).map((o) => ({
    id: o.id,
    label: o.name,
    color: o.color,
  }));
}
