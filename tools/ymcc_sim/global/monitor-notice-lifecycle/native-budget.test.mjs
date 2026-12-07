import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {deadlineKey,stageBudget} from './native-budget.mjs';
import {getMonitorNoticeNativeLeaseAdapter} from './native-adapter.mjs';

test('all native stages retain their caps and share the shrinking deadline',()=>{
 const adapter=getMonitorNoticeNativeLeaseAdapter();
 assert.equal(adapter.inheritExecutionDeadline,true);
 assert.equal(adapter.timeoutMs,600000);
 assert(adapter.evidenceInputs.some(file=>file.endsWith('/native-budget.mjs')));
 for(const cap of [180000,10000,120000,15000]){
  assert.equal(stageBudget(cap,'200000',1000),cap);
  assert.equal(stageBudget(cap,'1100',1000),100);
  assert.equal(stageBudget(cap,'1100',1099),1);
 }
 assert.throws(()=>stageBudget(15000,'1100',1100),/NOTICE_NATIVE_DEADLINE_EXHAUSTED/);
});

test('invalid inherited deadlines fail closed',()=>{
 for(const value of ['', '0', '1e6', '9007199254740992']){
  assert.throws(()=>stageBudget(15000,value,1000),/NOTICE_NATIVE_DEADLINE_INVALID/);
 }
});

test('expired standalone admission creates no workspace',()=>{
 const out=path.join(import.meta.dirname,`expired-${randomUUID()}`);
 const child=spawnSync(process.execPath,[path.join(import.meta.dirname,'native-lease-selftest.mjs'),'--out',out],{
  env:{...process.env,[deadlineKey]:'1'},encoding:'utf8',timeout:3000,windowsHide:true,
 });
 assert.ifError(child.error);
 assert.equal(child.status,1);
 assert.match(child.stderr,/NOTICE_NATIVE_DEADLINE_EXHAUSTED/);
 assert.equal(fs.existsSync(out),false);
});
