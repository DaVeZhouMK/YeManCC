// Admission/geometry only. Sampling is owned by YMCC's existing native worker.
export const FRAME_TIME_SOURCE = 'hwinfo-presented-avg' as const;
export type FrameTimeSource = typeof FRAME_TIME_SOURCE | 'pm-display-change' | 'pm-present-start' | 'pm-ls-present' | 'pm-game-present';
export const MONITOR_MISSING_GRACE_MS = 5000;
export const MONITOR_CURVE_DISPLAY_MS = 200;
type LosslessFpsSource = 'hwinfo-lossless-presented' | 'hwinfo-lossless-displayed';
export type HwinfoFpsSource = 'hwinfo-presented' | 'hwinfo-displayed' | LosslessFpsSource;
export type PmFpsSource = 'pm-displayed' | 'pm-game-presented' | 'pm-lossless-displayed' | 'pm-lossless-presented' | 'pm-kernel-submit';
export type MonitorFpsSource = HwinfoFpsSource | PmFpsSource;
export function isPmFpsSource(source: unknown): source is PmFpsSource {
  return source === 'pm-kernel-submit' || source === 'pm-game-presented' || source === 'pm-displayed' || source === 'pm-lossless-displayed' || source === 'pm-lossless-presented';
}
export function isMonitorFpsSource(source: unknown): source is MonitorFpsSource {
  return isPmFpsSource(source) || isHwinfoFpsSource(source);
}
export function isLosslessFpsSource(source: unknown): source is LosslessFpsSource | 'pm-lossless-displayed' | 'pm-lossless-presented' {
  return source === 'pm-lossless-presented' || source === 'pm-lossless-displayed' || source === 'hwinfo-lossless-presented' || source === 'hwinfo-lossless-displayed';
}
export function isHwinfoFpsSource(source: unknown): source is HwinfoFpsSource {
  return source === 'hwinfo-presented' || source === 'hwinfo-displayed' || source === 'hwinfo-lossless-presented' || source === 'hwinfo-lossless-displayed';
}
// Feature detection only: presence of modern publisher metadata is not a
// validity, hardware freshness or GPU identity proof. Keep parser and consumer
// compatibility classification aligned without allocations or source reads.
type FpsMetadataPacket = { fpsSource?: unknown; fpsObservedAt?: unknown; fpsValidUntil?: unknown; fpsPollPeriodMs?: unknown; processCreated?: unknown };
export function hasExplicitFpsMetadata(packet: FpsMetadataPacket | null | undefined): boolean {
  return !!packet && (packet.fpsSource !== undefined || packet.fpsObservedAt !== undefined ||
    packet.fpsValidUntil !== undefined || packet.fpsPollPeriodMs !== undefined || packet.processCreated !== undefined);
}
export function monitorProducerLifetimeMs(period: unknown): number | null {
  return typeof period==='number' && Number.isSafeInteger(period) && period>=0 && period<=60000
    ? Math.max(MONITOR_MISSING_GRACE_MS,Math.min(6000,period+3000)) : null;
}
function observationDeadline(at: number, end: unknown, period: unknown): number {
  const lifetime=monitorProducerLifetimeMs(period);
  if(lifetime===null || typeof end!=='number' || !Number.isSafeInteger(end))return 0;
  if(end===at+lifetime)return end;
  // Older installed publishers used period+2s. Admit their original shorter
  // deadline without extending it locally or treating a reread as a sample.
  const oldLifetime=typeof period==='number'
    ? Math.max(MONITOR_MISSING_GRACE_MS,Math.min(6000,period+2000)) : null;
  return oldLifetime!==null && end===at+oldLifetime ? end : 0;
}
// New publishers supply a real observation proof. Older publishers retain the
// old bounded compatibility window; display grace never changes control health.
type FpsDisplayPacket = { ts?: unknown; fps?: unknown; pid?: unknown; fpsSource?: unknown; fpsObservedAt?: unknown; fpsValidUntil?: unknown; fpsPollPeriodMs?: unknown };
export function fpsDisplayFresh(packet: FpsDisplayPacket | null | undefined, now: number, hwDown: boolean): boolean {
  if (!packet || typeof packet.ts !== 'number' || !Number.isSafeInteger(packet.ts) || packet.ts <= 0 || packet.ts > now ||
      typeof packet.fps !== 'number' || !Number.isFinite(packet.fps) || packet.fps < 0 || packet.fps > 1000000 ||
      typeof packet.pid !== 'number' || !Number.isSafeInteger(packet.pid) || packet.pid <= 0) return false;
  if (packet.fpsSource !== undefined || packet.fpsObservedAt !== undefined || packet.fpsValidUntil !== undefined || packet.fpsPollPeriodMs !== undefined) {
    const ts = packet.fpsObservedAt;
    if (!isMonitorFpsSource(packet.fpsSource) || typeof ts !== 'number' || !Number.isSafeInteger(ts) || ts<=0 || ts>packet.ts || ts>now) return false;
    if (isPmFpsSource(packet.fpsSource))
      return packet.fps >= 1 && packet.fpsPollPeriodMs === 1000 && packet.fpsValidUntil === ts+2500 && now < ts+2500;
    if (packet.fpsValidUntil !== undefined || packet.fpsPollPeriodMs !== undefined)
      return now<observationDeadline(ts,packet.fpsValidUntil,packet.fpsPollPeriodMs);
    return now-ts < MONITOR_MISSING_GRACE_MS;
  }
  return !hwDown && now-packet.ts < 6000;
}
// Untagged legacy packets can serve their compatibility consumers, but
// cannot prove which producer measured FPS for a custom HUD.
export function hudFpsDisplayFresh(packet: FpsDisplayPacket | null | undefined, now: number, hwDown: boolean): boolean {
  return isMonitorFpsSource(packet?.fpsSource) && fpsDisplayFresh(packet, now, hwDown);
}
// Exact HWiNFO statistic with its own bounded producer proof. Missing values
// retain their last genuine proof only to its deadline; repeated delivery never renews it.
// When given, the coherent cache collection time bounds independent LOW data.
export function fps1DisplayFresh(packet: (FpsMetadataPacket & { ts?: unknown; fps1?: unknown; fps1Source?: unknown; fps1ObservedAt?: unknown; fps1ValidUntil?: unknown; fps1PollPeriodMs?: unknown }) | null | undefined, now: number, hwDown: boolean, snapshotAt?: number): boolean {
  if (!packet || packet.fpsSource==='pm-kernel-submit' || typeof packet.fps1 !== 'number' || !Number.isFinite(packet.fps1) || packet.fps1 < 0 || packet.fps1 > 1000000) return false;
  // Modern frame receipts do not prove the age/source of a latched LOW. Only
  // genuinely old packets keep the caller-bounded legacy FPS compatibility.
  if (packet.fps1Source === undefined && packet.fps1ObservedAt === undefined && packet.fps1ValidUntil === undefined && packet.fps1PollPeriodMs === undefined) return !hwDown && !hasExplicitFpsMetadata(packet);
  const pm = isPmFpsSource(packet.fpsSource);
  if (!pm && packet.fps1Source !== 'hwinfo-presented-1percent-low' && packet.fps1Source !== 'hwinfo-displayed-1percent-low') return false;
  if (snapshotAt !== undefined && !(Number.isSafeInteger(snapshotAt) && snapshotAt>0 && snapshotAt<=now &&
    typeof packet.ts==='number' && Number.isSafeInteger(packet.ts) && packet.ts>0 && packet.ts<=snapshotAt)) return false;
  const at=packet.fps1ObservedAt,end=packet.fps1ValidUntil,upper=snapshotAt===undefined?packet.ts:snapshotAt;
  if (!(typeof at==='number' && Number.isSafeInteger(at) && at>0 && at<=now &&
    typeof packet.ts==='number' && typeof upper==='number' && at<=upper &&
    typeof end==='number' && Number.isSafeInteger(end) && now<end)) return false;
  if (pm) return packet.fps1Source === (packet.fpsSource==='pm-game-presented' ? 'pm-game-low' :
    isLosslessFpsSource(packet.fpsSource) ? 'pm-lossless-low' : 'pm-display-low') &&
    packet.fps1 > 0 && at === packet.fpsObservedAt && end === at+2500 && packet.fpsValidUntil === end &&
    packet.fpsPollPeriodMs === 1000 && packet.fps1PollPeriodMs === 1000;
  return observationDeadline(at,end,packet.fps1PollPeriodMs)>now;
}
// Only a tagged display-change history may carry generated-frame ticks.
// '.' means no positive evidence; LS output alone is not a generated frame.
export const PM_WAVE_LIMIT=1440; // native monitor_pm_analysis.h::packet
export const WAVE_MS=5000;
export function isDisplayWave(source: unknown): boolean {
  return source==='pm-displayed'||source==='pm-game-presented'||source==='pm-lossless-displayed'||source==='pm-lossless-presented';
}
export function validFrameKinds(kinds: unknown, times: unknown): kinds is string {
  return typeof kinds==='string' && kinds.length>0 && kinds.length<=PM_WAVE_LIMIT && Array.isArray(times) &&
    times.length===kinds.length && !/[^G.]/.test(kinds) && kinds.includes('G');
}
export function validFrameTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 10000;
}
// Trust only normalization-owned frozen histories. Being frozen externally is
// insufficient: a frozen accessor can still return a different measurement.
const ownedFrameTimes = new WeakSet<object>();
// The HUD boundary has a deliberately broader value contract. Its immutable
// arrays can serve geometry caches, but never bypass presented-frame validation.
const ownedHudFrameTimes = new WeakSet<object>();
function freezeFrameTimeValues(input: unknown, limit: number): Array<number | null> {
  if (Array.isArray(input) && ownedFrameTimes.has(input)) return input as Array<number | null>;
  const count = Array.isArray(input) ? Math.min(input.length, limit) : 0;
  const start = Array.isArray(input) ? input.length - count : 0;
  const values = new Array<number | null>(count);
  for (let i=0;i<count;++i) { const value=input[start+i]; values[i]=validFrameTime(value)?value:null; }
  Object.freeze(values); ownedFrameTimes.add(values);
  return values;
}
// Preserve the HUD boundary's legacy first-120/nonnegative normalization for
// external data. Actual admitted histories already satisfy the stronger bounds.
export function boundedFrameTimeValues(input: unknown, pm=false): Array<number | null> {
  if (!Array.isArray(input)) return Object.freeze([]) as unknown as Array<number | null>;
  const limit=pm?PM_WAVE_LIMIT:120;
  if (input.length<=limit && (ownedFrameTimes.has(input) || ownedHudFrameTimes.has(input))) return input as Array<number | null>;
  const count=Math.min(input.length,limit), start=pm?input.length-count:0, values=new Array<number | null>(count);
  // Preserve the existing sparse-array holes, while producing a plain array
  // without inheriting caller getters or Array species/iterator behavior.
  for(let i=0;i<count;++i) if(start+i in input) { const value=input[start+i]; values[i]=typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null; }
  Object.freeze(values); ownedHudFrameTimes.add(values); return values;
}
// Native wire only. Both HUD transports continue to see the plain G/. string.
function unpackKinds(bits: unknown, length: number): string | undefined {
  if(typeof bits!=='string'||!length||bits.length!==Math.ceil(length/4)||/[^0-9a-f]/.test(bits))return;
  let kinds='';
  for(let i=0;i<bits.length;++i){
    const mask=parseInt(bits[i],16);
    if(i===bits.length-1 && length%4 && (mask >> (length%4)))return;
    for(let j=0;j<4 && kinds.length<length;++j)kinds+=(mask & (1<<j))?'G':'.';
  }
  return kinds;
}
export function presentedFrameTime(packet: FpsMetadataPacket & { fps?: unknown; pid?: unknown; frametime?: unknown; frameTimeSource?: unknown; frameTimeTs?: unknown; frameTimeValidUntil?: unknown; frameTimePollPeriodMs?: unknown; frameTimes?: unknown; frameKinds?: unknown; frameKindBits?: unknown } | null | undefined, freezeSamples = false) {
  const ts = packet?.frameTimeTs;
  if (!packet || packet.fpsSource==='pm-kernel-submit') return null;
  const pm=isPmFpsSource(packet.fpsSource);
  const present=packet.fpsSource==='pm-displayed' && packet.frameTimeSource==='pm-present-start' &&
    packet.frameKindBits===undefined && (packet.frameKinds===undefined || (typeof packet.frameKinds==='string' && !packet.frameKinds.includes('G')));
  const dxgiSource=packet.fpsSource==='pm-lossless-presented' ? 'pm-ls-present' :
    packet.fpsSource==='pm-game-presented' ? 'pm-game-present' : undefined;
  if (pm && ((dxgiSource ? packet.frameTimeSource!==dxgiSource || packet.frameKindBits!==undefined ||
      (packet.frameKinds!==undefined && (typeof packet.frameKinds!=='string' || /[^.]/.test(packet.frameKinds)))
    : !present && packet.frameTimeSource!=='pm-display-change') || packet.fpsObservedAt!==ts ||
    packet.fpsPollPeriodMs!==1000 || packet.frameTimePollPeriodMs!==1000 || typeof ts!=='number' ||
    packet.frameTimeValidUntil!==ts+2500 || packet.fpsValidUntil!==ts+2500)) return null;
  if ((!pm && packet.frameTimeSource !== FRAME_TIME_SOURCE) || typeof packet.fps !== 'number' || !Number.isFinite(packet.fps) || packet.fps <= 0 || packet.fps > 1000000 ||
      typeof packet.pid !== 'number' || !Number.isSafeInteger(packet.pid) || packet.pid <= 0 ||
      typeof ts !== 'number' || !Number.isSafeInteger(ts) || ts <= 0 || !validFrameTime(packet.frametime)) return null;
  const extended=packet.frameTimeValidUntil!==undefined || packet.frameTimePollPeriodMs!==undefined;
  const end=pm ? ts+2500 : extended ? observationDeadline(ts,packet.frameTimeValidUntil,packet.frameTimePollPeriodMs) : ts+MONITOR_MISSING_GRACE_MS;
  if (!end) return null;
  const limit=pm?PM_WAVE_LIMIT:120;
  const samples = Array.isArray(packet.frameTimes) && packet.frameTimes.length<=limit && ownedFrameTimes.has(packet.frameTimes)
    ? packet.frameTimes as Array<number | null>
    : freezeSamples ? freezeFrameTimeValues(packet.frameTimes,limit)
    : Array.isArray(packet.frameTimes) ? packet.frameTimes.slice(-limit).map(v => validFrameTime(v) ? v : null) : [];
  // A mismatched latest point must not draw an old application's history.
  const frameTimes = samples.length && samples[samples.length - 1] === packet.frametime ? samples : [];
  const kinds=pm && packet.frameKinds===undefined ? unpackKinds(packet.frameKindBits,frameTimes.length) : packet.frameKinds;
  return { frametime: packet.frametime, frameTimeSource: (pm?packet.frameTimeSource:FRAME_TIME_SOURCE) as FrameTimeSource, frameTimeTs: ts, frameTimes,
    ...(pm && validFrameKinds(kinds,frameTimes) ? {frameKinds:kinds} : {}), ...(extended ? {frameTimeValidUntil:end,frameTimePollPeriodMs:packet.frameTimePollPeriodMs as number} : {}) };
}
// Availability needs two adjacent valid points, not a generated SVG path.
export function hasFrameTimeCurve(times: Array<number | null>): boolean {
  let previousValid = false;
  for (let i=Math.max(0,times.length-PM_WAVE_LIMIT);i<times.length;++i) {
    const valid = validFrameTime(times[i]);
    if (valid && previousValid) return true;
    previousValid = valid;
  }
  return false;
}
const WAVE_MIN_MS=10, WAVE_MAX_MS=150;
// Intervals are consecutive Present or display deltas. Walk back from the newest
// endpoint in integer microseconds. A gap has unknown duration: never bridge
// it or pretend it took zero time. Negative x is the clipped scroll lead-in.
export function displayWave(times: readonly (number|null)[], kinds?: string) {
  const points:string[]=[], marks:string[]=[];
  let ageUs=0;
  for(let i=times.length-1;i>=Math.max(0,times.length-PM_WAVE_LIMIT)&&ageUs<6000000;--i){
    const ms=times[i];
    if(!validFrameTime(ms))break;
    const x=(240-240*ageUs/(WAVE_MS*1000)).toFixed(3);
    points.push(x+','+(39-38*Math.max(0,Math.min(1,(ms-WAVE_MIN_MS)/(WAVE_MAX_MS-WAVE_MIN_MS)))).toFixed(3));
    if(kinds?.length===times.length && kinds[i]==='G')marks.push('M'+x+' 36v4');
    ageUs+=Math.round(ms*1000);
  }
  return {paths:points.length>1?[points.reverse().join(' ')]:[],ticks:marks.join('')};
}
// Keep the newest sample on the right as the history warms up. Both the
// waveform and frame-generation marks use the same fixed 120-slot grid.
export function classicFrameX(index: number, count: number): number {
  return (120-count+index)*240/119;
}
export function frameTimeCurve(times: Array<number | null>, classic=false): string[] {
  const start = Math.max(0, times.length - 120), count = times.length - start;
  // Classic has a short plot: dedicate 2/3 of the height to 0–33.3 ms,
  // leaving room for stutters up to 80 ms. No averaging or moving axis.
  let max = 16.7;
  if(!classic) for (let i=start;i<times.length;++i) if (validFrameTime(times[i])) max = Math.max(max, times[i]!);
  const paths: string[] = []; let segment: string[] = [];
  const flush = () => { if (segment.length >= 2) paths.push(segment.join(' ')); segment = []; };
  for (let i=0;i<count;++i) {
    const value=times[start+i]; if (!validFrameTime(value)) { flush(); continue; }
    const x=classic ? classicFrameX(i,count) : i * 240 / Math.max(1,count-1);
    const height=classic ? (value<=100/3 ? value*.72 : 24+(value-100/3)*12/(80-100/3)) : value/max*36;
    segment.push(`${x},${38-Math.min(36,height)}`);
  }
  flush(); return paths;
}
// One cache per renderer, bounded to the 120 points actually drawn. Only our
// immutable arrays can skip comparisons; external/mutable arrays are reread.
export function createFrameTimeCurveCache(classic=false) {
  let previous: Array<number | null> | null = null, paths: readonly string[] = [];
  let previousOwned: Array<number | null> | null = null;
  return (times: Array<number | null>): readonly string[] => {
    const immutable=ownedFrameTimes.has(times)||ownedHudFrameTimes.has(times);
    if(immutable && times===previousOwned) return paths;
    previousOwned=immutable?times:null;
    const start = Math.max(0, times.length - 120), count = times.length - start;
    let same = previous !== null && previous.length === count;
    for (let i=0;same && i<count;++i) if (!Object.is(previous![i], times[start+i])) same = false;
    if (same) return paths;
    previous = times.slice(start); paths = Object.freeze(frameTimeCurve(previous,classic));
    return paths;
  };
}
