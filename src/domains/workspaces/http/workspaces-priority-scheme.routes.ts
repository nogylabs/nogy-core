import { Router } from 'express';
import { isAdmin, isSystemAdmin } from '../../../domains/access-control/policies/index.js';
import {
  assertCan,
  assertWorkspaceReadable,
} from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import prisma from '../../../platform/persistence/prisma.js';
import {
  customizeWorkspacePriorityScheme,
  getWorkspacePriorityOptionUsage,
  getWorkspacePrioritySchemeView,
  putWorkspacePrioritySchemeCustom,
  resetWorkspacePrioritySchemeToDefaults,
} from '../../priorities/priority-scheme.service.js';
import type { PriorityRemapInput, PrioritySchemePutOptionInput } from '../../priorities/priority-scheme.types.js';

const router = Router();

function sendAuthzError(res: { status: (c: number) => { json: (b: unknown) => void } }, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

async function assertWorkspacePriorityWritable(
  userId: string,
  globalRole: string | undefined,
  workspaceId: string,
): Promise<void> {
  await assertWorkspaceReadable(userId, globalRole, workspaceId);
  if (!isSystemAdmin(globalRole) && !isAdmin(globalRole)) {
    await assertCan(userId, globalRole, workspaceId, 'CONFIGURE_WORKSPACE');
  }
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { lifecycleStatus: true },
  });
  if (ws?.lifecycleStatus === 'ARCHIVED' && !isSystemAdmin(globalRole) && !isAdmin(globalRole)) {
    throw new WorkspaceAuthzError('Workspace is archived', 403);
  }
}

router.get('/:id/priority-scheme', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;
    await assertWorkspaceReadable(userId, globalRole, workspaceId);
    const payload = await getWorkspacePrioritySchemeView(workspaceId);
    return res.json(payload);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('priority-scheme GET', err);
    return res.status(500).json({ success: false, message: 'Failed to load priority settings' });
  }
});

router.post('/:id/priority-scheme/usage', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;
    await assertWorkspacePriorityWritable(userId, globalRole, workspaceId);

    const body = req.body as { optionIds?: string[] };
    if (!Array.isArray(body?.optionIds)) {
      return res.status(400).json({ success: false, message: 'Body must include optionIds: array' });
    }
    const usages = await getWorkspacePriorityOptionUsage(workspaceId, body.optionIds);
    return res.json({ success: true, usages });
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('priority-scheme usage', err);
    return res.status(500).json({ success: false, message: 'Failed to load priority usage' });
  }
});

router.put('/:id/priority-scheme', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;
    await assertWorkspacePriorityWritable(userId, globalRole, workspaceId);

    const current = await getWorkspacePrioritySchemeView(workspaceId);
    if (current.mode !== 'CUSTOM') {
      return res.status(409).json({
        success: false,
        message: 'Workspace uses system defaults. Use POST …/customize before saving custom priorities.',
      });
    }

    const body = req.body as { options?: PrioritySchemePutOptionInput[]; remaps?: PriorityRemapInput[] };
    if (!Array.isArray(body?.options)) {
      return res.status(400).json({ success: false, message: 'Body must include options: array' });
    }

    const payload = await putWorkspacePrioritySchemeCustom(workspaceId, body.options, body.remaps);
    return res.json(payload);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Save failed';
    if (
      msg.includes('Cannot delete') ||
      msg.includes('Cannot remove') ||
      msg.includes('Exactly one') ||
      msg.includes('Remap required') ||
      msg.includes('Remap')
    ) {
      return res.status(409).json({ success: false, message: msg });
    }
    if (sendAuthzError(res, err)) return;
    console.error('priority-scheme PUT', err);
    return res.status(400).json({ success: false, message: msg });
  }
});

router.post('/:id/priority-scheme/customize', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;
    await assertWorkspacePriorityWritable(userId, globalRole, workspaceId);
    const payload = await customizeWorkspacePriorityScheme(workspaceId);
    return res.json(payload);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('priority-scheme customize', err);
    return res.status(500).json({ success: false, message: 'Failed to customize priority scheme' });
  }
});

router.post('/:id/priority-scheme/reset-to-defaults', async (req: any, res) => {
  try {
    const workspaceId = req.params.id;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;
    await assertWorkspacePriorityWritable(userId, globalRole, workspaceId);
    await resetWorkspacePrioritySchemeToDefaults(workspaceId);
    const payload = await getWorkspacePrioritySchemeView(workspaceId);
    return res.json(payload);
  } catch (err) {
    if (sendAuthzError(res, err)) return;
    console.error('priority-scheme reset', err);
    return res.status(500).json({ success: false, message: 'Failed to reset priority scheme' });
  }
});

export default router;
