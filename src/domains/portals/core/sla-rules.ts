import { getWorkspacePrioritySchemeView } from '../../priorities/priority-scheme.service.js';
import { selectedOrganisation } from './organisation-scope.js';
import { type Calendar, formatter, toMinute, iso } from '../../../shared/utils/service-time.js';
import { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { change, read, type Actor } from './registry.js';
import { invalid, text, RegistryError } from './validation.js';

type Tx = Prisma.TransactionClient;
type Input = Record<string, unknown>;
export const NO_ORGANISATION = '__NONE__';

function ids(value: unknown): string[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) invalid('Invalid condition list');
  return [...new Set(value.map((v) => String(v).trim()).filter(Boolean))];
}

function optionalMinutes(value: unknown, label: string): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 525600) invalid(`Invalid ${label}`);
  return n;
}

export type SlaMatchContext = {
  requestTypeId: string;
  priorityKey: string | null;
  organizationPortalId: string | null;
};

export function ruleMatches(
  rule: {
    requestTypeIds: unknown;
    priorityKeys: unknown;
    organizationPortalIds: unknown;
  },
  ctx: SlaMatchContext,
): boolean {
  const types = Array.isArray(rule.requestTypeIds) ? (rule.requestTypeIds as string[]) : [];
  const priorities = Array.isArray(rule.priorityKeys) ? (rule.priorityKeys as string[]) : [];
  const orgs = Array.isArray(rule.organizationPortalIds) ? (rule.organizationPortalIds as string[]) : [];
  if (types.length && !types.includes(ctx.requestTypeId)) return false;
  if (priorities.length) {
    if (!ctx.priorityKey || !priorities.includes(ctx.priorityKey)) return false;
  }
  if (orgs.length) {
    const orgKey = ctx.organizationPortalId || NO_ORGANISATION;
    if (!orgs.includes(orgKey)) return false;
  }
  return true;
}

export async function calendar(tx:Tx):Promise<Calendar>{
  const [row,settings]=await Promise.all([tx.workingCalendar.findUnique({where:{instanceKey:'INSTANCE'},include:{holidays:true}}),tx.instanceSettings.findUnique({where:{id:'INSTANCE'}})]);
  if(!row || !settings)invalid('Configure the instance working calendar first');
  const days=row.workingDays;
  if(!Array.isArray(days) || !days.length || days.some(v=>!Number.isInteger(v)||Number(v)<0||Number(v)>6) || toMinute(row.workEndTime)<=toMinute(row.workStartTime))invalid('Invalid working calendar');
  formatter(settings.defaultTimezone);
  return {zone:settings.defaultTimezone,days:days as number[],start:row.workStartTime,end:row.workEndTime,holidays:row.holidays.map(h=>({start:iso(h.startDate),end:iso(h.endDate || h.startDate),annual:h.repeatYearly}))};
}

async function choices(tx: Tx, workspaceId: string, portalId: string) {
  const [types, orgs, scheme] = await Promise.all([
    tx.portalRequestType.findMany({ where: { portalId, enabled: true }, orderBy: { displayOrder: 'asc' },
      select: {id:true,displayName:true,icon:true,color:true} }),
    tx.organizationPortal.findMany({where: {portalId, enabled:true, organization:selectedOrganisation(workspaceId)},
      orderBy:{brandName:'asc'}, select:{id:true,brandName:true,organization:{select:{name:true}}}}),
    getWorkspacePrioritySchemeView(workspaceId),
  ]);
  return {
    requestTypeIds: types.map(t=>({id:t.id,label:t.displayName,icon:t.icon,color:t.color})),
    priorityKeys: scheme.options.map(o=>({id:o.key,label:o.name,color:o.color})),
    organizationPortalIds: [{id:NO_ORGANISATION,label:'No organisation',icon:'Building2'},
      ...orgs.map(o=>({id:o.id,label:o.brandName || o.organization.name,icon:'Building2'}))],
  };
}

