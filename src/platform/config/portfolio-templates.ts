import type { WorkspaceTemplate } from './workspace-templates.js';

/** NG-402-P3 — MVP1 portfolio presets (no CUSTOM). */
export type PortfolioTemplateKey = 'SAFE_FULL' | 'SAFE_BASIC' | 'WATERFALL';

export const PORTFOLIO_TEMPLATE_KEYS: PortfolioTemplateKey[] = ['SAFE_FULL', 'SAFE_BASIC', 'WATERFALL'];

export const DEFAULT_PORTFOLIO_TEMPLATE: PortfolioTemplateKey = 'SAFE_BASIC';

export const PORTFOLIO_WORKSPACE_TEMPLATES: Record<PortfolioTemplateKey, WorkspaceTemplate> = {
  SAFE_BASIC: {
    activityTypeScheme: 'DEFAULT: Portfolio Basic SAFe Type Scheme',
    fieldScheme: 'DEFAULT: Complete Field Scheme',
    screenScheme: 'DEFAULT: Portfolio Basic SAFe Screen Scheme',
    flowSchema: 'DEFAULT: Portfolio Basic SAFe Flow Scheme',
  },
  SAFE_FULL: {
    activityTypeScheme: 'DEFAULT: Portfolio Full SAFe Type Scheme',
    fieldScheme: 'DEFAULT: Complete Field Scheme',
    screenScheme: 'DEFAULT: Portfolio Full SAFe Screen Scheme',
    flowSchema: 'DEFAULT: Portfolio Full SAFe Flow Scheme',
  },
  WATERFALL: {
    activityTypeScheme: 'DEFAULT: Waterfall Portfolio Type Scheme',
    fieldScheme: 'DEFAULT: Project Field Scheme',
    screenScheme: 'DEFAULT: Waterfall Portfolio Screen Scheme',
    flowSchema: 'DEFAULT: Waterfall Portfolio Flow Scheme',
  },
};

export function isPortfolioTemplateKey(value: string): value is PortfolioTemplateKey {
  return (PORTFOLIO_TEMPLATE_KEYS as string[]).includes(value);
}

export function getPortfolioWorkspaceTemplate(
  portfolioTemplate: string | null | undefined,
): WorkspaceTemplate | null {
  if (!portfolioTemplate || !isPortfolioTemplateKey(portfolioTemplate)) {
    return null;
  }
  return PORTFOLIO_WORKSPACE_TEMPLATES[portfolioTemplate];
}
