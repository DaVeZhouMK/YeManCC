// scheduler.ts - shared frontend scheduler for low-frequency state checks.
//
// 设计（191 §3.3，2026-09-20 重写；上一版为 1000ms 固定心跳 + 每任务 busy 标记）：
//   · **单一全局异步泵 + 单一 setTimeout**：定时器指向"最早 eligible 的截止时间"。
//     不用 1000ms 固定心跳（无法表达 500/1250ms 的声明周期），也不给每个任务各起
//     一条 setInterval（唤醒数随任务数增长）。
//   · **任务实例身份**：执行与注销都要求 `tasks.get(name) === 该实例`；同名替换后
//     旧对象不会再被执行，旧 disposer 也不会误删新注册（前者是旧实现的真实缺口：
//     due 列表持旧对象、执行前只查 name 是否存在）。
//   · **每次 await 之后复核身份与可见性**：等待期间被替换/卸载的任务不再参与本轮；
//     隐藏期间不会启动仅展示型（pauseWhenHidden）任务。
//   · **错过槽不补跑**：从原计划截止推进到未来（跳过整段错过的槽），可见性恢复或
//     长暂停后不会爆发式补跑，同时保留声明周期的相位。
//   · **无任务或全暂停 ⇒ 无 timer**：不空转唤醒；可见性/任务集变化时重新对账。
//
// 声明周期是前端刷新语义（可见时按声明周期唤醒），不承诺浏览器精确实时。
// Public system Ready is a separate periodic-work gate. Already-started work
// retains its original owner/cancellation; hiding a page never cancels it here.
import { isUiVisible, isUiPowerReady, onUiVisibilityChange } from './bridge/uiLifecycle';
import { getSharedPowerLifecycle, onSharedPowerLifecycle } from './bridge/powerLifecycleState';

export interface ScheduledTaskOptions {
  pauseWhenHidden?: boolean;
  runImmediately?: boolean;
  /** Read-only work must discard its own result after power or task retirement. */
  releaseReadOnPowerChange?: boolean;
  /** A retired read may retry once in the same scheduled slot after Ready. */
  retryRetiredRead?: boolean;
}

interface ScheduledTask {
  name: string;
  periodMs: number;
  run: (signal?: AbortSignal) => void | Promise<unknown>;
  pauseWhenHidden: boolean;
  releaseReadOnPowerChange: boolean;
  retryRetiredRead: boolean;
  retriedReadSlot?: number;
  nextDueAt: number;
  busy: boolean;
}

const tasks = new Map<string, ScheduledTask>();
let timer: number | null = null;
let pumping = false;
let activeRead: { task: ScheduledTask; controller: AbortController } | null = null;
type PowerSnapshot = ReturnType<typeof getSharedPowerLifecycle>;
let activeTransaction: { task: ScheduledTask; power: PowerSnapshot; releaseWait(): void } | null = null;
type LifecycleBinding = { stops: Array<() => void>; power: PowerSnapshot };
let lifecycleBinding: LifecycleBinding | null = null;

function periodicReady(state: PowerSnapshot): boolean {
  return isUiPowerReady(state) && state?.scopeReadbackPending !== true;
}

function samePowerScope(a: PowerSnapshot, b: PowerSnapshot): boolean {
  return a?.generation === b?.generation && a?.suspendSerial === b?.suspendSerial &&
    a?.observedNotificationSequence === b?.observedNotificationSequence &&
    (a?.admissionRevision ?? 0) === (b?.admissionRevision ?? 0);
}

function canRunPeriodicWork(): boolean {
  const observed = lifecycleBinding?.power ?? null;
  if (!periodicReady(observed)) return false;
  // An earlier subscriber can register work before this binding sees the
  // new notification. Check the cached public source without starting IPC.
  const current = getSharedPowerLifecycle();
  return periodicReady(current) && samePowerScope(current, observed);
}

