import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import * as libraryRoute from '../src/bridge/customSteamLibraryRoute';

const cases: { name: string; passed: boolean }[] = [];

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`CUSTOM_STEAM_LIBRARY_INPUT_ASSERT: ${message}`);
  cases.push({ name: message, passed: true });
}

const root = process.cwd();
const args = process.argv.slice(2);
const sessionOnly = args.includes('--session-only');
const native = fs.readFileSync(path.join(root, 'native', 'main.cpp'), 'utf8');
const controllerUiOutput = fs.readFileSync(path.join(root, 'native', 'virtual_controller_ui_output_runtime.h'), 'utf8');
const bridge = fs.readFileSync(path.join(root, 'src', 'bridge', 'customSteamLibrary.ts'), 'utf8');
const engine = fs.readFileSync(path.join(root, 'src', 'gamepad', 'engine.ts'), 'utf8');
const customLibraryUi = fs.readFileSync(path.join(root, 'CustomSteamLibrary', 'workspace-ui', 'app.js'), 'utf8');
const customLibraryHtml = fs.readFileSync(path.join(root, 'CustomSteamLibrary', 'workspace-ui', 'index.html'), 'utf8');
const customLibraryCss = fs.readFileSync(path.join(root, 'CustomSteamLibrary', 'workspace-ui', 'styles.css'), 'utf8');
const customLibraryWorker = fs.readFileSync(path.join(root, 'native', 'custom-steam-library', 'steam_artwork_lab.cpp'), 'utf8');

if (!sessionOnly) checkStaticContracts();

function checkStaticContracts(): void {
assert(customLibraryWorker.includes('prepareSteamRecentSignalUpdate('), 'worker must prepare optional recent metadata without requiring localconfig.vdf');
assert(customLibraryWorker.includes('const bool injectSimulatedRecent = recentUpdate.enabled;'), 'recent metadata must only enter the transaction after successful preparation');

assert(native.includes('return @($definitions.ToArray())'), 'PowerShell layout roots must return a plain array');
assert(native.includes('installRoot + L"\\\\YeManCC\\\\CustomSteamLibrary"'), 'native updater canonical child path is missing');
assert(!native.includes("CustomSteamLibrary target is fixed"), 'CustomSteamLibrary target is still hard-coded to the legacy sibling');
assert(bridge.includes("C:\\\\SOFT\\\\YeMan\\\\YeManCC\\\\CustomSteamLibrary"), 'bridge canonical child path is missing');
assert(bridge.indexOf("joinWindowsPath(exeDir, 'CustomSteamLibrary\\\\CustomSteamLibrary.exe')") >= 0, 'bridge must prefer the nested child beside YeManCC.exe');
assert(!bridge.includes('LEGACY_CUSTOM_STEAM_LIBRARY_ROOT'), 'bridge must not retain the removed legacy path fallback');

// The native YeManCC gamepad loop is the only arbitration owner. This test is
// intentionally a source contract check: a renderer-side gate must not be
// reintroduced as a second input state machine.
assert(native.includes('customSteamLibraryProcessMatches'), 'native child executable identification is missing');
assert(native.includes('customSteamLibraryParentOwned'), 'native parent-owner validation is missing');
assert(native.includes('customSteamLibrarySendSemanticAction'), 'native direct semantic forwarding is missing');
assert(native.includes('if (customSteamLibraryChildForeground())'), 'native child ownership branch is missing');
assert(native.includes('g_customSteamLibraryInputDeadline'), 'native launch/return deadline is missing');
assert(native.includes('gamepad.input-owner'), 'native ownership notification is missing');
assert(!native.includes('gamepadEmitUiAction("dropdown")'), 'native X button still emits dropdown');
assert(!engine.includes("if (pressed(2))"), 'renderer fallback still maps X to dropdown');
assert(!engine.includes("'dropdown'"), 'renderer still exposes dropdown as a native face-button action');
assert(!bridge.includes('customSteamLibraryInputGate'), 'renderer input gate is still imported');
assert(!bridge.includes('customSteamLibrarySessionActive'), 'renderer still decides input ownership');
assert(!engine.includes('customSteamLibrarySessionActive'), 'gamepad engine still delegates arbitration to renderer');
assert(engine.includes('nativeChildInputOwned'), 'renderer does not honor native ownership notification');
// The child receives the parent's physical sample. Keep Steam's virtual Deck
// desktop mapping quiet through the shared output isolation boundary; native
// navigation continues to use its own input admission when main isolation is OFF.
assert(native.includes('#include "virtual_controller_ui_output_runtime.h"'), 'main native consumer must include controller UI output runtime');
for (const gate of ['steamDeckUiOwnsInput', 'ps5UiOwnsInput', 'msiUiOwnsInput', 'virtualUiOwnsInput']) {
  const body = controllerUiOutput.match(new RegExp('static bool ' + gate + '\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\n\\}'))?.[1] || '';
  assert(body.includes('return gamepadUiOutputIsolationEligible();'), gate + ' must reuse native UI output isolation admission');
  assert(!body.includes('CustomSteamLibraryInputPhase'), gate + ' must not bypass child foreground ownership');
}
assert(/const auto dsuDemand\s*=\s*dsu_frame_demand\(\)\s*;/.test(native), 'native DSU isolation must use the current subscriber demand');
assert(/const bool dsuUiNeutral\s*=\s*dsuDemand\s*&&\s*\(\s*g_realStickTest\.enabled\s*&&\s*g_realStickTest\.virtualTargetEnabled\s*&&\s*focusPlan\.virtualUiPersona\[0\]\s*\?\s*virtualUiNeutral\s*:\s*gamepadUiOutputIsolationEligible\(\)\s*\)\s*;/.test(native), 'native DSU fallback must reuse UI output isolation admission when demanded');
assert(/const bool dsuSubmitNeutral\s*=\s*submitNeutral\s*\|\|\s*dsuUiNeutral\s*;/.test(native) &&
  /dsuFrame\.semanticNeutral\s*=\s*dsuSubmitNeutral\s*;/.test(native), 'native DSU wire output must carry the combined neutral decision');
// Import eligibility is not Steam identity verification. Exact production
// helpers are exercised below, including waiting shortcuts without IDs/images.
assert(!customLibraryUi.includes('hasMinimumSteamArtwork(game)'), 'artwork must not be a prerequisite for shortcut import');
assert(customLibraryUi.includes("const steamIdPending = activeTab === 'not-in-steam' && !canSelect;"), 'non-selectable cards must retain their primary-click guard');
assert(customLibraryUi.includes('else if (!steamIdPending) openEdit(game);'), 'blocked cards must not open the editor on a single click');
assert(customLibraryUi.includes('function artworkSearchTypeForSlot(type) { return type; }'), 'each artwork slot must preserve its own search type');
assert(customLibraryUi.includes('for (const type of ["cover", "long", "wallpaper"])'), 'all three artwork slots must render and save independently');
assert(customLibraryUi.includes("const cardArtwork = artworkEntry(game, 'cover');"), 'card glow must use the same manual-over-auto artwork priority as the visible cover');
// Long/hero preview mapping is tested by executing artworkEntry(), rather
// than matching one spelling of optional chaining.
assert(customLibraryHtml.includes('data-artwork-type="long"') && customLibraryHtml.includes('artwork-long-preview'), 'editor must expose the editable horizontal cover slot');
assert(customLibraryHtml.includes('data-artwork-type="wallpaper"') && customLibraryHtml.includes('artwork-wallpaper-preview'), 'editor must expose the editable wallpaper slot');
assert(customLibraryHtml.match(/data-artwork-editable="true"/g)?.length === 6, 'all three artwork panes and their previews must be editable');
assert(customLibraryCss.includes('grid-template-columns:minmax(133px, .238fr) minmax(0, 1fr);'), 'editor artwork layout must reduce the portrait column and keep wallpaper beside it');
const horizontalSearchHelper = customLibraryWorker.match(/static bool isHorizontalArtworkSearchType\([^)]*\)\s*\{([^}]*)\}/)?.[1] || '';
assert(horizontalSearchHelper.includes('type == "wallpaper"') && horizontalSearchHelper.includes('type == "long"'), 'worker must accept long artwork requests from the editor');
const refreshArtwork = customLibraryWorker.match(/^static json refreshExistingSteamArtwork\([\s\S]*?^\}/m)?.[0] || '';
assert(refreshArtwork.includes('for (const auto* slot : {"cover", "long", "wallpaper"})') &&
  refreshArtwork.includes('appendSteamArtworkCopies(copies, *asset);') &&
  /if \(slot == "long"\)\s*\{\s*pending\.push_back\(\{source, grid \/ toWide\(std::to_string\(ids\.longId\) \+ extension\), hash, false, \{\}, receipt\}\);/.test(refreshArtwork),
  'existing Steam games must refresh the Big Picture long artwork from the horizontal cover');
const addArtwork = customLibraryWorker.match(/^static std::vector<StagedSteamArtwork> stageSteamArtworkForAddPlan\([\s\S]*?^\}/m)?.[0] || '';
assert(addArtwork.includes('std::array{"long", "", "manualLongPath"}') &&
  addArtwork.includes('if (stageSlot(suffix, copies)) manualReady.insert(suffix);') &&
  addArtwork.includes('if (suffix.empty()) stageOne(longId, *copy, false);'),
  'new Steam shortcuts must stage the Big Picture long artwork');
for (const action of [
  'navigate-left', 'navigate-right', 'navigate-up', 'navigate-down',
  'accept', 'back', 'tab-previous', 'tab-next', 'edit',
]) {
  assert(native.includes(`"${action}"`), `native semantic action is missing: ${action}`);
}
}


// Execute production helpers with mocked filesystem/IPC. No fixture can start
// Steam, launch a real child or read real user data. Session timers below use a virtual clock.
// Resolve installed dependencies at runtime: bundling esbuild itself breaks
// its native executable lookup in a Build-directory bundle.
const runtimeRequire = createRequire(path.join(root, 'package.json'));
const { transformSync } = runtimeRequire('esbuild');
const ts = runtimeRequire('typescript');
const bridgeCode = transformSync(bridge, { loader: 'ts', format: 'cjs', target: 'es2020' }).code;
const separator = String.fromCharCode(92);
const windowsPath = (...parts: string[]) => parts.join(separator);

interface BridgeRuntime {
  globals: Record<string, unknown>;
  initialize(context: vm.Context): void;
  invoke(command: string, args?: object, options?: object): Promise<any>;
  on(event: string, handler: (data: unknown) => void): () => void;
  ipc(): any;
  power(): any;
}
function bridgeFixture(exeDir: string, existing: string[] = [], files: Record<string, string> = {}, denied: string[] = [], runtime?: BridgeRuntime) {
  const existsCalls: string[] = [], readCalls: string[] = [];
  const diagnostics: { where: string; message: unknown }[] = [];
  const unexpected = () => { throw new Error('Unexpected process/window/IPC operation in read-only fixture'); };
  const api = {
    paths: { localAppDataEnvironment: async () => 'C:\\Users\\Fixture\\AppData\\Local' },
    app: { exeDir: async () => exeDir, pid: runtime ? (timeoutMs?: number, signal?: AbortSignal) => runtime.invoke('app.pid', {}, { timeoutMs, signal }) : unexpected },
    fs: {
      exists: async (file: string) => {
        existsCalls.push(file);
        if (denied.includes(file)) throw new Error('Fixture access denied');
        return existing.includes(file) || Object.keys(files).some(path => path.startsWith(file + '\\'));
      },
      readTextFile: async (file: string) => {
        readCalls.push(file);
        if (!Object.prototype.hasOwnProperty.call(files, file)) throw new Error('Fixture file unavailable');
        return files[file];
      },
    },
    shell: { hidden: runtime ? (program: string, args: string[], timeoutMs?: number, _creationReceipt?: boolean,
      options?: { powerScope?: readonly number[]; mutationTicket?: number }) =>
      runtime.invoke('shell.hidden', { program, args, ...options }, { timeoutMs }) : unexpected },
    windowApi: { minimize: runtime ? (power?: object) => runtime.invoke('window.minimize', power) : unexpected,
      show: runtime ? (power?: object) => runtime.invoke('window.show', power) : unexpected },
  };
  const module = { exports: {} };
  const context = vm.createContext({
    module, exports: module.exports,
    require: (name: string) => {
      if (name === '@/bridge/api') return api;
      if (name === './customSteamLibraryRoute') return libraryRoute;
      if (name === '@/bridge/ipc') return runtime?.ipc() ?? { invoke: unexpected, on: unexpected };
      if (name === '@/robust/frontendDiagnostics') return { reportFrontendError: (where: string, message: unknown) => diagnostics.push({ where, message }) };
      if (name === './powerLifecycleState') return runtime?.power() ?? {};
      throw new Error(`Unexpected dependency: ${name}`);
    },
    setTimeout: unexpected, setInterval: unexpected, clearTimeout: unexpected, clearInterval: unexpected,
    ...runtime?.globals,
  });
  runtime?.initialize(context);
  vm.runInContext(bridgeCode, context, { timeout: 1000 });
  return { existsCalls, readCalls, diagnostics,
    resolve: () => vm.runInContext('resolveExecutable()', context, { timeout: 1000 }) as Promise<string>,
    summary: () => vm.runInContext('readCustomSteamLibrarySummary()', context, { timeout: 1000 }) as Promise<any>,
    launch: () => vm.runInContext('launchCustomSteamLibrary()', context, { timeout: 1000 }) as Promise<any>,
    stop: () => vm.runInContext('stopCustomSteamLibrarySession()', context, { timeout: 1000 }) as Promise<void>,
    launchOwned: vm.compileFunction('return launchCustomSteamLibrary(undefined, owner)', ['owner'], { parsingContext: context }) as (owner: symbol) => Promise<any>,
    stopOwned: vm.compileFunction('return stopCustomSteamLibrarySession(owner)', ['owner'], { parsingContext: context }) as (owner: symbol) => Promise<void>,
    hasStatusTimer: () => vm.runInContext('sessionWatch?.timer != null', context, { timeout: 1000 }) as boolean,
  };
}

