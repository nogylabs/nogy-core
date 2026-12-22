import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serviceDeadline,elapsedSeconds } from './service-clock.js';
const london={zone:'Europe/London',start:'09:00',end:'17:00',days:[1,2,3,4,5],holidays:[]};
test('working targets skip weekends, include annual holidays and preserve remaining seconds across pause',()=>{
  const friday=new Date('2026-12-11T16:30:00Z');
  assert.equal(serviceDeadline(friday,3600,london).toISOString(),'2026-12-14T09:30:00.000Z');
  assert.equal(serviceDeadline(friday,3600,{...london,holidays:[{start:'2020-12-14',end:'2020-12-14',annual:true}]}).toISOString(),'2026-12-15T09:30:00.000Z');
  const spent=elapsedSeconds(friday,new Date('2026-12-11T16:45:00Z'),london);
  assert.equal(serviceDeadline(new Date('2026-12-14T09:15:00Z'),3600-spent,london).toISOString(),'2026-12-14T10:00:00.000Z');
});
test('autumn repeated hour and spring gap use actual elapsed seconds',()=>{
  const sunday={...london,days:[0],start:'00:00',end:'04:00'};
  assert.equal(elapsedSeconds(new Date('2026-10-24T23:00:00Z'),new Date('2026-10-25T04:00:00Z'),sunday),18000);
  assert.equal(elapsedSeconds(new Date('2026-03-29T00:00:00Z'),new Date('2026-03-29T03:00:00Z'),sunday),10800);
});

import { clockProjection } from '../../../shared/utils/service-time.js';
import { selectTargets, NO_ORGANISATION } from './sla-rules.js';

test('active clocks use elapsed time at read, paused and final clocks stay frozen',()=>{
  const startedAt=new Date('2026-12-21T18:32:26Z');
  const project=clockProjection(new Date('2026-12-21T22:53:26Z'));
  const cycle={state:'RUNNING',startedAt,runningFrom:startedAt,endedAt:null,breachedAt:null,dueAt:null,
    remainingSeconds:86400,snapshot:{minutes:1440,calendar:null}};
  assert.equal(project(cycle).remainingSeconds,19*3600+39*60);
  assert.equal(project({...cycle,remainingSeconds:14400}).remainingSeconds,-21*60);
  assert.equal(project({...cycle,state:'PAUSED',remainingSeconds:555}).remainingSeconds,555);
  assert.equal(project({...cycle,state:'BREACHED',remainingSeconds:-99,endedAt:startedAt}).remainingSeconds,-99);
});
test('Friday clocks project the same working time through Sunday and resume Monday',()=>{
  const start=new Date('2026-12-11T16:30:00Z');
  const cycle={state:'RUNNING',startedAt:start,runningFrom:start,endedAt:null,breachedAt:null,dueAt:null,
    remainingSeconds:7200,snapshot:{minutes:120,calendar:london}};
  const sunday=clockProjection(new Date('2026-12-13T11:00:00Z'))(cycle);
  assert.equal(sunday.remainingSeconds,5400);
  assert.equal(sunday.windows?.[0][0],Date.parse('2026-12-14T09:00:00Z'));
  assert.equal(clockProjection(new Date('2026-12-14T09:15:00Z'))(cycle).remainingSeconds,4500);
});
test('first enabled match per field, scoped conditions and disabled fallback',()=>{
  const desk={id:'1',revision:1,name:'Desk',requestTypeIds:[] as string[],priorityKeys:[] as string[],
    organizationPortalIds:[] as string[],enabled:true,responseMinutes:240,resolutionMinutes:1440,business:false};
  const rule={...desk,id:'2',name:'Urgent',priorityKeys:['high','critical'],requestTypeIds:['incident','problem'],
    organizationPortalIds:['a',NO_ORGANISATION],responseMinutes:null,resolutionMinutes:30,business:true};
  const ctx={requestTypeId:'problem',priorityKey:'high',organizationPortalId:null};
  const result=selectTargets([rule,desk],ctx);
  assert.equal(result.response?.minutes,240);
  assert.equal(result.resolution?.minutes,30);
  assert.equal(result.resolution?.business,true);
  assert.equal(selectTargets([desk,rule],ctx).resolution?.minutes,1440);
  assert.deepEqual(selectTargets([rule,{...desk,enabled:false}],{...ctx,priorityKey:null}),{});
  assert.deepEqual(selectTargets([rule],{...ctx,organizationPortalId:'b'}),{});
  assert.deepEqual(selectTargets([rule],{...ctx,requestTypeId:'access'}),{});
});

import {compareTargets,proposeRuleChange} from './sla-rules.js';
test('preview preserves order, reports earlier winners and keeps controls unchanged',()=>{
  const base={id:'default',name:'Fallback',business:false,revision:2,enabled:true,responseMinutes:40,
    resolutionMinutes:120,requestTypeIds:[],priorityKeys:[] as string[],organizationPortalIds:[]};
  const first={...base,id:'first',name:'Priority',priorityKeys:['high'],responseMinutes:5,resolutionMinutes:null};
  const current=[first,base];
  const create={operation:'create',requestTypeIds:['t'],name:'Type',responseMinutes:10,resolutionMinutes:70};
  const {draft,index}=proposeRuleChange(current,create);
  assert.deepEqual(draft.map(r=>r.id),['first',undefined,'default']);
  const candidate=[first,{...base,...create,id:'new'},base];
  const sample={requestTypeId:'t',priorityKey:'high',organizationPortalId:null};
  const result=compareTargets(current,candidate,index,sample);
  assert.deepEqual(result.shadowedBy,{response:'Priority'});
  assert.equal(result.after.resolution?.minutes,70);
  assert.equal(result.before.resolution?.minutes,120);
  const control=compareTargets(current,candidate,index,{...sample,requestTypeId:'other'});
  assert.deepEqual(control.before,control.after);
  for(const operation of ['enable','disable'])assert.equal(proposeRuleChange(current,{operation,ruleId:'first'}).draft[0].enabled,operation==='enable');
  assert.equal(proposeRuleChange(current,{operation:'edit',ruleId:'first',responseMinutes:7}).draft[0].responseMinutes,7);
  assert.equal(first.responseMinutes,5);
  for(const input of [{operation:'delete'}, {...create,order:1},{...create,requestTypeIds:[]},{operation:'edit',ruleId:'',name:'x'}])
    assert.throws(()=>proposeRuleChange(current,input));
});
