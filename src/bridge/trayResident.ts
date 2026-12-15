// trayResident.ts — 任务栏常驻偏好：持久化 + 应用
//
// 语义（与用户确认，已修正此前反转）：
//  · 默认不常驻（resident=false）：无任务栏按钮，仅托盘图标；关闭窗口后只存在于托盘。
//  · 开启（resident=true）：显示任务栏按钮（而非托盘）。
//  · 与 Xbox 游戏模式相互独立，由前端「任务栏常驻」开关独立控制。
//
// 偏好存于 C:\SOFT\YeMan\PowerControl\tray_resident.json：{ "resident": bool }
// 应用启动期（App.vue onMounted）调用 applyTrayResident() 套用，与各视图解耦；
// PowerView 负责 UI 展示、门控与写入。

import { tray } from './api';
import { confirmSharedPowerPublication, type captureSharedPowerPublicationPermit } from './powerLifecycleState';
import { getSettingsGeneration, assertSettingsGeneration, loadScopedSettings, readSettingsSection, saveSettingsSection } from './settingsRepository';

export type TrayPower = Pick<NonNullable<ReturnType<typeof captureSharedPowerPublicationPermit>>, 'wire' | 'current'>;

function checkPower(power?: TrayPower): void {
  if (power && !power.current()) throw new Error('电源状态已变化，任务栏设置已停止');
}

// Check the Native owner's view even if the renderer has not received the power event yet.
async function settleTrayChange(resident: boolean, power?: TrayPower) {
  const result = await tray.setResident(resident, power?.wire).then(
    value => ({ ok: true as const, value }),
    error => ({ ok: false as const, error }),
  );
  if (power && !await confirmSharedPowerPublication(power).catch(() => false)) {
    throw new Error('电源状态已变化，任务栏设置已停止');
  }
  return result;
}

// 读取偏好；缺省/异常均视为关（默认不常驻）
export async function readTrayResident(): Promise<boolean> {
  try {
    const j = await readSettingsSection<any>('tray');
    return j.resident === true;
  } catch {
    return false;
  }
}

// 仅写入持久化（不发 IPC，供纯保存场景）
export async function writeTrayResident(v: boolean): Promise<void> {
  await saveSettingsSection('tray', { resident: v });
}

// 应用偏好：true→任务栏按钮(移除托盘)；false→仅托盘（默认）
export async function applyTrayResident(power?: TrayPower, beforeWrite?: () => void): Promise<void> {
  checkPower(power);
  const generation = getSettingsGeneration();
  const check = () => {
    assertSettingsGeneration(generation);
    checkPower(power);
  };
  const resident = power ? (await loadScopedSettings({ ...power.wire, check })).tray.resident === true : await readTrayResident();
  assertSettingsGeneration(generation);
  checkPower(power);
  beforeWrite?.();
  const result = await settleTrayChange(resident, power);
  assertSettingsGeneration(generation);
  if (result.ok === false) throw result.error;
  checkPower(power);
}

// 切换并即时应用（UI 开关变更时调用）
let trayWriteQueue: Promise<void> = Promise.resolve();
export function setTrayResident(v: boolean, power?: TrayPower, beforeWrite?: () => void): Promise<void> {
  const generation = getSettingsGeneration();
  const run = trayWriteQueue.then(async () => {
    assertSettingsGeneration(generation);
    const check = () => {
      assertSettingsGeneration(generation);
      checkPower(power);
    };
    check();
    const previous = (power ? (await loadScopedSettings({ ...power.wire, check })).tray : await readSettingsSection<any>('tray')).resident === true;
    check();
    beforeWrite?.();
    await saveSettingsSection('tray', { resident: v }, generation, {}, check, power?.wire);
    check();
    const result = await settleTrayChange(v, power);
    check();
    try {
      if (result.ok === false) throw result.error;
      // Native returns the effective resident state, not a success flag.
      // false is a successful disable; only a different state is rejected.
      if (result.value !== v) throw new Error('任务栏设置未被系统接受');
    } catch (error) {
      // UI may roll back only after the preference rollback is durable too.
      check();
      try { await saveSettingsSection('tray', { resident: previous }, generation, {}, check, power?.wire); }
      catch (rollback) { throw new Error(`任务栏应用失败且偏好回滚失败：${(rollback as Error).message}`); }
      throw error;
    }
  });
  trayWriteQueue = run.catch(() => {});
  return run;
}
