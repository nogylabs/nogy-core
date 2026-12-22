import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import { RegistryError } from '../core/validation.js';
import { searchStaffRequests } from '../core/staff-request-search.js';

export const staffRequestsRouter = Router();
staffRequestsRouter.get('/', authenticateToken, async (req,res) => {
  res.set('Cache-Control','no-store');
  try {
    const {userId} = (req as typeof req & {user:{userId:string}}).user;
    res.json(await searchStaffRequests(userId,req.query));
  } catch (error) {
    if (error instanceof RegistryError) res.status(error.status).json({error:error.message});
    else res.status(500).json({error:'Staff search failed'});
  }
});
