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
