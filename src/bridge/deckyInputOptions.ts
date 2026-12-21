import { CONTROLLER_PERSONA_OPTIONS } from './controllerPersona';
// Same reachable choices as YMCC ButtonMappingView; legacy personas remain stored but are not selectable.
export const DECKY_PAD_CHOICES = CONTROLLER_PERSONA_OPTIONS.map(({ value, label }) => ({ data: value, label }));
export const DECKY_GYRO_CHOICES = [{data:'fps',label:'FPS射击'},{data:'racing',label:'赛车'},{data:'custom',label:'自定义'},{data:'steam',label:'Steam'}];

// A compact presentation contract shared by the Decky renderer and its YMCC
// adapter. Values on the wire are the original GyroMotionView values, not
// slider positions. Never accept a renderer-supplied settings path or range.
type GyroOption = { data: string; label: string };
export type GyroControl = { label: string; initial: string; choices: GyroOption[] }
  | { label: string; initial: number; min: number; max: number; scale: number; unit?: string };
const triggers = ['RT', 'LT', 'RB', 'LB'].map(data => ({ data, label: data }));
export const DECKY_GYRO_CONTROLS: Record<string, GyroControl> = {
  motionMode: { label: '触发方式', initial: 'off', choices: [
    { data: 'off', label: '按住触发' }, { data: 'suppress', label: '按住抑制' },
    { data: 'on', label: '常开' }, { data: 'toggle', label: '切换' },
  ] },
  motionTrigger: { label: '触发键', initial: 'LT', choices: triggers },
  aimingSightsTrigger: { label: '变速触发键', initial: '', choices: [{ data: '', label: '无' }, ...triggers] },
  aimingSightsMultiplier: { label: '变速触发键倍率', initial: .3, min: 0, max: 2, scale: 10 },
  motionInput: { label: '输入方式', initial: 'local-space', choices: [
    { data: 'local-space', label: '本地空间' }, { data: 'joystick-steering', label: '方向盘倾斜' },
    { data: 'player-space', label: '玩家空间' }, { data: 'world-space', label: '世界空间' },
  ] },
  velocityMode: { label: '速度模式', initial: 'default', choices: [
    { data: 'default', label: '线性' }, { data: 'velocity', label: '加速度' },
  ] },
  velocityScale: { label: '变速倍率', initial: 1, min: .1, max: 5, scale: 10 },
  steeringMaxAngle: { label: '最大倾角', initial: 30, min: 10, max: 80, scale: 1, unit: '°' },
  steeringPower: { label: '转向曲线', initial: 1, min: .2, max: 5, scale: 10 },
  steeringDeadzone: { label: '倾斜死区', initial: .5, min: 0, max: 5, scale: 10, unit: '°' },
  outputStick: { label: '输出到', initial: 'right', choices: [
    { data: 'left', label: '左摇杆' }, { data: 'right', label: '右摇杆' },
  ] },
  gyroWeight: { label: '陀螺仪权重', initial: 1.8, min: 1, max: 3, scale: 10, unit: '×' },
};
export function gyroControlEnabled(key: string, values: Record<string,string>): boolean {
  if (key === 'motionTrigger') return values.motionMode !== 'on';
  if (key === 'aimingSightsMultiplier') return !!values.aimingSightsTrigger;
  if (key === 'velocityScale') return values.velocityMode === 'velocity';
  if (key.startsWith('steering')) return values.motionInput === 'joystick-steering';
  return true;
}
