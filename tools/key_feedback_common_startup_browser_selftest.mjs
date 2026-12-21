// Actual PowerView, shared switch and directional dispatcher; isolated settings and scheduler ports.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { listenBootFixture, runtimeBundle } from './boot_modes_fixture/harness.mjs';
import { buildBrowser } from './boot_modes_fixture/buildBrowser.mjs';

assert(process.argv[2], 'Supply a fresh evidence path');
const output = path.resolve(process.argv[2]);
fs.mkdirSync(output);
const runtime = await runtimeBundle(output);
const build = await buildBrowser(output, await runtime.boot.captureBootModeSnapshot(), { keyFeedback: true });
const assets = { '/': [build.html, 'text/html'], '/boot-browser.js': [build.js, 'text/javascript'], '/boot-browser.css': [build.css, 'text/css'] };
const server = createServer((req, res) => {
  const asset = assets[req.url];
  if (!asset) return res.writeHead(404).end();
  return res.writeHead(200, { 'content-type': asset[1] }).end(asset[0]);
});
await listenBootFixture(server);
const origin = `http://127.0.0.1:${server.address().port}`;
const modules = process.env.YMCC_UI_BROWSER_MODULE_DIR || 'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const { chromium } = createRequire(path.join(modules, '_boot-feedback.cjs'))('playwright');
const cases = [], errors = [];
let browser;
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  for (const height of [720, 800]) {
    const page = await browser.newPage({ viewport: { width: 1280, height }, hasTouch: true });
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', r => r.request().url().startsWith(origin + '/') || r.request().url().startsWith('data:') ? r.continue() : r.abort());
    await page.addInitScript(() => {
      window.__bootCommonFixture = {
        taskOn: false, applied: [], fail: false, hold: false, taskResult: null, release: null,
        async save(section, value, expected) {
          if (this.hold) await new Promise(resolve => this.release = resolve);
          if (this.fail) throw Error('fixture source conflict');
          if (expected !== undefined && this.peerWon) return false;
          this.applied.push({ section, value: structuredClone(value) });
          return true;
        },
        async applyTask(enabled) {
          if (this.taskResult === 'reject') throw Error('fixture scheduler rejection');
          if (this.taskResult === 'mismatch') return this.taskOn;
          this.taskOn = enabled;
          return this.taskOn;
        },
      };
    });
    const service = page.locator('[data-boot-startup-group="services"]');
    const control = name => service.getByRole('switch', { name, exact: true });
    const boot = page.getByRole('switch',{name:'YMCC 开机启动',exact:true});
    const desktop = control('全局桌面模式');
    const overlay = control('游戏中启用 Steam 界面');
    const gameBar = control('允许手柄打开 Game Bar');
    const fan = control('风扇控制');
    const rtss = control('RTSS 监控');
    const energy = control('能源之星');
    const memory = control('清理一次内存');
    const network = control('网络加速');

    const gpu = control('硬件加速GPU计划');
    const afterRender = () => page.evaluate(() => window.__bootAfterRender());
    const focus = target => target.evaluate(el => window.__bootGamepad.focus(el));
    const input = action => page.evaluate(action => window.__bootFeedback.command(action), action);
    const journal = () => page.evaluate(() => window.__bootMemory.nativeCalls);
    const sounds = async () => (await journal()).filter(call => call.op === 'event.keyFeedback.sound').map(call => call.value);
    const checked = target => target.getAttribute('aria-checked');
    const writes = async () => (await journal()).filter(call => call.op.startsWith('common.write.'));
    const configReads = async () => (await journal()).filter(call => call.op === 'common.read.settings' && call.value === 'startupDesired').length;
    const configure = patch => page.evaluate(patch => Object.assign(window.__bootCommonFixture, patch), patch);
    const release = async () => {
      await page.waitForFunction(() => typeof window.__bootCommonFixture.release === 'function');
      await page.evaluate(() => window.__bootCommonFixture.release());
    };
    const reset = async () => {
      await page.goto(origin + '/');
      await page.evaluate(() => window.__bootFeedback.start());
      await page.waitForFunction(() => window.__bootFeedback.ready());
      await gameBar.waitFor();
      await page.waitForFunction(() => document.querySelector('[aria-label="允许手柄打开 Game Bar"]:enabled'));
      assert.deepEqual(await sounds(), [], 'read and mount do not send feedback');
    };
    const verify = async (name, scenario) => {
      try { await reset(); await scenario(); cases.push({ height, name, pass: true }); }
      catch (error) { cases.push({ height, name, pass: false, error: String(error.stack || error) }); }
    };
    const expectCue = (actual, cue) => assert.deepEqual(actual, cue ? [{ cue, document: 'boot-feedback', power: [2, 0, 0] }] : []);
    await verify('desktop scheduler read failure preserves the last state without accepting a change', async () => {
      assert.equal(await checked(desktop), 'true');
      await configure({desktopReadFailure:true});
      await page.evaluate(async () => { window.__bootShowPower(false); await window.__bootAfterRender(); window.__bootShowPower(true); });
      await page.getByText('任务状态未确认', {exact:true}).waitFor();
      assert.equal(await desktop.isDisabled(), true);
      assert.equal(await checked(desktop), 'true');
      assert.deepEqual(await writes(), []);
      await configure({desktopReadFailure:false});
      await page.evaluate(async () => { window.__bootShowPower(false); await window.__bootAfterRender(); window.__bootShowPower(true); });
      await desktop.and(page.locator(':enabled')).waitFor();
      assert.equal(await checked(desktop), 'true');
      assert.deepEqual(await writes(), []);
    });
    await verify('common programs reachable from YMCC startup',async()=>{
      await focus(boot);
      for(const step of ['start','audioOptimization','frameGeneration','steamcheat']){
        await input('nav-down');
        const selected=await page.evaluate(()=>document.activeElement?.closest('[data-app-module]')?.dataset.appModule||
          (document.activeElement?.closest('.launch .start')?'start':document.activeElement?.outerHTML.slice(0,180)));
        assert.equal(selected,step);
      }
      assert.deepEqual(await writes(),[]);
    });
    await verify('custom app toggle, launch and delete lanes stay separate',async()=>{
      await page.evaluate(()=>{
        window.__bootMemory.setCommonApps({ok:true,fixed:{steamscale:{enabled:true,token:'one'},steamcheat:{enabled:false,token:'two'}},
          custom:[{id:'test',name:'自选测试程序',exe:'C:/fixture/selected.exe',enabled:true,token:'three'}]});
        window.dispatchEvent(new CustomEvent('ipc:steam.links.config.editCompleted',{detail:{requestId:'fixture-external'}}));
      });
      const row=page.locator('[data-app-module=custom]');
      await row.waitFor();
      const select=async(direction,locator)=>{
        await input(direction);
        assert(await locator.evaluate(el=>el===document.activeElement),direction+' '+await page.evaluate(()=>document.activeElement.outerHTML.slice(0,180)));
      };
      const fixed=page.locator('[data-app-module=steamcheat]');
      const on=row.getByRole('button',{name:'启动',exact:true});
      const off=row.getByRole('button',{name:'不启动',exact:true});
      await focus(fixed.getByRole('button',{name:'启动',exact:true}));
      await select('nav-down',on);
      await select('nav-left',off);
      await select('nav-left',row.locator('.play'));
      await select('nav-right',off);
      await select('nav-right',on);
      await select('nav-right',row.locator('.remove'));
      await select('nav-up',fixed.locator('.remove'));
      await select('nav-down',row.locator('.remove'));
      assert(!(await journal()).some(c=>['fixture.picker','fixture.launch','fixture.linkedEdit','ipc.steam.links.config.edit'].includes(c.op)));
    });
    await verify('real directional entry and one acknowledged A, touch', async () => {
      await focus(desktop);
      async function move(direction, next) {
        const before = (await sounds()).length;
        await input(direction);
        assert(await next.evaluate(el=>el===document.activeElement),
          'expected '+await next.evaluate(el=>el.outerHTML.slice(0,145))+' got '+await page.evaluate(()=>document.activeElement?.outerHTML.slice(0,145)));
        expectCue((await sounds()).slice(before), 'BasicNav');
      }
      for (const next of [overlay, gameBar, fan, rtss, energy, memory, network, gpu]) await move('nav-down', next);
      for (const next of [network, memory, energy, rtss, fan, gameBar, overlay, desktop]) await move('nav-up', next);
      for (const next of [overlay, gameBar, fan]) await move('nav-down', next);
      assert.deepEqual(await writes(), [], 'moving focus must not change any preference');
      const before = (await sounds()).length;
      await input('confirm');
      await afterRender();
      assert.equal(await checked(fan), 'true');
      expectCue((await sounds()).slice(before), 'ToggleOn');
      const row = fan.locator('..').locator('.toggle-label');
      await row.tap();
      await afterRender();
      expectCue((await sounds()).slice(before + 1), 'ToggleOff');
      assert.deepEqual((await writes()).map(x => x.value), [
        { expected: false, enabled: true },
        { expected: true, enabled: false },
      ]);
    });
    for (const kind of ['rejected', 'peer-won', 'route-roundtrip', 'covered', 'muted']) await verify(`delayed fan save: ${kind}`, async () => {
      await configure({ hold: true, fail: kind === 'rejected', peerWon: kind === 'peer-won' });
      await focus(fan);
      await input('confirm');
      await page.waitForFunction(() => typeof window.__bootCommonFixture.release === 'function');
      assert.deepEqual(await sounds(), [], 'no cue until the awaited save');
      if (kind === 'route-roundtrip') {
        await page.evaluate(() => window.__bootShowPower(false));
        await page.locator('[data-boot-other-route]').waitFor({ state: 'attached' });
        await page.evaluate(() => window.__bootShowPower(true));
        await fan.waitFor();
      } else if (kind === 'covered') {
        await page.evaluate(() => {
          const cover = document.createElement('div');
          cover.dataset.gpModal = '';
          cover.style.cssText = 'position:fixed;inset:0;z-index:99999';
          cover.append(document.createElement('button'));
          document.body.append(cover);
        });
      } else if (kind === 'muted') {
        await page.evaluate(() => { window.__bootFeedback.sound(false); window.__bootFeedback.sound(true); });
      }
      await release();
      await page.waitForFunction(() => document.querySelector('[aria-label="风扇控制"]:enabled'));
      await afterRender();
      assert.equal(await checked(fan), String(kind !== 'rejected'));
      assert.equal(await page.evaluate(() => window.__bootCommonFixture.applied.length), ['rejected', 'peer-won'].includes(kind) ? 0 : 1);
      assert.equal((await writes()).length, 1, 'no replay, rollback write, or second operation');
      expectCue(await sounds(), null);
    });
    for (const mode of ['ack', 'mismatch', 'reject']) await verify(`control center: saved preference and scheduler ${mode}`, async () => {
      const readsBefore = await configReads();
      await configure({ taskResult: mode });
      await boot.tap();
      await page.waitForFunction(() => document.querySelector('[aria-label="YMCC 开机启动"]:enabled'));
      await afterRender();
      assert.deepEqual((await writes()).map(x => x.op), mode === 'ack' ? ['common.write.bootMirror', 'common.write.settings'] : ['common.write.bootMirror']);
      expectCue(await sounds(), mode === 'ack' ? 'ToggleOn' : null);
      assert.equal(await checked(boot), String(mode === 'ack'), 'switch displays task state, not saved-only intent');
      assert.equal(await configReads(), readsBefore+(mode==='ack'?0:1),
        'only a failed scheduler update performs one reconciliation read');
      assert.equal(await page.locator('.boot-retry-btn').count(),mode==='ack'?0:1);
      if (mode !== 'ack') {
        await configure({ taskResult: 'ack' });
        await focus(boot);
        await input('confirm');
        await afterRender();
        assert.equal(await checked(boot), 'true');
        expectCue(await sounds(), 'ToggleOn');
        assert.deepEqual((await writes()).map(x => x.op), ['common.write.bootMirror', 'common.write.bootMirror', 'common.write.settings']);
      }
    });
    await page.close();
  }
} finally {
  await browser?.close();
  server.close();
  fs.writeFileSync(path.join(output, 'common-startup-feedback.json'), JSON.stringify({ cases, errors, sourceHashes: build.sourceHashes }, null, 2));
}
for (const entry of cases.filter(x => !x.pass)) console.error(entry.height, entry.name, entry.error);
assert.deepEqual(errors, []);
assert.equal(cases.filter(x => !x.pass).length, 0);
console.log(`PASS common startup feedback: ${cases.length} isolated browser cases`);
