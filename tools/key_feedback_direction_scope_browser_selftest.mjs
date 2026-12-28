// Real MonitorOutputSettings + Native UI input receiver, with memory-only IPC.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fixtureBrowserExecutable, resolveHwinfoInput } from './fixtures/hwinfo_fixture_output.mjs';
import { fingerprints, listenBootFixture, repo } from './boot_modes_fixture/harness.mjs';
import { buildProductPreview } from './ymcc_sim/global/ui-navigation/templates/build.mjs';

// No arguments: current overview, fixed scratch only. Explicit legacy invocations
// keep their old scope; never substitute overview results for the legacy suite.
const [target, ...extraArgs] = process.argv.slice(2);
const overview=target===undefined||target==='--overview'||extraArgs[0]==='--overview';
const usage='Usage: node tools/key_feedback_direction_scope_browser_selftest.mjs [--scratch|--stdout|absolute-fresh-directory] [--overview]';
if(target==='--help'&&!extraArgs.length){console.log(usage);process.exit(0);}
assert(!extraArgs.length||(extraArgs.length===1&&extraArgs[0]==='--overview'&&target!=='--overview'),usage);
const report=target!==undefined&&!['--scratch','--stdout','--overview'].includes(target);
const {withHwinfoFixtureOutput,withFreshFixtureOutput}=await import('./fixtures/hwinfo_fixture_output.mjs');
if(report){
  assert(path.isAbsolute(target),usage);
  await withFreshFixtureOutput(target,out=>scratch(out),{boundedOutput:true});
}else await scratch(null);

