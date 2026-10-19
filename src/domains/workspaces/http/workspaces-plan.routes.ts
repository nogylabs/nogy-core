import { Router } from 'express';
import prisma from '../../../platform/persistence/prisma.js';
import { assertCan, assertWorkspaceReadable } from '../../../platform/authz/workspace-authz.service.js';
import { WorkspaceAuthzError } from '../../../platform/authz/workspace-authz.errors.js';
import { getWorkspacePlanV1, toYmdUtc } from '../services/workspace-plan.service.js';
import { coercePlanMarkerLineColor } from '../services/workspace-plan-marker-palette.js';
import { assertWorkspaceDriverEligible } from '../services/workspace-plan-marker-driver.js';

const router = Router();

function sendAuthz(res: any, err: unknown): boolean {
  if (err instanceof WorkspaceAuthzError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;

function parseYmdBody(value: unknown): string | null {
  if (typeof value !== 'string' || !YMD.test(value)) return null;
  return value;
}

function ymdOrder(a: string, b: string): number {
  return a.localeCompare(b);
}

async function resolveOptionalDriverId(
  workspaceId: string,
  raw: unknown
): Promise<string | null | 'invalid' | 'not_eligible'> {
  if (raw === undefined) return null;
  if (raw === null || raw === '') return null;
  if (typeof raw !== 'string') return 'invalid';
  const id = raw.trim();
  if (!id) return null;
  const u = await prisma.user.findUnique({ where: { id }, select: { id: true } });
  if (!u) return 'invalid';
  const ok = await assertWorkspaceDriverEligible(workspaceId, id);
  return ok ? id : 'not_eligible';
}

/** GET /api/workspaces/:id/plan — NG-071 */
router.get('/:id/plan', async (req: any, res) => {
  try {
    const workspaceId = req.params.id as string;
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole as string | undefined;

    try {
      await assertWorkspaceReadable(userId, globalRole, workspaceId);
    } catch (err) {
      if (sendAuthz(res, err)) return;
      throw err;
    }

    const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true } });
    if (!ws) {
      return res.status(404).json({ success: false, message: 'Workspace not found' });
    }

    const payload = await getWorkspacePlanV1(
      workspaceId,
      req.user.userId as string,
      req.user.globalRole as string | undefined
    );
    res.json(payload);
  } catch (err: any) {
    console.error('Workspace plan GET', err);
    res.status(500).json({ success: false, message: 'Failed to load workspace plan' });
  }
});

async function assertConfigure(
  req: any,
  res: any,
  workspaceId: string
): Promise<boolean> {
  try {
    await assertCan(req.user.userId as string, req.user.globalRole as string | undefined, workspaceId, 'CONFIGURE_WORKSPACE', {
      directResource: true,
    });
    return true;
  } catch (err) {
    if (sendAuthz(res, err)) return false;
    throw err;
  }
}

/** POST /api/workspaces/:id/plan/milestones */
router.post('/:id/plan/milestones', async (req: any, res) => {
  try {
    const workspaceId = req.params.id as string;
    if (!(await assertConfigure(req, res, workspaceId))) return;

    const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true } });
    if (!ws) {
      return res.status(404).json({ success: false, message: 'Workspace not found' });
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const targetDate = parseYmdBody(req.body?.targetDate);
    if (!name || !targetDate) {
      return res.status(400).json({ success: false, message: 'name and targetDate (YYYY-MM-DD) are required' });
    }

    const lcRaw = coercePlanMarkerLineColor(req.body?.lineColor);
    if (lcRaw === 'invalid') {
      return res.status(400).json({ success: false, message: 'lineColor must be a Kanban column palette value' });
    }

    const row = await prisma.workspaceMilestone.create({
      data: {
        workspaceId,
        name,
        description,
        targetDate: new Date(`${targetDate}T12:00:00.000Z`),
        lineColor: lcRaw,
      },
    });

    res.status(201).json({
      id: row.id,
      name: row.name,
      description: row.description,
      targetDate: toYmdUtc(row.targetDate),
      lineColor: row.lineColor,
    });
  } catch (err: any) {
    console.error('plan milestone POST', err);
    res.status(500).json({ success: false, message: 'Failed to create milestone' });
  }
});

