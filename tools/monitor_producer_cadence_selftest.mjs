// Producer cadence proofs + numeric boundaries through the actual shared Vue HUD.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {createServer} from 'node:http';import {monitorHudVuePlugin} from './monitor_hud_vue_build.mjs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {resolveHwinfoBaseline,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd().replaceAll('\\','/'),workspace='G:/YeManCC-Work';
const args=process.argv.slice(2),current=args[0]==='--native-current'&&args.length===1;
const browserMode=args[0]==='--browser'&&args.length===3;
assert(current||browserMode||args[0]==='--model-only'&&args.length===1,
  'Use --native-current, --model-only or --browser <workspace Playwright entry> <workspace Chromium executable>');
assert(!process.env.YMCC_CADENCE_OUT,'YMCC_CADENCE_OUT is retired; this fixture uses self-cleaning scratch');
assert(!process.env.ESBUILD_BINARY_PATH,'Unset ESBUILD_BINARY_PATH for this fixture');
function workspaceFile(file){
  const physical=fs.realpathSync.native(path.resolve(file)),relative=path.relative(workspace,physical);
  assert(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith(`..${path.sep}`)&&fs.statSync(physical).isFile(),
    'Cadence fixture dependency must resolve inside the workspace');
  return physical;
}
const [playwright,executablePath]=browserMode?args.slice(1).map(workspaceFile):[];
const baseline=current?null:resolveHwinfoBaseline(`${workspace}/Build/Tasks/YMCC-Steam-HUD-Probe/cadence-layout-20261013/NATIVE-CADENCE.json`,
  '5b7282baa836dbb1e9ade463af91bbe235ad36b7cfd622fdb90e5f429c39b706');
