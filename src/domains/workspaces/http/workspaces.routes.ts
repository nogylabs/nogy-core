import { Router } from 'express';
import { authenticateToken } from '../../../platform/auth/auth-middleware.js';
import membersRouter from './workspaces-members.routes.js';
import permissionMatrixRouter from './workspaces-permission-matrix.routes.js';
import capabilitiesRouter from './workspaces-capabilities.routes.js';
import insightsRouter from './workspaces-insights.routes.js';
import planRouter from './workspaces-plan.routes.js';
import crudRouter from './workspaces-crud.routes.js';
import archiveRouter from './archive.routes.js';
import activitiesRouter from './workspaces-activities.routes.js';
import activitiesSearchRouter from './workspaces-activities-search.routes.js';
import configRouter from './workspaces-config.routes.js';
import notificationSchemeRouter from './workspaces-notification-scheme.routes.js';
import prioritySchemeRouter from './workspaces-priority-scheme.routes.js';
import estimationDefaultsRouter from './workspaces-estimation-defaults.routes.js';
import workspaceActivityScreensRouter from './workspace-activity-screens.routes.js';
import workspaceActivityFieldSchemesRouter from './workspace-activity-field-schemes.routes.js';
import whiteboardsRouter from '../../whiteboards/http/whiteboard.routes.js';

const router = Router();

router.use(authenticateToken);
// NG-045: register before `/:id` CRUD so paths like `/:id/members` resolve on the members router.
router.use(membersRouter);
router.use(notificationSchemeRouter);
router.use(prioritySchemeRouter);
router.use(estimationDefaultsRouter);
router.use(workspaceActivityScreensRouter);
router.use(workspaceActivityFieldSchemesRouter);
router.use(permissionMatrixRouter);
router.use(capabilitiesRouter);
router.use(insightsRouter);
router.use(planRouter);
router.use(archiveRouter);
router.use(crudRouter);
router.use(activitiesSearchRouter);
router.use(activitiesRouter);
router.use(configRouter);
router.use(whiteboardsRouter);

export default router;