/** PATCH /api/workspaces/:id/plan/milestones/:milestoneId */
router.patch('/:id/plan/milestones/:milestoneId', async (req: any, res) => {
  try {
    const workspaceId = req.params.id as string;
    const milestoneId = req.params.milestoneId as string;
    if (!(await assertConfigure(req, res, workspaceId))) return;

    const existing = await prisma.workspaceMilestone.findFirst({
      where: { id: milestoneId, workspaceId },
    });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Milestone not found' });
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : undefined;
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : undefined;
    const targetDateRaw = req.body?.targetDate !== undefined ? parseYmdBody(req.body?.targetDate) : undefined;
    if (req.body?.targetDate !== undefined && !targetDateRaw) {
      return res.status(400).json({ success: false, message: 'targetDate must be YYYY-MM-DD' });
    }

    let lineColorPayload: string | undefined;
    if (req.body?.lineColor !== undefined) {
      const lc = coercePlanMarkerLineColor(req.body?.lineColor);
      if (lc === 'invalid') {
        return res.status(400).json({ success: false, message: 'lineColor must be a Kanban column palette value' });
      }
      lineColorPayload = lc;
    }

    const row = await prisma.workspaceMilestone.update({
      where: { id: milestoneId },
      data: {
        ...(name !== undefined ? { name: name || existing.name } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(targetDateRaw ? { targetDate: new Date(`${targetDateRaw}T12:00:00.000Z`) } : {}),
        ...(lineColorPayload !== undefined ? { lineColor: lineColorPayload } : {}),
      },
    });

    res.json({
      id: row.id,
      name: row.name,
      description: row.description,
      targetDate: toYmdUtc(row.targetDate),
      lineColor: row.lineColor,
    });
  } catch (err: any) {
    console.error('plan milestone PATCH', err);
    res.status(500).json({ success: false, message: 'Failed to update milestone' });
  }
});

/** DELETE /api/workspaces/:id/plan/milestones/:milestoneId */
router.delete('/:id/plan/milestones/:milestoneId', async (req: any, res) => {
  try {
    const workspaceId = req.params.id as string;
    const milestoneId = req.params.milestoneId as string;
    if (!(await assertConfigure(req, res, workspaceId))) return;

    const existing = await prisma.workspaceMilestone.findFirst({
      where: { id: milestoneId, workspaceId },
    });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Milestone not found' });
    }

    await prisma.workspaceMilestone.delete({ where: { id: milestoneId } });
    res.status(204).send();
  } catch (err: any) {
    console.error('plan milestone DELETE', err);
    res.status(500).json({ success: false, message: 'Failed to delete milestone' });
  }
});

/** POST /api/workspaces/:id/plan/releases */
router.post('/:id/plan/releases', async (req: any, res) => {
  try {
    const workspaceId = req.params.id as string;
    if (!(await assertConfigure(req, res, workspaceId))) return;

    const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true } });
    if (!ws) {
      return res.status(404).json({ success: false, message: 'Workspace not found' });
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const startDate = parseYmdBody(req.body?.startDate);
    const releaseDate = parseYmdBody(req.body?.releaseDate);
    if (!name || !startDate || !releaseDate) {
      return res.status(400).json({
        success: false,
        message: 'name, startDate (YYYY-MM-DD), and releaseDate (YYYY-MM-DD) are required',
      });
    }
    if (ymdOrder(startDate, releaseDate) > 0) {
      return res.status(400).json({ success: false, message: 'releaseDate must be on or after startDate' });
    }

    const lcRaw = coercePlanMarkerLineColor(req.body?.lineColor);
    if (lcRaw === 'invalid') {
      return res.status(400).json({ success: false, message: 'lineColor must be a Kanban column palette value' });
    }

    const driverResolved = await resolveOptionalDriverId(workspaceId, req.body?.driverId);
    if (driverResolved === 'invalid') {
      return res.status(400).json({ success: false, message: 'driverId must reference a user' });
    }
    if (driverResolved === 'not_eligible') {
      return res.status(400).json({
        success: false,
        message: 'Driver must be workspace owner or a manager/member of this workspace',
      });
    }

    const row = await prisma.workspaceRelease.create({
      data: {
        workspaceId,
        name,
        description,
        startDate: new Date(`${startDate}T12:00:00.000Z`),
        releaseDate: new Date(`${releaseDate}T12:00:00.000Z`),
        lineColor: lcRaw,
        driverId: driverResolved,
      },
      include: {
        driver: { select: { id: true, email: true, fullName: true } },
      },
    });

    res.status(201).json({
      id: row.id,
      name: row.name,
      description: row.description,
      startDate: toYmdUtc(row.startDate),
      releaseDate: toYmdUtc(row.releaseDate),
      lineColor: row.lineColor,
      driver: row.driver
        ? { id: row.driver.id, email: row.driver.email, fullName: row.driver.fullName }
        : null,
    });
  } catch (err: any) {
    console.error('plan release POST', err);
    res.status(500).json({ success: false, message: 'Failed to create release' });
  }
});

