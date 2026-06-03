import { Express } from 'express';
import { registerApiRoutes } from './routing/register-routes.js';
import { bootstrapPlatformEventSubscribers } from './platform-events-bootstrap.js';

export function registerModules(app: Express): void {
  bootstrapPlatformEventSubscribers();
  registerApiRoutes(app);
}
