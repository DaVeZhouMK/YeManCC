import { NATIVE_DEFAULT_SHORTCUTS } from './controllerDefaultTable';
export { NATIVE_DEFAULT_SHORTCUTS } from './controllerDefaultTable';
import { parseKeyboardSequence } from './controllerKeyboardSequence';
import { CONTROLLER_PERSONA_OPTIONS, migrateControllerPersona } from './controllerPersona';
import { isRadialTestingEnabled } from '../radial/testingState';
/**
 * Persisted controller shortcut schema. It contains no device reads; native
 * owns admission and executes the supported keyboard.* actions from it.
 */
export type ControllerButtonCode =
  | 'a' | 'b' | 'x' | 'y' | 'lb' | 'rb' | 'lt' | 'rt'
  | 'back' | 'start' | 'leftThumb' | 'rightThumb'
  | 'dpadUp' | 'dpadDown' | 'dpadLeft' | 'dpadRight';
export type ControllerTrigger = 'press' | 'hold' | 'release' | 'double' | 'repeat';
export type ControllerShortcutScope = 'native-global' | 'frontend' | 'hybrid';
export type ControllerShortcutInputSource = 'controller' | 'keyboard' | 'mouse' | 'oem';
export type ControllerShortcutInput = {
  source: ControllerShortcutInputSource;
  code: string;
};
export type ControllerShortcutRecordMode = 'controller' | 'keyboard-mouse' | 'oem';

/**
 * 本机专用键（掌机背部/专用按键）清单，由 native oem.keys.get 提供。
 * 机型库提供界面顺序和正面透视图背键位置；物理排列可与 HC OEM 编号序不同。
 * keyId 保持来源语义，不能按界面左右重编号或改写已保存的规则。
 */
export type OemTriggerCapability = 'full' | 'click-only'; // click-only：WMI 一次性事件（MSI CLAW/QS），仅 press/double
export const GPD_MENU_INPUT_CODE = 'gpd-menu';
export function isEmbeddedGuide(input: ControllerShortcutInput): boolean {
  return input.source === 'oem' && (input.code === GPD_MENU_INPUT_CODE ||
    input.code === 'onex-xbox-guide' || input.code === 'rog-xbox-guide');
}
export type OemKeyPhysicalForm = 'keyboard-vk' | 'hid-button' | 'wmi-event' | 'embedded';
/** A one-way keyboard contribution from the existing native profile, never a physical alias. */
export interface OemKeyboardContribution {
  schemaVersion: 1;
  scope: 'profile-keyboard-contribution';
  profileId: number;
  ruleIndex: number;
  exclusiveGroup: number;
  outputMask: string;
  earlierGroupRules: OemKeyboardExpression[];
  keyGroups: string[][];
  mouseCodes: string[];
  chordMatch: 'subset';
  configuredMaskMatch: 'exact';
  modifierSides: 'folded';
  requiresBoundInterface: boolean;
  bindingEquivalenceProven: false;
}

type OemKeyboardExpression = Pick<OemKeyboardContribution, 'ruleIndex' | 'exclusiveGroup' | 'outputMask' | 'keyGroups' | 'mouseCodes' | 'requiresBoundInterface'>;

function normalizeOemKeyboardContributions(raw: unknown): OemKeyboardContribution[] {
  if (!Array.isArray(raw)) return [];
  const expression = (r: OemKeyboardExpression): boolean => !!r && typeof r === 'object' &&
    Number.isSafeInteger(r.ruleIndex) && r.ruleIndex >= 0 && Number.isSafeInteger(r.exclusiveGroup) && r.exclusiveGroup >= 0 && r.exclusiveGroup < 32 &&
    typeof r.outputMask === 'string' && /^(?:0|[1-9][0-9]{0,19})$/.test(r.outputMask) && BigInt(r.outputMask) <= 18446744073709551615n &&
    typeof r.requiresBoundInterface === 'boolean' && Array.isArray(r.keyGroups) &&
    r.keyGroups.every(group => Array.isArray(group) && group.length > 0 && group.every(code => typeof code === 'string' && keyboardCodePattern.test(code))) &&
    Array.isArray(r.mouseCodes) && r.mouseCodes.every(code => ['MouseLeft', 'MouseRight', 'MouseMiddle', 'MouseBack', 'MouseForward'].includes(code)) &&
    (r.keyGroups.length > 0 || r.mouseCodes.length > 0);
  const copyExpression = (r: OemKeyboardExpression): OemKeyboardExpression => ({ ...r, keyGroups: r.keyGroups.map(group => [...group]), mouseCodes: [...r.mouseCodes] });
  return raw.filter((value): value is OemKeyboardContribution => {
    if (!value || typeof value !== 'object') return false;
    const r = value as OemKeyboardContribution;
    return expression(r) && r.outputMask !== '0' && r.schemaVersion === 1 && r.scope === 'profile-keyboard-contribution' &&
      Number.isSafeInteger(r.profileId) && r.profileId >= 0 && r.chordMatch === 'subset' && r.configuredMaskMatch === 'exact' &&
      r.modifierSides === 'folded' && r.bindingEquivalenceProven === false && Array.isArray(r.earlierGroupRules) &&
      r.earlierGroupRules.every((prior, index, all) => expression(prior) && r.exclusiveGroup !== 0 && prior.exclusiveGroup === r.exclusiveGroup &&
        prior.ruleIndex < r.ruleIndex && (index === 0 || prior.ruleIndex > all[index - 1].ruleIndex));
  }).map(r => ({ ...r, ...copyExpression(r), earlierGroupRules: r.earlierGroupRules.map(copyExpression) }));
}

export interface OemSpecialKey {
  keyId: string;                 // 机型库语义键名（m1/m2/claw/qs/back1...）
  label: string;                 // 真实键名（M1/CLAW/QS/L4...）
  backIndex: number | null;      // 1-4 背部键位（背部键才有；非背部如 CLAW/QS 为 null）
  triggerCapability: OemTriggerCapability;
  rogVolumeKey?: 'VolumeDown' | 'SharedVolumeDown';
  rogObservedKey?: 'F19' | 'F20'; // Hardware key pair seen on the current built-in keyboard.
  physicalForm?: OemKeyPhysicalForm; // 采集形态（键盘 VK / HID 按钮 / WMI 事件 / 嵌入式）
  captureImplemented?: boolean; // 缺省沿用旧机型行为；false 仅保留目录展示
  captureReason?: string; // 内部能力原因，不直接展示给用户
  keyboardContributions?: OemKeyboardContribution[]; // 原profile的只读表达式，不授权跨来源合并
  physicalKeyIds?: string[]; // 同一实体键的组合／长按操作不重复计入硬件数量
}
export interface OemKeysSnapshot {
  familyId: string;
  deviceClass?: string; // Exact catalog identity for asynchronous OEM observations.
  supported: boolean;            // 本机是否有机型库适配
  keys: OemSpecialKey[];         // 机型库的界面顺序，非输入/输出位编号
}
export const OEM_EMPTY_SNAPSHOT: OemKeysSnapshot = { familyId: 'unknown', supported: false, keys: [] };