await withHwinfoFixtureOutput(null,'producer-cadence',async(out,env)=>{
const native=current?compileCadence(out,env):JSON.parse(fs.readFileSync(baseline,'utf8'));
assert(native.ok);
const req=createRequire(root+'/package.json'),esbuild=workspaceFile(req.resolve('esbuild'));
const scoped={TEMP:out,TMP:out,TMPDIR:out,ESBUILD_BINARY_PATH:workspaceFile(createRequire(esbuild).resolve(`@esbuild/win32-${process.arch}/esbuild.exe`))};
const previous=Object.fromEntries(Object.keys(scoped).map(key=>[key,process.env[key]]));
Object.assign(process.env,scoped);let stop;
try {
const {build,stop:stopBuild}=req(esbuild);stop=stopBuild;
const checks=[];function check(name,f){f();checks.push(name);}
const exports="export * from './src/bridge/monitorHudModel.ts';export * from './src/bridge/monitorHudFreshness.ts';export * from './src/bridge/monitorFrameTime.ts';export * from './src/bridge/monitorData.ts';export * from './src/bridge/monitorFpsHardware.ts';";const model=await build({stdin:{contents:exports,loader:'ts',resolveDir:root},bundle:true,platform:'node',format:'esm',write:false});fs.writeFileSync(out+'/cadence-model.mjs',model.outputFiles[0].text);const m=await import(pathToFileURL(out+'/cadence-model.mjs').href);const n=1700000000000,p=native.packets;
const envelope=(fps,at)=>({schema:1,available:true,session:1,relayEpoch:0,generation:1,seq:1,collectedAt:at,heartbeatAt:at,hwinfoOkAt:at,hwDown:false,topActive:false,fpsActive:true,fps:JSON.stringify(fps)});function admit(fps,at){const hub=m.createMonitorDataHub({now:()=>at,invoke:async()=>null,readTextFile:async()=>'',setTimer:()=>1,clearTimer:()=>{}});return hub.admitDisplayPublication(envelope(fps,at));}
check('3-second producer remains admitted with real FPS and low',()=>{const v=admit(p.hardwareWait,n+3100),d=m.hudFromUniformSnapshot(v,n+3100);assert.equal(d.values.fps,120);assert.equal(d.values.fps1,88);assert.equal(d.freshUntil.fps,n+(current?6000:5000));assert.equal(d.freshUntil.fps1,n+(current?6000:5000))});
check('next scheduled HW poll contributes a second true curve point',()=>{const d=m.hudFromUniformSnapshot(admit(p.hardwareNext,n+3800),n+3800);assert.deepEqual(d.frameTimes,[8.3,8.1]);assert.equal(m.hudMetricAvailable(d,'frametimeGraph'),true);assert.equal(d.freshUntil.frametime,n+(current?9000:8000))});
check('independent frame expires while newer FPS remains alive',()=>{const d=m.hudFromUniformSnapshot(admit(p.missingFrame,n+2800),n+2800),aged=m.ageHudData(d,n+5000);assert.equal(aged.values.fps,120);assert.deepEqual(aged.frameTimes,[]);assert.equal(aged.values.frametime,null)});
for(const raw of [undefined,null,'120',NaN,Infinity,-1,1000001])check('invalid main FPS cannot become zero: '+String(raw),()=>assert.equal(admit({...p.hardwareWait,fps:raw},n+3100),undefined));
if(current){
  check('current cold zero offers no FPS, but independently measured zero LOW remains valid',()=>{
    assert.equal(p.zero,null);
    const d=m.hudFromUniformSnapshot(admit(p.zeroLow,n+4800),n+4800);
    assert.equal(d.values.fps,120);assert.equal(d.values.fps1,0);
  });
  assert.equal(p.periodBounds.length,9);
  for(const {input,period,deadline,hardwareDeadline,packet} of p.periodBounds){
    check(`actual current wire period ${input} → ${period} uses unchanged exclusive deadlines`,()=>{
      const at=deadline-1,view=admit(packet,at),d=m.hudFromUniformSnapshot(view,at);
      assert.equal(view.fps.hardwarePollPeriodMs,period);assert.equal(view.fps.gpu,20);
      assert.equal(d.values.fps,120);assert.equal(d.values.fps1,88);assert.deepEqual(d.frameTimes,[8.3]);
      assert.equal(d.freshUntil.fps,deadline);assert.equal(d.freshUntil.fps1,deadline);assert.equal(d.freshUntil.frametime,deadline);
      const late=admit({...packet,ts:deadline},deadline);
      assert.equal(m.hudFromUniformSnapshot(late,deadline).values.fps,undefined);
      assert(m.fpsHardwareProofFresh(packet,hardwareDeadline-1));assert(!m.fpsHardwareProofFresh(packet,hardwareDeadline));
    });
  }
  check('front-end rejects non-canonical packets rather than treating them as normalized producer output',()=>{
    const packet={...p.periodBounds.at(-1).packet,fpsPollPeriodMs:60001,hardwarePollPeriodMs:60001};
    const view=admit(packet,n+800);
    assert.equal(view.fps.gpu,null);assert(!m.fpsDisplayFresh(view.fps,n+800,false));
  });
}else check('historical wire zero is admitted with no fabricated curve',()=>{const d=m.hudFromUniformSnapshot(admit(p.zero,n+3100),n+3100);assert.equal(d.values.fps,0);assert.deepEqual(d.frameTimes,[])});
for(const raw of [undefined,null,'30',-1,101])check('invalid GPU cannot become real zero: '+String(raw),()=>assert.equal(admit({...p.hardwareWait,gpu:raw},n+3100).fps.gpu,null));
for(const [name,packet,at]of [['extended HW deadline',{...p.hardwareWait,fpsValidUntil:n+5500},n+3100],['legacy RTSS FPS',{...p.hardwareWait,fpsSource:'rtss',fpsObservedAt:n,fpsPollPeriodMs:0,fpsValidUntil:n+5000},n+3100],['absent period',{...p.hardwareWait,fpsPollPeriodMs:undefined},n+3100]])check(name+' is rejected',()=>assert.equal(m.fpsDisplayFresh(packet,at,false),false));
check('frame deadline cannot be extended by transport',()=>assert.equal(m.presentedFrameTime({...p.hardwareNext,frameTimeValidUntil:n+8500}),null));
check('orphan FPS deadline cannot masquerade as a legacy packet',()=>assert.equal(m.fpsDisplayFresh({ts:n+1000,pid:77,fps:120,fpsValidUntil:n+9000},n+1000,false),false));
check('orphan FPS period cannot masquerade as a legacy packet',()=>assert.equal(m.fpsDisplayFresh({ts:n+1000,pid:77,fps:120,fpsPollPeriodMs:3000},n+1000,false),false));
check('orphan low period cannot provide a fresh LOW observation', () => {
  const at = n + 1000;
  const view = admit({ts: at, pid: 77, fps: 120, fps1: 88, fps1PollPeriodMs: 3000}, at);
  assert.equal(view?.fps?.fps1PollPeriodMs, 3000);
  assert.equal(m.fps1DisplayFresh(view.fps, at, false, view.collectedAt), false);
  assert.equal(m.hudMetricAvailable(m.hudFromUniformSnapshot(view, at), 'fps1'), false);
});
check('orphan low period cannot display LOW on an admitted main FPS payload', () => {
  const at = n + 3100;
  const packet = {...p.hardwareWait, fps1Source: undefined, fps1ObservedAt: undefined,
    fps1ValidUntil: undefined, fps1PollPeriodMs: 3000};
  const view = admit(packet, at);
  assert.equal(view.fps.fps1PollPeriodMs, 3000);
  const hud = m.hudFromUniformSnapshot(view, at);
  assert.equal(hud.values.fps, 120);
  assert.equal(hud.values.fps1, null);
});
if(!browserMode){
  console.log(JSON.stringify({ok:true,input:current?'current Native compilation':'pinned historical Native receipt',
    nativeChecks:current?native.checks.length:'NOT_RUN',modelChecks:checks.length,browser:'NOT_RUN'}));
  return;
}
const entry=`import {mountMonitorHud} from './src/bridge/monitorHudRenderer.ts';import {makeHudFixture,normalizeMonitorOutput,HUD_LAYOUTS,HUD_METRICS,hudDataPresetFields,hudFromUniformSnapshot} from './src/bridge/monitorHudModel.ts';let clock=1700000000000;Date.now=()=>clock;const d=makeHudFixture();let p=normalizeMonitorOutput();let mode='fixture';const r=mountMonitorHud(document.querySelector('#hud'),{preferences:p,data:d});window.__layouts=HUD_LAYOUTS.map(x=>x.value);window.__set=(layout,preset,scale)=>{mode='fixture';document.querySelector('#hud').style.width='1920px';p=normalizeMonitorOutput({ymcc:{layout,scale,hideUnavailable:true,underlayPreset:'tifa',underlayOpacity:.15,fields:hudDataPresetFields(preset)}});r.update(p,d)};window.__value=(id,v)=>r.update(p,{...d,values:{...d.values,[id]:v}});window.__estimate=v=>r.update(p,{...d,batteryPowerEstimated:v,batteryTimeEstimated:v});window.__has=id=>!!document.querySelector('[data-hud-metric="'+id+'"] .hud-value-digits');window.__shape=()=>{const el=document.querySelector('[data-monitor-hud]'),b=el.getBoundingClientRect(),im=el.querySelector('.hud-image-underlay'),i=im?.getBoundingClientRect();return {width:b.width,height:b.height,image:i?{width:i.width,height:i.height}:null,imageCount:el.querySelectorAll('.hud-image-underlay').length,metricCount:el.querySelectorAll('[data-hud-metric]').length}};window.__temp=()=>Array.from(document.querySelectorAll('[data-hud-metric="cpuTemp"] .hud-temp-warning')).map(el=>({visible:getComputedStyle(el).visibility,ariaHidden:el.getAttribute('aria-hidden')}));window.__cadence=(layout,curve,packet,at)=>{clock=at;if(mode!=='cadence'||p.ymcc.layout!==layout||p.ymcc.fields.frametimeGraph!==curve){mode='cadence';p=normalizeMonitorOutput({ymcc:{layout,scale:1.4,hideUnavailable:true,underlayPreset:'tifa',fields:Object.fromEntries(HUD_METRICS.map(v=>[v.id,['fps','fps1'].includes(v.id)||v.id==='frametimeGraph'&&curve]))}})}r.update(p,hudFromUniformSnapshot({hwDown:false,fps:packet,collectedAt:at},at))};`;
const built=await build({stdin:{contents:entry,loader:'ts',resolveDir:root},bundle:true,platform:'browser',format:'iife',alias:{'@':root+'/src'},plugins:[monitorHudVuePlugin(root)],write:false});const html='<meta charset="utf-8"><style>body{margin:0;background:#263344}#hud{width:1920px}</style><div id="hud"></div><script>'+built.outputFiles[0].text.replaceAll('</script','<'+String.fromCharCode(92)+'/script')+'</script>';fs.writeFileSync(out+'/regression.html',html);const server=createServer((q,r)=>{r.setHeader('Content-Type','text/html;charset=utf-8');r.end(html)});const {chromium}=req(playwright);let browser,transitions=0,cadenceCases=0;const coverage=[],errors=[];
try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});browser=await chromium.launchPersistentContext(path.join(out,'profile'),{headless:true,executablePath,viewport:{width:1920,height:1080},env:{...env,USERPROFILE:out,HOME:out,APPDATA:out,LOCALAPPDATA:out,PLAYWRIGHT_BROWSERS_PATH:out},args:['--disable-breakpad','--disable-background-networking','--disk-cache-dir='+path.join(out,'disk-cache')]});const page=await browser.newPage();page.on('pageerror',e=>errors.push(String(e)));await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.__set);const layouts=await page.evaluate(()=>window.__layouts);const shape=()=>page.evaluate(()=>window.__shape());const stable=(a,b,context)=>{for(const key of ['width','height'])assert(Math.abs(a[key]-b[key])<.05,JSON.stringify({context,key,a,b}));assert.equal(a.imageCount,1);assert.equal(b.imageCount,1);for(const key of ['width','height'])assert(Math.abs(a.image[key]-b.image[key])<.05,JSON.stringify({context,key,a,b}));};
for(const layout of layouts)for(const preset of ['minimal','standard','detailed'])for(const scale of [1,1.4,2]){await page.evaluate(v=>window.__set(...v),[layout,preset,scale]);await page.waitForTimeout(25);for(const [id,a,b]of [['cpuPower',9.9,120.5],['gpuPower',9.9,450.5],['cpuTemp',89,91],['gpuTemp',89,91],['batteryPower',-9.9,-100.5],['batteryTime',9,480],['netDown',0,1234.5],['diskRead',0,1234.5],['ramUsed',9.9,120.5],['tdpLimit',45,120],['cpuUsage',0,100],['gpuUsage',0,100],['fanSpeed',0,100],['vramUsage',0,100],['ramUsage',0,100],['fpsLimit',0,120]]){if(!await page.evaluate(id=>window.__has(id),id))continue;await page.evaluate(v=>window.__value(...v),[id,a]);await page.waitForTimeout(12);const first=await shape();if(id==='cpuTemp')assert.equal((await page.evaluate(()=>window.__temp()))[0].visible,'hidden');await page.evaluate(v=>window.__value(...v),[id,b]);await page.waitForTimeout(15);const second=await shape();stable(first,second,{layout,preset,scale,id});if(id==='cpuTemp'){const warning=(await page.evaluate(()=>window.__temp()))[0];assert.equal(warning.visible,'visible');assert.equal(warning.ariaHidden,'false');}++transitions;coverage.push({layout,preset,scale,id});}if(await page.evaluate(()=>window.__has('batteryPower'))){await page.evaluate(()=>window.__estimate(false));await page.waitForTimeout(12);const base=await shape();await page.evaluate(()=>window.__estimate(true));await page.waitForTimeout(15);stable(base,await shape(),{layout,preset,scale,id:'estimatedPrefix'});++transitions;}}
for(const layout of layouts)for(const curve of [false,true]){await page.evaluate(v=>window.__cadence(...v),[layout,curve,p.hardwareNext,n+3800]);await page.waitForTimeout(35);const baseline=await shape();for(const at of [n+4000,n+5000,n+6000,n+7000,n+7999]){await page.evaluate(v=>window.__cadence(...v),[layout,curve,p.hardwareNext,at]);await page.waitForTimeout(15);stable(baseline,await shape(),{layout,curve,at});++cadenceCases;}}
await page.evaluate(()=>window.__set('corner','minimal',1.4));await page.evaluate(()=>window.__value('cpuTemp',91));await page.waitForTimeout(40);await page.screenshot({path:out+'/compact-warning.png',fullPage:true});assert.deepEqual(errors,[]);
}finally{try{if(browser)await browser.close();}finally{if(server.listening)await new Promise(r=>server.close(r));}}
fs.writeFileSync(out+'/CADENCE-LAYOUT.json',JSON.stringify({ok:true,checks,transitions,cadenceCases,coverage,errors,scope:'Production native packets/model/admission + actual Vue/CSS at 3 scales. No active-game acceptance.'},null,2));console.log(JSON.stringify({ok:true,checks:checks.length,transitions,cadenceCases},null,2));

}finally{
  try{await stop?.();}finally{
    for(const [key,value] of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
}
});

