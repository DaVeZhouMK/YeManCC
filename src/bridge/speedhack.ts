// OpenSpeedy game-speed bridge. Each operation owns one PowerShell client
// transaction, while the target DLL stays injected for the lifetime of the
// target process. Changing a factor must not be treated as a new injection.
import { fs, shell, proc, powerLifecycle, type ShellCleanupReceipt, type ShellIntentAdmission } from './api';
import { IpcRemoteError, on } from './ipc';
import { beginSharedPowerLifecycleReadback, captureSharedPowerPublicationPermit, getSharedPowerLifecycle, onSharedPowerLifecycle, isSharedPowerLifecycleAdmitted, type SharedPowerLifecycleSnapshot } from './powerLifecycleState';
import { detectGame, getCurrentGame, isGameStatusCurrent, subscribeGameStatus, subscribeGameTargetReadiness, type DetectedGame } from './gamedetect';

export const OPENSPEEDY_DIR = 'C:\\SOFT\\YeMan\\PowerControl\\OpenSpeedy';
export const SPEED_PRESETS = [0.5, 0.8, 1, 1.2, 1.5, 2, 4, 8];
const LOG_PATH = 'C:\\SOFT\\YeMan\\PowerControl\\speedhack.log';
const BLOCKLIST_PATH = 'C:\\SOFT\\YeMan\\PowerControl\\speedhack-blocklist.txt';
const LOG_KEEP_BYTES = 350_000;
const LOG_TRIM_AT_BYTES = 500_000;
const speedDiagnosticSession = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const POST_RESET_PROBE_DELAYS_MS = [250, 1000, 3000] as const;

export interface SpeedResult {
  ok: boolean;
  msgs: string[];
  skipped?: boolean;
  safeFallback?: boolean;
  reason?:
    | 'blocked_target'
    | 'bridge_conflict'
    | 'invalid_factor'
    | 'operation_failed'
    | 'valve_no_target'
    | 'valve_target_mismatch'
    | 'stale_target'
    | 'unconfirmed';
}

export interface SpeedTargetIdentity {
  pid: number;
  identityGeneration?: number;
  processCreated?: string;
  name?: string;
  title?: string;
  path?: string;
}

const speedOperationTail: { current: Promise<unknown> } = { current: Promise.resolve() };
const speedLogTail: { current: Promise<void> } = { current: Promise.resolve() };

function enqueueSpeedOperation<T>(operation: () => Promise<T>): Promise<T> {
  const run = speedOperationTail.current.then(operation, operation);
  speedOperationTail.current = run.then(() => undefined, () => undefined);
  return run;
}

export function isMinecraftTarget(
  target: Pick<SpeedTargetIdentity, 'name' | 'title'> | null | undefined,
): boolean {
  if (!target) return false;
  const text = [target.name, target.title]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
    .toLowerCase();
  const processName = (target.name || '').replace(/\.exe$/i, '').trim();
  return /minecraft|minecraftdungeons|lwjgl|\.minecraft[\\/]/i.test(text) ||
    /^(?:java|javaw|minecraft\.windows|dungeons|dungeons-win64-shipping)$/i.test(processName);
}

async function blockedTargetReason(
  target: Pick<SpeedTargetIdentity, 'name' | 'title'> | null | undefined,
): Promise<string | null> {
  if (isMinecraftTarget(target)) return 'minecraft-or-java';
  if (!target) return null;
  try {
    const present = await fs.exists(BLOCKLIST_PATH, 1500);
    // Absence disables only the optional custom list. An unavailable or changing
    // list cannot authorize an operation; every explicit request reads it again.
    if (present === false) return await fs.exists(BLOCKLIST_PATH, 1500) === false ? null : 'custom-blocklist-changed';
    if (present !== true) return 'custom-blocklist-unavailable';
    const read = () => fs.readTextFile(BLOCKLIST_PATH, 1 << 20, { bounded: true, timeoutMs: 1500 });
    const text = await read();
    // The range receipt checks complete UTF-8 byte length. Replacement characters,
    // unpaired surrogates and binary controls also cannot form trustworthy rules.
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffd]|[\ud800-\udfff]/u.test(text)) return 'custom-blocklist-invalid';
    if (text !== await read()) return 'custom-blocklist-changed';
    const identity = [target.name, target.title]
      .filter((value): value is string => typeof value === 'string')
      .join(' ')
      .toLowerCase();
    const processName = (target.name || '').toLowerCase();
    const entries = text
      .split(/\r?\n/)
      .map((line) => line.replace(/#.*$/, '').trim().toLowerCase())
      .filter(Boolean);
    return entries.find((entry) => identity.includes(entry) || processName === entry) || null;
  } catch {
    return 'custom-blocklist-unavailable';
  }
}

async function log(message: string): Promise<void> {
  const write = async () => {
    try {
      const line = `${new Date().toISOString().replace('T', ' ').slice(0, 23)}  ${message}\n`;
      const existing = await fs.exists(LOG_PATH) ? await fs.readTextFile(LOG_PATH) : '';
      const content = existing.length > LOG_TRIM_AT_BYTES
        ? existing.slice(-LOG_KEEP_BYTES) + line
        : existing + line;
      await fs.writeTextFile(LOG_PATH, content);
    } catch {
      // Logging must never block or fail a game operation.
    }
  };
  const current = speedLogTail.current.then(write, write);
  speedLogTail.current = current.then(() => undefined, () => undefined);
  return current;
}

