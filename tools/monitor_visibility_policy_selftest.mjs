// Presentation-only visibility consumes existing game/foreground state. Inert
// native API, virtual clock and production owner; no process detection or HWND.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import{createRequire}from'node:module';import{pathToFileURL}from'node:url';
const root=process.cwd(),task=path.resolve(process.env.YMCC_VISIBILITY_OUT||'../../../Build/Tasks/YMCC-Monitor-Appearance-Policy-20261018');fs.mkdirSync(task+'/owner',{recursive:true});
const{build}=createRequire(root+'/package.json')('esbuild');
const code=await build({stdin:{resolveDir:root,loader:'ts',contents:"export * from './src/bridge/desktopHudOwner';export * from './src/bridge/monitorHudModel';export * from './src/bridge/monitorOutputCoordinator';export * from './src/bridge/monitorHudCarrierRouter';"},bundle:true,write:false,platform:'node',format:'esm'});fs.writeFileSync(task+'/owner/under-test.mjs',code.outputFiles[0].text);const m=await import(pathToFileURL(task+'/owner/under-test.mjs').href),checks=[];const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};const check=async(name,fn)=>{await fn();checks.push(name);};
function harness(mode='always',auto='none'){
 let now=100000,id=0,nonceId=0,listener=null,users=0,clockUsers=0,changed=0;const timers=new Map(),calls=[],frames=[];
 const owner=m.createDesktopHudOwner({scope:'global',externalClock:true,target(){throw Error('No new game lookup');},nonce:()=>('visibility-owner-nonce-'+(++nonceId)),now:()=>now,sample:()=>m.hudFromUniformSnapshot(null,now),acquire(){users++;return()=>users--;},acquireClock(){clockUsers++;return()=>clockUsers--;},invoke:async(command,args)=>{
  calls.push({command,args:structuredClone(args)});if(command==='desktopHud.status')return{available:true,id:0};if(command==='desktopHud.create')return{id:7,nonce:args.nonce};if(command==='desktopHud.close')return true;if(command==='desktopHud.frame'){frames.push(args.frame);if(auto==='painted')queueMicrotask(()=>listener('desktopHud.painted',{id:7,nonce:args.nonce,seq:args.frame.seq,armed:true,visible:true,visibilityRevision:0}));if(auto==='prepared')queueMicrotask(()=>listener('desktopHud.prepared',{id:7,nonce:args.nonce,seq:args.frame.seq,armed:true,visible:false,visibilityRevision:1}));return true;}throw Error(command);
 },observe(fn){listener=fn;return()=>listener=null;},setTimer(fn,ms){timers.set(++id,{fn,at:now+ms});return id;},clearTimer:key=>timers.delete(key),changed:()=>changed++});
 const prefs=m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymcc:{visibility:mode}});
 function send(name,value={}){listener?.(name,{id:7,nonce:'visibility-owner-nonce-'+nonceId,...value});}
 return{owner,prefs,calls,frames,timers,send,users:()=>users,clocks:()=>clockUsers,changed:()=>changed,
 async open(){assert(await owner.available());assert((await owner.setVisible(false,prefs)).confirmed);const pending=owner.setVisible(true,prefs);await flush();send('desktopHud.ready');await flush();return{pending};},
 async advance(delta){now+=delta;for(const [key,t]of [...timers])if(t.at<=now){timers.delete(key);t.fn();}owner.advance();await flush();}};
}
await check('default and invalid settings normalize to always; saved mode round trips while RTSS retains it',async()=>{for(const raw of [undefined,null,'unknown',0,{},'game'])assert.equal(m.normalizeMonitorOutput({ymcc:{visibility:raw}}).ymcc.visibility,'always');for(const mode of ['always','game-running','game-focused']){const p=m.normalizeMonitorOutput({ymcc:{visibility:mode,font:'mono',fields:{cpuTemp:false}}});assert.equal(m.normalizeMonitorOutput(JSON.parse(JSON.stringify(p))).ymcc.visibility,mode);assert.equal(m.normalizeMonitorOutput({...p,output:'rtss'}).ymcc.visibility,mode);assert.equal(p.ymcc.font,'mono');assert.equal(p.ymcc.fields.cpuTemp,false);}});
await check('mode updates appearance/wire admission without changing layout geometry',async()=>{
 assert.deepEqual(m.HUD_LAYOUTS.map(x=>x.value).sort(),['capsule','cinema','honeycomb','rtssClassic','singleRow','transparent','verticalLedger']);
 for(const {value:layout} of m.HUD_LAYOUTS){
  const a=m.normalizeMonitorOutput({ymcc:{layout,visibility:'always'}});
  assert.equal(a.ymcc.layout,layout);
  for(const visibility of ['game-running','game-focused']){
   const b=m.normalizeMonitorOutput({ymcc:{...a.ymcc,visibility}});
   assert.equal(b.ymcc.layout,layout);
   assert.equal(b.ymcc.visibility,visibility);
   assert(!m.sameHudAppearance(a.ymcc,b.ymcc));
   assert(!m.sameHudDisplayInput(a.ymcc,b.ymcc));
   assert(m.sameHudLayoutAppearance(a.ymcc,b.ymcc));
  }
 }
});
await check('no-game startup is acknowledged prepared, never falsely reported visible or timed out',async()=>{const h=harness('game-running','prepared'),{pending}=await h.open();const ack=await pending;assert(ack.confirmed);assert.equal(h.owner.visible(),false);assert.equal(h.owner.state(),'hidden');assert(h.owner.waiting());assert.equal(h.users(),1);assert.equal(h.clocks(),0);for(let i=0;i<20;i++)await h.advance(1000);assert.equal(h.calls.filter(c=>c.command==='desktopHud.create').length,1);assert.equal(h.calls.filter(c=>c.command==='desktopHud.close').length,0);assert.equal(h.timers.size,0);await h.owner.dispose();assert.equal(h.users(),0);});
await check('focus changes reuse one window, one source lease and existing external clock',async()=>{const h=harness('game-focused','prepared'),{pending}=await h.open();assert((await pending).confirmed);const seq=h.frames.at(-1).seq;for(let i=0;i<10;i++){h.send('desktopHud.visibility',{seq,armed:true,visible:true,visibilityRevision:2+i*2});assert(h.owner.visible());assert(!h.owner.waiting());h.send('desktopHud.prepared',{seq,armed:true,visible:false,visibilityRevision:3+i*2});assert(!h.owner.visible());assert(h.owner.waiting());}assert.equal(h.calls.filter(c=>c.command==='desktopHud.create').length,1);assert.equal(h.users(),1);assert.equal(h.timers.size,0);await h.owner.dispose();});
await check('stale/out-of-order or foreign visibility receipts cannot show or hide the current window',async()=>{const h=harness('game-focused','prepared'),{pending}=await h.open();assert((await pending).confirmed);const seq=h.frames[0].seq;h.send('desktopHud.visibility',{seq,armed:true,visible:true,visibilityRevision:4});assert(h.owner.visible());for(const patch of [{nonce:'wrong'},{id:8},{seq:seq+50},{visibilityRevision:3},{visibilityRevision:4},{armed:false}]){h.send('desktopHud.prepared',{seq,armed:true,visible:false,visibilityRevision:5,...patch});assert(h.owner.visible());}h.send('desktopHud.prepared',{seq,armed:true,visible:false,visibilityRevision:6});assert(!h.owner.visible());h.send('desktopHud.painted',{seq,visible:true,visibilityRevision:4});assert(!h.owner.visible());await h.owner.dispose();});
await check('always mode retains real painted acknowledgement and cannot accept a hidden prepared success',async()=>{const h=harness('always'),{pending}=await h.open();h.send('desktopHud.prepared',{seq:1,armed:true,visible:false,visibilityRevision:1});await flush();assert(h.owner.inspect().opening);assert(!h.owner.waiting());h.send('desktopHud.painted',{seq:1,visible:true,visibilityRevision:0});assert((await pending).confirmed);assert(h.owner.visible());assert(!h.owner.waiting());await h.owner.dispose();});
await check('changing mode sends saved policy on next existing frame without recreation or source retargeting',async()=>{const h=harness('always','painted'),{pending}=await h.open();assert((await pending).confirmed);h.owner.updateAppearance(m.normalizeMonitorOutput({ymcc:{visibility:'game-focused'}}));await h.advance(1000);assert.equal(h.frames.at(-1).preferences.ymcc.visibility,'game-focused');assert.equal(h.calls.filter(c=>c.command==='desktopHud.create').length,1);assert.equal(h.users(),1);await h.owner.dispose();});
await check('uncertain native closure is never reported as a healthy condition wait',async()=>{const h=harness('game-focused','prepared'),{pending}=await h.open();assert((await pending).confirmed);assert(h.owner.waiting());h.owner.clockUnavailable('fixture clock loss');assert(!h.owner.waiting());assert.equal(h.owner.state(),'unknown');await flush();await h.owner.dispose();});
await check('turning output off while waiting releases window, sample and clocks once',async()=>{const h=harness('game-focused','prepared'),{pending}=await h.open();assert((await pending).confirmed);assert((await h.owner.setVisible(false,h.prefs)).confirmed);assert.equal(h.users(),0);assert.equal(h.clocks(),0);assert.equal(h.timers.size,0);assert(!h.owner.waiting());assert(!h.owner.visible());await h.owner.dispose();});
await check('coordinator accepts conditional readiness and migrates legacy RTSS to the classic desktop layout',async()=>{const calls=[],coordinator=m.createMonitorOutputCoordinator({capabilities:async p=>p.output==='ymcc'?{ymcc:true,ymccGlobal:true,steam:false}:{ymcc:true,steam:true},ensureRtss:async()=>{calls.push('backend');},setSteam:async()=>({confirmed:true}),setRtss:async show=>{calls.push('rtss:'+show);return{confirmed:true};},setYmcc:async show=>{calls.push('ymcc:'+show);return{confirmed:true};}});const conditional=m.normalizeMonitorOutput({output:'ymcc',ymcc:{visibility:'game-running'}});const a=await coordinator.apply(conditional);assert(a.ok&&a.applied==='ymcc'&&a.reason.includes('游戏开启'));const rtss=await coordinator.apply({...conditional,output:'rtss'});assert(rtss.ok&&rtss.applied==='ymcc',JSON.stringify(rtss));assert.equal(m.normalizeMonitorOutput({...conditional,output:'rtss'}).ymcc.layout,'rtssClassic');assert(!calls.includes('rtss:true')&&!calls.includes('backend'));});
await check('runtime reports conditional-ready output as enabled without claiming its window is visible',async()=>{
 const mocks={
  './deckySidebar':'export const deckySidebar={get:async()=>{throw Error("conditional desktop cannot query Steam")}};',
  './settingsRepository':`export async function readSettingsSection(){return {monitorOutput:{enabled:true,output:"ymcc",ymcc:{visibility:"game-focused"}}}}
   const unexpected=()=>{throw Error("unexpected settings access")};
   export const saveSettingsSection=unexpected,updateSettings=unexpected,updateSettingsWithReceipt=unexpected,
    updateMonitorEditorWithReceipt=unexpected,updateMonitorUnderlayWithReceipt=unexpected,
    loadSettings=unexpected,loadScopedSettings=unexpected,cachedBootStartupReceiptOwner=unexpected;
   export class MonitorUnderlayWriteConflict extends Error {}
   export class SettingsPowerSuperseded extends Error {}`,
  './steamSettings':'export const steamSettings={get:async()=>{throw Error("conditional desktop cannot query Steam")},applyMonitor:async()=>{throw Error("no Steam write")}};',
  './yeman':'export async function readRtssMonitorState(){return {layout:await readOverlayLayout(),visible:false}};export const rtssRunning=async()=>true,toggleRtss=async()=>{},readOverlayLayout=async()=>"Empty.ovl",setOverlayLayout=async()=>({mode:"live"}),readRtssZoom=async()=>5;'
 };
 const bundle=await build({stdin:{resolveDir:root,loader:'ts',contents:"export * from './src/bridge/monitorOutput';"},bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'runtime-only-inert-dependencies',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]&&a.importer.endsWith('monitorOutput.ts')?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'ts'}));}}]});
 const filename=task+'/owner/runtime-under-test.mjs';fs.writeFileSync(filename,bundle.outputFiles[0].text);const runtime=await import(pathToFileURL(filename).href);let state='armed';const off=runtime.registerYmccHudOutputAdapter({global:true,available:async()=>true,visible:async()=>state==='shown',state:async()=>state,setVisible:async()=>({confirmed:true})});
 assert.equal((await runtime.readMonitorOutputRuntime()).applied,'ymcc');state='hidden';assert.equal((await runtime.readMonitorOutputRuntime()).applied,'off');state='shown';assert.equal((await runtime.readMonitorOutputRuntime()).applied,'ymcc');state='unknown';assert.equal((await runtime.readMonitorOutputRuntime()).applied,'unknown');off();
});
const native=fs.readFileSync('native/monitor_desktop_hud.h','utf8'),before=fs.readFileSync(task+'/Before/native/monitor_desktop_hud.h','utf8'),host=fs.readFileSync('src/bridge/monitorHudHost.ts','utf8'),main=fs.readFileSync('native/main.cpp','utf8');
await check('native condition adds zero timer/hooks/scans/exit checks and always mode bypasses lookup',async()=>{
 const counts=source=>Object.fromEntries(['SetTimer(','SetWinEventHook(','EnumWindows(','OpenProcess(','WaitForSingleObject('].map(token=>[token,source.split(token).length-1]));
 const old=counts(before),now=counts(native);
 fs.writeFileSync(task+'/owner/HISTORICAL-COUNTS.json',JSON.stringify({old,now,wholeFileEqual:JSON.stringify(old)===JSON.stringify(now)},null,2));
 for(const token of ['EnumWindows(','OpenProcess(','WaitForSingleObject('])assert.equal(now[token],old[token],token);
 assert(now['SetWinEventHook(']<=old['SetWinEventHook(']);
 // Account for every timer call site, including the separate drag, radial and lease owners.
 const timers=[...native.matchAll(/SetTimer\([^,]+,\s*(\w+)\s*,/g)].map(match=>match[1]).sort();
 assert.equal(timers.length,now['SetTimer(']);
 assert.deepEqual(timers,[...Array(3).fill('holdTimer'),...Array(4).fill('leaseTimer'),...Array(2).fill('radialFadeTimer')]);
 const start=native.indexOf(' bool policyPermits('),end=native.indexOf('\n }',start);
 assert(start>=0&&end>start);
 const policy=native.slice(start,end);
 const always=policy.indexOf('s.visibility==hudvisibility::Mode::Always)return true;');
 assert(always>=0&&policy.indexOf('GetWindowThreadProcessId(')>always);
 assert(!/detectGame|OpenProcess|WaitForSingleObject|EnumWindows|SetTimer|SetWinEventHook/.test(policy));
 assert(!main.includes('g_gameValveHudState'));assert(!native.includes('admittedGamePid'));assert(native.includes('const DWORD game=s.policyGamePid;'));assert(native.includes('hudvisibility::policyGamePid(payload)'));
 assert(/import\s*{[^}]*\bgetPolicyGame\b[^}]*}\s*from '\.\/gamePolicyTarget'/.test(host));assert(host.includes('policyGame:getPolicyGame'));assert(!host.includes('subscribePolicyGameStatus'));assert(!host.includes('detectPolicyGame'));
 assert(host.includes("'desktopHud.prepared','desktopHud.visibility'"));assert(host.includes("desktop.waiting()?'armed':router.state()"));assert(!host.includes('subscribeGameStatus'));assert(!host.includes('game.detect'));
});
fs.writeFileSync(task+'/owner/RESULT.json',JSON.stringify({ok:true,passed:checks.length,checks,scope:'Actual owner/coordinator with virtual clock and inert native receipts; source-integration checks. No HWND, game or physical controller acceptance.'},null,2));console.log(JSON.stringify({ok:true,passed:checks.length,checks},null,2));
