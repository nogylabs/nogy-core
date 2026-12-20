import prisma from '../../../platform/persistence/prisma.js';
import { sendCustomerDeskMessageEmail } from '../../../platform/email/email.service.js';
import {
  createCustomerAccount,
  ensurePendingCustomer,
  lookupCustomerEmail,
  normalizeCustomerEmail,
  resendCustomerInvitation,
  sendCustomerPasswordReset,
  setCustomerPassword,
} from '../../identity/core/customer-account.js';
import { selectedOrganisation } from './organisation-scope.js';
import { canManageDeskCredentials, deskCustomerRole, type DeskCustomerActor } from './desk-customer-authz.js';
import { RegistryError, invalid } from './validation.js';

type Query = Record<string, unknown>;

async function requireDesk(workspaceId: string, portalId: string, actor: DeskCustomerActor) {
  const role = await deskCustomerRole(workspaceId, actor);
  const portal = await prisma.workspacePortal.findFirst({
    where: { id: portalId, workspaceId, type: { in: ['SERVICE_DESK','DOCUMENTATION'] }, archivedAt: null },
    select: { id: true, name: true, workspaceId: true, type: true },
  });
  if (!portal) throw new RegistryError(404, 'Portal not found');
  return { role, portal };
}

async function bumpRevision(contactId: string, revision: unknown) {
  if (typeof revision !== 'number' || !Number.isInteger(revision)) invalid('Refresh this customer and try again');
  const updated = await prisma.portalContact.updateMany({
    where: { id: contactId, revision },
    data: { revision: { increment: 1 } },
  });
  if (!updated.count) throw new RegistryError(409, 'This customer changed. Refresh and try again.');
}

async function setActiveMembership(contactId: string, organizationId: string | null) {
  await prisma.$transaction(async (tx) => {
    await tx.organizationMember.updateMany({
      where: { contactId, revokedAt: null, ...(organizationId ? { organizationId: { not: organizationId } } : {}) },
      data: { revokedAt: new Date() },
    });
    if (!organizationId) return;
    await tx.organizationMember.upsert({
      where: { organizationId_contactId: { organizationId, contactId } },
      create: { organizationId, contactId },
      update: { revokedAt: null, createdAt: new Date() },
    });
  });
}

async function activityCounts(workspaceId: string, contactIds: string[]) {
  if (!contactIds.length) return new Map<string, { open: number; closed: number }>();
  const rows = await prisma.serviceRequest.findMany({
    where: {
      requesterContactId: { in: contactIds },
      requestType: { portal: { workspaceId } },
      activity: { archivedAt: null, deletedAt: null },
    },
    select: { requesterContactId: true, activity: { select: { currentStatus: { select: { category: true } } } } },
  });
  const counts = new Map<string, { open: number; closed: number }>();
  for (const id of contactIds) counts.set(id, { open: 0, closed: 0 });
  for (const row of rows) {
    const current = counts.get(row.requesterContactId) || { open: 0, closed: 0 };
    if (row.activity.currentStatus.category === 'DONE') current.closed += 1;
    else current.open += 1;
    counts.set(row.requesterContactId, current);
  }
  return counts;
}

export async function listDeskOrganisations(workspaceId: string, portalId: string, actor: DeskCustomerActor) {
  const { role } = await requireDesk(workspaceId, portalId, actor);
  const organisations = await prisma.customerOrganization.findMany({
    where: selectedOrganisation(workspaceId),
    select: { id: true, name: true, disabledAt: true, members: { where: { revokedAt: null }, select: { contactId: true } } },
    orderBy: { name: 'asc' },
  });
  return {
    role,
    canManageCredentials: canManageDeskCredentials(role),
    canCreateOrganisation: canManageDeskCredentials(role),
    organisations: organisations.map((org) => ({
      id: org.id,
      name: org.name,
      disabledAt: org.disabledAt,
      customerCount: org.members.length,
    })),
  };
}

