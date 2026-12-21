// IPC bridge — frontend ↔ native QiangQiang shell (WebView2)
// Protocol (matches native/main.cpp):
//   Request:  { id, cmd, args }   (postMessage sends an OBJECT; WebView2 serializes it)
//   Response: { id, result } | { id, error }
//   Event:    { event, data }
//
// 这里与仓库 src/ipc.ts 一致，并额外注入 setLogSink 供 Debug 面板记录每条原始返回。

type Pending = {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timeout?: ReturnType<typeof setTimeout>;
  dispose?: () => void;
};

type WebViewBridge = {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (e: MessageEvent<unknown>) => void): void;
};

export type IpcMessage = {
  id?: number;
  result?: unknown;
  error?: unknown;
  event?: string;
  data?: unknown;
};

/** A native handler/queue returned an error receipt; unlike bridge loss this
 * proves the request is no longer an unacknowledged native operation. */
export class IpcRemoteError extends Error {}

/** The local bridge could not post the message. Lost replies use other errors. */
export class IpcPostError extends Error {}

/** Only a local response timer can produce this; remote error text is not a timeout. */
export class IpcTimeoutError extends Error {
  readonly code = 'IPC_TIMEOUT';
  constructor(readonly command:string) { super(`IPC command timed out: ${command}`); }
}

export interface InvokeOptions {
  timeoutMs?: number;
  /** Forget this request only; native cancellation requires its own receipt. */
  signal?: AbortSignal;
}

export interface LogEntry {
  id: number;
  ts: number;
  cmd: string;
  args: unknown;
  ok: boolean;
  result?: unknown;
  error?: string;
}
export type LogInput = Omit<LogEntry, 'id' | 'ts'>;

const pending = new Map<number, Pending>();
let nextId = 0;
let logSink: ((e: LogInput) => void) | null = null;
// `gamepad.state` is a state snapshot rather than a one-shot command. Keep
// the latest native snapshot so late-mounted pages (notably the controller
// settings view) do not render "disconnected" simply because they mounted
// after the WebView render-ready replay.
let lastGamepadState: unknown = null;
let hasLastGamepadState = false;

/** Latest native snapshot for read-only admission checks; absence remains unknown. */
export function getLastGamepadState(): unknown {
  return hasLastGamepadState ? lastGamepadState : null;
}

export function setLogSink(fn: ((e: LogInput) => void) | null): void {
  logSink = fn;
}

// Diagnostic sink must stay best-effort: a throwing logSink (e.g. a wedged
// debug consumer) must never change IPC resolve/reject semantics.
function emitLog(entry: LogInput): void {
  try {
    if (!logSink) return;
    // Pairing stays native. Keep private diagnostic conversations out of IPC traces.
    if (entry.cmd.startsWith('debugSession.')) return;
    const args = entry.args as { path?: unknown; program?: unknown; headers?: unknown; token?: unknown } | undefined;
    const tokenFile = typeof args?.path === 'string' && /(?:^|[\\/])YeManFanHost\.session$/i.test(args.path);
    const fanProgram = typeof args?.program === 'string' && /(?:^|[\\/])YeManFanHost\.exe$/i.test(args.program);
    const fanHeader = args?.headers && typeof args.headers === 'object' &&
      Object.keys(args.headers).some(name => name.toLowerCase() === 'x-yeman-fan-session');
    if ((entry.cmd === 'app.prepareFormalFanSession' && args?.token !== undefined) ||
        (entry.cmd.startsWith('fs.') && tokenFile) ||
        (entry.cmd === 'shell.hidden' && fanProgram) || (entry.cmd === 'http.request' && fanHeader)) {
      logSink({ cmd: entry.cmd, ok: entry.ok, args: '[fan session credential redacted]',
        ...(entry.error ? { error: entry.error.replace(/[0-9a-f]{64}/gi, '[redacted]') } : {}) });
      return;
    }
    logSink(entry);
  } catch {
    // ignore diagnostic sink failures
  }
}

const webview =
  typeof window !== 'undefined' && 'chrome' in window
    ? ((window as any).chrome?.webview as WebViewBridge | undefined)
    : undefined;

const hasWebView =
  !!webview &&
  typeof webview.addEventListener === 'function' &&
  typeof webview.postMessage === 'function';

export const isNativeRuntime = hasWebView;

export function emitNativeEvent(event: string, data: unknown = {}): void {
  if (!hasWebView) return;
  try {
    webview!.postMessage({ event, data });
  } catch {
    // Controller focus/edit state must remain best-effort in non-native tests.
  }
}

const gyroTelemetryConsumers = new Set<object>();
let gyroTelemetryContext: { generation: string; document: string } | undefined;

export function bindGyroTelemetryDocument(generation: string, document: string | undefined): void {
  if (!document || document === '0') return;
  gyroTelemetryContext = { generation, document };
  publishGyroTelemetryInterest();
}

function publishGyroTelemetryInterest(): void {
  if (!gyroTelemetryContext) return;
  emitNativeEvent('gyro.telemetry.interest', {
    ...gyroTelemetryContext,
    interested: gyroTelemetryConsumers.size > 0,
    gamepadStateTextV1: true,
    hostFrameStateV1: true,
  });
}

export function setGyroTelemetryInterest(consumer: object, interested: boolean): void {
  const wasInterested = gyroTelemetryConsumers.size > 0;
  if (interested) gyroTelemetryConsumers.add(consumer);
  else gyroTelemetryConsumers.delete(consumer);
  if (wasInterested !== (gyroTelemetryConsumers.size > 0)) publishGyroTelemetryInterest();
}

