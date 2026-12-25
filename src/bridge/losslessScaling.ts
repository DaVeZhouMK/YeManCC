// Thin mirror adapter only. All writes/start/stop are owned by YMCC quickapp.ts.
import { waitForDeckyLosslessAction, deckyLosslessText, type DeckyLosslessDiagnostic, type LosslessActionPhase } from './deckyLosslessState';
import { powerLifecycle } from './api';
import { losslessToggleValue } from './losslessProgramState';
import { getLosslessGameState, setLosslessScalingEnabled, onLosslessScalingChanged } from './quickapp';
import { ySettings } from '../components/yLosslessOptions';
import { getPolicyGame } from './gamePolicyTarget';
import { gameMirrorIdentity } from './deckyGameActions';
import { tryAcquireQuickAction } from './quickActionLock';
import type { MirrorField } from '../../decky-plugin/src/mirrorClient';
import type { RelayMutationContext } from './deckyMirrorRelay';
import type { MirrorActionResult } from './deckyFanActions';
export { onLosslessScalingChanged };
export async function readLosslessScaling(gamePath:string){return getLosslessGameState(gamePath);}
export function losslessSwitchEnabled(document:LsDocument|null):boolean {
  return losslessToggleValue(document)==='off';
}
export function losslessField(document:Awaited<ReturnType<typeof readLosslessScaling>>|null,pending=false):MirrorField {
  // Decky shows ON only when the current game profile and LS process are both enabled.
  // UIAutomation is optional: a hidden LS window must still allow explicit control.
  const active=losslessSwitchEnabled(document);
  return {nextValue:losslessToggleValue(document),value:document ? document.running&&document.enabled===null?'unknown':active?'on':'off' : 'unknown',supported:!!document?.controlAvailable&&!pending&&!document.pending,
    choices:[{data:'off',label:'关闭'},{data:'on',label:'开启'}]};
}
export type LsDocument=Awaited<ReturnType<typeof readLosslessScaling>>;
// Diagnostic correlation within a view only; never an admission or retry key.
let actionSerial=0;
function nextActionTrace():readonly [number,number]|undefined {
  try {
    const origin=Math.floor(performance.timeOrigin);
    if(Number.isSafeInteger(origin)&&origin>0&&actionSerial<Number.MAX_SAFE_INTEGER)
      return [origin,++actionSerial];
  } catch { /* A missing clock must not interfere with the action. */ }
  return undefined;
}
export async function setLosslessFromMirror(args:Record<string,unknown>,context:RelayMutationContext,diagnostic?:DeckyLosslessDiagnostic):Promise<MirrorActionResult> {
  if(Object.keys(args).length!==2||args.field!=='losslessScaling'||!['on','off'].includes(String(args.value)))throw new Error('LOSSLESS_INVALID_REQUEST');
  const game=getPolicyGame(),identity=gameMirrorIdentity(game);
  if(!game||!game.path||!game.processCreated||!Number.isSafeInteger(game.pid)||game.pid<=0||identity!==context.gameIdentity||typeof context.gameAdmission?.lossless!=='string')throw new Error('LOSSLESS_GAME_UNCONFIRMED');
  context.checkpoint();
  const permit=context.gameActionPermit;
  if(!permit?.current()||permit.wire.powerScope[0]!==context.generation)throw new Error('LOSSLESS_POWER_NOT_READY');
  const checkPower=()=>{
    context.checkpoint();
    if(!permit.current())throw new Error('LOSSLESS_POWER_NOT_READY');
    if(gameMirrorIdentity(getPolicyGame())!==identity)throw new Error('LOSSLESS_GAME_CHANGED');
  };
  const readPower=()=>context.readPower?context.readPower(signal=>powerLifecycle.get(undefined,signal)):powerLifecycle.get();
  const confirmPower=async(checkpoint:()=>void)=>{
    checkpoint();
    const power=await readPower();
    checkpoint();
    const [generation,suspendSerial,notificationSequence]=permit.wire.powerScope;
    if(power.known!==true||power.phase!=='ready'||!power.hardwareWritesAllowed||power.notificationPending===true||
      power.generation!==generation||power.suspendSerial!==suspendSerial||power.observedNotificationSequence!==notificationSequence||
      power.publicationRevision!==permit.wire.powerPublicationRevision)throw new Error('LOSSLESS_POWER_NOT_READY');
  };
  const release=tryAcquireQuickAction('decky-lossless-mirror');if(!release)throw new Error('LOSSLESS_BUSY');
  // Only low-frequency user actions, never the periodic observation path.
  const actionTraceV1=diagnostic?nextActionTrace():undefined;
  let phase:LosslessActionPhase='power-entry';
  const requestedOnV1=args.value==='on';
  const report:DeckyLosslessDiagnostic=(event,detail)=>{
    const failed=event==='lossless-action-timeout'||(event==='lossless-action-finished'&&detail.completed===false);
    diagnostic?.(event,{...detail,...(actionTraceV1?{actionTraceV1}:{}),
      ...(failed?{actionPhaseV1:phase,requestedOnV1}:{})});
  };
  const outcome=await waitForDeckyLosslessAction(async budgetCheckpoint=>{
    const checkpoint=Object.assign(budgetCheckpoint,{permit,yOptions:args.value==='on'?ySettings(game.path):undefined});
    try {
      await confirmPower(checkpoint);
      phase='read';
      const document=await readLosslessScaling(game.path);checkpoint();
      phase='admission';
      if(document.xml!==context.gameAdmission!.lossless)throw new Error('GAME_MIRROR_SOURCE_CHANGED');
      if(!document.controlAvailable)throw new Error('LOSSLESS_CONTROL_UNAVAILABLE');
      phase='power-before-owner';
      await confirmPower(checkpoint);
      phase='owner';
      // The same entry used by YMCC owns the real action and receipts.
      const result=await setLosslessScalingEnabled(game.path,args.value==='on',checkpoint,game);
      phase='power-after-owner';
      await confirmPower(checkpoint);
      return {saved:false,applied:result.confirmed,pending:result.pending??!result.confirmed,notice:deckyLosslessText(result.notice)};
    }finally{release();}
  },checkPower,report,15000);
  if(outcome.pending)await confirmPower(checkPower);
  checkPower();
  return outcome.pending===true?{saved:false,applied:false,pending:true,notice:outcome.expired?'LosslessScaling 自愈操作 40 秒内未获确认；已停止追加重试，可继续使用其他设置':'LosslessScaling 正在后台自愈；最多自动重试 1 次，完成后更新状态'}:outcome.result;
}
