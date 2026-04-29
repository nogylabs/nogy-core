import { Router } from 'express';
import commandsRouter from './activities-commands.routes.js';
import queriesRouter from './activities-queries.routes.js';

const router = Router();

// Commands first: /reorder-bulk must match before /:identifier params
router.use(commandsRouter);
router.use(queriesRouter);

export default router;
