import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { readRtssSharedFlags, rtssIniValue, setRtssIniValue } from '@/bridge/rtssOverlay';

let dir = 'C:\\TestRTSS';
let cfg = `${dir}\\Plugins\\Client\\OverlayEditor.cfg`;
let sharedConfig = `${dir}\\Profiles\\Config`;
const baseShared = '[Plugins]\r\nOverlayEditor.dll=1\r\n[Shared]\r\nFlags=80000005\r\n[Other]\r\nFlags=FFFFFFFF\r\n';
let shared = baseShared, failVisibility = false, skipVisibilityPersistence = false;
let running = true;
let rtssInstalled = false, sharedConfigMissing = false;
let failPrepare = false, failLoad = false;
let prepareFailure: Record<string, unknown> | null = null, loadFailure: Record<string, unknown> | null = null;
let dropPrepareReply = false, dropLoadReply = false;
let compatibleLoadedBridge = false;
let requireWindowsConfigRead = false, rejectWrite = false, staleWrite = false, configDisappears = false, ignoreWrite = false;
let failReload = false, reloadWritesBack = false;
let atomicReplyHook: null | (() => Promise<void>) = null;
let rtssOwnerReplyHook: null | ((cmd:string,args:any)=>Promise<void>) = null;
let sharedPower = {known:true,phase:'ready',generation:1,suspendSerial:0,inputReady:true,hardwareWritesAllowed:true,publicationRevision:1,observedNotificationSequence:0,notificationPending:false};
let disposeShared = () => {};
let stopReceipt = {ok:true,attempted:1,stopped:1,pending:0,error:0,reason:'stopped'};
const resetSettingsPath = 'G:\\fixture\\yeman-settings.json';
let resetSettings: string | undefined;
let resetTaskPaths: Set<string> | undefined;
let rtssTaskFixtures: Record<'canonical'|'root',{definition:string;enabled:boolean}>|undefined;
let onRtssTaskStateRead: (()=>void)|undefined;
let onSystemTaskStateRead: (()=>void)|undefined;
let controlCenterState: {canonical:unknown;root:unknown;canonicalLogonEnabled?:unknown;rootLogonEnabled?:unknown}|undefined;
let onControlCenterRead: (()=>void)|undefined;
let resetTaskDeleteRefused = false;
let rtssReloadAdmission: null | ((args:any)=>Promise<boolean>) = null;
let rtssAtomicAdmission: typeof rtssReloadAdmission = null;
let exactEnableFiles = false;
const exclusionProfiles = new Map<string, string>();
const exclusionNames = ['NieRAutomata.exe.cfg','NieRAutomataCompat.exe.cfg'];
const exclusionFile = (name: string, directory = dir) => `${directory}\\Profiles\\${name}`;
const exclusionText = '[Hooking]\r\nEnableHooking=0\r\n';
let excludeReply: ((directory: string) => {ok:boolean;error?:string;exclusionVerifiedMask?:number;exclusionCommittedMask?:number}) | undefined;
let hostBirth = '100';
let startReply: null | Record<string, unknown> = null;
let separateLayout: string | undefined;
let completedReloads = 0;
let omitZoomOnReload = false, blockReload: Promise<void> | null = null, configOperationActive = 0, configOperationMax = 0;
// Exercise the real IPC timeout/cleanup code with accelerated test timers.
const realSetTimeout = globalThis.setTimeout;
const nativeEvents = new EventTarget();
const documentEvents = new EventTarget();
(globalThis as any).document = {visibilityState:'hidden',createElement:()=>({content:{}}),addEventListener:documentEvents.addEventListener.bind(documentEvents),removeEventListener:documentEvents.removeEventListener.bind(documentEvents)};
(globalThis as any).setTimeout = (fn: (...args: any[]) => void, ms?: number, ...args: any[]) =>
  realSetTimeout(fn, ms === 15000 || ms === 6000 || ms === 10000 ? 40 : ms, ...args);
let text = '[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\nSMART=0\r\n[Other]\r\nLayout=untouched.ovl\r\n[OSD]\r\nEnableOSD=1';
const calls: Array<{cmd: string; args: any}> = [];
let handler: ((e: {data: unknown}) => void) | null = null;
let active = 0, maxActive = 0;
let rtssOwnerWireContext:any;let rtssOwnerNativeWireChecks=0;
(globalThis as any).window = {
  chrome: {webview: {
    addEventListener: (_type: string, fn: typeof handler) => { handler = fn; },
    postMessage: (message: any) => {
      calls.push({cmd: message.cmd, args: message.args});
      if(rtssOwnerWireContext&&(['rtss.prepareOverlay','rtss.loadOverlay','rtss.reloadProfiles','rtss.start','rtss.prepareExclusions','rtss.setOsdVisible','fs.writeTextFileAtomic'].includes(message.cmd)||message.cmd==='shell.run'&&(message.args.program==='cmd'||message.args.program==='powershell.exe'&&message.args.args.includes('-File')))){
        assert.deepEqual(message.args.bootContext,rtssOwnerWireContext,'Actual API must forward this request owner at '+message.cmd);rtssOwnerNativeWireChecks++;
      }
      if ((message.cmd === 'rtss.prepareOverlay' && dropPrepareReply) ||
          (message.cmd === 'rtss.loadOverlay' && dropLoadReply)) return;
      void (async () => {
        let result: unknown;
        switch (message.cmd) {
          case 'bootTask.controlCenterPresent': {
            onControlCenterRead?.();
            const slots=controlCenterState || {canonical:false,root:false};
            result={canonicalLogonEnabled:slots.canonical,rootLogonEnabled:slots.root,...slots};
            break;
          }
          case 'bootTask.rtssState': {
            onRtssTaskStateRead?.();
            const has = (root:boolean) => [...(resetTaskPaths??[])].some(path => path.includes('\\')!==root);
            const known = (value:boolean) => ({definition:value?'coordinated':'missing',enabled:value});
            result=rtssTaskFixtures ? structuredClone(rtssTaskFixtures): {canonical:known(has(false)),root:known(has(true))};
            break;
          }
          case 'bootTask.systemLogonState': {
            onSystemTaskStateRead?.();
            result={canonical:{definition:'legacy',taskEnabled:false,triggerEnabled:true},root:{definition:'missing',taskEnabled:false,triggerEnabled:false}};
            break;
          }
          case 'bootTask.rtssCreate':
          case 'bootTask.rtssMigrate': {
            assert.ok(rtssTaskFixtures);
            assert.deepEqual(message.args,{powerScope:[sharedPower.generation,sharedPower.suspendSerial,sharedPower.observedNotificationSequence],
              powerPublicationRevision:sharedPower.publicationRevision});
            if(message.cmd==='bootTask.rtssCreate') {
              assert.equal(rtssTaskFixtures.canonical.definition,'missing');
              rtssTaskFixtures.canonical={definition:'coordinated',enabled:true};
            } else for(const task of Object.values(rtssTaskFixtures)) if(task.definition==='legacy') task.definition='coordinated';
            result=true;break;
          }
          case 'shell.run': {
            const args = message.args;
            if (controlCenterState && args.program === 'powershell.exe' && args.args.at(-1).includes('野蛮控制中心-开机启动')) {
              onControlCenterRead?.();
              result={exitCode:0,stdout:String(controlCenterState.canonical === true),stderr:''};break;
            }
            if (rtssTaskFixtures && args.program === 'schtasks') {
              assert.equal(args.expectedPowerPublicationRevision,sharedPower.publicationRevision);
              const key=args.args[2].includes('\\')?'canonical':'root';
              if(args.args[0]==='/Delete')rtssTaskFixtures[key]={definition:'missing',enabled:false};
              else if(args.args[0]==='/Change')rtssTaskFixtures[key].enabled=true;
              else assert.fail('No loose RTSS task shell registration');
              result={exitCode:0,stdout:'',stderr:''};break;
            }
            if (resetTaskPaths && args.program === 'schtasks') {
              const path = args.args[2];
              const current = args.expectedPowerPublicationRevision === undefined ||
                args.expectedPowerPublicationRevision === sharedPower.publicationRevision;
              const ok = args.args[0] === '/Delete' ? current && !resetTaskDeleteRefused && resetTaskPaths.delete(path) : resetTaskPaths.has(path);
              result = {exitCode: ok ? 0 : 1, stdout: '', stderr: ''}; break;
            }
            assert(!args.args.some((arg:string)=>arg.endsWith('RTSS-InjectionBlacklist.ps1')), 'YMCC must not spawn the standalone exclusion script');
            result = {exitCode: 0, stdout: rtssInstalled ? dir : '', stderr: ''}; break;
          }
          case 'shell.hidden': running = true; result = {ok:true}; break;
          case 'rtss.prepareExclusions': {
            const {dir:directory,powerPublicationRevision,powerScope}=message.args;
            assert.deepEqual(powerScope,[sharedPower.generation,sharedPower.suspendSerial,sharedPower.observedNotificationSequence]);
            assert.equal(powerPublicationRevision,sharedPower.publicationRevision);
            if (excludeReply) { result = excludeReply(directory); break; }
            let committed=0;
            exclusionNames.forEach((name,i)=>{
              if(exclusionProfiles.get(exclusionFile(name,directory))!==exclusionText)committed|=1<<i;
              exclusionProfiles.set(exclusionFile(name,directory),exclusionText);
            });
            result={ok:true,exclusionCommittedMask:committed,exclusionVerifiedMask:3}; break;
          }
          case 'rtss.start':
            if (startReply) { result = startReply; break; }
            running = true; result = {ok:true, pid:42, processCreated:hostBirth, launchDispatched:true}; break;
          case 'proc.identities': result = {known:true,processes:running && rtssInstalled ?
            [{ pid:42, name:'RTSS.exe', path:dir+'\\RTSS.exe', processCreated:hostBirth }] : [],reason:'',error:0}; break;
          case 'fs.stat': result = {isFile:false}; break; // Let discovery use the fixture registry path.
          case 'env.get': result = null; break;
          case 'rtss.findRegisteredInstall': result = {known:true,directory:rtssInstalled?dir:''}; break;
          case 'fs.exists':
            if (exactEnableFiles) {
              result = [dir+'\\RTSS.exe', dir+'\\Profiles\\Global', cfg, sharedConfig].includes(message.args.path); break;
            }
            if (message.args.path.endsWith('\\RTSS.exe')) { result = rtssInstalled && message.args.path === dir+'\\RTSS.exe'; break; }
            result = resetSettings !== undefined ? message.args.path === resetSettingsPath : rtssInstalled && !(sharedConfigMissing && message.args.path === sharedConfig); break;
          case 'settings.write': {
            assert.equal(message.args.path, resetSettingsPath);
            if (message.args.powerPublicationRevision !== undefined && message.args.powerPublicationRevision !== sharedPower.publicationRevision) {
              result = {ok:false,reason:'settings-power-superseded',content:''}; break;
            }
            resetSettings = message.args.content;
            result = {ok:true,content:resetSettings,stamp:'fixture-reset'}; break;
          }
          case 'proc.running': result = {RTSS: running}; break;
          case 'power.lifecycle': result = {...sharedPower}; break;
          case 'rtss.stopIfNoGame': result = {...stopReceipt}; break;
          case 'rtss.prepareOverlay': result = {ok: !failPrepare, error: 'prepare-failed',
            ...(failPrepare ? {win32Error: 5, path: dir + '\\Plugins\\Client\\YMCCOverlayBridge.dll'} : {}),
            ...(compatibleLoadedBridge ? {bridgeState: 'loaded_compatible', bridgeMaintenanceDeferred: true} : {}), ...(prepareFailure ?? {})}; break;
          case 'rtss.loadOverlay':
            active++; maxActive = Math.max(maxActive, active);
            await new Promise(resolve => setTimeout(resolve, 5));
            active--;
            result = {ok: !failLoad, error: 'load-unconfirmed', ...(loadFailure ?? {})};
            if (!failLoad) {
              if (separateLayout === undefined) text = setRtssIniValue(text, 'Settings', 'Layout', message.args.layout);
              else separateLayout = setRtssIniValue(separateLayout, 'Settings', 'Layout', message.args.layout);
            }
            break;
          case 'rtss.setOsdVisible':
            if (!failVisibility && !skipVisibilityPersistence) {
              const flags = (((readRtssSharedFlags(shared) ?? 0) & ~1) | Number(message.args.visible)) >>> 0;
              shared = setRtssIniValue(shared, 'Shared', 'Flags', flags.toString(16).toUpperCase().padStart(8, '0'));
            }
            result = {ok: !failVisibility, error:'visibility-unconfirmed'};
            break;
          case 'fs.readTextFile':
            if (exclusionNames.some(name => message.args.path.endsWith('\\'+name))) {
              result = exclusionProfiles.get(message.args.path) ?? ''; break;
            }
            if (resetSettings !== undefined && message.args.path === resetSettingsPath) { result = resetSettings; break; }
            if (message.args.path === sharedConfig) { result = shared; break; }
            if (message.args.path !== cfg && message.args.path !== dir+'\\Profiles\\Global') { handler!({data:{id:message.id,error:'unexpected RTSS config path'}});return; }
            if (requireWindowsConfigRead && message.args.textEncoding !== 'windows-config') { handler!({data:{id:message.id,error:'NATIVE_RESPONSE_SERIALIZATION_FAILED'}});return; }
            result = message.args.path === cfg && separateLayout !== undefined ? separateLayout : text; break;
          case 'fs.writeTextFileAtomic':
            if (message.args.path === sharedConfig) {
              assert.equal(message.args.expectedContent, shared);
              if (!rejectWrite && !ignoreWrite) shared = message.args.content;
              result = !rejectWrite; break;
            }
            if (message.args.path !== cfg && message.args.path !== dir+'\\Profiles\\Global') { handler!({data:{id:message.id,error:'unexpected RTSS config path'}});return; }
            if (staleWrite || configDisappears || (message.args.path === dir+'\\Profiles\\Global' && 'expectedContent' in message.args && message.args.expectedContent !== text)) { handler!({data:{id:message.id,error:configDisappears?'CONFIG_TEXT_SOURCE_MISSING':'CONFIG_TEXT_CHANGED'}});return; }
            if(rtssAtomicAdmission&&!await rtssAtomicAdmission(message.args)){
              handler!({data:{id:message.id,error:'power policy write scope expired'}});return;
            }
            if (!rejectWrite && !ignoreWrite) text = message.args.content; result = !rejectWrite; if(atomicReplyHook){const hook=atomicReplyHook;atomicReplyHook=null;await hook();} break;
          case 'rtss.reloadProfiles':
            if(rtssReloadAdmission&&!await rtssReloadAdmission(message.args)){
              handler!({data:{id:message.id,error:'power policy write scope expired'}});return;
            }
            completedReloads++;configOperationActive++;configOperationMax=Math.max(configOperationMax,configOperationActive);if(blockReload)await blockReload;configOperationActive--;if(omitZoomOnReload)text='[Other]\r\nZoomRatio=5\r\n';if(reloadWritesBack)text=setRtssIniValue(text,'OSD','ZoomRatio','2');result={ok:!failReload,error:'reload-unconfirmed'};break;
          default: throw new Error(`unexpected IPC ${message.cmd}`);
        }
        if(rtssOwnerReplyHook)await rtssOwnerReplyHook(message.cmd,message.args);
        handler!({data: {id: message.id, result}});
      })();
    },
  }},
  addEventListener: nativeEvents.addEventListener.bind(nativeEvents),
  removeEventListener: nativeEvents.removeEventListener.bind(nativeEvents),
  dispatchEvent: nativeEvents.dispatchEvent.bind(nativeEvents),
};

