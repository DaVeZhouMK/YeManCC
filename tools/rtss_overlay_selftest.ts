import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { closeSync, openSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { readRtssSharedFlags, rtssIniValue, setRtssIniValue } from '@/bridge/rtssOverlay';

let dir = 'C:\\TestRTSS';
let cfg = `${dir}\\Plugins\\Client\\OverlayEditor.cfg`;
let sharedConfig = `${dir}\\Profiles\\Config`;
const baseShared = '[Plugins]\r\nOverlayEditor.dll=1\r\n[Shared]\r\nFlags=80000005\r\n[Other]\r\nFlags=FFFFFFFF\r\n';
let shared = baseShared, failVisibility = false, skipVisibilityPersistence = false;
let running = true;
let globalProfileMissing = false;
let globalAttributesFail = false;
let failGlobalRead: () => boolean | Promise<boolean> = () => false;
let rtssInstalled = false, sharedConfigMissing = false;
let sharedConfigAttributes: 'file' | 'error' | 'directory' = 'file';
let layoutAttributes: 'file' | 'error' | 'directory' | 'missing' = 'file';
let rtssDiscoveryUnavailable = false;
let failPrepare = false, failLoad = false;
let prepareFailure: Record<string, unknown> | null = null, loadFailure: Record<string, unknown> | null = null;
let dropPrepareReply = false, dropLoadReply = false;
let compatibleLoadedBridge = false;
let requireWindowsConfigRead = false, rejectWrite = false, staleWrite = false, configDisappears = false, ignoreWrite = false;
let failReload = false, reloadWritesBack = false;
let omitDispatchReceipt = false;
let reloadReceiptOverride: Record<string, boolean | string> | undefined;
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
const exclusionNames = ['NieRAutomata.exe.cfg','NieRAutomataCompat.exe.cfg','YeManCC.exe.cfg','msedgewebview2.exe.cfg'];
const exclusionFile = (name: string, directory = dir) => `${directory}\\Profiles\\${name}`;
const exclusionText = '[Hooking]\r\nEnableHooking=0\r\n';
let excludeReply: ((directory: string) => {ok:boolean;error?:string;exclusionVerifiedMask?:number;exclusionCommittedMask?:number}) | undefined;
let hostBirth = '100';
let hostImageOverride: string | undefined;
let addForeignRtss = () => false;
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
            result={ok:true,exclusionCommittedMask:committed,exclusionVerifiedMask:15}; break;
          }
          case 'rtss.start':
            if (startReply) { result = startReply; break; }
            running = true; result = {ok:true, pid:42, processCreated:hostBirth, launchDispatched:true}; break;
          case 'proc.identities': result = {known:true,processes:running && rtssInstalled ?
            [{ pid:42, name:'RTSS.exe', path:hostImageOverride ?? dir+'\\RTSS.exe', processCreated:hostBirth },
              ...(addForeignRtss() ? [{pid:43,name:'RTSS.exe',path:'D:\\Other RTSS\\RTSS.exe',processCreated:'105'}] : [])] : [],reason:'',error:0}; break;
          case 'fs.stat':
            if (message.args.path === sharedConfig && message.args.allowMissing) {
              if (sharedConfigAttributes === 'error') {
                handler!({data:{id:message.id,error:'fixture Config attributes unavailable'}});
                return;
              }
              result = sharedConfigMissing || !rtssInstalled ? null : {isFile:sharedConfigAttributes === 'file'};
              break;
            }
            if (message.args.path === cfg && message.args.allowMissing) {
              if (layoutAttributes === 'error') {
                handler!({data:{id:message.id,error:'fixture layout attributes unavailable'}});
                return;
              }
              result = layoutAttributes === 'missing' || configDisappears || !rtssInstalled ? null : {isFile:layoutAttributes === 'file'};
              break;
            }
            if (message.args.path === `${dir}${String.fromCharCode(92)}Profiles${String.fromCharCode(92)}Global`) {
              assert.equal(message.args.allowMissing, true);
              if (globalAttributesFail) {
                handler!({data:{id:message.id,error:'fixture Global attributes unavailable'}});
                return;
              }
              result = globalProfileMissing ? null : {isFile:true};
              break;
            }
            result = rtssInstalled && !rtssDiscoveryUnavailable && ['RTSS.exe','RTSSHooks64.dll'].some(name=>message.args.path===`${dir}\\${name}`)
              ? {isFile:true} : message.args.allowMissing ? null : {isFile:false};
            break;
          case 'env.get': result = null; break;
          case 'rtss.findRegisteredInstall': result = rtssDiscoveryUnavailable ? {known:false,directory:''} : {known:true,directory:rtssInstalled?dir:''}; break;
          case 'fs.exists':
            if (message.args.path === cfg && (layoutAttributes === 'error' || layoutAttributes === 'missing')) { result=false; break; }
            if (sharedConfigAttributes === 'error' && message.args.path === sharedConfig) { result=false; break; }
            if (globalAttributesFail && message.args.path === `${dir}${String.fromCharCode(92)}Profiles${String.fromCharCode(92)}Global`) { result=false; break; }
            if (globalProfileMissing && message.args.path === dir+'\\Profiles\\Global') { result=false; break; }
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
            if (message.args.path === dir+'\\Profiles\\Global') {
              const fault = failGlobalRead();
              if (typeof fault === 'boolean' ? fault : await fault) {
                handler!({data:{id:message.id,error:'fixture Global read failed'}});return;
              }
            }
            if (exclusionNames.some(name => message.args.path.endsWith('\\'+name))) {
              result = exclusionProfiles.get(message.args.path) ?? ''; break;
            }
            if (resetSettings !== undefined && message.args.path === resetSettingsPath) { result = resetSettings; break; }
            if (message.args.path === sharedConfig) { result = shared; break; }
            if (message.args.path === cfg && layoutAttributes !== 'file') { handler!({data:{id:message.id,error:'fixture layout unavailable'}});return; }
            if (message.args.path !== cfg && message.args.path !== dir+'\\Profiles\\Global') { handler!({data:{id:message.id,error:'unexpected RTSS config path'}});return; }
            if (requireWindowsConfigRead && message.args.textEncoding !== 'windows-config') { handler!({data:{id:message.id,error:'NATIVE_RESPONSE_SERIALIZATION_FAILED'}});return; }
            result = message.args.path === cfg && separateLayout !== undefined ? separateLayout : text; break;
          case 'fs.writeTextFileAtomic':
            if (message.args.path === cfg && (layoutAttributes === 'error' || layoutAttributes === 'directory')) {
              handler!({data:{id:message.id,error:'CONFIG_TEXT_SOURCE_UNREADABLE'}});return;
            }
            if (message.args.path === sharedConfig) {
              if (sharedConfigAttributes === 'error' || message.args.expectedContent !== (sharedConfigMissing ? null : shared)) {
                handler!({data:{id:message.id,error:sharedConfigAttributes === 'error' ? 'CONFIG_TEXT_SOURCE_UNREADABLE' : 'CONFIG_TEXT_CHANGED'}});
                return;
              }
              if (!rejectWrite && !ignoreWrite) { shared = message.args.content; sharedConfigMissing = false; }
              result = !rejectWrite; break;
            }
            if (message.args.path !== cfg && message.args.path !== dir+'\\Profiles\\Global') { handler!({data:{id:message.id,error:'unexpected RTSS config path'}});return; }
            if (staleWrite || configDisappears || (message.args.path === dir+'\\Profiles\\Global' && 'expectedContent' in message.args && message.args.expectedContent !== text)) { handler!({data:{id:message.id,error:configDisappears?'CONFIG_TEXT_SOURCE_MISSING':'CONFIG_TEXT_CHANGED'}});return; }
            if(rtssAtomicAdmission&&!await rtssAtomicAdmission(message.args)){
              handler!({data:{id:message.id,error:'power policy write scope expired'}});return;
            }
            if (!rejectWrite && !ignoreWrite) {
              if (message.args.path === cfg) layoutAttributes = 'file';
              text = message.args.content;
            }
            result = !rejectWrite; if(atomicReplyHook){const hook=atomicReplyHook;atomicReplyHook=null;await hook();} break;
          case 'rtss.reloadProfiles':
            if(rtssReloadAdmission&&!await rtssReloadAdmission(message.args)){
              handler!({data:{id:message.id,error:'power policy write scope expired'}});return;
            }
            completedReloads++;configOperationActive++;configOperationMax=Math.max(configOperationMax,configOperationActive);if(blockReload)await blockReload;configOperationActive--;if(omitZoomOnReload)text='[Other]\r\nZoomRatio=5\r\n';if(reloadWritesBack)text=setRtssIniValue(text,'OSD','ZoomRatio','2');result=reloadReceiptOverride??{ok:!failReload,...(!omitDispatchReceipt&&{profileDispatchCompleted:!failReload}),error:'reload-unconfirmed'};break;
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
  const {setPowerControlDir, setRtssLimit, reconcileRtssFrameLimit, setRtssZoom, readRtssLimit} = await import('@/bridge/yeman');
  const {fs: fileApi} = await import('@/bridge/api');
  const probePath = 'D:/Fixture/RTSS.exe', probeStart = calls.length;
  await fileApi.stat(probePath);
  await fileApi.stat(probePath, {allowMissing:true});
  assert.deepEqual(calls.slice(probeStart).map(c=>[c.cmd,c.args]), [
    ['fs.stat',{path:probePath}], ['fs.stat',{path:probePath,allowMissing:true}],
  ]);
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
    const coldApply = (fps = 102) => reconcileRtssFrameLimit(fps,()=>true,new Promise<undefined>(()=>{}),scope,sharedPower.publicationRevision,false);
    rtssInstalled=running=false;
    try {
      assert.equal(await coldApply(),'offline','a stable cold absence can settle offline');
      assert.deepEqual(effects(start),[],'cold absence does not write or reload');
      rtssOwnerReplyHook=async cmd=>{
        if(cmd==='rtss.findRegisteredInstall')rtssInstalled=running=true;
      };
      assert.equal(await coldApply(34),'confirmed','a verified late host can receive the existing cap');
      assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles'],'late discovery reloads the matching cap without writing Global');
    } finally {rtssOwnerReplyHook=null;rtssInstalled=running=true;}
    start=calls.length;
    const beforeReload = completedReloads;
    assert.equal(await setRtssLimit(102, undefined, undefined, scope, true, sharedPower.publicationRevision, true), true);
    const dispatched = effects(start);
    assert.deepEqual(dispatched.map(c => c.cmd), ['fs.writeTextFileAtomic','rtss.reloadProfiles']);
    const [write, reload] = dispatched;
    assert.equal(write.args.path, `${dir}\\Profiles\\Global`);
    assert.equal(write.args.expectedContent, initial);
    assert.equal(text, initial.replace('Limit=34','Limit=102'));
    assert.deepEqual(write.args.powerScope, scope);
    assert.deepEqual(reload.args, {dllPath:`${dir}\\RTSSHooks64.dll`, powerScope:scope, powerPublicationRevision:sharedPower.publicationRevision, refreshFrameLimitUi:true, requireFrameLimitUi:true, requestedFrameLimitFps:102});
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
    const reapply = () => setRtssLimit(102,undefined,undefined,scope,true,sharedPower.publicationRevision,true);
    start=calls.length;
    hostImageOverride='D:\\Other RTSS\\RTSS.exe';
    try {
      assert.equal(await reapply(),false,'same-name host in another installation is not the configured host');
      assert.deepEqual(effects(start),[]);
    } finally {hostImageOverride=undefined;}
    start=calls.length;
    const priorBirth=hostBirth;
    rtssOwnerReplyHook=async cmd=>{if(cmd==='rtss.reloadProfiles')hostBirth='101';};
    try {
      assert.equal(await reapply(),false,
        'a reply spanning PID reuse cannot acknowledge the replacement host');
    } finally {rtssOwnerReplyHook=null;hostBirth=priorBirth;}
    assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles'],'PID reuse must not repeat the old request');
    start=calls.length;
    rtssOwnerReplyHook=async cmd=>{if(cmd==='rtss.reloadProfiles')text=setRtssIniValue(text,'Framerate','Limit','65');};
    try {
      assert.equal(await reapply(),false,'a successful SDK reply cannot confirm an overwritten cap');
      assert.equal(rtssIniValue(text,'Framerate','Limit'),'65');
      assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles']);
    } finally {rtssOwnerReplyHook=null;}
    start=calls.length;
    assert.equal(await reapply(),true);
    assert.deepEqual(effects(start).map(c=>c.cmd),['fs.writeTextFileAtomic','rtss.reloadProfiles']);
    assert.equal(rtssIniValue(text,'Framerate','Limit'),'102');
    const reconcile = () => reconcileRtssFrameLimit(102,()=>true,new Promise<undefined>(()=>{}),scope,sharedPower.publicationRevision,false);
    start=calls.length;
    assert.equal(await reconcile(),'confirmed');
    assert.deepEqual(effects(start),[],'same-host receipt must avoid another write or dispatch');
    const stableProfile=text;
    {
      const previousBirth=hostBirth;
      let profileReads=0;
      start=calls.length;
      rtssOwnerReplyHook=async (cmd,args)=>{
        if(cmd==='fs.readTextFile' && args.path===`${dir}\\Profiles\\Global` &&
            ++profileReads===4) hostBirth='7891011';
      };
      try {
        const result=await reconcile();
        assert.equal(hostBirth,'7891011','fixture must replace the host during the last Global read');
        assert.equal(result,'unconfirmed','a late Global read cannot confirm a replaced host');
        assert.deepEqual(effects(start),[]);
        rtssOwnerReplyHook=null;
        start=calls.length;
        assert.equal(await reconcile(),'confirmed');
        assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles']);
      } finally {rtssOwnerReplyHook=null;hostBirth=previousBirth;}
      assert.equal(await reconcile(),'confirmed');
    }
    for(const afterReload of [false,true]) {
      let reloaded=false,queries=0;
      start=calls.length;
      rtssOwnerReplyHook=async cmd=>{
        if(cmd==='rtss.reloadProfiles') {reloaded=true;queries=0;}
        if(cmd==='proc.identities'&&reloaded===afterReload&&++queries===(afterReload?2:3))
          text=setRtssIniValue(text,'Framerate','Limit','65');
      };
      try {
        const result=afterReload?await reapply():await reconcile();
        assert.equal(rtssIniValue(text,'Framerate','Limit'),'65','fixture must change Global during the final host check');
        assert.equal(result,afterReload?false:'unconfirmed','last host reply must not hide a newer cap');
        assert.deepEqual(effects(start).map(c=>c.cmd),afterReload?['rtss.reloadProfiles']:[]);
      } finally {rtssOwnerReplyHook=null;text=stableProfile;}
      start=calls.length;
      assert.equal(await reconcile(),'confirmed');
      assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles'],'restoring Global does not restore the invalidated receipt');
    }
    for (const retireOnReply of [false,true]) {
      let current=true;
      const beforeReload=calls.length;
      failReload=true;
      rtssOwnerReplyHook=async cmd=>{if(cmd==='rtss.reloadProfiles'&&retireOnReply)current=false;};
      try {
        const attempt=reconcileRtssFrameLimit(102,()=>current,new Promise<undefined>(()=>{}),scope,sharedPower.publicationRevision,true);
        if(retireOnReply)assert.equal(await attempt,'unconfirmed');
        else await assert.rejects(attempt,/reload-unconfirmed/);
        assert.deepEqual(effects(beforeReload).map(c=>c.cmd),['rtss.reloadProfiles']);
      } finally {failReload=false;rtssOwnerReplyHook=null;}
      const retryStart=calls.length;
      assert.equal(await reconcile(),'confirmed','the next current request must recover from the failed dispatch');
      assert.deepEqual(effects(retryStart).map(c=>c.cmd),['rtss.reloadProfiles'],
        'a failed forced dispatch must invalidate the old receipt even if its caller retires');
      const reuseStart=calls.length;
      assert.equal(await reconcile(),'confirmed');
      assert.deepEqual(effects(reuseStart),[],'a fresh dispatch receipt may be reused');
    }
    for (const retireOnReply of [false,true]) {
      let current=true;
      const beforeWrite=calls.length, beforeText=text;
      rejectWrite=true;
      atomicReplyHook=async()=>{if(retireOnReply)current=false;};
      try {
        const attempt=reconcileRtssFrameLimit(103,()=>current,new Promise<undefined>(()=>{}),scope,sharedPower.publicationRevision,false);
        if(retireOnReply)assert.equal(await attempt,'unconfirmed');
        else await assert.rejects(attempt,/原子写入失败/);
        assert.equal(text,beforeText);
        assert.deepEqual(effects(beforeWrite).map(c=>c.cmd),['fs.writeTextFileAtomic']);
      } finally {rejectWrite=false;atomicReplyHook=null;}
    }
    start=calls.length;
    assert.equal(await reconcile(),'confirmed');
    assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles'],'a failed write must not leave a reusable receipt');
    const matchingCap=text;
    start=calls.length;
    rtssOwnerReplyHook=async(cmd,args)=>{
      if(cmd==='fs.readTextFile'&&args.path===`${dir}\\Profiles\\Global`) {
        rtssOwnerReplyHook=null;
        text=setRtssIniValue(text,'Framerate','Limit','65');
      }
    };
    try {
      await assert.rejects(reconcile(),/RTSS Global/);
      assert.equal(rtssIniValue(text,'Framerate','Limit'),'65');
      assert.deepEqual(effects(start),[],'observed drift must not write or reload');
    } finally {rtssOwnerReplyHook=null;}
    text=matchingCap;
    start=calls.length;
    assert.equal(await reconcile(),'confirmed');
    assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles'],
      'restored disk bytes alone cannot restore a receipt invalidated by observed drift');
    for (const apply of [reconcile, reapply]) {
      start=calls.length;
      rtssOwnerReplyHook=async cmd=>{
        if(cmd==='proc.identities') {
          rtssOwnerReplyHook=null;
          text=setRtssIniValue(text,'Framerate','Limit','65');
        }
      };
      try {
        assert.equal(await apply(),apply===reconcile?'unconfirmed':false,
          'a matching cap changed during host identification must not be confirmed');
        assert.equal(rtssIniValue(text,'Framerate','Limit'),'65');
        assert.deepEqual(effects(start),[],'disk drift during host identification must not write or reload');
      } finally {rtssOwnerReplyHook=null;}
      assert.equal(await reapply(),true,'the next explicit request may restore the requested cap');
    }
    const warmBirth=hostBirth;
    let profileReads=0;
    rtssOwnerReplyHook=async(cmd,args)=>{
      if(cmd==='fs.readTextFile'&&args.path===`${dir}\\Profiles\\Global`&&++profileReads===2)hostBirth='102';
    };
    start=calls.length;
    try {
      assert.equal(await reconcile(),'confirmed');
      assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles'],
        'replacement during matching disk read needs its own reload even with an unchanged cap');
    } finally {rtssOwnerReplyHook=null;hostBirth=warmBirth;}
    assert.equal(await reapply(),true);
    start=calls.length;
    assert.equal(await reconcile(),'confirmed');
    assert.deepEqual(effects(start),[],'the same running host initially has a reusable receipt');
    globalProfileMissing=true;
    try {
      await assert.rejects(reconcile(),/RTSS Global/);
      assert.deepEqual(effects(start),[],'a missing profile must not be created or reloaded');
    } finally {globalProfileMissing=false;}
    assert.equal(await reconcile(),'confirmed');
    assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles'],
      'restoring the missing profile on the same host requires a fresh dispatch');
    for (const failAt of [1,2,3,4]) {
      let reads=0;
      start=calls.length;
      failGlobalRead=()=>++reads===failAt;
      try {
        await assert.rejects(reconcile(),/fixture Global read failed/);
        assert.deepEqual(effects(start),[],'a failed read must not submit a write or reload');
      } finally {failGlobalRead=()=>false;}
      assert.equal(await reconcile(),'confirmed');
      assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles'],
        `recovery after failed Global read #${failAt} must not reuse the old receipt`);
    }
    let retire!: () => void, entered!: () => void, release!: () => void;
    for (const retireOnRead of [false,true]) {
      let active=true, dispatched=false;
      start=calls.length;
      rtssOwnerReplyHook=async cmd=>{if(cmd==='rtss.reloadProfiles')dispatched=true;};
      failGlobalRead=()=>{
        if(!dispatched)return false;
        if(retireOnRead)active=false;
        return true;
      };
      try {
        const attempt=reconcileRtssFrameLimit(102,()=>active,new Promise<undefined>(()=>{}),scope,sharedPower.publicationRevision,true);
        if(retireOnRead)assert.equal(await attempt,'unconfirmed');
        else await assert.rejects(attempt,/fixture Global read failed/);
        assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles']);
      } finally {rtssOwnerReplyHook=null;failGlobalRead=()=>false;}
    }
    start=calls.length;
    assert.equal(await reconcile(),'confirmed');
    assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles'],'a failed final read does not confirm a reload');
    let current=true;
    const retired=new Promise<undefined>(resolve=>{retire=()=>resolve(undefined);});
    const startedRead=new Promise<void>(resolve=>{entered=resolve;});
    const heldFailure=new Promise<boolean>(resolve=>{release=()=>resolve(true);});
    failGlobalRead=()=>{entered();return heldFailure;};
    const old=reconcileRtssFrameLimit(102,()=>current,retired,scope,sharedPower.publicationRevision,false);
    try {
      await Promise.race([startedRead,old.then(()=>assert.fail('expected a held Global read'))]);
      current=false;retire();
      assert.equal(await old,'unconfirmed');
      failGlobalRead=()=>false;
      assert.equal(await reapply(),true);
      release();
      await new Promise(resolve=>setImmediate(resolve));
      start=calls.length;
      assert.equal(await reconcile(),'confirmed');
      assert.deepEqual(effects(start),[],'late failure from a retired read must not invalidate a fresh receipt');
    } finally {current=false;retire();release();failGlobalRead=()=>false;}
    globalProfileMissing=true;
    start=calls.length;
    try {
      running=false;
      globalAttributesFail=true;
      try {
        await assert.rejects(readRtssLimit(),/RTSS Global.*待确认/);
        await assert.rejects(reconcile(),/RTSS Global.*待确认/);
        assert.deepEqual(effects(start),[]);
      } finally {globalAttributesFail=false;}
      assert.equal(await readRtssLimit(),-1,'confirmed missing Global remains an unknown cap');
      assert.equal(await reconcile(),'offline','a first-run install without Global must settle offline when no RTSS host exists');
      assert.deepEqual(effects(start),[]);
      await assert.rejects(reapply(),/RTSS Global/,'the direct writer still requires an existing profile');
      for (const startupCheck of [2,3]) {
        let missingChecks=0;
        rtssOwnerReplyHook=async(cmd,args)=>{
          if(cmd==='fs.stat'&&args.path===`${dir}\\Profiles\\Global`&&++missingChecks===startupCheck)running=true;
        };
        try {
          assert.equal(await reconcile(),'unconfirmed',`a host starting during missing-profile check ${startupCheck} must not settle offline`);
          assert.equal(missingChecks,startupCheck);
          assert.deepEqual(effects(start),[]);
        } finally {rtssOwnerReplyHook=null;running=false;}
      }
      rtssOwnerReplyHook=async cmd=>{if(cmd==='proc.identities')globalAttributesFail=true;};
      try {
        assert.equal(await reconcile(),'unconfirmed','a failed missing-profile recheck must not settle offline');
        assert.deepEqual(effects(start),[]);
      } finally {rtssOwnerReplyHook=null;globalAttributesFail=false;}
      for (const creationQuery of [1,2]) {
        start=calls.length;
        globalProfileMissing=true;
        let hostQueries=0;
        rtssOwnerReplyHook=async cmd=>{
          if(cmd==='proc.identities'&&++hostQueries===creationQuery) {
            globalProfileMissing=false;
            text=setRtssIniValue(text,'Framerate','Limit','65');
          }
        };
        try {
          assert.equal(await reconcile(),'unconfirmed',`a profile created during host query ${creationQuery} must not settle as missing`);
          assert.equal(rtssIniValue(text,'Framerate','Limit'),'65');
          assert.deepEqual(effects(start),[]);
        } finally {rtssOwnerReplyHook=null;}
        assert.equal(await reconcile(),'offline','the next request can save the new profile without a live host');
        assert.equal(rtssIniValue(text,'Framerate','Limit'),'102');
        assert.deepEqual(effects(start).map(c=>c.cmd),['fs.writeTextFileAtomic']);
      }
      start=calls.length;
      globalProfileMissing=true;
      running=true;
      await assert.rejects(reconcile(),/RTSS Global/,'a running RTSS with no profile is not offline');
      hostImageOverride='D:\\Other RTSS\\RTSS.exe';
      await assert.rejects(reconcile(),/RTSS Global/,'an unqualified host is not evidence of absence');
      assert.deepEqual(effects(start),[]);
    } finally {globalProfileMissing=false;running=true;hostImageOverride=undefined;}
    // A stored cap after an offline save is indistinguishable from a cold
    // disk match. Neither can serve as the new host's dispatch receipt.
    running=false;
    start=calls.length;
    try {
      assert.equal(await reconcile(),'offline');
      assert.deepEqual(effects(start),[]);
      running=true;
      omitDispatchReceipt=true;
      await assert.rejects(reconcile(),/reload-unconfirmed/);
      assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles']);
      omitDispatchReceipt=false;
      assert.equal(await reconcile(),'confirmed');
      assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles','rtss.reloadProfiles']);
      assert.equal(await reconcile(),'confirmed');
      assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles','rtss.reloadProfiles']);
      assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'0');
    } finally {running=true;omitDispatchReceipt=false;}
    running=false;
    start=calls.length;
    rtssOwnerReplyHook=async cmd=>{
      if(cmd==='proc.identities')text=setRtssIniValue(text,'Framerate','Limit','65');
    };
    try {
      assert.equal(await reconcile(),'unconfirmed','offline disk match can drift during the host query');
      assert.equal(rtssIniValue(text,'Framerate','Limit'),'65');
      assert.deepEqual(effects(start),[]);
      rtssOwnerReplyHook=null;
      assert.equal(await reconcile(),'offline','a fresh offline reconciliation can restore the saved cap');
      assert.equal(rtssIniValue(text,'Framerate','Limit'),'102');
      assert.deepEqual(effects(start).map(c=>c.cmd),['fs.writeTextFileAtomic']);
    } finally {rtssOwnerReplyHook=null;running=true;}
    for (const needsWrite of [false,true]) {
      const prior=text;
      const fps=needsWrite?87:102;
      running=false;
      start=calls.length;
      let hostQueries=0;
      rtssOwnerReplyHook=async cmd=>{
        if(cmd==='proc.identities'&&++hostQueries===(needsWrite?3:2))
          text=setRtssIniValue(text,'Framerate','Limit','65');
      };
      try {
        const result=await reconcileRtssFrameLimit(fps,()=>true,new Promise<undefined>(()=>{}),scope,sharedPower.publicationRevision,false);
        assert.equal(rtssIniValue(text,'Framerate','Limit'),'65','fixture must update Global during the final absent-host reply');
        assert.equal(result,'unconfirmed',`last absent-host reply must not hide disk drift (needsWrite=${needsWrite})`);
        assert.deepEqual(effects(start).map(c=>c.cmd),needsWrite?['fs.writeTextFileAtomic']:[]);
        rtssOwnerReplyHook=null;
        start=calls.length;
        assert.equal(await reconcileRtssFrameLimit(fps,()=>true,new Promise<undefined>(()=>{}),scope,sharedPower.publicationRevision,false),'offline');
        assert.equal(rtssIniValue(text,'Framerate','Limit'),String(fps));
        assert.deepEqual(effects(start).map(c=>c.cmd),['fs.writeTextFileAtomic']);
      } finally {rtssOwnerReplyHook=null;running=true;text=prior;}
    }
    for (const needsWrite of [false,true]) {
      const fps=needsWrite?89:102;
      const prior=text;
      const apply=()=>reconcileRtssFrameLimit(fps,()=>true,new Promise<undefined>(()=>{}),scope,sharedPower.publicationRevision,false);
      const lastRead=needsWrite?3:4;
      running=false;
      start=calls.length;
      let profileReads=0;
      rtssOwnerReplyHook=async(cmd,args)=>{
        if(cmd==='fs.readTextFile'&&args.path===`${dir}\\Profiles\\Global`&&++profileReads===lastRead)running=true;
      };
      try {
        const result=await apply();
        assert.equal(profileReads,lastRead,'fixture must reach the final disk read');
        assert.equal(result,'unconfirmed',`RTSS started during final disk read (needsWrite=${needsWrite})`);
        assert.equal(rtssIniValue(text,'Framerate','Limit'),String(fps));
        assert.deepEqual(effects(start).map(c=>c.cmd),needsWrite?['fs.writeTextFileAtomic']:[]);
        rtssOwnerReplyHook=null;
        start=calls.length;
        assert.equal(await apply(),'confirmed');
        assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles']);
      } finally {rtssOwnerReplyHook=null;running=true;text=prior;}
    }
    for (const [fps, arrival, expected] of [
      [83, 'absent', 'offline'], [84, 'same-install', 'unconfirmed'], [85, 'other-install', 'unconfirmed'],
      [86, 'disk-drift', 'unconfirmed'],
    ] as const) {
      running=false;
      start=calls.length;
      atomicReplyHook=async()=>{
        running=arrival==='same-install'||arrival==='other-install';
        if(arrival==='other-install')hostImageOverride='D:\\Other RTSS\\RTSS.exe';
        if(arrival==='disk-drift')text=setRtssIniValue(text,'Framerate','Limit','65');
      };
      const apply=()=>reconcileRtssFrameLimit(fps,()=>true,new Promise<undefined>(()=>{}),scope,sharedPower.publicationRevision,false);
      try {
        assert.equal(await apply(),expected,`offline write must recheck host and disk: ${arrival}`);
        assert.equal(rtssIniValue(text,'Framerate','Limit'),arrival==='disk-drift'?'65':String(fps));
        assert.deepEqual(effects(start).map(c=>c.cmd),['fs.writeTextFileAtomic']);
      } finally {atomicReplyHook=null;running=true;hostImageOverride=undefined;}
      start=calls.length;
      assert.equal(await apply(),'confirmed','later reconciliation must dispatch to a confirmed host');
      assert.deepEqual(effects(start).map(c=>c.cmd),arrival==='disk-drift'?['fs.writeTextFileAtomic','rtss.reloadProfiles']:['rtss.reloadProfiles']);
      assert.equal(rtssIniValue(text,'Framerate','Limit'),String(fps));
    }
    start=calls.length;
    atomicReplyHook=async()=>{hostBirth='103';};
    try {
      assert.equal(await setRtssLimit(80,undefined,undefined,scope,true,sharedPower.publicationRevision,true),false);
      assert.equal(rtssIniValue(text,'Framerate','Limit'),'80');
      assert.deepEqual(effects(start).map(c=>c.cmd),['fs.writeTextFileAtomic'],
        'a replacement observed after the write must not receive the old dispatch');
    } finally {atomicReplyHook=null;hostBirth=warmBirth;}
    start=calls.length;
    atomicReplyHook=async()=>{text=setRtssIniValue(text,'Framerate','Limit','65');};
    try {
      assert.equal(await setRtssLimit(90,undefined,undefined,scope,true,sharedPower.publicationRevision,true),false);
      assert.equal(rtssIniValue(text,'Framerate','Limit'),'65');
      assert.deepEqual(effects(start).map(c=>c.cmd),['fs.writeTextFileAtomic'],
        'an external cap written during the atomic acknowledgement must not be dispatched as the old request');
    } finally {atomicReplyHook=null;}
    start=calls.length;
    assert.equal(await reapply(),true);
    assert.deepEqual(effects(start).map(c=>c.cmd),['fs.writeTextFileAtomic','rtss.reloadProfiles']);
    for (const afterReload of [false,true]) {
      start=calls.length;
      const beforeReload=completedReloads, previousBirth=hostBirth;
      let dispatched=false, reads=0;
      rtssOwnerReplyHook=async(cmd,args)=>{
        if(cmd==='rtss.reloadProfiles'){dispatched=true;reads=0;}
        if(cmd==='fs.readTextFile'&&args.path===`${dir}\\Profiles\\Global`&&dispatched===afterReload&&
           ++reads===(afterReload?2:4)) hostBirth='104';
      };
      try {
        assert.equal(await reapply(),false,'PID reuse during Global readback cannot confirm the old host');
        assert.equal(hostBirth,'104');
        assert.equal(completedReloads-beforeReload,Number(afterReload),'replacement before dispatch must prevent the reload');
      } finally {rtssOwnerReplyHook=null;hostBirth=previousBirth;}
      start=calls.length;
      assert.equal(await reconcile(),'confirmed');
      assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles']);
    }
    for (const [query,apply,expected,effectNames] of [
      [2,reconcile,'unconfirmed',[]],
      [2,()=>setRtssLimit(90,undefined,undefined,scope,true,sharedPower.publicationRevision,true),false,['fs.writeTextFileAtomic']],
      [5,reapply,false,['rtss.reloadProfiles']],
    ] as const) {
      start=calls.length;
      let hostQueries=0;
      rtssOwnerReplyHook=async cmd=>{
        if(cmd==='proc.identities'&&++hostQueries===query) {
          // Let a parallel disk read sample the old cap before delivering the host result.
          await Promise.resolve();
          text=setRtssIniValue(text,'Framerate','Limit','65');
        }
      };
      try {
        assert.equal(await apply(),expected,`disk drift during host query ${query} must not confirm the old cap`);
        assert.equal(hostQueries,query);
        assert.equal(rtssIniValue(text,'Framerate','Limit'),'65');
        assert.deepEqual(effects(start).map(c=>c.cmd),effectNames);
      } finally {rtssOwnerReplyHook=null;}
      text=setRtssIniValue(text,'Framerate','Limit','102');
      start=calls.length;
      assert.equal(await reconcile(),'confirmed');
      assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles'],
        'restoring disk bytes must not reuse the invalidated dispatch receipt');
    }
    text=setRtssIniValue(text,'Framerate','Limit','65');
    start=calls.length;
    await setRtssZoom(4);
    assert.equal(rtssIniValue(text,'Framerate','Limit'),'65');
    assert.deepEqual(effects(start).map(c=>c.cmd),['fs.writeTextFileAtomic','rtss.reloadProfiles']);
    assert.equal(effects(start).at(-1)?.args.refreshFrameLimitUi,undefined,'OSD reload is not a limiter dispatch');
    text=setRtssIniValue(text,'Framerate','Limit','102');
    start=calls.length;
    assert.equal(await reconcile(),'confirmed');
    assert.deepEqual(effects(start).map(c=>c.cmd),['rtss.reloadProfiles'],
      'an intervening OSD reload must invalidate the old limiter receipt');
    start=calls.length;
    assert.equal(await reconcile(),'confirmed');
    assert.deepEqual(effects(start),[],'the fresh limiter receipt can be reused again');
    console.log('PASS explicit cap rejects wrong host, PID reuse and disk drift; fresh request recovers');
    assert(exclusionNames.every(name => !exclusionProfiles.has(exclusionFile(name))));
    // Mock paths are formed from `dir` plus one separator; the production
    // directory resolver returns a trailing separator when the image is at a drive root.
    dir='D:';
    text=initial;
    start=calls.length;
    assert.equal(await setRtssLimit(102,undefined,undefined,scope,true,sharedPower.publicationRevision,true),true);
    assert.equal(rtssIniValue(text,'Framerate','Limit'),'102');
    assert.deepEqual(effects(start).map(c=>[c.cmd,c.args.path??c.args.dllPath]),[
      ['fs.writeTextFileAtomic','D:\\Profiles\\Global'],['rtss.reloadProfiles','D:\\RTSSHooks64.dll'],
    ]);
    start=calls.length;
    assert.equal(await reconcile(),'confirmed');
    assert.deepEqual(effects(start),[],'rechecking a drive-root install can reuse its receipt');
    console.log('RTSS_FRAME_LIMIT_SCRIPT_PATH_PASS 34 -> 102, same-value reapply, uncapped -> 102 without blacklist or OSD work');
  } finally {
    excludeReply = priorExcludeReply;
    dir = priorDir;
  }
}