export async function listDeskCustomers(workspaceId: string, portalId: string, actor: DeskCustomerActor, query: Query) {
  const { portal } = await requireDesk(workspaceId, portalId, actor);
  const organisationId = typeof query.organisationId === 'string' && query.organisationId !== 'all' ? query.organisationId : null;
  const q = typeof query.q === 'string' ? query.q.trim().toLowerCase() : '';
  const page = Math.max(0, Number.parseInt(String(query.page || '0'), 10) || 0);
  const take = 25;
  const orgIds = (await prisma.customerOrganization.findMany({
    where: selectedOrganisation(workspaceId),
    select: { id: true },
  })).map((row) => row.id);
  if(organisationId && !orgIds.includes(organisationId)) throw new RegistryError(404,'Organisation unavailable');
  const contacts = await prisma.portalContact.findMany({
    where: {
      AND: [
        organisationId
          ? { memberships: { some: { organizationId: organisationId, revokedAt: null } } }
          : {
              OR: [
                { memberships: { none: { revokedAt: null } } },
                { memberships: { some: { revokedAt: null, organizationId: { in: orgIds } } } },
              ],
            },
        q
          ? {
              OR: [
                { email: { contains: q, mode: 'insensitive' } },
                { linkedUser: { fullName: { contains: q, mode: 'insensitive' } } },
              ],
            }
          : {},
      ],
    },
    select: {
      id: true,
      email: true,
      revision: true,
      disabledAt: true,
      verifiedAt: true,
      linkedUser: { select: { id: true, fullName: true, email: true, globalRole: true, emailVerified: true, password: true } },
      memberships: {
        where: { revokedAt: null },
        select: { organization: { select: { id: true, name: true } } },
      },
    },
    orderBy: { email: 'asc' },
    skip: page * take,
    take: take + 1,
  });
  const slice = contacts.slice(0, take);
  const counts = portal.type === "DOCUMENTATION" ? new Map() : await activityCounts(workspaceId, slice.map((row) => row.id));
  return {
    page,
    next: contacts.length > take ? page + 1 : null,
    customers: slice.map((row) => ({
      id: row.id,
      email: row.email,
      revision: row.revision,
      disabledAt: row.disabledAt,
      fullName: row.linkedUser?.fullName || row.email.split('@')[0],
      pending: !row.linkedUser?.emailVerified || !row.linkedUser?.password,
      customerOnly: row.linkedUser?.globalRole === 'CUSTOMER',
      userId: row.linkedUser?.id || null,
      organisation: row.memberships[0]?.organization || null,
      activities: portal.type === 'DOCUMENTATION' ? undefined : counts.get(row.id) || { open: 0, closed: 0 },
    })),
  };
}

export async function lookupDeskCustomer(workspaceId: string, portalId: string, actor: DeskCustomerActor, email: unknown) {
  await requireDesk(workspaceId, portalId, actor);
  return lookupCustomerEmail(email);
}

export async function addDeskCustomer(
  workspaceId: string,
  portalId: string,
  actor: DeskCustomerActor,
  body: { email?: unknown; organisationId?: unknown; confirmMove?: unknown; revision?: unknown },
) {
  await requireDesk(workspaceId, portalId, actor);
  const lookup = await lookupCustomerEmail(body.email);
  if (lookup.mode !== 'add' || !('user' in lookup) || !lookup.user) throw new RegistryError(422, 'Create a new customer for this email');
  const organisationId = typeof body.organisationId === 'string' && body.organisationId ? body.organisationId : null;
  if (organisationId) {
    const allowed = await prisma.customerOrganization.count({ where: { id: organisationId, ...selectedOrganisation(workspaceId) } });
    if (!allowed) throw new RegistryError(404, 'Organisation is not available to this desk');
  }
  const user = await ensurePendingCustomer(lookup.email, lookup.user.fullName);
  const contact = await prisma.portalContact.upsert({
    where: { email: lookup.email },
    create: { email: lookup.email, linkedUserId: user.id },
    update: {},
  });
  if (!contact.linkedUserId) {
    await prisma.portalContact.update({ where: { id: contact.id }, data: { linkedUserId: user.id } });
  }
  if (lookup.membership && organisationId && lookup.membership.id !== organisationId && body.confirmMove !== true) {
    throw new RegistryError(409, 'This person already belongs to ' + lookup.membership.name + '. Confirm the move to continue.');
  }
  if (typeof body.revision === 'number') await bumpRevision(contact.id, body.revision);
  else await prisma.portalContact.update({ where: { id: contact.id }, data: { revision: { increment: 1 } } });
  await setActiveMembership(contact.id, organisationId);
  return listDeskCustomers(workspaceId, portalId, actor, {});
}

