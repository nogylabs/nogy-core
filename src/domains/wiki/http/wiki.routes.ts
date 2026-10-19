import { Router } from 'express';
import wikiPagesRouter from './wiki-pages.routes.js';
import wikiAttachmentsRouter from './wiki-attachments.routes.js';
import wikiSearchRouter from './wiki-search.routes.js';
import wikiPageCommentsRouter from './wiki-page-comments.routes.js';
import wikiPageHistoryRouter from './wiki-page-history.routes.js';

const router = Router();
router.use(wikiPageHistoryRouter);
router.use(wikiPageCommentsRouter);
router.use(wikiPagesRouter);
router.use(wikiAttachmentsRouter);
router.use(wikiSearchRouter);

export default router;
