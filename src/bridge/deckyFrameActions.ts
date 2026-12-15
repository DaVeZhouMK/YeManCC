// Independent AC/DC frame limits: original frame model, original EXE store and
// original RTSS owner. No performance-combination FPS and no second limiter.
import { frameRatePair, frameRateSetting, dedicatedFrameRateRecord, FRAME_RATE_CEILINGS, type FrameRatePair, type FrameRateSetting } from './frameRateModel';
import { gameMirrorIdentity, type GameMirrorGyroDefaults } from './deckyGameActions';
import type { ExplicitFrameRateEdit } from './frameRateLimits';
import type { DetectedGame } from './gamedetect';
import type { PowerLifecycleState } from './api';
import type { GameCustomConfig, PerformanceScheduleConfig } from './performanceSchedule';
import type { RelayMutationContext } from './deckyMirrorRelay';
import type { captureSharedPowerPublicationPermit } from './powerLifecycleState';
type FramePowerPermit = NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>;
type FrameSettingsPower = FramePowerPermit['wire'] & {check:()=>void;confirm:()=>Promise<void>};
export interface FrameMirrorRead { pair:FrameRatePair; global:FrameRatePair; config:GameCustomConfig; schedule:PerformanceScheduleConfig|null; game:DetectedGame|null; dedicated:boolean; source:string; }
export function editMirrorFrameSetting(current:FrameRateSetting,kind:'fps'|'ceiling',value:string):FrameRateSetting {
  const numeric=Number(value);
  if(!Number.isSafeInteger(numeric)||String(numeric)!==value)throw Error('FRAME_MIRROR_INVALID_VALUE');
  if(kind==='fps'){
    if(!current.fps || numeric<15 || numeric>current.ceiling)throw Error('FRAME_MIRROR_INVALID_VALUE');
    return frameRateSetting({...current,fps:numeric,lastFps:numeric});
  }
  if(!FRAME_RATE_CEILINGS.includes(numeric))throw Error('FRAME_MIRROR_INVALID_VALUE');
  if(numeric===0)return frameRateSetting({fps:0,ceiling:0,lastFps:current.fps||current.lastFps});
  const fps=numeric;
  return frameRateSetting({...current,fps,lastFps:fps,ceiling:numeric});
}
export function createFrameMirrorActions(deps:{
  allowed:()=>boolean;game:()=>DetectedGame|null;side:()=> 'ac'|'dc'|null;power:(context:RelayMutationContext)=>Promise<PowerLifecycleState>;
  acquire:(owner:string)=>(()=>void)|null;read:()=>Promise<FrameMirrorRead>;key:(game:DetectedGame)=>string;
  label:(game:DetectedGame)=>string;gyro:()=>Promise<GameMirrorGyroDefaults>;
  capturePower?:()=>FramePowerPermit|null;
  save:(config:GameCustomConfig,verify:()=>void,verifySource:(current:GameCustomConfig)=>void,power?:FramePowerPermit)=>Promise<void>;saveGlobal:(side:'ac'|'dc',value:FrameRateSetting,verify:()=>void,expected:FrameRateSetting,power?:FrameSettingsPower)=>Promise<unknown>;
  apply:(current:()=>boolean,reloadAfterWake:false,edit:ExplicitFrameRateEdit)=>Promise<boolean>;
}) { return { async execute(args:Record<string,unknown>,context:RelayMutationContext) {
  if(Object.keys(args).length!==2 || typeof args.field!=='string' || !/^(ac|dc)(Fps|Ceiling)$/.test(args.field) || typeof args.value!=='string')throw Error('FRAME_MIRROR_INVALID_REQUEST');
  const side=args.field.startsWith('ac')?'ac':'dc',kind=args.field.endsWith('Fps')?'fps':'ceiling';
  const identity=context.gameIdentity??'',source=context.controlAdmission?.frames;
  const permit=context.framePowerPermit??deps.capturePower?.();
  const checkpoint=()=>{context.checkpoint();if(!deps.allowed()||deps.side()!==side||gameMirrorIdentity(deps.game())!==identity)throw Error('FRAME_MIRROR_TARGET_CHANGED');
    if((permit||deps.capturePower)&&!permit?.current())throw Error('FRAME_MIRROR_POWER_NOT_READY');};
  checkpoint();if(typeof source!=='string')throw Error('FRAME_MIRROR_SOURCE_REQUIRED');
  const release=deps.acquire('decky-independent-frame-rate');if(!release)throw Error('FRAME_MIRROR_BUSY');
  const requirePower=async()=>{
    checkpoint();const power=await deps.power(context);checkpoint();
    if(power.generation!==context.generation||power.phase!=='ready'||!power.hardwareWritesAllowed)throw Error('FRAME_MIRROR_POWER_NOT_READY');
    if(permit){
      const [generation,serial,sequence]=permit.wire.powerScope;
      if(power.known!==true||power.generation!==generation||power.suspendSerial!==serial||
        power.observedNotificationSequence!==sequence||power.publicationRevision!==permit.wire.powerPublicationRevision)
        throw Error('FRAME_MIRROR_POWER_NOT_READY');
    }
  };
  try {
    await requirePower();const read=await deps.read();checkpoint();
    if(read.source!==source)throw Error('FRAME_MIRROR_SOURCE_CHANGED');
    const pair=frameRatePair(read.pair),previous=pair[side],next=editMirrorFrameSetting(previous,kind,args.value);
    const key=read.game?deps.key(read.game):'',entry=key?read.config.entries[key]:undefined;
    // Recognizing a game is not consent to create its dedicated profile.
    const dedicated=!!read.game && !!entry && entry.enabled!==false;
    const needsMemory=dedicated && (read.config.rtss[key]?.enabled===false || !read.config.rtss[key]);
    const saveRequired=needsMemory || JSON.stringify(next)!==JSON.stringify(pair[side]);
    pair[side]=next;
    let nextConfig:GameCustomConfig|undefined;
    if(read.game && dedicated){
      if(!Number.isSafeInteger(read.game.pid)||read.game.pid<=0||!read.game.processCreated)throw Error('FRAME_MIRROR_TARGET_CHANGED');
      if(!key || !read.schedule)throw Error('FRAME_MIRROR_GAME_SOURCE_REQUIRED');
      // An FPS intent edits RTSS only. Profile creation/import and remembered
      // controller/gyro/performance values belong to their own explicit actions.
      if(saveRequired)nextConfig={...read.config,rtss:{...read.config.rtss,[key]:{...read.config.rtss[key],...dedicatedFrameRateRecord(pair)}}};
    }
    // Re-read the original sources immediately before their original save boundary.
    const final=await deps.read();checkpoint();if(final.source!==source)throw Error('FRAME_MIRROR_SOURCE_CHANGED');
    if(saveRequired){
      await requirePower();
      if(nextConfig){
        // This save submits the whole document. Validate its source again inside the store's write queue.
        const expectedConfig=JSON.stringify(final.config);
        await deps.save(nextConfig,checkpoint,current=>{
          if(JSON.stringify(current)!==expectedConfig)throw Error('FRAME_MIRROR_SOURCE_CHANGED');
        },permit??undefined);
      } else await deps.saveGlobal(side,next,checkpoint,previous,permit?{...permit.wire,check:checkpoint,confirm:requirePower}:undefined);
    }
    const current=()=>{try{checkpoint();return true;}catch{return false;}};
    let applied=false;
    // Decky submits an explicit edit (or a same-value retry) to YMCC. A disk
    // match never acknowledges a live dispatch, and a retired peer cannot send it.
    try {
      await requirePower();
      if(current()) {
        const confirmed=await deps.apply(current,false,{side,dedicated,fps:next.fps});
        if(confirmed){
          await requirePower();
          applied=current();
        }
      }
    } catch { /* application unconfirmed */ }
    const prefix=saveRequired?'已保存独立帧率；':'独立帧率设置未变；';
    return {saved:saveRequired,applied,pending:!applied,notice:prefix+(applied?'已向 RTSS 下发':'RTSS 下发尚未确认，可重新提交')};
  } finally {release();}
} }; }
