import {claimXinputRun,xinputEnvironment} from './fixtures/xinput-evidence-slot.mjs';
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import {controllerInputFixtureInputs,snapshotControllerInputFixture} from './lib/hc_controller_input_fixture.mjs';
// R122 bounded sidecar. Offline exact source slices; no product/MSI/Host/device run.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {extract,sha} from './fixtures/owned_return_settlement_r120/source-binding.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const workspace=path.resolve(repo,'../../..');
// Keep the evidence CLI intact; disposable runs never claim its persistent slot.
if(process.argv.slice(2).includes('--scratch')){
 assert(process.argv.length===3,'--scratch must be used alone');
 const {withHwinfoFixtureOutput}=await import('./fixtures/hwinfo_fixture_output.mjs');
 const result=await withHwinfoFixtureOutput(null,'standalone-output',(dir,env)=>{
  const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--out',dir],{
   env:{...process.env,...env,TEMP:dir,TMP:dir,TMPDIR:dir},encoding:'utf8',windowsHide:true
  });
  if(child.stderr)process.stderr.write(child.stderr);
  if(child.error)throw child.error;
  if(child.status!==0)throw Error('XInput scratch failed: '+(child.signal??child.status)+' '+child.stdout.slice(-1500));
  const summary=JSON.parse(child.stdout);
  assert.equal(summary.passed,true);
  return {...summary,output:null,scratch:true};
 });
 console.log(JSON.stringify(result));
 process.exit(0);
}
const opts={out:path.join(workspace,'Build/Validation/VirtualInput-CaptureProof-R122-20261016/xinput-sidecar')};
for(let i=2;i<process.argv.length;++i){
 if(process.argv[i]==='--prepare-only'){opts.prepareOnly=true;continue;}if(process.argv[i]==='--help'){console.log('node tools/xinput_capture_freshness_r122_selftest.mjs [--scratch | [--out NEW_EVIDENCE_DIR] [--prepare-only]]');process.exit(0);}
 assert.equal(process.argv[i],'--out');assert(process.argv[i+1]);opts.out=path.resolve(process.argv[++i]);
}
const evidenceRoot=opts.out;
const out=claimXinputRun(evidenceRoot);
const sourceFile=path.join(repo,'native/main.cpp');
const fixtureFile=path.join(repo,'tools/fixtures/xinput_capture_freshness_r122/fixture.cpp');
const extractorFile=path.join(repo,'tools/fixtures/owned_return_settlement_r120/source-binding.mjs');
const scriptFile=fileURLToPath(import.meta.url);
const load=file=>{const bytes=fs.readFileSync(file);return {file,bytes,text:bytes.toString('utf8'),sha256:sha(bytes)};};
const json=(name,value)=>fs.writeFileSync(path.join(out,name),JSON.stringify(value,null,2)+'\n');
const source=load(sourceFile),fixture=load(fixtureFile),extractor=load(extractorFile),script=load(scriptFile);

function pureSharedInputFunction(name,bindings,header){
 // Extraction-only keyword projection has equal width. Restore exact inline
 // bytes and hash before compiling; no product body or ABI is substituted.
 const projected=header.text.replace(/^inline /gm,'static ');
 const code=extract(projected,'function',name,header.file,bindings).replace(/^static /,'inline ');
 const row=bindings.at(-1);row.kind='exact-inline-function';row.sha256=sha(code);
 return code;
}

