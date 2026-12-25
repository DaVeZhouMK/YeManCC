import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root, 'CustomSteamLibrary/workspace-ui/app.js'), 'utf8');
function section(begin, end) {
  const first = source.indexOf(begin);
  const last = source.indexOf(end, first + begin.length);
  assert(first >= 0 && last > first, `Missing production section: ${begin}`);
  return source.slice(first, last);
}
const declarations = section('let steamAccountDiscovery =', 'let steamRuntimeLastCheck =');
const production = [
  section('const libraryEnglish =', 'const pending = new Map();'),
  declarations,
  section('let steamRuntimeState =', '// Cached userdata'),
  section('let steamRuntimeLastCheck =', 'let selectedGameDirectories ='),
  section('function captureSteamClient(', 'function renderSteamTarget('),
  section('function isWorkspaceRecord(', 'function isBuiltinExcludedSteamTool('),
  section('function normalizedUiPath(', '// These indexes belong'),
  section('function captureSteamActionContext()', 'function closeSteamCommit()'),
  section('function steamAccounts()', 'function defaultSelectedDirectories()'),
  section("let steamInstallPromptStatus = '';", 'function captureSteamClient('),
  section('function renderSteamTarget()', 'function renderArtworkRefreshControl()'),
  section('async function openLibraryView()', "$('#busy-cancel').addEventListener"),
  section("window.addEventListener('focus', () => {", '// Startup is a fast local snapshot refresh'),
].join('\n');
// Execute the original complete startup expression without later UI initializers.
const syntax = ts.createSourceFile('app.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
assert.equal(syntax.parseDiagnostics.length, 0, 'Production workspace JavaScript must parse');
function isStartupCall(expression) {
  if (!ts.isCallExpression(expression)) return false;
  if (ts.isPropertyAccessExpression(expression.expression)) return isStartupCall(expression.expression.expression);
  return ts.isIdentifier(expression.expression) && expression.expression.text === 'invoke' &&
    expression.arguments.length >= 1 && expression.arguments.length <= 2 && ts.isStringLiteral(expression.arguments[0]) &&
    expression.arguments[0].text === 'startup';
}
const startupStatements = syntax.statements.filter(statement =>
  ts.isExpressionStatement(statement) && isStartupCall(statement.expression));
assert.equal(startupStatements.length, 1, 'Expected exactly one top-level startup call chain');
const startup = startupStatements[0].getText(syntax);
const ready = (count = 1) => ({
  steamStatus: 'ready',
  accounts: Array.from({ length: count }, (_, i) => ({ accountId: String(1000 + i), steamRoot: 'G:\\FixtureSteam' })),
});
const negative = (status = 'installed-no-account') => ({ steamStatus: status, accounts: [] });
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function flush() { for (let i = 0; i < 10; ++i) await Promise.resolve(); }
function element(hidden = false) {
  const classes = new Set(hidden ? ['hidden'] : []);
  return {
    textContent: '', innerHTML: '',
    classList: { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
    querySelector: () => ({ addEventListener() {} }),
  };
}
function harness(cached = negative(), accountReply = ready(), runtimeReply = () => Promise.resolve({steamRunning:false,steamPath:''}), actualRuntimeTransport = false) {
  const membershipRefreshes = [];
  const elements = new Map([
    ['#steam-target-status', element()], ['#in-steam-limitation', element(true)],
    ['#entry-view', element()], ['#library-view', element(true)],
  ]);
  const calls = [], prompts = [], timers = [], timerDelays = [], events = new Map(), errors = [], posted = [];
  let now = 10000, focused = false;
  const doc = {hidden:false,hasFocus:()=>focused,addEventListener:(name,fn)=>addEvent(name,fn)};
  const addEvent=(name,fn)=>{const previous=events.get(name);events.set(name,()=>{previous?.();fn();});};
  const schedule=(fn,delay)=>{timerDelays.push(delay);return timers.push(fn);},cancel=id=>{if(id)timers[id-1]=null;};
  let receive;
  const deliveryChecks = new Map();
  const context = vm.createContext({
    snapshot: { dataRoot: 'G:\\LibraryA', steamAccounts: structuredClone(cached) },
    silentRefreshClosed: false, silentRefreshEpoch: 0,
    libraryOpenOwner: null, silentRenderPending: false,
    libraryRenderAllowed: () => focused && !doc.hidden,
    preserveNewerEditorMedia: snapshot => snapshot,
    membershipRefreshes,
    scheduleSilentRefresh: options => membershipRefreshes.push(options),
    reportUiError: (_name, error) => errors.push(error.message),
    selectedSteamTarget: { accountId: '', steamRoot: '' },
    $: selector => elements.get(selector),
    libraryNotice: elements.get('#in-steam-limitation'),
    Date: { now: () => now },
    document:doc,
    clearTimeout:cancel,
    window: { setTimeout:schedule, clearTimeout:cancel, addEventListener:addEvent },
    invoke: command => {
      calls.push(command);
      if (command === 'steamAccounts') return typeof accountReply === 'function' ? accountReply() : Promise.resolve(accountReply);
      if (command === 'steamCommitPreflight') return runtimeReply();
      if (command === 'startup' || command === 'openLibrary') return Promise.resolve({ steamAccounts: structuredClone(cached) });
      throw new Error(`Unexpected command: ${command}`);
    },
    askConfirm: async (...args) => { prompts.push(args); return false; },
    showError: error => errors.push(error.message),
    renderSteamRuntimeState() {}, refreshSteamRuntimeState() {},
    renderEntry() {}, clearNotice() {}, scheduleLibraryFocusRepair() {},
  });
  vm.runInContext(production, context);
  if(actualRuntimeTransport){
    context.fixtureInvoke=context.invoke;
    context.window.chrome={webview:{postMessage:message=>posted.push(message),addEventListener:(_name,fn)=>{receive=fn;},
      hostObjects:{sync:{steamPreflightDelivery:{consume:token=>{
        const current=deliveryChecks.get(token);deliveryChecks.delete(token);return current === true;
      }}}}}};
    vm.runInContext(`let requestId=1;const pending=new Map();
      ${section('function invoke(command,', 'function reportUiError(').replace('function invoke(', 'function transportInvoke(')}
      ${section('function workspaceBridgeResult(', 'function invoke(command,')}
      ${section("window.chrome.webview.addEventListener('message', event => {", '  if (message.scrape) {')}
      });invoke=(command,...args)=>command==='steamCommitPreflight'?transportInvoke(command,...args):fixtureInvoke(command,...args);`,context);
  }
  context.startSteamRuntimeWatch();
  context.renderLibrary = () => context.renderSteamTarget();
  return {
    context, calls, prompts, timers, events, errors,
    copy: elements.get('#steam-target-status'), limitation: elements.get('#in-steam-limitation'),
    page: elements.get('#library-view'),
    tick: ms => { now += ms; },
    doc, focus:value=>{focused=value;events.get(value?'focus':'blur')?.();},
    activeTimers:()=>timers.filter(Boolean).length,
    fireTimer:async()=>{const index=timers.findIndex(Boolean);assert(index>=0,'Expected a scheduled deadline or refresh');const fn=timers[index];timers[index]=null;now+=timerDelays[index];fn();await flush();},
    posted,reply:(id,result,current=true)=>{
      const token=String(id);deliveryChecks.set(token,current);
      receive({data:{kind:'response',id,ok:true,result,steamPreflightDelivery:token}});
    },
    get: expression => vm.runInContext(expression, context),
  };
}
const cases = [];
async function run(name, action) {
  try { await action(); cases.push({ name, passed: true }); }
  catch (error) { cases.push({ name, passed: false, error: error.stack }); }
}
await run('readonly-library-root-is-not-a-steam-account-result-error', async () => {
  for (const reason of ['missing-root-record', 'unreadable-or-invalid-record']) {
    const h = harness(ready(), {readOnly:true,dataRootReadiness:{status:'unknown',reason},steamAccounts:{accounts:[]}});
    await h.context.refreshSteamAccountDiscovery(true);
    assert.match(h.get('steamAccountDiscovery.error'), /游戏库数据目录/);
    assert.match(h.get('steamAccountDiscovery.error'), /Steam 账户尚未检测/);
    assert.doesNotMatch(h.get('steamAccountDiscovery.error'), /账户检测结果无效/);
    assert.equal(h.prompts.length,0);
  }
});
for (const status of ['installed-no-account', 'not-installed', 'error']) {
  await run(`startup-does-not-publish-cached-${status}`, () => {
    const h = harness(negative(status)); h.context.renderSteamTarget();
    assert.equal(h.copy.textContent, '正在检测 Steam 账户');
    assert.equal(h.limitation.classList.contains('hidden'), true);
    assert.equal(h.timers.length, 0);
  });
}
await run('cached-ready-is-not-presented-as-live-login-proof', () => {
  const h = harness(ready()); h.context.renderSteamTarget();
  assert.equal(h.copy.textContent, '正在检测 Steam 账户');
});
await run('initial-open-detects-without-click-or-game-scan-completion', async () => {
  const reply = deferred(), h = harness(negative(), reply.promise);
  const opening = h.context.openLibraryView(); await opening;
  assert.equal(h.page.classList.contains('hidden'), false);
  assert.equal(h.copy.textContent, '正在检测 Steam 账户');
  assert.equal(h.calls.filter(x => x === 'steamAccounts').length, 1);
  assert.equal(h.get('steamAccountRequest !== null'), true);
  reply.resolve(ready()); await flush();
  assert.match(h.copy.textContent, /已发现 1 个 Steam 大屏用户/);
  assert.equal(h.errors.length, 0);
});
await run('real-startup-chain-autodetects-stale-negative-cache', async () => {
  const reply = deferred(), h = harness(negative(), reply.promise);
  await vm.runInContext(startup, h.context);
  assert.deepEqual(h.calls, ['startup', 'openLibrary', 'steamAccounts']);
  assert.equal(h.copy.textContent, '正在检测 Steam 账户');
  assert.equal(h.timers.length, 0);
  reply.resolve(ready()); await flush();
  assert.match(h.copy.textContent, /已发现 1 个/);
});
await run('concurrent-and-forced-queries-coalesce', async () => {
  const reply = deferred(), h = harness(negative(), reply.promise);
  const first = h.context.refreshSteamAccountDiscovery();
  const second = h.context.refreshSteamAccountDiscovery(true);
  assert.equal(first, second); await flush();
  assert.equal(h.calls.length, 1); reply.resolve(ready()); await first;
  assert.equal(h.get('steamAccountRequest'), null);
});
await run('older-game-snapshot-cannot-restore-false-negative', async () => {
  const h = harness(); await h.context.refreshSteamAccountDiscovery();
  h.context.snapshot = { ...h.context.snapshot, steamAccounts: negative() }; h.context.renderSteamTarget();
  assert.match(h.copy.textContent, /已发现 1 个/);
  assert.equal(h.context.steamAccounts().length, 1);
  assert.equal(h.limitation.classList.contains('hidden'), true);
});
await run('no-account-directory-is-not-a-login-or-install-warning', async () => {
  const h = harness(negative(), negative()); await h.context.refreshSteamAccountDiscovery();
  assert.match(h.copy.textContent, /暂未检测到可用的账户目录/);
  assert.doesNotMatch(h.copy.textContent, /未登录|尚未登录/);
  assert.match(h.limitation.textContent, /这不代表 Steam 当前未登录/);
  assert.equal(h.timers.length, 0); assert.equal(h.prompts.length, 0);
});
await run('confirmed-not-installed-retains-install-help', async () => {
  const h = harness(negative(), negative('not-installed')); await h.context.refreshSteamAccountDiscovery();
  assert.match(h.copy.textContent, /未检测到 Steam/);
  assert.equal(h.timers.length, 1); await h.timers[0]();
  assert.equal(h.prompts.length, 1); assert.equal(h.prompts[0][0], '未检测到 Steam');
});
await run('scheduled-install-prompt-is-discarded-after-fresh-ready', async () => {
  let reply = negative('not-installed'); const h = harness(negative(), () => Promise.resolve(reply));
  await h.context.refreshSteamAccountDiscovery(); reply = ready();
  await h.context.refreshSteamAccountDiscovery(true); await h.timers[0]();
  assert.equal(h.prompts.length, 0); assert.match(h.copy.textContent, /已发现 1 个/);
});
await run('focus-before-startup-does-not-start-a-second-command', () => {
  const h = harness(); h.events.get('focus')(); assert.equal(h.calls.length, 0);
});
await run('focus-refresh-is-rate-limited-and-recovers-after-login', async () => {
  let reply = negative(); const h = harness(negative(), () => Promise.resolve(reply));
  await h.context.refreshSteamAccountDiscovery(); h.events.get('focus')(); await flush();
  assert.equal(h.calls.length, 1);
  reply = ready(); h.tick(5001); h.events.get('focus')(); await flush();
  assert.equal(h.calls.length, 2); assert.match(h.copy.textContent, /已发现 1 个/);
});
await run('manual-retry-bypasses-focus-rate-limit', async () => {
  const h = harness(); await h.context.refreshSteamAccountDiscovery();
  await h.context.refreshSteamAccountDiscovery(true); assert.equal(h.calls.length, 2);
});
await run('old-root-account-reply-does-not-update-new-root', async () => {
  const reply = deferred(); const h = harness(negative(), () => reply.promise);
  const stale = h.context.refreshSteamAccountDiscovery(); await flush();
  h.context.snapshot = { dataRoot: 'G:\\LibraryB', steamAccounts: negative() };
  reply.resolve(ready(2)); await stale;
  assert.equal(h.context.snapshot.steamAccounts.accounts.length, 0);
  assert.equal(h.context.steamAccounts().length, 0);
});
await run('new-root-account-request-does-not-join-retired-request', async () => {
  const first = deferred(), second = deferred(); let attempts = 0;
  const h = harness(negative(), () => (++attempts === 1 ? first.promise : second.promise));
  const previous = h.context.refreshSteamAccountDiscovery(); await flush();
  h.context.snapshot = { dataRoot: 'G:\\LibraryB', steamAccounts: negative() };
  const current = h.context.refreshSteamAccountDiscovery(); await flush();
  assert.notEqual(current, previous); assert.equal(attempts, 2);
  first.reject(Error('old root timed out')); await previous;
  assert.equal(h.get('steamAccountRequest'), current);
  second.resolve(ready(1)); await current;
  assert.equal(h.context.steamAccounts().length, 1);
  assert.match(h.copy.textContent, /已发现 1 个/);
});
await run('account-cache-rate-limit-applies-only-to-current-root', async () => {
  const h = harness(negative(), ready(2)); await h.context.refreshSteamAccountDiscovery();
  h.context.snapshot = { dataRoot: 'g:/librarya/', steamAccounts: negative() };
  await h.context.refreshSteamAccountDiscovery(); assert.equal(h.calls.length, 1);
  h.context.snapshot = { dataRoot: 'G:\\LibraryB', steamAccounts: negative() };
  h.context.renderSteamTarget();
  assert.equal(h.context.steamAccounts().length, 0); assert.equal(h.copy.textContent, '正在检测 Steam 账户');
  await h.context.refreshSteamAccountDiscovery(); assert.equal(h.calls.length, 2);
});
await run('retired-account-page-drops-install-prompt-and-cache', async () => {
  let reply = negative('not-installed'); const h = harness(negative(), () => Promise.resolve(reply));
  await h.context.refreshSteamAccountDiscovery(); const stalePrompt = h.timers[0];
  h.context.silentRefreshEpoch++; h.context.silentRefreshClosed = true;
  await stalePrompt(); assert.equal(h.prompts.length, 0);
  h.context.silentRefreshClosed = false; reply = ready();
  await h.context.refreshSteamAccountDiscovery(); assert.equal(h.calls.length, 2);
  assert.match(h.copy.textContent, /已发现 1 个/);
});
await run('late-current-page-install-confirmation-cannot-open-after-root-switch', async () => {
  const confirm = deferred(); const h = harness(negative(), negative('not-installed'));
  let entered = false;
  h.context.askConfirm = () => { entered = true; return confirm.promise; };
  await h.context.refreshSteamAccountDiscovery();
  const prompt = h.timers[0](); await flush(); assert.equal(entered, true);
  h.context.snapshot = { dataRoot: 'G:\\LibraryB', steamAccounts: negative() };
  confirm.resolve(true); await prompt;
  assert.equal(h.calls.includes('openSteamWebsite'), false);
});
await run('multiple-account-targets-retain-all-users', async () => {
  const h = harness(negative(), ready(2)); await h.context.refreshSteamAccountDiscovery();
  assert.equal(h.context.steamAccounts().length, 2); assert.match(h.copy.textContent, /已发现 2 个/);
});
await run('worker-error-is-displayed-as-error-not-signed-out', async () => {
  const h = harness(negative(), { ...negative('error'), error: 'Fixture access denied' });
  await h.context.refreshSteamAccountDiscovery();
  assert.match(h.copy.textContent, /检测失败/); assert.equal(h.limitation.textContent, 'Fixture access denied');
  assert.equal(h.timers.length, 0);
});
await run('rejected-query-is-contained-and-can-be-retried', async () => {
  let reject = true; const h = harness(negative(), () => reject ? Promise.reject(new Error('Fixture timeout')) : Promise.resolve(ready()));
  await h.context.refreshSteamAccountDiscovery(); assert.equal(h.get('steamAccountRequest'), null);
  assert.equal(h.limitation.textContent, 'Fixture timeout'); reject = false;
  await h.context.refreshSteamAccountDiscovery(true); assert.match(h.copy.textContent, /已发现 1 个/);
});
const malformed = [null, [], {}, { accounts: null, steamStatus: 'ready' }, { accounts: [], steamStatus: 'ready' },
  { accounts: [{ accountId: 123 }], steamStatus: 'ready' }, { accounts: [{ accountId: ' ' }], steamStatus: 'ready' },
  { ...ready(), steamStatus: 'installed-no-account' }, { accounts: [], steamStatus: 'unknown' }];
for (const [i, reply] of malformed.entries()) {
  await run(`malformed-detection-${i}-is-not-login-warning`, async () => {
    const h = harness(negative(), reply); await h.context.refreshSteamAccountDiscovery();
    assert.match(h.copy.textContent, /检测失败/); assert.match(h.limitation.textContent, /结果无效/);
    assert.equal(h.timers.length, 0);
  });
}
await run('manual-scan-has-forced-account-recheck-hook', () => {
  const handler = section("async function startManualLibraryScan(", "scanLibraryButton.addEventListener");
  assert.match(section("scanLibraryButton.addEventListener", "for(const target of"), /'click', event => startManualLibraryScan\(scanLibraryButton,/);
  assert.match(handler, /void refreshSteamAccountDiscovery\(true\)/);
});
await run('background-render-and-events-never-scan-or-retain-a-timer', async () => {
  const h=harness();h.page.classList.remove('hidden');
  for(let i=0;i<100;i++){h.context.renderSteamTarget();h.events.get('blur')();}
  await flush();assert.equal(h.calls.filter(x=>x==='steamCommitPreflight').length,0);assert.equal(h.activeTimers(),0);
});
await run('focus-edge-refreshes-once-and-foreground-retains-one-timer', async () => {
  const h=harness();h.page.classList.remove('hidden');h.focus(true);await flush();
  assert.equal(h.calls.filter(x=>x==='steamCommitPreflight').length,1);assert.equal(h.activeTimers(),1);
  for(let i=0;i<100;i++){h.events.get('focus')();h.context.renderSteamTarget();}
  await flush();assert.equal(h.calls.filter(x=>x==='steamCommitPreflight').length,1);assert.equal(h.activeTimers(),1);
  await h.fireTimer();assert.equal(h.calls.filter(x=>x==='steamCommitPreflight').length,2);assert.equal(h.activeTimers(),1);
});
await run('blur-cancels-timer-and-refocus-rereads-steam-state-once', async () => {
  let running=false;const h=harness(negative(),ready(),()=>Promise.resolve({steamRunning:running}));h.page.classList.remove('hidden');h.focus(true);await flush();
  h.focus(false);assert.equal(h.activeTimers(),0);const count=h.calls.filter(x=>x==='steamCommitPreflight').length;
  for(let i=0;i<100;i++)h.context.renderSteamTarget();await flush();assert.equal(h.calls.filter(x=>x==='steamCommitPreflight').length,count);
  running=true;h.focus(true);await flush();assert.equal(h.get('steamRuntimeState.running'),true);assert.equal(h.calls.filter(x=>x==='steamCommitPreflight').length,count+1);assert.equal(h.activeTimers(),1);
});
await run('hidden-document-cancels-even-without-window-blur', async () => {
  const h=harness();h.page.classList.remove('hidden');h.focus(true);await flush();h.doc.hidden=true;h.events.get('visibilitychange')();
  assert.equal(h.activeTimers(),0);h.context.renderSteamTarget();await flush();assert.equal(h.calls.filter(x=>x==='steamCommitPreflight').length,1);
  h.doc.hidden=false;h.events.get('visibilitychange')();await flush();assert.equal(h.calls.filter(x=>x==='steamCommitPreflight').length,2);assert.equal(h.activeTimers(),1);
});
await run('inflight-read-completes-in-background-without-restarting-polling', async () => {
  const pending=deferred(),h=harness(negative(),ready(),()=>pending.promise);h.page.classList.remove('hidden');h.focus(true);h.focus(false);
  assert.equal(h.activeTimers(),0);pending.resolve({steamRunning:true});await flush();assert.equal(h.activeTimers(),0);assert.equal(h.calls.filter(x=>x==='steamCommitPreflight').length,1);
});
await run('return-to-library-rechecks-membership-once-even-before-runtime-reply', async () => {
  const pending = deferred(), h = harness(negative(), ready(), () => pending.promise);
  h.context.snapshot.dataRoot = 'G:\Library';
  h.page.classList.remove('hidden'); h.focus(true); await flush();
  assert.equal(h.context.membershipRefreshes.length, 0); // Startup already reads membership.
  h.focus(false); h.focus(true);
  for (let i = 0; i < 20; ++i) h.events.get('focus')();
  assert.equal(JSON.stringify(h.context.membershipRefreshes), '[{"advisory":true,"steamPlan":true}]');
  assert.equal(h.calls.filter(x => x === 'steamCommitPreflight').length, 1);
  pending.resolve({steamRunning:true}); await flush(); await h.fireTimer();
  assert.equal(h.context.membershipRefreshes.length, 1);
});
await run('slow-read-coalesces-focus-storm-and-all-render-requests', async () => {
  const pending=deferred(),h=harness(negative(),ready(),()=>pending.promise);h.page.classList.remove('hidden');h.focus(true);
  for(let i=0;i<100;i++){h.focus(false);h.focus(true);h.context.renderSteamTarget();}
  assert.equal(h.calls.filter(x=>x==='steamCommitPreflight').length,1);assert.equal(h.activeTimers(),0);
  pending.resolve({steamRunning:false});await flush();assert.equal(h.activeTimers(),1);
});
await run('pagehide-and-late-read-stay-dormant-until-pageshow', async () => {
  let pending=deferred();const h=harness(negative(),ready(),()=>pending.promise);h.page.classList.remove('hidden');h.focus(true);h.events.get('pagehide')();pending.resolve({steamRunning:false});await flush();
  assert.equal(h.activeTimers(),0);h.events.get('focus')();await flush();assert.equal(h.calls.filter(x=>x==='steamCommitPreflight').length,1);
  pending=deferred();h.events.get('pageshow')();assert.equal(h.calls.filter(x=>x==='steamCommitPreflight').length,2);pending.resolve({steamRunning:true});await flush();assert.equal(h.activeTimers(),1);
});
await run('manual-forced-refresh-in-background-is-one-shot', async () => {
  const h=harness();h.page.classList.remove('hidden');await h.context.refreshSteamRuntimeState(true);await flush();
  assert.equal(h.calls.filter(x=>x==='steamCommitPreflight').length,1);assert.equal(h.activeTimers(),0);
});
await run('failed-foreground-read-retains-one-normal-interval', async () => {
  const h=harness(negative(),ready(),()=>Promise.reject(Error('fixture unavailable')));h.page.classList.remove('hidden');h.focus(true);await flush();
  assert.equal(h.get('steamRuntimeState.running'),null);assert.equal(h.activeTimers(),1);h.focus(false);assert.equal(h.activeTimers(),0);
});
await run('lost-runtime-reply-releases-only-the-read-and-rechecks-on-return', async () => {
  const h=harness(negative(),ready(),undefined,true);h.page.classList.remove('hidden');h.focus(true);
  assert.equal(h.posted.length,1);
  const old=h.posted[0].id;
  h.focus(false);
  await h.fireTimer();
  assert.equal(h.get('pending.size'),0);assert.equal(h.get('steamRuntimeRequest'),null);
  assert.equal(h.posted.length,1);assert.equal(h.activeTimers(),0);
  h.focus(true);assert.equal(h.posted.length,2);
  h.reply(old,{steamRunning:true});await flush();assert.equal(h.get('steamRuntimeState.running'),null);
  h.reply(h.posted[1].id,{steamRunning:false});await flush();
  assert.equal(h.get('steamRuntimeState.running'),false);assert.equal(h.get('pending.size'),0);
  assert.equal(h.activeTimers(),1);assert(h.posted.every(row=>row.command==='steamCommitPreflight'));
});
await run('hidden-library-page-stops-the-polling-owner', async () => {
  const h=harness();h.page.classList.remove('hidden');h.focus(true);await flush();h.page.classList.add('hidden');h.context.renderSteamTarget();
  assert.equal(h.activeTimers(),0);
});
await run('lost-commit-preflight-releases-confirmation-without-replaying-an-action', async () => {
  const h = harness(negative(), ready(), undefined, true);
  const notices = [], confirmations = [];
  Object.assign(h.context, {
    selectedTargetArguments: () => ({selectedGameDirectories:['G:\\Game']}),
    showSteamAddNotice: message => notices.push(message),
    applySteamRuntimeState:()=>{}, workspaceActionPower:false, bindWorkspaceActionInvoke:()=>h.context.invoke,
    steamActionContextCurrent:ctx=>!!ctx, captureSteamActionContext:()=>({dataRoot:'fixture'}),
    libraryRenderAllowed:()=>true, activeWorkspaceModal:()=>null, workspaceDropdownCurrent:()=>false,
    openWorkspaceDropdownState:null, workspaceInputTarget:()=>true, librarySidebarState:()=>({page:'sources'}),
    activeTab:'games', selectedCommitDirectories:()=>['G:\\Game'], batchSteamCommitPrimaries:dirs=>new Map(dirs.map(dir=>[dir,dir])),
    presentPendingSteamCommit: () => confirmations.push(h.get('pendingSteamCommitArguments')),
  });
  vm.runInContext(`let steamCommitRequestInFlight=false, pendingSteamCommitArguments=null, steamCommitConfirmationPreflight=null;
    ${section("async function requestSteamCommit(", "$('#commit-button').addEventListener")}`, h.context);
  const lookup = h.context.$;
  h.context.$ = selector => selector === '#steam-commit-modal' ? element(true) : selector === '#commit-button' ? {closest:()=>null} : lookup(selector);
  const first = h.context.requestSteamCommit([]);
  assert.equal(h.posted.length, 1);
  await h.fireTimer(); await first;
  assert.equal(h.get('steamCommitRequestInFlight'), false);
  assert.equal(h.get('pending.size'), 0);
  assert.equal(notices.length, 1);
  assert.equal(confirmations.length, 0);
  assert.equal(h.posted.length, 1);
  const second = h.context.requestSteamCommit([]);
  assert.equal(h.posted.length, 2);
  h.reply(h.posted[0].id, {steamRunning:false}); await flush();
  assert.equal(confirmations.length, 0);
  h.reply(h.posted[1].id, {steamRunning:false}); await second;
  assert.equal(confirmations.length, 1);
  assert(h.posted.every(row => row.command === 'steamCommitPreflight'));
});
await run('expired-preflight-response-cannot-win-before-the-timeout-callback', async () => {
  const h = harness(negative(), ready(), undefined, true);
  h.page.classList.remove('hidden');
  h.focus(true);
  const expired = h.posted[0].id;
  h.tick(60000);
  h.reply(expired, {steamRunning:true});
  await flush();
  assert.equal(h.get('steamRuntimeState.running'), null);
  assert.equal(h.get('steamRuntimeRequest'), null);
  assert.equal(h.get('pending.size'), 0);
  assert.equal(h.posted.length, 1);
  await h.fireTimer();
  assert.equal(h.posted.length, 2);
  h.reply(h.posted[1].id, {steamRunning:false});
  await flush();
  assert.equal(h.get('steamRuntimeState.running'), false);
});
await run('revoked-and-still-within-deadline-does-not-update-steam-state', async () => {
  const h = harness(negative(), ready(), undefined, true);
  h.page.classList.remove('hidden');
  h.focus(true);
  h.tick(100);
  h.reply(h.posted[0].id, {steamRunning:true}, false);
  await flush();
  assert.equal(h.get('steamRuntimeState.running'), null);
  assert.equal(h.get('pending.size'), 0);
  await h.fireTimer();
  h.reply(h.posted[1].id, {steamRunning:false});
  await flush();
  assert.equal(h.get('steamRuntimeState.running'), false);
});
const failed = cases.filter(item => !item.passed);
const report = { allPassed: failed.length === 0, caseCount: cases.length, failedCount: failed.length, cases,
  realSteamFilesModified: false, steamStoppedOrLaunched: false, networkUsed: false };
if (process.argv[2]) {
  const output = path.resolve(process.argv[2]); fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(report, null, 2));
}
console.log(JSON.stringify(report, null, 2));
if (!report.allPassed) process.exitCode = 1;
