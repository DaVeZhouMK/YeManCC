import assert from 'node:assert/strict';
export function browserJobReceipt(job,program,args,terminal,terminalReadError=null){
 const match=/^YMCC_SIM_OWNED_JOB childPid=([1-9][0-9]*)\r?$/m.exec(job.stdout??'');
 const ownedJobObserved=!!match;
 const retired=!job.error&&!job.signal&&Number.isInteger(job.status)&&terminal?.schemaVersion===1&&
  ownedJobObserved&&terminal.childPid===Number(match[1])&&terminal.exitCode===job.status&&
  terminal.jobAssigned===true&&terminal.childExitedBeforeReturn===true&&terminal.jobDisposed===true&&
  terminal.zeroObservedBeforeDispose===true&&terminal.activeProcessesFinal===0&&terminal.cleanupError===null;
 const completed=retired&&job.status===0&&terminal.status==='EXITED'&&terminal.rootExitCode===0&&
  terminal.deadlineExpired===false&&terminal.terminationRequested===false;
 return {retired,completed,receipt:{program,args,exitCode:job.status,error:job.error?.code??null,signal:job.signal,ownedJobObserved,retired,completed,terminalReadError}};
}
export const FPS_FIXTURE_CHANGES=Object.freeze([
 {before:"if(fps)data={...data,stale:false,values:{...data.values,fps:117},freshUntil:{...data.freshUntil,fps:now+6000}};",after:"if(fps)data={...data,stale:false,values:{...data.values,fps:117},fpsObservedAt:now,fpsTarget:'synthetic-fan-browser-fps-proof',freshUntil:{...data.freshUntil,fps:now+6000}};"},
 {before:'desktop.update(p,data);steam.update(p,data);await nextTick()};',after:"desktop.update(p,data);steam.update(p,data);await nextTick();if(fps){now+=3000;data={...data,fpsObservedAt:now,freshUntil:{...data.freshUntil,fps:now+6000}};desktop.update(p,data);steam.update(p,data);await nextTick()}};"},
]);
export function buildVersionedBrowserFixture(original){let source=original;for(const change of FPS_FIXTURE_CHANGES){assert.equal(source.split(change.before).length,2,'FPS fixture anchor changed');source=source.replace(change.before,change.after);}let recovered=source;for(const change of [...FPS_FIXTURE_CHANGES].reverse())recovered=recovered.replace(change.after,change.before);assert.equal(recovered,original,'Original browser behavior assertions changed');return{source,changes:FPS_FIXTURE_CHANGES,originalRecoverable:true,originalAssertionsChanged:false,compatibility:'Original synthetic FPS lacks current producer identity/time and entrance observations; separate v2 fixture. Production gate unchanged.'};}
