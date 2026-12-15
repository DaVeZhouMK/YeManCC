import {shallowRef,watch} from 'vue';
import type {captureSharedPowerPublicationPermit} from './powerLifecycleState';
import {admitMouseModePresentation,type MouseModePresentation} from './mouseModePresentation';
export const mouseModeState=shallowRef<MouseModePresentation|null>(null);
function samePublication(a:MouseModePresentation,b:MouseModePresentation):boolean {
 const left=a.noticePowerScope,right=b.noticePowerScope;
 return a.backend===b.backend&&a.mode===b.mode&&a.on===b.on&&a.stateKnown===b.stateKnown&&a.provider===b.provider&&
  a.ymccAvailable===b.ymccAvailable&&a.controlAllowed===b.controlAllowed&&a.desktopVirtualBlocked===b.desktopVirtualBlocked&&
  a.mappingVerified===b.mappingVerified&&a.verification===b.verification&&a.scene===b.scene&&a.pending===b.pending&&
  a.ok===b.ok&&a.sequence===b.sequence&&a.policyReason===b.policyReason&&a.ymccVisitRevision===b.ymccVisitRevision&&
  a.error===b.error&&((!left&&!right)||!!left&&!!right&&left.every((value,index)=>value===right[index]));
}
type MouseModeReadbackPermit = NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>;
// The permit is local to a confirmed read and never comes from an event payload.
const readbackPermits = new WeakMap<MouseModePresentation, MouseModeReadbackPermit>();

export function acceptMouseModeState(raw:unknown, readbackPermit?:MouseModeReadbackPermit):boolean {
 if(readbackPermit&&!readbackPermit.current())return false;
 const next=admitMouseModePresentation(raw);if(!next)return false;
 const old=mouseModeState.value;
 if(old&&next.sequence>0){
  if(old.sequence>next.sequence)return false;
 }
 // Carry the observed visit across rapid summon/minimize and backend settlement.
 next.ymccVisitRevision=Math.max(old?.ymccVisitRevision??0,next.ymccVisitRevision??0)+(next.scene==='ymcc'&&old?.scene!=='ymcc'?1:0);
 // Compatibility events may carry the same native publication.
 if(old&&next.sequence>0&&old.sequence===next.sequence&&samePublication(old,next)&&(!readbackPermit||readbackPermits.get(old)===readbackPermit))return true;
 if(readbackPermit)readbackPermits.set(next,readbackPermit);
 mouseModeState.value=next;return true;
}
// Every consumer follows the same admitted sequence.
export function watchMouseModeState(consume:(state:MouseModePresentation|null, readbackPermit?:MouseModeReadbackPermit)=>void):()=>void {
 return watch(mouseModeState,state=>consume(state,state?readbackPermits.get(state):undefined),{immediate:true,flush:'sync'});
}
