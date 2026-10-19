import { Router } from 'express';
import sessionRouter from './auth-session.routes.js';
import registrationRouter from './auth-registration.routes.js';
import personalAccessTokensRouter from './personal-access-tokens.routes.js';

const router = Router();

router.use(sessionRouter);
router.use(personalAccessTokensRouter);
router.use(registrationRouter);

export default router;
