import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {pathToFileURL} from 'node:url';
const root=process.cwd(),out=path.resolve(process.argv[2]);fs.mkdirSync(out,{recursive:true});const req=createRequire(root+'/package.json');const runtime='C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';const {chromium}=createRequire(runtime+'/_uv-mainline.cjs')('playwright');
let source=fs.readFileSync(root+'/tools/lib/continuousPerformancePreview.mjs','utf8').replace("const root=path.resolve(import.meta.dirname,'../..')",'const root='+JSON.stringify(root));
source=source.replace("const styles=[];",`mocks.ipc="export * from './tools/fixtures/undervolt_trial/browserPorts';";
mocks.cpuctl="export {probeUndervolt,setUndervolt} from './tools/fixtures/undervolt_trial/browserPorts';";
mocks.previewRouter="export const useRouter=()=>({push:()=>window.__uvShowSettings(true)}),isNavigationFailure=()=>false;";
if(mocks.ccdRuntime)mocks.ccdRuntime+="\\nexport const retryCurrentCcd=async()=>{};";
const styles=[];`);
source=source.replace('const built=await build(',`entry+="\\nimport UvCard from './src/components/UndervoltCard.vue';import {startUndervoltRuntime,undervoltPresentationAllowed,undervoltState} from './src/bridge/undervoltRuntime';";
const start=entry.indexOf("const dedicated=params.get('dedicated')==='1';const app="),end=entry.indexOf("app.mount('#app');",start);
assert(start>=0&&end>start);entry=entry.slice(0,start)+"const settingsShown=ref(!params.has('performance'));const presentation=ref(!params.has('hidden'));window.__uvShowSettings=value=>settingsShown.value=value;window.__uvSetPresented=value=>presentation.value=value;window.__uvStartup=startUndervoltRuntime();window.__uvState=undervoltState;const app=createApp({render:()=>h('div',[h('div',{style:{display:'flex',gap:'6px',marginBottom:'8px'}},[h('button',{id:'test-performance',onClick:()=>settingsShown.value=false},'性能调度'),h('button',{id:'test-settings',onClick:()=>settingsShown.value=true},'设置')]),settingsShown.value?h(UvCard):h(Page)])});app.provide(undervoltPresentationAllowed,presentation);"+entry.slice(end);
const built=await build(`);
source=source.replace('builder.onResolve({filter:/.*/},args=>{',"builder.onResolve({filter:/.*/},args=>{const port=args.path.split('/').pop().replace(/\\.ts$/,'');if((args.importer.endsWith('undervoltRuntime.ts')&&(port==='ipc'||port==='cpuctl'))||(args.importer.endsWith('powerLifecycleState.ts')&&port==='ipc'))return {path:port,namespace:'fixture'};if(args.path==='vue-router')return {path:'previewRouter',namespace:'fixture'};");
fs.writeFileSync(out+'/build-browser.mjs',source,{flag:'wx'});const {createPerformancePreviewServer}=await import(pathToFileURL(out+'/build-browser.mjs'));const server=await createPerformancePreviewServer(0,{realNavigation:true});let browser;const errors=[],cases=[];
try{
 browser=await chromium.launch({channel:'msedge',headless:true});
 {
  for(const mode of ['normal','failFirstWakeProbe','failEveryWakeProbe']){
  const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/?holdFirstProbe=1&'+mode+'=1');
  const completedProbes=mode==='normal'?2:3;
  const afterWake=[true,mode==='failEveryWakeProbe'?null:true,completedProbes,[]];
  await page.waitForFunction(()=>window.__uvPorts.stats.probe===1);
  const inspect=()=>page.evaluate(()=>[window.__uvState.ready,window.__uvState.capability?.available??null,window.__uvPorts.stats.probe,window.__uvPorts.stats.hardware]);
  await page.evaluate(async()=>{window.__uvPorts.settleSleepWithoutTrialNotice(true);await window.__settle();});
  assert.deepEqual(await inspect(),[false,null,1,[]],'new probe must wait for public Ready');
  await page.evaluate(async()=>{window.__uvPorts.publishReady();await window.__settle();});
  assert.deepEqual(await inspect(),afterWake,'a visible page must resume its probe without waiting for the retired reply');
  await page.evaluate(async()=>{window.__uvPorts.releaseFirstProbe();await window.__settle();});
  assert.deepEqual(await inspect(),afterWake,'the retired probe cannot overwrite current capability');
  await page.evaluate(async()=>{window.__uvPorts.settleSleepWithoutTrialNotice();await window.__settle();});
  assert.deepEqual(await inspect(),afterWake,'the interrupted probe gets at most one retry');
  cases.push({visibleCapabilityReadRecoversOnReady:mode!=='failEveryWakeProbe',mode,staleCapabilityRejected:true,noVoltageWrite:true});await page.close();
  }
 }
 {
  const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/?hidden=1&saved=on&holdFirstProbe=1');
  await page.waitForFunction(()=>window.__uvPorts.stats.probe===1);
  await page.evaluate(async()=>{
   window.__uvPorts.settleSleepWithoutTrialNotice(true);await window.__settle();
   window.__uvPorts.publishReady();await window.__settle();
   window.__uvSetPresented(true);await window.__settle();
  });
  const inspect=()=>page.evaluate(()=>[window.__uvState.ready,window.__uvState.stage,window.__uvPorts.stats.probe,window.__uvPorts.stats.hardware,window.__uvPorts.stats.saves]);
  assert.deepEqual(await inspect(),[true,'suspended',2,[],0],'current presentation must finish before the old startup probe returns');
  await page.evaluate(async()=>{window.__uvPorts.releaseFirstProbe();await window.__uvStartup;await window.__settle();});
  assert.deepEqual(await inspect(),[true,'suspended',2,[],0],'the old startup probe cannot replay saved voltage');
  await page.locator('.uv-setting-toggle').click();await page.waitForFunction(()=>window.__uvState.pending);
  assert.equal(await page.evaluate(()=>window.__uvPorts.stats.hardware.length),1);
  cases.push({oldStartupCapabilityReadRetired:true,currentPresentationAndManualTrialRecover:true});await page.close();
 }
 {
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port+'/?hidden=1&holdPresentationRead=1');
  await page.evaluate(async()=>{
   await window.__uvStartup;await window.__settle();
   Object.assign(window.__uvPorts.state,{token:1,pending:true,stage:'pending',remaining:12});
   window.__uvSetPresented(true);
  });
  await page.waitForFunction(()=>window.__uvPorts.presentationReadHeld());
  await page.evaluate(async()=>{
   window.__uvPorts.settleSleepWithoutTrialNotice(true);await window.__settle();
   window.__uvPorts.releasePresentationRead();await window.__settle();
  });
  const inspect=()=>page.evaluate(()=>[window.__uvState.stage,window.__uvState.pending,window.__uvPorts.stats.reads,window.__uvPorts.stats.hardware,window.__uvPorts.stats.saves]);
  assert.deepEqual(await inspect(),['idle',false,2,[],0],'late presentation read cannot revive an unobserved trial during suspend');
  await page.evaluate(async()=>{window.__uvPorts.publishReady();await window.__settle();});
  assert.deepEqual(await inspect(),['suspended',false,3,[],0],'matching Ready reconciles the retired presentation read once');
  cases.push({presentationReadRetiredAcrossSuspend:true,noVoltageWriteOrSave:true});await page.close();
 }
 {
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port+'/?holdFirstBegin=1');
  await page.waitForFunction(()=>window.__uvState.ready);
  await page.locator('.uv-setting-toggle').click();
  await page.waitForFunction(()=>window.__uvPorts.beginHeld());
  await page.evaluate(async()=>{
   window.__uvPorts.settleSleepWithoutTrialNotice();await window.__settle();
  });
  assert.equal(await page.evaluate(()=>window.__uvState.busy),false,'the old begin reply must not hold the current Ready controls');
  assert.deepEqual(await page.evaluate(()=>window.__uvPorts.stats.hardware),[],'wake alone must not write voltage');
  await page.locator('.uv-setting-toggle').click();
  await page.waitForFunction(()=>window.__uvState.pending);
  await page.evaluate(async()=>{window.__uvPorts.releaseFirstBegin();await window.__settle();});
  assert.equal(await page.evaluate(()=>window.__uvPorts.stats.hardware.length),1,'a fresh click can start one trial');
  cases.push({oldBeginReplyRetired:true,freshClickStartsOneTrial:true});await page.close();
 }
 {
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port+'/?hidden=1&pending=1&holdFirstTrialRead=1');
  await page.waitForFunction(()=>window.__uvPorts.stats.reads===1);
  await page.evaluate(async()=>{await window.__settle();window.__uvPorts.settleSleepWithoutTrialNotice();await window.__settle();});
  const beforeReply=await page.evaluate(()=>[window.__uvState.stage,window.__uvPorts.stats.reads]);
  await page.evaluate(async()=>{window.__uvPorts.releaseFirstTrialRead();await window.__uvStartup;await window.__settle();});
  assert.deepEqual({beforeReply,afterReply:await page.evaluate(()=>[window.__uvState.stage,window.__uvState.pending,window.__uvPorts.stats.hardware,window.__uvPorts.stats.saves])},
    {beforeReply:['suspended',2],afterReply:['suspended',false,[],0]});
  cases.push({heldStartupTrialDoesNotBlockCurrentReadOrRestoreOldTrial:true});await page.close();
 }
 {
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port+'/?hidden=1&pending=1&holdFirstTrialRead=1&holdInitialPowerRead=1');
  await page.waitForFunction(()=>window.__uvPorts.stats.reads===1);
  await page.evaluate(async()=>{
   window.__uvPorts.settleSleepWithoutTrialNotice(true);await window.__settle();
   window.__uvPorts.releaseFirstTrialRead();await window.__uvStartup;await window.__settle();
  });
  const inspect=()=>page.evaluate(()=>[window.__uvState.pending,window.__uvPorts.stats.reads,window.__uvPorts.stats.probe,window.__uvPorts.stats.hardware,window.__uvPorts.stats.saves]);
  assert.deepEqual(await inspect(),[false,1,0,[],0],'first public Suspend must retire the startup trial response');
  await page.evaluate(async()=>{window.__uvPorts.publishReady();window.__uvPorts.releaseInitialPowerRead();await window.__settle();});
  assert.deepEqual(await inspect(),[false,2,0,[],0],'public Ready must reconcile the retired read once');
  assert.equal(await page.evaluate(()=>window.__uvState.stage),'suspended');
  cases.push({firstPublicSuspendRetiresStartupRead:true,currentReadyReadOnce:true});await page.close();
 }
 {
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port+'/?hidden=1&pending=1&failStartupTrialRead=1&holdInitialPowerRead=1');
  const inspect=()=>page.evaluate(()=>[window.__uvState.stage,window.__uvPorts.stats.reads,window.__uvPorts.stats.probe,window.__uvPorts.stats.hardware,window.__uvPorts.stats.saves]);
  await page.evaluate(async()=>{await window.__uvStartup;await window.__settle();});
  assert.deepEqual(await inspect(),['idle',1,0,[],0]);
  await page.evaluate(async()=>{window.__uvPorts.settleSleepWithoutTrialNotice(true);await window.__settle();});
  assert.deepEqual(await inspect(),['idle',1,0,[],0],'suspend must preserve the unresolved read without starting it');
  await page.evaluate(async()=>{window.__uvPorts.publishReady();window.__uvPorts.releaseInitialPowerRead();await window.__settle();});
  assert.deepEqual(await inspect(),['suspended',2,0,[],0],'current Ready must reconcile a failed startup trial read in the background');
  await page.evaluate(async()=>{window.__uvPorts.settleSleepWithoutTrialNotice();await window.__settle();});
  assert.deepEqual(await inspect(),['suspended',2,0,[],0],'settled startup observation must not leave a recurring read');
  cases.push({failedStartupTrialReadRecoversOnPublicReady:true,noVoltageWriteOrSave:true});await page.close();
 }
 {
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port+'/?hidden=1&pending=1&failStartupTrialRead=1&holdInitialPowerRead=1');
  const inspect=()=>page.evaluate(()=>[window.__uvState.pending,window.__uvPorts.stats.reads,window.__uvPorts.stats.probe,window.__uvPorts.stats.hardware,window.__uvPorts.stats.saves]);
  await page.evaluate(async()=>{await window.__uvStartup;await window.__settle();});
  assert.deepEqual(await inspect(),[false,1,0,[],0]);
  await page.evaluate(async()=>{window.__uvPorts.releaseInitialPowerRead();await window.__settle();});
  assert.deepEqual(await inspect(),[true,2,0,[],0],'the first public Ready must reconcile a failed startup read without a new sleep');
  await page.evaluate(async()=>{window.__uvPorts.publishReady();await window.__settle();});
  assert.deepEqual(await inspect(),[true,2,0,[],0],'duplicate Ready must not replay startup work');
  cases.push({failedStartupTrialReadRecoversOnFirstReady:true,noVoltageWriteOrSave:true});await page.close();
 }
 {
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port+'/?hidden=1&pending=1&failStartupTrialRead=1&holdFirstTrialRead=1&holdInitialPowerRead=1');
  const inspect=()=>page.evaluate(()=>[window.__uvState.pending,window.__uvPorts.stats.reads,window.__uvPorts.stats.probe,window.__uvPorts.stats.hardware,window.__uvPorts.stats.saves]);
  await page.evaluate(async()=>{window.__uvPorts.releaseInitialPowerRead();await window.__settle();});
  assert.deepEqual(await inspect(),[false,1,0,[],0],'Ready must not start a concurrent startup read');
  await page.evaluate(async()=>{window.__uvPorts.releaseFirstTrialRead();await window.__uvStartup;await window.__settle();});
  assert.deepEqual(await inspect(),[true,2,0,[],0],'a startup failure after Ready must reconcile without another notification');
  cases.push({firstReadyBeforeStartupReadFailureReconciles:true,noVoltageWriteOrSave:true});await page.close();
 }
 for(const failure of ['none','transport','invalid-receipt']){
  const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/?hidden=1&pending=1'+(failure==='invalid-receipt'?'&invalidRecoveryTrialRead=1':''));
  await page.evaluate(async()=>{await window.__uvStartup;await window.__settle();});
  assert.equal(await page.evaluate(()=>window.__uvState.pending),true);
  await page.evaluate(async fail=>{window.__uvPorts.stats.failTrialRead=fail;window.__uvPorts.settleSleepWithoutTrialNotice();await window.__settle();},failure==='transport');
  assert.deepEqual(await page.evaluate(()=>[window.__uvState.pending,window.__uvState.stage,window.__uvPorts.stats.reads,window.__uvPorts.stats.hardware,window.__uvPorts.stats.saves]),[false,'suspended',failure==='none'?2:3,[],0],failure);
  cases.push({hiddenPendingTrialReconcilesFromMergedReady:true,failure,noVoltageWriteOrSave:true});await page.close();
 }
 for(const failures of [2,3]){
  const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/?hidden=1&pending=1&failRecoveryTrialReads='+failures);
  await page.evaluate(async()=>{await window.__uvStartup;await window.__settle();window.__uvPorts.settleSleepWithoutTrialNotice();await window.__settle();});
  const inspect=()=>page.evaluate(()=>[window.__uvState.stage,window.__uvState.pending,window.__uvPorts.stats.reads,window.__uvPorts.stats.hardware,window.__uvPorts.stats.saves]);
  assert.deepEqual(await inspect(),['pending',true,3,[],0]);
  await page.evaluate(async()=>{window.__uvPorts.reconcilePower();await window.__settle();});
  if(failures===3){
   assert.deepEqual(await inspect(),['pending',true,4,[],0],'a failed follow-up must stop until another shared read');
   await page.evaluate(async()=>{await window.__settle();});
   assert.deepEqual(await inspect(),['pending',true,4,[],0]);
   await page.evaluate(async()=>{window.__uvPorts.reconcilePower();await window.__settle();});
  }
  assert.deepEqual(await inspect(),['suspended',false,failures+2,[],0],'a later shared Ready read must recover the stranded trial');
  await page.evaluate(async()=>{window.__uvPorts.reconcilePower();await window.__settle();});
  assert.deepEqual(await inspect(),['suspended',false,failures+2,[],0]);
  cases.push({strandedTrialRecoversOnLaterSharedRead:true,failures,noVoltageWriteOrSave:true});await page.close();
 }
 for(const revoked of [false,true]){
  const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/?hidden=1&pending=1&failRecoveryTrialReads=1&holdFailedTrialRetry=1');
  const inspect=()=>page.evaluate(()=>[window.__uvState.stage,window.__uvState.pending,window.__uvPorts.stats.reads,window.__uvPorts.stats.hardware,window.__uvPorts.stats.saves]);
  await page.evaluate(async()=>{
   await window.__uvStartup;await window.__settle();window.__uvPorts.settleSleepWithoutTrialNotice();await window.__settle();
   for(let i=0;i<2;i++){window.__uvPorts.reconcilePower();await window.__settle();}
  });
  assert.deepEqual(await inspect(),['pending',true,3,[],0],'confirmations must not duplicate the held retry');
  await page.evaluate(async revoke=>{
   if(revoke)window.__uvPorts.settleSleepWithoutTrialNotice(true);
   window.__uvPorts.releaseRecoveryTrialRead();await window.__settle();
  },revoked);
  assert.deepEqual(await inspect(),revoked?['pending',true,3,[],0]:['suspended',false,4,[],0],'only a current held read can consume the retained confirmation');
  cases.push({heldTrialRetryUsesOneConfirmation:true,revoked,noVoltageWriteOrSave:true});await page.close();
 }
 {
  const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/?hidden=1&pending=1&reenterRecoveryTrialRead=1');
  await page.evaluate(async()=>{await window.__uvStartup;await window.__settle();});
  assert.equal(await page.evaluate(()=>window.__uvState.pending),true);
  await page.evaluate(async()=>{
   window.__uvPorts.settleSleepWithoutTrialNotice();await window.__settle();
   window.__uvPorts.settleSleepWithoutTrialNotice();await window.__settle();
  });
  const inspect=()=>page.evaluate(()=>[window.__uvState.stage,window.__uvState.pending,window.__uvPorts.stats.reads,window.__uvPorts.stats.hardware,window.__uvPorts.stats.saves]);
  assert.deepEqual(await inspect(),['suspended',false,3,[],0],'newest Ready must own the only replacement read');
  await page.evaluate(async()=>{window.__uvPorts.releaseRecoveryTrialRead();await window.__settle();});
  assert.deepEqual(await inspect(),['suspended',false,3,[],0]);
  cases.push({reentrantRecoveryKeepsNewestRead:true,noVoltageWriteOrSave:true});await page.close();
 }
 for(const height of [720,800]){
  const page=await browser.newPage({viewport:{width:1280,height}});page.setDefaultTimeout(5000);page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port);await page.locator('.uv-setting-toggle').waitFor();await page.waitForFunction(()=>window.__uvPorts.stats.probe===1);await page.clock.install();
  await page.locator('.uv-setting-toggle').focus();await page.evaluate(()=>window.__press('confirm'));await page.waitForFunction(()=>window.__uvPorts.state.pending);assert.equal(await page.evaluate(()=>window.__uvPorts.stats.hardware.at(-1)),0);
  await page.locator('.cpu-setting input[type=range]').fill('-6');await page.locator('.cpu-setting input[type=range]').dispatchEvent('change');await page.waitForFunction(()=>window.__uvPorts.stats.hardware.at(-1)===-6);
  await page.clock.runFor(10000);assert((await page.locator('.uv-trial').textContent()).includes('20 秒'));
  await page.locator('#test-performance').click();await page.locator('.uv-quick-button').waitFor();assert.equal(await page.locator('.cpu-setting').count(),0);assert((await page.locator('.uv-quick-button').textContent()).includes('开启'));
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('blur'));});
  await page.clock.runFor(20000);assert.equal(await page.evaluate(()=>window.__uvPorts.stats.saves),1);
  await page.locator('#test-settings').click();await page.locator('.cpu-setting').waitFor();assert((await page.locator('.uv-trial').textContent()).includes('已自动保存'));assert((await page.locator('.cpu-setting').textContent()).includes('-6 CO 步进'));assert.equal(await page.evaluate(()=>window.__uvPorts.stats.probe),1);
  await page.locator('#test-performance').click();await page.getByRole('button',{name:'降压',exact:true}).focus();await page.evaluate(()=>window.__press('confirm'));await page.waitForFunction(()=>window.__uvPorts.state.pending);await page.locator('#test-settings').click();assert((await page.locator('.uv-setting-toggle').textContent()).includes('关闭'));await page.clock.runFor(30000);assert.equal(await page.evaluate(()=>window.__uvPorts.stats.saves),2);
  await page.evaluate(()=>window.__uvPorts.stats.failNext=true);await page.locator('.uv-setting-toggle').click();await page.waitForFunction(()=>document.querySelector('.cpu-setting-error')?.textContent.includes('fixture failure'));assert.equal(await page.evaluate(()=>window.__uvPorts.state.pending),false);await page.clock.runFor(31000);assert.equal(await page.evaluate(()=>window.__uvPorts.stats.saves),2);
  await page.screenshot({path:out+'/'+height+'-settings.png'});cases.push({height,routeUnmountPreserved:true,backgroundSave:true,oneProbe:true,bothSwitchesShared:true,failedWriteNotSaved:true});await page.close();
 }
 const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/?rog=1');await page.getByRole('button',{name:'降压',exact:true}).waitFor();await page.getByRole('button',{name:'降压',exact:true}).click();assert.equal(await page.evaluate(()=>window.__uvPorts.stats.probe),0);assert.equal(await page.evaluate(()=>window.__uvPorts.stats.hardware.length),0);cases.push({rogRejectedBeforeProbe:true});await page.close();
 {
  const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port);
  await page.waitForFunction(()=>window.__uvState.ready);
  await page.locator('.uv-setting-toggle').click();
  await page.waitForFunction(()=>window.__uvState.pending);
  await page.getByRole('button',{name:'取消本次调整'}).click();
  await page.waitForFunction(()=>window.__uvState.stage==='cancelled');
  assert.deepEqual(await page.evaluate(()=>[window.__uvState.pending,window.__uvPorts.stats.hardware,window.__uvPorts.stats.saves]),[false,[0,0],0]);
  cases.push({cancelSendsRestoredTrialToken:true,noPersistence:true});await page.close();
 }
 for(const saved of ['on','off']){const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/?saved='+saved);await page.waitForFunction(()=>window.__uvPorts.stats.hardware.length===1);assert.equal(await page.evaluate(()=>window.__uvPorts.stats.hardware[0]),saved==='on'?-4:0);assert.equal(await page.evaluate(()=>window.__uvPorts.stats.saves),0);cases.push({startupSaved:saved,identityKeyOrderIndependent:true,noDuplicatePersistence:true});await page.close();}
 for(const path of ['/?hidden=1&performance=1','/?hidden=1','/?hidden=1&interrupted=1']){
  const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+path);await page.getByRole('button',{name:'降压',exact:true}).waitFor();
  await page.evaluate(async()=>{await window.__uvStartup;await window.__settle();});
  assert.deepEqual(await page.evaluate(()=>[window.__uvPorts.stats.reads,window.__uvPorts.stats.probe,window.__uvPorts.stats.hardware]),[1,0,[]]);
  await page.evaluate(()=>window.__uvSetPresented(true));await page.waitForFunction(()=>window.__uvState.ready&&window.__uvPorts.stats.reads===2);
  await page.evaluate(async()=>{window.__uvSetPresented(false);await window.__settle();window.__uvSetPresented(true);await window.__settle();});
  assert.deepEqual(await page.evaluate(()=>[window.__uvPorts.stats.reads,window.__uvPorts.stats.probe,window.__uvPorts.stats.hardware]),[2,1,[]]);
  cases.push({startupHidden:path.includes('performance')?'performance':'settings',interrupted:path.includes('interrupted'),noBackgroundProbe:true,firstShowProbeOnce:true,noRepeatReadOnShow:true});await page.close();
 }
 for(const path of ['/?hidden=1&saved=on','/?hidden=1&saved=off','/?hidden=1&interrupted=1&saved=on','/?hidden=1&pending=1']){
  const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+path);await page.evaluate(()=>window.__uvStartup);
  const result=await page.evaluate(()=>({probe:window.__uvPorts.stats.probe,writes:window.__uvPorts.stats.hardware,saves:window.__uvPorts.stats.saves,pending:window.__uvState.pending,remaining:window.__uvState.remaining,value:window.__uvState.value}));
  const pending=path.includes('pending');assert.equal(result.probe,1);assert.deepEqual(result.writes,pending?[]:[path.endsWith('on')?-4:0]);assert.equal(result.saves,0);
  if(pending)assert.deepEqual([result.pending,result.remaining,result.value],[true,18,-5]);
  cases.push({startupHidden:path,restoredBeforePresentation:true,trialRejoinWithoutWrite:pending});await page.close();
 }
 assert.deepEqual(errors,[]);fs.writeFileSync(out+'/browser-results.json',JSON.stringify({status:'PASS',scope:'Actual mainline runtime + both Vue components; native IO replaced by memory ports. Native hidden-window timer is tested separately.',cases,pageErrors:errors,sourcePins:server.previewEvidence.sourcePins},null,2),{flag:'wx'});console.log(JSON.stringify({status:'PASS',cases},null,2));
}catch(error){fs.writeFileSync(out+'/browser-failure.json',JSON.stringify({status:'FAIL',error:error.stack,cases,pageErrors:errors},null,2),{flag:'wx'});throw error;}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