// One combined in-memory transport case reuses the exact bridge and IPC modules
// in the same VM. Only the native endpoint and clock are simulated. The original
// path/summary fixtures above still reject all timers and app/IPC operations.
function sessionFixture() {
  let now = 100000, nextTimer = 1, intervalCallbacks = 0, peakPendingStatus = 0;
  const timers = new Map<number, { at: number; repeat: number; handoff: boolean; callback: () => void }>();
  const messages: { id: number; cmd: string; args: any; answered: boolean }[] = [];
  const events: { type: string; detail?: any }[] = [];
  const hold = new Set<string>(['status']);
  const faults = new Set<string>();
  const queued = new Set<string>();
  let ticket = 0;
  const receipts = new Map<number, { state: string; outcome?: object }>();
  let nativeEnabled = false, launchOk = true;
  let status: any = { configured: true, present: true, foreground: false, compatible: true, inputOwner: 'parent', pid: 77 };
  const initialPower = { phase: 'ready', known: true, generation: 3, suspendSerial: 1,
    hardwareWritesAllowed: true, observedNotificationSequence: 2, publicationRevision: 10 };
  let power = { ...initialPower };
  let receiver: ((event: any) => void) | undefined;
  let ipc: any, powerApi: any, pendingIds: () => number[];
  const flush = async () => { for (let i = 0; i < 48; ++i) await Promise.resolve(); };
  const setTimer = (callback: () => void, delay: number, repeat = 0) => {
    const id = nextTimer++; timers.set(id, { at: now + delay, repeat, handoff: delay === 800, callback }); return id;
  };
  const key = (message: { cmd: string; args: any }) => message.cmd === 'customSteamLibrary.status' ? 'status'
    : message.cmd === 'customSteamLibrary.setIntegrationSession' ? message.args.enabled ? 'enable' : 'disable'
    : message.cmd === 'shell.hidden' ? 'launch' : message.cmd === 'app.pid' ? 'pid' : message.cmd;
  const reply = (message: typeof messages[number], value?: any, error?: string, deliver = true) => {
    if (message.answered) throw new Error('Fixture response already delivered');
    message.answered = true;
    const kind = key(message);
    const mutationTicket = message.args?.mutationTicket;
    const tracked = ['enable', 'disable', 'launch'].includes(kind) && mutationTicket > 0;
    if (tracked && receipts.get(mutationTicket)?.state === 'retired') error = 'mutation retired';
    if (!error && kind === 'enable') nativeEnabled = true;
    if (!error && kind === 'disable') nativeEnabled = false;
    const result = value !== undefined ? value : (() => {
      switch (message.cmd) {
        case 'customSteamLibrary.mutationTicket':
          if ([...receipts.values()].some(r => r.state === 'running' || r.state === 'queued')) return 0;
          receipts.set(++ticket, { state: 'reserved' });
          return ticket;
        case 'customSteamLibrary.settleMutation': {
          const current = receipts.get(mutationTicket);
          if (current?.state === 'reserved' || current?.state === 'queued') current.state = 'retired';
          return { ticket: mutationTicket, ...(current ?? { state: 'unknown' }) };
        }
        case 'power.lifecycle': return { ...power };
        case 'customSteamLibrary.status': return { ...status };
        case 'app.pid': return 12;
        case 'shell.hidden': return { ok: launchOk, pid: 77 };
        case 'customSteamLibrary.setIntegrationSession':
        case 'window.minimize':
        case 'window.show': return true;
        default: throw new Error('Unexpected session fixture IPC: ' + message.cmd);
      }
    })();
    if (tracked && receipts.get(mutationTicket)?.state !== 'retired')
      receipts.set(mutationTicket, { state: 'completed', outcome: error ? { error } : { result } });
    if (deliver) receiver!({ data: error ? { id: message.id, error } : { id: message.id, result } });
  };
  const pendingStatus = () => {
    const ids = new Set(pendingIds()); return messages.filter(m => ids.has(m.id) && key(m) === 'status').length;
  };
  let lastReadController: AbortController | undefined;
  let receiptReadSignal: AbortSignal | undefined;
  class FixtureAbortController extends AbortController {
    constructor() { super(); lastReadController = this; }
  }
  const webview = {
    addEventListener: (_type: string, listener: (event: any) => void) => { receiver = listener; },
    postMessage: (message: any) => {
      if (!['customSteamLibrary.status', 'customSteamLibrary.setIntegrationSession', 'app.pid',
        'customSteamLibrary.mutationTicket', 'customSteamLibrary.settleMutation',
        'shell.hidden', 'window.minimize', 'window.show', 'power.lifecycle'].includes(message.cmd)) {
        throw new Error('Unexpected session fixture IPC: ' + message.cmd);
      }
      const owned = { ...message, answered: false }; messages.push(owned);
      peakPendingStatus = Math.max(peakPendingStatus, pendingStatus());
      const kind = key(owned);
      if (kind === 'customSteamLibrary.settleMutation') receiptReadSignal = lastReadController?.signal;
      if (['enable', 'disable', 'launch'].includes(kind) && owned.args.mutationTicket > 0)
        receipts.set(owned.args.mutationTicket, { state: queued.has(kind) ? 'queued' : 'running' });
      if (!hold.has(kind)) queueMicrotask(() => {
        if (!owned.answered) reply(owned, undefined, faults.has(kind) ? 'fixture native rejection: ' + kind : undefined);
      });
    },
  };
  const browserWindow = new EventTarget();
  const browserDocument = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
  const runtime: BridgeRuntime = {
    globals: {
      Date: { now: () => now }, AbortController: FixtureAbortController, queueMicrotask,
      CustomEvent,
      window: { chrome: { webview }, addEventListener: browserWindow.addEventListener.bind(browserWindow),
        removeEventListener: browserWindow.removeEventListener.bind(browserWindow), dispatchEvent: (event: CustomEvent) => {
          events.push({ type: event.type, detail: event.detail }); return browserWindow.dispatchEvent(event);
        } },
      document: browserDocument,
      setInterval: (callback: () => void, delay: number) => setTimer(callback, delay, delay),
      setTimeout: (callback: () => void, delay: number) => setTimer(callback, delay),
      clearInterval: (id: number) => timers.delete(id), clearTimeout: (id: number) => timers.delete(id),
    },
    initialize(context) {
      const source = fs.readFileSync(path.join(root, 'src/bridge/ipc.ts'), 'utf8');
      const code = transformSync(source, { loader: 'ts', format: 'cjs', target: 'es2020' }).code;
      // Test-only accessor observes the real private pending Map; it does not
      // replace invoke, its third argument, abort listener, or response handling.
      const actual = vm.runInContext('(function(){ const module={exports:{}}; const exports=module.exports;\n' + code +
        '\nreturn {api:module.exports,ids:()=>Array.from(pending.keys())}; })()', context, { timeout: 1000 });
      ipc = actual.api; pendingIds = actual.ids;
      const powerSource = fs.readFileSync(path.join(root, 'src/bridge/powerLifecycleState.ts'), 'utf8');
      const powerCode = transformSync(powerSource, { loader: 'ts', format: 'cjs', target: 'es2020' }).code;
      const loadPower = vm.runInContext('(ipc=>{ const module={exports:{}}; const exports=module.exports; ' +
        'const require=name=>{if(name!=="./ipc")throw Error(name);return ipc;};\n' + powerCode + '\nreturn module.exports; })',context);
      powerApi = loadPower(ipc);
    },
    invoke: (command, args, options) => ipc.invoke(command, args, options),
    on: (event, handler) => ipc.on(event, handler),
    power: () => powerApi,
    ipc: () => ipc,
  };
  const exeDir = windowsPath('G:', 'Fixture', 'Session');
  const bridge = bridgeFixture(exeDir, [windowsPath(exeDir, 'CustomSteamLibrary', 'CustomSteamLibrary.exe')], {}, [], runtime);
  let stopParentPower: (() => void) | undefined;
  const requests = (kind: string) => messages.filter(m => key(m) === kind);
  const outstanding = (kind: string) => requests(kind).filter(m => !m.answered);
  const snapshot = () => ({ statusRequests: requests('status').length, peakPendingStatus, pendingStatus: pendingStatus(),
    localPending: pendingIds().length, intervalCallbacks, timers: [...timers.values()].filter(t => !t.handoff).length,
    statusTimer: bridge.hasStatusTimer(),
    enables: requests('enable').length, disables: requests('disable').length, launches: requests('launch').length,
    shows: requests('window.show').length, minimizes: requests('window.minimize').length,
    closed: events.filter(e => e.type === 'customSteamLibrary:closed').length,
    startupErrors: events.filter(e => e.type === 'customSteamLibrary:closed' && e.detail?.startupError).map(e => e.detail.startupError),
    conflicts: events.filter(e => e.type === 'customSteamLibrary:conflict').length, nativeEnabled });
  const advance = async (ms: number) => {
    // Real timer tasks run after the preceding microtask checkpoint.
    await flush();
    const end = now + ms;
    for (let turns = 0; ; ++turns) {
      if (turns > 10000) throw new Error('Virtual clock runaway');
      const next = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      now = next[1].at;
      if (next[1].repeat) { next[1].at += next[1].repeat; ++intervalCallbacks; } else timers.delete(next[0]);
      next[1].callback(); await flush();
    }
    now = end; await flush();
  };
  // Harness recovery between subcases; never counted as product cleanup proof.
  const reset = async () => {
    hold.clear(); faults.clear(); launchOk = true;
    queued.clear();
    for (let i = 0; i < 4; ++i) {
      for (const message of messages) if (!message.answered) reply(message);
      await flush();
    }
    const stopped = bridge.stop(); await flush(); await stopped;
    stopParentPower?.(); stopParentPower = undefined;
    ipc.rejectAllPending('fixture teardown'); await flush();
    timers.clear(); messages.length = 0; events.length = 0; intervalCallbacks = 0; peakPendingStatus = 0;
    bridge.diagnostics.length = 0;
    receipts.clear();
    browserDocument.visibilityState = 'hidden';
    now += 20000; hold.add('status');
    power = { ...initialPower };
    status = { configured: true, present: true, foreground: false, compatible: true, inputOwner: 'parent', pid: 77 };
  };
  return { bridge, flush, advance, reset, hold, faults, queued, reply, requests, outstanding, pendingStatus, snapshot,
    onReceiptAbort: (callback: () => void) => {
      assert(!!receiptReadSignal && !receiptReadSignal.aborted, 'active receipt reader for abort interleaving');
      receiptReadSignal?.addEventListener('abort', callback, { once: true });
    },
    completion: (receipt: number) => receiver!({ data: { event: 'customSteamLibrary.mutationCompleted', data: { ticket: receipt } } }),
    reconcilePower: () => powerApi.requestSharedPowerLifecycleReconcile('fixture'),
    async startParentPower(readmit = false) {
      stopParentPower = powerApi.onSharedPowerLifecycle((state: { notificationPending?: boolean }) => {
        if (readmit && state.notificationPending) {
          power = { ...power, notificationPending: false, publicationRevision: power.publicationRevision + 1 };
          receiver!({ data: { event: 'power.lifecycleChanged', data: { ...power } } });
        }
      });
      await flush();
    },
    retireParentPower: () => { stopParentPower?.(); stopParentPower = undefined; },
    status: (value: any) => { status = { ...status, ...value }; }, launchOk: (value: boolean) => { launchOk = value; },
    focus: () => browserWindow.dispatchEvent(new Event('focus')),
    visibility: (state: string) => { browserDocument.visibilityState = state; browserDocument.dispatchEvent(new Event('visibilitychange')); },
    owner: (owner: string) => receiver!({ data: { event: 'gamepad.input-owner', data: { owner } } }),
    nativePowerOnly: (next: Partial<typeof initialPower>) => {
      power = { ...power, ...next, publicationRevision: power.publicationRevision + 1 };
    },
    power: (next: Partial<typeof initialPower> & { notificationPending?: boolean }) => {
      power = { ...power, ...next, publicationRevision: power.publicationRevision + 1 };
      receiver!({ data: { event: 'power.lifecycleChanged', data: { ...power } } });
    },
    activeStatus: () => { const ids = new Set(pendingIds()); return requests('status').filter(m => ids.has(m.id)); },
    unexpected: () => ipc.invoke('fixture.unexpected-session-command'),
    pending: () => pendingIds().length };
}

