import type { MonitorOutputPreferences } from './monitorHudModel';
import type { MonitorSnapshotView } from './monitorData';
import { monitorHardwareFresh, monitorCpuTemperature } from './monitorSnapshotSignals';

export type CpuAlert = { title:string; message:string; value:{text:string} };

export function createCpuAlerts(show:(alert:CpuAlert)=>boolean) {
  let hot=false, throttled=false, lastThrottle=-Infinity, lastHot=-Infinity;
  let prefs:MonitorOutputPreferences;
  function configure(next:MonitorOutputPreferences) {
    if (!next.popupEnabled || !next.cpuThrottleAlert) { throttled=false; lastThrottle=-Infinity; }
    if (!next.popupEnabled || !next.cpuTemperatureAlert || next.cpuTemperatureLimit!==prefs?.cpuTemperatureLimit) {
      hot=false; lastHot=-Infinity;
    }
    prefs=next;
    return next.popupEnabled && (next.cpuTemperatureAlert || next.cpuThrottleAlert);
  }
  function sample(view:MonitorSnapshotView|null, now=Date.now()) {
    const top=view?.top;
    if (!prefs?.popupEnabled || !top || !monitorHardwareFresh(top,now,view?.hwDown)) return;
    const limit=prefs.cpuTemperatureLimit, temp=monitorCpuTemperature(top) ?? 0, flag=top.thermalThrottleNow;
    const valid=temp>0;
    // Missing data is not evidence of recovery. Keep the latch across stale frames.
    if (valid && temp<=limit-3) hot=false;
    if (flag===0) throttled=false;
    const heat=prefs.cpuTemperatureAlert && valid && temp>=limit && !hot && now-lastHot>=30000;
    const throttle=prefs.cpuThrottleAlert && (flag===1 || flag===2 || flag===3) && !throttled && now-lastThrottle>=30000;
    if (!heat && !throttle) return;
    const external=flag===2;
    const reason=external?'外部保护':'热保护';
    const title=heat?'CPU 温度过高':external?'外部保护降频':'CPU 热保护降频';
    const message=heat
      ? '已达到 '+limit+' °C 阈值'+(throttle?'，'+reason+'降频已触发':'')+'。'
      : external?'PROCHOT EXT 已触发，请检查散热与供电。':'处理器已触发热保护，请检查散热。';
    if (!show({title,message,value:{text:valid?Number(temp.toFixed(1))+' °C':'降频'}})) return;
    if (heat) { hot=true; lastHot=now; }
    if (throttle) { throttled=true; lastThrottle=now; }
  }
  return {configure,sample};
}
