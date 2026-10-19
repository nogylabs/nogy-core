import {
  getPortfolioWorkspaceTemplate,
  type PortfolioTemplateKey,
} from './portfolio-templates.js';

export enum WorkspaceType {
  PORTFOLIO = 'PORTFOLIO',
  PROGRAM = 'PROGRAM',
  DEVELOPMENT = 'DEVELOPMENT',
  SERVICE_DESK = 'SERVICE_DESK',
  CUSTOM = 'CUSTOM',
}

export interface WorkspaceTemplate {
  activityTypeScheme: string;
  fieldScheme: string;
  screenScheme: string;
  flowSchema: string;
}

export const WORKSPACE_TEMPLATES: Record<string, WorkspaceTemplate | null> = {
  [WorkspaceType.PROGRAM]: {
    activityTypeScheme: 'DEFAULT: Program Type Scheme',
    fieldScheme: 'DEFAULT: Program Type Scheme',
    screenScheme: 'DEFAULT: Program Screen Scheme',
    flowSchema: 'DEFAULT: Program Flow Scheme',
  },
  [WorkspaceType.DEVELOPMENT]: {
    activityTypeScheme: 'DEFAULT: Software Type Scheme',
    fieldScheme: 'DEFAULT: Software Field Scheme',
    screenScheme: 'DEFAULT: Software Screen Scheme',
    flowSchema: 'DEFAULT: Software Flow Scheme',
  },
  [WorkspaceType.SERVICE_DESK]: {
    activityTypeScheme: 'DEFAULT: Service Desk Type Scheme',
    fieldScheme: 'DEFAULT: Service Desk Field Scheme',
    screenScheme: 'DEFAULT: Service Desk Screen Scheme',
    flowSchema: 'DEFAULT: Service Desk Flow Scheme',
  },
  [WorkspaceType.CUSTOM]: null,
};

export function getWorkspaceTemplate(
  type: string,
  portfolioTemplate?: PortfolioTemplateKey | string | null,
): WorkspaceTemplate | null {
  if (type === WorkspaceType.PORTFOLIO) {
    return getPortfolioWorkspaceTemplate(portfolioTemplate ?? undefined);
  }
  return WORKSPACE_TEMPLATES[type] || null;
}
