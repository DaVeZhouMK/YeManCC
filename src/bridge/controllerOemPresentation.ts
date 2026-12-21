import { formatControllerShortcutInput, type ControllerShortcutInput, type OemKeysSnapshot, type OemSpecialKey } from './controllerShortcutRules';

/** Steam Deck output names/slots; physical key IDs remain the recording contract. */
const STEAM_DECK_REAR_NAMES = ['L4', 'R4', 'L5', 'R5'] as const;

const ROG_FRONT = new Map([
  ['cc', { label: '控制中心按键', icon: 'command-center' }],
  ['lib', { label: '媒体库按键', icon: 'library' }],
  ['rog-xbox-guide', { label: 'Xbox 按键', icon: 'xbox' }],
] as const);
const GPD_FRONT = new Map([
  ['gamepad', { label: '手柄键鼠切换', icon: 'gamepad-mouse' }],
  ['keyboard', { label: '屏幕键盘', icon: 'keyboard' }],
  ['home', { label: '返回桌面', icon: 'home' }],
  ['gpd-menu', { label: 'Menu', icon: 'menu' }],
] as const);
export type OemFrontIcon = 'command-center' | 'library' | 'xbox' | 'gamepad-mouse' | 'keyboard' | 'home' | 'menu' | 'turbo';
type FrontKey = { label: string; icon?: OemFrontIcon };
const HOME: FrontKey = { label: 'Home', icon: 'home' };
const KEYBOARD: FrontKey = { label: '键盘', icon: 'keyboard' };
const TURBO: FrontKey = { label: 'Turbo', icon: 'turbo' };
const THREE_KEYS = new Map<string, FrontKey>([['home', HOME], ['keyboard', KEYBOARD], ['turbo', TURBO]]);
const AYA_CEC = new Map<string, FrontKey>([
  ['ckbig', { label: '大键' }], ['cksmall', { label: '小键' }],
  ['cktl', { label: '左顶键' }], ['cktr', { label: '右顶键' }],
]);
const CLASSIC_ALLY = new Map<string, FrontKey>([['cc', { label: '控制中心' }], ['lib', { label: '媒体库' }]]);
// Presentation order only. Never add a key missing from the native catalog.
const MODEL_FRONTS = new Map<string, ReadonlyMap<string, FrontKey>>([
  ['HandheldCompanion.Devices.OneXPlayerApex', new Map<string, FrontKey>([
    ['orange', { label: '橙键' }], ['keyboard', KEYBOARD], ['turbo', TURBO],
  ])],
  ['HandheldCompanion.Devices.OneXPlayer3', new Map<string, FrontKey>([
    ['home', HOME], ['gkey', { label: 'G-Key' }], ['keyboard', KEYBOARD], ['turbo', TURBO],
  ])],
  ['HandheldCompanion.Devices.OneXPlayerX2MiniPro', THREE_KEYS],
  ['HandheldCompanion.Devices.AOKZOEA1X', THREE_KEYS],
  ['HandheldCompanion.Devices.AYANEOAIRPro', AYA_CEC],
  ['HandheldCompanion.Devices.AYANEO2S', AYA_CEC],
]);

interface OemDisplayCatalog extends OemKeysSnapshot {
  keys: (OemSpecialKey & { icon?: OemFrontIcon })[];
}

function xboxAlly(catalog: OemKeysSnapshot): boolean {
  return catalog.supported && (catalog.familyId === 'asus-rog-ally' || catalog.familyId === 'asus-rog-ally-x') &&
    catalog.keys.some(key => key.keyId === 'rog-xbox-guide' && key.backIndex === null);
}

function classicAlly(catalog: OemKeysSnapshot): boolean {
  return ((catalog.familyId === 'asus-rog-ally' && catalog.deviceClass === 'HandheldCompanion.Devices.ROGAlly') ||
    (catalog.familyId === 'asus-rog-ally-x' && catalog.deviceClass === 'HandheldCompanion.Devices.ROGAllyX')) &&
    ['cc', 'lib'].every(id => catalog.keys.some(k => k.backIndex === null && k.keyId === id));
}

export function controllerOemDisplayName(code: string, displayed: OemKeysSnapshot): string {
  // Preserve the identity of old AC bindings. The action can be reassigned in Armoury Crate.
  if (code === 'ac' && (xboxAlly(displayed) || classicAlly(displayed))) return 'Armoury Crate SE（旧动作）';
  return displayed.keys.find(key => key.keyId === code)?.label || code;
}