export async function createDeskCustomer(
  workspaceId: string,
  portalId: string,
  actor: DeskCustomerActor,
  body: { email?: unknown; fullName?: unknown; organisationId?: unknown; sendInvitation?: unknown },
) {
  await requireDesk(workspaceId, portalId, actor);
  const created = await createCustomerAccount({
    email: body.email,
    fullName: body.fullName,
    sendInvitation: body.sendInvitation !== false,
  });
  const organisationId = typeof body.organisationId === 'string' && body.organisationId ? body.organisationId : null;
  if (organisationId) {
    const allowed = await prisma.customerOrganization.count({ where: { id: organisationId, ...selectedOrganisation(workspaceId) } });
    if (!allowed) throw new RegistryError(404, 'Organisation is not available to this desk');
    await setActiveMembership(created.contact.id, organisationId);
  }
  return { id: created.contact.id };
}

export async function updateDeskMembership(
  workspaceId: string,
  portalId: string,
  actor: DeskCustomerActor,
  contactId: string,
  body: { organisationId?: unknown; revision?: unknown; confirmMove?: unknown },
) {
  await requireDesk(workspaceId, portalId, actor);
  const contact = await prisma.portalContact.findUnique({
    where: { id: contactId },
    select: { id: true, memberships: { where: { revokedAt: null }, select: { organization: { select: { id: true, name: true } } } } },
  });
  if (!contact) throw new RegistryError(404, 'Customer not found');
  const organisationId = body.organisationId === null || body.organisationId === '' ? null : typeof body.organisationId === 'string' ? body.organisationId : invalid('Choose an organisation');
  if (organisationId) {
    const allowed = await prisma.customerOrganization.count({ where: { id: organisationId, ...selectedOrganisation(workspaceId) } });
    if (!allowed) throw new RegistryError(404, 'Organisation is not available to this desk');
  }
  const current = contact.memberships[0]?.organization;
  if (current && organisationId && current.id !== organisationId && body.confirmMove !== true) {
    throw new RegistryError(409, 'This person already belongs to ' + current.name + '. Confirm the move to continue.');
  }
  await bumpRevision(contact.id, body.revision);
  await setActiveMembership(contact.id, organisationId);
  return { saved: true };
}

export async function setDeskCustomerAccess(
  workspaceId: string,
  portalId: string,
  actor: DeskCustomerActor,
  contactId: string,
  disabled: boolean,
  revision: unknown,
) {
  const { role } = await requireDesk(workspaceId, portalId, actor);
  if (!canManageDeskCredentials(role)) throw new RegistryError(403, 'Only owners and managers can change customer access');
  const contact = await prisma.portalContact.findUnique({ where: { id: contactId }, select: { id: true } });
  if (!contact) throw new RegistryError(404, 'Customer not found');
  await bumpRevision(contact.id, revision);
  await prisma.portalContact.update({ where: { id: contact.id }, data: { disabledAt: disabled ? new Date() : null } });
  if (disabled) {
    await prisma.helpCentreCustomerSession.updateMany({ where: { contactId: contact.id, revokedAt: null }, data: { revokedAt: new Date() } });
    await prisma.portalSession.updateMany({ where: { grant: { contactId: contact.id }, revokedAt: null }, data: { revokedAt: new Date() } });
  }
  return { saved: true };
}

export async function editDeskCustomer(
  workspaceId: string,
  portalId: string,
  actor: DeskCustomerActor,
  contactId: string,
  body: {
    revision?: unknown;
    fullName?: unknown;
    email?: unknown;
    organisationId?: unknown;
    password?: unknown;
    sendPasswordReset?: unknown;
    resendInvitation?: unknown;
    confirmMove?: unknown;
  },
) {
  const { role } = await requireDesk(workspaceId, portalId, actor);
  if (!canManageDeskCredentials(role)) throw new RegistryError(403, 'Only owners and managers can edit customers');
  const contact = await prisma.portalContact.findUnique({
    where: { id: contactId },
    include: { linkedUser: true, memberships: { where: { revokedAt: null }, include: { organization: true } } },
  });
  if (!contact) throw new RegistryError(404, 'Customer not found');
  const user = contact.linkedUser || (await ensurePendingCustomer(contact.email));
  if (!contact.linkedUserId) await prisma.portalContact.update({ where: { id: contact.id }, data: { linkedUserId: user.id } });
  const customerOnly = user.globalRole === 'CUSTOMER';
  if (!customerOnly && (body.fullName !== undefined || body.email !== undefined || body.password !== undefined || body.sendPasswordReset || body.resendInvitation)) {
    throw new RegistryError(403, 'Internal accounts stay in Settings → Users');
  }
  await bumpRevision(contact.id, body.revision);
  if (customerOnly && typeof body.fullName === 'string' && body.fullName.trim()) {
    await prisma.user.update({ where: { id: user.id }, data: { fullName: body.fullName.trim().slice(0, 120) } });
  }
  if (customerOnly && body.email !== undefined) {
    const email = normalizeCustomerEmail(body.email);
    await prisma.user.update({ where: { id: user.id }, data: { email } });
    await prisma.portalContact.update({ where: { id: contact.id }, data: { email } });
  }
  if (body.organisationId !== undefined) {
    const organisationId = body.organisationId === null || body.organisationId === '' ? null : typeof body.organisationId === 'string' ? body.organisationId : invalid('Choose an organisation');
    if (organisationId) {
      const allowed = await prisma.customerOrganization.count({ where: { id: organisationId, ...selectedOrganisation(workspaceId) } });
      if (!allowed) throw new RegistryError(404, 'Organisation is not available to this desk');
    }
    const current = contact.memberships[0]?.organization;
    if (current && organisationId && current.id !== organisationId && body.confirmMove !== true) {
      throw new RegistryError(409, 'This person already belongs to ' + current.name + '. Confirm the move to continue.');
    }
    await setActiveMembership(contact.id, organisationId);
  }
  if (customerOnly && body.sendPasswordReset === true) await sendCustomerPasswordReset(user.id);
  if (customerOnly && typeof body.password === 'string') await setCustomerPassword(user.id, body.password);
  if (customerOnly && body.resendInvitation === true) await resendCustomerInvitation(user.id);
  return { saved: true };
}