function compileCadence(out,fixtureEnv){
  const source='tools/monitor_producer_cadence_selftest.cpp';
  const inputs=[source,'native/monitor_frame_output.h','native/monitor_frame_time.h'];
  const hashes=()=>inputs.map(file=>createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex'));
  const before=hashes();
  const env={...fixtureEnv,VSCMD_SKIP_SENDTELEMETRY:'1'};
  for(const key of Object.keys(env))if(/^(CL|_CL_|LINK|_LINK_|LIBPATH|VSCMD_DEBUG)$/i.test(key))delete env[key];
  const batch=out+'/compile.cmd',exe=out+'/cadence.exe',receipt=out+'/NATIVE-CADENCE.json';
  const vc='C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
  fs.writeFileSync(batch,['@echo off',`call "${vc}" >nul`,'if errorlevel 1 exit /b %errorlevel%',
    `cl /nologo /std:c++20 /EHsc /utf-8 /MT /W4 /WX "${root}/${source}" /Fo"${out}/cadence.obj" /Fe"${exe}"`,
    'exit /b %errorlevel%'].join('\r\n'));
  const options={cwd:out,env,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:2e6};
  const compile=spawnSync('cmd.exe',['/d','/s','/c',`""${batch}""`],{...options,windowsVerbatimArguments:true});
  if(compile.error)throw compile.error;
  assert.equal(compile.status,0,`Native cadence compile: ${compile.stdout}\n${compile.stderr}`);
  const run=spawnSync(exe,[receipt],options);
  if(run.error)throw run.error;
  assert(fs.existsSync(receipt),`Native cadence produced no receipt (${run.status}): ${run.stdout}\n${run.stderr}`);
  const report=JSON.parse(fs.readFileSync(receipt,'utf8'));
  assert.deepEqual(hashes(),before,'Native cadence inputs changed during run');
  assert.equal(run.status,0,JSON.stringify({stage:'Native cadence',failures:report.checks.filter(row=>!row.ok)}));
  assert(report.ok&&report.checks.length>0&&report.checks.every(row=>row.ok));
  return report;
}
