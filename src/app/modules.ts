import { Express } from 'express';
import { registerApiRoutes } from './routing/register-routes.js';

export function registerModules(app: Express): void {
  registerApiRoutes(app);
}