function ensureVisibilityBinding(): void {
  if (lifecycleBinding) return;
  const binding: LifecycleBinding = { stops: [], power: null };
  lifecycleBinding = binding;
  // Initial observations are synchronous. A runImmediately callback may
  // unregister its last task before subscribe() returns its disposer.
  const bind = (subscribe: () => () => void): void => {
    const stop = subscribe();
    if (lifecycleBinding === binding) binding.stops.push(stop);
    else stop();
  };
  try {
  bind(() => onSharedPowerLifecycle(state => {
    if (lifecycleBinding !== binding) return;
    const next = periodicReady(state);
    const scopeChanged = !samePowerScope(binding.power, state);
    const gateChanged = periodicReady(binding.power) !== next;
    // Abort listeners can deliver newer power synchronously. Store this edge
    // before calling them; the pump will check the current public scope.
    binding.power = state;
    if (scopeChanged || !next) activeRead?.controller.abort();
    const transaction = activeTransaction;
    if (transaction && (!next || !samePowerScope(state, transaction.power))) {
      transaction.releaseWait();
    }
    if ((!gateChanged && !scopeChanged) || lifecycleBinding !== binding) return;
    scheduleNext();
    if (canRunPeriodicWork()) void runPump();
  }, { observeSuspendSerial: true, observeNotificationSequence: true }));
  if (lifecycleBinding !== binding) return;
  bind(() => onUiVisibilityChange(() => {
    if (lifecycleBinding === binding) onVisibilityChange();
  }));
  } catch (error) {
    if (lifecycleBinding === binding) {
      lifecycleBinding = null;
      clearTimer();
    }
    for (const stop of binding.stops) { try { stop(); } catch {} }
    throw error;
  }
}

function removeVisibilityBindingIfIdle(): void {
  if (!lifecycleBinding || tasks.size > 0) return;
  const old = lifecycleBinding;
  lifecycleBinding = null;
  for (const stop of old.stops) { try { stop(); } catch {} }
}

function clearTimer(): void {
  if (timer === null) return;
  window.clearTimeout(timer);
  timer = null;
}

// 从原计划截止推进到未来：错过整段槽时直接跳过，不补跑（保留 period 相位）。
function advanceDeadline(planned: number, periodMs: number, now: number): number {
  if (planned > now) return planned;
  const missed = Math.floor((now - planned) / periodMs) + 1;
  return planned + missed * periodMs;
}

function taskRunnable(task: ScheduledTask): boolean {
  const transaction = activeTransaction;
  return !task.busy && (!transaction || (task.releaseReadOnPowerChange && task.name !== transaction.task.name)) &&
    (!task.pauseWhenHidden || isUiVisible());
}

// 单一最早截止 timer：无任务或全暂停时不布防（后者由可见性变化重新对账）。
function scheduleNext(): void {
  clearTimer();
  if (pumping || !canRunPeriodicWork()) return;
  const now = performance.now();
  let earliest: number | null = null;
  for (const task of tasks.values()) {
    if (!taskRunnable(task)) continue;
    const deadline = task.nextDueAt > now ? task.nextDueAt : now;
    if (earliest === null || deadline < earliest) earliest = deadline;
  }
  if (earliest === null) return;
  const armed = window.setTimeout(() => {
    if (timer !== armed) return;
    timer = null;
    void runPump();
  }, Math.max(0, earliest - now));
  timer = armed;
}

function pickDueTask(): ScheduledTask | null {
  if (!canRunPeriodicWork()) return null;
  const now = performance.now();
  let picked: ScheduledTask | null = null;
  for (const task of tasks.values()) {
    if (!taskRunnable(task) || task.nextDueAt > now) continue;
    if (picked === null || task.nextDueAt < picked.nextDueAt) picked = task;
  }
  return picked;
}

// A power edge can release the pump's wait, but only settlement releases the
// transaction slot. Current read-only tasks remain serial with each other.
async function runTransaction(task: ScheduledTask): Promise<void> {
  let releaseWait!: () => void;
  const released = new Promise<void>(resolve => { releaseWait = resolve; });
  const transaction = { task, power: getSharedPowerLifecycle(), releaseWait };
  activeTransaction = transaction;
  try {
    const settled = Promise.resolve(task.run()).catch(() => {}).finally(() => settle());
    await Promise.race([settled, released]);
  } catch { settle(); }
  function settle(): void {
    if (activeTransaction !== transaction) return;
    activeTransaction = null;
    task.busy = false;
    task.nextDueAt = advanceDeadline(task.nextDueAt, task.periodMs, performance.now());
    if (!pumping) void runPump();
  }
}

