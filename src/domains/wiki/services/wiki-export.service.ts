import prisma from '../../../platform/persistence/prisma.js';
import { isAdmin, isSystemAdmin } from '../../access-control/policies/index.js';
import { can } from '../../../platform/authz/workspace-authz.service.js';
import { listBacklinksForTarget } from '../../relationships/entity-relationship.service.js';
import { assertWikiView, type WikiActor } from '../wiki-authz.js';
import { WIKI_MAX_EXPORT_MARKDOWN_BYTES } from '../wiki.constants.js';
import { normalizeWikiMarkdown } from '../wiki-normalize-markdown.js';
import { sanitizePdfFileName } from '../utils/wiki-export-filename.js';
import {
  getWikiPageById,
  getWikiPageByIdIncludingArchived,
} from './wiki-page.service.js';
import { listWikiPageAttachments, resolveWikiAttachmentForDownload } from './wiki-attachment.service.js';
import { getStorageAdapter } from '../../../platform/storage/storage.service.js';
import {
  buildWikiPdfHtml,
  renderWikiMarkdownToPdfBodyHtml,
} from './wiki-export-markdown-html.js';
import type { WikiPdfExportContext } from './wiki-export-context.types.js';
import { pdfGeneratorService } from './pdf-generator.service.js';
import type { WikiPageDto } from '../wiki.types.js';

export interface ExportPdfResult {
  buffer: Buffer;
  fileName: string;
}

export class WikiExportError extends Error {
  statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'WikiExportError';
    this.statusCode = statusCode;
  }
}

function userDisplayName(user: { fullName: string | null; email: string | null }): string {
  return user.fullName?.trim() || user.email || 'Unknown';
}

function formatExportDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().slice(0, 10);
}

async function resolveWikiPageForExport(pageId: string, actor: WikiActor) {
  const existing = await prisma.wikiPage.findFirst({
    where: { id: pageId },
    select: {
      id: true,
      title: true,
      archivedAt: true,
      wikiSpace: { select: { workspaceId: true } },
    },
  });
  if (!existing) {
    throw new WikiExportError('Page not found', 404);
  }

  const workspaceId = existing.wikiSpace.workspaceId;
  await assertWikiView(actor, workspaceId);

  if (existing.archivedAt) {
    const canViewArchive =
      isSystemAdmin(actor.globalRole) ||
      isAdmin(actor.globalRole) ||
      (await can(actor.userId, actor.globalRole, workspaceId, 'VIEW_ARCHIVE'));
    if (!canViewArchive) {
      throw new WikiExportError('You do not have permission to export this page.', 403);
    }
  }

  const page = existing.archivedAt
    ? await getWikiPageByIdIncludingArchived(pageId)
    : await getWikiPageById(pageId);
  if (!page) {
    throw new WikiExportError('Page not found', 404);
  }

  return page;
}

async function buildWikiPdfExportContext(params: {
  page: WikiPageDto;
  markdown: string;
  actor: WikiActor;
}): Promise<WikiPdfExportContext> {
  const [workspace, childRows, attachments, activityLinks] = await Promise.all([
    prisma.workspace.findUnique({
      where: { id: params.page.workspaceId },
      select: { id: true, name: true },
    }),
    prisma.wikiPage.findMany({
      where: {
        parentPageId: params.page.id,
        wikiSpaceId: params.page.wikiSpaceId,
        archivedAt: null,
      },
      select: { id: true, title: true, updatedAt: true },
      orderBy: [{ sortOrder: 'asc' }, { title: 'asc' }],
    }),
    listWikiPageAttachments({ wikiPageId: params.page.id, actor: params.actor }),
    listBacklinksForTarget({
      targetType: 'WIKI_PAGE',
      targetId: params.page.id,
      userId: params.actor.userId,
      globalRole: params.actor.globalRole,
    }),
  ]);

  return {
    page: params.page,
    workspace: {
      id: params.page.workspaceId,
      name: workspace?.name ?? params.page.workspaceId,
    },
    markdown: params.markdown,
    childPages: childRows.map((row) => ({
      id: row.id,
      title: row.title,
      updatedAt: row.updatedAt.toISOString(),
    })),
    attachments: attachments ?? [],
    activityLinks,
  };
}

export async function exportWikiPageToPdf(params: {
  pageId: string;
  actor: WikiActor;
}): Promise<ExportPdfResult> {
  const page = await resolveWikiPageForExport(params.pageId, params.actor);
  const markdown = normalizeWikiMarkdown(page.contentMarkdown);
  const markdownBytes = Buffer.byteLength(markdown, 'utf8');
  if (markdownBytes > WIKI_MAX_EXPORT_MARKDOWN_BYTES) {
    throw new WikiExportError('This page is too large to export.', 413);
  }

  const exportContext = await buildWikiPdfExportContext({
    page,
    markdown,
    actor: params.actor,
  });

  const resolveImage = async (attachmentId: string): Promise<string | null> => {
    const meta = await resolveWikiAttachmentForDownload({
      attachmentId,
      variant: 'preview',
      actor: params.actor,
    });
    if (!meta) return null;
    try {
      const buffer = await getStorageAdapter().getObject(meta.storageKey);
      return `data:${meta.mimeType};base64,${buffer.toString('base64')}`;
    } catch {
      return null;
    }
  };

  const bodyHtml = await renderWikiMarkdownToPdfBodyHtml(
    markdown,
    resolveImage,
    exportContext,
  );
  const html = buildWikiPdfHtml({
    title: page.title,
    createdByName: userDisplayName(page.createdBy),
    updatedAt: formatExportDate(page.updatedAt),
    workspaceName: exportContext.workspace.name,
    bodyHtml,
  });

  let buffer: Buffer;
  try {
    buffer = await pdfGeneratorService.generateFromHtml(html);
  } catch (error) {
    console.error('wiki pdf generation failed:', error);
    throw new WikiExportError('Could not export this page to PDF.', 500);
  }

  return {
    buffer,
    fileName: `${sanitizePdfFileName(page.title)}.pdf`,
  };
}
