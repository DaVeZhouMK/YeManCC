// Source-extracted regression runner. Compiles/runs only a memory-only fixture.
// Usage: node tools/screen_touchpad_partial_send_selftest.mjs [--out <fresh-directory>] [--baseline <old-screen_touchpads.h>]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {trackChild} from './fixtures/monitor_native_publication.mjs';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';
import {withFreshFixtureOutput,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {publishFreshFixtureReport} from './fixtures/single_fixture_file.mjs';
import {displayOwnerDirectory} from './boot_modes_fixture/harness.mjs';
const toolDir=path.dirname(fileURLToPath(import.meta.url));
const root=path.dirname(toolDir);
const args=process.argv.slice(2),options={};
const usage='Usage: node tools/screen_touchpad_partial_send_selftest.mjs [--out <absolute-fresh-directory>] [--baseline <old-header>] [--source <header>]';
if(args.length===1&&args[0]==='--help')console.log(usage);
else{
 for(let i=0;i<args.length;i+=2){
  const key=args[i],value=args[i+1];
  if(!['--out','--baseline','--source'].includes(key)||!value||value.startsWith('--')||Object.hasOwn(options,key))throw Error(usage);
  if(key==='--out'&&!path.isAbsolute(value))throw Error(usage);
  options[key]=path.resolve(value);
  if(key!=='--out'){
   displayOwnerDirectory(path.dirname(options[key]));
   if(!fs.lstatSync(options[key]).isFile()||path.relative(options[key],fs.realpathSync.native(options[key])))throw Error('Expected local header');
  }
 }
 if(options['--out'])await withFreshFixtureOutput(options['--out'],execute,{boundedOutput:true});
 else await execute();
}

function execute(output){
 const child=trackChild();
 return withHwinfoFixtureOutput(null,'native-scratch',out=>{
  try{test(out,output,child.run);}
  catch(error){
   if(output&&!child.pending())for(const leaf of ['compile.log','binary-imports.txt','results.txt']){
    const file=path.join(out,leaf);
    if(fs.existsSync(file))publishFreshFixtureReport(output,leaf,fs.readFileSync(file,'utf8'));
   }
   throw error;
  }
 },{logCleanup:()=>{},retainScratch:child.pending});
}

function test(out,output,spawnSync){
const {vc,env}=monitorWorkspaceMsvc(out);
const sourcePath=options['--source']||path.join(root,'native/screen_touchpads.h');
const source=fs.readFileSync(sourcePath,'utf8');
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const pieces=[];
function slice(s,start,end,file=sourcePath){const a=s.indexOf(start);if(a<0)throw Error('Missing source anchor: '+start);const b=s.indexOf(end,a+start.length);if(b<0)throw Error('Missing source end: '+end);const text=s.slice(a,b);pieces.push({file,startLine:s.slice(0,a).split('\n').length,endLine:s.slice(0,b).split('\n').length-1,sha256:sha(text)});return text;}
function line(s,start,file=sourcePath){const a=s.indexOf(start);if(a<0)throw Error('Missing line: '+start);const b=s.indexOf('\n',a);const text=s.slice(a,b);pieces.push({file,startLine:s.slice(0,a).split('\n').length,sha256:sha(text)});return text+'\n';}
let generated='// Generated from source anchors without rewriting function bodies. No Windows SDK/API imports.\n';
// The extension is inactive in this original touchpad-only suite. Its real
// shared-key/lifecycle implementation is exercised by the native consumer.
generated+='namespace ymcc::customtouch {struct Editing {bool load()const{return false;}};inline Editing editing;inline UINT_PTR refreshEpoch=1;inline bool ownsKey(WORD)noexcept{return false;}inline void release(){} inline void releaseMapped(){} inline bool finish(bool,bool){return false;}}\nnamespace ymcc::screenpads {\n';
for(const name of ['enum class Mode','enum class SummonPosition','enum class StandaloneSpecialMode','enum class Layout','enum class TouchFeedbackMode','struct Config','inline bool nativePad','inline Mode surfaceMode','struct Action'])generated+=line(source,name);
generated+='inline int touchFeedbackStrength(TouchFeedbackMode){return 0;}\n';
generated+=slice(source,'struct Pad {','// Fixed-size pure state machine');
generated+=slice(source,'class Core {','    struct Projection')+'};\n';
generated+=slice(source,'inline unsigned sentKeys=0;','inline bool initialized=');
generated+='inline Core core;inline std::mutex mutex;inline constexpr ULONG_PTR kInjectedTag=0x594d5450;inline HWND windows[2]{};\n';
generated+='struct FeedbackOnly {void cancel(){}};inline FeedbackOnly feedbackOnlyContacts;struct AutoHide {std::array<UINT32,2> specialContacts{};};inline AutoHide autoHide;\n';
generated+='inline void outputHaptic(const Action&){} inline void buttonsReleaseMapped(){} inline void cursorStop(){} inline void syncOutlineFeedback(){} inline void syncContactVisuals(){} inline void nativeInputCancel(){} inline void buttonsRelease(){} inline void autoHideSync(){}\n';
generated+='inline bool inputTeardown=false;inline bool sharedInputAllowed(){return true;}\n';
generated+=slice(source,'inline void output(const Action& requested) {','// Dual PS surfaces share');
const ownerPath=path.join(root,'native/screen_touchpad_owner.h'),owner=fs.readFileSync(ownerPath,'utf8');
// The in-memory fixture has no display refresh, visibility worker or owner resume timer.
generated+=`
struct OwnerResume {bool observed=false,awaitingPower=false;unsigned clean=0;const char* status="";};
inline OwnerResume ownerResumeRecovery;
struct OwnerRefresh {bool pending=false,idleSuspended=false;};
inline OwnerRefresh ownerDisplayRefresh,displayTransitionFence;
inline bool ownerDisplayReflowInterrupted=false,ownerRebindQueued=false;
inline UINT_PTR ownerLifecycleEpoch=1,padRefreshEpoch=1,buttonRefreshEpoch=1;
enum class DisplayExportPhase {WaitingForPowerReady};
inline void publishOwnerDisplayExport(DisplayExportPhase){}
inline void cancelOwnerDisplayRefresh(bool){}
inline void cancelOwnerResumeRecovery(const char*){}
inline void cancelOwnerVisibilityWork(){}
`+slice(owner,'inline void ownerOnSuspend(','inline bool queueOwnerResumeRebind()',ownerPath)+'}\n';
let baselineSha256=null;
if(options['--baseline']){const file=options['--baseline'],old=fs.readFileSync(file,'utf8');baselineSha256=sha(old);generated+='#define PARTIAL_SEND_HAS_BASELINE 1\nnamespace baseline {using ymcc::screenpads::Action;inline unsigned sentKeys=0;inline bool sentClick=false,dryRun=false;inline unsigned long long injectedCount=0;inline DWORD inputError=0;inline constexpr ULONG_PTR kInjectedTag=0x594d5450;using ymcc::screenpads::outputHaptic;\n'+slice(old,'inline void output(const Action& a) {','inline void releaseMappedState() {',file)+'}\n';}
const include=path.join(out,'screen_touchpad_partial_send_extracted.inc');fs.writeFileSync(include,generated);
const fixture=path.join(toolDir,'screen_touchpad_partial_send_selftest.cpp');
const fixtureText=fs.readFileSync(fixture,'utf8');
if(/#include\s*[<"]windows\.h|LoadLibrary|GetProcAddress/.test(fixtureText+'\n'+generated))throw Error('Memory fixture must not include/load Windows input APIs.');
function run(exe,argv,log,extra={}){const r=spawnSync(exe,argv,{cwd:out,env,encoding:'utf8',windowsHide:true,timeout:90000,...extra});if(log)fs.writeFileSync(path.join(out,log),(r.stdout||'')+(r.stderr||''));if(r.error||r.status!==0)throw Error(`${path.basename(exe)} failed (${r.status}): ${r.error?.message||r.stderr||r.stdout}`);return r.stdout;}
let imports='',compiler='';
const executable=path.join(out,process.platform==='win32'?'screen_touchpad_partial_send_selftest.exe':'screen_touchpad_partial_send_selftest');
if(process.platform==='win32'){
 const dump=path.join(path.dirname(vc),'dumpbin.exe');
 if(!fs.lstatSync(dump).isFile()||path.relative(dump,fs.realpathSync.native(dump)))throw Error('Missing offline import checker');
 run(vc,['/nologo','/std:c++17','/utf-8','/EHsc','/W4','/WX','/O2','/MT','/I'+out,fixture,
  '/Fe:'+executable,'/Fo:'+path.join(out,'fixture.obj'),'/Fd:'+path.join(out,'fixture.pdb')],'compile.log');
 imports=run(dump,['/imports',executable],'binary-imports.txt');
 if(!imports.trim())throw Error('Missing import listing');
 if(/user32\.dll|\bSendInput\b|\bGetAsyncKeyState\b|\bGetForegroundWindow\b/i.test(imports))throw Error('Input API import found; refusing execution.');
 compiler='MSVC /std:c++17 /W4 /WX /O2 /MT';
}else throw Error('Windows workspace toolchain required');
const stdout=run(executable,[],'results.txt');
const match=stdout.match(/SUMMARY (\{[^\n]+\})/);if(!match)throw Error('Missing structured result.');const summary=JSON.parse(match[1]);if(summary.failed!==0||summary.actualOSInput!==false||!Number.isSafeInteger(summary.checks)||summary.checks<37||
 summary.normalTransitions!==524288||summary.faultScenarios!==230400)throw Error('Incomplete or failed touch regression.');
const result={...summary,completedAt:new Date().toISOString(),sourcePath,sourceSha256:sha(source),baselineSha256,sourceUnchangedDuringRun:sha(fs.readFileSync(sourcePath,'utf8'))===sha(source),fixtureSha256:sha(fixtureText),runnerSha256:sha(fs.readFileSync(fileURLToPath(import.meta.url))),extractedSha256:sha(generated),executableSha256:sha(fs.readFileSync(executable)),compiler,safety:{windowsInputHeaders:false,user32Imported:false,explicitInputApiResolution:false,ranProduct:false,actualOSInput:false},observer:'const INPUT*, UINT requested, UINT inserted, DWORD error, bool simulated; noexcept',ownershipContract:'count-based serial prefix, not consumer receipt',extractions:pieces};
if(sha(fs.readFileSync(fixture,'utf8'))!==sha(fixtureText)||sha(fs.readFileSync(include,'utf8'))!==sha(generated)||
 (baselineSha256&&sha(fs.readFileSync(options['--baseline'],'utf8'))!==baselineSha256)||
 !result.sourceUnchangedDuringRun||sha(fs.readFileSync(ownerPath,'utf8'))!==sha(owner))throw Error('Touch source changed during run');
if(output)publishFreshFixtureReport(output,'result.json',JSON.stringify(result,null,2));
console.log(JSON.stringify(result,null,2));

}
