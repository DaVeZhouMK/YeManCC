import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {runTouchSurfaceRegressions,verifyTouchBundleInputs} from './touch-surface.mjs';
import {getTouchSurfaceAdapters,TOUCH_SOURCE_INPUTS} from './adapters.mjs';
import {generateTouchExcerpts} from './source-excerpts.mjs';
import {digest} from './native-toolchain.mjs';
import {validateAdapters} from '../runner.mjs';
const repoRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../..');
let current;const result=()=>current??=runTouchSurfaceRegressions({repoRoot,workDir:process.env.YMCC_TOUCH_WORK_DIR});
test('original assertions and formal native/bridge suites pass',async()=>{const r=await result();assert.equal(r.status,'PASS',JSON.stringify(r.summary));assert.equal(r.summary.suites,6);assert.deepEqual(r.sourceDrift,[]);assert(r.suites.every(s=>s.status==='PASS'));});
test('required lifecycle and output paths have four-stage evidence',async()=>{const r=await result();for(const term of ['disable','close','removal','cancel','reorder','lease','timer','resume'])assert(r.inputConsumerStateFeedback.some(e=>e.id.includes(term)),term);for(const e of r.inputConsumerStateFeedback){assert.equal(e.status,'PASS',e.id);for(const field of ['input','consumer','state','feedback'])assert(Object.hasOwn(e,field));assert.equal(e.feedback.physicalOutputVerified,false);}});
test('all native executables reject actual input/device/hook imports',async()=>{const r=await result();for(const s of r.suites.filter(s=>s.importAudit)){assert.equal(s.importAudit.status,'PASS');assert.deepEqual(s.importAudit.forbidden,[]);}assert.equal(r.boundaries.actualWindowsOrHooks,false);assert.equal(r.boundaries.userSettingsReadOrWritten,false);});
test('original partial-send negative matrix is preserved',async()=>{const r=await result();assert.equal(r.summary.originalEventTimeChecks,10);assert.equal(r.summary.originalLeaseChecks,44);assert.equal(r.summary.originalPartialSendChecks,37);assert.equal(r.summary.originalPartialSendFaultCases,230400);});
test('getTouchSurfaceAdapters is static and accepted by global validator',()=>{const source=fs.readFileSync(path.join(repoRoot,'tools/ymcc_sim/global/touch-surface-signals/adapters.mjs'),'utf8');assert(!/^import\s/m.test(source));assert.doesNotThrow(()=>validateAdapters(getTouchSurfaceAdapters(),repoRoot));const one=getTouchSurfaceAdapters(),two=getTouchSurfaceAdapters();one[0].evidenceInputs.pop();assert.equal(two[0].evidenceInputs.length,TOUCH_SOURCE_INPUTS.length);assert.equal(new Set(TOUCH_SOURCE_INPUTS).size,TOUCH_SOURCE_INPUTS.length);});
test('touch bundle rejects new or escaped local sources before execution',()=>{
 const check=name=>verifyTouchBundleInputs(repoRoot,{[name]:{}});
 for(const name of ['touch-memory-entry.ts','node_modules/example/index.js','src/bridge/inputConfigHash.ts',
  'PowerControl/settings-baseline.json','src/bridge/settingsBaseline.ts','src/bridge/bootModeGlobalPreferences.ts'])
  assert.doesNotThrow(()=>check(name));
 for(const name of ['src/untracked.ts','../foreign.ts','node_modules/../src/untracked.ts'])
  assert.throws(()=>check(name),/TOUCH_UNDECLARED_BUNDLE_INPUT/);
});
test('touch excerpts bind the button definition and complete suspension body',()=>{
 const {generated,spans}=generateTouchExcerpts(repoRoot);
 const buttons=spans.filter(s=>s.name.startsWith('inline bool buttonPermitted('));
 assert.equal(buttons.length,1);
 assert.match(buttons[0].text,/^inline bool buttonPermitted\(const Config& cfg,int index\) \{/);
 assert(generated['touch-button-policy.inc'].includes(buttons[0].text));
 const owner=fs.readFileSync(path.join(repoRoot,'native/screen_touchpad_owner.h'),'utf8');
 const begin=owner.indexOf('inline void ownerOnSuspend(');
 const end=owner.indexOf('inline bool queueOwnerResumeRebind()',begin);
 assert(begin>=0&&end>begin);
 const body=owner.slice(begin,end).trimEnd();
 assert(body.includes('++ownerLifecycleEpoch')&&body.includes('release();'));
 for(const file of ['touch-owner.inc','screen_touchpad_partial_send_extracted.inc'])
  assert.equal(generated[file].split(body).length,2,file);
});
test('source excerpts match unchanged formal source bytes',()=>{const r=generateTouchExcerpts(repoRoot);for(const s of r.spans){assert(fs.readFileSync(path.join(repoRoot,s.path),'utf8').includes(s.text),s.name);assert.equal(digest(s.text),s.sha256);}assert(r.spans.some(s=>s.name.includes('Core-config')));});
test('bridge enforces ownership before IPC and native parser rejects contradictions',async()=>{const r=await result(),rows=r.inputConsumerStateFeedback;for(const id of ['bridge-persona-ownership-rejected-before-IPC','bridge-rear-output-ownership-rejected','bridge-invalid-field-rejected-before-IPC'])assert.equal(rows.find(e=>e.id===id).feedback.ipc.length,0);const native=rows.find(e=>e.id==='bridge-native-contradictory-enabled-layout-rejected');assert.equal(native.feedback.error,'TOUCH_CONFIG_REJECTED');assert.equal(native.feedback.ipc.length,1);});
test('no fabricated source fix or physical acceptance is reported',async()=>{const r=await result();assert.deepEqual(r.sourceChanges,[]);assert(r.remainingGaps.some(g=>g.code==='WINRT_INDEPENDENT_POINTER_SOURCE_NOT_EXECUTED'));assert(r.executedProductModules.every(m=>/^[a-f0-9]{64}$/.test(m.sha256)));});
