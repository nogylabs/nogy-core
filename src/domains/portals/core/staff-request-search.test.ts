import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compareRank,guardSize,rankTime,readCursor,todayBounds} from './staff-request-search.js';
test('latest cycle per policy, earliest eligible future deadline and stable rank before paging',()=>{
  const now=new Date(100);
  const c={policyId:'a',goal:'FIRST_RESPONSE',dueAt:new Date(120),endedAt:null,breachedAt:null,state:'RUNNING'};
  const rows=[{...c,state:'PAUSED'},c,{...c,policyId:'b',dueAt:new Date(180)},{...c,policyId:'c',dueAt:new Date(155)}];
  assert.equal(rankTime(rows,c.goal,'UPCOMING',now,now),155);
  assert.equal(rankTime(rows,c.goal,'UPCOMING',now,now,now,new Date(155)),null);
  assert.equal(rankTime(rows,c.goal,'PAUSED',now,now),-100);
  assert.equal(rankTime([],c.goal,'MISSING',now,now),-100);
  const all=Array.from({length:5000},(_,i)=>({time:5000-i,workspaceId:'w',publicRef:String(i)}));
  guardSize(all.length);
  assert.equal(all.sort(compareRank)[0].time,1);
  assert.throws(()=>guardSize(5001),/Narrow/);
  assert.throws(()=>readCursor(Buffer.from('{"hash":"old"}').toString('base64url'),'new'),/cursor/);
});
test('local today uses actual DST boundaries and falls back to UTC',()=>{
  const now=new Date('2026-03-29T12:00Z');
  const day=todayBounds(now,'Europe/London');
  assert.equal(+day.to- +day.from,23*3600000);
  assert.equal(todayBounds(now,'Bad/Zone').timeZone,'UTC');
});

import prisma from '../../../platform/persistence/prisma.js';
import {searchStaffRequests} from './staff-request-search.js';
import {appendMessage} from './support.js';

test('full search filters denied desks, ranks past batch boundaries and rechecks continued access',async t=>{
  const desks=['a','b','denied'].map(workspaceId=>({workspaceId,id:'p'+workspaceId,workspace:{slug:workspaceId}}));
  const allowed=new Set(['a','b']);
  const now=Date.now();
  const rows=Array.from({length:506},(_,i)=>{
    const workspaceId=i===505?'denied':i>=500?'b':'a';
    return {publicRef:String(i).padStart(4,'0'),updatedAt:new Date(now-i),requestType:{portalId:'p'+workspaceId},
      activity:{workspaceId,workspace:{slug:workspaceId},currentStatus:{name:'Open'},key:'A-'+i},
      clocks:[{policyId:'p',goal:'FIRST_RESPONSE',dueAt:new Date(now+3600000-i*1000),state:'RUNNING',snapshot:{minutes:60}}]};
  });
  // Only the database reads are stubbed. Exercise the production role, scope, cursor and ranking logic.
  function stub(model:any,method:string,fn:(query:any)=>unknown){
    const original=model[method];
    model[method]=fn;
    t.after(()=>{model[method]=original});
  }
  stub(prisma.workspacePortal,'findMany',()=>desks);
  stub(prisma.user,'findUnique',()=>({isAccountEnabled:true,lifecycleStatus:'ACTIVE',globalRole:'USER'}));
  stub(prisma.workspace,'findUnique',({where})=>({ownerUserId:allowed.has(where.id)?'staff':'someone',visibility:'PRIVATE',lifecycleStatus:'ACTIVE'}));
  stub(prisma.workspaceMembership,'findUnique',()=>null);
  stub(prisma.permission,'findUnique',()=>({id:'view'}));
  stub(prisma.workspaceRolePermission,'findUnique',()=>({enabled:true}));
  stub(prisma.instanceSettings,'findUnique',()=>null);
  stub(prisma.serviceRequest,'findMany',({where,take})=>{
    const scope=where.AND[0].AND[0].OR.map((d:any)=>d.requestType.portalId);
    assert(!scope.includes('pdenied'));
    return rows.filter(r=>scope.includes(r.requestType.portalId)&&
      (!where.publicRef?.gt||r.publicRef>where.publicRef.gt)&&
      (!where.publicRef?.in||where.publicRef.in.includes(r.publicRef))).slice(0,take);
  });
  const first=await searchStaffRequests('staff',{});
  assert.deepEqual(first.requests.map(r=>r.publicRef),['0504','0503','0502','0501','0500']);
  allowed.delete('b');
  const next=await searchStaffRequests('staff',{cursor:first.next});
  assert.equal(next.requests[0].workspaceId,'a');
  assert.equal(next.requests[0].publicRef,'0499');
});

test('internal replay writes a single private note without customer delivery or clock updates',async()=>{
  let saved:any=null;
  const notes:unknown[]=[];
  const tx:any={
    portalMessage:{findUnique:async()=>saved,create:async({data}:any)=>(saved=data)},
    serviceRequest:{findUniqueOrThrow:async()=>({activityId:'a'})},
    activityComment:{create:async({data}:any)=>notes.push(data.body)}
  };
  const send=(audience:string,body='private')=>appendMessage(tx,'r','AGENT','u',audience,'stable-client-key',body);
  await send('INTERNAL');
  await send('INTERNAL');
  await assert.rejects(send('PUBLIC'),/different content/);
  await assert.rejects(send('INTERNAL','other'),/different content/);
  assert.deepEqual(notes,['private']);
  assert.notEqual(saved.body,'private');
});
