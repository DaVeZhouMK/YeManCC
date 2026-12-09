// Exercise the shipped page with only the WebView2 transport and clock replaced.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';

const [distArg, outArg] = process.argv.slice(2);
assert(distArg && outArg, 'Usage: node tools/monitor_hud_output_artifact_selftest.mjs <vite-dist> <evidence-dir>');
const dist = path.resolve(distArg), out = path.resolve(outArg);
const require = createRequire(process.env.YMCC_UI_BROWSER_MODULE_DIR
  ? path.join(process.env.YMCC_UI_BROWSER_MODULE_DIR, '_hud_artifact.cjs') : import.meta.url);
const { chromium } = require('playwright');
const entry = 'hud-output.html';
const assets = new Map(), checks = [], errors = [], states = {};
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
assert(fs.statSync(path.join(dist, entry)).isFile());
fs.mkdirSync(out, { recursive: true });
const server = createServer((req, res) => {
  const name = req.url.split('?')[0].slice(1);
  if (name !== entry && !/^assets\/[\w.-]+\.(?:js|css)$/.test(name)) return res.writeHead(404).end();
  try {
    if (!assets.has(name)) assets.set(name, fs.readFileSync(path.join(dist, name)));
    res.writeHead(200, { 'Content-Type': mime[path.extname(name)] }).end(assets.get(name));
  } catch (error) {
    errors.push(String(error));
    res.writeHead(404).end();
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

const hudId = 1, nonce = 'artifact-hud-replay-20261209', start = 1700000000000;
const frameFields = ['fps', 'fps1', 'frametime', 'frametimeGraph'];
const fields = Object.fromEntries([...frameFields, 'cpuTemp', 'cpuPower', 'fpsLimit'].map(key => [key, true]));
let browser, ok = false;
try {
  browser = await chromium.launch({
    headless: true, executablePath: process.env.YMCC_UI_BROWSER_EXE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', error => errors.push(String(error)));
  await page.clock.install({ time: start });
  await page.clock.pauseAt(start + 1000);
  await page.addInitScript(() => {
    const channel = new EventTarget();
    window.__hudRequests = [];
    window.__hudReceive = data => channel.dispatchEvent(new MessageEvent('message', { data }));
    window.chrome ??= {};
    window.chrome.webview = {
      addEventListener: channel.addEventListener.bind(channel),
      postMessage(request) {
        window.__hudRequests.push(request);
        if (request.cmd === 'desktopHud.ready') queueMicrotask(() => window.__hudReceive({
          id: request.id, result: { id: request.args.hudId, width: 1280, height: 720 },
        }));
        if (request.cmd === 'desktopHud.layout' || request.cmd === 'desktopHud.close') {
          queueMicrotask(() => window.__hudReceive({ id: request.id, result: true }));
        }
      },
    };
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/${entry}?hudId=${hudId}&nonce=${nonce}`);
  const requests = () => page.evaluate(() => window.__hudRequests);
  const ready = (await requests()).filter(r => r.cmd === 'desktopHud.ready');
  assert.equal(ready.length, 1);
  assert.deepEqual(ready[0].args, { hudId, nonce });

  let seq = 0;
  async function send({ source = 'hwinfo-presented', unlabelled = false, fps = 101, ...envelope } = {}) {
    const now = await page.evaluate(() => Date.now());
    const data = {
      source: 'ymcc-uniform', stale: false, hardwareSession: 1,
      ...(!unlabelled && { fpsSource: source }), fpsObservedAt: now, fpsTarget: 'session|generation|2264|created',
      freshUntil: { fps: now + 5000, fps1: now + 5000, frametime: now + 5000, hardware: now + 6000, fpsLimit: now + 6000 },
      values: { fps, fps1: 79, frametime: 9.9, cpuTemp: 65, cpuPower: 27.5, fpsLimit: 144 },
      coreUsage: [], coreClocks: [], frameTimes: [9.9, 9.1, 11, 9.3, 10.4, 9.9, 8.7, 10.1],
    };
    await page.evaluate(data => window.__hudReceive({ event: 'desktopHud.frame', data }), {
      type: 'desktop-hud', protocol: 1, hudId, nonce, seq: ++seq, expiresAt: now + 6500, show: true,
      preferences: { enabled: true, output: 'ymcc', ymcc: { fields, hideUnavailable: true, dragLocked: true } },
      data, ...envelope,
    });
    await page.clock.runFor(40);
  }
  async function shape(label) {
    const state = await page.locator('#hud').evaluate(root => ({
      visibility: getComputedStyle(root).visibility,
      fpsLabel: root.querySelector('[data-hud-metric="fps"] .hud-fps-label, [data-hud-metric="fps"] .hud-honeycomb-fps-caption')?.textContent.trim(),
      fields: Object.fromEntries(Array.from(root.querySelectorAll('[data-hud-metric]'), node => {
        const value = node.dataset.hudMetric === 'fps' ? node.querySelector('strong') : node;
        return [node.dataset.hudMetric, value?.textContent.trim()];
      })),
    }));
    states[label] = state;
    return state;
  }
  function hardware(state) {
    assert.equal(state.visibility, 'visible');
    assert.match(state.fields.cpuTemp, /65/);
    assert.match(state.fields.cpuPower, /27\.5/);
    assert.match(state.fields.fpsLimit, /144/);
  }
  function noFps(state) {
    hardware(state);
    assert.equal(state.fields.fps, 'FPS'); // Selected placeholder, not a measurement.
    for (const key of frameFields.slice(1)) assert(!Object.hasOwn(state.fields, key), JSON.stringify(state));
  }
  function hasFps(state, fps = 101) {
    hardware(state);
    assert.equal(state.fields.fps, String(fps));
    assert.match(state.fields.fps1, /79/);
    assert.match(state.fields.frametime, /9\.9/);
    assert(Object.hasOwn(state.fields, 'frametimeGraph'));
  }

  await send({ nonce: 'different-hud-nonce' });
  assert.deepEqual((await shape('foreign nonce')).fields, {});
  checks.push('foreign nonce cannot mount the production HUD');

  for (const source of ['rtss', undefined]) {
    for (let i = 0; i < 4; i++) {
      await send({ source, unlabelled: !source, fps: 199 });
      noFps(await shape(`${source ?? 'unlabelled'} packet ${i + 1}`));
      if (i < 3) await page.clock.runFor(960);
    }
    checks.push(`${source ?? 'unlabelled'} measurements cannot qualify; temperature, watts and configured cap remain`);
  }

  for (let i = 0; i < 4; i++) {
    await send();
    const state = await shape(`HWiNFO packet ${i + 1}`);
    if (i < 3) { noFps(state); await page.clock.runFor(960); }
    else hasFps(state);
  }
  checks.push('four advancing HWiNFO samples qualify FPS, low, frame time and curve at three seconds');

  await send({ source: 'hwinfo-lossless-presented' });
  const lossless = await shape('Lossless source on the same numeric FPS');
  hasFps(lossless);
  assert.equal(lossless.fpsLabel, 'LS FPS');
  await send({ source: 'hwinfo-lossless-presented', fps: 199 });
  hasFps(await shape('Lossless readout'), 199);
  await send();
  const gameAgain = await shape('game source after Lossless output');
  hasFps(gameAgain);
  assert.equal(gameAgain.fpsLabel, 'FPS帧数');
  checks.push('Lossless FPS is labeled on the production HUD and switches back to game FPS without relabeling the control');

  await send({ source: 'rtss', fps: 199, seq: seq - 1 });
  hasFps(await shape('reordered RTSS packet'));
  await send({ source: 'rtss', fps: 199 });
  noFps(await shape('accepted transport with RTSS measurement'));
  checks.push('reordered packet is ignored; admitted RTSS packet cannot supply FPS');

  await send({ fps: 103 });
  hasFps(await shape('fresh HWiNFO resumes'), 103);
  await page.clock.runFor(4960);
  noFps(await shape('measurement deadline reached, live transport'));
  checks.push('FPS expiry clears the frame family before hardware or transport expires');

  await page.clock.runFor(1500);
  const calls = await requests();
  assert.equal(calls.filter(r => r.cmd === 'desktopHud.close').length, 1);
  assert(calls.some(r => r.cmd === 'desktopHud.layout' && r.args.width > 0 && r.args.height > 0));
  assert.equal((await shape('transport deadline reached')).visibility, 'hidden');
  assert.deepEqual(errors, []);
  assert(assets.has(entry) && [...assets.keys()].some(name => name.endsWith('.js')));
  checks.push('layout was acknowledged and the expired transport closes once');
  ok = true;
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
  const artifactHashes = Object.fromEntries([...assets].map(([name, bytes]) => [name, createHash('sha256').update(bytes).digest('hex')]));
  const result = { ok, checks, states, errors, artifactHashes, dist, scope: 'Shipped Vite HUD page; mocked WebView2 transport and clock. No hardware, Windows hit-test or game validation.' };
  fs.writeFileSync(path.join(out, 'HUD-OUTPUT-ARTIFACT.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ ok, passed: checks.length, out }));
}
