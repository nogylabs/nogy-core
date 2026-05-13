import type { Prisma } from '@prisma/client';
import {
  WORKSPACE_NOTIFICATION_MATRIX_CATALOG,
  catalogEntryForEventType,
  inferCategoryIdFromEventType,
  isAllowedWorkspaceNotificationEventType,
  type NotificationMatrixCategoryId,
} from './workspace-notification-matrix.catalog.js';

/** Bumped when matrix JSON shape changes (v2 = recipientKey map per event). */
export const WORKSPACE_NOTIFICATION_DEFAULTS_VERSION = 2 as const;

export type WorkspaceNotificationMatrixRow = {
  eventType: string;
  label: string;
  categoryId?: NotificationMatrixCategoryId;
  /** Column order for matrix UI; mirrors catalog `recipientKeys` when present. */
  recipientKeys?: readonly string[];
  /** Recipient expansion toggles keyed by catalog `recipientKeys` (persisted as `NotificationRule.roleKey`). */
  recipients: Record<string, boolean>;
};

export type WorkspaceNotificationDefaultsV2 = {
  version: typeof WORKSPACE_NOTIFICATION_DEFAULTS_VERSION;
  rows: WorkspaceNotificationMatrixRow[];
};

function seedRowFromCatalog(e: (typeof WORKSPACE_NOTIFICATION_MATRIX_CATALOG)[number]): WorkspaceNotificationMatrixRow {
  return {
    eventType: e.eventType,
    label: e.label,
    categoryId: e.category,
    recipientKeys: [...e.recipientKeys],
    recipients: { ...e.defaultRecipients },
  };
}

/** Defaults for new instances / empty JSON. */
export function buildConservativeDefaultRows(): WorkspaceNotificationMatrixRow[] {
  return WORKSPACE_NOTIFICATION_MATRIX_CATALOG.filter((e) => !e.advanced).map(seedRowFromCatalog);
}

function normalizeRows(rows: WorkspaceNotificationMatrixRow[]): WorkspaceNotificationMatrixRow[] {
  return rows.map((r) => {
    const meta = catalogEntryForEventType(r.eventType);
    const recipients: Record<string, boolean> = {};
    if (meta) {
      for (const k of meta.recipientKeys) {
        recipients[k] = Boolean(r.recipients[k]);
      }
    }
    return {
      eventType: r.eventType,
      label: meta?.label ?? r.label ?? r.eventType,
      categoryId: meta?.category ?? r.categoryId ?? inferCategoryIdFromEventType(r.eventType),
      recipientKeys: meta ? [...meta.recipientKeys] : Object.keys(recipients),
      recipients,
    };
  });
}

export function mergeWorkspaceNotificationDefaultsFromDb(
  stored: Prisma.JsonValue | null | undefined,
): WorkspaceNotificationDefaultsV2 {
  const seed = buildConservativeDefaultRows();
  const seedNorm = normalizeRows(seed);
  if (stored === null || stored === undefined) {
    return { version: WORKSPACE_NOTIFICATION_DEFAULTS_VERSION, rows: seedNorm };
  }
  if (typeof stored !== 'object' || Array.isArray(stored)) {
    return { version: WORKSPACE_NOTIFICATION_DEFAULTS_VERSION, rows: seedNorm };
  }
  const obj = stored as Record<string, unknown>;
  if (obj.version !== WORKSPACE_NOTIFICATION_DEFAULTS_VERSION) {
    return { version: WORKSPACE_NOTIFICATION_DEFAULTS_VERSION, rows: seedNorm };
  }
  const rawRows = obj.rows;
  if (!Array.isArray(rawRows)) {
    return { version: WORKSPACE_NOTIFICATION_DEFAULTS_VERSION, rows: seedNorm };
  }
  const byEvent = new Map<string, WorkspaceNotificationMatrixRow>();
  for (const r of seedNorm) {
    byEvent.set(r.eventType, { ...r, recipients: { ...r.recipients } });
  }
  for (const item of rawRows) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const row = item as Record<string, unknown>;
    const eventType = String(row.eventType ?? '');
    if (!isAllowedWorkspaceNotificationEventType(eventType)) continue;
    const cur = byEvent.get(eventType);
    const meta = catalogEntryForEventType(eventType);
    if (!cur || !meta) continue;
    const src = row.recipients;
    if (src && typeof src === 'object' && !Array.isArray(src)) {
      const rec = src as Record<string, unknown>;
      for (const k of meta.recipientKeys) {
        if (k in rec) cur.recipients[k] = Boolean(rec[k]);
      }
    }
  }
  return {
    version: WORKSPACE_NOTIFICATION_DEFAULTS_VERSION,
    rows: normalizeRows([...byEvent.values()]),
  };
}