async function verifyFrameLimitScriptPath() {
  const {setPowerControlDir, setRtssLimit} = await import('@/bridge/yeman');
  setPowerControlDir('C:/Test YMCC/PowerControl');
  const priorDir = dir;
  // A cold fixture explicitly denies exclusion maintenance. The limiter must not ask for it.
  dir = 'D:\\Test RTSS Frame Limit';
  rtssInstalled = running = true;
  const initial = '[Framerate]\r\nLimit=34\r\n[OSD]\r\nEnableOSD=0\r\n[Hooking]\r\nEnableHooking=1\r\n';
  text = initial;
  const priorExcludeReply = excludeReply;
  excludeReply = () => ({ok:false,error:'exclusion file access denied'});
  const scope: [number,number,number] = [1,0,0];
  const effects = (start: number) => calls.slice(start).filter(c =>
    !['rtss.findRegisteredInstall','fs.exists','fs.stat','env.get','proc.running','proc.identities','power.lifecycle'].includes(c.cmd)
    && !(c.cmd === 'fs.readTextFile' && c.args.path === `${dir}\\Profiles\\Global`));
  try {
    let start = calls.length;
    const beforeReload = completedReloads;
    assert.equal(await setRtssLimit(102, undefined, undefined, scope, true, sharedPower.publicationRevision, true), true);
    const dispatched = effects(start);
    assert.deepEqual(dispatched.map(c => c.cmd), ['fs.writeTextFileAtomic','rtss.reloadProfiles']);
    const [write, reload] = dispatched;
    assert.equal(write.args.path, `${dir}\\Profiles\\Global`);
    assert.equal(write.args.expectedContent, initial);
    assert.equal(text, initial.replace('Limit=34','Limit=102'));
    assert.deepEqual(write.args.powerScope, scope);
    assert.deepEqual(reload.args, {dllPath:`${dir}\\RTSSHooks64.dll`, powerScope:scope, powerPublicationRevision:sharedPower.publicationRevision, refreshFrameLimitUi:true, requireFrameLimitUi:true});
    assert.equal(completedReloads, beforeReload + 1);
    start = calls.length;
    assert.equal(await setRtssLimit(102, undefined, undefined, scope, true, sharedPower.publicationRevision, true), true);
    assert.deepEqual(effects(start).map(c => c.cmd), ['rtss.reloadProfiles']);
    for (const fps of [0, 102]) {
      start = calls.length;
      assert.equal(await setRtssLimit(fps, undefined, undefined, scope, true, sharedPower.publicationRevision, true), true);
      assert.deepEqual(effects(start).map(c => c.cmd), ['fs.writeTextFileAtomic','rtss.reloadProfiles']);
      assert.equal(text, initial.replace('Limit=34',`Limit=${fps}`));
    }
    assert.equal(completedReloads, beforeReload + 4);
    assert(exclusionNames.every(name => !exclusionProfiles.has(exclusionFile(name))));
    console.log('RTSS_FRAME_LIMIT_SCRIPT_PATH_PASS 34 -> 102, same-value reapply, uncapped -> 102 without blacklist or OSD work');
  } finally {
    excludeReply = priorExcludeReply;
    dir = priorDir;
  }
}

async function verifyEnableFromAllOff() {
  const {monitorOutputCoordinator, readMonitorOutputRuntime} = await import('@/bridge/monitorOutput');
  const {normalizeMonitorOutput} = await import('@/bridge/monitorHudModel');
  const {setPowerControlDir} = await import('@/bridge/yeman');
  setPowerControlDir('C:/Test YMCC/PowerControl');
  exactEnableFiles = true;
  const prior = {dir, cfg, sharedConfig};
  rtssInstalled = running = true;
  try {
    for (const [key, target, rejectLoad] of [
      ['W','YeManOBS-W-1.ovl',false], ['L','YeManOBS-L-1.ovl',false],
      ['J','YeManOBS-JJ-1.ovl',false], ['W','YeManOBS-W-1.ovl',true],
    ] as const) {
      // Each case models a different cold RTSS install, with the field values
      // in three independent files and no cached exclusion verification.
      dir = `D:\\Test RTSS OSD ${key}${rejectLoad ? ' reject' : ''}`;
      cfg = `${dir}\\Plugins\\Client\\OverlayEditor.cfg`;
      sharedConfig = `${dir}\\Profiles\\Config`;
      separateLayout = '[Settings]\r\nLayout=Empty.ovl\r\n';
      shared = '[Shared]\r\nFlags=00000000\r\n';
      text = '[OSD]\r\nEnableOSD=0\r\nZoomRatio=5\r\n[Framerate]\r\nLimit=120\r\n[Hooking]\r\nEnableHooking=1\r\n';
      failLoad = rejectLoad;
      const prefs = normalizeMonitorOutput({enabled:true,output:'rtss',rtssTemplate:key,rtssScale:100});
      const start = calls.length;
      const result = await monitorOutputCoordinator.apply(prefs);
      assert.equal(result.ok, !rejectLoad, result.reason);
      assert.equal(result.applied, rejectLoad ? 'unknown' : 'rtss');
      if (rejectLoad) {
        assert.equal(result.phase, 'show-rtss');
        assert.match(result.reason, /load-unconfirmed/);
      }
      const effects = calls.slice(start).filter(c => [
        'rtss.prepareExclusions','shell.run','shell.hidden','rtss.stopIfNoGame','rtss.prepareOverlay','rtss.loadOverlay',
        'fs.writeTextFileAtomic','rtss.reloadProfiles','rtss.setOsdVisible',
      ].includes(c.cmd));
      assert.deepEqual(effects.map(c => c.cmd), ['rtss.prepareExclusions','rtss.reloadProfiles','rtss.prepareOverlay','rtss.loadOverlay',
        ...(rejectLoad ? [] : ['fs.writeTextFileAtomic','rtss.reloadProfiles','rtss.setOsdVisible'])]);
      assert.equal(effects[0].args.dir,dir);
      assert.equal(effects[3].args.layout,target);
      assert.equal(rtssIniValue(separateLayout,'Settings','Layout'),rejectLoad?'Empty.ovl':target);
      assert.equal(rtssIniValue(text,'OSD','EnableOSD'),rejectLoad?'0':'1');
      assert.equal(readRtssSharedFlags(shared),rejectLoad?0:1);
      assert.equal(rtssIniValue(text,'Framerate','Limit'),'120');
      assert.equal(rtssIniValue(text,'Hooking','EnableHooking'),'1');
      if (!rejectLoad) {
        assert.equal(effects[4].args.path, `${dir}\\Profiles\\Global`);
        assert.equal(effects[6].args.visible,true);
      }
      assert.equal((await readMonitorOutputRuntime(prefs)).applied,rejectLoad?'off':'rtss');
    }
    console.log('RTSS_ENABLE_FROM_ALL_OFF_PASS W/L/J plus rejected template leaves both OSD gates off');
  } finally {
    ({dir,cfg,sharedConfig}=prior);
    exactEnableFiles = false; separateLayout = undefined;
    failLoad = false;
  }
}

async function verifyExclusionHardening() {
  const {setPowerControlDir,setOverlayLayout,setRtssLimit,toggleRtss}=await import('@/bridge/yeman');
  setPowerControlDir('C:/Test YMCC/PowerControl');
  const effects=(start:number)=>calls.slice(start).filter(c=>['rtss.reloadProfiles','rtss.loadOverlay','rtss.prepareExclusions','shell.run','shell.hidden','fs.writeTextFileAtomic'].includes(c.cmd));
  const cold=(suffix:string)=>{
    dir='D:\\Test RTSS '+suffix; cfg=dir+'\\Plugins\\Client\\OverlayEditor.cfg'; sharedConfig=dir+'\\Profiles\\Config';
    running=rtssInstalled=true;
    text='; 中文; keep\r\n[OSD]\r\nEnableOSD=0\r\n[Framerate]\r\nLimit=120\r\n[Hooking]\r\nEnableHooking=1\r\n';
    separateLayout='[Settings]\r\nLayout=Empty.ovl\r\n';shared='[Shared]\r\nFlags=00000000\r\n';
  };
  cold('retry');
  let start=calls.length;
  excludeReply=directory=>{
    for(const name of exclusionNames)exclusionProfiles.set(exclusionFile(name,directory),exclusionText);
    return {ok:false,error:'reply lost after file changes',exclusionCommittedMask:1};
  };
  await assert.rejects(setOverlayLayout('W'),/reply lost after file changes/);
  assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.prepareExclusions']);
  assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'0'); assert.equal(readRtssSharedFlags(shared),0);
  excludeReply=undefined; start=calls.length;
  await setOverlayLayout('W');
  assert.deepEqual(effects(start).slice(0,3).map(c=>c.cmd),['rtss.prepareExclusions','rtss.reloadProfiles','rtss.loadOverlay']);
  console.log('PASS failed completion and idempotent retry dispatch before Load');

  start=calls.length;
  await setOverlayLayout('L');
  assert.equal(effects(start).filter(c=>c.cmd==='rtss.reloadProfiles').length,1);
  assert.equal(effects(start)[0].cmd,'rtss.loadOverlay');
  hostBirth='101'; // same image and PID, different creation time
  start=calls.length;
  await setOverlayLayout('J');
  assert.deepEqual(effects(start).slice(0,2).map(c=>c.cmd),['rtss.reloadProfiles','rtss.loadOverlay']);
  assert(!effects(start).some(c=>c.cmd.startsWith('shell.')));
  console.log('PASS confirmed warm host versus replaced host at same path and PID');

  exclusionProfiles.set(exclusionFile(exclusionNames[1]),'[Hooking]\r\nEnableHooking=1\r\n');
  excludeReply=()=>({ok:true,exclusionVerifiedMask:1}); start=calls.length;
  await assert.rejects(setOverlayLayout('W'),/缺少校验回执/);
  assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.prepareExclusions']);
  assert.equal(rtssIniValue(text,'Framerate','Limit'),'120');
  start=calls.length;
  await setOverlayLayout('off');
  assert(!effects(start).some(c=>c.cmd.startsWith('shell.')));
  assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'0'); assert.equal(readRtssSharedFlags(shared),0);
  console.log('PASS external exclusion drift is fail-closed on OSD enable, not on close');

  const exclusionsBeforeLimit=exclusionNames.map(name=>exclusionProfiles.get(exclusionFile(name)));
  start=calls.length;
  assert.equal(await setRtssLimit(85),true);
  assert.deepEqual(effects(start).map(c=>c.cmd),['fs.writeTextFileAtomic','rtss.reloadProfiles']);
  assert.equal(effects(start)[0].args.textEncoding,'windows-config');
  assert.match(effects(start)[0].args.expectedContent,/中文; keep/);
  assert.equal(rtssIniValue(text,'Framerate','Limit'),'85');
  assert.equal(rtssIniValue(text,'Hooking','EnableHooking'),'1');
  assert.deepEqual(exclusionNames.map(name=>exclusionProfiles.get(exclusionFile(name))),exclusionsBeforeLimit);
  excludeReply=undefined;
  start=calls.length;
  assert.equal(await setRtssLimit(85,undefined,undefined,undefined,true),true);
  assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles']);
  // Custom monitoring leaves RTSS OSD off. Offline saving and the live SDK
  // receipt are distinct; neither path starts RTSS or touches any OSD settings.
  assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'0');
  running=false; start=calls.length;
  assert.equal(await setRtssLimit(96,undefined,undefined,undefined,true,undefined,true),false);
  assert.deepEqual(effects(start).map(c=>c.cmd),['fs.writeTextFileAtomic']);
  assert.equal(rtssIniValue(text,'Framerate','Limit'),'96');
  running=true; start=calls.length;
  assert.equal(await setRtssLimit(96,undefined,undefined,undefined,true,undefined,true),true);
  assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles']);
  assert.equal(effects(start)[0].args.refreshFrameLimitUi,true);
  assert.equal(effects(start)[0].args.requireFrameLimitUi,true);
  assert(!calls.slice(start).some(c=>['rtss.prepareOverlay','rtss.setOsdVisible'].includes(c.cmd)));
  assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'0');
  assert.equal(await setRtssLimit(85,undefined,undefined,undefined,true),true);
  console.log('PASS explicit 96 FPS is saved offline and dispatched once with custom OSD off, without rewriting Global or restarting RTSS');
  staleWrite=true; start=calls.length;
  await assert.rejects(setRtssLimit(86),/CONFIG_TEXT_CHANGED/);
  assert.deepEqual(effects(start).map(c=>c.cmd),['fs.writeTextFileAtomic']);
  staleWrite=false;
  console.log('PASS legacy 045 save then dispatch, same-value dispatch, concurrent writer not overwritten');

  // Simulate a writer changing Global after the first read captured a matching cap.
  rtssOwnerReplyHook=async(cmd,args)=>{
    if(cmd==='fs.readTextFile'&&args.path===dir+'\\Profiles\\Global'){
      rtssOwnerReplyHook=null;
      text=setRtssIniValue(text,'Framerate','Limit','90');
    }
  };
  start=calls.length;
  await assert.rejects(setRtssLimit(85,undefined,undefined,undefined,true),/锁帧值已变化/);
  assert.deepEqual(effects(start),[]);
  assert.equal(rtssIniValue(text,'Framerate','Limit'),'90');
  console.log('PASS same-value fast path rejects a cap changed after the initial read');

  // Ambiguous exclusion files still force authoritative verification before OSD enable.
  await setOverlayLayout('W');
  exclusionProfiles.set(exclusionFile(exclusionNames[0]),exclusionText+'[Hooking]\r\nEnableHooking=1\r\n');
  start=calls.length;
  await setOverlayLayout('J');
  assert.deepEqual(effects(start).slice(0,3).map(c=>c.cmd),['rtss.prepareExclusions','rtss.reloadProfiles','rtss.loadOverlay']);

  cold('already running'); start=calls.length;
  failReload=true;
  await assert.rejects(toggleRtss(true),/reload-unconfirmed/);
  assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.prepareExclusions','rtss.reloadProfiles']);
  failReload=false; start=calls.length;
  await toggleRtss(true);
  assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles']);
  console.log('PASS existing host is not used as a false startup receipt');
}

