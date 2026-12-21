import assert from 'node:assert/strict';
import { createUpdatePredownloadScheduler, type PredownloadPolicy } from '../src/bridge/updatePredownloadScheduler';
import type { UpdateInfo, UpdateProgressState } from '../src/bridge/yeman';
let checks = 0;
function check(label: string, body: () => void) { body(); checks++; console.log('PASS ' + label); }
const sha = 'A'.repeat(64), info: UpdateInfo = { version: '99.0.1', sha256: sha };
function fixture(initial: Partial<PredownloadPolicy> = {}) {
  let now = 1000000000, online = true, gameRunning = false, manifestVersion = info.version, manifestSha = info.sha256;
  let policy: PredownloadPolicy = { enabled: true, bootId: 'boot-A', lastNotifiedBoot: '', failureCount: 0, nextCheckAt: 0, ...initial };
  let current: { info: UpdateInfo | null; progress: UpdateProgressState } = { info: null, progress: { phase: 'idle' } };
  const calls = { refresh: 0, check: 0, download: 0, cache: 0, cancel: 0, notice: 0, ack: 0, schedule: 0, policyWrites: 0, noticeVersions: [] as string[] };
  const timers = new Map<number, { at: number; fn: () => void }>(); let timerId = 0;
  let hasPackage = false, checkFail = false, prepareFail = false, cacheMissing = false, noticeAvailable = true, ackFail = false;
  let pendingCheck: (() => Promise<void>) | null = null, pendingPrepare: (() => Promise<void>) | null = null;
  let powerScope = 0, publication = 1, pendingSchedule: (() => Promise<void>) | null = null, pendingNotice: (() => Promise<void>) | null = null;
  let afterPolicyCommit: (() => void) | undefined;
  const scheduler = createUpdatePredownloadScheduler({
    now: () => now, online: () => online, canRun:()=>!gameRunning,
    capturePolicyScope: () => { const scope = powerScope; return () => scope === powerScope; },
    captureWritePermit: () => {
      const scope = powerScope, version = publication;
      return { wire: { powerScope: [1, 0, scope], powerPublicationRevision: version }, current: () => powerScope === scope && publication === version };
    },
    timer: (fn, ms) => { const id = ++timerId; timers.set(id, { at: now + ms, fn }); return id; },
    clearTimer: id => { timers.delete(id as number); },
    readPolicy: async () => ({ ...policy }), setEnabled: async enabled => {
      calls.policyWrites++;
      const saved = policy = { ...policy, enabled };
      afterPolicyCommit?.();
      return { ...saved };
    },
    saveSchedule: async (failureCount, nextCheckAt) => { calls.schedule++; policy = { ...policy, failureCount, nextCheckAt }; await pendingSchedule?.(); },
    initialize: async () => {}, refresh: async () => { calls.refresh++; }, current: () => current,
    check: async () => {
      calls.check++; await pendingCheck?.();
      if (checkFail) { current.progress = { ...current.progress, phase: 'failed', error: 'offline', stage: current.progress.stage || 'download' }; return false; }
      const same = current.info?.version === manifestVersion && current.info.sha256.toUpperCase() === manifestSha.toUpperCase();
      if (same && current.progress.stage === 'install' && ['failed','interrupted'].includes(current.progress.phase || '')) return;
      const cached = current.progress.phase === 'downloaded' && same;
      current = { info: { ...info, version:manifestVersion, sha256:manifestSha }, progress: { phase: cached ? 'downloaded' : 'available', stage: 'download' } };
    },
    prepare: async cacheOnly => {
      cacheOnly ? calls.cache++ : calls.download++;
      current.progress = { phase: 'downloading', stage: 'download' };
      await pendingPrepare?.();
      if (prepareFail || (cacheOnly && (!hasPackage || cacheMissing))) { current.progress = { phase: 'failed', stage: 'download', error: 'fixture failure' }; return false; }
      hasPackage = true; current.progress = { phase: 'downloaded', stage: 'install' }; return true;
    },
    cancel: async () => { calls.cancel++; },
    notify: async version => { calls.notice++; calls.noticeVersions.push(version); await pendingNotice?.(); return noticeAvailable; },
    notified: async () => { calls.ack++; if (ackFail) throw Error('disk full'); policy = { ...policy, lastNotifiedBoot: policy.bootId }; return true; },
  });
  return { scheduler, calls, timers, policy: () => policy, current: () => current,
    now:()=>now,
    async advance(ms:number) {
      const end=now+ms; let wakes=0;
      for(;;){const due=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;
        assert(++wakes<1000,'scheduler timer storm'); now=due[1].at; timers.delete(due[0]);due[1].fn();
        for(let i=0;i<100;i++)await Promise.resolve();
      }
      now=end;for(let i=0;i<100;i++)await Promise.resolve();return wakes;
    },
    time(ms: number) { now += ms; }, game(value:boolean){gameRunning=value;scheduler.progress();}, manifest(version:string,sha256=info.sha256){manifestVersion=version;manifestSha=sha256;}, setVersion(version:string){current.info={...info,version};}, offline(value = true) { online = !value; },
    savedInstall(phase:'failed'|'interrupted'|'installing',authority:Partial<UpdateProgressState>={}) {
      current={info:{...info},progress:{phase,stage:'install',installerActive:false,repairAuthorized:false,...authority}};
    },
    savedReady() { hasPackage = true; current = { info: { ...info }, progress: { phase: 'downloaded', stage: 'install' } }; },
    savedCompletePartial() { hasPackage = true; current = { info: { ...info }, progress: { phase: 'interrupted', stage: 'download' } }; },
    checkFails(value = true) { checkFail = value; }, prepareFails(value = true) { prepareFail = value; }, missingCache(value = true) { cacheMissing = value; },
    noticeAvailable(value: boolean) { noticeAvailable = value; }, ackFails(value: boolean) { ackFail = value; },
    holdCheck(fn: () => Promise<void>) { pendingCheck = fn; }, holdPrepare(fn: () => Promise<void>) { pendingPrepare = fn; },
    advancePower() { ++powerScope; scheduler.wake(); },
    advancePublication() { ++publication; },
    onPolicyCommit(fn: () => void) { afterPolicyCommit = fn; },
    holdReadyStep(step: 'schedule' | 'notice', fn: (() => Promise<void>) | null) {
      if (step === 'schedule') pendingSchedule = fn; else pendingNotice = fn;
    },
  };
}
for (const key of ['nextCheckAt','cacheQuietUntil']) {
  const f=fixture({[key]:Number.MAX_SAFE_INTEGER});
  await f.scheduler.run();
  check('obsolete deadline cannot postpone discovery '+key,()=>assert.equal(f.calls.check,1));
  f.scheduler.stop();
}
const idleTimersOnly=process.argv.includes('--idle-timers');
if (!idleTimersOnly) {
  const f = fixture();
  assert.equal((await f.scheduler.read()).enabled, true);
  f.onPolicyCommit(() => f.advancePower());
  await assert.rejects(f.scheduler.setEnabled(false), /未确认/);
  await f.scheduler.run();
  check('retired toggle after durable OFF reads back without replay or download', () => {
    assert.equal(f.policy().enabled, false);
    assert.equal(f.calls.policyWrites, 1);
    assert.equal(f.calls.check, 0);
    assert.equal(f.calls.download, 0);
  });
}