/**
 * 规范化 native oem.keys.get 的原始 JSON（纯函数，无 ipc 依赖，可单测）。
 * 未知/损坏字段 fail-closed：键缺少 keyId/label 丢弃；supported 仅在清单非空且
 * 声明 supported=true 时成立；triggerCapability 非 click-only 一律按 full 处理。
 * captureImplemented 缺省不补字段，存在但非 boolean 时按 false；reason 只保留 string。
 */
export function normalizeOemKeysSnapshot(raw: unknown): OemKeysSnapshot {
  if (!raw || typeof raw !== 'object') return OEM_EMPTY_SNAPSHOT;
  const r = raw as Record<string, unknown>;
  const keys = Array.isArray(r.keys)
    ? r.keys
        .filter((k): k is Record<string, unknown> => !!k && typeof k === 'object')
        .filter((k) => typeof k.keyId === 'string' && k.keyId.length > 0 && typeof k.label === 'string' && k.label.length > 0)
        .map((k) => ({
          keyId: String(k.keyId),
          label: String(k.label),
          ...(normalizeOemKeyboardContributions(k.keyboardContributions).length
            ? { keyboardContributions: normalizeOemKeyboardContributions(k.keyboardContributions) } : {}),
          ...(Object.prototype.hasOwnProperty.call(k, 'captureImplemented')
            ? { captureImplemented: typeof k.captureImplemented === 'boolean' ? k.captureImplemented : false }
            : {}),
          ...(typeof k.captureReason === 'string' ? { captureReason: k.captureReason } : {}),
          ...(Array.isArray(k.physicalKeyIds) && k.physicalKeyIds.length > 0 &&
            k.physicalKeyIds.every((id: unknown) => typeof id === 'string' && id.length > 0)
            ? { physicalKeyIds: [...new Set(k.physicalKeyIds as string[])] } : {}),
          // native 用 0 表示非背部；统一归一为 null（背部卡牌仅认 1-4）
          backIndex: Number.isFinite(k.backIndex) && Number(k.backIndex) >= 1 && Number(k.backIndex) <= 4 ? Number(k.backIndex) : null,
          triggerCapability: k.triggerCapability === 'click-only' ? 'click-only' as const : 'full' as const,
          ...((k.keyId === 'cc' || k.keyId === 'lib') && (k.rogVolumeKey === 'VolumeDown' || k.rogVolumeKey === 'SharedVolumeDown')
            ? { rogVolumeKey: k.rogVolumeKey as 'VolumeDown' | 'SharedVolumeDown' } : {}),
          ...(k.keyId === 'cc' && k.rogObservedKey === 'F19' ? { rogObservedKey: 'F19' as const } :
            k.keyId === 'lib' && k.rogObservedKey === 'F20' ? { rogObservedKey: 'F20' as const } : {}),
          ...(k.physicalForm === 'keyboard-vk' || k.physicalForm === 'hid-button' || k.physicalForm === 'wmi-event' || k.physicalForm === 'embedded'
            ? { physicalForm: k.physicalForm as OemKeyPhysicalForm }
            : {}),
        }))
    : [];
  // Only references to declared keys of the same category can affect counting.
  // Invalid optional metadata falls back to the original per-key presentation.
  const byId = new Map(keys.map(key => [key.keyId, key]));
  for (const key of keys) if (key.physicalKeyIds?.some(id => !byId.has(id) ||
      (byId.get(id)!.backIndex !== null) !== (key.backIndex !== null))) delete key.physicalKeyIds;
  return {
    familyId: typeof r.familyId === 'string' ? r.familyId : 'unknown',
    ...(typeof r.deviceClass === 'string' && r.deviceClass ? { deviceClass: r.deviceClass } : {}),
    supported: r.supported === true && keys.length > 0,
    keys,
  };
}
export type ControllerShortcutRuleOrigin = 'native-default' | 'custom';

/** A shortcut is recorded into four ordered slots; the first slot is required. */
export const CONTROLLER_SHORTCUT_MIN_INPUTS = 1;
export const CONTROLLER_SHORTCUT_MAX_INPUTS = 4;
export type ControllerShortcutRule = {
  id: string;
  /** Native defaults are the existing YMCC shortcuts; custom entries are user-created. */
  origin?: ControllerShortcutRuleOrigin;
  /** Stable native default key used to reconcile UI rules with GamepadSettings. */
  defaultKey?: string;
  enabled: boolean;
  actionId: string;
  inputs: ControllerShortcutInput[];
  trigger: ControllerTrigger;
  holdMs: number;
  doubleWindowMs: number;
  intervalMs: number;
  params: Record<string, string | number | boolean>;
};
/** Explicit user selections matter even when normalization made their value look unchanged. */
export type ControllerShortcutFieldEdits = ReadonlyMap<string, ReadonlySet<keyof ControllerShortcutRule>>;
export type ControllerShortcutAction = {
  id: string;
  label: string;
  category: string;
  scope: ControllerShortcutScope;
  available: boolean;
  description?: string;
  parameters?: Array<{
    id: string;
    label: string;
    type: 'select' | 'number' | 'boolean';
    presentation?: 'key-grid';
    gridColumns?: number;
    options?: Array<{ value: string; label: string }>;
    min?: number;
    max?: number;
    step?: number;
    default: string | number | boolean;
  }>;
};

