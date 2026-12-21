import { normalizeOemKeysSnapshot, type OemKeysSnapshot, type OemSpecialKey } from './controllerShortcutRules';
import { controllerOemDisplayCatalog } from './controllerOemPresentation';
import { isUiPowerReady, sharedPowerWriteScope, type SharedPowerLifecycleSnapshot } from './powerLifecycleState';

/** Scoped receipts carry the range their producers captured before UI delivery. */
export function oemObservationCurrent(raw: unknown, power: SharedPowerLifecycleSnapshot | null): boolean {
  if (!power || !isUiPowerReady(power) || power.publicationAdmissionReused) return false;
  const receipt = raw as { familyId?: unknown; route?: unknown; inputReceiptPowerScope?: unknown;
    inputReceiptPowerPublicationRevision?: unknown } | null;
  const rog = receipt?.familyId === 'asus-rog-ally' || receipt?.familyId === 'asus-rog-ally-x';
  if (!rog && receipt?.familyId !== 'msi-claw' && receipt?.route !== 'keyboard-chord' &&
      receipt?.route !== 'gpd-hid' && receipt?.route !== 'onex-hid' &&
      receipt?.route !== 'onex-x2-rear' && receipt?.route !== 'onex-x2-home-click') return true;
  const scope = sharedPowerWriteScope(power);
  const wire = receipt.inputReceiptPowerScope;
  const revision = receipt.inputReceiptPowerPublicationRevision;
  // Older Native builds supply only the scope. A stamped receipt must match
  // the publication it originally observed, including after a local denial.
  return Array.isArray(wire) && wire.length === 3 && scope !== null && scope.every((n, i) => n === wire[i]) &&
    ((!rog && revision === undefined) || (typeof revision === 'number' && Number.isSafeInteger(revision) &&
      revision >= 0 && revision === power.publicationRevision));
}

export interface OemInputUsage extends OemKeysSnapshot {
  deviceClass: string;
  runtime: {
    keyboardActive: boolean; rawKeyboardActive: boolean;
    msiWmiState: number; msiWmiCurrent: boolean;
    deckButtons?: { current: boolean; pressed: string[] };
    nativeRearAutomaticMapping: 'held' | 'experimental' | 'not-applicable' | 'unknown';
  };
  officialFrontend: { requested: boolean; applied: boolean; pending: boolean; failed: boolean };
}
/** Presentation only: catalog registration and collector state never prove a key
 * press, action, OEM suppression, or game consumption. Unknown receipts stay unknown. */
