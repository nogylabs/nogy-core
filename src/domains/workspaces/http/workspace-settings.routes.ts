import { Router } from 'express';
import typesRouter from './ws-settings-types.routes.js';
import flowsRouter from './ws-settings-flows.routes.js';
import fieldsRouter from './ws-settings-fields.routes.js';
import screensRouter from './ws-settings-screens.routes.js';

const router = Router();

router.use('/', typesRouter);
router.use('/', flowsRouter);
router.use('/', fieldsRouter);
router.use('/', screensRouter);

export default router;