export const CONTROLLER_BUTTONS: Array<{ value: ControllerButtonCode; label: string; gamepadIndex: number }> = [
  { value: 'a', label: 'A', gamepadIndex: 0 }, { value: 'b', label: 'B', gamepadIndex: 1 },
  { value: 'x', label: 'X', gamepadIndex: 2 }, { value: 'y', label: 'Y', gamepadIndex: 3 },
  { value: 'lb', label: 'LB', gamepadIndex: 4 }, { value: 'rb', label: 'RB', gamepadIndex: 5 },
  { value: 'lt', label: 'LT', gamepadIndex: 6 }, { value: 'rt', label: 'RT', gamepadIndex: 7 },
  { value: 'back', label: 'Back', gamepadIndex: 8 }, { value: 'start', label: 'Start', gamepadIndex: 9 },
  { value: 'leftThumb', label: '左摇杆按下', gamepadIndex: 10 }, { value: 'rightThumb', label: '右摇杆按下', gamepadIndex: 11 },
  { value: 'dpadUp', label: '↑', gamepadIndex: 12 }, { value: 'dpadDown', label: '↓', gamepadIndex: 13 },
  { value: 'dpadLeft', label: '←', gamepadIndex: 14 }, { value: 'dpadRight', label: '→', gamepadIndex: 15 },
];
export const CONTROLLER_TRIGGER_OPTIONS = [
  { value: 'press', label: '按下' }, { value: 'hold', label: '长按' }, { value: 'release', label: '松开' },
  { value: 'double', label: '双击' }, { value: 'repeat', label: '连发' },
];
// Only allocate editor choices in chunks using the schema. Keep this factory
// side-effect free; availability getters must still read live testing state.
function createShortcutActions(): ControllerShortcutAction[] {
  const amountOptions = (unit: string) => Array.from({ length: 20 }, (_, index) => ({ value: String(index + 1), label: `${index + 1}${unit}` }));
  const numberKeyboardOptions = [
    ...Array.from({ length: 10 }, (_, index) => ({ value: `Digit${index}`, label: String(index) })),
    ...Array.from({ length: 24 }, (_, index) => ({ value: `F${index + 1}`, label: `F${index + 1}` })),
    ...Array.from({ length: 10 }, (_, index) => ({ value: `Numpad${index}`, label: `数字区 ${index}` })),
    ...[{ value: 'NumLock', label: 'Num' }, { value: 'NumpadDivide', label: '数字区 /' }, { value: 'NumpadMultiply', label: '数字区 *' }, { value: 'NumpadSubtract', label: '数字区 -' }, { value: 'NumpadAdd', label: '数字区 +' }, { value: 'NumpadDecimal', label: '数字区 .' }, { value: 'NumpadEnter', label: '数字区 Enter' }],
  ];
  const symbolKeyboardOptions = [
    { value: 'Backquote', label: '~' }, { value: 'Digit1', label: '!' }, { value: 'Digit2', label: '@' },
    { value: 'Digit3', label: '#' }, { value: 'Digit4', label: '$' }, { value: 'Digit5', label: '%' },
    { value: 'Digit6', label: '^' }, { value: 'Digit7', label: '&' }, { value: 'Digit8', label: '*' },
    { value: 'Digit9', label: '(' }, { value: 'Digit0', label: ')' }, { value: 'Minus', label: '_' },
    { value: 'Equal', label: '+' },
    { value: 'BracketLeft', label: '{' }, { value: 'BracketRight', label: '}' }, { value: 'Backslash', label: '|' }, { value: 'Semicolon', label: ':' }, { value: 'Quote', label: '"' }, { value: 'Comma', label: '<' }, { value: 'Period', label: '>' }, { value: 'Slash', label: '?' },
  ];
  const letterKeyboardOptions = Array.from({ length: 26 }, (_, index) => {
    const letter = String.fromCharCode(65 + index);
    return { value: `Key${letter}`, label: letter };
  });
  const leftKeyboardFunctionOptions = [
    { value: 'Tab', label: 'Tab' }, { value: 'Space', label: 'Space' },
    { value: 'Backquote', label: '`' }, { value: 'Minus', label: '-' }, { value: 'Equal', label: '=' }, { value: 'BracketLeft', label: '[' }, { value: 'BracketRight', label: ']' }, { value: 'Backslash', label: '\\' }, { value: 'Semicolon', label: ';' }, { value: 'Quote', label: "'" }, { value: 'Comma', label: ',' }, { value: 'Period', label: '.' }, { value: 'Slash', label: '/' },
    { value: 'ShiftLeft', label: 'Shift' }, { value: 'AltLeft', label: 'Alt' },
    { value: 'Enter', label: 'Enter' }, { value: 'MetaLeft', label: 'Win' },
    { value: 'CapsLock', label: 'Caps' }, { value: 'Escape', label: 'Esc' },
    { value: 'ControlLeft', label: 'Ctrl' }, { value: 'Backspace', label: '退格' },
  ];
  const rightKeyboardFunctionOptions = [
    { value: 'ShiftRight', label: '右 Shift' }, { value: 'AltRight', label: '右 Alt' }, { value: 'ControlRight', label: '右 Ctrl' }, { value: 'MetaRight', label: '右 Win' }, { value: 'ContextMenu', label: '菜单' },
    { value: 'ArrowUp', label: '↑' }, { value: 'ArrowDown', label: '↓' }, { value: 'ArrowLeft', label: '←' }, { value: 'ArrowRight', label: '→' },
    { value: 'PrintScreen', label: '截图' }, { value: 'ScrollLock', label: 'Scroll' }, { value: 'Pause', label: 'Pause' },
    { value: 'Insert', label: 'Insert' }, { value: 'Home', label: 'Home' }, { value: 'PageUp', label: 'PgUp' },
    { value: 'Delete', label: 'Delete' }, { value: 'End', label: 'End' }, { value: 'PageDown', label: 'PgDn' },
  ];

  return [
    { id: 'radial.summon', label: '呼出触摸轮盘', category: '窗口', scope: 'native-global', get available() { return isRadialTestingEnabled(); } },
    { id: 'window.summon', label: '呼出 YMCC', category: '窗口', scope: 'native-global', available: true },
    { id: 'window.hideToTray', label: '隐藏 YMCC', category: '窗口', scope: 'native-global', available: true },
    { id: 'os.switchProgram', label: '切换程序', category: '系统', scope: 'hybrid', available: true },
    { id: 'monitor.toggle', label: '监控总开关', category: '系统', scope: 'hybrid', available: true,
      parameters: [{ id: 'operation', label: '操作', type: 'select', default: 'toggle', options: [{value:'toggle',label:'开启 / 关闭切换'},{value:'show',label:'开启监控'},{value:'hide',label:'关闭监控'}] }] },
    { id: 'display.frameRateControl', label: '锁帧控制', category: '性能', scope: 'hybrid', available: true,
      description: '沿用当前供电侧与现有游戏专属配置的独立锁帧，不改变性能调度档位。',
      parameters: [{ id:'operation',label:'操作',type:'select',default:'toggle',options:[{value:'toggle',label:'关闭锁帧 / 指定帧率切换'},{value:'set',label:'设置指定帧率'}]},
        {id:'fps',label:'指定帧率',type:'select',default:'60',options:[15,20,25,30,40,45,50,60,72,90,120,144,165,200,240,300].map(fps=>({value:String(fps),label:fps+' FPS'}))}] },
    { id: 'fan.switchPreset', label: '风扇预设切换', category: '性能', scope: 'hybrid', available: true,
      description: '选择已有预设曲线；风扇控制关闭时只保存选择，不自动开启控制。',
      parameters: [{id:'preset',label:'预设',type:'select',default:'next',options:[{value:'next',label:'循环切换已有预设'},{value:'soft',label:'轻柔转速'},{value:'balanced',label:'均衡转速'},{value:'aggressive',label:'暴力转速'}]}] },
    { id: 'app.launchQuickApp', label: '启动快捷应用', category: '系统', scope: 'hybrid', available: true,
      description: '选择当前快捷应用列表中的项目，按保存路径识别，不因列表重新排序启动其他应用。',
      parameters: [{id:'appPath',label:'快捷应用',type:'select',default:'',options:[]}] },
    { id: 'app.exit', label: '退出软件', category: '窗口', scope: 'native-global', available: false },
    { id: 'os.returnDesktop', label: '返回桌面', category: '系统', scope: 'native-global', available: true },
    { id: 'game.killCurrent', label: '结束当前游戏', category: '游戏', scope: 'native-global', available: true },
    { id: 'os.gameRecord', label: '开始 / 停止录制', category: '系统', scope: 'native-global', available: true, description: '回到当前游戏，按一次开始录制，再按一次停止。' },
    { id: 'os.gameScreenshot', label: '截图', category: '系统', scope: 'native-global', available: true, description: '回到当前游戏，5 秒后截图。' },
    { id: 'os.openTouchKeyboard', label: '打开触控键盘', category: '系统', scope: 'native-global', available: true },
    { id: 'mouse.toggle', label: '模拟鼠标开关', category: '输入', scope: 'native-global', available: true, description: '手动开启／关闭' },
    { id: 'mouse.cycle', label: '模拟鼠标模式切换', category: '输入', scope: 'native-global', available: true, description: '关闭 → 自动 → 开启 → 关闭' },
    {
      id: 'input.frontendButton', label: '前端呼出按钮', category: '输入', scope: 'native-global', available: true,
      description: 'Steam 键和三点键与触摸专用键使用同一 Steam 菜单通道，无需虚拟手柄。PS / Xbox 需对应虚拟手柄；Gamebar 发送 Win+G。不切换预设。',
      parameters: [{ id: 'button', label: '呼出按钮', type: 'select', default: 'steam', options: [
        { value: 'steam', label: 'Steam 键' }, { value: 'steamQuickAccess', label: 'Steam 三点键' }, { value: 'ps', label: 'PS' },
        { value: 'xbox', label: 'Xbox' }, { value: 'gamebar', label: 'Gamebar【Win+G】' },
      ] }],
    },
    {
      id: 'input.gyroToggle', label: '陀螺仪预设切换', category: '输入', scope: 'native-global', available: true,
      description: '已开启则关闭，已关闭则按所选预设开启。仅本次运行生效，不记忆开关或改写预设；全局与游戏专用配置都可使用。',
      parameters: [{ id: 'preset', label: '开启预设', type: 'select', default: 'fps', options: [
        { value: 'fps', label: 'FPS射击' }, { value: 'racing', label: '赛车' },
        { value: 'custom', label: '自定义' }, { value: 'steam', label: 'Steam' },
      ] }],
    },
    { id: 'input.gyroPower', label: '陀螺仪开关', category: '输入', scope: 'native-global', available: true, description: '关闭 ↔ 开启 · 保持当前预设' },
    {
      id: 'input.virtualGamepadToggle', label: '虚拟手柄开关', category: '输入', scope: 'native-global', available: true,
      description: '已开启则关闭，已关闭则按所选预设开启。仅本次运行生效，不记忆开关或改写全局/游戏专用配置。',
      parameters: [{ id: 'preset', label: '开启预设', type: 'select', default: 'steamdeck', options: [
        ...CONTROLLER_PERSONA_OPTIONS.filter(option => option.value !== 'disabled'),
      ] }],
    },
    {
      id: 'keyboard.numeric', label: '数字键盘', category: '键盘', scope: 'native-global', available: true,
      parameters: [{ id: 'key', label: '按键', type: 'select', presentation: 'key-grid', gridColumns: 11, default: 'Digit1', options: numberKeyboardOptions }],
    },
    {
      id: 'keyboard.symbol', label: '符号键盘', category: '键盘', scope: 'native-global', available: true,
      parameters: [{ id: 'key', label: '按键', type: 'select', presentation: 'key-grid', gridColumns: 7, default: 'Backquote', options: symbolKeyboardOptions }],
    },
    {
      id: 'keyboard.letter', label: '字母键盘', category: '键盘', scope: 'native-global', available: true,
      parameters: [{ id: 'key', label: '按键', type: 'select', presentation: 'key-grid', gridColumns: 13, default: 'KeyA', options: letterKeyboardOptions }],
    },
    {
      id: 'keyboard.leftFunction', label: '左侧键盘功能', category: '键盘', scope: 'native-global', available: true,
      parameters: [{ id: 'key', label: '按键', type: 'select', presentation: 'key-grid', gridColumns: 4, default: 'Enter', options: leftKeyboardFunctionOptions }],
    },
    {
      id: 'keyboard.rightFunction', label: '右侧键盘功能', category: '键盘', scope: 'native-global', available: true,
      parameters: [{ id: 'key', label: '按键', type: 'select', presentation: 'key-grid', gridColumns: 3, default: 'PrintScreen', options: rightKeyboardFunctionOptions }],
    },
    { id: 'performance.autoAdjust', label: '自动调节', category: '性能', scope: 'hybrid', available: false },
    { id: 'performance.editMode', label: '编辑性能档位', category: '性能', scope: 'frontend', available: false },
    {
      id: 'power.tdpAdjust', label: '调节 TDP', category: '性能', scope: 'hybrid', available: true,
      parameters: [
        { id: 'direction', label: '增加方向', type: 'select', default: 'up', options: [{ value: 'up', label: '方向上增加' }, { value: 'down', label: '方向下增加' }] },
        { id: 'amount', label: '每次调节', type: 'select', default: '1', options: amountOptions('W') },
        { id: 'linearAcceleration', label: '线性加速', type: 'boolean', default: true },
      ],
    },
    {
      id: 'display.brightnessAdjust', label: '调节亮度', category: '性能', scope: 'hybrid', available: true,
      parameters: [
        { id: 'direction', label: '增加方向', type: 'select', default: 'right', options: [{ value: 'right', label: '方向右增加' }, { value: 'left', label: '方向左增加' }] },
        { id: 'amount', label: '每次调节', type: 'select', default: '5', options: amountOptions('%') },
        { id: 'linearAcceleration', label: '线性加速', type: 'boolean', default: true },
      ],
    },
    {
      id: 'audio.volumeAdjust', label: '调节音量', category: '性能', scope: 'native-global', available: true,
      parameters: [
        { id: 'direction', label: '调节方向', type: 'select', default: 'up', options: [{ value: 'up', label: '增大音量' }, { value: 'down', label: '减小音量' }] },
        { id: 'amount', label: '每次调节', type: 'select', default: '1', options: amountOptions('%') },
        { id: 'linearAcceleration', label: '线性加速', type: 'boolean', default: true },
      ],
    },
    {
      id: 'performance.switchMode', label: '切换性能档位', category: '性能', scope: 'hybrid', available: false,
      parameters: [{ id: 'direction', label: '下一个档位方向', type: 'select', default: 'up', options: [{ value: 'up', label: '方向上' }, { value: 'down', label: '方向下' }] }],
    },
  ];
}
export const CONTROLLER_SHORTCUT_ACTIONS = /* @__PURE__ */ createShortcutActions();

