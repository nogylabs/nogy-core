import { Router } from 'express';
import wikiPagesRouter from './wiki-pages.routes.js';

const router = Router();
router.use(wikiPagesRouter);

export default router;