function bind(s){
 const text=s.text,bindings=[];
 const readStart=text.indexOf('static void gamepadReadStateUnlocked(bool publishUi,');assert(readStart>=0);
 const readEnd=text.indexOf('\nstatic ',readStart+10);assert(readEnd>readStart);
 function fragment(name,start,end,readStartOverride=readStart,readEndOverride=readEnd){
  const a=text.indexOf(start,readStartOverride),b=text.indexOf(end,a);assert(a>readStartOverride&&b>a&&b<readEndOverride,'Missing bounded source anchors: '+name);
  assert.equal(text.indexOf(start,a+start.length)<readEndOverride&&text.indexOf(start,a+start.length)>=0,false,'Ambiguous start: '+name);
  const code=text.slice(a,b);
  bindings.push({file:s.file,kind:'exact-contiguous-block',symbol:name,startLine:text.slice(0,a).split('\n').length,endLine:text.slice(0,b).split('\n').length,sha256:sha(code),startUtf8Byte:Buffer.byteLength(text.slice(0,a)),endUtf8ByteExclusive:Buffer.byteLength(text.slice(0,b))});
  return code;
 }
 const definition=(kind,name)=>{
  if(kind!=='enum')return extract(text,kind,name,s.file,bindings);
  // The existing extractor does not accept enum underlying types. Capture the
  // actual single-line declaration including that type, without rewriting it.
  const matches=[...text.matchAll(new RegExp('^enum class (?=.*[{])'+name+'\\b[^\\r\\n]*;','gm'))];assert.equal(matches.length,1,name);
  const m=matches[0],a=m.index,b=a+m[0].length;
  bindings.push({file:s.file,kind:'exact-enum-declaration',symbol:name,startLine:text.slice(0,a).split('\n').length,endLine:text.slice(0,b).split('\n').length,sha256:sha(m[0]),startUtf8Byte:Buffer.byteLength(text.slice(0,a)),endUtf8ByteExclusive:Buffer.byteLength(text.slice(0,b))});return m[0];
 };
 const constant=name=>{
  const matches=[...text.matchAll(new RegExp('^static constexpr [^\\r\\n;]*\\b'+name+'\\s*=[^;]+;','gm'))];assert.equal(matches.length,1,name);
  const m=matches[0],a=m.index,b=a+m[0].length;
  bindings.push({file:s.file,kind:'constant',symbol:name,startLine:text.slice(0,a).split('\n').length,endLine:text.slice(0,b).split('\n').length,sha256:sha(m[0]),startUtf8Byte:Buffer.byteLength(text.slice(0,a)),endUtf8ByteExclusive:Buffer.byteLength(text.slice(0,b))});return m[0];
 };
 const globalDefinition=name=>{
  const matches=[...text.matchAll(new RegExp('^static[^\\r\\n;]*\\b'+name+'\\s*;','gm'))];assert.equal(matches.length,1,name);
  const m=matches[0],a=m.index,b=a+m[0].length;bindings.push({file:s.file,kind:'global-declaration',symbol:name,startLine:text.slice(0,a).split('\n').length,endLine:text.slice(0,b).split('\n').length,sha256:sha(m[0]),startUtf8Byte:Buffer.byteLength(text.slice(0,a)),endUtf8ByteExclusive:Buffer.byteLength(text.slice(0,b))});return m[0];
 };
 const physicalReaderFile=path.join(repo,'native/physical_source_reader_bridge.h');
 const physicalReader=load(physicalReaderFile);
 const physicalSample='namespace ymcc::physicalreader {\n'+extract(physicalReader.text,'struct','Sample',physicalReaderFile,bindings)+'\n}';
 const sharedPowerHeader=load(path.join(repo,'native/input_host_shared_power.h'));
 const sharedInputPure='#pragma once\n#include \"sleep_power_observation.h\"\nnamespace ymcc::inputHost::sharedPower {\n'+['inputAdmitted','capture'].map(name=>pureSharedInputFunction(name,bindings,sharedPowerHeader)).join('\n')+'\n}\n';
 const priority=load(path.join(repo,'native/external_controller_priority_runtime.h'));
 const ingress=text.indexOf('namespace neptuneIngress {');
 const handoffStart=text.indexOf('    static void publish(HANDLE rawDevice,const std::string& path,const BYTE* reports,',ingress);
 const handoffEnd=text.indexOf('\n    }',handoffStart);
 assert(ingress>=0&&handoffStart>ingress&&handoffEnd>handoffStart&&handoffEnd-handoffStart<8192,
        'Unexpected Neptune publication boundary');
 const deck=load(path.join(repo,'native/neptune_source_runtime.h'));
 const visibility=load(path.join(repo,'native/neptune_visibility_start.h'));
 const journal=load(path.join(repo,'native/virtual_target_return_runtime.h'));
 const readerHeader=load(path.join(repo,'native/neptune_visibility_reader.h'));
 const methods=readerHeader.text.match(/^    bool current\(\) const \{[\s\S]*?^    bool flush\(\) \{[\s\S]*?^    \}/gm);
 assert.equal(methods?.length,1,'Neptune Reader gate boundary');
 assert(methods[0].length<1600&&methods[0].includes('bool sameQueue() const'));
 const completionFns=['oemHidReadTakeCompletion','oemHidReadCanBegin'].map(name=>definition('function',name));
 const beforeTarget=extract(visibility.text,'function','beforeTarget',visibility.file,bindings);
 const gates=beforeTarget.match(/^    const auto current=\[&\]\(\) -> uint64_t \{[\s\S]*?^    \};/gm);
 assert.equal(gates?.length,1,'Deck pre-target gate boundary');
 assert(gates[0].length<2200&&gates[0].includes('g_inputHostSwitchRecoveryStartDeadline'));
 const parts={
  DECK_DISCOVERY:[extract(visibility.text,'struct','DiscoveryBudget',visibility.file,bindings),
    ...['nativeAvailable','recoverNative','arrived','checkNative'].map(name=>extract(visibility.text,'function',name,visibility.file,bindings))].join('\n'),
  DECK_TARGET_GATE:gates[0],
  DECK_FULL_TARGET:beforeTarget.slice(beforeTarget.indexOf('{')+1,beforeTarget.lastIndexOf('}')),
  DECK_CYCLE_GATE:(()=>{
   const start=beforeTarget.indexOf('    if(!witness.arm(pad.sourcePath))');
   const end=beforeTarget.indexOf('    const auto issued=inputHostStartProtectionNow();');
   assert(start>0&&end>start&&end-start<1600&&beforeTarget.slice(start,end).includes('neptuneRefreshAcknowledged=true'));
   return gates[0]+'\n'+beforeTarget.slice(start,end);
  })(),
  DECK_CONTINUITY:(()=>{
   const start=beforeTarget.indexOf('        if(verified) {');
   const end=beforeTarget.indexOf('        const auto waitBudget=current();');
   assert(start>0&&end>start&&end-start<1900&&beforeTarget.slice(start,end).includes('confirmIsolated(selected.revision)'));
   return gates[0]+'\n    for(unsigned step=0;step<frames.size();++step){const bool verified=verifiedFrame(step);\n'+beforeTarget.slice(start,end)+'    }';
  })(),
  DECK_PREFLIGHT:(()=>{
   const end=beforeTarget.indexOf('    if(!witness.arm(pad.sourcePath))');
   assert(end>0&&end<5500&&beforeTarget.slice(0,end).includes('physical-lease-held'));
   return beforeTarget.slice(beforeTarget.indexOf('    const auto current='),end);
  })(),
  DECK_INVALIDATE:pureSharedInputFunction('invalidate',bindings,deck),
  DECK_WITNESS:[extract(readerHeader.text,'function','removed',readerHeader.file,bindings),
    extract(visibility.text,'struct','Witness',visibility.file,bindings)].join('\n'),
  DECK_VISIBILITY:[...['ascii_lower','trim_ascii','hidHideContainsPath','hidHideInverseApplicationListState']
     .map(name=>definition('function',name)),extract(journal.text,'function','inputHostNeptuneJournalLocked',journal.file,bindings),
     ...['owned','rediscovered','supportedTarget'].map(name=>extract(visibility.text,'function',name,visibility.file,bindings))].join('\n'),
  DECK_EXACT:(()=>{
   const block='template<class Candidates>';
   const code=pureSharedInputFunction('selectExact',bindings,deck);
   const pos=deck.text.indexOf(code),start=deck.text.lastIndexOf(block,pos);
   assert(start>=0&&/^\s+$/.test(deck.text.slice(start+block.length,pos)));
   const full=deck.text.slice(start,pos+code.length);
   Object.assign(bindings.at(-1),{kind:'exact-template',startLine:deck.text.slice(0,start).split('\n').length,
    startUtf8Byte:Buffer.byteLength(deck.text.slice(0,start)),sha256:sha(full)});
   return [extract(deck.text,'struct','Selection',deck.file,bindings),pureSharedInputFunction('selection',bindings,deck),full].join('\n');
  })(),
  DECK_COLLECTION:pureSharedInputFunction('collection',bindings,deck),
  DECK_CLOSE:['matches','isolatedSource','confirmIsolated','directSource','closeLocked','stop','bind']
    .map(name=>extract(readerHeader.text,'function',name,readerHeader.file,bindings)).join('\n'),
  DECK_COMPLETION:[definition('struct','OemHidReadCompletion'),...completionFns].join('\n'),
  DECK_DRAIN:[definition('struct','OemHidReadSession'),constant('kOemHidReadDrainNoticeMs'),...completionFns,
    ...['oemHidReadFinalizeClose','oemHidReadServiceClosing','oemHidReadRequestClose','oemHidReadCanBind']
      .map(name=>definition('function',name))].join('\n'),
  DECK_PUMP:extract(readerHeader.text,'function','pump',readerHeader.file,bindings),
  DECK_READER_GATES:methods[0],
  DECK_INGRESS:fragment('Neptune raw packet through resume and owner fences',
    '        const auto intent = g_inputHostVirtualIntentRevision.load();','        sourceLock.unlock();',handoffStart,handoffEnd),
  DECK_VALID:['rawCurrentLocked','validLocked','feedbackToken','readMotionPreview'].map(name=>pureSharedInputFunction(name,bindings,deck)).join('\n'),
  DECK_READ:pureSharedInputFunction('read',bindings,deck),
  DECK_BATCH:['observePads','observePadBatch'].map(name=>pureSharedInputFunction(name,bindings,deck)).join('\n'),
  DECK_TYPES:['AttachTriggers','Sample','PadFeedback','PadCounters','BatchMotionEvidence','MotionEvidence','MotionPreview'].map(name=>extract(deck.text,'struct',name,deck.file,bindings)).join('\n'),
  DECK_SOURCE:fragment('Neptune admission and virtual trigger quarantine','    const auto deckRead = !dualVirtual','    ymcc::sonydual::Frame dualRead{};'),
  EXTERNAL_PRIORITY:['externalPriorityNativeInputOnly','externalPrioritySelectSource']
    .map(name=>extract(priority.text,'function',name,priority.file,bindings)).join('\n'),
  READ_OWNERS:globalDefinition('g_axisCalibrationXinputKeys'),
  PHYSICAL_READER_SAMPLE:physicalSample,
  TYPES:[definition('enum','PowerLifecycle'),definition('enum','XInputSlotIdentity'),definition('struct','InputCaptureGamepadSnapshot'),...(/^struct MsiCanonicalReadProof\s*\{/m.test(text)?[definition('struct','MsiCanonicalReadProof')]:[])].join('\n'),
  CONSTANTS:['kXInputSlotReprobeBackoffMs','kXInputSlotDiscoveryIntervalMs','kXInputPermissiveAnyConnectedInput','kInputStickCenterDeadzone'].map(constant).join('\n'),
  METHODS:['ascii_lower','inputCaptureBindStandardInput','inputCaptureReadBindingOrdinal','currentPowerGeneration','sgVirtualWriterAllowedNow','xinputNonVirtualConnectedMask','xinputPhysicalConnectedMask','xinputSlotIdentityVerdict','xinputSlotsMarkDiscoveryDirty','hidHideUpper','hidHideIsVirtualIdentity','xinputFeedbackIdentityProbe','inputCanonicalizeStickAxis','inputCanonicalizeGamepad','msiControllerNeutralCleanupAllowed','inputHostPhysicalPublicationSourceAdmitted','inputHostFrameSubmissionSample','inputHostFrameSubmissionCurrent',...(/^static void msiDinputApplyCanonicalReadProof/m.test(text)?['msiDinputApplyCanonicalReadProof']:[])].map(name=>definition('function',name)).join('\n\n'),
  READ_PREFIX:fragment('XInput read-start + clear + four-slot GetState loop + discovery bookkeeping','    GpReadScope gpReadCost;','    // L3（需求单）'),
  ADMISSION:fragment('XInput physical source admission','    const DWORD physicalMask = xinputPhysicalConnectedMask();','    // R10-R2 M3'),
  SELECTION:fragment('XInput single-source canonical selection','    bool multipleActive = false;','    // GP-MSIG3E-3（Layer B）'),
  ATTEMPT:fragment('canonical read attempt sequence','    static ULONGLONG nextDiagnosticReadSequence=0;', '    win5MenuDiagnosticObserve('),
  STAMP:fragment('snapshot assignment + read-start provenance + readContextStable','        g_inputCaptureGamepadSnapshot = {live, pad, dualVirtual?4u:g_xinputPrimarySlot, admittedMask, std::string(inputSource)};','        g_inputCaptureGamepadSnapshot.readContinuityGeneration =')
 };
 assert(parts.READ_PREFIX.includes('g_xinputPads.fill(XINPUT_GAMEPAD{});'));
 assert(!parts.READ_PREFIX.includes('msiDinputCanonicalSnapshot'));
 assert(!parts.SELECTION.includes('msiDinputCanonicalSnapshot'));
 return {parts,bindings,sharedInputPure};
}
const dependencyNames=[...controllerInputFixtureInputs,'native/neptune_visibility_start.h','native/virtual_target_return_runtime.h','native/neptune_visibility_reader.h','native/legion_motion_message_clock.h','native/neptune_source_runtime.h','native/external_controller_priority_runtime.h','native/neptune_gamepad.h','native/neptune_input_protocol.h','native/win5_menu_shortcut_policy.h','native/sony_dual_surface.h','native/sleep_power_state.h','native/sleep_power_observation.h','native/input_host_shared_power.h','native/gamepad_backend_cost.h','native/xinput_identity_refresh_policy.h','native/input_frame_submission.h','native/physical_source_reader_bridge.h','native/touch_haptic_dispatch.h','native/virtual_output_status.h','deps/json/json.hpp'];
const dependencies=dependencyNames.map(name=>load(path.join(repo,name)));
const extracted=bind(source);
function extractionFingerprint(snapshot){
 // Preserve multiplicity, source ownership and order. Unrelated line shifts
 // in the main translation unit are not a change to the selected code.
 return {
  ranges:snapshot.bindings.map(({file,kind,symbol,sha256})=>[file,kind,symbol,sha256]),
  parts:Object.entries(snapshot.parts).map(([key,value])=>[key,sha(value)]),
  shared:sha(snapshot.sharedInputPure)
 };
}
const fingerprint=extractionFingerprint(extracted);
const inc=path.join(out,'include');fs.mkdirSync(inc);
const pinnedBytes=new Map(dependencies.map(d=>[path.resolve(d.file),d.bytes]));
const controllerPaths=new Set(controllerInputFixtureInputs.map(file=>path.resolve(repo,file)));
const privateInputs=dependencies.filter(d=>!controllerPaths.has(path.resolve(d.file))||d.file.endsWith('.h'));
const folded=file=>path.resolve(file).toLowerCase();
const pins=new Map(privateInputs.map(d=>[folded(path.join(inc,path.basename(d.file))),d.sha256]));
assert.equal(pins.size,privateInputs.length,'Private include basename collision');
for(const d of privateInputs)if(!controllerPaths.has(path.resolve(d.file)))
 fs.writeFileSync(path.join(inc,path.basename(d.file)),d.bytes,{flag:'wx'});
fs.writeFileSync(path.join(inc,'input_host_shared_power_pure.h'),extracted.sharedInputPure);
// One byte snapshot for both the recorded dependency and the compiler.
const controllerFixture=snapshotControllerInputFixture(repo,inc,file=>pinnedBytes.get(path.resolve(file)));
let code=controllerFixture.preamble+fixture.text;
for(const [name,part]of Object.entries(extracted.parts)){
 const marker='@@'+name+'@@';assert.equal(code.split(marker).length,2,'Fixture marker '+name);
 code=code.replace(marker,()=>part);
}
assert(!/@@\w+@@/.test(code));
fs.writeFileSync(path.join(out,'fixture.generated.cpp'),code);
const generated=folded(path.join(out,'fixture.generated.cpp'));
const powerHelper=folded(path.join(inc,'input_host_shared_power_pure.h'));
pins.set(generated,sha(code));pins.set(powerHelper,fingerprint.shared);
function verifyPrivateGraph(inputs){
 assert.equal(folded(inputs[0].file),generated,'Unexpected compiler translation unit');
 const used=new Set();
 for(const row of inputs){
  const key=folded(row.file);
  if(pins.has(key)){
   assert.equal(row.sha256,pins.get(key),'Compiler input drift: '+row.file);
   used.add(key);
  }else if(key.startsWith(folded(workspace)+path.sep)){
   throw Error('Unexpected workspace include: '+row.file);
  }
 }
 for(const key of [powerHelper,...controllerInputFixtureInputs.filter(n=>n.endsWith('.h')).map(n=>folded(path.join(inc,path.basename(n))))])
  assert(used.has(key),'Expected private header not compiled: '+key);
 return used.size;
}
const sourceBinding={
 sourceSHA:source.sha256,sourceFile,sourceRanges:extracted.bindings,generatedSha256:sha(code),
 extractor:{file:extractorFile,sha256:extractor.sha256},fixture:{file:fixtureFile,sha256:fixture.sha256},selftest:{file:scriptFile,sha256:script.sha256},
 dependencies:dependencies.map(({file,sha256})=>({file,sha256})),sourceSubstitutions:[],fullReadStateExtracted:false,
 exactness:'Complete named helper definitions use the existing R120 extractor. Five contiguous ReadState blocks use unique exact anchors; original bytes and statements are inserted unchanged. No handwritten replacement sampling, freshness, lifecycle or ticket algorithm.',
 exclusions:['MSI canonical/fallback/permit/cache','ReadState physical-drop/reconfirmation and other OEM fallbacks','snapshot mutex/continuity/diagnostic/UI/consumer paths','real Win32 XInput and device-internal freshness','Host transport/device/Steam/services/system sleep and field logs'],
 standins:['Native discovery uses offline power and Host state, delayed serial callbacks, synthetic enumeration and bind receipts. No real timer or HID access.','Full beforeTarget body uses simulated witness, cycle, clock, source ingress, reader and power ports. Actual target, ownership and rediscovery predicates execute.','Cycle admission uses synthetic witness, retire pump, monotonic time and cycle result. Never opens or resets a USB device.','Post-refresh verified branch runs on bounded synthetic frames, selection and pipe responses. No USB cycle, HID I/O or elapsed timeout simulation.','beforeTarget current and pre-witness checks use simulated clock, Host, Steam, power, pump and source facts with actual ownership checks. No HELLO or PREPARE sent.','Deck witness uses synthetic handles, match, queue, close and busy ports; removal and Witness are extracted.','Deck bind and collection checks use synthetic HID metadata and fake handles. Deck pump and isolation use simulated close ports. A separate OEM drain harness uses the original session, cancellation and finalization logic with fake Win32 calls and log sink. Injected Deck HID samples; actual read, readMotionPreview and feedbackToken use a private cache mutex. No hardware, feedback dispatch or device writes. Deck chassis, configured persona and priority atomics are controlled inputs to the real external priority selectors and XInput admission slice; Win5 diagnostics, desktop mouse and Sony use inert ports.','Fake GetState returns include deliberately unchanged packet and failure with stale output bytes. No Windows/XInput import is linked.','Fake clock and external lifecycle/power/topology/identity/Host-ready facts. Actual sgVirtualWriterAllowedNow, frame Current/Sample and production header decide/source execute.','Standby policy decision input is stubbed, not the actual machine-family/platform detector.','Log sink inert. Actual identity observe/disconnect runs; feedback scheduler is a throwing guard.','Feedback source-stamping callback is inert; actual SourceToken layout is included, no physical feedback writer is admitted.','Capture/virtual requested and persona-match facts are explicit shim inputs. Physical-reader/ROG-raw ports are explicitly inactive; the actual Sample layout and unchanged stamp assignments execute. No physical-reader runtime is tested.','Public reader has controlled Native phase/generation/flags; exact pure input-use capture/admission executes, not Scope/events/registry or the real publisher.','Single thread, no production lock. Static read-sequence storage in shim; actual assignment and stable predicate unchanged.','tickCostEnabled=false throughout; backend spans cannot record elapsed time. No benchmark.'],
 driftPolicy:'Compare named slices and dependencies at end; unrelated main.cpp full-file drift is recorded without claiming whole-file acceptance.'
};
json('source-binding.json',sourceBinding);
const vcvars=process.env.YMCC_VCVARS64??'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
assert(fs.existsSync(vcvars),'Set YMCC_VCVARS64 to vcvars64.bat');
const quote=s=>{assert(!/["\r\n]/.test(s));return '"'+s+'"';};
const batch=path.join(out,'compile.cmd');
fs.writeFileSync(batch,calibrationToolchainPreamble(vcvars)+'set VSLANG=1033\r\ncl /nologo /std:c++20 /utf-8 /EHsc /MT /W3 /WX /O2 /sourceDependencies '+quote(path.join(out,'compile-dependencies.json'))+' '+quote(path.join(out,'fixture.generated.cpp'))+' /I'+quote(inc)+' /Fo'+quote(path.join(out,'fixture.obj'))+' /Fe'+quote(path.join(out,'fixture.exe'))+'\r\nexit /b %errorlevel%\r\n');
function command(label,exe,args,expected){
 const r=spawnSync(exe,args,{cwd:out,env:xinputEnvironment(out),windowsHide:true,encoding:'utf8',timeout:60000});
 fs.writeFileSync(path.join(out,label+'.stdout.log'),r.stdout??'');fs.writeFileSync(path.join(out,label+'.stderr.log'),r.stderr??'');
 json(label+'.command.json',{exe,args,cwd:out,expected,status:r.status,error:r.error?String(r.error):null});
 assert(!r.error&&r.status===expected,label+' failed; see '+out);return r.stdout;
}
if(opts.prepareOnly){json('prepared-only.json',{passed:false,status:'PREPARED_ONLY',sourceBinding,generated:path.join(out,'fixture.generated.cpp')});console.log(JSON.stringify({passed:false,status:'PREPARED_ONLY',out}));process.exit(0);}
let results,compiledPrivateInputs;
try {
 command('build','cmd.exe',['/d','/c',batch],0);
 const dependencyGraph=JSON.parse(fs.readFileSync(path.join(out,'compile-dependencies.json'),'utf8').replace(/^\uFEFF/,''));const inputs=[dependencyGraph.Data.Source,...dependencyGraph.Data.Includes].map(file=>{
  const bytes=fs.readFileSync(file);return {file,bytes:bytes.length,sha256:sha(bytes)};
 });
 json('actual-compile-inputs.json',inputs);
 compiledPrivateInputs=verifyPrivateGraph(inputs);
 results=JSON.parse(command('execute',path.join(out,'fixture.exe'),[],0));
} finally {
 // Only the two private build outputs of this invocation. Preserve failed logs.
 for(const leaf of ['fixture.obj','fixture.exe']){
  const file=path.join(out,leaf);
  if(fs.lstatSync(file,{throwIfNoEntry:false})?.isFile()) fs.unlinkSync(file);
 }
}
assert.equal(results.caseCount,142);assert.equal(results.failedCases,0);assert(results.checks>=1573);
assert.equal(results.passed,true);
assert.equal(results.cases.length,results.caseCount);
const indexedCases=new Map(results.cases.map(row=>[row.name,row]));
assert.equal(indexedCases.size,results.caseCount,'Duplicate XInput case');
for(const field of ['checks','reads','canonicalCalls','ordinalCalls']){
 const total=results.cases.reduce((sum,row)=>{
  assert(row.passed===true&&Number.isSafeInteger(row[field])&&row[field]>=0);
  return sum+row[field];
 },0);
 assert.equal(total,results[field==='reads'?'readCount':field],field+' accounting drift');
}
for(const suffix of ['single','zero','motion','invalid','mixed']){
 const row=indexedCases.get('deck-batch-'+suffix);
 assert(row&&row.checks===9&&row.reads===1,'Missing Deck batch: '+suffix);
}
for(const suffix of ['cache','detach-before','detach-equal','intent','topology','identity','power',
                     'suspend','notify','pending','newer-publication']){
 const row=indexedCases.get('deck-reader-'+suffix);
 assert(row&&row.checks===6&&row.reads===0,'Missing stale reader completion: '+suffix);
}
for(const suffix of ['resume-before','resume-equal','resume-after','deadline','expired','future','wrap','bad-tail']){
 const row=indexedCases.get('deck-queue-'+suffix);
 assert(row&&row.checks===5&&row.reads===0,'Missing Deck queue case: '+suffix);
}
for(const suffix of ['exact','foreign','competing']){
 const row=indexedCases.get('deck-handoff-'+suffix);
 assert(row&&row.checks===7&&row.reads===0,'Missing Deck handoff: '+suffix);
}
for(const suffix of ['pending','handed-back']){
 const row=indexedCases.get('deck-close-'+suffix);
 assert(row&&row.checks===7&&row.reads===0,'Missing Deck close case: '+suffix);
}
for(const suffix of ['ok','busy','power','open','event','attributes','preparse','caps','vendor','product','page','usage','size','flush','revoked']){
 const row=indexedCases.get('deck-bind-'+suffix);
 assert(row&&row.checks===6&&row.reads===0,'Missing Deck bind case: '+suffix);
}
for(const suffix of ['timeout','bad-event','signalled-incomplete','observation-error','cancelled','slot-only','short']){
 const row=indexedCases.get('deck-completion-'+suffix);
 assert(row&&row.checks===5&&row.reads===0,'Missing Deck completion: '+suffix);
}
for(const suffix of ['late-success','cancelled','cancel-missed','failed-observation']){
 const row=indexedCases.get('deck-drain-'+suffix);
 assert(row&&row.checks===9&&row.reads===0,'Missing OEM drain case: '+suffix);
}
for(const suffix of ['device','event','both']){
 const row=indexedCases.get('deck-close-retry-'+suffix);
 assert(row&&row.checks===(suffix==='both'?11:9)&&row.reads===0,'Missing handle close retry: '+suffix);
}
const aborted=indexedCases.get('deck-cancel-sent-immediate-abort');
assert(aborted&&aborted.checks===14&&aborted.reads===0&&aborted.canonicalCalls===0&&aborted.ordinalCalls===0,
 'Missing SD immediate abort and reuse without XInput sampling');
const missedCancel=indexedCases.get('deck-cancel-missed-immediate-drain');
assert(missedCancel&&missedCancel.checks===7&&missedCancel.reads===0&&missedCancel.canonicalCalls===0&&
 missedCancel.ordinalCalls===0,'Missing SD immediate 65-byte drain after cancel error 1168');
for(const suffix of ['raw','ambiguous']){
 const row=indexedCases.get('deck-yield-'+suffix);
 assert(row&&row.checks===10&&row.reads===0&&row.canonicalCalls===0&&row.ordinalCalls===0,
        'Missing Deck writer contention and reader yield: '+suffix);
}
const publicationRace=indexedCases.get('deck-publication-during-completion');
assert(publicationRace&&publicationRace.checks===36&&publicationRace.reads===0&&publicationRace.canonicalCalls===0&&publicationRace.ordinalCalls===0,
 'Missing same-generation power publication race checks');
const powerHandoff=indexedCases.get('deck-discovery-power-handoff');
assert(powerHandoff&&powerHandoff.checks===63&&powerHandoff.reads===0&&powerHandoff.canonicalCalls===0&&powerHandoff.ordinalCalls===0,
 'Missing power transition and discovery ownership checks');
const selection=indexedCases.get('deck-candidate-selection');
assert(selection&&selection.checks===62&&selection.reads===0&&selection.canonicalCalls===0&&selection.ordinalCalls===0,
 'Missing partial, ambiguous and unrelated HID selection checks');
const scan=indexedCases.get('deck-scan-revocation');
assert(scan&&scan.checks===51&&scan.reads===0&&scan.canonicalCalls===0&&scan.ordinalCalls===0,
 'Missing post-enumeration ownership and Host contention checks');
const queueRevision=indexedCases.get('deck-discovery-queue-revision');
assert(queueRevision&&queueRevision.checks===14&&queueRevision.reads===0&&queueRevision.canonicalCalls===0&&queueRevision.ordinalCalls===0,
 'Missing cross-generation pending read guards');
const discoveryReader=indexedCases.get('deck-discovery-reader');
assert(discoveryReader&&discoveryReader.checks===25&&discoveryReader.reads===0&&discoveryReader.canonicalCalls===0&&discoveryReader.ordinalCalls===0,
 'Missing discovery to reader handoff');
const discovery=indexedCases.get('deck-native-discovery-budget');
assert(discovery&&discovery.checks===18&&discovery.reads===0&&discovery.canonicalCalls===0&&discovery.ordinalCalls===0,
 'Missing bounded Deck native discovery');
const exact=indexedCases.get('deck-selection-stability');
assert(exact&&exact.checks===56&&!exact.reads&&!exact.canonicalCalls&&!exact.ordinalCalls,'Missing final selection revalidation');
const fullTarget=indexedCases.get('deck-full-target-handoff');
assert(fullTarget&&fullTarget.checks===160&&fullTarget.reads===0&&fullTarget.canonicalCalls===0&&fullTarget.ordinalCalls===0,
 'Missing full beforeTarget handoff');
const cycleGate=indexedCases.get('deck-cycle-admission');
assert(cycleGate&&cycleGate.checks===40&&cycleGate.reads===0&&cycleGate.canonicalCalls===0&&cycleGate.ordinalCalls===0,
 'Missing Deck cycle retirement or deadline guards');
const continuity=indexedCases.get('deck-post-refresh-continuity');
assert(continuity&&continuity.checks===36&&continuity.reads===0&&continuity.canonicalCalls===0&&continuity.ordinalCalls===0,
 'Missing Deck post-refresh two-report controls');
const preflight=indexedCases.get('deck-preflight-retained-reader');
assert(preflight&&preflight.checks===42&&preflight.reads===0&&preflight.canonicalCalls===0&&preflight.ordinalCalls===0,'Missing Deck preflight checks');
const gate=indexedCases.get('deck-before-target-current');
assert(gate&&gate.checks===32&&gate.reads===0&&gate.canonicalCalls===0&&gate.ordinalCalls===0,'Missing Deck beforeTarget guards');
const witness=indexedCases.get('deck-witness-handoff');
assert(witness&&witness.checks===16&&witness.reads===0&&witness.canonicalCalls===0&&witness.ordinalCalls===0,'Missing Deck witness handoff checks');
const visibilityGate=indexedCases.get('deck-visibility-ownership');
assert(visibilityGate&&visibilityGate.checks===42&&visibilityGate.reads===0,'Missing Deck visibility gates');
const pump=indexedCases.get('deck-reader-pump-backlog');
assert(pump&&pump.checks===14&&pump.reads===0&&pump.canonicalCalls===0&&pump.ordinalCalls===0,
       'Missing isolated Deck reader pump coverage');
const contention=indexedCases.get('deck-feedback-contended');
assert(contention&&contention.checks===5&&contention.reads===0&&contention.canonicalCalls===0&&
 contention.ordinalCalls===0,'Missing offline Deck feedback contention test');
const revalidation=indexedCases.get('deck-host-revalidation-and-consumption');
assert(revalidation&&revalidation.checks===13&&revalidation.reads===5,'Missing Deck in-flight validation');
for(const suffix of ['expired','future','zero-tick','unpublished','revision','owner','topology','identity',
                     'power','publication','ambiguous','no-source','no-path']){
 const row=indexedCases.get('deck-cache-'+suffix);
 assert(row&&row.checks===12&&row.reads===3,'Missing Deck freshness: '+suffix);
}
for(const suffix of ['host','power','source']){
 const row=indexedCases.get('deck-attach-'+suffix);
 assert(row&&row.checks===9&&row.reads===7,'Missing Deck trigger quarantine: '+suffix);
}
for(const suffix of ['expired','topology','power','empty-mask','resumed-virtual']){
 const row=indexedCases.get('deck-transition-'+suffix);
 assert(row&&row.checks===9&&row.reads===4,'Missing Deck transition: '+suffix);
}
for(const suffix of ['suspended-empty','suspended-external','native-policy','policy-off','configured-virtual','native-expired']){
 const row=indexedCases.get('priority-'+suffix);
 assert(row&&row.checks===5&&row.reads===2,'Missing priority case: '+suffix);
}
for(const suffix of ['virtual-excludes-xinput','physical-only-xinput','external-deadline-inclusive',
                     'external-expired','external-old-topology','external-old-power','external-wrong-slot']){
 const row=indexedCases.get('deck-'+suffix);
 assert(row&&row.checks===5&&row.reads===2,'Missing or incomplete Deck case: '+suffix);
}
json('results.json',results);
const end=load(sourceFile),atEnd=bind(end);
assert.deepEqual(extractionFingerprint(atEnd),fingerprint,'Selected fixture inputs changed during execution');
assert.equal(load(path.join(out,'fixture.generated.cpp')).sha256,sourceBinding.generatedSha256,'Generated translation unit changed');
assert.equal(load(path.join(inc,'input_host_shared_power_pure.h')).sha256,fingerprint.shared,'Generated power helper changed');
const changedDependencies=dependencies.filter(d=>load(d.file).sha256!==d.sha256);
for(const d of privateInputs)assert.equal(load(path.join(inc,path.basename(d.file))).sha256,d.sha256,'Private dependency changed: '+d.file);
assert.equal(changedDependencies.length,0,'Dependencies changed during run');
assert.equal(load(fixtureFile).sha256,fixture.sha256);assert.equal(load(extractorFile).sha256,extractor.sha256);assert.equal(load(scriptFile).sha256,script.sha256);
const summary={passed:true,conclusion:'no-production-change: XInput cached-button reuse suspicion not reproduced in the executed scope',sourceSHA:source.sha256,sourceSHAAtEnd:end.sha256,relatedSlicesStable:true,compiledPrivateInputs,fullSourceChanged:source.sha256!==end.sha256,caseCount:results.caseCount,checks:results.checks,failedCases:results.failedCases,readCount:results.readCount,canonicalCalls:results.canonicalCalls,ordinalCalls:results.ordinalCalls,productionFilesWritten:[],oldTestsWritten:[],productHostDeviceSteamServiceLaunched:false,cpuBenchmark:false,output:out};
json('summary.json',summary);fs.writeFileSync(path.join(evidenceRoot,'summary.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'});
const line=name=>{const r=extracted.bindings.find(b=>b.symbol===name);assert(r);return r.startLine+'–'+r.endLine;};
const report=`# R122 XInput bounded sidecar — no production change\n\n当前冻结源码的隔离结果：${results.caseCount} cases / ${results.checks} checks，${results.failedCases} failures；${results.readCount} 次片段读取、${results.canonicalCalls} 次 canonical GetState、${results.ordinalCalls} 次独立 ordinal 调用。未复现把旧 XInput 按钮缓存签成新读。不是完整产品验收。\n\nsourceSHA (native/main.cpp, start): \`${source.sha256}\`\n\nsourceSHA at end: \`${end.sha256}\`; selected slices/dependencies stable: true; unrelated full-file drift: ${summary.fullSourceChanged}.\n\n## 实际来源\n\n- native/main.cpp:${line('XInput read-start + clear + four-slot GetState loop + discovery bookkeeping')}：读起点 power/topology/identity 快照；每轮清 connectedMask/pads/special；known 每拍 canonical GetState，unknown 仅 discovery；成功才采纳 Gamepad，不比较 packet；失败清 known/身份并标脏。\n- native/main.cpp:${line('XInput physical source admission')} 与 ${line('XInput single-source canonical selection')}：实际物理掩码与单源选择；未解析身份不因 API 成功自动取得授权。\n- native/main.cpp:${line('snapshot assignment + read-start provenance + readContextStable')}：本轮 readAttemptSequence/起止 tick/起始三代保留；读后比较 power/topology/identity，跨代 readContextStable=false。\n- native/main.cpp:${line('sgVirtualWriterAllowedNow')}、${line('inputHostFrameSubmissionSample')}、${line('inputHostFrameSubmissionCurrent')}，以及本轮冻结的 native/input_frame_submission.h、native/virtual_output_status.h：实际 phase/power revocation/输入 readiness 与 read-window 二次准入。精确每段字节偏移、行号和 SHA 见 source-binding.json。\n\n## 覆盖\n\n${results.cases.map(r=>'- '+r.name+': '+r.checks+' checks, '+r.reads+' reads.').join('\n')}\n\n稳定 packet（包括 packet=7 不变而按钮改变）仍逐拍读；全零成功帧保留 live 与有效源，不能作为无信号/断线。失败 API 故意写回旧非零字节，仍被实际失败分支丢弃。缓存注毒覆盖四槽，unknown 未发现时没有 API 调用且不得继承。未知槽 discovery 计时验证 99ms/100ms，两种事件触发也执行实际分支。\n\n读中 power/topology/identity 分别变化：保留读起始代际，readContextStable=false；即使为当前 Host/power 新造 ticket，旧 read 仍 SourceRetired。读后到准入前变化：历史 stable 标记可以保留 true，但实际 decide/source 复核代际，旧票据/新票据均不允许旧读冒用新上下文。新代际真实再读的恢复控制通过。\n\n状态与授权分开：同代 stable/live 的读取在 Suspending/Suspended 或 Resuming 且无 keep-writer 时仍 PowerUnavailable；Resuming + 现存 keep-writer 政策 + 当前代际新读可以 Allowed。revoked/input-not-ready 仍关闭准入。readContextStable 本身只证明读取上下文三代相等，不代表设备有信号或当前处于人工唤醒后。full neutral 清理允许源已退休，但不能越过 power/target/intent 屏障，也不等同 live 源授权。年龄边界 1500ms 通过，1501ms 退休；该边界来自现有生产窗口，未引入新节拍。\n\n## 现场关联与边界\n\n父级提供的 G3E184736 线索将 2026-10-16 18:44:10.364 的 code18 自动恢复与 18:44:33.584 的 Kernel507 reason1 分开。前者之后 keep-writer/shared-ready/代2帧应按已有 Resuming/Ready 授权政策核对，不能自动计为人工唤醒恢复，也不能仅因全零或相同 packet 认定停采。本 sidecar 不读现场日志，时间线未独立核验。父级说明 ROG/Win5 未留系统 sleep/wake 边界，因此本轮不把它们认定为睡眠故障。\n\n未覆盖：MSI canonical cache/permit/票据与 ABI；整 ReadState/OEM 回退/物理源重确认；真实睡眠/唤醒的事件生产与时序；真实 XInput DLL/驱动内部是否返回旧状态；真实线程并发/锁与 OS memory ordering；Host 传输/目标提交/USB/HID/Steam 消费；现场根因；CPU 或整机收益。输入 phase/generation/standby-policy/Host facts 为可控 stand-ins，消费者谓词为实际源码。只按实际观察边界给 no-change，不把单个片段测试扩成整个采集到 Host 的证据。\n\n未启动产品/Host/设备/Steam/服务，未改生产或旧测试，未部署；只启动编译器和无 Win32/XInput 链接的隔离夹具。全部新增文件路径见 FILES.json。完成后停止写入。\n`;
fs.writeFileSync(path.join(out,'REPORT.md'),report);fs.writeFileSync(path.join(evidenceRoot,'REPORT.md'),report,{flag:'wx'});
function walk(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(d=>d.isDirectory()?walk(path.join(dir,d.name)):[path.join(dir,d.name)]);}
const inventoryFile=path.join(evidenceRoot,'FILES.json');
const files=[scriptFile,fixtureFile,...walk(evidenceRoot),inventoryFile].sort().map(file=>file===inventoryFile?{path:file,sha256:null,note:'self inventory'}:{path:file,bytes:fs.statSync(file).size,sha256:sha(fs.readFileSync(file))});
fs.writeFileSync(inventoryFile,JSON.stringify({files},null,2)+'\n');
console.log(JSON.stringify(summary,null,2));