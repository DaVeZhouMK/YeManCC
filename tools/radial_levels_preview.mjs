import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
const root=path.resolve(import.meta.dirname,'..');
if(!process.argv[2])throw Error('Pass an output directory for the offline preview and optional browser receipt.');
const out=path.resolve(process.argv[2]);fs.mkdirSync(out,{recursive:true});
const require=createRequire(import.meta.url),{build}=require('esbuild'),{parse,compileScript,compileStyle}=require('vue/compiler-sfc');
const styles=[];let id=0;
const bundle=await build({
 stdin:{contents:`import {createApp} from 'vue';import Page from './tools/fixtures/RadialLevelsPreview.vue';createApp(Page).mount('#app');`,resolveDir:root,loader:'ts'},
 absWorkingDir:root,bundle:true,minify:true,write:false,platform:'browser',format:'iife',loader:{'.svg':'dataurl','.png':'dataurl'},
 alias:{'@':path.join(root,'src'),vue:require.resolve('vue/dist/vue.runtime.esm-bundler.js')},
 define:{'process.env.NODE_ENV':'"production"',__VUE_OPTIONS_API__:'true',__VUE_PROD_DEVTOOLS__:'false',__VUE_PROD_HYDRATION_MISMATCH_DETAILS__:'false'},
 plugins:[{name:'actual-radial-levels-preview',setup(b){b.onLoad({filter:/\.vue$/},a=>{
   const {descriptor,errors}=parse(fs.readFileSync(a.path,'utf8'),{filename:a.path});if(errors.length)throw Error(errors.join());
   const scope='data-v-levels-'+(++id),script=compileScript(descriptor,{id:scope,inlineTemplate:true});
   for(const style of descriptor.styles){const compiled=compileStyle({source:style.content,filename:a.path,id:scope,scoped:style.scoped});if(compiled.errors.length)throw Error(compiled.errors.join());styles.push(compiled.code);}
   return {contents:script.content.replace('export default','const component=')+`\ncomponent.__scopeId=${JSON.stringify(scope)};export default component;`,loader:'ts',resolveDir:path.dirname(a.path)};
 });}}],
});
const preview=path.join(out,'YMCC-转盘交互预览.html');
fs.writeFileSync(preview,`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>YMCC 转盘 · 音量与亮度</title><style>${styles.join('\n')}</style><div id="app"></div><script>${bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')}</script></html>`);
console.log(preview);
if(!process.argv.includes('--verify'))process.exit(0);
const modules=process.env.YMCC_UI_BROWSER_MODULE_DIR;
const {chromium}=(modules?createRequire(path.join(modules,'ymcc-radial-preview.cjs')):require)('playwright');
const browser=await chromium.launch({headless:true,executablePath:process.env.YMCC_UI_BROWSER_EXE||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
const checks=[];
try{
 const context=await browser.newContext({viewport:{width:980,height:810},hasTouch:true});
 const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(()=>{window.__pad=null;Object.defineProperty(navigator,'getGamepads',{value:()=>[window.__pad]});});
 await page.goto(pathToFileURL(preview).href);await page.locator('.wheel-card [data-radial-wheel]').waitFor();
 const editor=page.locator('.editor-card'),wheel=page.locator('.wheel-card'),geometry=wheel.locator('.wheel-geometry');
 const draft=(pane)=>pane.locator('[data-radial-draft]').getAttribute('data-radial-draft-value');
 const commits=()=>page.locator('[data-preview-commits]').textContent();
 async function mousePoint(svg,x,y){return svg.evaluate((el,[x,y])=>{const p=new DOMPoint(x,y).matrixTransform(el.getScreenCTM());return {x:p.x,y:p.y};},[x,y]);}
 async function tap(svg,x,y){const p=await mousePoint(svg,x,y);await page.touchscreen.tap(p.x,p.y);}
 assert.equal(await draft(editor),'64');await editor.getByRole('button',{name:'屏幕亮度',exact:true}).click();assert.equal(await draft(editor),'42');
 await editor.getByRole('button',{name:'预览加 1%'}).click();assert.equal(await draft(editor),'43');assert.equal(await commits(),'0');
 await tap(editor.locator('svg'),248,46);assert.equal(await draft(editor),'50');
 checks.push('editor lists both choices; selecting, tapping and stepping change preview only');
 await wheel.locator('[data-radial-footer="0"]').click();
 await tap(geometry,393,248);assert.equal(await wheel.getByRole('slider').getAttribute('aria-label'),'系统音量');assert.equal(await draft(wheel),'64');
 await tap(geometry,248,166);assert.equal(await draft(wheel),'64');
 const volumeEnd=await mousePoint(geometry,300,136),top=await mousePoint(geometry,248,46);
 const cdp=await context.newCDPSession(page);
 for(const [type,point] of [['touchStart',top],['touchMove',volumeEnd],['touchEnd',null]])await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:point?[{...point,id:1}]:[]});
 assert.equal(await draft(wheel),'100');assert.equal(await commits(),'0');
 const old=await draft(wheel);
 await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...top,id:1}]});
 assert.equal(await draft(wheel),'50');await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});assert.equal(await draft(wheel),old);
 await wheel.locator('[data-radial-footer="1"]').click();assert.equal(await commits(),'1');
 checks.push('touch opens dial, gap ignores tap, drag clamps to 100, cancel restores draft, Apply commits once');
 async function pad(...pressed){await page.evaluate(indices=>{window.__pad={mapping:'standard',axes:[0,0,0,0],buttons:Array.from({length:17},(_,index)=>({pressed:indices.includes(index)}))};},pressed);await page.waitForTimeout(55);}
 await pad(1);await pad();assert.equal(await wheel.locator('[data-radial-level-arc]').count(),0);
 await pad(14);await pad();assert.equal(await wheel.getByRole('slider').getAttribute('aria-label'),'屏幕亮度');assert.equal(await draft(wheel),'42');
 await pad(15);await pad();await pad(7);await pad();assert.equal(await draft(wheel),'44');assert.equal(await commits(),'1');
 await pad(1);await pad();await pad(14);await pad();assert.equal(await draft(wheel),'42');
 await pad(14);await pad();await pad(0);await pad();assert.equal(await draft(wheel),'41');assert.equal(await commits(),'2');
 checks.push('gamepad-shaped input opens brightness, right/RT adjust, B cancels, A applies');
 await editor.getByRole('button',{name:'系统音量',exact:true}).click();
 await page.evaluate(()=>{window.__pad=null;});await page.waitForTimeout(65);
 await page.screenshot({path:path.join(out,'YMCC-转盘预览.png')});
 assert.deepEqual(errors,[]);
 fs.writeFileSync(path.join(out,'browser-verification.json'),JSON.stringify({checks,pageErrors:errors,systemWrites:0},null,2));
 console.log(checks.join('\n'));
}finally{await browser.close();}
