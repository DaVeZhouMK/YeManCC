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
    const page = await browser.newPage({ viewport:{ width:1280,height },hasTouch:true });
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
    async function expects(run, expected, label) {
      const before = (await track()).length;
      await run();
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const requests = (await track()).slice(before);
      assert.deepEqual(requests, expected ? [{cue:expected,document:'boot-feedback',power:[2,0,0]}] : [], `${height} ${label}`);
    }
    const action=(key,expected)=>expects(()=>page.evaluate(key=>window.__bootFeedback.command(key),key),expected,key);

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

    await category('optimization').tap();
    const libraryEntry=workbench.getByRole('button',{name:'管理全局快捷应用',exact:true});
    const library=page.getByRole('dialog',{name:'全局快捷应用库',exact:true});
    await focus(libraryEntry);
    await action('confirm','ShowModal');
    await library.waitFor();
    await action('back','HideModal');
    assert.equal(await library.count(),0);
    assert.equal(await active(libraryEntry),true);
    await expects(()=>libraryEntry.tap(),'ShowModal','touch opens application library');
    await expects(()=>library.getByRole('button',{name:'返回',exact:true}).tap(),'HideModal','touch cancels application library');
    assert.equal(await active(libraryEntry),true);
    await expects(()=>libraryEntry.evaluate(el=>el.click()),null,'programmatic opens stay silent');
    await action('back',null);
    assert.equal(await library.count(),0);

    await action('confirm','ShowModal');
    const name=library.getByRole('textbox',{name:'应用名称'}), appPath=library.getByRole('textbox',{name:'应用路径'});
    const add=library.getByRole('button',{name:'添加到全局应用库',exact:true});
    await name.fill('Fixture App');
    await appPath.fill('C:\\Fixture\\App.exe');
    await page.evaluate(()=>window.__bootMemory.apps.push({name:'External Winner',path:'c:/fixture/app.exe'}));
    await focus(add);
    await action('confirm',null);
    assert.match(await library.getByRole('alert').textContent(),/已在全局快捷应用库/);
    assert.equal(await page.evaluate(()=>window.__bootMemory.apps.filter(app=>app.name==='Fixture App').length),0);
    await appPath.fill('C:\\Fixture\\Other.exe');
    await focus(add);
    await action('confirm','DefaultOk');
    assert.equal(await library.count(),0);
    assert.equal(await page.evaluate(()=>window.__bootMemory.apps.filter(app=>app.name==='Fixture App').length),1);
    assert.deepEqual(await page.evaluate(()=>window.__bootMemory.document),baseline,'Adding to the app library must not select a boot mode');
    cases.push({height,path:'shared app modal: trusted A and touch, silent programmatic path, conflict, matching success'});

    await workbench.locator('[data-boot-close]').tap();
    await workbench.waitFor({state:'detached'});
    const boot=page.getByRole('button',{name:'设为开机模式',exact:true});
    const writes=()=>page.evaluate(()=>window.__bootMemory.calls.filter(call=>call.op==='choose').length);
    const count=await writes();
    await focus(boot);
    await action('confirm','DefaultOk');
    assert.equal(await writes(),count+1);
    assert.equal(await page.evaluate(()=>window.__bootMemory.document.bootEnabled),true);
    cases.push({height,path:'production no-notice branch: next-boot choice confirms one successful save'});

    // The current product probe returns no rows. Exercise the retained UI branch with a memory-only disconnected response.
    await page.evaluate(()=>{window.__bootMemory.connections=[{label:'Steam',connected:false}];});
    await focus(boot);
    await action('confirm','ShowModal');
    const notice=page.getByRole('dialog',{name:'连接状态',exact:true});
    const mute=notice.getByRole('checkbox',{name:'本次不再提示'});
    await focus(mute);
    await action('confirm','ToggleOn');
    assert.equal(await mute.isChecked(),true);
    await expects(()=>mute.tap(),'ToggleOff','touch disables mute');
    await action('back','HideModal');
    assert.equal(await writes(),count+1);
    assert.equal(await active(boot),true);
    await action('confirm','ShowModal');
    await focus(notice.getByRole('button',{name:'仍保存开机模式'}));
    await action('confirm','DefaultOk');
    assert.equal(await notice.count(),0);
    assert.equal(await writes(),count+2);
    cases.push({height,path:'fixture-only disconnected branch: no save on close, switch sounds, one save cue without close cue'});
    await page.close();
  }
  assert.deepEqual(errors,[]);
  const settingsBefore=structuredClone(runtime.ports.settings);
  let storedWrites=0;
  runtime.ports.hooks.settingsWrite=()=>{storedWrites++;};
  await assert.rejects(runtime.boot.addBootSharedApplication('Conflicting App','C:\\FIXTURE\\App.exe'),/已在全局快捷应用库/);
  assert.equal(storedWrites,0);
  assert.deepEqual(runtime.ports.settings,settingsBefore);
  await runtime.boot.addBootSharedApplication('New App','C:\\Fixture\\New.exe');
  assert.equal(storedWrites,1);
  assert.deepEqual(runtime.ports.settings.quickApps.apps.slice(0,-1),settingsBefore.quickApps.apps);
  assert.equal(runtime.ports.settings.quickApps.apps.at(-1).path,'C:\\Fixture\\New.exe');
  assert.deepEqual({...runtime.ports.settings,quickApps:settingsBefore.quickApps},settingsBefore);
  cases.push({path:'actual boot bridge rejects a normalized duplicate inside the transaction; unique add touches only quickApps'});
  console.log(JSON.stringify({passed:cases.length}));
} finally {
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
  fs.writeFileSync(path.join(out,'boot-feedback.json'),JSON.stringify({cases,errors,sourceHashes:built.sourceHashes,scope:'actual boot UI and gamepad dispatcher; isolated IPC ports'},null,2));
}