async function main() {
  const power=await import('@/bridge/powerLifecycleState');
  disposeShared=power.onSharedPowerLifecycle(()=>{}, {observeNotificationSequence:true,observeSuspendSerial:true});
  handler?.({data:{event:'power.lifecycleChanged',data:sharedPower}});
  assert.deepEqual(power.sharedPowerWriteScope(power.getSharedPowerLifecycle()),[1,0,0]);
  const scopes=['--boot-output-owner-only','--bridge-readiness-only','--atomic-reload-cancellation-only','--power-write-preparation-only','--overlay-power-only','--stop-power-only','--reset-publication-only','--boot-task-owner-only','--boot-task-read-power-only','--control-center-power-only','--frame-limit-script-path-only','--frame-limit-publication-only','--enable-from-all-off-only','--exclusion-hardening-only','--custom-hide-only'].filter(flag=>process.argv.includes(flag));
  assert(scopes.length<=1,'Choose one explicit RTSS scope');
  if(scopes[0]==='--custom-hide-only'){
    const {setOverlayLayout,setPowerControlDir}=await import('@/bridge/yeman');
    setPowerControlDir('G:/fixture/PowerControl');
    const hide=(owner?:()=>Promise<boolean>)=>setOverlayLayout('off',undefined,owner,undefined,{visibilityOnly:true});
    const noLayout=()=>assert(!calls.some(c=>['rtss.prepareOverlay','rtss.loadOverlay','rtss.start','rtss.prepareExclusions'].includes(c.cmd)));
    running=false;rtssInstalled=false;
    assert.deepEqual(await hide(),{mode:'absent'});noLayout();
    assert(!calls.some(c=>c.cmd==='fs.writeTextFileAtomic'||c.cmd==='rtss.setOsdVisible'));
    console.log('PASS not installed and not running needs no OSD writes');
    running=true;
    await assert.rejects(hide(),/未找到 RTSS/);noLayout();
    console.log('PASS missing installation alone does not prove no live OSD');
    for(const live of [false,true]){
      calls.length=0;rtssInstalled=true;running=live;failPrepare=failLoad=true;
      text='[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n[OSD]\r\nEnableOSD=1\r\n';shared=baseShared;
      assert.deepEqual(await hide(),{mode:'hidden'});noLayout();
      assert.equal(rtssIniValue(text,'Settings','Layout'),'YeManOBS-W-1.ovl');
      assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'0');assert.equal(readRtssSharedFlags(shared),0x80000004);
      assert.equal(calls.some(c=>c.cmd==='rtss.setOsdVisible'),live);
      console.log('PASS both OFF gates with existing RTSS, no template preparation/load: live='+live);
    }
    failVisibility=true;
    await assert.rejects(hide(),/visibility-unconfirmed/);noLayout();failVisibility=false;
    failReload=true;
    await assert.rejects(hide(),/reload-unconfirmed/);noLayout();failReload=false;
    console.log('PASS no hide receipt if either live gate fails');
    let current=true;
    rtssOwnerReplyHook=async cmd=>{if(cmd==='rtss.setOsdVisible')current=false;};
    await assert.rejects(hide(async()=>current),/RTSS_OUTPUT_REQUEST_EXPIRED/);noLayout();rtssOwnerReplyHook=null;
    console.log('PASS a retired request cannot publish a stale hide receipt');
    return;
  }
  if(scopes[0]==='--frame-limit-publication-only'){
    const {setRtssLimit,adjustRtssLimit,setPowerControlDir}=await import('@/bridge/yeman');
    setPowerControlDir('G:/fixture/PowerControl');rtssInstalled=running=true;
    text='[Framerate]\r\nLimit=75\r\n';
    const publish=()=>{sharedPower={...sharedPower,publicationRevision:sharedPower.publicationRevision+1};handler?.({data:{event:'power.lifecycleChanged',data:sharedPower}});};
    const effects=()=>calls.filter(c=>c.cmd==='fs.writeTextFileAtomic'||c.cmd==='rtss.reloadProfiles');
    const scope=[1,0,0] as const;
    assert.equal(await setRtssLimit(30,undefined,undefined,scope),false);
    assert.equal(await setRtssLimit(30,undefined,undefined,undefined,false,1),false);
    assert.equal(effects().length,0);
    // The queue microtask cannot use a new same-scope publication.
    const beforeQueue=setRtssLimit(30);publish();
    assert.equal(await beforeQueue,false);assert.equal(effects().length,0);
    const changeAfterRead=async(cmd:string,args:any)=>{
      if(cmd==='fs.readTextFile'&&args.path===dir+'\\Profiles\\Global'){rtssOwnerReplyHook=null;publish();}
    };
    rtssOwnerReplyHook=changeAfterRead;
    assert.equal(await setRtssLimit(30),false);assert.equal(effects().length,0);
    rtssOwnerReplyHook=changeAfterRead;
    assert.equal(await adjustRtssLimit(1),null);assert.equal(effects().length,0);
    const committedRevision=sharedPower.publicationRevision;
    atomicReplyHook=async()=>{publish();};
    assert.equal(await setRtssLimit(30),false);
    assert.equal(rtssIniValue(text,'Framerate','Limit'),'30');
    assert.deepEqual(effects().map(c=>[c.cmd,c.args.powerPublicationRevision]),[['fs.writeTextFileAtomic',committedRevision]]);
    const fresh=sharedPower.publicationRevision;
    assert.equal(await setRtssLimit(30,undefined,undefined,scope,true,fresh),true);
    assert.deepEqual(effects().map(c=>[c.cmd,c.args.powerPublicationRevision]),[['fs.writeTextFileAtomic',committedRevision],['rtss.reloadProfiles',fresh]]);
    assert.deepEqual(effects().map(c=>c.args.powerScope),[scope,scope]);
    console.log('RTSS_LIMIT_PUBLICATION_PASS incomplete proof, fresh same-scope before queue/read/relative edit, committed no old reload, fresh exact retry');return;
  }
  if (scopes[0] === '--exclusion-hardening-only') { await verifyExclusionHardening(); return; }
  if (scopes[0] === '--enable-from-all-off-only') {
    await verifyEnableFromAllOff();
    return;
  }
  if (scopes[0] === '--frame-limit-script-path-only') {
    await verifyFrameLimitScriptPath();
    return;
  }
  if (scopes[0] === '--control-center-power-only') {
    const {readBootMirrorState, taskExists, captureTaskBatchPower, deleteTask, BOOT_CONTROL_CENTER_TASK}=await import('@/bridge/yeman');
    const publish=(delta:Partial<typeof sharedPower>)=>{
      sharedPower={...sharedPower,...delta};
      handler?.({data:{event:'power.lifecycleChanged',data:sharedPower}});
    };
    const stateReads=()=>calls.filter(c=>c.cmd==='bootTask.controlCenterPresent');
    const shell=()=>calls.filter(c=>c.cmd==='shell.run');
    controlCenterState={canonical:true,root:false};
    onControlCenterRead=()=>publish({publicationRevision:2});
    const old=readBootMirrorState();
    await assert.rejects(old,/电源状态已变化/);
    assert.deepEqual(stateReads().at(-1)?.args,{powerScope:[1,0,0],powerPublicationRevision:1});
    onControlCenterRead=undefined;
    assert.equal(await readBootMirrorState(),true);
    controlCenterState={canonical:null,root:true};
    assert.equal(await taskExists(BOOT_CONTROL_CENTER_TASK),true,'positive legacy remains a confirmed presence');
    controlCenterState={canonical:null,root:false};
    await assert.rejects(readBootMirrorState(),/无法确认控制中心/);
    controlCenterState={canonical:false,root:false};
    assert.equal(await readBootMirrorState(),false,'both paths actually missing');
    controlCenterState={canonical:true,root:false,canonicalLogonEnabled:false};
    assert.equal(await readBootMirrorState(),false,'disabled registration is not an enabled startup');
    controlCenterState={canonical:true,root:false,canonicalLogonEnabled:null};
    await assert.rejects(readBootMirrorState(),/无法确认控制中心/);
    assert.equal(shell().length,0,'unknown must not use a PowerShell read fallback');
    controlCenterState={canonical:true,root:false};
    const power=captureTaskBatchPower();
    onControlCenterRead=()=>publish({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:1,observedNotificationSequence:1,publicationRevision:3});
    await assert.rejects(deleteTask(BOOT_CONTROL_CENTER_TASK,undefined,power),/电源状态已变化/);
    assert.deepEqual(stateReads().at(-1)?.args,{powerScope:[1,0,0],powerPublicationRevision:2});
    const before=stateReads().length;
    onControlCenterRead=undefined;
    await assert.rejects(readBootMirrorState(),/电源状态已变化/);
    assert.equal(stateReads().length,before);
    assert.equal(shell().length,0,'no delete or fallback after revocation');
    publish({phase:'ready',generation:2,hardwareWritesAllowed:true,publicationRevision:4});
    assert.equal(await readBootMirrorState(),true);
    assert.deepEqual(stateReads().at(-1)?.args,{powerScope:[2,1,1],powerPublicationRevision:4});
    console.log('CONTROL_CENTER_POWER_PASS stale read, unknown vs missing, two slots, no fallback, no deletion after revoke, current Ready');
    return;
  }
  if (scopes[0] === '--boot-task-read-power-only') {
    const {readBootRtssState, taskExists, captureTaskBatchPower, deleteTask}=await import('@/bridge/yeman');
    const publish=(delta:Partial<typeof sharedPower>)=>{
      sharedPower={...sharedPower,...delta};
      handler?.({data:{event:'power.lifecycleChanged',data:sharedPower}});
    };
    const stateReads=()=>calls.filter(c=>c.cmd==='bootTask.rtssState'||c.cmd==='bootTask.systemLogonState');
    rtssTaskFixtures={canonical:{definition:'coordinated',enabled:true},root:{definition:'missing',enabled:false}};
    onRtssTaskStateRead=()=>publish({publicationRevision:2});
    await assert.rejects(readBootRtssState(), /电源状态已变化/);
    assert.deepEqual(stateReads().at(-1)?.args,{powerScope:[1,0,0],powerPublicationRevision:1});
    onRtssTaskStateRead=undefined;
    assert.equal(await readBootRtssState(),true);
    assert.deepEqual(stateReads().at(-1)?.args,{powerScope:[1,0,0],powerPublicationRevision:2});
    onSystemTaskStateRead=()=>publish({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:1,observedNotificationSequence:1,publicationRevision:3});
    await assert.rejects(taskExists('节能-能源之星'),/电源状态已变化/);
    assert.deepEqual(stateReads().at(-1)?.args,{task:'energy-star',powerScope:[1,0,0],powerPublicationRevision:2});
    onSystemTaskStateRead=undefined;
    const before=stateReads().length;
    await assert.rejects(taskExists('节能-能源之星'),/电源状态已变化/);
    await assert.rejects(readBootRtssState(),/电源状态已变化/);
    assert.equal(stateReads().length,before,'no scheduler query without Ready');
    publish({phase:'ready',generation:2,hardwareWritesAllowed:true,publicationRevision:4});
    assert.equal(await taskExists('节能-能源之星'),true,'disabled owned definition still exists');
    assert.deepEqual(stateReads().at(-1)?.args,{task:'energy-star',powerScope:[2,1,1],powerPublicationRevision:4});
    const power=captureTaskBatchPower();
    onSystemTaskStateRead=()=>publish({publicationRevision:5});
    const edits=()=>calls.filter(c=>c.cmd==='shell.run'&&c.args.program==='schtasks').length;
    const oldEdits=edits();
    await assert.rejects(deleteTask('节能-能源之星',undefined,power),/电源状态已变化/);
    assert.equal(edits(),oldEdits,'ownership result retired before delete');
    assert.deepEqual(stateReads().at(-1)?.args,{task:'energy-star',powerScope:[2,1,1],powerPublicationRevision:4});
    console.log('SCHEDULED_TASK_READ_POWER_PASS fresh, no Ready, metadata-only, suspend, original delete permit');
    return;
  }
  if (scopes[0] === '--boot-task-owner-only') {
    const { BOOT_RTSS_TASK, readBootRtssState, toggleBootRtss, captureRtssOverlayPower } = await import('@/bridge/yeman');
    const slot=(definition:string,enabled=false)=>({definition,enabled});
    const set=(canonical=slot('missing'),root=slot('missing'))=>{rtssTaskFixtures={canonical,root};};
    const edits=()=>calls.filter(c=>c.cmd==='bootTask.rtssCreate'||c.cmd==='bootTask.rtssMigrate'||c.cmd==='shell.run'&&c.args.program==='schtasks');
    set(slot('foreign'));
    assert.equal(await readBootRtssState(),false);
    assert.equal(await toggleBootRtss(false),false);
    await assert.rejects(toggleBootRtss(true), /未替换同名任务/);
    assert.equal(edits().length,0);
    set(slot('foreign'),slot('unknown'));
    await assert.rejects(toggleBootRtss(false), /无法确认/);
    assert.equal(edits().length,0);
    set(slot('missing'),slot('legacy'));
    assert.equal(await readBootRtssState(),false);
    assert.equal(await toggleBootRtss(true),true);
    assert.deepEqual(edits().map(c=>c.cmd),['bootTask.rtssMigrate','shell.run']);
    assert.deepEqual(edits()[1].args.args,['/Change','/TN',BOOT_RTSS_TASK,'/ENABLE']);
    assert.equal(await readBootRtssState(),true);
    set(slot('missing'),slot('foreign'));
    assert.equal(await toggleBootRtss(true),true);
    assert.equal(edits().at(-1)?.cmd,'bootTask.rtssCreate');
    assert.equal(rtssTaskFixtures?.root.definition,'foreign');
    set(slot('foreign'),slot('coordinated',true));
    assert.equal(await toggleBootRtss(false),false);
    assert.deepEqual(edits().at(-1)?.args.args,['/Delete','/TN',BOOT_RTSS_TASK,'/F']);
    assert.equal(rtssTaskFixtures?.canonical.definition,'foreign');
    set(slot('coordinated',true),slot('foreign'));
    let reads=0;
    onRtssTaskStateRead=()=> {if(++reads===2)set(slot('foreign'),slot('foreign'));};
    const beforeRace=edits().length;
    assert.equal(await toggleBootRtss(false),false);
    onRtssTaskStateRead=undefined;
    assert.equal(edits().length,beforeRace,'replacement observed during admission is not deleted');
    set(slot('missing'),slot('missing'));
    const stale=captureRtssOverlayPower();
    sharedPower={...sharedPower,publicationRevision:sharedPower.publicationRevision+1};
    handler?.({data:{event:'power.lifecycleChanged',data:sharedPower}});
    await assert.rejects(toggleBootRtss(true,stale), /电源状态已变化/);
    assert.equal(edits().length,beforeRace);
    console.log('RTSS_BOOT_TASK_OWNER_PASS foreign and unknown, disabled legacy migration, native create, exact delete, replacement, stale permit');
    return;
  }
  if (scopes[0] === '--reset-publication-only') {
    const { BOOT_RTSS_TASK, toggleBootRtss, captureRtssOverlayPower, setRtssZoom } = await import('@/bridge/yeman');
    const { stampSettingsBaseline } = await import('@/bridge/settingsBaseline');
    const { setSettingsDirectory, updateSettings } = await import('@/bridge/settingsRepository');
    const settings = {schemaVersion:1,rtss:{templateDefaults:true}};
    stampSettingsBaseline(settings);
    setSettingsDirectory('G:\\fixture');
    resetSettings = JSON.stringify(settings);
    const current = captureRtssOverlayPower();
    const save = (permit: typeof current, defaults: boolean) => updateSettings(doc => {
      doc.rtss.templateDefaults = defaults;
    }, {}, {...permit,powerPublicationRevision:permit.publicationRevision});
    await save(current,false);
    assert.equal(JSON.parse(resetSettings!).rtss.templateDefaults,false);
    assert.deepEqual(calls.filter(c=>c.cmd==='settings.write').map(c=>[c.args.powerScope,c.args.powerPublicationRevision]), [[[1,0,0],1]]);
    sharedPower = {...sharedPower,publicationRevision:2};
    handler?.({data:{event:'power.lifecycleChanged',data:sharedPower}});
    await assert.rejects(save(current,true), /电源状态已变化/);
    assert.equal(JSON.parse(resetSettings!).rtss.templateDefaults,false);
    assert.equal(calls.filter(c=>c.cmd==='settings.write').at(-1)?.args.powerPublicationRevision,1);
    resetTaskPaths = new Set([BOOT_RTSS_TASK]);
    const deletes = () => calls.filter(c=>c.cmd==='shell.run' && c.args.args[0]==='/Delete');
    await assert.rejects(toggleBootRtss(false,current), /电源状态已变化/);
    assert.equal(deletes().length,0,'A task reset retired before entry must not submit a delete');
    assert.equal(resetTaskPaths.size,1);
    const fresh = captureRtssOverlayPower();
    resetTaskDeleteRefused = true;
    try {
      await assert.rejects(toggleBootRtss(false,fresh), /删除任务失败/);
      assert.deepEqual(deletes().map(c=>c.args.expectedPowerPublicationRevision),[2]);
      assert.equal(resetTaskPaths.size,1,'A valid owner must still report a native deletion refusal');
    } finally { resetTaskDeleteRefused = false; }
    assert.equal(await toggleBootRtss(false,fresh),false);
    assert.deepEqual(deletes().map(c=>c.args.expectedPowerPublicationRevision),[2,2]);
    assert.deepEqual([deletes()[1].args.expectedPowerGeneration,deletes()[1].args.expectedPowerSuspendSerial,deletes()[1].args.expectedPowerNotificationSequence],[1,0,0]);
    assert.equal(resetTaskPaths.size,0);
    resetTaskPaths.add(BOOT_RTSS_TASK);
    sharedPower = {...sharedPower,publicationRevision:3};
    handler?.({data:{event:'power.lifecycleChanged',data:sharedPower}});
    assert.equal(await toggleBootRtss(false),false);
    assert.deepEqual(deletes().map(c=>c.args.expectedPowerPublicationRevision),[2,2,3]);
    assert.equal(resetTaskPaths.size,0);
    console.log('RTSS_RESET_PUBLICATION_PASS current settings, stale settings, stale task before dispatch, native delete refusal, current task, implicit fresh owner');
    const delayed = captureRtssOverlayPower();
    const publish = (allowed: boolean) => {
      sharedPower = {...sharedPower,hardwareWritesAllowed:allowed,publicationRevision:sharedPower.publicationRevision+1};
      handler?.({data:{event:'power.lifecycleChanged',data:sharedPower}});
    };
    publish(false);
    publish(true);
    const beforeZoom = calls.length;
    await assert.rejects(setRtssZoom(4, delayed), /RTSS_OVERLAY_POWER_EXPIRED/);
    const controller = new AbortController();
    const cancelled = captureRtssOverlayPower(controller.signal);
    controller.abort();
    await assert.rejects(setRtssZoom(4, cancelled), /RTSS_OVERLAY_POWER_EXPIRED/);
    assert.equal(calls.length,beforeZoom,'Retired delayed zoom must not send any IPC');
    resetSettings = undefined;
    rtssInstalled = true;
    const zoom = captureRtssOverlayPower();
    await setRtssZoom(4, zoom);
    assert.deepEqual(calls.slice(beforeZoom).filter(c=>['fs.writeTextFileAtomic','rtss.reloadProfiles'].includes(c.cmd))
      .map(c=>[c.cmd,c.args.powerScope,c.args.powerPublicationRevision]),
      [['fs.writeTextFileAtomic',[1,0,0],zoom.publicationRevision],['rtss.reloadProfiles',[1,0,0],zoom.publicationRevision]]);
    console.log('RTSS_DELAYED_ZOOM_PASS revoked original, aborted original, fresh original on write and reload');
    return;
  }
  if(scopes[0]==='--stop-power-only'){
    const {toggleRtss,captureRtssOverlayPower}=await import('@/bridge/yeman');
    const publish=(allowed:boolean)=>{
      sharedPower={...sharedPower,hardwareWritesAllowed:allowed,publicationRevision:sharedPower.publicationRevision+1};
      handler?.({data:{event:'power.lifecycleChanged',data:sharedPower}});
    };
    const stopCalls=()=>calls.filter(c=>c.cmd==='rtss.stopIfNoGame');
    const old=captureRtssOverlayPower();
    publish(false);publish(true);
    await assert.rejects(toggleRtss(false,undefined,true,old),/RTSS_OVERLAY_POWER_EXPIRED/);
    assert.equal(stopCalls().length,0);
    const fresh=captureRtssOverlayPower();
    await toggleRtss(false,undefined,true,fresh);
    assert.deepEqual(stopCalls().map(c=>c.args),[{powerScope:[1,0,0],powerPublicationRevision:fresh.publicationRevision}]);
    rtssOwnerReplyHook=async cmd=>{if(cmd==='rtss.stopIfNoGame'){publish(false);publish(true);}};
    await assert.rejects(toggleRtss(false,undefined,true),/RTSS_OVERLAY_POWER_EXPIRED/);
    assert.equal(stopCalls().length,2,'A late success must not replay the close');
    stopReceipt={ok:false,attempted:1,stopped:1,pending:1,error:1223,reason:'partial'};
    await assert.rejects(toggleRtss(false,undefined,true),/已停止 1，待确认 1/);
    assert.equal(stopCalls().length,3,'A partial result must not replay the close');
    rtssOwnerReplyHook=null;
    console.log('RTSS_STOP_POWER_PASS old intent, fresh wire, late success, partial receipt');
    return;
  }
  if(scopes[0]==='--overlay-power-only'){
    const {ensureRtssOverlayInstalled,setOverlayLayout,setPowerControlDir,toggleRtss}=await import('@/bridge/yeman');
    setPowerControlDir('G:/fixture/PowerControl');rtssInstalled=true;running=true;
    const project=(usable:boolean)=>{
      sharedPower={...sharedPower,hardwareWritesAllowed:usable,inputReady:usable,publicationRevision:sharedPower.publicationRevision+1};
      handler?.({data:{event:'power.lifecycleChanged',data:sharedPower}});
      assert.equal(!!power.sharedPowerWriteScope(power.getSharedPowerLifecycle()),usable);
    };
    project(false);
    await assert.rejects(setOverlayLayout('L'),/RTSS_OVERLAY_POWER_EXPIRED/);
    assert.equal(calls.filter(c=>c.cmd.startsWith('rtss.')).length,0);
    project(true);
    let enter=()=>{},release=()=>{};
    const entered=new Promise<void>(r=>enter=r),hold=new Promise<void>(r=>release=r);
    rtssOwnerReplyHook=async cmd=>{if(cmd==='rtss.prepareOverlay'){rtssOwnerReplyHook=null;enter();await hold;}};
    const committed=assert.rejects(ensureRtssOverlayInstalled(),/RTSS_OVERLAY_POWER_EXPIRED/);
    let queued:Promise<void>|undefined;
    try{
      await entered;
      queued=assert.rejects(setOverlayLayout('L'),/RTSS_OVERLAY_POWER_EXPIRED/);
      project(false);project(true);release();
      await Promise.all([committed,queued]);
      const sent=calls.filter(c=>['rtss.prepareOverlay','rtss.loadOverlay','rtss.setOsdVisible','fs.writeTextFileAtomic'].includes(c.cmd));
      assert.deepEqual(sent.map(x=>x.cmd),['rtss.prepareOverlay']);
      assert.deepEqual(sent[0].args.powerScope,[1,0,0]);
      assert(sent[0].args.powerPublicationRevision<sharedPower.publicationRevision);
      const fresh=calls.length;
      assert.deepEqual(await setOverlayLayout('L',4),{mode:'live'});
      const next=calls.filter(c=>['rtss.prepareOverlay','rtss.loadOverlay','rtss.setOsdVisible'].includes(c.cmd)).slice(1);
      assert.deepEqual(next.map(x=>x.cmd),['rtss.prepareOverlay','rtss.loadOverlay','rtss.setOsdVisible']);
      for(const item of next){assert.deepEqual(item.args.powerScope,[1,0,0]);assert.equal(item.args.powerPublicationRevision,sharedPower.publicationRevision);}
      const writes=calls.slice(fresh).filter(c=>['fs.writeTextFileAtomic','rtss.reloadProfiles'].includes(c.cmd));
      assert.deepEqual(writes.map(c=>c.cmd),['rtss.reloadProfiles','fs.writeTextFileAtomic','rtss.reloadProfiles']);
      for(const item of writes){assert.deepEqual(item.args.powerScope,[1,0,0]);assert.equal(item.args.powerPublicationRevision,sharedPower.publicationRevision);}
      const exclusions=calls.slice(fresh).find(c=>c.cmd==='rtss.prepareExclusions');
      assert.equal(exclusions?.args.powerPublicationRevision,sharedPower.publicationRevision);
      assert.deepEqual(exclusions?.args.powerScope,[1,0,0]);
      running=false;
      await toggleRtss(true);
      const launch=calls.findLast(c=>c.cmd==='rtss.start');
      assert.deepEqual(launch?.args.powerScope,[1,0,0]);
      assert.equal(launch?.args.powerPublicationRevision,sharedPower.publicationRevision);
      console.log('RTSS_OVERLAY_POWER_PASS denied-before-submit, late-ack, queued-same-scope-revocation, explicit-fresh-request, file/reload/exclusion/start use original publication');
    }finally{release();await Promise.allSettled([committed,queued]);rtssOwnerReplyHook=null;}
    return;
  }
  assert(!process.argv.some(value=>value.startsWith('--rtss-owner-'))||process.argv.includes('--boot-output-owner-only'),'RTSS owner selectors require their explicit scope');
  if(process.argv.includes('--boot-output-owner-only')){
    const bridge:any=await import('@/bridge/yeman'),{captureBootPreferenceWrite,assertBootPreferenceOwner}=await import('@/bridge/bootModeGlobalPreferences');
    const output=process.env.YEMAN_RTSS_AWAIT_TEST_OUT;if(!output)throw Error('OWNED_TEST_OUTPUT_REQUIRED');mkdirSync(output,{recursive:true});
    const choose=(name:string)=>process.argv.find(value=>value.startsWith('--rtss-owner-'+name+'='))?.split('=').slice(1).join('=');
    const modes=['global','xbox','steam','xbox-steam'],kinds=['revision','hash','mode','result','observed','ack','unrelated','current'];
    const plans=[{name:'toggle-on',stages:['directory','prepare','running','exclusion','launch','identity']},{name:'toggle-off',stages:['stop']},{name:'online',stages:['directory','prepare','running','load','zoom-exists','zoom-read-1','zoom-write','reload','zoom-read-2']},{name:'online-off',stages:['directory','prepare','running','load']},{name:'saved',stages:['directory','prepare','running','layout-exists','layout-read','layout-write','layout-readback']},{name:'queued',stages:['queued-entry']},{name:'pre-entry',stages:['pre-entry']}];
    const selected={mode:choose('mode'),scenario:choose('scenario'),stage:choose('stage'),kind:choose('kind')};
    for(const [name,values]of Object.entries({mode:modes,scenario:plans.map(p=>p.name),stage:[...new Set(plans.flatMap(p=>p.stages))],kind:kinds}))assert(!selected[name as keyof typeof selected]||values.includes(selected[name as keyof typeof selected]!), 'Unknown RTSS owner '+name);
    const defaults=JSON.parse(readFileSync('PowerControl/settings-defaults-v1.json','utf8')),rows:any[]=[],ordinary:any[]=[];
    let settings:any,ownerReads=0,readCounts:Record<string,number>={};
    const reset=(mode:string,scenario:string)=>{bridge.setPowerControlDir('C:/TestYMCC/PowerControl');settings=structuredClone(defaults);settings.input.revision=7;settings.extensions={bootModes:{schema:1,revision:3,current:mode}};running=scenario!=='toggle-on'&&scenario!=='saved';if(scenario==='toggle-on')exclusionProfiles.clear();rtssInstalled=true;calls.length=0;ownerReads=0;readCounts={};rtssOwnerWireContext=undefined;text='[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n[OSD]\r\nZoomRatio=5\r\n';return captureBootPreferenceWrite({origin:'boot-mode',bootContext:{input:structuredClone(settings.input),extensions:structuredClone(settings.extensions)}});};
    const mutate=(kind:string)=>{if(kind==='revision')settings.input.revision++;if(kind==='hash')settings.input.diagnostics.inputLoggingEnabled=!settings.input.diagnostics.inputLoggingEnabled;if(kind==='mode')settings.extensions.bootModes.revision++;if(kind==='result')settings.extensions.bootModesStartupResult={schema:1,revision:99};if(kind==='observed')settings.input.startupObservedBoot='other-boot';if(kind==='ack')settings.input.hostAcknowledgedRevision=17;if(kind==='unrelated')settings.extensions.peer=true;};
    const label=(cmd:string,args:any)=>{if(cmd==='rtss.findRegisteredInstall')return 'directory';if(cmd==='rtss.prepareOverlay')return 'prepare';if(cmd==='rtss.loadOverlay')return 'load';if(cmd==='rtss.reloadProfiles')return 'reload';if(cmd==='rtss.start')return 'launch';if(cmd==='proc.identities')return 'identity';if(cmd==='rtss.prepareExclusions')return 'exclusion';if(cmd==='shell.run')return args.program==='cmd'?'stop':'directory';if(cmd==='proc.running')return 'running';if(cmd==='fs.exists')return args.path===cfg?'layout-exists':args.path===dir+'\\Profiles\\Global'?'zoom-exists':'directory';if(cmd==='fs.writeTextFileAtomic')return args.path===cfg?'layout-write':'zoom-write';if(cmd==='fs.readTextFile'){const n=readCounts[args.path]=(readCounts[args.path]??0)+1;return args.path===cfg?(n===1?'layout-read':'layout-readback'):'zoom-read-'+n;}return cmd;};
    const effects=(list:typeof calls)=>list.filter(c=>['rtss.prepareOverlay','rtss.loadOverlay','rtss.reloadProfiles','rtss.start','rtss.prepareExclusions','shell.hidden','fs.writeTextFileAtomic'].includes(c.cmd)||c.cmd==='shell.run'&&(c.args.program==='cmd'||c.args.program==='powershell.exe'&&c.args.args.includes('-File'))).map(c=>c.cmd);
    const run=(scenario:string,current?:any)=>{rtssOwnerWireContext=current?.bootContext;return scenario==='toggle-on'?bridge.toggleRtss(true,current):scenario==='toggle-off'?bridge.toggleRtss(false,current):bridge.setOverlayLayout(scenario==='online-off'?'off':'L',scenario==='online'?4:undefined,current);};
    const append=(row:any)=>writeFileSync(output+'/rtss-owner-observations.jsonl',JSON.stringify(row)+'\n',{flag:'a'});
    writeFileSync(output+'/rtss-owner-observations.jsonl','',{flag:'wx'});
    const wait=async(promise:Promise<any>,label:string)=>{let timer:ReturnType<typeof realSetTimeout>|undefined;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=realSetTimeout(()=>reject(Error('RTSS fixture boundary not reached '+label)),1200);})]);}finally{if(timer)clearTimeout(timer);}};
    try{
      for(const mode of modes)for(const plan of plans)for(const stage of plan.stages)for(const kind of kinds){
        if(Object.entries(selected).some(([key,value])=>value&&value!==({mode,scenario:plan.name,stage,kind} as any)[key]))continue;
        const options=reset(mode,plan.name),allowed=['ack','unrelated','current'].includes(kind);let changed=false,at=0,result:any,error='';
        const current=async()=>{ownerReads++;assertBootPreferenceOwner(settings,options);return true;};Object.defineProperty(current,'bootContext',{value:structuredClone(options.bootContext)});
        if(plan.name==='queued'){
          let enter:()=>void=()=>{},release:()=>void=()=>{};const entered=new Promise<void>(r=>enter=r),hold=new Promise<void>(r=>release=r);rtssOwnerReplyHook=async cmd=>{if(cmd==='rtss.prepareOverlay'){rtssOwnerReplyHook=null;enter();await hold;}};
          const first=bridge.ensureRtssOverlayInstalled();let second:Promise<any>|undefined;
          try{await wait(entered,'first preparation');second=run('online-off',current).then((value:any)=>({value}),(error:any)=>({error:String(error)}));await Promise.resolve();changed=true;at=calls.length;mutate(kind);release();await first;const settled=await second;result=settled.value;error=settled.error??'';}
          finally{release();await first.catch(()=>{});if(second)await second;}
        }else{
          rtssOwnerReplyHook=async(cmd,args)=>{const found=label(cmd,args);if(!changed&&found===stage){changed=true;at=calls.length;mutate(kind);}};
          if(plan.name==='pre-entry'){changed=true;at=0;mutate(kind);}
          try{result=await run(plan.name==='pre-entry'?'online':plan.name,current);}catch(e){error=String(e);}
        }
        rtssOwnerReplyHook=null;const row={mode,scenario:plan.name,stage,kind,allowed,changed,error,result,lateEffects:effects(calls.slice(at)),ownerReads};append(row);assert(changed,'RTSS owner boundary not reached '+JSON.stringify(row));
        if(allowed){assert(!error,JSON.stringify(row));if(!plan.name.startsWith('toggle'))assert.equal(result?.mode,plan.name==='saved'?'saved':'live',JSON.stringify(row));}
        else{assert.equal(row.lateEffects.length,0,'Expired RTSS request reached later command '+JSON.stringify(row));assert.match(error,/BOOT_PREFERENCE_REQUEST_EXPIRED|RTSS_OUTPUT_REQUEST_EXPIRED/,'Expired RTSS request returned success '+JSON.stringify(row));}
        rows.push(row);
      }
      assert(rows.length,'Empty RTSS owner selection');
      for(const plan of (process.argv.includes('--rtss-owner-defer-ordinary')?[]:plans.filter(p=>p.name!=='queued'&&p.name!=='pre-entry'))){reset('global',plan.name);await run(plan.name);assert.equal(ownerReads,0);ordinary.push({scenario:plan.name,ownerReads:0});}
      const result={status:'PASS',nativeWireChecks:rtssOwnerNativeWireChecks,actualRows:rows.length,expectedAllRows:modes.length*kinds.length*plans.reduce((n,p)=>n+p.stages.length,0),selected,plans,ordinary,scope:'Actual yeman/API/IPC and real BootPreference owner assertion; original in-memory WebView transport; no native, filesystem, process or RTSS operation. Already-dispatched native admission remains OPEN.'};writeFileSync(output+'/rtss-owner-result.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({status:result.status,actualRows:result.actualRows,ordinary:ordinary.length}));
    }finally{rtssOwnerReplyHook=null;}
    return;
  }
  if(process.argv.includes('--bridge-readiness-only')){
    const {toggleRtss,setOverlayLayout,setPowerControlDir}=await import('@/bridge/yeman');
    setPowerControlDir('C:\\TestYMCC\\PowerControl');rtssInstalled=true;running=false;
    const results:any[]=[];
    await toggleRtss(true);
    const launch=calls.find(c=>c.cmd==='rtss.start');
    const noLegacyLaunch=(entries:typeof calls)=>!entries.some(c=>c.cmd==='shell.hidden'||c.cmd==='shell.run'&&c.args.args.some((arg:string)=>arg.endsWith('RTSS-start.ps1')||arg.endsWith('RTSS-ReloadProfiles.ps1')));
    results.push({name:'native startup uses the exact resolved directory with no legacy fallback',ok:launch?.args.dir===dir&&noLegacyLaunch(calls)&&calls.slice(launch?calls.indexOf(launch)+1:0).filter(c=>c.cmd==='proc.identities').length===2,launch});
    const deniedAt=calls.length;running=false;startReply={ok:false,errorCode:'RTSS_OVERLAY_POWER_EXPIRED'};
    try {
      await assert.rejects(toggleRtss(true),/RTSS_OVERLAY_POWER_EXPIRED/);
      const denied=calls.slice(deniedAt);
      results.push({name:'native startup denial has no script fallback, reload or readiness wait',ok:noLegacyLaunch(denied)&&!denied.some(c=>c.cmd==='rtss.reloadProfiles'||c.cmd==='proc.identities')&&!running});
    } finally {startReply=null;running=true;}
    for(const [code,state] of [['RTSS_BRIDGE_UNAVAILABLE','enabled_not_loaded'],['RTSS_BRIDGE_INCOMPATIBLE','loaded_incompatible'],['RTSS_BRIDGE_ACCESS_DENIED','access_denied']]){
      const before=text,start=calls.length;failLoad=true;loadFailure={error:'bridge not ready',errorCode:code,bridgeState:state};let message='';
      try{await setOverlayLayout('L');}catch(error){message=String(error);}
      const relevant=calls.slice(start), loadIndex=relevant.findIndex(c=>c.cmd==='rtss.loadOverlay');
      const reloadIndices=relevant.flatMap((c,i)=>c.cmd==='rtss.reloadProfiles'?[i]:[]);
      results.push({name:code+' keeps original layout and sends no duplicate Load or restart',ok:text===before&&message.includes(code)&&relevant.filter(c=>c.cmd==='rtss.loadOverlay').length===1&&!relevant.some(c=>c.cmd==='rtss.start'||c.cmd==='shell.hidden'||c.cmd==='fs.writeTextFileAtomic')&&reloadIndices.length===(code==='RTSS_BRIDGE_UNAVAILABLE'?1:0)&&reloadIndices.every(i=>i<loadIndex),message});
    }
    failLoad=false;loadFailure=null;const start=calls.length;await setOverlayLayout('L');results.push({name:'later explicit selection recovers the same serial queue',ok:rtssIniValue(text,'Settings','Layout')==='YeManOBS-L-1.ovl'&&calls.slice(start).filter(c=>c.cmd==='rtss.loadOverlay').length===1});
    const ok=results.every(c=>c.ok);if(process.env.YMCC_RTSS_CONFIG_RESULT)writeFileSync(process.env.YMCC_RTSS_CONFIG_RESULT,JSON.stringify({ok,cases:results},null,2),{flag:'wx'});console.log(JSON.stringify({ok,cases:results}));assert(ok,'bridge startup routing regression');return;
  }
  if(process.argv.includes('--atomic-reload-cancellation-only')){
    const {setRtssLimit,setPowerControlDir}=await import('@/bridge/yeman');
    setPowerControlDir('C:/TestYMCC/PowerControl');rtssInstalled=true;
    const results:any[]=[];
    for(const kind of ['stable','cancel-after-atomic-commit-before-ack','cancel-before-queue']){
      text='[Framerate]\r\nLimit=75\r\n';completedReloads=0;calls.length=0;
      let admitted=kind!=='cancel-before-queue',released:()=>void=()=>{},reached:()=>void=()=>{};
      let observed:any,pending:Promise<void>|undefined;
      try{
        if(kind==='cancel-after-atomic-commit-before-ack'){
          const hold=new Promise<void>(resolve=>{released=resolve}),entered=new Promise<void>(resolve=>{reached=resolve});
          atomicReplyHook=async()=>{reached();await hold;};
          pending=setRtssLimit(30,()=>admitted);
          let boundaryTimer: ReturnType<typeof realSetTimeout> | undefined;
          try { await Promise.race([entered,pending.then(()=>{throw Error('ATOMIC_ACK_BOUNDARY_NOT_REACHED');}),new Promise((_,reject)=>{boundaryTimer=realSetTimeout(()=>reject(Error('ATOMIC_ACK_BOUNDARY_NOT_REACHED')),1200);})]); }
          finally { if(boundaryTimer!==undefined)clearTimeout(boundaryTimer); }
          assert(text.includes('Limit=30'),'atomic data committed before its held ACK');
          assert.equal(completedReloads,0,'reload cannot precede atomic ACK');
          admitted=false;released();await pending;
        }else await setRtssLimit(30,()=>admitted);
        observed={reloads:completedReloads,atomicWrites:calls.filter(call=>call.cmd==='fs.writeTextFileAtomic').length,text,commands:calls.map(call=>call.cmd)};
        if(kind==='stable'){assert.equal(completedReloads,1);assert.equal(observed.atomicWrites,1);assert(text.includes('Limit=30'));}
        else if(kind==='cancel-before-queue'){assert.equal(completedReloads,0);assert.equal(observed.atomicWrites,0);assert(text.includes('Limit=75'));}
        else {assert.equal(completedReloads,0,'revoked atomic ACK must not dispatch reload');assert.equal(observed.atomicWrites,1);assert(text.includes('Limit=30'),'accepted atomic data stays committed; no rollback');}
        results.push({kind,status:'PASS',observed});
      }catch(error:any){results.push({kind,status:'FAIL',observed,error:{name:error.name,message:error.message,code:error.code,stack:error.stack}});}
      finally{released();if(pending)await pending.catch(()=>{});atomicReplyHook=null;}
    }
    const result={suite:'rtss_overlay_selftest',option:'--atomic-reload-cancellation-only',selected:results.length,passed:results.filter(row=>row.status==='PASS').length,failed:results.filter(row=>row.status==='FAIL').length,cases:results,sourceBindings:['src/bridge/yeman.ts','src/bridge/api.ts','src/bridge/ipc.ts','src/bridge/rtssOverlay.ts'].map(file=>({file,sha256:createHash('sha256').update(readFileSync(file)).digest('hex')})),identityClosureComplete:false,actualYemanApiIpc:true,nativeBoundary:'original in-memory WebView IPC transport; no native shell or RTSS',fullOriginalSuiteExecuted:false};
    const output=process.env.YEMAN_RTSS_AWAIT_TEST_OUT;if(!output)throw Error('OWNED_TEST_OUTPUT_REQUIRED');mkdirSync(output,{recursive:true});writeFileSync(output+'/rtss-results.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({suite:result.suite,option:result.option,passed:result.passed,failed:result.failed}));if(result.failed)process.exitCode=1;return;
  }

  if(process.argv.includes('--power-write-preparation-only')){
    const {setRtssLimit,setPowerControlDir}=await import('@/bridge/yeman');
    const {createSharedPowerLifecycleSource,isSharedPowerLifecycleAdmitted}=await import('@/bridge/powerLifecycleState');
    setPowerControlDir('C:/TestYMCC/PowerControl');rtssInstalled=true;
    const results:any[]=[];
    const bounded=async<T>(promise:Promise<T>,message:string,ms=250)=>{
      let timer:ReturnType<typeof realSetTimeout>|undefined;
      try{return await Promise.race([promise,new Promise<never>((_,reject)=>{timer=realSetTimeout(()=>reject(Error(message)),ms);})]);}
      finally{if(timer!==undefined)clearTimeout(timer);}
    };
    for(const kind of ['suspend-during-global-read','coalesced-ready-during-global-read','suspend-after-atomic-submit','suspend-after-reload-completes','resume-reloads-committed-limit','resume-rewrites-changed-limit']){
      const resumeReload=kind.startsWith('resume-');
      const atomic=kind==='suspend-after-atomic-submit'||resumeReload;
      calls.length=0;text='[Framerate]\r\nLimit=75\r\n';completedReloads=0;
      const seen=new Map<string,(data:any)=>void>();
      let snapshot={known:true,phase:'ready',generation:8,inputReady:true,hardwareWritesAllowed:true,publicationRevision:1,observedNotificationSequence:20,suspendSerial:3,notificationPending:false};
      const publicPower=createSharedPowerLifecycleSource({read:async()=>snapshot,listen(name,listener){seen.set(name,listener);return()=>seen.delete(name);}});
      const publish=(next:Partial<typeof snapshot>)=>{snapshot={...snapshot,...next};seen.get('power.lifecycleChanged')?.(snapshot);};
      let notify!:()=>void,retire!:()=>void,reached!:()=>void,release!:()=>void;
      const known=new Promise<void>(resolve=>{notify=resolve;}),retired=new Promise<undefined>(resolve=>{retire=()=>resolve(undefined);});
      const entered=new Promise<void>(resolve=>{reached=resolve;}),hold=new Promise<void>(resolve=>{release=resolve;});
      let oldCurrent=true,old:Promise<boolean>|undefined,successor:Promise<boolean>|undefined;
      const dispose=publicPower.onSharedPowerLifecycle(power=>{
        if(isSharedPowerLifecycleAdmitted(power))notify();
        if(power.known&&(!isSharedPowerLifecycleAdmitted(power)||power.suspendSerial!==3||power.observedNotificationSequence!==20)){oldCurrent=false;retire();}
      },{observeSuspendSerial:true,observeNotificationSequence:true});
      const writes=()=>calls.filter(call=>call.cmd==='fs.writeTextFileAtomic').map(call=>String(call.args.content).match(/^Limit=(\d+)$/m)?.[1]);
      try{
        await bounded(known,'Initial public Ready missing');
        if(atomic)atomicReplyHook=async()=>{reached();await hold;};
        else rtssOwnerReplyHook=async(cmd,args)=>{if(kind==='suspend-after-reload-completes' ? cmd==='rtss.reloadProfiles' : cmd==='fs.readTextFile'&&args.path===dir+'\\Profiles\\Global'){rtssOwnerReplyHook=null;reached();await hold;}};
        old=setRtssLimit(30,()=>oldCurrent,retired);
        await bounded(Promise.race([entered,old!.then(()=>{throw Error('Expected held IPC stage');})]),'Expected held IPC stage');
        if(kind!=='coalesced-ready-during-global-read')publish({phase:'suspended',hardwareWritesAllowed:false,publicationRevision:2,observedNotificationSequence:21,suspendSerial:4,notificationPending:true});
        publish({phase:'ready',hardwareWritesAllowed:true,publicationRevision:3,observedNotificationSequence:22,suspendSerial:4,notificationPending:false});
        assert.equal(oldCurrent,false,'Shared power did not retire the old request');
        publish({phase:'suspending',hardwareWritesAllowed:false,publicationRevision:1,observedNotificationSequence:20,suspendSerial:3,notificationPending:true});
        const current=()=>isSharedPowerLifecycleAdmitted(publicPower.getSharedPowerLifecycle())&&publicPower.getSharedPowerLifecycle()?.suspendSerial===4;
        assert(current(),'Late older notification undid current Ready');
        const nextLimit=resumeReload?30:45;
        successor=setRtssLimit(nextLimit,current,undefined,undefined,resumeReload);
        if(atomic||kind==='suspend-after-reload-completes'){
          const oldReloaded=kind==='suspend-after-reload-completes';
          let settled=false;void successor.then(()=>{settled=true;});
          await new Promise(resolve=>setImmediate(resolve));
          assert.equal(settled,false,'Successor bypassed a submitted operation');assert.deepEqual(writes(),['30']);assert.equal(completedReloads,Number(oldReloaded));
          if(kind==='resume-rewrites-changed-limit')text='[Framerate]\r\nLimit=60\r\n';
          release();await bounded(Promise.all([old,successor]),'Successor did not resume after atomic settlement');
          assert.equal(await old,oldReloaded,'Only a successful reload reply clears the old reload debt');
        }else{
          await bounded(Promise.all([old,successor]),'Current Ready was blocked behind a revoked configuration read');
          assert.deepEqual(writes(),['45'],'Current owner must write before the old read returns');
          release();await new Promise(resolve=>setImmediate(resolve));
        }
        const expectedWrites=kind==='resume-reloads-committed-limit'?['30']:
          atomic||kind==='suspend-after-reload-completes'?['30',String(nextLimit)]:['45'];
        assert.deepEqual(writes(),expectedWrites,'a matching committed limit must only reload; fresh mismatches still need a write');
        assert.equal(completedReloads,kind==='suspend-after-reload-completes'?2:1);assert(text.includes(`Limit=${nextLimit}`));assert.equal(await successor,true);
        results.push({kind,status:'PASS',writes:writes(),reloads:completedReloads});
      }catch(error:any){results.push({kind,status:'FAIL',writes:writes(),reloads:completedReloads,error:error.message});}
      finally{release();await Promise.allSettled([old,successor]);rtssOwnerReplyHook=atomicReplyHook=null;dispose();assert.equal(publicPower.getSharedPowerLifecycleDiagnostics().subscriberCount,0);}
    }
    for(const boundary of ['atomic-write','reload']){
      const kind=`native-revokes-dispatched-${boundary}-before-renderer-notification`;
      const beforeCommit=boundary==='atomic-write';
      const command=beforeCommit?'fs.writeTextFileAtomic':'rtss.reloadProfiles';
      calls.length=0;text='[Framerate]\r\nLimit=75\r\n';completedReloads=0;
      const generation=sharedPower.generation+1, serial=sharedPower.suspendSerial+1, seq=sharedPower.observedNotificationSequence+1;
      const oldScope=[generation,serial,seq] as const, nextScope=[generation,serial+1,seq+2] as const;
      const publishNativeProof=(scope:readonly[number,number,number])=>{
        sharedPower={...sharedPower,generation:scope[0],suspendSerial:scope[1],observedNotificationSequence:scope[2],publicationRevision:sharedPower.publicationRevision+1};
        handler?.({data:{event:'power.lifecycleChanged',data:sharedPower}});
        return sharedPower.publicationRevision;
      };
      const oldRevision=publishNativeProof(oldScope);
      let workerScope=oldScope.join(':'), oldCurrent=true;
      let entered!:()=>void, release!:()=>void;
      const atWorker=new Promise<void>(resolve=>{entered=resolve;});
      const hold=new Promise<void>(resolve=>{release=resolve;});
      const admit=async (args:any)=>{entered();await hold;return args.powerScope?.join(':')===workerScope;};
      if(beforeCommit)rtssAtomicAdmission=admit;
      else rtssReloadAdmission=admit;
      const old=setRtssLimit(30,()=>oldCurrent,undefined,oldScope,false,oldRevision);
      const settled=old.then(()=>null,(error:Error)=>error.message);
      let currentResult: Promise<string|null>|undefined;
      try {
        await bounded(atWorker,'Request never reached the worker');
        assert(text.includes(beforeCommit?'Limit=75':'Limit=30'),'Expected disk state before worker release');
        workerScope=nextScope.join(':');
        const successor=setRtssLimit(30,()=>true,undefined,nextScope,false,publishNativeProof(nextScope));
        currentResult=successor.then(()=>null,(error:Error)=>error.message);
        await new Promise(resolve=>setImmediate(resolve));
        assert.equal(calls.filter(call=>call.cmd===command).length,1,'Still waiting for the old request outcome');
        release();
        assert.equal(await bounded(settled,'No old worker receipt'),'power policy write scope expired');
        oldCurrent=false;
        assert.equal(await bounded(currentResult,'Next scope did not resume the queue'),null);
        const writeWire=calls.filter(call=>call.cmd==='fs.writeTextFileAtomic').map(call=>call.args.powerScope);
        const reloadWire=calls.filter(call=>call.cmd==='rtss.reloadProfiles').map(call=>call.args.powerScope);
        assert.deepEqual(writeWire,[oldScope,nextScope]);
        assert.deepEqual(reloadWire,beforeCommit?[nextScope]:[oldScope,nextScope]);
        assert.equal(completedReloads,1);
        results.push({kind,status:'PASS',writeWire,reloadWire,reloads:completedReloads});
      } catch(error:any) {results.push({kind,status:'FAIL',error:error.message});}
      finally{release();await Promise.allSettled([settled,currentResult]);rtssReloadAdmission=rtssAtomicAdmission=null;}
    }
    const output=process.env.YEMAN_RTSS_AWAIT_TEST_OUT;if(!output)throw Error('OWNED_TEST_OUTPUT_REQUIRED');mkdirSync(output,{recursive:true});
    const result={actualYemanApiIpcAndSharedPower:true,scope:'Memory-only Windows IPC and filesystem; no native RTSS or hardware',cases:results,failed:results.filter(row=>row.status==='FAIL').length,sourceBindings:['src/bridge/yeman.ts','src/bridge/api.ts','src/bridge/ipc.ts','src/bridge/powerLifecycleState.ts','tools/rtss_overlay_selftest.ts'].map(file=>({file,sha256:createHash('sha256').update(readFileSync(file)).digest('hex')}))};
    writeFileSync(output+'/rtss-results.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result.cases));if(result.failed)process.exitCode=1;return;
  }

  const {setOverlayLayout, readOverlayLayout, readRtssZoom, setRtssZoom, setPowerControlDir, ensureRtssOverlayInstalled, monitorOn} = await import('@/bridge/yeman');
  setPowerControlDir('C:\\TestYMCC\\PowerControl');
  assert.equal(await ensureRtssOverlayInstalled(), false, 'optional RTSS absence must not fail YMCC startup');
  assert(!calls.some(c => c.cmd === 'rtss.prepareOverlay'), 'no filesystem provisioning when RTSS is not installed');
  assert.equal(await readOverlayLayout(),'');
  assert.equal(await readRtssZoom(),5);
  assert.equal(await monitorOn(),false);
  rtssInstalled = true;
  failPrepare = true;
  await assert.rejects(ensureRtssOverlayInstalled(), /prepare-failed/, 'real installation failures remain observable');
  failPrepare = false;
  const beforeStartup = text;
  assert.equal(await ensureRtssOverlayInstalled(), true, 'startup provisions bridge independently of monitoring toggle');
  assert.equal(text, beforeStartup, 'startup installation preserves selected Layout');
  const startupPrepare = calls.find(c => c.cmd === 'rtss.prepareOverlay');
  assert.deepEqual(startupPrepare?.args, {dir, powerControlDir: 'C:\\TestYMCC\\PowerControl',powerScope:[1,0,0],powerPublicationRevision:1});
  assert(!calls.some(c => c.cmd === 'rtss.loadOverlay' || c.cmd === 'proc.running' || c.cmd === 'fs.writeTextFileAtomic'), 'startup installation never loads a layout or starts RTSS');
  running = false;
  assert.equal(await ensureRtssOverlayInstalled(), true, 'provisioning works while RTSS is stopped');
  running = true;
  await Promise.all([ensureRtssOverlayInstalled(), ensureRtssOverlayInstalled()]);
  const original = '[Settings]\nLayout=old\n; keep\n[Other]\nLayout=external\n';
  assert.equal(rtssIniValue(original, 'SETTINGS', 'layout'), 'old');
  const edited = setRtssIniValue(original, 'Settings', 'Layout', 'new');
  assert.equal(rtssIniValue(edited, 'Settings', 'Layout'), 'new');
  assert.equal(rtssIniValue(edited, 'Other', 'Layout'), 'external');
  assert(edited.includes('; keep'));
  assert.equal(rtssIniValue(setRtssIniValue('[Other]\nLayout=other', 'Settings', 'Layout', 'new'), 'Settings', 'Layout'), 'new');
  assert.equal((setRtssIniValue('[Settings]\nLayout=one\nLayout=two', 'Settings', 'Layout', 'new').match(/Layout=new/g) ?? []).length, 1);

  assert.deepEqual(await setOverlayLayout('L'), {mode: 'live'});
  assert.equal(await readOverlayLayout(), 'YeManOBS-L-1.ovl');
  assert.equal(calls.filter(c => c.cmd === 'fs.writeTextFileAtomic').length, 0);
  const configReads = calls.filter(c => c.cmd === 'fs.readTextFile' && c.args.path === cfg);
  assert(configReads.length > 0 && configReads.every(c => c.args.textEncoding === 'windows-config'), 'RTSS layout read opts into explicit bounded Windows text decode');
  const beforeZoom = text;
  text = '[OSD]\r\nZoomRatio=2\r\n';
  assert.equal(await readRtssZoom(), 2, 'decoded RTSS zoom still uses actual configured value');
  assert.equal(calls.filter(c => c.cmd === 'fs.readTextFile').at(-1)?.args.textEncoding, 'windows-config', 'RTSS zoom read opts into same decoder');
  text = beforeZoom;
  const snapshot = text;
  failLoad = true;
  await assert.rejects(setOverlayLayout('J'), /load-unconfirmed/);
  assert.equal(text, snapshot, 'failed live request must not persist selected Layout');
  failLoad = false;
  await Promise.all(['W', 'J', 'off', 'L'].map(layout => setOverlayLayout(layout as any)));
  assert.equal(maxActive, 1, 'rapid clicks must never overlap official Load queues');
  await Promise.all([ensureRtssOverlayInstalled(), setOverlayLayout('L')]);
  assert.equal(maxActive, 1, 'startup repair and user switch use the same serial queue');
  assert.deepEqual(calls.filter(c => c.cmd === 'rtss.loadOverlay').slice(-5, -1).map(c => c.args.layout),
    ['YeManOBS-W-1.ovl', 'YeManOBS-JJ-1.ovl', 'Empty.ovl', 'YeManOBS-L-1.ovl']);
  failPrepare = true;
  await assert.rejects(setOverlayLayout('W'), /prepare-failed/);
  failPrepare = false;
  assert.deepEqual(await setOverlayLayout('W'), {mode: 'live'}, 'rejected queue must recover');
  compatibleLoadedBridge = true;
  assert.deepEqual(await setOverlayLayout('L'), {mode: 'live'}, 'deferred DLL maintenance does not block compatible live bridge');
  compatibleLoadedBridge = false;
  failPrepare = true;
  await assert.rejects(setOverlayLayout('W'), /Win32 5.*YMCCOverlayBridge\.dll/, 'installation failures display real code and file path');
  failPrepare = false;
  let snapshotBeforeTimeout = text;
  dropPrepareReply = true;
  await assert.rejects(setOverlayLayout('W'), /timed out|timeout/i, 'unanswered preparation has bounded IPC timeout');
  dropPrepareReply = false;
  assert.equal(text, snapshotBeforeTimeout, 'preparation timeout does not change selection');
  assert.deepEqual(await setOverlayLayout('W'), {mode: 'live'}, 'switch queue recovers after preparation timeout');
  snapshotBeforeTimeout = text;
  dropLoadReply = true;
  await assert.rejects(setOverlayLayout('J'), /timed out|timeout/i, 'unanswered live load has bounded IPC timeout');
  dropLoadReply = false;
  assert.equal(text, snapshotBeforeTimeout, 'load timeout does not optimistically persist selection');
  assert.deepEqual(await setOverlayLayout('L'), {mode: 'live'}, 'switch queue recovers after live-load timeout');

  running = false;
  const loads = calls.filter(c => c.cmd === 'rtss.loadOverlay').length;
  shared=baseShared;
  const coldStart=calls.length;
  assert.deepEqual(await setOverlayLayout('off'), {mode: 'saved'});
  assert.equal(readRtssSharedFlags(shared),0x80000004);
  assert.equal(rtssIniValue(shared,'Other','Flags'),'FFFFFFFF');
  assert(!calls.slice(coldStart).some(c=>c.cmd==='rtss.setOsdVisible'||c.cmd==='rtss.reloadProfiles'));
  assert.equal(calls.filter(c => c.cmd === 'rtss.loadOverlay').length, loads);
  assert.equal(rtssIniValue(text, 'Settings', 'Layout'), 'Empty.ovl');
  assert.equal(rtssIniValue(text, 'OSD', 'EnableOSD'), '0');
  assert.equal(rtssIniValue(text, 'Other', 'Layout'), 'untouched.ovl');
  assert(calls.some(c => c.cmd === 'fs.writeTextFileAtomic' && c.args.path === cfg));
  assert(!calls.some(c => /triggerOverlayHotkey|shell.hidden|shell.execute/.test(c.cmd)), 'never restart/inject keys');
  const operationCases: Array<{name:string;ok:boolean;error?:string}> = [];
  const operationCase=async(name:string,run:()=>Promise<void>)=>{try{await run();operationCases.push({name,ok:true});}catch(error){operationCases.push({name,ok:false,error:String(error)});}finally{prepareFailure=null;loadFailure=null;failPrepare=false;failLoad=false;requireWindowsConfigRead=false;rejectWrite=false;staleWrite=false;configDisappears=false;ignoreWrite=false;failReload=false;reloadWritesBack=false;omitZoomOnReload=false;blockReload=null;}};
  await operationCase('RTSS output closes real OSD before template cleanup and reopens only after target ACK',async()=>{
    running=true;text='[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n[OSD]\r\nEnableOSD=1\r\nZoomRatio=5\r\n[Framerate]\r\nLimit=120\r\n[Hooking]\r\nEnableHooking=1\r\n';
    shared=baseShared;
    const start=calls.length;
    await setOverlayLayout('off');
    const close=calls.slice(start).map(c=>c.cmd);
    assert(close.indexOf('fs.writeTextFileAtomic')>=0);
    assert(close.indexOf('rtss.reloadProfiles')>close.indexOf('fs.writeTextFileAtomic'));
    assert(close.indexOf('rtss.loadOverlay')>close.indexOf('rtss.reloadProfiles'));
    assert(close.indexOf('rtss.setOsdVisible')>close.indexOf('rtss.reloadProfiles'));
    assert(close.indexOf('rtss.loadOverlay')>close.indexOf('rtss.setOsdVisible'));
    assert.equal(readRtssSharedFlags(shared),0x80000004);
    assert(!calls.slice(start).some(c=>c.cmd==='fs.writeTextFileAtomic'&&c.args.path===sharedConfig));
    assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'0');
    assert.equal(rtssIniValue(text,'OSD','ZoomRatio'),'5');
    assert.equal(await monitorOn(),false);
    const next=calls.length;
    await setOverlayLayout('J',4);
    const open=calls.slice(next);
    assert.deepEqual(open.filter(c=>c.cmd==='rtss.loadOverlay').map(c=>c.args.layout),['YeManOBS-JJ-1.ovl']);
    assert(open.findIndex(c=>c.cmd==='fs.writeTextFileAtomic')>open.findIndex(c=>c.cmd==='rtss.loadOverlay'));
    assert.equal(open.filter(c=>c.cmd==='rtss.reloadProfiles').length,2, 'offline save does not confirm exclusions for the running host');
    assert(open.findIndex(c=>c.cmd==='rtss.setOsdVisible')>open.findIndex(c=>c.cmd==='rtss.reloadProfiles'));
    assert.equal(readRtssSharedFlags(shared),0x80000005);
    assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'1');
    assert.equal(rtssIniValue(text,'OSD','ZoomRatio'),'4');
    assert.equal(rtssIniValue(text,'Framerate','Limit'),'120');
    assert.equal(rtssIniValue(text,'Hooking','EnableHooking'),'1');
    assert.equal(await monitorOn(),true);
  });
  await operationCase('both OSD gates admit visibility; load failure never opens either gate',async()=>{
    running=true;text='[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n[OSD]\r\nEnableOSD=0\r\n';shared=baseShared;
    assert.equal(await monitorOn(),false);
    text='[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n[OSD]\r\n';
    assert.equal(await monitorOn('YeManOBS-W-1.ovl'),false);
    text=setRtssIniValue(text,'OSD','EnableOSD','1');shared=setRtssIniValue(shared,'Shared','Flags','80000004');
    assert.equal(await monitorOn(),false);
    text=setRtssIniValue(text,'OSD','EnableOSD','0');failLoad=true;
    const start=calls.length;
    await assert.rejects(setOverlayLayout('J'),/load-unconfirmed/);
    assert(!calls.slice(start).some(c=>c.cmd==='rtss.setOsdVisible'||c.cmd==='rtss.reloadProfiles'));
    assert.equal(readRtssSharedFlags(shared),0x80000004);
  });
  await operationCase('RTSS readback distinguishes explicit OFF from incomplete OSD gates',async()=>{
    const layout='YeManOBS-W-1.ovl';
    const profile=`[Settings]\r\nLayout=${layout}\r\n[OSD]\r\n`;
    shared=baseShared;
    for(const global of ['', 'EnableOSD=invalid', 'EnableOSD=0', 'EnableOSD=1']){
      text=profile+global;
      assert.equal(await monitorOn(layout,true),global==='EnableOSD=1'?true:global==='EnableOSD=0'?false:null);
    }
    for(const config of ['', '[Shared]\r\nFlags=invalid', '[Shared]\r\nFlags=80000004']){
      shared=config;
      assert.equal(await monitorOn(layout,true),config.endsWith('80000004')?false:null);
    }
    sharedConfigMissing=true;
    try { assert.equal(await monitorOn(layout,true),null); assert.equal(await monitorOn(layout),false); }
    finally { sharedConfigMissing=false; }
    assert.equal(await monitorOn('Empty.ovl',true),false);
  });
  await operationCase('visibility failure or missing Config readback cannot count as live OFF success',async()=>{
    running=true;text='[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n[OSD]\r\nEnableOSD=1\r\n';shared=baseShared;
    try {
      failVisibility=true;
      await assert.rejects(setOverlayLayout('off'),/visibility-unconfirmed/);
      assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'0');
      failVisibility=false;skipVisibilityPersistence=true;
      await assert.rejects(setOverlayLayout('off'),/显示开关保存读回未确认/);
    } finally { failVisibility=false;skipVisibilityPersistence=false; }
  });
  await operationCase('Global reload failure does not prevent live visibility OFF',async()=>{
    running=true;text='[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n[OSD]\r\nEnableOSD=1\r\n';shared=baseShared;failReload=true;
    await assert.rejects(setOverlayLayout('off'),/reload-unconfirmed/);
    assert.equal(readRtssSharedFlags(shared),0x80000004);
  });
  await operationCase('retired intent after profile ACK cannot enable the shared visibility bit',async()=>{
    running=true;text='[Settings]\r\nLayout=Empty.ovl\r\n[OSD]\r\nEnableOSD=0\r\n';shared=setRtssIniValue(baseShared,'Shared','Flags','80000004');
    let current=true;
    rtssOwnerReplyHook=async cmd=>{if(cmd==='rtss.reloadProfiles')current=false;};
    const start=calls.length;
    try { await assert.rejects(setOverlayLayout('L',undefined,async()=>current),/RTSS_OUTPUT_REQUEST_EXPIRED/); }
    finally { rtssOwnerReplyHook=null; }
    assert(!calls.slice(start).some(c=>c.cmd==='rtss.setOsdVisible'));
    assert.equal(readRtssSharedFlags(shared),0x80000004);
  });
  await operationCase('OSD OFF takes effect even when the old template cannot be cleared',async()=>{
    running=true;text='[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n[OSD]\r\nEnableOSD=1\r\n';failPrepare=true;
    shared=baseShared;
    await assert.rejects(setOverlayLayout('off'),/prepare-failed/);
    assert.equal(readRtssSharedFlags(shared),0x80000004);
    assert.equal(rtssIniValue(text,'Settings','Layout'),'YeManOBS-W-1.ovl');
    assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'0');
    assert.equal(await monitorOn(),false);
  });
  await operationCase('native load failure preserves diagnostic code path and OS error without writing selection',async()=>{
    running=true;text='[Settings]\r\nLayout=Empty.ovl\r\n[OSD]\r\nEnableOSD=0\r\n';const before=text,start=calls.length;
    failLoad=true;loadFailure={error:'config preparation failed',errorCode:'RTSS_CONFIG_READ_FAILED',win32Error:32,path:cfg};
    let message='';try{await setOverlayLayout('W');assert.fail('expected load failure');}catch(error){message=String(error);}
    assert(message.includes('config preparation failed'));assert(message.includes('RTSS_CONFIG_READ_FAILED'));assert(message.includes('Win32 32'));assert(message.includes(cfg));assert.equal(text,before);assert.equal(calls.slice(start).filter(c=>c.cmd==='rtss.loadOverlay').length,1);assert(!calls.slice(start).some(c=>c.cmd==='fs.writeTextFileAtomic'||c.cmd==='rtss.reloadProfiles'));
    failLoad=false;loadFailure=null;assert.deepEqual(await setOverlayLayout('W'),{mode:'live'},'same serialized queue recovers after structured failure');
  });
  await operationCase('native post-ACK mismatch and bridge error keep distinct diagnostic details',async()=>{
    running=true;failLoad=true;loadFailure={error:'raw readback unconfirmed',errorCode:'RTSS_CONFIG_LAYOUT_MISMATCH',path:cfg};
    await assert.rejects(setOverlayLayout('L'),error=>String(error).includes('RTSS_CONFIG_LAYOUT_MISMATCH')&&String(error).includes(cfg));
    loadFailure={error:'bridge rejected',bridgeCode:11};await assert.rejects(setOverlayLayout('J'),error=>String(error).includes('bridge rejected')&&String(error).includes('11'));
  });
  await operationCase('native prepare failures retain protocol code and path before any load',async()=>{
    running=true;failPrepare=true;prepareFailure={error:'bridge preparation failed',errorCode:'RTSS_BRIDGE_UNRESPONSIVE',bridgeCode:10,win32Error:1460,path:cfg};const count=calls.filter(c=>c.cmd==='rtss.loadOverlay').length;
    await assert.rejects(setOverlayLayout('W'),error=>['RTSS_BRIDGE_UNRESPONSIVE','10','Win32 1460',cfg].every(part=>String(error).includes(part)));assert.equal(calls.filter(c=>c.cmd==='rtss.loadOverlay').length,count);
  });
  await operationCase('generic native failure remains readable without undefined metadata',async()=>{
    running=true;failLoad=true;loadFailure={error:'plain failure'};await assert.rejects(setOverlayLayout('W'),error=>String(error).includes('plain failure')&&!/undefined|NaN/.test(String(error)));
  });
  await operationCase('zoom edit decodes Windows config, preserves encoding intent and checks original content',async()=>{
    running=true;requireWindowsConfigRead=true;text='; 中文配置\r\n[OSD]\r\nZoomRatio=2\r\n[Other]\r\nKeep=原值\r\n';const original=text,start=calls.length;
    await setRtssZoom(4);assert.equal(await readRtssZoom(),4);
    const write=calls.slice(start).find(c=>c.cmd==='fs.writeTextFileAtomic');assert.equal(write?.args.textEncoding,'windows-config');assert.equal(write?.args.expectedContent,original);assert.equal(rtssIniValue(text,'Other','Keep'),'原值');
  });
  await operationCase('stopped RTSS zoom saves only the profile without a live reload or starting RTSS',async()=>{
    running=false;failReload=true;text='[OSD]\r\nEnableOSD=0\r\nZoomRatio=2\r\n[Framerate]\r\nLimit=120\r\n';
    const start=calls.length;await setRtssZoom(4);
    assert.equal(rtssIniValue(text,'OSD','ZoomRatio'),'4');
    assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'0');assert.equal(rtssIniValue(text,'Framerate','Limit'),'120');
    assert(!calls.slice(start).some(c=>['rtss.reloadProfiles','rtss.loadOverlay','rtss.setOsdVisible','shell.hidden','shell.run'].includes(c.cmd)));
  });
  await operationCase('stopped RTSS layout save uses same decoded and encoding-preserving write path',async()=>{
    running=false;requireWindowsConfigRead=true;text='; 中文模板\r\n[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n[Other]\r\nLayout=原值\r\n';const original=text,start=calls.length;
    assert.deepEqual(await setOverlayLayout('J'),{mode:'saved'});assert.equal(await readOverlayLayout(),'YeManOBS-JJ-1.ovl');const write=calls.slice(start).find(c=>c.cmd==='fs.writeTextFileAtomic');assert.equal(write?.args.textEncoding,'windows-config');assert.equal(write?.args.expectedContent,original);assert.equal(rtssIniValue(text,'Other','Layout'),'原值');
  });
  await operationCase('atomic zoom write failure does not reload profiles or report success',async()=>{
    running=true;text='[OSD]\r\nZoomRatio=2\r\n';const original=text,reloads=completedReloads;rejectWrite=true;await assert.rejects(setRtssZoom(6),/原子写入失败/);assert.equal(text,original);assert.equal(completedReloads,reloads);
  });
  await operationCase('changed or vanished source is rejected without stale overwrite or profile reload',async()=>{
    running=true;text='[OSD]\r\nZoomRatio=2\r\n';const original=text,reloads=completedReloads;staleWrite=true;await assert.rejects(setRtssZoom(6),/CONFIG_TEXT_CHANGED/);staleWrite=false;configDisappears=true;await assert.rejects(setRtssZoom(6),/CONFIG_TEXT_SOURCE_MISSING/);assert.equal(text,original);assert.equal(completedReloads,reloads);
  });
  await operationCase('saved layout cannot report success when the atomic writer did not persist the target',async()=>{
    running=false;text='[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n';ignoreWrite=true;await assert.rejects(setOverlayLayout('J'),/RTSS.*读回/);assert.equal(rtssIniValue(text,'Settings','Layout'),'YeManOBS-W-1.ovl');
  });
  await operationCase('zoom cannot report success when reloaded configuration disagrees with requested ratio',async()=>{
    running=true;text='[OSD]\r\nZoomRatio=2\r\n';reloadWritesBack=true;await assert.rejects(setRtssZoom(6),/RTSS.*读回/);assert.equal(await readRtssZoom(),2);
  });
  await operationCase('profile reload failure is explicit and next queued edit still recovers',async()=>{
    running=true;text='[OSD]\r\nZoomRatio=2\r\n';failReload=true;await assert.rejects(setRtssZoom(4),/reload-unconfirmed/);failReload=false;await setRtssZoom(5);assert.equal(await readRtssZoom(),5);
  });
  await operationCase('default 100 percent cannot masquerade as a persisted ratio after the OSD key disappeared',async()=>{
    running=true;text='[OSD]\r\nZoomRatio=2\r\n';omitZoomOnReload=true;await assert.rejects(setRtssZoom(5),/RTSS.*读回/);
  });
  await operationCase('indented OSD section edits its own key without adding duplicate sections',async()=>{
    running=true;text='; configuration\r\n  [OSD]  \r\n  ZoomRatio = 2\r\n[Other]\r\nZoomRatio=7\r\n';await setRtssZoom(4);assert.equal(rtssIniValue(text,'OSD','ZoomRatio'),'4');assert.equal((text.match(/\[OSD\]/g)??[]).length,1);assert.equal(rtssIniValue(text,'Other','ZoomRatio'),'7');assert.equal(await readRtssZoom(),4);
  });
  await operationCase('rapid layout and zoom edits share one serial queue and recover to final requested layout',async()=>{
    running=true;text='[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n[OSD]\r\nZoomRatio=2\r\n';let release:()=>void=()=>{};blockReload=new Promise<void>(resolve=>{release=resolve});const start=calls.length;
    const zoom=setRtssZoom(4);for(let i=0;i<100;i++)await Promise.resolve();const layout=setOverlayLayout('L');for(let i=0;i<100;i++)await Promise.resolve();const beforeRelease=calls.slice(start).filter(c=>c.cmd==='rtss.loadOverlay');assert.equal(beforeRelease.length,0,'later layout must wait for in-flight profile reload and readback');release();await Promise.all([zoom,layout]);assert.equal(configOperationMax,1);assert.deepEqual(calls.slice(start).filter(c=>c.cmd==='rtss.loadOverlay').map(c=>c.args.layout),['YeManOBS-L-1.ovl']);assert.equal(rtssIniValue(text,'Settings','Layout'),'YeManOBS-L-1.ovl');assert.equal(rtssIniValue(text,'OSD','ZoomRatio'),'4');
  });
  if(process.env.YMCC_RTSS_CONFIG_RESULT){const {writeFileSync}=await import('node:fs');writeFileSync(process.env.YMCC_RTSS_CONFIG_RESULT,JSON.stringify({ok:operationCases.every(c=>c.ok),cases:operationCases},null,2));}
  console.log(JSON.stringify({operationCases},null,2));
  assert(operationCases.every(c=>c.ok),'RTSS config operation regressions failed');

  const view = readFileSync('src/views/RtssView.vue', 'utf8');
  assert(/finally\s*\{\s*busy\.value = false;/.test(view), 'UI releases busy state after success, failure or timeout');
  assert(view.includes(':model-value="overlay"') && !view.includes('v-model="overlay"'), 'no optimistic template selection');
  assert(view.includes("enable ? overlay.value : 'off'"), 're-enable preserves selected template');
  assert(!readFileSync('native/main.cpp', 'utf8').includes('nativeRtssInvokeProfiles'), 'no hook SDK in YMCC');
  const app = readFileSync('src/App.vue', 'utf8');
  const startupCall = app.indexOf('void ensureRtssOverlayInstalled(startupTaskLifetime.signal).catch(');
  assert(startupCall > app.indexOf('setPowerControlDir(dir);'), 'startup repair runs only after native PowerControl path resolution');
  assert(startupCall > app.indexOf('if (isStandaloneEditor.value)'), 'standalone renderer does not provision plugins');
  assert(app.includes("cmd: 'rtss.startup-install'"), 'optional startup failures reach the debug log');
  const packageScript = readFileSync('tools/package-release.ps1', 'utf8');
  assert(packageScript.includes("$StagingYeManCC 'YMCCOverlayBridge.dll'"), 'release retains bridge beside YMCC.exe');
  assert(/\$requiredProgram[^\n]*'YMCCOverlayBridge\.dll'/.test(packageScript), 'missing release DLL fails the package gate');
  assert(readFileSync('tools/build-workspace.ps1', 'utf8').includes("$NativeBuild 'YMCCOverlayBridge.dll'"), 'native build requires bridge artifact');
  assert(readFileSync('tools/deploy-installed.ps1', 'utf8').includes("$InstallRoot 'YMCCOverlayBridge.dll'"), 'local deployment retains automatic-repair source');
  await verifyFrameLimitScriptPath();
  await verifyEnableFromAllOff();
  console.log('RTSS_OVERLAY_SELFTEST_OK (compatible bridge maintenance deferral, bounded timeout recovery, startup auto-install, missing RTSS, failure recovery, package retention, INI scope, live ACK, serial clicks, process isolation)');
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => { disposeShared();globalThis.setTimeout = realSetTimeout; });
