import { Express } from 'express';
import authRouter from '../../domains/identity/http/auth.routes.js';
import workspacesRouter from '../../domains/workspaces/http/workspaces.routes.js';
import activitiesRouter from '../../domains/activities/http/activities.routes.js';
import boardsRouter from '../../domains/boards/http/boards.routes.js';
import workspaceSettingsRouter from '../../domains/workspaces/http/workspace-settings.routes.js';
import systemRouter from '../../domains/identity/http/system.routes.js';
import activityTypesRouter from '../../domains/activity-types/http/activity-types.routes.js';
import activityFlowsRouter from '../../domains/activity-flows/http/activity-flows.routes.js';
import activityFlowSchemasRouter from '../../domains/activity-flows/http/activity-flow-schemas.routes.js';
import fieldOptionsRouter from '../../domains/activity-fields/http/field-options.routes.js';
import accessRequestsRouter from '../../domains/identity/http/access-requests.routes.js';

export function registerApiRoutes(app: Express): void {
  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/workspaces', workspacesRouter);
  app.use('/api/activities', activitiesRouter);
  app.use('/api/boards', boardsRouter);

  app.use('/api/workspace-settings', workspaceSettingsRouter);
  app.use('/api/workspace-settings/activity-types', activityTypesRouter);
  app.use('/api/workspace-settings/activity-flows', activityFlowsRouter);
  app.use('/api/workspace-settings/activity-flow-schemas', activityFlowSchemasRouter);
  app.use('/api/workspace-settings/field-options', fieldOptionsRouter);

  app.use('/api/system', systemRouter);
  app.use('/api/access-requests', accessRequestsRouter);
}