type Conditions = Record<'priorityKeys'|'requestTypeIds'|'organizationPortalIds', string[]>;
const conditionKeys = ['priorityKeys','requestTypeIds','organizationPortalIds'] as const;
function verifyChoices(row:Conditions, options:Awaited<ReturnType<typeof choices>>) {
  for (const key of conditionKeys) {
    if (row[key].some(id=>!options[key].some(opt=>opt.id===id))) invalid('Choose options available in this service desk');
  }
}

// Before the first edit, project the desk's existing policy defaults and priority overrides.
// A saved rule set is authoritative, including when every rule is disabled.
async function deskRules(tx:Tx, portalId:string) {
  const rows = await tx.portalSlaRule.findMany({
    where:{portalId}, orderBy:[{order:'asc'},{createdAt:'asc'}],
  });
  if (rows.length) {
    const seen = new Set<string>();
    return rows.filter(r=>{
      if (conditionKeys.some(k=>ids(r[k]).length)) return true;
      const key = JSON.stringify([r.responseMinutes,r.resolutionMinutes,r.business,r.enabled]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  const policies = await tx.portalSlaPolicy.findMany({where:{portalId,active:true}});
  const priorities = new Set(policies.flatMap(p=>Object.keys(p.targets as object || {})));
  return [...priorities, ''].flatMap(key=>{
    const groups = new Map<boolean,{responseMinutes:number|null; resolutionMinutes:number|null}>();
    for(const p of policies) {
      const minutes = key ? Number((p.targets as Record<string,number>)?.[key]) : p.minutes;
      if (!minutes) continue;
      const targets=groups.get(p.business) || {responseMinutes:null,resolutionMinutes:null};
      if (p.goal==='FIRST_RESPONSE') targets.responseMinutes=minutes;
      if (p.goal==='RESOLUTION') targets.resolutionMinutes=minutes;
      groups.set(p.business,targets);
    }
    return Array.from(groups,([business,targets])=>({
      id:'',name:key ? 'Priority '+key : 'Desk default', business, enabled:true, revision:1,
      requestTypeIds:[],priorityKeys:key?[key]:[],organizationPortalIds:[],...targets,
    }));
  });
}

export async function matchSlaTargets(tx: Tx, portalId: string, ctx: SlaMatchContext) {
  return selectTargets(await deskRules(tx,portalId),ctx);
}

type TargetRule = Parameters<typeof ruleMatches>[0] & {
  id:string; name:string; enabled:boolean; revision:number; business:boolean;
  responseMinutes:number|null; resolutionMinutes:number|null;
};
export function selectTargets(rules:TargetRule[],ctx:SlaMatchContext) {
  const out: {
    response?: { minutes: number; business: boolean; ruleId: string; ruleName: string; revision: number };
    resolution?: { minutes: number; business: boolean; ruleId: string; ruleName: string; revision: number };
  } = {};
  for (const rule of rules) {
    if (!rule.enabled || !ruleMatches(rule, ctx)) continue;
    if (!out.response && rule.responseMinutes != null) {
      out.response = {
        minutes: rule.responseMinutes,
        business: rule.business,
        ruleId: rule.id,
        ruleName: rule.name,
        revision: rule.revision,
      };
    }
    if (!out.resolution && rule.resolutionMinutes != null) {
      out.resolution = {
        minutes: rule.resolutionMinutes,
        business: rule.business,
        ruleId: rule.id,
        ruleName: rule.name,
        revision: rule.revision,
      };
    }
    if (out.response && out.resolution) break;
  }
  return out;
}

async function requireDesk(wid: string, pid: string) {
  const portal = await prisma.workspacePortal.findFirst({
    where: { id: pid, workspaceId: wid, type: 'SERVICE_DESK', archivedAt: null },
    select: { id: true, revision: true },
  });
  if (!portal) throw new RegistryError(404, 'Service desk not found');
  return portal;
}

export async function listSlaRules(wid: string, pid: string, actor: Actor) {
  const portal = await read(wid, pid, actor);
  if (portal.type !== 'SERVICE_DESK') throw new RegistryError(404, 'Service desk not found');
  await requireDesk(wid, pid);
  const [rules,options] = await Promise.all([deskRules(prisma,pid),choices(prisma,wid,pid)]);
  const schedule = await calendar(prisma).catch(error=>{
    if (error instanceof RegistryError || error instanceof RangeError) return null;
    throw error;
  });
  return {rules,options,workingHours:schedule && {
    days:schedule.days, start:schedule.start, end:schedule.end, zone:schedule.zone,
  }};
}

export function saveSlaRules(wid: string, pid: string, actor: Actor, match: string | undefined, body: Input) {
  return change(wid, pid, actor, match, 'PORTAL_SLA_RULE', async (tx, p) => {
    if (p.type !== 'SERVICE_DESK') invalid('Choose a service desk');
    const rows = body.rules;
    if (!Array.isArray(rows)) invalid('Provide rules');
    const normalized = rows.map((raw, index) => {
      if (!raw || typeof raw !== 'object') invalid('Invalid rule');
      const row = raw as Input;
      const name = text(row.name, 'rule name');
      const responseMinutes = optionalMinutes(row.responseMinutes, 'response target');
      const resolutionMinutes = optionalMinutes(row.resolutionMinutes, 'resolution target');
      if (responseMinutes == null && resolutionMinutes == null) invalid(`Rule "${name}" needs a target`);
      return {
        id: typeof row.id === 'string' && row.id ? row.id : undefined,
        order: (index + 1) * 10,
        name,
        enabled: row.enabled !== false,
        requestTypeIds: ids(row.requestTypeIds),
        priorityKeys: ids(row.priorityKeys),
        organizationPortalIds: ids(row.organizationPortalIds),
        responseMinutes,
        resolutionMinutes,
        business: row.business === true,
      };
    });
    const keepIds = normalized.map((r) => r.id).filter(Boolean) as string[];
    if (!normalized.length || new Set(keepIds).size !== keepIds.length) invalid('Provide distinct rules');
    const options = await choices(tx,wid,pid);
    let fallback = false;
    for (const row of normalized) {
      verifyChoices(row, options);
      if (fallback) invalid('Keep one desk default at the end');
      fallback = !conditionKeys.some(k=>row[k].length);
    }
    if (!fallback) invalid('Keep a desk default as the last rule');
    if (normalized.some(r=>r.business && r.enabled)) await calendar(tx);
    await tx.portalSlaRule.deleteMany({
      where: { portalId: pid, ...(keepIds.length ? { id: { notIn: keepIds } } : {}) },
    });
    for (const row of normalized) {
      const data = {
        order: row.order,
        name: row.name,
        enabled: row.enabled,
        requestTypeIds: row.requestTypeIds,
        priorityKeys: row.priorityKeys,
        organizationPortalIds: row.organizationPortalIds,
        responseMinutes: row.responseMinutes,
        resolutionMinutes: row.resolutionMinutes,
        business: row.business,
      };
      if (row.id) {
        const existing = await tx.portalSlaRule.findFirst({ where: { id: row.id, portalId: pid } });
        if (!existing) invalid('Unknown rule');
        await tx.portalSlaRule.update({
          where: { id: row.id },
          data: { ...data, revision: { increment: 1 } },
        });
      } else {
        await tx.portalSlaRule.create({ data: { portalId: pid, ...data } });
      }
    }
    return {};
  });
}

export async function testSlaRules(wid: string, pid: string, actor: Actor, body: Input) {
  const portal = await read(wid, pid, actor);
  if (portal.type !== 'SERVICE_DESK') throw new RegistryError(404, 'Service desk not found');
  await requireDesk(wid, pid);
  const orgRaw = body.organizationPortalId;
  const ctx: SlaMatchContext = {
    requestTypeId: text(body.requestTypeId, 'request type'),
    priorityKey: typeof body.priorityKey === 'string' && body.priorityKey ? body.priorityKey : null,
    organizationPortalId:
      orgRaw === NO_ORGANISATION || orgRaw === '' || orgRaw == null
        ? null
        : text(orgRaw, 'organisation'),
  };
  verifyChoices({requestTypeIds:[ctx.requestTypeId], priorityKeys:ctx.priorityKey?[ctx.priorityKey]:[],
    organizationPortalIds:ctx.organizationPortalId?[ctx.organizationPortalId]:[]}, await choices(prisma,wid,pid));
  return { matched: await matchSlaTargets(prisma, pid, ctx) };
}
