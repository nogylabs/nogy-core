import type { Prisma } from '@prisma/client';
import {
  NOTIFICATION_POLICY_VERSION,
  SYSTEM_NOTIFICATION_CATALOG,
  catalogEntriesForApi,
  isAllowedSystemNotificationKey,
} from './notification-events.catalog.js';

export type NotificationPolicyGroupEntry = {
  emailEnabled: boolean;
};

export type NotificationPolicyV1 = {
  version: typeof NOTIFICATION_POLICY_VERSION;
  groups: Record<string, NotificationPolicyGroupEntry>;
};

function buildDefaultPolicy(): NotificationPolicyV1 {
  const groups: Record<string, NotificationPolicyGroupEntry> = {};
  for (const e of SYSTEM_NOTIFICATION_CATALOG) {
    if (e.scope === 'system') {
      groups[e.eventKey] = { emailEnabled: e.defaultEmailEnabled };
    }
  }
  return { version: NOTIFICATION_POLICY_VERSION, groups };
}

export function mergePolicyFromDb(stored: Prisma.JsonValue | null | undefined): NotificationPolicyV1 {
  const defaults = buildDefaultPolicy();
  if (stored === null || stored === undefined) {
    return defaults;
  }
  if (typeof stored !== 'object' || Array.isArray(stored)) {
    return defaults;
  }
  const obj = stored as Record<string, unknown>;
  if (obj.version !== NOTIFICATION_POLICY_VERSION) {
    return defaults;
  }
  const rawGroups = obj.groups;
  if (typeof rawGroups !== 'object' || rawGroups === null || Array.isArray(rawGroups)) {
    return defaults;
  }
  const merged: NotificationPolicyV1 = {
    version: NOTIFICATION_POLICY_VERSION,
    groups: { ...defaults.groups },
  };
  for (const [key, val] of Object.entries(rawGroups as Record<string, unknown>)) {
    if (!isAllowedSystemNotificationKey(key)) {
      continue;
    }
    if (val && typeof val === 'object' && !Array.isArray(val) && 'emailEnabled' in val) {
      const en = (val as { emailEnabled?: unknown }).emailEnabled;
      merged.groups[key] = { emailEnabled: Boolean(en) };
    }
  }
  return merged;
}

/** True when merged policy has email enabled for a system catalog `eventKey`. */
export function isSystemNotificationEmailEnabled(
  stored: Prisma.JsonValue | null | undefined,
  eventKey: string,
): boolean {
  const policy = mergePolicyFromDb(stored);
  return Boolean(policy.groups[eventKey]?.emailEnabled);
}

export type PutPolicyValidation =
  | { ok: true; policy: NotificationPolicyV1 }
  | { ok: false; message: string };

export function validateNotificationPolicyPut(body: unknown): PutPolicyValidation {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, message: 'Body must be an object' };
  }
  const b = body as Record<string, unknown>;
  if (b.version !== NOTIFICATION_POLICY_VERSION) {
    return { ok: false, message: `version must be ${NOTIFICATION_POLICY_VERSION}` };
  }
  const groups = b.groups;
  if (typeof groups !== 'object' || groups === null || Array.isArray(groups)) {
    return { ok: false, message: 'groups must be an object' };
  }
  const outGroups: Record<string, NotificationPolicyGroupEntry> = {};
  for (const key of Object.keys(groups as object)) {
    if (!isAllowedSystemNotificationKey(key)) {
      return { ok: false, message: `Unknown or disallowed event key: ${key}` };
    }
    const entry = (groups as Record<string, unknown>)[key];
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return { ok: false, message: `Invalid entry for ${key}` };
    }
    const emailEnabled = (entry as { emailEnabled?: unknown }).emailEnabled;
    if (typeof emailEnabled !== 'boolean') {
      return { ok: false, message: `emailEnabled must be boolean for ${key}` };
    }
    outGroups[key] = { emailEnabled };
  }
  const defaults = buildDefaultPolicy();
  for (const k of Object.keys(defaults.groups)) {
    if (!(k in outGroups)) {
      return { ok: false, message: `Missing required group key: ${k}` };
    }
  }
  return { ok: true, policy: { version: NOTIFICATION_POLICY_VERSION, groups: outGroups } };
}

export function getCatalogForResponse() {
  return catalogEntriesForApi();
}