async function runPump(): Promise<void> {
  if (pumping) return;
  pumping = true;
  try {
    for (;;) {
      const task = pickDueTask();
      if (task === null) break;
      const dueAt = task.nextDueAt;
      task.nextDueAt = advanceDeadline(task.nextDueAt, task.periodMs, performance.now());
      task.busy = true;
      if (!task.releaseReadOnPowerChange) { await runTransaction(task); continue; }
      let readRetired = false;
      try {
        const owner = new AbortController();
        activeRead = { task, controller: owner };
        let retire!: () => void;
        const retired = new Promise<void>(resolve => { retire = resolve; });
        owner.signal.addEventListener('abort', retire, { once: true });
        try { await Promise.race([retired, task.run(owner.signal)]); }
        finally {
          readRetired = owner.signal.aborted;
          owner.signal.removeEventListener('abort', retire);
          activeRead = null;
        }
      } catch {
        // 单项状态检查 best-effort：失败不产生未处理拒绝，下一槽照常重试。
      } finally {
        task.busy = false;
      }
      // await 之后复核身份：等待期间被同名替换/卸载 ⇒ 旧实例不再参与本轮调度。
      if (tasks.get(task.name) !== task) continue;
      if (readRetired) {
        if (task.retryRetiredRead && task.retriedReadSlot !== dueAt) {
          task.retriedReadSlot = dueAt;
          task.nextDueAt = dueAt;
        }
        continue;
      }
      // P0 慢任务闸门（193 §2）：任务可能比声明周期还慢（如周期 500ms、执行 800ms）。
      // 执行前的那次推进只"预定"了本轮占用的槽；若完成时刻已越过它，必须按**原周期
      // 相位**再跳过已错过的槽，使下一截止**严格晚于完成时刻**——否则会出现"刚做完
      // 立刻再做"的持续追跑（桥接查询被长期占满）。此步与长暂停跳槽共用同一函数，
      // 语义一致：只跳过、不补跑。
      task.nextDueAt = advanceDeadline(task.nextDueAt, task.periodMs, performance.now());
    }
  } finally {
    pumping = false;
    scheduleNext();
  }
}

function onVisibilityChange(): void {
  scheduleNext();
  if (isUiVisible()) void runPump();
}

function retireTaskWait(task: ScheduledTask): void {
  if (activeRead?.task === task) activeRead.controller.abort();
  // Let unrelated reads proceed; runTransaction still owns the write slot.
  if (activeTransaction?.task === task) activeTransaction.releaseWait();
}

function stopTimerIfIdle(): void {
  if (tasks.size > 0) return;
  clearTimer();
  removeVisibilityBindingIfIdle();
}

function reconcileTimer(): void {
  if (tasks.size === 0) {
    stopTimerIfIdle();
    return;
  }
  scheduleNext();
}

export function registerScheduledTask(
  name: string,
  periodMs: number,
  run: (signal?: AbortSignal) => void | Promise<unknown>,
  options: ScheduledTaskOptions = {},
): () => void {
  if (!name) throw new Error('scheduler task name is required');
  if (!Number.isFinite(periodMs) || periodMs <= 0) {
    throw new Error('scheduler task period must be positive');
  }

  // 同名替换：直接换实例。旧实例的 in-flight await 由身份复核兜住；
  // 旧 disposer 只能注销它自己的实例（见 unregisterTaskInstance）。
  const task: ScheduledTask = {
    name,
    periodMs,
    run,
    pauseWhenHidden: options.pauseWhenHidden === true,
    releaseReadOnPowerChange: options.releaseReadOnPowerChange === true,
    retryRetiredRead: options.retryRetiredRead === true,
    nextDueAt: performance.now() + periodMs,
    busy: false,
  };
  const previous = tasks.get(name);
  tasks.set(name, task);
  if (previous) retireTaskWait(previous);
  try { ensureVisibilityBinding(); }
  catch (error) {
    if (tasks.get(name) === task) tasks.delete(name);
    reconcileTimer();
    throw error;
  }
  if (options.runImmediately) task.nextDueAt = performance.now();
  reconcileTimer();
  if (options.runImmediately) void runPump();

  return () => unregisterTaskInstance(task);
}

// 实例化注销：只有"当前注册仍是该实例"时才删除，旧 disposer 不会误删新注册。
function unregisterTaskInstance(task: ScheduledTask): void {
  if (tasks.get(task.name) !== task) return;
  tasks.delete(task.name);
  retireTaskWait(task);
  reconcileTimer();
}

export function unregisterScheduledTask(name: string): void {
  const task = tasks.get(name);
  if (task) unregisterTaskInstance(task);
}

export function hasScheduledTask(name: string): boolean {
  return tasks.has(name);
}

export function getScheduledTaskNames(): string[] {
  return [...tasks.keys()];
}
