/** Real frontend update manager and IPC, with no native process/network/installation. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { APP_VERSION } from '../src/version';
// Always exercise a genuinely newer update; a literal 0.0.34 becomes stale at this release.
const fixtureCurrentVersion = APP_VERSION;
const versionParts = APP_VERSION.split('.').map(Number);
const fixtureUpdateVersion = `${versionParts[0]}.${versionParts[1]}.${versionParts[2] + 1}`;
let listener: (event: {data: any}) => void = () => {};
const calls: {id:number;cmd:string;args:any}[] = [];
const sha = 'A'.repeat(64);
let injectedDownloadFailure = false;
let seenResumeBytes = 0;
const settingsCase = process.argv.includes('--settings-wake');
const heldReads: number[] = [];
const fact = (phase: string, generation: number, sequence: number) => ({
  known:true,phase,generation,suspendSerial:generation-1,observedNotificationSequence:sequence,
  publicationRevision:sequence,hardwareWritesAllowed:phase==='ready',notificationPending:false,
});
let powerFact = fact('ready',1,1);
class FixtureCustomEvent extends Event {
  detail: unknown;
  constructor(type: string, init: {detail?: unknown}) { super(type); this.detail = init.detail; }
}
(globalThis as any).CustomEvent = FixtureCustomEvent;
(globalThis as any).document = Object.assign(new EventTarget(), {visibilityState:'visible',createElement:()=>({content:{}})});
const win = new EventTarget() as any;
win.chrome = {webview:{
  addEventListener(_type:string, callback:typeof listener) {listener=callback;},
  postMessage(request:{id:number;cmd:string;args:any}) {
    if(typeof request.id !== 'number') return;
    calls.push(request);
    queueMicrotask(() => {
      if(request.cmd === 'power.lifecycle') listener({data:{id:request.id,result:powerFact}});
      else if(settingsCase && request.cmd === 'app.updateState') heldReads.push(request.id);
      else if(request.cmd === 'app.updateState') listener({data:{id:request.id,result:{
        phase:'downloading',stage:'download',operationId:'old-operation',version:fixtureUpdateVersion,sha256:sha,
        downloadedBytes:4096,totalBytes:8192,resumedBytes:4096,percent:50,
      }}});
      else if(request.cmd === 'app.checkUpdate') listener({data:{id:request.id,result:{version:fixtureUpdateVersion,sha256:sha}}});
      else if(request.cmd === 'app.downloadUpdate') {
        listener({data:{event:'update.progress',data:{operationId:request.args.operationId,phase:'downloading',
          stage:'download',downloadedBytes:6144,totalBytes:8192,resumedBytes:4096,speedBps:2048}}});
        seenResumeBytes = (win.manager?.updateSnapshot.resumedBytes || 0);
        if(injectedDownloadFailure) listener({data:{id:request.id,error:'fixture download failure'}});
        else listener({data:{id:request.id,result:'INERT VERIFIED ZIP PATH'}});
      } else if(request.cmd === 'app.installUpdate') listener({data:{id:request.id,result:true}});
      else throw new Error(`FIXTURE_FORBIDS_NATIVE_COMMAND ${request.cmd}`);
    });
  },
}};
(globalThis as any).window = win;
const manager = await import('../src/bridge/updateManager');
win.manager = manager;
let checks = 0;
function check(label:string,body:()=>void){body();checks++;console.log('PASS '+label);}
if (settingsCase) {
  const { transformSync } = createRequire(resolve('package.json'))('esbuild') as typeof import('esbuild');
  const { ref, watch } = await import('vue');
  const power = await import('../src/bridge/powerLifecycleState');
  const settingsActive = ref(false);
  const flush = () => new Promise<void>(resolve => setImmediate(resolve));
  const publish = async (value: typeof powerFact) => {
    powerFact = value;
    listener({data:{event:'power.lifecycleChanged',data:value}});
    await flush();
  };
  const setup = readFileSync('src/views/SettingsView.vue','utf8')
    .match(/^watch\(settingsActive, \(active, _, onCleanup\) => \{[\s\S]*?^\}\);/m)?.[0];
  const stop = power.onSharedPowerLifecycle(() => {});
  await flush();
  assert.equal(power.getSharedPowerLifecycle()?.phase,'ready');
  assert(setup,'production Settings wake subscription is required');
  new Function('watch','settingsActive','ensureUpdateManager','getSharedPowerLifecycle',
    'onSharedPowerLifecycle','requestSharedPowerLifecycleReadyConfirmation','sharedPowerOperationKey',transformSync(setup,{loader:'ts'}).code)(watch,settingsActive,manager.ensureUpdateManager,
      power.getSharedPowerLifecycle,power.onSharedPowerLifecycle,power.requestSharedPowerLifecycleReadyConfirmation,power.sharedPowerOperationKey);
  settingsActive.value = true;
  const initial = manager.ensureUpdateManager();
  await flush();
  assert.equal(heldReads.length,1);
  await publish(fact('suspended',2,2));
  await initial;
  listener({data:{id:heldReads[0],result:{phase:'downloaded',stage:'install',operationId:'stale',
    version:fixtureUpdateVersion,sha256:sha}}});
  check('sleep retires the initial Settings read and rejects its late result',()=>{
    assert.equal(heldReads.length,1);assert.equal(manager.updateInfo.value,null);
  });
  await publish(fact('ready',2,3));
  check('already active Settings retries the state read on current Ready',()=>assert.equal(heldReads.length,2));
  await publish(powerFact);
  check('duplicate Ready does not issue a second in-flight recovery read',()=>assert.equal(heldReads.length,2));
  settingsActive.value = false;
  await flush();
  await publish(fact('suspended',3,4));
  await publish(fact('ready',3,5));
  check('deactivation leaves the still-uninitialized manager without a Settings recovery read',()=>{
    assert.equal(heldReads.length,2);assert.equal(manager.updateInfo.value,null);
  });
  settingsActive.value = true;
  const reactivated = manager.ensureUpdateManager();
  await flush();
  assert.equal(heldReads.length,3);
  // A direct current Ready can supersede an in-flight read even when a separate
  // Suspend notification was coalesced before reaching the renderer.
  await publish(fact('ready',4,6));
  await reactivated;
  check('new Ready without separate Suspend replaces the stale read',()=>assert.equal(heldReads.length,4));
  const readyReadsBeforeFailure=calls.filter(call=>call.cmd==='power.lifecycle').length;
  listener({data:{id:heldReads[3],error:'fixture first Ready state read lost'}});
  await flush();
  check('a failed Ready state read gets one replacement through fresh shared confirmation',()=>{
    assert.equal(calls.filter(call=>call.cmd==='power.lifecycle').length,readyReadsBeforeFailure+1);
    assert.equal(heldReads.length,5);
  });
  listener({data:{id:heldReads[4],result:{phase:'downloaded',stage:'install',operationId:'current',
    version:fixtureUpdateVersion,sha256:sha,downloadActive:false}}});
  await flush();
  check('current state is adopted while Settings stays active',()=>{
    assert.equal(manager.updateSnapshot.phase,'downloaded');assert.equal(manager.updateInfo.value?.version,fixtureUpdateVersion);
    assert(calls.every(call=>['app.updateState','power.lifecycle'].includes(call.cmd)));
  });
  settingsActive.value = false;
  await flush();
  stop();
  console.log(`UPDATER_SETTINGS_WAKE_SELFTEST_OK checks=${checks}`);
  process.exit(0);
}
await manager.ensureUpdateManager();
check('saved interrupted download remains retryable after manager restart',()=>{
  assert.equal(manager.updateSnapshot.phase,'interrupted');assert.equal(manager.updateInfo.value?.version,fixtureUpdateVersion);
  assert.equal(manager.updateSnapshot.downloadedBytes,4096);assert.equal(manager.updateSnapshot.sha256,sha);
});
for(const phase of ['checking','downloading','validating','installing'] as const){
  manager.updateSnapshot.phase=phase;const prior=calls.length;
  await manager.checkForUpdate(fixtureCurrentVersion);
  check(`busy ${phase} cannot start a competing manifest request`,()=>{
    assert.equal(calls.length,prior);assert.equal(manager.updateSnapshot.phase,phase);
  });
}
manager.updateSnapshot.phase='interrupted';manager.updateSnapshot.stage='download';
await manager.downloadAndInstall();
check('continue passes the same version and SHA to downloader',()=>{
  const call=calls.find(x=>x.cmd==='app.downloadUpdate')!;
  assert.equal(call.args.version,fixtureUpdateVersion);assert.equal(call.args.sha256,sha);
  assert.ok(call.args.url.endsWith(`/v${fixtureUpdateVersion}/YeManCC.zip`));
});
check('accepted native resume progress reaches the UI snapshot',()=>{assert.equal(seenResumeBytes,4096);});
check('installation only follows a successful download IPC',()=>{
  assert.equal(calls.filter(x=>x.cmd==='app.installUpdate').length,1);
  assert.equal(manager.updateSnapshot.phase,'installing');
});
check('late progress from a previous operation cannot overwrite current bytes',()=>{
  const previous=manager.updateSnapshot.downloadedBytes;
  listener({data:{event:'update.progress',data:{operationId:'different-old-operation',downloadedBytes:1}}});
  assert.equal(manager.updateSnapshot.downloadedBytes,previous);
});
manager.updateSnapshot.phase='interrupted';manager.updateSnapshot.stage='download';injectedDownloadFailure=true;
const installCount=calls.filter(x=>x.cmd==='app.installUpdate').length;
await manager.downloadAndInstall();
check('failed download cannot launch install and leaves a retryable failure',()=>{
  assert.equal(manager.updateSnapshot.phase,'failed');assert.equal(manager.updateSnapshot.stage,'download');
  assert.match(manager.updateSnapshot.error,/fixture download failure/);
  assert.equal(calls.filter(x=>x.cmd==='app.installUpdate').length,installCount);
});
console.log(`UPDATER_MANAGER_RESUME_SELFTEST_OK checks=${checks} (mock IPC only; no native/network/install)`);