const sessionResults: { name: string; passed: boolean; error?: string; behavior: ReturnType<ReturnType<typeof sessionFixture>['snapshot']> }[] = [];
async function checkSessionContracts(): Promise<void> {
  const f = sessionFixture(); // one real-IPC combination, one VM, virtual time only
  const check = async (name: string, run: () => Promise<void>, readmit = false) => {
    await f.reset();
    await f.startParentPower(readmit);
    let error: string | undefined;
    try { await run(); } catch (failure) {
      error = failure instanceof Error ? failure.message : String(failure);
      cases.push({ name: name + ': ' + error, passed: false });
    }
    sessionResults.push({ name, passed: !error, error, behavior: f.snapshot() });
  };
  const assertSuccessorContinues = async (label: string) => {
    f.hold.add('status');
    if (f.activeStatus().length === 0) await f.advance(2000);
    const active = f.activeStatus();
    assert(active.length === 1, label + ' successor has exactly one actual pending status read');
    f.reply(active[0]); await f.flush(); const before = f.snapshot();
    await f.advance(2000); const next = f.snapshot();
    assert(next.statusRequests === before.statusRequests + 1 && next.pendingStatus === 1 && next.timers === 1,
      label + ' successor keeps a single pending audit on its own cadence');
    await f.advance(250); const busy = f.snapshot();
    assert(busy.statusRequests === next.statusRequests && busy.peakPendingStatus === 1,
      label + ' successor slow read remains single-flight after old completion');
    assert(busy.shows === before.shows && busy.disables === before.disables && busy.closed === before.closed && busy.conflicts === before.conflicts,
      label + ' next polling slot publishes no old-session side effects');
  };
  await check('unknown-ipc-rejected', async () => {
    await rejects(() => f.unexpected(), 'session transport rejects an unknown IPC instead of inventing success');
    assert(f.pending() === 0, 'unknown IPC refusal leaves the actual pending Map empty');
  });
  await check('stale staging owner cannot stop the current library session', async () => {
    const staging = Symbol('staging');
    const unrelated = Symbol('unrelated');
    const launch = await f.bridge.launchOwned(staging);
    assert(launch.ok && f.snapshot().nativeEnabled, 'staging launch owns the enabled session');
    const before = f.snapshot().disables;
    await f.bridge.stopOwned(unrelated);
    assert(f.snapshot().disables === before && f.snapshot().nativeEnabled, 'wrong owner cannot dispatch session disable');
    await f.bridge.stopOwned(staging);
    assert(f.snapshot().disables === before + 1 && !f.snapshot().nativeEnabled, 'matching owner can return its session');
  });
  await check('launch-handoff-requires-the-new-foreground-window', async () => {
    f.status({ present: false, foreground: false });
    const launch = await f.bridge.launch();
    assert(launch.ok && f.snapshot().minimizes === 0, 'process receipt alone does not minimize YMCC');
    f.reply(f.activeStatus()[0]); await f.flush();
    assert(f.snapshot().minimizes === 0, 'absent child leaves YMCC visible');
    f.status({ present: true, foreground: true, pid: 88 });
    await f.advance(2000);
    f.reply(f.activeStatus()[0]); await f.flush();
    assert(f.snapshot().minimizes === 0, 'another child PID cannot complete the handoff');
    f.status({ pid: 77, foreground: false });
    await f.advance(2000);
    f.reply(f.activeStatus()[0]); await f.flush();
    assert(f.snapshot().minimizes === 0, 'background child cannot complete the handoff');
    f.status({ foreground: true });
    await f.advance(2000);
    f.reply(f.activeStatus()[0]); await f.flush();
    assert(f.snapshot().minimizes === 1, 'the confirmed foreground child completes the handoff');
    const wire = f.requests('window.minimize')[0].args;
    assert(wire.powerScope.join(':') === '3:1:2' && wire.powerPublicationRevision === 10,
      'minimize sends the exact publication and scope of the child status read');
    await f.advance(2000);
    f.reply(f.activeStatus()[0]); await f.flush();
    assert(f.snapshot().minimizes === 1, 'subsequent status reads do not replay the handoff');
  });
  await check('window-handoff-does-not-borrow-a-replacement-publication', async () => {
    f.status({ foreground: true });
    await f.bridge.launch(); await f.flush();
    const oldStatus = f.activeStatus()[0];
    f.power({});
    f.reply(oldStatus); await f.flush();
    assert(f.snapshot().minimizes === 0, 'old foreground reply cannot minimize against a replacement publication');
    await f.advance(2000);
    f.reply(f.activeStatus()[0]); await f.flush();
    assert(f.requests('window.minimize')[0]?.args.powerPublicationRevision === 11,
      'a new foreground read can hand off against its own publication');
    await f.advance(2000);
    f.hold.add('power.lifecycle');
    f.reply(f.activeStatus()[0], { present: false }); await f.flush();
    f.nativePowerOnly({});
    f.reply(f.outstanding('power.lifecycle')[0]); await f.flush();
    assert(f.snapshot().shows === 0 && f.snapshot().disables === 0,
      'a newer Native publication cannot authorize returning the window from an old absence');
    f.hold.delete('power.lifecycle');
    for (const commonRead of f.outstanding('power.lifecycle')) f.reply(commonRead);
    await f.advance(2000);
    f.retireParentPower();
    f.reply(f.activeStatus()[0], { present: false }); await f.flush();
    const wire = f.requests('window.show')[0]?.args;
    assert(wire?.powerScope.join(':') === '3:1:2' && wire.powerPublicationRevision === 12 && f.snapshot().closed === 1,
      'fresh confirmed absence returns the window even when the session owns the final power subscription');
  });
  await check('healthy-hidden-parent-reduces-reads', async () => {
    f.hold.delete('status'); await f.bridge.launch(); await f.advance(16000);
    assert(f.snapshot().statusRequests === 9 && f.snapshot().intervalCallbacks === 0, 'healthy hidden parent issues one initial read and eight audits in 16 seconds');
    assert(f.snapshot().peakPendingStatus === 1, 'normal watch has only one actual IPC pending status');
    await f.bridge.stop(); await f.flush();
    f.focus(); f.visibility('visible'); f.owner('yemancc'); await f.advance(2000);
    assert(f.pending() === 0 && f.snapshot().timers === 0 && f.snapshot().statusRequests === 9, 'stop retires timer, pending read and return hints');
  });
  await check('slow-read-one-pending', async () => {
    await f.bridge.launch(); await f.advance(2000);
    assert(f.snapshot().statusRequests === 1 && f.pendingStatus() === 1, 'slow startup read stays single-flight');
    assert(f.snapshot().intervalCallbacks === 0 && f.snapshot().timers === 1, 'only the IPC timeout stays armed during a slow read');
    f.reply(f.outstanding('status')[0]); await f.flush(); await f.advance(2000);
    assert(f.snapshot().statusRequests === 2 && f.snapshot().peakPendingStatus === 1, 'settled compatible read arms one audit');
  });
  await check('stop-cleans-real-pending-late-response', async () => {
    await f.bridge.launch(); await f.flush(); const old = f.outstanding('status')[0];
    await f.bridge.stop(); await f.flush();
    assert(f.pending() === 0, 'stop aborts the status through the actual invoke third argument');
    f.reply(old, { present: true, compatible: false, inputOwner: 'host' }); await f.flush();
    assert(f.snapshot().shows === 0 && f.snapshot().conflicts === 0 && f.snapshot().disables === 1, 'late transport response after stop has no side effects');
  });
  await check('resolved-before-stop-continuation', async () => {
    await f.bridge.launch(); await f.flush(); f.reply(f.outstanding('status')[0], { present: true, compatible: false, inputOwner: 'host' });
    const stopped = f.bridge.stop(); await f.flush(); await stopped;
    assert(f.snapshot().shows === 0 && f.snapshot().conflicts === 0 && f.snapshot().disables === 1, 'already resolved old status cannot publish or disable again after stop');
  });
  await check('replace-pending-watch', async () => {
    await f.bridge.launch(); await f.flush(); const old = f.outstanding('status')[0]; await f.bridge.launch(); await f.flush();
    assert(f.pendingStatus() === 1 && f.snapshot().timers === 1, 'replacement aborts old pending before installing one new watch');
    f.reply(old, { present: true, compatible: false, inputOwner: 'host' }); await f.flush();
    assert(f.snapshot().shows === 0 && f.snapshot().disables === 0 && f.snapshot().conflicts === 0, 'old status cannot disable the replacement session');
    await assertSuccessorContinues('replaced pending watch');
  });
  await check('ten-second-startup-grace', async () => {
    f.hold.delete('status'); f.status({ present: false }); await f.bridge.launch(); await f.advance(9999);
    assert(f.snapshot().closed === 0 && f.snapshot().disables === 0, 'missing child retains the full original ten-second startup grace');
    await f.advance(1);
    assert(f.snapshot().closed === 1 && f.snapshot().shows === 1 && f.snapshot().disables === 1, 'missing child closes once at the ten-second boundary');
    assert(f.pending() === 0 && f.snapshot().timers === 0, 'successful startup-timeout close retires pending and watch');
    assert(JSON.stringify(f.bridge.diagnostics) === JSON.stringify([{ where: 'custom-steam-library.open', message: 'window-not-observed; pid=77' }]),
      'startup without a window emits one sanitized observation');
    assert(f.snapshot().startupErrors.join('') === '未检测到自定义游戏库窗口，请重新打开。', 'missing window publishes one actionable failure after startup grace');
  });
  await check('return-hints-coalesce-and-verify', async () => {
    f.hold.delete('status'); await f.bridge.launch(); await f.advance(500);
    f.owner('custom-steam-library'); f.visibility('hidden'); await f.advance(125);
    assert(f.snapshot().statusRequests === 1, 'child ownership and hidden visibility do not request reads');
    f.focus(); f.visibility('visible'); f.owner('yemancc'); await f.advance(124);
    assert(f.snapshot().statusRequests === 1 && f.snapshot().closed === 0, 'return hints allow the child to finish closing');
    f.status({ present: false }); await f.advance(1);
    assert(f.snapshot().statusRequests === 2 && f.snapshot().closed === 1 && f.snapshot().shows === 1 && f.snapshot().disables === 1,
      'coalesced hints result in one verified close before the audit');
    assert(f.pending() === 0 && f.snapshot().timers === 0, 'successful close owns no resident watch or pending');
    assert(f.bridge.diagnostics.length === 0, 'normal open and close emit no launch failure');
    assert(f.snapshot().startupErrors.length === 0, 'normal close publishes no startup error');
  });
  await check('lost-return-hint-audit', async () => {
    f.hold.delete('status'); await f.bridge.launch(); await f.flush(); f.status({ present: false });
    await f.advance(1999);
    assert(f.snapshot().statusRequests === 1 && f.snapshot().closed === 0, 'without hints no fast heartbeat runs after admission');
    await f.advance(1);
    assert(f.snapshot().statusRequests === 2 && f.snapshot().closed === 1 && f.snapshot().shows === 1,
      'a lost hint still restores and closes on the first audit');
  });
  await check('return-arrives-during-read', async () => {
    f.hold.delete('status'); await f.bridge.launch(); await f.flush(); f.hold.add('status'); await f.advance(2000);
    f.owner('yemancc'); f.focus(); await f.advance(500);
    assert(f.snapshot().statusRequests === 2 && f.pendingStatus() === 1, 'return hints do not overtake an in-flight audit');
    f.hold.delete('status'); f.status({ present: false }); f.reply(f.activeStatus()[0], { present: true, compatible: true, inputOwner: 'parent' });
    await f.advance(0);
    assert(f.snapshot().statusRequests === 3 && f.snapshot().closed === 1 && f.snapshot().peakPendingStatus === 1,
      'a return observed during a stale audit gets one fresh read after it settles');
  });
  for (const [label, state] of [['incompatible', { compatible: false }], ['foreign-owner', { inputOwner: 'host' }], ['unknown-owner', { inputOwner: 'unknown' }]] as const) {
    await check(label + '-conflict', async () => {
      f.hold.delete('status'); f.status(state); await f.bridge.launch(); await f.flush();
      assert(f.snapshot().conflicts === 1 && f.snapshot().shows === 1 && f.snapshot().disables === 1, label + ' preserves the original present/compatible/inputOwner conflict');
      assert(f.pending() === 0 && f.snapshot().timers === 0, label + ' conflict retires its resident resources');
    });
  }
  await check('status-rejection-grace', async () => {
    f.hold.delete('status'); f.faults.add('status'); await f.bridge.launch(); await f.advance(9999);
    assert(f.snapshot().closed === 0, 'native status rejections before startup deadline do not fake child absence');
    await f.advance(1);
    assert(f.snapshot().closed === 1 && f.snapshot().disables === 1, 'native status rejection at deadline follows original close behavior');
  });
  await check('lost-status-response-bounded', async () => {
    await f.bridge.launch(); await f.advance(10000);
    assert(f.snapshot().statusRequests === 1 && f.snapshot().closed === 1, 'lost status response expires once at ten seconds without accumulating requests');
    assert(f.snapshot().startupErrors.join('') === '无法确认自定义游戏库的窗口状态，请重新打开。', 'lost status is not reported as an absent window');
    assert(f.pending() === 0 && f.snapshot().timers === 0, 'real IPC timeout and session close retire all pending and timers');
  });
  await check('coalesced-ready-retires-old-window-status', async () => {
    await f.bridge.launch(); await f.flush();
    const old = f.activeStatus()[0]; assert(!!old, 'old window status read is held');
    f.power({ suspendSerial: 2, observedNotificationSequence: 4 }); await f.advance(0);
    const successor = f.activeStatus()[0];
    const retired = !!successor && successor !== old;
    f.reply(old, { present: false }); await f.flush();
    const state = f.snapshot();
    assert(retired && state.statusRequests === 2 && state.pendingStatus === 1 && state.peakPendingStatus === 1,
      'coalesced Ready retires the old IPC and starts one present-scope read');
    assert(state.shows === 0 && state.disables === 0 && state.closed === 0, 'late absence cannot close the window session');
    f.reply(successor!); await f.flush();
    f.hold.delete('status'); f.status({ present: false }); await f.advance(2000);
    const ended = f.snapshot();
    assert(ended.closed === 1 && ended.disables === 1 && ended.shows === 1, 'fresh absence still returns the parent window once');
  });
  for (const kind of ['absence', 'conflict']) await check('native-suspend-before-broadcast-retires-' + kind, async () => {
    await f.bridge.launch(); await f.flush(); f.reply(f.activeStatus()[0]);
    await f.advance(2000); const old = f.activeStatus()[0];
    assert(!!old, 'one pre-suspend status reply is held');
    f.nativePowerOnly({ phase: 'suspended', hardwareWritesAllowed: false, suspendSerial: 2, observedNotificationSequence: 3 });
    f.reply(old, kind === 'absence' ? { present: false } : { present: true, compatible: false, inputOwner: 'host' });
    await f.flush();
    let observed = f.snapshot();
    assert(observed.closed === 0 && observed.conflicts === 0 && observed.shows === 0 && observed.disables === 0,
      'old terminal status cannot close the session before the suspend broadcast');
    f.power({ phase: 'ready', hardwareWritesAllowed: true, generation: 4, observedNotificationSequence: 4 });
    await f.flush(); f.reply(f.activeStatus()[0], { present: false }); await f.flush();
    observed = f.snapshot();
    assert(observed.closed === 1 && observed.disables === 1 && observed.shows === 1,
      'current Ready and confirmed absence close the session exactly once');
  });
  await check('failed-terminal-power-read-keeps-the-original-audit', async () => {
    await f.bridge.launch(); await f.flush(); f.reply(f.activeStatus()[0]);
    await f.advance(2000);
    f.hold.add('power.lifecycle');
    f.reply(f.activeStatus()[0], { present: false }); await f.flush();
    const firstPower = f.outstanding('power.lifecycle');
    assert(firstPower.length === 1, 'terminal status must await a fresh public confirmation');
    f.reply(firstPower[0], undefined, 'temporary power read failure'); await f.flush();
    assert(f.snapshot().shows === 0 && f.snapshot().disables === 0 && f.snapshot().closed === 0,
      'failed public confirmation cannot close the session');
    f.hold.delete('power.lifecycle');
    await f.advance(2000);
    assert(f.activeStatus().length === 1, 'the existing audit resumes without another public notification');
    f.reply(f.activeStatus()[0], { present: false }); await f.flush();
    assert(f.snapshot().shows === 1 && f.snapshot().disables === 1 && f.snapshot().closed === 1,
      'fresh absence with confirmed power closes once');
    await f.advance(4000);
    assert(f.snapshot().statusRequests === 3 && f.snapshot().timers === 0,
      'closing retires the audit rather than starting a second recovery loop');
  });

  await check('unordered-terminal-power-read-keeps-the-session', async () => {
    await f.bridge.launch(); await f.flush(); f.reply(f.activeStatus()[0]);
    await f.advance(2000);
    f.hold.add('power.lifecycle');
    f.reply(f.activeStatus()[0], { present: false }); await f.flush();
    const reads = f.outstanding('power.lifecycle');
    assert(reads.length === 1, 'terminal absence is waiting for its power read');
    f.reply(reads[0], { known: true, phase: 'ready', generation: 3, suspendSerial: 1,
      observedNotificationSequence: 2, hardwareWritesAllowed: true }); await f.flush();
    assert(f.snapshot().closed === 0 && f.snapshot().shows === 0 && f.snapshot().disables === 0,
      'Ready without a publication revision cannot close the session');
    f.hold.delete('power.lifecycle'); await f.advance(2000);
    f.reply(f.activeStatus()[0], { present: false }); await f.flush();
    assert(f.snapshot().closed === 1 && f.snapshot().shows === 1 && f.snapshot().disables === 1,
      'the original audit closes once after an ordered Ready read');
  });

  await check('suspend-retires-audit-until-confirmed-ready', async () => {
    await f.bridge.launch(); await f.flush(); f.reply(f.activeStatus()[0]);
    await f.advance(2000); const held = f.activeStatus()[0];
    assert(!!held, 'there is an established child and one held audit');
    f.power({ phase: 'suspending', hardwareWritesAllowed: false, suspendSerial: 2, observedNotificationSequence: 3 });
    f.focus(); f.visibility('visible'); f.owner('yemancc'); await f.advance(11000);
    const heldState = f.snapshot();
    assert(heldState.pendingStatus === 0 && !heldState.statusTimer && heldState.statusRequests === 2 && heldState.disables === 0,
      'no status timer, IPC, or disable survives the closed power gate');
    f.power({ phase: 'ready', hardwareWritesAllowed: true, generation: 4, observedNotificationSequence: 4 }); await f.advance(0);
    f.reply(held, { present: true, compatible: false, inputOwner: 'host' }); await f.flush();
    const state = f.snapshot();
    assert(state.statusRequests === 3 && state.pendingStatus === 1 && state.conflicts === 0 && state.disables === 0,
      'Ready starts one new audit and ignores the old conflict');
  });
  await check('wake-transport-failure-is-not-child-exit', async () => {
    await f.bridge.launch(); await f.flush();
    const old = f.activeStatus()[0]; assert(!!old, 'startup observation was interrupted before the first reply');
    f.power({ phase: 'suspended', hardwareWritesAllowed: false, suspendSerial: 2, observedNotificationSequence: 3 });
    await f.advance(12000);
    f.hold.delete('status'); f.faults.add('status');
    f.power({ phase: 'ready', hardwareWritesAllowed: true, generation: 4, observedNotificationSequence: 4 }); await f.advance(0);
    const failed = f.snapshot();
    assert(failed.statusRequests === 2 && failed.closed === 0 && failed.disables === 0 && failed.shows === 0 && failed.timers === 1,
      'failed post-wake startup observation is unknown even after the original deadline');
    f.faults.delete('status'); await f.advance(2000);
    const recovered = f.snapshot();
    assert(recovered.statusRequests === 3 && recovered.closed === 0 && recovered.nativeEnabled && recovered.timers === 1,
      'startup observation recovers on the existing audit cadence');
  });
  for (const reason of ['stop', 'closed', 'conflict']) {
    await check('reopen-during-' + reason + '-disable', async () => {
      f.hold.delete('status'); await f.bridge.launch(); await f.flush(); f.hold.add('disable');
      let stopped: Promise<void> | undefined;
      if (reason === 'stop') { stopped = f.bridge.stop(); await f.flush(); }
      else { f.status(reason === 'closed' ? { present: false } : { compatible: false }); f.focus(); await f.advance(250); }
      const disable = f.outstanding('disable')[0];
      assert(!!disable, reason + ' has an actual unacknowledged native disable');
      f.status({ present: true, compatible: true });
      const reopened = f.bridge.launch(); await f.flush();
      assert(f.snapshot().enables === 1 && f.snapshot().launches === 1, 'new enable and launch wait for the dispatched ' + reason + ' disable');
      f.hold.delete('disable'); f.reply(disable); await f.flush(); if (stopped) await stopped; await reopened; await f.flush();
      assert(f.snapshot().nativeEnabled && f.snapshot().timers === 1, 'old ' + reason + ' disable completion cannot clear the replacement watch');
      assert(f.snapshot().closed === 0 && f.snapshot().conflicts === 0, 'old ' + reason + ' completion cannot publish against replacement');
      await assertSuccessorContinues('old ' + reason + ' disable');
    });
  }
  await check('stop-before-enable-dispatch', async () => {
    const launching = f.bridge.launch(); const stopped = f.bridge.stop(); await f.flush(); await stopped;
    const result = await launching;
    assert(!result.ok && f.snapshot().enables === 0 && f.snapshot().launches === 0, 'superseded queued launch never dispatches enable or shell.hidden');
  });
  await check('old-enable-rejection-after-replacement', async () => {
    f.hold.add('enable'); const old = f.bridge.launch().then(v => v, () => ({ ok: false })); await f.flush();
    const enable = f.outstanding('enable')[0]; const current = f.bridge.launch(); await f.flush();
    assert(f.snapshot().enables === 1, 'new launch waits for the old enable acknowledgement');
    f.hold.delete('enable'); f.reply(enable, undefined, 'fixture rejected old enable'); await f.flush();
    assert(!(await old).ok && (await current).ok, 'old enable rejection cannot fail the new launch');
    assert(f.snapshot().disables === 0 && f.snapshot().nativeEnabled && f.snapshot().timers === 1, 'stale launch catch cannot stop the newer session');
  });
  await check('old-pid-response-after-new-session', async () => {
    f.hold.add('pid'); const old = f.bridge.launch(); await f.flush(); const pid = f.outstanding('pid')[0];
    f.hold.delete('pid'); const current = f.bridge.launch(); await f.flush(); await current;
    f.reply(pid, 12); await f.flush();
    assert(!(await old).ok && f.snapshot().launches === 1 && f.snapshot().minimizes === 0, 'stale launch cannot create a child or minimize after its delayed pid');
  });
  await check('old-shell-launch-already-dispatched', async () => {
    f.hold.add('launch'); const old = f.bridge.launch(); await f.flush(); const launch = f.outstanding('launch')[0];
    const current = f.bridge.launch(); await f.flush();
    assert(f.snapshot().enables === 1 && f.snapshot().launches === 1, 'replacement waits for an already dispatched shell launch receipt');
    f.hold.delete('launch'); f.reply(launch); await f.flush();
    assert(!(await old).ok && (await current).ok && f.snapshot().minimizes === 0, 'old shell receipt cannot publish success or minimize the replacement');
  });
  await check('power-advance-retires-queued-enable', async () => {
    f.hold.add('enable');
    const first = f.bridge.launch(); await f.flush();
    const enable = f.outstanding('enable')[0];
    assert(enable?.args.powerScope?.join(':') === '3:1:2', 'dispatched enable carries the original public scope');
    const queued = f.bridge.launch(); await f.flush();
    f.power({ suspendSerial: 2, observedNotificationSequence: 4 }); await f.flush();
    f.hold.delete('enable'); f.reply(enable, undefined, 'power policy write scope expired'); await f.flush();
    assert(!(await first).ok && !(await queued).ok && f.snapshot().enables === 1 && f.snapshot().launches === 0,
      'a new boundary retires the queued old click without sending either mutation');
    f.hold.add('launch'); const fresh = f.bridge.launch(); await f.flush();
    const launch = f.outstanding('launch')[0];
    assert(launch?.args.powerScope?.join(':') === '3:2:4', 'fresh explicit launch carries the new public scope');
    assert(launch?.args.args?.includes('--workspace-launch-scope=3:2:4'), 'child argv carries the same original scope as shell admission');
    f.hold.delete('launch'); f.reply(launch); await f.flush();
    assert((await fresh).ok && f.snapshot().launches === 1 && f.snapshot().minimizes === 0,
      'settled old enable leaves the current launch path usable');
  });
  await check('power-advance-retires-parent-pid-read-before-launch', async () => {
    f.hold.add('pid');
    let oldDone = false;
    const old = f.bridge.launch().then(result => { oldDone = true; return result; });
    await f.flush(); const pid = f.outstanding('pid')[0];
    assert(!!pid && f.snapshot().enables === 1 && f.snapshot().launches === 0, 'PID lookup begins after one accepted enable');
    f.power({ suspendSerial: 2, observedNotificationSequence: 4 }); await f.flush();
    const beforeLateReply = { settled: oldDone, pending: f.pending(), disables: f.snapshot().disables };
    f.reply(pid, 12); await f.flush(); const result = await old;
    assert(beforeLateReply.settled && beforeLateReply.pending === 0 && beforeLateReply.disables === 1 && !result.ok &&
      f.snapshot().launches === 0 && f.snapshot().minimizes === 0, 'old PID wait retires before the late response with zero shell dispatch');
    f.hold.delete('pid'); const fresh = await f.bridge.launch(); await f.flush();
    assert(fresh.ok && f.snapshot().launches === 1 && f.snapshot().minimizes === 0, 'new explicit launch succeeds once in the current scope without an unconfirmed handoff');
  });
  await check('power-advance-does-not-replay-an-issued-child-launch', async () => {
    f.hold.add('launch'); const old = f.bridge.launch(); await f.flush(); const issued = f.outstanding('launch')[0];
    assert(!!issued && f.snapshot().launches === 1, 'one child launch is already dispatched before power changes');
    f.power({ suspendSerial: 2, observedNotificationSequence: 4 }); await f.flush();
    f.reply(issued); const result = await old; await f.flush();
    const current = f.snapshot();
    assert(result.ok && current.launches === 1 && current.disables === 0 && current.minimizes === 0 && current.pendingStatus === 1,
      'issued child receipt establishes observation without replay or stale parent minimize');
  });
  await check('power-advance-lost-launch-reply-does-not-lock-renderer', async () => {
    f.hold.add('launch');
    let done = false;
    const first = f.bridge.launch().then(() => { done = true; }, () => { done = true; });
    await f.flush();
    assert(f.snapshot().launches === 1, 'one launch has been posted');
    f.power({ suspendSerial: 2, observedNotificationSequence: 4 });
    await f.advance(10000);
    const bounded = done;
    const sends = f.snapshot();
    // Let the old fixture tear down even when the production queue is locked.
    const outstanding = f.outstanding('launch')[0];
    if (outstanding) f.reply(outstanding);
    f.hold.delete('launch'); await first; await f.flush();
    assert(bounded && sends.launches === 1 && sends.minimizes === 0,
      'loss of a launch acknowledgement cannot lock the renderer or replay the launch');
  });
  await check('power-advance-lost-disable-reply-does-not-lock-renderer', async () => {
    await f.bridge.launch(); await f.flush(); f.hold.add('disable');
    let done = false;
    const stopping = f.bridge.stop().then(() => { done = true; }, () => { done = true; });
    await f.flush();
    assert(f.snapshot().disables === 1, 'one stop has been posted');
    f.power({ suspendSerial: 2, observedNotificationSequence: 4 });
    await f.advance(10000);
    const bounded = done;
    const outstanding = f.outstanding('disable')[0];
    if (outstanding) f.reply(outstanding);
    f.hold.delete('disable'); await stopping; await f.flush();
    assert(bounded, 'loss of a stop acknowledgement cannot keep the session queue locked');
  });
  await check('read-back-executed-launch-after-wake', async () => {
    f.hold.add('launch');
    const first = f.bridge.launch(); await f.flush();
    const launch = f.outstanding('launch')[0];
    f.reply(launch, { ok: true, pid: 77 }, undefined, false);
    f.power({ suspendSerial: 2, observedNotificationSequence: 4 });
    await f.advance(4000);
    const result = await first;
    assert(result.ok && result.pid === 77 && f.snapshot().launches === 1 && f.snapshot().minimizes === 0 && f.pendingStatus() === 1,
      'retained completion rejoins the original child in the new scope without replay or focus handoff');
  });
  await check('late-completion-during-first-receipt-read', async () => {
    f.hold.add('launch'); f.hold.add('customSteamLibrary.settleMutation');
    const first = f.bridge.launch(); await f.flush();
    const launch = f.outstanding('launch')[0]; const mutationTicket = launch.args.mutationTicket;
    f.power({ suspendSerial: 2, observedNotificationSequence: 4 });
    await f.advance(4000);
    const read = f.outstanding('customSteamLibrary.settleMutation')[0];
    assert(!!read, 'first bounded receipt read is in flight');
    f.reply(launch, { ok: true, pid: 77 }, undefined, false);
    f.completion(mutationTicket); await f.flush();
    f.hold.delete('customSteamLibrary.settleMutation');
    f.reply(read, { ticket: mutationTicket, state: 'running' });
    await first; await f.flush();
    assert(f.requests('customSteamLibrary.settleMutation').length === 2 && f.snapshot().launches === 1 &&
      f.snapshot().minimizes === 0 && f.pendingStatus() === 1, 'completion owns one follow-up after the stale running response');
  });
  await check('missing-completion-notification-recovers-the-original-launch', async () => {
    f.hold.add('launch');
    const first = f.bridge.launch(); await f.flush();
    const launch = f.outstanding('launch')[0];
    f.power({ suspendSerial: 2, observedNotificationSequence: 4 }); await f.advance(4000);
    assert(!(await first).ok && f.pendingStatus() === 0, 'running ticket remains unconfirmed');
    f.reply(launch, { ok: true, pid: 77 }, undefined, false);
    await f.advance(1000);
    const receipts = f.requests('customSteamLibrary.settleMutation');
    assert(receipts.length === 2 && receipts.every(read => read.args.mutationTicket === launch.args.mutationTicket),
      'bounded readback must recover the same ticket without a completion notification');
    assert(f.snapshot().launches === 1 && f.snapshot().minimizes === 0 && f.pendingStatus() === 1,
      'recovery rejoins the existing child once without launching or minimizing again');
  });
  await check('missing-completion-rechecks-pause-and-exhaust', async () => {
    f.hold.add('launch');
    const first = f.bridge.launch(); await f.flush();
    f.power({ suspendSerial: 2, observedNotificationSequence: 4 }); await f.advance(4000);
    assert(!(await first).ok, 'running launch is still unconfirmed');
    const receiptCount = () => f.requests('customSteamLibrary.settleMutation').length;
    f.power({ phase: 'suspending', hardwareWritesAllowed: false, suspendSerial: 3, observedNotificationSequence: 5 });
    await f.advance(10000);
    assert(receiptCount() === 1, 'sleep cancels the pending receipt timer');
    f.power({ phase: 'ready', hardwareWritesAllowed: true, observedNotificationSequence: 6 }); await f.flush();
    assert(receiptCount() === 2, 'current Ready checks the original ticket');
    for (const delay of [1000, 2000, 4000]) await f.advance(delay);
    assert(receiptCount() === 5, 'exactly three timed rechecks follow the event-driven read');
    await f.advance(60000);
    assert(receiptCount() === 5 && f.snapshot().launches === 1 && f.snapshot().disables === 0,
      'exhausted observation never fabricates a terminal receipt or repeats the mutation');
    f.power({ publicationRevision: 20, observedNotificationSequence: 7 }); await f.flush();
    const afterSameSuspend = receiptCount();
    await f.advance(1000);
    assert(receiptCount() === afterSameSuspend, 'a notification in the same suspend does not refill timed rechecks');
    f.power({ suspendSerial: 4, observedNotificationSequence: 8, publicationRevision: 21 }); await f.flush();
    const afterMergedWake = receiptCount();
    assert(afterMergedWake === afterSameSuspend + 1, 'merged Ready checks the original ticket immediately');
    const launch = f.outstanding('launch')[0];
    f.reply(launch, { ok: true, pid: 77 }, undefined, false);
    await f.advance(1000);
    const rechecks = f.requests('customSteamLibrary.settleMutation');
    assert(receiptCount() === afterMergedWake + 1 && rechecks.every(read => read.args.mutationTicket === launch.args.mutationTicket) &&
      f.snapshot().launches === 1 && f.snapshot().disables === 0 && f.snapshot().minimizes === 0 && f.pendingStatus() === 1,
      'a later suspend restores bounded observation of the original ticket without replaying launch');
  });
  await check('reentrant-ready-does-not-renew-the-same-mutation-budget', async () => {
    f.hold.add('launch');
    const first = f.bridge.launch(); await f.flush();
    f.power({ suspendSerial: 2, observedNotificationSequence: 4 }); await f.advance(4000);
    assert(!(await first).ok, 'the original launch retains an unconfirmed receipt');
    f.hold.add('customSteamLibrary.settleMutation');
    await f.advance(1000);
    f.onReceiptAbort(() => {
      f.hold.delete('customSteamLibrary.settleMutation');
      f.power({ suspendSerial: 4, observedNotificationSequence: 6 });
    });
    f.power({ suspendSerial: 3, observedNotificationSequence: 5 });
    await f.flush();
    for (const delay of [1000, 2000, 4000]) await f.advance(delay);
    const count = f.requests('customSteamLibrary.settleMutation').length;
    f.power({ suspendSerial: 4, observedNotificationSequence: 7 }); await f.flush();
    await f.advance(10000);
    assert(f.requests('customSteamLibrary.settleMutation').length === count + 1,
      'a same-suspend notification may read once but cannot rearm the exhausted timer budget');
    assert(f.snapshot().launches === 1, 'no replay of the original launch');
  });
  await check('same-scope-ready-recheck-recovers-exhausted-launch', async () => {
    f.hold.add('launch');
    const first = f.bridge.launch(); await f.flush();
    const launch = f.outstanding('launch')[0];
    await f.advance(4000);
    assert(!(await first).ok, 'launch timeout leaves an outstanding ticket');
    for (const delay of [1000, 2000, 4000]) await f.advance(delay);
    const count = () => f.requests('customSteamLibrary.settleMutation').length;
    const before = count();
    await f.advance(60000);
    assert(count() === before && before > 0, 'original timed receipt budget has stopped');
    f.reply(launch, { ok: true, pid: 77 }, undefined, false);
    f.reconcilePower(); await f.flush();
    assert(count() === before + 1 && f.requests('customSteamLibrary.settleMutation').at(-1)?.args.mutationTicket === launch.args.mutationTicket &&
      f.snapshot().launches === 1 && f.snapshot().minimizes === 0 && f.pendingStatus() === 1,
      'same-scope public confirmation settles the original ticket and rejoins without replay');
    f.reconcilePower(); await f.flush();
    assert(count() === before + 1, 'duplicate confirmation does not query a settled ticket');
  });
  await check('early-ready-recheck-survives-last-timed-ticket-read', async () => {
    f.hold.add('launch');
    const first = f.bridge.launch(); await f.flush();
    const launch = f.outstanding('launch')[0];
    await f.advance(4000);
    assert(!(await first).ok, 'launch remains unconfirmed before the timed budget finishes');
    for (const delay of [1000, 2000]) await f.advance(delay);
    const count = () => f.requests('customSteamLibrary.settleMutation').length;
    const before = count();
    f.reconcilePower(); await f.flush();
    assert(count() === before, 'early Ready preserves the remaining timed attempt');
    f.hold.add('customSteamLibrary.settleMutation');
    await f.advance(4000);
    const read = f.outstanding('customSteamLibrary.settleMutation').at(-1)!;
    f.hold.delete('customSteamLibrary.settleMutation');
    f.reply(launch, { ok: true, pid: 77 }, undefined, false);
    f.reply(read, { ticket: launch.args.mutationTicket, state: 'running' });
    await f.flush();
    assert(count() === before + 2 && f.pendingStatus() === 1 && f.snapshot().launches === 1 && f.snapshot().minimizes === 0,
      'early Ready earns one final read of the original ticket after the last stale reply');
  });
  await check('exhausted-ticket-ready-recheck-is-bounded-and-revocable', async () => {
    f.hold.add('launch');
    const first = f.bridge.launch(); await f.flush();
    const launch = f.outstanding('launch')[0];
    await f.advance(4000);
    assert(!(await first).ok, 'launch remains unconfirmed');
    for (const delay of [1000, 2000, 4000]) await f.advance(delay);
    const count = () => f.requests('customSteamLibrary.settleMutation').length;
    const before = count();
    f.hold.add('customSteamLibrary.settleMutation');
    f.reconcilePower(); await f.flush();
    const read = f.outstanding('customSteamLibrary.settleMutation').at(-1)!;
    f.reconcilePower(); await f.flush();
    assert(count() === before + 1, 'repeat Ready readback does not queue a second ticket query');
    f.power({ phase: 'suspending', hardwareWritesAllowed: false, suspendSerial: 2, observedNotificationSequence: 3 });
    await f.flush();
    f.reply(read, { ticket: launch.args.mutationTicket, state: 'completed', outcome: { result: { ok: true, pid: 77 } } });
    await f.flush();
    assert(count() === before + 1 && f.pendingStatus() === 0 && f.snapshot().launches === 1,
      'new suspend revokes the in-flight read and its late reply cannot attach or relaunch');
    f.hold.delete('customSteamLibrary.settleMutation');
    f.reply(launch, { ok: true, pid: 77 }, undefined, false);
    f.power({ phase: 'ready', hardwareWritesAllowed: true, generation: 4, observedNotificationSequence: 4 });
    await f.flush();
    assert(count() === before + 2 && f.pendingStatus() === 1 && f.snapshot().launches === 1,
      'new Ready rejoins the original launch after the revoked read');
  });
  await check('merged-ready-replaces-held-mutation-receipt', async () => {
    f.hold.add('launch'); f.hold.add('customSteamLibrary.settleMutation');
    const first = f.bridge.launch(); await f.flush();
    const launch = f.outstanding('launch')[0];
    const ticket = launch.args.mutationTicket;
    await f.advance(4000);
    const old = f.outstanding('customSteamLibrary.settleMutation')[0];
    assert(!!old, 'original ticket read is pending');
    f.reply(launch, { ok: true, pid: 77 }, undefined, false);
    f.hold.delete('customSteamLibrary.settleMutation');
    f.power({ suspendSerial: 2, observedNotificationSequence: 4 }); await f.flush();
    const reads = f.requests('customSteamLibrary.settleMutation');
    assert(reads.length === 2 && reads.every(read => read.args.mutationTicket === ticket) && f.pendingStatus() === 1,
      'merged Ready settles the original ticket without waiting for the old read');
    f.reply(old, { ticket, state: 'retired' }); await first; await f.flush();
    assert(f.snapshot().launches === 1 && f.snapshot().enables === 1 && f.snapshot().disables === 0 &&
      f.snapshot().minimizes === 0 && f.pendingStatus() === 1, 'late receipt cannot replay launch or close the recovered child');
  });
  await check('launch-timeout-during-suspend-defers-receipt-until-ready', async () => {
    f.hold.add('launch');
    const first = f.bridge.launch(); await f.flush();
    const launch = f.outstanding('launch')[0];
    f.power({ phase: 'suspending', hardwareWritesAllowed: false, suspendSerial: 2, observedNotificationSequence: 3 });
    await f.advance(4000);
    assert(!(await first).ok && f.requests('customSteamLibrary.settleMutation').length === 0,
      'mutation timeout during Suspend must keep the ticket without reading it');
    await f.bridge.stop();
    assert(f.requests('customSteamLibrary.settleMutation').length === 0 && f.snapshot().disables === 0,
      'Stop retains intent without racing the unresolved launch during Suspend');
    f.reply(launch, { ok: true, pid: 77 }, undefined, false);
    f.power({ phase: 'ready', hardwareWritesAllowed: true, generation: 4, observedNotificationSequence: 4 });
    await f.flush();
    const reads = f.requests('customSteamLibrary.settleMutation');
    assert(reads.length === 1 && reads[0].args.mutationTicket === launch.args.mutationTicket &&
      f.snapshot().launches === 1 && f.snapshot().disables === 1 && f.pendingStatus() === 0,
      'Ready reconciles the original ticket and applies the retained Stop once');
  });
  await check('suspend-retires-mutation-read-without-losing-ticket', async () => {
    f.hold.add('launch'); f.hold.add('customSteamLibrary.settleMutation');
    const first = f.bridge.launch(); await f.flush();
    const launch = f.outstanding('launch')[0];
    const ticket = launch.args.mutationTicket;
    await f.advance(4000);
    const old = f.outstanding('customSteamLibrary.settleMutation')[0];
    assert(!!old, 'original mutation ticket has a held receipt read');
    f.power({ phase: 'suspending', hardwareWritesAllowed: false, suspendSerial: 2, observedNotificationSequence: 3 });
    await f.flush();
    assert(f.pending() === 0 && f.requests('customSteamLibrary.settleMutation').length === 1 && f.pendingStatus() === 0,
      'suspend retires the old IPC wait without opening another receipt read or status watch');
    f.reply(old, { ticket, state: 'retired' });
    f.reply(launch, { ok: true, pid: 77 }, undefined, false);
    f.hold.delete('customSteamLibrary.settleMutation');
    f.power({ phase: 'ready', hardwareWritesAllowed: true, generation: 4, observedNotificationSequence: 4 });
    await first; await f.flush();
    const reads = f.requests('customSteamLibrary.settleMutation');
    assert(reads.length === 2 && reads.every(read => read.args.mutationTicket === ticket) && f.pendingStatus() === 1 &&
      f.snapshot().launches === 1 && f.snapshot().enables === 1 && f.snapshot().disables === 0 && f.snapshot().minimizes === 0,
      'current Ready recovers only the original ticket and attaches without replay or focus transfer');
  });
  await check('new-suspend-retires-queued-mutation-recovery', async () => {
    f.hold.add('launch');
    const first = f.bridge.launch(); await f.flush();
    const launch = f.outstanding('launch')[0];
    const ticket = launch.args.mutationTicket;
    await f.advance(4000); await first;
    const before = f.requests('customSteamLibrary.settleMutation').length;
    assert(before === 1 && f.pendingStatus() === 0, 'unconfirmed native launch retains a ticket for a later recovery');
    f.power({ suspendSerial: 2, observedNotificationSequence: 4 });
    f.power({ phase: 'suspending', hardwareWritesAllowed: false, suspendSerial: 3, observedNotificationSequence: 5 });
    await f.flush();
    assert(f.requests('customSteamLibrary.settleMutation').length === before && f.pendingStatus() === 0,
      'a newer suspension disarms the queued recovery before it posts IPC');
    f.reply(launch, { ok: true, pid: 77 }, undefined, false);
    f.completion(ticket); await f.flush();
    assert(f.requests('customSteamLibrary.settleMutation').length === before && f.pendingStatus() === 0,
      'a completion hint while suspended does not reopen the automatic read');
    f.power({ phase: 'ready', hardwareWritesAllowed: true, generation: 4, observedNotificationSequence: 6 });
    await f.flush();
    const reads = f.requests('customSteamLibrary.settleMutation');
    assert(reads.length === before + 1 && reads.every(read => read.args.mutationTicket === ticket) && f.pendingStatus() === 1 &&
      f.snapshot().launches === 1 && f.snapshot().disables === 0 && f.snapshot().minimizes === 0,
      'the newest Ready reads the original ticket once and rejoins the existing child');
  });
  await check('read-back-retires-queued-launch-before-reopen', async () => {
    f.queued.add('launch'); f.hold.add('launch');
    const first = f.bridge.launch(); await f.flush(); const old = f.outstanding('launch')[0];
    f.power({ suspendSerial: 2, observedNotificationSequence: 4 }); await f.advance(4000);
    assert(!(await first).ok && f.snapshot().minimizes === 0 && f.snapshot().disables === 1,
      'a queued ticket is retired and the already enabled session is cleaned up');
    f.queued.delete('launch'); f.hold.delete('launch');
    const second = await f.bridge.launch(); f.reply(old); await f.flush();
    assert(second.ok && f.snapshot().launches === 2 && f.snapshot().minimizes === 0 && f.pendingStatus() === 1,
      'fresh launch after queued retirement survives the late old reply');
  });
  await check('stop-wins-over-late-recovered-launch', async () => {
    f.hold.add('launch');
    const first = f.bridge.launch(); await f.flush(); const launch = f.outstanding('launch')[0];
    f.power({ suspendSerial: 2, observedNotificationSequence: 4 }); await f.advance(4000);
    assert(!(await first).ok && f.snapshot().launches === 1, 'running launch leaves a bounded unconfirmed result');
    await f.bridge.stop(); await f.flush();
    assert(f.snapshot().disables === 0, 'stop does not race unknown native execution');
    f.reply(launch, { ok: true, pid: 77 }, undefined, false); f.completion(launch.args.mutationTicket); await f.flush();
    assert(f.snapshot().disables === 1 && f.pendingStatus() === 0 && f.snapshot().minimizes === 0,
      'confirmed completion resumes stop only, without reattaching the child');
  });
  await check('same-scope-readmission-retires-old-status', async () => {
    await f.bridge.launch(); await f.flush();
    const old = f.activeStatus()[0];
    f.power({}); await f.flush();
    assert(!!old && f.activeStatus()[0] === old && f.snapshot().statusRequests === 1,
      'metadata-only publication keeps the current status read');
    f.power({ notificationPending: true }); await f.flush();
    const next = f.activeStatus()[0];
    f.reply(old, { present: false }); await f.flush();
    assert(!!next && next !== old && f.activeStatus()[0] === next && f.snapshot().peakPendingStatus === 1 &&
      f.snapshot().closed === 0 && f.snapshot().disables === 0 && f.snapshot().launches === 1,
      'same-scope readmission replaces the pending audit and ignores late absence');
  }, true);
  await check('publication-only change retires launch preparation without blocking cleanup', async () => {
    f.hold.add('pid');
    const launch = f.bridge.launch(); await f.flush();
    const pid = f.outstanding('pid')[0];
    f.power({}); await f.flush();
    f.reply(pid, 12); await f.flush();
    assert(!(await launch).ok && f.snapshot().launches === 0 && f.snapshot().disables === 1,
      'revision-only Ready cannot authorize an older library launch');
    f.hold.delete('pid');
    assert((await f.bridge.launch()).ok && f.snapshot().launches === 1,
      'an explicit fresh launch remains available');
  });
  await check('a created child with a retired publication keeps its watch but cannot hand off the window', async () => {
    f.hold.add('launch');
    const launching = f.bridge.launch(); await f.flush();
    const enable = f.requests('enable').at(-1);
    const launch = f.outstanding('launch')[0];
    assert(enable?.args.powerPublicationRevision === 10 && launch?.args.powerPublicationRevision === 10,
      'enable and launch are bound to the same original publication');
    f.power({}); await f.flush();
    f.reply(launch, { ok: true, pid: 77 }); await f.flush();
    assert((await launching).ok && f.snapshot().launches === 1 && f.snapshot().disables === 0 && f.snapshot().minimizes === 0,
      'a late confirmed creation is retained without replay, disable or a window handoff');
  });
  await check('same-scope-readmission-retires-launch-preparation', async () => {
    f.hold.add('pid');
    const launch = f.bridge.launch(); await f.flush();
    const pid = f.outstanding('pid')[0];
    assert(!!pid && f.snapshot().enables === 1, 'parent PID lookup is pending after enable');
    f.power({ notificationPending: true }); await f.flush();
    f.reply(pid, 12); await f.flush();
    assert(!(await launch).ok && f.snapshot().launches === 0 && f.snapshot().disables === 1,
      'same-scope readmission cannot authorize an old unsubmitted launch');
    f.hold.delete('pid');
    assert((await f.bridge.launch()).ok && f.snapshot().launches === 1,
      'a new click uses the current admission exactly once');
  }, true);
  await check('same-scope-readmission-rechecks-original-ticket', async () => {
    f.hold.add('launch');
    const first = f.bridge.launch(); await f.flush();
    const launch = f.outstanding('launch')[0];
    await f.advance(4000);
    assert(!(await first).ok && f.snapshot().launches === 1, 'unconfirmed launch leaves its original ticket pending');
    const before = f.requests('customSteamLibrary.settleMutation').length;
    f.reply(launch, { ok: true, pid: 77 }, undefined, false);
    f.power({ notificationPending: true }); await f.flush();
    const reads = f.requests('customSteamLibrary.settleMutation');
    assert(reads.length === before + 1 && reads.at(-1)?.args.mutationTicket === launch.args.mutationTicket &&
      f.snapshot().launches === 1 && f.snapshot().enables === 1 && f.snapshot().disables === 0 &&
      f.snapshot().minimizes === 0 && f.pendingStatus() === 1,
      'readmission settles only the original ticket and attaches without replay or focus transfer');
  }, true);
  for (const failure of ['enable', 'launch', 'launch-false']) {
    await check('launch-fault-' + failure, async () => {
      if (failure === 'launch-false') f.launchOk(false); else f.faults.add(failure);
      const result = await f.bridge.launch().then(v => v, () => ({ ok: false })); await f.flush();
      assert(!result.ok && f.snapshot().timers === 0 && f.pending() === 0, failure + ' cannot start a watcher or retain local pending');
      assert(f.snapshot().disables === 1 && !f.snapshot().nativeEnabled, failure + ' retires the current native session intent');
      const diagnostic = failure === 'enable' ? 'enable-session-failed' : failure === 'launch' ? 'create-process-failed' : 'create-process-refused';
      assert(JSON.stringify(f.bridge.diagnostics) === JSON.stringify([{ where: 'custom-steam-library.open', message: diagnostic }]),
        failure + ' emits one failure stage without raw paths or exception text');
      f.faults.clear(); f.launchOk(true); const recovered = await f.bridge.launch();
      assert(recovered.ok, failure + ' rejection does not poison later explicitly requested launch');
    });
  }
  await f.reset();
  assert(f.pending() === 0 && f.snapshot().timers === 0, 'combined actual IPC fixture finishes with no pending or resident watch');
}