export function controllerOemDisplayCatalog(persona: string | undefined, catalog: OemKeysSnapshot): OemDisplayCatalog {
  if (!catalog.supported) return catalog;
  const xbox = xboxAlly(catalog);
  const rog = xbox || classicAlly(catalog);
  const model = MODEL_FRONTS.get(catalog.deviceClass ?? '');
  const front: ReadonlyMap<string, FrontKey> | undefined =
    xbox ? ROG_FRONT : rog ? CLASSIC_ALLY : catalog.familyId === 'gpd' ? GPD_FRONT : model;
  if (persona !== 'steamdeck' && !front) return catalog;
  const next2 = catalog.deviceClass === 'HandheldCompanion.Devices.AYANEONEXT2';
  const legionFour = catalog.keys.some(key => key.keyId === 'legionm3' && key.backIndex != null);
  // AC remains a legacy action in the raw recording and validation catalog.
  const keys = catalog.keys.filter(key => !(rog && key.backIndex === null && key.keyId === 'ac'));
  if (model) {
    const order = [...model.keys()];
    const rank = (key: OemSpecialKey) => {
      const index = key.backIndex === null ? order.indexOf(key.keyId) : -1;
      return index < 0 ? order.length : index;
    };
    keys.sort((a, b) => rank(a) - rank(b));
  }
  return {
    ...catalog,
    keys: keys.map(key => {
      if (key.backIndex === null) {
        const face = front?.get(key.keyId);
        return face ? { ...key, ...face } : key;
      }
      // Some models reuse m1 for a front auxiliary key. Only rear keys participate.
      if (persona !== 'steamdeck' || !Number.isInteger(key.backIndex) || key.backIndex < 1 || key.backIndex > 4) return key;
      // Deck reports put the primary pair on L5/R5. Use stable IDs for the
      // second pair so formatting an already displayed catalog is idempotent.
      const secondary = (next2 && (key.keyId === 'l4' || key.keyId === 'r4')) ||
        (legionFour && (key.keyId === 'legiony2' || key.keyId === 'legiony3'));
      const side = (key.backIndex - 1) % 2;
      const backIndex = (secondary ? 1 : 3) + side;
      return { ...key, backIndex, label: STEAM_DECK_REAR_NAMES[backIndex - 1] };
    }),
  };
}

/** Describe a raw key's possible profile contribution without changing its saved identity. */
export function controllerShortcutInputLabel(input: ControllerShortcutInput, catalog: OemKeysSnapshot): string {
  const raw = formatControllerShortcutInput(input);
  if (input.source !== 'keyboard' || !catalog.supported) return raw;
  const candidates = catalog.keys.filter(key => key.captureImplemented !== false && key.keyboardContributions?.some(rule =>
    rule.earlierGroupRules.length === 0 && rule.keyGroups.length === 1 && rule.mouseCodes.length === 0 && rule.keyGroups[0].includes(input.code)));
  const gated = candidates.length === 1 && candidates[0].keyboardContributions?.some(rule => rule.keyGroups.length === 1 && rule.keyGroups[0].includes(input.code) && rule.requiresBoundInterface);
  return candidates.length === 1 ? `${raw}（${candidates[0].label} ${gated ? '条件映射' : '映射'}）` : raw;
}

export function controllerShortcutInputDefinition(input: ControllerShortcutInput, catalog: OemKeysSnapshot): string {
  if (input.source !== 'oem') {
    const gated = input.source === 'keyboard' && catalog.supported && catalog.keys.some(key => key.captureImplemented !== false && key.keyboardContributions?.some(rule =>
      rule.keyGroups.length === 1 && rule.mouseCodes.length === 0 && rule.keyGroups[0].includes(input.code) && rule.requiresBoundInterface));
    return `${input.source === 'keyboard' ? '键盘' : input.source === 'mouse' ? '鼠标' : '手柄'}输入：${input.code}。保存时保留此来源和键码。${gated ? '专用键映射仅为条件候选，需当前背键接口及发布／接口代次有效。' : ''}`;
  }
  const key = catalog.keys.find(key => key.keyId === input.code);
  if (!key) return `专用输入：${input.code}。当前机型清单未提供定义。`;
  const trigger = key.triggerCapability === 'click-only' ? '一次点击事件，仅支持按下／双击。' : '支持的触发方式按当前能力定义；持续按住仍取决于设备实际信号。';
  const expressions = key.keyboardContributions?.map(rule => {
    const groups = rule.keyGroups.map(group => [...new Set(group.map(code => formatControllerShortcutInput({ source: 'keyboard', code })))].join('／'));
    const chord = [...groups, ...rule.mouseCodes.map(code => formatControllerShortcutInput({ source: 'mouse', code }))].join(' + ');
    return `${chord}${rule.requiresBoundInterface ? '（需当前背键接口及代次有效）' : ''}${rule.earlierGroupRules.length ? '（同组更早规则匹配时不成立）' : ''}`;
  }).join(' 或 ');
  const contributionKind = key.keyboardContributions?.some(rule => rule.mouseCodes.length) ? key.keyboardContributions.some(rule => rule.keyGroups.length) ? '键盘／鼠标' : '鼠标' : '键盘';
  return `专用输入：${key.keyId}。${trigger}${expressions ? `${contributionKind}贡献：${expressions}。允许附带键，左右修饰键合并识别；保存的专用规则仍核对完整专用状态。` : ''}不自动合并键盘与专用输入。`;
}

export function formatControllerShortcutDisplayInputs(
  inputs: readonly ControllerShortcutInput[], persona: string | undefined, catalog: OemKeysSnapshot,
): string {
  const displayed = controllerOemDisplayCatalog(persona, catalog);
  return inputs.map(input => input.source === 'oem'
    ? controllerOemDisplayName(input.code, displayed)
    : controllerShortcutInputLabel(input, catalog)).join(' + ');
}

/** Hardware preview only. Gesture IDs remain in the full recording/action catalog. */
export function controllerOemPhysicalKeys(catalog: OemDisplayCatalog) {
  return catalog.keys.filter(key => !key.physicalKeyIds?.length ||
    (key.physicalKeyIds.length === 1 && key.physicalKeyIds[0] === key.keyId));
}

export function controllerOemPhysicalPressedKeys(pressed: readonly string[], catalog: OemKeysSnapshot): string[] {
  const byId = new Map(catalog.keys.map(key => [key.keyId, key]));
  return [...new Set(pressed.flatMap(id => {
    const key = byId.get(id);
    return key?.physicalKeyIds?.length ? key.physicalKeyIds : [id];
  }))];
}
