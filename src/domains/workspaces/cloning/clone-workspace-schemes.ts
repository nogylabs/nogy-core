import type { Prisma } from '@prisma/client';
import { getWorkspaceTemplate } from '../../../platform/config/workspace-templates.js';
import { cloneActivityTypeScheme } from './clone-type-scheme.js';
import { cloneFieldScheme } from './clone-field-scheme.js';
import { cloneScreens, cloneScreenScheme } from './clone-screen-scheme.js';
import { cloneActivityFlows, cloneFlowSchema } from './clone-flow-scheme.js';

export interface ClonedSchemes {
  activityTypeSchemeId: string;
  fieldSchemeId: string;
  screenSchemeId: string;
  flowSchemaId: string;
}

export async function cloneWorkspaceSchemes(
  prisma: Prisma.TransactionClient,
  workspaceId: string,
  workspaceType: string,
  workspaceKey: string,
  portfolioTemplate?: string | null,
): Promise<ClonedSchemes> {
  const template = getWorkspaceTemplate(workspaceType, portfolioTemplate);
  
  if (!template) {
    throw new Error(`No template found for workspace type: ${workspaceType}`);
  }

  console.log(`🔄 Cloning schemes for workspace ${workspaceKey} (${workspaceType})...`);

  const activityTypeSchemeId = await cloneActivityTypeScheme(prisma,
    template.activityTypeScheme,
    workspaceKey
  );

  const fieldSchemeId = await cloneFieldScheme(prisma,
    template.fieldScheme,
    workspaceKey
  );

  const screenMap = await cloneScreens(prisma, template.screenScheme, workspaceKey);

  const screenSchemeId = await cloneScreenScheme(prisma,
    template.screenScheme,
    workspaceKey,
    activityTypeSchemeId,
    fieldSchemeId,
    screenMap
  );

  const flowMap = await cloneActivityFlows(prisma, template.flowSchema, workspaceKey);

  const flowSchemaId = await cloneFlowSchema(prisma,
    template.flowSchema,
    workspaceKey,
    activityTypeSchemeId,
    flowMap
  );

  console.log(`✅ All schemes cloned for workspace ${workspaceKey}`);

  return {
    activityTypeSchemeId,
    fieldSchemeId,
    screenSchemeId,
    flowSchemaId
  };
}
