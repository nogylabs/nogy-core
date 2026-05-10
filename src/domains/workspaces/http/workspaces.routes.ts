import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import membersRouter from './workspaces-members.routes.js';
import crudRouter from './workspaces-crud.routes.js';
import activitiesRouter from './workspaces-activities.routes.js';
import configRouter from './workspaces-config.routes.js';

const router = Router();

router.use(authenticateToken);
// NG-045: register before `/:id` CRUD so paths like `/:id/members` resolve on the members router.
router.use(membersRouter);
router.use(crudRouter);
router.use(activitiesRouter);
router.use(configRouter);

export default router;
