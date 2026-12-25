// Production Vue renderer / real preview page component, both admitted carrier
// contracts. Extracted native payload fixtures, virtual time; NOT HWND/game proof.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {createServer} from 'node:http';import {monitorHudVuePlugin} from './monitor_hud_vue_build.mjs';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
import {workspaceChromium,launchBootBrowser} from './boot_modes_fixture/harness.mjs';
import {monitorReplay} from './fixtures/monitor_recovery_input.mjs';
import {publishFpsFixtures} from './monitor_fps_publication_selftest.mjs';
const requested=process.env.YMCC_FPS_AUDIT_OUT;
const current=process.argv[2]==='--native-current';
assert.equal(process.argv.length,current?3:2);
await withBrowserFixtureOutput(requested?path.join(requested,'fps-browser'):undefined,async browserOut=>{
const root=process.cwd(),out=path.resolve(requested||'../../../Build/Tasks/YMCC-Steam-HUD-Probe/fps-limit-log-audit-20261012');const {build}=createRequire(path.join(root,'package.json'))('esbuild');
const input=current?publishFpsFixtures(browserOut):monitorReplay('limit',browserOut,requested&&path.join(out,'native-fps-payloads.json'));
if(!Buffer.isBuffer(input))assert(fs.statSync(input).size<=1024*1024,'Oversized FPS sample');
const nativeFixtures=JSON.parse(Buffer.isBuffer(input)?input.toString('utf8'):fs.readFileSync(input,'utf8'));
assert(Array.isArray(nativeFixtures)&&nativeFixtures.length>0,'Missing FPS cases');
const mocks={'./ipc':`export class IpcRemoteError extends Error{};export const isNativeRuntime=true;export function on(){return()=>{}}export async function invoke(){throw Error('No native IO')}`,'./api':`export const windowApi={async closeChild(){return true}};export const fs={async readTextFile(){throw Error('No file IO')}}`,'./monitorAppliedTdp':`export function subscribeMonitorTdpState(){return()=>{}}export function advanceMonitorTdpDisplay(){}`};
const entry=`import {createApp,nextTick} from 'vue';import Preview from './src/views/MonitorHudPreviewView.vue';import {mountMonitorHud} from './src/bridge/monitorHudRenderer.ts';import {hudFromUniformSnapshot,normalizeMonitorOutput,HUD_METRICS,HUD_LAYOUTS} from './src/bridge/monitorHudModel.ts';import {admitDesktopHudFrame} from './src/bridge/desktopHudProtocol.ts';import {admitHudFrame} from './src/bridge/monitorHudProtocol.ts';
let now=1700000000000,id=0,seq=0;const timers=new Map();Date.now=()=>now;window.setTimeout=(fn,ms)=>{timers.set(++id,{fn,at:now+ms});return id};window.clearTimeout=id=>timers.delete(id);window.__advance=async ms=>{const end=now+ms;let limit=0;while(timers.size){const pair=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];if(pair[1].at>end)break;if(++limit>100)throw Error('timer loop');now=pair[1].at;timers.delete(pair[0]);pair[1].fn();}now=end;await nextTick();};
const fixtures=${JSON.stringify(nativeFixtures)},channels=[];window.BroadcastChannel=class {constructor(name){channels.push(this)}postMessage(){}close(){}onmessage=null};
const preview=createApp(Preview);preview.mount('#preview');if(Preview.__ymccHudCss){const style=document.createElement('style');style.textContent=Preview.__ymccHudCss;document.head.appendChild(style)}
window.__layouts=HUD_LAYOUTS.map(row=>row.value);const prefs=normalizeMonitorOutput();for(const metric of HUD_METRICS)prefs.ymcc.fields[metric.id]=['fpsLimit','fps','fps1'].includes(metric.id);const initial=hudFromUniformSnapshot(null);const desktop=mountMonitorHud(document.querySelector('#desktop'),{preferences:prefs,data:initial}),steam=mountMonitorHud(document.querySelector('#steam'),{preferences:prefs,data:initial});
const token='fps-browser-preview-token',nonce='fps-browser-native-nonce',runId='a'.repeat(32),session='fps-browser-session-token',game={appId:1091500,gameId:'1091500',browserGameId:'1091500',overlayPid:123,overlayBrowserId:1,ownerBrowserId:2,overlayBrowserType:1,overlayNativeAppId:1091500,overlayTitle:'SP Overlay: 123/1/1'};
window.__apply=async(name='integral',layout='corner',scale=1,hide=false,mixed=false,proof={})=>{const item=fixtures.find(x=>x.name===name);if(!item)throw Error('missing fixture');prefs.ymcc.layout=layout;prefs.ymcc.scale=scale;prefs.ymcc.hideUnavailable=hide;const top={...item.top,fpsLimitTs:item.top.fpsLimitTs?now-(mixed?5000:0):0};const data=hudFromUniformSnapshot({schema:1,source:'snapshot',session:proof.session??1,generation:1,seq:++seq,collectedAt:now,hwDown:false,topActive:true,fpsActive:true,top,fps:{ts:now,pid:123,processCreated:proof.birth??'123456',fpsSource:'hwinfo-presented',fpsObservedAt:now-(proof.age??0),fps:proof.fps??117,fps1:proof.low?.value??80,gpu:50,
 ...(proof.low?{fpsValidUntil:now+6000,fpsPollPeriodMs:3000,fps1Source:proof.low.source??'hwinfo-presented-1percent-low',
   fps1ObservedAt:now-proof.low.age,fps1ValidUntil:now-proof.low.age+proof.low.lifetime,
   fps1PollPeriodMs:proof.low.period}:{})}},now);const expiresAt=now+6000;
const d=admitDesktopHudFrame({type:'desktop-hud',protocol:1,hudId:1,nonce,seq,expiresAt,show:true,preferences:prefs,data},1,nonce,now,0),s=admitHudFrame({type:'hud',protocol:1,runId,session,seq,operation:1,expiresAt,show:true,game,preferences:prefs,data},runId,now,0);if(!d||!s)throw Error('wire admission');desktop.update(d.preferences,d.data);steam.update(s.preferences,s.data);for(const channel of channels){channel.onmessage?.({data:{kind:'ymcc-hud-preview-appearance',token,seq:seq*2-1,preferences:prefs}});channel.onmessage?.({data:{kind:'ymcc-hud-preview',token,seq:seq*2,data,expiresAt}});}await nextTick();};
window.__pending=()=>timers.size;window.__debugTimers=()=>[...timers.values()].map(t=>({at:t.at,fn:String(t.fn).slice(0,180)}));window.__dispose=()=>{desktop.dispose();steam.dispose();preview.unmount()};window.__ready=true;`;
const bundle=await build({stdin:{resolveDir:root,loader:'ts',contents:entry},bundle:true,format:'iife',platform:'browser',define:{'process.env.NODE_ENV':'"production"',__VUE_PROD_DEVTOOLS__:'false',__VUE_OPTIONS_API__:'true'},write:false,alias:{'@':path.join(root,'src')},plugins:[{name:'inert-context',setup(b){b.onResolve({filter:/.*/},a=>{if(a.path==='vue-router')return{path:'router',namespace:'mock'};if(mocks[a.path])return{path:a.path,namespace:'mock'};if(a.path.endsWith('/bridge/api'))return{path:'./api',namespace:'mock'};if(a.path.endsWith('/bridge/ipc'))return{path:'./ipc',namespace:'mock'};return null});b.onLoad({filter:/.*/,namespace:'mock'},a=>({loader:'ts',contents:a.path==='router'?`export function useRoute(){return{query:{channel:'fps-browser-preview-token',__ymccChild:'1'}}}`:mocks[a.path]}));}},monitorHudVuePlugin(root)]});
const html=`<!doctype html><meta charset="utf-8"><title>Global 帧率上限链路回归（测试数据）</title><style>body{margin:0;background:#172231;color:white;font-family:Segoe UI;padding:20px}h1{font-size:17px}section{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}.surface{min-width:0}h2{font-size:13px}#preview{height:600px}</style><h1>生产组件／原生构造函数测试载荷／虚拟时钟（非游戏验收）</h1><section><div class="surface"><h2>桌面协议 → 共用 HUD</h2><div id="desktop"></div></div><div class="surface"><h2>Steam 协议 → 共用 HUD</h2><div id="steam"></div></div><div class="surface"><h2>监控预览组件（接口测试桩）</h2><div id="preview"></div></div></section><script>${bundle.outputFiles[0].text.replaceAll('</script','<\\/script')}</script>`;
if(requested)fs.writeFileSync(path.join(browserOut,'fps-data-link.html'),html);const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html;charset=utf-8');res.end(html)});await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;const cases=[],errors=[];
let session;
try{session=await launchBootBrowser(workspaceChromium,{executablePath:process.env.YMCC_UI_BROWSER_EXE});browser=session.browser;const page=await browser.newPage({viewport:{width:1920,height:1080}});page.on('pageerror',e=>errors.push(String(e)));await page.goto('http://127.0.0.1:'+server.address().port+'/');await page.waitForFunction(()=>window.__ready);
 const read=async()=>page.evaluate(()=>Object.fromEntries(['desktop','steam','preview'].map(id=>{const root=document.getElementById(id),cap=root.querySelector('[data-hud-metric="fpsLimit"] .hud-number');const hud=root.querySelector('[data-monitor-hud]');
 const digits=cap?.querySelector('.hud-value-digits');
 const fpsNode=hud?.querySelector('[data-hud-metric="fps"]');
 return[id,{layout:hud?.dataset.hudLayout,
 cap:digits?.textContent??null,slots:root.querySelectorAll('[data-hud-metric="fpsLimit"]').length,
 visible:!!digits&&getComputedStyle(digits).visibility==='visible'&&digits.getClientRects().length>0,
 classicLow:hud?.querySelector('[data-hud-metric="fps1"] text:last-of-type')?.textContent,
 classicFps:fpsNode?.querySelector(':scope > text:last-of-type')?.textContent,
 fpsText:fpsNode?.textContent,fpsState:fpsNode?.getAttribute('data-fps-state'),unit:[...cap?.querySelectorAll('small')??[]].find(node=>getComputedStyle(node).visibility==='visible')?.textContent??null,fps:root.querySelector('.hud-fps')?.textContent,roots:root.querySelectorAll('[data-monitor-hud]').length,text:root.textContent}]})));
 const layouts=await page.evaluate(()=>window.__layouts);
 assert.equal(layouts.length,new Set(layouts).size);
 for(const id of ['singleRow','rtssClassic','verticalLedger','capsule','evaWide','evaTall','cyberWide','cyberTall'])assert(layouts.includes(id),id);
 // FPS admission requires a second observation after 3 s, not a timer alone.
 await page.evaluate(()=>window.__apply('integral','rtssClassic'));
 for(const [name,v] of Object.entries(await read())){
   assert.equal(v.layout,'rtssClassic',name);
   assert.equal(v.fpsState,'unknown',name);
   assert.equal(v.slots,0,name);
   cases.push(name+': first sample not yet live');
 }
 await page.evaluate(()=>window.__advance(3000));
 for(const [name,v] of Object.entries(await read())){
   assert.equal(v.fpsState,'unknown',name+': timer alone must not admit FPS');
   cases.push(name+': duplicate-free wait is not a new observation');
 }
 await page.evaluate(()=>window.__apply('integral','rtssClassic'));
 for(const area of [{width:1920,height:1080},{width:1280,height:720}]){await page.setViewportSize(area);for(const layout of layouts)for(const scale of [1,1.4,2]){await page.evaluate(([l,s])=>window.__apply('integral',l,s),[layout,scale]);const values=await read();for(const [name,v]of Object.entries(values)){const context=[name,area.width,layout,scale].join('/');
 assert.equal(v.layout,layout,context);
 assert.equal(v.fpsState,'live',context);
 assert.match(v.fpsText,/117/,context);
 if(layout==='rtssClassic'){
   assert.equal(v.slots,0,context);

   assert.equal(v.classicFps,'117',context);
 }else{
   assert.equal(v.slots,1,context);
   assert.equal(v.visible,true,context);
   assert.equal(v.cap,'120',context);
 }
 assert.equal(v.roots,1);assert(!/NaN|Infinity|undefined/.test(v.text));cases.push(name+': '+area.width+' '+layout+' '+scale+' cap/one-root');}}}
 await page.evaluate(()=>window.__apply('explicit-unlimited'));for(const [name,v]of Object.entries(await read())){assert.equal(v.cap,'Off');assert.equal(v.unit,null);cases.push(name+': valid zero without stray FPS unit');}
 for(const input of nativeFixtures){await page.evaluate(name=>window.__apply(name),input.name);for(const [name,v]of Object.entries(await read())){assert.equal(v.cap,input.expected==='不限'?'Off':input.expected,JSON.stringify({name,input,v}));cases.push(name+': publisher '+input.name);}}
 await page.evaluate(()=>window.__apply('missing','corner',1,true));for(const [name,v]of Object.entries(await read())){assert.equal(v.cap,null);cases.push(name+': auto-hide unknown cap');}
 await page.evaluate(()=>window.__apply('explicit-unlimited','corner',1,true));for(const [name,v]of Object.entries(await read())){assert.equal(v.cap,'Off');cases.push(name+': auto-hide retains valid unlimited');}
 await page.evaluate(()=>window.__apply('integral','bar',1,false,true));if(requested)await page.screenshot({path:path.join(browserOut,'fps-live-before-expiry.png')});await page.evaluate(()=>window.__advance(1000));for(const [name,v]of Object.entries(await read())){assert.equal(v.cap,'—');assert.equal(v.fpsState,'live');assert.match(v.fpsText,/117/);cases.push(name+': expired cap not revived by fresh actual FPS/transport');}
 await page.evaluate(()=>window.__apply('integral'));const beforeRepeat=await page.evaluate(()=>window.__debugTimers());for(let i=0;i<100;i++)await page.evaluate(()=>window.__apply('integral'));const timerDetails=await page.evaluate(()=>window.__debugTimers());assert.deepEqual(timerDetails,beforeRepeat);assert.deepEqual(timerDetails.map(t=>t.at-1700000000000).sort((a,b)=>a-b),[5000,5000,5000,8000,8000,8000,300000]);assert.equal(await page.locator('[data-monitor-hud]').count(),3);cases.push('100 repeated frames keep bounded timers and exactly three owned roots');
// Replay the same PID across process and monitor lifetimes. Sequence and
// transport timestamps advance even when the underlying observation does not.
const checkFrame=async(label,delta,proof,expected,low)=>{
 await page.evaluate(async([ms,sample])=>{
   await window.__advance(ms);
   if(sample)await window.__apply('integral','rtssClassic',1,false,false,sample);
 },[delta,proof]);
 for(const [name,v] of Object.entries(await read())){
   const context=name+': '+label;
   assert.equal(v.layout,'rtssClassic',context);
   assert.equal(v.roots,1,context);
   assert.equal(v.fpsState,expected===null?'unknown':'live',context);
   assert.equal(v.classicFps,expected===null?'\u2014':String(expected),context);
   if(low!==undefined)assert.equal(v.classicLow,low,context+' 1% Low');
   cases.push(context);
 }
};
const restarted={birth:'123457',fps:83};
await checkFrame('same PID new birth withdraws old FPS',0,restarted,null);
await checkFrame('new process 2999ms still waiting',2999,restarted,null);
await checkFrame('new transport alone cannot complete observation span',1,{...restarted,age:1},null);
await checkFrame('new process admitted at complete span',0,restarted,83);
const nextSession={...restarted,session:2,fps:97};
await checkFrame('monitor session change withdraws FPS',0,nextSession,null);
await checkFrame('cached first observation cannot qualify new session',3000,{...nextSession,age:3000},null);
await checkFrame('second session independently admitted',0,nextSession,97);
await checkFrame('repeated cached value keeps original deadline',4999,{...nextSession,age:4999},97);
await checkFrame('deadline withdraws stale FPS without new frame',1,null,null);
await checkFrame('fresh delivery of expired sample stays unknown',0,{...nextSession,age:5000},null);
// A delayed but overlapping proof may recover without another 3 s wait.
// A gap beyond the previous proof and its recovery lease must start over.
await checkFrame('overlapping delayed observation restores FPS',100,{...nextSession,age:101,fps:101},101);
await checkFrame('long producer silence withdraws display',11001,null,null);
await checkFrame('late proof after gap must requalify',0,{...nextSession,fps:102},null);
await checkFrame('post-gap second observation returns live',3000,{...nextSession,fps:103},103);
await checkFrame('zero sample immediately clears admission',1,{...nextSession,fps:0},null);
await checkFrame('positive sample after zero starts new window',1,{...nextSession,fps:104},null);
await checkFrame('complete positive span after zero',3000,{...nextSession,fps:105},105);
// LOW has its own proof: a fresh average and newer transport cannot renew it.
const live={...nextSession,fps:105};
const lowFrame=(age,patch={})=>({...live,low:{value:61,age,lifetime:6000,period:3000,...patch}});
await checkFrame('unattributed LOW hidden on modern frame',0,live,105,'\u2014');
await checkFrame('fresh LOW with independent timestamp',200,lowFrame(1499),105,'61');
await checkFrame('LOW valid through last millisecond',4500,lowFrame(5999),105,'61');
await checkFrame('LOW expires before average',1,null,105,'\u2014');
await checkFrame('fresh average cannot revive cached LOW',0,lowFrame(6000),105,'\u2014');
await checkFrame('future LOW rejected',0,lowFrame(-1),105,'\u2014');
await checkFrame('unrecognized LOW provider rejected',0,lowFrame(0,{source:'rtss'}),105,'\u2014');
await checkFrame('overlong LOW lease rejected',0,lowFrame(0,{lifetime:6001}),105,'\u2014');
await checkFrame('old short producer lease remains valid',0,lowFrame(4999,{lifetime:5000}),105,'61');
await checkFrame('old lease is never extended',1,null,105,'\u2014');
await checkFrame('displayed LOW replaces missing value',0,lowFrame(0,{value:72,source:'hwinfo-displayed-1percent-low'}),105,'72');
await checkFrame('new lifetime hides both values',1,{...lowFrame(0),birth:'123458'},null,'');
await page.evaluate(()=>window.__dispose());assert.equal(await page.evaluate(()=>window.__pending()),0);cases.push('all timers disposed');assert.deepEqual(errors,[]);
 const report={ok:true,layouts,current,passed:cases.length,cases,pageErrors:errors,scope:'Production components and admitted wire contracts; extracted native synthetic fixtures, virtual clock, no real native/Steam/game windows.'};fs.writeFileSync(path.join(browserOut,'RESULT.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({ok:true,layouts,passed:cases.length,current,pageErrors:errors}));
}finally{try{await session?.close()}finally{await new Promise(r=>server.close(r))}}
});
