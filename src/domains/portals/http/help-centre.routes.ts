import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { RegistryError } from '../core/validation.js';
import { createStaffExchange } from '../core/help-centre-session.js';

export const helpCentreStaffRouter = Router();
helpCentreStaffRouter.post('/customer-session', authenticateToken, (req, res) => {
  const userId = (req as typeof req & { user?: { userId: string } }).user?.userId;
  if (!userId) {
    res.status(401).json({ error: 'Staff session required' });
    return;
  }
  createStaffExchange(userId).then((code) => res.json({ code })).catch((err: unknown) => {
    if (err instanceof RegistryError) res.status(err.status).json({ error: err.message });
    else res.status(503).json({ error: 'Help Centre unavailable' });
  });
});
