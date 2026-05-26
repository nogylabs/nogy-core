import { Router } from 'express';
import { authenticateToken, requireSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import {
  getSystemPriorityOptionUsage,
  getSystemPrioritySchemeView,
  putSystemPriorityScheme,
} from '../priority-scheme.service.js';
import type { PriorityRemapInput, PrioritySchemePutOptionInput } from '../priority-scheme.types.js';

const router = Router();

router.get('/', authenticateToken, async (_req, res) => {
  try {
    const payload = await getSystemPrioritySchemeView();
    return res.json(payload);
  } catch (e) {
    console.error('[priority-scheme] system GET', e);
    return res.status(500).json({ success: false, message: 'Failed to load system priority scheme' });
  }
});

router.post('/usage', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const body = req.body as { optionIds?: string[] };
    if (!Array.isArray(body?.optionIds)) {
      return res.status(400).json({ success: false, message: 'Body must include optionIds: array' });
    }
    const usages = await getSystemPriorityOptionUsage(body.optionIds);
    return res.json({ success: true, usages });
  } catch (e) {
    console.error('[priority-scheme] system usage', e);
    return res.status(500).json({ success: false, message: 'Failed to load priority usage' });
  }
});

router.put('/', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const body = req.body as { options?: PrioritySchemePutOptionInput[]; remaps?: PriorityRemapInput[] };
    if (!Array.isArray(body?.options)) {
      return res.status(400).json({ success: false, message: 'Body must include options: array' });
    }
    const payload = await putSystemPriorityScheme(body.options, body.remaps);
    return res.json(payload);
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Save failed';
    if (
      msg.includes('Cannot delete') ||
      msg.includes('Cannot remove') ||
      msg.includes('Exactly one') ||
      msg.includes('Remap required') ||
      msg.includes('Remap')
    ) {
      return res.status(409).json({ success: false, message: msg });
    }
    console.error('[priority-scheme] system PUT', e);
    return res.status(400).json({ success: false, message: msg });
  }
});

export default router;
