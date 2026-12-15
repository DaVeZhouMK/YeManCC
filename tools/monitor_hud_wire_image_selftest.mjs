// Exact product owners and protocol admission with inert native/plugin IO.
// Images are synthetic accepted raster data URLs; no product telemetry/image claim.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {pathToFileURL} from 'node:url';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
const root=process.cwd(),out=path.resolve(process.env.YMCC_HUD_WIRE_OUT||'../../../Build/Tasks/YMCC-Steam-HUD-Probe/hud-wire-active-image-20261017/tests');fs.mkdirSync(out,{recursive:true});
const {build}=createRequire(root+'/package.json')('esbuild'),checks=[],frames=[];const check=(name,fn)=>{fn();checks.push(name)},flush=async()=>{for(let i=0;i<40;i++)await Promise.resolve();};
async function load(before){const b=await build({stdin:{contents:"export * from './src/bridge/monitorHudModel.ts';export * from './src/bridge/monitorHudWire.ts';export * from './src/bridge/desktopHudOwner.ts';export * from './src/bridge/steamHudRelay.ts';export * from './src/bridge/desktopHudProtocol.ts';export * from './src/bridge/monitorHudProtocol.ts';",resolveDir:root,loader:'ts'},bundle:true,platform:'node',format:'esm',write:false,plugins:before?[{name:'frozen-old-owner',setup(b){b.onLoad({filter:/desktopHudOwner\.ts$/},args=>({contents:fs.readFileSync('tools/fixtures/monitor_desktop_owner_wire_before_20261017.ts','utf8'),loader:'ts',resolveDir:path.dirname(args.path)}))}}]:[]});const file=out+(before?'/before.mjs':'/after.mjs');fs.writeFileSync(file,b.outputFiles[0].text);return import(pathToFileURL(file)+'?'+Date.now())}
const before=await load(true),m=await load(false),custom='data:image/png;base64,'+'A'.repeat(43000),logo='data:image/png;base64,'+'B'.repeat(43000),nonce='hud-wire-image-owner-0001';
const freeze=value=>{if(value&&typeof value==='object'&&!Object.isFrozen(value)){for(const item of Object.values(value))freeze(item);Object.freeze(value)}return value};
const data=freeze({...m.hudFromUniformSnapshot(null,10000,null,false),gameLogo:logo});const originalData=JSON.stringify(data);
const preferences=(mode='game-logo')=>freeze(m.normalizeMonitorOutput({ymcc:{underlay:mode,underlayPreset:mode,underlayImage:custom,dataPreset:'detailed'}}));
function desktop(module,prefs){let listener,users=0,reads=0,time=10000,nextTimer=0;const timers=new Map(),sent=[],calls=[];
 const owner=module.createDesktopHudOwner({scope:'global',target:()=>null,nonce:()=>nonce,now:()=>time,sample:()=>{reads++;return data},acquire:()=>{users++;return()=>{users--}},observe:fn=>{listener=fn;return()=>{listener=null}},setTimer:(fn,ms)=>{timers.set(++nextTimer,{fn,ms});return nextTimer},clearTimer:id=>timers.delete(id),externalClock:true,invoke:async(command,args)=>{calls.push(command);if(command==='desktopHud.status')return {available:true,id:0};if(command==='desktopHud.create'){queueMicrotask(()=>listener?.('desktopHud.ready',{id:1,nonce}));return {id:1,nonce}}if(command==='desktopHud.frame'){const frame=args.frame;sent.push(frame);const bytes=Buffer.byteLength(JSON.stringify(frame));if(bytes<=65536)queueMicrotask(()=>listener?.('desktopHud.painted',{id:1,nonce,seq:frame.seq}));return bytes<=65536}if(command==='desktopHud.close')return true;throw Error(command)}});
 return {owner,sent,calls,users:()=>users,reads:()=>reads,timers,async start(){assert(await owner.available());const result=await owner.setVisible(true,prefs);await flush();return result},async step(mode){owner.updateAppearance(preferences(mode));time+=1000;owner.advance();await flush();return sent.at(-1)}};
}
const legacy=desktop(before,preferences());const baseline=await legacy.start();const oldFrame=legacy.sent[0];check('frozen production owner reproduces double-image frame rejection',()=>{assert(!baseline.confirmed);assert(Buffer.byteLength(JSON.stringify(oldFrame))>65536);assert.equal(oldFrame.preferences.ymcc.underlayImage,custom);assert.equal(oldFrame.data.gameLogo,logo)});fs.writeFileSync(out+'/BEFORE-FRAME.json',JSON.stringify(oldFrame));await legacy.owner.dispose();
const prefs=preferences(),saved=JSON.stringify(prefs),current=desktop(m,prefs);assert((await current.start()).confirmed);fs.writeFileSync(out+'/AFTER-FRAME.json',JSON.stringify(current.sent[0]));
check('desktop projects active fields without editing saved preset banks',()=>{
 const frame=current.sent[0];
 assert(!('dataPresetFields' in frame.preferences.ymcc));
 for(const {value:dataPreset} of m.HUD_DATA_PRESETS){
  const source=freeze(m.normalizeMonitorOutput({ymcc:{dataPreset,fields:{fps:false,cpuPower:true}}}));
  const previous=m.hudWirePreferences(source),next=m.hudDisplayWirePreferences(source);
  assert.strictEqual(previous.ymcc.dataPresetFields,source.ymcc.dataPresetFields);
  assert(previous.ymcc.dataPresetFields[dataPreset]);
  assert(!('dataPresetFields' in next.ymcc));
  const read=preferences=>m.admitDesktopHudFrame(JSON.parse(JSON.stringify({...frame,preferences})),1,nonce,frame.expiresAt-6000,frame.seq-1);
  const admitted=read(previous);assert(admitted);assert.deepEqual(read(next),admitted);
  for(const fields of [undefined,{}]){
   const legacy={...source,ymcc:{...source.ymcc,fields}};
   const wire=m.hudDisplayWirePreferences(legacy);
   assert.strictEqual(wire.ymcc.dataPresetFields,source.ymcc.dataPresetFields);
   assert.deepEqual(read(wire),read(m.hudWirePreferences(legacy)));
  }
 }
});
for(const mode of ['game-logo','custom','none','tifa','ac8-pink','custom','game-logo']){
 const frame=await current.step(mode),bytes=Buffer.byteLength(JSON.stringify(frame));fs.writeFileSync(out+'/'+mode.toUpperCase()+'-FRAME.json',JSON.stringify(frame));frames.push({mode,bytes,custom:!!frame.preferences.ymcc.underlayImage,logo:!!frame.data.gameLogo});
 check('desktop '+mode+' preserves only active raster and unchanged sensor data',()=>{assert(bytes<=65536);assert.equal(frame.preferences.ymcc.underlayImage,mode==='custom'?custom:'');assert.equal(frame.data.gameLogo,mode==='game-logo'?logo:'');assert.strictEqual(frame.data.values,data.values);assert.strictEqual(frame.data.coreUsage,data.coreUsage);assert.equal(m.admitDesktopHudFrame(frame,1,nonce,frame.expiresAt-6000,frame.seq-1)?.preferences.ymcc.underlay,mode)});
}
check('desktop retains one data lease and no extra reads per frame or lost saved custom picture',()=>{assert.equal(current.users(),1);assert.equal(current.reads(),current.sent.length);assert.equal(JSON.stringify(prefs),saved);assert.equal(JSON.stringify(data),originalData)});await current.owner.dispose();check('desktop disposal releases data and timers',()=>{assert.equal(current.users(),0);assert.equal(current.timers.size,0)});
const runId='a'.repeat(32),peer={connection:'1',runId,connected:true},game={appId:1091500,gameId:'1091500',browserGameId:'1091500',overlayTitle:'SP Overlay: 2/3/4',overlayPid:2,overlayBrowserId:3,ownerBrowserId:5,overlayBrowserType:4,overlayNativeAppId:1091500};
let time=10000,relay,users=0,reads=0,timer=0;const timers=new Map(),steam=[];
relay=m.createSteamHudRelay({now:()=>time,session:()=>nonce,sample:()=>{reads++;return data},acquire:()=>{users++;return()=>{users--}},externalClock:true,setTimer:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},clearTimer:id=>timers.delete(id),reply:async(connection,message)=>{assert.equal(connection,'1');if(message.type==='hud'){steam.push(message);queueMicrotask(()=>relay.request({...peer,request:{runId,command:'hud.ack',ok:true,status:{capable:true,game,shown:message.show,hiddenConfirmed:!message.show,session:message.session,operation:message.operation,reason:''}}}))}return true}});
relay.connected(peer);relay.request({...peer,request:{runId,command:'hud.status',status:{capable:true,game,shown:false,hiddenConfirmed:true,session:null,operation:0,reason:''}}});assert((await relay.setVisible(true,prefs)).confirmed);
check('Steam display accepts both full and compact preference frames, with legacy fallback',()=>{
 const frame=steam.at(-1);
 assert(frame.show&&!('dataPresetFields' in frame.preferences.ymcc));
 const read=preferences=>m.admitHudFrame(JSON.parse(JSON.stringify({...frame,preferences})),runId,time,frame.seq-1);
 for(const {value:dataPreset} of m.HUD_DATA_PRESETS){
  const source=freeze(m.normalizeMonitorOutput({ymcc:{dataPreset,fields:{fps:false,cpuPower:true}}}));
  for(const fields of [source.ymcc.fields,undefined,{}, {fps:undefined}]){
   const configured={...source,ymcc:{...source.ymcc,fields}};
   const full=m.hudWirePreferences(configured),compact=m.hudDisplayWirePreferences(configured);
   assert.equal('dataPresetFields' in compact.ymcc,fields!==source.ymcc.fields);
   const prior=read(full);assert(prior);
   assert.deepEqual(read(compact),prior);
   const oldRenderer=wire=>m.normalizeHudDisplayPreferences(m.normalizeMonitorOutput(JSON.parse(JSON.stringify(wire)),false));
   assert.deepEqual(oldRenderer(full),oldRenderer(compact));
   assert.deepEqual(m.normalizeHudDisplayPreferences(prior.preferences),oldRenderer(full));
  }
 }
});
for(const mode of ['game-logo','custom','none','tifa','ac8-pink','custom','game-logo']){relay.updateAppearance(preferences(mode));time+=1000;relay.advance();await flush();const frame=steam.at(-1);check('existing Steam relay '+mode+' uses same image selection and unchanged protocol',()=>{assert.equal(frame.preferences.ymcc.underlayImage,mode==='custom'?custom:'');assert.equal(frame.data.gameLogo,mode==='game-logo'?logo:'');assert(Buffer.byteLength(JSON.stringify(frame))<=65536);assert.equal(m.admitHudFrame(frame,runId,time,frame.seq-1)?.preferences.ymcc.underlay,mode)});}
check('Steam relay retains one data lease and one sample per shown frame',()=>{assert.equal(users,1);assert.equal(reads,steam.filter(f=>f.show).length);assert.equal(JSON.stringify(prefs),saved);assert.equal(JSON.stringify(data),originalData)});await relay.setVisible(false,prefs);relay.dispose();check('Steam hide/dispose releases data and timers',()=>{assert.equal(users,0);assert.equal(timers.size,0)});
for(const mode of ['none','custom','game-logo']){const p=mode==='custom'?preferences(mode):m.normalizeMonitorOutput({ymcc:{underlay:mode,underlayPreset:mode}}),d=mode==='game-logo'?data:{...data,gameLogo:''};check('minimal '+mode+' packets omit inactive editable templates and preserve data identity',()=>{const wire=m.hudWirePreferences(p);assert.equal(wire.ymccTemplates,undefined);assert.equal(wire.ymccTemplate,p.ymccTemplate);assert.strictEqual(m.hudWireData(d,p),d)});}
const maxImage='data:image/png;base64,'+'C'.repeat(44976);for(const mode of ['custom','game-logo']){const p=m.normalizeMonitorOutput({ymcc:{underlay:mode,underlayPreset:mode,underlayImage:maxImage,dataPreset:'detailed'}}),d={...data,gameLogo:maxImage,coreClocks:Array(128).fill(7.123456789),frameTimes:Array(120).fill(999.123456789)};const frame={...current.sent[0],preferences:m.hudWirePreferences(p),data:m.hudWireData(d,p)};check('largest admitted '+mode+' raster plus extended arrays stays within native frame budget',()=>assert(Buffer.byteLength(JSON.stringify(frame))<=65536));}
const carrier=fs.readFileSync('native/monitor_desktop_hud.h','utf8');assert.equal(carrier.split('class Carrier {').length,2);fs.writeFileSync(out+'/wire-carrier-under-test.h',carrier.replace('class Carrier {','class Carrier {\npublic: // isolated test exposure'));
const cpp=path.resolve('tools/monitor_hud_wire_image_native_selftest.cpp'),exe=out+'/wire-image-native.exe';
const command=calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat')+'cl /nologo /std:c++20 /utf-8 /EHsc /W4 /DNOMINMAX /DUNICODE /D_UNICODE "'+cpp+'" /I"'+out+'" /I"'+root+'/native" /I"'+root+'/deps/webview2/build/native/include" /I"'+root+'/deps/json" /Fo"'+out+'/wire-image-native.obj" /Fe"'+exe+'" /link user32.lib gdi32.lib ole32.lib dcomp.lib\r\nif errorlevel 1 exit /b 1\r\n"'+exe+'" "'+out+'" "'+out+'/NATIVE-RESULT.json"\r\nexit /b %errorlevel%\r\n';
fs.writeFileSync(out+'/run-native.cmd',command);const run=spawnSync('cmd.exe',['/d','/c',out+'/run-native.cmd'],{encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:4e6});fs.writeFileSync(out+'/NATIVE-COMPILE-RUN.log',(run.stdout||'')+(run.stderr||''));assert.equal(run.status,0,((run.stdout||'')+(run.stderr||'')).slice(-5000));const native=JSON.parse(fs.readFileSync(out+'/NATIVE-RESULT.json','utf8'));assert(native.ok);
const result={ok:true,passed:checks.length,checks,frames,beforeBytes:Buffer.byteLength(JSON.stringify(oldFrame)),afterBytes:Buffer.byteLength(JSON.stringify(current.sent[0])),sourceSha256:Object.fromEntries(['src/bridge/desktopHudOwner.ts','src/bridge/steamHudRelay.ts','src/bridge/monitorHudWire.ts','src/bridge/monitorHudModel.ts'].map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')])),nativeLimitHere:native,liveAppChanged:false,realImageDecodeTested:false,newCollectors:0};fs.writeFileSync(out+'/RESULT.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
