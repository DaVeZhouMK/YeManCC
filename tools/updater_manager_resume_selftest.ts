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
const savedNetwork = process.argv.includes('--saved-network-failure');
const oldReset = 'Official download round exhausted: HTTP request failed (WinHTTP 12030, phase=send)';
let zipError = '';
let manifestFailure = '';
let injectedInstallFailure = '';
let seenResumeBytes = 0;
const cachedReadyCase = process.argv.includes('--settings-cached-ready');
const earlyConfirmation = process.argv.includes('--early-confirmation');
const initialConfirmation = process.argv.includes('--initial-confirmation');
const accelGetCase = process.argv.includes('--accel-get-power');
const accelRevisionCase = process.argv.includes('--settings-accel-revision');
const accelWakeCase = accelRevisionCase || process.argv.includes('--settings-accel-wake');
const settingsCase = accelGetCase || cachedReadyCase || accelWakeCase || process.argv.includes('--settings-wake');
const heldReads: number[] = [];
const accelReads: number[] = [];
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
      else if((accelGetCase || accelWakeCase) && request.cmd === 'updateAccel.get') accelReads.push(request.id);
      else if(settingsCase && request.cmd === 'app.updateState') heldReads.push(request.id);
      else if(savedNetwork && request.cmd === 'app.updateState') listener({data:{id:request.id,result:{
        phase:'failed',stage:'download',operationId:'old-zip',version:fixtureUpdateVersion,sha256:sha,
        error:oldReset,message:'下载失败：'+oldReset,
      }}});
      else if(savedNetwork && request.cmd === 'app.checkUpdate') return; // lost refresh must never hold the ZIP
      else if(request.cmd === 'app.updateState' && process.argv.includes('--saved-archive-failure')) listener({data:{id:request.id,result:{
        phase:'failed',stage:'install',operationId:'old-install',version:fixtureUpdateVersion,sha256:sha,
        error:'Update package archive entries are unsafe',message:'无法安全读取更新包目录',
      }}});
      else if(request.cmd === 'app.updateState') listener({data:{id:request.id,result:{
        phase:'downloading',stage:'download',operationId:'old-operation',version:fixtureUpdateVersion,sha256:sha,
        downloadedBytes:4096,totalBytes:8192,resumedBytes:4096,percent:50,
      }}});
      else if(request.cmd === 'app.checkUpdate') listener({data:manifestFailure ? {id:request.id,error:manifestFailure} : {id:request.id,result:{version:fixtureUpdateVersion,sha256:sha}}});
      else if(request.cmd === 'app.downloadUpdate') {
        listener({data:{event:'update.progress',data:{operationId:request.args.operationId,phase:'downloading',
          stage:'download',downloadedBytes:6144,totalBytes:8192,resumedBytes:4096,speedBps:2048}}});
        seenResumeBytes = (win.manager?.updateSnapshot.resumedBytes || 0);
        if(zipError) listener({data:{id:request.id,error:zipError}});
        else if(injectedDownloadFailure) listener({data:{id:request.id,error:'fixture download failure'}});
        else listener({data:{id:request.id,result:'INERT VERIFIED ZIP PATH'}});
      } else if(request.cmd === 'app.installUpdate') {
        listener({data:injectedInstallFailure ? {id:request.id,error:injectedInstallFailure} : {id:request.id,result:true}});
      }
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
    .match(/^watch\(settingsActive, \(active, _, onCleanup\) => \{\r?\n  if \(!active\) return;\r?\n  let observing = true;[\s\S]*?^\}\);/m)?.[0];
  const stop = power.onSharedPowerLifecycle(() => {});
  await flush();
  assert.equal(power.getSharedPowerLifecycle()?.phase,'ready');
  if (accelGetCase) {
    const { updateAccelGet } = await import('../src/bridge/yeman');
    const unknown = {exists:false,running:false,known:false};
    const yes = {exists:true,running:true,known:true};
    const send = async () => {
      const result = updateAccelGet();
      await flush();
      const id = accelReads.at(-1)!;
      return {result, id, request:calls.find(call=>call.id===id)!};
    };
    const old = await send();
    await publish({...powerFact, publicationRevision:2});
    listener({data:{id:old.id,result:yes}});
    const stale = await old.result;
    check('same-scope newer publication rejects old success',()=>assert.deepEqual(stale,unknown));
    check('request binds original publication',()=>assert.deepEqual(old.request.args,{powerScope:[1,0,1],powerPublicationRevision:1}));
    const next = await send();
    listener({data:{id:next.id,result:yes}});
    const ready = await next.result;
    check('current publication exposes status',()=>{
      assert.deepEqual(next.request.args,{powerScope:[1,0,1],powerPublicationRevision:2});
      assert.deepEqual(ready,yes);
    });
    const crossed = await send();
    await publish(fact('suspended',2,3));
    listener({data:{id:crossed.id,result:yes}});
    const late = await crossed.result;
    const denied = await updateAccelGet();
    check('suspend rejects late result and sends no unadmitted query',()=>{
      assert.deepEqual(late,unknown);
      assert.deepEqual(denied,unknown);
      assert.equal(accelReads.length,3);
    });
    await publish(fact('ready',2,4));
    const aborted = new AbortController(); aborted.abort();
    const cancelled = await updateAccelGet(aborted.signal);
    check('already cancelled caller sends nothing',()=>{
      assert.deepEqual(cancelled,unknown);
      assert.equal(accelReads.length,3);
    });
    const fresh = await send();
    listener({data:{id:fresh.id,result:{exists:true,running:false,known:true}}});
    const inactive = await fresh.result;
    check('new Ready distinguishes a stopped process from unknown',()=>{
      assert.deepEqual(fresh.request.args,{powerScope:[2,1,4],powerPublicationRevision:4});
      assert.deepEqual(inactive,{exists:true,running:false,known:true});
    });
    stop();
    console.log(`UPDATE_ACCEL_GET_POWER_SELFTEST_OK checks=${checks}`);
    process.exit(0);
  }
  if (accelWakeCase) {
    const { updateAccelGet } = await import('../src/bridge/yeman');
    const settingsSection = ref('updates'), uaBusy = ref(false), uaReading = ref(false);
    const updateAccel = ref({exists:false,running:false,known:false});
    const panel = readFileSync('src/views/SettingsView.vue','utf8')
      .match(/\/\/ This native status read walks the process inventory\.[^\n]*\n([\s\S]*?)\nconst fanDiagnosticLoggingEnabled/)?.[1];
    assert(panel,'production accelerator observation is required');
    new Function('watch','settingsActive','settingsSection','uaBusy','uaReading','updateAccel','updateAccelGet',
      'getSharedPowerLifecycle','onSharedPowerLifecycle','sharedPowerOperationKey',transformSync(panel,{loader:'ts'}).code)(
      watch,settingsActive,settingsSection,uaBusy,uaReading,updateAccel,updateAccelGet,
      power.getSharedPowerLifecycle,power.onSharedPowerLifecycle,power.sharedPowerOperationKey);
    settingsActive.value = true;
    await flush();
    assert.equal(accelReads.length,1);
    if (accelRevisionCase) {
      const yes = {exists:true,running:true,known:true};
      await publish({...powerFact,publicationRevision:2});
      assert.equal(accelReads.length,1,'metadata change must not overlap the original read');
      listener({data:{id:accelReads[0],result:yes}});
      await flush();
      check('metadata-only supersession retries the Settings read once',()=>{
        assert.equal(updateAccel.value.known,false);
        assert.equal(accelReads.length,2);
        assert.equal(calls.find(call=>call.id===accelReads[1])?.args.powerPublicationRevision,2);
      });
      await publish({...powerFact,publicationRevision:3});
      listener({data:{id:accelReads[1],result:yes}});
      await flush();
      check('a second supersession cannot turn Settings into a polling loop',()=>{
        assert.equal(updateAccel.value.known,false);
        assert.equal(uaReading.value,false);
        assert.equal(accelReads.length,2);
      });
      stop();
      console.log('UPDATE_ACCEL_SETTINGS_REVISION_SELFTEST_OK checks='+checks);
      process.exit(0);
    }
    await publish(fact('suspended',2,2));
    check('suspend retires the accelerator read',()=>assert.equal(uaReading.value,false));
    listener({data:{id:accelReads[0],result:{exists:true,running:true,known:true}}});
    await flush();
    assert.equal(updateAccel.value.known,false,'old status must not publish');
    await publish(fact('ready',2,3));
    await publish(powerFact);
    check('current Ready starts one fresh read',()=>assert.equal(accelReads.length,2));
    if (earlyConfirmation) {
      power.requestSharedPowerLifecycleReadyConfirmation(() => {});
      await flush();
      assert.equal(accelReads.length,2,'confirmation must not overlap an accelerator read');
    }
    listener({data:{id:accelReads[1],error:'fixture accelerator read lost'}});
    await flush();
    await publish(powerFact);
    if (!earlyConfirmation) {
      assert.equal(accelReads.length,2,'duplicate Ready is not a confirmation');
      power.requestSharedPowerLifecycleReadyConfirmation(() => {});
      await flush();
    }
    check('same-scope confirmation recovers a failed accelerator read',()=>assert.equal(accelReads.length,3));
    listener({data:{id:accelReads[2],result:{exists:true,running:false,known:true}}});
    await flush();
    assert.deepEqual(updateAccel.value,{exists:true,running:false,known:true});
    power.requestSharedPowerLifecycleReadyConfirmation(() => {});
    await flush();
    assert.equal(accelReads.length,3,'successful recovery does not read again');
    await publish(fact('ready',3,4));
    assert.equal(accelReads.length,4);
    settingsSection.value = 'general';
    await flush();
    await publish(fact('ready',4,5));
    check('closed panel stays quiet and recovery is read-only',()=>{
      assert.equal(accelReads.length,4);
      assert(calls.every(call=>['updateAccel.get','power.lifecycle'].includes(call.cmd)));
    });
    stop();
    console.log(`UPDATE_ACCEL_SETTINGS_WAKE_SELFTEST_OK checks=${checks}`);
    process.exit(0);
  }
  assert(setup,'production Settings wake subscription is required');
  new Function('watch','settingsActive','ensureUpdateManager','getSharedPowerLifecycle',
    'onSharedPowerLifecycle','requestSharedPowerLifecycleReadyConfirmation','sharedPowerOperationKey','cancelBackgroundTuning',transformSync(setup,{loader:'ts'}).code)(watch,settingsActive,manager.ensureUpdateManager,
      power.getSharedPowerLifecycle,power.onSharedPowerLifecycle,power.requestSharedPowerLifecycleReadyConfirmation,power.sharedPowerOperationKey,()=>{});
  settingsActive.value = true;
  if (cachedReadyCase) {
    const first = manager.ensureUpdateManager();
    await flush();
    assert.equal(heldReads.length,1);
    const confirmations = calls.filter(call => call.cmd === 'power.lifecycle').length;
    listener({data:{id:heldReads[0],error:'fixture cached Ready state read lost'}});
    assert.equal(await first,false);
    await flush();
    check('Settings activated after Ready retries one lost state read through current confirmation',()=>{
      assert.equal(heldReads.length,2);
      assert.equal(calls.filter(call => call.cmd === 'power.lifecycle').length,confirmations+1);
    });
    listener({data:{id:heldReads[1],error:'fixture replacement read lost'}});
    await flush();
    await publish(powerFact);
    check('same Ready does not keep retrying or issue a mutating command',()=>{
      assert.equal(heldReads.length,2);
      assert(calls.every(call=>['app.updateState','power.lifecycle'].includes(call.cmd)));
    });
    settingsActive.value = false;
    await flush();
    stop();
    console.log(`UPDATER_SETTINGS_CACHED_READY_SELFTEST_OK checks=${checks}`);
    process.exit(0);
  }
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
  if (initialConfirmation) {
    power.requestSharedPowerLifecycleReadyConfirmation(() => {});
    await flush();
    assert.equal(heldReads.length,4,'confirmation must not overlap the first held status read');
  }
  const readyReadsBeforeFailure=calls.filter(call=>call.cmd==='power.lifecycle').length;
  listener({data:{id:heldReads[3],error:'fixture first Ready state read lost'}});
  await flush();
  check('a failed Ready state read gets one replacement through fresh shared confirmation',()=>{
    assert.equal(calls.filter(call=>call.cmd==='power.lifecycle').length,readyReadsBeforeFailure+(initialConfirmation?0:1),
      'a confirmation already received during the initial read must not require a second power read');
    assert.equal(heldReads.length,5);
  });
  await publish(powerFact);
  assert.equal(heldReads.length,5,'duplicate Ready is not a readback');
  if (earlyConfirmation) {
    power.requestSharedPowerLifecycleReadyConfirmation(() => {});
    await flush();
    assert.equal(heldReads.length,5,'confirmation must not overlap a held status read');
  }
  listener({data:{id:heldReads[4],error:'fixture confirmation state read lost'}});
  await flush();
  if (!earlyConfirmation) power.requestSharedPowerLifecycleReadyConfirmation(() => {});
  await flush();
  check(`${earlyConfirmation ? 'In-flight' : 'Later'} same-scope confirmation recovers the exhausted Settings read`,()=>assert.equal(heldReads.length,6));
  listener({data:{id:heldReads[5],result:{phase:'downloaded',stage:'install',operationId:'current',
    version:fixtureUpdateVersion,sha256:sha,downloadActive:false}}});
  await flush();
  power.requestSharedPowerLifecycleReadyConfirmation(() => {});
  await flush();
  assert.equal(heldReads.length,6,'successful recovery must not repeat the state read');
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
if(savedNetwork){
  check('old persisted reset shows a retry action without claiming a successful switch',()=>{
    assert.equal(manager.updateSnapshot.phase,'failed');
    assert.match(manager.updateSnapshot.error,/连接中断.*12030.*继续下载/);
    assert.doesNotMatch(manager.updateSnapshot.error,/round exhausted|切换网络|清理缓存/);
    assert.equal(manager.updateInfo.value?.sha256,sha);
  });
  manager.setBackgroundGamePaused(true);
  zipError='Official download round exhausted: HTTP request failed (WinHTTP 12002, phase=headers)';
  const first=calls.length;
  await manager.downloadAndInstall();
  check('manual ZIP retries while optional cold manifest refresh is silent and background is held',()=>{
    const requests=calls.slice(first);
    assert.deepEqual(requests.map(x=>x.cmd).sort(),['app.checkUpdate','app.downloadUpdate']);
    assert.ok(requests.every(x=>!x.args.background&&x.args.powerPublicationRevision===powerFact.publicationRevision));
    assert.equal(manager.updateSnapshot.phase,'failed');
    assert.match(manager.updateSnapshot.error,/连接超时.*12002.*继续下载/);
    assert.equal(manager.updateInfo.value?.sha256,sha);
  });
  zipError='Official download round exhausted: Checksum mismatch';
  await manager.downloadAndInstall();
  check('integrity errors cannot become connection failures or launch installation',()=>{
    assert.match(manager.updateSnapshot.error,/Checksum mismatch/);
    assert(!calls.some(x=>x.cmd==='app.installUpdate'));
  });
  zipError='';
  // Writable legacy progress can carry a malformed, non-string lastError.
  Object.assign(manager.updateSnapshot,{lastError:{corrupt:true}});
  const before=calls.length;
  await manager.downloadAndInstall();
  check('a manual retry retains the target and installs only after ZIP success',()=>{
    assert.deepEqual(calls.slice(before).map(x=>x.cmd),['app.downloadUpdate','app.installUpdate']);
    assert.ok(calls.slice(before).every(x=>x.args.sha256===sha&&x.args.version===fixtureUpdateVersion));
  });
  console.log('UPDATER_SAVED_NETWORK_RETRY_OK');process.exit(0);
}
if(process.argv.includes('--policy-hint-race')){
  const future={version:versionParts.slice(0,2).concat(versionParts[2]+20).join('.'),sha256:'F'.repeat(64)};
  manager.setBackgroundGamePaused(true);
  await manager.restoreBackgroundTarget(future,'policy');
  assert.equal(await manager.checkForUpdate(fixtureCurrentVersion),true);
  const operation=manager.updateSnapshot.operationId;
  manager.setBackgroundGamePaused(false);
  check('a cached future hint queued while paused cannot override a newer live observation',()=>{
    assert.equal(manager.updateInfo.value?.version,fixtureUpdateVersion);
    assert.equal(manager.updateInfo.value?.sha256,sha);
    assert.equal(manager.updateSnapshot.operationId,operation);
  });
  for(const stale of [future,{version:fixtureUpdateVersion,sha256:'F'.repeat(64)}]){
    await manager.restoreBackgroundTarget(stale,'policy');
    check('a late settings read cannot replace the live version or SHA '+stale.version,()=>{
      assert.equal(manager.updateInfo.value?.version,fixtureUpdateVersion);
      assert.equal(manager.updateInfo.value?.sha256,sha);
      assert.equal(manager.updateSnapshot.operationId,operation);
      assert(!calls.some(x=>['app.cancelUpdateDownload','app.downloadUpdate','app.installUpdate'].includes(x.cmd)));
    });
  }
  console.log('UPDATER_POLICY_HINT_RACE_OK');process.exit(0);
}
if(process.argv.includes('--saved-archive-failure')){
  check('restore old archive failure without blocking or changing its target',()=>{
    assert.equal(manager.updateSnapshot.phase,'failed');
    assert.equal(manager.updateSnapshot.stage,'install');
    assert.match(manager.updateSnapshot.error,/安全检查.*停止安装/);
    assert.equal(manager.updateInfo.value?.sha256,sha);
    assert.equal(manager.updateInfo.value?.version,fixtureUpdateVersion);
  });
  const before=calls.length;
  await manager.downloadAndInstall();
  check('a user retry revalidates the saved ZIP without checking or downloading again',()=>{
    assert.deepEqual(calls.slice(before).map(x=>x.cmd),['app.installUpdate']);
    assert.equal(calls[before].args.sha256,sha);
    assert.notEqual(calls[before].args.operationId,'old-install');
    assert.equal(manager.updateSnapshot.phase,'installing');
  });
  Object.assign(manager.updateSnapshot,{phase:'failed',stage:'install',background:true,backgroundPaused:true,
    downloadedBytes:8192,totalBytes:8192,percent:100,resumedBytes:4096,attempt:3,retryInSeconds:5,
    lastError:'old route',error:'old archive'});
  manager.updateInfo.value={version:fixtureUpdateVersion,sha256:'F'.repeat(64)};
  assert.equal(await manager.checkForUpdate(fixtureCurrentVersion),true);
  check('a different manifest identity cannot inherit old ready bytes, failure or pause',()=>{
    assert.equal(manager.updateInfo.value?.sha256,sha);
    assert.equal(manager.updateSnapshot.phase,'available');
    assert.equal(manager.updateSnapshot.stage,'download');
    assert.equal(manager.updateSnapshot.percent,0);
    assert.equal(manager.updateSnapshot.downloadedBytes,0);
    assert.equal(manager.updateSnapshot.totalBytes,0);
    assert.equal(manager.updateSnapshot.resumedBytes,0);
    assert.equal(manager.updateSnapshot.backgroundPaused,false);
    assert.equal(manager.updateSnapshot.background,false);
    assert.ok(!manager.updateSnapshot.lastError&&!manager.updateSnapshot.retryInSeconds&&!manager.updateSnapshot.attempt);
  });
  console.log('UPDATER_SAVED_ARCHIVE_RETRY_OK'); process.exit(0);
}
check('saved interrupted download remains retryable after manager restart',()=>{
  assert.equal(manager.updateSnapshot.phase,'interrupted');assert.equal(manager.updateInfo.value?.version,fixtureUpdateVersion);
  assert.equal(manager.updateSnapshot.downloadedBytes,4096);assert.equal(manager.updateSnapshot.sha256,sha);
});
if(process.argv.includes('--manifest-failover')){
  for(const error of ['UPDATE_MANIFEST_UNAVAILABLE','HTTP request failed (WinHTTP 12002, phase=send)',
      'HTTP request failed (WinHTTP 12007, phase=send)','HTTP request failed (WinHTTP 12029, phase=send)',
      'HTTP request failed (WinHTTP 12030, phase=send)','UPDATE_MANIFEST_STALE','UPDATE_MANIFEST_INVALID','UPDATE_MANIFEST_CONFLICT']){
    manifestFailure=error;
    assert.equal(await manager.checkForUpdate(fixtureCurrentVersion),false);
    check('readable error, preserved target '+error,()=>{
      assert.equal(manager.updateSnapshot.phase,'failed');
      if(error.includes('WinHTTP')){
        assert.match(manager.updateSnapshot.error,/无法连接更新服务器.*稍后重试/);
        assert.doesNotMatch(manager.updateSnapshot.error,/已自动尝试/);
      }else assert.match(manager.updateSnapshot.error,/UNAVAILABLE/.test(error)?/自动尝试备用线路.*更新服务器/:/版本信息无效或不一致/);
      assert.doesNotMatch(manager.updateSnapshot.error,/切换网络/);
      assert.doesNotMatch(manager.updateSnapshot.error,/WinHTTP|UPDATE_MANIFEST/);
      assert.equal(manager.updateInfo.value?.sha256,sha);
    });
  }
  manifestFailure='';
  assert.equal(await manager.checkForUpdate(fixtureCurrentVersion),true);
  check('fresh retry clears error without launching a download',()=>{
    assert.equal(manager.updateSnapshot.phase,'available');
    assert.equal(manager.updateSnapshot.error,'');
    assert.equal(calls.filter(x=>x.cmd==='app.checkUpdate').length,9);
    assert(!calls.some(x=>['app.downloadUpdate','app.installUpdate'].includes(x.cmd)));
  });
  console.log('MANIFEST_UI_OK checks='+checks);
  process.exit(0);
}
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
manager.updateSnapshot.phase='downloaded';manager.updateSnapshot.stage='install';
injectedInstallFailure='UPDATE_STAGING_DISK_FULL: required=512 available=64';
const beforeSpaceFailure = calls.length;
await manager.downloadAndInstall();
check('staging disk full keeps the verified package selected without network retry',()=>{
  assert.equal(manager.updateSnapshot.phase,'failed');assert.equal(manager.updateSnapshot.stage,'install');
  assert.match(manager.updateSnapshot.error,/UPDATE_STAGING_DISK_FULL/);
  assert.deepEqual(calls.slice(beforeSpaceFailure).map(x=>x.cmd),['app.installUpdate']);
});
injectedInstallFailure='';
await manager.downloadAndInstall();
check('retry after staging disk full submits the same version and hash with a fresh operation',()=>{
  const [failed,retry] = calls.slice(beforeSpaceFailure);
  assert.deepEqual(calls.slice(beforeSpaceFailure).map(x=>x.cmd),['app.installUpdate','app.installUpdate']);
  assert.equal(retry.args.version,failed.args.version);assert.equal(retry.args.sha256,failed.args.sha256);
  assert.notEqual(retry.args.operationId,failed.args.operationId);
  assert.equal(manager.updateSnapshot.phase,'installing');
});
for (const [error, text] of [
  ['Update package archive entries are unsafe', /安全检查.*停止安装/],
  ['UPDATE_ARCHIVE_READER_UNAVAILABLE', /无法读取更新包目录.*保留更新包/],
  ['Failed to extract update package', /解压失败.*保留更新包/],
] as const) {
  manager.updateSnapshot.phase='downloaded'; manager.updateSnapshot.stage='install';
  injectedInstallFailure=error;
  const start=calls.length;
  await manager.downloadAndInstall();
  check('archive rejection stays local: '+error,()=>{
    assert.equal(manager.updateSnapshot.phase,'failed');
    assert.match(manager.updateSnapshot.error,text);
    assert.doesNotMatch(manager.updateSnapshot.error,/unsafe|ARCHIVE|切换网络/);
    assert.equal(manager.updateInfo.value?.sha256,sha);
    assert.deepEqual(calls.slice(start).map(x=>x.cmd),['app.installUpdate']);
  });
  injectedInstallFailure='';
  await manager.downloadAndInstall();
  check('retry archive preparation without redownloading: '+error,()=>{
    assert.equal(manager.updateSnapshot.phase,'installing');
    assert.deepEqual(calls.slice(start).map(x=>x.cmd),['app.installUpdate','app.installUpdate']);
    assert.equal(calls[start+1].args.sha256,sha);
    assert.notEqual(calls[start+1].args.operationId,calls[start].args.operationId);
  });
}
console.log(`UPDATER_MANAGER_RESUME_SELFTEST_OK checks=${checks} (mock IPC only; no native/network/install)`);