const buttonSet = /* @__PURE__ */ (() => new Set(CONTROLLER_BUTTONS.map((item) => item.value)))();
const triggerSet = /* @__PURE__ */ (() => new Set(CONTROLLER_TRIGGER_OPTIONS.map((item) => item.value)))();
const actionMap = /* @__PURE__ */ (() => new Map(CONTROLLER_SHORTCUT_ACTIONS.map((item) => [item.id, item])))();
export const keyboardCodePattern = /^(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-9]|2[0-4])|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Numpad(?:[0-9]|Add|Subtract|Multiply|Divide|Decimal|Enter)|Backquote|Minus|Equal|Arrow(?:Up|Down|Left|Right)|(?:Control|Shift|Alt|Meta)(?:Left|Right)?|Tab|Enter|Escape|Space|Backspace|Delete|Insert|Home|End|PageUp|PageDown|CapsLock|NumLock|ScrollLock|PrintScreen|Pause|ContextMenu)$/;
const mouseCodeSet = new Set(['MouseLeft', 'MouseMiddle', 'MouseRight', 'MouseBack', 'MouseForward']);
function finite(value: unknown, fallback: number, min: number, max: number): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
}
function inputKey(input: ControllerShortcutInput): string { return `${input.source}:${input.code}`; }
function controllerInput(code: ControllerButtonCode): ControllerShortcutInput { return { source: 'controller', code }; }

