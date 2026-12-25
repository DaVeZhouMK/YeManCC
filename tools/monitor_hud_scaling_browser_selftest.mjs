// Actual dedicated HUD entry + shared Vue renderer; mock HWND resize receipts only.
// Synthetic values, no installed app, Steam, game, input or hardware interaction.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {createServer} from 'node:http';import {monitorHudVuePlugin} from './monitor_hud_vue_build.mjs';
import {launchBootBrowser, writeBootFixtureFile} from './boot_modes_fixture/harness.mjs';
import {resolveHwinfoInput, resolveHwinfoOutput, withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
import {hudPackageFile} from './fixtures/monitor_hud_artifact.mjs';

const requested=process.env.YMCC_SCALING_TEST_OUT;
if(requested)resolveHwinfoOutput(requested);
assert.equal(path.relative('G:/YeManCC-Work/Mainline/YeManCC-source/YeManCC',process.cwd()),'','Run from the sole mainline');
const verifyBundle=process.argv[2]==='--verify-bundle';
const localEdge=process.argv[2]==='--local-edge';
if(localEdge)assert(process.argv.length===3&&!requested&&!process.env.YMCC_UI_BROWSER_EXE&&!process.env.YMCC_HUD_INSTALLED_STAGE&&!process.env.YMCC_MONITOR_SCALING_BASELINE,'Local Edge is for current mainline scratch replay only');
if(verifyBundle)assert(process.argv.length===3&&!requested&&!process.env.YMCC_HUD_INSTALLED_STAGE&&!process.env.YMCC_MONITOR_SCALING_BASELINE,'Bundle verification requires current mainline without output or replay');
const requireDriver=createRequire(process.env.YMCC_UI_BROWSER_MODULE_DIR
  ? path.join(process.env.YMCC_UI_BROWSER_MODULE_DIR,'_scaling.cjs') : import.meta.url);
const driver=verifyBundle?null:hudPackageFile(requireDriver.resolve('playwright'));
if(!verifyBundle&&!localEdge)assert(process.env.YMCC_UI_BROWSER_EXE,'Set YMCC_UI_BROWSER_EXE to the workspace browser');
const executablePath=verifyBundle||localEdge?null:resolveHwinfoInput(process.env.YMCC_UI_BROWSER_EXE);
if(verifyBundle)await run();
else if(requested)await withHwinfoFixtureOutput(requested,'hud-scale',run);
else await withBrowserFixtureOutput(null,run);
async function run(out){
const root=process.cwd(),installedStage=process.env.YMCC_HUD_INSTALLED_STAGE||'';
const {build}=createRequire(path.join(root,'package.json'))('esbuild');
// Optional read-only before-source replay. Missing baseline modules use the
// unchanged current source; never read installed files through this seam.
const baselineRoot=process.env.YMCC_MONITOR_SCALING_BASELINE||'';
assert(!(baselineRoot&&installedStage),'Baseline replay and installed-stage mode are separate');
const baselinePlugin={name:'scaling-before-source-replay',setup(b){if(!baselineRoot)return;
 b.onResolve({filter:/^(?:\.{1,2}\/|@\/)/},args=>{
  const full=args.path.startsWith('@/')?path.join(root,'src',args.path.slice(2)):path.resolve(args.resolveDir,args.path);
  const relative=path.relative(root,full);
  if(!relative.startsWith('..')){const target=path.join(baselineRoot,relative);for(const file of [target,target+'.ts',target+'.vue'])if(fs.existsSync(file))return {path:file};}
  const priorRelative=path.relative(baselineRoot,full);
  if(!priorRelative.startsWith('..')){for(const file of [full,full+'.ts',full+'.vue'])if(fs.existsSync(file))return {path:file};const current=path.join(root,priorRelative);for(const file of [current,current+'.ts',current+'.vue'])if(fs.existsSync(file))return {path:file};}
 });
}};
const bundle=await build({stdin:{resolveDir:root,loader:'ts',contents:`${installedStage?'':"import './src/monitorHudOutputEntry.ts';"}import {makeHudFixture,normalizeMonitorOutput,HUD_METRICS,hudDataPresetFields} from './src/bridge/monitorHudModel.ts';let seq=0,prefs=normalizeMonitorOutput();let data={...makeHudFixture(),source:'ymcc-uniform'};window.__scaleSet=(layout,scale,all=false,preset='standard',crosshair='none',fpsSource='hwinfo-presented',sample,appearance={})=>{window.__crosshairOn=crosshair!=='none';prefs=normalizeMonitorOutput({ymcc:{layout,scale,crosshair,fields:hudDataPresetFields(preset),...appearance}});if(all)for(const m of HUD_METRICS)prefs.ymcc.fields[m.id]=true;const at=Date.now();data={...data,values:{...data.values,...sample},fpsSource,fpsObservedAt:at,fpsTarget:'explicit-scaling-fixture-target',freshUntil:Object.fromEntries(['hardware','fps','fps1','cores','batteryStatus','batteryPower','batteryTime','fpsLimit','fan','fileSystem','gpu','frametime'].map(f=>[f,at+5000]))};window.__emit({type:'desktop-hud',protocol:1,hudId:1,nonce:'scaling-native-fixture-20261011',seq:(window.__nativeFrameSeq=++seq),expiresAt:Date.now()+6000,show:true,preferences:prefs,data});};window.__samples=()=>{for(let i=0;i<20;i++)window.__emit({type:'desktop-hud',protocol:1,hudId:1,nonce:'scaling-native-fixture-20261011',seq:(window.__nativeFrameSeq=++seq),expiresAt:Date.now()+6000,show:true,preferences:prefs,data:{...data,coreUsage:data.coreUsage.map(v=>v==null?null:(v+i)%101)}});};window.__normalizedScale=scale=>normalizeMonitorOutput({ymcc:{scale}}).ymcc.scale;`},outfile:path.join(out??root,'scaling-bundle.js'),bundle:true,write:false,metafile:verifyBundle,platform:'browser',format:'iife',nodePaths:[path.join(root,'node_modules')],plugins:[{name:'display-only-ipc-fixture',setup(b){b.onResolve({filter:/(^|\/)ipc(\.ts)?$/},()=>({path:'ipc-fixture',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`export const isNativeRuntime=true;export function on(command,fn){if(command==='desktopHud.viewport'){window.__viewport=fn;return ()=>{window.__viewport=()=>{}}}if(command==='desktopHud.interaction'){window.__interaction=fn;return ()=>{}}if(['desktopHud.radialHold','desktopHud.radialTransition'].includes(command))return ()=>{};if(command!=='desktopHud.frame')throw Error('unexpected event '+command);window.__emit=fn;return ()=>{window.__emit=()=>{}}}export async function invoke(command,args){return window.__nativeInvoke(command,args)}`,loader:'ts'}));}},baselinePlugin,monitorHudVuePlugin(root)]});
const css=bundle.outputFiles.filter(f=>f.path.endsWith('.css')).map(f=>f.text).join('\n')||fs.readFileSync('src/styles/monitorHudOutput.css','utf8');const html=`<!doctype html><meta charset="utf-8"><title>TEST ONLY — native resize/scale loop fixture</title><style>${css}</style><div id="hud"></div><script>${bundle.outputFiles.find(f=>!f.path.endsWith('.css')).text.replaceAll('</script','<\\/script')}</script>`;
if(verifyBundle){
 const linked=new Set(Object.values(bundle.metafile.outputs).flatMap(output=>
  Object.entries(output.inputs).filter(([,meta])=>meta.bytesInOutput>0).map(([key])=>key)));
 for(const key of ['src/monitorHudOutputEntry.ts','src/bridge/monitorHudRenderer.ts','src/styles/monitorHudOutput.css','fixture:ipc-fixture']){
  assert(linked.has(key),'Missing bundled HUD dependency: '+key);
 }
 assert(!linked.has('src/bridge/ipc.ts'),'Production IPC in synthetic scaling fixture');
 assert(bundle.outputFiles.length===2&&css.trim()&&html.includes('window.__scaleSet'));
 console.log(JSON.stringify({mode:'bundle-only',htmlBytes:Buffer.byteLength(html),linked:linked.size,layoutTested:false}));
 return;
}
if(requested)writeBootFixtureFile(out,'native-scaling.html',html);
const installedRoot='C:/SOFT/YeMan/YeManCC';const staged=installedStage?JSON.parse(fs.readFileSync(path.join(installedStage,'HOTFIX-STAGE-AND-TEST.json'),'utf8')).files.filter(f=>f.targetRoot===installedRoot):[];
const server=createServer((req,res)=>{const p=new URL(req.url,'http://127.0.0.1').pathname;
 if(installedStage){if(p==='/fixture-controller.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles.find(f=>!f.path.endsWith('.css')).text);return;}
 if(p.startsWith('/assets/')){const relative=p.slice(1),f=staged.find(f=>f.relative===relative);assert(/^assets\/[A-Za-z0-9_.-]+$/.test(relative));res.setHeader('Content-Type',p.endsWith('.css')?'text/css':'text/javascript');res.end(fs.readFileSync(f?f.candidate:path.join(installedRoot,relative)));return;}
 res.setHeader('Content-Type','text/html;charset=utf-8');res.end(fs.readFileSync(installedRoot+'/hud-output.html','utf8').replace('</body>','<script src="/fixture-controller.js"></script></body>'));return;}
 res.setHeader('Content-Type','text/html;charset=utf-8');res.end(html)});await new Promise(r=>server.listen(0,'127.0.0.1',r));let session,browser;const cases=[],metrics=[],errors=[];
const wait=ms=>new Promise(r=>setTimeout(r,ms));
try{
 session=await launchBootBrowser(()=>requireDriver(driver).chromium,{executablePath});
 browser=session.browser;
 for(const area of [{width:1280,height:720},{width:1920,height:1080}]){
  const page=await browser.newPage({viewport:area});page.on('pageerror',e=>errors.push(e.message));let activeArea={...area},calls=[],lastLayout=null,resizeQueue=Promise.resolve(),delayNext=false,releaseDelay=null,inflight=0,maximumInflight=0;
  // Virtual wall-clock jump supplies two genuine synthetic observations 3s
  // apart. Production FPS entrance remains active; no real 3s sleep needed.
  await page.addInitScript(()=>{const nativeNow=Date.now;let offset=0;Date.now=()=>nativeNow()+offset;window.__scaleJump=ms=>offset+=ms;});
  await page.exposeFunction('__nativeInvoke',async(command,args)=>{calls.push({command,args});if(command==='desktopHud.ready')return {id:1,...area};if(command==='desktopHud.close')throw Error('unexpected HUD close');if(command!=='desktopHud.layout')throw Error('unexpected IPC '+command);++inflight;maximumInflight=Math.max(maximumInflight,inflight);try{if(delayNext){delayNext=false;await new Promise(r=>releaseDelay=r);}const current=await page.evaluate(()=>window.__nativeFrameSeq);if(args.seq!==current)return true;lastLayout=args;const full=await page.evaluate(()=>window.__crosshairOn);resizeQueue=resizeQueue.then(()=>page.setViewportSize(full?activeArea:{width:args.width,height:args.height}));await resizeQueue;return true;}finally{--inflight;}});
  if(installedStage)await page.addInitScript(()=>{const listeners=[];window.__emit=data=>listeners.forEach(fn=>fn({data:{event:'desktopHud.frame',data}}));const bridge={addEventListener(type,fn){listeners.push(fn);},postMessage(message){Promise.resolve(window.__nativeInvoke(message.cmd,message.args)).then(result=>listeners.forEach(fn=>fn({data:{id:message.id,result}}))).catch(error=>listeners.forEach(fn=>fn({data:{id:message.id,error:String(error)}})));}};window.chrome=window.chrome||{};window.chrome.webview=bridge;});
  await page.goto('http://127.0.0.1:'+server.address().port+'/?hudId=1&nonce=scaling-native-fixture-20261011');await page.waitForFunction(()=>window.__scaleSet && document.querySelector('#hud').style.width);
  await page.evaluate(()=>window.__scaleSet('corner',1));await wait(40);await resizeQueue;await page.evaluate(()=>{window.__scaleJump(3001);window.__scaleSet('corner',1);});await wait(80);await resizeQueue;assert.equal(await page.locator('[data-hud-metric=fps]').count(),1);
  assert.equal(await page.evaluate(()=>window.__normalizedScale(2)),2);assert.equal(await page.evaluate(()=>window.__normalizedScale(3)),2);assert.equal(await page.evaluate(()=>window.__normalizedScale(-1)),.2);
  // SD 2026-12-17: even a single oversized intermediate receipt closes the native carrier.
  for(const [layout,scale,preset,all] of [['capsule',.5,'minimal',false],['singleRow',.7,'simple',false],['singleRow',2,'simple',true],['capsule',.5,'minimal',false]]){
    const start=calls.length;
    await page.evaluate(([kind,zoom,level,showAll])=>window.__scaleSet(kind,zoom,showAll,level,'none','hwinfo-presented',{},{
      gap:8,textScale:1.2,hideUnavailable:true,underlay:'ac8-pink',showCpuName:false,showGpuName:false
    }),[layout,scale,preset,all]);
    await wait(150);await resizeQueue;
    const sent=calls.slice(start).filter(c=>c.command==='desktopHud.layout');
    assert(sent.length&&sent.every(({args})=>args.width>0&&args.width<=area.width&&args.height>0&&args.height<=area.height),JSON.stringify(sent));
    const rect=await page.locator('[data-monitor-hud]').boundingBox();
    assert(rect&&rect.width<=lastLayout.width+.1&&rect.height<=lastLayout.height+.1);
    cases.push(area.width+' SD switch '+layout+' '+scale+' all receipts fit');
  }
  // Replay a live rotation, including the SD report's 1280x672 work area.
  // Simulate the 416x193 receipt for a 50% board. Playwright's boundingBox
  // reads browser geometry independently of the DOM API patched here.
  await page.evaluate(()=>{
    const rect=Element.prototype.getBoundingClientRect;
    const scale=Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype,'scale');
    Object.defineProperty(CSSStyleDeclaration.prototype,'scale',{configurable:true,get:()=>'',set:()=>{}});
    window.__restoreHudRect=()=>{
      Element.prototype.getBoundingClientRect=rect;
      if(scale)Object.defineProperty(CSSStyleDeclaration.prototype,'scale',scale);
      else delete CSSStyleDeclaration.prototype.scale;
    };
    Element.prototype.getBoundingClientRect=function(){
      const r=rect.call(this);
      if(!this.hasAttribute('data-monitor-hud'))return r;
      const zoom=Number(getComputedStyle(this).zoom)||1;
      return new DOMRect(r.x,r.y,r.width/zoom,r.height/zoom);
    };
  });
  // Capture every actual HWND request: a transient full-width panel also pins drag.
  const short=area.width===1280?800:1080;
  for(const [portrait,inset] of [[false,false],[false,true],[true,false],[true,true],[false,false]]){
    const width=portrait?short:area.width,height=portrait?area.width:short;
    const left=portrait&&inset?36:0;
    const workArea={left,top:0,width:width-left,height:height-(inset?(area.width===1280?128:48):0)};
    await page.evaluate(v=>window.__viewport(v),{id:1,width,height,workArea});
    await wait(90);await resizeQueue;
    for(const [layout,scale,all] of [['singleRow',.7,false],['singleRow',2,true],['capsule',.5,false]]){
      const start=calls.length;
      await page.evaluate(([layout,scale,all])=>window.__scaleSet(layout,scale,all,layout==='capsule'?'minimal':'simple','none','hwinfo-presented',{},{
        dragLocked:false,dragX:0.00078125,dragY:.0625,gap:8,textScale:1.2,hideUnavailable:true,underlay:'ac8-pink',showCpuName:false,showGpuName:false
      }),[layout,scale,all]);
      await wait(150);await resizeQueue;
      const sent=calls.slice(start).filter(c=>c.command==='desktopHud.layout');
      const rect=await page.locator('[data-monitor-hud]').boundingBox();
      const geometry={width,height,workArea,layout,scale,w:lastLayout.width,h:lastLayout.height};
      console.log('DRAG '+JSON.stringify(geometry));
      const contained=await page.locator('[data-monitor-hud]').evaluate(el=>{
        const panel=el.parentElement.getBoundingClientRect();
        return [...el.querySelectorAll('.hud-group')].every(g=>{
          const r=g.getBoundingClientRect();
          return r.left>=panel.left-1&&r.top>=panel.top-1&&r.right<=panel.right+1&&r.bottom<=panel.bottom+1;
        });
      });
      assert(contained&&lastLayout.height>=16,JSON.stringify(geometry));
      assert(rect&&Math.abs(rect.width-lastLayout.width)<=1&&Math.abs(rect.height-lastLayout.height)<=1,JSON.stringify(geometry));
      for(const args of [lastLayout,...sent.map(c=>c.args)]){
        assert(args.width<=Math.ceil(workArea.width*7/8)&&args.height<=Math.ceil(workArea.height*7/8),JSON.stringify({geometry,args}));
      }
      cases.push(width+'x'+height+' drag travel '+layout+' '+scale);
    }
  }
  await page.evaluate(v=>window.__viewport({...v,id:1}),area);await wait(100);await resizeQueue;
  for(const [width,height] of [[area.width,short],[short,area.width],[720,1280],[area.width,area.height]]){
    activeArea={width,height};
    const workArea={left:width<height?32:0,top:12,width:width-(width<height?32:0),height:height-72};
    await page.evaluate(v=>window.__viewport(v),{id:1,width,height,workArea,fitRetry:width===720});
    for(const layout of ['singleRow','capsule','verticalLedger','evaWide','evaTall','cyberWide','cyberTall','rtssClassic']){
      await page.evaluate(k=>window.__scaleSet(k,k==='capsule'?.5:.7,false,k==='capsule'?'minimal':'simple','dot','hwinfo-presented',{},{
        dragLocked:false,dragX:0,dragY:0,hideUnavailable:true,underlay:'ac8-pink'
      }),layout);
      await wait(150);await resizeQueue;
      if(layout==='rtssClassic'){
        const classic=page.locator('[data-hud-layout=rtssClassic]');
        assert.equal(await classic.count(),1);
        assert.equal(await classic.locator('[data-hud-metric=cpuCores] rect').count(),16);
        assert((await classic.textContent()).includes('WI-FI'));
        assert((await classic.textContent()).includes('40.2M'));
      }
      for(const [dragX,dragY] of [[1,1],[0,1],[1,0],[0,0]]){
        await page.evaluate(p=>window.__interaction({id:1,nonce:'scaling-native-fixture-20261011',seq:window.__nativeFrameSeq,dragging:true,placement:p}),{dragX,dragY,dragLocked:false,dragRevision:1});
        const r=await page.locator('[data-monitor-hud]').boundingBox();
        const x=workArea.left+dragX*(workArea.width-lastLayout.width);
        const y=workArea.top+dragY*(workArea.height-lastLayout.height);
        assert(r&&Math.abs(r.width-lastLayout.width)<=1&&Math.abs(r.height-lastLayout.height)<=1&&Math.abs(r.x-x)<=1&&Math.abs(r.y-y)<=1,JSON.stringify({workArea,layout,r,x,y,lastLayout}));
        cases.push(width+'x'+height+' corner '+dragX+','+dragY+' '+layout);
      }
    }
  }
  activeArea={...area};
  await page.evaluate(v=>window.__viewport({...v,id:1}),area);await wait(100);await resizeQueue;
  await page.evaluate(()=>window.__restoreHudRect());
  const retryStart=calls.length;
  await page.evaluate(v=>{window.__viewport({...v,id:1,fitRetry:true,workArea:{left:0,top:0,width:640,height:360}});window.__scaleSet('singleRow',2,true);},area);
  await wait(200);await resizeQueue;
  const retried=calls.slice(retryStart).filter(c=>c.command==='desktopHud.layout');
  assert(retried.length&&retried.every(c=>c.args.width<=632&&c.args.height<=352),JSON.stringify(retried));
  await page.evaluate(v=>window.__viewport({...v,id:1}),area);await wait(100);await resizeQueue;
  cases.push(area.width+' SD viewport retry and restore');
  for(const layout of ['corner','capsule','bar']){
   let baseline=null;
   for(const scale of [1,1.1,1.4,2,1,2]){
    await page.evaluate(v=>window.__scaleSet(...v),[layout,scale]);await wait(130);await resizeQueue;await wait(50);
    const shape=await page.locator('[data-monitor-hud]').evaluate(el=>{const r=el.getBoundingClientRect(),style=getComputedStyle(el);return {width:r.width,height:r.height,zoom:Number(style.zoom),font:style.fontSize,viewport:{width:innerWidth,height:innerHeight},capacity:document.querySelector('#hud').clientWidth,tiles:el.querySelectorAll('.hud-core-track').length,parts:[...el.querySelectorAll('.hud-group,.hud-values,.hud-number,.hud-fps strong,.hud-core-bars,.hud-gpu-track')].map(n=>{const b=n.getBoundingClientRect();return {class:n.className,x:b.left-r.left,y:b.top-r.top,right:b.right-r.left,bottom:b.bottom-r.top,width:b.width,height:b.height}})}});
    if(Math.abs(shape.viewport.width-Math.ceil(shape.width))>1)console.error(JSON.stringify({layout,scale,shape,last:calls.slice(-8)},null,2));assert.equal(shape.zoom,scale);assert.equal(shape.font,'13px');assert.equal(shape.tiles,16);assert.equal(shape.capacity,area.width);assert(Math.abs(shape.viewport.width-Math.ceil(shape.width))<=1);assert(Math.abs(shape.viewport.height-Math.ceil(shape.height))<=1);assert(shape.width<=area.width+.5);assert(shape.height<=area.height+.5);
    for(const part of shape.parts){assert(part.x>=-.5&&part.y>=-.5&&part.right<=shape.width+.5&&part.bottom<=shape.height+.5,JSON.stringify({layout,scale,part,shape}));}
    if(scale===1)baseline=shape;
    // Chromium text/CSS zoom rounding: before-source capsule at 140% differs
    // by 1.53125px from algebraic width; use the same <2px bound as parts.
    if(layout!=='bar'&&scale>1){assert(Math.abs(shape.width-baseline.width*scale)<2,JSON.stringify({layout,scale,width:shape.width,baselineWidth:baseline.width,expectedWidth:baseline.width*scale,parts:shape.parts.length,baselineParts:baseline.parts.length}));assert(Math.abs(shape.height-baseline.height*scale)<2);for(let i=0;i<shape.parts.length;i++){for(const prop of ['x','y','width','height'])assert(Math.abs(shape.parts[i][prop]-baseline.parts[i][prop]*scale)<2,JSON.stringify({layout,scale,prop,part:shape.parts[i],base:baseline.parts[i]}));}}
    assert(lastLayout&&Math.abs(lastLayout.width-Math.ceil(shape.width))<=1);metrics.push({area,layout,scale,width:shape.width,height:shape.height});
   }
   cases.push(`${area.width}x${area.height} ${layout}: 100/110/140/200/100/200%, stable self-sized HWND, complete metrics/16 tiles; whole-board scale`);
  }
  // Deliberately start the next larger render in the tiny viewport from the bug.
  await page.evaluate(()=>window.__scaleSet('corner',1));await wait(100);await resizeQueue;await page.setViewportSize({width:70,height:600});await page.evaluate(()=>window.__scaleSet('corner',2));await wait(180);await resizeQueue;
  const expectedCornerWidth=Math.ceil(metrics.find(m=>m.area.width===area.width&&m.layout==='corner'&&m.scale===2).width);
  assert.equal((await page.viewportSize()).width,expectedCornerWidth);assert(Math.abs(await page.locator('[data-monitor-hud]').evaluate(e=>e.getBoundingClientRect().width)-expectedCornerWidth)<=1);cases.push(`${area.width}: previous 70px viewport cannot clip next 200% focus; content-sized width restores to ${expectedCornerWidth}px`);
  const before=calls.filter(c=>c.command==='desktopHud.layout').length;await page.evaluate(()=>window.__samples());await wait(220);assert.equal(calls.filter(c=>c.command==='desktopHud.layout').length,before);cases.push(`${area.width}: 20 data-only frames do not retrigger geometry/resize`);
  assert.equal(await page.locator('[data-monitor-hud]').count(),1);
  delayNext=true;await page.evaluate(()=>window.__scaleSet('corner',1.4));for(let i=0;i<50&&!releaseDelay;i++)await wait(10);assert(releaseDelay,'first geometry must be in flight');await page.evaluate(()=>{window.__scaleSet('corner',2);window.__samples();});releaseDelay();await wait(180);await resizeQueue;
  assert.equal((await page.viewportSize()).width,expectedCornerWidth);assert.equal(lastLayout.seq,await page.evaluate(()=>window.__nativeFrameSeq));assert.equal(maximumInflight,1);assert.equal(await page.locator('[data-monitor-hud]').count(),1);cases.push(area.width+': delayed/stale native ACK resubmits latest geometry serially, one HUD root; no overlapping resize transaction');
  for(const layout of ['corner','bar','capsule','card','dashboard','glass','split','cinema','neon','circuit','prism','holo','tactical']){for(const scale of [1,1.4,2]){
   await page.evaluate(v=>window.__scaleSet(...v),[layout,scale,false,'minimal']);await wait(150);await resizeQueue;await wait(50);
   const s=await page.locator('[data-monitor-hud]').evaluate(el=>{const r=el.getBoundingClientRect();return{width:r.width,height:r.height,zoom:Number(getComputedStyle(el).zoom),fields:[...el.querySelectorAll('[data-hud-metric]')].map(n=>n.dataset.hudMetric),widthStyle:el.style.width}});
   assert.equal(s.zoom,scale);assert.deepEqual(s.fields,['fps','cpuPower','cpuTemp']);assert(Math.abs((await page.viewportSize()).width-Math.ceil(s.width))<=1);assert(Math.abs((await page.viewportSize()).height-Math.ceil(s.height))<=1);assert(s.width<=area.width&&s.height<=area.height);if(layout==='bar')assert.equal(s.widthStyle,'max-content');assert.equal(await page.locator('[data-monitor-hud]').count(),1);metrics.push({area,layout,scale,preset:'minimal',width:s.width,height:s.height});
  }cases.push(area.width+' '+layout+': minimal title/value grid completes native-layout lane at 100/140/200%, including intrinsic bar geometry');}
  if(requested)writeBootFixtureFile(out,'minimal-200-'+area.width+'.png',await page.screenshot());
  if(!installedStage){
    for(const kind of ['dot','cross','gap','ring','ring-dot']){
      await page.evaluate(v=>window.__scaleSet('corner',2,false,'minimal',v),kind);await wait(100);await resizeQueue;
      const center=await page.locator('[data-monitor-crosshair]').evaluate(el=>{const r=el.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]});assert.deepEqual(center,[area.width/2,area.height/2]);assert.deepEqual(page.viewportSize(),area);
    }
    // Native display change, same data sequence and same panel dimensions: must resubmit layout.
    activeArea={width:area.width+1,height:area.height+1};const changes=calls.length;
    await page.evaluate(v=>window.__viewport({id:1,...v,workArea:{left:40,top:20,width:v.width-40,height:v.height-60}}),activeArea);await wait(130);await resizeQueue;
    assert(calls.length>changes);assert.deepEqual(page.viewportSize(),activeArea);let center=await page.locator('[data-monitor-crosshair]').evaluate(el=>{const r=el.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]});assert.deepEqual(center,[activeArea.width/2,activeArea.height/2]);
    await page.evaluate(()=>window.__viewport({id:99,width:500,height:300}));await wait(30);assert.equal(await page.locator('[data-monitor-scene]').evaluate(el=>el.clientWidth),activeArea.width);
    await page.evaluate(()=>window.__scaleSet('corner',1,false,'minimal','none'));await wait(120);await resizeQueue;assert.equal(await page.locator('[data-monitor-crosshair]').count(),0);assert.equal(await page.locator('[data-monitor-scene]').count(),0);assert.equal(await page.locator('#hud').evaluate(el=>el.clientWidth),activeArea.width-40);assert(page.viewportSize().width<activeArea.width);
    for(const [source,value,label] of [
      ['hwinfo-presented',118,'FPS'], ['hwinfo-lossless-displayed',118,'LS FPS'],
      ['hwinfo-lossless-presented',163,'LS FPS'], ['hwinfo-lossless-presented',null,'FPS'],
      ['hwinfo-lossless-presented',163,'LS FPS'], ['hwinfo-displayed',163,'FPS']
    ]){
      await page.evaluate(args=>window.__scaleSet(...args),['rtssClassic',1,false,'standard','none',source,{fps:value}]);
      await wait(100);await resizeQueue;
      const texts=page.locator('[data-hud-layout=rtssClassic] [data-hud-metric=fps] > text');
      assert.deepEqual(await texts.allTextContents(),[label,value===null?'—':String(value)]);
      assert(await texts.evaluateAll(([a,b])=>a.getBoundingClientRect().right<b.getBoundingClientRect().left));
      cases.push(area.width+' classic '+source+' '+label+' '+value);
    }
    for(const [crosshair,source,scale,value,low] of [
      ['cross','hwinfo-presented',2,118,86], ['ring','hwinfo-lossless-displayed',1.4,187,109],
      ['none','hwinfo-lossless-presented',1,163,101], ['none','hwinfo-displayed',2,97,66]
    ]){
      await page.evaluate(args=>window.__scaleSet(...args),['corner',scale,false,'standard',crosshair,source,{fps:value,fps1:low}]);
      await wait(100);await resizeQueue;
      const fps=page.locator('[data-hud-metric="fps"]');
      assert.equal(await fps.locator('strong').textContent(),String(value));
      assert.equal(await fps.locator('.hud-fps-label').textContent(),source.includes('lossless')?'LS FPS':'FPS');
      assert.equal((await page.locator('[data-hud-metric="fps1"]').textContent()).replace(/\s/g,''),'1%LOW'+low);
      cases.push(area.width+' '+source+' '+crosshair+' '+scale+': FPS '+value+', 1% Low '+low);
    }
    cases.push(area.width+': actual output entry: five crosshairs, full physical viewport, taskbar inset, same-sequence display resize, foreign event rejected, off restores compact window');
  }
  await page.close();
 }
 assert.deepEqual(errors,[]);const report={passed:cases.length,cases,metrics,pageErrors:errors,installedCandidate:installedStage||null,syntheticData:true,actualGame:false,actualNativeWindow:false,scope:'Actual dedicated production HUD entry / shared renderer / CSS, with explicit memory-only IPC and browser viewport emulating native HWND self-sizing. Not Steam/game/native acceptance.'};if(requested)writeBootFixtureFile(out,'SCALING-SELFTEST.json',JSON.stringify(report,null,2));console.log(JSON.stringify({passed:cases.length,measurements:metrics.length,pageErrors:errors},null,2));
}catch(e){
 writeBootFixtureFile(out,'FAILURE.json',JSON.stringify({error:String(e.stack||e),cases,metrics,errors},null,2));
 const active=browser?.contexts().flatMap(c=>c.pages()).find(p=>!p.isClosed());
 if(active)await active.screenshot({fullPage:true}).then(bytes=>writeBootFixtureFile(out,'failure.png',bytes)).catch(()=>{});
 throw e;
}finally{try{await session?.close();}finally{await new Promise(r=>server.close(r));}}
}
