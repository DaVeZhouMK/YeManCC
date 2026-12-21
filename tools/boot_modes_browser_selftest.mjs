import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {runtimeBundle,reserveBootFixtureReport,captureBootFixturePng,writeBootFixtureFile,repo,hash,fingerprints,listenBootFixture} from './boot_modes_fixture/harness.mjs';
import {withBootFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {bootPageServer,buildBrowser,launchWorkspaceBootBrowser} from './boot_modes_fixture/buildBrowser.mjs';
const keepBundles=process.argv.includes('--keep-bundles');
await withBootFixtureOutput(process.argv.slice(2),async out=>{
 const compatibility=process.argv.includes('--input-startup-report');
 const file=path.join(out,'browser-results.json');
 if(compatibility&&fs.lstatSync(file,{throwIfNoEntry:false}))throw Error('Input startup browser requires fresh evidence: '+out);
 await runBoot(out);
 if(compatibility){
  const report=JSON.parse(fs.readFileSync(path.join(out,'boot-modes-browser.json'),'utf8'));
  const legacy={...report,suite:'Input startup browser UI',replacedSurface:'BootModesPanel/BootModeWorkbench',passed:report.counts.passed,cases:report.assertions};
  const content=JSON.stringify(legacy,null,2);
  if(Buffer.byteLength(content)>16*1024*1024)throw Error('FIXTURE_STORAGE_FILE_BYTES: browser-results.json');
  fs.writeFileSync(file,content,{flag:'wx'});
 }
});
async function runBoot(out){
const sleepGuardOnly=process.argv.includes('--sleep-guard');
const externalPriorityOnly=process.argv.includes('--external-priority-global');
const sidebarStatusOnly=process.argv.includes('--sidebar-status');
const overlayStartupOnly=process.argv.includes('--overlay-startup');
const performanceCeilingsOnly=process.argv.includes('--performance-ceilings-only');
const controlCenterRetryOnly=process.argv.includes('--control-center-retry');
const editorMemoryOnly=process.argv.includes('--editor-memory-only');
const fanCommonEditorOnly=process.argv.includes('--fan-common-editor-only');
const fanCommonOnly=process.argv.includes('--fan-common')||fanCommonEditorOnly;
if([sleepGuardOnly,externalPriorityOnly,sidebarStatusOnly,overlayStartupOnly,fanCommonOnly,performanceCeilingsOnly,controlCenterRetryOnly,editorMemoryOnly].filter(Boolean).length>1)throw Error('Select one bounded browser scope');
const report={scope:overlayStartupOnly?'overlay-startup':sidebarStatusOnly?'sidebar-status':externalPriorityOnly?'external-priority-global':sleepGuardOnly?'sleep-guard':'all',wholeSuite:sleepGuardOnly||externalPriorityOnly||sidebarStatusOnly||overlayStartupOnly?'NOT_RUN':'executed',schema:1,suite:'boot-modes-browser',pass:false,isolation:'Startup-only actual PowerView/IntegratedPage with BootModesPanel/Workbench, Dropdown/Toggle/Slider/ScreenTouchpads and original gamepad engine; memory boot bridge and native IO; loopback server only. Browser replay, not installed-app or physical-controller acceptance.',assertions:[],layouts:[],shells:[],initialViewports:[],widthOwnership:[],screenshots:[],sourceHashes:{},pageErrors:[],networkRejected:[]};
let browser,browserRun,server;
const collectFailures=process.argv.includes('--collect-failures');
report.collectFailures=collectFailures;report.fullSelectionCompleted=false;
let resumeInitialViewport=process.argv.includes('--resume-initial-viewport'),resumeWrapperTeardown=process.argv.includes('--resume-wrapper-teardown'),resumeTouchConditional=process.argv.includes('--resume-touch-conditional');assert([resumeInitialViewport,resumeWrapperTeardown,resumeTouchConditional].filter(Boolean).length<=1,'Choose one original browser continuation');report.notRun=[];
const resumeTeardownRequested=resumeWrapperTeardown;
const COMMON_STARTUP_READS={'common.read.taskExists':3,'common.read.networkTask':1,'common.read.searchState':1,'common.read.bootMirror':1,'common.read.rtss':1,'common.read.settings':1,'common.read.gpuSchedule':1,'common.read.registry':1};
if(fanCommonOnly){report.scope=fanCommonEditorOnly?'fan-common-editor':'fan-common';report.wholeSuite='NOT_RUN';}
if(performanceCeilingsOnly){report.scope='performance-ceilings';report.wholeSuite='NOT_RUN_EXPLICIT_SELECTION';report.notRun=['other original browser groups','installed app','physical TDP'];}
if(controlCenterRetryOnly){report.scope='control-center-retry';report.wholeSuite='NOT_RUN_EXPLICIT_SELECTION';report.notRun=['other original browser groups','real scheduler and settings writes'];}
if(editorMemoryOnly){report.scope='editor-memory';report.wholeSuite='NOT_RUN_EXPLICIT_SELECTION';report.notRun=['other original browser groups','installed app','native settings writes'];}
const test=async(name,height,run)=>{if(resumeInitialViewport||resumeWrapperTeardown||resumeTouchConditional){const expected=resumeInitialViewport?'initial viewport exposes every core action inside the actually visible app-content without scrolling':resumeWrapperTeardown?'actual wrapper keeps startup and system tools visible and releases width owners and receipt listener on teardown':'SteamDeck touch dual and single layouts expose all mapping, special, rear, feedback and mouse controls with natural visual rows';if(height===720&&name===expected){resumeInitialViewport=false;resumeWrapperTeardown=false;resumeTouchConditional=false;}else{report.notRun.push({name,height,reason:'Earlier successful source epoch; not reexecuted'});return;}}try{const evidence=await run();report.assertions.push({name,height,pass:true,...(evidence?{evidence}:{})});}catch(error){report.assertions.push({name,height,pass:false,error:error.stack||String(error)});if(!collectFailures){report.stoppedAfterFirstUnexpectedFailure=true;throw Object.assign(new Error('Original browser case failed; remaining cases not started'),{bootBrowserCaseFailure:true});}}};
const command=async(page,action)=>{await page.evaluate(action=>window.__bootGamepad.command(action),action);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));};
const focus=async(page,locator)=>{await locator.evaluate(el=>window.__bootGamepad.focus(el));};
const passiveEditorCall=({op,value})=>op.startsWith('event.')||op.startsWith('common.read.')||op==='window.editorWidth'||op==='ipc.diagnostics.frontendTrace'||op==='ipc.input.shortcutRuntime.get'||(op==='ipc.power.lifecycle'&&!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===0);
const shot=async(page,name)=>{const file=await captureBootFixturePng(page,out,name+'.png');report.screenshots.push(file);return file;};
const assertOverviewQuiet=async(page)=>assert.equal(await page.locator('.boot-panel-content').locator('.boot-status,.boot-boot-notice,.boot-error,[role="status"],[role="alert"],[aria-live]').count(),0,'The four-mode overview must not render status or error notices');
const assertEditorTopQuiet=async(page)=>{
 const top=page.locator('.boot-workbench-top');
 assert.equal(await top.locator('.preview-save-state,[role="status"],[role="alert"],[aria-live]').count(),0);
 assert.doesNotMatch(await top.innerText(),/未保存|已保存|保存中|fixture save failure/);
 assert.equal(await top.getByRole('button',{name:'保存预设',exact:true}).count(),1);
};
const dispatchStartupReceipt=async(page,detail)=>{
 const reads=await page.evaluate(detail=>{const before=window.__bootMemory.overviewReads;window.dispatchEvent(new CustomEvent('boot-mode:changed',{detail}));return before;},detail);
 await page.waitForFunction(before=>window.__bootMemory.overviewReads>before,reads);
 await assertOverviewQuiet(page);
};
const auditRows=async(page,height,category,variant='default')=>{
    const evidence=await page.evaluate(()=>{
     const pane=document.querySelector('.boot-config-scroll');pane.scrollTop=0;let serial=0;
     const controls=Array.from(pane.querySelectorAll('button,input:not([type="hidden"]),select,textarea')).filter(el=>!el.disabled&&!el.closest('[inert],[hidden]')&&el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden');
     const items=controls.map(el=>{el.dataset.bootTestId='control-'+serial++;const rect=el.getBoundingClientRect();return {el,id:el.dataset.bootTestId,x:rect.x+rect.width/2,y:(el.closest('.boot-field')?.getBoundingClientRect().top??(rect.y+rect.height/2)),label:el.getAttribute('aria-label')||el.closest('[data-field]')?.getAttribute('data-field')||el.textContent.trim()};}).sort((a,b)=>a.y-b.y||a.x-b.x);
     const rows=[];for(const item of items){let row=rows.at(-1);if(!row||Math.abs(item.y-row[0].y)>12)rows.push(row=[]);row.push(item);}for(const row of rows)row.sort((a,b)=>a.x-b.x);
     const currentCategory=document.querySelector('.boot-workbench nav button[aria-pressed="true"]');currentCategory.dataset.bootTestId='current-category';const categoryTarget={el:currentCategory,id:'current-category',label:'CURRENT CATEGORY: '+currentCategory.textContent.trim()};
     const failures=[],checks=[];for(let r=0;r<rows.length;r++)for(let c=0;c<rows[r].length;c++){
      const item=rows[r][c];for(const [dx,dy]of [[-1,0],[1,0],[0,-1],[0,1]]){
       if(dy&&(r+dy<0||r+dy>=rows.length))continue;
       const expected=dx?(rows[r][c+dx]||(dx<0?categoryTarget:item)):[...rows[r+dy]].sort((a,b)=>Math.abs(a.x-item.x)-Math.abs(b.x-item.x))[0];
       window.__bootGamepad.focus(item.el);window.__bootGamepad.move(dx,dy);const active=document.activeElement;const actual=active?.dataset.bootTestId;const check={from:item.label,direction:[dx,dy],expected:expected.label,actual:items.find(item=>item.el===active)?.label||active?.textContent?.trim()?.slice(0,70)};checks.push(check);
       if(actual!==expected.id)failures.push(check);
       if(dx<0&&c===0&&active===currentCategory){window.__bootGamepad.move(1,0);const returned=document.activeElement?.dataset.bootTestId;checks.push({from:categoryTarget.label,direction:[1,0],expected:'remembered field or first field',actual:returned});if(returned!==item.id&&returned!==items[0]?.id)failures.push({from:categoryTarget.label,direction:[1,0],expected:'remembered '+item.label+' or first '+items[0]?.label,actual:items.find(item=>item.el===document.activeElement)?.label||document.activeElement?.textContent?.trim()});}
       const a=active?.getBoundingClientRect(),box=pane.getBoundingClientRect();if(pane.contains(active)&&a&&(a.top<box.top-2||a.bottom>box.bottom+2))failures.push({...check,clipped:{top:a.top,bottom:a.bottom,paneTop:box.top,paneBottom:box.bottom}});
      }
     }
     return {controls:items.length,rows:rows.map(row=>row.map(({label,x,y})=>({label,x,y}))),checks:checks.length,failures};
    });
    report.layouts.push({height,category,variant,...evidence});assert(evidence.controls>0,'No enabled controls were tested');assert.deepEqual(evidence.failures,[],JSON.stringify(evidence.failures.slice(0,8)));return {controls:evidence.controls,rows:evidence.rows.length,checks:evidence.checks};
};
const startupReads=async page=>{
 const reads=await page.evaluate(()=>window.__bootMemory.nativeCalls.filter(c=>c.op.startsWith('common.read.')&&!(c.op==='common.read.settings'&&c.value==='ui')));
 // A pre-Ready refresh may read independent fan intent, but not scheduler state.
 const beforeReady=reads.filter(c=>c.readyAtRead===false);
 assert(beforeReady.length<=1);
 if(beforeReady.length)assert.deepEqual(beforeReady,[{op:'common.read.settings',value:'startupDesired',readyAtRead:false}]);
 const ready=reads.filter(c=>c.readyAtRead!==false);
 const operations=ready.reduce((counts,c)=>(counts[c.op]=(counts[c.op]||0)+1,counts),{});
 return {beforeReady,ready,operations};
};
const selectOption=async(page,trigger,label)=>{
 await focus(page,trigger);await command(page,'confirm');await page.waitForSelector('[role="listbox"]');const position=await page.locator('[role="listbox"]').getByRole('option').evaluateAll((nodes,label)=>({current:nodes.findIndex(el=>el===document.activeElement),target:nodes.findIndex(el=>el.textContent.trim()===label)}),label);assert(position.current>=0,'Dropdown has no focused option');assert(position.target>=0,'Missing option '+label);for(let n=0;n<Math.abs(position.target-position.current);n++)await command(page,position.target>position.current?'nav-down':'nav-up');await command(page,'confirm');await page.waitForSelector('[role="listbox"]',{state:'detached'});assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);
};
const reportName='boot-modes-browser.json';
reserveBootFixtureReport(out,reportName,'Boot Modes browser',{schema:1,suite:report.suite,scope:report.scope},['boot-runtime.mjs','boot-browser.js','boot-browser.css','index.html'],{screenshots:true});
try{
 const runtime=await runtimeBundle(out,{inMemory:!keepBundles});
 const built=await buildBrowser(out,await runtime.boot.captureBootModeSnapshot(),{inMemory:!keepBundles});
 report.sourceHashes={...fingerprints(runtime.inputs),...built.sourceHashes};
 report.generated=built.generated;
 server=bootPageServer(built,(name,bytes)=>{report.sourceHashes[name]=createHash('sha256').update(bytes).digest('hex');});
 await listenBootFixture(server);const origin='http://127.0.0.1:'+server.address().port;
 browserRun=await launchWorkspaceBootBrowser();browser=browserRun.browser;
 for(const height of [720,800]){
  const page=await browser.newPage({viewport:{width:1280,height},reducedMotion:'no-preference'});page.setDefaultTimeout(4000);page.on('pageerror',error=>report.pageErrors.push({height,error:error.message}));
  await page.addInitScript(()=>{const active=new Set(),events=[];const add=window.addEventListener.bind(window),remove=window.removeEventListener.bind(window);window.addEventListener=(type,listener,options)=>{if(type==='boot-mode:changed'){active.add(listener);events.push('add');}return add(type,listener,options);};window.removeEventListener=(type,listener,options)=>{if(type==='boot-mode:changed'){active.delete(listener);events.push('remove');}return remove(type,listener,options);};window.__bootReceiptProbe={count:()=>active.size,events};});
  await page.route('**/*',async route=>{if(route.request().url().startsWith(origin+'/')||route.request().url().startsWith('data:'))await route.continue();else{report.networkRejected.push(route.request().url());await route.abort();}});
  await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
   if(editorMemoryOnly){
    const modes=['global','xbox','steam','xbox-steam'];
    const editor=page.locator('.boot-workbench');
    const button=name=>page.getByRole('button',{name,exact:true});
    const activate=async locator=>{await focus(page,locator);await command(page,'confirm');};
    const select=async mode=>{
     const card=page.locator('.boot-mode-cards button').nth(modes.indexOf(mode));
     await activate(card);assert.equal(await card.getAttribute('aria-pressed'),'true');
    };
    const open=async(retained=false)=>{await activate(button(retained?'继续编辑':'编辑配置'));await editor.waitFor();};
    const selected=()=>editor.locator('[data-preview-mode][aria-pressed="true"]').getAttribute('data-preview-mode');
    const minimize=async()=>{await activate(button('收起'));await editor.waitFor({state:'hidden'});};
    const audio=page.locator('[data-boot-module="softwareLaunch"]');
    const toggle=editor.locator('[data-field="steamWallpaper.enabled"] [role=switch]');
    const scope=name=>editor.locator('[data-boot-module="steamWallpaper"]').getByRole('button',{name,exact:true});
    const chooseWallpaper=async()=>{await activate(editor.locator('[data-boot-category="steam"]'));await toggle.waitFor();};
    const state=()=>page.evaluate(()=>window.__bootMemory.document);
    await test('device restrictions affect only the active application and never erase a portable preset',height,async()=>{
     const {boot,ports}=runtime;
     const checks=[];
     for(const [deck,persona,preset,applied,gyro] of [
      [true,'disabled','steam','disabled',false],
      [true,'steamdeck','steam','disabled',false],
      [false,'disabled','fps','disabled',false],
      [false,'elite','steam','elite',false],
      [false,'elite','fps','elite',true],
      [false,'dualsense-edge','steam','dualsense-edge',true],
      [false,'steamdeck','steam','steamdeck',true],
     ]){
      ports.reset();const stop=await ports.startAppPowerWatch();
      try{
       ports.state.bootPadSnapshot={virtualTargetPolicy:{steamDeckSelfOutputBlocked:deck}};
       const doc=(await boot.loadBootModes({editorOnly:true})).document;
       doc.boot='xbox';doc.bootEnabled=true;
       Object.assign(doc.scenes.xbox.overrides,{
        input:{persona,mouse:persona==='steamdeck'?'steamdeck':'off'},
        gyro:{motion:{...doc.global.gyro.motion,preset,activePreset:preset,enabled:true}},
        charge:{enabled:true,limit:60}
       });
       ports.settings.extensions.bootModes=structuredClone(doc);
       const result=await boot.applyBootMode('xbox',doc,{startup:true});
       const saved=result.document;
       assert.equal(saved.scenes.xbox.overrides.input.persona,persona);
       assert.equal(saved.scenes.xbox.overrides.gyro.motion.enabled,true);
       assert.equal(saved.activeSnapshot.input.persona,applied);
       assert.equal(saved.activeSnapshot.gyro.motion.enabled,gyro);
       assert.equal(ports.settings.input.outputTarget.persona,applied);
       assert.equal(ports.settings.input.outputTarget.gyroEnabled,gyro);
       assert.equal(ports.settings.input.gyroMotion.enabled,gyro);
       assert.equal(result.receipt.modules.charge.state,'unchanged');
       checks.push({deck,persona,preset,applied,gyro});
      }finally{boot.cancelBootModeDeferredMouse();boot.cancelBootModeLaunches();stop()}
     }
     return checks;
    });
    await test('compact configuration owner: global reset protects live records and rejects a concurrent edit',height,async()=>{
     const {boot,ports}=runtime;ports.reset();
     const stop=await ports.startAppPowerWatch();
     try{
      const doc=(await boot.loadBootModes({editorOnly:true})).document;
      doc.current='steam';doc.boot='xbox';doc.bootEnabled=true;
      doc.scenes.xbox.overrides.output={volume:62};
      doc.scenes.steam.rememberedOverrides={input:{persona:'elite'}};
      doc.presets.steam={'Test':{name:'Test',overrides:{softwareLaunch:{paths:[]}}}};
      ports.settings.extensions.bootModes=structuredClone(doc);
      const first=await boot.loadBootModes({editorOnly:true});
      ports.settings.extensions.bootModes.scenes.xbox.overrides.output.volume=48;
      await assert.rejects(boot.resetBootModeBanks(first),/变化/);
      assert.equal(ports.settings.extensions.bootModes.scenes.xbox.overrides.output.volume,48);
      const second=await boot.loadBootModes({editorOnly:true});
      const quick=structuredClone(ports.settings.quickApps),motion=structuredClone(second.document.activeSnapshot);
      const result=await boot.resetBootModeBanks(second);
      assert.deepEqual([result.current,result.boot,result.bootEnabled],['steam','global',false]);
      assert.deepEqual(result.activeSnapshot,motion);assert.deepEqual(ports.settings.quickApps,quick);
      const read=(await boot.loadBootModes({editorOnly:true})).document;
      assert.equal(read.scenes.xbox.overrides.output,undefined);assert.deepEqual(read.presets,{});
      assert.equal(read.scenes.steam.rememberedOverrides?.input,undefined);
      assert.equal(read.global.output.volume,null);
     }finally{boot.cancelBootModeDeferredMouse();boot.cancelBootModeLaunches();stop()}
    });
    for(const desired of [null,false,true])await test('application of optional volume and radios: '+desired,height,async()=>{
     const {boot,ports}=runtime;ports.reset();const stop=await ports.startAppPowerWatch();
     try{
      const d=(await boot.loadBootModes({editorOnly:true})).document;
      const input={volume:71,wifi:false,bt:true};
      ports.state.compactDevices={...input};
      const volume=desired===null?null:desired?100:0;
      d.boot='xbox';d.bootEnabled=true;
      Object.assign(d.scenes.xbox.overrides,{output:{volume},wireless:{wifi:desired,bluetooth:desired===null?null:!desired}});
      ports.settings.extensions.bootModes=d;
      const result=await boot.applyBootMode('xbox',d,{startup:true});
      assert.deepEqual(ports.state.compactDevices,desired===null?input:{volume,wifi:desired,bt:!desired});
      if(desired===null)assert.equal(ports.calls.filter(c=>/^ipc\.game\.menu/.test(c.op)).length,0);
      else assert.equal(result.document.activeSnapshot.output.volume,volume);
     }finally{boot.cancelBootModeDeferredMouse();boot.cancelBootModeLaunches();stop()}
    });
    await test('SMT reads saved global policy across modes and follows newer performance changes',height,async()=>{
     await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
     await page.evaluate(()=>window.__bootMemory.setSmtFixture('off'));
     const before=await state();
     await activate(button('编辑配置'));await editor.waitFor();
     await activate(editor.locator('[data-boot-category="performance"]'));
     const smt=editor.locator('.shared-quick button').filter({hasText:'超线程'});
     await page.waitForFunction(()=>document.querySelector('.shared-quick button')?.disabled===false);
     await page.waitForFunction(()=>document.querySelector('.shared-quick button')?.getAttribute('aria-pressed')==='false');
     for(const id of modes){
      await activate(editor.locator('[data-preview-mode="'+id+'"]'));
      await page.waitForFunction(()=>document.querySelector('.shared-quick button')?.getAttribute('aria-pressed')==='false');
      assert.match(await smt.innerText(),/关闭/);
      await page.evaluate(()=>window.__bootMemory.setSmtFixture('default'));
      await page.waitForFunction(()=>document.querySelector('.shared-quick button')?.getAttribute('aria-pressed')==='true');
      await page.evaluate(()=>window.__bootMemory.setSmtFixture('off'));
     }
     await activate(editor.locator('[data-boot-category="sound"]'));
     await page.evaluate(()=>window.__bootMemory.holdSmtRead=true);
     await activate(editor.locator('[data-boot-category="performance"]'));
     await page.waitForFunction(()=>!!window.__bootMemory.releaseSmtRead);
     await page.evaluate(()=>{window.__bootMemory.setSmtFixture('default');window.__bootMemory.releaseSmtRead()});
     await page.waitForFunction(()=>!window.__bootMemory.releaseSmtRead);
     assert.equal(await smt.getAttribute('aria-pressed'),'true','late read replaced the newer global SMT policy');
     assert.equal(await button('保存配置').isDisabled(),true);
     assert.deepEqual(await state(),before);
    });
    await test('incomplete shared startup needs explicit timing and independent FxSound confirmation',height,async()=>{
     await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
     await page.evaluate(()=>{window.__bootMemory.setIncompleteCommon();window.__bootRemountPower()});
     await audio.locator('.add:enabled').waitFor();
     const timing=audio.locator('[aria-label="启动时机"]');
     assert.equal((await timing.innerText()).trim(),'请选择启动时机');
     const fx=audio.locator('[data-app-module="audioOptimization"]');
     assert.equal(await fx.locator('[aria-pressed=true]').count(),0);
     await activate(fx.getByRole('button',{name:'不启动',exact:true}));
     await audio.locator('.add:enabled').waitFor();
     assert.deepEqual((await state()).unresolvedGlobal,['softwareLaunch','display']);
     assert.equal((await state()).global.audioOptimization.enabled,false);
     await activate(audio.locator('.add'));
     await activate(audio.getByText('＋ Fixture application',{exact:true}));
     await audio.locator('.add:enabled').waitFor();
     assert.deepEqual((await state()).unresolvedGlobal,['softwareLaunch','display']);
     await selectOption(page,timing,'开机时');
     await audio.locator('.add:enabled').waitFor();
     const doc=await state();
     assert.deepEqual(doc.unresolvedGlobal,['display']);
     assert.deepEqual(doc.global.softwareLaunch,{timing:'scene',paths:[],listed:['C:/fixture/app.exe'],delay:7});
     await page.evaluate(()=>window.__bootRemountPower());
     await audio.locator('.add:enabled').waitFor();
     assert.equal((await timing.innerText()).trim(),'开机时');
     assert.equal(await fx.locator('[aria-pressed=true]').innerText(),'不启动');
     assert.deepEqual(await state(),doc);
    });
    await test('inline shared startup list, remove, restore, manual timing and legacy migration',height,async()=>{
     await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
     await select('xbox');
     const app=key=>audio.locator('[data-app-module="'+key+'"]');
     const press=async control=>{await activate(control);await audio.locator('.add:enabled').waitFor();};
     assert.equal(await audio.locator('[data-app-module]').count(),3);
     assert.equal(await page.locator('.common-button,.common-overlay,.boot-scope').count(),0);
     await press(app('audioOptimization').getByRole('button',{name:'启动',exact:true}));
     await press(app('frameGeneration').locator('.play'));
     assert.equal(await app('frameGeneration').locator('[aria-pressed=true]').innerText(),'不启动');
     await press(app('frameGeneration').getByRole('button',{name:'启动',exact:true}));
     assert.equal(await app('frameGeneration').locator('[aria-pressed=true]').innerText(),'启动');
     await press(app('frameGeneration').getByRole('button',{name:'移除小黄鸭'}));
     assert.equal(await app('frameGeneration').count(),0);
     const add=audio.locator('.add');
     await activate(add);await press(audio.getByText('＋ 小黄鸭',{exact:true}));
     assert.equal(await app('frameGeneration').locator('[aria-pressed=true]').innerText(),'不启动');
     await activate(add);await press(audio.getByText('＋ Fixture application',{exact:true}));
     assert.equal(await app('softwareLaunch').count(),1);
     assert.equal(await app('softwareLaunch').locator('[aria-pressed=true]').innerText(),'不启动');
     await selectOption(page,audio.locator('[aria-label="启动时机"]'),'仅手动');
     await audio.locator('.add:enabled').waitFor();
     const doc=await state(),bank=doc.global;
     assert.equal(bank.audioOptimization.enabled,true);assert.equal(bank.frameGeneration.enabled,false);
     assert.deepEqual(bank.softwareLaunch.paths,[]);assert.deepEqual(bank.softwareLaunch.listed,['C:/fixture/app.exe']);
     assert.equal(bank.softwareLaunch.timing,'manual');
     const {boot,ports}=runtime;ports.reset();const stop=await ports.startAppPowerWatch();
     try{
      delete doc.editorVersion;doc.boot='xbox';doc.bootEnabled=true;
      bank.softwareLaunch.paths=['C:/Steam/steam.exe','C:/fixture/app.exe'];
      doc.scenes.steam.rememberedOverrides={input:{persona:'elite',mouse:'steamdeck'},audioOptimization:{enabled:false}};
      doc.scenes.xbox.overrides.softwareLaunch={paths:['C:/old.exe'],timing:'scene'};
      delete doc.global.wireless;delete doc.global.output;
      ports.settings.extensions.bootModes=doc;
      const reopened=await boot.loadBootModes({editorOnly:true});
      assert.equal(reopened.document.editorVersion,3);
      assert.deepEqual(reopened.document.global.softwareLaunch.paths,['C:/fixture/app.exe']);
      assert.equal(reopened.document.scenes.xbox.overrides.softwareLaunch,undefined);
      assert.equal(reopened.document.scenes.steam.rememberedOverrides.audioOptimization,undefined);
      assert.equal(reopened.document.scenes.steam.rememberedOverrides.input.mouse,'off');
      assert.deepEqual(reopened.document.global.wireless,{wifi:null,bluetooth:null});
      assert.equal(reopened.document.global.output.volume,null);
      const result=await boot.applyBootMode('xbox',reopened.document,{startup:true});
      for(const key of ['softwareLaunch','audioOptimization'])assert.equal(result.receipt.modules[key].state,'saved');
      assert.equal(ports.calls.filter(c=>c.op==='app.launch').length,0);
      const next=await boot.loadBootModes({editorOnly:true});
      assert.equal(next.document.editorVersion,3);assert.equal(next.document.global.softwareLaunch.timing,'manual');
     }finally{boot.cancelBootModeDeferredMouse();boot.cancelBootModeLaunches();stop();}
    });
    for(const physical of [false,true])await test('compact input: Deck policy, Steam direct and returning to Xbox '+physical,height,async()=>{
     await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
     await page.evaluate(flag=>window.__bootDeck=flag,physical);
     await select('steam');await open();
     const category=id=>editor.locator('[data-boot-category="'+id+'"]');
     await activate(category('input'));
     const pad=key=>editor.locator('[data-persona="'+key+'"]');
     assert.equal(await pad('steamdeck').isDisabled(),physical);
     assert.equal(await editor.locator('.input-panel').getByText('编辑配置').count(),0);
     if(physical){
      assert.equal(await editor.locator('[data-policy]:enabled').count(),0);
      await activate(category('gyro'));
      await selectOption(page,editor.locator('[aria-label="使用预设"]'),'Steam');
      assert.equal(await editor.locator('.boot-support').count(),0);
      await activate(category('input'));
     }else{
      await activate(pad('steamdeck'));
      assert.equal(await editor.locator('[data-policy]:enabled').count(),0);
      assert.equal(await editor.locator('[data-backend=steamdeck]').getAttribute('aria-pressed'),'true');
     }
     await activate(pad('elite'));
     assert.equal(await editor.locator('[data-policy]:enabled').count(),3);
     if(!physical)assert.equal(await editor.locator('[data-policy=off]').getAttribute('aria-pressed'),'true');
     await activate(editor.locator('[data-policy=auto]'));
     await activate(editor.locator('[data-backend=ymcc]'));
     await selectOption(page,editor.locator('[aria-label="模拟鼠标配置"]'),'自定义 2');
     const before=await state();
     await activate(button('保存配置'));await page.waitForFunction(r=>window.__bootMemory.document.revision===r+1,before.revision);
     const doc=await state(),input=doc.scenes.steam.overrides.input;
     assert.deepEqual([input.persona,input.mouse,input.mouseBackend,input.desktopMousePreset],['elite','auto','ymcc',3]);
     assert.deepEqual(doc.global,before.global);
     await activate(category('gyro'));assert.equal(await editor.locator('.boot-support').count(),physical?1:0);
    });
    await test('failed preparation write rereads the committed choice without redispatch',height,async()=>{
     await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
     await select('steam');
     await page.evaluate(()=>window.__bootMemory.failPreparationWrite=true);
     const choose=button('设为开机模式');
     await choose.click();await button('重新读取').waitFor();
     await page.waitForFunction(()=>document.querySelector('.boot-current span:last-child b')?.innerText==='Steam 大屏');
     const saved=await state();
     assert.equal(saved.boot,'steam');assert.equal(saved.current,'global');
     assert.equal(await page.evaluate(()=>window.__bootMemory.calls.filter(c=>c.op==='choose').length),1);
     await select('xbox');await choose.click();
     await page.waitForFunction(()=>window.__bootMemory.document.boot==='xbox');
     assert.equal((await state()).revision,saved.revision+1);
     return {committed:'steam',current:'global',next:'xbox'};
    });
    for(const fail of [false,true])await test('superseded overview refresh: '+(fail?'late error':'same revision'),height,async()=>{
     await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
     await select('global');
     await page.evaluate(()=>{
      const m=window.__bootMemory;
      m.snapshotNextOverviewRead=true;m.holdNextOverviewRead=true;
      window.dispatchEvent(new CustomEvent('boot-mode:changed',{detail:{mode:'global',applied:[],skipped:[],pending:[]}}));
     });
     await page.waitForFunction(()=>!!window.__bootMemory.releaseOverviewRead);
     const choose=button('设为开机模式');
     if(fail){
      await select('xbox');await choose.click();
      await page.waitForFunction(()=>window.__bootMemory.document.boot==='xbox');
     }else{
      await page.evaluate(()=>window.__bootMemory.setWallpaper(false));
      await open();await chooseWallpaper();assert.equal(await toggle.getAttribute('aria-checked'),'false');
      await activate(editor.locator('[data-boot-close]'));await editor.waitFor({state:'detached'});
     }
     const reads=await page.evaluate(()=>window.__bootMemory.overviewReads);
     await page.evaluate(fail=>{window.__bootFailNextOverviewRead=fail;window.__bootMemory.releaseOverviewRead();},fail);
     await page.waitForFunction(()=>!window.__bootMemory.releaseOverviewRead);
     assert.equal(await page.evaluate(()=>window.__bootMemory.overviewReads),reads+1);
     assert.equal(await button('重新读取').count(),0);
     if(!fail){
      await select('xbox');await choose.click();
      await page.waitForFunction(()=>window.__bootMemory.document.boot==='xbox');
      assert.equal((await state()).global.steamWallpaper.enabled,false);
     }
     assert.equal(await page.evaluate(()=>window.__bootMemory.calls.filter(c=>c.op==='choose').length),1);
     return {fail,boot:'xbox'};
    });
    await test('replacement refresh preserves incompatible version protection',height,async()=>{
     await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
     await select('xbox');
     await page.evaluate(()=>{
      const m=window.__bootMemory;
      m.snapshotNextOverviewRead=true;m.holdNextOverviewRead=true;
      window.dispatchEvent(new CustomEvent('boot-mode:changed',{detail:{mode:'global',applied:[],skipped:[],pending:[]}}));
     });
     await page.waitForFunction(()=>!!window.__bootMemory.releaseOverviewRead);
     const choose=button('设为开机模式'),retry=button('重新读取');
     await choose.click();await page.waitForFunction(()=>window.__bootMemory.document.boot==='xbox');
     await page.evaluate(()=>{window.__bootUnsupportedVersion=true;window.__bootMemory.releaseOverviewRead();});
     await retry.waitFor();assert.match(await retry.getAttribute('aria-description'),/版本不兼容/);
     assert(await choose.isDisabled()&&await button('编辑配置').isDisabled());
     await page.evaluate(()=>window.__bootUnsupportedVersion=false);
     await retry.click();await retry.waitFor({state:'hidden'});
     assert(await choose.isEnabled());assert.equal((await state()).boot,'xbox');
     return {protected:true,recovered:true};
    });
    for(const fail of [false,true])await test('dispatched save across route change: '+(fail?'retry':'success'),height,async()=>{
     await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
     await select('global');await open();await chooseWallpaper();await activate(toggle);
     const before=await state(),save=button('保存配置');
     await page.evaluate(fail=>{
      const m=window.__bootMemory;
      m.holdNextSave=true;m.failNextSave=fail;
     },fail);
     await activate(save);await page.waitForFunction(()=>!!window.__bootMemory.releaseSave);
     await page.evaluate(()=>window.__bootShowPower(false));
     await page.waitForSelector('[data-boot-other-route]',{state:'attached'});
     await page.evaluate(()=>window.__bootMemory.releaseSave());
     await page.waitForFunction(()=>!window.__bootMemory.releaseSave);
     await page.evaluate(()=>window.__bootShowPower(true));await editor.waitFor();
     assert.equal(await toggle.getAttribute('aria-checked'),'false');
     if(fail){
      assert.deepEqual(await state(),before);
      await editor.getByRole('alert').waitFor();await activate(save);
     }
     await page.waitForFunction(r=>window.__bootMemory.document.revision===r+1,before.revision);
     assert.equal((await state()).global.steamWallpaper.enabled,false);
     assert.equal(await save.isDisabled(),true);
     return {fail,revisionDelta:1};
    });
    for(const fail of [false,true])await test('route change abandons pending editor open: '+(fail?'error':'success'),height,async()=>{
     await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
     await page.evaluate(fail=>{
      const m=window.__bootMemory;
      m.holdNextEditorRead=true;m.failNextEditorRead=fail;
     },fail);
     await button('编辑配置').click();
     await page.waitForFunction(()=>!!window.__bootMemory.releaseEditorRead);
     await page.evaluate(()=>window.__bootShowPower(false));
     await page.waitForSelector('[data-boot-other-route]',{state:'attached'});
     await page.evaluate(()=>window.__bootShowPower(true));await page.waitForSelector('.boot-mode-cards');
     const unlocked=await button('编辑配置').isEnabled();
     await page.evaluate(()=>window.__bootMemory.releaseEditorRead());
     await page.waitForFunction(()=>!window.__bootMemory.releaseEditorRead);
     assert.equal(await editor.count(),0);
     assert.equal(await page.getByText(/fixture editor refresh failure/).count(),0);
     assert.equal(unlocked,true);
     await select('xbox');await open();assert.equal(await selected(),'xbox');
     return {fail,unlocked,opened:'xbox'};
    });
    for(const phase of ['dialog','connection','capture'])await test('route change discards unfinished boot selection: '+phase,height,async()=>{
     await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
     await page.evaluate(phase=>{
      const m=window.__bootMemory;
      m.requiresCapture=phase==='capture';
      m.connectionFixture.useMockRows=true;
      m.connectionFixture.hold=phase==='connection';
      m.connections=[{label:'Steam',connected:phase!=='dialog'}];
      window.__bootRemountPower();
     },phase);
     const ready=()=>page.waitForFunction(()=>document.querySelector('.boot-panel-actions button')?.disabled===false);
     await ready();await select('steam');
     if(phase==='capture')await page.evaluate(()=>window.__bootMemory.holdNextEditorRead=true);
     const action=button('设为开机模式'),confirm=button('仍保存开机模式');
     await action.click();
     if(phase==='dialog')await confirm.waitFor();
     else await page.waitForFunction(()=>!!(window.__bootMemory.releaseEditorRead||window.__bootMemory.connectionFixture.release));
     await page.evaluate(()=>window.__bootShowPower(false));
     await page.waitForSelector('[data-boot-other-route]',{state:'attached'});
     await page.evaluate(()=>window.__bootShowPower(true));await page.waitForSelector('.boot-mode-cards');
     await page.evaluate(()=>{const m=window.__bootMemory;m.releaseEditorRead?.();m.connectionFixture.release?.();});
     await ready();
     const writes=()=>page.evaluate(()=>window.__bootMemory.calls.filter(c=>c.op==='choose').length);
     assert.equal(await writes(),0);assert.equal(await confirm.count(),0);
     await select('xbox');await action.click();
     if(phase==='dialog')await confirm.click();
     await ready();assert.equal(await writes(),1);assert.equal((await state()).boot,'xbox');
     return {phase,staleWrites:0,freshWrites:1};
    });
    await test('late Steam connection result cannot unlock a newer Xbox capture',height,async()=>{
     await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
     await page.evaluate(()=>{
      const m=window.__bootMemory;
      m.requiresCapture=true;m.connectionFixture.hold=true;
      window.__bootRemountPower();
     });
     const action=button('设为开机模式');
     await page.waitForFunction(()=>document.querySelector('.boot-panel-actions button')?.disabled===false);
     await select('steam');await action.click();
     await page.waitForFunction(()=>!!window.__bootMemory.connectionFixture.release);
     await page.evaluate(()=>window.__bootShowPower(false));
     await page.waitForSelector('[data-boot-other-route]',{state:'attached'});
     await page.evaluate(()=>window.__bootShowPower(true));await page.waitForSelector('.boot-mode-cards');
     await select('xbox');await page.evaluate(()=>window.__bootMemory.holdNextEditorRead=true);
     await action.click();await page.waitForFunction(()=>!!window.__bootMemory.releaseEditorRead);
     await page.evaluate(()=>window.__bootMemory.connectionFixture.release());
     await page.waitForFunction(()=>!window.__bootMemory.connectionFixture.release);
     assert.equal(await action.isDisabled(),true);
     await page.evaluate(()=>window.__bootMemory.releaseEditorRead());
     await page.waitForFunction(()=>document.querySelector('.boot-panel-actions button')?.disabled===false);
     assert.equal(await page.evaluate(()=>window.__bootMemory.calls.filter(c=>c.op==='choose').length),1);
     assert.equal((await state()).boot,'xbox');
     return {boot:'xbox',writes:1};
    });
    await test('first capture and connection confirmation retain the clicked selection baseline',height,async()=>{
     await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
     const dialog=height===800;
     await page.evaluate(dialog=>{
      const memory=window.__bootMemory;
      memory.requiresCapture=!dialog;
      memory.connectionFixture.useMockRows=dialog;
      memory.connections=[{label:'Steam',connected:false}];
      window.__bootRemountPower();
     },dialog);
     await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button').disabled);
     const action=button('设为开机模式'),reload=button('重新读取');
     await select('xbox');
     if(!dialog)await page.evaluate(()=>window.__bootMemory.holdNextEditorRead=true);
     await action.click();
     if(dialog)await button('仍保存开机模式').waitFor();
     else await page.waitForFunction(()=>!!window.__bootMemory.releaseEditorRead);
     await page.evaluate(dialog=>{
      const memory=window.__bootMemory;
      memory.replaceBootChoice();
      if(dialog)window.dispatchEvent(new CustomEvent('boot-mode:changed',{detail:{mode:'global',applied:[],skipped:[],pending:[]}}));
      else memory.releaseEditorRead();
     },dialog);
     if(dialog){
      await page.waitForFunction(()=>document.querySelector('.boot-current').textContent.includes('Steam'));
      await button('仍保存开机模式').click();
     }
     await reload.waitFor();
     const peer=await state();
     assert.equal(peer.boot,'steam');assert.equal(peer.bootEnabled,true);
     assert.equal(await page.evaluate(()=>window.__bootMemory.calls.filter(c=>c.op==='choose').length),0);
     await reload.click();
     await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button').disabled);
     await action.click();
     if(dialog)await button('仍保存开机模式').click();
     await page.waitForFunction(()=>window.__bootMemory.document.boot==='xbox');
     assert.equal((await state()).revision,peer.revision+1);
     return {dialog,peerPreserved:true,retrySaved:true};
    });
    await test('incompatible settings block stale actions and recover on reload or a successful draft retry',height,async()=>{
     await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
     const before=await state(),choose=button('设为开机模式'),edit=button('编辑配置'),retry=button('重新读取');
     const incompatible=value=>page.evaluate(value=>{window.__bootUnsupportedVersion=value;},value);
     await incompatible(true);await activate(edit);await retry.waitFor();
     assert(await edit.isDisabled()&&await choose.isDisabled());
     assert.match(await retry.getAttribute('aria-description'),/版本不兼容/);
     assert.equal(await page.locator('.boot-current').count(),0);
     await assertOverviewQuiet(page);
     await incompatible(false);await activate(retry);await retry.waitFor({state:'hidden'});
     await select('global');await open();await chooseWallpaper();await activate(toggle);
     await incompatible(true);await activate(button('保存配置'));
     await editor.getByRole('alert').waitFor();
     assert.deepEqual(await state(),before);assert.equal(await toggle.getAttribute('aria-checked'),'false');
     await incompatible(false);await activate(button('保存配置'));
     await page.waitForFunction(r=>window.__bootMemory.document.revision===r+1,before.revision);
     await activate(editor.locator('[data-boot-close]'));await editor.waitFor({state:'detached'});
     assert(await edit.isEnabled()&&await choose.isEnabled());assert.equal(await retry.count(),0);
     assert.equal((await state()).global.steamWallpaper.enabled,false);
     return {staleActionsBlocked:true,recoveredDraft:true};
    });
    await test('a clean minimized editor opens the newly selected overview mode',height,async()=>{
     const before=await state(),rows=[];
     for(const mode of modes){
      await select(mode);await open();const actual=await selected();
      assert.equal(actual,mode,'editing the wrong overview mode');
      await minimize();rows.push({mode,actual});
     }
     assert.deepEqual(await state(),before);
     return rows;
    });
    await test('all four modes share the same inline FxSound choice and Y menu updates',height,async()=>{
     await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
     const before=await state(),fx=audio.locator('[data-app-module="audioOptimization"] button[aria-pressed]').last();
     await select('steam');await activate(fx);await audio.locator('.add:enabled').waitFor();
     for (const mode of modes) {
      await select(mode);assert.equal(await fx.getAttribute('aria-pressed'),'true');
      await open();assert.equal(await editor.locator('[data-boot-category="optimization"]').count(),0);
      await activate(editor.locator('[data-boot-close]'));await editor.waitFor({state:'detached'});
     }
     await page.evaluate(()=>{
      window.__bootMemory.setCommonApps({ok:true,fixed:{steamscale:{enabled:true,token:'new-y'},steamcheat:{enabled:false,token:'off'}},custom:[]});
      window.dispatchEvent(new CustomEvent('ipc:steam.links.config.editCompleted',{detail:{requestId:'from-y'}}));
     });
     await audio.locator('[data-app-module="frameGeneration"] button[aria-pressed=true]').filter({hasText:/^启动$/}).waitFor();
     const saved=await state();
     assert.equal(saved.global.audioOptimization.enabled,true);
     assert.deepEqual(saved.scenes,before.scenes);
     assert.deepEqual(await page.evaluate(()=>window.__bootMemory.applyAttempts),[]);
     return {shared:true,revision:saved.revision};
    });
    await test('switching monitor templates restores the destination appearance and keeps shared timing in every mode',height,async()=>{
     const rows=[],banks={A:{position:1,scale:.75},B:{position:3,scale:1.25}};
     const [from,to,timing]=height===720?['A','B','game-running']:['B','A','game-focused'];
     for(const mode of modes){
      await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
      await page.evaluate(prefs=>window.__bootMemory.setGlobalMonitor(prefs),{
       enabled:true,output:'ymcc',ymccTemplate:from,ymccTemplateRevision:7,ymccVisibility:timing,
       ymcc:{...banks[from],visibility:timing,dragLocked:true},ymccTemplates:banks,
      });
      const before=await state();
      await select(mode);await open();await activate(editor.locator('[data-boot-category="monitor"]'));
      const panel=editor.locator('[data-boot-module="monitor"]');
      if(mode!=='global')await activate(panel.getByRole('button',{name:'单独设置',exact:true}));
      const tabs=panel.locator('[data-field="monitor.preferences.ymccTemplate"]');
      assert.equal((await tabs.locator('button[aria-pressed=true]').innerText()).trim(),from+' 模板');
      await activate(tabs.getByRole('button',{name:to+' 模板',exact:true}));
      assert.deepEqual(await state(),before);
      await activate(button('保存配置'));await page.waitForFunction(r=>window.__bootMemory.document.revision===r+1,before.revision);
      const saved=await state(),prefs=(mode==='global'?saved.global:saved.scenes[mode].overrides).monitor.preferences;
      const appearance=({position,scale})=>({position,scale});
      assert.equal(prefs.ymccTemplate,to);
      assert.deepEqual(appearance(prefs.ymcc),banks[to],mode+': template label changed but appearance did not');
      assert.equal(prefs.ymcc.dragLocked,true);
      assert.deepEqual([prefs.ymccVisibility,prefs.ymcc.visibility],[timing,timing]);
      for(const bank of ['A','B']){
       assert.deepEqual(appearance(prefs.ymccTemplates[bank]),banks[bank]);
       assert.equal(prefs.ymccTemplates[bank].visibility,undefined);
      }
      if(mode!=='global')assert.deepEqual(saved.global,before.global);
      assert.deepEqual(saved.activeSnapshot,before.activeSnapshot);
      // Feed the browser's saved document into the runtime reader and startup
      // path. The display port remains isolated, not a live HUD.
      const {boot,ports}=runtime;
      ports.reset();
      const stop=await ports.startAppPowerWatch();
      try{
       const persisted=structuredClone(saved);
       persisted.boot=mode;persisted.bootEnabled=true;
       ports.settings.extensions.bootModes=persisted;
       ports.state.monitor=structuredClone(before.global.monitor.preferences);
       ports.settings.rtss.monitorOutput=structuredClone(ports.state.monitor);
       const reopened=await boot.loadBootModes({editorOnly:true});
       const result=await boot.applyBootMode(mode,reopened.document,{startup:true});
       const applied=ports.calls.filter(c=>c.op==='monitor.apply');
       assert.equal(applied.length,1);
       for(const output of [applied[0].value,ports.settings.rtss.monitorOutput,result.document.activeSnapshot.monitor.preferences]){
        assert.equal(output.ymccTemplate,to);
        assert.deepEqual(appearance(output.ymcc),banks[to]);
        assert.deepEqual([output.ymccVisibility,output.ymcc.visibility],[timing,timing]);
        for(const bank of ['A','B'])assert.deepEqual(appearance(output.ymccTemplates[bank]),banks[bank]);
       }
       rows.push({mode,from,to,timing,appearance:appearance(prefs.ymcc),startupOutputs:applied.length});
      }finally{boot.cancelBootModeDeferredMouse();boot.cancelBootModeLaunches();stop();}
     }
     return rows;
    });
    for(const otherChange of [false,true])await test(otherChange?'a different external preference keeps the minimized draft protected':'an identical external save clears the minimized draft even at a new revision',height,async()=>{
     await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
     await select('global');await open();await chooseWallpaper();await activate(toggle);
     assert.equal(await toggle.getAttribute('aria-checked'),'false');await minimize();
     await page.evaluate(other=>{
      const memory=window.__bootMemory;
      memory.setWallpaper(false);
      if(other)memory.replaceInputAtSameRevision();
      memory.completeStartup('xbox');
     },otherChange);
     await page.locator('.boot-current').getByText(/正在使用.*Xbox/).waitFor();
     const saved=await state();
     await select('steam');
     if(otherChange){
      await open(true);assert.equal(await selected(),'global');
      assert.equal(await toggle.getAttribute('aria-checked'),'false');
      await activate(button('保存配置'));
      await editor.getByRole('alert').filter({hasText:'fixture revision conflict'}).waitFor();
     }else{
      assert.equal(await button('继续编辑').count(),0,'the whole editable draft already matches the saved preferences');
      await open();assert.equal(await selected(),'steam');await chooseWallpaper();
      assert.equal(await toggle.getAttribute('aria-checked'),'false');assert(await toggle.isEnabled());assert.equal(await scope('跟随全局').getAttribute('aria-pressed'),'true');
      assert(await button('保存配置').isDisabled());
     }
     assert.deepEqual(await state(),saved);
     return {otherChange,revision:saved.revision};
    });
    await page.close();continue;
   }
   if(controlCenterRetryOnly){
    await test('control center retries OFF after deletion without changing the four-mode configuration',height,async()=>{
     await page.evaluate(()=>{
      window.__bootCommonFixture={taskOn:true,desiredOn:true,failOnce:true,async applyTask(enabled){
       this.taskOn=enabled;
       if(this.failOnce){this.failOnce=false;this.desktopReadFailure=true;throw Error('scheduler confirmation lost');}
       return enabled;
      },async save(section,value){
       if(section!=='startupDesired'||typeof value.bootControlCenter!=='boolean')throw Error('Unexpected preferences');
       this.desiredOn=value.bootControlCenter;
      }};
      window.dispatchEvent(new CustomEvent('boot-mirror-changed-fixture'));
     });
     const toggle=page.getByRole('switch',{name:'YeManCC野蛮系统控制中心',exact:true});
     await page.locator('[aria-label="YeManCC野蛮系统控制中心"][aria-checked="true"]').waitFor();
     const before=await page.evaluate(()=>structuredClone(window.__bootMemory.document));
     await toggle.click();
     const retry=page.getByRole('button',{name:'重试停用控制中心开机启动',exact:true});
     await retry.waitFor();
     await page.locator('[aria-label="YeManCC野蛮系统控制中心"][aria-checked="false"]').waitFor();
     assert.match(await page.locator('.boot-common-startup .err-bar').innerText(),/scheduler confirmation lost/);
     const writes=()=>page.evaluate(()=>window.__bootMemory.nativeCalls.filter(c=>c.op.startsWith('common.write.')));
     assert.deepEqual((await writes()).map(c=>[c.op,c.value]),[['common.write.bootMirror',false]]);
     assert.equal(await page.evaluate(()=>window.__bootCommonFixture.desiredOn),true);
     await retry.scrollIntoViewIfNeeded();
     const screenshot=await shot(page,height+'-control-center-retry');
     await focus(page,retry);await command(page,'confirm');
     await retry.waitFor({state:'detached'});
     assert.equal(await toggle.getAttribute('aria-checked'),'false');
     const notice=page.locator('.boot-common-startup .err-bar');
     assert.match(await notice.innerText(),/部分通用启动状态未能读取/);
     await page.evaluate(()=>{
      window.__bootCommonFixture.desktopReadFailure=false;
      window.dispatchEvent(new CustomEvent('boot-mirror-changed-fixture'));
     });
     await notice.waitFor({state:'detached'});
     const calls=await writes();
     assert.deepEqual(calls.filter(c=>c.op==='common.write.bootMirror').map(c=>c.value),[false,false]);
     assert.deepEqual(calls.filter(c=>c.op!=='common.write.bootMirror').map(c=>c.value),[{section:'startupDesired',value:{bootControlCenter:false}}]);
     assert.equal(await page.evaluate(()=>window.__bootCommonFixture.desiredOn),false);
     assert.deepEqual(await page.evaluate(()=>window.__bootMemory.document),before);
     return {calls,fourModeDocumentUnchanged:true,screenshot};
    });
    await page.close();continue;
   }
   if(performanceCeilingsOnly){
    await test('a new independent FPS choice does not turn on an unconfigured schedule',height,async()=>{
     const mode=height===720?'xbox':'steam';
     const state=()=>page.evaluate(()=>window.__bootMemory.document);
     const initial=await state(),base=initial.global.performance;
     Object.assign(base.schedule,{configured:false,enabled:false});
     await page.evaluate(base=>window.__bootMemory.setGlobalPerformance(base),base);
     await page.getByRole('button',{name:'编辑配置',exact:true}).click();
     await page.locator('[data-preview-mode="'+mode+'"]').click();
     await page.locator('[data-boot-category="performance"]').click();
     const panel=page.locator('[data-boot-module="performance"]');
     await panel.getByRole('button',{name:'单独设置',exact:true}).click();
     const fps=panel.locator('[data-field="performance.frames.ac.fps"] input');
     await fps.fill('72');await fps.dispatchEvent('change');
     await panel.getByRole('button',{name:'跟随全局',exact:true}).click();
     await panel.getByRole('button',{name:'单独设置',exact:true}).click();
     assert.equal(await fps.inputValue(),'72');
     await page.locator('.boot-workbench footer').getByRole('button',{name:'保存配置',exact:true}).click();
     await page.waitForFunction(r=>window.__bootMemory.document.revision===r+1,initial.revision);
     const saved=await state(),own=saved.scenes[mode].overrides.performance;
     assert.deepEqual(Object.keys(own),['frames']);
     assert.equal(own.frames.ac.fps,72);
     assert.equal(own.frames.dc,undefined);
     assert.deepEqual(saved.global.performance,base);
     // Each viewport represents a separate login, not a second restore in one renderer.
     const {boot,ports}=await runtimeBundle(undefined,{inMemory:true});
     ports.reset();
     const stop=await ports.startAppPowerWatch();
     try{
      saved.boot=mode;saved.bootEnabled=true;
      ports.settings.extensions.bootModes=saved;
      Object.assign(ports.settings.performanceSchedule,{configured:false,enabled:false});
      ports.state.performanceOwnership='none';
      await boot.restoreSelectedBootMode();
      assert.equal(ports.settings.performanceSchedule.configured,false);
      assert.equal(ports.settings.performanceSchedule.enabled,false);
      assert.equal(ports.settings.rtss.frameRates.ac.fps,72);
      assert.equal(ports.settings.extensions.bootModesStartupResult.modules.performance.state,'disabled');
      return {mode,own,configured:false};
     }finally{boot.cancelBootModeDeferredMouse();boot.cancelBootModeLaunches();stop();}
    });
    await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
    await test('sparse scene performance edits never capture unedited global settings',height,async()=>{
     const state=()=>page.evaluate(()=>window.__bootMemory.document);
     const original=await state(),mode=height===720?'steam':'xbox-steam',fpsOnly=height===720;
     const base=original.global.performance;
     base.controls.ac.mode='manual';
     base.powerSchemes={ac:'yeman',dc:'besteff'};
     const intent={frames:{ac:{fps:75}},future:{kept:true}};
     if(!fpsOnly)intent.schedule={version:2,configured:false,enabled:false,
      powerSchemes:{ac:'yeman',dc:'yeman'},active:{ac:'elite',dc:'medium'},
      profiles:{ac:{elite:{tdpMax:42}},dc:{medium:{tdpMax:19}}}};
     await page.evaluate(({base,mode,intent})=>{
      window.__bootMemory.setGlobalPerformance(base);
      window.__bootMemory.setScenePerformance(mode,intent);
     },{base,mode,intent});
     const open=async()=>{
      await page.getByRole('button',{name:'编辑配置',exact:true}).click();
      await page.locator('[data-preview-mode="'+mode+'"]').click();
      await page.locator('[data-boot-category="performance"]').click();
     };
     const save=async revision=>{
      await page.locator('.boot-workbench footer').getByRole('button',{name:'保存配置',exact:true}).click();
      await page.waitForFunction(r=>window.__bootMemory.document.revision===r+1,revision);
      return state();
     };
     const range=key=>page.locator('[data-field="performance.'+key+'"] input');
     await open();
     const input=range(fpsOnly?'frames.ac.fps':'controls.ac.tdp');
     await input.fill(fpsOnly?'83':'23');await input.dispatchEvent('change');
     const first=await save(original.revision);
     if(fpsOnly)intent.frames.ac={fps:83,lastFps:83,ceiling:90};
     else intent.controls={ac:{tdp:23}};
     assert.deepEqual(first.scenes[mode].overrides.performance,intent,'power and frame edits must preserve sparse overrides');
     await page.locator('[data-field="performance.powerSchemes.ac"]').getByRole('button',{name:'平滑',exact:true}).click();
     const second=await save(first.revision);
     intent.powerSchemes={ac:'bal'};
     assert.deepEqual(second.scenes[mode].overrides.performance,intent);
     assert.deepEqual(second.global.performance,base);
     await page.locator('[data-boot-close]').click();await page.locator('.boot-workbench').waitFor({state:'detached'});
     base.controls.ac.tdp=26;base.controls.ac.manual.coreMode='littleOnly';
     base.controls.dc.tdp=19;base.controls.dc.auto.coreHigh='bigOnly';base.powerSchemes.dc='bestperf';
     await page.evaluate(value=>window.__bootMemory.setGlobalPerformance(value),base);
     await open();
     assert.equal(await range('controls.ac.tdp').inputValue(),fpsOnly?'26':'23');
     await page.locator('.boot-power-side').getByRole('button',{name:'电池 DC',exact:true}).click();
     assert.equal(await range('controls.dc.tdp').inputValue(),'19');
     const {boot,ports}=runtime;
     ports.reset();
     const stop=await ports.startAppPowerWatch();
     try{
      ports.settings.extensions.bootModes=await state();
      const {document}=await boot.loadBootModes({editorOnly:true});
      await boot.applyBootMode(mode,document,{startup:true});
      const actual=ports.settings.performanceSchedule;
      assert.deepEqual(actual.powerSchemes,{ac:'bal',dc:'bestperf'});
      assert.equal(actual.controls.ac.manual.coreMode,'littleOnly');
      assert.equal(actual.controls.ac.tdp,fpsOnly?26:23);
      assert.equal(actual.controls.dc.auto.coreHigh,'bigOnly');
      assert.equal(actual.controls.dc.tdp,19);
      assert.equal(ports.settings.rtss.frameRates.ac.fps,fpsOnly?83:75);
      return {mode,intent,ac:actual.controls.ac.tdp,dc:actual.controls.dc.tdp};
     }finally{boot.cancelBootModeDeferredMouse();boot.cancelBootModeLaunches();stop();}
    });
    await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
    await test('an independent power edit keeps unspecified frame sides linked to global',height,async()=>{
     const state=()=>page.evaluate(()=>window.__bootMemory.document);
     const original=await state(),mode=height===720?'xbox':'steam';
     const base=original.global.performance;
     base.frames.dc={fps:0,lastFps:59,ceiling:0};
     await page.evaluate(({base,mode})=>{
      window.__bootMemory.setGlobalPerformance(base);
      window.__bootMemory.setScenePerformance(mode,{controls:base.controls,frames:{ac:{fps:75}}});
     },{base,mode});
     const open=async()=>{
      await page.getByRole('button',{name:'编辑配置',exact:true}).click();
      await page.locator('[data-preview-mode="'+mode+'"]').click();
      await page.locator('[data-boot-category="performance"]').click();
     };
     await open();
     const range=key=>page.locator('[data-field="performance.'+key+'"] input');
     assert.equal(await range('frames.ac.fps').inputValue(),'75');
     await range('controls.ac.tdp').fill('23');await range('controls.ac.tdp').dispatchEvent('change');
     await page.locator('.boot-workbench footer').getByRole('button',{name:'保存配置',exact:true}).click();
     await page.waitForFunction(r=>window.__bootMemory.document.revision===r+1,original.revision);
     const saved=await state();
     assert.deepEqual(saved.scenes[mode].overrides.performance.frames,{ac:{fps:75}});
     assert.equal(saved.scenes[mode].overrides.performance.controls.ac.tdp,23);
     assert.deepEqual(saved.global.performance,base);
     await page.locator('[data-boot-close]').click();await page.locator('.boot-workbench').waitFor({state:'detached'});
     base.frames.dc={fps:47,lastFps:47,ceiling:60};
     await page.evaluate(value=>window.__bootMemory.setGlobalPerformance(value),base);
     await open();
     await page.locator('.boot-power-side').getByRole('button',{name:'电池 DC',exact:true}).click();
     assert.equal(await range('frames.dc.fps').inputValue(),'47');
     return {mode,ac:75,dcFollowed:47};
    });
    await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
    await test('performance repairs clear only the corrected target on the edited side across save and startup',height,async()=>{
     const read=()=>page.evaluate(()=>window.__bootMemory.document);
     const seed=(await read()).global.performance;
     const mode=height===720?'global':'steam',side=height===720?'ac':'dc',other=side==='ac'?'dc':'ac';
     seed.powerSchemes={ac:'yeman',dc:'yeman'};
     for(const key of ['ac','dc'])Object.assign(seed.controls[key],{mode:key==='ac'?'auto':'manual',tdpValid:false,cpuValid:false});
     await page.evaluate(({mode,seed})=>{
      window.__bootMemory.setGlobalPerformance(seed);
      if(mode!=='global')window.__bootMemory.setScenePerformance(mode,seed);
     },{mode,seed});
     await page.getByRole('button',{name:'编辑配置',exact:true}).click();
     await page.locator('[data-preview-mode="'+mode+'"]').click();
     await page.locator('[data-boot-category="performance"]').click();
     const panel=page.locator('[data-boot-module="performance"]');
     if(mode!=='global'){
      await panel.getByRole('button',{name:'跟随全局',exact:true}).click();
      await panel.getByRole('button',{name:'单独设置',exact:true}).click();
     }
     const change=async(key,value)=>{
      await panel.getByRole('button',{name:side==='ac'?'交流电 AC':'电池 DC',exact:true}).click();
      const input=panel.locator('[data-field="performance.controls.'+side+'.'+key+'"] input');
      await input.fill(String(value));await input.dispatchEvent('change');
     };
     const states=[],{boot,ports}=runtime;
     const check=async(expected,key)=>{
      const revision=(await read()).revision;
      await page.locator('.boot-workbench footer').getByRole('button',{name:'保存配置',exact:true}).click();
      await page.waitForFunction(rev=>window.__bootMemory.document.revision===rev+1,revision);
      const doc=await read(),saved=(mode==='global'?doc.global:doc.scenes[mode].overrides).performance;
      if(mode!=='global')assert.deepEqual(doc.global.performance,seed);
      const flags=bank=>[bank.tdpValid!==false,bank.cpuValid!==false];
      assert.deepEqual(flags(saved.controls[side]),expected,key+' saved validity');
      ports.reset();
      const stop=await ports.startAppPowerWatch();
      try{
       ports.settings.extensions.bootModes=structuredClone(doc);
       const reopened=await boot.loadBootModes({editorOnly:true});
       await boot.applyBootMode(mode,reopened.document,{startup:true});
       const controls=ports.settings.performanceSchedule.controls;
       assert.deepEqual(flags(controls[side]),expected,key+' startup validity');
       assert.deepEqual(flags(controls[other]),[false,false]);
       if(expected[0])assert.equal(controls[side].tdp,side==='ac'?24:39);
       if(expected[1])assert.equal(side==='ac'?controls.ac.auto.bias:controls.dc.manual.frequencyMHz,side==='ac'?65:3200);
       states.push({key,valid:flags(controls[side]),tdp:controls[side].tdp});
      }finally{boot.cancelBootModeDeferredMouse();boot.cancelBootModeLaunches();stop();}
     };
     if(side==='ac')await change('auto.coreSplit',12);
     else await change('manual.aggressiveness',43);
     await check([false,false],'unrelated');
     if(side==='ac')await change('tdp',24);
     else await change('tdpCeiling',39);
     await check([true,false],'tdp');
     if(side==='ac')await change('auto.bias',65);
     else await change('manual.frequencyMHz',3200);
     await check([true,true],'cpu');
     return {mode,side,states};
    });
    await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
    await test('editing FPS preserves the legacy schedule controls and schemes on both power sides',height,async()=>{
     const original=await page.evaluate(()=>window.__bootMemory.document.global.performance);
     const controls=structuredClone(original.controls);
     Object.assign(controls.ac,{mode:'manual',tdp:42,tdpCeiling:58});
     controls.ac.manual.coreMode='bigOnly';
     Object.assign(controls.dc,{mode:'auto',tdp:17,tdpCeiling:24});
     Object.assign(controls.dc.auto,{coreLow:'littleOnly',coreHigh:'littleFirst',coreSplit:11});
     const powerSchemes={ac:'bestperf',dc:'besteff'};
     const legacy={schedule:{...original.schedule,configured:true,enabled:true,controls,powerSchemes,hyperThreadPolicy:'off'},frames:original.frames};
     await page.evaluate(value=>window.__bootMemory.setGlobalPerformance(value),legacy);
     await page.getByRole('button',{name:'编辑配置',exact:true}).click();
     await page.locator('[data-preview-mode="global"]').click();
     await page.locator('[data-boot-category="performance"]').click();
     const bank=page.locator('[data-boot-module="performance"]');
     const range=key=>bank.locator('[data-field="performance.'+key+'"] input');
     const ac=Number(await range('controls.ac.tdp').inputValue());
     const scheme=await bank.locator('[data-field="performance.powerSchemes.ac"] [aria-pressed="true"]').allTextContents();
     await bank.getByRole('button',{name:'电池 DC',exact:true}).click();
     const dc=Number(await range('controls.dc.tdp').inputValue());
     const fps=range('frames.dc.fps');
     await selectOption(page,bank.locator('[aria-label="帧率上限"]'),'90 FPS');
     await fps.fill('73');await fps.dispatchEvent('change');
     const before=await page.evaluate(()=>window.__bootMemory.document);
     await page.locator('.boot-workbench footer').getByRole('button',{name:'保存配置',exact:true}).click();
     await page.waitForFunction(r=>window.__bootMemory.document.revision===r+1,before.revision);
     const current=()=>page.evaluate(()=>window.__bootMemory.document);
     const first=await current(),saved=first.global.performance;
     assert.equal(saved.frames.dc.fps,73);
     assert.deepEqual(saved.schedule,legacy.schedule);
     assert.deepEqual(saved.controls??saved.schedule.controls,controls,'FPS edit replaced the saved AC/DC controls');
     assert.deepEqual(saved.powerSchemes??saved.schedule.powerSchemes,powerSchemes);
     assert.deepEqual({ac,dc,scheme},{ac:42,dc:17,scheme:['高性能']});
     assert.equal(saved.controls,undefined,'unrelated FPS edit created a new control bank');
     assert.equal(saved.powerSchemes,undefined,'unrelated FPS edit created new power schemes');
     await bank.getByRole('button',{name:'交流电 AC',exact:true}).click();
     await bank.getByRole('button',{name:'平滑',exact:true}).click();
     await page.locator('.boot-workbench footer').getByRole('button',{name:'保存配置',exact:true}).click();
     await page.waitForFunction(r=>window.__bootMemory.document.revision===r+1,first.revision);
     const second=await current();
     assert.deepEqual(second.global.performance,{...saved,powerSchemes:{ac:'bal',dc:'besteff'}});
     const {boot,ports}=runtime,outputs=[];
     for(const document of [first,second]){
      ports.reset();
      const stop=await ports.startAppPowerWatch();
      try{
       ports.settings.extensions.bootModes=structuredClone(document);
       const reopened=await boot.loadBootModes({editorOnly:true});
       await boot.applyBootMode('global',reopened.document,{startup:true});
       const applied=ports.settings.performanceSchedule;
       assert.equal(applied.controls.ac.tdp,42);
       assert.equal(applied.controls.ac.manual.coreMode,'bigOnly');
       assert.equal(applied.controls.dc.tdp,17);
       assert.equal(applied.controls.dc.auto.coreHigh,'littleFirst');
       assert.deepEqual(applied.powerSchemes,document===first?powerSchemes:{ac:'bal',dc:'besteff'});
       assert.equal(ports.settings.rtss.frameRates.dc.fps,73);
       outputs.push(applied.powerSchemes);
      }finally{boot.cancelBootModeDeferredMouse();boot.cancelBootModeLaunches();stop();}
     }
     await bank.getByRole('button',{name:'电池 DC',exact:true}).click();
     await fps.fill('0');await fps.dispatchEvent('change');
     await page.locator('.boot-workbench footer').getByRole('button',{name:'保存配置',exact:true}).click();
     await page.waitForFunction(r=>window.__bootMemory.document.revision===r+1,second.revision);
     const disabled=await current();
     const frames=disabled.global.performance.frames;
     assert.deepEqual(frames.dc,{fps:0,lastFps:73,ceiling:0});
     assert.deepEqual(frames.ac,original.frames.ac);
     return {ac,dc,scheme,fps:saved.frames.dc.fps,outputs,disabled:frames.dc};
    });
    await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
    await test('four-mode performance ceiling selects current target without saving drafts or crossing sides',height,async()=>{
     const before=await page.evaluate(()=>structuredClone(window.__bootMemory.document));
     await page.getByRole('button',{name:'编辑配置',exact:true}).click();await page.locator('.boot-workbench').waitFor();
     const modes=['global','xbox','steam','xbox-steam'],expected={},rows=[];
     const chooseMode=async mode=>{await page.locator('[data-preview-mode="'+mode+'"]').click();await page.locator('[data-boot-category="performance"]').click();};
     const chooseSide=async side=>{await page.locator('.boot-power-side').getByRole('button',{name:side==='ac'?'交流电 AC':'电池 DC',exact:true}).click();};
     const range=(side,key)=>page.locator('[data-field="performance.'+key.replace('{side}',side)+'"] input');
     const setRange=async(input,value)=>{await input.fill(String(value));await input.dispatchEvent('change');await page.evaluate(()=>new Promise(requestAnimationFrame));};
     for(const [index,mode]of modes.entries()){
      await chooseMode(mode);
      if(mode!=='global'){
       const module=page.locator('[data-boot-module="performance"]');
       assert.equal(await range('ac','controls.{side}.tdpCeiling').isEnabled(),true,'Editing a followed value creates a per-mode draft');
       await module.getByRole('button',{name:'单独设置',exact:true}).click();
      }
      expected[mode]={};
      for(const side of ['ac','dc']){
       await chooseSide(side);
       const tdp=range(side,'controls.{side}.tdp'),ceiling=range(side,'controls.{side}.tdpCeiling');
       await setRange(tdp,27);
       const final=side==='ac'?45+index:35+index;
       for(const limit of [50,30,final]){
        await setRange(ceiling,limit);
        assert.equal(Number(await ceiling.inputValue()),limit);
        assert.equal(Number(await tdp.inputValue()),limit,'Chosen TDP ceiling becomes current target in '+mode+' '+side);
       }
       const savedLimit=Number(await ceiling.inputValue());
       await setRange(tdp,29);assert.equal(Number(await ceiling.inputValue()),savedLimit,'Direct target edits must not move the ceiling');
       const frames=range(side,'frames.{side}.fps');
       for(const fps of [60,0,90]){await setRange(frames,fps);assert.equal(Number(await frames.inputValue()),fps);}
       expected[mode][side]={tdp:29,ceiling:final,fps:90};
       rows.push({mode,side,selectedCeilings:[50,30,final],targetAfterDirectEdit:29,frameTargets:[60,0,90]});
      }
      await chooseSide('ac');
      const ceiling=range('ac','controls.{side}.tdpCeiling'),tdp=range('ac','controls.{side}.tdp');
      const oldCeiling=await ceiling.inputValue(),oldTdp=await tdp.inputValue();
      await focus(page,ceiling);await command(page,'confirm');await command(page,'slider-increase');await command(page,'back');
      assert.equal(await ceiling.inputValue(),oldCeiling);assert.equal(await tdp.inputValue(),oldTdp,'B restores both ceiling and coupled target');
     }
     assert.deepEqual(await page.evaluate(()=>window.__bootMemory.document),before,'Only explicit save may write a four-mode draft');
     assert.equal(await page.evaluate(()=>window.__bootMemory.calls.filter(c=>c.op==='save').length),0);
     for(const mode of modes){await chooseMode(mode);for(const side of ['ac','dc']){await chooseSide(side);const e=expected[mode][side];assert.equal(Number(await range(side,'controls.{side}.tdpCeiling').inputValue()),e.ceiling);assert.equal(Number(await range(side,'controls.{side}.tdp').inputValue()),e.tdp);}}
     const revision=before.revision;
     await page.locator('.boot-workbench footer').getByRole('button',{name:'保存配置',exact:true}).click();
     await page.waitForFunction(r=>window.__bootMemory.document.revision>r,revision);
     const saved=await page.evaluate(()=>structuredClone(window.__bootMemory.document));
     assert.equal(await page.evaluate(()=>window.__bootMemory.calls.filter(c=>c.op==='save').length),1);
     for(const mode of modes){const performance=mode==='global'?saved.global.performance:saved.scenes[mode].overrides.performance;for(const side of ['ac','dc']){const e=expected[mode][side];assert.equal(performance.controls[side].tdp,e.tdp);assert.equal(performance.controls[side].tdpCeiling,e.ceiling);assert.equal(performance.frames[side].fps,e.fps);}}
     for(const key of Object.keys(before.global))if(key!=='performance')assert.deepEqual(saved.global[key],before.global[key],'Unrelated global module '+key);
     await page.locator('[data-boot-close]').click();await page.locator('.boot-workbench').waitFor({state:'detached'});
     await page.getByRole('button',{name:'编辑配置',exact:true}).click();await page.locator('.boot-workbench').waitFor();
     for(const mode of modes){await chooseMode(mode);for(const side of ['ac','dc']){await chooseSide(side);assert.equal(Number(await range(side,'controls.{side}.tdpCeiling').inputValue()),expected[mode][side].ceiling);assert.equal(Number(await range(side,'controls.{side}.tdp').inputValue()),expected[mode][side].tdp);}}
     return {rows,oneExplicitSave:true,reopened:true,hardwareWrites:0};
    });
    await page.close();continue;
   }
   if(fanCommonOnly){
   if(!fanCommonEditorOnly)await test('common startup fan remains gamepad reachable and saves only the common preference',height,async()=>{
    const fan=page.getByRole('switch',{name:'风扇控制',exact:true}),above=page.getByRole('switch',{name:'允许手柄打开 Game Bar',exact:true}),below=page.getByRole('switch',{name:'RTSS 监控',exact:true});
    await fan.waitFor();await focus(page,above);await command(page,'nav-down');assert.equal(await fan.evaluate(el=>el===document.activeElement),true);
    await command(page,'nav-down');assert.equal(await below.evaluate(el=>el===document.activeElement),true);await command(page,'nav-up');assert.equal(await fan.evaluate(el=>el===document.activeElement),true);
    const before=await page.evaluate(()=>window.__bootMemory.document),initial=await fan.getAttribute('aria-checked');
    await command(page,'confirm');await page.waitForFunction(initial=>document.querySelector('[aria-label="风扇控制"]').getAttribute('aria-checked')!==initial,initial);
    const writes=await page.evaluate(()=>window.__bootMemory.nativeCalls.filter(c=>c.op==='common.write.settings'&&'fanControl' in c.value.value));
    assert.deepEqual(writes,[{op:'common.write.settings',value:{section:'startupDesired',value:{fanControl:initial!=='true'}}}]);assert.deepEqual(await page.evaluate(()=>window.__bootMemory.document),before);
    await shot(page,height+'-common-fan');return {commonOnly:true,gamepadVerticalNeighbors:true,modeDocumentUnchanged:true};
   });
   await test('all four mode editors omit fan choices and retain natural field navigation',height,async()=>{
    const edit=page.getByRole('button',{name:'编辑配置',exact:true});await focus(page,edit);await command(page,'confirm');await page.locator('.boot-workbench').waitFor();
    const results=[];
    for(const id of ['global','xbox','steam','xbox-steam']){
     await focus(page,page.locator('[data-preview-mode="'+id+'"]'));await command(page,'confirm');
     const category=page.locator('[data-boot-category="performance"]');await focus(page,category);await command(page,'confirm');
     assert.deepEqual(await page.locator('[data-boot-module]').evaluateAll(nodes=>nodes.map(el=>el.dataset.bootModule)),['performance','charge']);
     assert.equal(await page.locator('.boot-workbench').getByText(/风扇/).count(),0);assert.equal(await page.locator('[data-boot-module="fan"]').count(),0);
     if(id!=='global')for(const module of ['performance','charge']){const own=page.locator('[data-boot-module="'+module+'"]').getByRole('button',{name:'单独设置',exact:true});await focus(page,own);await command(page,'confirm');}
     results.push({id,...await auditRows(page,height,'performance',id)});
    }
    await shot(page,height+'-four-modes-no-fan');return {modes:results,removedFanControls:true};
   });
   await page.close();continue;
  }
   const sidebarStatus=async()=>{
   await test('sidebar keeps controller and mouse statuses in their own routes without duplicate icons or navigation changes',height,async()=>{
   await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
   const evidence=await page.evaluate(async()=>{
    const items=[...document.querySelectorAll('.nav-items .nav-item')],controller=items.find(x=>x.querySelector('.nav-controller-status')),mouse=items.find(x=>x.querySelector('.mouse-status-icon'));
    if(!controller||!mouse)throw Error('Controller and touch mouse must each retain a navigation entry');
    const glyph=controller.querySelector('.app-icon'),label=mouse.querySelector('.nav-label').textContent.trim();
    const base={mode:'on',on:true,stateKnown:true,provider:'ymcc',controlAllowed:true,mappingVerified:false,verification:'process-liveness',scene:'desktop',pending:false,ok:true,sequence:1,policyReason:''};
    window.__bootAcceptMouseMode(base);await new Promise(resolve=>requestAnimationFrame(resolve));const on=mouse.querySelector('.mouse-status-icon').dataset.mouseIconState;
    window.__bootAcceptMouseMode({...base,mode:'off',on:false,provider:'steam',controlAllowed:false,stateKnown:false,sequence:2});await new Promise(resolve=>requestAnimationFrame(resolve));
    return {on,steam:mouse.querySelector('.mouse-status-icon').dataset.mouseIconState,controllerUnchanged:controller.querySelector('.app-icon')===glyph,controllerLabel:controller.textContent.trim(),mouseLabelUnchanged:mouse.querySelector('.nav-label').textContent.trim()===label,controllerIcons:controller.querySelectorAll('.app-icon').length,mouseIcons:mouse.querySelectorAll('.mouse-status-icon').length,ignored:controller.hasAttribute('data-gp-ignore')&&mouse.hasAttribute('data-gp-ignore')};
   });
   assert.equal(evidence.on,'on');assert.equal(evidence.steam,'sd');assert.equal(evidence.controllerLabel,'手柄控制');assert.equal(evidence.controllerIcons,1);assert.equal(evidence.mouseIcons,1);assert(evidence.controllerUnchanged&&evidence.mouseLabelUnchanged&&evidence.ignored);return evidence;
  });
  };
  if(sidebarStatusOnly){await sidebarStatus();await page.close();continue;}
  if(overlayStartupOnly){
   await test('Steam overlay startup defaults ON and explicit OFF uses shared settings read, saves only the explicit preference and stays above fan',height,async()=>{
    const overlay=page.getByRole('switch',{name:'游戏中启用 Steam 界面',exact:true}),fan=page.getByRole('switch',{name:'风扇控制',exact:true});
    await overlay.waitFor();await page.waitForFunction(()=>!document.querySelector('[aria-label="游戏中启用 Steam 界面"]')?.disabled);
    assert.equal(await overlay.getAttribute('aria-checked'),'true');
    const before=await page.evaluate(()=>window.__bootMemory.nativeCalls.filter(c=>c.op.startsWith('common.write.')));assert.deepEqual(before,[]);
    const a=await overlay.boundingBox(),b=await fan.boundingBox();assert(a&&b&&a.y<b.y,'overlay must precede fan');
    await focus(page,overlay);await command(page,'confirm');await page.waitForFunction(()=>document.querySelector('[aria-label="游戏中启用 Steam 界面"]')?.getAttribute('aria-checked')==='false');
    let writes=await page.evaluate(()=>window.__bootMemory.nativeCalls.filter(c=>c.op.startsWith('common.write.')));assert.deepEqual(writes,[{op:'common.write.settings',value:{section:'startupDesired',value:{steamOverlayOnBoot:false}}}]);
    await page.evaluate(()=>window.__bootRemountPower());await page.waitForFunction(()=>document.querySelector('[aria-label="游戏中启用 Steam 界面"]')?.getAttribute('aria-checked')==='false');
    const current=page.getByRole('switch',{name:'游戏中启用 Steam 界面',exact:true}),gameBar=page.getByRole('switch',{name:'允许手柄打开 Game Bar',exact:true});await focus(page,current);await command(page,'nav-down');assert.equal(await gameBar.evaluate(el=>el===document.activeElement),true);await command(page,'nav-down');assert.equal(await fan.evaluate(el=>el===document.activeElement),true);await command(page,'nav-up');assert.equal(await gameBar.evaluate(el=>el===document.activeElement),true);await command(page,'nav-up');assert.equal(await current.evaluate(el=>el===document.activeElement),true);
    await command(page,'confirm');await page.waitForFunction(()=>document.querySelector('[aria-label="游戏中启用 Steam 界面"]')?.getAttribute('aria-checked')==='true');
    writes=await page.evaluate(()=>window.__bootMemory.nativeCalls.filter(c=>c.op.startsWith('common.write.')));assert.equal(writes.length,2);assert.deepEqual(writes[1].value,{section:'startupDesired',value:{steamOverlayOnBoot:true}});
    await shot(page,height+'-Steam-overlay-startup');return {gamepad:true,remountPreservesPreference:true,runtimeSteamCalls:0,sharedRead:true};
   });
   await test('common startup Game Bar toggle writes Windows, remembers choice and keeps every subtitle visible and aligned',height,async()=>{
    const gameBar=page.getByRole('switch',{name:'允许手柄打开 Game Bar',exact:true});assert.equal(await gameBar.getAttribute('aria-checked'),'false');
    await focus(page,gameBar);await command(page,'confirm');await page.waitForFunction(()=>document.querySelector('[aria-label="允许手柄打开 Game Bar"]')?.getAttribute('aria-checked')==='true');
    const changed=await page.evaluate(()=>window.__bootMemory.nativeCalls.filter(c=>c.op==='common.write.registry'||c.op==='common.write.settings'&&'gameBarControllerOnBoot' in c.value.value));
    assert.deepEqual(changed,[{op:'common.write.settings',value:{section:'startupDesired',value:{gameBarControllerOnBoot:true}}},{op:'common.write.registry',value:{root:'HKCU',path:'Software\\Microsoft\\GameBar',name:'UseNexusForGameBarEnabled',value:1}}]);
    await page.evaluate(()=>window.__bootRemountPower());await page.waitForFunction(()=>document.querySelector('[aria-label="允许手柄打开 Game Bar"]')?.getAttribute('aria-checked')==='true');
    const current=page.getByRole('switch',{name:'允许手柄打开 Game Bar',exact:true});await focus(page,current);await command(page,'confirm');await page.waitForFunction(()=>document.querySelector('[aria-label="允许手柄打开 Game Bar"]')?.getAttribute('aria-checked')==='false');
    const expected=['YeManCC野蛮系统控制中心','全局桌面模式','游戏中启用 Steam 界面','允许手柄打开 Game Bar','风扇控制','RTSS 监控','能源之星','清理一次内存','网络加速','硬件加速GPU计划'];
    const layout=await page.locator('[data-boot-startup-group="services"] .toggle-row').evaluateAll(rows=>rows.map(el=>{const desc=el.querySelector('.toggle-desc'),s=getComputedStyle(desc),button=el.querySelector('[role="switch"]'),r=el.getBoundingClientRect(),b=button.getBoundingClientRect();return {label:button.getAttribute('aria-label'),description:desc.textContent.trim(),display:s.display,fontSize:s.fontSize,lineHeight:s.lineHeight,color:s.color,aligned:Math.abs((b.top+b.height/2)-(r.top+r.height/2))<1,inside:b.right<=r.right+1};}));
    assert.deepEqual(layout.map(x=>x.label),expected);for(const row of layout){assert(row.description.length>0);assert.equal(row.display,'block');assert.equal(row.fontSize,layout[0].fontSize);assert.equal(row.color,layout[0].color);assert(row.aligned&&row.inside);}
    for(let i=0;i<expected.length;i++){
     const item=page.getByRole('switch',{name:expected[i],exact:true});await focus(page,item);
     if(i+1<expected.length){await command(page,'nav-down');assert.equal(await page.getByRole('switch',{name:expected[i+1],exact:true}).evaluate(el=>el===document.activeElement),true,'down '+expected[i]);}
     await focus(page,item);if(i>0){await command(page,'nav-up');assert.equal(await page.getByRole('switch',{name:expected[i-1],exact:true}).evaluate(el=>el===document.activeElement),true,'up '+expected[i]);}
    }
    await focus(page,page.getByRole('switch',{name:'网络加速',exact:true}));const visible=await page.evaluate(()=>{const el=document.activeElement,r=el.getBoundingClientRect(),p=el.closest('.integrated-scroll')||el.closest('.app-content'),pr=p.getBoundingClientRect();return r.top>=pr.top-1&&r.bottom<=pr.bottom+1;});assert(visible,'scrolled focused switch must be fully visible');
    const writeCount=await page.evaluate(()=>window.__bootMemory.nativeCalls.filter(c=>c.op.startsWith('common.write.')).length);
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('game-bar-controller-startup:changed',{detail:{enabled:'true'}})));assert.equal(await current.getAttribute('aria-checked'),'false');
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('game-bar-controller-startup:changed',{detail:{enabled:true}})));await page.waitForFunction(()=>document.querySelector('[aria-label="允许手柄打开 Game Bar"]')?.getAttribute('aria-checked')==='true');
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('game-bar-controller-startup:changed',{detail:{enabled:false}})));await page.waitForFunction(()=>document.querySelector('[aria-label="允许手柄打开 Game Bar"]')?.getAttribute('aria-checked')==='false');
    assert.equal(await page.evaluate(()=>window.__bootMemory.nativeCalls.filter(c=>c.op.startsWith('common.write.')).length),writeCount,'receipt display must not write back Windows');
    await command(page,'back');await shot(page,height+'-common-startup-subtitles');return {actualGamepadEngine:true,windowsValues:[1,0],rows:layout,remountPreserved:true,lateStartupReceiptReconciledWithoutWrite:true};
   });await page.close();continue;
  }

  if(externalPriorityOnly){
   await test('global external priority has no mode-owned switch; remaining fields use actual engine',height,async()=>{
    const rows=[];
    for(const [index,id] of ['global','xbox','steam','xbox-steam'].entries()){
     await page.goto(origin+'/');await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button')?.disabled);
     const mode=page.locator('.boot-mode-cards button').nth(index);await focus(page,mode);await command(page,'confirm');
     const edit=page.getByRole('button',{name:'编辑配置',exact:true});await focus(page,edit);await command(page,'confirm');await page.waitForSelector('.boot-workbench');
     const category=page.locator('[data-boot-category="input"]');await focus(page,category);await command(page,'confirm');
     assert.equal(await page.getByRole('switch',{name:'外置优先',exact:true}).count(),0);
     assert.equal(await page.locator('[data-field="input.ownership.externalControllerPriority"]').count(),0);
     if(index>0){const own=page.locator('[data-boot-module="input"]').getByRole('button',{name:'单独设置',exact:true});await focus(page,own);await command(page,'confirm');}
     const persona=page.locator('[data-field="input.persona"] button').first();assert.equal(await persona.isDisabled(),false);
     await focus(page,persona);await command(page,'confirm');await page.getByRole('listbox').waitFor();await command(page,'back');await page.getByRole('listbox').waitFor({state:'detached'});
     assert.equal(await persona.evaluate(el=>document.activeElement===el),true);
     rows.push({id,...await auditRows(page,height,'input',id)});
     await shot(page,height+'-'+id+'-global-external-priority');
     const save=page.getByRole('button',{name:'保存预设',exact:true});
     if(!await save.isDisabled()){const revision=await page.evaluate(()=>window.__bootMemory.document.revision);await focus(page,save);await command(page,'confirm');await page.waitForFunction(revision=>window.__bootMemory.document.revision>revision,revision);}
     await command(page,'back');await page.locator('.boot-workbench').waitFor({state:'detached'});
    }
    return {modes:rows,removedModeSwitch:true};
   });
   await page.close();continue;
  }
  if(sleepGuardOnly){
   await test('shared sleep is absent from all four editors; remaining controls preserve directional focus',height,async()=>{
    await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button')?.disabled);
    const edit=page.getByRole('button',{name:'编辑配置',exact:true});await focus(page,edit);await command(page,'confirm');await page.waitForSelector('.boot-workbench');
    const rail=page.locator('.boot-workbench [data-boot-category]');
    const isFocused=locator=>locator.evaluate(el=>el===document.activeElement);
    for(const id of ['global','xbox','steam','xbox-steam']){
     await focus(page,page.locator(`[data-preview-mode="${id}"]`));await command(page,'confirm');
     assert.deepEqual(await rail.evaluateAll(nodes=>nodes.map(node=>node.dataset.bootCategory)),['performance','optimization','input','touch','steam','display']);
     await focus(page,rail.first());
     for(let i=1;i<6;i++){await command(page,'nav-down');assert(await isFocused(rail.nth(i)),`${id}: down ${i}`);}
     await command(page,'nav-down');assert(await isFocused(rail.last()),`${id}: bottom rail boundary`);
     await command(page,'nav-right');assert(await page.locator('.boot-workbench [data-boot-module] :focus').count(),`${id}: enter display controls`);
     await command(page,'nav-left');assert(await isFocused(rail.last()),`${id}: return from controls`);
     for(let i=4;i>=0;i--){await command(page,'nav-up');assert(await isFocused(rail.nth(i)),`${id}: up ${i}`);}
    }
    await shot(page,height+'-shared-sleep-outside-editor');
    await command(page,'back');await page.waitForSelector('.boot-workbench',{state:'detached'});
    assert(await isFocused(edit));
    return {modeCount:4,categories:6,railUpDown:true,railFieldLeftRight:true,backRestoredFocus:true,formalEngine:true};
   });
   await page.close();continue;
  }
  const waitVideo=async(selector='.boot-main-image video')=>{
   await page.waitForFunction(selector=>{const v=document.querySelector(selector);return v?.readyState>=2&&!v.paused&&v.currentTime>.03;},selector);
   return page.locator(selector);
  };
  const videoState=()=>page.evaluate(()=>Array.from(document.querySelectorAll('.boot-mode-media video')).map(v=>({mode:v.parentElement.dataset.bootPreview,src:v.getAttribute('src'),paused:v.paused,readyState:v.readyState,currentTime:v.currentTime,playing:!v.paused&&!!v.getAttribute('src')})));
  await test('four MP4s decode, advance and loop in the actual current preview without adding gamepad targets',height,async()=>{
   const expected=[['global','mode-01-global',65/24],['xbox','mode-02-xbox',174/24],['steam','mode-03-steam',142/24],['xbox-steam','mode-04-steam-xbox',86/24]], evidence=[];
   await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button')?.disabled);
   for(let index=0;index<expected.length;index++){
    const [mode,file,duration]=expected[index];const button=page.locator('.boot-mode-cards button').nth(index);await focus(page,button);await command(page,'confirm');
    const video=await waitVideo();const actual=await video.evaluate(v=>({src:v.getAttribute('src'),width:v.videoWidth,height:v.videoHeight,duration:v.duration,loop:v.loop,muted:v.muted,autoplay:v.autoplay,inline:v.playsInline,controls:v.controls,tabIndex:v.tabIndex,fit:getComputedStyle(v).objectFit,decodedFrames:v.getVideoPlaybackQuality().totalVideoFrames}));
    assert.equal(actual.src,'/boot-modes/'+file+'.mp4');assert.equal(actual.width,960);assert.equal(actual.height,540);assert(Math.abs(actual.duration-duration)<.08);assert(actual.loop&&actual.muted&&actual.autoplay&&actual.inline);assert.equal(actual.controls,false);assert.equal(actual.tabIndex,-1);assert.equal(actual.fit,'cover');assert(actual.decodedFrames>0,'Preview must decode video frames');
    const before=await video.evaluate(v=>v.currentTime);await page.waitForFunction(t=>document.querySelector('.boot-main-image video').currentTime>t+.1,before);
    await video.evaluate(v=>{v.currentTime=v.duration-.12;});await page.waitForFunction(()=>{const v=document.querySelector('.boot-main-image video');return !v.paused&&v.currentTime<.9;});
    const response=await page.request.get(origin+'/boot-modes/'+file+'.mp4');assert.equal(response.status(),200);assert.equal(response.headers()['content-type'],'video/mp4');
    assert.equal((await videoState()).filter(v=>v.playing).length,1);assert.equal(await page.evaluate(()=>window.__bootGamepad.focusables().some(el=>el.tagName==='VIDEO')),false);
    evidence.push({mode,...actual,fullResponsePlayable:true,loopObserved:true});await shot(page,height+'-mp4-'+mode);
   }
   return {media:evidence};
  });
  await test('editor owns the only playing MP4 and returns playback and focus to the overview',height,async()=>{
   const old=await page.locator('.boot-main-image video').elementHandle();const edit=page.getByRole('button',{name:'编辑配置',exact:true});await focus(page,edit);await command(page,'confirm');await page.waitForSelector('.boot-workbench');await waitVideo('.boot-workbench-image video');
   assert.deepEqual(await old.evaluate(v=>({paused:v.paused,source:v.getAttribute('src')})),{paused:true,source:null});assert.equal((await videoState()).filter(v=>v.playing).length,1);
   const card=page.locator('.preview-editor-modes button').nth(0);await focus(page,card);await command(page,'confirm');await waitVideo('.boot-workbench-image video');assert.equal(await page.locator('.boot-workbench-image video').getAttribute('src'),'/boot-modes/mode-01-global.mp4');
   const removed=await page.locator('.boot-workbench-image video').elementHandle();await command(page,'back');await page.locator('.boot-workbench').waitFor({state:'detached'});await waitVideo();assert.deepEqual(await removed.evaluate(v=>({paused:v.paused,source:v.getAttribute('src')})),{paused:true,source:null});assert.equal((await videoState()).filter(v=>v.playing).length,1);assert.equal(await edit.evaluate(el=>el===document.activeElement),true);return {singleDecoderOwner:true,focusReturned:true};
  });
  await test('native hidden, minimized, document hidden and offscreen previews release MP4 and resume only when visible',height,async()=>{
   const evidence=[];for(const hidden of ['ipc:window.hidden','ipc:window.minimized']){
    await page.evaluate(name=>window.dispatchEvent(new Event(name)),hidden);await page.waitForFunction(()=>[...document.querySelectorAll('.boot-mode-media video')].every(v=>v.paused&&!v.hasAttribute('src')));evidence.push({event:hidden,state:await videoState()});await page.evaluate(()=>window.dispatchEvent(new Event('ipc:window.shown')));await waitVideo();
   }
   await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));});await page.waitForFunction(()=>!document.querySelector('.boot-main-image video').hasAttribute('src'));
   await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));});await waitVideo();
   await page.locator('.boot-main-image').evaluate(el=>el.style.display='none');await page.waitForFunction(()=>!document.querySelector('.boot-main-image video').hasAttribute('src'));await page.locator('.boot-main-image').evaluate(el=>el.style.display='');await waitVideo();return {events:evidence,documentVisibility:true,intersection:true};
  });
  await test('KeepAlive route deactivation and component replacement release detached video sources',height,async()=>{
   const retained=await page.locator('.boot-main-image video').elementHandle();await page.evaluate(()=>window.__bootShowPower(false));await page.waitForSelector('[data-boot-other-route]',{state:'attached'});assert.deepEqual(await retained.evaluate(v=>({paused:v.paused,source:v.getAttribute('src')})),{paused:true,source:null});await page.evaluate(()=>window.__bootShowPower(true));await waitVideo();
   const removed=await page.locator('.boot-main-image video').elementHandle();await page.evaluate(()=>window.__bootRemountPower());await page.waitForSelector('.boot-mode-cards');await waitVideo();assert.deepEqual(await removed.evaluate(v=>({paused:v.paused,source:v.getAttribute('src')})),{paused:true,source:null});return {routePause:true,routeResume:true,unmountRelease:true};
  });
  await test('rapid mode switches never leave old or hidden MP4s playing',height,async()=>{
   await page.evaluate(()=>{const buttons=document.querySelectorAll('.boot-mode-cards button');for(let round=0;round<6;round++)for(const button of buttons)button.click();});await waitVideo();assert.equal(await page.locator('.boot-main-image video').getAttribute('src'),'/boot-modes/mode-04-steam-xbox.mp4');assert.equal((await videoState()).filter(v=>v.playing).length,1);return {modeChanges:24,playing:await videoState()};
  });
  await test('missing or invalid video falls back to its poster, and missing poster keeps a visible label',height,async()=>{
   const route='**/boot-modes/mode-04-steam-xbox.mp4';for(const failure of ['missing','invalid']){
    await page.route(route,r=>r.fulfill({status:failure==='missing'?404:200,contentType:'video/mp4',body:failure==='missing'?'Not found':'not a video'}));await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');await page.locator('.boot-mode-cards button').nth(3).click();await page.waitForSelector('.boot-main-image [data-boot-playback="poster"]');assert.equal(await page.locator('.boot-main-image img').evaluate(v=>v.complete&&v.naturalWidth>0),true);assert.equal((await videoState()).filter(v=>v.playing).length,0);await page.unroute(route);
   }
   const poster='**/boot-modes/mode-04-steam-xbox.jpg';await page.route(route,r=>r.fulfill({status:404,body:'Not found'}));await page.route(poster,r=>r.fulfill({status:404,body:'Not found'}));await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');await page.locator('.boot-mode-cards button').nth(3).click();await page.waitForSelector('.boot-main-image .boot-mode-media-fallback');assert.match(await page.locator('.boot-main-image .boot-mode-media-fallback').innerText(),/Steam/);await page.unroute(route);await page.unroute(poster);await page.goto(origin+'/');await waitVideo();return {http404:true,decodeFailure:true,posterFailureLabel:true};
  });
  await test('autoplay rejection keeps a poster without retry loops or unhandled errors',height,async()=>{
   await page.evaluate(()=>{const original=HTMLMediaElement.prototype.play;window.__bootOriginalPlay=original;window.__bootRejectedPlays=0;HTMLMediaElement.prototype.play=function(){if(this.classList.contains('boot-mode-video')){window.__bootRejectedPlays++;return Promise.reject(new DOMException('Fixture blocked autoplay','NotAllowedError'));}return original.call(this);};window.__bootRemountPower();});await page.waitForSelector('.boot-main-image [data-boot-playback="poster"]');const rejected=await page.evaluate(()=>window.__bootRejectedPlays);assert.equal(rejected,1);assert.equal((await videoState()).filter(v=>v.playing).length,0);await page.evaluate(()=>{HTMLMediaElement.prototype.play=window.__bootOriginalPlay;window.__bootRemountPower();});await waitVideo();return {rejectedPlayCalls:rejected,posterVisible:true};
  });
  await test('held overview keeps cover and modes visible; completion preserves header, selected mode and scroll',height,async()=>{
   await page.evaluate(()=>{window.__bootMemory.holdNextOverviewRead=true;window.__bootRemountPower();});
   await page.waitForFunction(()=>!!window.__bootMemory.releaseOverviewRead);
   await page.waitForSelector('.boot-mode-cards');assert.equal(await page.locator('.boot-main-image').count(),1);
   assert.equal(await page.getByRole('button',{name:'编辑配置',exact:true}).isDisabled(),true);
   await page.locator('.boot-mode-cards button').nth(2).click();
   const geometry=()=>page.evaluate(()=>{const c=document.querySelector('.app-content'),heading=document.querySelector('.boot-heading');return {scroll:c.scrollTop,headingTop:heading.getBoundingClientRect().top,contentTop:c.getBoundingClientRect().top,commonTop:document.querySelector('.boot-common-startup').getBoundingClientRect().top};});
   const before=await geometry();await page.evaluate(()=>window.__bootMemory.releaseOverviewRead());
   await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button').disabled);
   const after=await geometry();assert.equal(after.scroll,before.scroll);assert(Math.abs(after.commonTop-before.commonTop)<2);assert(after.headingTop>=after.contentTop);
   assert.equal(await page.locator('.boot-mode-cards button').nth(2).getAttribute('aria-pressed'),'true');
   await page.evaluate(()=>{const c=document.querySelector('.app-content');c.scrollTop=c.scrollHeight;});
   const common=page.locator('.boot-common-startup button').first();await focus(page,common);
   const returned=await page.evaluate(()=>{for(let n=0;n<32&&!document.activeElement?.closest('.boot-mode-cards');n++)window.__bootGamepad.move(0,-1);return !!document.activeElement?.closest('.boot-mode-cards');});
   assert.equal(returned,true);const backAtTop=await geometry();assert.equal(backAtTop.scroll,0);assert(backAtTop.headingTop>=backAtTop.contentTop); 
   await shot(page,height+'-stable-overview');return {pendingFrameVisible:true,before,after,choicePreserved:true};
  });
  await test('first setup captures device state only on explicit boot save; failed capture never writes a partial scene',height,async()=>{
   await page.goto(origin+'/');await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button').disabled);
   await page.evaluate(()=>{window.__bootMemory.requiresCapture=true;});await page.evaluate(()=>window.__bootRemountPower());
   await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button').disabled);
   await page.evaluate(()=>{window.__bootMemory.holdNextEditorRead=true;window.__bootMemory.failNextEditorRead=true;});
   const action=page.getByRole('button',{name:'设为开机模式',exact:true});await action.click();await page.waitForFunction(()=>!!window.__bootMemory.releaseEditorRead);
   assert.equal(await page.locator('.boot-main-image').count(),1);assert.equal(await page.evaluate(()=>window.__bootMemory.calls.filter(x=>x.op==='choose').length),0);
   await page.evaluate(()=>window.__bootMemory.releaseEditorRead());await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button').disabled);
   assert.equal(await page.evaluate(()=>window.__bootMemory.calls.filter(x=>x.op==='choose').length),0);
   await action.click();await page.waitForFunction(()=>window.__bootMemory.calls.some(x=>x.op==='choose'));
   assert.equal(await page.evaluate(()=>window.__bootMemory.editorReads),2);
   // Saving a complete first document must retire the unsaved overview's
   // capture flag. A subsequent selection should work even if hardware is busy.
   await page.goto(origin+'/');await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button').disabled);
   await page.evaluate(()=>{window.__bootMemory.requiresCapture=true;});await page.evaluate(()=>window.__bootRemountPower());
   await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button').disabled);
   await page.locator('[data-app-module="audioOptimization"] button[aria-pressed]').last().click();
   await page.waitForFunction(()=>window.__bootMemory.document.global.audioOptimization.enabled===true);
   const xbox=page.locator('.boot-mode-cards button').nth(1);
   await page.evaluate(()=>{document.querySelector('.app-content').scrollTop=55;});
   await xbox.click();
   assert.equal(await xbox.getAttribute('aria-pressed'),'true','pointer focus must not scroll the card away before click');
   assert.equal(await page.evaluate(()=>document.querySelector('.app-content').scrollTop),0);
   await page.evaluate(()=>{window.__bootMemory.failNextEditorRead=true;});
   await action.click();
   await page.waitForFunction(()=>window.__bootMemory.calls.some(x=>x.op==='choose')||!window.__bootMemory.failNextEditorRead);
   assert.equal(await page.evaluate(()=>window.__bootMemory.editorReads),0);
   assert.equal(await page.evaluate(()=>window.__bootMemory.calls.filter(x=>x.op==='choose').length),1);
   assert.equal(await page.evaluate(()=>window.__bootMemory.document.boot),'xbox');
   return {noPartialWrite:true,explicitCaptureRetried:true,firstCommonSaveRetiresCapture:true,scrolledPointerChoice:true};
  });
  await sidebarStatus();
  await page.goto(origin+'/');await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button').disabled);
  await test('Steam 3/4 default virtual output OFF and standalone Steam special keys ON',height,async()=>{
   const evidence=[];
   for(const [index,id]of [[2,'steam'],[3,'xbox-steam']]){
    await page.goto(origin+'/');await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button').disabled);
    await page.evaluate(()=>window.__bootMemory.connections=[{label:'Steam',connected:true}]);
    const previous=await page.evaluate(()=>({current:window.__bootMemory.document.current,active:window.__bootMemory.document.activeSnapshot}));
    const mode=page.locator('.boot-mode-cards button').nth(index);await focus(page,mode);await command(page,'confirm');assert.equal(await page.locator('.boot-summary span').first().locator('b').innerText(),'关闭');
    const choose=page.getByRole('button',{name:'设为开机模式',exact:true});await focus(page,choose);await command(page,'confirm');await page.waitForFunction(id=>window.__bootMemory.document.boot===id,id);
    assert.equal(await page.locator('[data-gp-modal="boot-mode-connection"]').count(),0);assert.equal(await page.evaluate(()=>window.__bootMemory.connectionQueries),1);
    assert.deepEqual(await page.evaluate(()=>({current:window.__bootMemory.document.current,active:window.__bootMemory.document.activeSnapshot})),previous);
    const edit=page.getByRole('button',{name:'编辑配置',exact:true});await focus(page,edit);await command(page,'confirm');await page.waitForSelector('.boot-workbench');
    await page.locator('[data-boot-category="input"]').click();const dropdown=page.locator('[data-field="input.persona"] button').first();assert.match(await dropdown.innerText(),/关闭虚拟手柄/);assert.equal(await dropdown.isDisabled(),true);assert.equal(await page.locator('[data-boot-module="input"]').getByRole('button',{name:'跟随全局',exact:true}).getAttribute('aria-pressed'),'true');
    await page.locator('[data-boot-category="touch"]').click();const module=page.locator('[data-boot-module="touch"]');assert.equal(await module.getByRole('button',{name:'单独设置',exact:true}).getAttribute('aria-pressed'),'true');
    const profile=await page.evaluate(id=>window.__bootMemory.document.scenes[id].overrides.touch.profiles.disabled,id);
    assert.equal(profile.masterEnabled,true);assert.equal(profile.enabled,false);assert.equal(profile.layout,'off');assert.equal(profile.standaloneSpecialMode,'steamdeck');assert.equal(profile.specialMask,0);
    const master=module.getByRole('switch').first();assert.equal(await master.getAttribute('aria-checked'),'true');const special=module.getByRole('button',{name:'专用按键组合',exact:true});assert.match(await special.innerText(),/开启Steam全部/);await focus(page,special);await command(page,'confirm');await page.locator('[role="listbox"]').waitFor();assert.match(await page.locator('[role="listbox"]').getByRole('option',{selected:true}).innerText(),/开启Steam全部/);await command(page,'back');await page.locator('[role="listbox"]').waitFor({state:'detached'});assert.equal(await special.evaluate(el=>el===document.activeElement),true);
    await auditRows(page,height,'Standalone Steam touch controls',id);await shot(page,height+'-'+id+'-standalone-steam-touch');
    evidence.push({id,noConnectionGate:true,defaultPersona:'disabled',touch:profile,currentUntouched:true});
   }
   return {modes:evidence};
  });
  await page.goto(origin+'/');await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button').disabled);
  await test('common desktop startup defaults ON after YeManCC; gamepad OFF survives page remount',height,async()=>{
   const service=page.locator('[data-boot-startup-group="services"]'),labels=await service.locator('.toggle-label').allTextContents();
   const center=service.getByText('YeManCC野蛮系统控制中心',{exact:true}),desktop=service.getByText('全局桌面模式',{exact:true});await center.waitFor();await desktop.waitFor();
   const ordered=await service.evaluate(el=>{const text=el.textContent;return text.indexOf('YeManCC野蛮系统控制中心')<text.indexOf('全局桌面模式')&&text.indexOf('全局桌面模式')<text.indexOf('风扇控制');});assert.equal(ordered,true);
   const row=desktop.locator('..').locator('..'),toggle=row.locator('[role="switch"]');assert.equal(await toggle.count(),1);assert.equal(await toggle.getAttribute('aria-checked'),'true');await focus(page,toggle);await command(page,'confirm');await page.waitForFunction(()=>window.__bootMemory.nativeCalls.some(c=>c.op==='common.write.task'&&c.value?.name==='桌面模式-开机设置为桌面模式'&&c.value?.enabled===false));await page.waitForFunction(()=>{const row=[...document.querySelectorAll('.startup-setting-list .toggle-row')].find(el=>el.textContent.includes('全局桌面模式'));return row?.querySelector('[role="switch"]')?.getAttribute('aria-checked')==='false';});await page.evaluate(()=>window.__bootRemountPower());await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button')?.disabled);assert.equal(await toggle.getAttribute('aria-checked'),'false');
   await page.goto(origin+'/');await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button')?.disabled);return {centerLabel:'YeManCC野蛮系统控制中心',desktopFollowsCenter:true};
  });
  await test('Xbox 2 follows global controller in the actual editor, rather than forcing SD',height,async()=>{
   const mode=page.locator('.boot-mode-cards button').nth(1);await focus(page,mode);await command(page,'confirm');const edit=page.getByRole('button',{name:'编辑配置',exact:true});await focus(page,edit);await command(page,'confirm');await page.waitForSelector('.boot-workbench');await page.locator('[data-boot-category="input"]').click();const input=page.locator('[data-boot-module="input"]');assert.equal(await input.getByRole('button',{name:'跟随全局',exact:true}).getAttribute('aria-pressed'),'true');assert.equal(await page.locator('[data-field="input.persona"] button').first().isDisabled(),true);await command(page,'back');await page.locator('.boot-workbench').waitFor({state:'detached'});await page.goto(origin+'/');await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button')?.disabled);return {mode:2,scope:'global',sharedFieldsReadOnly:true};
  });
  await test('all four mode edges stay visible for selected, gamepad focus and pointer hover in panel and editor',height,async()=>{
   const evidence=[];
   try { for(const view of ['panel','editor']){
    if(view==='editor'){const edit=page.getByRole('button',{name:'编辑配置',exact:true});await focus(page,edit);await command(page,'confirm');await page.waitForSelector('.boot-workbench');}
    const cards=page.locator(view==='panel'?'.boot-mode-cards button':'.preview-editor-modes button');assert.equal(await cards.count(),4);
    for(let index=0;index<4;index++){
     const button=cards.nth(index);await focus(page,button);await command(page,'confirm');assert.equal(await button.getAttribute('aria-pressed'),'true');
     const inspect=()=>button.evaluate(el=>{const css=getComputedStyle(el,'::after'),r=el.getBoundingClientRect(),p=el.parentElement.getBoundingClientRect();return {opacity:css.opacity,left:parseFloat(css.left),right:parseFloat(css.right),bottom:parseFloat(css.bottom),borders:[css.borderLeftWidth,css.borderBottomWidth,css.borderRightWidth],zoom:Number(getComputedStyle(el.closest('.app-stage')||document.body).zoom)||1,animation:css.animationName,rect:r.toJSON(),parent:p.toJSON()};});
     const selected=await inspect();assert.equal(selected.opacity,'1');assert(selected.borders.every(x=>parseFloat(x)*selected.zoom>=1.99),'Three edges must each occupy at least two physical pixels at the real YMCC zoom');assert(selected.left>=0&&selected.right>=0&&selected.bottom>=0);assert(selected.rect.left>=selected.parent.left-1&&selected.rect.right<=selected.parent.right+1);assert.equal(selected.animation,'none');
     const other=cards.nth((index+1)%4);await focus(page,other);await command(page,'confirm');await page.mouse.move(1,1);await button.hover();assert.equal(await button.getAttribute('aria-pressed'),'false');const hovered=await inspect();assert.equal(hovered.opacity,'1');assert.deepEqual(hovered.borders,selected.borders);await page.mouse.move(1,1);await focus(page,button);assert.equal((await inspect()).opacity,'1');evidence.push({view,index,selected,hovered});
    }
    const preview=await page.locator(view==='panel'?'.boot-main-image .boot-mode-media':'.boot-workbench-image .boot-mode-media').evaluate(el=>{const r=el.getBoundingClientRect(),p=el.parentElement.getBoundingClientRect();return {rect:r.toJSON(),parent:p.toJSON()};});assert(preview.rect.top>=preview.parent.top-1&&preview.rect.bottom<=preview.parent.bottom+1&&preview.rect.left>=preview.parent.left-1&&preview.rect.right<=preview.parent.right+1,'Shared preview must stay inside its image frame');
    await shot(page,height+'-'+view+'-three-edge-glow');
    if(view==='editor'){await command(page,'back');await page.locator('.boot-workbench').waitFor({state:'detached'});}
   }
   } finally { await page.goto(origin+'/');await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button')?.disabled); }return {modes:evidence};
  });
  await test('main panel uses actual app shell, sidebar, top monitor and original portrait scale',height,async()=>{
   const geometry=await page.evaluate(()=>{const rect=selector=>document.querySelector(selector).getBoundingClientRect().toJSON();return {...window.__bootShellGeometry(),stage:rect('.app-stage'),sidebar:rect('.navrail'),top:rect('.topmon-bar'),panel:rect('.boot-modes-panel'),navEntries:document.querySelectorAll('.nav-items .nav-item').length};});report.shells.push({height,...geometry});assert(Math.abs(geometry.stage.width-580*geometry.scale)<2);assert(Math.abs(geometry.sidebar.width-105*geometry.scale)<2);assert(geometry.panel.x>=geometry.sidebar.right-1);assert(geometry.panel.y>=geometry.top.bottom-1);assert(geometry.navEntries>=10);await shot(page,height+'-actual-app-shell');return geometry;
  });
  await test('initial viewport exposes every core action inside the actually visible app-content without scrolling',height,async()=>{
   const geometry=await page.evaluate(()=>{
    const content=document.querySelector('.app-content'),box=content.getBoundingClientRect();
    const visible={left:Math.max(0,box.left),top:Math.max(0,box.top),right:Math.min(innerWidth,box.right),bottom:Math.min(innerHeight,box.bottom)};
    const clips=[];for(let parent=content;parent;parent=parent.parentElement){const style=getComputedStyle(parent),rect=parent.getBoundingClientRect();if(parent===content||/auto|scroll|hidden|clip/.test(style.overflowY)){const scale=parent.offsetHeight?rect.height/parent.offsetHeight:1;const top=rect.top+parent.clientTop*scale,bottom=top+parent.clientHeight*scale;visible.top=Math.max(visible.top,top);visible.bottom=Math.min(visible.bottom,bottom);clips.push({element:parent.className||parent.tagName,axis:'y',top,bottom});}if(parent===content||/auto|scroll|hidden|clip/.test(style.overflowX)){visible.left=Math.max(visible.left,rect.left);visible.right=Math.min(visible.right,rect.right);}}
    const actions=Array.from(document.querySelectorAll('.boot-main-image > button,.boot-panel-actions > button')).map(button=>{const rect=button.getBoundingClientRect(),style=getComputedStyle(button);return {label:button.textContent.trim(),disabled:button.disabled,fontSize:Number.parseFloat(style.fontSize),visible:button.getClientRects().length>0&&style.visibility!=='hidden'&&style.display!=='none',rect:rect.toJSON()};});
    return {powerView:!!content.querySelector('.startup-sections .boot-modes-panel'),integratedPage:!!content.querySelector('.integrated-page .boot-modes-panel'),mainHeadings:content.querySelectorAll('h1').length,commonOpen:!!content.querySelector('section.boot-common-startup'),viewport:{width:innerWidth,height:innerHeight},scale:window.__bootShellGeometry().scale,scrollTop:content.scrollTop,documentScrollTop:document.scrollingElement.scrollTop,layoutRect:box.toJSON(),visible,clips,actions};
    });const startup=await startupReads(page);
    geometry.commonReads=startup.ready.length;
    geometry.commonReadOperations=startup.operations;
    geometry.beforeReady=startup.beforeReady;
    report.initialViewports.push({height,...geometry});const screenshot=await shot(page,height+'-initial-viewport-actions');
    assert(geometry.powerView&&geometry.integratedPage,'Actual PowerView/IntegratedPage wrappers must contain BootModesPanel');assert.equal(geometry.mainHeadings,1,'PowerView wrapper duplicates the main heading');assert.equal(geometry.commonOpen,true);assert.equal(geometry.commonReads,10,'Always visible startup reads each owner once, including Game Bar');assert.deepEqual(geometry.commonReadOperations,COMMON_STARTUP_READS);assert.equal(geometry.scrollTop,0,'Initial app-content was scrolled before inspecting core actions');assert.equal(geometry.documentScrollTop,0);assert(geometry.visible.bottom<=height);assert(geometry.visible.bottom>geometry.visible.top);assert.equal(geometry.actions.length,2,'Expected editor and next startup actions');assert.equal(await page.locator('.boot-panel-actions > button').count(),2);assert.equal(await page.locator('.boot-restart-note').count(),0);assert.equal(await page.getByRole('button',{name:/关闭开机模式|关闭模式/}).count(),0);
   for(const action of geometry.actions){assert(action.visible,'Core action is hidden: '+action.label);assert(action.fontSize>=14,'Core action font is smaller than 14 logical px: '+action.label);assert(action.rect.top>=geometry.visible.top-1,'Core action is clipped above the visible content: '+action.label);assert(action.rect.bottom<=geometry.visible.bottom+1,'Core action bottom exceeds actual visible app-content: '+JSON.stringify({label:action.label,bottom:action.rect.bottom,visibleBottom:geometry.visible.bottom,layoutBottom:geometry.layoutRect.bottom}));assert(action.rect.left>=geometry.visible.left-1&&action.rect.right<=geometry.visible.right+1,'Core action is clipped horizontally: '+action.label);}
   return {geometry,screenshot};
  });
  await test('four fixed startup choices cannot be disabled and preserve current scope; receipts only refresh matching status',height,async()=>{
   const currentBefore=await page.evaluate(()=>window.__bootMemory.document.current),activeBefore=await page.evaluate(()=>window.__bootMemory.document.activeSnapshot);assert.equal(await page.getByRole('button',{name:/立即切换|即时应用|应用当前/}).count(),0);const choose=page.getByRole('button',{name:/^(启用所选开机模式|设为下次开机模式|设为开机模式)$/});
   await page.locator('.boot-mode-cards button').nth(2).click();await choose.click();await page.waitForFunction(()=>window.__bootMemory.document.boot==='steam'&&window.__bootMemory.document.bootEnabled);assert.equal(await page.evaluate(()=>window.__bootMemory.document.current),currentBefore);await assertOverviewQuiet(page);assert.match(await page.locator('.boot-summary .boot-current').innerText(),/开机：Windows \+ Steam/);
   await page.locator('.boot-mode-cards button').nth(1).click();await choose.click();await page.waitForFunction(()=>window.__bootMemory.document.boot==='xbox');assert.equal(await page.evaluate(()=>window.__bootMemory.document.current),currentBefore);assert.equal(await page.getByRole('button',{name:/关闭开机模式|关闭模式/}).count(),0);await page.locator('.boot-mode-cards button').nth(0).click();await page.locator('.boot-mode-cards button').nth(0).click();assert.equal(await page.locator('.boot-mode-cards button[aria-pressed=true]').count(),1);await choose.click();await page.waitForFunction(()=>window.__bootMemory.document.boot==='global'&&window.__bootMemory.document.bootEnabled);assert.equal(await page.evaluate(()=>window.__bootMemory.document.current),currentBefore);assert.deepEqual(await page.evaluate(()=>window.__bootMemory.document.activeSnapshot),activeBefore);assert.deepEqual(await page.evaluate(()=>window.__bootMemory.calls.map(c=>c.op)),['choose','choose','choose']);assert.deepEqual(await page.evaluate(()=>window.__bootMemory.applyAttempts),[]);
   const before=await page.evaluate(()=>({document:window.__bootMemory.document,choices:document.querySelector('.boot-current').textContent,selected:document.querySelector('.boot-mode-cards button[aria-pressed="true"]').textContent,enabled:window.__bootMemory.document.bootEnabled}));
   await dispatchStartupReceipt(page,{mode:currentBefore,applied:[],skipped:[],pending:['fixture old pending receipt']});
   await dispatchStartupReceipt(page,{mode:currentBefore,applied:['confirmed'],skipped:[],pending:[]});
   await dispatchStartupReceipt(page,{mode:'steam',applied:[],skipped:[],pending:['wrong-mode receipt must not alter the current choice']});
   const after=await page.evaluate(()=>({document:window.__bootMemory.document,choices:document.querySelector('.boot-current').textContent,selected:document.querySelector('.boot-mode-cards button[aria-pressed="true"]').textContent,enabled:window.__bootMemory.document.bootEnabled}));assert.deepEqual(after,before);assert.equal(await page.evaluate(()=>window.__bootReceiptProbe.count()),1);return {currentBefore,currentAfter:after.document.current,bootAfterChoice:after.document.boot,enabledAfterChoice:after.document.bootEnabled,hotApplyAttempts:0};
  });
  await test('overview is available before editor device refresh; failed refresh stays on the usable panel and retry succeeds',height,async()=>{
   assert((await page.evaluate(()=>window.__bootMemory.overviewReads))>=1);assert.equal(await page.evaluate(()=>window.__bootMemory.editorReads),0);await page.evaluate(()=>{window.__bootMemory.holdNextEditorRead=true;window.__bootMemory.failNextEditorRead=true;});await page.getByRole('button',{name:'编辑配置',exact:true}).click();await page.waitForFunction(()=>typeof window.__bootMemory.releaseEditorRead==='function');assert.equal(await page.locator('.boot-workbench').count(),0);assert.equal(await page.locator('.boot-mode-cards button').count(),4);assert.equal(await page.locator('.boot-mode-cards button:disabled').count(),4);await page.evaluate(()=>window.__bootMemory.releaseEditorRead());await page.getByRole('button',{name:'重新读取',exact:true}).waitFor();await assertOverviewQuiet(page);assert.equal(await page.getByRole('button',{name:'编辑配置',exact:true}).isEnabled(),true);assert.equal(await page.locator('.boot-workbench').count(),0);
  });
  await test('editor stays editable while CPU capability is pending; entering a category reads it once',height,async()=>{
   await page.evaluate(()=>{window.__bootMemory.holdSupportCategory='performance';});
   await page.getByRole('button',{name:'编辑配置',exact:true}).click();await page.waitForSelector('.boot-workbench');
   await page.waitForFunction(()=>typeof window.__bootMemory.releaseSupportRead==='function');
   assert.equal(await page.locator('.boot-workbench [data-boot-close]').isEnabled(),true);
   assert.equal(await page.locator('.boot-workbench [data-preview-mode="xbox-steam"]').isEnabled(),true);
   const pendingCount=await page.evaluate(()=>window.__bootMemory.supportReads.filter(value=>value==='performance').length);
   await page.locator('[data-boot-category="display"]').click();await page.waitForFunction(()=>window.__bootMemory.supportReads.includes('display'));
   await page.locator('[data-boot-category="performance"]').click();assert.equal(await page.evaluate(()=>window.__bootMemory.supportReads.filter(value=>value==='performance').length),pendingCount);
   await page.locator('[data-boot-close]').click();await page.waitForSelector('.boot-workbench',{state:'hidden'});
   const before=await page.evaluate(()=>JSON.stringify(window.__bootMemory.document));await page.evaluate(()=>window.__bootMemory.releaseSupportRead());await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
   assert.equal(await page.locator('.boot-workbench').count(),0);assert.equal(await page.evaluate(()=>JSON.stringify(window.__bootMemory.document)),before);
   return {pendingCpuDidNotBlockEditor:true,perCategoryReadOnce:true,lateReadDidNotReopenOrWrite:true};
  });
  await page.getByRole('button',{name:'编辑配置',exact:true}).click();await page.waitForSelector('.boot-workbench');await page.locator('.boot-mode-strip button').nth(0).click();
  await test('native factor-2 editor width is owned, capped to 1280, and outside the sidebar zoom',height,async()=>{
   await page.waitForFunction(()=>window.__bootMemory.nativeCalls.some(c=>c.op==='window.editorWidth'&&c.value.enabled));const result=await page.evaluate(()=>{const editor=document.querySelector('.boot-workbench'),r=editor.getBoundingClientRect();const event=window.__bootMemory.nativeCalls.find(c=>c.op==='window.editorWidth'&&c.value.enabled).value;const top=document.elementFromPoint(r.left+r.width/2,r.top+20);return {request:event,editor:r.toJSON(),outsideStage:!editor.closest('.app-stage'),topOwner:!!top.closest('.boot-workbench')};});assert.equal(result.request.factor,2);assert.equal(result.request.expandedWidth,1280);assert(result.editor.width>result.request.collapsedWidth*1.5);assert(result.outsideStage);assert(result.topOwner);return result;
  });
  await test('editor has no running animations or horizontal overflow',height,async()=>{await page.waitForFunction(()=>{const el=document.querySelector('.boot-workbench-overlay');return el&&!el.getAnimations({subtree:true}).some(a=>a.playState==='running');},undefined,{timeout:750});const result=await page.locator('.boot-workbench-overlay').evaluate(el=>({animations:el.getAnimations({subtree:true}).filter(a=>a.playState==='running').map(a=>a.effect?.target?.className),horizontalOverflow:document.documentElement.scrollWidth>innerWidth,box:el.getBoundingClientRect().toJSON()}));assert.deepEqual(result.animations,[]);assert.equal(result.horizontalOverflow,false);return result;});
  await test('no four-mode editor exposes the retired sleep category',height,async()=>{
   for(const id of ['global','xbox','steam','xbox-steam']){
    await page.locator('[data-preview-mode="'+id+'"]').click();
    assert.equal(await page.locator('.boot-workbench nav button').filter({hasText:'睡眠优化'}).count(),0);
    assert.equal(await page.locator('[data-boot-module="sleep"]').count(),0);
   }
   await page.locator('[data-preview-mode="global"]').click();
  });
  const categories=['性能与充电','优化软件','手柄与陀螺仪','触摸板与屏幕按键','Steam 大屏','监控与画面'];
  for(const category of categories){
   await page.locator('.boot-workbench nav button').filter({hasText:category}).click();
   await test(category+' visual rows: left returns to selected category, right stays in row, up/down visit adjacent row',height,async()=>{
    return auditRows(page,height,category);
   });
   await shot(page,`${height}-${categories.indexOf(category)}-${category==='性能与充电'?'performance':'category'}`);
  }
  await page.locator('.boot-workbench nav button').filter({hasText:'手柄与陀螺仪'}).click();
  await test('A opens actual Dropdown; B cancels and restores its trigger; A confirms',height,async()=>{
   const dropdown=page.locator('[data-field="input.persona"] button');await focus(page,dropdown);await command(page,'confirm');await page.waitForSelector('[role="listbox"]');assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('role')),'option');
   await command(page,'back');await page.waitForSelector('[role="listbox"]',{state:'detached'});assert.equal(await dropdown.evaluate(el=>el===document.activeElement),true);assert.equal(await page.locator('.boot-workbench').count(),1);
   await command(page,'confirm');await command(page,'nav-down');await command(page,'confirm');await page.waitForSelector('[role="listbox"]',{state:'detached'});assert.equal(await dropdown.evaluate(el=>el===document.activeElement),true);
  });
  await test('SteamDeck persona and mouse selections enforce compatible owner combinations',height,async()=>{
   const persona=page.locator('[data-field="input.persona"] button'),mouse=page.locator('[data-field="input.mouse"] button');
   const select=async(trigger,label)=>{await focus(page,trigger);await command(page,'confirm');await page.waitForSelector('[role="listbox"]');const position=await page.locator('[role="listbox"]').getByRole('option').evaluateAll((nodes,label)=>({current:nodes.findIndex(el=>el===document.activeElement),target:nodes.findIndex(el=>el.textContent.trim()===label)}),label);assert(position.target>=0,'Missing option '+label);for(let n=0;n<Math.abs(position.target-position.current);n++)await command(page,position.target>position.current?'nav-down':'nav-up');await command(page,'confirm');await page.waitForSelector('[role="listbox"]',{state:'detached'});};
   await select(persona,'Xbox');await select(mouse,'JoyXoff');await select(persona,'SteamDeck');assert((await mouse.innerText()).includes('SteamDeck 鼠标'));await focus(page,mouse);await command(page,'confirm');assert.deepEqual((await page.locator('[role="listbox"]').getByRole('option').allTextContents()).map(s=>s.trim()),['关闭','SteamDeck 鼠标']);await command(page,'back');
   await select(persona,'Xbox');assert.equal((await mouse.innerText()).trim(),'关闭');await select(persona,'SteamDeck');assert.equal((await mouse.innerText()).trim(),'关闭');await select(persona,'Xbox');await select(mouse,'SteamDeck 鼠标');assert.equal((await persona.innerText()).trim(),'SteamDeck');assert.equal(await page.evaluate(()=>window.__bootMemory.nativeCalls.some(c=>c.op.startsWith('mouse.'))),false);
  });
  await test('unknown capability modal owns focus and B returns to its warning trigger',height,async()=>{
   const trigger=page.locator('[data-boot-module="gyro"] .boot-support');await focus(page,trigger);await command(page,'confirm');await page.waitForSelector('[data-gp-modal="boot-mode-confirm"]');assert.equal(await page.evaluate(()=>document.querySelector('[data-gp-modal="boot-mode-confirm"]').contains(document.activeElement)),true);assert.equal(await page.evaluate(()=>window.__bootGamepad.focusables().every(el=>!!el.closest('[data-gp-modal="boot-mode-confirm"]'))),true);await command(page,'back');await page.waitForSelector('[data-gp-modal="boot-mode-confirm"]',{state:'detached'});assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);
  });
  await page.locator('.boot-workbench nav button').filter({hasText:'性能与充电'}).click();
  await test('Slider changes only in A edit mode; B restores the old value; second A commits',height,async()=>{
   const slider=page.locator('[data-field="performance.controls.ac.tdpCeiling"] input');await focus(page,slider);const before=await slider.inputValue();await command(page,'slider-increase');assert.equal(await slider.inputValue(),before);await command(page,'confirm');assert.equal(await page.evaluate(()=>window.__bootGamepad.editing()),true);await command(page,'slider-increase');assert.notEqual(await slider.inputValue(),before);await command(page,'back');assert.equal(await slider.inputValue(),before);assert.equal(await page.evaluate(()=>window.__bootGamepad.editing()),false);await command(page,'confirm');await command(page,'slider-increase');await command(page,'confirm');assert.notEqual(await slider.inputValue(),before);assert.equal(await page.evaluate(()=>window.__bootGamepad.editing()),false);
  });
  await test('all four modes exclude controller editing and calibration from the mounted workbench',height,async()=>{
   const rows=[];for(const mode of ['global','xbox','steam','xbox-steam']){
    await page.locator('[data-preview-mode="'+mode+'"]').click();
    assert.equal(await page.locator('[data-boot-category="controller"],[data-boot-module="controller"],[data-gp-modal="controller-shortcut-editor"]').count(),0);
    assert.equal(await page.getByRole('button',{name:/编辑手柄自定义|手柄校准|摇杆校准/}).count(),0);
    const controls=await page.evaluate(()=>window.__bootGamepad.focusables().map(el=>el.textContent?.trim()||''));assert(!controls.some(label=>/编辑手柄自定义|手柄校准|摇杆校准/.test(label)));
    rows.push({mode,retiredControls:0});
   }await page.locator('[data-preview-mode="global"]').click();return {rows};
  });
  await page.locator('.boot-workbench nav button').filter({hasText:'触摸板与屏幕按键'}).click();
  await test('actual touchpad preset controls edit only the draft; dropdown B returns focus',height,async()=>{
   const master=page.getByRole('switch',{name:'触控板总开关',exact:true});assert.equal(await master.count(),1);const before=await master.getAttribute('aria-checked');await focus(page,master);await command(page,'confirm');assert.notEqual(await master.getAttribute('aria-checked'),before);if(before==='true')await command(page,'confirm');
   const dropdown=page.locator('.screen-touchpad-layout button');await focus(page,dropdown);await command(page,'confirm');await page.waitForSelector('[role="listbox"]');await command(page,'back');await page.waitForSelector('[role="listbox"]',{state:'detached'});assert.equal(await dropdown.evaluate(el=>el===document.activeElement),true);assert.equal(await page.evaluate(()=>window.__bootMemory.nativeCalls.filter(c=>c.op==='touch.set').length),0);await shot(page,`${height}-touch-preset`);
  });
  await page.locator('.boot-workbench nav button').filter({hasText:'优化软件'}).click();
  await test('global application library modal suspends the editor and B returns to its trigger',height,async()=>{
   const trigger=page.getByRole('button',{name:'管理全局快捷应用',exact:true});await focus(page,trigger);await command(page,'confirm');await page.waitForSelector('[data-gp-modal="boot-mode-apps"]');assert.equal(await page.evaluate(()=>window.__bootGamepad.focusables().every(el=>!!el.closest('[data-gp-modal="boot-mode-apps"]'))),true);assert.equal(await page.locator('.boot-workbench-overlay').getAttribute('inert'),'');await shot(page,height+'-application-modal');await command(page,'back');await page.waitForSelector('[data-gp-modal="boot-mode-apps"]',{state:'detached'});assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);
  });
  await test('save then edit then save uses the returned second revision, without applying a scene',height,async()=>{
   await assertEditorTopQuiet(page);
   const save=page.locator('.boot-workbench-top button').filter({hasText:/保存/});const before=await page.evaluate(()=>window.__bootMemory.document.revision);await save.click();await page.waitForFunction(before=>window.__bootMemory.document.revision===before+1,before);
   await page.locator('.boot-workbench nav button').filter({hasText:'手柄与陀螺仪'}).click();const toggle=page.locator('[data-field="gyro.motion.enabled"] [role="switch"]');await toggle.click();await save.click();await page.waitForFunction(before=>window.__bootMemory.document.revision===before+2,before);const saves=await page.evaluate(()=>window.__bootMemory.calls.filter(c=>c.op==='save'));assert.deepEqual(saves.slice(-2).map(c=>c.expected),[before,before+1]);assert.equal(await page.evaluate(()=>window.__bootMemory.calls.filter(c=>c.op==='apply').length),0);assert.deepEqual(await page.evaluate(()=>window.__bootMemory.applyAttempts),[]);assert.equal(await page.evaluate(()=>window.__bootMemory.document.current),'global');await assertOverviewQuiet(page);assert.equal(await page.locator('.boot-workbench-top').innerText().then(t=>t.includes('有未保存')),false);return {saveRevisions:saves.slice(-2)};
  });
  await test('in-flight save disables editor controls; failure retains draft and revision; retry succeeds',height,async()=>{
   const toggle=page.locator('[data-field="gyro.motion.enabled"] [role="switch"]');await toggle.click();const before=await page.evaluate(()=>window.__bootMemory.document.revision);await page.evaluate(()=>{window.__bootMemory.holdNextSave=true;window.__bootMemory.failNextSave=true;});const save=page.locator('.boot-workbench-top button').filter({hasText:/保存/});await save.click();await page.waitForFunction(()=>typeof window.__bootMemory.releaseSave==='function');await assertEditorTopQuiet(page);
   const beforeBusyReads=await page.evaluate(()=>window.__bootMemory.overviewReads);const beforeBusyDocument=await page.evaluate(()=>window.__bootMemory.document);await page.evaluate(()=>window.dispatchEvent(new CustomEvent('boot-mode:changed',{detail:{mode:window.__bootMemory.document.current,applied:[],skipped:[],pending:['busy receipt must be ignored']}})));await assertOverviewQuiet(page);assert.equal(await page.evaluate(()=>window.__bootMemory.overviewReads),beforeBusyReads);assert.deepEqual(await page.evaluate(()=>window.__bootMemory.document),beforeBusyDocument);assert.equal(await page.locator('.boot-workbench button:enabled').count(),0);
   await page.evaluate(()=>window.__bootMemory.releaseSave());await page.getByRole('alert').filter({hasText:'fixture save failure'}).first().waitFor();await assertEditorTopQuiet(page);assert.equal(await page.evaluate(()=>window.__bootMemory.document.revision),before);assert.equal(await save.isDisabled(),false);await save.click();await page.waitForFunction(before=>window.__bootMemory.document.revision===before+1,before);await assertEditorTopQuiet(page);
  });
  await test('saved editor B returns to the panel; hidden and disabled controls never enter candidates',height,async()=>{
   const candidates=await page.evaluate(()=>window.__bootGamepad.focusables().map(el=>({disabled:el.matches(':disabled,[aria-disabled="true"]'),hidden:!!el.closest('[inert],[hidden],[aria-hidden="true"]')})));assert(candidates.length>0);assert(candidates.every(c=>!c.disabled&&!c.hidden));await command(page,'back');await page.waitForSelector('.boot-workbench',{state:'detached'});assert.equal(await page.locator('.boot-mode-cards').count(),1);
  });
  await test('draft editing and modal interactions invoke no native runtime or settings writes',height,async()=>{const calls=await page.evaluate(()=>window.__bootMemory.nativeCalls);assert.deepEqual(await page.evaluate(()=>window.__bootMemory.applyAttempts),[]);assert.equal(await page.evaluate(()=>window.__bootMemory.document.current),'global');assert(calls.every(passiveEditorCall),JSON.stringify(calls));return {nativeCalls:calls};});
  await shot(page,height+'-panel-final');
  await test('actual wrapper keeps startup and system tools visible and releases width owners and receipt listener on teardown',height,async()=>{
    if(height===720&&resumeTeardownRequested){const alreadyOpen=await page.locator('.boot-workbench').count();if(alreadyOpen){await command(page,'back');await page.locator('.boot-workbench').waitFor({state:'detached'});}for(let n=0;n<2;n++){await focus(page,page.getByRole('button',{name:'编辑配置',exact:true}));await command(page,'confirm');await page.locator('.boot-workbench').waitFor();await command(page,'back');await page.locator('.boot-workbench').waitFor({state:'detached'});}report.continuationSetup={height,priorRealEditorClosed:!!alreadyOpen,realEditorOpenBackCycles:2,countedAsNewSuccessfulCases:false};}
   const events=await page.evaluate(()=>window.__bootMemory.nativeCalls.filter(c=>c.op==='window.editorWidth').map(c=>c.value));report.widthOwnership.push({height,events});const owners=[...new Set(events.map(e=>e.owner))];assert(owners.length>=2);for(const owner of owners){const own=events.filter(e=>e.owner===owner);assert.equal(own[0].enabled,true);assert.equal(own.at(-1).enabled,false);}
    const common=page.locator('section.boot-common-startup');
    assert.equal(await common.count(),1);
    assert.equal(await common.locator(':scope > summary').count(),0);
    const maintenance=common.locator('details.network-task-maintenance');
    assert.equal(await maintenance.locator('summary').count(),1);
    assert.equal(await maintenance.evaluate(el=>el.open),false);
    const startup=await startupReads(page),reads=startup.ready;
    assert.equal(reads.length,10);
    assert.deepEqual(startup.operations,COMMON_STARTUP_READS);
    assert.deepEqual(reads.filter(c=>c.op==='common.read.settings').map(c=>c.value),['startupDesired']);
    assert.equal(await common.locator('.settings-section-panel').count(),3);
    const programs=common.locator('[data-boot-startup-group="programs"]');
    assert.equal(await programs.getByRole('switch').count(),2);
    assert.equal(await programs.getByRole('button',{name:/添加程序/}).count(),1);
    const services=common.locator('[data-boot-startup-group="services"]'),tools=common.locator('[data-boot-startup-group="tools"]');assert.equal(await services.getByRole('switch',{name:'网络加速',exact:true}).getAttribute('aria-checked'),'true');assert.match(await services.innerText(),/硬件加速/);assert.doesNotMatch(await tools.innerText(),/硬件加速/);await focus(page,tools.getByRole('button',{name:'恢复全部任务',exact:true}));const toolsBox=await tools.boundingBox();assert(toolsBox.y>=0&&toolsBox.y+toolsBox.height<=height,'System tools clipped after controller scroll');await shot(page,height+'-system-tools-visible');
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('boot-mirror-changed-fixture')));
    await page.waitForFunction(()=>window.__bootMemory.nativeCalls.filter(c=>c.op==='common.read.bootMirror').length===2);
    const refreshed=await startupReads(page);
    assert.deepEqual(refreshed.beforeReady,startup.beforeReady);
    assert.deepEqual(refreshed.operations,Object.fromEntries(Object.entries(COMMON_STARTUP_READS).map(([key,count])=>[key,count*2])));
    assert.equal(await page.evaluate(()=>window.__bootMemory.nativeCalls.filter(c=>c.op.startsWith('common.write.')).length),0);
   assert.equal(await page.evaluate(()=>window.__bootReceiptProbe.count()),1);await page.evaluate(()=>window.__bootUnmount());assert.equal(await page.locator('.boot-modes-panel').count(),0);assert.deepEqual(await page.evaluate(()=>({active:window.__bootReceiptProbe.count(),events:window.__bootReceiptProbe.events})),{active:0,events:['add','remove']});await page.evaluate(()=>window.dispatchEvent(new CustomEvent('boot-mode:changed',{detail:{mode:'xbox',applied:[],skipped:[],pending:['late after teardown']}})));return {owners:owners.length,commonReads:reads,receiptListenerRemoved:true};
  });
  await test('actual gyro enable and all remembered disabled-output presets activate native output only on saved draft',height,async()=>{
   await page.addInitScript(()=>{window.__bootSeedDisabledGyroPresets=true;});const evidence=[];
   for(const action of ['enable','fps','racing','custom','steam']){
    await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');const before=await page.evaluate(()=>window.__bootMemory.document);const original=before.global.gyro.motion;assert.equal(original.enabled,false);assert.equal(original.outputMode,'disabled');assert.equal(original.unit,null);assert.equal(before.global.background.ui.theme,'blue-black');
    await page.getByRole('button',{name:'编辑配置',exact:true}).click();await page.waitForSelector('.boot-workbench');await page.locator('.boot-mode-strip button').nth(0).click();await page.locator('.boot-workbench nav button').filter({hasText:'手柄与陀螺仪'}).click();
    const toggle=page.locator('[data-field="gyro.motion.enabled"] [role="switch"]');assert.equal(await toggle.getAttribute('aria-checked'),'false');
    if(action==='enable'){await focus(page,toggle);await command(page,'confirm');}
    else {const preset=page.locator('[data-field="gyro.motion.preset"] button');await focus(page,preset);await command(page,'confirm');await page.waitForSelector('[role="listbox"]');const option=['fps','racing','custom','steam'].indexOf(action);for(let n=0;n<option;n++)await command(page,'nav-down');await command(page,'confirm');await page.waitForSelector('[role="listbox"]',{state:'detached'});assert.equal(await preset.evaluate(el=>el===document.activeElement),true);}
    assert.equal(await toggle.getAttribute('aria-checked'),'true');assert.deepEqual(await page.evaluate(()=>window.__bootMemory.document),before,'Editing gyro wrote the persisted bridge document');assert.equal(await page.evaluate(()=>window.__bootMemory.calls.some(c=>c.op==='apply')),false);
    const save=page.locator('.boot-workbench-top button').filter({hasText:/保存/});await focus(page,save);await command(page,'confirm');await page.waitForFunction(revision=>window.__bootMemory.document.revision===revision+1,before.revision);const saved=await page.evaluate(()=>window.__bootMemory.document),motion=saved.global.gyro.motion;
    assert.equal(motion.enabled,true);assert.equal(motion.outputMode,'virtual-stick');assert.equal(motion.unit,'deg/s');if(action!=='enable')assert.equal(motion.preset,action);assert.deepEqual([saved.current,saved.boot,saved.bootEnabled],[before.current,before.boot,before.bootEnabled]);
    await shot(page,height+'-gyro-'+action+'-native-output');await focus(page,toggle);await command(page,'confirm');assert.equal(await toggle.getAttribute('aria-checked'),'false');assert.deepEqual(await page.evaluate(()=>window.__bootMemory.document),saved);await focus(page,save);await command(page,'confirm');await page.waitForFunction(revision=>window.__bootMemory.document.revision===revision+1,saved.revision);const disabled=await page.evaluate(()=>window.__bootMemory.document);assert.equal(disabled.global.gyro.motion.enabled,false);assert.equal(disabled.global.gyro.motion.outputMode,'virtual-stick');assert.equal(disabled.global.gyro.motion.unit,'deg/s');assert.deepEqual([disabled.current,disabled.boot,disabled.bootEnabled],[before.current,before.boot,before.bootEnabled]);assert.equal(await page.evaluate(()=>window.__bootMemory.calls.some(c=>c.op==='apply')),false);
    const nativeCalls=await page.evaluate(()=>window.__bootMemory.nativeCalls);assert(nativeCalls.every(passiveEditorCall),JSON.stringify(nativeCalls));evidence.push({action,initial:{enabled:original.enabled,outputMode:original.outputMode,unit:original.unit},saved:{enabled:motion.enabled,outputMode:motion.outputMode,unit:motion.unit,preset:motion.preset},disabled:false,revisions:[before.revision,saved.revision,disabled.revision],currentBootUnchanged:true,nativeConfigurationWrites:0});await page.evaluate(()=>window.__bootUnmount());
   }
   return evidence;
  });
  await test('all four mode selections save without connection or registry repair confirmation popups',height,async()=>{
   const modes=[];
   for(const [index,id] of ['global','xbox','steam','xbox-steam'].entries()){
    await page.goto(origin+'/');await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button')?.disabled);await page.evaluate(()=>window.__bootMemory.connections=[{label:'Steam',connected:false}]);const before=await page.evaluate(()=>({current:window.__bootMemory.document.current,active:window.__bootMemory.document.activeSnapshot}));
    const card=page.locator('.boot-mode-cards button').nth(index);await focus(page,card);await command(page,'confirm');const choose=page.getByRole('button',{name:'设为开机模式',exact:true});await focus(page,choose);await command(page,'confirm');await page.waitForFunction(id=>window.__bootMemory.document.boot===id&&window.__bootMemory.document.bootEnabled,id);assert.equal(await page.locator('[data-gp-modal="boot-mode-connection"]').count(),0);assert.equal(await page.evaluate(()=>window.__bootMemory.connectionQueries),1);assert.equal(await page.evaluate(()=>window.__bootMemory.applyAttempts.length),0);assert.deepEqual(await page.evaluate(()=>({current:window.__bootMemory.document.current,active:window.__bootMemory.document.activeSnapshot})),before);modes.push({id,noPopup:true,currentUntouched:true});
   }
   await page.goto(origin+'/');await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button')?.disabled);return {modes};
  });
  const conditionalPage=await browser.newPage({viewport:{width:1280,height},reducedMotion:'no-preference'});conditionalPage.setDefaultTimeout(4000);conditionalPage.on('pageerror',error=>report.pageErrors.push({height,branch:'conditional',error:error.message}));await conditionalPage.route('**/*',async route=>{if(route.request().url().startsWith(origin+'/')||route.request().url().startsWith('data:'))await route.continue();else{report.networkRejected.push(route.request().url());await route.abort();}});
  const openConditional=async()=>{await conditionalPage.goto(origin+'/');await conditionalPage.waitForSelector('.boot-mode-cards');const before=await conditionalPage.evaluate(()=>window.__bootMemory.document);await conditionalPage.getByRole('button',{name:'编辑配置',exact:true}).click();await conditionalPage.waitForSelector('.boot-workbench');await conditionalPage.locator('.boot-mode-strip button').nth(0).click();return before;};
  const finishConditional=async(before)=>{assert.deepEqual(await conditionalPage.evaluate(()=>window.__bootMemory.document),before);assert.deepEqual(await conditionalPage.evaluate(()=>window.__bootMemory.calls),[]);assert.deepEqual(await conditionalPage.evaluate(()=>window.__bootMemory.applyAttempts),[]);const native=await conditionalPage.evaluate(()=>window.__bootMemory.nativeCalls);assert(native.every(passiveEditorCall),JSON.stringify(native));await conditionalPage.evaluate(()=>window.__bootUnmount());};
  for(const side of ['ac','dc'])await test('manual performance '+side.toUpperCase()+' conditional TDP, frequency, turbo, unlimited and core controls use natural visual rows',height,async()=>{
   const before=await openConditional();await conditionalPage.locator('.boot-workbench nav button').filter({hasText:'性能与充电'}).click();const bank=conditionalPage.locator('.boot-power-side button').nth(side==='ac'?0:1);await focus(conditionalPage,bank);await command(conditionalPage,'confirm');assert.equal(await bank.getAttribute('aria-pressed'),'true');await selectOption(conditionalPage,conditionalPage.locator('[data-field="performance.controls.'+side+'.mode"] button'),'手动模式');
   const fields=['mode','tdpCeiling','tdp','manual.frequencyMHz','manual.aggressiveness','manual.turbo','manual.unlimited','manual.coreMode'];for(const name of fields){const field=conditionalPage.locator('[data-field="performance.controls.'+side+'.'+name+'"]');assert.equal(await field.count(),1);assert.equal(await field.locator('button,input').isEnabled(),true);}assert.equal(await conditionalPage.locator('[data-field="performance.controls.'+side+'.auto.bias"]').count(),0);assert.equal(await conditionalPage.locator('[data-field="performance.frames.'+side+'.fps"] input').isEnabled(),true);
   const evidence=await auditRows(conditionalPage,height,'性能与充电','manual-'+side);await shot(conditionalPage,height+'-conditional-performance-manual-'+side);await finishConditional(before);return {...evidence,side,requiredFields:fields,draftOnly:true};
  });
  for(const persona of ['SteamDeck','PS5'])await test(persona+' touch dual and single layouts expose all mapping, special, rear, feedback and mouse controls with natural visual rows',height,async()=>{
   const before=await openConditional();await conditionalPage.locator('.boot-workbench nav button').filter({hasText:'手柄与陀螺仪'}).click();await selectOption(conditionalPage,conditionalPage.locator('[data-field="input.persona"] button'),persona);await conditionalPage.locator('.boot-workbench nav button').filter({hasText:'触摸板与屏幕按键'}).click();const layout=conditionalPage.getByRole('button',{name:'屏幕触摸板布局',exact:true});await selectOption(conditionalPage,layout,'双触摸板');
   const left=conditionalPage.getByRole('button',{name:'左触摸板映射模式',exact:true}),right=conditionalPage.getByRole('button',{name:'右触摸板映射模式',exact:true});assert.equal(await left.isEnabled(),true);assert.equal(await right.isEnabled(),true);assert((await left.innerText()).includes(persona==='SteamDeck'?'SteamDeck':'PS5'));await selectOption(conditionalPage,right,'模拟鼠标');const special=conditionalPage.getByRole('button',{name:'专用按键组合',exact:true}),specialLabel=persona==='SteamDeck'?'开启Steam全部':'开启PS5全部';await selectOption(conditionalPage,special,specialLabel);assert((await special.innerText()).includes(specialLabel));await selectOption(conditionalPage,conditionalPage.getByRole('button',{name:'背部按键组合',exact:true}),'全开启');
   const expected=['触控板总开关','屏幕触摸板布局','触摸板和专用按键自动隐藏','左触摸板映射模式','右触摸板映射模式','呼出YeManCC控制中心位置','专用按键组合','背部按键组合','触摸板触摸反馈','触摸板缩放','触摸板显示透明度','触摸板鼠标灵敏度'];for(const label of expected){const control=conditionalPage.locator('.touchpad-page-settings [aria-label="'+label+'"]');assert.equal(await control.count(),1,'Missing conditional touch control '+label);assert.equal(await control.isEnabled(),true);}const dual=await auditRows(conditionalPage,height,'触摸板与屏幕按键',persona+'-dual-all-controls');await shot(conditionalPage,height+'-conditional-touch-'+persona.toLowerCase()+'-dual');
   await selectOption(conditionalPage,layout,'单触摸板');await selectOption(conditionalPage,conditionalPage.getByRole('button',{name:'单触摸板映射模式',exact:true}),'模拟鼠标');assert.equal(await conditionalPage.getByRole('button',{name:'左触摸板映射模式',exact:true}).count(),0);assert.equal(await conditionalPage.getByRole('button',{name:'右触摸板映射模式',exact:true}).count(),0);assert.equal(await conditionalPage.locator('.screen-touchpad-mouse-sensitivity input').isEnabled(),true);const single=await auditRows(conditionalPage,height,'触摸板与屏幕按键',persona+'-single-mouse-controls');await shot(conditionalPage,height+'-conditional-touch-'+persona.toLowerCase()+'-single');await finishConditional(before);return {persona,dual,single,requiredDualControls:expected,draftOnly:true};
  });
  for(const preset of ['FPS 射击','赛车'])await test('gyro '+preset+' conditional aiming or steering controls use natural visual rows',height,async()=>{
   const before=await openConditional();await conditionalPage.locator('.boot-workbench nav button').filter({hasText:'手柄与陀螺仪'}).click();await selectOption(conditionalPage,conditionalPage.locator('[data-field="gyro.motion.preset"] button'),preset);assert.equal(await conditionalPage.locator('[data-field="gyro.motion.enabled"] [role="switch"]').getAttribute('aria-checked'),'true');const racing=preset==='赛车',fields=racing?['steeringAxis','steeringMaxAngle','steeringPower','steeringDeadzone']:['motionSensitivityX','motionSensitivityY','aimingSightsTrigger','aimingSightsMultiplier','velocityMode','velocityScale','gyroWeight'];for(const name of fields){const field=conditionalPage.locator('[data-field="gyro.motion.'+name+'"]');assert.equal(await field.count(),1,'Missing conditional gyro field '+name);assert.equal(await field.locator('button,input').isEnabled(),true);}assert.equal(await conditionalPage.locator('[data-field="gyro.motion.'+(racing?'motionSensitivityX':'steeringAxis')+'"]').count(),0);const evidence=await auditRows(conditionalPage,height,'手柄与陀螺仪',racing?'gyro-racing-steering':'gyro-fps-aiming');await shot(conditionalPage,height+'-conditional-gyro-'+(racing?'racing':'fps'));await finishConditional(before);return {...evidence,preset,requiredFields:fields,draftOnly:true};
  });
  await conditionalPage.close();
  await test('a healthy recorded startup uses no persistent warning row and leaves the core mode actions available',height,async()=>{
   await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');const reads=await page.evaluate(()=>window.__bootMemory.overviewReads);await page.evaluate(()=>window.__bootMemory.completeStartup('steam'));await page.waitForFunction(before=>window.__bootMemory.overviewReads>before,reads);await page.waitForFunction(()=>document.querySelector('.boot-current')?.textContent.includes('Windows + Steam'));await assertOverviewQuiet(page);const summary=await page.locator('.boot-summary .boot-current').boundingBox(),actions=await page.locator('.boot-panel-actions').boundingBox();assert(summary&&actions&&summary.y>=actions.y+actions.height,'Current and next mode belong below the actions');assert.equal(await page.getByRole('button',{name:'编辑配置',exact:true}).isEnabled(),true);assert.equal(await page.getByRole('button',{name:'设为开机模式',exact:true}).isEnabled(),true);assert.deepEqual(await page.evaluate(()=>window.__bootMemory.applyAttempts),[]);const optionalResults=[];
   for(const mode of ['global','xbox','steam','xbox-steam']){
    const beforeRead=await page.evaluate(()=>window.__bootMemory.overviewReads);
    await page.evaluate(mode=>window.__bootMemory.completeStartup(mode,[],false,['Decky：连接状态尚未确认','小黄鸭联动：预设选择尚未确认']),mode);
    await page.waitForFunction(before=>window.__bootMemory.overviewReads>before,beforeRead);
    await assertOverviewQuiet(page);
    const retained=await page.evaluate(()=>window.__bootMemory.startupResult);assert.equal(retained.status,'partial');assert.equal(retained.skipped.length,2);assert.deepEqual(retained.pending,[]);
    optionalResults.push({mode,status:retained.status,skipped:retained.skipped,persistentWarningRows:0});
   }
   await page.evaluate(()=>window.__bootRemountPower());await page.waitForFunction(()=>document.querySelector('.boot-panel-actions button')&&!document.querySelector('.boot-panel-actions button').disabled);
   await assertOverviewQuiet(page);
   assert.equal((await page.evaluate(()=>window.__bootMemory.startupResult)).status,'partial');
   await shot(page,height+'-optional-startup-quiet');
   return {startupRecorded:true,healthyWarningRows:0,actionsAvailable:true,optionalResults,receiptRetainedWithoutWarning:true,remountStillQuiet:true};
  });
  await test('live startup result refresh preserves a dirty editor draft and allows a first successful save on the new revision',height,async()=>{
   await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');const edit=page.getByRole('button',{name:'编辑配置',exact:true});await focus(page,edit);await command(page,'confirm');await page.waitForSelector('.boot-workbench');await page.locator('.boot-workbench nav button').filter({hasText:'手柄与陀螺仪'}).click();const toggle=page.locator('[data-field="gyro.motion.enabled"] [role="switch"]');const previous=await toggle.getAttribute('aria-checked');await focus(page,toggle);await command(page,'confirm');assert.notEqual(await toggle.getAttribute('aria-checked'),previous);const revision=await page.evaluate(()=>window.__bootMemory.document.revision);await page.evaluate(()=>window.__bootMemory.completeStartup('steam',['监控：待确认']));await page.waitForFunction(()=>document.querySelector('.boot-current')?.textContent.startsWith('当前：Windows + Steam'));await assertOverviewQuiet(page);assert.notEqual(await toggle.getAttribute('aria-checked'),previous,'Startup refresh replaced the unsaved gyro draft');const save=page.locator('.boot-workbench-top button').filter({hasText:/保存/});assert.equal(await save.isEnabled(),true);await focus(page,save);await command(page,'confirm');await page.waitForFunction(before=>window.__bootMemory.document.revision===before+2,revision);assert.equal(await page.evaluate(()=>window.__bootMemory.calls.filter(c=>c.op==='save').at(-1).expected),revision+1);assert.equal(await save.isDisabled(),true);assert.equal(await page.evaluate(()=>window.__bootMemory.document.current),'steam');assert.deepEqual(await page.evaluate(()=>window.__bootMemory.applyAttempts),[]);await shot(page,height+'-startup-draft-preserved');return {draftRetained:true,currentRefreshed:true,savedWithCurrentRevision:true,hotApplyAttempts:0};
  });
  await test('startup update arriving during a failed held save is processed after the save and cannot masquerade as its acknowledgement',height,async()=>{
   await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');const edit=page.getByRole('button',{name:'编辑配置',exact:true});await focus(page,edit);await command(page,'confirm');await page.waitForSelector('.boot-workbench');await page.locator('.boot-workbench nav button').filter({hasText:'手柄与陀螺仪'}).click();const toggle=page.locator('[data-field="gyro.motion.enabled"] [role="switch"]');const previous=await toggle.getAttribute('aria-checked');await focus(page,toggle);await command(page,'confirm');await page.evaluate(()=>{window.__bootMemory.holdNextSave=true;window.__bootMemory.failNextSave=true;});const save=page.locator('.boot-workbench-top button').filter({hasText:/保存/});await focus(page,save);await command(page,'confirm');await page.waitForFunction(()=>typeof window.__bootMemory.releaseSave==='function');await page.evaluate(()=>window.__bootMemory.completeStartup('steam',['风扇：待确认']));assert.equal(await save.isDisabled(),true);await page.evaluate(()=>window.__bootMemory.releaseSave());await page.getByRole('alert').filter({hasText:'fixture save failure'}).first().waitFor();await page.waitForFunction(()=>document.querySelector('.boot-current')?.textContent.startsWith('当前：Windows + Steam'));await assertOverviewQuiet(page);assert.notEqual(await toggle.getAttribute('aria-checked'),previous);assert.equal(await save.isEnabled(),true);const revision=await page.evaluate(()=>window.__bootMemory.document.revision);await focus(page,save);await command(page,'confirm');await page.waitForFunction(before=>window.__bootMemory.document.revision===before+1,revision);assert.equal(await page.evaluate(()=>window.__bootMemory.calls.filter(c=>c.op==='save').at(-1).expected),revision);assert.equal(await save.isDisabled(),true);return {deferredRefresh:true,failedSaveDidNotAcknowledge:true,draftRetained:true,explicitRetrySucceeded:true};
  });
  await test('a failed startup remains visible across actual panel remount and next-mode selection while current mode stays unchanged',height,async()=>{
   await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
   const reads=await page.evaluate(()=>{const before=window.__bootMemory.overviewReads;window.__bootMemory.completeStartup('steam',['输入配置冲突，请检查日志'],true);return before;});
   await page.waitForFunction(before=>window.__bootMemory.overviewReads>before,reads);await assertOverviewQuiet(page);
   const receipt=await page.evaluate(()=>window.__bootMemory.startupResult);assert.equal(receipt.status,'failed');assert.match(receipt.error,/输入配置冲突/);
   await page.locator('.boot-mode-cards button').nth(1).click();const choose=page.getByRole('button',{name:'设为开机模式',exact:true});await focus(page,choose);await command(page,'confirm');
   await page.waitForFunction(()=>window.__bootMemory.document.boot==='xbox');await assertOverviewQuiet(page);
   assert.equal(await page.evaluate(()=>window.__bootMemory.document.current),'global');
   await page.evaluate(()=>window.__bootRemountPower());await page.waitForFunction(()=>document.querySelector('.boot-panel-actions > button:enabled'));
   await focus(page,page.locator('.boot-mode-cards button').nth(1));await assertOverviewQuiet(page);
   assert.deepEqual(await page.evaluate(()=>window.__bootMemory.startupResult),receipt);
   assert.equal(await page.evaluate(()=>window.__bootMemory.document.current),'global');assert.deepEqual(await page.evaluate(()=>window.__bootMemory.applyAttempts),[]);
   await shot(page,height+'-startup-failure-retained');return {failureRetainedInReceipt:true,overviewQuietAfterRemount:true,nextModeStillSelectable:true,currentUnchanged:true};
  });
  await test('a live result-storage error remains visible even when an older partial result is already saved',height,async()=>{
   await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');await page.evaluate(()=>window.__bootMemory.completeStartup('steam',['应用等待连接']));
   await page.waitForFunction(()=>document.querySelector('.boot-current')?.textContent.startsWith('当前：Windows + Steam'));
   const before=await page.evaluate(()=>({document:window.__bootMemory.document,receipt:window.__bootMemory.startupResult}));
   await dispatchStartupReceipt(page,{mode:'steam',applied:[],skipped:[],pending:['开机处理结果：保存未确认 · 存储不可写']});
   assert.deepEqual(await page.evaluate(()=>({document:window.__bootMemory.document,receipt:window.__bootMemory.startupResult})),before);
   assert.deepEqual(await page.evaluate(()=>window.__bootMemory.applyAttempts),[]);assert.equal(await page.getByRole('button',{name:'设为开机模式',exact:true}).isEnabled(),true);
   return {liveStorageFailureHidden:true,savedDocumentAndReceiptUnchanged:true,automaticReplays:0};
  });
  await test('a burst of startup result events is coalesced and cannot turn into a refresh or settings-write loop',height,async()=>{
   await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');await page.evaluate(()=>window.__bootMemory.completeStartup('steam',['提供程序待确认']));await page.waitForFunction(()=>document.querySelector('.boot-current')?.textContent.startsWith('当前：Windows + Steam'));await assertOverviewQuiet(page);const before=await page.evaluate(()=>({reads:window.__bootMemory.overviewReads,calls:structuredClone(window.__bootMemory.calls),document:window.__bootMemory.document}));await page.evaluate(()=>{for(let n=0;n<200;n++)window.dispatchEvent(new CustomEvent('boot-mode:changed',{detail:{mode:'steam',applied:[],skipped:[],pending:['提供程序待确认']}}));});await page.waitForFunction(reads=>window.__bootMemory.overviewReads>reads,before.reads);await page.waitForTimeout(120);const settled=await page.evaluate(()=>({reads:window.__bootMemory.overviewReads,calls:structuredClone(window.__bootMemory.calls),document:window.__bootMemory.document}));assert(settled.reads-before.reads<=2,'One event burst recursively refreshed the overview');assert.deepEqual(settled.calls,before.calls);assert.deepEqual(settled.document,before.document);await page.waitForTimeout(120);assert.equal(await page.evaluate(()=>window.__bootMemory.overviewReads),settled.reads,'Overview continued refreshing after all source events stopped');await assertOverviewQuiet(page);return {sourceEvents:200,observationReads:settled.reads-before.reads,settingsWrites:0,continuesAfterEventsStop:false};
  });
  await test('partial boot preparation is labelled pending and an explicit successful retry clears it without applying the current scene',height,async()=>{
   await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');const before=await page.evaluate(()=>window.__bootMemory.document.current);await page.locator('.boot-mode-cards button').nth(2).click();await page.evaluate(()=>window.__bootMemory.nextBootNotice='EarlyStart 服务尚未确认');const choose=page.getByRole('button',{name:'设为开机模式',exact:true});await focus(page,choose);await command(page,'confirm');await page.waitForFunction(()=>!!window.__bootMemory.document.bootNotice);assert.match(await page.evaluate(()=>window.__bootMemory.document.bootNotice),/EarlyStart/);await assertOverviewQuiet(page);assert.equal(await choose.isEnabled(),true);await focus(page,choose);await command(page,'confirm');await page.waitForFunction(()=>!window.__bootMemory.document.bootNotice);await assertOverviewQuiet(page);assert.equal(await page.evaluate(()=>window.__bootMemory.document.current),before);assert.deepEqual(await page.evaluate(()=>window.__bootMemory.applyAttempts),[]);await shot(page,height+'-partial-save-retry');return {partialIsPending:true,retryWorks:true,currentSceneUnchanged:true};
  });
  await test('duplicate global app shows an explanation, preserves the existing name and allows gamepad B return',height,async()=>{
   await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');const edit=page.getByRole('button',{name:'编辑配置',exact:true});await focus(page,edit);await command(page,'confirm');await page.waitForSelector('.boot-workbench');await page.locator('.boot-workbench nav button').filter({hasText:'优化软件'}).click();const trigger=page.getByRole('button',{name:'管理全局快捷应用',exact:true});await focus(page,trigger);await command(page,'confirm');const modal=page.locator('[data-gp-modal="boot-mode-apps"]');await modal.waitFor();const before=await page.evaluate(()=>({apps:structuredClone(window.__bootMemory.apps),calls:structuredClone(window.__bootMemory.calls)}));await modal.getByRole('textbox',{name:'应用名称',exact:true}).fill('Do not rename');await modal.getByRole('textbox',{name:'应用路径',exact:true}).fill('c:\\fixture\\APP.exe');const add=modal.getByRole('button',{name:'添加到全局应用库',exact:true});await focus(page,add);await command(page,'confirm');assert.match(await modal.getByRole('alert').innerText(),/已在全局快捷应用库/);assert.deepEqual(await page.evaluate(()=>({apps:structuredClone(window.__bootMemory.apps),calls:structuredClone(window.__bootMemory.calls)})),before);assert.equal(await add.isEnabled(),true);await command(page,'back');await modal.waitFor({state:'detached'});assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);return {duplicateRejected:true,globalNamePreserved:true,gamepadBack:true};
  });
  await test('mode editing is separate from global; following is read-only and own settings survive follow and reopen',height,async()=>{
   await page.goto(origin+'/');await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button')?.disabled);
   const initial=await page.evaluate(()=>structuredClone(window.__bootMemory.document.global));
   const edit=page.getByRole('button',{name:'编辑配置',exact:true});await focus(page,edit);await command(page,'confirm');await page.locator('.boot-workbench').waitFor();
   const selectMode=async id=>{const button=page.locator('[data-preview-mode="'+id+'"]');await focus(page,button);await command(page,'confirm');};
   await selectMode('xbox');const performanceCategory=page.locator('[data-boot-category="performance"]');await focus(page,performanceCategory);await command(page,'confirm');
   const module=page.locator('[data-boot-module="performance"]'),follow=module.getByRole('button',{name:'跟随全局',exact:true}),own=module.getByRole('button',{name:'单独设置',exact:true});
   const dropdown=()=>page.locator('[data-field="performance.controls.ac.mode"] button');
   const choose=async label=>{await focus(page,dropdown());await command(page,'confirm');await page.locator('[role="listbox"]').waitFor();const indices=await page.locator('[role="listbox"]').getByRole('option').evaluateAll((nodes,label)=>({current:nodes.findIndex(n=>n===document.activeElement),target:nodes.findIndex(n=>n.textContent.trim()===label)}),label);assert(indices.current>=0&&indices.target>=0);for(let i=0;i<Math.abs(indices.target-indices.current);i++)await command(page,indices.target>indices.current?'nav-down':'nav-up');await command(page,'confirm');await page.locator('[role="listbox"]').waitFor({state:'detached'});};
   assert.equal(await follow.getAttribute('aria-pressed'),'true');assert.equal(await dropdown().isDisabled(),true);
   await focus(page,own);await command(page,'confirm');await choose('手动模式');await selectMode('global');assert.match(await dropdown().innerText(),/自动模式/);await selectMode('steam');assert.match(await dropdown().innerText(),/自动模式/);
   await selectMode('xbox');assert.match(await dropdown().innerText(),/手动模式/);await focus(page,follow);await command(page,'confirm');assert.match(await dropdown().innerText(),/自动模式/);
   await focus(page,own);await command(page,'confirm');assert.match(await dropdown().innerText(),/手动模式/);await focus(page,follow);await command(page,'confirm');
   assert.equal(await page.locator('[data-boot-category="controller"],[data-boot-module="controller"]').count(),0);
   const revision=await page.evaluate(()=>window.__bootMemory.document.revision),save=page.locator('.boot-workbench-top button').filter({hasText:'保存预设'});await focus(page,save);await command(page,'confirm');await page.waitForFunction(r=>window.__bootMemory.document.revision>r,revision);
   const saved=await page.evaluate(()=>window.__bootMemory.document);assert.deepEqual(saved.global,initial);assert.equal(saved.scenes.xbox.overrides.performance,undefined);assert.equal(saved.scenes.xbox.rememberedOverrides.performance.controls.ac.mode,'manual');assert.equal(saved.scenes.steam.overrides.performance,undefined);
   await command(page,'back');await page.locator('.boot-workbench').waitFor({state:'detached'});await focus(page,edit);await command(page,'confirm');await page.locator('.boot-workbench').waitFor();await selectMode('xbox');await focus(page,performanceCategory);await command(page,'confirm');await focus(page,own);await command(page,'confirm');assert.match(await dropdown().innerText(),/手动模式/);await focus(page,follow);await command(page,'confirm');assert.match(await dropdown().innerText(),/自动模式/);
   return {globalUntouched:true,inheritedReadOnly:true,ownPriority:true,inactiveOwnRemembered:true,retiredControllerAbsent:true,gamepadActions:true};
  });

  await test('late older overview receipt cannot replace a newer successful editor save',height,async()=>{
   await page.goto(origin+'/');await page.waitForSelector('.boot-mode-cards');
   await page.evaluate(()=>{window.__bootMemory.snapshotNextOverviewRead=true;window.__bootMemory.holdNextOverviewRead=true;window.__bootMemory.completeStartup('global');});
   await page.waitForFunction(()=>typeof window.__bootMemory.releaseOverviewRead==='function');
   await page.getByRole('button',{name:'编辑配置',exact:true}).click();await page.locator('.boot-workbench').waitFor();await page.locator('[data-boot-category="input"]').click();
   const toggle=page.locator('[data-field="gyro.motion.enabled"] [role="switch"]'),previous=await toggle.getAttribute('aria-checked');await toggle.click();const changed=await toggle.getAttribute('aria-checked');assert.notEqual(changed,previous);
   const revision=await page.evaluate(()=>window.__bootMemory.document.revision),save=page.locator('.boot-workbench-top button').filter({hasText:'保存预设'});await save.click();await page.waitForFunction(r=>window.__bootMemory.document.revision===r+1,revision);await page.waitForFunction(()=>document.querySelector('.boot-workbench-top button.primary')?.disabled??true);
   await page.evaluate(()=>window.__bootMemory.releaseOverviewRead());await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   assert.equal(await toggle.getAttribute('aria-checked'),changed,'late overview rolled the saved draft back');assert.equal(await save.isDisabled(),true);assert.equal(await page.evaluate(()=>window.__bootMemory.document.revision),revision+1);
   return {olderRevision:revision,newerRevision:revision+1,savedDraftPreserved:true};
  });
  await test('four-mode category, dropdown and modal lifecycle churn does not break Vue DOM anchors',height,async()=>{
   await page.goto(origin+'/');await page.getByRole('button',{name:'编辑配置',exact:true}).click();await page.locator('.boot-workbench').waitFor();
   const categories=await page.locator('.boot-workbench nav button').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-boot-category')));let transitions=0,dropdowns=0;
   for(let mode=0;mode<4;mode++)for(const category of categories){
    await page.locator('.boot-mode-strip button').nth(mode).click();await page.locator('[data-boot-category="'+category+'"]').click();
    const dropdown=page.locator('.boot-workbench .dd-trigger:enabled').first();if(await dropdown.count()){await dropdown.click();await page.locator('[role="listbox"]').waitFor();await page.locator('.boot-mode-strip button').nth((mode+1)%4).click();await page.locator('[role="listbox"]').waitFor({state:'detached'});dropdowns++;}transitions++;
   }
   assert.equal(await page.locator('[data-boot-module="controller"]').count(),0);assert.equal(await page.locator('.boot-workbench').count(),1);await page.locator('[data-boot-close]').click();await page.locator('.boot-workbench').waitFor({state:'detached'});
   return {modes:4,categories:categories.length,transitions,dropdowns,retiredEditorAbsent:true};
  });

  await test('malformed startup notifications cannot crash or refresh the editor',height,async()=>{
   await page.goto(origin+'/');await page.waitForFunction(()=>window.__bootMemory.overviewReads>=1);await page.getByRole('button',{name:'编辑配置',exact:true}).click();await page.locator('.boot-workbench').waitFor();
   const before=await page.evaluate(()=>({reads:window.__bootMemory.overviewReads,doc:window.__bootMemory.document}));
   await page.evaluate(()=>{const valid={mode:'global',applied:[],skipped:[],pending:[]};for(const patch of [{mode:'unknown'},{applied:null},{skipped:[null]},{pending:[{}]},{pending:[123]}])window.dispatchEvent(new CustomEvent('boot-mode:changed',{detail:{...valid,...patch}}));const circular={...valid,pending:[null]};circular.circular=circular;window.dispatchEvent(new CustomEvent('boot-mode:changed',{detail:circular}));});
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));assert.deepEqual(await page.evaluate(()=>({reads:window.__bootMemory.overviewReads,doc:window.__bootMemory.document})),before);assert.equal(await page.locator('.boot-workbench').count(),1);return {invalidNotifications:6,noRefresh:true,noWrite:true};
  });
  await page.close();
 }
 await test('no page errors or non-loopback network requests',null,async()=>{assert.deepEqual(report.pageErrors,[]);assert.deepEqual(report.networkRejected,[]);});
  report.fullSelectionCompleted=true;report.pass=report.assertions.length>0&&report.assertions.every(a=>a.pass);
 }catch(error){if(!error?.bootBrowserCaseFailure)report.assertions.push({name:'build and mount actual components',pass:false,error:error.stack||String(error)});}
finally{
 try{await browserRun?.close();}catch(error){report.pass=false;report.assertions.push({name:'close browser and reclaim scratch',pass:false,error:error.stack||String(error)});}
 if(server)await new Promise(resolve=>server.close(resolve));report.counts={passed:report.assertions.filter(a=>a.pass).length,failed:report.assertions.filter(a=>!a.pass).length};writeBootFixtureFile(out,reportName,JSON.stringify(report,null,2));}
console.log(JSON.stringify({pass:report.pass,counts:report.counts,report:path.join(out,'boot-modes-browser.json'),failures:report.assertions.filter(a=>!a.pass).map(a=>({height:a.height,name:a.name,error:a.error.split('\n')[0].slice(0,240)}))},null,2));if(!report.pass)process.exitCode=1;
}
