import fs from'node:fs';import path from'node:path';import test,{after} from'node:test';import assert from'node:assert/strict';import{currentFixtureCaseIncludes,currentFixtureToolHeaders}from'./input_coordinator_current_compile_only.mjs';
const workspace=path.resolve(import.meta.dirname,'../../../../Testing/YMCC/Workspace');
const samePath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const prefix='ymcc-current-inc-input-',owned=new Map();
after(()=>{
 for(const [root,created] of owned){
  const current=fs.lstatSync(root,{bigint:true});
  assert.equal(path.dirname(path.resolve(root)),workspace);
  assert(path.basename(root).startsWith(prefix));
  assert(current.isDirectory()&&!current.isSymbolicLink()&&current.dev===created.dev&&current.ino===created.ino);
  assert(samePath(fs.realpathSync(root),root));
  fs.rmSync(root,{recursive:true,force:false});
 }
});
function fixture(lines,files={}){
 assert(!fs.lstatSync(workspace).isSymbolicLink()&&samePath(fs.realpathSync(workspace),workspace));
 const root=fs.mkdtempSync(path.join(workspace,prefix));
 owned.set(root,fs.lstatSync(root,{bigint:true}));
 const folder=path.join(root,'tools/fixtures/input_coordinator_lifecycle');
 fs.mkdirSync(folder,{recursive:true});fs.mkdirSync(path.join(root,'native'));
 fs.writeFileSync(path.join(folder,'fixture.cpp'),lines);
 for(const [name,text] of Object.entries(files))fs.writeFileSync(path.join(folder,name),text);
 return {root,folder};
}
const relative=name=>'tools/fixtures/input_coordinator_lifecycle/'+name;
test('current public Ready projection refuses missing or duplicate non-Input ports',async()=>{
 const {isolatePublicReadyConsumers,isolatePublicPcWakeFanout}=await import('./fixtures/input_coordinator_lifecycle/public_ready_ports.mjs');
 const {cppBlock}=await import('./ymcc_sim/global/decky-update-recovery/native-source-admission.mjs');
 const source=fs.readFileSync(path.resolve(import.meta.dirname,'../native/main.cpp'),'utf8');
 const isolated=isolatePublicPcWakeFanout(source);
 assert.equal(isolated.split('input-fixture-pc-wake-port:').length-1,4);
 for(const port of ['steamAppearanceResumeCommitted(generation);','ymcc::screenpads::ownerResumeReady(generation);',
  'msiVisibilityObserverWakeReady(generation);','inputHostQueueSubmitStatsJob("wake-recover");',
  'progress.rawOk=gamepadRegisterRawInput();','recovery.gamepad.rawOk=gamepadRegisterRawInput(true);',
  '(void)rogRecoverBindSerialized("resume",generation,&dispatched,admitted);','try{rogEnsureXboxFaceEnabled("resume");}',
  '[&]{ipc_emit("power.resumed", {']){
  assert.ok(!isolated.includes(port),port);
  for(const replacement of ['',port+port])assert.throws(()=>isolatePublicPcWakeFanout(source.replace(port,replacement)),
   {message:'INPUT_PUBLIC_PC_WAKE_PORT_CHANGED:'+port});
 }
 const recover='gamepadRecoverAfterResume(&recovery.gamepad,recovery.keep,currentInputRecovery);';
 assert.ok(source.includes(recover));
 assert.equal(isolated.split(recover).length,source.split(recover).length);
 for(const [from,to] of [['progress.rawOk=gamepadRegisterRawInput();','progress.rawOk=fixturePcRegisterRawInput(false);'],
  ['recovery.gamepad.rawOk=gamepadRegisterRawInput(true);','recovery.gamepad.rawOk=fixturePcRegisterRawInput(true);']]){
  assert.equal(isolated.split(to).length,2);
  assert.ok(!isolated.includes(from));
 }
 const anchor='static void projectSharedPowerLifecycle(HWND window) {';
 const start=source.indexOf(anchor);
 assert.ok(start>=0);
 assert.equal(source.lastIndexOf(anchor),start);
 const before=source.slice(start,cppBlock(source,start+anchor.length-1,'projectSharedPowerLifecycle').end);
 const result=isolatePublicReadyConsumers(before);
 assert.equal(result.edits.length,22);
 const redelivery='sleepPowerRedeliverCommitted(window);';
 const count=text=>text.split(redelivery).length-1;
 assert.ok(count(before)>0,'current public Ready path must retain Input redelivery');
 assert.equal(count(result.after),count(before));
 const fact=result.edits.find(({from})=>from.startsWith('ipc_emit_shared_power_fact('));
 assert.ok(fact);
 for(const extra of ['ipc_emit_shared_power_fact(state,unexpected);','ipc_emit("power.lifecycleChanged",state);']){
  assert.throws(()=>isolatePublicReadyConsumers(before.replace(fact.from,fact.from+extra)),
   /INPUT_PUBLIC_READY_AMBIGUOUS_FACT_PORT/);
 }
 const port='monitorSharedPowerChanged();';
 for(const substitution of ['',port+port]){
  assert.throws(()=>isolatePublicReadyConsumers(before.replace(port,substitution)),
   error=>error.message==='INPUT_PUBLIC_READY_PORT_CHANGED:'+port);
 }
});
test('current mainline discovers both new actual cost includes and preserves existing header discovery',()=>{const repo=path.resolve(import.meta.dirname,'..'),incs=currentFixtureCaseIncludes(repo);assert(incs.includes(relative('recovery_cost_cases.inc')));assert(incs.includes(relative('worker_cost_cases.inc')));assert(incs.includes(relative('pipe_cases.inc')));assert.equal(new Set(incs).size,incs.length);assert.deepEqual(currentFixtureToolHeaders(repo),['tools/msi_late_hide_pending_regression.h','tools/msi_late_hide_publication_regression.h','tools/msi_late_hide_inflight_regression.h']);});
test('new includes are read in source order and duplicates retain one input',()=>{const f=fixture('#include "b.inc"\n#include "a.inc"\n#include "b.inc"\n',{'a.inc':'a','b.inc':'b'});assert.deepEqual(currentFixtureCaseIncludes(f.root),[relative('b.inc'),relative('a.inc')]);});
test('unrelated header and generated cpp includes stay under existing compiler handling',()=>{const f=fixture('#include "json.hpp"\n#include "main.inert.cpp"\n#include "valid.inc"',{'valid.inc':'ok'});assert.deepEqual(currentFixtureCaseIncludes(f.root),[relative('valid.inc')]);});
for(const name of ['../escape.inc','child/path.inc','child\\path.inc','C:\\escape.inc','bad name.inc'])test('refuses unsafe include '+name,()=>{const f=fixture('#include "'+name+'"');assert.throws(()=>currentFixtureCaseIncludes(f.root),/CASE_PATH_REFUSED/);});
test('missing declared include fails closed',()=>{const f=fixture('#include "missing.inc"');assert.throws(()=>currentFixtureCaseIncludes(f.root),/ENOENT/);});
test('directory cannot stand in for file',()=>{const f=fixture('#include "bad.inc"');fs.mkdirSync(path.join(f.folder,'bad.inc'));assert.throws(()=>currentFixtureCaseIncludes(f.root),/CASE_NOT_REGULAR/);});
for(const dir of ['native','tools'])test('ambiguous basename in '+dir+' is refused',()=>{const f=fixture('#include "same.inc"',{'same.inc':'ok'});fs.writeFileSync(path.join(f.root,dir,'same.inc'),'other');assert.throws(()=>currentFixtureCaseIncludes(f.root),/CASE_AMBIGUOUS_ORIGIN/);});
test('sixteen direct include files are bounded and seventeen are refused',()=>{const files=Object.fromEntries(Array.from({length:17},(_,i)=>['case'+i+'.inc','//case'])),lines=Object.keys(files).map(n=>'#include "'+n+'"'),f=fixture(lines.slice(0,16).join('\n'),files);assert.equal(currentFixtureCaseIncludes(f.root).length,16);fs.writeFileSync(path.join(f.folder,'fixture.cpp'),lines.join('\n'));assert.throws(()=>currentFixtureCaseIncludes(f.root),/CASE_COUNT_EXCEEDED/);});
test('oversized fixture is refused before parsing',()=>{const f=fixture(' '.repeat(4*1024*1024+1));assert.throws(()=>currentFixtureCaseIncludes(f.root),/CASE_INPUT_TOO_LARGE/);});
