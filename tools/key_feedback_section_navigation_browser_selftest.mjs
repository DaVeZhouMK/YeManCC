// Real controller and touch-mouse pages in the memory-only navigation preview.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const root=path.resolve(import.meta.dirname,'..');
assert(process.argv[2],'Specify a new evidence directory');
const out=path.resolve(process.argv[2]);
fs.mkdirSync(out);
const preview=path.join(out,'preview');
fs.cpSync(path.join(root,'tools/ymcc_sim/global/ui-navigation/templates'),preview,{recursive:true,errorOnExist:true,force:false});
const build=spawnSync(process.execPath,[path.join(preview,'build.mjs')],{
  cwd:root,env:{...process.env,YMCC_UI_SOURCE_ROOT:root},stdio:'inherit',
});
if(build.error)throw build.error;
assert.equal(build.status,0,'Production preview build');
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR||'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const {chromium}=createRequire(path.join(runtime,'_section-feedback.cjs'))('playwright');
const types={'/product.html':'text/html','/product.js':'text/javascript','/product.css':'text/css'};
const server=createServer((request,response)=>{
  const name=new URL(request.url,'http://127.0.0.1').pathname;
  if(!Object.hasOwn(types,name)){response.writeHead(404).end();return;}
  response.setHeader('Content-Type',types[name]+'; charset=utf-8');
  response.end(fs.readFileSync(path.join(preview,'site',name.slice(1))));
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
const cases=[],failures=[];
let browser;
try{
  browser=await chromium.launch({headless:true,executablePath:process.env.YMCC_UI_BROWSER_EXE||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
  for(const height of [720,800])for(const route of ['/button-mapping','/touch-mouse']){
    const name=`${route} 1280x${height}`;
    const page=await browser.newPage({viewport:{width:1280,height},hasTouch:true});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(8000);
    try{
      const controller=route==='/button-mapping';
      const params=new URLSearchParams({route,nativeWidth:'1',sectionFeedback:'1',controllerScope:'global'});
      await page.goto(`http://127.0.0.1:${server.address().port}/product.html?${params}`);
      await page.waitForFunction(()=>window.__previewReady);
      await page.evaluate(()=>{
        const state={phase:'ready',known:true,generation:3,suspendSerial:2,observedNotificationSequence:10,
          publicationRevision:10,notificationPending:false,hardwareWritesAllowed:true,inputReady:true,hibernateAvailable:true};
        window.__uiPowerFixture.state=state;
        window.__emitNativeEvent('power.lifecycleChanged',state);
        window.__sectionFeedback.start();
      });
      const power=[3,2,10];
      await page.waitForFunction(stamp=>JSON.stringify(window.__sectionFeedback.scope())===JSON.stringify(stamp),power);
      let seq=0;
      const input=(action,stamp=power)=>page.evaluate(async ({action,stamp,uiSeq})=>{
        const f=window.__sectionFeedback;
        f.sounds.length=0;
        window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input',{detail:{action,uiSeq,repeat:false,
          provenance:{session:'section-fixture',keyFeedbackPower:stamp}}}));
        while(f.pending())await new Promise(requestAnimationFrame);
        return f.sounds.slice();
      },{action,stamp,uiSeq:++seq});
      const expected=cue=>[{cue,document:'section-feedback',power}];
      const first=page.locator(controller?'[data-controller-section="controller"]':'[data-touch-mouse-section="mouse"]');
      const second=page.locator(controller?'[data-controller-section="calibration"]':'[data-touch-mouse-section="touch"]');
      const tab=page.locator(controller?'[data-controller-section="feedback"]':'[data-touch-mouse-section="custom"]');
      const within=controller?page.getByRole('slider',{name:'震动强度',exact:true}):page.locator('[data-add-touch-key]');
      const active=locator=>locator.evaluate(el=>el===document.activeElement);
      await first.focus();
      assert.deepEqual(await input('nav-right'),expected('BasicNav'));
      assert.equal(await active(second),true);
      assert.deepEqual(await input('nav-right'),expected('BasicNav'));
      assert.equal(await active(tab),true);
      assert.deepEqual(await input('confirm'),expected('InnerTabs'));
      assert.equal(await tab.getAttribute('aria-pressed'),'true');
      await within.waitFor({state:'visible'});
      assert.deepEqual(await input('nav-down'),expected('BasicNav'));
      assert.equal(await page.evaluate(()=>!document.activeElement.closest('nav')&&document.activeElement!==document.body),true);
      const returned=await input('back');
      assert.equal(await active(tab),true);
      assert.deepEqual(returned,expected('BasicNav'),'B focused the current title but did not emit exactly one navigation cue');
      assert.deepEqual(await input('confirm'),[],'Selected title is not another section change');
      assert.deepEqual(await input('nav-down'),expected('BasicNav'));
      assert.deepEqual(await input('back',[2,2,9]),[],'An old input must not acquire a new cue');
      assert.equal(await active(tab),true);
      assert.deepEqual(await input('nav-down'),expected('BasicNav'));
      await tab.evaluate(el=>el.setAttribute('data-gp-disable-nav-sounds',''));
      assert.deepEqual(await input('back'),[]);
      assert.equal(await active(tab),true);
      await tab.evaluate(el=>el.removeAttribute('data-gp-disable-nav-sounds'));
      await within.focus();
      assert.deepEqual(await input('confirm'),expected(controller?'DefaultOk':'ShowModal'));
      if(controller){
        assert.equal(await page.evaluate(()=>window.__gamepadAudit.editing()),true);
        assert.deepEqual(await input('back'),[],'The first B only cancels slider editing');
        assert.equal(await page.evaluate(()=>window.__gamepadAudit.editing()),false);
      }else{
        const keyboard=page.locator('.keyboard-output-dialog');
        await keyboard.waitFor();
        assert.deepEqual(await input('back'),expected('HideModal'));
        await keyboard.waitFor({state:'detached'});
        assert.equal(await page.evaluate(()=>window.__customTouchMemory.writes.length),0);
        assert.equal(await active(within),true);
        assert.deepEqual(await input('confirm'),expected('ShowModal'));
        await keyboard.waitFor();
        assert.deepEqual(await input('back',[2,2,9]),[],'Stale B can dismiss without producing a cue');
        await keyboard.waitFor({state:'detached'});
        await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
        await within.tap();
        await keyboard.waitFor();
        assert.deepEqual(await page.evaluate(()=>window.__sectionFeedback.sounds),expected('ShowModal'));
        const close=keyboard.locator('.keyboard-close');
        await close.focus();
        assert.deepEqual(await input('confirm'),expected('HideModal'));
        await keyboard.waitFor({state:'detached'});
        assert.deepEqual(await input('confirm'),expected('ShowModal'));
        await keyboard.waitFor();
        await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
        await keyboard.getByRole('button',{name:'选择 KeyF',exact:true}).tap();
        await keyboard.waitFor({state:'detached'});
        await page.waitForFunction(()=>window.__customTouchMemory.writes.length===1);
        assert.deepEqual(await page.evaluate(()=>window.__sectionFeedback.sounds),expected('DefaultOk'));
        assert.equal(await page.evaluate(()=>window.__customTouchMemory.config.keys.at(-1).keys[0].code),'KeyF');
        await within.focus();
      }
      assert.equal(await active(within),true);
      assert.deepEqual(await input('back'),expected('BasicNav'));
      assert.equal(await active(tab),true);
      await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
      await second.tap();
      assert.equal(await second.getAttribute('aria-pressed'),'true');
      assert.deepEqual(await page.evaluate(()=>window.__sectionFeedback.sounds),expected('InnerTabs'));
      assert.deepEqual(errors,[]);
      assert.deepEqual(await page.evaluate(()=>window.__previewErrors),[]);
      cases.push(name);
      console.log('PASS '+name);
    }catch(error){
      failures.push({name,error:String(error),errors});
      console.error(name,error);
    }finally{await page.close();}
  }
}finally{
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
  fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({cases,failures,scope:'Real Vue and gamepad engine, memory IPC, no device or audio output'},null,2));
}
assert.deepEqual(failures,[]);
