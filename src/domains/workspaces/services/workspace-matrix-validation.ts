import type { WorkspaceRole } from '@prisma/client';
import { WORKSPACE_PERMISSION_CODES } from '../../../platform/authz/workspace-authz.types.js';

/**
 * Guest column: only **workspace-admin** keys stay forbidden (NG-090 governance for OPEN/implicit guests).
 * **Activity** keys (create/edit/delete/transition/assign/attachments) are **configurable** for Guest — NG-046
 * stakeholder override (2026-05-10): owners/managers/admins may grant them via the matrix; risk is explicit opt-in.
 */
export const GUEST_FORBIDDEN_CODES = new Set<string>(['CONFIGURE_WORKSPACE', 'MANAGE_MEMBERS', 'MANAGE_BOARDS']);

export type MatrixRoleFlags = {
  guest: boolean;
  member: boolean;
  manager: boolean;
};

export type MatrixRowNormalized = MatrixRoleFlags & { permissionCode: string };

export function expectedPermissionCodes(): readonly string[] {
  return WORKSPACE_PERMISSION_CODES;
}

/** Monotonicity Guest → Member → Manager (NG-090 Critical 6): expand upward only. */
export function applyMonotoneCascade(row: MatrixRoleFlags): MatrixRoleFlags {
  let { guest, member, manager } = row;
  if (guest) {
    member = true;
    manager = true;
  }
  if (member) {
    manager = true;
  }
  return { guest, member, manager };
}

export function normalizeMatrixRows(
  rows: Array<{ permissionCode: string; guest: boolean; member: boolean; manager: boolean }>
): { rows: MatrixRowNormalized[]; errors: string[] } {
  const errors: string[] = [];
  const byCode = new Map<string, MatrixRoleFlags>();

  for (const r of rows) {
    const code = String(r.permissionCode || '').trim();
    if (!code) {
      errors.push('Each row must include permissionCode');
      continue;
    }
    byCode.set(code, {
      guest: Boolean(r.guest),
      member: Boolean(r.member),
      manager: Boolean(r.manager),
    });
  }

  for (const code of expectedPermissionCodes()) {
    if (!byCode.has(code)) {
      errors.push(`Missing permission row: ${code}`);
    }
  }

  for (const code of byCode.keys()) {
    if (!WORKSPACE_PERMISSION_CODES.includes(code as (typeof WORKSPACE_PERMISSION_CODES)[number])) {
      errors.push(`Unknown permission code: ${code}`);
    }
  }

  if (errors.length > 0) {
    return { rows: [], errors };
  }

  const normalized: MatrixRowNormalized[] = [];
  for (const code of expectedPermissionCodes()) {
    const raw = byCode.get(code)!;
    let flags = { ...raw };
    if (GUEST_FORBIDDEN_CODES.has(code)) {
      flags = { ...flags, guest: false };
    }
    flags = applyMonotoneCascade(flags);
    normalized.push({ permissionCode: code, ...flags });
  }

  return { rows: normalized, errors: [] };
}

export function validateGovernanceInvariants(rows: MatrixRowNormalized[]): string[] {
  const errors: string[] = [];
  const byCode = new Map(rows.map((r) => [r.permissionCode, r]));

  const cfg = byCode.get('CONFIGURE_WORKSPACE');
  const mem = byCode.get('MANAGE_MEMBERS');
  if (!cfg?.manager) {
    errors.push('CONFIGURE_WORKSPACE must remain enabled for the Manager column (workspace governance).');
  }
  if (!mem?.manager) {
    errors.push('MANAGE_MEMBERS must remain enabled for the Manager column (workspace governance).');
  }

  return errors;
}

export function matrixRowsToRoleUpdates(
  rows: MatrixRowNormalized[]
): Array<{ permissionCode: string; role: WorkspaceRole; enabled: boolean }> {
  const out: Array<{ permissionCode: string; role: WorkspaceRole; enabled: boolean }> = [];
  for (const r of rows) {
    out.push(
      { permissionCode: r.permissionCode, role: 'GUEST', enabled: r.guest },
      { permissionCode: r.permissionCode, role: 'MEMBER', enabled: r.member },
      { permissionCode: r.permissionCode, role: 'MANAGER', enabled: r.manager }
    );
  }
  return out;
}
