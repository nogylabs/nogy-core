import prisma from '../../platform/persistence/prisma.js';
import {
  mergeWorkspaceNotificationDefaultsFromDb,
  matrixRowsToRuleWrites,
  rulesToMatrixRows,
  type WorkspaceNotificationMatrixRow,
} from './workspace-notification-defaults.service.js';
import { catalogEntryForEventType, isAllowedWorkspaceNotificationEventType } from './workspace-notification-matrix.catalog.js';

export type WorkspaceNotificationSchemeGetResponse = {
  success: true;
  mode: 'DEFAULTS' | 'CUSTOM';
  schemeId: string | null;
  rows: WorkspaceNotificationMatrixRow[];
};

async function loadInstanceDefaultRows(): Promise<WorkspaceNotificationMatrixRow[]> {
  const row = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { workspaceNotificationDefaults: true },
  });
  const merged = mergeWorkspaceNotificationDefaultsFromDb(row?.workspaceNotificationDefaults ?? null);
  return merged.rows;
}

export async function ensureNotificationScheme(workspaceId: string) {
  const existing = await prisma.notificationScheme.findUnique({
    where: { workspaceId },
    select: { id: true, usesCustomNotificationMatrix: true },
  });
  if (existing) return existing;
  return prisma.notificationScheme.create({
    data: {
      workspaceId,
      name: 'Default',
      isDefault: true,
      usesCustomNotificationMatrix: false,
    },
    select: { id: true, usesCustomNotificationMatrix: true },
  });
}

export async function getWorkspaceNotificationSchemeView(
  workspaceId: string,
): Promise<WorkspaceNotificationSchemeGetResponse> {
  const defaultRows = await loadInstanceDefaultRows();
  const scheme = await prisma.notificationScheme.findUnique({
    where: { workspaceId },
    select: { id: true, usesCustomNotificationMatrix: true },
  });

  if (!scheme || !scheme.usesCustomNotificationMatrix) {
    return {
      success: true,
      mode: 'DEFAULTS',
      schemeId: scheme?.id ?? null,
      rows: defaultRows,
    };
  }

  const rules = await prisma.notificationRule.findMany({
    where: { schemeId: scheme.id },
    select: { eventType: true, roleKey: true, enabled: true },
  });

  return {
    success: true,
    mode: 'CUSTOM',
    schemeId: scheme.id,
    rows: rulesToMatrixRows(rules, defaultRows),
  };
}

export async function putWorkspaceNotificationSchemeCustom(
  workspaceId: string,
  rows: unknown[],
): Promise<WorkspaceNotificationSchemeGetResponse> {
  if (!Array.isArray(rows)) {
    throw new Error('rows must be an array');
  }
  const parsed: WorkspaceNotificationMatrixRow[] = [];
  for (const item of rows) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Invalid row');
    }
    const r = item as Record<string, unknown>;
    const eventType = String(r.eventType ?? '');
    if (!isAllowedWorkspaceNotificationEventType(eventType)) {
      throw new Error(`Unknown eventType: ${eventType}`);
    }
    const meta = catalogEntryForEventType(eventType);
    if (!meta) {
      throw new Error(`Unknown eventType: ${eventType}`);
    }
    const recipients: Record<string, boolean> = {};
    const rawRec = r.recipients;
    if (rawRec && typeof rawRec === 'object' && !Array.isArray(rawRec)) {
      const recObj = rawRec as Record<string, unknown>;
      for (const k of meta.recipientKeys) {
        recipients[k] = Boolean(recObj[k]);
      }
    } else {
      for (const k of meta.recipientKeys) {
        recipients[k] = Boolean(meta.defaultRecipients[k]);
      }
    }
    parsed.push({
      eventType,
      label: meta.label,
      categoryId: meta.category,
      recipientKeys: [...meta.recipientKeys],
      recipients,
    });
  }

  const defaultRows = await loadInstanceDefaultRows();
  const defaultKeys = new Set(defaultRows.map((r) => r.eventType));
  if (parsed.length !== defaultKeys.size || parsed.some((p) => !defaultKeys.has(p.eventType))) {
    throw new Error('rows must match instance default notification event set');
  }

  const scheme = await ensureNotificationScheme(workspaceId);
  const writes = matrixRowsToRuleWrites(parsed);

  await prisma.$transaction(async (tx) => {
    await tx.notificationRule.deleteMany({ where: { schemeId: scheme.id } });
    for (const w of writes) {
      await tx.notificationRule.create({
        data: {
          schemeId: scheme.id,
          eventType: w.eventType,
          roleKey: w.roleKey,
          enabled: w.enabled,
        },
      });
    }
    await tx.notificationScheme.update({
      where: { id: scheme.id },
      data: { usesCustomNotificationMatrix: true },
    });
  });

  return getWorkspaceNotificationSchemeView(workspaceId);
}

export async function customizeWorkspaceNotificationScheme(workspaceId: string): Promise<WorkspaceNotificationSchemeGetResponse> {
  const defaultRows = await loadInstanceDefaultRows();
  return putWorkspaceNotificationSchemeCustom(workspaceId, defaultRows);
}

export async function resetWorkspaceNotificationSchemeToDefaults(workspaceId: string): Promise<void> {
  const scheme = await prisma.notificationScheme.findUnique({
    where: { workspaceId },
    select: { id: true },
  });
  if (!scheme) return;
  await prisma.$transaction(async (tx) => {
    await tx.notificationRule.deleteMany({ where: { schemeId: scheme.id } });
    await tx.notificationScheme.update({
      where: { id: scheme.id },
      data: { usesCustomNotificationMatrix: false },
    });
  });
}
