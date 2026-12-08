import { sharedPowerOperationKey, sharedPowerWriteScope, type SharedPowerLifecycleSnapshot } from '@/bridge/powerLifecycleState';
import type { RadialSettings } from './model';

type TouchPreferences = Pick<RadialSettings,'enabled'|'monitorHold'|'holdMs'|'fullScreenHold'>;

/** Passive durable demand; only a fresh published Ready may install the native observers. */
export function createRadialTouchDemand(deps:{
  current:()=>SharedPowerLifecycleSnapshot|null;
  load:()=>Promise<TouchPreferences>;
  send:(args:TouchPreferences & {powerScope?:readonly [number,number,number];powerPublicationRevision?:number})=>Promise<{ok?:boolean}>;
  fault:(error:unknown)=>void;
}){
  let ended=false,revision=0,issue=0,owned=false;
  let desired:TouchPreferences|null=null,posted='';
  function reconcile(){
    if(ended||!desired)return;
    const snapshot=deps.current(),scope=sharedPowerWriteScope(snapshot),publication=snapshot?.publicationRevision;
    const valid=scope&&!snapshot?.scopeReadbackPending&&publication!==undefined&&Number.isSafeInteger(publication)&&publication>0;
    if(desired.enabled&&!valid){if(posted){posted='';++issue;}return;}
    const key=`${revision}:${desired.enabled?sharedPowerOperationKey(snapshot):'off'}`;
    if(posted===key)return;
    posted=key;
    const sent=++issue,args={...desired};
    // Even a timed-out positive command may have acquired native ownership.
    if(args.enabled)owned=true;
    void deps.send(args.enabled&&valid?{...args,powerScope:scope,powerPublicationRevision:publication}:args)
      .then(result=>{
        if(ended||sent!==issue)return;
        if(!result?.ok){posted='';return;}
        if(!args.enabled)owned=false;
      },error=>{if(!ended&&sent===issue){posted='';deps.fault(error);}});
  }
  async function refresh(){
    if(ended)return;
    const expected=++revision;
    // Do not let a Ready notification re-issue the old settings while a newer read is in flight.
    desired=null;posted='';++issue;
    try{
      const value=await deps.load();if(ended||expected!==revision)return;
      const {enabled,monitorHold,holdMs,fullScreenHold}=value;
      desired={enabled,monitorHold,holdMs,fullScreenHold};reconcile();
    }catch(error){if(!ended&&expected===revision)deps.fault(error);}
  }
  function stop(){
    if(ended)return;ended=true;++issue;
    if(owned)void deps.send({enabled:false,monitorHold:false,holdMs:650,fullScreenHold:false}).catch(()=>{});
  }
  return {refresh,reconcile,stop};
}
