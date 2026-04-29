import { Router } from 'express';
import sessionRouter from './auth-session.routes.js';
import registrationRouter from './auth-registration.routes.js';

const router = Router();

router.use(sessionRouter);
router.use(registrationRouter);

export default router;
