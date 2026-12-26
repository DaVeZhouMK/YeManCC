import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {trackChild} from './fixtures/monitor_native_publication.mjs';
import {pinInputFrameBuild} from './fixtures/baseline_build_storage.mjs';
const child=trackChild(),spawnSync=child.run;
import {fileURLToPath,pathToFileURL} from 'node:url';

// Selected actual native gates/frame/envelope/dispatch blocks, inert transport.
const started=performance.now();
const scriptRepo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const sourceGroup=path.dirname(scriptRepo), mainline=path.dirname(sourceGroup);
const workspace=path.basename(sourceGroup).toLowerCase()==='yemancc-source'&&path.basename(mainline).toLowerCase()==='mainline'
  ? path.dirname(mainline) : scriptRepo;
let repo=scriptRepo, out=null;
let mainFile=null,headerRoot=null,prepareOnly=false,commonHidOnly=false,commonHidRuntimeOnly=false,commonHidRuntimeCase=null;const seenArguments=new Set();
for(let i=2;i<process.argv.length;i++){
 const arg=process.argv[i];assert(!seenArguments.has(arg),'DUPLICATE_ARGUMENT '+arg);seenArguments.add(arg);
 if(arg==='--prepare-only'){prepareOnly=true;continue;}
 if(arg==='--common-hid-only'){commonHidOnly=true;continue;}
 if(arg==='--common-hid-runtime-only'){commonHidRuntimeOnly=true;continue;}
 assert(['--out','--repo','--MainFile','--HeaderRoot','--common-hid-runtime-case'].includes(arg),'UNKNOWN_FRAME_ARGUMENT '+arg);
 const value=process.argv[++i];assert(value&&!value.startsWith('--'),'EMPTY_FRAME_ARGUMENT '+arg);
 if(arg==='--out')out=value;else if(arg==='--repo')repo=path.resolve(value);
 else if(arg==='--MainFile')mainFile=path.resolve(value);else if(arg==='--common-hid-runtime-case')commonHidRuntimeCase=value;else headerRoot=path.resolve(value);
}
mainFile??=path.join(repo,'native/main.cpp');headerRoot??=path.join(repo,'native');
assert(!(commonHidOnly&&commonHidRuntimeOnly),'MUTUALLY_EXCLUSIVE_COMMON_HID_PROJECTIONS');
assert(!commonHidRuntimeCase||commonHidRuntimeOnly,'RUNTIME_CASE_REQUIRES_RUNTIME_PROJECTION');

// An explicit --out keeps evidence for orchestrators. Default runs own just
// one temporary tree; neither mode may redirect output through a junction.
function checkedOutput(raw){
 const root=path.parse(raw).root;
 assert(!root||(path.isAbsolute(raw)&&/^[A-Za-z]:[/\\]$/.test(root)),'UNSUPPORTED_FRAME_OUTPUT_ROOT');
 const parts=raw.slice(root.length).split(/[\\/]/);
 assert(parts.every(p=>p&&!/[ .]$/.test(p)&&!/[<>:"|?*%&^!\x00-\x1f]/.test(p)&&
    !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(\.|$)/i.test(p)),
   'UNSUPPORTED_FRAME_OUTPUT_PATH');
 const absolute=path.resolve(raw), rel=path.relative(workspace,absolute);
 assert(rel&&rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel),'FRAME_OUTPUT_OUTSIDE_WORKSPACE');
 for(let parent=absolute;;parent=path.dirname(parent)){
  const stat=fs.lstatSync(parent,{throwIfNoEntry:false});
  if(stat)assert(stat.isDirectory()&&!stat.isSymbolicLink()&&
     path.relative(fs.realpathSync.native(parent),parent)==='', 'FRAME_OUTPUT_REPARSE_OR_NON_DIRECTORY');
  if(path.dirname(parent)===parent)break;
 }
 return absolute;
}
function latestIn(directory){
 const target=path.join(checkedOutput(directory),'LATEST.json');
 const stat=fs.lstatSync(target,{throwIfNoEntry:false});
 if(stat)assert(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&
    path.relative(fs.realpathSync.native(target),target)==='', 'FRAME_OUTPUT_LATEST_LINK_OR_NON_FILE');
 return target;
}
const evidenceRetained=out!==null;
import {withCalibrationRun} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import {withFrameOutput} from './fixtures/hwinfo_fixture_output.mjs';
const allocate=run=>evidenceRetained
 ? withFrameOutput(checkedOutput(out),dir=>run(path.resolve(dir)))
 : withCalibrationRun(workspace,true,run,()=>!child.pending());
