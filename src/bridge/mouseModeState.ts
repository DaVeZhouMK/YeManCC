import {shallowRef,watch} from 'vue';
import {admitMouseModePresentation,type MouseModePresentation} from './mouseModePresentation';
export const mouseModeState=shallowRef<MouseModePresentation|null>(null);
export function acceptMouseModeState(raw:unknown):boolean {
 const next=admitMouseModePresentation(raw);if(!next)return false;
 const old=mouseModeState.value;if(old&&next.sequence>0&&old.sequence>next.sequence)return false;
 // Carry the observed visit across rapid summon/minimize and backend settlement.
 next.ymccVisitRevision=Math.max(old?.ymccVisitRevision??0,next.ymccVisitRevision??0)+(next.scene==='ymcc'&&old?.scene!=='ymcc'?1:0);
 mouseModeState.value=next;return true;
}
// Every consumer follows the same admitted sequence.
export function watchMouseModeState(consume:(state:MouseModePresentation|null)=>void):()=>void {
 return watch(mouseModeState,consume,{immediate:true,flush:'sync'});
}