export async function sendDeskCustomerMessage(
  workspaceId: string,
  portalId: string,
  actor: DeskCustomerActor,
  contactId: string,
  body: { subject?: unknown; message?: unknown },
) {
  const { portal } = await requireDesk(workspaceId, portalId, actor);
  const contact = await prisma.portalContact.findUnique({ where: { id: contactId }, select: { email: true } });
  if (!contact) throw new RegistryError(404, 'Customer not found');
  const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!subject || subject.length > 160) invalid('Enter a subject');
  if (!message || message.length > 4000) invalid('Enter a message');
  const sent = await sendCustomerDeskMessageEmail(contact.email, subject, message, portal.name);
  if (!sent) throw new RegistryError(503, 'The message could not be sent');
  return { sent: true };
}

export async function getDeskCustomer(
  workspaceId: string,
  portalId: string,
  actor: DeskCustomerActor,
  contactId: string,
) {
  const { role, portal } = await requireDesk(workspaceId, portalId, actor);
  const listed = await listDeskCustomers(workspaceId, portalId, actor, { q: '' });
  const customer = listed.customers.find((row) => row.id === contactId)
    || (await prisma.portalContact.findUnique({
      where: { id: contactId },
      select: {
        id: true,
        email: true,
        revision: true,
        disabledAt: true,
        linkedUser: { select: { id: true, fullName: true, email: true, globalRole: true, emailVerified: true, password: true } },
        memberships: { where: { revokedAt: null }, select: { organization: { select: { id: true, name: true } } } },
      },
    }).then(async (row) => {
      if (!row) return null;
      const counts = portal.type === "DOCUMENTATION" ? new Map() : await activityCounts(workspaceId, [row.id]);
      return {
        id: row.id,
        email: row.email,
        revision: row.revision,
        disabledAt: row.disabledAt,
        fullName: row.linkedUser?.fullName || row.email.split('@')[0],
        pending: !row.linkedUser?.emailVerified || !row.linkedUser?.password,
        customerOnly: row.linkedUser?.globalRole === 'CUSTOMER',
        userId: row.linkedUser?.id || null,
        organisation: row.memberships[0]?.organization || null,
        activities: portal.type === 'DOCUMENTATION' ? undefined : counts.get(row.id) || { open: 0, closed: 0 },
      };
    }));
  if (!customer) throw new RegistryError(404, 'Customer not found');
  return { role, canManageCredentials: canManageDeskCredentials(role), customer };
}

