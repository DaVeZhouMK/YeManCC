import {invoke,isNativeRuntime} from './ipc';
import {captureSharedPowerPublicationPermit,confirmSharedPowerPublication} from './powerLifecycleState';
export type MouseRuleKind='blacklist'|'whitelist';
export interface MouseAutoRules {blacklist:string[];whitelist:string[]}
type RulesReply=Partial<MouseAutoRules>&{ok?:boolean;error?:string;reason?:string};
function decode(raw:RulesReply|null|undefined):MouseAutoRules|null{
  if(!Array.isArray(raw?.blacklist)||!Array.isArray(raw?.whitelist)||
     !raw.blacklist.every(file=>typeof file==='string')||!raw.whitelist.every(file=>typeof file==='string'))return null;
  return {blacklist:raw.blacklist,whitelist:raw.whitelist};
}
export async function getMouseAutoRules(signal?:AbortSignal):Promise<MouseAutoRules>{
  const permit=isNativeRuntime?captureSharedPowerPublicationPermit():null;
  const expired=()=>Error('电源状态已变化，鼠标名单读取已取消。');
  if(isNativeRuntime&&!permit)throw expired();
  const raw=await invoke<RulesReply>('mouseMode.rules.get',permit?.wire??{},{signal});
  if(permit&&(!permit.current()||!await confirmSharedPowerPublication(permit,signal)))throw expired();
  const rules=decode(raw);
  if(raw?.ok!==true||!rules)throw Error(raw?.error||'鼠标名单读取失败');
  return rules;
}
export async function setMouseAutoRuleList(kind:MouseRuleKind,values:string[],expected:MouseAutoRules,signal?:AbortSignal,
  permit=captureSharedPowerPublicationPermit()){
  const expired=()=>Error('电源状态已变化，请在唤醒后重新保存鼠标名单。');
  if(signal?.aborted||!permit?.current())throw expired();
  const base={blacklist:[...expected.blacklist],whitelist:[...expected.whitelist]};
  const raw=await invoke<RulesReply>('mouseMode.rules.set',{...permit.wire,[kind]:values,expected:base},{signal});
  if(signal?.aborted||!permit.current()||!await confirmSharedPowerPublication(permit,signal))throw expired();
  const rules=decode(raw);
  if(raw?.ok===true&&rules)return {ok:true as const,rules};
  if(raw?.ok===false&&raw.reason==='mouse-rules-conflict'&&rules&&
     !rules.blacklist.some(file=>rules.whitelist.includes(file)))return {ok:false as const,rules};
  throw Error(raw?.error||'鼠标名单保存失败');
}