if (!idleTimersOnly) {
  const f=fixture();
  let release!:()=>void, enter!:()=>void;
  const entered=new Promise<void>(resolve=>{enter=resolve;}), held=new Promise<void>(resolve=>{release=resolve;});
  f.holdCheck(()=>{enter();return held;});
  const work=f.scheduler.run();await entered;f.advancePublication();release();await work;
  check('metadata advance cannot authorize a previous round schedule or notice',()=>{
    assert.equal(f.calls.schedule,0);assert.equal(f.calls.notice,0);
  });
  await f.scheduler.run();
  check('a new round owns its schedule and notice',()=>{assert.equal(f.calls.schedule,1);assert.equal(f.calls.notice,1);});
}
if (!idleTimersOnly) {
  const f=fixture({enabled:false});f.savedReady();
  let release!:()=>void, enter!:()=>void;
  const entered=new Promise<void>(resolve=>{enter=resolve;}), held=new Promise<void>(resolve=>{release=resolve;});
  f.holdReadyStep('notice',()=>{enter();return held;});
  const work=f.scheduler.run();await entered;f.advancePower();release();await work;
  check('late accepted popup cannot persist using the retired permit',()=>{assert.equal(f.calls.notice,1);assert.equal(f.calls.ack,0);});
  await f.scheduler.run();
  check('new Ready persists an accepted popup without showing it again',()=>{assert.equal(f.calls.notice,1);assert.equal(f.calls.ack,1);});
}
if(!idleTimersOnly){
for (const failure of [false, true]) {
  const f = fixture();
  let enter!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { enter = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  f.holdPrepare(() => { enter(); return held; });
  f.prepareFails(failure);
  f.scheduler.start();
  await f.advance(15000);
  await entered;
  f.advancePower();
  await f.advance(1000);
  assert.equal(f.calls.download, 1, 'a new wake cannot overtake the submitted download');
  release();
  await f.advance(0);
  check('old download '+(failure?'failure':'completion')+' cannot set the new power scope deadline', () => {
    assert.equal(f.calls.schedule, 0);
    assert.equal(f.calls.ack, 0);
  });
  f.prepareFails(false);
  await f.advance(1000);
  check('the next power scope resumes after the old download settles', () => {
    assert.equal(f.calls.download, failure ? 2 : 1);
    assert.equal(f.calls.ack, 1);
    assert.equal(f.policy().failureCount, 0);
  });
  f.scheduler.stop();
}
for (const phase of ['waiting', 'downloading'] as const) {
  const f = fixture();
  let retired = false;
  const stop = f.scheduler.subscribe(state => {
    if (retired || state.phase !== phase || (phase === 'waiting' && state.message !== '正在后台检查新版本')) return;
    retired = true;
    f.advancePower();
  });
  try {
    await f.scheduler.run();
    check('public power changes inside ' + phase + ' publication retire the next action', () => {
      assert.equal(retired, true);
      assert.equal(f.calls.check, phase === 'waiting' ? 0 : 1);
      assert.equal(f.calls.download, 0);
      assert.equal(f.calls.schedule, 0);
      assert.equal(f.calls.ack, 0);
    });
    await f.scheduler.run();
    check('current Ready after ' + phase + ' publication admits one transfer', () => {
      assert.equal(f.calls.download, 1);
      assert.equal(f.calls.ack, 1);
    });
  } finally { stop(); f.scheduler.stop(); }
}
for (const step of ['schedule', 'notice'] as const) {
  const f = fixture();
  let enter!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { enter = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  f.holdReadyStep(step, () => { enter(); return held; });
  const old = f.scheduler.run();
  await entered;
  f.advancePower();
  const notices = f.calls.notice;
  f.holdReadyStep(step, null);
  release();
  await old;
  check('superseded '+step+' reply cannot publish or acknowledge an old ready notice', () => {
    assert.equal(f.calls.notice, notices);
    assert.equal(f.calls.ack, 0);
    assert.equal(f.policy().lastNotifiedBoot, '');
  });
  await f.scheduler.run();
  await f.scheduler.run();
  check('current power scope recovers the ready notice after '+step+' without downloading again', () => {
    assert.equal(f.calls.notice, notices + (step === 'schedule' ? 1 : 0));
    assert.equal(f.calls.ack, 1);
    assert.equal(f.calls.download, 1);
  });
}
for(const phase of ['failed','interrupted'] as const){
 for(const revision of ['new-version','same-version-new-sha'] as const){
  const f=fixture();f.savedInstall(phase);f.manifest(revision==='new-version'?'99.0.2':info.version,'B'.repeat(64));await f.scheduler.run();
  check('stale '+phase+' install does not block '+revision+' manifest discovery',()=>{assert.equal(f.calls.check,1);assert.equal(f.calls.download,1);assert.equal(f.current().info?.sha256,'B'.repeat(64));});
 }
 const same=fixture();same.savedInstall(phase);await same.scheduler.run();await same.scheduler.run();
 check('same '+phase+' install remains manual and uses original manifest deadline',()=>{assert.equal(same.calls.check,1);assert.equal(same.calls.download,0);assert.equal(same.calls.cache,0);assert.equal(same.calls.notice,0);assert.equal(same.policy().nextCheckAt,same.now()+6*3600000);assert.equal(same.current().progress.stage,'install');});
}
for(const authority of [{installerActive:true},{repairAuthorized:true}] as const){
 const f=fixture();f.savedInstall('failed',authority);f.manifest('99.0.2');await f.scheduler.run();
 check('actual install authority prevents automatic successor check '+Object.keys(authority)[0],()=>{assert.equal(f.calls.check,0);assert.equal(f.calls.download,0);assert.equal(f.calls.cache,0);assert.equal(f.current().progress.stage,'install');});
}
for(const phase of ['failed','interrupted'] as const){
 const f=fixture();f.savedInstall(phase);f.checkFails();await f.scheduler.run();const state=await f.scheduler.read();
 check('stale '+phase+' install keeps failed manifest query on original failure backoff',()=>{assert.equal(f.calls.check,1);assert.equal(f.calls.download,0);assert.equal(f.policy().failureCount,1);assert.equal(f.policy().nextCheckAt,f.now()+60000);assert.equal(f.current().progress.stage,'install');assert.equal(state.phase,'failed');});
}
for(const blocked of ['off','offline','game'] as const){
 const f=fixture({enabled:blocked!=='off'});f.savedInstall('failed');f.manifest('99.0.2');if(blocked==='offline')f.offline();if(blocked==='game')f.game(true);await f.scheduler.run();
 check('stale install never bypasses '+blocked+' admission',()=>{assert.equal(f.calls.check,0);assert.equal(f.calls.download,0);});
}
{
 const f=fixture(); f.scheduler.start(); await f.scheduler.read();
 check('startup is delayed and provider reads perform no download',()=>{ assert.equal(f.calls.check,0);assert.equal(f.calls.download,0);assert.equal(f.timers.size,1); });
 await f.scheduler.run();
 check('new version downloads once and reports ready without any install capability',()=>{assert.equal(f.calls.download,1);assert.equal(f.calls.notice,1);assert.equal(f.calls.ack,1);assert.equal(f.current().progress.phase,'downloaded');});
 for(let i=0;i<5;i++)await f.scheduler.run();
 check('ready package and boot receipt suppress repeated download and notifications',()=>{assert.equal(f.calls.download,1);assert.equal(f.calls.notice,1);assert.equal(f.calls.cache,0);assert.equal(f.timers.size,1);});
 f.time(6*3600000);await f.scheduler.run();
 check('periodic manifest check reuses the same version instead of HTTP redownload',()=>{assert.equal(f.calls.check,2);assert.equal(f.calls.download,1);assert.equal(f.calls.cache,1);});
 f.scheduler.stop();check('disposing clears its only timer',()=>assert.equal(f.timers.size,0));
}
{
 const f=fixture({enabled:false,lastNotifiedBoot:'boot-A'});f.savedReady();f.offline();await f.scheduler.run();
 check('same boot app restart does not hash an acknowledged cache without demand',()=>{assert.equal(f.calls.cache,0);assert.equal(f.calls.check,0);assert.equal(f.calls.download,0);assert.equal(f.calls.notice,0);});
}
{
 const f=fixture({enabled:false,lastNotifiedBoot:'boot-A'});f.savedCompletePartial();f.offline();await f.scheduler.run();
 check('acknowledged boot still recovers an interrupted download offline',()=>{assert.equal(f.calls.cache,1);assert.equal(f.calls.check,0);assert.equal(f.calls.download,0);assert.equal(f.calls.notice,0);assert.equal(f.current().progress.phase,'downloaded');});
}
{
 const f=fixture({enabled:false,lastNotifiedBoot:'boot-previous'});f.savedReady();f.offline();await f.scheduler.run();await f.scheduler.run();
 check('next boot verifies the cache before notifying even with downloads disabled',()=>{assert.equal(f.calls.cache,1);assert.equal(f.calls.notice,1);assert.equal(f.calls.ack,1);assert.equal(f.calls.check,0);});
}
{
 const f=fixture();f.noticeAvailable(false);await f.scheduler.run();await f.scheduler.run();
 check('unavailable or disabled monitor does not consume the boot notice',()=>{assert.equal(f.calls.ack,0);assert.equal(f.calls.download,1);});
 f.noticeAvailable(true);await f.scheduler.run();await f.scheduler.run();
 check('monitor recovery delivers and persists exactly one accepted notification',()=>{assert.equal(f.calls.ack,1);assert.equal(f.policy().lastNotifiedBoot,'boot-A');assert.equal(f.calls.notice,3);});
}
{
 const f=fixture();f.ackFails(true);await f.scheduler.run();await f.scheduler.run();f.ackFails(false);await f.scheduler.run();
 check('ack write failure retries persistence without replaying an accepted popup',()=>{assert.equal(f.calls.notice,1);assert.ok(f.calls.ack>=2);assert.equal(f.calls.download,1);});
}
{
 const f=fixture();f.checkFails();await f.scheduler.run();await f.scheduler.run();
 check('manifest failure is backed off instead of a hot request loop',()=>{assert.equal(f.calls.check,1);assert.equal(f.policy().failureCount,1);});
 f.time(60000);await f.scheduler.run();
 check('persistent failure increases the durable retry delay',()=>{assert.equal(f.calls.check,2);assert.equal(f.policy().failureCount,2);});
 f.checkFails(false);f.time(5*60000);await f.scheduler.run();
 check('network repair eventually downloads and clears failure backoff',()=>{assert.equal(f.calls.download,1);assert.equal(f.policy().failureCount,0);});
}
{
 const f=fixture();f.prepareFails();await f.scheduler.run();await f.scheduler.run();
 check('download failure leaves the scheduler retryable without repeated transfers',()=>{assert.equal(f.calls.download,1);assert.equal(f.policy().failureCount,1);});
 f.prepareFails(false);f.time(60000);await f.scheduler.run();check('next bounded round heals a failed download',()=>assert.equal(f.calls.download,2));
}
{
 const f=fixture({nextCheckAt:1000000000+3600000});f.savedReady();f.missingCache();await f.scheduler.run();
 check('missing/corrupt ready cache bypasses old check delay and repairs automatically',()=>{assert.equal(f.calls.cache,1);assert.equal(f.calls.download,1);assert.equal(f.current().progress.phase,'downloaded');});
}
{
 const f=fixture();f.offline();await f.scheduler.run();check('offline startup does not spin native HTTP',()=>assert.equal(f.calls.check,0));
 f.offline(false);f.scheduler.wake(true);await f.scheduler.run();check('online event recovers without an app restart',()=>assert.equal(f.calls.download,1));
}
{
 const f=fixture();let release=()=>{};f.holdCheck(()=>new Promise<void>(r=>release=r));
 const work=f.scheduler.run();await Promise.resolve();await Promise.resolve();await Promise.resolve();await Promise.resolve();await f.scheduler.setEnabled(false);release();await work;
 check('turning off during manifest fetch cannot start a late background transfer',()=>{assert.equal(f.calls.download,0);assert.equal(f.policy().enabled,false);});
}
{
 const f=fixture();let release=()=>{},entered=()=>{};const started=new Promise<void>(r=>entered=r);f.holdPrepare(()=>{entered();return new Promise<void>(r=>release=r);});
 const work=f.scheduler.run();await started;await f.scheduler.run();await f.scheduler.setEnabled(false);release();await work;
 check('off during download cancels only background ownership and cannot notify/install',()=>{assert.equal(f.calls.download,1);assert.equal(f.calls.cancel,1);assert.equal(f.calls.notice,0);});
}
{
 const f=fixture({enabled:false});await f.scheduler.run();check('disabled idle policy performs no checks or downloads',()=>{assert.equal(f.calls.check,0);assert.equal(f.calls.download,0);});
 await f.scheduler.setEnabled(true);await f.scheduler.run();check('enabled setting readback starts one recoverable download',()=>assert.equal(f.calls.download,1));
}
{
 const f=fixture();f.game(true);f.savedReady();await f.scheduler.run();
 check('game blocks startup checks cache hashing downloads and ready popups',()=>{assert.equal(f.calls.check,0);assert.equal(f.calls.cache,0);assert.equal(f.calls.notice,0);});
 assert.equal((await f.scheduler.read()).phase,'paused');f.game(false);f.scheduler.wake(true);await f.scheduler.run();
 check('confirmed game exit recovers preparation and notification',()=>{assert.equal(f.calls.cache,1);assert.equal(f.calls.notice,1);});
}
{
 const f=fixture();let release=()=>{},enter=()=>{};const entered=new Promise<void>(r=>enter=r);f.holdCheck(()=>{enter();return new Promise<void>(r=>release=r);});
 const task=f.scheduler.run();await entered;f.game(true);release();await task;
 check('game entry during a manifest fetch prevents late download admission',()=>assert.equal(f.calls.download,0));
}
{
 const f=fixture();let release=()=>{},enter=()=>{};const entered=new Promise<void>(r=>enter=r);f.holdPrepare(()=>{enter();return new Promise<void>(r=>release=r);});
 const task=f.scheduler.run();await entered;f.game(true);f.prepareFails();release();await task;
 check('a game pause is not counted as download failure or a notification',()=>{assert.equal(f.policy().failureCount,0);assert.equal(f.calls.notice,0);});
 assert.equal((await f.scheduler.read()).phase,'paused');
}
{
 const f=fixture();f.holdPrepare(async()=>{f.setVersion('99.0.3');});await f.scheduler.run();
 check('a skipped-version transfer reports the actual latest completed version',()=>{assert.equal(f.current().info?.version,'99.0.3');});
 assert.equal((await f.scheduler.read()).version,'99.0.3');
}
{
 const f=fixture();f.holdPrepare(async()=>{f.game(true);});await f.scheduler.run();
 check('game entry racing a successful final download cannot announce or reschedule it',()=>{assert.equal(f.calls.notice,0);assert.equal(f.policy().failureCount,0);});
}
{
 const f=fixture();f.savedReady();f.holdPrepare(async()=>{f.game(true);});await f.scheduler.run();
 check('game entry during startup cache proof defers the ready notification',()=>assert.equal(f.calls.notice,0));
}
{
 const f=fixture();f.savedReady();f.manifest('99.0.3');await f.scheduler.run();
 check('fresh startup or post-game manifest supersedes old cache before consuming boot notice',()=>{assert.deepEqual(f.calls.noticeVersions,['99.0.3']);assert.equal(f.calls.download,1);});
}
}
else {
 const interval=6*60*60*1000;
 const snapshots:any[]=[];
 const delay=(f:ReturnType<typeof fixture>)=>Math.min(...[...f.timers.values()].map(t=>t.at-f.now()));
 {
  const f=fixture({enabled:false});f.scheduler.start();await f.advance(15000);const before={...f.calls};
  const wakes=await f.advance(120000);
  check('disabled empty cache owns no timer and repeats no refresh',()=>{assert.equal(f.timers.size,0);assert.equal(wakes,0);assert.deepEqual(f.calls,before);});
  snapshots.push({case:'disabled',wakes,refreshes:f.calls.refresh-before.refresh,timers:f.timers.size});f.scheduler.stop();
 }
 {
  const f=fixture({nextCheckAt:1000000000+interval});f.scheduler.start();await f.advance(15000);const before={...f.calls};
  const wakes=await f.advance(120000);
  check('healthy idle schedules the actual six-hour deadline',()=>{assert.equal(f.timers.size,1);assert.equal(wakes,0);assert.deepEqual(f.calls,before);assert.equal(delay(f),interval-135000);});
  snapshots.push({case:'waiting-six-hours',wakes,refreshes:f.calls.refresh-before.refresh,timers:f.timers.size,nextDelayMs:delay(f)});
  await f.advance(interval-135000);assert.equal(f.calls.check,1);assert.equal(f.calls.download,1);f.scheduler.stop();
 }
 {
  const f=fixture();f.offline();f.scheduler.start();await f.advance(15000);
  check('offline idle stops until an online wake',()=>assert.equal(f.timers.size,0));
  f.offline(false);f.scheduler.wake(true);await f.advance(1000);assert.equal(f.calls.download,1);f.scheduler.stop();
 }
 {
  const f=fixture();f.game(true);f.scheduler.start();await f.advance(15000);
  check('game admission pauses the pump and existing recovery wake resumes it',()=>assert.equal(f.timers.size,0));
  f.game(false);f.scheduler.wake(true);await f.advance(1000);assert.equal(f.calls.download,1);f.scheduler.stop();
 }
 {
  const f=fixture();f.checkFails();f.scheduler.start();await f.advance(15000);
  check('first failure schedules its actual one-minute backoff',()=>{assert.equal(delay(f),60000);assert.equal(f.policy().failureCount,1);});
  await f.advance(59999);assert.equal(f.calls.check,1);await f.advance(1);assert.equal(f.calls.check,2);assert.equal(delay(f),300000);f.scheduler.stop();
 }
 {
  const f=fixture();f.noticeAvailable(false);f.scheduler.start();await f.advance(15000);
  check('declined ready notice retains the original thirty-second retry',()=>assert.equal(delay(f),30000));
  await f.advance(30000);assert.equal(f.calls.notice,2);f.noticeAvailable(true);await f.advance(30000);assert.equal(f.calls.ack,1);assert.equal(delay(f),interval-60000);f.scheduler.stop();
 }
 {
  const f=fixture({enabled:false,lastNotifiedBoot:'boot-A'});f.savedReady();f.offline();f.scheduler.start();await f.advance(15000);
  check('disabled acknowledged cache creates no proof timer on restart',()=>{assert.equal(f.calls.cache,0);assert.equal(f.timers.size,0);});
  const late=[...f.timers.values()];f.scheduler.stop();const before={...f.calls};for(const t of late)t.fn();for(let i=0;i<100;i++)await Promise.resolve();assert.equal(f.timers.size,0);assert.deepEqual(f.calls,before);
 }
 {
  const f=fixture({lastNotifiedBoot:'boot-A',nextCheckAt:1000000000+interval});f.savedReady();f.scheduler.start();await f.advance(15000);
  check('acknowledged cache leaves only the scheduled check deadline',()=>{assert.equal(f.calls.cache,0);assert.equal(f.calls.check,0);assert.equal(delay(f),interval-15000);});
  await f.advance(interval-15000);
  check('scheduled check still verifies an acknowledged cache before reuse',()=>{assert.equal(f.calls.cache,1);assert.equal(f.calls.check,1);assert.equal(f.calls.download,0);assert.equal(f.calls.notice,0);});
  f.scheduler.stop();
 }
 {
  const f=fixture();f.scheduler.start();await f.advance(15000);f.scheduler.invalidateCache();await f.advance(30000);
  check('cache cleanup quiet window schedules only its remaining deadline',()=>assert.equal(delay(f),570000));f.scheduler.stop();
 }
 console.log('UPDATER_IDLE_TIMER_MEASUREMENTS '+JSON.stringify(snapshots));
}
console.log('UPDATER_PREDOWNLOAD_SELFTEST_OK checks='+checks+' (fake clock and isolated IO; no network, install or device changes)');
