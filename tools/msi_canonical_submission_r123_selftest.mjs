import {withFrameOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {withCalibrationRun} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {trackChild} from './fixtures/monitor_native_publication.mjs';
import {pinInputFrameBuild} from './fixtures/baseline_build_storage.mjs';
import {fileURLToPath,pathToFileURL} from 'node:url';
let repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
let out=null;
let mainFile=null,headerRoot=null,prepareOnly=false;const seenArguments=new Set();
for(let i=2;i<process.argv.length;i++){
 const arg=process.argv[i];assert(!seenArguments.has(arg),'DUPLICATE_ARGUMENT '+arg);seenArguments.add(arg);
 if(arg==='--prepare-only'){prepareOnly=true;continue;}
 assert(['--out','--repo','--MainFile','--HeaderRoot'].includes(arg),'UNKNOWN_MSI_ARGUMENT '+arg);
 const value=process.argv[++i];assert(value&&!value.startsWith('--'),'EMPTY_MSI_ARGUMENT '+arg);
 if(arg==='--out')out=path.resolve(value);else if(arg==='--repo')repo=path.resolve(value);
 else if(arg==='--MainFile')mainFile=path.resolve(value);else headerRoot=path.resolve(value);
}
mainFile??=path.join(repo,'native/main.cpp');headerRoot??=path.join(repo,'native');const runnerRepo=repo;
const candidateFixture=path.join(path.dirname(fileURLToPath(import.meta.url)),'fixtures/msi_canonical_submission_r123/fixture.cpp');
const sourcePath=name=>name==='native/main.cpp'?mainFile:
 name.startsWith('native/')&&fs.existsSync(path.join(headerRoot,path.basename(name)))?path.join(headerRoot,path.basename(name)):path.join(repo,name);
const {calibrationToolchainPreamble}=await import(pathToFileURL(path.join(repo,'tools/fixtures/hc_reviewed_calibration/toolchain.mjs')).href);
const {controllerInputFixtureInputs,snapshotControllerInputFixture}=await import(pathToFileURL(path.join(repo,'tools/lib/hc_controller_input_fixture.mjs')).href);
const {extract,sha}=await import(pathToFileURL(path.join(repo,'tools/fixtures/msi_owned_return_retired_io/source-binding.mjs')).href);
const child=trackChild(),temporary=!out;
const allocate=run=>out
 ? withFrameOutput(path.resolve(out),dir=>run(path.resolve(dir)),'msi-read')
 : withCalibrationRun(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../..'),true,run,()=>!child.pending());
await allocate(async scratch=>{
out??=scratch;
const run=path.join(out,temporary?'msi-read':new Date().toISOString().replace(/[:.]/g,'-')),inc=path.join(run,'source');
fs.mkdirSync(run);fs.mkdirSync(inc);const files=[...controllerInputFixtureInputs,'native/sony_dual_surface.h','native/main.cpp','native/controller_hid_source_lane.h','native/neptune_input_protocol.h','native/neptune_gamepad.h','native/neptune_source_runtime.h','native/input_frame_submission.h','native/touch_haptic_dispatch.h','native/game_feedback_receipt.h','native/legion_motion_source.h','native/windows_motion_submission.h','native/virtual_output_status.h','native/msi_virtual_report_diagnostic.h','native/input_host_shared_power.h','native/physical_source_reader_bridge.h','native/sleep_power_state.h','native/sleep_power_observation.h','native/sleep_power_revocation.h','deps/json/json.hpp'];const bytes=new Map(files.map(n=>[n,fs.readFileSync(sourcePath(n))])),main=bytes.get('native/main.cpp').toString('utf8'),bindings=[];const fn=n=>extract(main,'function',n,'native/main.cpp',bindings),st=n=>extract(main,'struct',n,'native/main.cpp',bindings);
function block(text,label,a,b){const i=text.indexOf(a),j=text.indexOf(b,i);assert(i>=0&&j>i,label);const v=text.slice(i,j);bindings.push({symbol:label,sha256:sha(v),fragment:true});return v;}
const read=fn('gamepadReadStateUnlocked'),pump=fn('msiDinputPump'),state=st('MsiDinputState'),bus=fn('inputCaptureBusTick');
function hasMsiBusCallOrder(body){
 const read=[...body.matchAll(/^    gamepadReadState\(false(?:, discoveryObserved)?\);\r?$/gm)];
 const pump=[...body.matchAll(/^    msiDinputPump\(\);\r?$/gm)];
 const snapshot=[...body.matchAll(/^    const auto sourceSnapshot = \[\] \{\r?\n        std::lock_guard<std::mutex> lock\(g_inputCaptureGamepadSnapshotMx\);\r?\n        return g_inputCaptureGamepadSnapshot;\r?\n    \}\(\);\r?$/gm)];
 return read.length===1&&pump.length===1&&snapshot.length===1&&read[0].index<pump[0].index&&pump[0].index<snapshot[0].index;
}
assert(hasMsiBusCallOrder(bus),'actual BUS call order changed before compilation');
const proofExists=/^struct MsiCanonicalReadProof\s*\{/m.test(main);const producerBegin=block(pump,'producer read begin','    ymcc::sleeppower::SharedPowerV1 readPowerScope;','    DIJOYSTATE2 js{};');const readCompleted=pump.match(/^    const (?:auto|ULONGLONG) canonicalReadCompletedTick[^\n]+$/m)?.[0]??'';
const publishStart=pump.indexOf('    msiDinputPublishCanonicalFrame(canonical');assert(publishStart>=0);let pubStart=publishStart;if(proofExists){pubStart=pump.lastIndexOf('    const MsiCanonicalReadProof ',publishStart);assert(pubStart>=0);}const pubEnd=pump.indexOf(');',publishStart)+2;const pub=pump.slice(pubStart,pubEnd);bindings.push({symbol:'validated producer canonical publish',sha256:sha(pub),fragment:true});
const physicalHeader=bytes.get('native/physical_source_reader_bridge.h').toString('utf8');
const physicalSample=extract(physicalHeader,'struct','Sample','native/physical_source_reader_bridge.h',bindings);
const centerDeadzone=main.split(String.fromCharCode(10)).find(row=>row.startsWith('static constexpr int kInputStickCenterDeadzone = '))?.trimEnd();assert(centerDeadzone,'ACTUAL_CANONICAL_DEADZONE');
// Win5 Guide observations are independent UI/diagnostic effects, not MSI read admission.
const guideBoundary='    if (publishUi && (win5GuideDemand || g_win5MenuSample.source.valid()))';
const fallbackEnd=read.includes(guideBoundary)?guideBoundary:'    // 批111';
const parts={COMMON_HID_READ:st('CommonControllerHidRead'),PHYSICAL_READER_SAMPLE:physicalSample,CENTER_DEADZONE:centerDeadzone,
 CANONICAL_AXIS:fn('inputCanonicalizeStickAxis'),CANONICAL_PAD:fn('inputCanonicalizeGamepad'),HARDWARE_TLS:main.match(/^static thread_local bool t_inputHostRequestHardwareRequired=false;\r?$/m)?.[0],PROOF_TYPE:proofExists?st('MsiCanonicalReadProof'):'',CANONICAL_FIELDS:block(state,'actual canonical fields',proofExists?'    std::atomic<uint64_t> canonicalReadSequence':'    std::atomic<uint32_t> canonicalSeq','\n};'),PUBLISH:fn('msiDinputPublishCanonicalFrame'),INVALIDATE:fn('msiDinputInvalidateCanonicalFrame'),SNAPSHOT:fn('msiDinputCanonicalSnapshot'),PERMIT_TYPE:st('MsiSamplePermit'),GATE_TYPE:st('MsiSampleGate'),ACQUIRE:fn('msiSampleAcquirePermit'),RELEASE:fn('msiSampleReleasePermit'),COMMIT:fn('msiSampleCommitAllowed'),ELIGIBLE:fn('msiDinputMainSourceEligible'),DECK_TRIGGERS:extract(bytes.get('native/neptune_source_runtime.h').toString('utf8'),'struct','AttachTriggers','native/neptune_source_runtime.h',bindings),DECK_SAMPLE:extract(bytes.get('native/neptune_source_runtime.h').toString('utf8'),'struct','Sample','native/neptune_source_runtime.h',bindings),CAPTURE_TYPE:st('InputCaptureGamepadSnapshot'),APPLY:proofExists?fn('msiDinputApplyCanonicalReadProof'):'',PRODUCER_BEGIN:producerBegin,PRODUCER_COMPLETION:readCompleted,PRODUCER_GENERATION:block(pump,'producer generation rejection','    if(readPower!=currentPowerGeneration()','    // New binding/power generation: release-before-admission, MSI only.'),PRODUCER_PUBLISH:pub,PRODUCER_FEEDBACK:block(pump,'producer valid-source scalars','    g_msiFeedbackSamplePower.store(readPower','    if (g_msiDinputRouteDinputArmed.load(std::memory_order_acquire)) {'),READ_BEGIN:block(read,'read wrapper start','    const ULONGLONG probeNow','    const bool boundaryFullScan'),READ_LOCALS:block(read,'read wrapper source locals','    bool live = false;','    g_xinputConnectedMask = 0;'),FALLBACK:block(read,'actual MSI fallback','    if (!dualVirtual && admittedMask == 0 && !externalPriority && msiDinputMainSourceEligible())',fallbackEnd),READ_SEQUENCE:read.includes('    static ULONGLONG nextDiagnosticReadSequence=0;')?block(read,'canonical read attempt sequence','    static ULONGLONG nextDiagnosticReadSequence=0;','    win5MenuDiagnosticObserve('):read.match(/^        static unsigned long long diagnosticReadSequence[^\n]+$/m)?.[0],READ_ASSIGNMENT:block(read,'actual canonical snapshot commit','        g_inputCaptureGamepadSnapshot = {live','        g_inputCaptureGamepadSnapshot.readContinuityGeneration'),FRAME_TYPE:st('InputFrameSubmission'),POWER_WRITER:fn('sgVirtualWriterAllowedNow'),BIND_STANDARD_INPUT:fn('inputCaptureBindStandardInput'),READ_BINDING_ORDINAL:main.includes('inputCaptureReadBindingOrdinal(')?fn('inputCaptureReadBindingOrdinal'):'',SHARED_CURRENT:fn('inputHostFrameSharedPowerCurrent'),SOURCE_ADMITTED:fn('inputHostPhysicalPublicationSourceAdmitted'),SAMPLE:fn('inputHostFrameSubmissionSample'),CURRENT:fn('inputHostFrameSubmissionCurrent'),WINDOWS_CURRENT:fn('inputHostWindowsMotionSubmissionCurrent'),MAY_ISSUE:fn('inputHostFrameSubmissionMayIssue')};
const fixtureFile=candidateFixture;let fixture=fs.readFileSync(fixtureFile,'utf8');const controllerFixture=snapshotControllerInputFixture(runnerRepo,path.join(run,'controller-input'));fixture=controllerFixture.preamble+fixture;for(const[k,v]of Object.entries(parts)){assert(v!==undefined,k);assert.equal(fixture.split('@@'+k+'@@').length,2,k);fixture=fixture.replace('@@'+k+'@@',()=>v);}assert(!/@@\w+@@/.test(fixture));fs.writeFileSync(path.join(run,'fixture.cpp'),fixture);for(const n of files.filter(n=>n!=='native/main.cpp'))fs.writeFileSync(path.join(inc,path.basename(n)),bytes.get(n));const save=(n,j)=>fs.writeFileSync(path.join(run,n),JSON.stringify(j,null,2)+'\n');save('source-binding.json',{repo,sourceHashes:Object.fromEntries([...bytes].map(([n,b])=>[n,sha(b)])),extracted:bindings,compiledParts:Object.entries(parts).map(([symbol,code])=>({symbol,sha256:sha(code)})),contextOnlySymbols:["gamepadReadStateUnlocked","msiDinputPump","MsiDinputState","inputCaptureBusTick"],fixtureSha256:sha(fs.readFileSync(fixtureFile)),runnerSha256:sha(fs.readFileSync(fileURLToPath(import.meta.url))),proofExists,order:'actual BUS readState -> actual later pump publication -> saved sourceSnapshot -> actual submission predicate',limits:'production motion types and Windows guard; all motion pointers null, Legion predicate is fail-closed stub, no motion acceptance claim; Win5 Guide observers excluded and desktop mouse callback inert; whole BUS and pump not executed; OS validated canonical input/conversion and actual power event production are inert. No transport/Host/consumer executed.'});
if(prepareOnly){
 save('PREPARED.json',{status:'PREPARED_NOT_COMPILED_NOT_EXECUTED',originalCanonicalId:'controller.unified-standard-input',run,mainFile,headerRoot,
  compiledParts:Object.entries(parts).map(([symbol,code])=>({symbol,sha256:sha(code)})),
  resolvedInputs:[...bytes].map(([name,value])=>({name,path:sourcePath(name),bytes:value.length,sha256:sha(value)})),
  fixtureFile,fixtureSha256:sha(fs.readFileSync(fixtureFile)),runnerSha256:sha(fs.readFileSync(fileURLToPath(import.meta.url))),
  originalFourProfilesNotRun:true,actualCompiles:0,actualExecutions:0,sourceReady:false,
  limits:'Controlled Reader/validated OS payload/diagnostic leaves; actual proof, canonical seqlock, Apply, public Cache/events and final guard. Not full OEM pump/Host/pipe.'});
 console.log(JSON.stringify({status:'PREPARED_NOT_COMPILED_NOT_EXECUTED',run}));return;
}
const vc=process.env.YMCC_VCVARS64??'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat',q=s=>'"'+s+'"';assert(fs.existsSync(vc));const results={};
for(const profile of ['Release','Checked'])for(const diag of [false,true]){const label=profile+(diag?'-diagnostic-on':'-diagnostic-off'),dir=path.join(run,label);fs.mkdirSync(dir);const exe=path.join(dir,'fixture.exe'),cmd=path.join(dir,'build.cmd'),flags=profile==='Release'?'/O2 /MT /DNDEBUG':'/Od /MTd /RTC1 /D_DEBUG';fs.writeFileSync(cmd,calibrationToolchainPreamble(vc)+'set VSLANG=1033\r\ncl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX /permissive- /sdl '+flags+(diag?' /DYMCC_MSI_REPORT_CHAIN_DIAGNOSTIC':'')+' /I'+q(inc)+' '+q(path.join(run,'fixture.cpp'))+' /Fo'+q(path.join(dir,'fixture.obj'))+' /Fe'+q(exe)+'\r\nexit /b %errorlevel%\r\n');let r=child.run('cmd.exe',['/d','/c',cmd],{cwd:dir,windowsHide:true,encoding:'utf8',timeout:60000});fs.writeFileSync(path.join(dir,'build.log'),r.stdout+r.stderr);assert.equal(r.status,0,r.stdout+r.stderr);const linked=temporary?pinInputFrameBuild(dir):null;
linked?.releaseObject();
r=child.run(exe,[],{cwd:dir,windowsHide:true,encoding:'utf8',timeout:15000});fs.writeFileSync(path.join(dir,'results.json'),r.stdout);const j=JSON.parse(r.stdout);assert(r.status===0||r.status===1);results[label]={passed:r.status===0&&j.failures.length===0&&j.cases.length>0&&j.assertions>0&&j.noDeviceIo===true,cases:j.cases.length,assertions:j.assertions,failures:j.failures,exit:r.status,exeSha256:sha(fs.readFileSync(exe))};if(linked){
 assert.equal(results[label].exeSha256,linked.executableSha256);
 const retired=linked.retire(false);
 results[label].retiredBytes=retired.removedObject.bytes+retired.executable.bytes;
}
console.log(label,JSON.stringify(results[label]));}
const mainAfter=fs.readFileSync(mainFile),afterText=mainAfter.toString('utf8');
const physicalAfter=fs.readFileSync(sourcePath('native/physical_source_reader_bridge.h'),'utf8');
const deckAfter=fs.readFileSync(sourcePath('native/neptune_source_runtime.h'),'utf8');
const changedParts=Object.entries(parts).filter(([name,code])=>code&&!(name==='PHYSICAL_READER_SAMPLE'?physicalAfter:['DECK_SAMPLE','DECK_TRIGGERS'].includes(name)?deckAfter:afterText).includes(code)).map(([name])=>name);
const busAfter=extract(afterText,'function','inputCaptureBusTick','native/main.cpp',[]);
const busOrderStable=hasMsiBusCallOrder(busAfter);
assert.deepEqual(changedParts,[],'actual tested source fragments changed');assert(busOrderStable,'actual BUS call order changed');
const changed=files.filter(n=>n!=='native/main.cpp'&&sha(fs.readFileSync(sourcePath(n)))!==sha(bytes.get(n)));
const sourceStability={relatedPartsStable:true,changedParts,busOrderStable,wholeFileChanged:sha(mainAfter)!==sha(bytes.get('native/main.cpp')),sha256AtEnd:sha(mainAfter),dependenciesStable:changed.length===0};const result={passed:Object.values(results).every(r=>r.passed),run,results,sourceChangedDuringRun:changed,sourceStability,noDeviceIo:true,wholePumpExecuted:false,wholeBusExecuted:false,hostExecuted:false,fieldRootCauseProven:false};save('RESULT.json',result);fs.writeFileSync(path.join(out,'LATEST.json'),JSON.stringify(result,null,2)+'\n');console.log(scratch?'Temporary output completed':'Evidence: '+run);process.exitCode=result.passed&&changed.length===0?0:1;

});
