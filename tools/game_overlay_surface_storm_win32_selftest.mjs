import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';import {extract} from './fixtures/legion_motion_consumer/extract_main.mjs';
const root=process.cwd(),args=process.argv.slice(2);
const negativeControls=new Map([
 ['skip-overlay-isolation',{replacement:'if(g_gameOverlay.active())return false;',failure:'show publishes the current ordinary isolation request once'}],
 ['force-overlay-isolation',{replacement:'if(g_gameOverlay.active())return true;',failure:'disabling ordinary isolation must leave navigation working without output takeover'}],
]);
if(![2,4].includes(args.length)||args[0]!=='--out'||!path.isAbsolute(args[1])||
 (args.length===4&&(args[2]!=='--mutation'||!negativeControls.has(args[3]))))throw Error('Use --out absolute-new-directory [--mutation skip-overlay-isolation|force-overlay-isolation]');
const mutation=args[3]??null,negativeControl=negativeControls.get(mutation);
const out=args[1];if(fs.existsSync(out))throw Error('Existing evidence');fs.mkdirSync(out,{recursive:true});
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),inputs=[],seen=new Set();
function copy(file,copyAs){file=path.resolve(file);if(seen.has(file))return;seen.add(file);const bytes=fs.readFileSync(file),destination=path.join(out,'source',copyAs||path.relative(root,file));fs.mkdirSync(path.dirname(destination),{recursive:true});fs.writeFileSync(destination,bytes);inputs.push({path:file,frozen:destination,sha256:hash(bytes)});for(const [,include] of bytes.toString('utf8').matchAll(/^\s*#include\s+"([^"]+)"/gm)){if(['surface-consumers.inc','ordinary-hide.inc','editor-width-consumers.inc','summon-consumer.inc','finalize-consumer.inc','public-power-consumers.inc','window-overlay-prelude.inc','overlay-input-consumer.inc','overlay-route-consumers.inc','window-feedback-consumer.inc','overlay-syscommand-dispatch.inc'].includes(include))continue;const found=[path.join(path.dirname(file),include),path.join(root,'native',include),path.join(root,'deps/json',include)].find(f=>fs.existsSync(f));if(!found)throw Error('Missing include '+include);copy(found);}}
copy(path.join(root,'tools/fixtures/game_overlay_surface_storm_win32.cpp'));copy(path.join(root,'deps/json/json.hpp'));
const file=path.join(root,'native/game_overlay_surface.h'),bytes=fs.readFileSync(file),source=bytes.toString('utf8');fs.writeFileSync(path.join(out,'surface.source.h'),bytes);
const symbols=['gameOverlaySurfaceDismiss','gameOverlaySurfacePeerOccluded','gameOverlaySurfaceRestore','gameOverlaySurfacePrepareMainShow','gameOverlaySurfaceProc','gameOverlayMainPresented','gameOverlaySurfaceShow','gameOverlaySurfaceControllerClosed'];
const consumers=symbols.map(name=>extract(source,name));fs.writeFileSync(path.join(out,'surface-consumers.inc'),consumers.map(c=>c.code).join('\n'));fs.writeFileSync(path.join(out,'inputs.json'),JSON.stringify({headers:inputs,surface:{path:file,sha256:hash(bytes)},consumers:consumers.map(({code,...v})=>v)},null,2));
const mainFile=path.join(root,'native/main.cpp'),main=fs.readFileSync(mainFile),mainText=main.toString('utf8');
const {code:ordinaryHideCode,...ordinaryHide}=extract(mainText,'hideWindowAnimated');
fs.writeFileSync(path.join(out,'ordinary-hide.inc'),ordinaryHideCode);
fs.writeFileSync(path.join(out,'ordinary-hide-input.json'),JSON.stringify({sourceSha256:hash(main),...ordinaryHide},null,2));
const overlayInput=['gameOverlayBindingCurrent','gameOverlayInputEligible','gameOverlayOutputOwns','gamepadUiInputEligible','gamepadUiOutputIsolationEligible'].map(name=>extract(mainText,name));
const virtualUiFile=path.join(root,'native/virtual_controller_ui_output_runtime.h');
const virtualUiSource=fs.readFileSync(virtualUiFile,'utf8');
const virtualUiOwners=['virtualUiOwnsInput','steamDeckUiOwnsInput','ps5UiOwnsInput','msiUiOwnsInput'].map(name=>extract(virtualUiSource,name));
const virtualUiPlan=mainText.match(/    const bool steamDeckUiNeutral = steamDeckUiOwnsInput\(focusPlan\);[\s\S]*?const bool virtualUiNeutral = [^;]+;/)?.[0];
if(!virtualUiPlan)throw Error('Missing production selection of virtual UI neutral output');
overlayInput.push(...virtualUiOwners);
overlayInput.push({code:`static bool selectedVirtualUiNeutral(const FocusPlan& focusPlan){\n${virtualUiPlan}\nreturn virtualUiNeutral;\n}`,symbol:'virtualUiNeutral',sliceSha256:hash(virtualUiPlan)});
const outputGuard='if(gameOverlayOutputOwns())return true;';
const overlayInputCode=overlayInput.map(c=>{
 if(!negativeControl||c.symbol!=='gamepadUiOutputIsolationEligible')return c.code;
 if(c.code.split(outputGuard).length!==2)throw Error('Expected one production overlay output guard');
 return c.code.replace(outputGuard,negativeControl.replacement);
}).join('\n');
if(negativeControl&&!overlayInputCode.includes(negativeControl.replacement))throw Error('Negative control was not applied');
fs.writeFileSync(path.join(out,'overlay-input-consumer.inc'),overlayInputCode);
fs.writeFileSync(path.join(out,'overlay-input.json'),JSON.stringify({sourceSha256:hash(main),virtualUiSourceSha256:hash(virtualUiSource),generatedSha256:hash(overlayInputCode),mutation,consumers:overlayInput.map(({code,...v})=>v)},null,2));
const overlayRoute=['sgBaseName','focusBackgroundMonitorName','focusWindowClass','focusSummonExcludesSteamLight','deckNativeGameNeedsForeground','gameOverlayTryBegin'].map(name=>extract(mainText,name));
fs.writeFileSync(path.join(out,'overlay-route-consumers.inc'),overlayRoute.map(c=>c.code).join('\n'));
fs.writeFileSync(path.join(out,'overlay-route-input.json'),JSON.stringify({sourceSha256:hash(main),consumers:overlayRoute.map(({code,...v})=>v)},null,2));
const widthStart=mainText.indexOf('static HWND gameOverlayLayoutWindow(){');
const widthEnd=mainText.indexOf('static int  g_effectType',widthStart);
if(widthStart<0||widthEnd<=widthStart)throw Error('Missing actual editor width consumers');
const widthCode=mainText.slice(widthStart,widthEnd);
fs.writeFileSync(path.join(out,'editor-width-consumers.inc'),widthCode);
fs.writeFileSync(path.join(out,'editor-width-input.json'),JSON.stringify({path:mainFile,sourceSha256:hash(main),sliceSha256:hash(widthCode)},null,2));
const waitState=mainText.match(/^struct PendingShortcutSummon \{[\s\S]*?^static std::optional<PendingShortcutSummon> g_pendingShortcutSummon;/m)?.[0];
if(!waitState)throw Error('Missing actual pending summon state');
const hapticStart=mainText.indexOf('struct WindowKeySource {');
const hapticEnd=mainText.indexOf('static void gamepadEmitUiAction(',hapticStart);
if(hapticStart<0||hapticEnd<=hapticStart)throw Error('Missing native window feedback owner');
const hapticCode=mainText.slice(hapticStart,hapticEnd);
fs.writeFileSync(path.join(out,'window-feedback-consumer.inc'),hapticCode);
fs.writeFileSync(path.join(out,'window-feedback-input.json'),JSON.stringify({sourceSha256:hash(main),sliceSha256:hash(hapticCode)},null,2));
const summon=['readShortcutWindowVisibility','shortcutSummonRenderBusy','shortcutSummonPendingCurrent','shortcutSummonWaitForRender','shortcutSummonClearRenderWait','focusBeginReturnToPreviousWindow','nativeYmccShortcutSummon','replayShortcutSummonAfterRender'].map(name=>extract(mainText,name));
fs.writeFileSync(path.join(out,'summon-consumer.inc'),[waitState,...summon.map(c=>c.code)].join('\n'));
fs.writeFileSync(path.join(out,'summon-input.json'),JSON.stringify({path:mainFile,sourceSha256:hash(main),waitStateSha256:hash(waitState),consumers:summon.map(({code,...v})=>v),routeAdmissionAndIsolation:'declared ports; original summon handler and actual Carrier/surface functions executed'},null,2));
const {code:finalizeCode,...finalize}=extract(mainText,'finalizeWebViewRenderReady');
fs.writeFileSync(path.join(out,'finalize-consumer.inc'),finalizeCode);
fs.writeFileSync(path.join(out,'finalize-input.json'),JSON.stringify({path:mainFile,sourceSha256:hash(main),...finalize},null,2));
const powerConsumers=['focusIsolationSharedPowerChanged','monitorSharedPowerChanged','projectSharedPowerLifecycle'].map(name=>extract(main.toString('utf8'),name));fs.writeFileSync(path.join(out,'public-power-consumers.inc'),powerConsumers.map(c=>c.code).join('\n'));fs.writeFileSync(path.join(out,'power-consumers-input.json'),JSON.stringify(powerConsumers.map(({code,...v})=>v),null,2));
const window=extract(main.toString('utf8'),'WndProc').code;
const start=window.indexOf('    const bool overlayStateMessage =');
const end=window.indexOf('    if(g_sgEntryHandoffReady.load(',start);
if(start<0||end<=start||window.indexOf('    const bool overlayStateMessage =',start+1)>=0)throw Error('Missing unique window overlay prelude');
const prelude=window.slice(start,end);
fs.writeFileSync(path.join(out,'window-overlay-prelude.inc'),prelude);
fs.writeFileSync(path.join(out,'window-overlay-input.json'),JSON.stringify({sourceSha256:hash(main),preludeSha256:hash(prelude),scope:'WndProc overlay prelude before ordered power dispatch'},null,2));
const sysStart=window.search(/    case WM_SYSCOMMAND:\r?\n        if\(\(w&0xFFF0\)==SC_MINIMIZE\)taskViewInvalidateHandover\(\);/);
const sysEnd=window.indexOf('        if ((w & 0xFFF0) == SC_MINIMIZE && g_focusSession.lightNoGame)',sysStart);
if(sysStart<0||sysEnd<=sysStart)throw Error('Missing native minimize dispatch');
fs.writeFileSync(path.join(out,'overlay-syscommand-dispatch.inc'),window.slice(sysStart,sysEnd));
const setup='C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat',exe=path.join(out,'surface.exe'),driver=path.join(out,'compile.cmd');
const offlineCl=process.env.YMCC_OFFLINE_CL;
const clArgs=['/nologo','/EHsc','/std:c++20','/utf-8','/O1','/DNOMINMAX','/DUNICODE','/D_UNICODE',`/I${out}`,`/I${path.join(out,'source/native')}`,`/I${path.join(out,'source/deps/json')}`,path.join(out,'source/tools/fixtures/game_overlay_surface_storm_win32.cpp'),`/Fe:${exe}`,`/Fo:${path.join(out,'surface.obj')}`,'/link','user32.lib','comctl32.lib','gdi32.lib','dwmapi.lib','shell32.lib'];
const compileOptions={cwd:out,encoding:'utf8',timeout:90000,windowsHide:true};
let built;
if(offlineCl){
 if(!path.isAbsolute(offlineCl))throw Error('YMCC_OFFLINE_CL must be absolute');
 built=spawnSync(offlineCl,clArgs,compileOptions);
}else{
 fs.writeFileSync(driver,calibrationToolchainPreamble(setup)+`cl ${clArgs.map(arg=>`"${arg}"`).join(' ')}\r\nexit /b %errorlevel%\r\n`);
 built=spawnSync(process.env.ComSpec||'cmd.exe',['/d','/c',driver],compileOptions);
}
fs.writeFileSync(path.join(out,'compile.log'),(built.stdout||'')+(built.stderr||''));if(built.status!==0)throw Error('Compile failed: '+fs.readFileSync(path.join(out,'compile.log'),'utf8'));
const run=spawnSync(exe,[path.join(out,'REPORT.json')],{cwd:out,encoding:'utf8',timeout:20000,windowsHide:true});fs.writeFileSync(path.join(out,'run.log'),(run.stdout||'')+(run.stderr||''));const report=fs.existsSync(path.join(out,'REPORT.json'))?JSON.parse(fs.readFileSync(path.join(out,'REPORT.json'),'utf8')):{pass:false,failure:run.error?.message||'No report'};
report.exitCode=run.status;report.exeSha256=hash(fs.readFileSync(exe));report.mutation=mutation;
const matrix=report.cases?.filter(c=>c.case.startsWith('production-overlay/'))??[];
const legacy=report.cases?.filter(c=>!c.case.startsWith('production-overlay/'))??[];
const matrixComplete=matrix.length===48&&new Set(matrix.map(c=>c.case)).size===48;
if(negativeControl)report.expectedFailureObserved=run.status===1&&report.pass===false&&report.privateDesktopClosed&&report.hooksAfterClose===0&&matrixComplete&&
 legacy.length>0&&legacy.every(c=>c.pass)&&matrix.every(c=>!c.pass&&c.failure===negativeControl.failure);
fs.writeFileSync(path.join(out,'REPORT.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
process.exitCode=(negativeControl?report.expectedFailureObserved:report.pass&&run.status===0&&matrixComplete)?0:1;
