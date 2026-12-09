import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const task=import.meta.dirname,require=createRequire(process.env.YMCC_SIM_BROWSER_RUNTIME_ENTRY||'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/_mouse.cjs'),{chromium}=require('playwright'),{url}=JSON.parse(fs.readFileSync(path.join(task,'server.json'),'utf8'));
const browser=await chromium.launch({channel:'msedge',headless:true});const cases=[],errors=[];let sequence=1;
function need(v,name,height){assert.ok(v,name);cases.push({name,height});}
const base={ok:true,mode:'auto',scene:'desktop',on:true,stateKnown:true,provider:'ymcc',controlAllowed:true,mappingVerified:false,verification:'process-liveness',pending:false,policyReason:'desktop_foreground'};
try{
 for(const height of [720,800]){
  const page=await browser.newPage({viewport:{width:1280,height}});page.on('pageerror',e=>errors.push(e.message));await page.goto(url+'product?height='+height+'&route=/schedule');await page.waitForFunction(()=>window.__previewReady&&window.__mouseProduction&&window.__gamepadAudit);
  await page.evaluate(v=>window.__mouseProduction.accept(v),{...base,sequence:sequence++});
  const sidebar=page.locator('.nav-item').filter({hasText:'控制器'});need(await sidebar.count()===1,'automatic-desktop-keeps-controller-sidebar',height);
  await page.evaluate(()=>window.__gamepadAudit.command('edit-game'));const menu=page.locator('[data-gp-game-quick-menu]');await menu.waitFor();const mouse=menu.getByRole('button',{name:/模拟鼠标/});await mouse.waitFor();await page.waitForFunction(()=>!document.querySelector('[title="切换 YMCC 模拟鼠标"]')?.disabled);
  await mouse.evaluate(el=>{window.__gamepadAudit.focus(el);window.__gamepadAudit.command('confirm');});await page.waitForFunction(()=>window.__fixture.mouseModeState?.mode==='auto');need((await mouse.textContent()).includes('自动 · 已暂停'),'controller-A-selects-auto-and-shows-ymcc-pause',height);
  await mouse.evaluate(el=>{window.__gamepadAudit.focus(el);window.__gamepadAudit.command('confirm');});await page.waitForFunction(()=>window.__fixture.mouseModeState?.mode==='on');need((await mouse.textContent()).includes('映射待确认'),'manual-on-does-not-claim-mapping-proof',height);
  need(await page.locator('.nav-item').filter({hasText:'模拟鼠标'}).count()===1,'manual-only-sidebar-becomes-mouse',height);
  need(await mouse.locator('.app-icon-mouse-classic').count()===1,'accepted-A-icon-used-in-real-menu',height);
  need(await mouse.locator('.app-icon-mouse-classic').evaluate(el=>getComputedStyle(el).maskImage.startsWith('url("data:image/png')),'accepted-icon-loaded-without-external-path',height);
  await mouse.click();await page.waitForFunction(()=>window.__fixture.mouseModeState?.mode==='off');need((await mouse.textContent()).includes('关闭'),'third-detent-disables',height);
  need(await page.locator('.nav-item').filter({hasText:'控制器'}).count()===1,'off-restores-controller-sidebar',height);
  await page.evaluate(()=>{window.__fixture.mousePersona='steamdeck';window.dispatchEvent(new CustomEvent('gp:pad-persona',{detail:{persona:'steamdeck'}}));});
  const steam=menu.getByRole('button',{name:/Steam鼠标/});await page.waitForFunction(()=>document.querySelector('[title="由 Steam 管理，仅显示状态"]')?.disabled);need(await steam.isDisabled(),'sd-control-readonly',height);need(!(await steam.evaluate(el=>window.__gamepadAudit.focusables().includes(el))),'sd-disabled-excluded-from-direction-navigation',height);
  await page.evaluate(()=>window.__gamepadAudit.command('back'));need(await menu.count()===0,'controller-B-leaves-menu',height);
  // The new real monitoring setting is reachable and activates with the production engine.
  await page.evaluate(()=>window.__navigate('/rtss'));const overview=page.locator('.monitor-overview');await overview.waitFor();
  const setting=overview.getByRole('switch',{name:'手柄映射'}); const size=overview.getByRole('slider',{name:'手柄映射大小'});const appearance=overview.getByRole('button',{name:'手柄映射外观'});await setting.waitFor();await page.waitForFunction(()=>!document.querySelector('.monitor-overview-controls button:last-child')?.disabled);
  need(await setting.isEnabled()&&await size.count()===0&&await appearance.count()===0,'gamepad-mapping-off-hides-size-and-appearance',height);
  await setting.evaluate(el=>{window.__gamepadAudit.focus(el);window.__gamepadAudit.command('confirm');});
  await size.waitFor();need(await setting.getAttribute('aria-checked')==='true'&&await size.inputValue()==='100','controller-A-enables-mapping-and-reveals-default-size',height);
  await setting.evaluate(el=>{window.__gamepadAudit.command('nav-left');});
  need(await page.evaluate(()=>document.activeElement?.closest('.toggle-row')?.textContent?.includes('弹出提示')),'gamepad-mapping-has-correct-left-neighbour',height);
  await page.evaluate(()=>window.__gamepadAudit.command('nav-right'));
  need(await setting.evaluate(el=>el===document.activeElement),'gamepad-mapping-can-return-with-right',height);
  await page.evaluate(()=>window.__gamepadAudit.command('nav-down'));
  const onSize=await size.evaluate(el=>el===document.activeElement);
  need(onSize||await appearance.evaluate(el=>el===document.activeElement),'gamepad-down-reaches-the-new-mapping-row',height);
  if(!onSize)await page.evaluate(()=>window.__gamepadAudit.command('nav-left'));
  need(await size.evaluate(el=>el===document.activeElement),'mapping-row-lets-gamepad-focus-size',height);
  await size.fill('170');await page.waitForFunction(()=>window.__monitorPreview.preferences.gamepadStatusScale===170);
  await appearance.waitFor();
  const sliderBox=await size.boundingBox(), appearanceBox=await appearance.boundingBox();
  need(appearanceBox?.x>=sliderBox.x+sliderBox.width&&(await appearance.textContent()).includes('跟随虚拟手柄'),'follow-is-default-and-right-of-size',height);
  await size.evaluate(el=>{window.__gamepadAudit.focus(el);window.__gamepadAudit.command('nav-right');});
  need(await appearance.evaluate(el=>el===document.activeElement),'mapping-row-can-navigate-right-to-appearance',height);
  await page.evaluate(()=>window.__gamepadAudit.command('confirm'));
  const list=page.getByRole('listbox');await list.waitFor();
  need((await list.getByRole('option').allTextContents()).map(text=>text.trim()).join('|')==='跟随虚拟手柄|Xbox|Steam Deck|PS5|Legion Go S','fixed-appearance-options-include-legion-go-s',height);
  await list.getByRole('option',{name:'Legion Go S'}).click();
  await page.waitForFunction(()=>window.__monitorPreview.preferences.gamepadStatusAppearance==='legion-go-s');
  await setting.click();await size.waitFor({state:'detached'});
  need(await setting.getAttribute('aria-checked')==='false'&&await appearance.count()===0,'toggle-off-removes-size-and-appearance',height);
  await setting.click();await size.waitFor();
  need(await size.inputValue()==='170'&&(await appearance.textContent()).includes('Legion Go S'),'re-enabling-mapping-restores-saved-size-and-appearance',height);
  const hud=page.locator('#mouse-acceptance-hud');
  await page.evaluate(()=>window.__mouseProduction.hud());await hud.waitFor();
  for(const on of [true,false,true])await page.evaluate(v=>window.__mouseProduction.accept(v),{...base,on,scene:on?'desktop':'external',sequence:sequence++});
  need(await hud.locator('[data-mouse-watermark], [data-mouse-mode-notice]').count()===0,'monitor-scene-never-renders-mouse-mode',height);
  const note={schemaVersion:1,id:'accept-status',actionId:'monitor.mouseMode',origin:'monitor',state:'applied',title:'鼠标模式',message:'鼠标模式',value:{text:'mouse'},occurredAtUnixMs:Date.now(),expiresAtUnixMs:Date.now()+2500,powerGeneration:1,presentation:{fullscreen:true,leftMonitor:true}};
  await page.evaluate(v=>window.__mouseProduction.notice(v),note);
  const pop=page.locator('[data-mouse-mode-notice]');
  need(await pop.textContent()==='鼠标模式'&&await pop.locator('svg').count()===1,'notice-presents-existing-mode-with-icon-and-no-extra-copy',height);
  await page.evaluate(v=>window.__mouseProduction.notice(v),{...note,id:'brightness',actionId:'display.brightnessAdjust',origin:'controller-shortcut',title:'亮度',message:'亮度已调整',value:{text:'50%',number:50,unit:'%'}});
  need(await page.getByRole('progressbar',{name:'亮度'}).count()===1,'brightness-notification-is-retained',height);
  await page.close();
 }
 need(errors.length===0,'no-browser-errors',0);const report={status:'PASS',cases,errors,scope:'actual GameQuickActions/NavRail/MonitorHudRenderer/MonitorNoticeCard and production gamepad engine; memory native boundary; not OS classifier or physical-controller acceptance'};fs.writeFileSync(path.join(task,'mouse-production-ui-result.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({status:'PASS',cases:cases.length}));
}finally{await browser.close();}
