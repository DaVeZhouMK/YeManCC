import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';

const root = path.resolve(import.meta.dirname, '..');
const out = path.resolve(process.argv[2]);
const req = createRequire(path.join(root, 'package.json'));
const { build } = req('esbuild');
const { parse, compileScript, compileStyle } = req('vue/compiler-sfc');
const runtime = process.env.YMCC_UI_BROWSER_MODULE_DIR || 'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const { chromium } = createRequire(path.join(runtime, 'package.json'))('playwright');
const paths = ['src/components/Slider.vue', 'src/gamepad/sliderRepeat.ts', 'src/bridge/keyFeedback.ts', 'src/bridge/powerLifecycleState.ts', 'src/bridge/ipc.ts'];
const slider = process.env.YMCC_SLIDER_BASELINE || path.join(root, paths[0]);
const sources = {};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const css = [];
const fixture = await build({ bundle: true, write: false, platform: 'browser', format: 'iife',
  loader: { '.svg': 'dataurl', '.png': 'dataurl' },
  alias: { '@': path.join(root, 'src') }, define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.DEV': 'false' },
  stdin: { resolveDir: root, loader: 'ts', contents: `
    import { createApp, h, ref } from 'vue';
    import Slider from '@/components/Slider.vue';
    import { bindKeyFeedbackDocument, captureKeyFeedbackPower } from '@/bridge/keyFeedback';
    import { onSharedPowerLifecycle } from '@/bridge/powerLifecycleState';
    const value = ref(40);
    bindKeyFeedbackDocument('slider-test',{sound:true,volume:100,vibration:false,intensity:1},'1');
    onSharedPowerLifecycle(()=>{});
    window.scope = captureKeyFeedbackPower;
    window.commits = [];
    createApp({setup:()=>()=>h(Slider, {modelValue:value.value, label:'Volume', 'onUpdate:modelValue':x=>value.value=x,
      onCommit:x=>window.commits.push(x)})}).mount('#app');
  ` },
  plugins:[{name:'slider',setup(b){
    b.onLoad({filter:/\.(?:vue|ts)$/},args=>{
      const rel = path.relative(root,args.path).replaceAll('\\','/');
      const source = rel === paths[0] ? slider : args.path;
      const bytes = fs.readFileSync(source);
      const text = bytes.toString('utf8');
      if(!rel.startsWith('../')) sources[rel]={path:source,sha256:hash(bytes)};
      if(!rel.endsWith('.vue')) return {contents:text,loader:'ts',resolveDir:path.dirname(args.path)};
      const {descriptor,errors} = parse(text,{filename:args.path});
      assert.deepEqual(errors,[]);
      const id = 'data-v-'+hash(args.path).slice(0,8);
      const script = compileScript(descriptor,{id,inlineTemplate:true});
      for(const style of descriptor.styles){const result=compileStyle({source:style.content,filename:args.path,id,scoped:style.scoped});assert.deepEqual(result.errors,[]);css.push(result.code);}
      return {contents:script.content.replace('export default','const component =')+'\ncomponent.__scopeId='+JSON.stringify(id)+';export default component;',loader:'ts',resolveDir:path.dirname(args.path)};
    });
  }}],
});
for(const item of paths) assert(sources[item],item);
const js=fixture.outputFiles[0].text;
const html='<!doctype html><meta charset=utf-8><style>#app{margin:30px;width:400px}'+css.join('\n')+'</style><main id="app"></main><script src="/fixture.js"></script>';
const server=createServer((request,response)=>{
  response.setHeader('Content-Type',request.url==='/fixture.js'?'application/javascript; charset=utf-8':'text/html; charset=utf-8');
  response.end(request.url==='/fixture.js'?js:html);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,executablePath:process.env.YMCC_UI_BROWSER_EXE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
const result={sources,bundleSha256:hash(js),cases:[],scope:'real Slider.vue, browser-generated pointer/key events and production renderer power bridge; simulated Native power notifications and IPC sink'};
fs.mkdirSync(out,{recursive:true});

async function scenario(name, exercise, expectedCues, expectCommit=true) {
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  try {
    await page.addInitScript(()=>{
      const ready={generation:1,suspendSerial:0,publicationRevision:1,observedNotificationSequence:0,phase:'ready',
        known:true,inputReady:true,hardwareWritesAllowed:true,notificationPending:false};
      const view=new EventTarget();
      window.feedback=[];
      window.publish=state=>{window.power={...window.power,...state};view.dispatchEvent(new MessageEvent('message',{data:{event:'power.lifecycleChanged',data:window.power}}));};
      window.powerHint=(event,data)=>view.dispatchEvent(new MessageEvent('message',{data:{event,data}}));
      window.power=ready;
      window.chrome.webview=view;
      view.postMessage=message=>{
        if(message.cmd==='power.lifecycle') queueMicrotask(()=>view.dispatchEvent(new MessageEvent('message',{data:{id:message.id,result:window.power}})));
        if(message.event==='keyFeedback.sound') window.feedback.push(message.data);
      };
    });
    await page.goto('http://127.0.0.1:'+server.address().port);
    await page.waitForFunction(()=>window.scope?.()?.[0]===1, undefined, {timeout:4000});
    const input=page.getByRole('slider');
    const rect=await input.boundingBox();
    const x=f=>rect.x+9+(rect.width-18)*f, y=rect.y+rect.height/2;
    const begin=async()=>{await page.mouse.move(x(.4),y);await page.mouse.down();await page.mouse.move(x(.76),y);await page.waitForFunction(()=>Number(document.querySelector('input').value)>60);};
    const cross=async(mode='generation')=>{
      await page.evaluate(()=>window.publish({phase:'suspending',generation:1,suspendSerial:1,observedNotificationSequence:1,
        publicationRevision:2,hardwareWritesAllowed:false,inputReady:false,notificationPending:true}));
      await page.waitForFunction(()=>window.scope()===null, undefined, {timeout:4000});
      const generation=mode==='generation'?2:1;
      await page.evaluate(generation=>window.publish({phase:'ready',generation,suspendSerial:1,observedNotificationSequence:2,
        publicationRevision:3,hardwareWritesAllowed:true,inputReady:true,notificationPending:false}),generation);
      await page.waitForFunction(generation=>{
        const scope=window.scope();
        return scope?.[0]===generation && scope[1]===1 && scope[2]===2 && scope[5]==='1';
      },generation,{timeout:4000});
    };
    await exercise({page,input,begin,cross,x,y});
    const observed=await page.evaluate(()=>({feedback:window.feedback,commits:window.commits,scope:window.scope()}));
    const cues=observed.feedback.map(a=>a.cue);
    const currentFeedback=observed.feedback.every(a=>a.document==='slider-test' &&
      a.windowEpoch===observed.scope?.[5] && JSON.stringify(a.power)===JSON.stringify(observed.scope?.slice(0,3)));
    const expectedCommits=typeof expectCommit==='number'?expectCommit:Number(expectCommit);
    const pass=!errors.length && currentFeedback && JSON.stringify(cues)===JSON.stringify(expectedCues) &&
      observed.commits.length===expectedCommits;
    result.cases.push({name,pass,cues,expectedCues,...observed,errors});
  } catch(e) {result.cases.push({name,pass:false,diagnostic:String(e),errors});}
  finally {await page.close();}
}

try {
  await scenario('fresh pointer drag commits and sounds once',async({page,begin})=>{await begin();await page.mouse.up();},['SliderUp']);
  await scenario('pre-sleep pointer commit applied silently after wake',async({page,begin,cross,x,y})=>{await begin();await cross();await page.mouse.move(x(.84),y);await page.mouse.up();},[]);
  await scenario('canceled sleep keeps the generation but invalidates pointer feedback',async({page,begin,cross})=>{await begin();await cross('cancel');await page.mouse.up();},[]);
  await scenario('first new pointer drag after wake sounds',async({page,begin,cross})=>{await cross();await begin();await page.mouse.up();},['SliderUp']);
  await scenario('pre-sleep key-up still commits silently',async({page,input,cross})=>{await input.focus();await page.keyboard.down('ArrowRight');await cross();await page.keyboard.up('ArrowRight');},[]);
  await scenario('fresh key after wake sounds',async({page,input,cross})=>{await cross();await input.focus();await page.keyboard.press('ArrowRight');},['SliderUp']);
  await scenario('new same-generation scope fences a held key until current Ready',async({page,input})=>{
    await input.focus();await page.keyboard.down('ArrowRight');
    await page.evaluate(()=>{
      window.powerHint('power.suspending',{generation:1,readbackScope:{suspendSerial:1,notificationSequence:2}});
      window.powerHint('power.resumed',{generation:1,readbackScope:{suspendSerial:0,notificationSequence:0}});
    });
    await page.waitForFunction(()=>window.scope()===null);
    await page.keyboard.up('ArrowRight');
    assert.equal(await page.evaluate(()=>window.feedback.length),0,'the held key cannot play against the old Ready');
    await page.evaluate(()=>window.publish({suspendSerial:1,observedNotificationSequence:2,publicationRevision:2}));
    await page.waitForFunction(()=>window.scope()?.[1]===1 && window.scope()?.[2]===2);
    await page.keyboard.press('ArrowRight');
  },['SliderUp'],2);
  await scenario('scripted pointer events cannot claim feedback',async({input})=>input.evaluate(e=>{
    e.dispatchEvent(new PointerEvent('pointerdown',{pointerId:1,bubbles:true}));e.value='75';
    e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new PointerEvent('pointerup',{pointerId:1,bubbles:true}));
  }),[]);
  await scenario('unchanged drag stays silent',async({page,input,x,y})=>{
    await input.focus();await page.mouse.move(x(.4),y);await page.mouse.down();await page.mouse.up();
  },[],false);
} finally {
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
result.pass=result.cases.every(item=>item.pass);
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(result.cases.map(({name,pass,diagnostic,cues,commits})=>({name,pass,diagnostic,cues,commits})),null,2));
if(!result.pass) process.exitCode=1;
