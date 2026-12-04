import {invoke} from './ipc';
export type MouseRuleKind='blacklist'|'whitelist';
export interface MouseAutoRules {blacklist:string[];whitelist:string[]}
type RulesReply=Partial<MouseAutoRules>&{ok?:boolean;error?:string;reason?:string};
function decode(raw:RulesReply|null|undefined):MouseAutoRules|null{
  if(!Array.isArray(raw?.blacklist)||!Array.isArray(raw?.whitelist)||
     !raw.blacklist.every(file=>typeof file==='string')||!raw.whitelist.every(file=>typeof file==='string'))return null;
  return {blacklist:raw.blacklist,whitelist:raw.whitelist};
}
export async function getMouseAutoRules(signal?:AbortSignal):Promise<MouseAutoRules>{
  const raw=await invoke<RulesReply>('mouseMode.rules.get',{},{signal});
  const rules=decode(raw);
  if(raw?.ok!==true||!rules)throw Error(raw?.error||'鼠标名单读取失败');
  return rules;
}
export async function setMouseAutoRuleList(kind:MouseRuleKind,values:string[],expected:MouseAutoRules,signal?:AbortSignal){
  const base={blacklist:[...expected.blacklist],whitelist:[...expected.whitelist]};
  const raw=await invoke<RulesReply>('mouseMode.rules.set',{[kind]:values,expected:base},{signal});
  const rules=decode(raw);
  if(raw?.ok===true&&rules)return {ok:true as const,rules};
  if(raw?.ok===false&&raw.reason==='mouse-rules-conflict'&&rules&&
     !rules.blacklist.some(file=>rules.whitelist.includes(file)))return {ok:false as const,rules};
  throw Error(raw?.error||'鼠标名单保存失败');
}
