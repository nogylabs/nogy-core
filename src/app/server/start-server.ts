import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { bootstrapInstance } from '../../platform/bootstrap/bootstrap-instance.js';
import { createAdminFromEnv } from '../../admin-recovery.js';
import { registerModules } from '../modules.js';
import { initializeStorage } from '../../platform/storage/init-storage.js';

dotenv.config();

export async function startServer(): Promise<void> {
  const app = express();
  const port = Number(process.env.PORT || 4000);

  initializeStorage();

  app.use(express.json());
  app.use(cors({ origin: process.env.CORS_ORIGIN, credentials: true }));

  registerModules(app);

  await bootstrapInstance();
  await createAdminFromEnv();

  app.listen(port, '0.0.0.0', () => {
    console.log(`✅ NoGira core listening on ${port}`);
  });
}
