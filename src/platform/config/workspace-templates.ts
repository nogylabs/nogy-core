import {
  getPortfolioWorkspaceTemplate,
  type PortfolioTemplateKey,
} from './portfolio-templates.js';

export enum WorkspaceType {
  DOCUMENTATION = 'DOCUMENTATION',
  PORTFOLIO = 'PORTFOLIO',
  PROGRAM = 'PROGRAM',
  DEVELOPMENT = 'DEVELOPMENT',
  SERVICE_DESK = 'SERVICE_DESK',
  CUSTOM = 'CUSTOM',
  OPS = 'OPS',
  BIZ_DEV = 'BIZ_DEV',
  MARKETING = 'MARKETING',
}

export interface WorkspaceTemplate {
  activityTypeScheme: string;
  fieldScheme: string;
  screenScheme: string;
  flowSchema: string;
}

export const WORKSPACE_TEMPLATES: Record<string, WorkspaceTemplate | null> = {
  [WorkspaceType.DOCUMENTATION]: {
    activityTypeScheme: 'DEFAULT: Documentation Type Scheme',
    fieldScheme: 'DEFAULT: Documentation Field Scheme',
    screenScheme: 'DEFAULT: Documentation Screen Scheme',
    flowSchema: 'DEFAULT: Documentation Flow Scheme',
  },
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
  /** NG-775 — entry-level operations */
  [WorkspaceType.OPS]: {
    activityTypeScheme: 'DEFAULT: Ops Type Scheme',
    fieldScheme: 'DEFAULT: Ops Field Scheme',
    screenScheme: 'DEFAULT: Ops Screen Scheme',
    flowSchema: 'DEFAULT: Ops Flow Scheme',
  },
  /** NG-775 — entry-level business development */
  [WorkspaceType.BIZ_DEV]: {
    activityTypeScheme: 'DEFAULT: BizDev Type Scheme',
    fieldScheme: 'DEFAULT: BizDev Field Scheme',
    screenScheme: 'DEFAULT: BizDev Screen Scheme',
    flowSchema: 'DEFAULT: BizDev Flow Scheme',
  },
  /** NG-775 — entry-level marketing & community */
  [WorkspaceType.MARKETING]: {
    activityTypeScheme: 'DEFAULT: Marketing Type Scheme',
    fieldScheme: 'DEFAULT: Marketing Field Scheme',
    screenScheme: 'DEFAULT: Marketing Screen Scheme',
    flowSchema: 'DEFAULT: Marketing Flow Scheme',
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