await allocate(async scratch=>{
out=scratch;
if(evidenceRetained)latestIn(out);
if(commonHidRuntimeOnly){
 const {runCommonHidRuntime,win5KeptWakeCase}=await import(new URL('./lib/common_hid_runtime_fixture.mjs',import.meta.url).href);
 assert(commonHidRuntimeCase!==win5KeptWakeCase||!seenArguments.has('--MainFile'),'WIN5_KEPT_WAKE_DOES_NOT_CONSUME_MAIN_FILE');
 const inherited=commonHidRuntimeCase===win5KeptWakeCase&&process.env.YMCC_SIM_GLOBAL_RUN==='1';
 const inheritedDeadlineEpochMs=inherited?Number(process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS):undefined;
 const result=await runCommonHidRuntime({repo,out,mainFile,headerRoot,prepareOnly,runtimeCase:commonHidRuntimeCase??'all',inheritedDeadlineEpochMs});
 console.log(JSON.stringify({status:result.status,run:result.run,evidenceRetained}));return;
}
const candidateFixture=path.join(path.dirname(fileURLToPath(import.meta.url)),'fixtures/input_frame_submission_fixture.cpp');
const sourcePath=name=>name==='tools/input_frame_submission_selftest.mjs'?fileURLToPath(import.meta.url):name==='tools/fixtures/input_frame_submission_fixture.cpp'?path.join(path.dirname(fileURLToPath(import.meta.url)),'fixtures/input_frame_submission_fixture.cpp'):name==='native/main.cpp'?mainFile:
 name==='tools/input_frame_submission_selftest.mjs'?fileURLToPath(import.meta.url):
 name==='tools/fixtures/input_frame_submission_fixture.cpp'?candidateFixture:
 name.startsWith('native/')&&fs.existsSync(path.join(headerRoot,path.basename(name)))?path.join(headerRoot,path.basename(name)):path.join(repo,name);
const {calibrationToolchainPreamble}=await import(pathToFileURL(path.join(repo,'tools/fixtures/hc_reviewed_calibration/toolchain.mjs')).href);
const {controllerInputFixtureInputs,snapshotControllerInputFixture}=await import(pathToFileURL(path.join(repo,'tools/lib/hc_controller_input_fixture.mjs')).href);
const {extract}=await import(pathToFileURL(path.join(repo,'tools/fixtures/msi_owned_return_retired_io/source-binding.mjs')).href);
fs.mkdirSync(out,{recursive:true});
checkedOutput(out);
const run=evidenceRetained?fs.mkdtempSync(path.join(out,new Date().toISOString().replace(/[:.]/g,'-')+'-')):path.join(out,'frame');
if(!evidenceRetained)fs.mkdirSync(run);
const inc=path.join(run,'source');fs.mkdirSync(inc);
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const save=(n,j)=>fs.writeFileSync(path.join(run,n),JSON.stringify(j,null,2)+'\n');
function publishLatest(receipt){
 const destination=latestIn(out);
 const staging=path.join(checkedOutput(run),'.latest-staged.json');
 fs.writeFileSync(staging,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
 fs.renameSync(staging,destination);
}
const identity=p=>({path:fs.realpathSync(p),bytes:fs.statSync(p).size,sha256:sha(fs.readFileSync(p))});
let phase='freeze';
try{
const headerNames=['native/sony_dual_surface.h','native/sony_dual_motion.h','native/neptune_gamepad.h','native/neptune_input_protocol.h','native/input_frame_submission.h','native/touch_haptic_dispatch.h','native/game_feedback_receipt.h','native/controller_hid_source_lane.h',
  'native/input_host_recovery_health.h','native/controller_axis_calibration.h','native/win5_menu_shortcut_policy.h',
  'native/windows_motion_submission.h','native/legion_motion_source.h','native/virtual_output_status.h',
  'native/controller_persona.h','native/canonical_frame_fingerprint_memo.h','native/msi_virtual_report_diagnostic.h','native/input_host_shared_power.h','native/input_host_compact_frame_reply.h','native/sleep_power_state.h','native/sleep_power_observation.h','native/sleep_power_revocation.h','deps/json/json.hpp'];
const names=['tools/fixtures/unified_controller_input/before.json','tools/fixtures/unified_controller_input/fixture.inc',
  ...controllerInputFixtureInputs,...headerNames,'native/sony_dual_virtual.h','native/sony_dual_feedback.h','native/virtual_switch_verification_runtime.h','native/screen_touchpads.h','native/main.cpp','tools/fixtures/input_frame_submission_fixture.cpp',
  'tools/input_frame_submission_selftest.mjs','tools/fixtures/msi_owned_return_retired_io/source-binding.mjs'];
const bytes=new Map(names.map(n=>[n,fs.readFileSync(sourcePath(n))]));
const main=bytes.get('native/main.cpp').toString('utf8').replace(/\r\n/g,'\n');
const bindings=[];
const uiPath='native/virtual_controller_ui_output_runtime.h';bytes.set(uiPath,fs.readFileSync(sourcePath(uiPath)));
const uiSource=bytes.get(uiPath).toString('utf8').replace(/\r\n/g,'\n');
const axisPath='native/controller_axis_calibration_runtime.h';
bytes.set(axisPath,fs.readFileSync(sourcePath(axisPath)));
const axis=bytes.get(axisPath).toString('utf8').replace(/\r\n/g,'\n');
const uiSymbols=new Set(['FocusFrameContent','focusIsolationNeutralContent','focusIsolationAssembleFrame','focusIsolationBuildTypedSubmitText']);
const fn=n=>extract(uiSymbols.has(n)?uiSource:main,'function',n,uiSymbols.has(n)?uiPath:'native/main.cpp',bindings);
const struct=n=>extract(uiSymbols.has(n)?uiSource:main,'struct',n,uiSymbols.has(n)?uiPath:'native/main.cpp',bindings);
function block(text,label,a,b){
  const i=text.indexOf(a),j=text.indexOf(b,i);assert(i>=0&&j>i,label);
  const s=text.slice(i,j);bindings.push({symbol:label,sha256:sha(s),exact:true});return s;
}
const submit=fn('inputHostSubmitPad'),request=fn('inputHostRequestPreparedLocked');
const diagRuntime='native/msi_virtual_report_diagnostic_runtime.h';
let diagnosticSuffixLeaf='/* No append leaf in selected request. */';
if(request.includes('inputHostMsiReportDiagnosticExtendRequest(command, requestText)')){
  const diagBytes=fs.readFileSync(sourcePath(diagRuntime));bytes.set(diagRuntime,diagBytes);
  diagnosticSuffixLeaf='#define YMCC_FIXTURE_HAS_DIAGNOSTIC_SUFFIX 1\n'+extract(
    diagBytes.toString('utf8').replace(/\r\n/g,'\n'),'function','inputHostMsiReportDiagnosticAppendOptional',diagRuntime,bindings);
}
const hasPowerOfferSuffix=request.includes('if(publicPowerOfferHeader)');
const readState=fn('gamepadReadStateUnlocked');
const evaluate=fn(main.includes('static void gamepadEvalImpl(')?'gamepadEvalImpl':'gamepadEval');
const context=struct('InputFrameSubmission')+'\nstatic thread_local InputFrameSubmission* t_inputFrameSubmission=nullptr;\n'+
  struct('InputFrameSubmissionScope')+'\n'+struct('GameFeedbackFrameDispatchScope')+'\n'+struct('InputHostRequestPowerScope');
const current=fn('inputHostFrameSubmissionCurrent');
const beforeClassifier=JSON.parse(bytes.get('tools/fixtures/unified_controller_input/before.json').toString('utf8'));
assert.equal(sha(beforeClassifier.code),beforeClassifier.codeSha256,'fixed before-classifier bytes');
const screenSource=bytes.get('native/screen_touchpads.h').toString('utf8').split(String.fromCharCode(13)).join('');
const screenContact=extract(screenSource,'struct','Contact','native/screen_touchpads.h',bindings);
const screenSnapshot=extract(screenSource,'struct','Snapshot','native/screen_touchpads.h',bindings);
const screenJson=extract(screenSource.replace('inline Json snapshotJson(', 'static Json snapshotJson('),
 'function','snapshotJson','native/screen_touchpads.h',[]).replace('static Json snapshotJson(', 'inline Json snapshotJson(');
assert(screenSource.includes(screenJson),'EXACT_ACTUAL_SCREEN_JSON');
bindings.push({symbol:'actual inline snapshotJson',file:'native/screen_touchpads.h',sha256:sha(screenJson),exact:true});
const compactControlDeclarations=['static std::string g_inputHostFrameReplyBinding;','static bool g_inputHostCompactFrameRequest = false;'];
assert(compactControlDeclarations.every(value=>main.includes(value)),'ACTUAL_COMPACT_CONTROL_DECLARATIONS');
const dualVirtual=bytes.get('native/sony_dual_virtual.h').toString('utf8').replace(/\r\n/g,'\n');
const dualFeedback=bytes.get('native/sony_dual_feedback.h').toString('utf8').replace(/\r\n/g,'\n');
const switchRuntime=bytes.get('native/virtual_switch_verification_runtime.h').toString('utf8').replace(/\r\n/g,'\n');
const parts={
  ACCEPTED_SOURCE:block(switchRuntime,'switch accepted source type','struct AcceptedSource {','// VC-ROG-OFF-BASELINE-'),
  ACCEPTED_GUARD:block(switchRuntime,'actual switch ticket and current-source acceptance','static bool readCurrent(','static bool acceptedSourceCurrentLocked('),
  HEALTH_DURATION:main.match(/^static constexpr ULONGLONG kRecoveryHealthyCompleteMs = \d+;$/m)?.[0],
  DUAL_GATES:block(dualVirtual,'actual Sony trigger and surface ownership','struct TriggerGate {','inline void retire()'),
  DUAL_EFFECTS:block(dualFeedback,'actual Sony effects eligibility','inline bool currentFrame(const InputFrameSubmission& f)','inline void accepted('),
  DUAL_PROOF:block(submit,'actual Sony motion proof','    bool dualMotion=false;','    bool accepted = false;'),
  TRANSPORT_TYPES:[block(screenSource,'original touch transport reasons','enum class NativeTransportReason :','inline const char* nativeTransportReasonName'),
    extract(screenSource,'struct','NativeTransportObservation','native/screen_touchpads.h',bindings)].join('\n'),
  TOUCH_READY:block(submit,'transport before device merge','        const ymcc::screenpads::NativeTransportObservation touchTransport{','        frameContent.touchpads=ymcc::screenpads::snapshot('),
  DUAL_MERGE:block(submit,'actual Sony pre-serialization merge','        if(frameSubmission.sample.sonyRevision) {\n            const auto* dualPersona=', '        effectiveContent.touchpads=frameContent.touchpads;'),
  HEALTH_SOURCE:fn('inputHostRecoveryHealthSource'),
  UI_NEUTRAL:block(submit,'actual foreground neutral proof','                bool expectedUiNeutral = false;', '                const bool currentSourceAccepted='),
  SCREENPAD_TYPES:[screenContact,screenSnapshot,screenJson].join(String.fromCharCode(10)),
  FAST_RECEIPT:struct('InputHostFastReceipt'),
  COMPACT_GLOBALS:compactControlDeclarations.join(String.fromCharCode(10)),
  UNIFIED_CONTROLLER_INPUT:bytes.get('tools/fixtures/unified_controller_input/fixture.inc').toString('utf8'),
  HARDWARE_TLS:main.match(/^static thread_local bool t_inputHostRequestHardwareRequired=false;\r?$/m)?.[0],CONTEXT:context,SNAPSHOT_TYPE:struct('InputCaptureGamepadSnapshot')+'\n'+struct('CommonControllerHidRead'),POWER_WRITER:fn('sgVirtualWriterAllowedNow'),
  COMMON_SOURCE_SCOPE:struct('CommonFrameSourceScope'),
  ADAPTERS:[fn('inputCaptureBindStandardInput'),...(main.includes('inputCapturePublishedReadBinding(')?['#define FRAME_HAS_STAMPED_READ_BINDING 1',fn('inputCaptureReadBindingOrdinal'),fn('inputCapturePublishedReadBinding')]:[]),fn('inputHostPhysicalPublicationSourceAdmitted'),fn('inputHostFrameSubmissionSample'),current,
    fn('inputHostFrameSubmissionNote'),fn('inputHostWindowsMotionSubmissionCurrent'),fn('inputHostFrameSharedPowerCurrent'),fn('inputHostFrameSubmissionMayIssue'),fn('inputHostFrameSubmissionRequestCurrent'),
    beforeClassifier.code.replace('inputHostFrameSubmissionSample(', 'inputHostFrameSubmissionSampleBeforeUnified(')].join('\n'),
  PERSONA:[fn('inputHostConfiguredPersona'),fn('inputHostPersona'),fn('inputHostProfileIdentityOf'),fn('inputHostProfileIdentity'),
    fn('inputHostBoundOrCurrentPersona'),fn('inputHostBoundOrCurrentProfileIdentity'),fn('inputHostProtocolPowerGenerationLocked')].join('\n'),
  ENVELOPE:[block(main,'actual protocol constants','static constexpr const char* kInputHostProtocolConfigHash =','// Approved upstream HIDMaestro'),
    fn('inputHostEnvelopeLocked')].join('\n'),
  SERIALIZERS:[block(main,'actual number cache and formatting','class C6aNumberTextCache {','static void c6aAppendEscaped'),
    block(main,'actual escaping overloads','static void c6aAppendEscaped(std::string& out, const std::string& value)','static void c6aAppendUInt'),
    fn('c6aAppendUInt'),fn('c6aAppendInt'),fn('c6aAppendJsonValue'),fn('focusIsolationBuildTypedSubmitText')].join('\n'),
  HASH:[fn('inputHostCryptoProvider'),fn('inputHostSha256'),fn('inputHostCanonicalFrameHash')].join('\n'),
  NORMALIZE_AXIS:fn('inputHostNormalizeAxis'),
  SNAPSHOT_GUIDE:block(readState,'actual physical snapshot and Guide capture','        g_inputCaptureGamepadSnapshot = {live, pad, dualVirtual?4u:g_xinputPrimarySlot, admittedMask, std::string(inputSource)};','        g_inputCaptureGamepadSnapshot.readAttemptSequence='),
  GUIDE_ASSEMBLY:block(submit,'actual Guide composition before final frame','    XINPUT_GAMEPAD outputPad = pad;','    // G19/HC parity:'),
  TRIGGER_FALLBACK:block(submit,'actual combined trigger projection before fresh neutral','    XINPUT_GAMEPAD calibrationPad = rawPad;','    // HC does not publish a non-neutral target'),
  OPENING_CHECK:[main.match(/^static constexpr int kInputHostFreshNeutralFramesRequired = \d+;$/m)[0],
    main.match(/^static constexpr int kInputStickCenterDeadzone = \d+;$/m)[0],
    fn('inputCanonicalizeStickAxis'),fn('inputCanonicalizeGamepad'),fn('inputHostFreshNeutralReady')].join('\n'),
  AXIS_RUNTIME:[block(axis,'calibration source facts','using Math =','static bool same('),
    block(axis,'calibration device key and power binding','template<class Sample>\nstatic Binding binding(','static json bindingJson('),
    block(axis,'read original axes','static Raw raw(','static double axis('),
    block(axis,'immutable calibration input','struct Profile {','static std::mutex refreshMx;'),
    block(axis,'bound calibration and trigger correction','struct Effective {','static void noteAccepted(')].join('\n'),
  AXIS_EFFECTIVE:block(submit,'actual applied calibration and frame identity','    const auto axisCalibration = axisCalibrationRuntime::effective(','    const FocusStickBlend blend ='),
  TRIGGER_SELECTION:block(submit,'actual raw and normalized trigger selection','    const auto axisOutputLt=','    // 7.52 P1-T1'),
  UI_SOURCE_FIELD:block(evaluate,'actual neutral-admission source diagnostic','            {"source",','            {"buttonNeutral",'),
  FRAME:struct('FocusFrameContent')+'\n'+fn('focusIsolationNeutralContent')+'\n'+fn('focusIsolationAssembleFrame'),
  FRAME_CONTENT:block(submit,'actual standard frame content assignments','    FocusFrameContent frameContent;','    // 背键屏蔽同样经生产函数'),
  SETUP:block(submit,'normal frame original ticket scope','    // Bind normal BUS input','    // OFF revokes normal BUS'),
  POWER:block(submit,'initial normal-frame power admission','    const bool powerAdmitted =','    if (!powerAdmitted)'),
  NORMALIZE:block(submit,'stale source normalization and exact source-neutral publication bypass','        frameSubmission.powerScope=','        inputHostRecoveryHealthObserveLocked'),
  FRESH_WAIT:block(submit,'opening wait preserves explicit stale-source neutral cleanup','    if (!msiNeutralCleanup && !frameSubmission.sourceNeutralized','        ymcc::screenpads::observeNativeTransport'),
  ACCEPTED_NOTE:block(submit,'log recovery only after accepted current frame','                if(t_inputFrameSubmission && !frameSubmission.sourceNeutralized)','                firstFrame = fastReceipt.used'),
  HOST_READY:block(submit,'final Host readiness','        const bool hostFrameReady =','        const ymcc::screenpads::NativeTransportObservation'),
  ASSEMBLY:block(submit,'effective full neutral assembly','    FocusFrameContent effectiveContent =','    // B1：hash / motionProof'),
  LEGACY_PAYLOAD:block(submit,'actual legacy frame metadata and request dispatch','            const auto submitFrameLegacy =','            bool frameTextReady = false;'),
  LEGACY_ENVELOPE:block(request,'actual legacy envelope merge and serialization','        json request = inputHostEnvelopeLocked(command, false);','        if (ymcc::inputChainCommand::supported(command))'),
  PREPARED_ENVELOPE:block(request,'actual prepared text ownership and selection',
    request.includes('struct PreparedSuffixRestore')?'    std::string ownedRequestText;':'    std::string requestText;',
    '    } else {'),
  REQUEST_ID_BINDING:request.includes('std::string ownedRequestId;')
    ? block(request,'actual prepared request ID borrow','    const std::string& requestIdValue =','    // Include the original authenticated offer')
    : '/* Selected request owns its ID inside the envelope branches. */',
  DIAGNOSTIC_SUFFIX_LEAF:diagnosticSuffixLeaf,
  HAS_POWER_OFFER_SUFFIX:hasPowerOfferSuffix?'#define YMCC_FIXTURE_HAS_POWER_OFFER_SUFFIX 1':'/* No public offer in selected request. */',
  POWER_OFFER_SUFFIX:hasPowerOfferSuffix?block(request,'actual public power offer suffix and budget refusal',
    '    if(publicPowerOfferHeader){','    // GP-XBOX-2（裁决 §4）'): '/* No public offer in selected request. */',
  COMPACT_REPLY_SUFFIX:block(request,'actual compact reply token envelope suffix and pre-pipe refusal',
    '    const std::string* requestedReplyBinding = nullptr;','    if (std::strcmp(command, "SUBMIT_FRAME") != 0) recoverySnapNoteCommand(command);'),
  DISPATCH:block(submit,'actual prepared/legacy dispatch',"            if(dualEffects && frameTextReady && !frameRequestText.empty()",'\n#ifdef YMCC_MSI_REPORT_CHAIN_DIAGNOSTIC'),
  RESULT_NEUTRAL:submit.match(/^    result\["focusIsolationSemanticNeutral"\] = semanticNeutral;$/m)?.[0],
  REPORT_NEUTRAL:main.match(/^    publishedSemanticNeutral=hostFrame\.value\("focusIsolationSemanticNeutral",submitNeutral\);$/m)?.[0],
  NOFAULT:block(submit,'context retirement response branch','                // Context retirement is not a Host fault.','            } else {\n                // 跳过原因计数'),
  PRE_ENVELOPE:request.match(/^    if\(!inputHostFrameSubmissionRequestCurrent\(command,responseOut,"before-envelope"\)\)return false;$/m)?.[0],
  PRE_PIPE:request.match(/^    if\(connected&&!inputHostFrameSubmissionRequestCurrent\(command,responseOut,"before-pipe-write"\)\)return false;$/m)?.[0]
};
assert(parts.PRE_ENVELOPE&&parts.PRE_PIPE);
const actualWrite=/const bool written = connected &&(?: \(!ioDeadline\|\|writeBudget\) &&)? inputHostPipeIo\(/.exec(request);
assert(actualWrite,'actual bounded pipe write required');
assert(request.indexOf(parts.PRE_PIPE)>request.indexOf('inputHostWaitClientLocked(')&&request.indexOf(parts.PRE_PIPE)<actualWrite.index);
assert(!/lock_guard|unique_lock|Snapshot\(/.test(current),'Current frame gates must not nest a new mutex');
for(const n of headerNames)fs.writeFileSync(path.join(inc,path.basename(n)),bytes.get(n));
let fixture=bytes.get('tools/fixtures/input_frame_submission_fixture.cpp').toString('utf8');
const controllerFixture=snapshotControllerInputFixture(repo,path.join(run,'controller-input'));fixture=controllerFixture.preamble+fixture;
parts.DECK_GUIDE_CHECK=parts.GUIDE_ASSEMBLY;
for(const[k,v]of Object.entries(parts)){assert(v,'Missing '+k);assert.equal(fixture.split('@@'+k+'@@').length,2,k);fixture=fixture.replace('@@'+k+'@@',()=>v);}
assert(!/@@\w+@@/.test(fixture));fs.writeFileSync(path.join(run,'fixture.cpp'),fixture);
save('source-binding.json',{repo,sourceHashes:Object.fromEntries([...bytes].map(([n,b])=>[n,sha(b)])),extracted:bindings,
  transport:'Inert sink after real pre-envelope/pre-write guards and real dispatch expression; whole inputHostSubmitPad/request and actual pipe IO are not compiled.',
  frame:'Actual binder, frame content assignments, complete focus neutral/assembly/typed serializer and actual legacy envelope merge.',
  boundaryInputs:'OS, source device observations, profile publication, motion and blend outputs are fixture inputs. Opening readiness is real in trigger opening cases only. Actual correction math and submit guards, not a complete OnGamepad replay.',noHardware:true});
if(prepareOnly){
 save('PREPARED.json',{status:'PREPARED_NOT_COMPILED_NOT_EXECUTED',originalCanonicalId:'controller.unified-standard-input',
  mainFile,headerRoot,run,compiledParts:Object.entries(parts).map(([symbol,code])=>({symbol,sha256:sha(code)})),
  resolvedInputs:[...bytes].map(([name,value])=>({name,path:sourcePath(name),bytes:value.length,sha256:sha(value)})),
  generatedFixture:identity(path.join(run,'fixture.cpp')),actualCompiles:0,actualExecutions:0,originalFourProfilesNotRun:true,
  actualWindowsEventsPrepared:true,noDeviceIo:true,fullParentExecuted:false,sourceReady:false});
 console.log(JSON.stringify({status:'PREPARED_NOT_COMPILED_NOT_EXECUTED',run,evidenceRetained}));return;
}
const vc=process.env.YMCC_VCVARS64??'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
assert(fs.existsSync(vc));const results={};
const quote=s=>{assert(!/["\r\n%]/.test(s));return '"'+s+'"';};
const temporary=path.join(run,'temporary');fs.mkdirSync(temporary);
const childEnv={...process.env,TEMP:temporary,TMP:temporary,TMPDIR:temporary,ESBUILD_TEMP_DIR:temporary,NODE_DISABLE_COMPILE_CACHE:'1'};
for(const variable of ['CL','_CL_','LINK','_LINK_','NODE_OPTIONS','NODE_COMPILE_CACHE','NODE_V8_COVERAGE'])delete childEnv[variable];
const tools=new Map([[process.execPath,identity(process.execPath)],[vc,identity(vc)]]);
phase='build-and-execute';
for(const profile of ['Release','Checked'])for(const diag of [false,true]){
  const label=profile+(diag?'-diagnostic-on':'-diagnostic-off'),dir=path.join(run,label);fs.mkdirSync(dir);
  const exe=path.join(dir,'fixture.exe'),cmd=path.join(dir,'build.cmd');
  const flags=profile==='Release'?'/O2 /MT /DNDEBUG':'/Od /MTd /RTC1 /D_DEBUG';
  fs.writeFileSync(cmd,calibrationToolchainPreamble(vc)+'set VSLANG=1033\r\nwhere cl > '+quote(path.join(dir,'cl-path.txt'))+'\r\n'+
    'cl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX /permissive- /sdl /showIncludes '+flags+
    (diag?' /DYMCC_MSI_REPORT_CHAIN_DIAGNOSTIC':'')+(commonHidOnly?' /DYMCC_COMMON_HID_DIRECTED':'')+' /I'+quote(inc)+' '+quote(path.join(run,'fixture.cpp'))+
    ' /Fo'+quote(path.join(dir,'fixture.obj'))+' /Fe'+quote(exe)+' /link /VERBOSE:LIB advapi32.lib\r\nexit /b %errorlevel%\r\n');
  let r=spawnSync('cmd.exe',['/d','/c',cmd],{cwd:dir,env:childEnv,encoding:'utf8',timeout:60000});
  fs.writeFileSync(path.join(dir,'build.log'),(r.stdout??'')+(r.stderr??''));if(r.status!==0&&!evidenceRetained){
    const lines=(String(r.stdout??'')+'\n'+String(r.stderr??'')).split(/\r?\n/);
    const diagnostics=lines.filter(line=>/\b(?:warning|error|fatal error)\s+[A-Z]+\d+/i.test(line));
    console.error((diagnostics.length?diagnostics.slice(0,12):lines.slice(-10)).join('\n').slice(0,4096));
  }
  assert.equal(r.status,0,'Execution/build failed: '+label+(evidenceRetained?' see '+dir:''));
  const cl=fs.readFileSync(path.join(dir,'cl-path.txt'),'utf8').trim().split(/\r?\n/)[0];
  for(const p of [cl,...['link.exe','c1xx.dll','c2.dll','mspdb140.dll'].map(n=>path.join(path.dirname(cl),n))])if(fs.existsSync(p))tools.set(p,identity(p));
  const dependencies=new Map();
  for(const line of r.stdout.split(/\r?\n/)){
    if(/\(\d+(?:,\d+)?\):/.test(line))continue;
    const match=line.match(/([A-Za-z]:[\\/].+)$/);if(!match)continue;
    const p=match[1].trim().replace(/:$/,'');if(fs.existsSync(p)&&fs.statSync(p).isFile())dependencies.set(p,identity(p));
  }
  assert(dependencies.size>10,'Compiler must report actual include/dependency files');
  fs.writeFileSync(path.join(dir,'dependencies.json'),JSON.stringify([...dependencies.values()],null,2)+'\n');
  const linked=evidenceRetained?null:pinInputFrameBuild(dir);
  linked?.releaseObject();
  r=spawnSync(exe,[],{cwd:dir,env:childEnv,encoding:'utf8',timeout:15000});
  fs.writeFileSync(path.join(dir,'results.json'),r.stdout??'');fs.writeFileSync(path.join(dir,'execute.stderr.log'),r.stderr??'');
  if(r.status!==0&&!evidenceRetained){
    const lines=(String(r.stdout??'')+'\n'+String(r.stderr??'')).split(/\r?\n/);
    const diagnostics=lines.filter(line=>/\b(?:warning|error|fatal error)\s+[A-Z]+\d+/i.test(line));
    console.error((diagnostics.length?diagnostics.slice(0,12):lines.slice(-10)).join('\n').slice(0,4096));
  }
  assert.equal(r.status,0,'Execution/build failed: '+label+(evidenceRetained?' see '+dir:''));const j=JSON.parse(r.stdout);assert.equal(j.failures.length,0);
  assert(j.issuedCommands.length>0,'Actual issued envelopes required');
  const issuedPath=path.join(dir,'issued-submit-frames.jsonl');
  fs.writeFileSync(issuedPath,j.issuedCommands.map(row=>JSON.stringify(row)+'\n').join(''));
  results[label]={passed:true,cases:j.cases.length,assertions:j.assertions,exe:identity(exe),issued:identity(issuedPath),issuedCount:j.issuedCommands.length};
  if(linked){
    assert.equal(results[label].exe.sha256,linked.executableSha256);
    const retired=linked.retire(false);
    results[label].retiredBytes=retired.removedObject.bytes+retired.executable.bytes;
  }
  const sony=j.cases.filter(row=>row.name.startsWith('sony-dual/'));
  results[label].sony={cases:sony.length,assertions:sony.reduce((n,row)=>n+row.assertions,0)};
  console.log(label+': '+JSON.stringify(results[label]));
}
save('tool-identities.json',[...tools.values()]);
phase='verify-source';
const liveMain=fs.readFileSync(mainFile,'utf8').replace(/\r\n/g,'\n');
const liveUi=fs.readFileSync(sourcePath(uiPath),'utf8').replace(/\r\n/g,'\n');
const checkedDefinitions=bindings.filter(b=>b.kind).map(b=>{
  const code=extract(b.file===uiPath?liveUi:b.file==='native/main.cpp'?liveMain:fs.readFileSync(sourcePath(b.file),'utf8').replace(/\r\n/g,'\n'),b.kind,b.symbol,b.file,[]);
  return {symbol:b.symbol,file:b.file,compiledSha256:b.sha256,currentSha256:sha(code),same:sha(code)===b.sha256};
});
const changedRelated=checkedDefinitions.filter(b=>!b.same),reportNeutralStable=liveMain.includes(parts.REPORT_NEUTRAL);
save('current-fragments.json',{checkedDefinitions,changedRelated,reportNeutralStable});
const sourceChanged=[...bytes.keys()].filter(n=>sha(fs.readFileSync(sourcePath(n)))!==sha(bytes.get(n)));
assert.equal(changedRelated.length,0,'Compiled source definitions changed during run');assert(reportNeutralStable,'Published-neutral expression changed');
assert.equal(sourceChanged.length,0,'Source or fixture dependencies changed during run');
const issuedSource=results['Release-diagnostic-off'].issued.path;
const issued=path.join(run,'issued-submit-frames.jsonl');fs.copyFileSync(issuedSource,issued);
const summary={passed:true,status:'PASS_SELECTED_SCOPE',run,results,sourceChangedDuringRun:sourceChanged,
  sourceMainSha256:sha(bytes.get('native/main.cpp')),node:identity(process.execPath),
  issuedCommands:identity(issued),issuedCommandsFrom:'Release-diagnostic-off',
  exactFragmentsOnly:true,noDeviceIo:true,noHostOrSdkExecuted:true,noPipeIo:true,
  currentMainlineSubmitRequestFunctionsSha256:sha(submit+request),relatedDefinitionsStable:true,
  fullPhysicalToConsumerAcceptance:false,elapsedMs:performance.now()-started};
save('RESULT.json',summary);publishLatest(summary);
if(!commonHidOnly)console.log(JSON.stringify({sourceMainSha256:summary.sourceMainSha256,fixtureSha256:sha(fixture),relatedDefinitionsStable:true,elapsedMs:summary.elapsedMs}));
console.log(evidenceRetained?'Evidence: '+run:'Temporary evidence removed on exit');
}catch(error){
  const receipt={passed:false,status:'FAIL',run,phase,error:String(error.stack??error),elapsedMs:performance.now()-started};
  save('FAILURE.json',receipt);publishLatest(receipt);
  console.error(receipt.error);process.exitCode=1;
}
});
