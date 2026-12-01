import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer as createVite } from 'vite';
import { createGithubQueue, githubApiFromEnv, isReportBuild, issueFor, makeServer, reportFromIssue, reportKey } from './relay.mjs';
import { readPublicReport } from './read-issue.mjs';
import rules from '../../src/bug-report/rules.json' with { type: 'json' };

const [mode, number, ...extra] = process.argv.slice(2);
const schedulerRaces = mode === '--scheduler-races';
const clockCorrection = mode === '--clock-correction';
if (extra.length || (mode === undefined || mode === '--issue-fixtures' || schedulerRaces || clockCorrection ? number !== undefined :
    !['--issue', '--existing-live-issue'].includes(mode) || !/^[1-9]\d*$/.test(number ?? ''))) {
  throw new Error('Usage: node ui.test.mjs [--issue NUMBER | --issue-fixtures | --scheduler-races | --clock-correction | --existing-live-issue NUMBER]');
}
const virtualReady = { state: 'active', requestedPersona: 'elite', boundPersona: 'elite', hostAlive: true,
  prepared: true, neutralized: true, frameAccepted: true, sourceLive: true, hostEpoch: 1 };
const cases = new Map([
  ['virtual.host-epoch-missing', { virtual: { ...virtualReady, hostEpoch: 0 }, tone: 'pending' }],
  ['virtual.start-failed', { virtual: { ...virtualReady, state: 'suspected-failed', reason: 'backend-fault-hold' }, tone: 'warning' }],
  ['virtual.transport-fault', { virtual: { ...virtualReady, state: 'suspected-failed', reason: 'transport-fault' }, tone: 'warning' }],
  ['virtual.return-unconfirmed', { virtual: { requestedPersona: 'disabled', physicalReturnFailed: true }, tone: 'warning' }],
  ['virtual.isolation-degraded', { virtual: { ...virtualReady, suppressionState: 'degraded' }, tone: 'warning' }],
  ['fan.adapter-unsupported', { fan: 'FAN_UNSUPPORTED', model: 'gpd-win5' }],
  ['fan.adapter-admission-failed', { fan: 'FAN_DEVICE_GATE_DENIED', model: 'msi-claw' }],
  ['fan.protocol-invalid', { fan: 'FAN_PROTOCOL_INCOMPATIBLE' }],
  ['fan.curve-write-failed', { fan: 'FAN_CURVE_WRITE_FAILED', curve: true, model: 'msi-claw' }],
  ['capability.fan-declaration-conflict', { capability: 'fan', model: 'onexplayer-x2' }],
  ['capability.tdp-adapter-unavailable', { capability: 'tdp', model: 'msi-claw' }],
  ['capability.charge-contract-invalid', { battery: 'read' }],
  ['capability.charge-adapter-failed', { battery: 'set', model: 'ayaneo-3' }],
  ['capability.input-contract-invalid', { capability: 'input' }],
  ['runtime.vue-error', { runtime: 'vue', route: 'fan' }],
  ['runtime.window-error', { runtime: 'error', route: 'settings' }],
  ['runtime.unhandled-rejection', { runtime: 'unhandledrejection', route: 'steam' }],
  ['runtime.startup-failed', { runtime: 'startup' }],
  ['runtime.webview-recovering', { webView: { generation: '8', navigationId: '11', bugReportWebViewFailure: true } }],
]);
if (mode === '--issue-fixtures') assert.deepEqual(new Set(cases.keys()), new Set(Object.keys(rules)), 'Every supported report rule needs a replay');
const issueNumber = mode === '--issue' ? Number(number) : undefined;
const issueReport = issueNumber === undefined ? undefined : await readPublicReport(issueNumber);
if (issueReport && !cases.has(issueReport.rule)) throw new Error(`No local replay fixture for ${issueReport.rule}; no test was run.`);
const liveIssue = mode === '--existing-live-issue' ? Number(number) : undefined;
const liveReport = liveIssue === undefined ? undefined : await readPublicReport(liveIssue);
if (liveReport) assert.deepEqual(liveReport, { build: '0.0.44', rule: 'virtual.host-epoch-missing' });
const { version: sourceBuild } = JSON.parse((await readFile(new URL('../../version.json', import.meta.url), 'utf8')).replace(/^\uFEFF/, ''));
assert.ok(isReportBuild(sourceBuild), 'Invalid workspace version');
const build = issueReport?.build ?? liveReport?.build ?? sourceBuild;
const syntheticIssue = (rule, { model, route } = {}) => {
  const report = { build, rule, ...(model ? { model } : {}), ...(route ? { route } : {}) };
  const parsed = reportFromIssue({ ...issueFor(report), number: 1, labels: [{ name: 'ymcc-auto-report' }] }, 1);
  assert.deepEqual(parsed, report);
  return parsed;
};
const replayReports = issueReport ? [issueReport] : mode === '--issue-fixtures' ? [
  ...[...cases].map(([rule, fixture]) => syntheticIssue(rule, fixture)),
  syntheticIssue('fan.adapter-unsupported'), syntheticIssue('capability.charge-adapter-failed'), syntheticIssue('runtime.window-error'),
] : [];
const runtime = process.env.YMCC_UI_BROWSER_MODULE_DIR || 'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const { chromium } = createRequire(resolve(runtime, '_ymcc-bug-report-test.cjs'))('playwright');
const github = liveReport ? await githubApiFromEnv(process.env) : undefined;
delete process.env.YMCC_GITHUB_TEST_TOKEN;
const liveLookup = github && createGithubQueue(async (url, method, data) => {
  if (method && method !== 'GET') throw new Error('Live UI verification may not create another issue');
  return github(url, method, data);
});
const requests = [];
const relayEvents = new EventTarget();
let holdReceipt;
let failure = false;
let vite;
let browser;
const ui = createServer((req, res) => vite.middlewares(req, res));
ui.listen(0, '127.0.0.1');
await once(ui, 'listening');
const origin = `http://127.0.0.1:${ui.address().port}`;
const relay = makeServer({ allowedBuilds: new Set([build]), devOrigin: origin, publish: async reports => {
  requests.push(reports);
  relayEvents.dispatchEvent(new Event('publish'));
  if (holdReceipt) await holdReceipt;
  if (liveLookup) return liveLookup(reports);
  if (failure) throw new Error('receiver unavailable');
  return reports.map(report => ({ key: reportKey(report), issue: 42 }));
} });
relay.listen(0, '127.0.0.1');
await once(relay, 'listening');
const endpoint = `http://127.0.0.1:${relay.address().port}/v1/bug-reports`;
try {
  process.env.VITE_YMCC_BUG_RELAY = endpoint;
  const entryId = resolve('__ymcc_bug_report_fixture.ts').replaceAll('\\', '/');
  const runtimeShellId = resolve('tools/bug-report/runtime-shell.fixture.mjs').replaceAll('\\', '/');
  vite = await createVite({ server: { middlewareMode: true, ws: false, watch: null }, appType: 'custom', plugins: [{ name: 'bug-report-test',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id === '/__ymcc_bug_report_fixture.ts') return entryId;
      if (importer?.replaceAll('\\', '/').endsWith('/src/main.ts') &&
          ['./App.vue', './router', './bridge/settingsRepository'].includes(id)) return runtimeShellId;
    },
    transform(_source, id) {
      if (id.replaceAll('\\', '/').endsWith('/src/bug-report/availability.ts')) return 'export const BUG_REPORTING_AVAILABLE = true;';
      if (id.replaceAll('\\', '/').endsWith('/src/version.ts')) return `export const APP_VERSION = ${JSON.stringify(build)};`;
    },
    load(id) {
      if (id !== entryId) return;
      return `
        import { createApp } from 'vue';
        import Settings from '/src/components/BugReportSettings.vue';
        import { bugReportView, captureBug, startBugReports } from '/src/bug-report/client.ts';
        import { virtualRule, webViewRecoveryRule } from '/src/bug-report/classify.ts';
        import { virtualOutputPresentation } from '/src/bridge/virtualOutputStatus.ts';
        import { HttpFanApiAdapter } from '/src/bridge/fanApi.ts';
        import { unsupportedFanControlError } from '/src/bridge/fanHost.ts';
        import { getTdpExecutionCapability } from '/src/bridge/yeman.ts';
        import { gamepadFeedback } from '/src/bridge/api.ts';
        import { batteryCharge } from '/src/bridge/batteryCharge.ts';
        import '/src/styles/tokens.css';
        document.body.style.cssText = 'background:var(--bg-solid);color:var(--text);font:14px system-ui';
        document.querySelector('main').style.cssText = 'max-width:610px;margin:16px auto';
        const settings = ${schedulerRaces} ? localStorage : sessionStorage;
        startBugReports(() => 'settings', {
          async read() {
            if (sessionStorage.getItem('reject-preference-read')) throw Error('fixture unavailable');
            const value = settings.getItem('ymcc-external-settings');
            return value === null ? undefined : JSON.parse(value);
          },
          async write(value) {
            if (sessionStorage.getItem('reject-preference-write')) throw Error('fixture write unavailable');
            if (window.fixtureHoldPreferenceWrite) await new Promise(resolve => { window.fixtureFinishPreferenceWrite = resolve; });
            settings.setItem('ymcc-external-settings', JSON.stringify(value));
          },
        });
        window.fault = (rule, options) => captureBug(rule, options);
        window.fixturePendingCount = () => bugReportView.value.count;
        window.virtual = data => {
          captureBug(virtualRule(data));
          return virtualOutputPresentation(data, data.requestedPersona !== 'disabled', data.requestedPersona);
        };
        const fan = new HttpFanApiAdapter('http://127.0.0.1:1', 'fixture-fan-session');
        window.fanRead = async (rotate, curve = false) => {
          const result = curve ? fan.enable([{ tempC: 50, dutyPercent: 45 }], 'fixture-lease') : fan.getState();
          if (rotate) fan.setSessionToken('fixture-new-session');
          try { await result; return 'success'; }
          catch (error) { return error.errorCode; }
        };
        window.chargeRead = async () => {
          try { await batteryCharge.get(); return 'success'; }
          catch { return 'invalid'; }
        };
        window.chargeSet = async () => (await batteryCharge.set('a'.repeat(64), 80)).ok;
        window.capability = async (kind, healthy, model) => {
          if (kind === 'fan') return unsupportedFanControlError({ fanControlCapabilityDeclared: true,
            fanCapabilitySupported: healthy, sourceModelClass: model })?.errorCode ?? null;
          if (kind === 'tdp') return (await getTdpExecutionCapability(true)).ready;
          if (kind === 'input') return typeof (await gamepadFeedback.capabilities()).vibrationAvailable === 'boolean';
          throw new Error('Unknown fixture capability');
        };
        window.webView = context => captureBug(webViewRecoveryRule(context));
        createApp(Settings).mount('#app');`;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0];
        if (path !== '/fixture' && path !== '/runtime-fixture') return next();
        const entry = path === '/fixture' ? '/__ymcc_bug_report_fixture.ts' : '/src/main.ts';
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><body><main id="app"></main><script type="module" src="${entry}"></script></body></html>`);
      });
    },
  }] });
  browser = await chromium.launch({ headless: true, executablePath: process.env.YMCC_UI_BROWSER_EXE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  context.setDefaultTimeout(9000);
  await context.addInitScript(() => {
    const ipc = new EventTarget();
    window.chrome.webview = {
      addEventListener: ipc.addEventListener.bind(ipc),
      postMessage({ id, cmd, args }) {
        if (!Number.isInteger(id)) return;
        const replay = window.fixtureReplay;
        let result;
        if (cmd === 'http.request' && ((args.method === 'GET' && args.url === 'http://127.0.0.1:1/api/state') ||
            (args.method === 'POST' && args.url === 'http://127.0.0.1:1/api/enable' && replay?.curve))) {
          result = { status: 409, headers: {}, bodyComplete: true, body: JSON.stringify({ ok: false,
            error: { code: replay?.fan ?? 'FAN_UNSUPPORTED', message: 'fixture local path and session', details: { serial: 'private-value' } },
            state: { state: 'AwaitingControl', sourceModelClass: replay ? replay.model ?? 'Uncatalogued Test' : 'HandheldCompanion.Devices.AYANEO3' },
          }) };
        } else if (cmd === 'battery.charge.get') {
          result = { schema: 1, model: 'AYANEO3', fence: 'private-fence' };
        } else if (cmd === 'battery.charge.set') {
          result = { schema: 1, ok: false, supported: true, batteryPresent: true, managed: false,
            model: replay ? replay.model ?? 'Uncatalogued Test' : 'AYANEO3', family: 'fixture', kind: 'firmware-fixed', choices: [80, 100], currentLimit: 100,
            requestedLimit: 80, verification: 'failed', fence: 'a'.repeat(64), reason: 'fixture private reason' };
        } else if (cmd === 'tdp.capability') {
          result = { provider: 'default', selected: false, ready: !replay?.fault, minPL1: 3, maxPL1: 30,
            capabilityCatalog: { modelRegistered: true, modelId: replay?.model ?? 'Uncatalogued Test' } };
        } else if (cmd === 'gamepad.feedbackCapabilities') {
          result = { ledAvailable: false, vibrationAvailable: replay?.fault ? null : false, ledEffects: [] };
        } else if (cmd === 'window.renderContext') {
          result = { generation: '8', navigationId: '11' };
        }
        queueMicrotask(() => ipc.dispatchEvent(new MessageEvent('message', { data: { id, result } })));
      },
    };
  });
  const errors = [];
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  const unauthorized = [];
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(origin + '/') || url === endpoint) return route.continue();
    unauthorized.push(url); return route.abort();
  });
  const page = await context.newPage();
  const at = new Date('2026-11-30T01:00:00Z');
  await page.clock.install({ time: at });
  await page.goto(origin + '/fixture');
  const toggle = page.getByRole('switch', { name: '自动上传', exact: true });
  const interval = page.getByRole('button', { name: '自动上传间隔' });
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute('aria-checked'), 'true');
  assert.match(await interval.innerText(), /24 小时/);
  if (clockCorrection) {
    const hour = 3_600_000;
    const status = page.locator('.bug-report [role=status]');
    await page.evaluate(() => window.fault('runtime.webview-recovering'));
    await status.filter({ hasText: '待上传 1 条' }).waitFor();
    const started = await page.evaluate(() => Date.now());
    await page.clock.setSystemTime(started + 12 * hour);
    await page.evaluate(() => window.fault('runtime.startup-failed'));
    await status.filter({ hasText: '待上传 2 条' }).waitFor();
    await page.evaluate(() => {
      const key = 'ymcc.bug-report.v1';
      const legacy = JSON.parse(localStorage.getItem(key));
      delete legacy.savedAt;
      localStorage.setItem(key, JSON.stringify(legacy));
    });

    await page.clock.setSystemTime(started - 24 * hour);
    await page.reload();
    assert.equal(await page.evaluate(() => window.fixturePendingCount()), 2, 'Correcting the clock must not discard queued reports on startup');
    await page.clock.fastForward(11 * hour);
    assert.equal(requests.length, 0, 'Automatic upload must not run early after a clock correction');
    failure = true;
    await page.clock.fastForward(hour + 5_000);
    await status.filter({ hasText: '保留在本机' }).waitFor();
    assert.equal(requests.length, 1);
    failure = false;
    await page.clock.setSystemTime(started - 36 * hour);
    await page.reload();
    await status.filter({ hasText: '待上传 2 条' }).waitFor();
    await page.clock.fastForward(55 * 60_000);
    assert.equal(requests.length, 1, 'Must not skip the retry delay after a clock correction');
    await page.clock.fastForward(5 * 60_000 + 5_000);
    await status.filter({ hasText: '已确认 2 条' }).waitFor();
    const batch = [{ build, rule: 'runtime.webview-recovering' }, { build, rule: 'runtime.startup-failed' }];
    assert.deepEqual(requests, [batch, batch]);
    await page.clock.setSystemTime(started - 48 * hour);
    await page.reload();
    await page.evaluate(() => window.fault('runtime.webview-recovering'));
    assert.equal(await page.evaluate(() => window.fixturePendingCount()), 0, 'Clock correction must not clear confirmed signatures');
    assert.deepEqual(errors, []);
    assert.deepEqual(unauthorized, []);
    console.log('PASS clock rollback preserves pending and confirmed reports, dispatch timing and retry backoff');
  } else if (schedulerRaces) {
    const second = await context.newPage();
    await second.clock.install({ time: at });
    await second.goto(origin + '/fixture');
    const toggle2 = second.getByRole('switch', { name: '自动上传', exact: true });
    const status = page.locator('.bug-report [role=status]');
    const status2 = second.locator('.bug-report [role=status]');
    await toggle2.waitFor();
    // Keep the observing window ahead of the queue writer's simulated timestamps.
    await second.clock.setSystemTime((await page.evaluate(() => Date.now())) + 2_000);
    assert.equal(await toggle2.getAttribute('aria-checked'), 'true');
    await page.evaluate(() => window.fault('runtime.webview-recovering'));
    await status2.filter({ hasText: '待上传 1 条' }).waitFor();
    const settleReceipt = Promise.withResolvers();
    holdReceipt = settleReceipt.promise;
    const started = once(relayEvents, 'publish', { signal: AbortSignal.timeout(9_000) });
    try {
      await Promise.all([started, page.clock.fastForward(24 * 3_600_000 + 5_000), second.clock.fastForward(24 * 3_600_000 + 5_000)]);
      await page.waitForFunction(async () => {
        const locks = await navigator.locks.query();
        return locks.held.some(lock => lock.name === 'ymcc.bug-report.v1') && locks.pending.some(lock => lock.name === 'ymcc.bug-report.v1');
      });
      assert.deepEqual(requests, [[{ build, rule: 'runtime.webview-recovering' }]]);
    } finally {
      holdReceipt = undefined;
      settleReceipt.resolve();
    }
    await page.waitForFunction(async () => {
      const locks = await navigator.locks.query();
      return [...locks.held, ...locks.pending].every(lock => lock.name !== 'ymcc.bug-report.v1');
    });
    assert.deepEqual(await second.evaluate(() => JSON.parse(localStorage.getItem('ymcc.bug-report.v1')).pending), []);
    assert.equal(requests.length, 1);
    console.log('PASS two due windows share one browser upload lock and issue only one request');

    await page.evaluate(() => {
      window.fault('runtime.startup-failed');
      window.fixtureHoldPreferenceWrite = true;
    });
    await second.waitForFunction(() => window.fixturePendingCount() === 1);
    await toggle.click();
    await page.waitForFunction(() => typeof window.fixtureFinishPreferenceWrite === 'function');
    assert.equal(await page.evaluate(() => localStorage.getItem('ymcc-external-settings')), null);
    await second.clock.fastForward(24 * 3_600_000 + 5_000);
    await second.waitForFunction(() => document.querySelector('.bug-report [role=switch]')?.getAttribute('aria-checked') === 'false' ||
      window.fixturePendingCount() === 0);
    assert.equal(requests.length, 1, 'Another window must not upload while saving opt-out');
    assert.equal(await toggle2.getAttribute('aria-checked'), 'false');
    await page.evaluate(() => window.fixtureFinishPreferenceWrite());
    await page.getByRole('switch', { name: '自动上传', checked: false }).waitFor();
    await status.filter({ hasText: '待上传 1 条' }).waitFor();
    await second.getByRole('button', { name: '手动上传' }).click();
    await second.waitForFunction(() => window.fixturePendingCount() === 0);
    await status2.filter({ hasText: '已确认 1 条' }).waitFor();
    assert.deepEqual(requests[1], [{ build, rule: 'runtime.startup-failed' }]);
    await second.evaluate(() => localStorage.removeItem('ymcc.bug-report.v1'));
    await second.reload();
    await second.getByRole('switch', { name: '自动上传', checked: false }).waitFor();
    await second.evaluate(() => window.fault('runtime.startup-failed'));
    await second.clock.fastForward(24 * 3_600_000 + 5_000);
    assert.equal(requests.length, 2);
    assert.deepEqual(errors, []);
    assert.deepEqual(unauthorized, []);
    console.log('PASS opt-out arrests other windows immediately, persists across profile queue reset and permits manual upload');
  } else if (replayReports.length) {
    for (const report of replayReports) {
      const fixture = cases.get(report.rule);
      await page.evaluate(() => localStorage.clear());
      const runtimeUrl = new URL('/runtime-fixture', origin);
      if (report.route) runtimeUrl.searchParams.set('route', report.route);
      if (fixture.runtime === 'startup') runtimeUrl.searchParams.set('stall', '1');
      await page.goto(fixture.runtime ? runtimeUrl.href : origin + '/fixture');
      const status = page.locator('.bug-report [role=status]');
      await status.filter({ hasText: '待上传 0 条' }).waitFor();
      const received = requests.length;
      if (fixture.virtual) assert.equal(await page.evaluate(data => window.virtual(data).tone, virtualReady), 'on');
      if (fixture.webView) await page.evaluate(() => window.webView({ generation: '8', navigationId: '11' }));
      if (fixture.capability) {
        const control = await page.evaluate(({ kind, model }) => window.capability(kind, true, model), { kind: fixture.capability, model: report.model });
        assert.equal(control, fixture.capability === 'fan' ? null : true);
      }
      if (fixture.runtime && fixture.runtime !== 'startup') await page.waitForFunction(() => window.__YMCC_STARTUP_READY__?.routeReady);
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('ymcc.bug-report.v1')).pending.length), 0);
      if (fixture.runtime === 'startup') {
        await page.clock.fastForward(31_000);
        await page.locator('#yemancc-route-fallback[data-startup-failure=true]').waitFor();
        await page.waitForFunction(() => window.__YMCC_STARTUP_READY__?.routeStatus === 'route-degraded');
      } else if (fixture.runtime === 'vue') {
        await page.locator('#fixture-vue-error').click();
        await page.locator('#yemancc-route-fallback').waitFor();
      } else if (fixture.runtime) {
        await page.evaluate(kind => {
          window.addEventListener(kind, event => event.preventDefault(), { once: true });
          if (kind === 'error') {
            window.addEventListener('fixture-script-event', () => { throw new Error('fixture private window error'); }, { once: true });
            window.dispatchEvent(new Event('fixture-script-event'));
          } else void Promise.reject(new Error('fixture private rejection'));
        }, fixture.runtime);
      } else {
        const observation = await page.evaluate(async ({ fixture, model }) => {
          window.fixtureReplay = { model, fan: fixture.fan, curve: fixture.curve, fault: true };
          if (fixture.virtual) return window.virtual(fixture.virtual).tone;
          if (fixture.fan) return window.fanRead(false, fixture.curve);
          if (fixture.capability) return window.capability(fixture.capability, false, model);
          if (fixture.battery === 'read') return window.chargeRead();
          if (fixture.battery === 'set') return window.chargeSet();
          window.webView(fixture.webView);
        }, { fixture, model: report.model });
        const expected = fixture.tone ?? (fixture.capability === 'fan' ? 'FAN_UNSUPPORTED' : fixture.capability || fixture.battery === 'set' ? false : fixture.battery === 'read' ? 'invalid' : fixture.fan);
        assert.equal(observation, expected);
      }
      await status.filter({ hasText: '待上传 1 条' }).waitFor().catch(async cause => {
        const rows = await page.evaluate(() => JSON.parse(localStorage.getItem('ymcc.bug-report.v1')).pending);
        throw new Error(`${report.rule} did not queue one report: ${JSON.stringify(rows)}`, { cause });
      });
      await page.clock.fastForward(23 * 3_600_000);
      assert.equal(requests.length, received);
      await page.clock.fastForward(3_600_000 + 3_000);
      await status.filter({ hasText: '已确认 1 条' }).waitFor();
      assert.deepEqual(requests.slice(received), [[report]], 'Issue replay must produce exactly the same minimal diagnostic');
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('ymcc.bug-report.v1')).pending.length), 0);
      console.log(`PASS ${report.rule}${issueNumber ? ` from public issue #${issueNumber}` : ' from a synthetic Issue'} (${report.build} on source ${sourceBuild}; loopback only)`);
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(unauthorized, []);
  } else if (liveReport) {
    await page.evaluate(() => window.virtual({ state: 'active', requestedPersona: 'elite', boundPersona: 'elite',
      hostAlive: true, prepared: true, neutralized: true, frameAccepted: true, sourceLive: true }));
    await page.clock.fastForward(24 * 3_600_000 + 3_000);
    await page.getByRole('status').filter({ hasText: `GitHub #${liveIssue}` }).waitFor();
    assert.deepEqual(requests, [[liveReport]]);
    assert.deepEqual(errors, []);
    assert.deepEqual(unauthorized, []);
    console.log(`PASS real browser automatic upload without GitHub sign-in, existing GitHub issue #${liveIssue}`);
  } else {
  await interval.click();
  assert.deepEqual((await page.getByRole('option').allTextContents()).map(t => t.trim()), ['1 小时', '2 小时', '4 小时', '8 小时', '12 小时', '24 小时', '48 小时']);
  await page.getByRole('option', { name: '24 小时', exact: true }).click();
  assert.equal(await page.evaluate(() => window.fanRead(true)), 'FAN_UNSUPPORTED');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('ymcc.bug-report.v1')).pending.length), 0,
    'old fan session must not enqueue a report');
  const observations = await page.evaluate(async () => {
    window.virtual({ state: 'active', requestedPersona: 'elite', boundPersona: 'elite', hostAlive: true, prepared: true,
      neutralized: true, frameAccepted: true, sourceLive: true });
    const readings = [await window.fanRead(false), await window.chargeRead()];
    window.fault('runtime.vue-error', { model: 'AYANEO3', runtimeRoute: true, account: 'not-sent' });
    window.fault('runtime.vue-error', { runtimeRoute: true });
    return readings;
  });
  assert.deepEqual(observations, ['FAN_UNSUPPORTED', 'invalid']);
  await page.waitForFunction(() => document.querySelector('[role=status]')?.textContent === '待上传 4 条');
  await page.clock.fastForward(23 * 3_600_000);
  assert.equal(requests.length, 0);
  await page.clock.fastForward(3_600_000 + 3_000);
  await page.waitForFunction(() => document.querySelector('[role=status]')?.textContent.includes('已确认 4 条'));
  assert.deepEqual(requests, [[{ build, rule: 'virtual.host-epoch-missing' }, { build, rule: 'fan.adapter-unsupported', model: 'ayaneo-3' },
    { build, rule: 'capability.charge-contract-invalid' }, { build, rule: 'runtime.vue-error', route: 'settings' }]]);
  await toggle.click();
  await interval.click();
  await page.getByRole('option', { name: '1 小时', exact: true }).click();
  await page.evaluate(() => window.fault('virtual.return-unconfirmed'));
  await page.clock.fastForward(49 * 3_600_000);
  assert.equal(requests.length, 1);
  await page.reload();
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  assert.match(await interval.innerText(), /1 小时/);
  failure = true;
  await page.getByRole('button', { name: '手动上传' }).click();
  await page.waitForFunction(() => document.querySelector('[role=status]')?.textContent.includes('保留在本机'));
  assert.equal(requests.length, 2);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('[role=status]')?.textContent === '待上传 1 条');
  failure = false;
  await page.getByRole('button', { name: '手动上传' }).focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('[role=status]')?.textContent.includes('已确认 1 条'));
  assert.equal(requests.length, 3);
  const unsupportedBuild = build === '0.0.1' ? '0.0.2' : '0.0.1';
  await page.evaluate(({ oldBuild, currentBuild }) => {
    const key = 'ymcc.bug-report.v1';
    const rows = JSON.parse(localStorage.getItem(key));
    rows.pending.unshift({ report: { build: oldBuild, rule: 'capability.charge-contract-invalid' }, first: Date.now() });
    for (const route of ['settings', 'fan']) {
      rows.pending.push({ report: { build: currentBuild, rule: 'runtime.startup-failed', route }, first: Date.now() });
    }
    localStorage.setItem(key, JSON.stringify(rows));
    window.fault('runtime.startup-failed');
  }, { oldBuild: unsupportedBuild, currentBuild: build });
  await page.getByRole('button', { name: '手动上传' }).click();
  await page.getByRole('status').filter({ hasText: '1 条延后重试' }).waitFor();
  assert.deepEqual(requests[3], [{ build, rule: 'runtime.startup-failed' }]);
  await page.reload();
  await page.getByRole('status').filter({ hasText: '待上传 1 条' }).waitFor();
  await page.getByRole('button', { name: '手动上传' }).click();
  await page.getByRole('status').filter({ hasText: '暂未开放待传版本' }).waitFor();
  assert.equal(requests.length, 4);
  await page.evaluate(() => {
    window.webView({ generation: '7', navigationId: '10' });
    window.webView({ generation: '8', navigationId: '0', bugReportWebViewFailure: true });
    window.webView({ generation: 'child-2', navigationId: '1', bugReportWebViewFailure: true });
    window.webView({ generation: '8', navigationId: '11', bugReportWebViewFailure: 'true' });
  });
  await page.getByRole('button', { name: '手动上传' }).click();
  assert.equal(requests.length, 4);
  await page.evaluate(() => window.webView({ generation: '8', navigationId: '11', bugReportWebViewFailure: true,
    nativePath: 'C:/Users/private/test.exe' }));
  await page.getByRole('button', { name: '手动上传' }).click();
  await page.getByRole('status').filter({ hasText: '已确认 1 条' }).waitFor();
  assert.deepEqual(requests[4], [{ build, rule: 'runtime.webview-recovering' }]);
  assert.equal(await page.evaluate(() => window.chargeSet()), false);
  await page.getByRole('button', { name: '手动上传' }).click();
  await page.getByRole('status').filter({ hasText: '已确认 1 条' }).waitFor();
  assert.deepEqual(requests[5], [{ build, rule: 'capability.charge-adapter-failed', model: 'ayaneo-3' }]);
  await page.setViewportSize({ width: 1280, height: 800 });
  const widths = await page.locator('.bug-report-controls button').evaluateAll(buttons => buttons.map(b => [b.clientWidth, b.scrollWidth]));
  assert.equal(widths.length, 3);
  assert.ok(widths.every(([visible, content]) => content <= visible));
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole('switch', { name: '自动上传', checked: false }).waitFor();
  assert.match(await interval.innerText(), /1 小时/);
  await page.evaluate(() => window.fault('runtime.webview-recovering'));
  await page.clock.fastForward(48 * 3_600_000 + 3_000);
  assert.equal(requests.length, 6);
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.setItem('ymcc-external-settings', JSON.stringify({ enabled: true, hours: 1 }));
    sessionStorage.setItem('reject-preference-write', '1');
  });
  await page.reload();
  await page.getByRole('switch', { name: '自动上传', checked: true }).click();
  await page.getByRole('status').filter({ hasText: '无法保存上传设置' }).waitFor();
  await page.evaluate(() => {
    window.fault('runtime.webview-recovering');
    sessionStorage.removeItem('reject-preference-write');
  });
  await page.reload();
  await page.getByRole('switch', { name: '自动上传', checked: false }).waitFor();
  assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('ymcc-external-settings')).enabled), false);
  await page.clock.fastForward(48 * 3_600_000 + 3_000);
  assert.equal(requests.length, 6);
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.setItem('reject-preference-read', '1');
  });
  await page.reload();
  await page.getByRole('status').filter({ hasText: '无法确认上传设置' }).waitFor();
  await page.evaluate(() => window.fault('runtime.webview-recovering'));
  await page.clock.fastForward(48 * 3_600_000 + 3_000);
  assert.equal(requests.length, 6);
  assert.deepEqual(errors, []);
  assert.deepEqual(unauthorized, []);
  console.log('PASS UI defaults, 7 intervals, 24h dispatch, mixed-version receipt, actual Fan and Battery bridge paths, rule-scoped context and durable opt-out');
  }
} finally {
  await browser?.close();
  await vite?.close();
  await Promise.all([ui, relay].map(server => new Promise(resolve => server.close(resolve))));
}
