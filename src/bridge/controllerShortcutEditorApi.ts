import { invoke, isNativeRuntime } from './ipc';
import { captureSharedPowerPublicationPermit } from './powerLifecycleState';
import { DEFAULT_GAMEPAD_SETTINGS, NATIVE_DEFAULT_SHORTCUTS, type GamepadSettings } from './controllerDefaultTable';
import { OEM_EMPTY_SNAPSHOT, normalizeOemKeysSnapshot, readControllerShortcutRules, type OemKeysSnapshot } from './controllerShortcutRules';

export async function syncSummonShortcutRules(container: { shortcutRules?: unknown },
  permit = captureSharedPowerPublicationPermit()): Promise<GamepadSettings> {
  if (!Array.isArray(container.shortcutRules)) throw new Error('已保存的快捷规则未能读取');
  const retired = () => new Error('电源状态已变化，请重新同步快捷开关');
  const current = () => permit ? permit.current() : isNativeRuntime !== true;
  if (!current()) throw retired();
  const reply = await invoke<{ ok: boolean; reason?: string; settings?: Partial<GamepadSettings> }>(
    'summon.syncShortcutRules', { expectedRules: container.shortcutRules, ...permit?.wire });
  if (!current() || reply?.reason === 'power-transition') throw retired();
  if (reply?.ok !== true) throw new Error(reply?.reason === 'rule-conflict' ? '快捷规则已变更，请重试' : '原生快捷开关未能同步');
  const settings = reply.settings;
  const effective = readControllerShortcutRules(container);
  if (!settings || !NATIVE_DEFAULT_SHORTCUTS.every(({ defaultKey }) =>
    settings[defaultKey] === effective.some(rule => rule.origin === 'native-default' && rule.defaultKey === defaultKey && rule.enabled))) {
    throw new Error('快捷开关回执不匹配');
  }
  return { ...DEFAULT_GAMEPAD_SETTINGS, ...settings };
}

// ── 掌机专用键机型库（背部/专用按键清单）──
// native oem.keys.get 由机器身份单源（familyId）+ 机型库提供；未实现/无适配时
// fail-closed 返回空清单（supported=false），编辑器显示"不支持"，不伪造数据。
export async function oemKeysGet(): Promise<OemKeysSnapshot> {
  try {
    const r = await invoke<OemKeysSnapshot>('oem.keys.get', {});
    return normalizeOemKeysSnapshot(r);
  } catch {
    return OEM_EMPTY_SNAPSHOT;
  }
}
