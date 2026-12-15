// Dedicated-profile intents use the existing game command, mutex and store owners.
import {gamePolicyKey} from './gamePolicyHysteresis';
import {captureGameCustomProfileTarget} from './gameCustomProfileTarget';
import {gameMirrorIdentity,makeGameMirrorEntry,type GameMirrorGyroDefaults} from './deckyGameActions';
import type {VirtualTargetPolicy} from './virtualTargetPolicy';
import type {DetectedGame} from './gamedetect';
import type {ContinuousPerformanceSnapshot} from './performanceControls';
import type {GameAutoMemoryPolicy,GameCustomConfig,GameCustomProfile,GameCustomProfileTarget,PerformanceScheduleConfig} from './performanceSchedule';
import type {FrameRatePair} from './frameRateLimits';
import type {RelayMutationContext} from './deckyMirrorRelay';
import type {captureSharedPowerPublicationPermit} from './powerLifecycleState';
type ProfileMutationPermit = ReturnType<typeof captureSharedPowerPublicationPermit>;
export const gameProfileRevision=(config:GameCustomConfig,key:string)=>JSON.stringify([config.entries[key]??null,config.rtss[key]??null]);
export const gameProfileImportSource=(s:ContinuousPerformanceSnapshot)=>JSON.stringify([s.identity,s.controls,s.frameRates]);
export interface ProfileMirrorDeps {
  allowed:()=>boolean;game:()=>DetectedGame|null;label:(game:DetectedGame)=>string;
  settingsGeneration:()=>number;
  power:(context:RelayMutationContext)=>Promise<{phase:string;hardwareWritesAllowed:boolean;generation:number}>;
  acquire:(label:string)=>(()=>void)|null;load:(access?:'read-only')=>Promise<GameCustomConfig>;
  schedule:()=>Promise<PerformanceScheduleConfig>;currentSchedule:()=>PerformanceScheduleConfig|null;
  snapshot:()=>Promise<ContinuousPerformanceSnapshot>;gyro?:()=>Promise<GameMirrorGyroDefaults>;
  targetPolicy?:()=>VirtualTargetPolicy|null;
  import:(target:GameCustomProfileTarget,revision:string,entry:GameCustomProfile,frames:FrameRatePair,checkpoint:()=>void,permit?:ProfileMutationPermit,restoreDisabled?:boolean)=>Promise<void>;
  captureProfilePower?:()=>ProfileMutationPermit;
  remove:(target:GameCustomProfileTarget,revision:string,permit:ProfileMutationPermit,confirmed:boolean | GameAutoMemoryPolicy)=>Promise<void>;
  restore:(current:()=>boolean)=>Promise<string>;
}
export function createProfileMirrorActions(deps:ProfileMirrorDeps) {
 return {async execute(args:Record<string,unknown>,context:RelayMutationContext) {
  if(Object.keys(args).length!==2||args.field!=='profile'||!['dedicated','global','restore'].includes(args.value as string))throw Error('GAME_PROFILE_INVALID_REQUEST');
  const restoring=args.value==='restore';
  const admission=context.gameAdmission;
  if(!admission||typeof admission.profile!=='string'||args.value!=='global'&&typeof admission.profileSource!=='string'||!context.gameIdentity)throw Error('GAME_PROFILE_ADMISSION_REQUIRED');
  const captured=deps.game();
  if(!captured||!gamePolicyKey(captured)||captured.pid<=0||!captured.processCreated||gameMirrorIdentity(captured)!==context.gameIdentity)throw Error('GAME_PROFILE_TARGET_CHANGED');
  const game=structuredClone(captured),key=gamePolicyKey(game),target=captureGameCustomProfileTarget(game,deps.settingsGeneration());
  const checkpoint=()=>{context.checkpoint();if(!deps.allowed()||gameMirrorIdentity(deps.game())!==context.gameIdentity||deps.settingsGeneration()!==target.generation)throw Error('GAME_PROFILE_TARGET_CHANGED');};
  const original = context.gameActionPermit ?? deps.captureProfilePower?.();
  if(deps.captureProfilePower && (!original || original.wire.powerScope[0]!==context.generation))throw Error('GAME_PROFILE_POWER_NOT_READY');
  const profilePermit = original ? {...original,current:()=>{try{checkpoint();return original.current();}catch{return false;}}} : null;
  const gate=async()=>{checkpoint();const p=await deps.power(context);checkpoint();if(p.phase!=='ready'||p.hardwareWritesAllowed!==true||p.generation!==context.generation||profilePermit?.current()===false)throw Error('GAME_PROFILE_POWER_NOT_READY');};
  await gate();const release=deps.acquire('decky-game-profile');if(!release)throw Error('GAME_PROFILE_BUSY');
  try {
   const config=await deps.load('read-only');checkpoint();if(gameProfileRevision(config,key)!==admission.profile)throw Error('GAME_PROFILE_SOURCE_CHANGED');
   if(args.value==='global') {
    if(!config.entries[key])throw Error('GAME_PROFILE_NOT_FOUND');
    if(config.entries[key].enabled===false)return {saved:false,applied:false,notice:'当前游戏已使用全局配置'};
    const confirmed=admission.excludeOnRemove??{autoMemory:config.autoMemory,autoMemoryExcluded:structuredClone(config.autoMemoryExcluded)};
    await gate();await deps.remove(target,admission.profile,profilePermit,confirmed);
   } else {
    if(restoring&&config.entries[key]?.enabled!==false)throw Error('GAME_PROFILE_SOURCE_CHANGED');
    if(config.entries[key]?.enabled!==false&&config.entries[key])return {saved:false,applied:false,notice:'当前游戏已使用专属配置'};
    const schedule=await deps.schedule();checkpoint();if(JSON.stringify(schedule)!==admission.schedule)throw Error('GAME_PROFILE_SOURCE_CHANGED');
    const source=await deps.snapshot();checkpoint();if(gameProfileImportSource(source)!==admission.profileSource||source.identity.scope!=='global')throw Error('GAME_PROFILE_SOURCE_CHANGED');
    const entry=makeGameMirrorEntry(undefined,schedule,deps.label(game));
    entry.enabled=true;entry.controls=structuredClone(source.controls);
    entry.hyperThreadPolicyEnabled=source.hyperThreadMode!=='default';entry.hyperThreadPolicy=source.hyperThreadMode;
    await gate();
    const fresh=await deps.snapshot();checkpoint();if(gameProfileImportSource(fresh)!==admission.profileSource)throw Error('GAME_PROFILE_SOURCE_CHANGED');
    await gate();
    await deps.import(target,admission.profile,entry,structuredClone(source.frameRates),()=>{checkpoint();if(JSON.stringify(deps.currentSchedule())!==admission.schedule)throw Error('GAME_PROFILE_SOURCE_CHANGED');},profilePermit,restoring);
   }
   // The file commit has succeeded. A later apply failure must not be reported as an unsaved edit.
   const removing=args.value==='global';
   const notice=removing?'已删除游戏专属配置':restoring?'已恢复游戏专属配置':'已将当前配置导入游戏专属';
   try {
    await gate();
    const owner=await deps.restore(()=>{try{checkpoint();return profilePermit?.current()!==false;}catch{return false;} });
    await gate();
    if(owner==='none')return {saved:true,applied:false,pending:true,notice:notice+'；等待 YMCC 应用'};
    return {saved:true,applied:true,pending:false,notice:removing?notice+'，恢复全局配置':notice};
   }
   catch(error) {return {saved:true,applied:false,pending:true,notice:notice+'；应用未完成：'+(error as Error).message};}
  } finally {release();}
 }};
}
