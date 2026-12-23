// Render the product trainer JSX with a workspace snapshot of Steam React, ButtonItem,
// Field, native focus components and CSS. No Steam process or business actions.
import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
import {fixtureBrowserExecutable,resolveHwinfoInput} from './fixtures/hwinfo_fixture_output.mjs';
import {launchBootBrowser,displayOwnerDirectory,fixtureOutputDirectory,writeBootFixtureFile} from './boot_modes_fixture/harness.mjs';
const root=path.resolve(import.meta.dirname,'..');
const logicOnly=process.argv[2]==='--logic-only';
assert.equal(process.argv.length,logicOnly?3:2);
const requested=process.env.YMCC_DECKY_ARTIFACT_ROOT||null;
if(requested)fixtureOutputDirectory(requested);
const repoRequire=createRequire(path.join(root,'package.json')),{transformSync}=repoRequire('esbuild'),ts=repoRequire('typescript');
const sourceFile=path.join(root,'decky-plugin/src/index.tsx'),source=fs.readFileSync(sourceFile,'utf8'),hash=s=>createHash('sha256').update(s).digest('hex');
const routes=new Map();
function prepare(name,text){const start=text.indexOf("<PanelSectionRow>{ButtonItem ? <ButtonItem label={smallLabel('修改器')}"),end=text.indexOf('</PanelSectionRow>',start)+18;assert(start>=0&&end>start&&end<=text.length);
 const gate=text.match(/^\s*const actionDisabled\s*=\s*[^;]+;/gm)??[];
 assert(name!=='candidate'||gate.length===1,'Missing or ambiguous trainer gate');
 assert(gate.length<=1);
 const jsx=text.slice(start,end),css=text.match(/<style>\{`([\s\S]*?)`\}<\/style>/)?.[1];assert(css);const code=`window.__renderTrainer=(snapshot,disabled=false,performancePending=false,fanPending=false)=>{${gate[0]||''}const ButtonItem=__native(23477).xh,PanelSectionRow=props=>SP_REACT.createElement('div',{className:'_2PCCppe7Sha-g9jd3yZhCa'},props.children),smallLabel=label=>SP_REACT.createElement('span',{className:'ymcc-field-label'},label),apply=(...args)=>window.__actions.push(args);return ${jsx};};`;
 routes.set('/'+name+'.js',{type:'text/javascript',body:transformSync(code,{loader:'tsx',jsxFactory:'SP_REACT.createElement'}).code});routes.set('/'+name+'.css',{type:'text/css',body:css});}
