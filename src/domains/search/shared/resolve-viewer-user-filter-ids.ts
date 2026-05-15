import type { Request } from 'express';
import { parseCsv } from './query-params.js';

/** NG-099 Phase 2b — reserved in assignee/reporter filter CSV + optional singular query keys. */
export const VIEWER_USER_FILTER_TOKEN = 'currentUser';

/**
 * Merge `assignee` / `reporter` singular params into CSV lists (Q2.3 A — union), then replace
 * {@link VIEWER_USER_FILTER_TOKEN} with the authenticated viewer id for Prisma `in` filters.
 */
export function resolveAssigneeReporterFiltersFromRequest(
  req: Pick<Request, 'query'>,
  viewerUserId: string
): { assigneeIds: string[]; reporterIds: string[] } {
  let assigneeIds = parseCsv(req.query.assigneeIds);
  let reporterIds = parseCsv(req.query.reporterIds);
  const assigneeSingular = typeof req.query.assignee === 'string' ? req.query.assignee.trim() : '';
  const reporterSingular = typeof req.query.reporter === 'string' ? req.query.reporter.trim() : '';
  if (assigneeSingular && !assigneeIds.includes(assigneeSingular)) {
    assigneeIds = [...assigneeIds, assigneeSingular];
  }
  if (reporterSingular && !reporterIds.includes(reporterSingular)) {
    reporterIds = [...reporterIds, reporterSingular];
  }
  return {
    assigneeIds: assigneeIds.map((id) => (id === VIEWER_USER_FILTER_TOKEN ? viewerUserId : id)),
    reporterIds: reporterIds.map((id) => (id === VIEWER_USER_FILTER_TOKEN ? viewerUserId : id)),
  };
}
