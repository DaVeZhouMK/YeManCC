// Exact generated-input controls; no compiler, native test or parent execution.
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {fileURLToPath} from 'node:url';
import {originalCommittedReadyConsumer} from './owned-run.mjs';
import {createFixtureCaseScratch,displayOwnerDirectory} from '../../../boot_modes_fixture/harness.mjs';
const repo=fileURLToPath(new URL('../../../../',import.meta.url)),workspace='G:/YeManCC-Work/Testing/YMCC/Workspace';
const actual=process.env.YMCC_DECKY_COMMITTED_READY_CAPTURED_SOURCE,sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const main=`case WM_POWER_RESUME_COMMIT:
 if (phase != PowerLifecycle::Ready) return 0;
 // YMCC Decky: synthetic committed-ready control
 deckySidebarResumeAfterIntent(currentPowerGeneration(),"committed-ready");
 ipc_emit("power.resumed", notice);
 case WM_POWER_INPUT_RECOVER:
`;
const compiled='inline void productionCommittedReady(){\n// YMCC Decky: synthetic committed-ready control\n deckySidebarResumeAfterIntent(currentPowerGeneration(),"committed-ready");\n}\n';
function fixture(t,text=main){const scratch=createFixtureCaseScratch(workspace),source=scratch.root;t.after(()=>scratch.remove());fs.mkdirSync(path.join(source,'native'));fs.writeFileSync(path.join(source,'native/main.cpp'),text,{flag:'wx'});return source;}
function editCommit(change){const rows=[...main.matchAll(/case WM_POWER_RESUME_COMMIT:[\s\S]*?(?=\n\s*case WM_POWER_INPUT_RECOVER:)/g)];assert.equal(rows.length,1);const row=rows[0];return main.slice(0,row.index)+change(row[0])+main.slice(row.index+row[0].length);}
test('committed Ready verifies explicit original bytes and regenerates them only in scratch',{skip:actual===undefined?'NOT_RUN: set YMCC_DECKY_COMMITTED_READY_CAPTURED_SOURCE to the frozen legacy source':false},t=>{
 const source=displayOwnerDirectory(actual),native=displayOwnerDirectory(path.join(source,'native'));
 const mainPath=path.join(native,'main.cpp'),includePath=path.join(native,'decky_wake_committed_consumer.inc');
 for(const file of [mainPath,includePath])assert(fs.lstatSync(file).isFile()&&path.relative(file,fs.realpathSync.native(file))==='','Expected a regular captured file');
 const text=fs.readFileSync(mainPath,'utf8'),original=fs.readFileSync(includePath),before=sha(original);
 const verified=originalCommittedReadyConsumer(source);
 assert.equal(verified.sha256,before);assert.equal(verified.origin,'native/main.cpp');assert.equal(verified.bytePreserved,true);
 const copy=originalCommittedReadyConsumer(fixture(t,text),{write:true});
 assert.deepEqual(fs.readFileSync(copy.path),original);assert.equal(copy.originSha256,verified.originSha256);
 assert.equal(sha(fs.readFileSync(includePath)),before);
});
test('committed Ready generated private copy matches the synthetic expected bytes',t=>{const source=fixture(t),r=originalCommittedReadyConsumer(source,{write:true});assert.equal(fs.readFileSync(r.path,'utf8'),compiled);assert.equal(originalCommittedReadyConsumer(source).sha256,r.sha256);assert.equal(r.originSha256,sha(main));});
test('committed Ready missing event and duplicate event anchors are rejected',t=>{assert.throws(()=>originalCommittedReadyConsumer(fixture(t,main.replace('case WM_POWER_RESUME_COMMIT:','case CONTROL_MISSING_READY:')),{write:true}),/EVENT_UNIQUE/);const event=main.match(/case WM_POWER_RESUME_COMMIT:[\s\S]*?(?=\n\s*case WM_POWER_INPUT_RECOVER:)/)[0];assert.throws(()=>originalCommittedReadyConsumer(fixture(t,main+'\n'+event+'\n case WM_POWER_INPUT_RECOVER:'),{write:true}),/EVENT_UNIQUE/);});
test('committed Ready removed guard or missing and duplicate shared call are rejected',t=>{
 const call='deckySidebarResumeAfterIntent(currentPowerGeneration(),"committed-ready")';
 for(const [change,expected] of [[body=>body.replace('PowerLifecycle::Ready','PowerLifecycle::Suspended'),/GUARD_REQUIRED/],[body=>body.replace(call,'controlMissingReady()'),/CALL_UNIQUE/],[body=>body.replace(call,call+';'+call),/CALL_UNIQUE/]])assert.throws(()=>originalCommittedReadyConsumer(fixture(t,editCommit(change)),{write:true}),expected);
});
test('committed Ready changed compiled include cannot be admitted from filename alone',t=>{const source=fixture(t),r=originalCommittedReadyConsumer(source,{write:true});fs.appendFileSync(r.path,'\n// changed generated input\n');assert.throws(()=>originalCommittedReadyConsumer(source),/CONSUMER_BYTES/);});
test('current Ready probe source checks run before expensive original typed producer',()=>{const text=fs.readFileSync(path.join(repo,'tools/ymcc_sim/global/decky-persistent-lifecycle/current-parent-native.mjs'),'utf8'),guard=text.indexOf("'CURRENT_SHARED_READY_CONSUMER_REQUIRED'"),run=text.indexOf("run('original-typed'");assert(guard>=0&&run>guard);assert(text.includes('originalCommittedReadyConsumer(source,{write:true})'));assert(!text.includes("for(const fragment of ['PowerLifecycle::Ready','requestPreparationRefresh(currentPowerGeneration())'"));});
