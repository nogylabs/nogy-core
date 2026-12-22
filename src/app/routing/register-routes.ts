import {staffRequestsRouter} from '../../domains/portals/http/staff-requests.query.routes.js';
import { publicRedirect } from '../../domains/portals/http/public-redirect.routes.js';
import { bindQueueAccess,workspaceQueueSource } from '../../domains/boards/shared/queue-configuration.js';
import { bindWorkspaceQueue, requireAgent, bindCustomerWorkflow } from '../../domains/portals/core/support.js';
import { workflowEdges, applyCustomerStatus } from '../../domains/activities/services/customer-workflow.js';
import { bindIntake } from '../../domains/portals/core/request-intake.js';
import { customerStatus } from '../../domains/portals/core/support.js';
import { clockEvent } from '../../domains/portals/core/service-clock.js';
import { asCustomField } from '../../domains/forms/services/form-submit.service.js';
import { createActivityRecord } from '../../domains/activities/services/activity-create.service.js';
import { getHighestRank } from '../../domains/activities/lib/rank.js';
import { isDoneStatus } from '../../domains/activities/services/activity-events.service.js';
import { resolveInitialActivityStatusForWorkspaceType } from '../../domains/activities/services/resolve-initial-activity-status.service.js';
import { observeActivityStatus } from '../../domains/activities/services/activity-events.service.js';
import { Express } from 'express';
import { portalPolicyRouter, workspacePortalsRouter } from '../../domains/portals/http/management.routes.js';
import { helpCentreStaffRouter } from '../../domains/portals/http/help-centre.routes.js';
import authRouter from '../../domains/identity/http/auth.routes.js';
import workspacesRouter from '../../domains/workspaces/http/workspaces.routes.js';
import activitiesRouter from '../../domains/activities/http/activities.routes.js';
import boardsRouter from '../../domains/boards/http/boards.routes.js';
import sprintsRouter from '../../domains/boards/http/sprints.routes.js';
import workspaceSettingsRouter from '../../domains/workspaces/http/workspace-settings.routes.js';
import systemRouter from '../../domains/identity/http/system.routes.js';
import activityTypesRouter from '../../domains/activity-types/http/activity-types.routes.js';
import activitySchemesRouter from '../../domains/activity-types/http/activity-schemes.routes.js';
import activityFlowsRouter from '../../domains/activity-flows/http/activity-flows.routes.js';
import activityFlowSchemasRouter from '../../domains/activity-flows/http/activity-flow-schemas.routes.js';
import activityStatusesRouter from '../../domains/activity-flows/http/activity-statuses.routes.js';
import fieldsRouter from '../../domains/activity-fields/http/fields.routes.js';
import fieldSchemesRouter from '../../domains/activity-fields/http/field-schemes.routes.js';
import fieldOptionsRouter from '../../domains/activity-fields/http/field-options.routes.js';
import screensRouter from '../../domains/activity-screens/http/screens.routes.js';
import screenSchemesRouter from '../../domains/activity-screens/http/screen-schemes.routes.js';
import accessRequestsRouter from '../../domains/identity/http/access-requests.routes.js';
import activityCommentsRouter from '../../domains/activities/http/activity-comments.routes.js';
import mentionsRouter from '../../domains/mentions/http/mentions.routes.js';
import publicProfileRouter from '../../domains/identity/http/public-profile.routes.js';
import activityAttachmentsRouter from '../../domains/activities/http/activity-attachments.routes.js';
import homeRouter from '../../domains/home/http/home.routes.js';
import myWorkRouter from '../../domains/activities/http/my-work.routes.js';
import userPreferencesRouter from '../../domains/identity/http/user-preferences.routes.js';
import searchRouter from '../../domains/search/http/search.routes.js';
import globalSearchRouter from '../../domains/search/http/global-search.routes.js';
import savedFiltersRouter from '../../domains/filters/http/saved-filters.routes.js';
import favoritesRouter from '../../domains/bookmarks/http/favorites.routes.js';
import onboardingRouter from '../../domains/onboarding/http/onboarding.routes.js';
import setupRouter from '../../domains/setup/http/setup.routes.js';
import wikiRouter from '../../domains/wiki/http/wiki.routes.js';
import mcpRouter from '../../domains/integrations/http/mcp.routes.js';
import platformEventsRouter from '../../domains/platform-events/http/platform-events.routes.js';
import challengesAdminRouter from '../../domains/challenge/http/challenges-admin.routes.js';
import challengesParticipantRouter from '../../domains/challenge/http/challenges-participant.routes.js';
import relationshipsRouter from '../../domains/relationships/http/relationships.routes.js';
import formsPublicRouter from '../../domains/forms/http/forms-public.routes.js';
import formsAdminRouter from '../../domains/forms/http/forms-admin.routes.js';
import catalogueRouter from '../../domains/catalogue/http/catalogue.routes.js';
import workspaceCatalogueRouter from '../../domains/catalogue/http/workspace-catalogue.routes.js';
import routeResolutionRouter from '../../domains/routing/http/route-resolution.routes.js';
import { getHealthPayload } from '../../platform/setup/setup-health.js';
import { appVersion } from '../../platform/app-version.js';

