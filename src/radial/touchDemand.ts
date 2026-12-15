import { IpcPostError } from '@/bridge/ipc';
import { captureSharedPowerPublicationPermit, type SharedPowerLifecycleSnapshot } from '@/bridge/powerLifecycleState';
import type { RadialSettings } from './model';

type TouchPreferences = Pick<RadialSettings,'enabled'|'monitorHold'|'holdMs'|'fullScreenHold'>;

/** Passive durable demand; only a fresh published Ready may install the native observers. */
export function createRadialTouchDemand(deps:{
  current:()=>SharedPowerLifecycleSnapshot|null;
  load:()=>Promise<TouchPreferences>;
  send:(args:TouchPreferences & {powerScope?:readonly [number,number,number];powerPublicationRevision?:number})=>Promise<{ok?:boolean;reason?:string}>;
  reconcilePower:()=>void;
  fault:(error:unknown)=>void;
}){
  let ended=false,revision=0,issue=0,owned=false;
  let desired:TouchPreferences|null=null;
  let posted:{key:string;publication:number;notApplied:boolean}|null=null;
  function reconcile(){
    if(ended||!desired)return;
    const permit=desired.enabled?captureSharedPowerPublicationPermit(deps.current):null;
    if(desired.enabled&&(!permit||!permit.wire.powerPublicationRevision)){
      if(posted){posted=null;++issue;}
      return;
    }
    const key=`${revision}:${permit?.operationKey??'off'}`;
    const publicationRevision=permit?.wire.powerPublicationRevision??0;
    if(posted?.key===key&&(!posted.notApplied||publicationRevision<=posted.publication))return;
    const request={key,publication:publicationRevision,notApplied:false};
    posted=request;
    const sent=++issue,args={...desired};
    // Even a timed-out positive command may have acquired native ownership.
    if(args.enabled)owned=true;
    void deps.send(permit?{...args,...permit.wire}:args)
      .then(result=>{
        if(ended||sent!==issue)return;
        if(!result?.ok){
          // Native installation checks the exact publication, but an installed observer only
          // needs the operation scope. Do not churn a healthy observer on metadata-only Ready.
          request.notApplied=args.enabled&&result?.reason==='radial-power-transition';
          if (request.notApplied) {
            if (permit?.current()) {
              // Native may have changed admission before the renderer saw the notice.
              deps.reconcilePower();
            } else {
              reconcile();
            }
          }
          return;
        }
        if(!args.enabled)owned=false;
      },error=>{
        if(ended||sent!==issue)return;
        // A local post failure proves Native never received this request.
        request.notApplied=args.enabled&&error instanceof IpcPostError;
        deps.fault(error);
        if(!ended&&sent===issue&&request.notApplied)reconcile();
      });
  }
  async function refresh(){
    if(ended)return;
    const expected=++revision;
    // Do not let a Ready notification re-issue the old settings while a newer read is in flight.
    desired=null;posted=null;++issue;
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
