import { Express } from 'express';
import authRouter from '../../routes/auth.js';
import workspacesRouter from '../../routes/workspaces.js';
import activitiesRouter from '../../routes/activities.js';
import boardsRouter from '../../routes/boards.js';
import workspaceSettingsRouter from '../../routes/workspace-settings.js';
import systemRouter from '../../routes/system.js';
import activityTypesRouter from '../../routes/activity-types.js';
import activityFlowsRouter from '../../routes/activity-flows.js';
import activityFlowSchemasRouter from '../../routes/activity-flow-schemas.js';
import fieldOptionsRouter from '../../routes/field-options.js';
import accessRequestsRouter from '../../routes/access-requests.js';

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
