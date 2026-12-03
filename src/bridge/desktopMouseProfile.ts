import { invoke } from './ipc';

export interface DesktopMouseProfile {
  version: 1; preset: number; buttons: number[]; alternate: number[];
  left: number; right: number; speed: number; deadzone: number;
}
interface ProfileReply { ok: boolean; error?: string; profile: DesktopMouseProfile; presets: DesktopMouseProfile[] }
export async function desktopMouseProfile(profile?: DesktopMouseProfile): Promise<ProfileReply> {
  const reply = await invoke<ProfileReply>(profile ? 'mouseMode.profile.set' : 'mouseMode.profile.get', profile ? { profile } : {});
  if (!reply.ok || !reply.profile || reply.presets?.length !== 2) throw Error(reply.error || '鼠标配置未确认');
  return reply;
}

export const mouseActions = ['不绑定','鼠标左键','鼠标右键','鼠标中键','滚轮向上','滚轮向下','Enter','Backspace','空格','Page Up','Page Down',
  '方向键 ↑','方向键 ↓','方向键 ←','方向键 →','Ctrl','Alt','Shift','Tab','Esc','Windows 键','屏幕键盘','按住切换次键层'].map((label,value)=>({label,value}));
export const mouseSticks = ['不使用','鼠标移动','鼠标滚轮','方向键'].map((label,value)=>({label,value}));
export const mousePresetNames = ['JoyXoff 风格','Steam Xbox 桌面','自定义'];
export const mouseButtons = [
  ['A','shared_button_a'],['B','shared_button_b'],['X','shared_button_x'],['Y','shared_button_y'],
  ['LB','xbox_lb'],['RB','xbox_rb'],['LT','xbox_lt'],['RT','xbox_rt'],['视图','xbox_button_select'],['菜单','xbox_button_start'],
  ['左摇杆按下','shared_lstick_click'],['右摇杆按下','shared_rstick_click'],
  ['十字键上','shared_dpad_up'],['十字键下','shared_dpad_down'],['十字键左','shared_dpad_left'],['十字键右','shared_dpad_right'],
] as const;
