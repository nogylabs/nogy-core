import { Router } from 'express';
import { authenticateToken, requireSystemAdmin, requireAdminReadOnlyOrSystemAdmin } from '../../../platform/auth/auth-middleware.js';
import {
  WorkingCalendarValidationError,
  createHoliday,
  deleteHoliday,
  getWorkingCalendarView,
  putWorkingCalendarConfig,
  updateHoliday,
} from '../services/working-calendar.service.js';

const router = Router();

function sendValidation(res: any, err: unknown): boolean {
  if (err instanceof WorkingCalendarValidationError) {
    res.status(err.statusCode).json({ success: false, message: err.message });
    return true;
  }
  return false;
}

// GET /api/system/settings/working-calendar
router.get('/', authenticateToken, requireAdminReadOnlyOrSystemAdmin, async (_req, res) => {
  try {
    const payload = await getWorkingCalendarView();
    return res.json({ success: true, ...payload });
  } catch (err) {
    console.error('working-calendar GET', err);
    return res.status(500).json({ success: false, message: 'Failed to load working calendar' });
  }
});

// PUT /api/system/settings/working-calendar
router.put('/', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const body = req.body as {
      workingDays?: number[];
      dailyHoursMinutes?: number;
      workStartTime?: string;
      workEndTime?: string;
    };
    if (!Array.isArray(body?.workingDays)) {
      return res.status(400).json({ success: false, message: 'workingDays array is required' });
    }
    if (typeof body.dailyHoursMinutes !== 'number') {
      return res.status(400).json({ success: false, message: 'dailyHoursMinutes is required' });
    }
    if (!body.workStartTime || !body.workEndTime) {
      return res.status(400).json({ success: false, message: 'workStartTime and workEndTime are required' });
    }
    const payload = await putWorkingCalendarConfig({
      workingDays: body.workingDays,
      dailyHoursMinutes: body.dailyHoursMinutes,
      workStartTime: String(body.workStartTime),
      workEndTime: String(body.workEndTime),
    });
    return res.json({ success: true, ...payload });
  } catch (err) {
    if (sendValidation(res, err)) return;
    console.error('working-calendar PUT', err);
    return res.status(500).json({ success: false, message: 'Failed to save working calendar' });
  }
});

// POST /api/system/settings/working-calendar/holidays
router.post('/holidays', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const body = req.body as {
      startDate?: string;
      endDate?: string | null;
      name?: string;
      repeatYearly?: boolean;
    };
    if (!body?.startDate || !body?.name) {
      return res.status(400).json({ success: false, message: 'startDate and name are required' });
    }
    const payload = await createHoliday({
      startDate: String(body.startDate),
      endDate: body.endDate ?? null,
      name: String(body.name),
      repeatYearly: body.repeatYearly,
    });
    return res.status(201).json({ success: true, ...payload });
  } catch (err) {
    if (sendValidation(res, err)) return;
    console.error('working-calendar holiday POST', err);
    return res.status(500).json({ success: false, message: 'Failed to create holiday' });
  }
});

// PATCH /api/system/settings/working-calendar/holidays/:id
router.patch('/holidays/:id', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const payload = await updateHoliday(req.params.id, req.body || {});
    return res.json({ success: true, ...payload });
  } catch (err) {
    if (sendValidation(res, err)) return;
    console.error('working-calendar holiday PATCH', err);
    return res.status(500).json({ success: false, message: 'Failed to update holiday' });
  }
});

// DELETE /api/system/settings/working-calendar/holidays/:id
router.delete('/holidays/:id', authenticateToken, requireSystemAdmin, async (req, res) => {
  try {
    const payload = await deleteHoliday(req.params.id);
    return res.json({ success: true, ...payload });
  } catch (err) {
    if (sendValidation(res, err)) return;
    console.error('working-calendar holiday DELETE', err);
    return res.status(500).json({ success: false, message: 'Failed to delete holiday' });
  }
});

export default router;