// ── 启动性能采样已按用户要求停用（不再写 startup_trace.txt）──

export function rejectAllPending(reason = 'WebView2 is recovering'): void {
  const error = new Error(reason);
  for (const [id, request] of pending) {
    pending.delete(id);
    if (request.timeout) clearTimeout(request.timeout);
    request.dispose?.();
    request.reject(error);
  }
}

// Only gamepad snapshots have a negotiated text form. A tagged message
// must never resolve an RPC, retire pending work or dispatch another event.
const gamepadTextPrefix = 'YMCC.controller.v1:';
function readGamepadText(text: string): IpcMessage | null {
  if (!text.startsWith(gamepadTextPrefix)) return null;
  try {
    const value = JSON.parse(text.slice(gamepadTextPrefix.length));
    if (!value || value.event !== 'gamepad.state' || !value.data ||
        typeof value.data !== 'object' || Array.isArray(value.data) ||
        Object.keys(value).length !== 2 || !Object.prototype.hasOwnProperty.call(value, 'event') || !Object.prototype.hasOwnProperty.call(value, 'data')) return null;
    return { event: 'gamepad.state', data: value.data };
  } catch {
    return null;
  }
}

let lastWebViewRecoveryGeneration = 0;
if (hasWebView) {
  webview.addEventListener('message', (e: MessageEvent<unknown>) => {
    const payload = e.data;
    const msg = typeof payload === 'string' ? readGamepadText(payload) : payload as IpcMessage | null;
    if (!msg || typeof msg !== 'object') return;
    if (msg.event === 'webview.recovering') {
      const detail = msg.data as { reason?: unknown; generation?: unknown } | null;
      const generation = detail?.generation;
      // Discard stale recovery before it can cancel newer calls or reach any subscriber.
      if (typeof generation === 'number' && Number.isSafeInteger(generation) && generation > 0) {
        if (generation <= lastWebViewRecoveryGeneration) return;
        lastWebViewRecoveryGeneration = generation;
      } else if (lastWebViewRecoveryGeneration > 0) {
        // An untagged legacy notice cannot supersede an ordered recovery.
        return;
      }
      rejectAllPending(
        typeof detail?.reason === 'string' ? detail.reason : 'WebView2 is recovering'
      );
    }
    if (typeof msg.id === 'number') {
      const p = pending.get(msg.id);
      if (p) {
        pending.delete(msg.id);
        if (p.timeout) clearTimeout(p.timeout);
        p.dispose?.();
        if ('error' in msg) p.reject(new IpcRemoteError(String(msg.error)));
        else p.resolve(msg.result);
      }
    }
    if (typeof msg.event === 'string') {
      if (msg.event === 'gamepad.state') {
        lastGamepadState = msg.data;
        hasLastGamepadState = true;
      }
      window.dispatchEvent(new CustomEvent(`ipc:${msg.event}`, { detail: msg.data }));
    }
  });
}

export function invoke<T = unknown>(
  cmd: string,
  args: object = {},
  options: InvokeOptions = {}
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (!hasWebView) {
      reject(new IpcPostError('Not running in WebView2'));
      return;
    }
    if (options.signal?.aborted) { reject(new Error("IPC request retired")); return; }
    const id = nextId++;
    const timeout =
      options.timeoutMs && options.timeoutMs > 0
        ? setTimeout(() => {
            pending.delete(id);
            options.signal?.removeEventListener("abort", abort);
            reject(new IpcTimeoutError(cmd));
          }, options.timeoutMs)
        : undefined;
    const abort = () => {
      if (!pending.delete(id)) return;
      if (timeout) clearTimeout(timeout);
      options.signal?.removeEventListener('abort', abort);
      reject(new Error('IPC request retired'));
    };
    options.signal?.addEventListener('abort', abort, { once: true });
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timeout,
      dispose: () => options.signal?.removeEventListener('abort', abort) });
    try {
      webview!.postMessage({ id, cmd, args });
    } catch (err) {
      pending.delete(id);
      options.signal?.removeEventListener("abort", abort);
      if (timeout) clearTimeout(timeout);
      const m = err instanceof Error ? err.message : String(err);
      reject(new IpcPostError(m));
    }
  }).then(
    (res) => {
      emitLog({ cmd, args, ok: true, result: res });
      return res as T;
    },
    (err) => {
      emitLog({ cmd, args, ok: false, error: err.message });
      throw err;
    }
  );
}

export function on<T = unknown>(event: string, handler: (data: T, dispatch?: CustomEvent<T>) => void, includeDispatch = false): () => void {
  let active = true;
  let replayPending = event === 'gamepad.state' && hasLastGamepadState;
  const listener = ((e: CustomEvent<T>) => {
    if (!active) return;
    // A live snapshot supersedes a not-yet-delivered cached replay.
    replayPending = false;
    if (includeDispatch) handler(e.detail, e);
    else handler(e.detail);
  }) as EventListener;
  window.addEventListener(`ipc:${event}`, listener);
  if (replayPending) {
    queueMicrotask(() => {
      if (!active || !replayPending) return;
      replayPending = false;
      handler(lastGamepadState as T);
    });
  }
  return () => {
    active = false;
    replayPending = false;
    window.removeEventListener(`ipc:${event}`, listener);
  };
}