export function formatControllerShortcutInput(input: ControllerShortcutInput): string {
  if (input.source === 'controller') return CONTROLLER_BUTTONS.find((item) => item.value === input.code)?.label || input.code;
  if (input.source === 'oem') return input.code; // keyId 由编辑器按机型清单映射为显示名
  if (input.source === 'mouse') return ({ MouseLeft: '鼠标左键', MouseMiddle: '鼠标中键', MouseRight: '鼠标右键', MouseBack: '鼠标后退键', MouseForward: '鼠标前进键' } as Record<string, string>)[input.code] || input.code;
  const labels: Record<string, string> = { Space: '空格', Enter: 'Enter', Escape: 'Esc', Tab: 'Tab', Backspace: '退格', CapsLock: 'Caps', Delete: 'Delete', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ControlLeft: 'Ctrl', ControlRight: 'Ctrl', ShiftLeft: 'Shift', ShiftRight: 'Shift', AltLeft: 'Alt', AltRight: 'Alt', MetaLeft: 'Win', MetaRight: 'Win' };
  if (labels[input.code]) return labels[input.code];
  if (input.code.startsWith('Key')) return input.code.slice(3);
  if (input.code.startsWith('Digit')) return input.code.slice(5);
  return input.code;
}

export function formatControllerShortcutInputs(inputs: readonly ControllerShortcutInput[]): string {
  return inputs.map(formatControllerShortcutInput).join(' + ');
}

/** Presentation only: extended function codes retain their real keyboard identity. */
export function isHandheldExtendedKey(input: ControllerShortcutInput): boolean {
  return input.source === 'keyboard' && /^F(?:1[3-9]|2[0-4])$/.test(input.code);
}
export function shortcutPreviewKind(inputs: readonly ControllerShortcutInput[]): 'controller' | 'keyboard' {
  return !inputs.length || inputs.some(input => input.source === 'controller' || input.source === 'oem' || isHandheldExtendedKey(input)) ? 'controller' : 'keyboard';
}
export function shortcutRecordMode(inputs: readonly ControllerShortcutInput[]): ControllerShortcutRecordMode {
  return shortcutPreviewKind(inputs) === 'keyboard' ? 'keyboard-mouse' : 'controller';
}

function normalizeInput(value: unknown): ControllerShortcutInput | null {
  // Legacy snapshots stored controller codes as strings. Keep them readable and
  // editable while persisting all new recordings as typed source/code pairs.
  if (typeof value === 'string' && buttonSet.has(value as ControllerButtonCode)) return controllerInput(value as ControllerButtonCode);
  if (!value || typeof value !== 'object') return null;
  const raw = value as Partial<ControllerShortcutInput>;
  if (raw.source === 'controller' && typeof raw.code === 'string' && buttonSet.has(raw.code as ControllerButtonCode)) return controllerInput(raw.code as ControllerButtonCode);
  if (raw.source === 'keyboard' && typeof raw.code === 'string' && keyboardCodePattern.test(raw.code)) return { source: 'keyboard', code: raw.code };
  if (raw.source === 'mouse' && typeof raw.code === 'string' && mouseCodeSet.has(raw.code)) return { source: 'mouse', code: raw.code };
  // OEM key ids come from the machine library. Existence against the current
  // machine is validated at editor time; persisting an unknown id keeps the
  // rule readable on machines where that key is not present (fail-closed at
  // runtime, not silently dropped from config).
  if (raw.source === 'oem' && typeof raw.code === 'string' && raw.code.trim().length > 0) return { source: 'oem', code: raw.code.trim() };
  return null;
}

