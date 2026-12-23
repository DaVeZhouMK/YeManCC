// Real Vue component, controls and production API wrappers; IPC/settings use explicit memory ports.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
const repo=process.cwd(),args=process.argv.slice(2),outputArg=args[0]?.startsWith('--')||!args.length?null:args.shift(),requestedColorCaseIds=[];
assert(outputArg===null||outputArg.trim(),'Empty evidence directory');
assert(!path.relative(repo,'G:/YeManCC-Work/Mainline/YeManCC-source/YeManCC'));
let componentSource,ownershipOnly=false,busyOnly=false;
for(let i=0;i<args.length;i++){
 const option=args[i];
 if(option==='--busy-only'){assert(!busyOnly);busyOnly=true;continue;}
 if(option==='--ownership-only'){assert(!ownershipOnly,'Repeated ownership selection');ownershipOnly=true;continue;}
 assert(option==='--component-source'||option==='--color-case','Unsupported argument: '+option);
 const value=args[++i];
 assert(typeof value==='string'&&value.trim()&&!value.startsWith('--'),'Missing or empty value: '+option);
 if(option==='--component-source'){assert(componentSource===undefined,'Duplicate --component-source');componentSource=value;}
 else{assert(!requestedColorCaseIds.includes(value),'Duplicate --color-case: '+value);requestedColorCaseIds.push(value);}
}
assert(!busyOnly||(!ownershipOnly&&!requestedColorCaseIds.length));
assert(!ownershipOnly||requestedColorCaseIds.length===0,'Ownership and color selections are mutually exclusive');
// Expand the original admitted catalog row/effect/height cases before any output or browser execution.
const catalogPath=path.join(repo,'capabilities/hc-device-catalog.json'),catalogBefore=fs.readFileSync(catalogPath);
const lightingCatalog=JSON.parse(catalogBefore.toString('utf8').replace(/^\uFEFF/,''));
const lightingRows=[...lightingCatalog.domains.lighting.rows,...lightingCatalog.domains.lighting.extensionRows];
const colorCaseIds=[720,800].flatMap(height=>lightingRows.flatMap(row=>row.declaredEffects.filter(mode=>mode!=='preset'||row.presetAvailable).map(mode=>row.name+'-'+mode+'-'+height)));
for(const id of requestedColorCaseIds)assert(colorCaseIds.includes(id),'Unknown or unavailable --color-case: '+id);
const directedColorCases=requestedColorCaseIds.length>0;
const expectedColorCaseIds=directedColorCases?colorCaseIds.filter(id=>requestedColorCaseIds.includes(id)):colorCaseIds;
assert(expectedColorCaseIds.length>0,'Empty color-case selection');
const {makeFreshCalibrationFixtureOutput}=await import('./fixtures/hc_reviewed_calibration/toolchain.mjs');
const {bootFixtureChildEnvironment}=await import('./boot_modes_fixture/harness.mjs');
const {withBrowserFixtureOutput}=await import('./fixtures/browser_fixture_output.mjs');
const temporary=outputArg===null;
if(temporary)await withBrowserFixtureOutput(null,dir=>run(path.resolve(dir)));
else run(makeFreshCalibrationFixtureOutput('G:/YeManCC-Work/Testing/YMCC/Evidence',path.resolve(outputArg)));
function run(out){
const component=componentSource===undefined?path.join(repo,'src/components/ControllerFeedbackCapabilitiesCard.vue'):path.resolve(componentSource);
const sourceBefore=fs.readFileSync(component),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const sourceClosure=['src/components/ControllerFeedbackCapabilitiesCard.vue','src/components/Dropdown.vue','src/components/Slider.vue','src/components/Toggle.vue','src/components/InlineIcon.vue','src/bridge/api.ts','src/gamepad/sliderRepeat.ts','src/gamepad/engine.ts','src/gamepad/focus.ts','src/gamepad/spatial.ts','src/gamepad/performanceNavigation.ts','src/styles/tokens.css','capabilities/hc-device-catalog.json','tools/controller_lighting_operations_browser_selftest.mjs','tools/controller_lighting_lifecycle_browser_selftest.mjs'];
const sourceHashes=Object.fromEntries(sourceClosure.map(p=>[p,hash(fs.readFileSync(path.join(repo,p)))]));

let script=fs.readFileSync(path.join(repo,'tools/controller_lighting_operations_browser_selftest.mjs'),'utf8');
const replace=(before,after)=>{assert(script.includes(before),'Baseline fixture changed: '+before);script=script.replace(before,after)};
replace("const {build}=req('esbuild')","const {build,stop}=req('esbuild')");
replace("fs.readFileSync(a.path,'utf8')","fs.readFileSync(a.path.endsWith('ControllerFeedbackCapabilitiesCard.vue')?"+JSON.stringify(component)+":a.path,'utf8')");
replace("import{createApp,h}from'vue';import Card","import{createApp,h,KeepAlive,ref}from'vue';import Card");
replace('window.mount=(scenario)=>','window.unmount=()=>{app?.unmount();app=undefined};window.mount=(scenario)=>');
replace("app=createApp({render:()=>h(Card)});app.mount('#app')", "app=createApp({setup(){const shown=ref(true);window.showCard=()=>shown.value=true;window.hideCard=()=>shown.value=false;return()=>window.__useKeepAlive?h(KeepAlive,null,()=>shown.value?h(Card):null):h(Card)}});app.mount('#app')");
replace('vibrationAvailable:false,physicalPrimarySlot:-1','vibrationAvailable:!!window.__allowVibration,physicalPrimarySlot:-1');
replace('return structuredClone(window.f.settings)};export async function saveSettingsSection',
 'const result=structuredClone(window.f.settings);if(window.__deferSettings)await new Promise(resolve=>window.__pendingSettings.push(resolve));scope.check();return result};export async function saveSettingsSection');

const apiPath=path.join(repo,'src/bridge/api.ts'),apiBefore=fs.readFileSync(apiPath);
const ipcMemory=String.raw`export function emitNativeEvent(){}
export function on(){return ()=>{}}
export async function invoke(cmd,args={},options={}){
 (window.__ipcLedger??=[]).push({cmd,args:structuredClone(args),options:structuredClone(options)});
 if(cmd==='gamepad.feedbackCapabilities'){
  const result=structuredClone(window.f.caps);
  if(window.__deferCaps)return await new Promise(resolve=>window.__pendingCaps.push(()=>resolve(result)));
  return result;
 }
 if(cmd==='gamepad.setLed'){window.f.applies.push(structuredClone(args));(window.__ownershipLedger??=[]).push({op:'apply',args:structuredClone(args)});if(window.__holdLed)await new Promise(resolve=>window.__releaseLed=resolve);if(window.__failedLed)return {ok:false,reason:'write-failed'};if(window.__busyLed>0){window.__busyLed--;return {ok:false,reason:'owner-lease-busy'}}return args.ownership==='oem'?(window.__ownershipReply??{ok:true,ownershipRequestCompleted:true,physicalEffectVerified:false}):{ok:true}}
 if(cmd==='gamepad.vibrate'){(window.__vibrations??=[]).push(args.strength);return {ok:true}}
 if(cmd==='clipboard.writeText')return {};
 throw Error('Unexpected actual API command: '+cmd);
}`;
replace('const bundle=await build(',
 `mocks['./ipc']=mocks['@/bridge/ipc']=${JSON.stringify(ipcMemory)};\n`+
 `mocks['@/bridge/api']=${JSON.stringify('export {gamepadFeedback} from '+JSON.stringify(apiPath)+';')};\n`+
 'const bundle=await build(');

replace("async function saveSettingsSection(section,value){window.f.saved.push", "async function saveSettingsSection(section,value){if(window.__ownershipSaveFail)throw Error('memory durable-save refusal');if(window.__ownershipDeferSave)await new Promise(resolve=>window.__ownershipSavePending=resolve);(window.__ownershipLedger??=[]).push({op:'save',ownership:value.feedback.lighting.ownership});window.f.saved.push");
replace('app=createApp({setup()',`if(window.__ownershipSetup){Object.assign(window.f.caps,window.__ownershipSetup.caps);Object.assign(window.f.settings.gamepad.feedback.lighting,window.__ownershipSetup.light)}app=createApp({setup()`);

// Reuse the production navigation slice and its real geometry/focus helpers.
const navigationInputs=['src/gamepad/engine.ts','src/gamepad/focus.ts','src/gamepad/spatial.ts','src/gamepad/performanceNavigation.ts','src/gamepad/controlScope.ts','src/bridge/keyFeedback.ts'];
const navigationBefore=Object.fromEntries(navigationInputs.map(p=>[p,hash(fs.readFileSync(path.join(repo,p)))]));
const engine=fs.readFileSync(path.join(repo,navigationInputs[0]),'utf8');
const focusStart=engine.indexOf('function focusables('),focusEnd=engine.indexOf('function isRangeInput(',focusStart);
assert(focusStart>=0&&focusEnd>focusStart,'Production focus slice boundary');
const engineFunction=signature=>{const start=engine.indexOf(signature),end=engine.indexOf('\n}',start);assert(start>=0&&end>start);return engine.slice(start,end+2)};
const navModule=`import{GAMEPAD_DROPDOWN_MENU,gamepadTargetInCurrentLayer,isGamepadFocusCandidate,openGamepadDropdown,topGamepadModal}from ${JSON.stringify(path.join(repo,'src/gamepad/controlScope.ts'))};import{feedbackOnGamepadFocusMove}from ${JSON.stringify(path.join(repo,'src/bridge/keyFeedback.ts'))};import{focusGamepadElement,setGamepadFocused,recoverGamepadFocus}from ${JSON.stringify(path.join(repo,'src/gamepad/focus.ts'))};import{spatialNavigationTarget,createSpatialMeasurements,type SpatialMeasurements}from ${JSON.stringify(path.join(repo,'src/gamepad/spatial.ts'))};import{performancePanelTarget}from ${JSON.stringify(path.join(repo,'src/gamepad/performanceNavigation.ts'))};const FOCUSABLE='button:not([disabled]):not([tabindex="-1"]):not([data-gp-ignore]), input:not([disabled]):not([tabindex="-1"]):not([data-gp-ignore]), select:not([disabled]):not([tabindex="-1"]):not([data-gp-ignore]), [tabindex]:not([tabindex="-1"]):not([data-gp-ignore])';let sliderEditMode=false;export const isMouseModeSuppressed=()=>false;${engineFunction('function keepFanNodeEditorIn(')}\n${engineFunction('function offerPageCommand(')}\n${engine.slice(focusStart,focusEnd)}\nexport{moveFocus as testMoveFocus,focusables as testFocusables,focusGamepadElement as testFocus};`;
replace('const bundle=await build(',`mocks['@/gamepad/focus']=${JSON.stringify('export * from '+JSON.stringify(path.join(repo,'src/gamepad/focus.ts'))+';')};mocks['@/gamepad/engine']=${JSON.stringify(navModule)};\nconst bundle=await build(`);
replace("import{createApp,h,KeepAlive,ref}from'vue';import Card", "import{createApp,h,KeepAlive,ref}from'vue';import*as Nav from'@/gamepad/engine';window.__lightingNavigation=Nav;import Card");
// Reuse the catalog rows resolved above; no separate case registration.
replace('app=createApp({setup()',`if(window.__lightingRow){const r=window.__lightingRow;window.f.caps={...window.f.caps,ledAvailable:true,brightnessAvailable:r.brightness,supportsSecondColor:r.secondColor,lightingFixedSpeed:r.fixedSpeed===true,presetSupportsSecondColor:r.presetSecondColor===true,ledEffects:r.declaredEffects,ledPresets:r.presetAvailable?(r.presets??Array.from({length:11},(_,i)=>({id:'LEDPreset_OneXPlayerX1_Preset'+String(i+1).padStart(2,'0'),label:'预设 '+(i+1)}))):[],presetDeclared:r.presetDeclared,presetImplemented:r.presetAvailable};Object.assign(window.f.settings.gamepad.feedback.lighting,{mode:window.__lightingMode,color:'#2ea6ff',color2:'#9d7cff'})}app=createApp({setup()`);
const colorTests=String.raw`
 const colorControls=[],actualColorCaseIds=[];
 const saveColorControls=(final=false)=>{if(directedColorCases&&!final)return;fs.writeFileSync(path.join(out,'catalog-color-controls.json'),JSON.stringify({status:colorControls.every(c=>c.status==='PASS')&&(!directedColorCases||(colorControls.length===expectedColorCaseIds.length&&JSON.stringify(actualColorCaseIds)===JSON.stringify(expectedColorCaseIds)))?'PASS':'FAIL',cases:colorControls,selection:{directed:directedColorCases,requestedCaseIds:requestedColorCaseIds,expectedCaseIds:expectedColorCaseIds,actualCaseIds:actualColorCaseIds},hardwareIo:false,scope:'Unified catalog rows -> real Vue controls -> production API memory boundary'},null,2),directedColorCases?{flag:'wx'}:undefined);};
 try{
 for(const height of [720,800]){
  await page.setViewportSize({width:1280,height});
  for(const row of LIGHTING_ROWS)for(const mode of row.declaredEffects.filter(m=>m!=='preset'||row.presetAvailable)){
    const caseId=row.name+'-'+mode+'-'+height;
    if(directedColorCases&&!expectedColorCaseIds.includes(caseId))continue;
    actualColorCaseIds.push(caseId);
   await page.evaluate(({row,mode})=>{window.unmount();window.__useKeepAlive=false;window.__deferCaps=false;window.__deferSettings=false;window.__lightingRow=row;window.__lightingMode=mode;window.mount('mini')},{row,mode});
   await page.waitForFunction(()=>window.f.applies.length===1);
   await page.waitForFunction(()=>document.querySelectorAll('[role="listbox"]').length===0);
   const split=mode==='ambilight',expectedCount=mode==='preset'?(row.presetSecondColor?1:0):(row.secondColor||split?2:1);
   const actual=await page.evaluate(()=>({colors:document.querySelectorAll('.color-field').length,brightness:document.querySelectorAll('input[aria-label="亮度"]').length,speedDisabled:document.querySelector('input[aria-label="速度"]').disabled,mode:window.f.applies[0].mode}));
   const expected={colors:expectedCount,brightness:row.brightness?1:0,speedDisabled:row.fixedSpeed===true||['solid','ambilight','preset'].includes(mode),mode};
   colorControls.push({id:row.name+'-'+mode+'-'+height,actual,expected,status:JSON.stringify(actual)===JSON.stringify(expected)?'PASS':'FAIL',hardwareIo:false});
   saveColorControls();
   assert.deepEqual(actual,expected,'Catalog effect must expose every consumed color: '+row.name+':'+mode);
    if(directedColorCases)continue;
   if(mode==='preset'){
    await page.locator('.preset-field button').first().click();assert.equal(await page.getByRole('option').count(),(row.presets??Array(11)).length);await page.keyboard.press('Escape');await page.waitForFunction(()=>document.querySelectorAll('[role="listbox"]').length===0);
    if(row.presetSecondColor){
     assert.equal(await page.locator('.color-field .field-label').textContent(),'标志与功能键颜色');
     const presetId=await page.evaluate(()=>window.f.applies[0].presetId);
     await page.locator('.color-field button').first().click();await page.getByRole('option',{name:'翠绿',exact:true}).click();await page.waitForFunction(()=>window.f.applies.length===2);
     const next=await page.evaluate(()=>window.f.applies.at(-1));assert.equal(next.presetId,presetId);assert.equal(next.color2,'#2f9e44');
     colorControls.push({id:row.name+'-preset-secondary-'+height,status:'PASS',presetId:next.presetId,secondColor:next.color2,hardwareIo:false});saveColorControls();
    }
   }
   if(split){
    assert.equal(await page.locator('.color-field .field-label').allTextContents().then(v=>v.join('/')),'左侧颜色/右侧颜色');
    assert.match(await page.locator('.lighting-effect-hint').textContent(),/固定配色/);
    const before=await page.evaluate(()=>structuredClone(window.f.applies.at(-1)));
    await page.locator('.color-field').nth(1).locator('button').first().click();
    await page.getByRole('option',{name:'翠绿',exact:true}).click();
    await page.waitForFunction(()=>window.f.applies.length===2);
    const after=await page.evaluate(()=>({call:window.f.applies.at(-1),saved:window.f.saved.at(-1).value.feedback.lighting}));
    assert.equal(after.call.color,before.color,'Right edit must preserve the left color');assert.equal(after.call.color2,'#2f9e44');assert.equal(after.saved.color2,after.call.color2);
    await page.locator('.color-field').nth(0).locator('button').first().click();await page.getByRole('option',{name:'珊瑚',exact:true}).click();
    await page.waitForFunction(()=>window.f.applies.length===3);
    const leftEdited=await page.evaluate(()=>window.f.applies.at(-1));assert.equal(leftEdited.color,'#ff7a59');assert.equal(leftEdited.color2,'#2f9e44');
    const navigation=await page.evaluate(()=>{
     const nav=window.__lightingNavigation,nodes=nav.testFocusables(),left=document.querySelectorAll('.color-field button')[0],right=document.querySelectorAll('.color-field button')[1];
     const edges=nodes.map(()=>[]);for(let i=0;i<nodes.length;i++)for(const [dx,dy]of [[-1,0],[1,0],[0,-1],[0,1]]){nav.testFocus(nodes[i]);nav.testMoveFocus(dx,dy);edges[i].push(nodes.indexOf(document.activeElement))}
     const reach=start=>{const seen=new Set([start]),todo=[start];while(todo.length)for(const next of edges[todo.shift()])if(next>=0&&!seen.has(next)){seen.add(next);todo.push(next)}return seen};
     const li=nodes.indexOf(left),ri=nodes.indexOf(right);nav.testFocus(right);
     return{leftPresent:li>=0,rightPresent:ri>=0,rightReachable:reach(li).has(ri),leftReturnable:reach(ri).has(li),disabledExcluded:nodes.every(n=>!n.disabled&&!n.closest('[inert]'))};
    });assert(Object.values(navigation).every(Boolean),'Production gamepad navigation must reach and return from both colors');
    await page.locator('.color-field').nth(1).locator('button').first().dispatchEvent('gp:dropdown-open',{bubbles:true,cancelable:true});await page.getByRole('listbox').waitFor();
    const backConsumed=await page.evaluate(()=>!window.dispatchEvent(new Event('ipc:gamepad-back',{cancelable:true})));assert(backConsumed,'B must be consumed by the open color menu');await page.getByRole('listbox').waitFor({state:'detached'});
    assert(await page.locator('.color-field').nth(1).locator('button').first().evaluate(el=>document.activeElement===el),'B returns focus to the right color');
    assert.equal(await page.evaluate(()=>window.f.applies.length),3,'Opening/cancelling a color menu must not write lighting');
    colorControls.push({id:row.name+'-production-navigation-'+height,status:'PASS',...navigation,hardwareIo:false});saveColorControls();
    const bounds=await page.locator('.light-bubble').boundingBox();assert(bounds&&bounds.x>=0&&bounds.x+bounds.width<=1280,'Both color controls remain inside the viewport');
    if(keepLightingImages&&row.name==='ClawA1M')await page.screenshot({path:path.join(out,'claw-a1m-two-colors-'+height+'.png'),fullPage:true});
    colorControls.push({id:row.name+'-independent-colors-'+height,status:'PASS',left:leftEdited.color,right:leftEdited.color2,hardwareIo:false});saveColorControls();
   }
  }
 }
 assert.deepEqual(actualColorCaseIds,expectedColorCaseIds,'Exact original base color-case selection');
 if(directedColorCases){assert.deepEqual(colorControls.map(c=>c.id),expectedColorCaseIds,'Directed execution must contain only requested base cases');cases.push(...actualColorCaseIds);}
 }finally{if(directedColorCases)saveColorControls(true);}
 await page.evaluate(()=>{window.__lightingRow=undefined;window.unmount()});
`;
const defaultTests=' const directedColorCases='+JSON.stringify(directedColorCases)+';\n const requestedColorCaseIds='+JSON.stringify(requestedColorCaseIds)+';\n const expectedColorCaseIds='+JSON.stringify(expectedColorCaseIds)+';\n'+(busyOnly?'':colorTests.replace('LIGHTING_ROWS',JSON.stringify(lightingRows.map(({name,deviceClass,brightness,secondColor,declaredEffects,presetDeclared,presetAvailable,presets,fixedSpeed,presetSecondColor})=>({name,deviceClass,brightness,secondColor,declaredEffects,presetDeclared,presetAvailable,presets,fixedSpeed,presetSecondColor})))))+(directedColorCases?'':String.raw`
 const lifecycle=[];
 const record=(id,height,actual,expected)=>lifecycle.push({id:id+'-'+height,viewport:{width:1280,height},actual,expected,status:JSON.stringify(actual)===JSON.stringify(expected)?'PASS':'FAIL',hardwareIo:false});
 async function resetCase(options={}){
  await page.evaluate(options=>{
   window.unmount();window.__useKeepAlive=!!options.keepAlive;
   window.__deferCaps=!!options.deferCaps;window.__deferSettings=!!options.deferSettings;
   window.__pendingCaps=[];window.__pendingSettings=[];window.mount(options.busy?'x2mini':'mini');
  },options);
 }
 for(const height of [720,800]){
  await page.setViewportSize({width:1280,height});
  await page.evaluate(()=>{window.__holdLed=true;window.__releaseLed=null});
  await resetCase({busy:true});
  await page.waitForFunction(()=>!!window.__releaseLed);
  for(const name of ['副灯呼吸','常亮']){
   await page.locator('.effect-field button').first().click();
   await page.getByRole('option',{name,exact:true}).click();
   await page.waitForTimeout(400);
  }
  assert.equal(await page.evaluate(()=>window.f.applies.length),1,'Only one helper may run');
  await page.evaluate(()=>{window.__holdLed=false;window.__releaseLed()});
  await page.waitForFunction(()=>window.f.applies.length===2);
  record('busy-latest-only',height,await page.evaluate(()=>window.f.applies[1].mode),'solid');
  await page.evaluate(()=>window.__busyLed=2);
  await resetCase({busy:true});
  await page.waitForFunction(()=>window.f.applies.length===3);
  record('busy-retry',height,await page.evaluate(()=>new Set(window.f.applies.map(a=>JSON.stringify(a))).size),1);
  await page.evaluate(()=>window.__busyLed=1);
  await resetCase({busy:true});
  await page.waitForFunction(()=>window.f.applies.length===1);
  await page.evaluate(()=>window.unmount());
  await page.waitForTimeout(400);
  record('busy-unmount',height,await page.evaluate(()=>window.f.applies.length),1);
  await page.evaluate(()=>window.__busyLed=20);
  await resetCase({busy:true});
  await page.getByText(/灯光应用失败.*owner-lease-busy/).waitFor({timeout:6000});
  record('busy-limit',height,await page.evaluate(()=>window.f.applies.length),5);
  await page.evaluate(()=>{window.__busyLed=0;window.__failedLed=true});
  await resetCase({busy:true});
  await page.getByText(/灯光应用失败.*write-failed/).waitFor();
  record('no-uncertain-retry',height,await page.evaluate(()=>window.f.applies.length),1);
  await page.evaluate(()=>window.__failedLed=false);
  if(busyOnly)continue;
  for(const keepAlive of [false,true]){
   await resetCase({keepAlive});
   await page.waitForFunction(()=>window.f.applies.length===1);
   const before=await page.evaluate(()=>window.f.applies.length);
   await page.getByRole('slider',{name:'亮度',exact:true}).evaluate(el=>{el.value='61';el.dispatchEvent(new Event('input',{bubbles:true}))});
   await page.waitForFunction(()=>window.f.saved.length>0);
   await page.evaluate(keepAlive=>keepAlive?window.hideCard():window.unmount(),keepAlive);
   await page.waitForTimeout(400);
   record(keepAlive?'deactivate-cancels-queued-write':'unmount-cancels-queued-write',height,{additionalWrites:await page.evaluate(()=>window.f.applies.length)-before},{additionalWrites:0});
   if(keepAlive){
    await page.evaluate(()=>window.showCard());
    await page.getByRole('slider',{name:'亮度',exact:true}).waitFor();
    await page.getByRole('slider',{name:'亮度',exact:true}).evaluate(el=>{el.value='72';el.dispatchEvent(new Event('input',{bubbles:true}))});
    await page.waitForTimeout(400);
    record('reactivation-allows-new-explicit-write',height,await page.evaluate(()=>({lastBrightness:window.f.applies.at(-1)?.brightness})),{lastBrightness:72});
   }
  }
  for(const keepAlive of [false,true]){
   await resetCase({keepAlive,deferCaps:true});
   await page.waitForFunction(()=>window.__pendingCaps.length>0);
   await page.evaluate(keepAlive=>{if(keepAlive)window.hideCard();else window.unmount()},keepAlive);
   await page.waitForTimeout(20);
   await page.evaluate(()=>{window.__deferCaps=false;window.__pendingCaps.splice(0).forEach(resolve=>resolve())});
   await page.waitForTimeout(100);
   record(keepAlive?'late-capabilities-after-deactivation':'late-capabilities-after-unmount',height,{writes:await page.evaluate(()=>window.f.applies.length)},{writes:0});
  }
  for(const keepAlive of [false,true]){
   await resetCase({keepAlive,deferSettings:true});
   await page.waitForFunction(()=>window.__pendingSettings.length>0);
   await page.evaluate(keepAlive=>{if(keepAlive)window.hideCard();else window.unmount()},keepAlive);
   await page.waitForTimeout(20);
   await page.evaluate(()=>{window.__deferSettings=false;window.__pendingSettings.splice(0).forEach(resolve=>resolve())});
   await page.waitForTimeout(100);
   record(keepAlive?'late-settings-after-deactivation':'late-settings-after-unmount',height,{writes:await page.evaluate(()=>window.f.applies.length)},{writes:0});
  }
  for(const keepAlive of [false,true]){
   await page.evaluate(()=>{window.__allowVibration=true;window.__vibrations=[]});
   await resetCase({keepAlive});
   await page.waitForFunction(()=>window.f.applies.length===1);
   await page.getByRole('button',{name:'立即震动',exact:true}).evaluate((el,keepAlive)=>{
    el.click();
    if(keepAlive)window.hideCard();else window.unmount();
   },keepAlive);
   await page.waitForFunction(()=>window.__vibrations.length>=1);
   await page.waitForTimeout(220);
   record(keepAlive?'deactivate-revokes-second-rumble-pulse':'unmount-revokes-second-rumble-pulse',height,{pulses:await page.evaluate(()=>window.__vibrations.length)},{pulses:1});
   await page.evaluate(()=>{window.__allowVibration=false});
  }
  await resetCase({keepAlive:true,deferCaps:true});
  await page.waitForFunction(()=>window.__pendingCaps.length>0);
  await page.evaluate(()=>window.hideCard());
  await page.waitForTimeout(20);
  await page.evaluate(()=>{window.__deferCaps=false;window.f.caps.ledAvailable=false;window.showCard()});
  await page.waitForTimeout(60);
  await page.evaluate(()=>window.__pendingCaps.splice(0).forEach(resolve=>resolve()));
  await page.waitForTimeout(100);
  record('old-capability-response-cannot-reenable-new-session',height,{writes:await page.evaluate(()=>window.f.applies.length),enabled:await page.getByRole('switch',{name:'启用控制',exact:true}).isEnabled()},{writes:0,enabled:false});
  await resetCase();
  await page.waitForFunction(()=>window.f.applies.length===1);
  await page.getByRole('slider',{name:'亮度',exact:true}).evaluate(el=>{el.value='83';el.dispatchEvent(new Event('input',{bubbles:true}))});
  await page.waitForFunction(()=>window.f.applies.length===2);
  record('active-settings-still-consumed',height,await page.evaluate(()=>({brightness:window.f.applies[1].brightness,stored:window.f.settings.gamepad.feedback.lighting.brightness})),{brightness:83,stored:83});
 }
 await page.evaluate(()=>window.unmount());
 if(!busyOnly){
 const ledger=await page.evaluate(()=>window.__ipcLedger);
 for(const [cmd,timeout] of [['gamepad.feedbackCapabilities',2000],['gamepad.setLed',35000],['gamepad.vibrate',3000]]){
  const rows=ledger.filter(row=>row.cmd===cmd);
  assert(rows.length>0&&rows.every(row=>row.options.timeoutMs===timeout),'Actual API command and timeout contract: '+cmd);
 }
 fs.writeFileSync(path.join(out,'ipc-ledger.json'),JSON.stringify({actualProductionApi:true,calls:ledger,nativeIo:false},null,2));
 }
 fs.writeFileSync(path.join(out,'lifecycle-cases.json'),JSON.stringify({status:lifecycle.every(c=>c.status==='PASS')?'PASS':'FAIL',caseCount:lifecycle.length,failedCount:lifecycle.filter(c=>c.status==='FAIL').length,cases:lifecycle,hardwareIo:false,consumer:'actual Vue component lifecycle -> settings/debounce -> gamepadFeedback.setLed memory boundary'},null,2));
 assert.equal(lifecycle.filter(c=>c.status==='FAIL').length,0,'leaving lighting controls must revoke queued and pending initialization writes');
`);

const ownershipRows=lightingCatalog.domains.lighting.oemOwnership.filter(row=>['hc.device.AYANEO2S','hc.device.AYANEOAIR','hc.device.AYANEOAIR1S','hc.device.AYANEOAIRPlusAMD','hc.device.AYANEOSlide'].includes(row.deviceId));
assert.equal(ownershipRows.length,5,'Exact catalog ownership representatives');
assert.equal(ownershipRows.find(row=>row.deviceId==='hc.device.AYANEO2S')?.protocol,'legacy-cec','Field 2S must use the catalog Legacy CEc route');
const ownershipTests=String.raw`
 const requestedColorCaseIds=[],expectedColorCaseIds=[],actualColorCaseIds=[];
 const ownershipRows=OWNERSHIP_ROWS,ownershipCases=[];
 const mountOwnership=async(setup)=>{await page.evaluate(setup=>{window.unmount();window.__ownershipSetup=setup;window.__lightingRow=undefined;window.__useKeepAlive=true;window.__ownershipSaveFail=false;window.__ownershipDeferSave=false;window.__ownershipReply=undefined;window.__ownershipLedger=[];window.mount('mini')},setup);await page.waitForFunction(()=>!document.querySelector('.availability-chip')?.textContent?.includes('加载中'));await page.waitForFunction(()=>document.querySelectorAll('[role="listbox"]').length===0);};
 const choose=async(label)=>{await page.locator('.ownership-field button').first().click();await page.getByRole('option',{name:label,exact:true}).click();};
 const navOwnership=async()=>{const result=await page.evaluate(()=>{const nav=window.__lightingNavigation,nodes=nav.testFocusables();const choice=document.querySelector('.ownership-field button');const edges=nodes.map(()=>[]);for(let i=0;i<nodes.length;i++)for(const [dx,dy]of [[-1,0],[1,0],[0,-1],[0,1]]){nav.testFocus(nodes[i]);nav.testMoveFocus(dx,dy);edges[i].push(nodes.indexOf(document.activeElement))}const reach=start=>{const seen=new Set([start]),todo=[start];while(todo.length)for(const next of edges[todo.shift()])if(next>=0&&!seen.has(next)){seen.add(next);todo.push(next)}return seen};const at=nodes.indexOf(choice);return{present:at>=0,reachable:at>=0&&nodes.every((_,i)=>reach(i).has(at)),returnable:at>=0&&reach(at).size===nodes.length,hiddenExcluded:nodes.every(n=>!n.disabled&&!n.closest('[inert]')&&n.getClientRects().length>0),overflow:document.documentElement.scrollWidth>1280}});assert(result.present&&result.reachable&&result.returnable&&result.hiddenExcluded&&!result.overflow,JSON.stringify(result));return result;};
 for(const height of [720,800]){
  await page.setViewportSize({width:1280,height});
  await page.evaluate(()=>{window.__deferSettings=true;window.__pendingSettings=[]});
  await mountOwnership({caps:{machineFamily:'ayanero',ledAvailable:true,oemRestoreAvailable:true,ledEffects:['solid']},light:{enabled:false,ownership:'ymcc',mode:'solid'}});
  const enable=page.locator('.light-switch').first().getByRole('switch');
  await page.waitForFunction(()=>window.__pendingSettings.length===1);
  assert.equal(await enable.isEnabled(),false,'AYA enable must wait for saved settings');
  assert.equal(await page.locator('.ownership-field button').first().isEnabled(),false,'AYA ownership must wait for saved settings');
  await page.evaluate(()=>{window.__deferSettings=false;window.__pendingSettings.shift()()});
  await page.waitForFunction(()=>document.querySelector('.light-switch [role="switch"]')?.disabled===false);
  assert.equal(await page.evaluate(()=>window.f.applies.length),0,'Saved disabled state must not issue a write');
  await navOwnership();
  const explicit=await enable.evaluate(el=>{el.click();return new Promise(resolve=>setTimeout(()=>resolve({saved:window.f.saved.at(-1)?.value.feedback.lighting.enabled,applies:window.f.applies.map(a=>a.enabled),order:window.__ownershipLedger.map(row=>row.op)}),0))});
  assert.deepEqual(explicit,{saved:true,applies:[true],order:['save','apply']},'AYA explicit enable must commit after save without slider debounce');
  await page.getByRole('status').filter({hasText:'实体效果仍需手动确认'}).waitFor();
  cases.push('aya-enable-after-settings-'+height);
  await page.evaluate(()=>window.__ownershipSaveFail=true);
  await enable.click();
  await page.getByRole('status').filter({hasText:'灯光开关未保存'}).waitFor();
  assert.equal(await enable.getAttribute('aria-checked'),'true');
  assert.equal(await page.evaluate(()=>window.f.applies.length),1,'Save refusal must not issue a write');
  cases.push('aya-enable-save-failed-'+height);
  await page.evaluate(()=>window.__ownershipSaveFail=false);
  const disabled=await enable.evaluate(el=>{el.click();return new Promise(resolve=>setTimeout(()=>resolve({saved:window.f.saved.at(-1)?.value.feedback.lighting.enabled,applies:window.f.applies.map(a=>a.enabled)}),0))});
  assert.deepEqual(disabled,{saved:false,applies:[true,false]},'AYA explicit disable must commit once');
  cases.push('aya-disable-explicit-'+height);
  await page.evaluate(()=>{window.__settingsRuntimeFallback=true});
  await mountOwnership({caps:{machineFamily:'ayanero',ledAvailable:true,oemRestoreAvailable:true,ledEffects:['solid']},light:{enabled:true,ownership:'ymcc',mode:'solid'}});
  const failure=page.getByRole('status').filter({hasText:'未能读取已保存的灯光设置'});
  await failure.or(page.locator('.light-switch [role="switch"]:enabled')).first().waitFor();
  assert.equal(await enable.isEnabled(),false,'AYA runtime fallback must not unlock the LED switch');
  assert.equal(await failure.isVisible(),true);
  assert.equal(await page.locator('.ownership-field button').first().isEnabled(),false);
  assert.deepEqual(await page.evaluate(()=>[window.f.saved.length,window.f.applies.length]),[0,0]);
  await page.evaluate(()=>{window.hideCard()});
  await page.locator('.ownership-field').waitFor({state:'detached'});
  await page.evaluate(()=>{window.__settingsRuntimeFallback=false;window.showCard()});
  await page.waitForFunction(()=>window.f.applies.length===1);
  assert.deepEqual(await page.evaluate(()=>[window.f.saved.length,window.f.applies[0].enabled]),[0,true]);
  assert.equal(await enable.isEnabled(),true);
  cases.push('aya-settings-fallback-recovered-'+height);
  for(const row of ownershipRows){
   const id=row.deviceId+'-'+height;
   await mountOwnership({caps:{machineFamily:'ayanero',ledAvailable:true,oemRestoreAvailable:true,oemOwnershipProtocol:row.protocol,sharedChargeIndicatorDeclared:row.sharedChargeIndicatorDeclared,ledEffects:['solid'],brightnessAvailable:true},light:{enabled:true,ownership:'ymcc',mode:'solid',color:'#2ea6ff',color2:'#9d7cff',speed:55,brightness:65}});
   await page.waitForFunction(()=>window.f.applies.length===1);await navOwnership();
   await choose('原厂显示');await page.getByRole('status').filter({hasText:'归还请求已完成'}).waitFor();
   const switched=await page.evaluate(()=>({applies:window.f.applies,ledger:window.__ownershipLedger,saved:window.f.saved.at(-1).value.feedback.lighting}));
   assert.deepEqual(switched.applies.at(-1),{ownership:'oem'});assert.equal(switched.saved.ownership,'oem');assert.equal(switched.saved.color,'#2ea6ff');assert.equal(switched.ledger.at(-2).op,'save');assert.equal(switched.ledger.at(-1).op,'apply');
   assert.equal(await page.locator('.effect-field,.color-field,.light-slider-grid,.light-switch').count(),0);await navOwnership();
   assert.equal(await page.locator('.light-bubble').getByText('本机手册声明摇杆灯兼作充电显示。',{exact:false}).count(),row.sharedChargeIndicatorDeclared?1:0);
   await page.locator('.ownership-field button').first().dispatchEvent('gp:dropdown-open',{bubbles:true,cancelable:true});await page.getByRole('listbox').waitFor();
   assert(await page.evaluate(()=>!window.dispatchEvent(new Event('ipc:gamepad-back',{cancelable:true}))));await page.getByRole('listbox').waitFor({state:'detached'});assert(await page.locator('.ownership-field button').first().evaluate(n=>document.activeElement===n));
   assert.equal(await page.evaluate(()=>window.f.applies.length),2);await page.screenshot({path:path.join(out,id+'-oem.png'),fullPage:true});
   await choose('YMCC 灯效');await page.waitForFunction(()=>window.f.applies.length===3);const custom=await page.evaluate(()=>window.f.applies.at(-1));assert.equal(custom.color,'#2ea6ff');assert.equal(custom.color2,'#9d7cff');assert.equal(custom.brightness,65);await navOwnership();
   await page.evaluate(()=>window.__ownershipSaveFail=true);await choose('原厂显示');await page.getByRole('status').filter({hasText:'灯光来源保存失败'}).waitFor();assert.equal(await page.evaluate(()=>window.f.applies.length),3);assert.match(await page.locator('.ownership-field button').first().textContent(),/YMCC/);
   await page.evaluate(()=>{window.__ownershipSaveFail=false;window.__ownershipReply={ok:false,reason:'light-setter-oem-ownership-receipt-mismatch'}});await choose('原厂显示');await page.getByRole('status').filter({hasText:'原厂灯光归还未完成'}).waitFor();assert.equal(await page.evaluate(()=>window.f.applies.length),4);
   await mountOwnership({caps:{machineFamily:'ayanero',oemRestoreAvailable:true,ledAvailable:true,sharedChargeIndicatorDeclared:row.sharedChargeIndicatorDeclared},light:{ownership:'oem',enabled:true}});await page.locator('.ownership-field').waitFor();await page.waitForTimeout(300);assert.equal(await page.evaluate(()=>window.f.applies.length),0,'Mount cannot reissue OEM release');await page.evaluate(()=>window.hideCard());await page.waitForTimeout(20);await page.evaluate(()=>window.showCard());await page.locator('.ownership-field').waitFor();await page.waitForTimeout(300);assert.equal(await page.evaluate(()=>window.f.applies.length),0,'KeepAlive cannot reissue OEM release');
   ownershipCases.push(id);cases.push('ownership:'+id);
  }
  await mountOwnership({caps:{machineFamily:'ayanero',ledAvailable:true,oemRestoreAvailable:false},light:{ownership:'oem',enabled:true}});await page.getByRole('status').filter({hasText:'暂无经确认的原厂灯光归还通路'}).waitFor();assert.equal(await page.evaluate(()=>window.f.applies.length),0);await page.locator('.ownership-field button').first().click();assert.equal(await page.getByRole('option',{name:'原厂显示',exact:true}).getAttribute('aria-disabled'),'true');await page.getByRole('option',{name:'YMCC 灯效',exact:true}).click();await page.waitForFunction(()=>window.f.applies.length===1);ownershipCases.push('unsupported-'+height);cases.push('ownership:unsupported-'+height);
  await mountOwnership({caps:{machineFamily:'asus-rog-ally',ledAvailable:true,oemRestoreAvailable:false},light:{ownership:'oem',enabled:true}});await page.waitForFunction(()=>window.f.applies.length===1);assert.equal(await page.locator('.ownership-field').count(),0);assert.equal(await page.locator('.color-field').count(),1);assert.equal(await page.evaluate(()=>window.f.applies[0].ownership),undefined);ownershipCases.push('other-family-'+height);cases.push('ownership:other-family-'+height);
 }
 assert.deepEqual(ownershipCases,[720,800].flatMap(height=>[...ownershipRows.map(r=>r.deviceId+'-'+height),'unsupported-'+height,'other-family-'+height]));
 await page.evaluate(()=>{window.__ownershipSetup=undefined;window.unmount()});
` .replace('OWNERSHIP_ROWS',JSON.stringify(ownershipRows));
const tests=ownershipOnly?ownershipTests:'const busyOnly='+JSON.stringify(busyOnly)+';\n'+defaultTests;

if(directedColorCases||ownershipOnly||busyOnly){
 replace(";window.mount('onex');",';');
 const start=script.indexOf(" await page.locator('.preset-field').waitFor();"),end=script.indexOf(' assert.deepEqual(errors,[]);',start);
 assert(start>=0&&end>start,'Baseline operation scenario boundary changed');
 script=script.slice(0,start)+script.slice(end);
 if(!busyOnly)replace('JSON.stringify({ok:true,cases,errors,browserPort:','JSON.stringify({ok:true,cases,errors,colorCaseSelection:{requestedCaseIds:requestedColorCaseIds,expectedCaseIds:expectedColorCaseIds,actualCaseIds:actualColorCaseIds},browserPort:');
}
replace(' assert.deepEqual(errors,[]);',' const keepLightingImages='+JSON.stringify(!temporary)+';\n'+tests+' assert.deepEqual(errors,[]);');
replace('await new Promise(r=>server.close(r));','await new Promise(r=>server.close(r));stop();');
// The parent owns the writer lock. The generated child must not acquire it again.
if(temporary){
 replace('await withBrowserFixtureOutput(probe?null:requested,async scratch=>{',`
 const {withBootBrowserScratch}=await helper('boot_modes_fixture/harness.mjs');
 const {checkContents}=await helper('fixtures/hwinfo_fixture_output.mjs');
 const initial=fs.lstatSync(requested,{bigint:true});
 function verify(){
  const now=fs.lstatSync(displayOwnerDirectory(requested),{bigint:true});
  assert(initial.ino===now.ino&&initial.dev===now.dev&&initial.birthtimeNs===now.birthtimeNs);
  const usage=checkContents(requested);
  assert(usage.bytes<=64*1024*1024&&usage.entries<=512,'Lighting scratch budget exceeded');
 }
 await withBootBrowserScratch(requested,verify,async scratch=>{`);
 script=script.replaceAll('if(requested)await captureBootFixturePng','if(!probe&&requested)await captureBootFixturePng');

}
const probe=path.join(out,'browser-probe.mjs');fs.writeFileSync(probe,script,{flag:'wx'});
const child=spawnSync(process.execPath,[probe,out],{cwd:repo,env:bootFixtureChildEnvironment(out),encoding:'utf8',timeout:90000,windowsHide:true,maxBuffer:2<<20});
fs.writeFileSync(path.join(out,'stdout.log'),child.stdout??'',{flag:'wx'});fs.writeFileSync(path.join(out,'stderr.log'),child.stderr??'',{flag:'wx'});
if(temporary&&busyOnly&&child.status===0){
 const receipt=JSON.parse(fs.readFileSync(path.join(out,'lifecycle-cases.json'),'utf8'));
 assert(receipt.status==='PASS'&&receipt.caseCount===10&&receipt.failedCount===0&&receipt.hardwareIo===false);
 assert.equal(new Set(receipt.cases.map(c=>c.id)).size,10);
 assert(receipt.cases.every(c=>c.status==='PASS'));
 console.log('Busy lifecycle verified: 10; hardwareIo=false');
}
if(temporary&&child.status===0)assert(!fs.readdirSync(out).some(name=>/\.png$/i.test(name)));
const colorReceiptPath=path.join(out,'catalog-color-controls.json'),colorCaseSelection=fs.existsSync(colorReceiptPath)?JSON.parse(fs.readFileSync(colorReceiptPath,'utf8')).selection:null;
const stable=sourceClosure.every(p=>hash(fs.readFileSync(path.join(repo,p)))===sourceHashes[p])&&hash(fs.readFileSync(component))===hash(sourceBefore)&&hash(fs.readFileSync(apiPath))===hash(apiBefore)&&hash(fs.readFileSync(catalogPath))===hash(catalogBefore)&&navigationInputs.every(p=>hash(fs.readFileSync(path.join(repo,p)))===navigationBefore[p]);
fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify({allPassed:child.status===0&&stable,ownershipOnly,busyOnly,fullUiAccepted:false,sourceHashes,exit:child.status,signal:child.signal,error:child.error?.message,source:component,sourceSha256:hash(sourceBefore),apiSource:apiPath,apiSourceSha256:hash(apiBefore),sourceStable:stable,colorCaseSelection,fixtureBaselineSha256:hash(fs.readFileSync(path.join(repo,'tools/controller_lighting_operations_browser_selftest.mjs'))),hardwareIo:false,installedApplicationStarted:false,scope:'Real Vue/controls and production API wrappers at 1280x720 and 1280x800; only IPC/settings are in memory; no native/physical device acceptance'},null,2),{flag:'wx'});
console.log('LIGHTING_LIFECYCLE',child.status===0&&stable?'PASS':'FAIL',temporary?'temporary':('evidence='+out));
if(child.status!==0||!stable){
 if(temporary)throw Error('Lighting lifecycle failed: '+String(child.error??child.stderr).slice(-1200));
 process.exitCode=1;
}
}