const state=(available=true,pending=false,game=true)=>({game:game?{identity:'memory-only'}:null,actions:{game},trainer:{available,pending}});
prepare('candidate',source);
if(logicOnly){
 const actions=[],ButtonItem=Symbol('button'),host={__actions:actions};
 vm.runInNewContext(routes.get('/candidate.js').body,{window:host,__native:id=>{assert.equal(id,23477);return {xh:ButtonItem}},
  SP_REACT:{createElement:(type,props,child)=>({type,props,child})}});
 for(let mask=0;mask<128;mask++){
  const [game,allowed,available,pending,disabled,performancePending,fanPending]=Array.from({length:7},(_,i)=>!!(mask&(1<<i)));
  const model=state(available,pending,game);
  model.actions.game=allowed;
  const row=host.__renderTrainer(model,disabled,performancePending,fanPending);
  const button=row.child;
  assert.equal(button.type,ButtonItem);
  const enabled=game&&allowed&&available&&!pending&&!disabled&&!performancePending&&!fanPending;
  assert.equal(button.props.disabled,!enabled,'mask '+mask);
  if(enabled)button.props.onClick();
 }
 assert.deepEqual(JSON.parse(JSON.stringify(actions)),[['game.setField',{field:'trainer',value:'open'}]]);
 assert.equal(hash(fs.readFileSync(sourceFile)),hash(source));
 console.log(JSON.stringify({logicOnly,combinations:128,browser:false,native:false,actions:actions.length}));
}else{
 assert(process.env.YMCC_STEAM_UI_ROOT,'Full layout requires a workspace Steam UI snapshot via YMCC_STEAM_UI_ROOT');
 const steam=displayOwnerDirectory(process.env.YMCC_STEAM_UI_ROOT);
 const libraries=displayOwnerDirectory(path.join(steam,'libraries'));
 const beforePath=process.env.YMCC_DECKY_TRAINER_BASELINE?resolveHwinfoInput(process.env.YMCC_DECKY_TRAINER_BASELINE):null;
 const runtime=displayOwnerDirectory(process.env.YMCC_UI_BROWSER_MODULE_DIR||path.resolve(root,'../../../Testing/YMCC/Evidence/PowerPageLaunch-20261207/browser-deps'));
 const {chromium}=createRequire(path.join(runtime,'_continuous_ui.cjs'))('playwright');
 const executablePath=fixtureBrowserExecutable(process.env.YMCC_UI_BROWSER_EXE);
 await withBrowserFixtureOutput(requested,async out=>{
const paths=[path.join(steam,'sp.js'),path.join(steam,'library.js'),path.join(steam,'css/library.css'),path.join(steam,'css/sp.css')];
const cursor=fs.opendirSync(libraries,{bufferSize:16});
try{
 let item;
 while((item=cursor.readSync())!==null){
  if(!item.name.endsWith('.js'))continue;
  assert(paths.length<512,'Too many Steam UI scripts');
  assert(!['sp.js','library.js','library-factories.js','candidate.js','before.js'].includes(item.name),'Duplicate fixture route');
  paths.push(path.join(libraries,item.name));
 }
}finally{cursor.closeSync();}
let bytes=0;
for(const p of [...paths,...(beforePath?[beforePath]:[])]){
 bytes+=fs.statSync(resolveHwinfoInput(p)).size;
 assert(bytes<=256*1024*1024,'Oversize Steam UI snapshot');
}
const sourceHashes=Object.fromEntries([sourceFile,import.meta.filename,...paths,...(beforePath?[beforePath]:[])].map(p=>[p,hash(fs.readFileSync(p))]));
assert.equal(sourceHashes[sourceFile],hash(source),'Trainer source changed before replay');
const library=fs.readFileSync(path.join(steam,'library.js'),'utf8'),ast=ts.createSourceFile('library.js',library,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);let factories;
function scan(n){if(ts.isVariableDeclaration(n)&&ts.isObjectLiteralExpression(n.initializer||{})&&n.initializer.properties.some(p=>p.name?.getText(ast)==='34699'))factories=n.initializer.getText(ast);if(!factories)ts.forEachChild(n,scan);}scan(ast);assert(factories,'Installed Steam helper factory table required');
routes.set('/library-factories.js',{type:'text/javascript',body:'window.__extraSteamModules='+factories+';'});
const scripts=[];for(const p of paths.filter(p=>p.endsWith('.js')&&!p.endsWith('/library.js')&&path.basename(p)!=='library.js')){const url='/'+path.basename(p);routes.set(url,{type:'text/javascript',body:fs.readFileSync(p)});scripts.push(url);}
for(const name of ['library','sp'])routes.set('/'+name+'.css',{type:'text/css',body:fs.readFileSync(path.join(steam,'css/'+name+'.css'))});
if(beforePath)prepare('before',fs.readFileSync(beforePath,'utf8'));
const html='<!doctype html><html class="GamepadMode"><meta charset="utf-8"><body class="GamepadMode"><div id="owner"><div id="spacer" style="height:650px"></div><div id="product" class="ymcc-decky-sidebar"></div></div></body></html>';
const server=http.createServer((q,r)=>{if(q.url==='/'){r.setHeader('Content-Type','text/html');r.end(html);return;}const row=routes.get(q.url);if(!row){r.writeHead(404);r.end();return;}r.setHeader('Content-Type',row.type);r.end(row.body);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let session,page;
const errors=[],cases=[];
const report={workspaceSteamSnapshot:true,productionJsxExtracted:true,syntheticControls:false,realSteamActions:0,physicalController:false,settingsWrites:0,exeLaunches:0,sourceHashes,cases};
async function open(variant,height,width){await page.setViewportSize({width:1280,height});await page.goto('http://127.0.0.1:'+server.address().port);await page.evaluate(()=>{window.webpackChunksteamui=[];});for(const script of [...scripts,'/library-factories.js'])await page.addScriptTag({url:script});await page.addStyleTag({url:'/library.css'});await page.addStyleTag({url:'/sp.css'});await page.addStyleTag({url:'/'+variant+'.css'});
 await page.addStyleTag({content:`html,body{margin:0;background:#10151b;}#owner{position:absolute;right:32px;top:32px;width:${width}px;height:calc(100vh - 64px);overflow:auto;box-sizing:border-box;}#product{width:100%;box-sizing:border-box;} `});
 await page.evaluate(()=>{const modules={...window.__extraSteamModules};for(const c of webpackChunksteamui)Object.assign(modules,c[1]);const cache={};const req=window.__native=id=>{if(cache[id])return cache[id].exports;const m=cache[id]={exports:{}};if(!modules[id])throw Error('Native Steam module missing '+id);modules[id](m,m.exports,req);return m.exports;};req.d=(e,defs)=>{for(const k in defs)Object.defineProperty(e,k,{enumerable:true,get:defs[k]});};req.n=m=>{const g=m&&m.__esModule?()=>m.default:()=>m;req.d(g,{a:g});return g;};req.r=e=>{Object.defineProperty(e,'__esModule',{value:true});};req.o=(e,k)=>Object.hasOwn(e,k);req.g=window;req.nmd=m=>m;window.SP_REACT=req(63696);window.__actions=[];window.__root=req(98131).createRoot(document.getElementById('product'));});await page.addScriptTag({url:'/'+variant+'.js'});}
async function render(snapshot,disabled=false,performance=false,fan=false){await page.evaluate(args=>__root.render(__renderTrainer(...args)),[snapshot,disabled,performance,fan]);await page.waitForTimeout(40);}
async function measure(){return page.evaluate(()=>{const owner=document.getElementById('owner'),button=document.querySelector('button'),r=button?.getBoundingClientRect(),o=owner.getBoundingClientRect();return {clientWidth:owner.clientWidth,scrollWidth:owner.scrollWidth,scrollLeft:owner.scrollLeft,scrollTop:owner.scrollTop,documentScrollLeft:document.scrollingElement.scrollLeft,button:r?{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width}:null,owner:{left:o.left,right:o.right,top:o.top,bottom:o.bottom},focused:document.activeElement===button,disabled:button?.disabled===true||button?.getAttribute('aria-disabled')==='true'||button?.classList.contains('Disabled')===true,disabledAttribute:button?.getAttribute('aria-disabled'),buttonClass:button?.className,label:button?.textContent,actions:structuredClone(__actions)};});}
try{
 session=await launchBootBrowser(()=>chromium,{executablePath});
 page=await session.browser.newPage({serviceWorkers:'block'});
 page.on('pageerror',e=>errors.push(String(e)));
 const origin='http://127.0.0.1:'+server.address().port;
 await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 for(const height of [720,800])for(const width of [280,320,400]){
  if(beforePath){await open('before',height,width);await render(state());const before=await measure();report.originalOverflow??=[];report.originalOverflow.push({height,width,...before});}
  await open('candidate',height,width);await render(state());let s=await measure();report.initialCandidate={...s,children:await page.evaluate(()=>[...document.querySelectorAll('#product *')].map(e=>({tag:e.tagName,class:e.className,rect:e.getBoundingClientRect().toJSON(),style:((s)=>({padding:s.padding,margin:s.margin,display:s.display,width:s.width,minWidth:s.minWidth,boxSizing:s.boxSizing}))(getComputedStyle(e))})))};assert(s.scrollWidth<=s.clientWidth+1,'native trainer row must not widen QAM');assert(s.button.left>=s.owner.left&&s.button.right<=s.owner.right+1,'actual button inside sidebar');
  await page.locator('button').focus();s=await measure();assert.equal(s.scrollLeft,0);assert.equal(s.documentScrollLeft,0);assert(s.focused);assert(s.button.top>=s.owner.top-1&&s.button.bottom<=s.owner.bottom+1,'focus vertically visible');
  await page.locator('button').click();s=await measure();assert.equal(s.actions.length,1);assert.deepEqual(s.actions[0],['game.setField',{field:'trainer',value:'open'}]);assert.equal(s.scrollLeft,0);await page.keyboard.press('Enter');s=await measure();assert.equal(s.actions.length,2,'native button keyboard activation follows the same owner');assert.equal(s.scrollLeft,0);
  for(const [available,pending,game,disabled,performance,fan] of [[true,false,true,false,true,false],[true,false,true,false,false,true],[true,true,true,false],[false,false,true,false],[true,false,false,false],[true,false,true,true]]){await render(state(available,pending,game),disabled,performance,fan);const next=await measure();report.lastDisabled=next;assert(next.disabled);await page.locator('button').evaluate(e=>e.click());assert.equal((await measure()).actions.length,2,'disabled trainer never launches');assert(next.scrollWidth<=next.clientWidth+1);}
  await render(state());await page.locator('button').focus();const final=await measure();cases.push({height,width,pass:true,final});if(requested&&width===320)writeBootFixtureFile(out,'native-trainer-'+height+'.png',await page.locator('#product').screenshot());
 }
 assert.equal(errors.length,0,errors.join('\n'));for(const [p,pin]of Object.entries(sourceHashes))assert.equal(hash(fs.readFileSync(p)),pin,'Source drift '+p);report.pass=true;report.casesPassed=cases.length;report.originalOverflowReproduced=report.originalOverflow?.some(s=>s.scrollWidth>s.clientWidth+1)??null;console.log(JSON.stringify({pass:true,cases:cases.length,originalOverflowReproduced:report.originalOverflowReproduced}));
}catch(e){report.pass=false;report.error=e.stack;throw e;}finally{
 report.errors=errors;
 try{await page?.evaluate(()=>window.__root?.unmount()).catch(()=>{});await session?.close();}
 finally{await new Promise(resolve=>server.close(resolve));}
 report.browserAndServerClosed=true;
 if(requested)writeBootFixtureFile(out,'native-trainer-layout.json',JSON.stringify(report,null,2)+'\n');
}
 });
}