export async function listDeskCustomerActivities(
  workspaceId: string,
  portalId: string,
  actor: DeskCustomerActor,
  contactId: string,
  query: Query,
) {
  const { portal } = await requireDesk(workspaceId, portalId, actor);
  if (portal.type !== 'SERVICE_DESK') throw new RegistryError(404, 'Activities unavailable');
  const closed = query.status === 'closed';
  const page = Math.max(0, Number.parseInt(String(query.page || '0'), 10) || 0);
  const where = {
    requesterContactId: contactId,
    requestType: { portal: { workspaceId } },
    activity: {
      archivedAt: null,
      deletedAt: null,
      currentStatus: closed ? { category: 'DONE' as const } : { category: { not: 'DONE' as const } },
    },
  };
  const [total, items] = await prisma.$transaction([
    prisma.serviceRequest.count({ where }),
    prisma.serviceRequest.findMany({
      where,
      select: {
        activity: {
          select: { id: true, key: true, summary: true, currentStatus: { select: { name: true, category: true } } },
        },
      },
      orderBy: { activity: { updatedAt: 'desc' } },
      skip: page * 20,
      take: 20,
    }),
  ]);
  return {
    total,
    page,
    next: (page + 1) * 20 < total ? page + 1 : null,
    items: items.map((row) => ({
      id: row.activity.id,
      key: row.activity.key,
      summary: row.activity.summary,
      status: row.activity.currentStatus.name,
      closed: row.activity.currentStatus.category === 'DONE',
    })),
  };
}

export async function createDeskOrganisation(
  workspaceId: string,
  portalId: string,
  actor: DeskCustomerActor,
  body: { name?: unknown; description?: unknown; ownerUserId?: unknown; workspaceIds?: unknown; productIds?: unknown; serviceIds?: unknown },
) {
  const { role } = await requireDesk(workspaceId, portalId, actor);
  if (!canManageDeskCredentials(role)) throw new RegistryError(403, 'Only owners and managers can create organisations');
  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
  if (!name || name.length > 120) invalid('Enter a name up to 120 characters');
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  if (description.length > 2000) invalid('Enter a description up to 2000 characters');
  const ownerUserId = typeof body.ownerUserId === 'string' && body.ownerUserId ? body.ownerUserId : null;
  if (ownerUserId && !await prisma.user.count({ where: { id: ownerUserId, lifecycleStatus: 'ACTIVE', isAccountEnabled: true } })) {
    invalid('Choose an active account');
  }
  const extraWorkspaces = Array.isArray(body.workspaceIds) ? body.workspaceIds.filter((id): id is string => typeof id === 'string' && Boolean(id)) : [];
  const entityIds = [...(Array.isArray(body.productIds) ? body.productIds : []), ...(Array.isArray(body.serviceIds) ? body.serviceIds : [])].filter((id): id is string => typeof id === 'string');
  const normalizedName = name.toLowerCase();
  const created = await prisma.$transaction(async (tx) => {
    const org = await tx.customerOrganization.create({
      data: { name, normalizedName, catalogueKey: normalizedName, description, ownerUserId },
      select: { id: true, name: true },
    });
    const workspace = await tx.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { organisationScope: true } });
    if (workspace.organisationScope === 'LEGACY') {
      await tx.workspace.update({ where: { id: workspaceId }, data: { organisationScope: 'SELECTED' } });
      workspace.organisationScope = 'SELECTED';
    }
    const workspaceIds = [...new Set([workspaceId, ...extraWorkspaces])];
    const scopes = await tx.workspace.findMany({
      where: { id: { in: workspaceIds } },
      select: { id: true, organisationScope: true },
    });
    for (const row of scopes) {
      // On an ALL desk, a workspace link is an exclusion. Visibility comes from the portal row.
      if (row.organisationScope === 'ALL') continue;
      await tx.workspaceOrganisation.upsert({
        where: { workspaceId_organizationId: { workspaceId: row.id, organizationId: org.id } },
        create: { workspaceId: row.id, organizationId: org.id },
        update: {},
      });
    }
    const sites = await tx.workspacePortal.findMany({
      where: { archivedAt: null, type: { in: ['SERVICE_DESK','DOCUMENTATION'] }, workspace: { organisationScope: 'ALL' } },
      select: { id: true },
    });
    if (sites.length) {
      await tx.organizationPortal.createMany({
        data: sites.map((site) => ({ portalId: site.id, organizationId: org.id, brandName: name })),
        skipDuplicates: true,
      });
    }
    return org;
  });
  if (entityIds.length) {
    const uniqueIds = [...new Set(entityIds)];
    const entities = await prisma.catalogueEntity.findMany({
      where: { id: { in: uniqueIds }, archivedAt: null, type: { in: ['PRODUCT', 'SERVICE'] } },
      select: { id: true },
    });
    if (entities.length !== uniqueIds.length) invalid('Choose active products and services');
    await prisma.organizationCatalogueLink.createMany({
      data: uniqueIds.map((entityId) => ({ organizationId: created.id, entityId })),
      skipDuplicates: true,
    });
  }
  return created;
}