export function registerApiRoutes(app: Express): void {
  bindQueueAccess(requireAgent);
  bindWorkspaceQueue(workspaceQueueSource);
  bindCustomerWorkflow({list:workflowEdges,apply:applyCustomerStatus});
  bindIntake({asCustomField,createActivityRecord,getHighestRank,isDoneStatus,resolveInitialActivityStatusForWorkspaceType});
  observeActivityStatus(async(tx,activityId,at,prior)=>{
    const request=await tx.serviceRequest.findUnique({where:{activityId},include:{activity:{select:{currentStatus:{select:{key:true}}}},requestType:{select:{statusMap:true}}}});
    if(!request)return;
    const status=customerStatus(request.requestType.statusMap,request.activity.currentStatus.key);
    const previous=customerStatus(request.requestType.statusMap,String((prior as {key?:string})?.key || ''));
    if(['Resolved','Cancelled'].includes(previous) && !['Resolved','Cancelled'].includes(status))
      await clockEvent(tx,request.publicRef,previous==='Cancelled'?'REOPEN_CANCELLED':'REOPEN',at);
    await clockEvent(tx,request.publicRef,status==='Resolved'?'RESOLVED':status==='Cancelled'?'CANCELLED':status==='Waiting for you'?'WAITING':'ACTIVE',at);
  });
  app.get('/api/health', async (_req, res) => {
    try {
      res.json(await getHealthPayload());
    } catch {
      res.json({ status: 'ok', setupState: 'UNCONFIGURED', loginEnabled: false, version: appVersion() });
    }
  });

  app.use('/api/setup', setupRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/onboarding', onboardingRouter);
  app.use('/api/home', homeRouter);
  app.use('/api/my-work', myWorkRouter);
  app.use('/api/portal-redirect',publicRedirect);
  app.use('/api/help-centre', helpCentreStaffRouter);
  app.use('/api/admin/portals', portalPolicyRouter);
  app.use('/api/portals/staff/requests', staffRequestsRouter);
  app.use('/api/workspaces/:wid/portals', workspacePortalsRouter);
  app.use('/api/workspaces', workspaceCatalogueRouter);
  app.use('/api/route-resolution', routeResolutionRouter);
  app.use('/api/workspaces', workspacesRouter);
  app.use('/api/wiki', wikiRouter);
  if (process.env.MCP_CORE_ROUTES_ENABLED === 'true') {
    app.use('/api/mcp', mcpRouter);
  }
  app.use('/api', activityCommentsRouter);
  app.use('/api', mentionsRouter);
  app.use('/api', publicProfileRouter);
  app.use('/api', activityAttachmentsRouter);
  app.use('/api/activities', activitiesRouter);
  app.use('/api/forms', formsPublicRouter);
  app.use('/api/admin/forms', formsAdminRouter);
  app.use('/api/relationships', relationshipsRouter);
  app.use('/api/catalogue', catalogueRouter);
  app.use('/api/boards', boardsRouter);
  app.use('/api/sprints', sprintsRouter);
  app.use('/api/search', searchRouter);
  app.use('/api/global-search', globalSearchRouter);
  app.use('/api/saved-filters', savedFiltersRouter);
  app.use('/api/favorites', favoritesRouter);

  app.use('/api/workspace-settings', workspaceSettingsRouter);
  app.use('/api/workspace-settings/activity-types', activityTypesRouter);
  app.use('/api/workspace-settings/activity-schemes', activitySchemesRouter);
  app.use('/api/workspace-settings/fields', fieldsRouter);
  app.use('/api/workspace-settings/field-schemes', fieldSchemesRouter);
  app.use('/api/workspace-settings/screens', screensRouter);
  app.use('/api/workspace-settings/screen-schemes', screenSchemesRouter);
  app.use('/api/workspace-settings/activity-flows', activityFlowsRouter);
  app.use('/api/workspace-settings/activity-flow-schemas', activityFlowSchemasRouter);
  app.use('/api/workspace-settings/activity-statuses', activityStatusesRouter);
  app.use('/api/workspace-settings/field-options', fieldOptionsRouter);

  app.use('/api/system', systemRouter);
  app.use('/api/access-requests', accessRequestsRouter);
  app.use('/api/users', userPreferencesRouter);
  app.use('/api/platform-events', platformEventsRouter);
  app.use('/api/admin/challenges', challengesAdminRouter);
  app.use('/api/challenges', challengesParticipantRouter);
}
