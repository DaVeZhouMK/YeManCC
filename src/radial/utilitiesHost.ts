import { powerLifecycle } from '@/bridge/api';
import { readMonitorOutputPreferences,saveMonitorHudTemplate,onMonitorOutputPreferencesChanged,onMonitorOutputApplying } from '@/bridge/monitorOutput';
import { steamUi } from '@/bridge/steamUi';
import { launchSteam,steamLaunchPending } from '@/bridge/yeman';
import { createRadialUtilityActions } from './utilityActions';
import type { RadialUtilityGroup } from './utilities';
export function createLocalRadialUtilityActions(alive:()=>boolean){
 let monitorBusy=false;
 const actions=createRadialUtilityActions({alive,power:signal=>powerLifecycle.get(undefined,signal),nextRevision:()=>crypto.randomUUID(),now:Date.now,
  monitor:{read:readMonitorOutputPreferences,save:saveMonitorHudTemplate,busy:()=>monitorBusy},
  steam:{read:(force,signal)=>steamUi.read(force?{signal}:{automatic:true,signal}),launch:(admit,powerScope)=>launchSteam({userInitiated:true,isCurrent:admit,powerScope}),launchPending:steamLaunchPending,switchMode:(state,powerScope)=>steamUi.switchMode(state,'bigpicture',{userInitiated:true,powerScope}),shutdown:(state,powerScope)=>steamUi.shutdown(state,{userInitiated:true,powerScope})},
 });
 return {...actions,observe(listener:(group:RadialUtilityGroup)=>void){const stops=[onMonitorOutputPreferencesChanged(()=>listener('monitor.templates')),onMonitorOutputApplying(busy=>{monitorBusy=busy;listener('monitor.templates')}),steamUi.subscribe(()=>listener('steam.controls'))];return ()=>stops.forEach(stop=>stop());}};
}
