import type { SharedPowerWriteScope } from './powerLifecycleState';

export type MousePolicyMode='auto'|'on'|'off';
export interface MouseModePresentation {
 backend?:'joyxoff'|'ymcc';mode:MousePolicyMode;on:boolean;stateKnown:boolean;provider:'ymcc'|'steam';ymccAvailable?:boolean;
 controlAllowed:boolean;desktopVirtualBlocked?:boolean;mappingVerified:boolean;verification:string;scene:string;
 pending:boolean;ok:boolean;sequence:number;policyReason:string;ymccVisitRevision?:number;error?:string;noticePowerScope?:SharedPowerWriteScope;
}
export function admitMouseModePresentation(raw:unknown):MouseModePresentation|null {
 const s=raw as Partial<MouseModePresentation>|null;
 if(!s||!['auto','on','off'].includes(s.mode??'')||typeof s.on!=='boolean'||typeof s.stateKnown!=='boolean'||!['ymcc','steam'].includes(s.provider??''))return null;
 const scope=s.noticePowerScope;
 const noticePowerScope=Array.isArray(scope)&&scope.length===3&&scope[0]>0&&
  [scope[0],scope[1],scope[2]].every(n=>Number.isSafeInteger(n)&&n>=0)?[scope[0],scope[1],scope[2]] as const:undefined;
 return {...(noticePowerScope?{noticePowerScope}:{}),...(s.backend==='ymcc'||s.backend==='joyxoff'?{backend:s.backend}:{}),...(typeof s.ymccAvailable==='boolean'?{ymccAvailable:s.ymccAvailable}:{}),...(typeof s.desktopVirtualBlocked==='boolean'?{desktopVirtualBlocked:s.desktopVirtualBlocked}:{}),mode:s.mode!,on:s.on,stateKnown:s.stateKnown,provider:s.provider!,controlAllowed:s.controlAllowed===true,mappingVerified:s.mappingVerified===true,verification:typeof s.verification==='string'?s.verification:'unobserved',scene:typeof s.scene==='string'?s.scene:'unknown',pending:s.pending===true,ok:s.ok===true,sequence:Number.isSafeInteger(s.sequence)?s.sequence!:0,policyReason:typeof s.policyReason==='string'?s.policyReason:'',ymccVisitRevision:Number.isSafeInteger(s.ymccVisitRevision)&&s.ymccVisitRevision!>=0?s.ymccVisitRevision!:0,...(typeof s.error==='string'?{error:s.error}:{})};
}
export function mouseModeText(s:MouseModePresentation|null):{title:string;detail:string;icon:string} {
 if(!s)return {title:'状态待确认',detail:'模拟鼠标',icon:'mouse'};
 if(s.provider==='steam')return {title:'Steam 管理',detail:'只读',icon:'steam'};
 if(s.backend==='ymcc'&&s.ymccAvailable===false)return {title:'YMCC 鼠标不可用',detail:'Steam Deck 真机',icon:'gamepad'};
 if(s.pending)return {title:'正在切换',detail:{auto:'自动',on:'开启',off:'关闭'}[s.mode],icon:'mouse'};
 if(!s.ok||!s.stateKnown)return {title:'状态待确认',detail:s.error||'模拟鼠标',icon:'warning'};
 if(s.desktopVirtualBlocked&&s.on)return {title:'等待鼠标停止',detail:'虚拟手柄占用输入',icon:'warning'};
 if(s.desktopVirtualBlocked)return s.mode==='off'?{title:'已关闭',detail:'虚拟手柄占用输入',icon:'gamepad'}:{title:'手柄模式',detail:'虚拟手柄占用输入 · 已暂停',icon:'gamepad'};
 if(s.on)return {title:'鼠标模式',detail:(s.mode==='on'?'手动开启':'自动 · 桌面')+(s.verification==='process-liveness'?' · 映射待确认':''),icon:'mouse'};
 if(s.mode!=='off'&&s.scene==='ymcc')return {title:'手柄模式',detail:(s.mode==='on'?'开启挡暂停':'自动暂停')+' · YMCC',icon:'gamepad'};
 if(s.backend==='ymcc'&&s.scene==='game')return {title:'手柄模式',detail:'游戏运行 · 已暂停',icon:'gamepad'};
 if(s.backend==='ymcc'&&s.scene==='non-desktop')return {title:'手柄模式',detail:'非桌面窗口 · 已暂停',icon:'gamepad'};
 if(s.mode==='on')return {title:'手柄模式',detail:s.scene==='unknown'?'前台待确认':'开启挡暂停 · 名单限制',icon:'gamepad'};
 if(s.mode==='auto')return {title:'手柄模式',detail:s.scene==='unknown'?'前台待确认':'自动 · 非桌面',icon:'gamepad'};
 return {title:'已关闭',detail:'模拟鼠标',icon:'mouse'};
}
export function manualSidebarMouse(s:MouseModePresentation|null):boolean {return !!s&&s.mode==='on'&&s.on&&s.stateKnown&&s.ok&&!s.pending&&s.provider==='ymcc'&&!s.desktopVirtualBlocked&&s.controlAllowed;}