function escapePowerShell(value: string): string {
  return value.replace(/'/g, "''");
}

// OpenSpeedy bridge builds differ in GETSPEED output: some return only OK,
// while others append the numeric factor. SETSPEED remains authoritative;
// validate the optional numeric readback when it is present.
const bridgeSpeedReadback = `
function Test-OptionalSpeedReadback([string]$response, [double]$expected) {
  $parts = @($response -split '\\s+')
  if ($parts.Count -lt 2) { return $true }
  $actual = 0.0
  $parsed = [double]::TryParse($parts[1], [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$actual)
  return $parsed -and [Math]::Abs($actual - $expected) -le 0.001
}
`;

// The bundled bridge currently answers ISENABLED optimistically on older
// builds. Read the DLL's per-PID file mapping directly instead. The mapping is
// created by speedpatch.dll during DLL_PROCESS_ATTACH and is the same flag
// consumed by the hook when deciding whether to scale time.
const targetStateProbe = `
$mapProbe = @'
using System;
using System.Runtime.InteropServices;
public static class YeManOpenSpeedyMapProbe {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern IntPtr OpenFileMapping(uint desiredAccess, bool inheritHandle, string name);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern IntPtr MapViewOfFile(IntPtr mapping, uint desiredAccess, uint offsetHigh, uint offsetLow, UIntPtr bytes);
  [DllImport("kernel32.dll", SetLastError = true)]
  [return: MarshalAs(UnmanagedType.Bool)]
  public static extern bool UnmapViewOfFile(IntPtr address);
  [DllImport("kernel32.dll", SetLastError = true)]
  [return: MarshalAs(UnmanagedType.Bool)]
  public static extern bool CloseHandle(IntPtr handle);
}
'@
Add-Type -TypeDefinition $mapProbe -ErrorAction SilentlyContinue
$gameValveTargetPath = 'C:\SOFT\YeMan\PowerControl\game-target.json'
function Read-GameValveIdentity {
  try {
    if (-not (Test-Path -LiteralPath $gameValveTargetPath)) { return $null }
    $snapshot = Get-Content -LiteralPath $gameValveTargetPath -Raw -ErrorAction Stop | ConvertFrom-Json
    $snapshotPid = [int]$snapshot.pid
    $snapshotCreated = [UInt64]$snapshot.processCreated
    $snapshotGeneration = [UInt64]$snapshot.generation
    $age = [DateTimeOffset]::Now.ToUnixTimeMilliseconds() - [Int64]$snapshot.lastSeen
    if (-not $snapshot.valid -or $snapshotPid -le 0 -or $snapshotCreated -le 0 -or
        $snapshotGeneration -le 0 -or $age -lt 0 -or $age -gt 10000) { return $null }
    return @{ pid = $snapshotPid; processCreated = $snapshotCreated; identityGeneration = [UInt64]$snapshot.identityGeneration }
  } catch {
    return $null
  }
}
function Test-TrackedProcessIdentity([int]$targetPid, [UInt64]$expectedCreated) {
  if ($expectedCreated -le 0) { return $false }
  try {
    $targetProcess = Get-Process -Id $targetPid -ErrorAction Stop
    $actualCreated = [UInt64]$targetProcess.StartTime.ToFileTimeUtc()
    return $actualCreated -eq $expectedCreated
  } catch {
    return $false
  }
}
function Test-TargetIdentity([int]$targetPid, [UInt64]$expectedCreated) {
  if (-not (Test-TrackedProcessIdentity $targetPid $expectedCreated)) { return $false }
  $valve = Read-GameValveIdentity
  return ($valve -and $valve.pid -eq $targetPid -and $valve.processCreated -eq $expectedCreated -and
    (-not $script:ymccExpectedIdentityGeneration -or $valve.identityGeneration -eq $script:ymccExpectedIdentityGeneration))
}
function Test-TargetEnabled([int]$targetPid) {
  $map = [YeManOpenSpeedyMapProbe]::OpenFileMapping(0x0004, $false, "OpenSpeedy.$targetPid")
  if ($map -eq [IntPtr]::Zero) { return $false }
  $view = [IntPtr]::Zero
  try {
    # dwNumberOfBytesToMap=0 maps the complete one-byte mapping and avoids
    # PowerShell converting an Int32 into the P/Invoke UIntPtr parameter.
    $view = [YeManOpenSpeedyMapProbe]::MapViewOfFile($map, 0x0004, 0, 0, [UIntPtr]::Zero)
    if ($view -eq [IntPtr]::Zero) { return $false }
    return [Runtime.InteropServices.Marshal]::ReadByte($view) -ne 0
  } finally {
    if ($view -ne [IntPtr]::Zero) { [void][YeManOpenSpeedyMapProbe]::UnmapViewOfFile($view) }
    [void][YeManOpenSpeedyMapProbe]::CloseHandle($map)
  }
}

function Get-TargetMappingState([int]$targetPid) {
  $map = [YeManOpenSpeedyMapProbe]::OpenFileMapping(0x0004, $false, "OpenSpeedy.$targetPid")
  if ($map -eq [IntPtr]::Zero) { return 'missing' }
  $view = [IntPtr]::Zero
  try {
    $view = [YeManOpenSpeedyMapProbe]::MapViewOfFile($map, 0x0004, 0, 0, [UIntPtr]::Zero)
    if ($view -eq [IntPtr]::Zero) { return 'invalid' }
    return $(if ([Runtime.InteropServices.Marshal]::ReadByte($view) -ne 0) { 'enabled' } else { 'disabled' })
  } finally {
    if ($view -ne [IntPtr]::Zero) { [void][YeManOpenSpeedyMapProbe]::UnmapViewOfFile($view) }
    [void][YeManOpenSpeedyMapProbe]::CloseHandle($map)
  }
}

function Write-TargetSnapshot([string]$stage, [int]$targetPid) {
  try {
    $targetProcess = Get-Process -Id $targetPid -ErrorAction Stop
    $startUtcTicks = 0
    $uptimeMs = -1
    $cpuMs = -1
    $threads = -1
    $handles = -1
    $workingSet = -1
    $privateBytes = -1
    $windowHandle = 0
    $sessionId = -1
    try {
      $startUtc = $targetProcess.StartTime.ToUniversalTime()
      $startUtcTicks = $startUtc.Ticks
      $uptimeMs = [Math]::Max(0, [Math]::Round(([DateTime]::UtcNow - $startUtc).TotalMilliseconds))
    } catch {}
    try { $cpuMs = [Math]::Round($targetProcess.TotalProcessorTime.TotalMilliseconds) } catch {}
    try { $threads = $targetProcess.Threads.Count } catch {}
    try { $handles = $targetProcess.HandleCount } catch {}
    try { $workingSet = $targetProcess.WorkingSet64 } catch {}
    try { $privateBytes = $targetProcess.PrivateMemorySize64 } catch {}
    try { $windowHandle = $targetProcess.MainWindowHandle.ToInt64() } catch {}
    try { $sessionId = $targetProcess.SessionId } catch {}
    [Console]::Out.WriteLine(
      'TARGET_SNAPSHOT:' + $stage +
      '|pid=' + $targetPid +
      '|startUtcTicks=' + $startUtcTicks +
      '|uptimeMs=' + $uptimeMs +
      '|cpuMs=' + $cpuMs +
      '|threads=' + $threads +
      '|handles=' + $handles +
      '|workingSet=' + $workingSet +
      '|privateBytes=' + $privateBytes +
      '|windowHandle=' + $windowHandle +
      '|sessionId=' + $sessionId
    )
  } catch {
    [Console]::Out.WriteLine('TARGET_SNAPSHOT:' + $stage + '|pid=' + $targetPid + '|state=missing|errorType=' + $_.Exception.GetType().Name)
  }
}
`;

type SpeedOperation = { kind: 'apply'; factor: number } | { kind: 'clear' };

export type SpeedOperationSource = 'user-factor' | 'user-reset' | 'target-change' | 'unknown';
// Optional caller admission; the original owner retains its queue and exact game lease.
export interface SpeedOperationAdmission {generation:number;notificationSequence?:number;suspendSerial?:number;publicationRevision?:number;nativePeer?:ShellIntentAdmission['expectedMirrorPeer'];checkpoint:()=>Promise<void>;}

type SpeedRequestContext = {
  id: number;
  source: SpeedOperationSource;
  requestedAt: number;
  intentEpoch: number;
  admission?: SpeedOperationAdmission;
  recoverUnsubmittedCleanup?: boolean;
};

type SpeedSession = {
  target: SpeedTargetIdentity;
  enabled: boolean;
  factor: number;
  appliedAt: number;
  firstAppliedAt: number;
  operationCount: number;
  factorHistory: number[];
};

let speedSession: SpeedSession | null = null;
// Ownership of a possibly-dispatched transaction is not a successful speed state.
type SpeedCleanupLease = {id:number;target:SpeedTargetIdentity;resetConfirmed?:boolean};
type SpeedCleanupWake = {lease:SpeedCleanupLease|SpeedSession;generation:number;sequence?:number;suspendSerial?:number;admissionRevision:number};
type InterruptedSpeedCleanupWake = SpeedCleanupWake & {requiresNewSuspend:boolean};
let speedCleanupLease:SpeedCleanupLease|null=null;
let speedCleanupTask:Promise<SpeedResult>|null=null;
let stopSpeedGame:(()=>void)|null=null,stopSpeedWake:(()=>void)|null=null,stopSpeedReadiness:(()=>void)|null=null;
let automaticCleanupAttempted=false;
const lastCleanupWakeByLease=new WeakMap<SpeedCleanupWake['lease'],number>();
const possiblyDispatchedCleanup=new WeakSet<SpeedCleanupWake['lease']>();
const pendingCleanupCompletions=new WeakMap<SpeedCleanupWake['lease'],ShellCleanupReceipt>();
const recoveredCleanupCompletions=new Map<string,ShellCleanupReceipt>();
let pendingCleanupWake:SpeedCleanupWake|null=null, interruptedCleanupWake:InterruptedSpeedCleanupWake|null=null;
let activeCleanupRead:{wake:SpeedCleanupWake;controller:AbortController}|null=null;
const retiredCleanupWake = Symbol('retired-cleanup-wake-before-dispatch');
const unknownCleanupInventory = Symbol('unknown-cleanup-inventory-before-dispatch');
const retiredManualSpeedPower = Symbol('retired-manual-speed-power-before-dispatch');
const speedPowerUnavailable = (): SpeedResult => ({ok:false,reason:'unconfirmed',msgs:['等待电源就绪后重试变速操作']});
export function captureSpeedActionAdmission(ownsTarget: () => boolean): (SpeedOperationAdmission & { current: () => boolean }) | null {
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) return null;
  const {powerPublicationRevision:publicationRevision, powerScope:[generation,suspendSerial,notificationSequence]} = permit.wire;
  const current = () => permit.current() && ownsTarget();
  return {generation,suspendSerial,notificationSequence,publicationRevision,current,checkpoint:async () => {
    if (!current()) throw retiredManualSpeedPower;
    const accept = beginSharedPowerLifecycleReadback();
    const state = await powerLifecycle.get().catch(() => null);
    accept(state);
    if (!current() || !state || state.known !== true || !isSharedPowerLifecycleAdmitted(state) ||
        state.generation !== generation || state.suspendSerial !== suspendSerial ||
        state.observedNotificationSequence !== notificationSequence || state.publicationRevision !== publicationRevision) throw retiredManualSpeedPower;
  }};
}
async function captureManualSpeedPower(bindPublication = true): Promise<SpeedOperationAdmission|null> {
  // Ready can return with the same Native identifiers after a local revocation.
  let admissionRevision = getSharedPowerLifecycle()?.admissionRevision;
  let publicationRevision = bindPublication ? getSharedPowerLifecycle()?.publicationRevision : undefined;
  const read = async () => {
    if (admissionRevision !== undefined && getSharedPowerLifecycle()?.admissionRevision !== admissionRevision) return null;
    const acceptReadback = beginSharedPowerLifecycleReadback();
    const state = await powerLifecycle.get().catch(() => null);
    acceptReadback(state);
    const current = getSharedPowerLifecycle();
    if (!state || !current || state.known !== true || current.known !== true ||
        !isSharedPowerLifecycleAdmitted(state) || !isSharedPowerLifecycleAdmitted(current) ||
        (admissionRevision !== undefined && current.admissionRevision !== admissionRevision) ||
        (publicationRevision !== undefined && current.publicationRevision !== publicationRevision) ||
        state.publicationRevision === undefined || current.publicationRevision !== state.publicationRevision ||
        current.suspendSerial === undefined || current.observedNotificationSequence === undefined ||
        current.generation !== state.generation || current.suspendSerial !== state.suspendSerial ||
        current.observedNotificationSequence !== state.observedNotificationSequence) return null;
    admissionRevision = current.admissionRevision;
    if (bindPublication) publicationRevision = current.publicationRevision;
    return current;
  };
  const power = await read();
  if (!power || !isSharedPowerLifecycleAdmitted(power) || !Number.isSafeInteger(power.generation) || power.generation <= 0) return null;
  const {generation, observedNotificationSequence: notificationSequence, suspendSerial} = power;
  return {generation, notificationSequence, suspendSerial, publicationRevision, checkpoint: async () => {
    const fresh = await read();
    if (!fresh || !isSharedPowerLifecycleAdmitted(fresh) || fresh.generation !== generation ||
        fresh.observedNotificationSequence !== notificationSequence || fresh.suspendSerial !== suspendSerial) throw retiredManualSpeedPower;
  }};
}
function normalizedSpeedPath(value:string|undefined){return (value||'').replace(/\//g,'\\').toLowerCase();}
function currentSpeedCleanupTarget():SpeedTargetIdentity|null{return speedCleanupLease?.target||speedSession?.target||null;}
function releaseSpeedObservations(){if(currentSpeedCleanupTarget())return;stopSpeedGame?.();stopSpeedWake?.();stopSpeedReadiness?.();stopSpeedGame=stopSpeedWake=stopSpeedReadiness=null;pendingCleanupWake=interruptedCleanupWake=null;}
function cleanupWakeNativeScope(wake:SpeedCleanupWake,power:SharedPowerLifecycleSnapshot|null):boolean {
 return isSharedPowerLifecycleAdmitted(power)&&power?.generation===wake.generation&&power.observedNotificationSequence===wake.sequence&&power.suspendSerial===wake.suspendSerial;
}
function cleanupWakeCurrent(wake:SpeedCleanupWake,power:SharedPowerLifecycleSnapshot|null):boolean {
 return cleanupWakeNativeScope(wake,power)&&(power?.admissionRevision??0)===wake.admissionRevision;
}
async function readCleanupWake<T>(wake:SpeedCleanupWake,read:(signal:AbortSignal)=>Promise<T>):Promise<T>{
 if(!cleanupWakeCurrent(wake,getSharedPowerLifecycle()))throw retiredCleanupWake;
 const owner={wake,controller:new AbortController()};
 const {signal}=owner.controller;
 activeCleanupRead=owner;
 let retire!:()=>void;
 const retired=new Promise<never>((_,reject)=>{retire=()=>reject(retiredCleanupWake);});
 signal.addEventListener('abort',retire,{once:true});
 try{
  // A retired read must release the queue even if IPC has not settled yet.
  return await Promise.race([retired,(async()=>read(signal))()]);
 }
 finally{
  signal.removeEventListener('abort',retire);
  if(activeCleanupRead===owner)activeCleanupRead=null;
  if(signal.aborted||!cleanupWakeCurrent(wake,getSharedPowerLifecycle()))throw retiredCleanupWake;
 }
}
function captureCleanupWake(lease:SpeedCleanupWake['lease'],power:SharedPowerLifecycleSnapshot):SpeedCleanupWake {
 return {lease,generation:power.generation,sequence:power.observedNotificationSequence,suspendSerial:power.suspendSerial,admissionRevision:power.admissionRevision??0};
}
function laterCleanupWake(next:SpeedCleanupWake,prior:InterruptedSpeedCleanupWake):boolean {
 if(next.generation!==prior.generation)return next.generation>prior.generation;
 const newerSuspend=next.suspendSerial!==undefined&&prior.suspendSerial!==undefined&&next.suspendSerial>prior.suspendSerial;
 if(prior.requiresNewSuspend)return newerSuspend;
 return newerSuspend||next.admissionRevision>prior.admissionRevision||next.suspendSerial!==undefined&&prior.suspendSerial===undefined||
  prior.sequence!==undefined&&next.sequence!==undefined&&next.sequence>prior.sequence;
}
function queueConfirmedCleanupWake(){
 const prior=interruptedCleanupWake,session=speedSession,power=getSharedPowerLifecycle();
 if(!prior||!session||prior.lease!==session||speedCleanupLease||!power||!isSharedPowerLifecycleAdmitted(power)||!isGameStatusCurrent())return;
 const next=captureCleanupWake(session,power);
 if(!laterCleanupWake(next,prior))return;
 const game=getCurrentGame();
 if(game&&sameSpeedLease(session.target,game)){interruptedCleanupWake=null;automaticCleanupAttempted=false;return;}
 pendingCleanupWake=next;
 drainCleanupWake();
}
function drainCleanupWake(){
 if(!pendingCleanupWake||speedCleanupTask)return;
 const wake=pendingCleanupWake;pendingCleanupWake=null;
 if(wake.lease!==(speedCleanupLease??speedSession)||!cleanupWakeCurrent(wake,getSharedPowerLifecycle()))return;
 const prior=interruptedCleanupWake;
 const continues=prior?.lease===wake.lease&&laterCleanupWake(wake,prior);
 if(wake.generation<=(lastCleanupWakeByLease.get(wake.lease)??0)&&!continues)return;
 lastCleanupWakeByLease.set(wake.lease,wake.generation);
 interruptedCleanupWake=null;
 automaticCleanupAttempted=false;
 void runOwnedSpeedCleanup(true,wake).catch(()=>{});
}
function retainSpeedObservations(){
 if(stopSpeedGame)return;
 // Reconcile a target change once both the shared target and power are known.
 const reconcileTarget=()=>{
  const target=currentSpeedCleanupTarget();
  if(!target||!isGameStatusCurrent())return;
  const game=getCurrentGame();
  if(!game||!sameSpeedLease(target,game))void cleanupOwnedSpeedTarget(true).catch(()=>{});
 };
 stopSpeedGame=()=>{};
 const release=subscribeGameStatus(reconcileTarget);
 stopSpeedGame=release;
 stopSpeedReadiness=subscribeGameTargetReadiness(current=>{if(current){queueConfirmedCleanupWake();reconcileTarget();}});
 let observedPower=false,previousReady=false,previousGeneration=0,previousAdmissionRevision=0,previousSequence:number|undefined,previousSuspendSerial:number|undefined;
 let powerDelivery=0;
 stopSpeedWake=onSharedPowerLifecycle(snapshot=>{
  const delivery=++powerDelivery;
  if(activeCleanupRead&&!cleanupWakeCurrent(activeCleanupRead.wake,snapshot))activeCleanupRead.controller.abort();
  // The abort can synchronously deliver a newer receipt and queue its cleanup.
  if(delivery!==powerDelivery)return;
  const ready=isSharedPowerLifecycleAdmitted(snapshot);
  const mergedSuspend=previousSuspendSerial!==undefined&&snapshot.suspendSerial!==undefined&&snapshot.suspendSerial>previousSuspendSerial;
  const admissionRevision=snapshot.admissionRevision??0;
  // An earlier subscriber can deliver Ready before we see the denial.
  const resumed=observedPower&&ready&&(!previousReady||snapshot.generation!==previousGeneration||mergedSuspend||admissionRevision>previousAdmissionRevision);
  const changedScope=observedPower&&ready&&(previousSequence!==snapshot.observedNotificationSequence||previousSuspendSerial!==snapshot.suspendSerial||previousAdmissionRevision!==admissionRevision);
  observedPower=true;previousReady=ready;previousGeneration=snapshot.generation;
  previousSequence=snapshot.observedNotificationSequence;
  previousSuspendSerial=snapshot.suspendSerial;
  previousAdmissionRevision=admissionRevision;
  // Initial snapshot replay is not a wake and must not clear a newly owned target.
  if(speedCleanupLease&&(resumed||changedScope&&(speedCleanupTask||interruptedCleanupWake))){
   pendingCleanupWake=captureCleanupWake(speedCleanupLease,snapshot);
   drainCleanupWake();
  }else if(speedSession&&resumed&&possiblyDispatchedCleanup.has(speedSession)){
   pendingCleanupWake=captureCleanupWake(speedSession,snapshot);
   drainCleanupWake();
  }
  if(ready){queueConfirmedCleanupWake();reconcileTarget();}
 },{observeNotificationSequence:true,observeSuspendSerial:true});
}
export function cleanupOwnedSpeedTarget(automatic=false):Promise<SpeedResult>{return runOwnedSpeedCleanup(automatic);}
async function runOwnedSpeedCleanup(automatic:boolean,wake?:SpeedCleanupWake):Promise<SpeedResult>{ if(speedCleanupTask)return speedCleanupTask;
 const lease=speedCleanupLease??speedSession;
 if(!lease)return {ok:true,skipped:true,msgs:['No owned speed cleanup target']};
 const target=lease.target;
 if(automatic&&automaticCleanupAttempted)return {ok:false,reason:'unconfirmed',msgs:['自动清理已尝试，保留原目标等待明确重试']};
 if(automatic&&!wake){
  const power=getSharedPowerLifecycle();
  if(!power||!isSharedPowerLifecycleAdmitted(power)||!isGameStatusCurrent())return {ok:false,reason:'unconfirmed',msgs:['等待游戏和电源就绪后清理']};
  wake=captureCleanupWake(lease,power);
 }
 if(automatic)automaticCleanupAttempted=true;
 const work=(async():Promise<SpeedResult>=>{
   const clear=async(pid:number)=>{
    try{return await clearGameSpeedInternal(pid,'target-change',undefined,wake);}finally{notifySpeedStateChanged();}
   };
   try{
    const first=await clear(target.pid);
    if(!first.ok)return first;
    const remaining=speedCleanupLease??speedSession;
    // Keep the same power receipt but bind it to the remaining owner.
    if(!remaining||sameSpeedLease(remaining.target,target))return first;
    if(wake)wake={...wake,lease:remaining};
    return await clear(remaining.target.pid);
   }catch(error){
    if(!wake||(error!==retiredCleanupWake&&error!==unknownCleanupInventory))throw error;
    const requiresNewSuspend=error===unknownCleanupInventory;
    if(wake.lease===(speedCleanupLease??speedSession))interruptedCleanupWake={...wake,requiresNewSuspend};
    return {ok:false,reason:'unconfirmed',msgs:[requiresNewSuspend?'原变速目标不可确认，保留清理归属':'等待电源就绪后清理原变速目标']};
   }
 })();speedCleanupTask=work;
 void work.finally(()=>{if(speedCleanupTask===work)speedCleanupTask=null;releaseSpeedObservations();queueConfirmedCleanupWake();drainCleanupWake();}).catch(()=>{});return work;
}

let speedOperationSequence = 0;
let speedIntentEpoch = 0;
export interface GameSpeedState {
  pid: number;
  processCreated: string;
  factor: number;
  enabled: boolean;
  cleanupPending?:boolean;
}

export function getGameSpeedState(): GameSpeedState | null {
  if(speedCleanupLease)return {pid:speedCleanupLease.target.pid,processCreated:speedCleanupLease.target.processCreated||'',factor:1,enabled:speedCleanupLease.resetConfirmed===true,cleanupPending:speedCleanupLease.resetConfirmed!==true};
  if(!speedSession&&recoveredCleanupCompletions.size===1){
    const receipt=recoveredCleanupCompletions.values().next().value!;
    return {pid:receipt.pid,processCreated:receipt.processCreated,factor:1,enabled:false,cleanupPending:true};
  }
  if (!speedSession) return null;
  return {
    pid: speedSession.target.pid,
    processCreated: speedSession.target.processCreated || '',
    factor: speedSession.factor,
    enabled: speedSession.enabled,
  };
}

function diagnosticNumber(lines: string[], prefix: string): number {
  const line = lines.find((entry) => entry.startsWith(prefix));
  if (!line) return 0;
  const value = Number(line.slice(prefix.length).split('|', 1)[0]);
  return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

function targetStartUtcTicks(lines: string[]): string {
  const line = lines.find((entry) => entry.startsWith('TARGET_SNAPSHOT:transaction_begin|'));
  const match = line?.match(/(?:^|\|)startUtcTicks=(\d+)/);
  return match?.[1] || '0';
}

async function runPostResetDiagnostics(
  pid: number,
  operationId: number,
  resetCompletedAt: number,
  expectedStartUtcTicks: string,
  transactionBridgePid: number,
): Promise<void> {
  const delays = POST_RESET_PROBE_DELAYS_MS.join(',');
  await log(
    `POST_X1_SCHEDULE diagVersion=4 appSession=${speedDiagnosticSession} op=${operationId} ` +
    `pid=${pid} delaysMs=${delays} resetCompletedUnixMs=${resetCompletedAt} ` +
    `expectedStartUtcTicks=${expectedStartUtcTicks} transactionBridgePid=${transactionBridgePid}`,
  );

  // Keep the X1 result path unchanged: launch the read-only probe on the next
  // browser task and never await it from the speed operation. The probe uses
  // one PowerShell process for all three checkpoints, avoiding three launches.
  if (typeof window === 'undefined' || typeof window.setTimeout !== 'function') {
    await log(`POST_X1_SKIP op=${operationId} reason=scheduler_unavailable`);
    return;
  }

  window.setTimeout(() => {
    void (async () => {
      const script = `
$targetPid = ${pid}
$operationId = ${operationId}
$resetCompletedUnixMs = [Int64]${resetCompletedAt}
$expectedStartUtcTicks = [Int64]${expectedStartUtcTicks}
$transactionBridgePid = ${transactionBridgePid}
$mapProbe = @'
using System;
using System.Runtime.InteropServices;
public static class YeManOpenSpeedyPostResetMapProbe {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern IntPtr OpenFileMapping(uint desiredAccess, bool inheritHandle, string name);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern IntPtr MapViewOfFile(IntPtr mapping, uint desiredAccess, uint offsetHigh, uint offsetLow, UIntPtr bytes);
  [DllImport("kernel32.dll", SetLastError = true)]
  [return: MarshalAs(UnmanagedType.Bool)]
  public static extern bool UnmapViewOfFile(IntPtr address);
  [DllImport("kernel32.dll", SetLastError = true)]
  [return: MarshalAs(UnmanagedType.Bool)]
  public static extern bool CloseHandle(IntPtr handle);
}
'@
Add-Type -TypeDefinition $mapProbe -ErrorAction SilentlyContinue

function Get-UnixMs { return [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
function Get-MappingState([int]$probePid) {
  $map = [YeManOpenSpeedyPostResetMapProbe]::OpenFileMapping(0x0004, $false, "OpenSpeedy.$probePid")
  if ($map -eq [IntPtr]::Zero) { return 'missing' }
  $view = [IntPtr]::Zero
  try {
    $view = [YeManOpenSpeedyPostResetMapProbe]::MapViewOfFile($map, 0x0004, 0, 0, [UIntPtr]::Zero)
    if ($view -eq [IntPtr]::Zero) { return 'invalid' }
    return $(if ([Runtime.InteropServices.Marshal]::ReadByte($view) -ne 0) { 'enabled' } else { 'disabled' })
  } finally {
    if ($view -ne [IntPtr]::Zero) { [void][YeManOpenSpeedyPostResetMapProbe]::UnmapViewOfFile($view) }
    [void][YeManOpenSpeedyPostResetMapProbe]::CloseHandle($map)
  }
}
function Get-BridgeState {
  $bridgeProcesses = @(Get-Process -Name bridge32,bridge64 -ErrorAction SilentlyContinue | Sort-Object Id)
  $bridgePids = if ($bridgeProcesses.Count -gt 0) { ($bridgeProcesses.Id -join ',') } else { 'none' }
  $originalAlive = if ($transactionBridgePid -gt 0 -and @($bridgeProcesses.Id) -contains $transactionBridgePid) { 1 } else { 0 }
  return @($bridgePids, $originalAlive)
}
function Write-PostResetSnapshot([int]$targetDelayMs) {
  $deadline = $resetCompletedUnixMs + $targetDelayMs
  $remaining = $deadline - (Get-UnixMs)
  if ($remaining -gt 0) { Start-Sleep -Milliseconds ([int]$remaining) }
  $actualDelayMs = (Get-UnixMs) - $resetCompletedUnixMs
  $mapping = Get-MappingState $targetPid
  $bridgeState = Get-BridgeState
  try {
    $targetProcess = Get-Process -Id $targetPid -ErrorAction Stop
    $startUtcTicks = 0
    $uptimeMs = -1
    $cpuMs = -1
    $threads = -1
    $handles = -1
    $workingSet = -1
    $privateBytes = -1
    $windowHandle = 0
    $sessionId = -1
    try {
      $startUtc = $targetProcess.StartTime.ToUniversalTime()
      $startUtcTicks = $startUtc.Ticks
      $uptimeMs = [Math]::Max(0, [Math]::Round(([DateTime]::UtcNow - $startUtc).TotalMilliseconds))
    } catch {}
    try { $cpuMs = [Math]::Round($targetProcess.TotalProcessorTime.TotalMilliseconds) } catch {}
    try { $threads = $targetProcess.Threads.Count } catch {}
    try { $handles = $targetProcess.HandleCount } catch {}
    try { $workingSet = $targetProcess.WorkingSet64 } catch {}
    try { $privateBytes = $targetProcess.PrivateMemorySize64 } catch {}
    try { $windowHandle = $targetProcess.MainWindowHandle.ToInt64() } catch {}
    try { $sessionId = $targetProcess.SessionId } catch {}
    $sameInstance = if ($expectedStartUtcTicks -le 0 -or $startUtcTicks -eq $expectedStartUtcTicks) { 1 } else { 0 }
    [Console]::Out.WriteLine(
      'POST_X1_SNAPSHOT:op=' + $operationId +
      '|targetDelayMs=' + $targetDelayMs +
      '|actualDelayMs=' + $actualDelayMs +
      '|pid=' + $targetPid +
      '|state=running' +
      '|sameInstance=' + $sameInstance +
      '|startUtcTicks=' + $startUtcTicks +
      '|uptimeMs=' + $uptimeMs +
      '|cpuMs=' + $cpuMs +
      '|threads=' + $threads +
      '|handles=' + $handles +
      '|workingSet=' + $workingSet +
      '|privateBytes=' + $privateBytes +
      '|windowHandle=' + $windowHandle +
      '|sessionId=' + $sessionId +
      '|mapping=' + $mapping +
      '|bridgePids=' + $bridgeState[0] +
      '|transactionBridgeAlive=' + $bridgeState[1]
    )
  } catch {
    [Console]::Out.WriteLine(
      'POST_X1_SNAPSHOT:op=' + $operationId +
      '|targetDelayMs=' + $targetDelayMs +
      '|actualDelayMs=' + $actualDelayMs +
      '|pid=' + $targetPid +
      '|state=missing' +
      '|mapping=' + $mapping +
      '|bridgePids=' + $bridgeState[0] +
      '|transactionBridgeAlive=' + $bridgeState[1] +
      '|errorType=' + $_.Exception.GetType().Name
    )
  }
}

Write-PostResetSnapshot 250
Write-PostResetSnapshot 1000
Write-PostResetSnapshot 3000

$eventStart = [DateTimeOffset]::FromUnixTimeMilliseconds($resetCompletedUnixMs - 1000).LocalDateTime
$events = @(Get-WinEvent -FilterHashtable @{ LogName='Application'; StartTime=$eventStart; Id=@(1000,1001,1002) } -ErrorAction SilentlyContinue | Select-Object -First 20)
$eventSummary = if ($events.Count -gt 0) {
  (($events | ForEach-Object { $_.TimeCreated.ToUniversalTime().Ticks.ToString() + ':' + $_.Id.ToString() + ':' + $_.RecordId.ToString() }) -join ',')
} else { 'none' }
[Console]::Out.WriteLine('POST_X1_EVENTS:op=' + $operationId + '|count=' + $events.Count + '|items=' + $eventSummary)
`.trim();

      try {
        const result = await shell.run('powershell', ['-NoProfile', '-Command', script], 15000);
        const raw = `${result.stdout || ''}\n${result.stderr || ''}`;
        const rawForLog = raw.length > 12_000 ? `${raw.slice(0, 12_000)}\n...[truncated]` : raw;
        await log(
          `POST_X1_RAW diagVersion=4 appSession=${speedDiagnosticSession} op=${operationId} ` +
          `exitCode=${result.exitCode} bytes=${raw.length}\n${rawForLog}`,
        );
      } catch (error) {
        await log(
          `POST_X1_ERROR diagVersion=4 appSession=${speedDiagnosticSession} op=${operationId} ` +
          `message=${String((error as Error)?.message || error).replace(/[\r\n]+/g, ' ').slice(0, 500)}`,
        );
      }
    })();
  }, 0);
}

function sameSpeedTarget(
  left: SpeedTargetIdentity | null,
  right: SpeedTargetIdentity | null,
): boolean {
  if (!left || !right || left.pid !== right.pid) return false;
  // PID is the control selector. Creation time is the mandatory guard against
  // Windows reusing that selector for a different process instance.
  return Boolean(left.processCreated && right.processCreated &&
    left.processCreated === right.processCreated);
}

function sameSpeedLease(left: SpeedTargetIdentity | null, right: SpeedTargetIdentity | null): boolean {
  return sameSpeedTarget(left, right) &&
    (!left?.identityGeneration || !right?.identityGeneration || left.identityGeneration === right.identityGeneration);
}

function valveTargetFromGame(game: DetectedGame): SpeedTargetIdentity | null {
  if (!game.processCreated || !Number.isSafeInteger(game.pid) || game.pid <= 0) return null;
  return {
    pid: game.pid,
    processCreated: game.processCreated,
    ...(game.identityGeneration ? { identityGeneration: game.identityGeneration } : {}),
    name: game.name,
    title: game.title,
    path: game.path,
  };
}

function normalizeProcessCreated(value: string | undefined): string {
  return value && /^\d+$/.test(value) ? value : '0';
}

async function acquireSpeedValveTarget(expectedPid: number): Promise<
  { target: SpeedTargetIdentity } | { target: null; reason: 'valve_no_target' | 'valve_target_mismatch' | 'stale_target' }
> {
  const game = await detectGame(true).catch(() => null);
  if (!game) return { target: null, reason: 'valve_no_target' };
  const target = valveTargetFromGame(game);
  if (!target) return { target: null, reason: 'stale_target' };
  if (expectedPid > 0 && target.pid !== expectedPid) {
    return { target: null, reason: 'valve_target_mismatch' };
  }
  return { target };
}

async function speedOp(
  pid: number,
  operation: SpeedOperation,
  target?: SpeedTargetIdentity,
  request?: SpeedRequestContext,
): Promise<SpeedResult> {
  const operationId = request?.id ?? ++speedOperationSequence;
  const source = request?.source ?? 'unknown';
  const action = operation.kind === 'apply' ? `apply:${operation.factor}` : 'clear';
  const startedAt = Date.now();
  const queueWaitMs = request ? Math.max(0, startedAt - request.requestedAt) : 0;
  const previousPid = speedSession?.target.pid || 0;
  const previousFactor = speedSession?.factor ?? 1;
  const sincePreviousMs = speedSession ? Math.max(0, startedAt - speedSession.appliedAt) : -1;
  const sinceFirstApplyMs = speedSession ? Math.max(0, startedAt - speedSession.firstAppliedAt) : -1;
  const previousOperationCount = speedSession?.operationCount ?? 0;
  const previousHistory = speedSession?.factorHistory.join('>') || 'none';
  const currentTarget = target || { pid };
  const expectedCreated = normalizeProcessCreated(currentTarget.processCreated);
  const oldTarget = speedSession?.target || null;
  const ownedCleanupAtStart=speedCleanupLease;
  const ownedSessionAtStart=speedSession;
  const oldExpectedCreated = normalizeProcessCreated(oldTarget?.processCreated);
  if (expectedCreated === '0') {
    return { ok: true, skipped: true, safeFallback: true, reason: 'stale_target', msgs: ['Game valve identity is missing; kept at 1x'] };
  }
  // The request may have waited behind another speed transaction. Re-read the
  // native valve immediately before injection/enable/set-speed so a target
  // switch during the queue can never apply the old operation.
  const latest = await detectGame(true).catch(() => null);
  const latestTarget = latest ? valveTargetFromGame(latest) : null;
  const latestMatchesTarget = !!latestTarget && sameSpeedLease(latestTarget, currentTarget);
  if (!latestMatchesTarget && source !== 'target-change') {
    if (operation.kind === 'apply') speedSession = null;
    return {
      ok: true,
      skipped: true,
      safeFallback: true,
      reason: 'stale_target',
      msgs: ['The game valve target changed while queued; kept at 1x'],
    };
  }
  if (source === 'target-change' && currentSpeedCleanupTarget() &&
      !sameSpeedLease(currentSpeedCleanupTarget(), currentTarget)) {
    return { ok: true, skipped: true, safeFallback: true, reason: 'stale_target', msgs: ['A newer speed target superseded the old cleanup'] };
  }
  if (!latestMatchesTarget && request?.intentEpoch !== speedIntentEpoch) {
    return { ok: true, skipped: true, safeFallback: true, reason: 'stale_target', msgs: ['A newer speed target superseded the old cleanup'] };
  }
  const sameTarget = operation.kind === 'apply' && sameSpeedTarget(speedSession?.target || null, currentTarget);
  const switchingTarget = operation.kind === 'apply' && !!speedSession && !sameTarget;
  const oldPid = switchingTarget ? speedSession?.target.pid : null;
  const needsEnable = operation.kind === 'apply' && (!sameTarget || !speedSession?.enabled);
  await log(
    `BEGIN diagVersion=4 appSession=${speedDiagnosticSession} op=${operationId} source=${source} ` +
    `pid=${pid} action=${action} queueWaitMs=${queueWaitMs} previousPid=${previousPid} ` +
    `previousFactor=${previousFactor} sincePreviousMs=${sincePreviousMs} sinceFirstApplyMs=${sinceFirstApplyMs} ` +
    `previousOperationCount=${previousOperationCount} history=${previousHistory} sameTarget=${sameTarget ? 1 : 0} ` +
    `switchingTarget=${switchingTarget ? 1 : 0} needsEnable=${needsEnable ? 1 : 0}`,
  );

  const transaction = operation.kind === 'apply'
    ? `
${oldPid ? `# Stop the previous target before changing the shared factor. The
# previous PID is usable only when its saved process instance still exists.
# It is intentionally no longer the current valve target; this is the
# arbiter-owned cleanup needed to remove the old game's speed hook.
if (Test-TrackedProcessIdentity ${oldPid} [UInt64]${oldExpectedCreated}) {
$resp = Send-BridgeCommand 'DISABLE ${oldPid}'
if (-not (Test-BridgeOk $resp)) { Invoke-SafeRollback; [Console]::Out.WriteLine('RESULT:failed'); exit 2 }
$resp = Send-BridgeCommand 'SETSPEED 1'
if (-not (Test-BridgeOk $resp)) { Invoke-SafeRollback; [Console]::Out.WriteLine('RESULT:failed'); exit 2 }
} else {
  [Console]::Out.WriteLine('OLD_TARGET_SKIP:identity_mismatch')
}
` : ''}
${`# Target selection comes from the game recognition valve. The PID and
# process creation time are checked again immediately before every control
# operation; names and titles remain display metadata only.
if (-not (Test-TargetIdentity ${pid} [UInt64]${expectedCreated})) {
  [Console]::Out.WriteLine('SAFE_SKIP:target_identity_mismatch')
  [Console]::Out.WriteLine('SAFE_FALLBACK:1')
  [Console]::Out.WriteLine('RESULT:failed')
  exit 3
}
$targetState = Get-TargetMappingState ${pid}
[Console]::Out.WriteLine('TARGET_MAPPING_BEFORE:' + $targetState)
if ($targetState -eq 'missing' -or $targetState -eq 'invalid') {
  $resp = Send-BridgeCommand 'INJECT ${pid}'
  if (-not (Test-BridgeOk $resp)) { Invoke-SafeRollback; [Console]::Out.WriteLine('RESULT:failed'); exit 2 }
  Start-Sleep -Milliseconds 150
  Write-TargetSnapshot 'after_inject' ${pid}
}
$targetState = Get-TargetMappingState ${pid}
if ($targetState -eq 'missing' -or $targetState -eq 'invalid') {
  [Console]::Out.WriteLine('TARGET_MAPPING:missing')
  Invoke-SafeRollback
  [Console]::Out.WriteLine('RESULT:failed')
  exit 2
}
if (${needsEnable ? '$true' : '$false'} -or $targetState -ne 'enabled') {
  if (-not (Test-TargetIdentity ${pid} [UInt64]${expectedCreated})) {
    [Console]::Out.WriteLine('SAFE_SKIP:target_identity_mismatch')
    Invoke-SafeRollback
    [Console]::Out.WriteLine('RESULT:failed')
    exit 3
  }
  $resp = Send-BridgeCommand 'ENABLE ${pid}'
  if (-not (Test-BridgeOk $resp)) { Invoke-SafeRollback; [Console]::Out.WriteLine('RESULT:failed'); exit 2 }
  Write-TargetSnapshot 'after_enable' ${pid}
}
[Console]::Out.WriteLine('TARGET_MAPPING:' + (Get-TargetMappingState ${pid}))
`}$targetEnabled = Test-TargetEnabled ${pid}
if (-not $targetEnabled) {
  [Console]::Out.WriteLine('TARGET_ENABLED:0')
  Invoke-SafeRollback
  [Console]::Out.WriteLine('RESULT:failed')
  exit 2
}
[Console]::Out.WriteLine('TARGET_ENABLED:1')
if (-not (Test-TargetIdentity ${pid} [UInt64]${expectedCreated})) {
  [Console]::Out.WriteLine('SAFE_SKIP:target_identity_mismatch')
  Invoke-SafeRollback
  [Console]::Out.WriteLine('RESULT:failed')
  exit 3
}
Write-TargetSnapshot 'before_setspeed' ${pid}
$resp = Send-BridgeCommand 'SETSPEED ${operation.factor}'
if (-not (Test-BridgeOk $resp)) { Invoke-SafeRollback; [Console]::Out.WriteLine('RESULT:failed'); exit 2 }
Write-TargetSnapshot 'after_setspeed' ${pid}
$resp = Send-BridgeCommand 'GETSPEED'
if (-not (Test-BridgeOk $resp) -or -not (Test-OptionalSpeedReadback $resp ${operation.factor}) -or -not (Test-TargetEnabled ${pid})) {
  [Console]::Out.WriteLine('TARGET_ENABLED:0')
  Invoke-SafeRollback
  [Console]::Out.WriteLine('RESULT:failed')
  exit 2
}
[Console]::Out.WriteLine('TARGET_FACTOR_REQUESTED:${operation.factor}')
Write-TargetSnapshot 'after_getspeed' ${pid}
[Console]::Out.WriteLine('TARGET_MAPPING_AFTER_SPEED:' + (Get-TargetMappingState ${pid}))
[Console]::Out.WriteLine('RESULT:ok')
`
    : source==='target-change' ? `
# Owned cleanup is target-local. Never change the shared factor of another game.
if (-not (Test-TrackedProcessIdentity ${pid} [UInt64]${expectedCreated}) -or
    (Get-Process -Id ${pid} -ErrorAction Stop).Path -ine '${escapePowerShell(currentTarget.path||'')}') {
  [Console]::Out.WriteLine('SAFE_SKIP:target_identity_mismatch')
  [Console]::Out.WriteLine('RESULT:failed')
  exit 3
}
$resp = Send-BridgeCommand 'DISABLE ${pid}'
if (Test-BridgeOk $resp) { [Console]::Out.WriteLine('RESULT:ok') } else { [Console]::Out.WriteLine('RESULT:failed'); exit 2 }
` : `
# X1 only resets the shared factor. Do not unload the DLL while the game runs.
if (-not (Test-TargetIdentity ${pid} [UInt64]${expectedCreated})) {
  [Console]::Out.WriteLine('SAFE_SKIP:target_identity_mismatch')
  [Console]::Out.WriteLine('SAFE_FALLBACK:1')
  [Console]::Out.WriteLine('RESULT:failed')
  exit 3
}
Write-TargetSnapshot 'before_setspeed_1' ${pid}
$resp = Send-BridgeCommand 'SETSPEED 1'
if (-not (Test-BridgeOk $resp)) { [Console]::Out.WriteLine('SAFE_FALLBACK:1'); [Console]::Out.WriteLine('RESULT:failed'); exit 2 }
Write-TargetSnapshot 'after_setspeed_1' ${pid}
$resp = Send-BridgeCommand 'GETSPEED'
[Console]::Out.WriteLine('TARGET_FACTOR_REQUESTED:1')
Write-TargetSnapshot 'after_getspeed_1' ${pid}
[Console]::Out.WriteLine('SAFE_FALLBACK:1')
if ((Test-BridgeOk $resp) -and (Test-OptionalSpeedReadback $resp 1.0)) { [Console]::Out.WriteLine('RESULT:ok') } else { [Console]::Out.WriteLine('RESULT:failed'); exit 2 }
`;

  const ps = `
$p = Get-Process -Id ${pid} -ErrorAction Stop
$sig = @'
[DllImport("kernel32.dll")]
public static extern bool IsWow64Process(IntPtr hProcess, out bool wow64Process);
'@
Add-Type -MemberDefinition $sig -Name W64 -Namespace K32 2>$null
$wow = $false
[K32.W64]::IsWow64Process($p.Handle, [ref]$wow) | Out-Null
$arch = if ($wow) { 'x86' } else { 'x64' }
Write-Output "ARCH:$arch"
$brName = if ($arch -eq 'x86') { 'bridge32' } else { 'bridge64' }
$brExe = if ($arch -eq 'x86') { 'bridge32.exe' } else { 'bridge64.exe' }
$brDir = '${escapePowerShell(OPENSPEEDY_DIR)}'
$brPath = Join-Path $brDir $brExe
$patchPath = Join-Path $brDir $(if ($arch -eq 'x86') { 'speedpatch32.dll' } else { 'speedpatch64.dll' })
$null = [Console]::Out.WriteLine('BRIDGE_EXPECTED:' + $brPath)
foreach ($component in @(@('bridge', $brPath), @('speedpatch', $patchPath))) {
  try {
    $componentFile = Get-Item -LiteralPath $component[1] -ErrorAction Stop
    $componentHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $componentFile.FullName).Hash
    [Console]::Out.WriteLine(
      'COMPONENT:' + $component[0] +
      '|size=' + $componentFile.Length +
      '|lastWriteUtcTicks=' + $componentFile.LastWriteTimeUtc.Ticks +
      '|sha256=' + $componentHash
    )
  } catch {
    [Console]::Out.WriteLine('COMPONENT:' + $component[0] + '|state=missing|errorType=' + $_.Exception.GetType().Name)
  }
}
$expectedBridge = [IO.Path]::GetFullPath($brPath)
$allBridge = @(Get-Process -Name $brName -ErrorAction SilentlyContinue)
$foreignBridge = @($allBridge | Where-Object { try { [IO.Path]::GetFullPath($_.Path) -ne $expectedBridge } catch { $true } })
$null = [Console]::Out.WriteLine('BRIDGE_RUNNING:' + $allBridge.Count)
$null = [Console]::Out.WriteLine('BRIDGE_FOREIGN:' + $foreignBridge.Count)
if ($foreignBridge.Count -gt 0) { [Console]::Out.WriteLine('SAFE_SKIP:bridge_conflict'); [Console]::Out.WriteLine('SAFE_FALLBACK:1'); exit 12 }
$br = @($allBridge | Where-Object { try { [IO.Path]::GetFullPath($_.Path) -eq $expectedBridge } catch { $false } }) | Select-Object -First 1
$launchedBridgePid = 0
if (-not $br -and (Test-Path $brPath)) {
  $launchedBridge = Start-Process -FilePath $brPath -WindowStyle Hidden -WorkingDirectory $brDir -PassThru
  $launchedBridgePid = $launchedBridge.Id
  [Console]::Out.WriteLine('BRIDGE_LAUNCH:1|pid=' + $launchedBridgePid)
  Start-Sleep -Milliseconds 1200
} else {
  $existingBridgePid = if ($br) { $br.Id } else { 0 }
  [Console]::Out.WriteLine('BRIDGE_LAUNCH:0|pid=' + $existingBridgePid)
}
$activeBridge = @(
  Get-Process -Name $brName -ErrorAction SilentlyContinue |
    Where-Object { try { [IO.Path]::GetFullPath($_.Path) -eq $expectedBridge } catch { $false } } |
    Sort-Object Id
)
$selectedBridgePid = if ($activeBridge.Count -gt 0) { $activeBridge[0].Id } elseif ($launchedBridgePid -gt 0) { $launchedBridgePid } else { 0 }
[Console]::Out.WriteLine('BRIDGE_SELECTED_PID:' + $selectedBridgePid)
[Console]::Out.WriteLine('BRIDGE_ACTIVE_PIDS:' + $(if ($activeBridge.Count -gt 0) { $activeBridge.Id -join ',' } else { 'none' }))
$pipeName = if ($brName -eq 'bridge64') { 'OpenSpeedyBridge64' } else { 'OpenSpeedyBridge32' }
[Console]::Out.WriteLine('BRIDGE_PIPE:' + $pipeName)
$pipe = New-Object System.IO.Pipes.NamedPipeClientStream('.', $pipeName, [System.IO.Pipes.PipeDirection]::InOut)
$pipeConnectStarted = [Diagnostics.Stopwatch]::GetTimestamp()
try {
  $pipe.Connect(5000)
  $pipeConnectElapsed = ([Diagnostics.Stopwatch]::GetTimestamp() - $pipeConnectStarted) * 1000.0 / [Diagnostics.Stopwatch]::Frequency
  [Console]::Out.WriteLine('BRIDGE_PIPE_CONNECT:ok|elapsedMs=' + [Math]::Round($pipeConnectElapsed, 1))
} catch {
  $pipeConnectElapsed = ([Diagnostics.Stopwatch]::GetTimestamp() - $pipeConnectStarted) * 1000.0 / [Diagnostics.Stopwatch]::Frequency
  [Console]::Out.WriteLine('BRIDGE_PIPE_CONNECT:failed|elapsedMs=' + [Math]::Round($pipeConnectElapsed, 1) + '|errorType=' + $_.Exception.GetType().Name)
  Write-Output 'ERROR:pipe_connect_failed'
  exit 1
}
$sw = New-Object System.IO.StreamWriter($pipe); $sw.AutoFlush = $true
$sr = New-Object System.IO.StreamReader($pipe); try { $pipe.ReadTimeout = 4000; $pipe.WriteTimeout = 4000 } catch {}
function Send-BridgeCommand([string]$command) {
  $started = [Diagnostics.Stopwatch]::GetTimestamp()
  try { $sw.WriteLine($command); $line = $sr.ReadLine() } catch { $line = 'ERROR pipe_io_failed' }
  if ([string]::IsNullOrWhiteSpace($line)) { $line = 'ERROR no_response' }
  $elapsed = ([Diagnostics.Stopwatch]::GetTimestamp() - $started) * 1000.0 / [Diagnostics.Stopwatch]::Frequency
  [Console]::Out.WriteLine('BRIDGE_CMD:' + $command + '|elapsedMs=' + [Math]::Round($elapsed, 1) + '|response=' + $line)
  [Console]::Out.WriteLine('RESP:' + $line)
  return [string]$line
}
function Test-BridgeOk([string]$response) { return $response -match '^OK(?:\\s|$)' }
function Invoke-SafeRollback { $null = Send-BridgeCommand 'SETSPEED 1'; $null = Send-BridgeCommand 'GETSPEED'; [Console]::Out.WriteLine('SAFE_FALLBACK:1') }
${bridgeSpeedReadback}
${targetStateProbe}
$script:ymccExpectedIdentityGeneration = [UInt64]${Number.isSafeInteger(currentTarget.identityGeneration) && currentTarget.identityGeneration! > 0 ? currentTarget.identityGeneration : 0}
Write-TargetSnapshot 'transaction_begin' ${pid}
${transaction}
$pipe.Close()
`.trim();

  if (request?.admission) {
    try { await request.admission.checkpoint(); }
    catch (error) { if (error === retiredManualSpeedPower) return speedPowerUnavailable(); throw error; }
  }
  let provisionalCleanup: { lease: SpeedCleanupLease; prior: SpeedCleanupLease | null; priorAttempted: boolean } | undefined;
  if(operation.kind==='apply'){
    if(speedCleanupLease&&!sameSpeedLease(speedCleanupLease.target,currentTarget))return {ok:false,reason:'unconfirmed',msgs:['原变速目标仍待清理，请先恢复 1×']};
    provisionalCleanup={lease:{id:operationId,target:structuredClone(currentTarget)},prior:speedCleanupLease,priorAttempted:automaticCleanupAttempted};
    speedCleanupLease=provisionalCleanup.lease;automaticCleanupAttempted=false;retainSpeedObservations();
  }
  const discardUnsubmittedApply=()=>{
    if(!provisionalCleanup||speedCleanupLease!==provisionalCleanup.lease)return;
    speedCleanupLease=provisionalCleanup.prior;
    automaticCleanupAttempted=provisionalCleanup.priorAttempted;
    releaseSpeedObservations();
  };
  const uncertain = ():SpeedResult => ({ok:false,reason:'unconfirmed',msgs:['变速请求未获完成确认；实际效果待确认，不自动重放']});
  const cleanupOwner=operation.kind==='clear'&&source==='target-change'?(ownedCleanupAtStart??ownedSessionAtStart):null;
  const earlierDispatch=cleanupOwner&&possiblyDispatchedCleanup.has(cleanupOwner);
  if(cleanupOwner)possiblyDispatchedCleanup.add(cleanupOwner);
  const cleanupKey=cleanupOwner&&request?.admission?globalThis.crypto?.randomUUID?.():undefined;
  const cleanupCompletion=cleanupKey&&currentTarget.path?
    {key:cleanupKey,pid,processCreated:expectedCreated,path:currentTarget.path}:undefined;
  let r:Awaited<ReturnType<typeof shell.run>>;
  try{
    const admission = request?.admission;
    r = await shell.run('powershell', ['-NoProfile', '-Command', ps], 30000, undefined, admission ? {
      expectedPowerGeneration: admission.generation,
      expectedPowerNotificationSequence: admission.notificationSequence,
      expectedPowerSuspendSerial: admission.suspendSerial,
      expectedPowerPublicationRevision: admission.publicationRevision,
      expectedMirrorPeer: admission.nativePeer,
      ...(cleanupOwner ? {reportSettledCleanup:true,cleanupCompletion} : {}),
    } : undefined);
  }catch(error){
    // These shell.run receipts are emitted only before the child executes.
    // Transport errors and post-dispatch checkpoints remain uncertain.
    if(error instanceof IpcRemoteError && (
      error.message==='shell.run user intent expired before dispatch' ||
      error.message==='shell.run public power admission unavailable' ||
      error.message==='shell.run public power admission retired before dispatch' ||
      error.message==='shell.run original power publication expired' ||
      error.message==='hardware writes were blocked before process dispatch'
    )){
      if(cleanupOwner&&!earlierDispatch)possiblyDispatchedCleanup.delete(cleanupOwner);
      if(request?.recoverUnsubmittedCleanup)throw retiredCleanupWake;
      if(provisionalCleanup){
        discardUnsubmittedApply();
        return speedPowerUnavailable();
      }
    }
    if(cleanupOwner&&cleanupCompletion&&possiblyDispatchedCleanup.has(cleanupOwner))
      pendingCleanupCompletions.set(cleanupOwner,cleanupCompletion);
    const completed=cleanupCompletion&&await shell.readCleanupCompletion(cleanupCompletion).catch(()=>null);
    if(completed&&completed.completed===true)r={exitCode:0,stdout:'',stderr:'',retiredCleanupCompleted:true};
    else if(request?.admission)return uncertain();
    else throw error;
  }
  // A terminal DISABLE receipt settles only the original owner. A newer
  // power boundary revokes dispatch, but does not undo completed cleanup.
  if(operation.kind==='clear'&&source==='target-change'&&r.exitCode===0){
    const receipt=(r.stdout||'').split('\n').map(line=>line.trim());
    if((cleanupOwner&&request?.admission&&r.retiredCleanupCompleted===true)||
      (receipt.filter(line=>line==='RESULT:ok').length===1&&!receipt.some(line=>line==='RESULT:failed'||line.startsWith('SAFE_SKIP:')))){
      if(cleanupOwner)pendingCleanupCompletions.delete(cleanupOwner);
      const matchesOwner=(owner:SpeedTargetIdentity|undefined)=>sameSpeedLease(owner??null,currentTarget)&&
        normalizedSpeedPath(owner?.path)===normalizedSpeedPath(currentTarget.path);
      if(speedCleanupLease===ownedCleanupAtStart&&matchesOwner(ownedCleanupAtStart?.target))speedCleanupLease=null;
      if(speedSession===ownedSessionAtStart&&matchesOwner(ownedSessionAtStart?.target))speedSession=null;
      releaseSpeedObservations();
      void log(`END op=${operationId} exitCode=0 owned-cleanup=settled`);
      return {ok:true,msgs:['已解除原目标的变速挂钩；未修改其它游戏倍率']};
    }
  }
  if(request?.admission){try{await request.admission.checkpoint();}catch{return uncertain();}}
  const raw = (r.stdout || '') + '\n' + (r.stderr || '');
  const rawForLog = raw.length > 8000 ? `${raw.slice(0, 8000)}\n...[truncated]` : raw;
  await log(`RAW op=${operationId} bytes=${raw.length}\n${rawForLog}`);
  const lines = (r.stdout || '').split('\n').map((s) => s.trim()).filter(Boolean);
  const resps = lines.filter((line) => line.startsWith('RESP:')).map((line) => line.slice(5));
  const diagnosticEvents = lines.filter((line) =>
    line.startsWith('BRIDGE_CMD:') ||
    line.startsWith('BRIDGE_PIPE_CONNECT:') ||
    line.startsWith('TARGET_MAPPING') ||
    line.startsWith('TARGET_ENABLED:') ||
    line.startsWith('TARGET_FACTOR_REQUESTED:'),
  );
  const targetSnapshotCount = lines.filter((line) => line.startsWith('TARGET_SNAPSHOT:')).length;
  const transactionTargetStartUtcTicks = targetStartUtcTicks(lines);
  const transactionBridgePid = diagnosticNumber(lines, 'BRIDGE_SELECTED_PID:');
  const bridgeConflict = lines.includes('SAFE_SKIP:bridge_conflict');
  const targetIdentityMismatch = lines.includes('SAFE_SKIP:target_identity_mismatch');
  const safeFallback = lines.includes('SAFE_FALLBACK:1');
  const ok = lines.includes('RESULT:ok');
  const arch = lines.find((line) => line.startsWith('ARCH:'))?.slice(5) || 'unknown';
  await log(
    `END op=${operationId} durationMs=${Date.now() - startedAt} exitCode=${r.exitCode} arch=${arch} ` +
    `ok=${ok ? 1 : 0} skipped=${bridgeConflict ? 1 : 0} fallback=${safeFallback ? 1 : 0} ` +
    `snapshotCount=${targetSnapshotCount} events=[${diagnosticEvents.join(' || ')}] resps=[${resps.join(' || ')}] ` +
    `note=protocol-success-does-not-prove-game-health`,
  );
  if (ok && source !== 'target-change') {
    const after = await detectGame(true).catch(() => null);
    const afterTarget = after ? valveTargetFromGame(after) : null;
    if (!afterTarget || !sameSpeedLease(afterTarget, currentTarget)) {
      if (operation.kind === 'apply') speedSession = null;
      return {
        ok: true,
        skipped: true,
        safeFallback: true,
        reason: 'stale_target',
        msgs: ['The game valve target changed during the operation; discarded the result'],
      };
    }
  }
  // Shell success, diagnostic logging and final game reads can all outlive admission.
  // An expired receipt is uncertain; never commit a new session or replay it.
  if(request?.admission){try{await request.admission.checkpoint();}catch{return uncertain();}}
  if (bridgeConflict) {
    // Exit 12 precedes the bridge connection and every transaction command.
    if (r.exitCode===12 && !ok) discardUnsubmittedApply();
    return { ok: true, skipped: true, safeFallback: true, reason: 'bridge_conflict', msgs: ['OpenSpeedy bridge conflict; kept at 1x'] };
  }
  if (targetIdentityMismatch) return { ok: true, skipped: true, safeFallback: true, reason: 'stale_target', msgs: ['Target process instance changed; kept at 1x'] };
  if(operation.kind==='clear'&&source==='target-change')return ok?uncertain():{ok:false,safeFallback,reason:'operation_failed',msgs:resps};
  if (ok && operation.kind === 'apply') {
    const completedAt = Date.now();
    const continuingSession = sameSpeedTarget(speedSession?.target || null, currentTarget);
    const previousSession = continuingSession ? speedSession : null;
    speedSession = {
      target: currentTarget,
      enabled: true,
      factor: operation.factor,
      appliedAt: completedAt,
      firstAppliedAt: previousSession?.firstAppliedAt ?? completedAt,
      operationCount: (previousSession?.operationCount ?? 0) + 1,
      factorHistory: [...(previousSession?.factorHistory ?? []), operation.factor].slice(-12),
    };
  }
  // A confirmed explicit1x establishes a real1x state; its hook remains owned.
  if(ok&&operation.kind==='clear'&&!speedSession&&speedCleanupLease&&sameSpeedLease(speedCleanupLease.target,currentTarget)){
    const at=Date.now();speedSession={target:structuredClone(currentTarget),enabled:true,factor:1,appliedAt:at,firstAppliedAt:at,operationCount:0,factorHistory:[]};
  }
  if (ok && operation.kind === 'clear' && sameSpeedLease(speedSession?.target||null,currentTarget)&&normalizedSpeedPath(speedSession?.target.path)===normalizedSpeedPath(currentTarget.path)) {
    const resetCompletedAt = Date.now();
    speedSession.enabled = true;
    speedSession.factor = 1;
    speedSession.appliedAt = resetCompletedAt;
    speedSession.operationCount += 1;
    speedSession.factorHistory = [...speedSession.factorHistory, 1].slice(-12);
    void runPostResetDiagnostics(
      pid,
      operationId,
      resetCompletedAt,
      transactionTargetStartUtcTicks,
      transactionBridgePid,
    );
  }
  if(ok&&speedCleanupLease&&sameSpeedLease(speedCleanupLease.target,currentTarget)){
    // A different prior confirmed target must not absorb this target's hook.
    // Preserve both responsibilities until their own exact cleanup is confirmed.
    if(sameSpeedLease(speedSession?.target||null,currentTarget)&&normalizedSpeedPath(speedSession?.target.path)===normalizedSpeedPath(currentTarget.path))speedCleanupLease=null;
    else if(operation.kind==='clear')speedCleanupLease.resetConfirmed=true;
  }
  if(!ok&&operation.kind==='apply'&&!speedCleanupLease)speedSession=null;
  releaseSpeedObservations();
  return { ok, safeFallback:ok&&operation.kind==='clear'?false:safeFallback, reason: ok ? undefined : 'operation_failed', msgs: resps };
}

async function applyGameSpeedInternal(
  pid: number,
  factor: number,
  target?: SpeedTargetIdentity,
  source: SpeedOperationSource = 'user-factor',
  admission?: SpeedOperationAdmission,
): Promise<SpeedResult> {
  if(speedCleanupLease&&!speedCleanupLease.resetConfirmed)return {ok:false,reason:'unconfirmed',msgs:['原变速结果未确认，请先恢复 1×，不会重放旧倍率']};
  if (!Number.isFinite(factor) || factor <= 0 || factor > 16) return { ok: true, skipped: true, safeFallback: true, reason: 'invalid_factor', msgs: ['Invalid speed factor; kept at 1x'] };
  if (!Number.isSafeInteger(pid) || pid <= 0) return { ok: true, skipped: true, safeFallback: true, reason: 'valve_target_mismatch', msgs: ['Invalid game PID; kept at 1x'] };
  const powerAdmission = admission ?? await captureManualSpeedPower();
  if (!powerAdmission) return speedPowerUnavailable();
  speedIntentEpoch += 1;
  const admitted = await acquireSpeedValveTarget(pid);
  if ('reason' in admitted) {
    return { ok: true, skipped: true, safeFallback: true, reason: admitted.reason, msgs: ['The requested PID was not admitted by the game valve; kept at 1x'] };
  }
  if (target?.processCreated && !sameSpeedLease(target, admitted.target)) {
    return { ok: true, skipped: true, safeFallback: true, reason: 'stale_target', msgs: ['The requested process instance is stale; kept at 1x'] };
  }
  // The caller-provided PID is only an expected value. The actual control
  // target and all identity metadata come from the valve response above.
  const valveTarget = admitted.target;
  if(speedCleanupLease&&!sameSpeedLease(speedCleanupLease.target,valveTarget))return {ok:false,reason:'unconfirmed',msgs:['另一目标的挂钩仍待归还，未更改新游戏倍率']};
  const blocked = await blockedTargetReason(valveTarget);
  if (blocked) return { ok: true, skipped: true, safeFallback: true, reason: 'blocked_target', msgs: [`Blocked by compatibility rule: ${blocked}; kept at 1x`] };
  const request: SpeedRequestContext = {
    id: ++speedOperationSequence,
    source,
    requestedAt: Date.now(),
    intentEpoch: speedIntentEpoch,
    admission: powerAdmission,
  };
  await log(
    `QUEUE diagVersion=4 appSession=${speedDiagnosticSession} op=${request.id} source=${source} ` +
    `pid=${valveTarget.pid} processCreated=${valveTarget.processCreated} action=apply:${factor}`,
  );
  return enqueueSpeedOperation(() => speedOp(valveTarget.pid, { kind: 'apply', factor }, valveTarget, request));
}

async function clearGameSpeedInternal(
  pid: number,
  source: SpeedOperationSource = 'unknown',
  admission?: SpeedOperationAdmission,
  wake?: SpeedCleanupWake,
): Promise<SpeedResult> {
  if (!Number.isSafeInteger(pid) || pid <= 0) return { ok: true, skipped: true, safeFallback: true, reason: 'valve_target_mismatch', msgs: ['Invalid game PID; kept at 1x'] };
  const sessionTarget = currentSpeedCleanupTarget();
  const capturedCleanup=speedCleanupLease;
  const capturedSession=speedSession;
  if (!sessionTarget || sessionTarget.pid !== pid || !sessionTarget.processCreated) {
    return { ok: true, skipped: true, safeFallback: true, reason: 'valve_target_mismatch', msgs: ['No matching valve-admitted speed session; kept at 1x'] };
  }
  const cleanupOldTarget = source === 'target-change';
  const resetAdmission = !cleanupOldTarget && !wake ? admission ?? await captureManualSpeedPower() : admission;
  if (!cleanupOldTarget && !wake && !resetAdmission) return speedPowerUnavailable();
  if(cleanupOldTarget){
    const stillOwned=()=>speedCleanupLease===capturedCleanup&&speedSession===capturedSession&&(!wake||wake.lease===(capturedCleanup??capturedSession));
    const completion=wake&&possiblyDispatchedCleanup.has(wake.lease)?pendingCleanupCompletions.get(wake.lease):undefined;
    if(wake&&completion){
      const receipt=await readCleanupWake(wake,signal=>shell.readCleanupCompletion(completion,signal).catch(()=>null));
      if(!stillOwned())return {ok:false,reason:'unconfirmed',msgs:['变速清理归属已变化']};
      if(pendingCleanupCompletions.get(wake.lease)===completion&&receipt?.completed===true){
        pendingCleanupCompletions.delete(wake.lease);
        const matches=(target:SpeedTargetIdentity|undefined)=>sameSpeedLease(target??null,sessionTarget)&&
          normalizedSpeedPath(target?.path)===normalizedSpeedPath(sessionTarget.path);
        if(matches(capturedCleanup?.target))speedCleanupLease=null;
        if(matches(capturedSession?.target))speedSession=null;
        releaseSpeedObservations();
        return {ok:true,msgs:['已确认原目标的变速清理完成']};
      }
    }
    const name=sessionTarget.path?.replace(/\\/g,'/').split('/').slice(-1)[0]||sessionTarget.name;
    if(!name)return {ok:false,reason:'unconfirmed',msgs:['原变速目标路径缺失，未清理']};
    const readIdentity=(signal?:AbortSignal)=>proc.identities([name],signal).catch(()=>null);
    const observation = await (wake ? readCleanupWake(wake,readIdentity) : readIdentity());
    if(wake&&observation?.powerRetired===true)throw retiredCleanupWake;
    if(!observation?.known){
      // No DISABLE was submitted. A later suspend can retry the read once.
      if(wake)throw unknownCleanupInventory;
      return {ok:false,reason:'unconfirmed',msgs:['原变速目标不可确认，保留清理归属']};
    }
    if(!stillOwned())return {ok:false,reason:'unconfirmed',msgs:['变速清理归属已变化']};
    const alive=observation.processes.some(p=>p.pid===sessionTarget.pid&&p.processCreated===sessionTarget.processCreated&&normalizedSpeedPath(p.path)===normalizedSpeedPath(sessionTarget.path));
    if(!alive){
      const birth=normalizeProcessCreated(sessionTarget.processCreated);
      const readExit=(signal?:AbortSignal)=>proc.identity(pid,5000,birth,signal).catch(()=>null);
      const exit=birth==='0'?null:await (wake?readCleanupWake(wake,readExit):readExit());
      if(!stillOwned())return {ok:false,reason:'unconfirmed',msgs:['变速清理归属已变化']};
      if(wake&&exit?.powerRetired===true)throw retiredCleanupWake;
      if(exit?.pid!==pid||exit.exitOf!==birth||exit.exitConfirmed!==true){
        if(wake)throw unknownCleanupInventory;
        return {ok:false,reason:'unconfirmed',msgs:['原变速进程退出尚未确认，保留清理归属']};
      }
      speedCleanupLease=null;
      if(sameSpeedLease(capturedSession?.target||null,sessionTarget))speedSession=null;
      releaseSpeedObservations();
      return {ok:true,msgs:['原变速进程已结束，清理归属已归还']};
    }
    if(wake&&possiblyDispatchedCleanup.has(wake.lease))return {ok:false,reason:'unconfirmed',msgs:['原变速清理结果待确认，不自动重发']};
  }
  const current = cleanupOldTarget ? null : await detectGame(true).catch(() => null);
  const currentTarget = current ? valveTargetFromGame(current) : null;
  const sameAsValve = !!currentTarget && sameSpeedLease(sessionTarget,currentTarget)&&normalizedSpeedPath(sessionTarget.path)===normalizedSpeedPath(currentTarget.path);
  if (!cleanupOldTarget && !sameAsValve) {
    return { ok: true, skipped: true, safeFallback: true, reason: 'valve_target_mismatch', msgs: ['The current valve target is different; kept at 1x'] };
  }
  // Target-change cleanup may use the saved old instance only. It never
  // re-elects a process by PID; the PowerShell transaction checks its saved
  // creation time before sending any OpenSpeedy command.
  const clearTarget = cleanupOldTarget ? sessionTarget : currentTarget!;
  const request: SpeedRequestContext = {
    id: ++speedOperationSequence,
    source,
    requestedAt: Date.now(),
    intentEpoch: speedIntentEpoch,
    admission,
  };
  await log(
    `QUEUE diagVersion=4 appSession=${speedDiagnosticSession} op=${request.id} source=${source} ` +
    `pid=${clearTarget.pid} processCreated=${clearTarget.processCreated} action=clear`,
  );
  return enqueueSpeedOperation<SpeedResult>(async()=>{
    if(speedCleanupLease!==capturedCleanup||!sameSpeedLease(currentSpeedCleanupTarget(),clearTarget))return {ok:false,reason:'unconfirmed',msgs:['原变速清理归属已被替代']};
    if(wake){
      const requireCurrent=(fresh:SharedPowerLifecycleSnapshot)=>{
        if(!cleanupWakeNativeScope(wake,fresh)||!cleanupWakeCurrent(wake,getSharedPowerLifecycle()))throw retiredCleanupWake;
      };
      const readPower=async()=>{
        const acceptReadback=beginSharedPowerLifecycleReadback();
        const state=await readCleanupWake(wake,signal=>powerLifecycle.get(undefined,signal));
        acceptReadback(state);
        return state;
      };
      requireCurrent(await readPower());
      // Only a local checkpoint or a definitive Native no-dispatch receipt
      // can transfer this cleanup to a later admitted wake.
      return speedOp(clearTarget.pid,{kind:'clear'},clearTarget,{...request,recoverUnsubmittedCleanup:true,admission:{
        generation:wake.generation,notificationSequence:wake.sequence,suspendSerial:wake.suspendSerial,
        checkpoint:async()=>requireCurrent(await readPower()),
      }});
    }
    const cleanupAdmission=resetAdmission??await captureManualSpeedPower(false);
    if(!cleanupAdmission)return speedPowerUnavailable();
    return speedOp(clearTarget.pid,{kind:'clear'},clearTarget,{...request,admission:cleanupAdmission});
  });
}

// Event-driven mirror refresh; uses the same session, never polls or persists.
const speedStateListeners = new Set<() => void>();
export function onGameSpeedStateChanged(listener: () => void): () => void { speedStateListeners.add(listener); return () => { speedStateListeners.delete(listener); }; }
function notifySpeedStateChanged() { for (const listener of speedStateListeners) { try { listener(); } catch {} } }
export function startSpeedCleanupReadback(): () => void {
  const lifetime=new AbortController();
  let active:AbortController|undefined;
  let lastReadyScope:string|undefined;
  let readyRevision=0;
  let intakeFinished=false;
  let intakeNoticeRevision=0;
  let intakeRetryUsed=false;
  let reread=false;
  let stopPower=()=>{};
  function requestReadback(){
    if(lastReadyScope===undefined||lifetime.signal.aborted)return;
    if(active)reread=true;
    else readReady();
  }
  const stopNotice=on('shell.cleanupReceiptChanged',()=>{
    if(!intakeFinished)++intakeNoticeRevision;
    requestReadback();
  });
  function disconnect(){stopPower();stopNotice();}

  function readReady(){
    const pass=new AbortController();
    active=pass;
    void (async()=>{
      if(!intakeFinished){
        let intakeRevision=intakeNoticeRevision;
        let rows=await shell.pendingCleanupCompletions(pass.signal).catch(()=>null);
        // The completion notice can be lost along with the initial list reply.
        if(!Array.isArray(rows)&&!pass.signal.aborted&&!intakeRetryUsed){
          intakeRetryUsed=true;
          intakeRevision=intakeNoticeRevision;
          rows=await shell.pendingCleanupCompletions(pass.signal).catch(()=>null);
        }
        if(!Array.isArray(rows)||pass.signal.aborted)return;
        // A notice received while listing may refer to a receipt absent from this reply.
        intakeFinished=intakeRevision===intakeNoticeRevision;
        for(const row of rows)recoveredCleanupCompletions.set(row.key,row);
        if(recoveredCleanupCompletions.size)notifySpeedStateChanged();
      }
      await Promise.all([...recoveredCleanupCompletions].map(async ([key,receipt])=>{
        if(pass.signal.aborted)return;
        const read=await shell.readCleanupCompletion(receipt,pass.signal).catch(()=>null);
        if(pass.signal.aborted)return;
        const settled=read?.completed===true||read?.disposition==='not_dispatched';
        const exit=settled?null:await proc.identity(receipt.pid,5000,receipt.processCreated,pass.signal).catch(()=>null);
        if(pass.signal.aborted||recoveredCleanupCompletions.get(key)!==receipt)return;
        if(settled||(exit?.pid===receipt.pid&&exit.exitOf===receipt.processCreated&&exit.exitConfirmed===true)){
          recoveredCleanupCompletions.delete(key);
          notifySpeedStateChanged();
        }
      }));
    })().catch(()=>{}).finally(()=>{
      if(active!==pass)return;
      active=undefined;
      if(pass.signal.aborted)return;
      if(intakeFinished&&!recoveredCleanupCompletions.size){disconnect();return;}
      if(reread){reread=false;readReady();}
    });
  }
  stopPower=onSharedPowerLifecycle(power=>{
    const scope=isSharedPowerLifecycleAdmitted(power)?JSON.stringify([
      power.generation,power.suspendSerial,power.observedNotificationSequence,power.admissionRevision,power.publicationRevision,
    ]):undefined;
    if(scope===lastReadyScope)return;
    lastReadyScope=scope;
    const revision=++readyRevision;
    const previous=active;
    active=undefined;
    reread=false;
    intakeRetryUsed=false;
    previous?.abort();
    if(revision===readyRevision&&scope!==undefined&&!active&&!lifetime.signal.aborted)readReady();
  },{observeNotificationSequence:true,observeSuspendSerial:true,observePublicationRevision:true,onReadyRecheck:requestReadback});
  return ()=>{lifetime.abort();active?.abort();disconnect();recoveredCleanupCompletions.clear();};
}
async function runManualSpeedAction(admission:SpeedOperationAdmission|undefined, action:()=>Promise<SpeedResult>):Promise<SpeedResult> {
  // Keep the public source alive until the last manual checkpoint, even when
  // no cleanup lease or other consumer has subscribed yet.
  const release = admission ? undefined : onSharedPowerLifecycle(() => {});
  try { return await action(); } finally { release?.(); notifySpeedStateChanged(); }
}
export async function applyGameSpeed(pid: number, factor: number, target?: SpeedTargetIdentity, source: SpeedOperationSource = 'user-factor', admission?: SpeedOperationAdmission): Promise<SpeedResult> {
  return runManualSpeedAction(admission, () => applyGameSpeedInternal(pid, factor, target, source, admission));
}
export async function clearGameSpeed(pid: number, source: SpeedOperationSource = 'unknown', admission?: SpeedOperationAdmission): Promise<SpeedResult> {
  return runManualSpeedAction(admission, () => clearGameSpeedInternal(pid, source, admission));
}
