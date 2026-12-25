/**
 * Actions already owned by the original YMCC shortcut route.
 * 2026-09-28 用户裁决：默认定义由此表维护，作为**隐藏模板**——
 *   · 无配置时自动生成初始规则（自动配置）；
 *   · “恢复默认快捷键”用它整体复写当前配置；
 *   · 不再作为占用预留拦截自定义规则（自定义可以改一切）。
 * 运行时执行层未变：默认动作仍由 native 既有路由承担（受原生开关门控），
 * keyboard.* 规则由规则表执行。
 */
export const NATIVE_DEFAULT_SHORTCUTS: ReadonlyArray<{
  defaultKey: 'enabled' | 'bDoubleMinimize' | 'tdpShortcut' | 'fpsShortcut' | 'killGame' | 'openKeyboard' | 'returnDesktop' | 'mouseToggle';
  actionId: string;
}> = [
  { defaultKey: 'enabled', actionId: 'window.summon' },
  { defaultKey: 'bDoubleMinimize', actionId: 'window.hideToTray' },
  { defaultKey: 'tdpShortcut', actionId: 'power.tdpAdjust' },
  { defaultKey: 'fpsShortcut', actionId: 'display.brightnessAdjust' },
  { defaultKey: 'killGame', actionId: 'game.killCurrent' },
  { defaultKey: 'openKeyboard', actionId: 'os.openTouchKeyboard' },
  { defaultKey: 'returnDesktop', actionId: 'os.returnDesktop' },
  { defaultKey: 'mouseToggle', actionId: 'mouse.toggle' },
];

// 手柄/快捷键设置（后台手柄 LB+RB 呼出、双击B最小化、Start+D-pad 快捷调节）
export interface GamepadSettings {
  enabled: boolean;          // LB+RB 呼出窗口
  bDoubleMinimize: boolean;  // 双击 B 最小化到托盘
  startDoubleF7: boolean;    // 旧双击 Start → F7 兼容字段（默认预设已移除）
  tdpShortcut: boolean;      // Start + 上/下 调节 TDP ±1W
  fpsShortcut: boolean;      // Start + 左右 调节野蛮系统电源亮度 ±5，AC/DC 跟随当前供电
  killGame: boolean;         // 选择 + B 长按 0.5s → 精确关闭实际识别的游戏进程
  openKeyboard: boolean;      // 选择 + X 长按 0.5s → 打开 Windows 触摸键盘
  returnDesktop: boolean;     // 选择 + A 组合按下瞬间 → 返回桌面
  mouseToggle: boolean;       // 选择 + Y 长按 0.5s → 模拟鼠标开/关
  mouseBackend: 'ymcc' | 'joyxoff'; // 设置页选择的模拟鼠标方案
}
export const DEFAULT_GAMEPAD_SETTINGS: GamepadSettings = {
  enabled: true,
  bDoubleMinimize: true,
  startDoubleF7: false,
  tdpShortcut: true,
  fpsShortcut: true,
  killGame: true,
  openKeyboard: true,
  returnDesktop: true,
  mouseToggle: true,
  mouseBackend: 'ymcc',
};
