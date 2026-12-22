import { getWorkspacePrioritySchemeView } from '../../priorities/priority-scheme.service.js';
import { selectedOrganisation } from './organisation-scope.js';
import { type Calendar, formatter, toMinute, iso } from '../../../shared/utils/service-time.js';
import { Prisma } from '@prisma/client';
import prisma from '../../../platform/persistence/prisma.js';
import { change, read, type Actor } from './registry.js';
import { body as checkedBody, invalid, text, RegistryError } from './validation.js';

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

async function validateRules(tx:Tx,wid:string,pid:string,rows:unknown){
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
    return {normalized,keepIds,options};
}

export function saveSlaRules(wid: string, pid: string, actor: Actor, match: string | undefined, body: Input) {
  return change(wid, pid, actor, match, 'PORTAL_SLA_RULE', async (tx, p) => {
    if (p.type !== 'SERVICE_DESK') invalid('Choose a service desk');
    const {normalized,keepIds}=await validateRules(tx,wid,pid,body.rules);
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

const editable=['name',...conditionKeys,'responseMinutes','resolutionMinutes','business'];
export function proposeRuleChange(current:TargetRule[],input:Input){
  const operation=input.operation;
  if(!['create','edit','enable','disable'].includes(String(operation)))invalid('Unsupported SLA operation');
  const changes=operation==='create'||operation==='edit';
  checkedBody(input,['action','operation','cases',...(operation==='create'?[]:['ruleId']),...(changes?editable:[])]);
  const patch=Object.fromEntries(editable.filter(k=>k in input).map(k=>[k,input[k]]));
  if(changes&&!Object.keys(patch).length)invalid('Specify a rule change');
  if('business' in patch&&typeof patch.business!=='boolean')invalid('Invalid business hours flag');
  for(const k of conditionKeys)if(k in patch&&!Array.isArray(patch[k]))invalid('Invalid condition list');
  const draft:Input[]=current.map(r=>({...r}));
  if(!draft.length||conditionKeys.some(k=>ids(draft[draft.length-1][k]).length))invalid('Configure a desk default first');
  let index=draft.length-1;
  if(operation==='create'){
    if(!conditionKeys.some(k=>ids(patch[k]).length))invalid('New rules require a condition');
    draft.splice(index,0,{...patch,enabled:true});
  }else{
    const id=text(input.ruleId,'rule ID');
    index=current.findIndex(r=>r.id===id);
    if(index<0)invalid('Choose a saved rule with a stable ID');
    draft[index]={...draft[index],...(operation==='edit'?patch:{enabled:operation==='enable'})};
  }
  return {draft,index};
}

export function compareTargets(current:TargetRule[],candidate:TargetRule[],index:number,ctx:SlaMatchContext){
  const before=selectTargets(current,ctx),after=selectTargets(candidate,ctx);
  const rule=candidate[index];
  const shadowedBy:Record<string,string>={};
  for(const goal of ['response','resolution'] as const){
    const winner=after[goal];
    if(rule.enabled&&ruleMatches(rule,ctx)&&rule[goal==='response'?'responseMinutes':'resolutionMinutes']!=null&&winner&&
      candidate.slice(0,index).some(r=>r.id===winner.ruleId))shadowedBy[goal]=winner.ruleName;
  }
  const both=(x:typeof before)=>({response:x.response??null,resolution:x.resolution??null});
  return {inputs:ctx,before:both(before),after:both(after),shadowedBy};
}

export async function previewSlaRuleChange(wid:string,pid:string,actor:Actor,input:Input){
  await read(wid,pid,actor);
  const {revision}=await requireDesk(wid,pid);
  if(!Array.isArray(input.cases)||input.cases.length<1||input.cases.length>10)invalid('Supply 1–10 sample cases');
  const current=await deskRules(prisma,pid);
  const {draft,index}=proposeRuleChange(current,input);
  const {normalized:rules,options}=await validateRules(prisma,wid,pid,draft);
  const candidate=rules.map((r,i)=>({...r,id:r.id||'proposed-'+i,revision:(Number(draft[i].revision)||0)+1}));
  const cases=input.cases.map(raw=>{
    const sample=checkedBody(raw,['requestTypeId','priorityKey','organizationPortalId']);
    const ctx={
      requestTypeId:text(sample.requestTypeId,'request type'),
      priorityKey:sample.priorityKey==null?null:text(sample.priorityKey,'priority'),
      organizationPortalId:sample.organizationPortalId==null||sample.organizationPortalId===NO_ORGANISATION?null:text(sample.organizationPortalId,'organisation')
    };
    verifyChoices({requestTypeIds:[ctx.requestTypeId],priorityKeys:ctx.priorityKey?[ctx.priorityKey]:[],
      organizationPortalIds:ctx.organizationPortalId?[ctx.organizationPortalId]:[]},options);
    return compareTargets(current,candidate,index,ctx);
  });
  return {baseRevision:revision,change:{operation:input.operation,index,previous:input.operation==='create'?null:current[index],proposed:rules[index]},rules,cases};
}