async function verifyEnableFromAllOff() {
  const {monitorOutputCoordinator, readMonitorOutputRuntime} = await import('@/bridge/monitorOutput');
  const {normalizeMonitorOutput} = await import('@/bridge/monitorHudModel');
  const bridge = await import('@/bridge/yeman');
  const {setPowerControlDir} = bridge;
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
    running=false;
    failLoad=false;
    let readyCount=0;
    const stop=bridge.onRtssHostReady(()=>{readyCount++;});
    try {
      const prefs=normalizeMonitorOutput({enabled:true,output:'rtss',rtssTemplate:'W',rtssScale:100});
      assert.equal((await monitorOutputCoordinator.apply(prefs)).ok,true);
      assert.equal(readyCount,1,'monitor output startup must notify the frame policy');
      assert.equal((await monitorOutputCoordinator.apply(prefs)).ok,true);
      assert.equal(readyCount,1,'already available monitor output must not notify again');
    } finally {stop();}
    console.log('RTSS_ENABLE_FROM_ALL_OFF_PASS W/L/J, rejected template, and confirmed monitor startup');
  } finally {
    ({dir,cfg,sharedConfig}=prior);
    exactEnableFiles = false; separateLayout = undefined;
    failLoad = false;
  }
}

async function verifyExclusionHardening() {
  const {setPowerControlDir,setOverlayLayout,readRtssLimit,setRtssLimit,toggleRtss}=await import('@/bridge/yeman');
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
  text=setRtssIniValue(text,'Framerate','LimitDenominator','');
  assert.equal(await readRtssLimit(),-1);
  start=calls.length;
  assert.equal(await setRtssLimit(85,undefined,undefined,undefined,true),true);
  assert.deepEqual(effects(start).map(c=>c.cmd),['fs.writeTextFileAtomic','rtss.reloadProfiles']);
  assert.equal(rtssIniValue(text,'Framerate','LimitDenominator'),'1');
  assert.equal(await readRtssLimit(),85);
  globalProfileMissing=true;
  try { assert.equal(await readRtssLimit(),-1,'a missing profile is not an explicit unlock'); }
  finally { globalProfileMissing=false; }
  const capBeforeUnlock=text;
  text=setRtssIniValue(text,'Framerate','Limit','0');
  try { assert.equal(await readRtssLimit(),0,'an explicit zero still means unlocked'); }
  finally { text=capBeforeUnlock; }
  console.log('PASS blank LimitDenominator is repaired before a single same-cap reload');
  const canonicalCap=text;
  const duplicateDenominator=(profile:string)=>profile.replace('LimitDenominator=1','LimitDenominator=1\r\nlimitdenominator=2');
  text=duplicateDenominator(canonicalCap);
  assert.notEqual(text,canonicalCap);
  assert.equal(await readRtssLimit(),-1);
  start=calls.length;
  assert.equal(await setRtssLimit(85,undefined,undefined,undefined,true),true);
  assert.deepEqual(effects(start).map(c=>c.cmd),['fs.writeTextFileAtomic','rtss.reloadProfiles']);
  assert.equal(text,canonicalCap);
  rtssOwnerReplyHook=async(cmd,args)=>{
    if(cmd==='fs.readTextFile'&&args.path===dir+'\\Profiles\\Global'){
      rtssOwnerReplyHook=null;
      text=duplicateDenominator(canonicalCap);
    }
  };
  start=calls.length;
  await assert.rejects(setRtssLimit(85,undefined,undefined,undefined,true),/锁帧值已变化/);
  assert.deepEqual(effects(start),[]);
  assert.equal(text,duplicateDenominator(canonicalCap));
  text=canonicalCap;
  console.log('PASS duplicate denominator is repaired on apply and rejected if introduced during recheck');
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
  const scopes=['--monitor-isolation-only','--boot-output-owner-only','--bridge-readiness-only','--atomic-reload-cancellation-only','--power-write-preparation-only','--overlay-power-only','--stop-power-only','--reset-publication-only','--boot-task-owner-only','--boot-task-read-power-only','--control-center-power-only','--frame-limit-script-path-only','--frame-limit-publication-only','--enable-from-all-off-only','--exclusion-hardening-only','--custom-hide-only'].filter(flag=>process.argv.includes(flag));
  assert(scopes.length<=1,'Choose one explicit RTSS scope');
  if(scopes[0]==='--monitor-isolation-only'){
    const api=await import('@/bridge/yeman');
    api.setPowerControlDir('G:/fixture/PowerControl');
    const start=calls.length;
    rtssInstalled=true;
    running=false;
    text='[OSD]\r\nEnableOSD=1\r\nZoomRatio=7\r\n[Framerate]\r\nLimit=60\r\n';
    const original=text;
    assert.equal(await api.ensureRtssStartupExclusions(new AbortController().signal),true);
    assert.equal(running,false);
    await api.toggleRtss(true);
    assert.equal(running,true);
    await api.toggleRtss(true);
    assert.equal(await api.ensureRtssStartupExclusions(new AbortController().signal),true);
    const before=calls.length;
    for(const layout of ['W','L','J','off'] as const) await assert.rejects(api.setOverlayLayout(layout),/RTSS_OSD_RETIRED/);
    await assert.rejects(api.setRtssZoom(3),/RTSS_OSD_RETIRED/);
    assert.equal(await api.readOverlayLayout(),'');
    assert.equal(await api.monitorOn(),false);
    assert.equal((await api.readRtssMonitorState()).visible,false);
    assert.equal(calls.length,before);
    assert.equal(text,original);
    const effects=calls.slice(start);
    assert.equal(effects.filter(c=>c.cmd==='rtss.start').length,1);
    assert(effects.some(c=>c.cmd==='rtss.prepareExclusions'));
    assert(!effects.some(c=>/Overlay|OsdVisible/.test(c.cmd)||/OverlayEditor|\.ovl|YMCCOverlayBridge/i.test(JSON.stringify(c.args))));
    console.log('RTSS isolation passed: offline startup, launch, running host, frontend recreation, retired controls');
    return;
  }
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
    const {captureRtssOsdIntent}=await import('@/bridge/rtssOsdIntent');
    for(const stage of ['before-dispatch','after-profile-write'] as const){
      const {setRtssLimit}=await import('@/bridge/yeman');
      running=true;failPrepare=failLoad=false;
      text='[OSD]\r\nEnableOSD=1\r\n[Framerate]\r\nLimit=80\r\nLimitDenominator=1\r\n';shared=baseShared;
      const old=captureRtssOsdIntent(),start=calls.length;
      let release!:()=>void,entered!:()=>void;
      const held=new Promise<void>(resolve=>{release=resolve});
      const prepared=new Promise<void>(resolve=>{entered=resolve});
      if(stage==='after-profile-write')atomicReplyHook=async()=>{atomicReplyHook=null;entered();await held;};
      const closing=assert.rejects(hide(async()=>old()),/RTSS_OUTPUT_REQUEST_EXPIRED/);
      if(stage==='after-profile-write')await prepared;
      const reopen=setOverlayLayout('J');
      const limit=setRtssLimit(96);
      release();
      await Promise.all([closing,reopen]);assert(await limit);
      assert(!old());assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'1');assert.equal(readRtssSharedFlags(shared),0x80000005);
      assert.equal(rtssIniValue(text,'Framerate','Limit'),'96');
      assert(!calls.slice(start).some(c=>c.cmd==='rtss.setOsdVisible'&&c.args.visible===false));
      assert(!calls.slice(start).some(c=>c.cmd.startsWith('monitor.')||/hwinfo/i.test(c.cmd)));
      console.log('PASS newer standalone enable supersedes old cleanup and preserves independent limiter: '+stage);
    }
    return;
  }
  if(scopes[0]==='--frame-limit-publication-only'){
    const {readRtssLimit,setRtssLimit,adjustRtssLimit,reconcileRtssFrameLimit,setPowerControlDir}=await import('@/bridge/yeman');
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
    const beforeRelative=effects().length;
    const plain=text;
    text=setRtssIniValue(text,'Framerate','LimitDenominator','2');
    const fractional=text;
    assert.equal(await adjustRtssLimit(1),null,'an unsupported baseline must not become a relative write');
    assert.equal(text,fractional);
    text=plain;
    assert.equal(await adjustRtssLimit(NaN),null,'an invalid step must not become uncapped');
    assert.equal(text,plain);
    assert.equal(effects().length,beforeRelative);
    assert.equal(await adjustRtssLimit(1),31);
    assert.equal(rtssIniValue(text,'Framerate','Limit'),'31');
    assert.deepEqual(effects().slice(beforeRelative).map(c=>c.cmd),['fs.writeTextFileAtomic','rtss.reloadProfiles']);
    const burst=effects().length;
    assert.deepEqual(await Promise.all([adjustRtssLimit(1),adjustRtssLimit(1)]),[32,33],
      'queued steps must each use the previous committed cap');
    assert.equal(rtssIniValue(text,'Framerate','Limit'),'33');
    assert.deepEqual(effects().slice(burst).map(c=>c.cmd),['fs.writeTextFileAtomic','rtss.reloadProfiles','fs.writeTextFileAtomic','rtss.reloadProfiles']);
    const drift=effects().length;
    rtssOwnerReplyHook=async(cmd,args)=>{
      if(cmd==='fs.readTextFile'&&args.path===dir+'\\Profiles\\Global')text=setRtssIniValue(text,'Framerate','Limit','65');
    };
    try {
      await assert.rejects(adjustRtssLimit(1),/CONFIG_TEXT_CHANGED/);
      assert.equal(rtssIniValue(text,'Framerate','Limit'),'65');
      assert.deepEqual(effects().slice(drift).map(c=>c.cmd),['fs.writeTextFileAtomic'],'stale relative write is rejected without reload');
    } finally {rtssOwnerReplyHook=null;}
    assert.equal(await adjustRtssLimit(1),66,'a fresh step uses the externally saved cap');
    const unpersisted=effects().length;
    ignoreWrite=true;
    try {
      assert.equal(await adjustRtssLimit(1),null,'a write acknowledgement without the new cap must not succeed');
      assert.equal(rtssIniValue(text,'Framerate','Limit'),'66');
      assert.deepEqual(effects().slice(unpersisted).map(c=>c.cmd),['fs.writeTextFileAtomic']);
    } finally {ignoreWrite=false;}
    assert.equal(await adjustRtssLimit(1),67,'retry must use the unchanged saved cap');
    const afterDispatch=effects().length;
    rtssOwnerReplyHook=async cmd=>{
      if(cmd==='rtss.reloadProfiles')text=setRtssIniValue(text,'Framerate','Limit','70');
    };
    try {
      assert.equal(await adjustRtssLimit(1),null,'a reload acknowledgement cannot confirm a changed cap');
      assert.equal(rtssIniValue(text,'Framerate','Limit'),'70');
      assert.deepEqual(effects().slice(afterDispatch).map(c=>c.cmd),['fs.writeTextFileAtomic','rtss.reloadProfiles']);
    } finally {rtssOwnerReplyHook=null;}
    const beforeWorker=effects().length;
    let entered!:()=>void, release!:()=>void;
    const atWorker=new Promise<void>(resolve=>{entered=resolve;});
    const held=new Promise<void>(resolve=>{release=resolve;});
    let workerRevision=sharedPower.publicationRevision;
    rtssAtomicAdmission=async args=>{
      entered();
      await held;
      return args.requireExactPowerPublication!==true || args.powerPublicationRevision===workerRevision;
    };
    const old=setRtssLimit(71);
    try {
      await Promise.race([atWorker,old.then(()=>{throw Error('expected atomic write submission');})]);
      ++workerRevision;
      release();
      await assert.rejects(old,/power policy write scope expired/);
      assert.equal(rtssIniValue(text,'Framerate','Limit'),'70');
      assert.deepEqual(effects().slice(beforeWorker).map(c=>c.cmd),['fs.writeTextFileAtomic']);
      publish();
      assert.equal(await setRtssLimit(71),true);
      assert.equal(rtssIniValue(text,'Framerate','Limit'),'71');
    } finally {release();await Promise.allSettled([old]);rtssAtomicAdmission=null;}
    text=setRtssIniValue(text,'Framerate','Limit','360');
    const boundaryText=text,boundaryEffects=effects().length;
    assert.equal(await adjustRtssLimit(0),360,'a zero step must preserve an externally configured cap');
    assert.equal(await adjustRtssLimit(1),360,'increasing must not lower an externally configured cap above the ceiling');
    assert.equal(text,boundaryText);
    text=setRtssIniValue(text,'Framerate','Limit','300');
    assert.equal(await adjustRtssLimit(1),300,'increasing at the ceiling must be a no-op');
    assert.equal(effects().length,boundaryEffects);
    text=boundaryText;
    assert.equal(await adjustRtssLimit(-1),300,'a decrease from above the ceiling can return to the supported range');
    assert.deepEqual(effects().slice(boundaryEffects).map(c=>c.cmd),['fs.writeTextFileAtomic','rtss.reloadProfiles']);
    const beforeInvalid=text,invalidStart=calls.length;
    for(const invalid of [NaN,Infinity,-Infinity,-1,0.1,2147483648])
      assert.equal(await setRtssLimit(invalid),false,`invalid absolute cap ${invalid} must not become an output`);
    assert.equal(text,beforeInvalid);
    assert.equal(calls.length,invalidStart,'invalid caps must be rejected before any IPC');
    assert.equal(await setRtssLimit(0),true,'explicit zero still disables the limiter');
    assert.equal(rtssIniValue(text,'Framerate','Limit'),'0');
    assert.deepEqual(effects().slice(boundaryEffects+2).map(c=>c.cmd),['fs.writeTextFileAtomic','rtss.reloadProfiles']);
    text=setRtssIniValue(text,'Framerate','Limit','10');
    const belowMinimum=text,lowerEffects=effects().length;
    assert.equal(await adjustRtssLimit(-1),10,'decreasing a cap below the UI floor must not raise or disable it');
    assert.equal(text,belowMinimum);
    assert.equal(effects().length,lowerEffects);
    assert.equal(await adjustRtssLimit(1),15,'increasing can enter the supported range');
    assert.equal(await adjustRtssLimit(-1),0,'the established floor-to-uncapped shortcut is unchanged');
    assert.equal(await adjustRtssLimit(-1),0,'decreasing an uncapped profile remains a no-op');
    assert.deepEqual(effects().slice(lowerEffects).map(c=>c.cmd),['fs.writeTextFileAtomic','rtss.reloadProfiles','fs.writeTextFileAtomic','rtss.reloadProfiles']);
    text=setRtssIniValue(text,'Framerate','Limit','2147483648');
    const unsupportedText=text,unsupportedEffects=effects().length;
    assert.equal(await adjustRtssLimit(-1),null,'out-of-range disk values cannot authorize a relative edit');
    assert.equal(text,unsupportedText);
    assert.equal(effects().length,unsupportedEffects);
    assert.equal(await setRtssLimit(80),true,'a valid explicit request can still repair the profile');
    const reconcile=(fps=80)=>{
      const state=power.getSharedPowerLifecycle();
      const owner=power.sharedPowerWriteScope(state);
      assert(owner && state?.publicationRevision!==undefined);
      return reconcileRtssFrameLimit(fps,()=>true,new Promise<undefined>(()=>{}),owner,state.publicationRevision,false);
    };
    assert.equal(await reconcile(),'confirmed');
    const warm=effects().length;
    publish();
    assert.equal(await reconcile(),'confirmed');
    assert.equal(effects().length,warm,'a publication in the same admitted scope can reuse the live receipt');
    sharedPower={...sharedPower,suspendSerial:sharedPower.suspendSerial+1,
      observedNotificationSequence:sharedPower.observedNotificationSequence+1};
    publish();
    power.beginSharedPowerLifecycleReadback({confirmReady:true})(sharedPower);
    assert.equal(await reconcile(),'confirmed');
    assert.deepEqual(effects().slice(warm).map(c=>[c.cmd,c.args.powerScope]),[['rtss.reloadProfiles',[1,1,1]]],
      'a different suspend scope needs its own dispatch even if PID, birth and Global are unchanged');
    assert.equal(await reconcile(),'confirmed');
    assert.equal(effects().length,warm+1,'the new receipt can be reused in its own scope');
    const valid=text;
    const beforeUnsupportedEdit=effects().length;
    text=setRtssIniValue(valid,'Framerate','LimitDenominator','2');
    assert.equal(await adjustRtssLimit(1),null,'fractional disk cap cannot authorize a relative edit');
    assert.equal(effects().length,beforeUnsupportedEdit,'an unsupported cap must not be written or reloaded');
    text=valid;
    assert.equal(await reconcile(),'confirmed');
    assert.deepEqual(effects().slice(beforeUnsupportedEdit).map(c=>c.cmd),['rtss.reloadProfiles'],
      'restoring the saved cap must not resurrect a receipt across an observed unsupported cap');
    for (const observed of [80,300]) {
      const beforeNoop=effects().length;
      text=setRtssIniValue(valid,'Framerate','Limit',String(observed));
      const observedText=text;
      assert.equal(await adjustRtssLimit(observed===80?0:1),observed);
      assert.equal(text,observedText,'relative no-op must not edit Global');
      assert.equal(effects().length,beforeNoop,'relative no-op must not reload');
      text=valid;
      assert.equal(await reconcile(),'confirmed');
      assert.deepEqual(effects().slice(beforeNoop).map(c=>c.cmd),observed===80?[]:['rtss.reloadProfiles'],
        'receipt reuse depends on whether the no-op observed the same cap: '+observed);
    }
    const repeated='[Framerate]\r\nOtherSetting=1\r\n  [fRaMeRaTe]  \r\nLimit=80\r\n';
    const beforeRepeated=effects().length;
    const padded='[\tFramerate ]\r\nLimit=65\r\n';
    const commented='[Framerate] ; existing RTSS section\r\nLimit=65\r\n';
    const brokenNext='[Framerate]\r\n[Other\r\nLimit=65\r\n';
    const commentedNext='[Framerate]\r\n[Other] ; ambiguous boundary\r\nLimit=65\r\n';
    const hiddenSection='; RTSS profile\r[Framerate]\rLimit=65\r';
    const hiddenNext='[Framerate]\r\nLimit=65\r[Other]\r\nOtherSetting=1\r\n';
    for(const ambiguous of [repeated,valid+padded,padded,commented,brokenNext,commentedNext,hiddenSection,hiddenNext]) {
      text=ambiguous;
      assert.equal(await readRtssLimit(),-1,'ambiguous Framerate section must not confirm a cap: '+ambiguous);
      assert.equal(await adjustRtssLimit(1),null);
      assert.equal(await setRtssLimit(90),false,'ambiguous Global must reject a cap write: '+JSON.stringify(ambiguous));
      assert.equal(await reconcile(),'unconfirmed');
      assert.equal(text,ambiguous);
      assert.equal(effects().length,beforeRepeated,'ambiguous sections must not authorize a write or reload');
    }
    text=valid;
    assert.equal(await reconcile(),'confirmed');
    assert.deepEqual(effects().slice(beforeRepeated).map(c=>c.cmd),['rtss.reloadProfiles'],
      'restoring valid text must not renew the receipt retired by the ambiguous profile');
    const beforeLate=effects().length;
    rtssOwnerReplyHook=async cmd=>{if(cmd==='rtss.reloadProfiles')text=valid+padded;};
    try {
      const state=power.getSharedPowerLifecycle();
      assert.equal(await setRtssLimit(80,undefined,undefined,power.sharedPowerWriteScope(state)!,true,state?.publicationRevision,true),false,
        'duplicate sections introduced during reload must not confirm the dispatch');
      assert.deepEqual(effects().slice(beforeLate).map(c=>c.cmd),['rtss.reloadProfiles']);
    } finally {rtssOwnerReplyHook=null;text=valid;}
    // A successful profile write and a generic SDK reply are not a live cap receipt.
    text='[Framerate]\r\nLimit=75\r\nLimitDenominator=1\r\n';
    const beforeMissingReceipt=effects().length;
    omitDispatchReceipt=true;
    try {
      await assert.rejects(reconcile(),/reload-unconfirmed/);
      assert.equal(rtssIniValue(text,'Framerate','Limit'),'80');
      assert.equal(rtssIniValue(text,'Framerate','LimitDenominator'),'1');
      assert.deepEqual(effects().slice(beforeMissingReceipt).map(c=>c.cmd),['fs.writeTextFileAtomic','rtss.reloadProfiles']);
    } finally {omitDispatchReceipt=false;}
    assert.equal(await reconcile(),'confirmed');
    const retried=effects().slice(beforeMissingReceipt+2);
    assert.deepEqual(retried.map(c=>c.cmd),['rtss.reloadProfiles'],'retry must not rewrite the matching saved cap');
    assert.equal(retried[0].args.requireFrameLimitUi,true);
    assert.equal(retried[0].args.requestedFrameLimitFps,80);
    assert.equal(await reconcile(),'confirmed');
    assert.equal(effects().length,beforeMissingReceipt+3,'only the qualified receipt may be reused');
    for(const [fps,key] of [[81,'frameLimitUiRefreshed'],[82,'frameLimitUiNotificationCompleted']] as const){
      text=setRtssIniValue(text,'Framerate','Limit',String(fps));
      const before=effects().length;
      reloadReceiptOverride={ok:true,profileDispatchCompleted:true,[key]:false};
      try {
        assert.equal(await reconcile(fps),'confirmed','profile dispatch does not imply that RTSS refreshed its UI');
        assert.equal(await reconcile(fps),'confirmed');
        assert.deepEqual(effects().slice(before).map(c=>c.cmd),['rtss.reloadProfiles']);
        assert.equal(effects()[before].args.requestedFrameLimitFps,fps);
      } finally {reloadReceiptOverride=undefined;}
    }
    text=setRtssIniValue(text,'Framerate','Limit','83');
    const beforeRetired=effects().length;
    reloadReceiptOverride={ok:false,profileDispatchCompleted:true,frameLimitUiRefreshed:false,error:'fixture-scope-retired'};
    try {
      await assert.rejects(reconcile(83),/fixture-scope-retired/);
      assert.deepEqual(effects().slice(beforeRetired).map(c=>c.cmd),['rtss.reloadProfiles'],'do not replay a retired dispatch');
      assert.equal(rtssIniValue(text,'Framerate','Limit'),'83','retirement does not change the already saved cap');
    } finally {reloadReceiptOverride=undefined;}
    assert.equal(await reconcile(83),'confirmed','a new caller-initiated reconciliation obtains its own dispatch receipt');
    assert.deepEqual(effects().slice(beforeRetired).map(c=>c.cmd),['rtss.reloadProfiles','rtss.reloadProfiles']);
    console.log('RTSS_LIMIT_RECEIPT_PASS saved cap, dispatch, UI notification and retired request are distinct');
    console.log('RTSS_LIMIT_PUBLICATION_PASS exact power, queued relative edits, and directional ceiling');return;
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
    await toggleRtss(false);
    assert.deepEqual(stopCalls().map(c=>c.args),[{powerScope:[1,0,0],powerPublicationRevision:fresh.publicationRevision}]);
    rtssOwnerReplyHook=async cmd=>{if(cmd==='rtss.stopIfNoGame'){publish(false);publish(true);}};
    await assert.rejects(toggleRtss(false,undefined,true),/RTSS_OVERLAY_POWER_EXPIRED/);
    assert.equal(stopCalls().length,2,'A late success must not replay the close');
    stopReceipt={ok:false,attempted:1,stopped:1,pending:1,error:1223,reason:'partial'};
    await assert.rejects(toggleRtss(false,undefined,true),/已停止 1，待确认 1/);
    assert.equal(stopCalls().length,3,'A partial result must not replay the close');
    await assert.rejects(toggleRtss(false,undefined,false),/已停止 1，待确认 1/);
    assert.equal(stopCalls().length,4);
    assert.ok(!calls.some(c=>c.cmd==='shell.run' && JSON.stringify(c.args).includes('taskkill')));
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
    const startupStart=calls.length;
    const firstReady=sharedPower.publicationRevision;
    rtssOwnerReplyHook=async cmd=>{
      if(cmd!=='proc.identities')return;
      rtssOwnerReplyHook=null;
      project(false);
      project(true);
    };
    try {
      assert.equal(await ensureRtssOverlayInstalled(new AbortController().signal),true);
      const startupCalls=calls.slice(startupStart);
      const preparations=startupCalls.filter(c=>c.cmd==='rtss.prepareOverlay');
      assert.equal(preparations.length,1);
      assert.equal(preparations[0].args.powerPublicationRevision,firstReady+2);
      assert(!startupCalls.some(c=>['rtss.start','rtss.loadOverlay'].includes(c.cmd)));
      assert.deepEqual(startupCalls.filter(c=>c.cmd==='rtss.reloadProfiles').map(c=>c.args.powerPublicationRevision),[firstReady+2]);
      console.log('RTSS startup discovery rejoins successor Ready before provisioning');
    } finally {rtssOwnerReplyHook=null;}
    const committedStart=calls.length;
    let enter=()=>{},release=()=>{};
    const entered=new Promise<void>(r=>enter=r),hold=new Promise<void>(r=>release=r);
    rtssOwnerReplyHook=async cmd=>{if(cmd==='rtss.prepareOverlay'){rtssOwnerReplyHook=null;enter();await hold;}};
    const committed=assert.rejects(ensureRtssOverlayInstalled(new AbortController().signal),/RTSS_OVERLAY_POWER_EXPIRED|任务操作已停止/);
    let queued:Promise<void>|undefined;
    try{
      await entered;
      queued=assert.rejects(setOverlayLayout('L'),/RTSS_OVERLAY_POWER_EXPIRED/);
      project(false);project(true);release();
      await Promise.all([committed,queued]);
      const sent=calls.slice(committedStart).filter(c=>['rtss.prepareOverlay','rtss.loadOverlay','rtss.setOsdVisible','fs.writeTextFileAtomic'].includes(c.cmd));
      assert.deepEqual(sent.map(x=>x.cmd),['rtss.prepareOverlay']);
      assert.deepEqual(sent[0].args.powerScope,[1,0,0]);
      assert(sent[0].args.powerPublicationRevision<sharedPower.publicationRevision);
      exclusionProfiles.delete(exclusionFile('msedgewebview2.exe.cfg')); // simulate drift during sleep
      const fresh=calls.length;
      assert.deepEqual(await setOverlayLayout('L',4),{mode:'live'});
      const next=calls.slice(fresh).filter(c=>['rtss.prepareOverlay','rtss.loadOverlay','rtss.setOsdVisible'].includes(c.cmd));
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
    const output=process.env.YEMAN_RTSS_AWAIT_TEST_OUT;
    const choose=(name:string)=>process.argv.find(value=>value.startsWith('--rtss-owner-'+name+'='))?.split('=').slice(1).join('=');
    const modes=['global','xbox','steam','xbox-steam'],kinds=['revision','hash','mode','result','observed','ack','unrelated','current'];
    const plans=[{name:'toggle-on',stages:['directory','prepare','running','exclusion','launch','identity']},{name:'toggle-off',stages:['stop']},{name:'online',stages:['directory','prepare','running','load','zoom-exists','zoom-read-1','zoom-write','reload','zoom-read-2']},{name:'online-off',stages:['directory','prepare','running','load']},{name:'saved',stages:['directory','prepare','running','layout-exists','layout-read','layout-write','layout-readback']},{name:'queued',stages:['queued-entry']},{name:'pre-entry',stages:['pre-entry']}];
    const selected={mode:choose('mode'),scenario:choose('scenario'),stage:choose('stage'),kind:choose('kind')};
    for(const [name,values]of Object.entries({mode:modes,scenario:plans.map(p=>p.name),stage:[...new Set(plans.flatMap(p=>p.stages))],kind:kinds}))assert(!selected[name as keyof typeof selected]||values.includes(selected[name as keyof typeof selected]!), 'Unknown RTSS owner '+name);
    const defaults=JSON.parse(readFileSync('PowerControl/settings-defaults-v1.json','utf8')),rows:any[]=[],ordinary:any[]=[];
    let settings:any,ownerReads=0,readCounts:Record<string,number>={};
    const reset=(mode:string,scenario:string)=>{bridge.setPowerControlDir('C:/TestYMCC/PowerControl');settings=structuredClone(defaults);settings.input.revision=7;settings.extensions={bootModes:{schema:1,revision:3,current:mode}};running=scenario!=='toggle-on'&&scenario!=='saved';if(scenario==='toggle-on')exclusionProfiles.clear();rtssInstalled=true;calls.length=0;ownerReads=0;readCounts={};rtssOwnerWireContext=undefined;text='[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n[OSD]\r\nZoomRatio=5\r\n';return captureBootPreferenceWrite({origin:'boot-mode',bootContext:{input:structuredClone(settings.input),extensions:structuredClone(settings.extensions)}});};
    const mutate=(kind:string)=>{if(kind==='revision')settings.input.revision++;if(kind==='hash')settings.input.diagnostics.inputLoggingEnabled=!settings.input.diagnostics.inputLoggingEnabled;if(kind==='mode')settings.extensions.bootModes.revision++;if(kind==='result')settings.extensions.bootModesStartupResult={schema:1,revision:99};if(kind==='observed')settings.input.startupObservedBoot='other-boot';if(kind==='ack')settings.input.hostAcknowledgedRevision=17;if(kind==='unrelated')settings.extensions.peer=true;};
    const label=(cmd:string,args:any)=>{if(cmd==='rtss.findRegisteredInstall')return 'directory';if(cmd==='rtss.prepareOverlay')return 'prepare';if(cmd==='rtss.loadOverlay')return 'load';if(cmd==='rtss.reloadProfiles')return 'reload';if(cmd==='rtss.start')return 'launch';if(cmd==='proc.identities')return 'identity';if(cmd==='rtss.prepareExclusions')return 'exclusion';if(cmd==='rtss.stopIfNoGame')return 'stop';if(cmd==='shell.run')return 'directory';if(cmd==='proc.running')return 'running';if(cmd==='fs.exists'||(cmd==='fs.stat'&&args.allowMissing))return args.path===cfg?'layout-exists':args.path===dir+'\\Profiles\\Global'?'zoom-exists':'directory';if(cmd==='fs.writeTextFileAtomic')return args.path===cfg?'layout-write':'zoom-write';if(cmd==='fs.readTextFile'){const n=readCounts[args.path]=(readCounts[args.path]??0)+1;return args.path===cfg?(n===1?'layout-read':'layout-readback'):'zoom-read-'+n;}return cmd;};
    const effects=(list:typeof calls)=>list.filter(c=>['rtss.stopIfNoGame','rtss.prepareOverlay','rtss.loadOverlay','rtss.reloadProfiles','rtss.start','rtss.prepareExclusions','shell.hidden','fs.writeTextFileAtomic'].includes(c.cmd)||c.cmd==='shell.run'&&(c.args.program==='cmd'||c.args.program==='powershell.exe'&&c.args.args.includes('-File'))).map(c=>c.cmd);
    const run=(scenario:string,current?:any)=>{rtssOwnerWireContext=current?.bootContext;return scenario==='toggle-on'?bridge.toggleRtss(true,current):scenario==='toggle-off'?bridge.toggleRtss(false,current):bridge.setOverlayLayout(scenario==='online-off'?'off':'L',scenario==='online'?4:undefined,current);};
    let observationFile:number|undefined;
    const append=(row:any)=>{if(observationFile!==undefined)writeFileSync(observationFile,JSON.stringify(row)+'\n');};
    const wait=async(promise:Promise<any>,label:string)=>{let timer:ReturnType<typeof realSetTimeout>|undefined;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=realSetTimeout(()=>reject(Error('RTSS fixture boundary not reached '+label)),1200);})]);}finally{if(timer)clearTimeout(timer);}};
    try{
      if(output){mkdirSync(output,{recursive:true});observationFile=openSync(output+'/rtss-owner-observations.jsonl','wx');}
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
      const result={status:'PASS',nativeWireChecks:rtssOwnerNativeWireChecks,actualRows:rows.length,expectedAllRows:modes.length*kinds.length*plans.reduce((n,p)=>n+p.stages.length,0),selected,plans,ordinary,scope:'Actual yeman/API/IPC and real BootPreference owner assertion; original in-memory WebView transport; no native, filesystem, process or RTSS operation. Already-dispatched native admission remains OPEN.'};
      if(output)writeFileSync(output+'/rtss-owner-result.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});
      console.log(JSON.stringify(output?{status:result.status,actualRows:result.actualRows,ordinary:ordinary.length}:{...result,observations:rows}));
    }finally{rtssOwnerReplyHook=null;if(observationFile!==undefined)closeSync(observationFile);}
    return;
  }
  if(process.argv.includes('--bridge-readiness-only')){
    const {toggleRtss,setOverlayLayout,setPowerControlDir,onRtssHostReady}=await import('@/bridge/yeman');
    setPowerControlDir('C:\\TestYMCC\\PowerControl');rtssInstalled=true;running=false;
    const results:any[]=[];
    await toggleRtss(true);
    const launch=calls.find(c=>c.cmd==='rtss.start');
    const noLegacyLaunch=(entries:typeof calls)=>!entries.some(c=>c.cmd==='shell.hidden'||c.cmd==='shell.run'&&c.args.args.some((arg:string)=>arg.endsWith('RTSS-start.ps1')||arg.endsWith('RTSS-ReloadProfiles.ps1')));
    results.push({name:'native startup uses the exact resolved directory with no legacy fallback',ok:launch?.args.dir===dir&&noLegacyLaunch(calls)&&calls.slice(launch?calls.indexOf(launch)+1:0).filter(c=>c.cmd==='proc.identities').length===2,launch});
    running=false;
    let coldHostReads=0,readyAt=0;
    addForeignRtss=()=>++coldHostReads<=2;
    const stopReady=onRtssHostReady(()=>{readyAt=coldHostReads;});
    try { await toggleRtss(true); }
    finally { stopReady();addForeignRtss=()=>false; }
    assert.equal(readyAt,4,'cold startup can notify only after two unique-host readbacks');
    results.push({name:'cold startup waits for the returned host to be unique before notifying',ok:true});
    const foreignAt=calls.length;
    hostImageOverride='D:\\Other RTSS\\RTSS.exe';
    try { await assert.rejects(toggleRtss(true),/RTSS_START_HOST_UNCONFIRMED/); }
    finally { hostImageOverride=undefined; }
    assert(!calls.slice(foreignAt).some(c=>['rtss.prepareOverlay','rtss.start','rtss.prepareExclusions','rtss.reloadProfiles'].includes(c.cmd)),
      'wrong installation must be rejected before any startup preparation');
    results.push({name:'wrong installation cannot acknowledge or reload an already-running host',ok:true});
    const replacedAt=calls.length;
    rtssOwnerReplyHook=async cmd=>{if(cmd==='rtss.reloadProfiles')hostBirth='103';};
    try { await assert.rejects(toggleRtss(true),/RTSS_START_HOST_UNCONFIRMED/); }
    finally { rtssOwnerReplyHook=null; }
    assert.equal(calls.slice(replacedAt).filter(c=>c.cmd==='rtss.reloadProfiles').length,1);
    assert(!calls.slice(replacedAt).some(c=>c.cmd==='rtss.start'));
    await toggleRtss(true);
    results.push({name:'replacement during already-running reload is rejected and a fresh request recovers',ok:true});
    for(const phase of ['rtss.prepareOverlay','rtss.prepareExclusions']){
      if(phase==='rtss.prepareExclusions')exclusionProfiles.delete(exclusionFile(exclusionNames[0]));
      const start=calls.length;
      let notifications=0;
      const unsubscribe=onRtssHostReady(()=>{notifications++;});
      rtssOwnerReplyHook=async cmd=>{if(cmd===phase)hostBirth=String(Number(hostBirth)+1);};
      try {
        await assert.rejects(toggleRtss(true),/RTSS_START_HOST_UNCONFIRMED/);
        const effects=calls.slice(start).filter(c=>['rtss.prepareOverlay','rtss.prepareExclusions','rtss.reloadProfiles','rtss.start'].includes(c.cmd));
        assert.deepEqual(effects.map(c=>c.cmd),phase==='rtss.prepareOverlay'?['rtss.prepareOverlay']:['rtss.prepareOverlay','rtss.prepareExclusions']);
        assert.equal(notifications,0);
      } finally {rtssOwnerReplyHook=null;unsubscribe();}
      await toggleRtss(true);
      results.push({name:`replacement during ${phase} cannot reach reload and fresh startup recovers`,ok:true});
    }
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
    const output=process.env.YEMAN_RTSS_AWAIT_TEST_OUT;
    if(output){mkdirSync(output,{recursive:true});writeFileSync(output+'/rtss-results.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});}
    console.log(JSON.stringify(output?{suite:result.suite,option:result.option,passed:result.passed,failed:result.failed}:result));if(result.failed)process.exitCode=1;return;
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
          assert.equal(await old,false,'A retired caller must not report success even if the submitted reload completed');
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
    const result={actualYemanApiIpcAndSharedPower:true,scope:'Memory-only Windows IPC and filesystem; no native RTSS or hardware',cases:results,failed:results.filter(row=>row.status==='FAIL').length,sourceBindings:['src/bridge/yeman.ts','src/bridge/api.ts','src/bridge/ipc.ts','src/bridge/powerLifecycleState.ts','tools/rtss_overlay_selftest.ts'].map(file=>({file,sha256:createHash('sha256').update(readFileSync(file)).digest('hex')}))};
    const output=process.env.YEMAN_RTSS_AWAIT_TEST_OUT;
    if(output){mkdirSync(output,{recursive:true});writeFileSync(output+'/rtss-results.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});}
    console.log(JSON.stringify(output?result.cases:result));if(result.failed)process.exitCode=1;return;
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
  const recoveryStart = calls.length;
  exclusionProfiles.delete(exclusionFile('msedgewebview2.exe.cfg'));
  exclusionProfiles.set(exclusionFile('YeManCC.exe.cfg'),'[Hooking]\r\nEnableHooking=1\r\n');
  assert.equal(await ensureRtssOverlayInstalled(),true);
  assert.deepEqual(calls.slice(recoveryStart).filter(c=>['rtss.prepareExclusions','rtss.reloadProfiles','rtss.start'].includes(c.cmd)).map(c=>c.cmd),['rtss.prepareExclusions','rtss.reloadProfiles']);
  for(const name of exclusionNames) assert.equal(exclusionProfiles.get(exclusionFile(name)),exclusionText);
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
  await operationCase('OSD readback does not trust the first duplicate visibility key',async()=>{
    const layout='YeManOBS-W-1.ovl';
    shared=baseShared;
    text='[OSD]\r\nEnableOSD=0\r\nenableosd=1\r\n';
    assert.equal(await monitorOn(layout,true),null,'conflicting Global visibility');
    text='[OSD]\r\nEnableOSD=1\r\n[osd]\r\nZoomRatio=2\r\n';
    assert.equal(await monitorOn(layout,true),null,'repeated OSD sections cannot certify visibility');
    text='[OSD]\r\nEnableOSD=1\r\n';
    shared=baseShared+'[shared]\r\nflags=80000004\r\n';
    assert.equal(await monitorOn(layout,true),null,'conflicting Config flags');
    shared='[Shared]\r\n[Broken\r\nFlags=00000001\r\n';
    assert.equal(await monitorOn(layout,true),null,'malformed section must not certify visibility');
  });
  await operationCase('offline hide normalizes duplicate Global toggles but does not overwrite ambiguous Flags',async()=>{
    running=false;
    const hide=()=>setOverlayLayout('off',undefined,undefined,undefined,{visibilityOnly:true});
    text='[OSD]\r\nEnableOSD=0\r\nenableosd=1\r\n';
    shared=baseShared;
    assert.deepEqual(await hide(),{mode:'hidden'});
    assert.equal(rtssIniValue(text,'OSD','EnableOSD',true),'0');
    for (const before of [baseShared+'[shared]\r\nflags=80000004\r\n',
      '[Shared]\r\n[Broken\r\nFlags=00000001\r\n', '[Broken\r\n',
      '[ Shared ]\r\nFlags=00000001\r\n', '[Shared] ; existing\r\nFlags=00000001\r\n']) {
      shared=before;
      const start=calls.length;
      await assert.rejects(hide(),/Shared Flags 格式无效/);
      assert.equal(shared,before);
      assert(!calls.slice(start).some(c=>c.cmd==='fs.writeTextFileAtomic'&&c.args.path===sharedConfig));
    }
    shared='[Shared]\r\nOtherSetting=1\r\n';
    assert.deepEqual(await hide(),{mode:'hidden'});
    assert.equal(readRtssSharedFlags(shared),0);
    assert.equal(rtssIniValue(shared,'Shared','OtherSetting'),'1');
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
  await operationCase('live layout does not open OSD after the load host is replaced',async()=>{
    running=true;
    const birth=hostBirth, start=calls.length;
    let replaced=-1;
    rtssOwnerReplyHook=async cmd=>{
      if(cmd==='rtss.loadOverlay' && replaced<0){replaced=calls.length;hostBirth='99997';}
    };
    try {
      const result=await setOverlayLayout('J').then(()=>null,error=>error);
      assert(replaced>start);
      assert(!calls.slice(replaced).some(c=>['fs.writeTextFileAtomic','rtss.reloadProfiles','rtss.setOsdVisible'].includes(c.cmd)), 'the old load receipt must not authorize OSD changes on the replacement host');
      assert.match(String(result),/RTSS.*进程.*未确认/);
      assert.equal(rtssIniValue(text,'Settings','Layout'),'YeManOBS-JJ-1.ovl','the plugin already persisted its completed load');
      assert.deepEqual(await setOverlayLayout('J'),{mode:'live'});
      assert.equal(calls.slice(replaced).filter(c=>c.cmd==='rtss.setOsdVisible').length,1);
    } finally {hostBirth=birth;rtssOwnerReplyHook=null;}
  });
  await operationCase('live hide requires both OFF gates to belong to the same RTSS host',async()=>{
    const birth=hostBirth;
    try {
      for (const replaceAfter of ['rtss.reloadProfiles','rtss.setOsdVisible']) {
        running=true;
        hostBirth=birth;
        shared=baseShared;
        text='[OSD]\r\nEnableOSD=1\r\n';
        const start=calls.length;
        let replaced=false;
        rtssOwnerReplyHook=async cmd=>{
          if(cmd===replaceAfter && !replaced){replaced=true;hostBirth='99996';}
        };
        const result=await setOverlayLayout('off',undefined,undefined,undefined,{visibilityOnly:true}).then(value=>({value}),error=>({error}));
        assert(replaced);
        const visibility=calls.slice(start).filter(c=>c.cmd==='rtss.setOsdVisible');
        assert.equal(visibility.length,replaceAfter==='rtss.reloadProfiles'?0:1,'no OFF command may target the replacement host');
        assert('error' in result && /RTSS.*进程.*未确认/.test(String(result.error)),'a replacement cannot receive an old hide receipt');
        assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'0');
      }
    } finally {hostBirth=birth;rtssOwnerReplyHook=null;}
  });
  await operationCase('zoom edit decodes Windows config, preserves encoding intent and checks original content',async()=>{
    running=true;requireWindowsConfigRead=true;text='; 中文配置\r\n[OSD]\r\nZoomRatio=2\r\n[Other]\r\nKeep=原值\r\n';const original=text,start=calls.length;
    await setRtssZoom(4);assert.equal(await readRtssZoom(),4);
    const write=calls.slice(start).find(c=>c.cmd==='fs.writeTextFileAtomic');assert.equal(write?.args.textEncoding,'windows-config');assert.equal(write?.args.expectedContent,original);assert.equal(rtssIniValue(text,'Other','Keep'),'原值');
  });
  await operationCase('offline RTSS visibility writes only after Config is a file or confirmed missing',async()=>{
    running=false;
    const hide=()=>setOverlayLayout('off',undefined,undefined,undefined,{visibilityOnly:true});
    const configCalls=(start:number)=>calls.slice(start).filter(c=>c.args.path===sharedConfig);
    try {
      for (const attributes of ['error','directory'] as const) {
        sharedConfigAttributes=attributes;
        shared=baseShared;
        text='[OSD]\r\nEnableOSD=1\r\n';
        const start=calls.length;
        await assert.rejects(hide(),error=>{
          assert.deepEqual(configCalls(start).filter(c=>c.cmd==='fs.writeTextFileAtomic').map(c=>c.args.expectedContent),[], 'Config must not be written after ambiguous attributes');
          return /RTSS Config.*待确认/.test(String(error));
        });
        assert.deepEqual(configCalls(start).map(c=>[c.cmd,c.args.allowMissing]),[['fs.stat',true]]);
        assert.equal(shared,baseShared);
        assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'0','the independent Global OFF gate still closes');
      }
      sharedConfigAttributes='file';
      sharedConfigMissing=true;
      const start=calls.length;
      assert.deepEqual(await hide(),{mode:'hidden'});
      assert.deepEqual(configCalls(start).map(c=>c.cmd),['fs.stat','fs.writeTextFileAtomic','fs.readTextFile']);
      assert.equal(configCalls(start)[1].args.expectedContent,null);
      assert.equal(readRtssSharedFlags(shared),0);
    } finally {
      sharedConfigAttributes='file'; sharedConfigMissing=false;
    }
  });
  await operationCase('a host arriving during the offline visibility read blocks the Config write',async()=>{
    running=false;
    shared=baseShared;
    text='[OSD]\r\nEnableOSD=1\r\n';
    const start=calls.length;
    let arrival=-1;
    rtssOwnerReplyHook=async(cmd,args)=>{
      if(arrival<0 && cmd==='fs.readTextFile' && args.path===sharedConfig){arrival=calls.length;running=true;}
    };
    try {
      await assert.rejects(setOverlayLayout('off',undefined,undefined,undefined,{visibilityOnly:true}),error=>{
        assert(arrival>start);
        assert(!calls.slice(arrival).some(c=>c.cmd==='fs.writeTextFileAtomic' || c.cmd==='rtss.setOsdVisible'), 'an arriving host must not receive either an offline write or a live visibility command');
        return /RTSS 已启动.*可见性/.test(String(error));
      });
      assert.equal(calls[arrival].cmd,'proc.running');
      assert.equal(calls[arrival].args.maxAgeMs,undefined);
      assert.equal(shared,baseShared);
      assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'0');
    } finally {rtssOwnerReplyHook=null;running=false;}
  });
  await operationCase('offline hide does not confirm if RTSS appears during final power confirmation',async()=>{
    running=false;
    shared=baseShared;
    text='[OSD]\r\nEnableOSD=1\r\n';
    let saved=false, arrival=-1;
    rtssOwnerReplyHook=async(cmd,args)=>{
      if(cmd==='fs.readTextFile' && args.path===sharedConfig && readRtssSharedFlags(shared)===0x80000004) saved=true;
      if(saved && cmd==='power.lifecycle' && arrival<0){arrival=calls.length;running=true;}
    };
    try {
      const result=await setOverlayLayout('off',undefined,undefined,undefined,{visibilityOnly:true}).then(()=>null,error=>error);
      assert(arrival>=0,'RTSS must appear at the final power reply after both disk changes');
      assert.match(String(result),/RTSS.*启动.*实时隐藏未确认/);
      assert.deepEqual(calls.slice(arrival).map(c=>c.cmd),['proc.running']);
      assert.equal(calls[arrival].args.maxAgeMs,undefined);
      assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'0');
      assert.equal(readRtssSharedFlags(shared),0x80000004);
    } finally {rtssOwnerReplyHook=null;running=false;}
  });
  await operationCase('a host arriving during the offline zoom read blocks the Global write',async()=>{
    running=false;
    const original=text, start=calls.length;
    let arrival=-1;
    rtssOwnerReplyHook=async(cmd,args)=>{
      if(arrival<0 && cmd==='fs.readTextFile' && args.path.endsWith('Global')){arrival=calls.length;running=true;}
    };
    try {
      const result=await setRtssZoom(8).then(()=>null,error=>error);
      assert(arrival>start);
      const late=calls.slice(arrival);
      assert(!late.some(c=>['fs.writeTextFileAtomic','rtss.reloadProfiles','rtss.start'].includes(c.cmd)), 'an arriving host must block the stale offline Global write without switching to live commands');
      assert.match(String(result),/RTSS 已启动.*Global/);
      assert.deepEqual(late.map(c=>c.cmd),['proc.running']);
      assert.equal(late[0].args.maxAgeMs,undefined);
      assert.equal(text,original);
      await setRtssZoom(8);
      assert.equal(rtssIniValue(text,'OSD','ZoomRatio'),'8');
      assert.equal(calls.slice(arrival).filter(c=>c.cmd==='rtss.reloadProfiles').length,1,'a new live request reloads normally');
    } finally {rtssOwnerReplyHook=null;running=false;}
  });
  await operationCase('RTSS zoom edit distinguishes unavailable and missing Global before any write',async()=>{
    running=false;
    const start=calls.length, original=text;
    try {
      globalAttributesFail=true;
      await assert.rejects(setRtssZoom(4),/RTSS Global.*待确认/);
      globalAttributesFail=false;
      globalProfileMissing=true;
      await assert.rejects(setRtssZoom(4),/RTSS Global 配置不存在/);
      assert.equal(text,original);
      assert(!calls.slice(start).some(c=>['fs.writeTextFileAtomic','rtss.reloadProfiles','rtss.start'].includes(c.cmd)));
    } finally {globalAttributesFail=false;globalProfileMissing=false;}
  });
  await operationCase('stopped RTSS zoom saves only the profile without a live reload or starting RTSS',async()=>{
    running=false;failReload=true;text='[OSD]\r\nEnableOSD=0\r\nZoomRatio=2\r\n[Framerate]\r\nLimit=120\r\n';
    const start=calls.length;assert.deepEqual(await setRtssZoom(4),{mode:'saved'});
    assert.equal(rtssIniValue(text,'OSD','ZoomRatio'),'4');
    assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'0');assert.equal(rtssIniValue(text,'Framerate','Limit'),'120');
    assert(!calls.slice(start).some(c=>['rtss.reloadProfiles','rtss.loadOverlay','rtss.setOsdVisible','shell.hidden','shell.run'].includes(c.cmd)));
  });
  await operationCase('stopped RTSS layout save uses same decoded and encoding-preserving write path',async()=>{
    running=false;
    requireWindowsConfigRead=true;
    for (const [key, target, previous] of [
      ['W','YeManOBS-W-1.ovl','YeManOBS-L-1.ovl'],
      ['L','YeManOBS-L-1.ovl','YeManOBS-W-1.ovl'],
      ['J','YeManOBS-JJ-1.ovl','YeManOBS-W-1.ovl'],
    ] as const) {
      text=`; 中文模板\r\n[Settings]\r\nLayout=${previous}\r\n[Other]\r\nLayout=原值\r\n`;
      const original=text, start=calls.length;
      assert.deepEqual(await setOverlayLayout(key),{mode:'saved'});
      const effects=calls.slice(start);
      const preparation=effects.filter(c=>c.cmd==='rtss.prepareOverlay');
      assert.equal(preparation.length,1);
      assert.equal(preparation[0].args.offlineLayout,target,'offline save asks Native to repair only the selected YMCC layout');
      assert.equal(await readOverlayLayout(),target);
      const write=effects.find(c=>c.cmd==='fs.writeTextFileAtomic');
      assert.equal(write?.args.textEncoding,'windows-config');
      assert.equal(write?.args.expectedContent,original);
      assert.equal(rtssIniValue(text,'Other','Layout'),'原值');
      assert(!effects.some(c=>['rtss.start','rtss.loadOverlay','rtss.setOsdVisible','rtss.reloadProfiles'].includes(c.cmd)));
    }
  });
  await operationCase('atomic zoom write failure does not reload profiles or report success',async()=>{
    running=true;text='[OSD]\r\nZoomRatio=2\r\n';const original=text,reloads=completedReloads;rejectWrite=true;await assert.rejects(setRtssZoom(6),/原子写入失败/);assert.equal(text,original);assert.equal(completedReloads,reloads);
  });
  await operationCase('changed or vanished source is rejected without stale overwrite or profile reload',async()=>{
    running=true;text='[OSD]\r\nZoomRatio=2\r\n';const original=text,reloads=completedReloads;staleWrite=true;await assert.rejects(setRtssZoom(6),/CONFIG_TEXT_CHANGED/);staleWrite=false;configDisappears=true;await assert.rejects(setRtssZoom(6),/CONFIG_TEXT_SOURCE_MISSING/);assert.equal(text,original);assert.equal(completedReloads,reloads);
  });
  await operationCase('offline layout save does not treat unavailable attributes as confirmed absence',async()=>{
    running=false;
    const original=text;
    const layoutCalls=(start:number)=>calls.slice(start).filter(c=>c.args.path===cfg);
    try {
      for (const fault of ['error','directory'] as const) {
        layoutAttributes=fault;
        const start=calls.length;
        await assert.rejects(setOverlayLayout('J'),error=>{
          assert.deepEqual(layoutCalls(start).filter(c=>c.cmd==='fs.writeTextFileAtomic').map(c=>c.args.expectedContent),[], 'ambiguous layout attributes must not issue a create request');
          return /RTSS 布局配置状态待确认/.test(String(error));
        });
        assert.deepEqual(layoutCalls(start).map(c=>[c.cmd,c.args.allowMissing]),[['fs.stat',true]]);
        assert(!calls.slice(start).some(c=>c.args.path===sharedConfig || c.cmd==='rtss.setOsdVisible'));
        assert.equal(text,original);
      }
      layoutAttributes='missing';
      const start=calls.length;
      assert.deepEqual(await setOverlayLayout('J'),{mode:'saved'});
      assert.deepEqual(layoutCalls(start).map(c=>c.cmd),['fs.stat','fs.writeTextFileAtomic','fs.readTextFile']);
      assert.equal(layoutCalls(start)[1].args.expectedContent,null);
      assert.equal(rtssIniValue(text,'Settings','Layout'),'YeManOBS-JJ-1.ovl');
    } finally {layoutAttributes='file';}
  });
  await operationCase('a host arriving during the offline layout read blocks the layout write',async()=>{
    running=false;
    const original=text, start=calls.length;
    let arrival=-1;
    rtssOwnerReplyHook=async(cmd,args)=>{
      if(arrival<0 && cmd==='fs.readTextFile' && args.path===cfg){arrival=calls.length;running=true;}
    };
    try {
      const result=await setOverlayLayout('J').then(value=>({value}),error=>({error}));
      assert(arrival>start);
      assert(!calls.slice(arrival).some(c=>['fs.writeTextFileAtomic','rtss.loadOverlay','rtss.setOsdVisible'].includes(c.cmd)), 'an arriving host must block the stale offline layout write without switching to live commands');
      assert('error' in result && /RTSS 已启动.*布局/.test(String(result.error)));
      assert.equal(calls[arrival].cmd,'proc.running');
      assert.equal(calls[arrival].args.maxAgeMs,undefined);
      assert.equal(text,original);
    } finally {rtssOwnerReplyHook=null;running=false;}
  });
  await operationCase('offline layout cannot certify an offline save if RTSS arrives at final confirmation',async()=>{
    for(const layout of ['J','off'] as const){
      running=false;
      text='[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n[OSD]\r\nEnableOSD=1\r\n';
      shared=baseShared;
      const target=layout==='J'?'YeManOBS-JJ-1.ovl':'Empty.ovl';
      let layoutReadBack=false,arrival=-1;
      rtssOwnerReplyHook=async(cmd,args)=>{
        if(cmd==='fs.readTextFile'&&args.path===cfg&&rtssIniValue(text,'Settings','Layout')===target)layoutReadBack=true;
        if(layoutReadBack&&cmd==='power.lifecycle'&&arrival<0){arrival=calls.length;running=true;}
      };
      try {
        const result=await setOverlayLayout(layout).then(()=>null,error=>error);
        assert(arrival>=0,'RTSS must arrive after the layout was saved and read back');
        assert.match(String(result),/RTSS.*启动.*布局.*未确认/);
        assert.equal(rtssIniValue(text,'Settings','Layout'),target);
        assert.deepEqual(calls.slice(arrival).map(c=>[c.cmd,c.args.maxAgeMs]),[['proc.running',undefined]]);
      } finally {rtssOwnerReplyHook=null;}
      assert.deepEqual(await setOverlayLayout(layout),{mode:'live'});
    }
    running=false;
  });
  await operationCase('offline layout readback stays bound to the written file after discovery becomes unavailable',async()=>{
    running=false;
    const original=text, start=calls.length;
    let afterWrite=-1;
    atomicReplyHook=async()=>{afterWrite=calls.length;rtssDiscoveryUnavailable=true;};
    try {
      assert.deepEqual(await setOverlayLayout('L'),{mode:'saved'});
      const write=calls.slice(start).find(c=>c.cmd==='fs.writeTextFileAtomic'&&c.args.path===cfg);
      assert.equal(write?.args.expectedContent,original);
      assert(afterWrite>start);
      const readback=calls[afterWrite];
      assert.equal(readback?.cmd,'fs.readTextFile');
      assert.equal(readback.args.path,write?.args.path);
      assert.equal(readback.args.textEncoding,'windows-config');
      assert.equal(rtssIniValue(text,'Settings','Layout'),'YeManOBS-L-1.ovl');
    } finally {atomicReplyHook=null;rtssDiscoveryUnavailable=false;}
  });
  await operationCase('duplicate Layout is not a selected or empty layout',async()=>{
    for (const first of ['Empty.ovl','']) {
      text=`[Settings]\r\nLayout=${first}\r\n[settings]\r\nlayout=YeManOBS-JJ-1.ovl\r\n`;
      await assert.rejects(readOverlayLayout(),/RTSS.*Layout.*重复/);
      await assert.rejects(monitorOn(),/RTSS.*Layout.*重复/);
    }
    text='[Settings]\r\nLayout=\r\n[Other]\r\nLayout=unused.ovl\r\n';
    assert.equal(await readOverlayLayout(),'');
    assert.equal(await monitorOn(),false);
  });
  await operationCase('ambiguous Settings sections do not certify a layout or authorize an offline layout write',async()=>{
    running=false;
    for (const original of ['[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n[settings]\r\nOtherSetting=1\r\n',
      '[ Settings ]\r\nLayout=YeManOBS-W-1.ovl\r\n', '[Settings] ; existing\r\nLayout=YeManOBS-W-1.ovl\r\n']) {
      text=original;
      const start=calls.length;
      await assert.rejects(readOverlayLayout(),/RTSS.*Settings.*段/);
      await assert.rejects(setOverlayLayout('J'),/RTSS.*Settings.*段/);
      assert.equal(text,original);
      assert(!calls.slice(start).some(c=>c.cmd==='fs.writeTextFileAtomic'&&c.args.path===cfg));
    }
  });
  await operationCase('saved layout cannot confirm a matching first key if another Layout appears',async()=>{
    running=false;
    text='[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n[OSD]\r\nEnableOSD=0\r\n';
    const start=calls.length;
    atomicReplyHook=async()=>{text+='[settings]\r\nlayout=Empty.ovl\r\n';};
    try {
      await assert.rejects(setOverlayLayout('J'),/RTSS.*读回/);
      assert.equal(rtssIniValue(text,'Settings','Layout'),'YeManOBS-JJ-1.ovl');
      assert.equal(calls.slice(start).filter(c=>c.cmd==='fs.writeTextFileAtomic').length,1);
      assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'0');
    } finally {atomicReplyHook=null;}
  });
  await operationCase('saved layout cannot report success when the atomic writer did not persist the target',async()=>{
    running=false;text='[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n';ignoreWrite=true;await assert.rejects(setOverlayLayout('J'),/RTSS.*读回/);assert.equal(rtssIniValue(text,'Settings','Layout'),'YeManOBS-W-1.ovl');
  });
  await operationCase('a new Settings section without Layout still invalidates offline write readback',async()=>{
    running=false;text='[Settings]\r\nLayout=YeManOBS-W-1.ovl\r\n[OSD]\r\nEnableOSD=0\r\n';
    atomicReplyHook=async()=>{text+='[settings]\r\nOtherSetting=1\r\n';};
    try {
      await assert.rejects(setOverlayLayout('J'),/RTSS.*读回/);
      assert.equal(rtssIniValue(text,'OSD','EnableOSD'),'0');
    } finally {atomicReplyHook=null;}
  });
  await operationCase('live layout keeps its original RTSS process through preparation',async()=>{
    const birth=hostBirth;
    running=true;
    for(const phase of ['foreign','replacement']){
      const start=calls.length;
      if(phase==='foreign')hostImageOverride='D:\\Other RTSS\\RTSS.exe';
      else rtssOwnerReplyHook=async cmd=>{if(cmd==='rtss.prepareOverlay')hostBirth='93622';};
      try {
        await assert.rejects(setOverlayLayout('L'),/RTSS.*进程.*(待确认|未确认)/);
        const effects=calls.slice(start).filter(c=>['rtss.prepareExclusions','rtss.prepareOverlay','rtss.loadOverlay','rtss.setOsdVisible','fs.writeTextFileAtomic'].includes(c.cmd));
        assert(!effects.some(c=>['rtss.loadOverlay','rtss.setOsdVisible','fs.writeTextFileAtomic'].includes(c.cmd)));
        if(phase==='foreign'){
          assert.deepEqual(effects,[]);
          assert(!calls.slice(start).some(c=>c.cmd==='rtss.reloadProfiles'));
        }
      } finally {hostImageOverride=undefined;hostBirth=birth;rtssOwnerReplyHook=null;}
    }
    assert.deepEqual(await setOverlayLayout('L'),{mode:'live'});
  });
  await operationCase('live zoom rejects a different RTSS installation before editing Global',async()=>{
    running=true;
    const before=text, start=calls.length;
    hostImageOverride='D:/Other RTSS/RTSS.exe';
    try {
      const result=await setRtssZoom(9).then(()=>null,error=>error);
      assert(!calls.slice(start).some(c=>c.cmd==='fs.writeTextFileAtomic'||c.cmd==='rtss.reloadProfiles'), 'foreign host must not authorize a local write or reload');
      assert.match(String(result),/RTSS.*进程.*待确认/);
      assert.equal(text,before);
    } finally {hostImageOverride=undefined;}
  });
  await operationCase('live zoom does not dispatch reload if RTSS is replaced during the write',async()=>{
    running=true;
    const birth=hostBirth, start=calls.length;
    atomicReplyHook=async()=>{hostBirth='99998';};
    try {
      await assert.rejects(setRtssZoom(10),/RTSS.*进程.*未确认/);
      assert.equal(rtssIniValue(text,'OSD','ZoomRatio'),'10');
      assert.equal(calls.slice(start).filter(c=>c.cmd==='fs.writeTextFileAtomic').length,1);
      assert(!calls.slice(start).some(c=>c.cmd==='rtss.reloadProfiles'));
    } finally {hostBirth=birth;atomicReplyHook=null;}
  });
  await operationCase('live zoom does not confirm a same-PID replacement after reload',async()=>{
    running=true;
    const birth=hostBirth, start=calls.length;
    rtssOwnerReplyHook=async cmd=>{if(cmd==='rtss.reloadProfiles'){rtssOwnerReplyHook=null;hostBirth='99999';}};
    try {
      await assert.rejects(setRtssZoom(9),/RTSS.*进程.*未确认/);
      assert.equal(calls.slice(start).filter(c=>c.cmd==='rtss.reloadProfiles').length,1);
      assert.equal(rtssIniValue(text,'OSD','ZoomRatio'),'9','the saved preference is not rolled back');
      await setRtssZoom(9);
      assert.equal(calls.slice(start).filter(c=>c.cmd==='rtss.reloadProfiles').length,2);
      assert.equal(calls.slice(start).filter(c=>c.cmd==='fs.writeTextFileAtomic').length,1);
    } finally {hostBirth=birth;rtssOwnerReplyHook=null;}
  });
  await operationCase('duplicate ZoomRatio does not look current and an explicit edit normalizes it',async()=>{
    running=false;
    text='[OSD]\r\nZoomRatio=7\r\nzoomratio=2\r\n[Other]\r\nZoomRatio=3\r\n';
    const original=text, start=calls.length;
    const initial=await readRtssZoom();
    await setRtssZoom(7);
    assert.equal(initial,5,'ambiguous zoom uses the existing invalid-value default');
    assert.equal(rtssIniValue(text,'OSD','ZoomRatio',true),'7');
    assert.equal(rtssIniValue(text,'Other','ZoomRatio'),'3');
    const writes=calls.slice(start).filter(c=>c.cmd==='fs.writeTextFileAtomic');
    assert.equal(writes.length,1);
    assert.equal(writes[0].args.expectedContent,original);
    assert.equal(await readRtssZoom(),7);
  });
  await operationCase('zoom cannot confirm a duplicate added by the live reload',async()=>{
    running=true;
    text='[OSD]\r\nZoomRatio=2\r\n';
    rtssOwnerReplyHook=async cmd=>{
      if(cmd==='rtss.reloadProfiles') text+='[osd]\r\nzoomratio=2\r\n';
    };
    try {
      await assert.rejects(setRtssZoom(7),/RTSS.*读回/);
      assert.equal(rtssIniValue(text,'OSD','ZoomRatio'),'7','the first key matches but cannot prove the result');
    } finally {rtssOwnerReplyHook=null;}
  });
  await operationCase('ambiguous OSD sections do not authorize zoom writes or live reloads',async()=>{
    running=true;
    for (const original of ['[OSD]\r\nZoomRatio=2\r\n[osd]\r\nEnableOSD=1\r\n',
      '[ OSD ]\r\nZoomRatio=2\r\n', '[OSD] ; existing\r\nZoomRatio=2\r\n']) {
      text=original;
      const start=calls.length;
      await assert.rejects(readRtssZoom(),/RTSS.*OSD.*段/);
      await assert.rejects(setRtssZoom(7),/RTSS.*OSD.*段/);
      assert.equal(text,original);
      assert(!calls.slice(start).some(c=>c.cmd==='fs.writeTextFileAtomic'||c.cmd==='rtss.reloadProfiles'));
    }
  });
  await operationCase('a new OSD section without a zoom key still invalidates the reload readback',async()=>{
    running=true;text='[OSD]\r\nZoomRatio=2\r\n';
    rtssOwnerReplyHook=async cmd=>{if(cmd==='rtss.reloadProfiles')text+='[osd]\r\nEnableOSD=1\r\n';};
    try {await assert.rejects(setRtssZoom(7),/RTSS.*读回/);}
    finally {rtssOwnerReplyHook=null;}
  });
  await operationCase('zoom cannot report success when reloaded configuration disagrees with requested ratio',async()=>{
    running=true;text='[OSD]\r\nZoomRatio=2\r\n';reloadWritesBack=true;await assert.rejects(setRtssZoom(6),/RTSS.*读回/);assert.equal(await readRtssZoom(),2);
  });
  await operationCase('a competing Global change during the zoom write reply blocks live reload',async()=>{
    running=true;text='[OSD]\r\nZoomRatio=2\r\n';
    const start=calls.length;
    atomicReplyHook=async()=>{text='[OSD]\r\nZoomRatio=3\r\n';};
    try {await assert.rejects(setRtssZoom(7),/RTSS.*读回/);}
    finally {atomicReplyHook=null;}
    assert.equal(rtssIniValue(text,'OSD','ZoomRatio'),'3');
    assert.deepEqual(calls.slice(start).filter(c=>c.cmd==='fs.writeTextFileAtomic'||c.cmd==='rtss.reloadProfiles').map(c=>c.cmd),['fs.writeTextFileAtomic']);
  });
  await operationCase('offline zoom cannot confirm live application if RTSS starts at final power confirmation',async()=>{
    for(const matching of [false,true]){
      running=false;text=`[OSD]\r\nZoomRatio=${matching?7:2}\r\n`;
      const start=calls.length;
      let readBack=false, arrived=false, reads=0;
      rtssOwnerReplyHook=async(cmd,args)=>{
        if(cmd==='fs.readTextFile'&&args.path.endsWith('Global')&&++reads===2)readBack=true;
        if(readBack&&cmd==='power.lifecycle'&&!arrived){arrived=true;running=true;}
      };
      try {await assert.rejects(setRtssZoom(7),/RTSS.*启动.*实时.*未确认/);}
      finally {rtssOwnerReplyHook=null;}
      assert(arrived);
      assert.equal(rtssIniValue(text,'OSD','ZoomRatio'),'7');
      const effects=()=>calls.slice(start).filter(c=>['fs.writeTextFileAtomic','rtss.reloadProfiles','rtss.start'].includes(c.cmd)).map(c=>c.cmd);
      const saved=matching?[]:['fs.writeTextFileAtomic'];
      assert.deepEqual(effects(),saved);
      assert.deepEqual(await setRtssZoom(7),{mode:'live'});
      assert.deepEqual(effects(),[...saved,'rtss.reloadProfiles']);
    }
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
  for (const operation of ['layout', 'zoom'] as const) {
    await operationCase(`live ${operation} rejects a host replacement during final power confirmation`,async()=>{
      running=true;
      const birth=hostBirth;
      let applied=false, replacedAt=-1;
      rtssOwnerReplyHook=async cmd=>{
        if(cmd===(operation==='layout'?'rtss.setOsdVisible':'rtss.reloadProfiles')) applied=true;
        if(applied && cmd==='power.lifecycle' && replacedAt<0){replacedAt=calls.length;hostBirth='99995';}
      };
      try {
        const apply=()=>operation==='layout'?setOverlayLayout('J'):setRtssZoom(9);
        const result=await apply().then(()=>null,error=>error);
        assert(replacedAt>=0,'the final power reply must be reached after the live operation');
        assert.match(String(result),/RTSS.*进程.*未确认/);
        assert.deepEqual(calls.slice(replacedAt).map(c=>c.cmd),['proc.identities']);
        assert.equal(operation==='layout'?rtssIniValue(text,'Settings','Layout'):rtssIniValue(text,'OSD','ZoomRatio'),operation==='layout'?'YeManOBS-JJ-1.ovl':'9');
        await apply();
      } finally {hostBirth=birth;rtssOwnerReplyHook=null;}
    });
  }
  if(process.env.YMCC_RTSS_CONFIG_RESULT){const {writeFileSync}=await import('node:fs');writeFileSync(process.env.YMCC_RTSS_CONFIG_RESULT,JSON.stringify({ok:operationCases.every(c=>c.ok),cases:operationCases},null,2),{flag:'wx'});}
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
