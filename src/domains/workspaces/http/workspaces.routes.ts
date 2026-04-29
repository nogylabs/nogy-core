import { Router } from 'express';
import crudRouter from './workspaces-crud.routes.js';
import activitiesRouter from './workspaces-activities.routes.js';
import configRouter from './workspaces-config.routes.js';

const router = Router();

router.use(crudRouter);
router.use(activitiesRouter);
router.use(configRouter);

export default router;
