import prisma from '../../../platform/persistence/prisma.js';
import { liveArticles } from './publication.js';
import { publicBrand } from './portal-brand.js';
import { helpCentreHasLogo, readHelpCentreLogo } from './help-centre-brand.js';
import { helpCentreAvailability } from './help-centre-resolution.js';
import { RegistryError } from './validation.js';
import { helpCentreSession } from './help-centre-session.js';
import type { Request } from 'express';

const publicDocs = {
  type: 'DOCUMENTATION' as const,
  mode: 'PUBLIC' as const,
  desiredEnabled: true,
  archivedAt: null,
  workspace: { lifecycleStatus: 'ACTIVE' as const },
};

export async function publicHelpCentre() {
  const centre = await helpCentreAvailability();
  if (!centre) throw new RegistryError(404, 'This page is unavailable.');
  const inherited = await publicBrand({ accent: 'system' });
  const instance = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { applicationName: true, logoData: true },
  });
  const settings = centre.settings;
  const hasLogo = settings.logoMode === 'custom' && await helpCentreHasLogo();
  return {
    enabled: true,
    documentationEnabled: settings.documentationEnabled,
    supportEnabled: settings.supportEnabled,
    welcome: settings.welcome,
    documentationModules: settings.documentationEnabled ? settings.documentationModules : [],
    supportModules: settings.supportEnabled ? settings.supportModules : [],
    accent: settings.accent === 'system' ? inherited.accent : settings.accent,
    colour: settings.accent === 'custom' ? settings.colour : settings.accent === 'system' ? inherited.colour : undefined,
    hasLogo,
    inheritedLogo: Boolean(instance?.logoData),
    applicationName: instance?.applicationName || 'NoGy',
  };
}

export async function publicHelpLogo() {
  const centre = await helpCentreAvailability();
  if (!centre) throw new RegistryError(404, 'Logo unavailable');
  if (centre.settings.logoMode === 'custom' && await helpCentreHasLogo()) return readHelpCentreLogo();
  const instance = await prisma.instanceSettings.findUnique({ where: { id: 'INSTANCE' }, select: { logoData: true } });
  if (!instance?.logoData) throw new RegistryError(404, 'Logo unavailable');
  const raw = instance.logoData.includes(',') ? instance.logoData.slice(instance.logoData.indexOf(',') + 1) : instance.logoData;
  return Buffer.from(raw, 'base64');
}

export async function listPublicDocumentation() {
  const centre = await helpCentreAvailability();
  if (!centre?.settings.documentationEnabled) throw new RegistryError(404, 'This page is unavailable.');
  const spaces = await prisma.workspacePortal.findMany({
    where: publicDocs,
    orderBy: { name: 'asc' },
    select: { slug: true, name: true, id: true, workspaceId: true },
  });
  const rows = [];
  for (const space of spaces) {
    const articles = await liveArticles(prisma, space.workspaceId, space.id);
    rows.push({ slug: space.slug, name: space.name, articleCount: articles.length });
  }
  return { spaces: rows };
}

export async function searchPublicDocumentation(query: unknown, cursor: unknown) {
  const centre = await helpCentreAvailability();
  if (!centre?.settings.documentationEnabled) throw new RegistryError(404, 'This page is unavailable.');
  const q = typeof query === 'string' ? query.trim().slice(0, 160).toLowerCase() : '';
  const spaces = await prisma.workspacePortal.findMany({
    where: publicDocs,
    select: { slug: true, name: true, id: true, workspaceId: true },
  });
  const matches: { space: string; spaceName: string; slug: string; title: string; id: string }[] = [];
  if (q) {
    for (const space of spaces) {
      for (const article of await liveArticles(prisma, space.workspaceId, space.id)) {
        if ((article.title + ' ' + article.safeText).toLowerCase().includes(q)) {
          matches.push({ space: space.slug, spaceName: space.name, slug: article.slug, title: article.title, id: space.slug + '/' + article.id });
        }
      }
    }
  }
  matches.sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  const start = typeof cursor === 'string' && cursor ? matches.findIndex((row) => row.id === cursor) + 1 : 0;
  if (cursor && !start) throw new RegistryError(400, 'Invalid cursor');
  const page = matches.slice(start, start + 20);
  return { articles: page.map(({ id, ...row }) => ({ ...row, id })), next: start + 20 < matches.length ? page[page.length - 1].id : null };
}

export async function listAuthorisedDesks(req: Request) {
  const centre = await helpCentreAvailability();
  if (!centre?.settings.supportEnabled) throw new RegistryError(404, 'This page is unavailable.');
  const customer = await helpCentreSession(req);
  const { listEntitledDesks } = await import('./customer-entitlements.js');
  return { desks: await listEntitledDesks(customer.contactId), csrf: customer.csrf, email: customer.email };
}
