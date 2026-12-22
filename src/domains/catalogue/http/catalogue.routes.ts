import organisations from './organisations.routes.js';
import { Router } from 'express';
import catalogueEntitiesRouter from './catalogue-entities.routes.js';
import catalogueRelationsRouter from './catalogue-relations.routes.js';
import catalogueEditorsRouter from './catalogue-editors.routes.js';
import catalogueVersionsRouter from './catalogue-versions.routes.js';
import catalogueActivitySummaryRouter from './catalogue-activity-summary.routes.js';
import catalogueGraphRouter from './catalogue-graph.routes.js';
import catalogueStarterRouter from './catalogue-starter.routes.js';

const router = Router();

router.use('/organisations',organisations);
router.use(catalogueStarterRouter);
router.use(catalogueGraphRouter);
router.use(catalogueVersionsRouter);
router.use(catalogueActivitySummaryRouter);
/** Editors summary paths must precede `/:kindPlural` entity routes. */
router.use(catalogueEditorsRouter);
router.use(catalogueEntitiesRouter);
router.use(catalogueRelationsRouter);

export default router;
