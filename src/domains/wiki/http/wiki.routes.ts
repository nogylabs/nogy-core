import { Router } from 'express';
import wikiPagesRouter from './wiki-pages.routes.js';
import wikiAttachmentsRouter from './wiki-attachments.routes.js';
import wikiSearchRouter from './wiki-search.routes.js';

const router = Router();
router.use(wikiPagesRouter);
router.use(wikiAttachmentsRouter);
router.use(wikiSearchRouter);

export default router;
