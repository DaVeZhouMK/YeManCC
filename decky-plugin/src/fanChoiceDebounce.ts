// One global fan choice. Debounce only user input; readiness remains with YMCC.
import type { MirrorFanIntentState } from './mirrorClient';
export const FAN_CHOICE_DELAY_MS = 2000;
export const FAN_CHOICES = [{data:'off',label:'关闭'},{data:'soft',label:'轻柔转速'},{data:'balanced',label:'均衡转速'},{data:'aggressive',label:'暴力转速'}];
type FanView=NonNullable<MirrorFanIntentState['snapshot']>;
type FanOrigin=Pick<FanView,'runId'|'revision'|'generation'|'game'> & {fan:Pick<FanView['fan'],'enabled'|'preset'>};
export interface PendingFanChoice { value:string; snapshot:FanOrigin; }
function captureOrigin({runId,revision,generation,game,fan}:FanOrigin):FanOrigin {
  return {runId,revision,generation,game:game?{identity:game.identity}:null,fan:{enabled:fan.enabled,preset:fan.preset}};
}
export class FanChoiceDebounce {
  private pending:PendingFanChoice|null=null;
  private editing=false;
  private disposed=false;
  private applying=false;
  private timer:ReturnType<typeof setTimeout>|null=null;
  private releaseVersion=0;
  private listeners=new Set<()=>void>();
  constructor(private deps:{state:()=>MirrorFanIntentState;send:(choice:PendingFanChoice)=>Promise<unknown>;schedule:typeof setTimeout;cancel:typeof clearTimeout}){}
  snapshot(){return this.pending?{value:this.pending.value}:null;}
  hasWork(){return this.pending!==null||this.applying;}
  subscribe(listener:()=>void){this.listeners.add(listener);return()=>{this.listeners.delete(listener);};}
  // Display subscriptions must not interrupt sending, settlement or demand release.
  private notify(){for(const listener of this.listeners){try{listener();}catch{}}}
  private valid(choice:PendingFanChoice,state:MirrorFanIntentState){
    const current=state.snapshot,expected=choice.snapshot;
    return state.connected&&!state.busy&&current?.actions?.fan===true&&current.fan.canToggle===true&&
      current.runId===expected.runId&&current.generation===expected.generation&&Number.isSafeInteger(current.revision)&&current.revision>=expected.revision&&
      current.fan.enabled===expected.fan.enabled&&current.fan.preset===expected.fan.preset&&
      FAN_CHOICES.some(o=>o.data===choice.value)&&(choice.value==='off'||current.fan.choices.some(o=>o.data===choice.value&&!o.disabled));
  }
  observe(state:MirrorFanIntentState){if(!this.pending)return;if(!this.valid(this.pending,state)){this.cancel();return;}if(state.snapshot!.revision>this.pending.snapshot.revision)this.pending.snapshot=captureOrigin(state.snapshot!);}
  begin(){if(this.disposed||this.applying)return;this.editing=true;if(this.timer!==null)this.deps.cancel(this.timer);this.timer=null;}
  end(){if(!this.editing)return;this.editing=false;if(this.pending)this.arm(this.pending);}
  private arm(choice:PendingFanChoice){
    // Two releases can refer to the same choice after a touch without edits.
    const version=++this.releaseVersion;
    this.timer=this.deps.schedule(()=>{
    if(version!==this.releaseVersion||this.disposed||this.pending!==choice||this.editing)return;
    this.timer=null;
    const state=this.deps.state();
    if(!this.valid(choice,state)){this.cancel();return;}
    choice.snapshot=captureOrigin(state.snapshot!);
    // Hold background demand through send/reply, not only through the timer.
    this.pending=null;this.applying=true;this.notify();
    // Display callbacks can unload this queue or revoke the current fan source.
    // Recheck after notification, before handing this intent to the shared owner.
    if(this.disposed||!this.applying)return;
    const admitted=this.deps.state();
    if(!this.valid(choice,admitted)){this.applying=false;this.notify();return;}
    choice.snapshot=captureOrigin(admitted.snapshot!);
    let result:Promise<unknown>;
    try{result=this.deps.send(choice);}catch(error){result=Promise.reject(error);}
    void Promise.resolve(result).catch(()=>{}).finally(()=>{this.applying=false;this.notify();});
  },FAN_CHOICE_DELAY_MS);}
  choose(value:string,snapshot:FanOrigin){
    if(this.disposed||this.applying)return;
    const choice={value,snapshot:captureOrigin(snapshot)};if(!this.valid(choice,this.deps.state()))return;
    // Replacing a draft keeps its demand. Only returning to the saved value
    // clears the draft, and neither path ends an in-progress drag.
    if(this.timer!==null)this.deps.cancel(this.timer);
    this.timer=null;
    if(value===(snapshot.fan.enabled?snapshot.fan.preset:'off')){
      if(this.pending){this.pending=null;this.notify();}
      return;
    }
    this.pending=choice;if(!this.editing)this.arm(choice);this.notify();
  }
  cancel(){this.editing=false;if(this.timer!==null)this.deps.cancel(this.timer);this.timer=null;if(this.pending){this.pending=null;this.notify();}}
  dispose(){this.disposed=true;this.cancel();this.applying=false;this.listeners.clear();}
}
