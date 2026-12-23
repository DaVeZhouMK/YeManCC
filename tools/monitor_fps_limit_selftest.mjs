import {withMonitorModelOutput} from './fixtures/hwinfo_fixture_output.mjs';
// End-to-end contract regressions: actual native-publisher fixtures -> single
// YMCC hub -> HUD model -> both wire protocols -> display expiry/preview owner.
// Uses injected time and replies, never another monitor/device collector.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {readMonitorRecoveryInput} from './fixtures/monitor_recovery_input.mjs';
import {resolveHwinfoInput} from './fixtures/hwinfo_fixture_output.mjs';
const root=path.resolve(import.meta.dirname,'..');
const workspace=fs.realpathSync(path.resolve(root,'../../..'));
const evidence=path.resolve(process.env.YMCC_FPS_AUDIT_OUT||path.join(workspace,'Build/Tasks/YMCC-Steam-HUD-Probe/fps-limit-log-audit-20261012'));
const relative=path.relative(workspace,evidence);
assert(!path.isAbsolute(relative)&&relative.split(path.sep)[0]!=='..','FPS evidence must stay inside the workspace');
const {build}=createRequire(path.join(root,'package.json'))('esbuild');
const mocks={'./ipc':'export class IpcRemoteError extends Error{}export async function invoke(){throw Error("no native IPC")}export const isNativeRuntime=false;export function on(){return()=>{}}','./api':'export const windowApi={};export const fs={};','./monitorAppliedTdp':'export function subscribeMonitorTdpState(){return()=>{}}export function advanceMonitorTdpDisplay(){}'};
const result=await withMonitorModelOutput(null,'fps-limit',()=>build({stdin:{resolveDir:root,loader:'ts',contents:`export * from './src/bridge/monitorData.ts';export * from './src/bridge/monitorHudModel.ts';export * from './src/bridge/monitorHudFreshness.ts';export * from './src/bridge/monitorDisplayFeed.ts';export * from './src/bridge/monitorHudPreview.ts';export * from './src/bridge/desktopHudProtocol.ts';export * from './src/bridge/monitorHudProtocol.ts';`},bundle:true,format:'esm',platform:'node',write:false,alias:{'@':path.join(root,'src')},plugins:[{name:'isolate-runtime',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:null);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'ts'}));}}]}));
const m=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'));
const cases=[];async function test(name,fn){try{await fn();cases.push({name,ok:true});}catch(e){cases.push({name,ok:false,error:String(e.stack)});}}
const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
function top(now,patch={}){return{ts:0,hwDown:true,hasBattery:false,batteryPercent:-1,tdpW:0,ac:1,fpsLimit:120,fpsLimitValid:true,fpsLimitTs:now,fpsLimitSource:'rtss-global',...patch};}
function pub(now,data,patch={}){return{schema:1,available:true,session:1,relayEpoch:0,generation:1,seq:1,collectedAt:now,heartbeatAt:0,hwinfoOkAt:0,topActive:true,fpsActive:false,hwDown:true,top:JSON.stringify(data),fps:null,...patch};}
function harness(){let now=100000;const hub=m.createMonitorDataHub({now:()=>now,invoke:async(cmd,a)=>cmd==='monitor.takeover'?{ok:true,cleaned:true}:cmd==='monitor.snapshot'?pub(now,top(now)):{ok:true,top:a?.top===true,fps:a?.fps===true},readTextFile:async()=>{throw Error('no separate reader')},setTimer:()=>1,clearTimer(){}});return{hub,now:()=>now,setNow:v=>now=v};}
function view(now,patch={}){const h=harness();h.setNow(now);return h.hub.admitDisplayPublication(pub(now,top(now,patch)));}
const pref=m.normalizeMonitorOutput({ymcc:{fields:{fpsLimit:true}}});
function wirePackets(data,now,seq){return[
  {type:'desktop-hud',protocol:1,hudId:1,nonce:'audit-native-nonce',seq,expiresAt:now+6000,show:true,preferences:pref,data},
  {type:'hud',protocol:1,runId:'a'.repeat(32),session:'audit-session-token',seq,operation:1,show:false,expiresAt:now+6000,game:null,preferences:pref,data},
];}
function admitWires([desktop,steam],now,lastSeq){return[
  m.admitDesktopHudFrame(desktop,1,'audit-native-nonce',now,lastSeq),
  m.admitHudFrame(steam,'a'.repeat(32),now,lastSeq),
];}
function wires(data,now){return admitWires(wirePackets(data,now,1),now,0).map(frame=>{assert(frame);return frame.data;});}
await test('cap has one independent switch and supports explicit enable and disable',()=>{assert.equal(m.HUD_METRICS.filter(metric=>metric.id==='fpsLimit').length,1);assert.equal(pref.ymcc.fields.fpsLimit,true);assert.equal(m.normalizeMonitorOutput({ymcc:{fields:{fpsLimit:false}}}).ymcc.fields.fpsLimit,false);});
await test('hardware/FPS/battery down does not discard confirmed Global cap',()=>{const v=view(100000);assert(m.monitorSnapshotHasFreshData(v,100000));const d=m.hudFromUniformSnapshot(v,100000);assert.equal(d.stale,false);assert.equal(m.hudValue(d,'fpsLimit'),'120');assert.equal(m.hudValue(d,'fps'),'—');assert.equal(m.hudValue(d,'cpuPower'),'—');assert.deepEqual(d.freshUntil,{fpsLimit:106000});});
await test('explicit valid zero displays unlimited and is not auto-hidden',()=>{const d=m.hudFromUniformSnapshot(view(100000,{fpsLimit:0}),100000);assert.equal(m.hudValue(d,'fpsLimit'),'不限');assert.equal(m.hudVisibleFields(pref.ymcc.fields,d,true).fpsLimit,true);});
await test('unknown invalid source never displays unlimited or stale cached value',()=>{for(const patch of [{fpsLimit:0,fpsLimitValid:false},{fpsLimit:0,fpsLimitSource:'unavailable'},{fpsLimit:0,fpsLimitSource:'game-profile'},{fpsLimit:0,fpsLimitSource:undefined},{fpsLimit:undefined,fpsLimitValid:undefined,fpsLimitTs:undefined,fpsLimitSource:undefined}]){const d=m.hudFromUniformSnapshot(view(100000,patch),100000);assert.equal(m.hudValue(d,'fpsLimit'),'—');assert.equal(m.hudVisibleFields(pref.ymcc.fields,d,true).fpsLimit,false);}});
await test('strict raw cap admission rejects null/string/blank/sign/range/boolean rather than converting to 0',()=>{for(const fpsLimit of [null,'0','120','',false,-1,1000001,NaN,Infinity,{},[]]){const v=view(100000,{fpsLimit});assert.equal(v.top.fpsLimitValid,false);assert.equal(v.top.fpsLimit,null);assert.equal(m.hudValue(m.hudFromUniformSnapshot(v,100000),'fpsLimit'),'—');}});
await test('cap timestamp requires safe positive integer; future and expired observation invisible',()=>{for(const fpsLimitTs of [0,-1,'100000',100000.2,Number.MAX_SAFE_INTEGER+1,100001,94000]){const v=view(100000,{fpsLimitTs});const d=m.hudFromUniformSnapshot(v,100000);assert.equal(m.hudValue(d,'fpsLimit'),'—');assert(!m.monitorSnapshotHasFreshData(v,100000));}});
await test('fractional cap preserved without truncating or adding zeros to integral cap',()=>{const d=m.hudFromUniformSnapshot(view(100000,{fpsLimit:59.94}),100000);assert.equal(m.hudValue(d,'fpsLimit'),'59.94');for(const value of [60,100,120,1000000])assert.equal(m.hudValue({...d,values:{fpsLimit:value}},'fpsLimit'),String(value));});
await test('new actual FPS cannot extend cap own measurement deadline',()=>{const h=harness(),v=h.hub.admitDisplayPublication(pub(100000,top(95000),{hwDown:false,fpsActive:true,fps:JSON.stringify({ts:100000,fps:100,pid:77,processCreated:'99',fpsSource:'hwinfo-presented',fpsObservedAt:100000})}));const d=m.hudFromUniformSnapshot(v,100000),aged=m.ageHudData(d,101000);assert.equal(m.hudValue(d,'fpsLimit'),'120');assert.equal(m.hudValue(aged,'fpsLimit'),'—');assert.equal(m.hudValue(aged,'fps'),'100');assert.equal(aged.stale,false);});
await test('both wire contracts carry cap+own deadline and expire without a transport frame',()=>{const d=m.hudFromUniformSnapshot(view(100000,{fpsLimit:0}),100000);for(const x of wires(d,100000)){assert.equal(m.hudValue(x,'fpsLimit'),'不限');assert.equal(x.freshUntil.fpsLimit,106000);assert.equal(m.hudValue(m.ageHudData(x,106000),'fpsLimit'),'—');}});
await test('malformed cap in a child packet is bounded not displayed',()=>{for(const value of [-1,Infinity,'120',true,1000001])for(const x of wires({...m.hudFromUniformSnapshot(view(100000),100000),values:{fpsLimit:value}},100000))assert.equal(x.values.fpsLimit,null);});
await test('new cap in either child wire requires its own freshness proof; legacy/transport lease cannot fabricate one',()=>{const original=m.hudFromUniformSnapshot(view(100000,{fpsLimit:0}),100000);for(const freshUntil of [undefined,{}, {hardware:106000},{fpsLimit:NaN},{fpsLimit:0},{fpsLimit:'106000'}])for(const d of wires({...original,freshUntil},100000)){assert.equal(d.values.fpsLimit,null);assert.equal(m.hudValue(d,'fpsLimit'),'—');}});
await test('stop/start removes pre-stop cap even when new HWiNFO data is valid',async()=>{const h=harness(),off=h.hub.acquire('test',{top:true});await flush();off();await flush();h.setNow(101000);const v=h.hub.admitDisplayPublication(pub(h.now(),top(h.now(),{ts:h.now(),hwDown:false,fpsLimitTs:99999}),{hwDown:false}));assert(v.top);assert.equal(v.top.fpsLimitValid,false);assert.equal(v.top.fpsLimit,null);assert.equal(v.top.fpsLimitTs,0);});
await test('stop floor preserves new cap without reviving old HWiNFO values',async()=>{const h=harness(),off=h.hub.acquire('test',{top:true});await flush();off();await flush();h.setNow(101000);const v=h.hub.admitDisplayPublication(pub(h.now(),top(h.now(),{ts:99000,hwDown:false}),{hwDown:false}));assert(v.top);assert.equal(v.top.ts,0);assert.equal(v.top.hwDown,true);assert.equal(v.top.fpsLimit,120);assert.equal(m.hudValue(m.hudFromUniformSnapshot(v,h.now()),'cpuPower'),'—');});
await test('out-of-order or retired-session cap cannot overwrite current publication',()=>{const h=harness();assert(h.hub.admitDisplayPublication(pub(h.now(),top(h.now()),{seq:2})));assert.equal(h.hub.admitDisplayPublication(pub(h.now(),top(h.now(),{fpsLimit:0}),{seq:1})),undefined);assert(h.hub.admitDisplayPublication(pub(h.now(),top(h.now(),{fpsLimit:60}),{session:2})));assert.equal(h.hub.admitDisplayPublication(pub(h.now(),top(h.now(),{fpsLimit:0}),{session:1,seq:999})),undefined);});
await test('same-session cap revocation reaches both HUDs before the old cap deadline without revoking FPS',()=>{
  const h=harness();
  const publish=(seq,patch)=>pub(h.now(),top(h.now(),patch),{seq,fpsActive:true,
    fps:JSON.stringify({ts:h.now(),fps:100,pid:77,processCreated:'99',fpsSource:'hwinfo-presented',fpsObservedAt:h.now()})});
  const first=publish(1),revoked={fpsLimit:null,fpsLimitValid:false,fpsLimitTs:0,fpsLimitSource:'unavailable'};
  const observe=(raw,seq,lastSeq,expected)=>{
    const snapshot=h.hub.admitDisplayPublication(raw);assert(snapshot);
    const data=m.hudFromUniformSnapshot(snapshot,h.now());
    const packets=wirePackets(data,h.now(),seq);
    for(const frame of admitWires(packets,h.now(),lastSeq)){
      assert(frame);assert.equal(m.hudValue(frame.data,'fpsLimit'),expected);
      assert.equal(m.hudValue(frame.data,'fps'),'100');assert.equal(frame.data.stale,false);
      if(expected==='—')assert.equal(frame.data.freshUntil?.fpsLimit,undefined);
    }
    return packets;
  };
  const older=observe(first,1,0,'120');
  h.setNow(101000);observe(publish(2,revoked),2,1,'—');
  assert.equal(h.hub.admitDisplayPublication(first),undefined);
  assert.deepEqual(admitWires(older,h.now(),2),[null,null]);
  h.setNow(102000);observe(publish(3,{fpsLimit:80}),3,2,'80');
});
await test('legacy sequence-zero display key changes on cap value/validity/time/source',()=>{const v=view(100000);v.seq=0;for(const patch of [{fpsLimit:60},{fpsLimitValid:false},{fpsLimitTs:100001},{fpsLimitSource:'unavailable'}])assert.notEqual(m.monitorSnapshotDisplayKey(v),m.monitorSnapshotDisplayKey({...v,top:{...v.top,...patch}}));});
await test('latest feed coalesces cap-only updates to 1 Hz and has one timer',()=>{let now=100000,id=0;const timers=new Map(),seen=[];const feed=m.createLatestDisplayFeed(null,{now:()=>now,key:m.monitorSnapshotDisplayKey,unavailable:v=>!m.monitorSnapshotHasFreshData(v,now),setTimer:(fn,ms)=>{timers.set(++id,{fn,ms});return id},clearTimer:id=>timers.delete(id)});feed.subscribe(v=>seen.push(v));feed.push(view(now));for(let i=1;i<=500;i++)feed.push(view(now,{fpsLimit:60+i}));assert.equal(timers.size,1);assert(seen.length<=2);now+=1000;const t=[...timers.values()][0];timers.clear();t.fn();assert.equal(seen.at(-1).top.fpsLimit,560);feed.dispose();assert.equal(timers.size,0);});
await test('cap has an independent bounded freshness deadline',()=>{assert.equal(m.HUD_FRESH_FAMILIES.filter(family=>family==='fpsLimit').length,1);const raw={...m.makeHudFixture(),freshUntil:{fpsLimit:106000,unknown:106000}};const d=m.boundedHudData(raw);raw.freshUntil.fpsLimit=999999;assert.deepEqual(d.freshUntil,{fpsLimit:106000});assert.equal(m.hudValue(m.ageHudData(d,106000),'fpsLimit'),'—');});
await test('native preview cap-only handshake carries real-source deadline without treating HW-down as empty',async()=>{let channel,callback;const sent=[],timers=new Map();let id=0;const owner=m.createHudPreviewOwner({available:()=>true,token:()=> 'preview-fps-audit-token',now:()=>100000,baseUrl:()=> 'http://preview.test/',createChild:async()=>1,closeChild:async()=>true,channel:()=>channel={onmessage:null,postMessage:v=>sent.push(v),close(){}},subscribe:cb=>{callback=cb;return()=>{}},acquire:()=>()=>{},readOnce:async()=>view(100000),childClosed:()=>()=>{},setTimer:(fn,ms)=>{timers.set(++id,{fn,ms});return id},clearTimer:id=>timers.delete(id)});const p=owner.open(pref);await flush();channel.onmessage({data:{kind:'ymcc-hud-preview-ready',token:'preview-fps-audit-token'}});await p;await flush();const packet=sent.findLast(v=>v.kind==='ymcc-hud-preview');assert(packet);assert.equal(packet.expiresAt,106000);assert.equal(packet.data.values.fpsLimit,120);assert.equal(packet.data.stale,false);owner.dispose();assert.equal(timers.size,0);});
const nativeFile=path.join(evidence,'native-fps-payloads.json');
await test('fractional cap timestamps cannot keep an otherwise empty display fresh',()=>{
 const now=100000,v=view(now);
 const altered={...v,top:{...v.top,fpsLimitTs:now-.5}};
 assert.equal(m.hudValue(m.hudFromUniformSnapshot(altered,now),'fpsLimit'),'—');
 assert.equal(m.monitorSnapshotHasFreshData(altered,now),false);
});
function readSample(file,key){
 if(!process.env.YMCC_FPS_AUDIT_OUT && (process.env.YMCC_SIM_RECOVERY_ONLY==='1'||!fs.existsSync(file)))
  return JSON.parse(readMonitorRecoveryInput(key).toString('utf8'));
 const source=resolveHwinfoInput(file);
 assert(fs.statSync(source).size<=1024*1024,'Oversized FPS sample');
 return JSON.parse(fs.readFileSync(source,'utf8'));
}
await test('extracted actual native publisher cap fixtures enter unified hub and both carriers',()=>{const inputs=readSample(nativeFile,'limit');for(const input of inputs){const h=harness();h.setNow(1700000000000);const v=h.hub.admitDisplayPublication(pub(h.now(),input.top));assert(v);const data=m.hudFromUniformSnapshot(v,h.now());for(const d of [data,...wires(data,h.now())])assert.equal(m.hudValue(d,'fpsLimit'),input.expected);}});
const observed=path.join(evidence,'CURRENT-GLOBAL-NATIVE.json');
if(!process.env.YMCC_FPS_AUDIT_OUT||fs.existsSync(observed))await test('recorded native Global observation through unified consumer and both wires (read only)',()=>{const input=readSample(observed,'global');assert(input.valid);const h=harness();h.setNow(input.observedAt);const v=h.hub.admitDisplayPublication(pub(h.now(),input.top));assert(v);const data=m.hudFromUniformSnapshot(v,h.now());const expected=input.top.fpsLimit===0?'不限':String(input.top.fpsLimit);for(const d of [data,...wires(data,h.now())])assert.equal(m.hudValue(d,'fpsLimit'),expected);});
const report={ok:cases.every(c=>c.ok),passed:cases.filter(c=>c.ok).length,failed:cases.filter(c=>!c.ok).length,cases,scope:'Actual production publisher fixtures/hub/model/wire/expiry/preview-owner; injected replies and time, no game/native-window proof.'};console.log(JSON.stringify(report,null,2));if(!report.ok)process.exitCode=1;
