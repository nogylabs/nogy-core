import prisma from '../../../platform/persistence/prisma.js';
import { liveArticles, publicPlainText } from './documentation-reader.js';
import { entitledServiceDesk } from './customer-entitlements.js';
import { publicBrand } from './portal-brand.js';
import { helpCentreHasLogo, readHelpCentreLogo } from './help-centre-brand.js';
import { helpCentreAvailability } from './help-centre-resolution.js';
import { RegistryError } from './validation.js';
import { helpCentreSession } from './help-centre-session.js';
import type { Request } from 'express';

const publicDocs = {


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
    documentationDescription: settings.documentationDescription,
    supportDescription: settings.supportDescription,
    documentationModules: settings.documentationEnabled ? settings.documentationModules : [],
    supportModules: settings.supportEnabled ? settings.supportModules : [],
    accent: settings.accent === 'system' ? inherited.accent : settings.accent,
    colour: settings.accent === 'custom' ? settings.colour : settings.accent === 'system' ? inherited.colour : undefined,
    hasLogo,
    inheritedLogo: Boolean(instance?.logoData),
    applicationName: instance?.applicationName || 'NoGy',
  };
}

export async function publicHelpSpaceBrand(type: 'DOCUMENTATION' | 'SERVICE_DESK') {
  const centre = await helpCentreAvailability();
  if (!centre) return publicBrand({ accent: 'system' });
  const inherited = await publicBrand({ accent: 'system' });
  const instance = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
    select: { logoData: true },
  });
  const settings = centre.settings;
  const customLogo = settings.logoMode === 'custom' && await helpCentreHasLogo();
  return {
    hasLogo: customLogo || Boolean(instance?.logoData),
    accent: settings.accent === 'system' ? inherited.accent : settings.accent,
    colour: settings.accent === 'custom' ? settings.colour : settings.accent === 'system' ? inherited.colour : undefined,
    welcome: settings.welcome,
    sections: type === 'DOCUMENTATION'
      ? (settings.documentationEnabled ? settings.documentationModules : [])
      : (settings.supportEnabled ? settings.supportModules : []),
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

async function visibleSpaces(req?: Request) {
  const customer = req && await helpCentreSession(req).catch(() => null);
  const candidates = await prisma.workspacePortal.findMany({
    where: { ...publicDocs, ...(!customer && {type:'DOCUMENTATION' as const,portalAccess:'PUBLIC' as const}) },
    orderBy: { name: 'asc' },
    select: { slug:true,name:true,id:true,workspaceId:true,portalAccess:true,type:true,documentationDescription:true,
      slugReservations:{where:{directory:'DOCUMENTATION',expiresAt:null},select:{normalizedSlug:true}} },
  });
  const spaces = [];
  for (const space of candidates) {
    const slug=space.type==='DOCUMENTATION'?space.slug:space.slugReservations[0]?.normalizedSlug;
    if (slug && ((space.type==='DOCUMENTATION' && space.portalAccess==='PUBLIC') ||
      (customer && await entitledServiceDesk(customer.contactId,space.id,'DOCUMENTATION')))) spaces.push({...space,slug});
  }
  return spaces;
}

export async function listPublicDocumentation(req?: Request) {
  const centre = await helpCentreAvailability();
  if (!centre?.settings.documentationEnabled) throw new RegistryError(404, 'This page is unavailable.');
  const spaces = await visibleSpaces(req);
  const rows = [];
  for (const space of spaces) {
    const articles = await liveArticles(prisma, space.workspaceId, space.id);
    rows.push({ slug: space.slug, name: space.name, description:space.documentationDescription, articleCount: articles.length });
  }
  return { spaces: rows };
}

export async function searchPublicDocumentation(query: unknown, cursor: unknown, req?: Request) {
  const centre = await helpCentreAvailability();
  if (!centre?.settings.documentationEnabled) throw new RegistryError(404, 'This page is unavailable.');
  const q = typeof query === 'string' ? query.trim().slice(0, 160).toLowerCase() : '';
  const spaces = await visibleSpaces(req);
  const matches: { space: string; spaceName: string; slug: string; title: string; id: string }[] = [];
  if (q) {
    for (const space of spaces) {
      for (const article of await liveArticles(prisma, space.workspaceId, space.id)) {
        if ((article.title + ' ' + publicPlainText(article.safeText)).toLowerCase().includes(q)) {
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
