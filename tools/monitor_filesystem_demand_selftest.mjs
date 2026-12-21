import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';
import {runSmallMonitor} from './fixtures/monitor_small_native.mjs';
import {resolveHwinfoBaseline} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd().replaceAll('\\','/');
const source=fs.readFileSync('native/main.cpp','utf8');
const start=source.indexOf('static void nativeMonitorLoop() {'),end=source.indexOf('static bool nativeMonitorSetMode(',start);
assert(start>=0&&end>start);
const worker=source.slice(start,end);
const after=worker.match(/if \(!top \|\| !fileSystemDemand\) fileSystemReader\.reset\(\);/g);
const sample=worker.match(/fileSystemDemand \? fileSystemReader\.sample\(GetTickCount64\(\),static_cast<long long>\(nowEpochMs\)\) : ymcc::monitorfs::Rates\{\}/g);
assert.equal(after?.length,1,'missing demand release');
assert.equal(sample?.length,1,'missing demand sample gate');
assert.equal(worker.split('fileSystemReader.sample(').length,2);
assert(worker.indexOf(after[0])<worker.indexOf(sample[0]));
const before=fs.readFileSync(resolveHwinfoBaseline('tools/fixtures/monitor_filesystem_demand_before_20261017.inc',
 '6ca5660d1b56e749bf7cba071bd40c8ace3b4559a2236a26d938a3b3772b7b2c'),'utf8');
const cpp=fs.readFileSync('tools/monitor_filesystem_demand_selftest.cpp','utf8').replaceAll('__ROOT__',root)
 .replace('__BEFORE__',before+'\n').replace('__AFTER__',after[0]).replace('__SAMPLE__',sample[0]);
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const reader=sha(fs.readFileSync('native/monitor_filesystem_rates.h'));
const result=runSmallMonitor({source:cpp,flags:['/O2','/W4'],output:process.env.YMCC_FS_DEMAND_OUT,
 verify(r){
  assert.equal(r.realCounterOrHardwareCalls,false);
  assert.equal(r.opens,r.closes);
  assert.equal(r.passed,r.checks.length);
  assert.equal(sha(fs.readFileSync('native/monitor_filesystem_rates.h')),reader);
  r.sourceSha256={worker:sha(worker),reader};
 }});
console.log(JSON.stringify(result));
