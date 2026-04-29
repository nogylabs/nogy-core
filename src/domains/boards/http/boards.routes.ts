import { Router } from 'express';
import crudRouter from './boards-crud.routes.js';
import columnsRouter from './boards-columns.routes.js';

const router = Router();

router.use('/', crudRouter);
router.use('/', columnsRouter);

export default router;