export function normalizeOemInputUsage(raw: unknown): OemInputUsage | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (value.schemaVersion !== 1 || typeof value.deviceClass !== 'string') return null;
  const r = value.runtime && typeof value.runtime === 'object' ? value.runtime as Record<string, unknown> : {};
  const f = value.officialFrontend && typeof value.officialFrontend === 'object' ? value.officialFrontend as Record<string, unknown> : {};
  const deck = r.nativeButtons as {source?: unknown; current?: unknown; buttons?: unknown} | undefined;
  const rows = Array.isArray(deck?.buttons) ? deck.buttons : [];
  const names = ['Steam', 'QAM', 'L4', 'R4', 'L5', 'R5'];
  const deckButtons = value.familyId === 'valve-steam-deck' && value.deviceClass === 'HandheldCompanion.Devices.SteamDeck' &&
    deck?.source === 'neptune-hid' && typeof deck.current === 'boolean' && rows.length === names.length &&
    names.every(name => rows.some(row => row?.name === name && row.captureImplemented === true && typeof row.pressedThisSession === 'boolean'))
    ? { current: deck.current, pressed: rows.filter(row => row.pressedThisSession).map(row => row.name) } : undefined;
  const requested = f.shortcutOwnerActive === true || f.effective === true;
  return {
    ...normalizeOemKeysSnapshot(value), deviceClass: value.deviceClass,
    runtime: {
      ...(deckButtons ? {deckButtons} : {}),
      keyboardActive: r.keyboardActive === true, rawKeyboardActive: r.rawKeyboardActive === true,
      msiWmiState: Number.isInteger(r.msiWmiState) ? Number(r.msiWmiState) : 0,
      msiWmiCurrent: r.msiWmiCurrent === true,
      nativeRearAutomaticMapping: r.nativeRearAutomaticMapping === 'held' || r.nativeRearAutomaticMapping === 'experimental' || r.nativeRearAutomaticMapping === 'not-applicable' ? r.nativeRearAutomaticMapping : 'unknown',
    },
    officialFrontend: { requested, applied: requested && f.applied === true,
      pending: requested && f.pending === true,
      failed: requested && f.pending === false && f.lastOutcomeKnown === true && f.lastOutcomeOk === false },
  };
}
/** A shared signal is kept separately from both physical buttons. */
export function rogSharedVolumeObserved(raw: unknown, usage?: OemKeysSnapshot | null): boolean {
  if (!usage?.supported || !raw || typeof raw !== 'object') return false;
  const v = raw as Record<string, unknown>;
  return v.schemaVersion === 1 && v.route === 'rog-shared-volume' && Array.isArray(v.observedKeys) &&
    v.observedKeys.length === 0 && v.familyId === usage.familyId && v.deviceClass === usage.deviceClass &&
    ((usage.familyId === 'asus-rog-ally-x' && usage.deviceClass === 'HandheldCompanion.Devices.XboxROGAllyX') ||
     (usage.familyId === 'asus-rog-ally' && usage.deviceClass === 'HandheldCompanion.Devices.XboxROGAlly')) &&
    ['cc', 'lib', 'rog-xbox-guide'].every(id => usage.keys.some(k => k.keyId === id && k.captureImplemented !== false));
}
/** OEM edge receipt: model-interpreted input, never a physical-origin or held-state claim. */
export function oneXOemObservationKeys(raw: unknown, usage?: OemKeysSnapshot | null): string[] {
  if (!usage?.deviceClass || !usage.supported || !raw || typeof raw !== 'object') return [];
  const msi = usage.familyId === 'msi-claw';
  const rog = (usage.familyId === 'asus-rog-ally-x' && usage.deviceClass === 'HandheldCompanion.Devices.XboxROGAllyX') ||
    (usage.familyId === 'asus-rog-ally' && usage.deviceClass === 'HandheldCompanion.Devices.XboxROGAlly');
  if (!rog && !msi && usage.familyId !== 'onexplayer' && usage.familyId !== 'ayanero' && usage.familyId !== 'aokzoe' && usage.familyId !== 'gpd') return [];
  const value = raw as Record<string, unknown>;
  if (value.schemaVersion !== 1 || value.familyId !== usage.familyId || value.deviceClass !== usage.deviceClass || !Array.isArray(value.observedKeys)) return [];
  if (rog) {
    const [key] = value.observedKeys;
    if (value.observedKeys.length !== 1 || !usage.keys.some(k => k.keyId === 'rog-xbox-guide')) return [];
    if (value.route === 'rog-embedded-guide' ? key !== 'rog-xbox-guide' :
        (value.route !== 'rog-hid-click' && value.route !== 'rog-keyboard' && value.route !== 'rog-consumer') || (key !== 'cc' && key !== 'lib')) return [];
  }
  if (msi && value.route !== 'msi-dinput') return [];
  const known = new Set(usage.keys.filter(key => key.captureImplemented !== false && (!msi || key.keyId === 'm1' || key.keyId === 'm2')).map(key => key.keyId));
  return [...new Set(value.observedKeys.filter((key): key is string => typeof key === 'string' && known.has(key)))];
}
export interface ControllerFeatureStatus {
  id: 'back' | 'dedicated' | 'gyro'; name: string; value: string; hint: string;
  tone: 'on' | 'off' | 'warning' | 'pending'; detail: string;
  /** Distinct physical keys observed / registered. Omitted for unknown catalogs and gyro. */
  keyCount?: string;
}
export interface ControllerFeatureContext {
  usage?: OemInputUsage | null;
  virtualEnabled: boolean; persona: string; gyroEnabled: boolean; gyroSupported: boolean;
  physicalGyroSupported?: boolean | null;
  deckMotionCurrent?: boolean | null;
  observedKeys?: readonly string[];
}
function frontendDetail(usage: OemInputUsage): string {
  const f = usage.officialFrontend;
  if (f.failed) return '官方软件隔离未完成，可能保留默认动作或覆盖映射；当前回执不能确认它已阻断输入。';
  if (f.pending) return '官方软件隔离状态待确认；不能据此认定按键被阻断。';
  if (f.applied) return '已有官方软件隔离操作回执；仍需确认原厂默认动作是否被屏蔽。';
  return '官方软件的映射和自动切换可能影响输入，目前没有确认它正在阻断；原厂默认动作是否被屏蔽需单独确认。';
}
function keysStatus(id: 'back' | 'dedicated', context: ControllerFeatureContext): ControllerFeatureStatus {
  const name = id === 'back' ? '背部按键' : '专用按键';
  const base = { id, name, tone: 'pending' as const, value: '待确认', hint: '尚未取得机型信息', detail: '尚未取得能力总库和当前采集路线回执；这不等于硬件没有此功能。' };
  const usage = context.usage;
  const deck = usage?.runtime.deckButtons;
  if (deck) {
    const names = id === 'back' ? ['L4', 'R4', 'L5', 'R5'] : ['Steam', 'QAM'];
    const pressed = names.filter(key => deck.pressed.includes(key));
    const keyCount = pressed.length + '/' + names.length;
    return { ...base, keyCount, tone: deck.current && pressed.length ? 'on' : 'pending',
      value: !deck.current ? '等待输入' : pressed.length ? '已收到 ' + keyCount : '待按键确认',
      hint: deck.current ? 'Neptune 原生采集已接入' : '查询时没有新鲜报告',
      detail: '原生按键：' + names.join('、') + '。本次运行已收到：' + (pressed.join('、') || '暂无') +
        '。按键信号仅说明设备上报，快捷动作和游戏响应需另行确认。' };
  }
  if (!usage || !usage.supported) return base;
  const keys = controllerOemDisplayCatalog(undefined, usage).keys.filter(key => (key.backIndex !== null) === (id === 'back'));
  if (!keys.length) return { ...base, tone: 'off', value: '无适配', hint: '本机总库未登记', detail: '当前机型总库没有登记这类按键，不能据此断言硬件不存在。' };
  const implemented = keys.filter(key => key.captureImplemented !== false);
  const observed = implemented.filter(key => context.observedKeys?.includes(key.keyId));
  const names = (list: OemSpecialKey[]) => list.map(key => key.label).join('、');
  const physicalIds = (list: OemSpecialKey[]) => [...new Set(list.flatMap(key => key.physicalKeyIds?.length ? key.physicalKeyIds : [key.keyId]))];
  const physical = physicalIds(keys), implementedPhysical = physicalIds(implemented), observedPhysical = physicalIds(observed);
  const keyCount = observedPhysical.length + '/' + physical.length;
  const physicalNames = (ids: string[]) => ids.map(id => keys.find(key => key.keyId === id)?.label || id).join('、');
  const registration = physical.length < keys.length
    ? '实体按键：' + physicalNames(physical) + '。组合与长按不额外计数。可识别操作：' + names(keys) + '。'
    : '总库登记：' + names(keys) + '。';
  const output = id !== 'back' ? '专用按键的YMCC快捷动作不要求虚拟手柄。'
    : !context.virtualEnabled ? '本机模式使用现有物理／键盘路线执行YMCC快捷动作；独立背键如何进入游戏仍取决于固件和游戏。'
    : context.persona === 'elite' ? 'Xbox虚拟输出没有独立背键通道；背键仍可用于已有的YMCC快捷动作。'
    : '现有Steam Deck／PS5虚拟输出提供两个背键通道，实际映射与游戏消费仍需确认。';
  const keyboardReady = usage.runtime.keyboardActive || usage.runtime.rawKeyboardActive;
  // Existing input remains usable independently of the optional firmware writer.
  // Writer state and official-frontend receipts are advice, never input admission.
  const mappingDetail = usage.familyId === 'msi-claw' && id === 'back' && !context.virtualEnabled
    ? '本机模式使用固件现有的F11／F14背键映射；若按键无信号，请核对官方前端中的映射。' +
      (usage.runtime.nativeRearAutomaticMapping === 'held' ? '当前不会自动改写该固件映射；这不限制已有键盘输入。' : '') +
      '虚拟模式保留已有DInput背键路线。' : '';
  const wmiMissing = usage.familyId === 'msi-claw' && id === 'dedicated' && !usage.runtime.msiWmiCurrent;
  const qsFallback = wmiMissing && keyboardReady && implemented.some(key => key.keyId === 'qs');
  const wmiDetail = wmiMissing
    ? (usage.runtime.msiWmiState === 3 ? '查询时WMI事件订阅失败。' : '查询时WMI事件订阅尚未有效。') +
      (qsFallback ? 'QS仍可尝试已有Win+G／Win+Tab兼容采集，是否由本机固件输出需按键确认；CLAW仍需WMI事件。' : '') +
      '是否受官方软件影响需结合日志确认。' : '';
  const detail = registration + output + mappingDetail + wmiDetail + frontendDetail(usage) + '收到按键信号不等于快捷动作已执行或游戏已收到。';
  const status = { ...base, keyCount, detail };
  if (!implemented.length) return { ...status, tone: 'warning', value: '采集未接入', hint: '仅有机型登记' };
  if (id === 'dedicated' && context.observedKeys?.includes('rog-shared-volume') &&
      (usage.familyId === 'asus-rog-ally-x' || usage.familyId === 'asus-rog-ally')) {
    return { ...status, tone: 'on', value: '已收到共用音量减', keyCount: observed.length ? keyCount + '＋共用' : '共用',
      hint: '控制中心和媒体库使用同一信号', detail: '可单独确认的按键 ' + keyCount + '。两键共用音量减，无法判断按下了哪一颗。' + detail };
  }
  if (observed.length) return { ...status, tone: 'on', value: '已收到 ' + keyCount,
    hint: '本页已收到按键信号', detail: '本页当前模式曾收到：' + names(observed) + '。' + detail };
  if (wmiMissing) {
    if (qsFallback) return { ...status, tone: 'warning', value: '待按键确认', hint: 'QS有兼容采集路线' };
    return { ...status, tone: usage.runtime.msiWmiState === 3 ? 'warning' : 'pending',
      value: usage.runtime.msiWmiState === 3 ? '采集受阻' : '等待采集',
      hint: usage.runtime.msiWmiState === 3 ? '官方事件订阅失败' : '等待官方按键事件' };
  }
  if (implemented.every(key => key.physicalForm === 'keyboard-vk') && !keyboardReady) {
    return { ...status, value: '等待采集', hint: '键盘采集尚未就绪' };
  }
  return { ...status, tone: implemented.length < keys.length ? 'warning' : 'pending', value: '待按键确认',
    hint: implementedPhysical.length < physical.length ? implementedPhysical.length + '/' + physical.length + ' 键已接入' : '采集路线已接入' };
}
export function controllerFeatureStatuses(context: ControllerFeatureContext): ControllerFeatureStatus[] {
  const gyro: ControllerFeatureStatus = { id: 'gyro', name: '陀螺仪', value: '需虚拟手柄', hint: '本机模式未接入', tone: 'warning',
    detail: '本机手柄模式暂未接入体感，需要开启虚拟手柄后使用体感功能。' };
  if (context.usage?.deviceClass === 'HandheldCompanion.Devices.SteamDeck' || typeof context.deckMotionCurrent === 'boolean') {
    const live = context.deckMotionCurrent === true;
    gyro.value = '内置陀螺仪';
    gyro.tone = live ? 'on' : 'pending';
    gyro.hint = live ? '当前有读数' : '等待读数';
    gyro.detail = 'Steam Deck 内置陀螺仪可独立工作，关闭虚拟手柄后仍可使用。' +
      (live ? 'YMCC 已收到体感数据。' : 'YMCC 正在等待新的体感数据。');
  } else if (context.virtualEnabled) {
    gyro.value = context.gyroEnabled ? (context.physicalGyroSupported === true ? '已识别体感源' : '等待输入') : '未开启';
    gyro.hint = context.gyroEnabled ? '沿用现有虚拟体感' : '可在体感设置开启';
    gyro.tone = context.gyroEnabled && context.physicalGyroSupported === true ? 'on' : 'pending';
    gyro.detail = '保留现有虚拟手柄陀螺仪采集、处理及摇杆映射。' +
      (context.gyroSupported ? '当前模式也有原生体感报告通道。' : 'Xbox没有原生体感报告通道，但现有体感到摇杆映射仍保留。') +
      (context.physicalGyroSupported === true ? '已有传感器绑定或体感处理状态；仍需确认新鲜输入、虚拟提交和游戏响应。' : '尚未收到当前页面的体感来源状态。');
  }
  return [keysStatus('back', context), keysStatus('dedicated', context), gyro];
}
