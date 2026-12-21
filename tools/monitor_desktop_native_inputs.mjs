// Emit in memory only. The owning PowerShell run controls all file creation.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';
import {build} from 'esbuild';
import {monitorHudVuePlugin} from './monitor_hud_vue_build.mjs';

const root=path.resolve(import.meta.dirname,'..');
const options={absWorkingDir:root,bundle:true,write:false,logLevel:'silent'};
const model=await build({...options,platform:'node',format:'cjs',stdin:{
  resolveDir:root,loader:'ts',contents:`
    export {makeHudFixture,normalizeMonitorOutput} from './src/bridge/monitorHudModel';
    export {admitDesktopHudFrame} from './src/bridge/desktopHudProtocol';`
}});
const mod={exports:{}};
new Function('module','exports','require',model.outputFiles[0].text)(mod,mod.exports,createRequire(import.meta.url));
const {makeHudFixture,normalizeMonitorOutput,admitDesktopHudFrame}=mod.exports;
const frame={type:'desktop-hud',protocol:1,show:true,
  preferences:normalizeMonitorOutput({enabled:true,output:'ymcc',ymcc:{layout:'corner',position:1}}),
  data:{...makeHudFixture(),source:'ymcc-uniform'}};
// Native stamps the real nonce, sequence, owner and expiry at send time.
const nonce='desktop-hud-input-validation';
const probe={...frame,hudId:1,nonce,seq:1,expiresAt:6001};
assert(admitDesktopHudFrame(probe,1,nonce,1,0));
assert.equal(admitDesktopHudFrame(probe,1,nonce,6001,0),null);
const page=await build({...options,entryPoints:['src/monitorHudOutputEntry.ts'],
  platform:'browser',format:'iife',outfile:'hud.js',plugins:[monitorHudVuePlugin(root)],
  define:{'process.env.NODE_ENV':'"production"','import.meta.env.DEV':'false'}});
// The standalone WebView must admit the same bundled fonts as the editor.
const policy=fs.readFileSync(path.join(root,'hud-output.html'),'utf8').match(/<meta http-equiv="Content-Security-Policy"[^>]+>/i)?.[0];
assert(policy?.includes('font-src data:;')&&policy.includes("connect-src 'none'"));
const assets={'frame.json':JSON.stringify(frame),
  'hud-output.html':'<!doctype html><meta charset="utf-8">'+policy+'<link rel="stylesheet" href="hud.css"><div id="hud"></div><script src="hud.js"></script>'};
for(const output of page.outputFiles){
  const name=path.basename(output.path);
  assert(['hud.js','hud.css'].includes(name)&&output.contents.length>0);
  assets[name]=output.text;
}
assert(assets['hud.js']&&assets['hud.css']);
assert(Object.values(assets).reduce((n,s)=>n+Buffer.byteLength(s),0)<=8*1024*1024);
if(process.argv.length===2){
  console.log(JSON.stringify(Object.fromEntries(Object.entries(assets).map(([name,text])=>[name,Buffer.from(text).toString('base64')]))));
}else{
  assert.deepEqual(process.argv.slice(2),['--verify-page']);
  const {withBrowserFixtureOutput}=await import('./fixtures/browser_fixture_output.mjs');
  await withBrowserFixtureOutput(null,verifyPage);
  console.log('HUD page: ready, expired/foreign frames rejected, current frame rendered');
}

async function verifyPage(){
  const {launchBootBrowser}=await import('./boot_modes_fixture/harness.mjs');
  const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR;
  assert(runtime,'Set YMCC_UI_BROWSER_MODULE_DIR to workspace browser tools');
  const {chromium}=createRequire(path.join(runtime,'_hud.cjs'))('playwright');
  const run=await launchBootBrowser(()=>chromium,{executablePath:process.env.YMCC_UI_BROWSER_EXE});
  try{
    const tab=await run.browser.newPage({viewport:{width:1280,height:720}});
    tab.setDefaultTimeout(5000);
    const errors=[];
    tab.on('pageerror',error=>errors.push(error.message));
    const types={'hud.js':'application/javascript','hud.css':'text/css','hud-output.html':'text/html'};
    await tab.route('**/*',route=>{
      const url=new URL(route.request().url()),name=url.pathname.slice(1);
      if(url.origin!=='https://app.localhost'||!Object.hasOwn(types,name))return route.abort();
      return route.fulfill({contentType:types[name]+'; charset=utf-8',body:assets[name]});
    });
    await tab.addInitScript(()=>{
      const listeners=[];
      window.calls=[];
      const emit=data=>listeners.forEach(fn=>fn({data}));
      window.sendFrame=data=>emit({event:'desktopHud.frame',data});
      window.chrome.webview={
        addEventListener(type,fn){if(type==='message')listeners.push(fn);},
        postMessage({cmd,args,id}){
          window.calls.push({cmd,args});
          queueMicrotask(()=>emit({id,result:cmd==='desktopHud.ready'?{id:1,width:1280,height:720}:true}));
        }
      };
    });
    await tab.goto('https://app.localhost/hud-output.html?hudId=1&nonce='+nonce);
    await tab.waitForFunction(()=>window.calls.some(c=>c.cmd==='desktopHud.ready'));
    // A rejected frame must not consume the sequence needed by the valid one.
    for(const invalid of ['expired','foreign']){
      await tab.evaluate(async ({probe,invalid})=>{
        window.sendFrame({...probe,nonce:invalid==='foreign'?'wrong-hud-owner-000':probe.nonce,
          expiresAt:Date.now()+(invalid==='expired'?-1:6000)});
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      },{probe,invalid});
      assert.equal(await tab.evaluate(()=>window.calls.some(c=>c.cmd==='desktopHud.layout')),false);
      assert.equal(await tab.locator('#hud').innerText(),'');
    }
    await tab.evaluate(f=>window.sendFrame({...f,expiresAt:Date.now()+6000}),probe);
    await tab.waitForFunction(()=>window.calls.some(c=>c.cmd==='desktopHud.layout'&&c.args.seq===1&&c.args.width>0&&c.args.height>0));
    const rendered=await tab.locator('#hud').innerText();
    for(const key of ['cpuPower','gpuPower'])assert(rendered.includes(frame.data.values[key]+'W'),key);
    await tab.evaluate(f=>window.sendFrame({...f,seq:2,expiresAt:Date.now()+6000,
      preferences:{...f.preferences,ymcc:{...f.preferences.ymcc,layout:'steamOs',scale:1}}}),probe);
    const fps=tab.locator('[data-hud-layout="steamOs"] [data-hud-metric="fps"] text').first();
    assert.equal(await fps.evaluate(async el=>{
      const family=getComputedStyle(el).fontFamily;
      const fonts=await document.fonts.load('700 24px "YMCC Unispace"','FPS 0123456789');
      return family.includes('YMCC Unispace')&&fonts.some(font=>font.status==='loaded');
    }),true,'dedicated HUD can load the embedded Unispace face under production CSP');
    assert.deepEqual(errors,[]);
  }finally{await run.close();}
}
