import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {simulationCorePath} from '../release-host-environment.mjs';
import {parentRunEvidenceInputs} from './current-parent-global.mjs';
import {cancellationDeadline} from './typed-async-parent.mjs';

const entry=fileURLToPath(new URL('./current-parent-global.mjs',import.meta.url));
const evidence=simulationCorePath('Evidence');
const output=path.join(evidence,'DeckyParentDiagnostic','argv-control-never-created');
const planOutput=path.join(evidence,'DeckyParentGlobal-20261023','argv-control-never-created');
const frozenMarker=simulationCorePath('.ymcc-local-check-core.json');
const stage='current.typed-async-cancellation-regression';
test('cancellation deadline uses the earlier inherited and local boundaries',()=>{
 assert.equal(cancellationDeadline(1000),136000);
 assert.equal(cancellationDeadline(1000,'1250'),1250);
 assert.equal(cancellationDeadline(1000,'200000'),136000);
 assert.throws(()=>cancellationDeadline(1000,'bad'),/INVALID_CANCELLATION_DEADLINE/);
});
test('cancellation diagnostic omits only the unused Loader inputs',()=>{
 const retained=['decky-plugin/vendor/decky-loader.lock.json','native/decky_sidebar_async_http.h'];
 const evidenceInputs=Object.freeze([retained[0],'PowerControl/decky/PluginLoader_noconsole.exe',retained[1],'PowerControl/decky/LICENSE.decky-loader']);
 const declaration={evidenceInputs};
 assert.deepEqual(parentRunEvidenceInputs(declaration,stage),retained);
 assert.equal(parentRunEvidenceInputs(declaration),evidenceInputs);
 assert.throws(()=>parentRunEvidenceInputs(declaration,'other'),/UNKNOWN_PARENT_DIAGNOSTIC_STAGE/);
});
const run=['--mode','run','--evidence-dir',output];
const plan=['--mode','plan','--evidence-dir',planOutput];
const baseline=['--baseline-result',path.join(output,'result.json'),'--baseline-process',path.join(output,'process.json'),'--baseline-process-sha256','a'.repeat(64)];
const preload='data:text/javascript,'+encodeURIComponent(`
 import fs from 'node:fs';
 import {syncBuiltinESMExports} from 'node:module';
 const exists=fs.existsSync;
 fs.existsSync=function(file,...args){
  if(file===${JSON.stringify(output)})throw Error('RUN_OUTPUT_BOUNDARY');
  if(file===${JSON.stringify(planOutput)})throw Error('PLAN_OUTPUT_BOUNDARY');
  if(file===${JSON.stringify(frozenMarker)})throw Error('FROZEN_CORE_BOUNDARY');
  return exists.call(this,file,...args);
 };
 fs.mkdirSync=()=>{throw Error('UNEXPECTED_MKDIR_BOUNDARY');};
 syncBuiltinESMExports();
`);

function check(args, reason){
 const result=spawnSync(process.execPath,['--import',preload,entry,...args],{encoding:'utf8',windowsHide:true,timeout:5000,maxBuffer:256*1024});
 assert.equal(result.error,undefined);
 assert.equal(result.status,1,result.stderr);
 const message=result.stderr.match(/^(?:Error|AssertionError(?: \[ERR_ASSERTION\])?): ([^\r\n]+)$/m)?.[1];
 assert(message,result.stderr);
 assert.match(message,reason);
 assert.doesNotMatch(message,/UNEXPECTED_MKDIR_BOUNDARY/);
 if(!reason.source.endsWith('BOUNDARY'))assert.doesNotMatch(message,/RUN_OUTPUT_BOUNDARY|PLAN_OUTPUT_BOUNDARY|FROZEN_CORE_BOUNDARY/);
}

for(const [title,args,reason] of [
 ['misspelled parent stage cannot trigger a full run',[...run,'--only-stgae',stage],/PARENT_ARGUMENT_UNKNOWN/],
 ['duplicate mode cannot select the first mode',[...run,'--mode','plan'],/PARENT_ARGUMENT_DUPLICATE/],
 ['duplicate output is rejected',[...run,'--evidence-dir',planOutput],/PARENT_ARGUMENT_DUPLICATE/],
 ['positional junk is rejected',[...run,'junk'],/PARENT_ARGUMENT_UNKNOWN/],
 ['a flag cannot supply a value',['--mode','run','--evidence-dir','--collect-after-failure'],/PARENT_ARGUMENT_VALUE_REQUIRED/],
 ['empty evidence is rejected',['--mode','run','--evidence-dir',''],/PARENT_ARGUMENT_VALUE_REQUIRED/],
 ['missing evidence is rejected',['--mode','run'],/PARENT_EVIDENCE_DIR_REQUIRED/],
 ['partial baseline cannot trigger original producers',[...run,...baseline.slice(0,2)],/BASELINE_REUSE_PROCESS_AND_SHA_REQUIRED/],
 ['orphan baseline process cannot be ignored',[...run,...baseline.slice(2)],/BASELINE_REUSE_PROCESS_AND_SHA_REQUIRED/],
 ['invalid baseline digest cannot trigger original producers',[...run,...baseline.slice(0,-1),'bogus'],/BASELINE_REUSE_PROCESS_AND_SHA_REQUIRED/],
 ['plan cannot ignore run options',[...plan,'--collect-after-failure'],/PARENT_PLAN_ARGUMENT_CONFLICT/],
 ['unknown directed stage is refused',[...run,'--only-stage','other'],/EXACT_PARENT_DIAGNOSTIC_STAGE_REQUIRED/],
 ['directed stage cannot collect the full run',[...run,'--only-stage',stage,'--collect-after-failure'],/PARENT_DIAGNOSTIC_CONFLICT/],
 ['directed stage cannot use baseline arguments',[...run,'--only-stage',stage,...baseline],/PARENT_DIAGNOSTIC_CONFLICT/],
 ['registered parent run reaches its original admission',run,/RUN_OUTPUT_BOUNDARY/],
 ['explicit collection retains the original run admission',[...run,'--collect-after-failure'],/RUN_OUTPUT_BOUNDARY/],
 ['explicit baseline tuple is accepted by argument admission',[...run,...baseline],/RUN_OUTPUT_BOUNDARY/],
 ['valid plan reaches its original admission',plan,/PLAN_OUTPUT_BOUNDARY/],
 ['exact directed stage still requires its frozen core',[...run,'--only-stage',stage],/FROZEN_CORE_BOUNDARY/],
])test(title,{timeout:7000},()=>check(args,reason));