export function actionById(actionId: string): ControllerShortcutAction | undefined { return actionMap.get(actionId); }
/** Presentation only: hidden actions remain in the schema and saved rules. */
export function isControllerShortcutActionVisible(actionId: string): boolean { return actionById(actionId)?.available === true; }
export const DEFAULT_SUMMON_HOLD_MS = 250;

export function nativeDefaultRule(defaultKey: (typeof NATIVE_DEFAULT_SHORTCUTS)[number]['defaultKey'], enabled = true): ControllerShortcutRule {
  const definition = NATIVE_DEFAULT_SHORTCUTS.find((item) => item.defaultKey === defaultKey)!;
  const base = newControllerShortcutRule(`native-${defaultKey}`, definition.actionId);
  const byKey: Record<string, { inputs: ControllerShortcutInput[]; trigger: ControllerTrigger; holdMs?: number; doubleWindowMs?: number; intervalMs?: number; params?: Record<string, string | number | boolean> }> = {
    enabled: { inputs: [controllerInput('lb'), controllerInput('rb')], trigger: 'hold', holdMs: DEFAULT_SUMMON_HOLD_MS },
    bDoubleMinimize: { inputs: [controllerInput('b')], trigger: 'double', doubleWindowMs: 500 },
    tdpShortcut: { inputs: [controllerInput('start'), controllerInput('dpadUp')], trigger: 'repeat', holdMs: 0, intervalMs: 150, params: { direction: 'up', amount: '1', linearAcceleration: true } },
    fpsShortcut: { inputs: [controllerInput('start'), controllerInput('dpadRight')], trigger: 'repeat', holdMs: 0, intervalMs: 150, params: { direction: 'right', amount: '5', linearAcceleration: true } },
    killGame: { inputs: [controllerInput('back'), controllerInput('b')], trigger: 'hold', holdMs: 500 },
    openKeyboard: { inputs: [controllerInput('back'), controllerInput('x')], trigger: 'hold', holdMs: 500 },
    returnDesktop: { inputs: [controllerInput('back'), controllerInput('a')], trigger: 'press', holdMs: 500 },
    mouseToggle: { inputs: [controllerInput('back'), controllerInput('y')], trigger: 'hold', holdMs: 500 },
  };
  const spec = byKey[defaultKey];
  return {
    ...base,
    id: `native-${defaultKey}`,
    origin: 'native-default',
    defaultKey,
    enabled,
    inputs: spec.inputs,
    trigger: spec.trigger,
    holdMs: spec.holdMs ?? base.holdMs,
    doubleWindowMs: spec.doubleWindowMs ?? base.doubleWindowMs,
    intervalMs: spec.intervalMs ?? base.intervalMs,
    params: spec.params ?? defaultParameters(definition.actionId),
  };
}

export function newControllerShortcutRule(seed = `${Date.now()}`, actionId = 'window.summon'): ControllerShortcutRule {
  const keyboardAction = actionId.startsWith('keyboard.');
  return {
    id: `rule-${seed}`,
    origin: 'custom',
    enabled: true,
    actionId,
    inputs: [controllerInput('lb'), controllerInput('rb')],
    trigger: 'press',
    holdMs: keyboardAction ? 500 : 2000,
    doubleWindowMs: 500,
    intervalMs: 150,
    params: defaultParameters(actionId),
  };
}
export function normalizeControllerShortcutRule(value: unknown, index: number): ControllerShortcutRule | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Partial<ControllerShortcutRule>;
  // Preserve damaged records as opaque data instead of inventing a summon action.
  if (typeof raw.actionId !== 'string' || !raw.actionId) return null;
  const actionId = raw.actionId;
  const inputs = Array.isArray(raw.inputs)
    ? raw.inputs.map(normalizeInput).filter((item): item is ControllerShortcutInput => item !== null).filter((item, position, all) => all.findIndex((candidate) => inputKey(candidate) === inputKey(item)) === position).slice(0, CONTROLLER_SHORTCUT_MAX_INPUTS)
    : [];
  const trigger = triggerSet.has(raw.trigger as ControllerTrigger) ? raw.trigger as ControllerTrigger : 'press';
  const { defaultKey: _storedDefaultKey, ...preserved } = raw;
  const params = { ...defaultParameters(actionId),
    ...(raw.params && typeof raw.params === 'object' ? raw.params as Record<string, string | number | boolean> : {}),
  };
  if (actionId === 'input.virtualGamepadToggle') {
    const persona = migrateControllerPersona(params.preset);
    if (persona !== 'disabled') params.preset = persona;
  }
  const holdMs = finite(raw.holdMs, 500, trigger === 'repeat' ? 0 : 100, 10000);
  const oldDefaultSummon = raw.origin === 'native-default' && raw.defaultKey === 'enabled' &&
    actionId === 'window.summon' && trigger === 'hold' && holdMs === 500 && params.explicitSummonHold !== true &&
    raw.inputs?.length === 2 && inputs.length === 2 &&
    inputs.every(input => input.source === 'controller' && (input.code === 'lb' || input.code === 'rb'));
  return {
    ...preserved,
    id: typeof raw.id === 'string' && raw.id ? raw.id : `rule-import-${index}`,
    origin: raw.origin === 'native-default' ? 'native-default' : 'custom',
    // Optional JSON fields must be absent, not undefined: durable input hashes are strict.
    ...(typeof raw.defaultKey === 'string' && raw.defaultKey ? { defaultKey: raw.defaultKey } : {}),
    enabled: raw.enabled !== false,
    actionId,
    inputs,
    trigger,
    holdMs: oldDefaultSummon ? DEFAULT_SUMMON_HOLD_MS : holdMs,
    doubleWindowMs: finite(raw.doubleWindowMs, 500, 200, 2000),
    intervalMs: finite(raw.intervalMs, 150, 40, 2000),
    params,
  };
}
export function readControllerShortcutRules(value: unknown): ControllerShortcutRule[] {
  const raw = value && typeof value === 'object' ? value as { shortcutRules?: unknown } : {};
  const list = Array.isArray(raw.shortcutRules) ? raw.shortcutRules : [];
  return list.map((item, index) => normalizeControllerShortcutRule(item, index)).filter((item): item is ControllerShortcutRule => item !== null);
}

