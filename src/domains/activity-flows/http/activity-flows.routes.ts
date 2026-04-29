import { Router } from 'express';
import queryRoutes from './activity-flows-queries.routes.js';
import commandRoutes from './activity-flows-commands.routes.js';

const router = Router();

router.use(queryRoutes);
router.use(commandRoutes);

export default router;