export function validateWorkspaceNotificationDefaultsPut(
  body: unknown,
): { ok: true; value: WorkspaceNotificationDefaultsV2 } | { ok: false; message: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, message: 'Body must be an object' };
  }
  const obj = body as Record<string, unknown>;
  if (obj.version !== WORKSPACE_NOTIFICATION_DEFAULTS_VERSION) {
    return { ok: false, message: `version must be ${WORKSPACE_NOTIFICATION_DEFAULTS_VERSION}` };
  }
  if (!Array.isArray(obj.rows)) {
    return { ok: false, message: 'rows must be an array' };
  }
  const allowedMinimal = new Set(
    WORKSPACE_NOTIFICATION_MATRIX_CATALOG.filter((e) => !e.advanced).map((e) => e.eventType),
  );
  const seen = new Set<string>();
  const rows: WorkspaceNotificationMatrixRow[] = [];
  for (const item of obj.rows) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, message: 'Each row must be an object' };
    }
    const r = item as Record<string, unknown>;
    const eventType = String(r.eventType ?? '');
    if (!allowedMinimal.has(eventType)) {
      return { ok: false, message: `Unknown or unsupported eventType: ${eventType}` };
    }
    if (seen.has(eventType)) {
      return { ok: false, message: `Duplicate eventType: ${eventType}` };
    }
    seen.add(eventType);
    const meta = catalogEntryForEventType(eventType)!;
    const recipients: Record<string, boolean> = {};
    const rawRec = r.recipients;
    if (!rawRec || typeof rawRec !== 'object' || Array.isArray(rawRec)) {
      return { ok: false, message: `Row ${eventType} must include recipients object` };
    }
    const recObj = rawRec as Record<string, unknown>;
    for (const k of meta.recipientKeys) {
      if (!(k in recObj)) {
        return { ok: false, message: `Row ${eventType} missing recipient key: ${k}` };
      }
      recipients[k] = Boolean(recObj[k]);
    }
    rows.push({
      eventType,
      label: meta.label,
      categoryId: meta.category,
      recipients,
    });
  }
  if (seen.size !== allowedMinimal.size) {
    return { ok: false, message: 'rows must include every catalog event type exactly once (non-advanced)' };
  }
  return { ok: true, value: { version: WORKSPACE_NOTIFICATION_DEFAULTS_VERSION, rows } };
}

export function getCatalogForMatrixApi(includeAdvanced: boolean): WorkspaceNotificationMatrixRow[] {
  const list = includeAdvanced
    ? WORKSPACE_NOTIFICATION_MATRIX_CATALOG
    : WORKSPACE_NOTIFICATION_MATRIX_CATALOG.filter((e) => !e.advanced);
  const defaults = mergeWorkspaceNotificationDefaultsFromDb(null);
  const byEvent = new Map(defaults.rows.map((r) => [r.eventType, r]));
  return list.map((e) => {
    const base = byEvent.get(e.eventType);
    return (
      base ?? {
        eventType: e.eventType,
        label: e.label,
        categoryId: e.category,
        recipientKeys: [...e.recipientKeys],
        recipients: { ...e.defaultRecipients },
      }
    );
  });
}

export function matrixRowsToRuleWrites(
  rows: WorkspaceNotificationMatrixRow[],
): Array<{ eventType: string; roleKey: string; enabled: boolean }> {
  const out: Array<{ eventType: string; roleKey: string; enabled: boolean }> = [];
  for (const row of rows) {
    const meta = catalogEntryForEventType(row.eventType);
    if (!meta) continue;
    for (const roleKey of meta.recipientKeys) {
      out.push({
        eventType: row.eventType,
        roleKey,
        enabled: Boolean(row.recipients[roleKey]),
      });
    }
  }
  return out;
}

export function rulesToMatrixRows(
  rules: Array<{ eventType: string; roleKey: string; enabled: boolean }>,
  labelsFromDefaults: WorkspaceNotificationMatrixRow[],
): WorkspaceNotificationMatrixRow[] {
  const labelByEvent = new Map(labelsFromDefaults.map((r) => [r.eventType, r.label]));
  const map = new Map<string, Record<string, boolean>>();
  for (const r of rules) {
    if (!isAllowedWorkspaceNotificationEventType(r.eventType)) continue;
    const meta = catalogEntryForEventType(r.eventType);
    if (!meta || !meta.recipientKeys.includes(r.roleKey)) continue;
    let row = map.get(r.eventType);
    if (!row) {
      row = {};
      map.set(r.eventType, row);
    }
    row[r.roleKey] = r.enabled;
  }
  return labelsFromDefaults.map((template) => {
    const meta = catalogEntryForEventType(template.eventType);
    const part = map.get(template.eventType) ?? {};
    const recipients: Record<string, boolean> = {};
    if (meta) {
      for (const k of meta.recipientKeys) {
        recipients[k] = Boolean(part[k]);
      }
    }
    return {
      eventType: template.eventType,
      label: labelByEvent.get(template.eventType) ?? template.label,
      categoryId: meta?.category ?? template.categoryId ?? inferCategoryIdFromEventType(template.eventType),
      recipientKeys: meta ? [...meta.recipientKeys] : template.recipientKeys ? [...template.recipientKeys] : Object.keys(recipients),
      recipients,
    };
  });
}
