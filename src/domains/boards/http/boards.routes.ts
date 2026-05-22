import { Router } from 'express';
import crudRouter from './boards-crud.routes.js';
import columnsRouter from './boards-columns.routes.js';
import sprintsBoardRouter from './boards-sprints.routes.js';

const router = Router();

router.use('/', sprintsBoardRouter);
router.use('/', crudRouter);
router.use('/', columnsRouter);

export default router;
