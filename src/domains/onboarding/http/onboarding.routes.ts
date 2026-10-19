import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { ONBOARDING_DEPARTMENTS } from '../../../platform/seeding/seeds/onboarding-departments.seed.js';
import { ONBOARDING_INTENTS } from '../../../platform/seeding/seeds/onboarding-intents.seed.js';
import prisma from '../../../platform/persistence/prisma.js';
import {
  ensureDefaultOnboardingProfile,
  getOnboardingProfileForUser,
  markOnboardingFirstRunCompleted,
  markOnboardingFirstRunRedirected,
  updateOnboardingPriorPmTool,
  upsertOnboardingProfile,
} from '../services/onboarding-profile.service.js';
import { provisionOnboardingTasks } from '../services/provision-onboarding-tasks.service.js';
import {
  completeWizardProgress,
  getWizardProgressForUser,
  resetWizardProgress,
  upsertWizardProgress,
} from '../services/onboarding-wizards.service.js';

const router = Router();

router.get('/meta', authenticateToken, (_req, res) => {
  res.json({
    intents: ONBOARDING_INTENTS,
    departments: ONBOARDING_DEPARTMENTS,
  });
});

router.get('/status', authenticateToken, async (req: any, res) => {
  try {
    const profile = await getOnboardingProfileForUser(req.user.userId);
    res.json({
      profile,
      needsFirstRun: !profile?.completedFirstRunAt,
    });
  } catch (e) {
    console.error('onboarding status', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/profile', authenticateToken, async (req: any, res) => {
  try {
    const body = req.body as {
      intentKeys?: string[];
      departmentKeys?: string[];
      priorPmTool?: string | null;
    };

    if (
      body.priorPmTool !== undefined &&
      body.intentKeys === undefined &&
      body.departmentKeys === undefined
    ) {
      if (typeof body.priorPmTool !== 'string' || body.priorPmTool.length === 0) {
        return res.status(400).json({ error: 'priorPmTool is required' });
      }
      const profile = await updateOnboardingPriorPmTool(req.user.userId, body.priorPmTool);
      return res.json({ profile });
    }

    const intentKeys = Array.isArray(body.intentKeys) ? body.intentKeys : [];
    const departmentKeys = Array.isArray(body.departmentKeys) ? body.departmentKeys : [];
    if (intentKeys.length === 0) {
      return res.status(400).json({ error: 'Select at least one intent' });
    }
    const profile = await upsertOnboardingProfile(
      req.user.userId,
      {
        intentKeys,
        departmentKeys,
        priorPmTool: body.priorPmTool,
      },
      req.user.globalRole
    );
    res.json({ profile });
  } catch (e: any) {
    const msg = typeof e?.message === 'string' ? e.message : 'Internal server error';
    if (msg.startsWith('Invalid') || msg.includes('not allowed')) {
      return res.status(400).json({ error: msg });
    }
    console.error('onboarding profile', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/provision-tasks', authenticateToken, async (req: any, res) => {
  try {
    let profile = await getOnboardingProfileForUser(req.user.userId);
    if (!profile?.intentKeys?.length) {
      const settings = await prisma.instanceSettings.findUnique({
        where: { id: 'INSTANCE' },
        select: { enableOnboardingWizard: true },
      });
      if (settings?.enableOnboardingWizard === false) {
        profile = await ensureDefaultOnboardingProfile(req.user.userId, req.user.globalRole);
      } else if (!profile) {
        return res.status(400).json({ error: 'Save onboarding profile first' });
      } else {
        return res.status(400).json({ error: 'Select at least one intent before provisioning' });
      }
    }
    const result = await provisionOnboardingTasks({
      userId: req.user.userId,
      globalRole: req.user.globalRole,
      intentKeys: profile.intentKeys,
      departmentKeys: profile.departmentKeys,
    });
    res.json(result);
  } catch (e: any) {
    const msg = typeof e?.message === 'string' ? e.message : 'Internal server error';
    console.error('onboarding provision', e);
    if (msg.includes('not found')) {
      return res.status(503).json({ error: msg });
    }
    res.status(500).json({ error: msg });
  }
});

router.post('/complete-first-run', authenticateToken, async (req: any, res) => {
  try {
    await markOnboardingFirstRunCompleted(req.user.userId);
    res.json({ ok: true });
  } catch (e: any) {
    const msg = typeof e?.message === 'string' ? e.message : 'Internal server error';
    if (msg === 'Onboarding profile not found') {
      return res.status(400).json({ error: msg });
    }
    console.error('onboarding complete-first-run', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/** NG-713 — wizard OFF: ensure profile, provision tasks, mark one-time redirect (atomic server-side). */
router.post('/wizard-off-bootstrap', authenticateToken, async (req: any, res) => {
  try {
    const userId = req.user.userId as string;
    const globalRole = req.user.globalRole;

    const settings = await prisma.instanceSettings.findUnique({
      where: { id: 'INSTANCE' },
      select: { enableOnboardingWizard: true },
    });
    if (settings?.enableOnboardingWizard !== false) {
      return res.json({ skipped: true, reason: 'WIZARD_ENABLED' });
    }

    const existing = await getOnboardingProfileForUser(userId);
    if (existing?.onboardingFirstRunRedirectedAt) {
      return res.json({
        skipped: true,
        reason: 'ALREADY_REDIRECTED',
        onboardingFirstRunRedirected: true,
      });
    }

    const profile = await ensureDefaultOnboardingProfile(userId, globalRole);
    const result = await provisionOnboardingTasks({
      userId,
      globalRole,
      intentKeys: profile.intentKeys,
      departmentKeys: profile.departmentKeys,
    });
    await markOnboardingFirstRunRedirected(userId);

    return res.json({
      skipped: false,
      workspaceId: result.workspaceId,
      defaultKanbanBoardId: result.defaultKanbanBoardId,
      items: result.items,
      onboardingFirstRunRedirected: true,
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Internal server error';
    console.error('onboarding wizard-off-bootstrap', e);
    if (msg.includes('not found')) {
      return res.status(503).json({ error: msg });
    }
    return res.status(500).json({ error: msg });
  }
});

router.post('/mark-first-run-redirected', authenticateToken, async (req: any, res) => {
  try {
    await markOnboardingFirstRunRedirected(req.user.userId);
    res.json({ ok: true });
  } catch (e: any) {
    const msg = typeof e?.message === 'string' ? e.message : 'Internal server error';
    if (msg === 'Onboarding profile not found') {
      return res.status(400).json({ error: msg });
    }
    console.error('onboarding mark-first-run-redirected', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/wizards/:wizardKey', authenticateToken, async (req: any, res) => {
  try {
    const result = await getWizardProgressForUser(req.user.userId, req.params.wizardKey);
    res.json(result);
  } catch (e: any) {
    const msg = typeof e?.message === 'string' ? e.message : 'Internal server error';
    if (msg.startsWith('Invalid wizard')) {
      return res.status(400).json({ error: msg });
    }
    console.error('onboarding wizard get', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/wizards/:wizardKey', authenticateToken, async (req: any, res) => {
  try {
    const body = req.body as {
      currentStepKey?: string | null;
      status?: string;
      contextJson?: Prisma.InputJsonValue | null;
    };
    const wizard = await upsertWizardProgress(req.user.userId, req.params.wizardKey, body);
    res.json({ wizard });
  } catch (e: any) {
    const msg = typeof e?.message === 'string' ? e.message : 'Internal server error';
    if (msg.startsWith('Invalid wizard')) {
      return res.status(400).json({ error: msg });
    }
    console.error('onboarding wizard put', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/wizards/:wizardKey/complete', authenticateToken, async (req: any, res) => {
  try {
    const wizard = await completeWizardProgress(req.user.userId, req.params.wizardKey);
    res.json({ wizard });
  } catch (e: any) {
    const msg = typeof e?.message === 'string' ? e.message : 'Internal server error';
    if (msg.startsWith('Invalid wizard')) {
      return res.status(400).json({ error: msg });
    }
    console.error('onboarding wizard complete', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/wizards/:wizardKey/reset', authenticateToken, async (req: any, res) => {
  try {
    const wizard = await resetWizardProgress(req.user.userId, req.params.wizardKey);
    res.json({ wizard });
  } catch (e: any) {
    const msg = typeof e?.message === 'string' ? e.message : 'Internal server error';
    if (msg.startsWith('Invalid wizard')) {
      return res.status(400).json({ error: msg });
    }
    console.error('onboarding wizard reset', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