/**
 * Merge the persisted rules with the hidden default template.
 * Start → F7 retired on 2026-10-19: never seed it; tagged old defaults are
 * excluded by the current template list. User-created F7 rules remain custom.
 * 2026-09-28 用户裁决（默认模板化）：
 *   · 空配置 → 用默认模板自动生成全部默认项（首次运行自动配置）；
 *   · 已有配置 → 已保存的默认项原样保留（enabled 以原生开关为准），
 *     仅在“原生开关仍为开”时补种缺失的默认项（覆盖版本升级新增默认项）；
 *     用户删除并停用过的默认项**不再自动复活**——配置即唯一真相。
 *   · 自定义规则一律保留（不再因与默认项重名/同组合而被删除）。
 * 输出顺序固定为“默认在前，自定义在后”。
 */
export function reconcileControllerShortcutRules(
  rules: readonly ControllerShortcutRule[],
  nativeEnabled: Partial<Record<(typeof NATIVE_DEFAULT_SHORTCUTS)[number]['defaultKey'], boolean>>,
): { rules: ControllerShortcutRule[]; seeded: number } {
  const persistedDefaults = new Map(
    rules.filter((rule) => rule.origin === 'native-default' && rule.defaultKey)
      .map((rule) => [rule.defaultKey!, rule] as const),
  );
  const native: ControllerShortcutRule[] = [];
  let seeded = 0;
  for (const definition of NATIVE_DEFAULT_SHORTCUTS) {
    const persisted = persistedDefaults.get(definition.defaultKey);
    const enabled = nativeEnabled[definition.defaultKey] !== false;
    if (persisted) {
      // GamepadSettings 是原生开关的权威来源；已保存的默认项保留可编辑参数，
      // 但绝不让过期行复活一条被原生关闭的快捷。
      native.push({ ...persisted, enabled });
      continue;
    }
    if (rules.length > 0 && !enabled) continue;
    native.push(nativeDefaultRule(definition.defaultKey, enabled));
    seeded += 1;
  }
  // 自定义规则不再做占用去重（2026-09-28 用户裁决：可以改一切，不再做限制）。
  const kept: ControllerShortcutRule[] = rules
    .filter((rule) => rule.origin !== 'native-default')
    .map((rule) => ({ ...rule, origin: 'custom' as const }));
  return { rules: [...native, ...kept], seeded };
}
export type ControllerShortcutDraftMerge =
  | { ok: true; rules: ControllerShortcutRule[] }
  | { ok: false; conflicts: string[] };

/** Editor has add/delete/field controls, not a reorder control. Keep the latest
 * saved order and append new local rules. Never overwrite a differently edited
 * same-id rule; the unapplied draft remains owned by the editor on conflict. */
