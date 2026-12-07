import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {runRecoverySharedPower} from './recovery_shared_power.mjs';

const repo=path.resolve(import.meta.dirname,'../..');

test('Decky recovery rejects an outside output before reading the case table',t=>{
 const out=path.resolve(repo,'../../../../unused-recovery-outside-workspace');
 const read=t.mock.method(fs,'readFileSync',()=>assert.fail('unexpected source read'));
 const mkdir=t.mock.method(fs,'mkdirSync',()=>assert.fail('unexpected directory creation'));
 assert.throws(()=>runRecoverySharedPower({repo,out}),/COMMITTED_DELIVERY_OUTPUT_OUTSIDE_WORKSPACE/);
 assert.equal(read.mock.callCount(),0);
 assert.equal(mkdir.mock.callCount(),0);
});

test('Decky recovery refuses existing output before reading fixture sources',t=>{
 const read=t.mock.method(fs,'readFileSync',()=>assert.fail('unexpected source read'));
 assert.throws(()=>runRecoverySharedPower({repo,out:repo,selectedCase:'missed-resume-pair'}),/RECOVERY_POWER_FRESH_OUTPUT_REQUIRED/);
 assert.equal(read.mock.callCount(),0);
});

test('Decky recovery refuses unknown selection after reading only the case table',t=>{
 const out=path.join(repo,'unused-recovery-admission-control');
 t.mock.method(fs,'existsSync',file=>{
  assert.equal(file,out);
  return false;
 });
 const read=t.mock.method(fs,'readFileSync',file=>{
  assert.equal(file,path.join(repo,'tools/fixtures/recovery_shared_power_cases.h'));
  return Buffer.from('cases.emplace_back("known-case"');
 });
 const mkdir=t.mock.method(fs,'mkdirSync',()=>assert.fail('unexpected directory creation'));
 assert.throws(()=>runRecoverySharedPower({repo,out,selectedCase:'unknown-case'}),/UNKNOWN_RECOVERY_SHARED_POWER_CASE/);
 assert.equal(read.mock.callCount(),1);
 assert.equal(mkdir.mock.callCount(),0);
});

test('Decky CLI refuses a projection case in recovery mode without creating output',()=>{
 const entry=path.join(repo,'tools/ymcc_sim/global/decky-update-recovery/run.mjs');
 const out=path.resolve(repo,'../../../Testing/YMCC/Workspace',`decky-invalid-${randomUUID()}`);
 const env={...process.env};
 delete env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS;
 const result=spawnSync(process.execPath,[entry,'--recovery-shared-power-only','--case','ready-startup-msi-pair','--evidence-dir',out],{
  cwd:repo,env,encoding:'utf8',timeout:5000,windowsHide:true,
 });
 assert.ifError(result.error);
 assert.equal(result.status,1);
 assert.match(result.stderr,/UNKNOWN_RECOVERY_SHARED_POWER_CASE/);
 assert.equal(fs.existsSync(out),false,'invalid selection must not create its output directory');
});
