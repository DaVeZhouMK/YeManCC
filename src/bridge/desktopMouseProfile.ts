import { invoke, isNativeRuntime } from './ipc';
import { captureSharedPowerPublicationPermit, confirmSharedPowerPublication } from './powerLifecycleState';

export interface DesktopMouseProfile {
  version: 1; preset: number; buttons: number[]; alternate: number[];
  left: number; right: number; speed: number; deadzone: number; arrowRepeat: number;
}
type ProfilePair = [DesktopMouseProfile, DesktopMouseProfile];
export interface DesktopMouseProfileState { profile: DesktopMouseProfile; presets: ProfilePair; custom: ProfilePair }
interface ProfileReply extends DesktopMouseProfileState { ok: boolean; error?: string; reason?: string }
export class DesktopMouseProfileConflict extends Error {
  constructor(readonly state: DesktopMouseProfileState) { super('鼠标配置已更新，本次未保存。'); }
}
function validProfile(profile: DesktopMouseProfile | undefined): profile is DesktopMouseProfile {
  const bounded=(n: number, min: number, max: number)=>Number.isInteger(n)&&n>=min&&n<=max;
  return profile?.version===1&&bounded(profile.preset,0,3)&&bounded(profile.left,0,3)&&bounded(profile.right,0,3)&&
    bounded(profile.speed,25,250)&&bounded(profile.deadzone,12,45)&&bounded(profile.arrowRepeat,0,3)&&
    Array.isArray(profile.buttons)&&profile.buttons.length===16&&profile.buttons.every(action=>bounded(action,0,22))&&
    Array.isArray(profile.alternate)&&profile.alternate.length===16&&profile.alternate.every(action=>bounded(action,0,21));
}
function validPair(pair: ProfilePair | undefined, first: number) {
  return Array.isArray(pair)&&pair.length===2&&pair.every((profile,i)=>validProfile(profile)&&profile.preset===i+first);
}
function validState(reply: ProfileReply | undefined): reply is ProfileReply {
  return !!reply&&validProfile(reply.profile)&&validPair(reply.presets,0)&&validPair(reply.custom,2);
}
function acceptProfileReply(reply: ProfileReply): ProfileReply {
  if (reply?.ok !== true || !validState(reply))
    throw Error(reply?.error || '鼠标配置未确认');
  return reply;
}
export async function desktopMouseProfile(signal?: AbortSignal): Promise<ProfileReply> {
  const permit = isNativeRuntime ? captureSharedPowerPublicationPermit() : null;
  const expired = () => Error('电源状态已变化，鼠标配置读取已取消。');
  if (isNativeRuntime && !permit) throw expired();
  const reply = await invoke<ProfileReply>('mouseMode.profile.get', permit?.wire ?? {}, { signal });
  if (permit && (!permit.current() || !await confirmSharedPowerPublication(permit, signal))) throw expired();
  return acceptProfileReply(reply);
}
export async function writeDesktopMouseProfile(profile: DesktopMouseProfile, base: DesktopMouseProfileState, signal?: AbortSignal): Promise<ProfileReply> {
  const permit = captureSharedPowerPublicationPermit();
  if (!permit) throw Error('电源状态已变化，请在唤醒后重新保存鼠标配置。');
  const expired = () => Error('电源状态已变化，本次鼠标配置保存结果已失效。');
  const reply = await invoke<ProfileReply>('mouseMode.profile.set', {
    ...permit.wire, profile, expected: base.profile, expectedCustom: base.custom,
  }, { signal }).catch(error => {
    if (!permit.current()) throw expired();
    throw error;
  });
  if (!permit.current() || !await confirmSharedPowerPublication(permit, signal)) throw expired();
  if (reply?.ok === false && reply.reason === 'desktop-mouse-profile-conflict' && validState(reply))
    throw new DesktopMouseProfileConflict(reply);
  return acceptProfileReply(reply);
}

export const mouseActions = ['不绑定','鼠标左键','鼠标右键','鼠标中键','滚轮向上','滚轮向下','Enter','Backspace','空格','Page Up','Page Down',
  '方向键 ↑','方向键 ↓','方向键 ←','方向键 →','Ctrl','Alt','Shift','Tab','Esc','Windows 键','触摸键盘','按住切换次键层'].map((label,value)=>({label,value}));
export const mouseSticks = ['不使用','鼠标移动','鼠标滚轮','方向键'].map((label,value)=>({label,value}));
export const mousePresetNames = ['JoyXoff 风格','Steam Deck','自定义 1','自定义 2'];
export const mouseArrowRepeat = ['关闭','慢','标准','快'].map((label,value)=>({label,value}));
export const mouseButtons = [
  ['A','shared_button_a'],['B','shared_button_b'],['X','shared_button_x'],['Y','shared_button_y'],
  ['LB','xbox_lb'],['RB','xbox_rb'],['LT','xbox_lt'],['RT','xbox_rt'],['视图','xbox_button_select'],['菜单','xbox_button_start'],
  ['左摇杆按下','shared_lstick_click'],['右摇杆按下','shared_rstick_click'],
  ['十字键上','shared_dpad_up'],['十字键下','shared_dpad_down'],['十字键左','shared_dpad_left'],['十字键右','shared_dpad_right'],
] as const;
