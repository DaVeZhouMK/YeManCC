import type {LosslessPermit,YLosslessOptions} from '@/bridge/quickapp';
import {editSteamLinkedConfig,readSteamLinkedConfig,type SteamLinkedConfig} from '@/bridge/steamLinkedConfig';
import {saveYSettings} from './yLosslessOptions';

// The Y menu and its Decky projection share one per-game/global preset and
// the same conditional Steam-link write. Tokens never leave YMCC.
export async function applyYSettings(path:string,selected:YLosslessOptions,base:SteamLinkedConfig|null,boot:boolean|null,
  permit:LosslessPermit,current:()=>boolean,signal:AbortSignal,
  draft?:{initial:YLosslessOptions;fileChanged:boolean;saveFileChoice:()=>void}){
  const check=()=>{if(!current()||!permit.current()||signal.aborted)throw Error('状态已变化，请重新打开设置')};
  check();
  if(selected.frame==='NONE'&&selected.scaling==='OFF')throw Error('请至少开启帧生成或缩放');
  const row=base?.fixed.steamscale;
  if(base && row?.token && boot===row.enabled){
    // The common startup editor can change this switch without changing
    // the game preset. Confirm the displayed row without issuing an edit.
    const live=await readSteamLinkedConfig(signal).catch(()=>null);
    check();
    const currentRow=live && live!=='pending' ? live.fixed.steamscale : null;
    if(currentRow?.token!==row.token || currentRow.enabled!==boot)
      throw Error('开机联动已变化或未确认，请重新打开设置');
  }else if(base && row?.token && boot!==null){
    const {powerScope,powerPublicationRevision}=permit.wire;
    const result=await editSteamLinkedConfig(base,{op:'fixed',key:'steamscale',expected:row.token,enabled:boot},
      powerScope,signal,crypto.randomUUID(),powerPublicationRevision);
    check();
    if(!('config' in result)||result.config.fixed.steamscale.enabled!==boot)throw Error('开机联动未确认，请重新打开设置');
  }
  check();
  // Startup and executable selection are global. Editing only those controls
  // must not freeze the current inherited picture settings into a game preset.
  const bootChanged=!!row?.token && boot!==null && boot!==row.enabled;
  if(!draft || (!draft.fileChanged && !bootChanged) ||
     (Object.keys(selected) as (keyof YLosslessOptions)[]).some(k=>selected[k]!==draft.initial[k]))
    saveYSettings(path,selected);
  draft?.saveFileChoice();
}
