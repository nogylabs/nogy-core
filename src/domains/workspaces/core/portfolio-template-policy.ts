import {
  DEFAULT_PORTFOLIO_TEMPLATE,
  isPortfolioTemplateKey,
  type PortfolioTemplateKey,
} from '../../../platform/config/portfolio-templates.js';

export function resolvePortfolioTemplateForCreate(
  workspaceType: string,
  portfolioTemplate: string | null | undefined,
): { ok: true; value: PortfolioTemplateKey | null } | { ok: false; message: string } {
  if (workspaceType !== 'PORTFOLIO') {
    if (portfolioTemplate) {
      return { ok: false, message: 'portfolioTemplate is only allowed when type is PORTFOLIO' };
    }
    return { ok: true, value: null };
  }

  const effective = portfolioTemplate?.trim() || DEFAULT_PORTFOLIO_TEMPLATE;
  if (!isPortfolioTemplateKey(effective)) {
    return {
      ok: false,
      message: 'portfolioTemplate must be SAFE_FULL, SAFE_BASIC, or WATERFALL',
    };
  }
  return { ok: true, value: effective };
}
