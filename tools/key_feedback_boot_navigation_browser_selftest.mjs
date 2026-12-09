// Actual boot-mode page and gamepad dispatcher. Record feedback IPC, not audio hardware.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { listenBootFixture, runtimeBundle } from './boot_modes_fixture/harness.mjs';
import { buildBrowser } from './boot_modes_fixture/buildBrowser.mjs';

assert(process.argv[2], 'Supply a fresh evidence path');
const acceptanceOnly=process.argv.includes('--acceptance-only');
const categoryOnly=process.argv.includes('--category-only');
const sharedAppsOnly=process.argv.includes('--shared-apps-only');
const bootChoiceOnly=process.argv.includes('--boot-choice-only');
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
    if(acceptanceOnly)await page.addInitScript(()=>{window.__bootFailNextOverviewRead=true;});
    await page.goto(origin+'/');
    const workbench = page.locator('.boot-workbench');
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
    const open=page.getByRole('button',{name:'编辑配置',exact:true});
    const saved=()=>page.evaluate(()=>structuredClone(window.__bootMemory.document));
    const saves=()=>page.evaluate(()=>window.__bootMemory.calls.filter(call=>call.op==='save').length);
    const fixture=update=>page.evaluate(update=>Object.assign(window.__bootMemory,update),update);
    const release=async name=>{
      await page.waitForFunction(name=>typeof window.__bootMemory[name]==='function',name);
      await page.evaluate(name=>window.__bootMemory[name](),name);
    };
    if(bootChoiceOnly){
      const boot=page.getByRole('button',{name:'设为开机模式',exact:true});
      await page.locator('.boot-mode-cards button').nth(2).tap();
      const choose=async(input,incomplete)=>{
        const before=await saved();
        await fixture({nextBootNotice:incomplete?'Steam startup not confirmed':''});
        if(input==='A')await focus(boot);
        await expects(async()=>{
          if(input==='A')await page.evaluate(()=>window.__bootFeedback.command('confirm'));
          else await boot.tap();
          await page.waitForFunction(revision=>window.__bootMemory.document.revision===revision+1,before.revision);
          await boot.waitFor();
        },incomplete?null:'DefaultOk',`${input}: ${incomplete?'partial preparation':'confirmed retry'}`);
        const after=await saved();
        assert.equal(after.boot,'steam');
        assert.equal(after.current,baseline.current);
        assert.equal(Boolean(after.bootNotice),incomplete);
        cases.push({height,input,incomplete});
      };
      for(const input of ['A','touch']){
        await choose(input,true);
        await choose(input,false);
      }
      await page.close();
      continue;
    }
    if(sharedAppsOnly){
      await focus(open);
      await action('confirm','ShowModal');
      await workbench.locator('[data-boot-category="optimization"]').tap();
      const entry=workbench.getByRole('button',{name:'管理全局快捷应用',exact:true});
      const library=page.getByRole('dialog',{name:'全局快捷应用库',exact:true});
      const name=library.getByRole('textbox',{name:'应用名称'});
      const appPath=library.getByRole('textbox',{name:'应用路径'});
      const cancel=library.getByRole('button',{name:'返回',exact:true});
      const add=library.getByRole('button',{name:'添加到全局应用库',exact:true});
      const matches=value=>page.evaluate(value=>window.__bootMemory.apps.filter(app=>app.name===value).length,value);
      async function cover(){
        await page.evaluate(()=>{
          const overlay=document.createElement('div');overlay.id='fixture-cover';overlay.dataset.gpModal='fixture-cover';
          overlay.style.cssText='position:fixed;inset:0;z-index:10000';
          const button=document.createElement('button');button.textContent='Cover';overlay.append(button);document.body.append(overlay);button.focus();
          window.addEventListener('ipc:gamepad-back',event=>{
            if(overlay.isConnected && !event.defaultPrevented){overlay.dataset.back='received';event.preventDefault();}
          },{once:true});
        });
      }
      const uncover=()=>page.locator('#fixture-cover').evaluate(el=>el.remove());
      await focus(entry);
      await action('confirm','ShowModal');
      await name.fill('From gamepad');await appPath.fill('C:\\Fixture\\Gamepad.exe');await focus(cancel);
      await action('nav-right','BasicNav');assert.equal(await active(add),true);
      await cover();
      await expects(()=>add.evaluate(el=>el.click()),null,'covered old add is silent');
      assert.equal(await matches('From gamepad'),0,'covered old add must not write');
      await action('back',null);
      assert.equal(await library.count(),1,'B belongs to the cover, not the app dialog');
      assert.equal(await page.locator('#fixture-cover').getAttribute('data-back'),'received');
      assert.equal(await active(page.getByRole('button',{name:'Cover',exact:true})),true);
      await uncover();await focus(cancel);
      await action('nav-right','BasicNav');await action('confirm','DefaultOk');
      assert.equal(await matches('From gamepad'),1);assert.equal(await library.count(),0);assert.equal(await active(entry),true);

      await expects(()=>entry.tap(),'ShowModal','touch opens');
      await name.fill('Late app');await appPath.fill('C:\\Fixture\\Late.exe');
      await fixture({holdNextAppReceipt:true});
      await expects(()=>add.tap(),null,'touch waits for receipt');
      await action('back',null);assert.equal(await library.count(),1,'pending B does not close');
      await cover();
      await expects(()=>release('releaseAppReceipt'),null,'covered receipt does not play');
      assert.equal(await matches('Late app'),1,'already committed add is not rolled back');
      assert.equal(await library.count(),1,'covered receipt does not dismiss the app dialog');
      assert.equal(await active(page.getByRole('button',{name:'Cover',exact:true})),true);
      await uncover();await focus(cancel);
      await action('back','HideModal');assert.equal(await active(entry),true);

      await expects(()=>entry.tap(),'ShowModal','touch reopens');
      await name.fill('From touch');await appPath.fill('C:\\Fixture\\Touch.exe');
      await expects(()=>add.tap(),'DefaultOk','touch confirms exactly once');
      assert.equal(await matches('From touch'),1);assert.equal(await library.count(),0);

      await expects(()=>entry.tap(),'ShowModal','opens before page deactivation');
      await name.fill('Before leave');await appPath.fill('C:\\Fixture\\Leave.exe');
      await fixture({holdNextAppReceipt:true});
      await expects(()=>add.tap(),null,'waits for receipt before route leave');
      await expects(()=>page.evaluate(async()=>{
        window.__bootShowPower(false);await window.__bootAfterRender();
        const next=document.createElement('button');next.id='next-route-focus';
        document.querySelector('[data-boot-other-route]').append(next);next.focus();
      }),null,'leaving retires the teleported dialog');
      assert.equal(await library.count(),0);
      await expects(()=>release('releaseAppReceipt'),null,'retired route receipt does not play');
      assert.equal(await active(page.locator('#next-route-focus')),true);
      await expects(()=>page.evaluate(()=>window.__bootShowPower(true)),null,'return does not replay an old receipt');
      assert.equal(await library.count(),0);assert.equal(await matches('Before leave'),1);
      cases.push({height,path:'shared app: direction/A/touch/B, covered stale activation or receipt, and cached route retirement'});
      await page.close();
      continue;
    }
    if(categoryOnly){
      await page.evaluate(()=>{window.__bootFeedback.startNative();});
      let seq=0;
      const input=(action,expected,label=action,stamp=[2,0,0],uiSeq=++seq)=>expects(()=>page.evaluate(async detail=>{
        window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input',{detail}));
        while(window.__bootFeedback.pending())await new Promise(requestAnimationFrame);
      },{action,uiSeq,repeat:false,provenance:{session:'boot-category-fixture',keyFeedbackPower:stamp}}),expected,label);
      const rail=name=>workbench.locator(`[data-boot-category="${name}"]`);
      const perf=rail('performance'), controller=rail('input');
      const inFields=()=>workbench.locator('[data-gp-pane="boot-mode-fields"]').evaluate(el=>el.contains(document.activeElement));
      await focus(open);
      await input('confirm','ShowModal');
      await focus(controller);
      await input('nav-right','InnerTabs','unselected category changes and enters without a second sound');
      assert.equal(await controller.getAttribute('aria-pressed'),'true');
      assert.equal(await inFields(),true);
      await input('nav-left','BasicNav');
      assert.equal(await active(controller),true);
      await input('confirm',null,'A on the selected category is silent');
      await input('nav-right','BasicNav','entering the current category only moves focus');
      assert.equal(await inFields(),true);
      await input('nav-right',null,'duplicate IPC cannot replay the cue',[2,0,0],seq);
      await input('nav-left','BasicNav');
      await input('nav-up','BasicNav');
      assert.equal(await active(rail('optimization')),true);
      await input('nav-up','BasicNav');
      assert.equal(await active(perf),true);
      await input('nav-right',null,'a stale feedback stamp cannot make sound',[1,0,0]);
      assert.equal(await perf.getAttribute('aria-pressed'),'true');
      assert.equal(await inFields(),true);
      await expects(()=>controller.tap(),'InnerTabs','touch changes the same category');
      await expects(()=>controller.tap(),null,'touch reselect does not make sound');
      await focus(controller);
      await input('nav-up','BasicNav');
      const optimization=rail('optimization');
      assert.equal(await active(optimization),true);
      await input('confirm','InnerTabs','A confirms a different category, not generic confirmation');
      assert.equal(await optimization.getAttribute('aria-pressed'),'true');
      assert.equal(await saves(),0);
      cases.push({height,path:'category navigation via Native UI input: switch, move, A, touch, duplicate, stale stamp; no save'});

      await focus(perf);
      await page.evaluate(()=>{
        window.addEventListener('gp:page-command',()=>queueMicrotask(()=>{
          const newer=document.querySelector('[data-boot-close]');
          if (newer instanceof HTMLElement) newer.focus();
        }),{once:true});
      });
      await input('nav-right','InnerTabs','the switch is accepted, but focus has moved before the render continuation');
      assert.equal(await perf.getAttribute('aria-pressed'),'true');
      assert.equal(await active(workbench.locator('[data-boot-close]')),true,'delayed field entry stole a newer focus');

      await focus(controller);
      await page.evaluate(()=>{
        window.addEventListener('gp:page-command',()=>queueMicrotask(()=>{
          const cover=document.createElement('div');
          cover.id='boot-category-cover';cover.dataset.gpModal='';
          cover.style.cssText='position:fixed;inset:0;z-index:99999';
          cover.append(document.createElement('button'));
          document.body.append(cover);
        }),{once:true});
      });
      await input('nav-right','InnerTabs','a later cover does not undo a completed category switch');
      assert.equal(await controller.getAttribute('aria-pressed'),'true');
      assert.equal(await active(controller),true,'delayed field entry crossed a newer modal');
      await page.locator('#boot-category-cover').evaluate(el=>el.remove());
      await focus(controller);
      await input('nav-right','BasicNav','fresh navigation works after the cover is removed');
      assert.equal(await inFields(),true);
      assert.deepEqual(await saved(),baseline,'category navigation never writes the stored document');
      cases.push({height,path:'delayed field entry cannot steal newer focus or cross a top modal; no duplicate or stale cue'});
      await page.close();
      continue;
    }
    if(acceptanceOnly){
      const retry=page.getByRole('button',{name:'重新读取',exact:true});
      const overview=()=>page.evaluate(()=>window.__bootMemory.overviewReads);
      const global=page.locator('.boot-mode-cards').getByRole('button',{name:'全局',exact:true});
      const cover=()=>page.evaluate(()=>{
        const panel=document.createElement('div');panel.id='boot-acceptance-cover';panel.dataset.gpModal='';
        panel.style.cssText='position:fixed;inset:0;z-index:99999';panel.append(document.createElement('button'));
        document.body.append(panel);
      });
      const uncover=()=>page.locator('#boot-acceptance-cover').evaluate(el=>el.remove());
      for(const [kind,expected] of [['failed A',null],['retired',null],['covered',null],['muted',null],['touch','DefaultOk'],['A','DefaultOk']]){
        await page.goto(origin+'/');
        await page.evaluate(()=>window.__bootFeedback.start());
        await page.waitForFunction(()=>window.__bootFeedback.ready());
        await retry.waitFor();
        assert.deepEqual(await track(),[],'An initial read failure is silent');
        if(kind==='failed A'||kind==='A'){
          await focus(global);
          await action('nav-down','BasicNav');
          assert.equal(await active(retry),true,'Direction reaches the retry');
        }
        const before=await saved(), count=await overview();
        await fixture({holdNextOverviewRead:true});
        if(kind==='failed A')await page.evaluate(()=>{window.__bootFailNextOverviewRead=true;});
        if(kind==='failed A'||kind==='A')await action('confirm',null);
        else await expects(()=>retry.tap(),null,'touch waits for read');
        await page.waitForFunction(()=>window.__bootMemory.releaseOverviewRead);
        assert.equal(await overview(),count+1);
        assert.ok(await retry.isDisabled());
        await retry.evaluate(el=>el.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true})));
        assert.equal(await overview(),count+1,'A pending retry cannot read twice');
        if(kind==='retired'){
          await page.evaluate(()=>window.__bootShowPower(false));
          await page.locator('[data-boot-other-route]').waitFor({state:'attached'});
          await page.evaluate(()=>window.__bootShowPower(true));
          await page.locator('.boot-panel-content').waitFor();
        }
        if(kind==='covered')await cover();
        if(kind==='muted')await page.evaluate(()=>{window.__bootFeedback.sound(false);window.__bootFeedback.sound(true);});
        await expects(()=>release('releaseOverviewRead'),expected,kind+' overview receipt');
        if(kind==='covered')await uncover();
        if(kind==='failed A')assert.ok(await retry.isEnabled());
        else {await retry.waitFor({state:'detached'});assert.ok(await open.isEnabled());}
        assert.deepEqual(await saved(),before);
        assert.equal(await saves(),0);
        cases.push({height,path:kind+' overview receipt; no write'});
      }
      for(const kind of ['touch','A']){
        await page.evaluate(()=>window.__bootMemory.markUnresolvedPerformance());
        await expects(()=>open.tap(),'ShowModal','open unresolved workbench');
        const adopt=workbench.locator('[data-boot-adopt-global="performance"]');
        await adopt.waitFor();
        await workbench.locator('[data-boot-module="performance"] .boot-support').waitFor({state:'detached'});
        const card=workbench.locator('[data-boot-category="performance"]');
        await focus(card);
        await action('nav-right','BasicNav');
        assert.equal(await active(adopt),true,'Direction reaches the adoption option');
        assert.equal((await saved()).unresolvedGlobal.includes('performance'),true);
        const before=await saved(), old=await adopt.elementHandle();
        await cover();
        await expects(()=>adopt.evaluate(el=>el.click()),null,'a covered adoption cannot update the draft');
        assert.ok(await adopt.isVisible());
        await uncover();
        if(kind==='touch')await expects(()=>adopt.tap(),'DefaultOk','touch adopts a draft');
        else await action('confirm','DefaultOk');
        await adopt.waitFor({state:'detached'});
        assert.deepEqual(await saved(),before);
        assert.equal(await saves(),0);
        await expects(()=>old.evaluate(el=>el.click()),null,'retired adoption is silent');
        await action('back','ShowModal');
        await expects(()=>page.getByRole('button',{name:'放弃并返回'}).tap(),'DefaultOk','discard only the local draft');
        await workbench.waitFor({state:'detached'});
        cases.push({height,path:kind+' adoption changes the unresolved draft only'});
      }
      await page.close();
      continue;
    }
    await fixture({holdNextEditorRead:true});
    await focus(open);
    await action('confirm',null);
    assert.equal(await workbench.count(),0);
    await expects(()=>release('releaseEditorRead'),'ShowModal','workbench opens only after readback and presentation');
    await workbench.waitFor();

    const restore=workbench.getByRole('button',{name:'恢复预设',exact:true});
    const dialog=page.getByRole('dialog',{name:'确认更改',exact:true});
    const close=workbench.locator('[data-boot-close]');
    const save=workbench.getByRole('button',{name:'保存预设',exact:true});
    const tdp=workbench.locator('[data-field="performance.controls.ac.tdp"] input');
    async function changeDraft() {
      const before=await tdp.inputValue();
      await focus(tdp);
      await action('confirm','DefaultOk');
      await action('nav-right','SliderUp');
      await action('confirm','DefaultOk');
      assert.notEqual(await tdp.inputValue(),before);
    }
    await focus(restore);
    await action('confirm','ShowModal');
    await action('back','HideModal');
    assert.equal(await active(restore),true);
    await changeDraft();
    await action('back','ShowModal');
    assert.match(await dialog.textContent(),/放弃未保存/);
    await expects(()=>dialog.getByRole('button',{name:'继续编辑'}).tap(),'HideModal','touch cancels discard');
    assert.deepEqual(await saved(),baseline);
    await focus(restore);
    await action('confirm','ShowModal');
    await focus(dialog.getByRole('button',{name:'确认',exact:true}));
    await action('confirm','DefaultOk');
    assert.equal(await dialog.count(),0);
    assert.equal(await save.isDisabled(),true);
    assert.deepEqual(await saved(),baseline);
    assert.equal(await saves(),0);
    cases.push({height,path:'workbench: held entry, restore, canceled discard, focus and draft-only confirmation'});

    await changeDraft();
    await fixture({holdNextSave:true,failNextSave:true});
    await focus(save);
    await action('confirm',null);
    await expects(()=>release('releaseSave'),null,'failed persistence does not confirm');
    assert.match(await workbench.getByRole('alert').textContent(),/fixture save failure/);
    assert.deepEqual(await saved(),baseline);
    await action('back','ShowModal');
    await focus(dialog.getByRole('button',{name:'放弃并返回'}));
    await action('confirm','DefaultOk');
    assert.equal(await workbench.count(),0);
    assert.equal(await active(open),true);
    assert.deepEqual(await saved(),baseline);
    await action('confirm','ShowModal');
    const minimize=workbench.getByRole('button',{name:'收回',exact:true});
    await expects(()=>minimize.tap(),'HideModal','touch minimizes the workbench');
    assert.equal(await workbench.count(),0);
    assert.equal(await active(open),true);
    await action('confirm','ShowModal');

    const gyro=workbench.locator('[data-boot-category="input"]');
    await gyro.tap();
    const warning=workbench.locator('[data-boot-module="gyro"] .boot-support');
    const support=page.getByRole('dialog',{name:'设备兼容性',exact:true});
    await focus(warning);
    await action('confirm','ShowModal');
    await expects(()=>support.getByRole('button',{name:'继续设置'}).tap(),'HideModal','touch closes support notice');
    assert.equal(await active(warning),true);
    await workbench.locator('[data-boot-category="performance"]').tap();
    await changeDraft();
    await fixture({holdNextSave:true});
    await focus(save);
    await action('confirm',null);
    await expects(()=>release('releaseSave'),'DefaultOk','save receipt confirms exactly once');
    assert.equal((await saved()).revision,baseline.revision+1);
    await changeDraft();
    await fixture({holdNextSave:true});
    await focus(save);
    await action('confirm',null);
    await page.evaluate(()=>{window.__bootFeedback.sound(false);window.__bootFeedback.sound(true);});
    await expects(()=>release('releaseSave'),null,'mute cycle cannot renew a pending save cue');
    assert.equal((await saved()).revision,baseline.revision+2);
    assert.equal(await saves(),3);
    await focus(close);
    // Clean close after the mute cycle cannot reuse the earlier presentation.
    await action('back',null);
    assert.equal(await active(open),true);
    await action('confirm','ShowModal');
    await action('back','HideModal');
    await action('confirm','ShowModal');
    cases.push({height,path:'workbench: failure, discard, touch minimize, support, accepted save, muted acknowledgement, clean B'});
    const edited=await saved();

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
    assert.deepEqual(await saved(),edited);
    cases.push({height, path:'AC/DC forward and reverse; A switches only the draft view'});

    const mode = workbench.getByRole('button',{name:'调度模式',exact:true});
    const modes = page.locator('[role="listbox"][data-gp-dropdown-menu]:not([inert])');
    const manual = modes.getByRole('option',{name:'手动模式',exact:true});
    const automatic = modes.getByRole('option',{name:'自动模式',exact:true});
    const schemes = workbench.locator('[data-field="performance.powerSchemes.ac"]');
    const windowsScheme = schemes.getByRole('button',{name:'节能',exact:true});
    const yemanScheme = schemes.getByRole('button',{name:'野蛮系统电源',exact:true});
    const savesBeforeChoices = await saves();
    if (await schemes.count()) {
      await focus(mode); await action('confirm','DefaultOk');
      await automatic.tap();
      await schemes.waitFor({state:'detached'});
    }
    await focus(mode); await action('confirm','DefaultOk');
    await action('nav-down','BasicNav'); assert.equal(await active(manual),true);
    await action('confirm','InnerTabs');
    assert.equal(await active(mode),true);
    await schemes.waitFor();
    await action('confirm','DefaultOk'); await action('back','DefaultOk');
    assert.equal(await active(mode),true);
    await action('confirm','DefaultOk'); await action('confirm',null);
    assert.equal(await modes.count(),0,'Choosing the active mode closes without a cue');
    await focus(yemanScheme); await action('nav-right','BasicNav'); assert.equal(await active(windowsScheme),true);
    await action('confirm','DefaultOk');
    assert.equal(await windowsScheme.getAttribute('aria-pressed'),'true');
    await action('confirm',null);
    await expects(()=>yemanScheme.tap(),'DefaultOk','touch selects a different draft power scheme');
    await expects(()=>yemanScheme.tap(),null,'touch cannot reconfirm the current power scheme');
    await focus(mode); await action('confirm','DefaultOk');
    await expects(()=>automatic.tap(),'InnerTabs','touch changes the draft mode with the same cue');
    await schemes.waitFor({state:'detached'});
    await page.evaluate(()=>window.__bootFeedback.sound(false));
    await focus(mode); await action('confirm',null);
    await action('nav-down',null); assert.equal(await active(manual),true);
    await action('confirm',null); await schemes.waitFor();
    await expects(()=>windowsScheme.tap(),null,'mute does not block a power scheme change');
    assert.equal(await windowsScheme.getAttribute('aria-pressed'),'true');
    await expects(()=>yemanScheme.tap(),null,'restore the original draft scheme while muted');
    await focus(mode); await action('confirm',null); await automatic.tap();
    await schemes.waitFor({state:'detached'});
    await page.evaluate(()=>window.__bootFeedback.sound(true));
    assert.equal(await saves(),savesBeforeChoices,'Draft feedback cannot save or apply the preset');
    assert.deepEqual(await saved(),edited);
    cases.push({height,path:'draft mode and power scheme: real direction, A, touch, B, no-op, muted and no save'});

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
    await appPath.fill('C:\\Fixture\\Peer.exe');
    await page.evaluate(()=>window.__bootMemory.apps.push({name:'External Winner',path:'c:/fixture/peer.exe'}));
    await focus(add);
    await action('confirm',null);
    assert.match(await library.getByRole('alert').textContent(),/列表已在别处更新/);
    assert.equal(await page.evaluate(()=>window.__bootMemory.apps.filter(app=>app.name==='Fixture App').length),0);
    await action('back','HideModal');
    await workbench.locator('[data-boot-close]').tap();
    await workbench.waitFor({state:'detached'});
    await focus(open);
    await action('confirm','ShowModal');
    await category('optimization').tap();
    await focus(libraryEntry);
    await action('confirm','ShowModal');
    await name.fill('Fixture App');
    await appPath.fill('C:\\Fixture\\Peer.exe');
    await focus(add);
    await action('confirm',null);
    assert.match(await library.getByRole('alert').textContent(),/已在全局快捷应用库/);
    await appPath.fill('C:\\Fixture\\Other.exe');
    await focus(add);
    await action('confirm','DefaultOk');
    assert.equal(await library.count(),0);
    assert.equal(await page.evaluate(()=>window.__bootMemory.apps.filter(app=>app.name==='Fixture App').length),1);
    assert.deepEqual(await saved(),edited,'Adding to the app library must not select a boot mode');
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
    await page.evaluate(()=>{window.__bootMemory.connections=[{label:'Steam',connected:false}];window.__bootMemory.connectionFixture.useMockRows=true;});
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

    await focus(open);
    await action('confirm','ShowModal');
    await changeDraft();
    await fixture({holdNextSave:true});
    await focus(save);
    await action('confirm',null);
    const concurrentBefore=await saved();
    await page.evaluate(()=>window.__bootMemory.replaceInputAtSameRevision());
    const concurrentAfter=await saved();
    assert.equal(concurrentAfter.revision,concurrentBefore.revision);
    assert.notDeepEqual(concurrentAfter.global.input,concurrentBefore.global.input);
    const tdpDraft=await tdp.inputValue();
    await expects(()=>release('releaseSave'),null,'same-revision concurrent change is not a successful save');
    assert.match(await workbench.getByRole('alert').textContent(),/fixture revision conflict/);
    assert.equal(await tdp.inputValue(),tdpDraft);
    assert.deepEqual(await saved(),concurrentAfter);
    await action('back','ShowModal');
    await focus(dialog.getByRole('button',{name:'放弃并返回'}));
    await action('confirm','DefaultOk');
    assert.deepEqual(await saved(),concurrentAfter);
    cases.push({height,path:'actual workbench keeps its draft and does not confirm a same-revision external conflict'});

    await focus(open);
    await action('confirm','ShowModal');
    await expects(()=>workbench.locator('[data-preview-mode="xbox"]').tap(),'InnerTabs','Xbox editor tab');
    const row=workbench.locator('[data-boot-module="performance"] .boot-scope');
    const own=row.getByRole('button',{name:'模式单独设置'}), inherit=row.getByRole('button',{name:'跟随全局'});
    const wasOwn=(await own.getAttribute('aria-pressed'))==='true';
    await focus(wasOwn?own:inherit);
    await action('confirm',null);
    await action(wasOwn?'nav-left':'nav-right','BasicNav');
    assert.equal(await active(wasOwn?inherit:own),true);
    await action('confirm',wasOwn?'ToggleOff':'ToggleOn');
    await expects(()=>(wasOwn?own:inherit).tap(),wasOwn?'ToggleOn':'ToggleOff','touch uses the same scope cue');
    assert.deepEqual(await saved(),concurrentAfter,'scope only changes the draft before save');
    cases.push({height,path:'scope controls: directional reachability, no-op silence, matching A and touch cues, draft only'});
    await page.close();
  }
  assert.deepEqual(errors,[]);
  if(!acceptanceOnly&&!categoryOnly&&!bootChoiceOnly){
    const settingsBefore=structuredClone(runtime.ports.settings);
    let storedWrites=0;
    runtime.ports.hooks.settingsWrite=()=>{storedWrites++;};
    const expected=settingsBefore.quickApps.apps;
    for(const duplicate of ['C:\\FIXTURE\\App.exe','c:/Fixture/App.exe'])
      await assert.rejects(runtime.boot.addBootSharedApplication('Conflicting App',duplicate,expected),/已在全局快捷应用库/);
    assert.equal(storedWrites,0);
    assert.deepEqual(runtime.ports.settings,settingsBefore);
    assert.equal(await runtime.boot.addBootSharedApplication('Retired App','C:\\Fixture\\Retired.exe',expected,()=>false),undefined);
    assert.equal(storedWrites,0);
    const committed=await runtime.boot.addBootSharedApplication('New App','C:\\Fixture\\New.exe',expected);
    assert.equal(storedWrites,1);
    assert.deepEqual(runtime.ports.settings.quickApps.apps.slice(0,-1),settingsBefore.quickApps.apps);
    assert.equal(runtime.ports.settings.quickApps.apps.at(-1).path,'C:\\Fixture\\New.exe');
    assert.deepEqual({...runtime.ports.settings,quickApps:settingsBefore.quickApps},settingsBefore);
    assert.deepEqual(committed,runtime.ports.settings.quickApps.apps);
    await assert.rejects(runtime.boot.addBootSharedApplication('Stale App','C:\\Fixture\\Stale.exe',expected),/列表已在别处更新/);
    assert.deepEqual(runtime.ports.settings.quickApps.apps,committed);
    assert.equal(runtime.ports.calls.filter(call=>call.op==='settings.update').length,0,'no fallback to generic write');
    cases.push({path:'actual boot bridge: normalized duplicate, retired owner, guarded new list and stale list conflict'});
  }
  console.log(JSON.stringify({passed:cases.length}));
} finally {
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
  fs.writeFileSync(path.join(out,'boot-feedback.json'),JSON.stringify({cases,errors,sourceHashes:built.sourceHashes,scope:'actual boot UI and gamepad dispatcher; isolated IPC ports'},null,2));
}
