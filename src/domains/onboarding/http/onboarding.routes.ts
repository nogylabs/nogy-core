import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { ONBOARDING_DEPARTMENTS } from '../../../platform/seeding/seeds/onboarding-departments.seed.js';
import { ONBOARDING_INTENTS } from '../../../platform/seeding/seeds/onboarding-intents.seed.js';
import {
  getOnboardingProfileForUser,
  markOnboardingFirstRunCompleted,
  upsertOnboardingProfile,
} from '../services/onboarding-profile.service.js';
import { provisionOnboardingTasks } from '../services/provision-onboarding-tasks.service.js';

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
    const body = req.body as { intentKeys?: string[]; departmentKeys?: string[] };
    const intentKeys = Array.isArray(body.intentKeys) ? body.intentKeys : [];
    const departmentKeys = Array.isArray(body.departmentKeys) ? body.departmentKeys : [];
    if (intentKeys.length === 0) {
      return res.status(400).json({ error: 'Select at least one intent' });
    }
    const profile = await upsertOnboardingProfile(req.user.userId, { intentKeys, departmentKeys }, req.user.globalRole);
    res.json({ profile });
  } catch (e: any) {
    const msg = typeof e?.message === 'string' ? e.message : 'Internal server error';
    if (msg.startsWith('Invalid')) {
      return res.status(400).json({ error: msg });
    }
    console.error('onboarding profile', e);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/provision-tasks', authenticateToken, async (req: any, res) => {
  try {
    const profile = await getOnboardingProfileForUser(req.user.userId);
    if (!profile) {
      return res.status(400).json({ error: 'Save onboarding profile first' });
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

export default router;