/** PATCH /api/workspaces/:id/plan/releases/:releaseId */
router.patch('/:id/plan/releases/:releaseId', async (req: any, res) => {
  try {
    const workspaceId = req.params.id as string;
    const releaseId = req.params.releaseId as string;
    if (!(await assertConfigure(req, res, workspaceId))) return;

    const existing = await prisma.workspaceRelease.findFirst({
      where: { id: releaseId, workspaceId },
    });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Release not found' });
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : undefined;
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : undefined;
    const startDateRaw = req.body?.startDate !== undefined ? parseYmdBody(req.body?.startDate) : undefined;
    const releaseDateRaw = req.body?.releaseDate !== undefined ? parseYmdBody(req.body?.releaseDate) : undefined;
    if (req.body?.startDate !== undefined && !startDateRaw) {
      return res.status(400).json({ success: false, message: 'startDate must be YYYY-MM-DD' });
    }
    if (req.body?.releaseDate !== undefined && !releaseDateRaw) {
      return res.status(400).json({ success: false, message: 'releaseDate must be YYYY-MM-DD' });
    }

    const nextStartYmd = startDateRaw ?? toYmdUtc(existing.startDate);
    const nextReleaseYmd = releaseDateRaw ?? toYmdUtc(existing.releaseDate);
    if (ymdOrder(nextStartYmd, nextReleaseYmd) > 0) {
      return res.status(400).json({ success: false, message: 'releaseDate must be on or after startDate' });
    }

    let lineColorPayload: string | undefined;
    if (req.body?.lineColor !== undefined) {
      const lc = coercePlanMarkerLineColor(req.body?.lineColor);
      if (lc === 'invalid') {
        return res.status(400).json({ success: false, message: 'lineColor must be a Kanban column palette value' });
      }
      lineColorPayload = lc;
    }

    let driverIdUpdate: string | null | undefined;
    if (req.body?.driverId !== undefined) {
      const driverResolved = await resolveOptionalDriverId(workspaceId, req.body?.driverId);
      if (driverResolved === 'invalid') {
        return res.status(400).json({ success: false, message: 'driverId must reference a user' });
      }
      if (driverResolved === 'not_eligible') {
        return res.status(400).json({
          success: false,
          message: 'Driver must be workspace owner or a manager/member of this workspace',
        });
      }
      driverIdUpdate = driverResolved;
    }

    const row = await prisma.workspaceRelease.update({
      where: { id: releaseId },
      data: {
        ...(name !== undefined ? { name: name || existing.name } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(startDateRaw ? { startDate: new Date(`${startDateRaw}T12:00:00.000Z`) } : {}),
        ...(releaseDateRaw ? { releaseDate: new Date(`${releaseDateRaw}T12:00:00.000Z`) } : {}),
        ...(lineColorPayload !== undefined ? { lineColor: lineColorPayload } : {}),
        ...(driverIdUpdate !== undefined ? { driverId: driverIdUpdate } : {}),
      },
      include: {
        driver: { select: { id: true, email: true, fullName: true } },
      },
    });

    res.json({
      id: row.id,
      name: row.name,
      description: row.description,
      startDate: toYmdUtc(row.startDate),
      releaseDate: toYmdUtc(row.releaseDate),
      lineColor: row.lineColor,
      driver: row.driver
        ? { id: row.driver.id, email: row.driver.email, fullName: row.driver.fullName }
        : null,
    });
  } catch (err: any) {
    console.error('plan release PATCH', err);
    res.status(500).json({ success: false, message: 'Failed to update release' });
  }
});

/** DELETE /api/workspaces/:id/plan/releases/:releaseId */
router.delete('/:id/plan/releases/:releaseId', async (req: any, res) => {
  try {
    const workspaceId = req.params.id as string;
    const releaseId = req.params.releaseId as string;
    if (!(await assertConfigure(req, res, workspaceId))) return;

    const existing = await prisma.workspaceRelease.findFirst({
      where: { id: releaseId, workspaceId },
    });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Release not found' });
    }

    await prisma.workspaceRelease.delete({ where: { id: releaseId } });
    res.status(204).send();
  } catch (err: any) {
    console.error('plan release DELETE', err);
    res.status(500).json({ success: false, message: 'Failed to delete release' });
  }
});

export default router;
