import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { isAdmin, isSystemAdmin } from '../../../domains/access-control/policies/index.js';
import {
  assertCan,
  assertWorkspaceReadable,
  getEffectiveWorkspaceRole,
} from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { WORKSPACE_PERMISSION_CODES } from '../../../platform/authz/workspace-authz.types.js';
import {
  expectedPermissionCodes,
  matrixRowsToRoleUpdates,
  normalizeMatrixRows,
  validateGovernanceInvariants,
} from '../services/workspace-matrix-validation.js';

const router = Router();

function sendAuthzError(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

async function loadMatrixPayload(workspaceId: string) {
  const permissions = await prisma.permission.findMany({
    where: { code: { in: [...WORKSPACE_PERMISSION_CODES] } },
    select: { id: true, code: true, label: true, category: true },
    orderBy: { code: 'asc' },
  });

  const wrp = await prisma.workspaceRolePermission.findMany({
    where: { workspaceId },
    select: { permissionId: true, role: true, enabled: true },
  });

  const permById = new Map(permissions.map((p) => [p.id, p]));
  const flags = new Map<string, { guest: boolean; member: boolean; manager: boolean }>();

  for (const code of expectedPermissionCodes()) {
    flags.set(code, { guest: false, member: false, manager: false });
  }

  for (const row of wrp) {
    const p = permById.get(row.permissionId);
    if (!p) continue;
    const f = flags.get(p.code);
    if (!f) continue;
    if (row.role === 'GUEST') f.guest = row.enabled;
    if (row.role === 'MEMBER') f.member = row.enabled;
    if (row.role === 'MANAGER') f.manager = row.enabled;
  }

  const permissionRows = [...WORKSPACE_PERMISSION_CODES].map((code) => {
    const meta = permissions.find((p) => p.code === code);
    const f = flags.get(code)!;
    return {
      permissionCode: code,
      label: meta?.label ?? code,
      category: meta?.category ?? 'workspace',
      guest: f.guest,
      member: f.member,
      manager: f.manager,
    };
  });

  return { permissions: permissionRows };
}

// GET /api/workspaces/:id/permissions/matrix
router.get('/:id/permissions/matrix', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    await assertWorkspaceReadable(userId, globalRole, workspaceId);
    if (!isSystemAdmin(globalRole) && !isAdmin(globalRole)) {
      const effective = await getEffectiveWorkspaceRole(userId, globalRole, workspaceId);
      if (effective === 'WORKSPACE_GUEST_IMPLICIT') {
        throw new WorkspaceAuthzError('Access denied', 403);
      }
    }

    const payload = await loadMatrixPayload(workspaceId);
    return res.json(payload);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('permissions/matrix GET', err);
    return res.status(500).json({ success: false, message: 'Failed to load permission matrix' });
  }
});

// PUT /api/workspaces/:id/permissions/matrix — full snapshot (NG-090 Q90.2-A)
router.put('/:id/permissions/matrix', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    await assertWorkspaceReadable(userId, globalRole, workspaceId);
    if (!isSystemAdmin(globalRole) && !isAdmin(globalRole)) {
      await assertCan(userId, globalRole, workspaceId, 'CONFIGURE_WORKSPACE');
    }

    const body = req.body as { rows?: unknown };
    if (!Array.isArray(body?.rows)) {
      return res.status(400).json({ success: false, message: 'Body must include rows: array' });
    }

    const rawRows = body.rows as Array<{
      permissionCode?: unknown;
      guest?: unknown;
      member?: unknown;
      manager?: unknown;
    }>;

    const parsed = rawRows.map((r) => ({
      permissionCode: String(r.permissionCode ?? ''),
      guest: Boolean(r.guest),
      member: Boolean(r.member),
      manager: Boolean(r.manager),
    }));

    const { rows: normalized, errors: normErrors } = normalizeMatrixRows(parsed);
    if (normErrors.length > 0) {
      return res.status(400).json({ success: false, message: normErrors.join(' ') });
    }

    const govErrors = validateGovernanceInvariants(normalized);
    if (govErrors.length > 0) {
      return res.status(400).json({ success: false, message: govErrors.join(' ') });
    }

    const updates = matrixRowsToRoleUpdates(normalized);

    await prisma.$transaction(async (tx) => {
      for (const u of updates) {
        const perm = await tx.permission.findUnique({
          where: { code: u.permissionCode },
          select: { id: true },
        });
        if (!perm) continue;
        await tx.workspaceRolePermission.upsert({
          where: {
            workspaceId_role_permissionId: {
              workspaceId,
              role: u.role,
              permissionId: perm.id,
            },
          },
          create: {
            workspaceId,
            role: u.role,
            permissionId: perm.id,
            enabled: u.enabled,
          },
          update: { enabled: u.enabled },
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: 'WORKSPACE_PERMISSION_MATRIX_UPDATE',
          targetType: 'WORKSPACE',
          targetId: workspaceId,
          data: {
            permissionCount: updates.length,
            codes: normalized.map((r) => ({
              code: r.permissionCode,
              g: r.guest,
              m: r.member,
              mg: r.manager,
            })),
          },
        },
      });
    });

    const payload = await loadMatrixPayload(workspaceId);
    return res.json({ success: true, ...payload });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('permissions/matrix PUT', err);
    return res.status(500).json({ success: false, message: 'Failed to update permission matrix' });
  }
});

export default router;
