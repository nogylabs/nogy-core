import { Router } from 'express';
import archiveRouter from './activity-archive.routes.js';
import commandsRouter from './activities-commands.routes.js';
import activityQueryRouter from './activity-query.routes.js';
import queriesRouter from './activities-queries.routes.js';
import activityTimeRouter from './activity-time.routes.js';

const router = Router();

router.use(archiveRouter);
// Commands first: /reorder-bulk must match before /:identifier params
router.use(commandsRouter);
// Time tracking before /:identifier params
router.use(activityTimeRouter);
// Query must be before /:identifier params
router.use(activityQueryRouter);
router.use(queriesRouter);

export default router;
