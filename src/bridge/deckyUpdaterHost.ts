import {watch} from 'vue';
import {APP_VERSION} from '@/version';
import {invoke} from './ipc';
import {powerLifecycle} from './api';
import {beginSharedPowerLifecycleReadback,captureSharedPowerPublicationPermit,getSharedPowerLifecycle,isSharedPowerLifecycleAdmitted,onSharedPowerLifecycle,requestSharedPowerLifecycleReadyConfirmation,requestSharedPowerLifecycleReconcile,sharedPowerPublicationKey} from './powerLifecycleState';
import {refreshGameStatusStrict} from './gamedetect';
import {isPolicyGameInitialized,getPolicyGame,subscribePolicyGameStatus} from './gamePolicyTarget';
import {ensureUpdateManager,updateSnapshot,updateInfo,checkForUpdate,prepareUpdate,downloadAndInstall} from './updateManager';
import {registerDeckyMirrorExtension} from './deckyMirrorExtensions';
import {createDeckyUpdaterService} from './deckyUpdaterService';
// Adapter to the existing, verified full-package updater. No new package origin or installer.
export function startDeckyUpdaterHost(allowed:()=>boolean){
  const sharedPowerReady=()=>isSharedPowerLifecycleAdmitted(getSharedPowerLifecycle());
  type PowerSnapshot=ReturnType<typeof getSharedPowerLifecycle>;
  const sameNativeScope=(state:PowerSnapshot,initial:PowerSnapshot)=>isSharedPowerLifecycleAdmitted(state)&&
    state?.generation===initial?.generation&&state?.observedNotificationSequence===initial?.observedNotificationSequence&&state?.suspendSerial===initial?.suspendSerial;
  const sameInstallScope=(state:PowerSnapshot,initial:PowerSnapshot)=>sameNativeScope(state,initial)&&
    state?.known===true&&!state.scopeReadbackPending&&initial?.publicationRevision!==undefined&&
    state.publicationRevision===initial.publicationRevision&&(state.admissionRevision??0)===(initial.admissionRevision??0);
  let disposed=false;
  let installPreflight:AbortController|null=null;
  const refreshPower=()=>{if(disposed)return;requestSharedPowerLifecycleReconcile('decky-updater');service.changed();};
  const service=createDeckyUpdaterService({version:APP_VERSION,read:()=>({state:updateSnapshot,target:updateInfo.value}),ready:()=>!disposed&&allowed()&&isPolicyGameInitialized(),gameRunning:()=>getPolicyGame()!==null,powerReady:sharedPowerReady,
    check:()=>checkForUpdate(APP_VERSION),download:()=>prepareUpdate(),install:()=>downloadAndInstall(),
    captureActionAdmission:action=>{
      if(action!=='install'){
        const permit=captureSharedPowerPublicationPermit();
        return ()=>permit?.current()===true;
      }
      const initial=getSharedPowerLifecycle();
      return ()=>sameInstallScope(getSharedPowerLifecycle(),initial);
    },
    validateInstall:async()=>{
      const initial=getSharedPowerLifecycle(),preflight=new AbortController();
      installPreflight=preflight;
      const sameScope=(state:PowerSnapshot)=>sameInstallScope(state,initial);
      // Retire this explicit request on any intervening denial, even if the
      // same generation returns Ready before an awaited read completes.
      const stop=onSharedPowerLifecycle(state=>{if(!sameScope(state))preflight.abort();},{observeNotificationSequence:true,observeSuspendSerial:true,observePublicationRevision:true});
      const changedBeforeInstall=()=>Error('正在恢复电源状态，请恢复完成后重新确认安装。');
      const assertPower=()=>{if(disposed||preflight.signal.aborted||!sameScope(getSharedPowerLifecycle()))throw changedBeforeInstall();};
      let onRetired:(()=>void)|undefined;
      try{
        assertPower();
        const retired=new Promise<never>((_,reject)=>{
          onRetired=()=>reject(changedBeforeInstall());
          preflight.signal.addEventListener('abort',onRetired,{once:true});
        });
        // The game observation may also have other consumers. Retire only
        // this wait; the dedicated power IPC can release its waiter as well.
        const read=async()=>{
          const game=await refreshGameStatusStrict();assertPower();
          const acceptPower=beginSharedPowerLifecycleReadback();
          const power=await powerLifecycle.get(3000,preflight.signal);assertPower();
          // A newer Native fact can retire this confirmation before its event arrives.
          acceptPower(power);assertPower();
          if(game||getPolicyGame())throw Error('游戏运行中，请退出游戏后安装。');
          if(!sameNativeScope(power,initial)||power.known!==true||
            power.publicationRevision!==initial?.publicationRevision)throw changedBeforeInstall();
          if(!allowed()||!isPolicyGameInitialized())throw Error('YMCC 状态已改变，请重新确认安装。');
          // The service rechecks this captured scope after its final await.
          return assertPower;
        };
        return await Promise.race([retired,read()]);
      }finally{
        if(onRetired)preflight.signal.removeEventListener('abort',onRetired);
        if(installPreflight===preflight)installPreflight=null;
        stop();
      }
    },
    observe:changed=>{
      const stops:Array<()=>void>=[];
      let observing=false;
      let attempt:{scope:ReturnType<typeof getSharedPowerLifecycle>;firstPending:boolean;retry?:()=>void;retryStarted?:boolean;rechecked?:boolean}|null=null;
      let cancelConfirmation:(()=>void)|undefined;
      const retire=()=>{attempt=null;cancelConfirmation?.();cancelConfirmation=undefined;};
      const sameScope=(a:PowerSnapshot,b:PowerSnapshot)=>{
        const key=sharedPowerPublicationKey(a);
        return a===null ? b===null : key!==undefined&&key===sharedPowerPublicationKey(b);
      };
      const readStatus=(initial=false)=>{
        if(disposed||!observing)return;
        const scope=getSharedPowerLifecycle();
        if(sharedPowerPublicationKey(scope)===undefined&&!(initial&&scope===null)){retire();return;}
        if(attempt&&sameScope(attempt.scope,scope))return;
        retire();
        const owner:NonNullable<typeof attempt>={scope,firstPending:true};
        attempt=owner;
        const current=()=>observing&&!disposed&&attempt===owner;
        const read=()=>current()?ensureUpdateManager():undefined;
        const publish=()=>{if(current())changed();};
        const retry=()=>{
          owner.retry=undefined;
          owner.rechecked=false;
          void Promise.resolve().then(()=>{
            if(!current()||!sameScope(scope,getSharedPowerLifecycle()))return;
            owner.retryStarted=true;
            return read();
          }).then(loaded=>{
            owner.retryStarted=false;
            if(current()&&loaded===false&&sameScope(scope,getSharedPowerLifecycle())){
              if(owner.rechecked)retry();
              else owner.retry=retry;
            }
            publish();
          },()=>{owner.retryStarted=false;publish();});
        };
        // Let the manager retire its old read before trying its shared slot again.
        // Keep the original synchronous setup failure and rollback contract.
        const pending=initial?read():Promise.resolve().then(read);
        void pending?.then(loaded=>{
          owner.firstPending=false;
          if(!current())return;
          if(loaded===false&&scope&&sameScope(scope,getSharedPowerLifecycle())){
            if(owner.rechecked)retry();
            else cancelConfirmation=requestSharedPowerLifecycleReadyConfirmation(confirmed=>{
              cancelConfirmation=undefined;
              if(!current()||!sameScope(scope,confirmed))return;
              retry();
            });
          }
          publish();
        },()=>{owner.firstPending=false;publish();});
      };
      const stop=()=>{observing=false;retire();for(const release of stops){try{release();}catch{/* Release every independently registered observation. */}}};
      try{
        stops.push(watch(()=>[JSON.stringify(updateSnapshot),updateInfo.value?.version,updateInfo.value?.sha256],changed));
        stops.push(subscribePolicyGameStatus(changed));
        stops.push(onSharedPowerLifecycle(()=>{if(disposed||!observing)return;readStatus();changed();},{
          observeNotificationSequence:true,observeSuspendSerial:true,observePublicationRevision:true,
          onReadyRecheck:confirmed=>{
            const owner=attempt;
            if(observing&&!disposed&&owner&&sameScope(owner.scope,confirmed)&&sameScope(confirmed,getSharedPowerLifecycle())){
              if(owner.firstPending||owner.retryStarted)owner.rechecked=true;
              else owner.retry?.();
            }
          },
        }));
        observing=true;
        readStatus(true);requestSharedPowerLifecycleReconcile('decky-updater-observe');return stop;
      }catch(error){stop();throw error;}
    },
    reply:(connection,message)=>invoke<boolean>('deckySidebar.mirrorReply',{connection,message},{timeoutMs:3000})});
  const unregister=registerDeckyMirrorExtension({prefix:'updater.',connected:service.connected,request:service.request});
  return {ready(){refreshPower();service.changed();},stop(){if(disposed)return;disposed=true;installPreflight?.abort();unregister();service.dispose();}};
}