async function scratch(out){
  return withHwinfoFixtureOutput(null,'standalone-output',async dir=>{
    const keys=['TMP','TEMP','TMPDIR','ESBUILD_TEMP_DIR','HOME','USERPROFILE','APPDATA','LOCALAPPDATA','CHROME_CRASHPAD_DATABASE_PATH'];
    const previous=keys.map(key=>process.env[key]);
    try{
      for(const key of keys)process.env[key]=dir;
      await run(out);
    }finally{
      keys.forEach((key,i)=>{if(previous[i]===undefined)delete process.env[key];else process.env[key]=previous[i];});
    }
  },{logCleanup:console.error});
}
async function run(out){
const intendedCore = path.resolve(repo, '../../../Testing/YMCC');
const core = fs.realpathSync(intendedCore);
assert.equal(path.relative(intendedCore, core), '', 'The YMCC core directory must not be redirected');
const assertInsideCore = (location, label) => {
  assert(location, `${label} must be set to an existing directory under ${core}`);
  const resolved = fs.realpathSync(location);
  const relative = path.relative(core, resolved);
  assert(relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`),
    `${label} escapes ${core}: ${resolved}`);
  assert(fs.statSync(resolved).isDirectory(), `${label} must be a directory`);
};
const scope=overview?'monitor-overview':'legacy-monitor-editor';
if (out) assertInsideCore(path.dirname(out), 'Evidence parent');
assertInsideCore(tmpdir(), 'Effective temp');
for (const name of ['TMP', 'TEMP', 'TMPDIR', 'LOCALAPPDATA', 'APPDATA', 'USERPROFILE', 'HOME', 'CHROME_CRASHPAD_DATABASE_PATH']) {
  assertInsideCore(process.env[name], name);
}
if (process.env.NODE_COMPILE_CACHE && process.env.NODE_DISABLE_COMPILE_CACHE !== '1') {
  assertInsideCore(process.env.NODE_COMPILE_CACHE, 'NODE_COMPILE_CACHE');
}
const template = 'tools/ymcc_sim/global/ui-navigation/templates';
const modules = process.env.YMCC_UI_BROWSER_MODULE_DIR || path.resolve(repo,'../../../Temp/YMCC-StaticBlockedUI-Dependencies/node_modules');
resolveHwinfoInput(path.join(modules,'playwright/package.json'));
const { chromium } = createRequire(path.join(modules, '_direction-scope.cjs'))('playwright');
const types = { '/product.html': 'text/html', '/product.js': 'text/javascript', '/product.css': 'text/css' };
let preview;
const server = createServer((req, res) => {
  const name = new URL(req.url, 'http://127.0.0.1').pathname;
  if (!Object.hasOwn(types, name)) { res.writeHead(404).end(); return; }
  res.setHeader('Content-Type', types[name] + '; charset=utf-8');
  res.end(preview.assets[name]);
});
const cases = [], errors = [];
const sourceHashes = fingerprints(['src/gamepad/engine.ts', 'src/gamepad/controlScope.ts', 'src/bridge/keyFeedback.ts',
  'src/components/SettingsSections.vue', 'src/components/MonitorOutputSettings.vue', 'src/components/MonitorEditorWindow.vue', 'src/views/MonitorOutputView.vue',
  'src/components/Dropdown.vue', 'src/components/Slider.vue', 'src/components/SwitchControl.vue', `${template}/build.mjs`, `${template}/entry.ts`, `${template}/memoryIpc.ts`, 'tools/key_feedback_direction_scope_browser_selftest.mjs']);
let browser;
try {
  preview = await buildProductPreview({ sourceRoot: repo, memoryOnly: true, includeLibraryEntry: false,
    log: out ? console.log : console.error });
  await listenBootFixture(server);
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: fixtureBrowserExecutable(process.env.YMCC_UI_BROWSER_EXE), headless: true, args: ['--disable-gpu'] });
  for (const height of [720, 800]) {
    const page = await browser.newPage({ viewport: { width: 1280, height }, hasTouch: true });
    page.setDefaultTimeout(8000);
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') || route.request().url().startsWith('data:') ? route.continue() : route.abort());
    await page.goto(origin + '/product.html?route=%2Frtss&nativeWidth=1&sectionFeedback=1&controllerScope=global'+(overview?'&widthHold=monitor':''));
    await page.waitForFunction(() => window.__previewReady);
    await page.evaluate(() => {
      const state = { phase: 'ready', known: true, generation: 3, suspendSerial: 2, observedNotificationSequence: 10,
        publicationRevision: 10, notificationPending: false, hardwareWritesAllowed: true, inputReady: true, hibernateAvailable: true };
      window.__uiPowerFixture.state = state;
      window.__emitNativeEvent('power.lifecycleChanged', state);
      window.__sectionFeedback.start(true);
    });
    const power = [3,2,10];
    await page.waitForFunction(stamp => JSON.stringify(window.__sectionFeedback.scope()) === JSON.stringify(stamp), power);
    let seq = 0;
    const input = (action, stamp = power, keyFeedbackConfirm = false, repeat = false) => page.evaluate(async ({ action, stamp, uiSeq, keyFeedbackConfirm, repeat }) => {
      const f = window.__sectionFeedback;
      f.sounds.length = 0;
      f.confirms.length = 0;
      window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input', { detail: { action, uiSeq, repeat, heldMs: repeat ? 600 : 0,
        provenance: { session: '1:1', inputPowerScope: [3,2,10], inputPowerPublicationRevision: 10, keyFeedbackPower: stamp, keyFeedbackConfirm } } }));
      const deadline=performance.now()+4000;
      while (f.pending()) {
        if(performance.now()>deadline) throw Error('direction feedback did not settle');
        await new Promise(requestAnimationFrame);
      }
      return f.sounds.slice();
    }, { action, stamp, uiSeq: ++seq, keyFeedbackConfirm, repeat });
    const cue = name => [{ cue: name, document: 'section-feedback', power }];
    const active = control => control.evaluate(el => el === document.activeElement);
    if(overview){
      const home=page.locator('.mhome');
      await home.waitFor();
      const style=home.getByRole('button',{name:'监控样式',exact:true});
      const countWrites=()=>page.evaluate(()=>window.__monitorWriteFixture.writes.length);
      const before=await countWrites();
      await style.focus();
      assert.deepEqual(await input('confirm'),cue('DefaultOk'));
      const menu=page.locator('[role="listbox"][data-gp-dropdown-menu]:not([inert])');
      await menu.waitFor();
      const focused=()=>menu.evaluate(el=>[...el.querySelectorAll('[role=option]')].indexOf(document.activeElement));
      const first=await focused();
      assert(first>=0);
      assert.deepEqual(await input('nav-down',[2,2,10]),[]);
      assert.equal(await focused(),first+1);
      assert.deepEqual(await input('nav-up'),cue('BasicNav'));
      assert.equal(await focused(),first);
      assert.deepEqual(await input('back'),cue('DefaultOk'));
      await menu.waitFor({state:'hidden'});
      assert(await active(style));
      cases.push({height,path:'overview style selection: stale feedback stamp mutes only cue; cancel returns focus'});
      for(const key of ['Enter','Space']){
        await page.keyboard.down(key);
        try{
          await menu.waitFor();
          assert.equal(await focused(),first);
          await page.keyboard.press('ArrowDown');
          assert.equal(await focused(),first+1);
          await page.keyboard.down(key);
          assert.equal(await menu.count(),1,'held '+key+' committed a newly focused option');
          assert.equal(await focused(),first+1);
        }finally{await page.keyboard.up(key)}
        await page.keyboard.press('ArrowUp');
        assert.equal(await focused(),first);
        await page.keyboard.down(key);
        try{
          await menu.waitFor({state:'hidden'});
          assert(await active(style));
          await page.keyboard.down(key);
          assert.equal(await menu.count(),0,'held '+key+' reopened the trigger');
        }finally{await page.keyboard.up(key)}
        assert.equal(await menu.count(),0);
        assert.equal(await countWrites(),before);
        cases.push({height,path:'held '+key+' cannot commit across focus transfer or reopen after selection'});
      }
      await style.focus();
      assert.deepEqual(await input('confirm'),cue('DefaultOk'));
      await menu.waitFor();
      const options=menu.getByRole('option');
      assert.equal(await options.count(),7);
      const current=options.nth(first),hovered=options.nth(first+3);
      assert(await active(current));
      await hovered.hover();
      assert(await active(current),'hover does not own gamepad selection');
      assert.deepEqual(await input('nav-down'),cue('BasicNav'));
      assert.equal(await focused(),first+1);
      assert.deepEqual(await input('nav-up'),cue('BasicNav'));
      assert(await active(current));
      await hovered.hover();
      await menu.press('Enter');
      assert.equal(await menu.count(),1,'no focused option must not select hover');
      await current.press('Enter');
      await menu.waitFor({state:'hidden'});
      assert(await active(style));
      assert.deepEqual(await page.evaluate(()=>window.__sectionFeedback.sounds.slice()),cue('BasicNav'));
      assert.equal(await countWrites(),before);
      await page.mouse.move(2,2);
      cases.push({height,path:'overview keyboard activation ignores pointer highlight and preserves saved layout'});
      for(const id of ['data','edit']){
        const entry=home.locator('[data-wing="'+id+'"]');
        await entry.focus();
        await input('confirm');
        const wing=page.locator('.mwing[data-gp-modal="monitor-editor"]');
        await wing.waitFor();
        if(id==='data'){
          await page.waitForFunction(()=>window.__editorWidthFixture.waiting,null,{timeout:3000});
          await addCover(null);
          const cover=page.locator('#direction-cover button');
          await cover.focus();
          await page.evaluate(()=>window.__editorWidthFixture.releaseReply());
          await page.waitForFunction(()=>!window.__editorWidthFixture.owner,null,{timeout:3000});
          await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
          assert(await active(cover),'late editor width must not steal covering modal focus');
          assert.deepEqual(await page.evaluate(()=>window.__sectionFeedback.sounds.slice()),[]);
          await page.locator('#direction-cover').evaluate(el=>el.remove());
          await wing.locator('.seg-btn.active').first().focus();
          assert.deepEqual(await input('back'),cue('CloseSideMenu'));
          await wing.waitFor({state:'detached'});
          assert(await active(entry));
          await input('confirm');
          await wing.waitFor();
          cases.push({height,path:'delayed monitor width preserves the top modal and suppresses covered opening feedback'});
        }
        await page.waitForFunction(()=>document.activeElement?.closest('.mwing')!=null);
        assert.deepEqual(await page.evaluate(()=>window.__sectionFeedback.sounds.slice()),cue('OpenSideMenu'));
        if(id==='edit'){
          const picture=wing.locator('.fonts .dd-trigger').first();
          await picture.focus();
          assert.deepEqual(await input('confirm'),cue('DefaultOk'));
          await menu.waitFor();
          const original=await focused();
          assert(original>=0);
          assert.deepEqual(await input('nav-down',power,false,true),cue('BasicNav'));
          assert.equal(await focused(),original+1);
          assert.deepEqual(await input('back'),cue('DefaultOk'));
          await menu.waitFor({state:'hidden'});
          assert(await active(picture));
          assert(await wing.isVisible(),'first Back must only dismiss the nested dropdown');
          assert.equal(await countWrites(),before);
          cases.push({height,path:'appearance drawer owns focus after nested picture dropdown cancellation'});
          // Inject out-of-contract repeats with distinct sequences; the native
          // A/B producer normally emits edges only. Direction repeats remain valid.
          assert.deepEqual(await input('back',power,false,true),[],'repeated B crossed into the drawer');
          assert(await wing.isVisible());
          assert.deepEqual(await input('confirm',power,false,true),[],'repeated A reopened the menu');
          assert.equal(await menu.count(),0);
          assert(await active(picture));
          assert.equal(await countWrites(),before);
          cases.push({height,path:'synthetic held A/B cannot reactivate or dismiss the parent after dropdown Back'});
          assert.deepEqual(await input('confirm'),cue('DefaultOk'));
          await menu.waitFor();
          await page.keyboard.down('Escape');
          try{
            await menu.waitFor({state:'hidden'});
            await page.keyboard.down('Escape');
            assert(await wing.isVisible(),'held Escape must not dismiss the parent monitor drawer');
            assert(await active(picture));
          }finally{await page.keyboard.up('Escape')}
          assert.equal(await countWrites(),before);
          cases.push({height,path:'held Escape dismisses only the nested picture dropdown'});
          const size=wing.getByRole('slider',{name:'监控整体大小',exact:true});
          await size.focus();
          const saved=await size.inputValue();
          assert.deepEqual(await input('confirm'),cue('DefaultOk'));
          await addCover(null);
          assert.deepEqual(await input('nav-left'),cue('BasicNav'));
          assert(await active(page.locator('#direction-cover button')));
          assert.equal(await size.inputValue(),saved);
          await page.locator('#direction-cover').evaluate(el=>el.remove());
          await size.dispatchEvent('change');
          await page.waitForTimeout(350); // Beyond the live editor's 150 ms save window.
          assert.equal(await size.inputValue(),saved);
          await size.focus();
          assert.equal(await countWrites(),before);
          cases.push({height,path:'a covering modal blocks scale input and late change without saving'});
        }
        assert.deepEqual(await input('back'),cue('CloseSideMenu'));
        await wing.waitFor({state:'hidden'});
        assert(await active(entry));
        cases.push({height,path:'overview '+id+' drawer opens, closes and restores controller focus'});
      }
      assert.equal(await countWrites(),before);
      // Switching tabs changes the Back destination without changing the saved layout.
      for(const [from,to,action] of [['edit','data','nav-right'],['data','edit','nav-left']]){
        await home.locator('[data-wing="'+from+'"]').focus();
        await input('confirm');
        const panel=page.locator('.mwing[data-gp-modal="monitor-editor"]');
        const tabs=panel.locator('.seg').first();
        const selected=tabs.locator('[aria-pressed="true"]');
        await page.waitForFunction(()=>document.activeElement?.matches('.mwing .seg-btn.active'),null,{timeout:3000});
        assert(await active(selected));
        assert.deepEqual(await input(action),cue('BasicNav'));
        assert(await active(tabs.locator('[aria-pressed="false"]')));
        assert.deepEqual(await input('confirm'),cue('DefaultOk'));
        assert(await active(selected));
        assert.equal(await selected.innerText(),to==='edit'?'编辑外观':'显示数据');
        assert.equal(await panel.locator('.fonts').count(),to==='edit'?1:0);
        assert.deepEqual(await input('confirm'),[],'active tab is a no-op');
        assert.deepEqual(await input('back'),cue('CloseSideMenu'));
        await panel.waitFor({state:'detached'});
        assert(await active(home.locator('[data-wing="'+to+'"]')));
        assert.equal(await countWrites(),before);
        cases.push({height,path:'drawer '+from+' to '+to+' changes Back destination without saving'});
      }
      await home.locator('[data-wing="edit"]').focus();
      await input('confirm');
      await page.waitForFunction(()=>document.activeElement?.matches('.mwing .seg-btn.active'),null,{timeout:3000});
      await addCover(null,'after-back');
      await page.locator('.mwing').waitFor({state:'detached',timeout:3000});
      assert(await active(page.locator('#direction-cover button')),'drawer return must not override the next modal');
      await page.locator('#direction-cover').evaluate(el=>el.remove());
      assert.equal(await countWrites(),before);
      cases.push({height,path:'new modal opened in the Back event retains focus across drawer retirement'});
      // Appearance is live, not a draft: a valid step survives a later overlay.
      await home.locator('[data-wing="edit"]').focus();
      await input('confirm');
      await page.waitForFunction(()=>document.activeElement?.closest('.mwing')!=null);
      const scale=page.locator('.mwing').getByRole('slider',{name:'监控整体大小',exact:true});
      await scale.focus();
      const initial=Number(await scale.inputValue());
      const storedScale=()=>page.evaluate(()=>window.__monitorPreview.preferences.ymcc.scale);
      assert.equal(await storedScale(),initial/100);
      const holdSave=()=>page.evaluate(()=>{
        const f=window.__monitorWriteFixture;
        delete f.releaseScaleSave;
        f.nextSave=()=>new Promise(resolve=>{ f.releaseScaleSave=resolve; });
      });
      const waitHeld=()=>page.waitForFunction(()=>typeof window.__monitorWriteFixture.releaseScaleSave==='function',null,{timeout:3000});
      const releaseAndHoldNext=()=>page.evaluate(()=>{
        const f=window.__monitorWriteFixture;
        const release=f.releaseScaleSave;
        delete f.releaseScaleSave;
        f.nextSave=()=>new Promise(resolve=>{ f.releaseScaleSave=resolve; });
        release();
      });
      await holdSave();
      assert.deepEqual(await input('confirm'),cue('DefaultOk'));
      assert.deepEqual(await input('nav-right'),cue('SliderUp'));
      assert.equal(Number(await scale.inputValue()),initial+5);
      await addCover(null);
      assert.deepEqual(await input('nav-left'),cue('BasicNav'));
      assert(await active(page.locator('#direction-cover button')));
      await page.waitForFunction(n=>window.__monitorWriteFixture.writes.length>n,before,{timeout:3000});
      assert.equal(await storedScale(),initial/100);
      await page.evaluate(()=>window.__monitorWriteFixture.releaseScaleSave());
      await page.waitForFunction(v=>window.__monitorPreview.preferences.ymcc.scale===v,(initial+5)/100,{timeout:3000});
      await page.waitForTimeout(350);
      assert(await active(page.locator('#direction-cover button')));
      assert.equal(await storedScale(),(initial+5)/100);
      assert.equal(await countWrites(),before+1);
      assert.equal(Number(await scale.inputValue()),initial+5);
      cases.push({height,path:'live scale saves one valid step, never the covered direction'});
      await page.locator('#direction-cover').evaluate(el=>el.remove());
      await scale.focus();
      assert.deepEqual(await input('confirm'),cue('DefaultOk'));
      assert.deepEqual(await input('nav-left'),cue('SliderDown'));
      assert.equal(Number(await scale.inputValue()),initial);
      await page.waitForFunction(v=>window.__monitorPreview.preferences.ymcc.scale===v,initial/100,{timeout:3000});
      await page.waitForTimeout(350);
      assert.equal(await countWrites(),before+2);
      assert.equal(await storedScale(),initial/100);
      cases.push({height,path:'late save preserves covering focus; a fresh edit restores persisted scale'});
      // Hold both writes independently. The first receipt must not overwrite
      // the newer preview, and the queued write must carry the last step.
      await holdSave();
      assert.deepEqual(await input('nav-right'),cue('SliderUp'));
      await waitHeld();
      for(const step of [10,15]){
        assert.deepEqual(await input('nav-right'),cue('SliderUp'));
        assert.equal(Number(await scale.inputValue()),initial+step);
      }
      await page.waitForTimeout(350);
      assert.equal(await countWrites(),before+3);
      assert.equal(await storedScale(),initial/100);
      await releaseAndHoldNext();
      await waitHeld();
      assert.equal(await storedScale(),(initial+5)/100);
      assert.equal(Number(await scale.inputValue()),initial+15);
      cases.push({height,path:'earlier save receipt cannot rewind a newer live scale preview'});
      await page.evaluate(()=>window.__monitorWriteFixture.releaseScaleSave());
      await page.waitForFunction(v=>window.__monitorPreview.preferences.ymcc.scale===v,(initial+15)/100,{timeout:3000});
      await page.waitForTimeout(350);
      assert.equal(await countWrites(),before+4);
      assert.equal(Number(await scale.inputValue()),initial+15);
      assert.equal(await storedScale(),(initial+15)/100);
      cases.push({height,path:'queued scale steps coalesce into one write with the latest value'});
      const mismatch=page.locator('[role="alert"]:visible').filter({hasText:'monitor receipt mismatch'});
      assert.equal(await mismatch.count(),0);
      await page.evaluate(()=>{window.__monitorWriteFixture.mismatch=true;});
      assert.deepEqual(await input('nav-left'),cue('SliderDown'));
      await mismatch.first().waitFor({timeout:3000});
      await page.waitForTimeout(350);
      assert.equal(await countWrites(),before+5);
      assert.equal(await storedScale(),(initial+15)/100);
      assert(await active(scale));
      cases.push({height,path:'mismatched receipt surfaces an alert without retrying or changing storage'});
      const retryValue=Number(await scale.inputValue())-5;
      assert.notEqual(retryValue,initial+15);
      await holdSave();
      assert.deepEqual(await input('nav-left'),cue('SliderDown'));
      await waitHeld();
      assert.equal(await storedScale(),(initial+15)/100);
      assert(await mismatch.count()>0,'a pending retry is not a successful receipt');
      cases.push({height,path:'failed scale save remains visible until retry is confirmed'});
      await page.evaluate(()=>window.__monitorWriteFixture.releaseScaleSave());
      await page.waitForFunction(v=>window.__monitorPreview.preferences.ymcc.scale===v,retryValue/100,{timeout:3000});
      await page.waitForTimeout(350);
      assert.equal(await mismatch.count(),0);
      assert.equal(await countWrites(),before+6);
      assert.equal(Number(await scale.inputValue()),retryValue);
      assert.equal(await storedScale(),retryValue/100);
      cases.push({height,path:'fresh controller edit after a rejected receipt saves once and clears the alert'});
      await holdSave();
      await page.evaluate(()=>{window.__monitorWriteFixture.mismatch=true;});
      assert.deepEqual(await input('nav-right'),cue('SliderUp'));
      await waitHeld();
      assert.deepEqual(await input('nav-right'),cue('SliderUp'));
      await releaseAndHoldNext();
      await waitHeld();
      assert.equal(await storedScale(),retryValue/100);
      await mismatch.first().waitFor({timeout:3000});
      assert.equal(Number(await scale.inputValue()),retryValue+10);
      await page.evaluate(()=>window.__monitorWriteFixture.releaseScaleSave());
      await page.waitForFunction(v=>window.__monitorPreview.preferences.ymcc.scale===v,(retryValue+10)/100,{timeout:3000});
      await page.waitForTimeout(350);
      assert.equal(await countWrites(),before+8);
      assert.equal(await mismatch.count(),0,'superseded failure remains visible after successful scale save');
      cases.push({height,path:'newer queued scale success retires the earlier mismatch alert'});
      const opacity=page.locator('.mwing').getByRole('slider',{name:'背景不透明度',exact:true});
      const alpha=Number(await opacity.inputValue());
      const persisted=await storedScale();
      await page.evaluate(()=>{window.__monitorWriteFixture.mismatch=true;});
      assert.deepEqual(await input('nav-right'),cue('SliderUp'));
      await mismatch.first().waitFor({timeout:3000});
      await opacity.focus();
      await opacity.press(alpha>0?'Home':'End');
      const targetAlpha=alpha>0?0:100;
      assert.equal(Number(await opacity.inputValue()),targetAlpha);
      await page.waitForFunction(v=>window.__monitorPreview.preferences.ymcc.opacity===v,targetAlpha/100,{timeout:3000});
      await page.waitForTimeout(350);
      assert.equal(await countWrites(),before+10);
      assert.equal(await storedScale(),persisted);
      assert(await mismatch.count()>0,'opacity success cannot acknowledge a rejected scale edit');
      cases.push({height,path:'independent opacity save neither commits failed scale nor clears its warning'});
      const denied=page.locator('[role="alert"]:visible').filter({hasText:'opacity save denied'});
      await page.evaluate(()=>{window.__monitorWriteFixture.nextSave=async()=>{throw Error('opacity save denied');};});
      await opacity.press(targetAlpha===0?'End':'Home');
      await denied.first().waitFor({timeout:3000});
      assert.equal(await mismatch.count(),0);
      assert.equal(await countWrites(),before+11);
      assert.equal(await page.evaluate(()=>window.__monitorPreview.preferences.ymcc.opacity),targetAlpha/100);
      await opacity.press(targetAlpha===0?'Home':'End');
      await opacity.press(targetAlpha===0?'End':'Home');
      await page.waitForFunction(v=>window.__monitorPreview.preferences.ymcc.opacity===v,1-targetAlpha/100,{timeout:3000});
      assert.equal(await storedScale(),persisted);
      assert.equal(await denied.count(),0);
      assert(await mismatch.count()>0,'second failure and recovery lost the unresolved scale warning');
      cases.push({height,path:'recovering opacity does not forget an earlier scale failure'});
      await scale.focus();
      await scale.press('Home');
      await page.waitForFunction(()=>window.__monitorPreview.preferences.ymcc.scale===0.2,null,{timeout:3000});
      await page.waitForTimeout(350);
      assert.equal(await mismatch.count(),0);
      assert.equal(await countWrites(),before+13);
      cases.push({height,path:'individual retries retire both failed controls without extra writes'});
      const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
      const fps=page.locator('.mwing').getByRole('switch',{name:'突出 FPS',exact:true});
      await fps.waitFor({timeout:3000});
      const checked=await fps.getAttribute('aria-checked');
      assert(['true','false'].includes(checked));
      const next=checked==='false';
      const readFps=()=>page.evaluate(()=>window.__monitorPreview.preferences.ymcc.fpsEmphasis!==false);
      assert.equal(await readFps(),!next);
      await fps.focus();
      await holdSave();
      await page.evaluate(()=>{window.__monitorWriteFixture.mismatch=true;});
      assert.deepEqual(await input('confirm'),[]);
      await waitHeld();
      assert.equal(await fps.getAttribute('aria-checked'),checked);
      await page.evaluate(()=>window.__monitorWriteFixture.releaseScaleSave());
      await mismatch.first().waitFor({timeout:3000});
      assert.deepEqual(await sounds(),[]);
      assert.equal(await readFps(),!next);
      assert.equal(await fps.getAttribute('aria-checked'),checked);
      assert.equal(await countWrites(),before+14);
      cases.push({height,path:'FPS switch rejects inconsistent receipt without toggling or sounding'});
      await fps.tap();
      await page.waitForFunction(v=>(window.__monitorPreview.preferences.ymcc.fpsEmphasis!==false)===v,next,{timeout:3000});
      assert.equal(await fps.getAttribute('aria-checked'),String(next));
      assert.deepEqual(await sounds(),cue(next?'ToggleOn':'ToggleOff'));
      assert.equal(await mismatch.count(),0);
      assert.equal(await countWrites(),before+15);
      await page.evaluate(()=>window.__sectionFeedback.setSound(false));
      await fps.focus();
      assert.deepEqual(await input('confirm'),[]);
      await page.waitForFunction(v=>(window.__monitorPreview.preferences.ymcc.fpsEmphasis!==false)===v,!next,{timeout:3000});
      assert.equal(await fps.getAttribute('aria-checked'),checked);
      assert.deepEqual(await sounds(),[]);
      assert.equal(await countWrites(),before+16);
      cases.push({height,path:'FPS touch retry confirms once; muted controller still restores setting'});
      await page.evaluate(()=>window.__sectionFeedback.setSound(true));
      await fps.focus();
      await addCover(null);
      assert.deepEqual(await input('confirm'),[]);
      await fps.press('Space');
      await page.waitForTimeout(200);
      assert.deepEqual(await sounds(),[]);
      assert.equal(await countWrites(),before+16);
      assert.equal(await readFps(),!next);
      await page.locator('#direction-cover').evaluate(el=>el.remove());
      cases.push({height,path:'covered FPS switch ignores controller and stale keyboard focus'});
      await fps.focus();
      await holdSave();
      assert.deepEqual(await input('confirm'),[]);
      await waitHeld();
      await addCover(null);
      const topButton=page.locator('#direction-cover button');
      await topButton.focus();
      await page.evaluate(()=>window.__monitorWriteFixture.releaseScaleSave());
      await page.waitForFunction(v=>(window.__monitorPreview.preferences.ymcc.fpsEmphasis!==false)===v,next,{timeout:3000});
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
      assert.equal(await fps.getAttribute('aria-checked'),String(next));
      assert(await active(topButton));
      assert.deepEqual(await sounds(),[],'covered receipt must not play a stale switch cue');
      assert.equal(await countWrites(),before+17);
      await page.locator('#direction-cover').evaluate(el=>el.remove());
      await fps.focus();
      await fps.press('Space');
      await page.waitForFunction(v=>(window.__monitorPreview.preferences.ymcc.fpsEmphasis!==false)===v,!next,{timeout:3000});
      assert.equal(await fps.getAttribute('aria-checked'),checked);
      assert.deepEqual(await sounds(),cue(next?'ToggleOff':'ToggleOn'));
      assert.equal(await countWrites(),before+18);
      cases.push({height,path:'late FPS receipt cannot steal modal focus or sound; fresh Space confirms once'});
      // Start with a new popup feedback scope after the covered/muted tests.
      await input('back');
      await fps.waitFor({state:'detached',timeout:3000});
      await home.locator('[data-wing="edit"]').focus();
      await input('confirm');
      await fps.waitFor({timeout:3000});
      await page.waitForFunction(()=>document.activeElement?.matches('.mwing .seg-btn.active'),null,{timeout:3000});
      assert.deepEqual(await sounds(),cue('OpenSideMenu'));
      await holdSave();
      await fps.focus();
      assert.deepEqual(await input('confirm'),[]);
      await waitHeld();
      await input('back');
      await fps.waitFor({state:'detached',timeout:3000});
      assert.deepEqual(await sounds(),cue('CloseSideMenu'));
      assert(await active(home.locator('[data-wing="edit"]')));
      await input('confirm');
      await fps.waitFor({timeout:3000});
      const reopened=page.locator('.mwing .seg-btn.active').first();
      await page.waitForFunction(()=>document.activeElement?.matches('.mwing .seg-btn.active'),null,{timeout:3000});
      assert.deepEqual(await sounds(),cue('OpenSideMenu'));
      assert(await active(reopened));
      assert.equal(await fps.getAttribute('aria-checked'),checked);
      await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;window.__monitorWriteFixture.releaseScaleSave()});
      await page.waitForFunction(v=>(window.__monitorPreview.preferences.ymcc.fpsEmphasis!==false)===v,next,{timeout:3000});
      assert.equal(await fps.getAttribute('aria-checked'),String(next));
      assert(await active(reopened));
      assert.deepEqual(await sounds(),[],'retired drawer must not confirm through the replacement');
      assert.equal(await countWrites(),before+19);
      await fps.focus();
      await fps.press('Space');
      await page.waitForFunction(v=>(window.__monitorPreview.preferences.ymcc.fpsEmphasis!==false)===v,!next,{timeout:3000});
      assert.deepEqual(await sounds(),cue(next?'ToggleOff':'ToggleOn'));
      assert.equal(await countWrites(),before+20);
      cases.push({height,path:'reopened drawer adopts pending FPS save without replaying its feedback or moving focus'});
      await fps.focus();
      await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0});
      await page.keyboard.down('Enter');
      try{
        await page.waitForFunction(v=>(window.__monitorPreview.preferences.ymcc.fpsEmphasis!==false)===v,next,{timeout:3000});
        assert(await active(fps));
        await page.keyboard.down('Enter');
        await page.keyboard.down('Enter');
      }finally{await page.keyboard.up('Enter')}
      await page.waitForTimeout(250);
      assert.equal(await countWrites(),before+21,'held Enter must commit only one FPS change');
      assert.equal(await readFps(),next);
      assert.deepEqual(await sounds(),cue(next?'ToggleOn':'ToggleOff'));
      await page.keyboard.press('Enter');
      await page.waitForFunction(v=>(window.__monitorPreview.preferences.ymcc.fpsEmphasis!==false)===v,!next,{timeout:3000});
      assert.equal(await countWrites(),before+22);
      assert.equal(await fps.getAttribute('aria-checked'),checked);
      cases.push({height,path:'held Enter commits a single FPS switch change; release rearms confirmation'});
      await page.close();
      continue;
    }
    await page.locator('[data-monitor-edit]').focus();
    assert.deepEqual(await input('confirm'), cue('ShowModal'));
    const modal = page.getByRole('dialog', { name: '编辑自定义监控' });
    const selected = modal.locator('[data-monitor-template][aria-pressed="true"]');
    const picture = modal.locator('.monitor-image-underlay--top .dd-trigger');
    await selected.focus();
    await picture.waitFor();
    const writes = () => page.evaluate(() => window.__monitorWriteFixture.writes.length);
    const priorWrites = await writes();
    assert.deepEqual(await input('nav-down'), cue('BasicNav'));
    assert.equal(await active(picture), true);
    assert.deepEqual(await input('nav-up'), cue('BasicNav'));
    assert.equal(await active(selected), true);
    assert.deepEqual(await input('nav-down', [2,2,10]), [], 'Stale power must not sound a real focus move');
    assert.equal(await active(picture), true);
    assert.deepEqual(await input('confirm'), cue('DefaultOk'));
    const list = page.locator('[role="listbox"][data-gp-dropdown-menu]:not([inert])');
    await list.waitFor();
    assert.deepEqual(await input('nav-down'), cue('BasicNav'));
    assert.equal(await list.evaluate(el => el.contains(document.activeElement)), true);
    assert.deepEqual(await input('back'), cue('DefaultOk'));
    assert.equal(await active(picture), true);
    cases.push({ height, path: 'monitor template and picture navigation; stale stamp and owned dropdown' });

    await picture.focus();
    assert.deepEqual(await input('confirm'), cue('DefaultOk'));
    const currentPicture = list.locator('[role="option"][aria-selected="true"]');
    const nextPicture = list.getByRole('option', { name: '当前游戏 LOGO', exact: true });
    const otherPicture = list.getByRole('option', { name: 'Tifa Lockhart', exact: true });
    assert.equal(await active(currentPicture), true);
    assert.equal(await currentPicture.innerText(), 'Tasha Seversky');
    await otherPicture.hover();
    assert.equal(await active(currentPicture), true, 'Hover only changes the visual highlight');
    assert.deepEqual(await input('nav-down'), cue('BasicNav'));
    assert.equal(await active(nextPicture), true, 'Direction follows focused option, not pointer hover');
    assert.deepEqual(await input('nav-up'), cue('BasicNav'));
    assert.equal(await active(currentPicture), true);
    await otherPicture.hover();
    await list.press('Enter');
    assert.equal(await list.count(), 1, 'Enter with no focused option cannot act on pointer hover');
    await currentPicture.press('Enter');
    await list.waitFor({ state: 'hidden' });
    assert.equal(await active(picture), true);
    assert.deepEqual(await page.evaluate(() => window.__sectionFeedback.sounds.slice()), cue('BasicNav'), 'Enter on the current choice adds no success cue');
    assert.equal(await writes(), priorWrites, 'Enter must not submit the hovered choice');
    await page.mouse.move(2, 2);
    cases.push({ height, path: 'mixed pointer, controller and keyboard input uses actual dropdown focus' });

    const originalSize = modal.locator('[data-preview-fit="original"]');
    assert.equal(await originalSize.getAttribute('aria-pressed'), 'false');
    await picture.focus();
    assert.deepEqual(await input('confirm'), cue('DefaultOk'));
    await list.waitFor();
    await originalSize.evaluate(el => el.focus({ preventScroll: true }));
    assert.equal(await active(originalSize), true);
    const highlight = list.locator('[role="option"][data-hl="true"][aria-selected="true"]');
    assert.deepEqual(await input('confirm'), [], 'A outside an open dropdown repairs focus without activating either control');
    assert.equal(await originalSize.getAttribute('aria-pressed'), 'false');
    assert.equal(await active(highlight), true);
    assert.deepEqual(await input('confirm'), [], 'Confirming the unchanged highlighted option does not write or sound');
    await list.waitFor({ state: 'hidden' });
    assert.equal(await active(picture), true);
    assert.equal(await writes(), priorWrites);
    cases.push({ height, path: 'A outside a real open dropdown only restores focus to its highlighted option' });

    const retainedRange = modal.locator('[data-dropdown-scope-range]');
    await picture.evaluate(el => {
      const range = document.createElement('input');
      range.type = 'range'; range.value = '50'; range.dataset.dropdownScopeRange = '';
      el.after(range);
      for (const name of ['input', 'change']) range.addEventListener(name, () => { range.dataset[name] = 'true'; });
    });
    for (const action of ['nav-right', 'slider-increase', 'back']) {
      await retainedRange.focus();
      assert.deepEqual(await input('confirm'), cue('DefaultOk'));
      await picture.tap();
      await list.waitFor();
      await retainedRange.evaluate(el => el.focus({ preventScroll: true }));
      assert.deepEqual(await input(action), action === 'back' ? cue('DefaultOk') : [], `${action} belongs to the dropdown`);
      assert.equal(await retainedRange.inputValue(), '50');
      assert.equal(await retainedRange.getAttribute('data-input'), null);
      assert.equal(await retainedRange.getAttribute('data-change'), null);
      if (action !== 'back') assert.deepEqual(await input('back'), cue('DefaultOk'));
      await list.waitFor({ state: 'hidden' });
      assert.equal(await active(picture), true);
    }
    await retainedRange.evaluate(el => el.remove());
    cases.push({ height, path: 'an armed range cannot bypass an open dropdown or consume its first B' });

    const cover = page.locator('#direction-cover button');
    async function addCover(selector, event = 'focus') {
      await page.evaluate(({ selector, event }) => {
        const add = () => {
          const layer = document.createElement('div');
          layer.id = 'direction-cover';
          layer.dataset.gpModal = 'direction-cover';
          layer.style.cssText = 'position:fixed;inset:0;z-index:99999';
          const button = document.createElement('button');
          button.textContent = 'Cover'; layer.append(button); document.body.append(layer);
        };
        if(event==='after-back'){
          const back=new CustomEvent('ipc:gamepad-back',{cancelable:true});
          window.dispatchEvent(back);
          if(!back.defaultPrevented)throw Error('monitor did not consume Back');
          add();
          document.querySelector('#direction-cover button').focus();
          return;
        }
        if (selector) document.querySelector(selector).addEventListener(event, add, { once: true, capture: true });
        else add();
      }, { selector, event });
    }
    const uncover = () => page.locator('#direction-cover').evaluate(el => el.remove());

    const fitSize = modal.locator('[data-preview-fit="fit"]');
    await fitSize.focus();
    assert.deepEqual(await input('nav-right'), cue('BasicNav'));
    assert.equal(await active(originalSize), true);
    await addCover(null);
    assert.deepEqual(await input('confirm'), []);
    await originalSize.press('Space');
    assert.equal(await originalSize.getAttribute('aria-pressed'), 'false', 'A covered title cannot change through stale keyboard focus');
    assert.deepEqual(await page.evaluate(() => window.__sectionFeedback.sounds.slice()), []);
    await uncover();

    await picture.focus();
    assert.deepEqual(await input('confirm'), cue('DefaultOk'));
    await list.waitFor();
    await originalSize.evaluate(el => el.focus({ preventScroll: true }));
    await originalSize.press('Space');
    assert.equal(await originalSize.getAttribute('aria-pressed'), 'false', 'An open dropdown owns input ahead of a stale title');
    assert.equal(await list.count(), 1);
    assert.deepEqual(await input('back'), cue('DefaultOk'));
    await list.waitFor({ state: 'hidden' });

    await fitSize.focus();
    assert.deepEqual(await input('nav-right'), cue('BasicNav'));
    assert.equal(await active(originalSize), true);
    assert.deepEqual(await input('confirm'), cue('InnerTabs'));
    assert.equal(await originalSize.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await input('confirm'), []);
    await fitSize.tap();
    assert.equal(await originalSize.getAttribute('aria-pressed'), 'false');
    assert.deepEqual(await page.evaluate(() => window.__sectionFeedback.sounds.slice()), cue('InnerTabs'));
    assert.equal(await writes(), priorWrites);
    cases.push({ height, path: 'local title switches only on the active layer and sounds once after actual change' });

    await selected.focus();
    await addCover(null);
    const coveredInput = await input('nav-down');
    assert.equal(await active(cover), true, 'A page command stole focus from the top modal');
    assert.deepEqual(coveredInput, cue('BasicNav'), 'Only reaching the top modal control may make a cue');
    await uncover();
    cases.push({ height, path: 'page command cannot claim a covered source' });

    await selected.focus();
    await addCover('.monitor-image-underlay--top .dd-trigger');
    assert.deepEqual(await input('nav-down'), [], 'A target covered synchronously during focus cannot make a cue');
    await cover.waitFor();
    await uncover();
    cases.push({ height, path: 'new cover during page-command focus rejects the underlying navigation cue' });

    await picture.focus();
    assert.deepEqual(await input('confirm'), cue('DefaultOk'));
    await list.waitFor();
    await addCover('[role="listbox"][data-gp-dropdown-menu]:not([inert])');
    assert.deepEqual(await input('nav-down'), [], 'A teleported option cannot sound once the trigger loses the top modal');
    await cover.waitFor();
    assert.deepEqual(await input('nav-down'), cue('BasicNav'));
    assert.equal(await active(cover), true, 'The next direction stays in the new modal');
    await uncover();
    assert.deepEqual(await input('back'), cue('DefaultOk'));
    await list.waitFor({ state: 'hidden' });
    assert.equal(await writes(), priorWrites, 'Navigation and dropdown back must not write preferences');
    assert.deepEqual(await page.evaluate(() => window.__previewErrors), []);
    cases.push({ height, path: 'new cover during dropdown focus rejects the underlying navigation cue' });

    await picture.focus();assert.deepEqual(await input('confirm'), cue('DefaultOk'));
    await list.waitFor();
    await addCover(null);await cover.focus();
    await page.evaluate(() => { window.__sectionFeedback.sounds.length = 0; });
    // Native focused input already routes to the cover. A keyboard return
    // can still be delivered to a trigger that temporarily retains DOM focus.
    await picture.press('Escape');
    assert.deepEqual(await page.evaluate(() => window.__sectionFeedback.sounds.slice()), [], 'Covered trigger cannot send a menu close cue');
    assert.equal(await list.count(), 1, 'Escape does not act on the covered dropdown');
    await cover.focus();await uncover();
    assert.deepEqual(await input('back'), cue('DefaultOk'));
    await list.waitFor({ state: 'hidden' });assert.equal(await active(picture), true);
    assert.equal(await writes(), priorWrites);
    cases.push({ height, path: 'a covered dropdown trigger cannot close or sound through a newer modal' });

    const fields = modal.locator('[data-settings-section="fields"]');
    const preset = modal.getByRole('slider', { name: '数据预设', exact: true });
    await fields.focus();
    assert.deepEqual(await input('confirm'), cue('InnerTabs'));
    for (let i = 0; i < 4 && !await active(preset); ++i) assert.deepEqual(await input('nav-down'), cue('BasicNav'));
    assert.equal(await active(preset), true, 'The data preset is reachable by direction');
    const original = await preset.inputValue();
    const arm = async () => {
      await preset.focus();
      assert.deepEqual(await input('confirm'), cue('DefaultOk'));
      assert.deepEqual(await input('nav-right'), cue('SliderUp'));
      assert.notEqual(await preset.inputValue(), original);
    };
    await arm();
    await addCover(null);
    assert.deepEqual(await input('nav-left'), cue('BasicNav'), 'Only the move to the new modal may sound');
    assert.equal(await active(cover), true);
    assert.equal(await preset.inputValue(), original);
    await uncover();

    await arm();
    await addCover(null);
    assert.deepEqual(await input('slider-decrease'), [], 'A dedicated edit step cannot reach the covered range');
    assert.equal(await preset.inputValue(), original);
    await uncover();

    await arm();
    await addCover(null);
    await page.evaluate(() => window.addEventListener('ipc:gamepad-back', event => {
      const cover = document.getElementById('direction-cover');
      if (cover) { cover.remove(); event.preventDefault(); }
    }, { capture: true, once: true }));
    assert.deepEqual(await input('back'), [], 'B retires the covered draft and reaches the top modal');
    assert.equal(await cover.count(), 0);
    assert.equal(await preset.inputValue(), original);

    await arm();
    await addCover(null);
    assert.deepEqual(await input('confirm'), [], 'A cannot commit a covered draft or activate the recovered focus');
    assert.equal(await active(cover), true);
    assert.equal(await preset.inputValue(), original);
    await uncover();

    await arm();
    assert.deepEqual(await input('back'), [], 'B in the admitted editor cancels without committing');
    assert.equal(await active(preset), true);
    assert.equal(await preset.inputValue(), original);
    assert.equal(await writes(), priorWrites, 'An interrupted edit cannot save a preset');
    cases.push({ height, path: 'an armed range cannot step, sound, consume A or B, or save from under a new modal' });

    const confirms = () => page.evaluate(() => window.__sectionFeedback.confirms.slice());
    await arm();
    await addCover(null);
    await cover.evaluate(button => {
      button.dataset.clickCount = '0';
      button.addEventListener('click', () => { button.dataset.clickCount = String(Number(button.dataset.clickCount) + 1); });
      const range = document.querySelector('input[aria-label="数据预设"]');
      range.addEventListener('gp:slider-edit-cancel', () => button.focus(), { once: true });
    });
    assert.deepEqual(await input('confirm', power, true), [], 'A cannot activate a button focused by cancellation of an old draft');
    assert.equal(await active(cover), true);
    assert.equal(await cover.getAttribute('data-click-count'), '0');
    assert.deepEqual(await confirms(), []);
    assert.deepEqual(await input('confirm', power, true), cue('DefaultOk'), 'A new press can still activate that button');
    assert.equal(await cover.getAttribute('data-click-count'), '1');
    assert.equal((await confirms()).length, 1);
    await uncover();
    assert.equal(await writes(), priorWrites);
    assert.equal(await preset.inputValue(), original);
    cases.push({ height, path: 'cancel callbacks cannot retarget A, while fresh A emits one sound and one physical confirmation' });

    // Put the layer handoff inside the real range's synchronous input dispatch,
    // after initial admission but before the engine can send a slider cue.
    for (const action of ['nav-right', 'slider-increase']) {
      await preset.focus();
      assert.deepEqual(await input('confirm'), cue('DefaultOk'));
      await addCover('input[aria-label="数据预设"]', 'input');
      assert.deepEqual(await input(action), [], 'A step covered during input cannot send a slider cue');
      await cover.waitFor();
      assert.equal(await preset.inputValue(), original, 'The retired step must restore the draft');
      await uncover();
    }
    await preset.focus();
    assert.deepEqual(await input('confirm'), cue('DefaultOk'));
    await preset.evaluate(el => el.addEventListener('input', () => {
      const panel = el.closest('[data-gp-slider-draft]');
      // A context owner drops its draft before sending this notification.
      el.dispatchEvent(new CustomEvent('gp:slider-edit-cancel', { bubbles: true }));
      panel.dispatchEvent(new CustomEvent('gp:slider-edit-invalidated', { bubbles: true }));
    }, { once: true }));
    assert.deepEqual(await input('nav-right'), [], 'A draft invalidated during input cannot make a step cue');
    assert.equal(await preset.inputValue(), original);
    assert.deepEqual(await input('slider-increase'), [], 'The next trigger does not rearm the invalidated draft');
    assert.deepEqual(await input('confirm'), cue('DefaultOk'));
    await preset.evaluate(el => {
      const old = el.value;
      el.addEventListener('input', () => { el.value = old; }, { once: true, capture: true });
    });
    assert.deepEqual(await input('nav-right'), [], 'A reverted step is neither a slider cue nor a boundary cue');
    assert.equal(await preset.inputValue(), original);
    assert.deepEqual(await input('nav-left'), cue('FailedNav'), 'A genuine boundary keeps its existing cue');
    assert.deepEqual(await input('nav-right'), cue('SliderUp'), 'A fresh accepted step still sounds');
    assert.deepEqual(await input('nav-left'), cue('SliderDown'), 'The new live draft uses the actual downward step');
    assert.deepEqual(await input('back'), []);
    assert.equal(await preset.inputValue(), original);
    assert.equal(await writes(), priorWrites, 'Rejection and cancellation do not save a preset');
    cases.push({ height, path: 'horizontal and trigger feedback recheck the step after synchronous input callbacks' });

    // Insert a competing owned dropdown without moving DOM focus. This is the
    // same aria-controls contract as Dropdown, with no distractor focus event.
    const coverWithMenu = (onConfirm = false) => preset.evaluate((el, onConfirm) => {
      const add = () => {
        const trigger = document.createElement('button');
        trigger.id = 'slider-menu-fixture-trigger';
        trigger.dataset.gpDropdown = '';
        trigger.setAttribute('aria-expanded', 'true');
        trigger.setAttribute('aria-haspopup', 'listbox');
        trigger.setAttribute('aria-controls', 'slider-menu-fixture-list');
        trigger.textContent = 'Fixture menu';
        el.closest('[data-gp-modal]').append(trigger);
        const menu = document.createElement('div');
        menu.id = 'slider-menu-fixture-list';
        menu.setAttribute('role', 'listbox');
        menu.dataset.gpDropdownMenu = '';
        menu.style.cssText = 'position:fixed;top:0;right:0;width:120px;height:40px;z-index:99999';
        document.body.append(menu);
      };
      if (onConfirm) window.addEventListener('gp:page-command', event => { if (event.detail.action === 'confirm') add(); }, { once: true });
      else add();
    }, onConfirm);
    const closeMenuCover = () => page.evaluate(() => {
      document.getElementById('slider-menu-fixture-trigger').remove();
      document.getElementById('slider-menu-fixture-list').remove();
    });
    const settlePreset = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await preset.focus();
    await coverWithMenu(true);
    assert.deepEqual(await input('confirm', power, true), [], 'An unconsumed page command cannot arm or sound beneath the dropdown it opened');
    assert.equal(await active(preset), true);
    assert.deepEqual(await confirms(), []);
    assert.equal(await page.locator('#slider-menu-fixture-list').count(), 1);
    await closeMenuCover();
    assert.deepEqual(await input('slider-increase'), [], 'The covered A did not leave an edit armed');
    assert.equal(await preset.inputValue(), original);
    assert.equal(await writes(), priorWrites);
    cases.push({ height, path: 'non-consuming page command which opens a dropdown cannot let the same A touch an underlying range' });
    const presetEvent = type => preset.evaluate((el, type) => {
      window.__sectionFeedback.sounds.length = 0;
      el.dispatchEvent(new Event(type, { bubbles: true }));
    }, type);
    await arm();
    await coverWithMenu();
    await presetEvent('change');
    await settlePreset();
    assert.equal(await writes(), priorWrites, 'A captured slider change must not save under an owned dropdown');
    assert.equal(await preset.inputValue(), original, 'The covered preset draft is canceled');
    assert.deepEqual(await page.evaluate(() => window.__sectionFeedback.sounds.slice()), []);
    await closeMenuCover();
    await presetEvent('change');
    await settlePreset();
    assert.equal(await writes(), priorWrites, 'Closing the cover cannot admit the canceled edit');
    await arm();
    assert.deepEqual(await input('back'), [], 'After closing the menu, a fresh edit can be canceled normally');
    assert.equal(await preset.inputValue(), original);
    assert.equal(await writes(), priorWrites);
    cases.push({ height, path: 'a captured range change cannot commit or sound while another dropdown owns the same dialog' });

    await arm();
    await coverWithMenu();
    await presetEvent('input');
    await settlePreset();
    assert.equal(await preset.inputValue(), original, 'Covered input must retire the old draft before a release');
    await closeMenuCover();
    await presetEvent('change');
    await settlePreset();
    assert.equal(await writes(), priorWrites);
    assert.deepEqual(await page.evaluate(() => window.__sectionFeedback.sounds.slice()), []);
    cases.push({ height, path: 'covered input cancels the draft before a late release and cannot restart it' });

    await arm();
    await addCover('input[aria-label="数据预设"]', 'gp:slider-edit-end');
    await presetEvent('change');
    await cover.waitFor();
    await settlePreset();
    assert.equal(await writes(), priorWrites, 'An edit-end callback can hand off ownership before commit');
    assert.equal(await preset.inputValue(), original);
    assert.deepEqual(await page.evaluate(() => window.__sectionFeedback.sounds.slice()), []);
    await uncover();
    cases.push({ height, path: 'synchronous handoff during edit-end cancels before commit' });

    // Chromium's native range drag can still deliver trusted events to the
    // original input even though it is no longer the active input layer.
    await preset.scrollIntoViewIfNeeded();
    const drag = await preset.boundingBox();
    assert(drag);
    await preset.evaluate(el => {
      window.__presetNativeEvents = [];
      for (const type of ['input', 'pointerup']) el.addEventListener(type, event => {
        if (event.isTrusted) window.__presetNativeEvents.push(type);
      });
      window.__sectionFeedback.sounds.length = 0;
    });
    await page.mouse.move(drag.x + drag.width * .6, drag.y + drag.height / 2);
    await page.mouse.down();
    assert.notEqual(await preset.inputValue(), original, 'The pointer must first produce a real draft');
    await coverWithMenu();
    await page.mouse.move(drag.x + drag.width * .95, drag.y + drag.height / 2);
    await page.mouse.up();
    await settlePreset();
    assert((await page.evaluate(() => window.__presetNativeEvents)).includes('pointerup'), 'The original range receives a trusted release');
    assert.equal(await preset.inputValue(), original);
    assert.equal(await writes(), priorWrites);
    assert.deepEqual(await page.evaluate(() => window.__sectionFeedback.sounds.slice()), []);
    await closeMenuCover();
    cases.push({ height, path: 'trusted pointer release cannot save or sound after a dropdown takes over the range' });

    const appearance = modal.locator('[data-settings-section="appearance"]');
    const contrast = modal.getByRole('slider', { name: '文字对比度/饱和度', exact: true });
    const opacity = modal.getByRole('slider', { name: '背景不透明度', exact: true });
    await appearance.focus();
    await addCover(null);
    assert.deepEqual(await input('confirm'), []);
    await appearance.press('Space');
    assert.equal(await appearance.getAttribute('aria-pressed'), 'false', 'Covered section title cannot switch panels from stale keyboard focus');
    assert.deepEqual(await page.evaluate(() => window.__sectionFeedback.sounds.slice()), []);
    await uncover();
    await appearance.focus();
    assert.deepEqual(await input('confirm'), cue('InnerTabs'));
    assert.deepEqual(await input('confirm'), []);
    assert.equal(await writes(), priorWrites);
    cases.push({ height, path: 'shared section titles block stale keyboard activation and only sound on real changes' });
    await contrast.focus();
    assert.deepEqual(await input('nav-down'), cue('BasicNav'));
    assert.equal(await active(opacity), true, 'The second slider is reachable in the same panel');
    const opacityBefore = await opacity.inputValue();
    await opacity.evaluate(el => {
      window.__opacityChanges = [];
      for (const type of ['input', 'change']) el.addEventListener(type, () => window.__opacityChanges.push(type));
    });
    const switchFocusWhileEditing = async () => {
      await contrast.focus();
      assert.deepEqual(await input('confirm'), cue('DefaultOk'));
      await opacity.focus();
    };
    await switchFocusWhileEditing();
    assert.deepEqual(await input('slider-decrease'), [], 'The second range must not inherit dedicated edit steps');
    assert.equal(await opacity.inputValue(), opacityBefore);
    assert.deepEqual(await input('nav-up'), cue('BasicNav'), 'A moved focus uses navigation, not the previous slider mode');
    assert.equal(await active(opacity), false);
    assert.equal(await modal.evaluate(el => el.contains(document.activeElement)), true);

    await switchFocusWhileEditing();
    assert.deepEqual(await input('confirm'), cue('DefaultOk'));
    assert.deepEqual(await page.evaluate(() => window.__opacityChanges), [], 'The first A on the second range must enter editing, not commit');
    await contrast.evaluate(el => {
      el.dispatchEvent(new CustomEvent('gp:slider-edit-end', { bubbles: true }));
      el.closest('.slider').dispatchEvent(new CustomEvent('gp:slider-edit-invalidated', { bubbles: true, detail: { input: el } }));
    });
    assert.deepEqual(await input('back'), []);
    assert.equal(await active(opacity), true, 'Late cancellation of the old range must not retire the new range');
    assert.equal(await opacity.inputValue(), opacityBefore);
    assert.equal(await writes(), priorWrites, 'Changing slider focus does not save either field');
    cases.push({ height, path: 'edit ownership cannot transfer to a different range in the same panel' });

    await picture.focus();
    assert.deepEqual(await input('back'), cue('BasicNav'));
    assert.equal(await active(appearance), true, 'An ordinary B returns to the current section title');

    await picture.focus();
    await addCover('[data-settings-section="appearance"]');
    const coveredBack = await input('back');
    await cover.waitFor();
    await uncover();

    await picture.focus();
    await addCover(null);
    await cover.evaluate(el => { el.parentElement.hidden = true; });
    const hiddenSounds = await input('back');
    const editorOpen = (await modal.count()) === 1;
    const hiddenBack = { sounds: hiddenSounds, returned: editorOpen && await active(appearance), editorOpen };
    await uncover();
    assert.deepEqual({ coveredBack, hiddenBack }, {
      coveredBack: [], hiddenBack: { sounds: cue('BasicNav'), returned: true, editorOpen: true },
    }, 'B sounds only if the section title still owns focus, and a hidden modal never claims B');
    await picture.focus();
    assert.deepEqual(await input('back', [2,2,10]), [], 'An old playback stamp does not stop the return');
    assert.equal(await active(appearance), true);
    await page.evaluate(() => window.__sectionFeedback.setSound(false));
    await picture.focus();
    assert.deepEqual(await input('back'), [], 'Muted B still returns to the selected section');
    assert.equal(await active(appearance), true);
    assert.equal(await writes(), priorWrites, 'Returning to a section never writes preferences');
    cases.push({ height, path: 'B returns to the section once, ignoring hidden modals but never sounding under a new cover' });

    const monitorEntry = page.locator('[data-monitor-edit]');
    const returnButton = modal.getByRole('button', { name: '返回', exact: true });
    const sounds = () => page.evaluate(() => window.__sectionFeedback.sounds.slice());
    async function coverAt(selector) {
      await page.evaluate(selector => {
        const observer = new MutationObserver(() => {
          if (!document.querySelector(selector)) return;
          observer.disconnect();
          const layer = document.createElement('div');
          layer.id = 'direction-cover';
          layer.dataset.gpModal = 'direction-cover';
          layer.style.cssText = 'position:fixed;inset:0;z-index:99999';
          const button = document.createElement('button');
          button.textContent = 'Cover'; layer.append(button); document.body.append(layer);
          button.focus();
        });
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-busy'] });
      }, selector);
    }
    await page.evaluate(() => window.__sectionFeedback.setSound(true));
    await returnButton.focus();
    await input('back');await modal.waitFor({ state: 'hidden' });
    await monitorEntry.waitFor();
    await monitorEntry.focus();
    await coverAt('[data-gp-modal="monitor-editor"]');
    await input('confirm');await cover.waitFor();await modal.waitFor();
    assert.deepEqual(await sounds(), [], 'A modal covered before presentation cannot play its opening cue');
    assert.equal(await active(cover), true, 'A covered editor cannot steal the cover\'s initial focus');
    await input('back');assert.equal(await modal.count(), 1, 'B must not dismiss through the cover');
    assert.deepEqual(await sounds(), []);
    await uncover();
    assert.deepEqual(await input('nav-down'), cue('BasicNav'), 'After uncovering, a real direction can enter the editor');
    await returnButton.focus();
    await input('back');await modal.waitFor({ state: 'hidden' });
    assert.deepEqual(await sounds(), cue('HideModal'), 'A real close after regaining ownership still sounds once');
    cases.push({ height, path: 'cover at actual monitor editor mount suppresses opening cue and focus, not later explicit close' });

    await monitorEntry.focus();assert.deepEqual(await input('confirm'), cue('ShowModal'));
    await returnButton.focus();
    await coverAt('[data-monitor-editor-viewport][aria-busy="true"]');
    await input('back');await modal.waitFor({ state: 'hidden' });await cover.waitFor();
    await monitorEntry.waitFor();
    assert.deepEqual(await sounds(), [], 'A cover arriving during close cannot play the old layer\'s closing cue');
    assert.equal(await active(cover), true, 'The original editor entry cannot reclaim focus from a newer layer');
    await uncover();
    assert.equal(await writes(), priorWrites, 'Popup focus and dismissal do not write a new setting');
    cases.push({ height, path: 'cover during actual monitor editor close prevents feedback and underlay refocus' });

    await monitorEntry.focus();assert.deepEqual(await input('confirm'), cue('ShowModal'));
    await fields.focus();assert.deepEqual(await input('confirm'), cue('InnerTabs'));
    const hideUnavailable = modal.getByRole('button', { name: '无数据自动隐藏', exact: true });
    const resetFields = modal.locator('.monitor-fields-reset');
    const initial = await hideUnavailable.getAttribute('aria-pressed');
    const opposite = initial === 'true' ? 'false' : 'true';
    const switchCue = opposite === 'true' ? 'ToggleOn' : 'ToggleOff';
    await resetFields.focus();assert.deepEqual(await input('nav-right'), cue('BasicNav'));
    assert.equal(await active(hideUnavailable), true);
    await addCover(null);
    assert.deepEqual(await input('confirm'), [], 'A cannot activate the covered switch');
    await hideUnavailable.press('Space');
    assert.deepEqual(await sounds(), []);
    assert.equal(await writes(), priorWrites, 'Stale keyboard focus under a cover cannot write a switch');
    assert.equal(await hideUnavailable.getAttribute('aria-pressed'), initial);
    await uncover();

    await page.evaluate(() => {
      const f = window.__monitorWriteFixture;
      f.nextSave = () => new Promise(resolve => window.__releaseSwitchSave = resolve);
      f.mismatch = true;
    });
    await resetFields.focus();assert.deepEqual(await input('nav-right'), cue('BasicNav'));
    assert.equal(await active(hideUnavailable), true);
    assert.deepEqual(await input('confirm'), [], 'A must not sound before the save is acknowledged');
    await page.waitForFunction(() => typeof window.__releaseSwitchSave === 'function');
    assert.equal(await writes(), priorWrites + 1);
    await page.evaluate(() => window.__releaseSwitchSave());
    await page.waitForFunction(() => !document.querySelector('.monitor-fields-hide').disabled);
    assert.equal(await hideUnavailable.getAttribute('aria-pressed'), initial);
    assert.deepEqual(await sounds(), [], 'Inconsistent settings receipt cannot confirm the switch');

    await hideUnavailable.tap();
    await page.waitForFunction(value => document.querySelector('.monitor-fields-hide').getAttribute('aria-pressed') === value, opposite);
    assert.deepEqual(await sounds(), cue(switchCue));
    assert.equal(await writes(), priorWrites + 2);
    await page.evaluate(() => window.__sectionFeedback.setSound(false));
    await hideUnavailable.focus();assert.deepEqual(await input('confirm'), []);
    await page.waitForFunction(value => document.querySelector('.monitor-fields-hide').getAttribute('aria-pressed') === value, initial);
    assert.deepEqual(await sounds(), []);
    assert.equal(await writes(), priorWrites + 3, 'Mute suppresses feedback, not the legitimate setting change');
    cases.push({ height, path: 'switch actual direction, covered keyboard, inconsistent save, touch confirmation and muted A' });
    await page.close();
  }
  if(overview)assert.equal(cases.length,62);
  assert.deepEqual(errors, []);
  if (out) console.log(JSON.stringify({ passed: cases.length }));
} catch (error) {
  errors.push(String(error));
  throw error;
} finally {
  await browser?.close();
  if (server.listening) await new Promise(resolve => server.close(resolve));
  const assetHashes = preview ? Object.fromEntries(Object.entries(preview.assets).map(([url, value]) =>
    [url, createHash('sha256').update(value).digest('hex')])) : null;
  if (out) {
    const previewBuild = preview ? { ...preview.receipt, assetHashes } : null;
    fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ scope, cases, errors, sourceHashes, previewBuild }, null, 2), { flag: 'wx' });
  } else {
    console.log(JSON.stringify({ scope, passed: cases.length, errors: errors.length, assetHashes }));
  }
}
}
