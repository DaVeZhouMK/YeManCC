// Actual boot-mode page and gamepad dispatcher. Record feedback IPC, not audio hardware.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { listenBootFixture, runtimeBundle } from './boot_modes_fixture/harness.mjs';
import { buildBrowser } from './boot_modes_fixture/buildBrowser.mjs';

assert(process.argv[2], 'Supply a fresh evidence path');
const out = path.resolve(process.argv[2]);
fs.mkdirSync(out);
const runtime = await runtimeBundle(out);
const built = await buildBrowser(out, await runtime.boot.captureBootModeSnapshot(), { keyFeedback: true });
const staticFiles = { '/': [built.html, 'text/html'], '/boot-browser.js': [built.js, 'text/javascript'], '/boot-browser.css': [built.css, 'text/css'] };
const server = createServer((req,res) => {
  const asset = staticFiles[req.url];
  if (!asset) { res.writeHead(404).end(); return; }
  res.writeHead(200, {'content-type':asset[1]}).end(asset[0]);
});
await listenBootFixture(server);
const origin = `http://127.0.0.1:${server.address().port}`;
const modules = process.env.YMCC_UI_BROWSER_MODULE_DIR || 'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const { chromium } = createRequire(path.join(modules, '_boot-feedback.cjs'))('playwright');
const cases = [], errors = [];
let browser;
try {
  browser = await chromium.launch({ channel:'msedge', headless:true });
  for (const height of [720,800]) {
    const page = await browser.newPage({ viewport:{ width:1280,height } });
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(origin+'/') || route.request().url().startsWith('data:') ? route.continue() : route.abort());
    await page.goto(origin+'/');
    await page.getByRole('button',{name:'编辑配置',exact:true}).click();
    const workbench = page.locator('.boot-workbench');
    await workbench.waitFor();
    await page.evaluate(() => window.__bootFeedback.start());
    await page.waitForFunction(() => window.__bootFeedback.ready());

    const baseline = await page.evaluate(() => structuredClone(window.__bootMemory.document));
    const track = () => page.evaluate(() => window.__bootMemory.nativeCalls.filter(call=>call.op==='event.keyFeedback.sound').map(call=>call.value));
    const focus = control => control.evaluate(el => window.__bootGamepad.focus(el));
    const active = control => control.evaluate(el => document.activeElement===el);
    async function action(key, expected) {
      const before = (await track()).length;
      await page.evaluate(async key => {
        window.__bootFeedback.command(key);
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      },key);
      const requests = (await track()).slice(before);
      assert.deepEqual(requests, expected ? [{cue:expected,document:'boot-feedback',power:[2,0,0]}] : [], `${height} ${key}`);
    }

    const category = name => workbench.locator(`[data-boot-category="${name}"]`);
    await category('input').click();
    const perf = category('performance');
    await focus(perf);
    await action('nav-right','InnerTabs');
    assert.equal(await perf.getAttribute('aria-pressed'),'true');
    assert.equal(await workbench.locator('[data-boot-module="performance"]').evaluate(el=>el.contains(document.activeElement)),true);
    await action('nav-left','BasicNav');
    assert.equal(await active(perf),true);
    await action('confirm',null);
    await action('nav-right','BasicNav');
    assert.equal(await workbench.locator('[data-boot-module="performance"]').evaluate(el=>el.contains(document.activeElement)),true);
    cases.push({height, path:'category switch; left out; no-op A; right in'});

    const dc = workbench.getByRole('button',{name:'电池 DC',exact:true});
    const ac = workbench.getByRole('button',{name:'交流电 AC',exact:true});
    await focus(ac); await action('nav-right','BasicNav'); assert.equal(await active(dc),true);
    assert.equal(await ac.getAttribute('aria-pressed'),'true');
    await action('confirm','InnerTabs'); assert.equal(await dc.getAttribute('aria-pressed'),'true');
    await action('nav-left','BasicNav'); assert.equal(await active(ac),true);
    await action('confirm','InnerTabs'); assert.equal(await ac.getAttribute('aria-pressed'),'true');
    assert.deepEqual(await page.evaluate(()=>window.__bootMemory.document),baseline);
    cases.push({height, path:'AC/DC forward and reverse; A switches only the draft view'});
    await page.close();
  }
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({passed:cases.length}));
} finally {
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
  fs.writeFileSync(path.join(out,'boot-feedback.json'),JSON.stringify({cases,errors,sourceHashes:built.sourceHashes,scope:'actual boot UI and gamepad dispatcher; isolated IPC ports'},null,2));
}
