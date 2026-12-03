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
async function customTouchSwitches(page,input,expected,power){
  const master=page.getByRole('switch',{name:'自定义触摸按键',exact:true});
  const pad=page.getByRole('switch',{name:'触摸手柄按键',exact:true});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const reads=()=>page.evaluate(()=>structuredClone(window.__customTouchMemory.config));
  const writes=()=>page.evaluate(()=>window.__customTouchMemory.writes.length);
  const ready=()=>page.waitForFunction(()=>document.querySelector('[role="switch"][aria-label="触摸手柄按键"]:enabled'));
  const holdReply=()=>page.evaluate(()=>{
    window.__customTouchMemory.nextSet=commit=>new Promise(resolve=>{
      const reply=commit();
      window.__releaseCustomTouchReply=()=>{delete window.__releaseCustomTouchReply;resolve(reply);};
    });
  });
  const release=()=>page.evaluate(()=>window.__releaseCustomTouchReply());
  const before=await writes();
  await master.focus();
  await input('confirm');
  await ready();
  assert.equal((await reads()).enabled,false);
  assert.equal(await writes(),before+1);
  assert.deepEqual(await sounds(),expected('ToggleOff'),'Gamepad saved the switch but did not send one ToggleOff');

  await clear();
  await holdReply();
  await master.tap();
  await page.waitForFunction(()=>typeof window.__releaseCustomTouchReply==='function');
  assert.equal(await master.getAttribute('aria-checked'),'true');
  assert.deepEqual(await sounds(),[],'A broadcast is not a write acknowledgement');
  await release();
  await ready();
  assert.deepEqual(await sounds(),expected('ToggleOn'));

  await clear();
  await page.evaluate(()=>{window.__customTouchMemory.config.template='xbox';});
  await pad.tap();
  await ready();
  assert.match(await page.getByRole('alert').textContent(),/配置已变化/);
  assert.equal(await page.getByRole('button',{name:'Xbox 按键模板'}).getAttribute('aria-pressed'),'true');
  assert.equal(await writes(),before+2);
  assert.deepEqual(await sounds(),[]);

  for(const ok of [true,false]){
    await clear();
    await page.evaluate(ok=>{
      const memory=window.__customTouchMemory;
      memory.nextSet=async commit=>{
        if(!ok)return commit({ok:false,reason:'native-custom-touch-failed'});
        return {ok:true,scope:'global',settingsSaved:true,config:structuredClone(memory.config)};
      };
    },ok);
    await pad.tap();
    await ready();
    assert.deepEqual(await sounds(),[],ok?'A mismatched acknowledgement must not play':'A failed application must not play');
    if(!ok)assert.match(await page.getByRole('alert').textContent(),/窗口未能应用/);
  }
  assert.equal((await reads()).gamepad,true);
  assert.equal(await writes(),before+3);

  await clear();
  await holdReply();
  await pad.tap();
  await page.waitForFunction(()=>typeof window.__releaseCustomTouchReply==='function');
  await page.evaluate(()=>{
    const memory=window.__customTouchMemory;
    memory.config.gamepad=true;
    memory.config.template='ps5';
    window.__emitNativeEvent('customTouch.updated',{ok:true,scope:'global',config:structuredClone(memory.config)});
  });
  await release();
  await ready();
  assert.equal(await pad.getAttribute('aria-checked'),'true');
  assert.equal(await page.getByRole('button',{name:'PS 按键模板'}).getAttribute('aria-pressed'),'true');
  assert.deepEqual(await sounds(),[],'A superseded value must not be restored or confirmed');

  await clear();
  await holdReply();
  await pad.tap();
  await page.waitForFunction(()=>typeof window.__releaseCustomTouchReply==='function');
  await page.evaluate(()=>{
    const state={...window.__uiPowerFixture.state,generation:4,suspendSerial:3,
      observedNotificationSequence:12,publicationRevision:12};
    window.__uiPowerFixture.state=state;
    window.__emitNativeEvent('power.lifecycleChanged',state);
  });
  await page.waitForFunction(()=>window.__sectionFeedback.scope()?.[0]===4);
  await release();
  await ready();
  assert.equal((await reads()).gamepad,false);
  assert.deepEqual(await sounds(),[],'An acknowledgement in a later power generation must not play');
  await page.evaluate(()=>{window.__customTouchMemory.nextSet=async commit=>{
    const reply=commit(undefined,false);
    await new Promise(requestAnimationFrame);
    return reply;
  };});
  await pad.tap();
  await ready();
  assert.equal(await writes(),before+6);
  assert.deepEqual(await sounds(),[{cue:'ToggleOn',document:'section-feedback',power:[4,3,12]}],
    'A successful acknowledgement without a broadcast must still play');
  // Use the fresh generation for the caller's remaining navigation checks.
  power.splice(0,power.length,4,3,12);
}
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
      if(!controller)params.set('steamMouseSeed','standard');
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
        await customTouchSwitches(page,input,expected,power);
        await within.focus();
      }
      assert.equal(await active(within),true);
      assert.deepEqual(await input('back'),expected('BasicNav'));
      assert.equal(await active(tab),true);
      await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
      await second.tap();
      assert.equal(await second.getAttribute('aria-pressed'),'true');
      assert.deepEqual(await page.evaluate(()=>window.__sectionFeedback.sounds),expected('InnerTabs'));
      if(!controller){
        await first.tap();
        const add=page.locator('[data-mouse-add="blacklist"]');
        const editor=page.locator('.mouse-rule-editor');
        await page.waitForFunction(()=>document.querySelector('[data-mouse-add="blacklist"]:enabled')).catch(async error=>{
          const state=await page.evaluate(()=>({panel:document.querySelector('.touch-mouse-page')?.dataset.touchMousePanel,
            persona:document.querySelector('.touch-mouse-persona')?.textContent,hints:[...document.querySelectorAll('.mouse-settings-hint')].map(el=>el.textContent),power:window.__uiPowerState()}));
          throw new Error(`Mouse editor unavailable: ${JSON.stringify(state)}`,{cause:error});
        });
        const rules=()=>page.evaluate(()=>window.__fixture.mouseRules??{blacklist:[],whitelist:[]});
        const before=await rules();
        await add.focus();
        assert.deepEqual(await input('confirm'),expected('DefaultOk'));
        await editor.locator('input').fill('uncommitted.exe');
        assert.deepEqual(await input('back'),expected('BasicNav'),'Inline editor B owns exactly one return cue');
        assert.equal(await editor.count(),0);
        assert.equal(await active(add),true);
        assert.deepEqual(await rules(),before);
        assert.deepEqual(await input('confirm'),expected('DefaultOk'));
        assert.deepEqual(await input('back',[2,2,9]),[],'Old B may collapse the editor, but must not play');
        assert.equal(await editor.count(),0);
        assert.equal(await active(add),true);
      }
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