export function mergeControllerShortcutDraft(
  baseline: readonly ControllerShortcutRule[],
  draft: readonly ControllerShortcutRule[],
  latest: readonly ControllerShortcutRule[],
  explicitFields?: ControllerShortcutFieldEdits,
): ControllerShortcutDraftMerge {
  const stable = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.entries(value)
      .filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(',')}}`;
    return JSON.stringify(value) ?? 'undefined';
  };
  const maps = [baseline, draft, latest].map((list) => new Map(list.map((rule) => [rule.id, rule])));
  const conflicts = new Set<string>();
  [baseline, draft, latest].forEach((list, index) => {
    if (list.length !== maps[index].size) {
      const seen = new Set<string>();
      for (const rule of list) { if (seen.has(rule.id)) conflicts.add(rule.id); seen.add(rule.id); }
    }
  });
  const merged = new Map<string, ControllerShortcutRule>();
  const ids = new Set([...maps[0].keys(), ...maps[1].keys(), ...maps[2].keys()]);
  for (const id of ids) {
    const base = maps[0].get(id), local = maps[1].get(id), remote = maps[2].get(id);
    const baseText = stable(base), localText = stable(local), remoteText = stable(remote);
    let chosen: ControllerShortcutRule | undefined;
    if (localText === baseText) {
      // Re-recording a normalized legacy chord is still an explicit edit. A
      // concurrent replacement/deletion of that field must retain the draft.
      if (local && [...(explicitFields?.get(id) || [])].some(key => stable(local[key]) !== stable(remote?.[key]))) {
        conflicts.add(id); continue;
      }
      chosen = remote;
    }
    else if (remoteText === baseText || remoteText === localText) chosen = local;
    else { conflicts.add(id); continue; }
    if (chosen) merged.set(id, JSON.parse(JSON.stringify(chosen)) as ControllerShortcutRule);
  }
  if (conflicts.size) return { ok: false, conflicts: [...conflicts] };
  const ordered: ControllerShortcutRule[] = [];
  for (const rule of [...latest, ...draft]) {
    const chosen = merged.get(rule.id);
    if (chosen) { ordered.push(chosen); merged.delete(rule.id); }
  }
  return { ok: true, rules: ordered };
}

export function defaultParameters(actionId: string): Record<string, string | number | boolean> {
  const action = actionById(actionId);
  return Object.fromEntries((action?.parameters || []).map((parameter) => [parameter.id, parameter.default]));
}
export const standaloneLeftHint = '鼠标左键不能单独用作全局快捷键，请搭配其他按键。';
export function isStandaloneLeft(inputs: readonly ControllerShortcutInput[]): boolean {
  return inputs.length === 1 && inputs[0].source === 'mouse' && inputs[0].code === 'MouseLeft';
}
// Project the native safety gate into editable drafts, not the raw storage/CAS baseline.
// Keep the action and inputs for repair; opening a page must never save a migration.
export function protectMouseShortcuts(rules: readonly ControllerShortcutRule[]): ControllerShortcutRule[] {
  return rules.map(rule => rule.enabled && isControllerShortcutActionVisible(rule.actionId) && isStandaloneLeft(rule.inputs)
    ? { ...rule, enabled: false } : rule);
}
export function validateControllerShortcutRules(rules: ControllerShortcutRule[], oemKeys?: OemKeysSnapshot): string[] {
  const problems: string[] = [];
  const seenIds = new Set<string>();
  const oemKnown = oemKeys && oemKeys.supported
    ? new Set(oemKeys.keys.map((key) => key.keyId))
    : null; // 无机型库上下文时不校验存在性（保持可编辑），运行时 fail-closed
  const oemUnavailable = new Set(oemKeys?.keys.filter((key) => key.captureImplemented === false).map((key) => key.keyId));
  const oemClickOnly = new Set(oemKeys?.supported
    ? oemKeys.keys.filter((key) => key.triggerCapability === 'click-only').map((key) => key.keyId)
    : []);
  let embeddedGuideBound = false;
  const rogSources = new Map<string, string>();
  const rogBoard = oemKeys?.supported && oemKnown?.has('rog-xbox-guide');
  for (const rule of rules) {
    if (seenIds.has(rule.id)) problems.push('动作编号重复，请重新新建动作。');
    seenIds.add(rule.id);
    // Disabled records can be retained for another device or repaired later.
    // They must not prevent disabling/removing an unavailable input.
    if (!rule.enabled) continue;
    if (isStandaloneLeft(rule.inputs)) problems.push(standaloneLeftHint);
    if (!triggerSet.has(rule.trigger)) problems.push('请选择有效的触发方式。');
    if (rogBoard) {
      for (const input of rule.inputs) {
        if (input.source !== 'oem' || (input.code !== 'cc' && input.code !== 'lib')) continue;
        const expected = input.code === 'cc' ? 'F19' : 'F20';
        const src = rule.params.rogSourceKey;
        const selected = rule.inputs.length === 1 && (src === expected || src === 'VolumeDown' || src === 'SharedVolumeDown') ? src : 'hid';
        if (selected === 'SharedVolumeDown' && [...rogSources].some(([id, source]) => id !== input.code && source === selected))
          problems.push('控制中心和媒体库共用音量减时，请只选一颗键保存共用动作。');
        if (rogSources.has(input.code) && rogSources.get(input.code) !== selected)
          problems.push('同一个 ROG 专用键的所有动作需要使用相同的输入来源。');
        rogSources.set(input.code, selected);
        if (selected === expected && rules.some(other => other.enabled && other.inputs.some(key =>
          key.source === 'keyboard' && key.code.toUpperCase() === selected)))
          problems.push('请先移除重复使用 ' + selected + ' 的键盘快捷方式。');
      }
    }
    const validTime = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;
    if ((rule.trigger === 'hold' || rule.trigger === 'repeat') && !validTime(rule.holdMs, rule.trigger === 'repeat' ? 0 : 100, 10000)) problems.push('请重新选择有效的长按时间。');
    if (rule.trigger === 'double' && !validTime(rule.doubleWindowMs, 200, 2000)) problems.push('请重新选择 200 至 2000 ms 的双击窗口。');
    if (rule.trigger === 'repeat' && !validTime(rule.intervalMs, 40, 2000)) problems.push('请重新选择 40 至 2000 ms 的连发间隔。');
    if (['os.gameRecord','os.gameScreenshot'].includes(rule.actionId) && rule.trigger === 'repeat') problems.push('录制和截图不支持连发。');
    if (rule.actionId === 'input.gyroPower' && rule.trigger === 'repeat') problems.push('陀螺仪开关不支持连发。');
    if (rule.actionId.startsWith('keyboard.') && Object.prototype.hasOwnProperty.call(rule.params, 'keySequence') && !parseKeyboardSequence(rule.params.keySequence)) problems.push('键盘组合或顺序无效，请检查按键、时长和等待步骤。');
    if (rule.actionId.startsWith('keyboard.') && parseKeyboardSequence(rule.params.keySequence)?.mode === 'toggle' && rule.trigger === 'repeat') problems.push('循环输出请使用按下、长按、松开或双击触发，避免连发反复开关。');
    const action = actionMap.get(rule.actionId);
    if (!action) problems.push('请选择一个有效的输出动作。');
    else {
      for (const parameter of action.parameters || []) {
        const inputToggle = action.id === 'input.gyroToggle' || action.id === 'input.virtualGamepadToggle' || action.id === 'input.frontendButton';
        const value = rule.params[parameter.id] ?? parameter.default;
        if (parameter.type === 'boolean') {
          if (typeof value !== 'boolean') problems.push('请重新设置有效的动作开关。');
          continue;
        }
        // Quick apps use the current device's dynamic choices; validate the
        // saved path below rather than the empty static option list.
        if (parameter.type !== 'select' || (action.id === 'app.launchQuickApp' && parameter.id === 'appPath')) continue;
        if (typeof value !== 'string' || !parameter.options?.some((option) => option.value === value)) {
          problems.push(inputToggle ? '请重新选择有效的输出预设。' : parameter.presentation === 'key-grid' ? '请重新选择有效的输出按键。' : '请重新选择有效的动作参数。');
        }
      }
    }
    // Default rows are editable too: an enabled action always needs its
    // actual recorded input, never an implicit fallback outside the rule list.
    if (rule.inputs.length < CONTROLLER_SHORTCUT_MIN_INPUTS || rule.inputs.length > CONTROLLER_SHORTCUT_MAX_INPUTS) problems.push('请录制 1 至 4 个输入按键。');
    if (action?.id === 'app.launchQuickApp' && (typeof rule.params.appPath !== 'string' || !rule.params.appPath || rule.params.appPath.length > 2048 || /[\u0000-\u001f]/.test(rule.params.appPath))) problems.push('请选择要启动的快捷应用。');
    if (new Set(rule.inputs.map(inputKey)).size !== rule.inputs.length) problems.push('输入中有重复按键，请重新录制。');
    // Mixed physical controller/OEM/keyboard/mouse chords are intentional.
    // Persist real source/code pairs; only the preview classifies F13–F24 as handheld.
    for (const input of rule.inputs) {
      if (input.source !== 'oem') continue;
      if (isEmbeddedGuide(input)) {
        const name = input.code === GPD_MENU_INPUT_CODE ? 'GPD Menu' : 'Xbox Guide';
        if (rule.inputs.length !== 1 || rule.trigger !== 'press') problems.push(name + ' 仅支持单键短按。');
        if (embeddedGuideBound) problems.push(name + ' 只能有一个已启用的动作。');
        embeddedGuideBound = true;
      }
      if (oemUnavailable.has(input.code)) {
        problems.push('此专用按键的输入暂不可用，请更换输入。');
      } else if (oemKnown && !oemKnown.has(input.code)) {
        problems.push('未识别此专用按键，请在当前设备上重新录制。');
      } else if (oemClickOnly.has(input.code) && rule.trigger !== 'press' && rule.trigger !== 'double') {
        problems.push('此专用按键仅提供点击信号，请选择按下或双击触发。');
      }
    }
  }
  // 只保留结构性校验（组合数量、重复按键、录制源混用、未知动作/键位）；
  // 动作不独占、组合可重复由用户自行负责（同一组按键可绑定多个动作）。
  return [...new Set(problems)];
}
export function highlightedGamepadButtons(rule: ControllerShortcutRule | null): number[] {
  if (!rule) return [];
  return rule.inputs.filter((input) => input.source === 'controller').map((input) => CONTROLLER_BUTTONS.find((item) => item.value === input.code)?.gamepadIndex).filter((value): value is number => value !== undefined);
}