async function rejects(task: () => Promise<any>, message: string): Promise<void> {
  let failed = false;
  try { await task(); } catch { failed = true; }
  assert(failed, message);
}

// AST extraction executes exact helpers/constants and does not duplicate the
// eligibility or artwork policy in a second test-only implementation.
const uiAst = ts.createSourceFile('app.js', customLibraryUi, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
function uiFixture(names: string[], constants: string[] = [], scope: Record<string, any> = {}) {
  const functions = names.map(name => {
    const node = uiAst.statements.find((n: any) => ts.isFunctionDeclaration(n) && n.name?.text === name);
    if (!node) throw new Error(`Missing production UI function: ${name}`);
    return node.getText(uiAst);
  });
  const variables = constants.map(name => {
    const node = uiAst.statements.find((n: any) => ts.isVariableStatement(n) &&
      n.declarationList.declarations.some((d: any) => d.name?.text === name));
    if (!node) throw new Error(`Missing production UI constant: ${name}`);
    return node.getText(uiAst);
  });
  const context = vm.createContext({ snapshot: { config: {}, dataRoot: windowsPath('G:', 'Fixture', 'data') }, ...scope });
  vm.runInContext([...variables, ...functions].join('\n'), context, { timeout: 1000 });
  return context;
}

async function checkCurrentContracts(): Promise<void> {
  const canonical = windowsPath('C:', 'SOFT', 'YeMan', 'YeManCC', 'CustomSteamLibrary', 'CustomSteamLibrary.exe');
  const legacy = windowsPath('C:', 'SOFT', 'YeMan', 'CustomSteamLibrary', 'CustomSteamLibrary.exe');
  const exeDir = windowsPath('G:', 'Fixture', '便携 YMCC');
  const nested = windowsPath(exeDir, 'CustomSteamLibrary', 'CustomSteamLibrary.exe');
  const preferred = bridgeFixture(exeDir, [nested, canonical, legacy]);
  assert(await preferred.resolve() === nested, 'resolver prefers nested child when all executable locations exist');
  assert(JSON.stringify(preferred.existsCalls) === JSON.stringify([nested]), 'resolver stops probing after nested child success');
  const fallback = bridgeFixture(exeDir, [canonical, legacy]);
  assert(await fallback.resolve() === canonical, 'resolver falls back to canonical nested installation');
  assert(JSON.stringify(fallback.existsCalls) === JSON.stringify([nested, canonical]), 'resolver candidate order is nested then canonical, never old sibling');
  const oldOnly = bridgeFixture(exeDir, [legacy]);
  await rejects(oldOnly.resolve, 'old sibling alone must not be launched');
  assert(JSON.stringify(oldOnly.existsCalls) === JSON.stringify([nested, canonical]), 'resolver must not probe the removed legacy sibling');
  await rejects(bridgeFixture(exeDir).resolve, 'missing child fails closed');
  assert(await bridgeFixture(exeDir, [canonical], {}, [nested]).resolve() === canonical, 'inaccessible nested candidate permits canonical fallback');
  for (const suffix of [separator, '/', separator + '/']) {
    assert(await bridgeFixture(exeDir + suffix, [nested]).resolve() === nested, `resolver trims trailing separators ${JSON.stringify(suffix)}`);
  }
  const uncRoot = windowsPath(separator, 'server', 'share', 'YeManCC');
  const uncChild = windowsPath(uncRoot, 'CustomSteamLibrary', 'CustomSteamLibrary.exe');
  assert(await bridgeFixture(uncRoot, [uncChild]).resolve() === uncChild, 'resolver preserves UNC roots without live UNC IO');

  const durablePlan = windowsPath('D:', 'YeMan', 'CustomSteamLibrary', 'data', 'state', 'steam-add-plan.json');
  const portablePlan = windowsPath(exeDir, 'CustomSteamLibrary', 'data', 'state', 'steam-add-plan.json');
  const canonicalPlan = windowsPath('C:', 'SOFT', 'YeMan', 'YeManCC', 'CustomSteamLibrary', 'data', 'state', 'steam-add-plan.json');
  const oldPlan = windowsPath('D:', 'YeMan', 'Steam大屏', 'state', 'steam-add-plan.json');
  const oldSiblingPlan = windowsPath('C:', 'SOFT', 'YeMan', 'CustomSteamLibrary', 'data', 'state', 'steam-add-plan.json');
  const durableRoot = windowsPath('D:', 'YeMan', 'CustomSteamLibrary', 'data');
  const portableRoot = windowsPath(exeDir, 'CustomSteamLibrary', 'data');
  const canonicalRoot = windowsPath('C:', 'SOFT', 'YeMan', 'YeManCC', 'CustomSteamLibrary', 'data');
  const plan = (root: string, waiting: number, items: any[] = []) => JSON.stringify({
    schemaVersion: 1,
    dataRoot: root,
    libraryState: windowsPath(root, 'state', 'library-scan.json'),
    summary: { scannedGames: waiting, readyToAdd: waiting },
    items,
  });
  const durable = bridgeFixture(exeDir, [], { [durablePlan]: plan(durableRoot, 2), [portablePlan]: plan(portableRoot, 4), [oldPlan]: plan(oldPlan, 99) });
  assert((await durable.summary()).waiting === 2, 'summary prefers durable data over portable and legacy caches');
  assert(JSON.stringify(durable.readCalls) === JSON.stringify([durablePlan]), 'summary stops after the first readable durable plan');
  const userRoot = windowsPath('C:', 'Users', 'Fixture', 'AppData', 'Local', 'YeMan', 'CustomSteamLibrary', 'data');
  const userPlan = windowsPath(userRoot, 'state', 'steam-add-plan.json');
  const systemOnly = bridgeFixture(exeDir, [], { [userPlan]: plan(userRoot, 3) });
  assert((await systemOnly.summary()).waiting === 3, 'absent D and portable cache fall back to user library');
  const portableSummary = bridgeFixture(exeDir, [], { [durablePlan]: '{broken', [portablePlan]: plan(portableRoot, 4) });
  assert((await portableSummary.summary()).waiting === 4, 'corrupt durable plan falls back to portable child data');
  const malformedFirst = bridgeFixture(exeDir, [], { [durablePlan]: '{}', [portablePlan]: plan(portableRoot, 4) });
  assert((await malformedFirst.summary()).waiting === 4, 'shape-invalid durable plan does not shadow a valid portable plan');
  const emptyCounters = bridgeFixture(exeDir, [], {
    [durablePlan]: JSON.stringify({ dataRoot: durableRoot, libraryState: windowsPath(durableRoot, 'state', 'library-scan.json'), summary: {}, items: [] }),
    [portablePlan]: plan(portableRoot, 4),
  });
  assert((await emptyCounters.summary()).waiting === 4, 'empty plan counters are rejected instead of becoming a false zero summary');
  const malformedCounters = bridgeFixture(exeDir, [], {
    [durablePlan]: JSON.stringify({ dataRoot: durableRoot, libraryState: windowsPath(durableRoot, 'state', 'library-scan.json'), summary: { scannedGames: '4', readyToAdd: '4' }, items: [] }),
    [portablePlan]: plan(portableRoot, 4),
  });
  assert((await malformedCounters.summary()).waiting === 4, 'string plan counters are rejected instead of being coerced to a false summary');
  const inconsistentCounters = bridgeFixture(exeDir, [], {
    [durablePlan]: JSON.stringify({ dataRoot: durableRoot, libraryState: windowsPath(durableRoot, 'state', 'library-scan.json'), summary: { scannedGames: 0, readyToAdd: 4 }, items: [] }),
    [portablePlan]: plan(portableRoot, 4),
  });
  assert((await inconsistentCounters.summary()).waiting === 4, 'contradictory summary counters are rejected instead of being clamped to zero');
  const foreignFirst = bridgeFixture(exeDir, [], { [durablePlan]: plan(portableRoot, 88), [portablePlan]: plan(portableRoot, 4) });
  assert((await foreignFirst.summary()).waiting === 4, 'plan from another data root is rejected before fallback');
  const canonicalSummary = bridgeFixture(exeDir, [], { [canonicalPlan]: plan(canonicalRoot, 6) });
  assert((await canonicalSummary.summary()).waiting === 6, 'missing portable plan falls back to canonical nested data');
  const postCommit = bridgeFixture(exeDir, [], { [portablePlan]: plan(portableRoot, 4, [
    { gameDirectory: windowsPath('G:', 'Games', 'One'), status: 'ready-not-selected' },
    { gameDirectory: windowsPath('G:', 'Games', 'Two'), status: 'added-to-steam' },
    { gameDirectory: windowsPath('G:', 'Games', 'Three'), status: 'non-game' },
    { gameDirectory: windowsPath('G:', 'Games', 'Four'), status: 'needs-identity-and-artwork' },
  ]) });
  assert(JSON.stringify(await postCommit.summary()) === JSON.stringify({ waiting: 1, joined: 1, needs: 1, excluded: 1 }), 'summary derives waiting/joined from item status instead of stale counters');
  const malformedItemStatus = bridgeFixture(exeDir, [], { [portablePlan]: plan(portableRoot, 4, [{ gameDirectory: windowsPath('G:', 'Games', 'Broken'), status: 42 }]), [canonicalPlan]: plan(canonicalRoot, 6) });
  assert((await malformedItemStatus.summary()).waiting === 6, 'malformed item status falls through to the next valid data root');
  const legacySummary = bridgeFixture(exeDir, [], { [oldPlan]: plan(oldPlan, 99), [oldSiblingPlan]: plan(oldSiblingPlan, 99) });
  assert(await legacySummary.summary() === null, 'removed legacy caches cannot populate the current summary');
  assert(!legacySummary.readCalls.includes(oldPlan) && !legacySummary.readCalls.includes(oldSiblingPlan), 'summary never probes old sibling or Steam大屏 data');
  const scanPath = portablePlan.replace('steam-add-plan.json', 'library-scan.json');
  const scan = bridgeFixture(exeDir, [], { [scanPath]: JSON.stringify({
    games: [{ gameDirectory: windowsPath('G:', 'Games', 'One') }, { gameDirectory: windowsPath('G:', 'Games', 'Two') }],
    summary: { games: 2, ready: 1, nonGames: 1 },
  }) });
  assert(JSON.stringify(await scan.summary()) === JSON.stringify({ waiting: 1, joined: 0, needs: 1, excluded: 1 }), 'summary uses nested scan cache without subtracting skipped non-games twice');
  const legacyScan = bridgeFixture(exeDir, [], { [scanPath]: JSON.stringify({
    games: [{ gameDirectory: windowsPath('G:', 'Games', 'Ready'), status: 'ready' }, { gameDirectory: windowsPath('G:', 'Games', 'Review'), status: 'needs-review' }],
    summary: {},
  }) });
  assert((await legacyScan.summary()).waiting === 1, 'legacy scan cache derives waiting count from row status instead of returning false zero');

  const waiting = { gameDirectory: windowsPath('G:', 'Games', 'NoId'), primaryExecutable: windowsPath('G:', 'Games', 'NoId', 'game.exe'), status: 'ready', steam: { status: 'waiting-steam-verification' } };
  const planMerge = uiFixture([
    'normalizedUiPath', 'keyFor', 'planMap', 'withLibraryPathLookups', 'libraryPathIndex',
    'manualOverride', 'overlayNativeCoverOverrides', 'resolvedIdentity', 'isSteamReady',
    'isNativeSteamGame', 'isWorkspaceRecord', 'formalSteamAppId', 'confirmedMediaAppId',
    'isBuiltinExcludedSteamTool', 'mergedGames',
  ], ['steamReadyStatuses', 'libraryPathLookups', 'libraryRenderGames', 'libraryRenderSnapshot'], {
    snapshot: {
      config: {}, dataRoot: windowsPath('G:', 'Fixture', 'data'), manualOverrides: { items: {} }, resolvedIdentities: {},
      library: { games: [{ gameDirectory: windowsPath('G:', 'Games', 'PathCase'), primaryExecutable: windowsPath('G:', 'Games', 'PathCase', 'new.exe'), directoryName: 'PathCase' }] },
      steamPlan: { items: [{ gameDirectory: 'g:/games/pathcase/', primaryExecutable: 'g:/games/pathcase/NEW.exe', status: 'ready-to-add' }] },
    },
  });
  const mergedPathGame = planMerge.mergedGames()[0];
  assert(mergedPathGame.steam.status === 'ready-to-add', 'plan joins use normalized slash/case paths for the same executable');
  const planRow = planMerge.snapshot.steamPlan.items[0];
  planMerge.snapshot = { ...planMerge.snapshot, steamPlan: { items: [{ ...planRow, primaryExecutable: '' }] } };
  assert(planMerge.mergedGames()[0].steam.status === 'ready-to-add', 'legacy plan rows without an executable retain directory fallback');
  planMerge.snapshot = { ...planMerge.snapshot, steamPlan: { items: [{ ...planRow, primaryExecutable: 'g:/games/pathcase/old.exe' }] } };
  assert(planMerge.mergedGames()[0].steam.status === undefined, 'a changed executable cannot inherit an old directory plan');
  const nativeGame = { ...waiting, gameDirectory: windowsPath('G:', 'Games', 'Native'), steamNative: true };
  const added = { ...waiting, gameDirectory: windowsPath('G:', 'Games', 'Added'), steam: { status: 'already-in-steam' } };
  const unknown = { ...waiting, gameDirectory: windowsPath('G:', 'Games', 'Unknown'), steam: {} };
  const excluded = { ...waiting, gameDirectory: windowsPath('G:', 'Games', 'Tool'), contentType: 'non-game', steam: {} };
  const games = [waiting, nativeGame, added, unknown, excluded];
  const selection = uiFixture([
    'normalizedUiPath', 'keyFor', 'validManualBucket', 'manualBucket', 'isNativeSteamGame', 'isNonGame', 'isSteamReady',
    'libraryPathIndex', 'steamShortcutStatusConflicted', 'shouldPreserveWaitingCard', 'category',
    'isSteamImportReady', 'librarySidebarState', 'librarySidebarMatches', 'defaultSelectedDirectories',
    'selectedCommitDirectories', 'selectedTargetArguments',
  ], ['steamReadyStatuses', 'WAITING_KEEP_STATUSES', 'MANUAL_BUCKETS', 'libraryPathLookups'], {
    mergedGames: () => games, activeTab: 'not-in-steam', selectedGameDirectories: null, selectedCategoryDirectories: {},
    document: { getElementById: () => null },
  });
  assert(selection.isSteamImportReady(waiting) === true, 'waiting shortcut is importable without SteamID or artwork');
  assert(selection.isSteamReady(waiting) === false, 'waiting importability must not grant verified Steam identity');
  assert(selection.isSteamImportReady({ ...waiting, steam: { status: 'ready-to-add' } }) === true, 'ready shortcut does not require redundant AppID metadata');
  assert(selection.isSteamImportReady(nativeGame) === false, 'native Steam game cannot enter shortcut import queue');
  assert(selection.isSteamImportReady(added) === false, 'already-added game cannot enter shortcut import queue');
  assert(selection.isSteamImportReady(unknown) === false, 'unclassified game is not silently default-selected');
  assert(selection.isSteamImportReady(excluded) === false, 'non-game item is not silently default-selected');
  const waitingKeys = [windowsPath('g:', 'games', 'noid')];
  assert(JSON.stringify(selection.defaultSelectedDirectories()) === JSON.stringify(waitingKeys), 'default selection includes only the no-ID waiting game');
  assert(JSON.stringify(selection.selectedTargetArguments().selectedGameDirectories) === JSON.stringify(waitingKeys), 'actual commit arguments retain the selected no-ID shortcut');
  selection.snapshot.config.manualBuckets = { [windowsPath('g:', 'games', 'unknown')]: { bucket: 'not-in-steam' } };
  assert(selection.isSteamImportReady(unknown) === true, 'explicit manual waiting bucket is independent of Steam metadata');
  selection.snapshot.config.manualBuckets = { [windowsPath('g:', 'games', 'unknown')]: { bucket: 'typoed-bucket' } };
  assert(selection.category(unknown) === 'unclassified', 'unknown manual bucket values cannot make a card disappear from all tabs');

  const artwork = uiFixture([
    'normalizedUiPath', 'artworkOverride', 'artworkPreviewUrl', 'artworkPlanPreview',
    'recoveredManualArtwork', 'artworkEntry', 'artworkDraftFromGame', 'artworkSearchTypeForSlot',
  ]);
  const visualGame = { steam: { artworkPreview: {
    tall: { url: 'https://fixture.invalid/portrait.png' },
    long: { url: 'https://fixture.invalid/horizontal.png' },
    hero: { url: 'https://fixture.invalid/background.png' },
  } } };
  assert(artwork.artworkEntry(visualGame, 'cover').url.endsWith('/portrait.png'), 'portrait slot uses tall preview without Steam identity');
  assert(artwork.artworkEntry(visualGame, 'long').url.endsWith('/horizontal.png'), 'horizontal slot uses long preview instead of hero background');
  assert(artwork.artworkEntry(visualGame, 'wallpaper').url.endsWith('/background.png'), 'wallpaper slot uses hero preview instead of horizontal cover');
  const manualVisual = { ...visualGame, override: { long: { url: 'https://fixture.invalid/manual-horizontal.png' } } };
  assert(artwork.artworkEntry(manualVisual, 'long').priority === 'manual', 'manual horizontal cover wins its own automatic slot');
  assert(artwork.artworkEntry(manualVisual, 'wallpaper').url.endsWith('/background.png'), 'manual horizontal cover does not override automatic wallpaper');
  const draft = artwork.artworkDraftFromGame(manualVisual);
  assert(draft.long.state === 'set' && draft.long.asset.url.endsWith('/manual-horizontal.png'), 'editor retains the manual horizontal cover');
  assert(draft.wallpaper.state === 'inherit' && draft.wallpaper.asset.url.endsWith('/background.png'), 'editor independently inherits automatic wallpaper');
  const deleted = { ...visualGame, override: { artworkProtection: { long: 'deleted' } } };
  assert(artwork.artworkEntry(deleted, 'long') === null, 'explicit horizontal deletion blocks stale automatic preview');
  assert(artwork.artworkEntry(deleted, 'wallpaper') !== null, 'horizontal deletion does not delete wallpaper');
  for (const slot of ['cover', 'long', 'wallpaper']) {
    assert(artwork.artworkSearchTypeForSlot(slot) === slot, `artwork search preserves ${slot} independently`);
  }
}

const outputArg = args.find(arg => arg !== '--session-only');
void (sessionOnly ? Promise.resolve() : checkCurrentContracts()).then(checkSessionContracts).then(() => {
  const output = path.resolve(outputArg || path.join(root, '../../Build/Validation/SelfTests', sessionOnly
    ? 'custom_steam_library_session_summary.json' : 'custom_steam_library_integration_summary.json'));
  const relative = path.relative(path.resolve(root, '../../Build'), output);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error('Integration report must stay inside Mainline Build');
  }
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify({
    allPassed: cases.every(entry => entry.passed), caseCount: cases.length, failedCount: cases.filter(entry => !entry.passed).length, cases,
    sessionIpcCombination: { actualBridgeAndIpc: true, actualSharedPowerSource: true, sameVm: true, virtualClock: true, subcases: sessionResults },
    contract: sessionOnly ? 'session-notifications-and-audit' : 'nested-child-only; optional-shortcut-metadata; independent-artwork-slots',
    filesystemAndIpcMocked: true, liveNetworkUsed: false,
    realSteamFilesModified: false, steamStoppedOrLaunched: false,
  }, null, 2));
  if (cases.some(entry => !entry.passed)) throw new Error('Session semantic failures: ' + sessionResults.filter(entry => !entry.passed).map(entry => entry.name).join(', '));
  console.log(`CUSTOM_STEAM_LIBRARY_NATIVE_ARBITRATION_SELFTEST_OK (${cases.length} checks)`);
  console.log(`summary: ${output}`);
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
