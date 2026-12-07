import { AXIS_CALIBRATION_PROTOCOL, defaultAxisCalibration } from '@/bridge/controllerCalibrationContract';

export async function calibrationFeedbackCommand(f: any, cmd: string, args: any, emit: (event: string, data: any) => void) {
 const config = {...defaultAxisCalibration(), enabled: true};
 config.triggers.lt = {startDeadzonePct: 30, fullScalePct: 31};
 const route = {state:'bypass', reason:'fixture', appliedInputRevision:null, appliedConfigHash:null, source:null};
 f.snapshot ??= {protocol:AXIS_CALIBRATION_PROTOCOL, inputRevision:10, inputConfigHash:'fixture10', config,
  source:{deviceKey:'fixture-A',connectionEpoch:'1',ownershipEpoch:'1',powerGeneration:'1',identityGeneration:'1',topologyGeneration:'1',route:'xinput'},
  capabilities:{sticks:'standard-independent',lt:'independent-analog',rt:'independent-analog',virtualWrite:'available',localWrite:'available'},
  routes:{virtual:route,local:route}};
 const changed = (value: any) => emit('controller.axisCalibration.changed',structuredClone(value));
 f.calls.push({cmd, args:structuredClone(args)});
 switch(cmd) {
  case 'controller.axisCalibration.observe':
   if (args.active) {
    f.watchId = args.watchId;
    if (f.failNextObserve) {
     f.failNextObserve = false;
     return {watchId:''};
    }
   } else if (f.watchId === args.watchId) f.watchId = null;
   return {ok:true,watchId:args.watchId};
  case 'controller.axisCalibration.get': return structuredClone(f.snapshot);
  case 'controller.axisCalibration.apply': {
   const prior = structuredClone(f.snapshot);
   const behavior = await new Promise<string>(resolve => { f.releaseApply=resolve; });
   delete f.releaseApply;
   if(behavior==='reject') return {ok:false,saved:false,reason:'write-failed',requestId:args.requestId,snapshot:prior};
   const snapshot = {...prior,config:structuredClone(args.config),inputRevision:prior.inputRevision+1,inputConfigHash:'fixture'+(prior.inputRevision+1)};
   if(behavior==='mismatch') snapshot.config.triggers.lt.fullScalePct=100;
   if(behavior==='saved') f.snapshot=structuredClone(snapshot);
   return {ok:true,saved:true,requestId:behavior==='wrong-id'?'old':args.requestId,snapshot};
  }
  case 'controller.axisCalibration.center.start': {
   f.center = structuredClone(args);
   const behavior = await new Promise<string>(resolve => { f.releaseCenter=resolve; });
   delete f.releaseCenter;
   if(behavior==='reject') throw Error('fixture sampling rejected');
   if(behavior==='early') changed({ok:true,...args,sampleCount:40,noiseP99:.001,centerX:.02,centerY:0});
   return {sessionId:args.sessionId};
  }
  case 'controller.axisCalibration.center.cancel': return {ok:true};
  default: throw Error('Unexpected calibration fixture command: '+cmd);
 }
}
