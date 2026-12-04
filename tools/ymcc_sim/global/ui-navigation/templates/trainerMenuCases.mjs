import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Real Y menu + trainer component + production navigation; native actions stay
// behind the memory IPC boundary. No real trainer/manager/CE is launched.
export async function trainerMenuCases({height,open,command,press,actionCase,state,page,task,scope="all"}) {
  assert.ok(["all","lossless","trainer"].includes(scope),"Unknown trainer case scope");
  const geometry = f => f.evaluate(() => {
    const menu=document.querySelector('[data-trainer-menu]'),list=menu.querySelector('.trainer-menu-items'),anchor=document.querySelector('[data-gp-game-control="trainer-menu"]');
    const box=el=>{const r=el.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
    const safeBottom=innerHeight-Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--gamepad-viewport-bottom-gap')||'0');
    return {menu:box(menu),list:box(list),anchor:box(anchor),heading:box(menu.querySelector('.trainer-menu-heading')),close:box(menu.querySelector('.trainer-menu-cancel')),scroll:list.scrollHeight-list.clientHeight,outerScroll:menu.scrollHeight-menu.clientHeight,safeBottom,viewport:[innerWidth,innerHeight]};
  });
  function contained(g){assert.ok(g.menu.top>=23 && g.menu.bottom<=g.safeBottom+1,JSON.stringify(g));assert.ok(g.menu.left>=7 && g.menu.right<=g.viewport[0]-7,JSON.stringify(g));assert.ok(g.close.top>=g.menu.top && g.close.bottom<=g.menu.bottom-1,JSON.stringify(g));assert.ok(g.heading.top>=g.menu.top && g.heading.bottom<=g.menu.bottom,JSON.stringify(g));assert.ok(g.outerScroll<=1,JSON.stringify(g));}
  {
    if(scope!=='trainer'){
    const f=await open('/settings',height,{trainerMenu:'lossless-xbox',nativeWidth:'1'});
    // The XML transaction now requires the complete admitted power stamp.
    await f.evaluate(()=>{
      const ready={phase:'ready',known:true,generation:3,suspendSerial:2,observedNotificationSequence:10,
        publicationRevision:10,notificationPending:false,hardwareWritesAllowed:true,inputReady:true};
      window.__uiPowerFixture.state=ready;
      window.__emitNativeEvent('power.lifecycleChanged',ready);
    });
    await f.waitForFunction(()=>window.__uiPowerState().powerGeneration===3&&window.__uiPowerState().powerReady);
    await command(f,'edit-game');await f.locator('[data-gp-game-quick-menu]').waitFor();
    const button=f.locator('[data-gp-game-control="lossless-scaling"]');
    await f.waitForFunction(()=>!document.querySelector('[data-gp-game-control="lossless-scaling"]')?.disabled);
    await actionCase('Lossless one-click toggle preserves parameters and unbinds only the current EXE; lamp is process-only',height,async()=>{
      const pathReads=await f.evaluate(()=>({ipc:window.__losslessMemory.pathReads,shell:window.__losslessMemory.legacyPathQueries}));
      assert.deepEqual(pathReads,{ipc:1,shell:0},'Read-only panel refresh uses the cached environment IPC path without PowerShell');
      assert.equal(await button.getAttribute('role'),null);assert.equal(await button.getAttribute('aria-checked'),null);
      assert.match(await button.innerText(),/一键插帧-小黄鸭/);assert.match(await button.innerText(),/LosslessScaling未运行/);
      assert.equal(await f.locator('[data-gp-game-control="lossless-remove"]').count(),0,'Remove belongs to the enabled-state popup only');
      const fsr=f.locator('[data-gp-game-control="fsr-import"]');
      const positions=await Promise.all([fsr.boundingBox(),button.boundingBox()]);
      assert.ok(Math.abs(positions[0].y-positions[1].y)<1&&Math.abs(positions[0].width-positions[1].width)<1,'FSR and Lossless share one equal-width row');
      await fsr.evaluate(el=>window.__gamepadAudit.focus(el));await command(f,'nav-right');assert.equal(await button.evaluate(el=>document.activeElement===el),true);
      await command(f,'nav-left');assert.equal(await fsr.evaluate(el=>document.activeElement===el),true);
      await command(f,'nav-down');assert.equal(await f.locator('[data-gp-game-control="trainer-menu"]').evaluate(el=>document.activeElement===el),true);
      await button.evaluate(el=>window.__gamepadAudit.focus(el));await command(f,'nav-down');assert.equal(await f.locator('.quick-speed .dd-trigger').evaluate(el=>document.activeElement===el),true);
      await command(f,'nav-up');assert.equal(await button.evaluate(el=>document.activeElement===el),true);
      await state(f,'top-game-menu/lossless-button',height,'[data-gp-game-quick-menu]');
      await f.locator('.app-root').screenshot({path:path.join(task,'evidence','lossless-before-'+height+'.png')});
      await press(f,button);
      await f.waitForFunction(()=>!document.querySelector('[data-gp-game-control="lossless-scaling"]')?.disabled&&document.querySelector('.quick-lossless')?.innerText.includes('LosslessScaling已运行')).catch(async error=>{
        const status=await f.locator('.game-recognition-message').allTextContents();
        throw new Error('Lossless launch or control did not settle: '+status.join(' | '),{cause:error});
      });
      const snapshot=()=>f.evaluate(()=>({xml:window.__losslessMemory.read(),running:window.__losslessMemory.running,launches:window.__losslessMemory.launches,closes:window.__losslessMemory.closes,writes:[...window.__losslessMemory.writes],focus:[...window.__losslessMemory.focus]}));
      const afterOn=await snapshot();assert.match(afterOn.xml,/Cyberpunk2077/);assert.equal(afterOn.launches,1);assert.equal(afterOn.focus.length,0);
      assert.match(await button.innerText(),/一键插帧-小黄鸭/);assert.equal(await f.locator('[data-lossless-menu]').count(),0,'Enabling is a single click with no popup');
      const menu=f.locator('[data-lossless-menu]'),remove=f.locator('[data-gp-game-control="lossless-remove"]');
      await press(f,button);await menu.waitFor();
      assert.deepEqual(await menu.locator('button').allTextContents(),['关闭小黄鸭','删除此游戏','B 关闭']);
      assert.equal(await remove.isDisabled(),false);
      await state(f,'top-game-menu/lossless-actions',height,'[data-lossless-menu]');
      await menu.locator('[data-lossless-off]').evaluate(el=>window.__gamepadAudit.focus(el));
      await command(f,'nav-down');assert.equal(await remove.evaluate(el=>document.activeElement===el),true);
      await command(f,'nav-right');assert.equal(await remove.evaluate(el=>document.activeElement===el),true);
      await command(f,'nav-down');assert.equal(await menu.locator('.lossless-menu-cancel').evaluate(el=>document.activeElement===el),true);
      for(const action of ['page-next','page-prev']){await command(f,action);assert.equal(await menu.count(),1);assert.equal(await f.locator('.route-view[data-route="/settings"]').count(),1);}
      await f.page().locator('.screen').screenshot({path:path.join(task,'evidence','lossless-actions-'+height+'.png')});
      await command(f,'back');await menu.waitFor({state:'detached'});
      assert.equal(await f.locator('[data-gp-game-quick-menu]').count(),1);assert.ok(await button.evaluate(el=>document.activeElement===el));assert.deepEqual(await snapshot(),afterOn,'Controller B only dismisses the popup');
      await press(f,button);await menu.waitFor();await press(f,menu.locator('.lossless-menu-cancel'));await menu.waitFor({state:'detached'});
      assert.ok(await button.evaluate(el=>document.activeElement===el));assert.deepEqual(await snapshot(),afterOn,'A on B关闭 only dismisses the popup');
      await press(f,button);await menu.waitFor();await f.locator('body').press('Escape');await menu.waitFor({state:'detached'});
      assert.equal(await f.locator('[data-gp-game-quick-menu]').count(),1);assert.deepEqual(await snapshot(),afterOn,'Keyboard Escape only dismisses the popup');
      await press(f,button);await menu.waitFor();await press(f,menu.locator('[data-lossless-off]'));await menu.waitFor({state:'detached'});
      await f.waitForFunction(()=>!document.querySelector('[data-gp-game-control="lossless-scaling"]')?.disabled);
      const again=await snapshot();assert.equal(again.running,false);assert.equal(again.launches,1);assert.equal(again.closes,1);
      const disabledXml=afterOn.xml.replace(/(<Path>C:\/Games\/Cyberpunk2077\.exe<\/Path>\s*<AutoScale>)true(<\/AutoScale>)/,'$1false$2');
      assert.notEqual(disabledXml,afterOn.xml,'The exact current EXE profile must be found independently of its display title');assert.equal(again.xml,disabledXml);
      assert.match(again.xml,/Other.exe/);assert.match(again.xml,/<Unknown>retained<\/Unknown>/);assert.equal(again.focus.length,0);assert.match(await button.innerText(),/LosslessScaling未运行/);
      await press(f,button);await f.waitForFunction(()=>!document.querySelector('[data-gp-game-control="lossless-scaling"]')?.disabled);
      assert.equal(await f.evaluate(()=>window.__losslessMemory.launches),2);
      await press(f,button);await menu.waitFor();await press(f,remove);await menu.waitFor({state:'detached'});
      await f.waitForFunction(()=>!document.querySelector('[data-gp-game-control="lossless-scaling"]')?.disabled);
      const removed=await snapshot();assert.equal(removed.running,false);assert.equal(removed.closes,2);assert(!removed.xml.includes('Cyberpunk2077'));assert.match(removed.xml,/Other.exe/);assert.match(removed.xml,/<Unknown>retained<\/Unknown>/);assert.equal(removed.focus.length,0);
      assert.match(await button.innerText(),/一键插帧-小黄鸭/);await f.locator('.app-root').screenshot({path:path.join(task,'evidence','lossless-unbound-xbox-'+height+'.png')});
      await press(f,button);await f.waitForFunction(()=>!document.querySelector('[data-gp-game-control="lossless-scaling"]')?.disabled);
      assert.equal(await f.evaluate(()=>window.__losslessMemory.launches),3);assert.match(await f.evaluate(()=>window.__losslessMemory.read()),/Cyberpunk2077/);
      await press(f,button);await menu.waitFor();
      await f.evaluate(()=>{window.__losslessMemory.running=false;});
      await press(f,menu.locator('[data-lossless-off]'));await menu.waitFor({state:'detached'});
      await f.waitForFunction(()=>!document.querySelector('[data-gp-game-control="lossless-scaling"]')?.disabled);
      assert.equal(await f.evaluate(()=>window.__losslessMemory.launches),3,'An explicit Close never becomes Enable if the process exits while the popup is open');
      await command(f,'back');await command(f,'edit-game');
      await f.waitForFunction(()=>document.querySelector('.quick-lossless')?.innerText.includes('LosslessScaling未运行'));
      assert.equal(await f.evaluate(()=>window.__losslessMemory.launches),3);
      await press(f,button);await f.waitForFunction(()=>!document.querySelector('[data-gp-game-control="lossless-scaling"]')?.disabled);
      await press(f,button);await menu.waitFor();const beforeTarget=await snapshot();
      await f.evaluate(()=>{window.__fixture.game={name:'Other.exe',title:'Other',path:'C:/Games/Other.exe',pid:88,processCreated:'100088'};window.dispatchEvent(new CustomEvent('ipc:game.target.changed'));});
      await menu.waitFor({state:'detached'});assert.deepEqual(await snapshot(),beforeTarget,'Changing games dismisses the old popup without applying actions to the new game');
      await command(f,'back');assert.equal(await f.locator('[data-gp-game-quick-menu]').count(),0);
    });
  }
    }
  if(scope==='lossless')return; // Optional exact original subgroup; default trainer coverage remains intact.
  for(const seed of ['no-scan','delayed-scan']){
    const f=await open('/quick',height,{trainerMenu:seed});
    await command(f,'edit-game');await f.locator('[data-gp-game-quick-menu]').waitFor();
    const entry=f.locator('[data-gp-game-control="trainer-menu"]');
    await press(f,entry);const menu=f.locator('[data-trainer-menu]');await menu.waitFor();
    const initial=await geometry(f);
    if(seed==='delayed-scan')await menu.locator('[data-trainer-value-scan]').waitFor();
    else assert.equal(await menu.locator('[data-trainer-value-scan]').count(),0);
    await page.waitForTimeout(60);
    await state(f,'top-game-menu/trainer/'+seed,height,'[data-trainer-menu]');
    await actionCase('Trainer '+seed+' anchors to entry and uses full height before scrolling',height,async()=>{
      const g=await geometry(f);contained(g);assert.ok(Math.abs(g.menu.left-Math.max(8,Math.min(g.anchor.left,g.viewport[0]-8-g.menu.width)))<2,JSON.stringify(g));
      assert.equal(g.scroll,0,'Normal viewport must show the complete trainer list without a scrollbar: '+JSON.stringify(g));
      fs.writeFileSync(path.join(task,'evidence','trainer-geometry-'+seed+'-'+height+'.json'),JSON.stringify(g,null,2));
      await menu.locator('.trainer-menu-items').hover();await page.mouse.wheel(0,240);await page.waitForTimeout(30);assert.equal(await menu.locator('.trainer-menu-items').evaluate(el=>el.scrollTop),0);
      if(seed==='delayed-scan')assert.ok(g.menu.height>initial.menu.height+10,'New scan item must grow a previously placed menu');
      await f.locator('.app-root').screenshot({path:path.join(task,'evidence','trainer-'+seed+'-'+height+'.png')});
      // The trainer popover is teleported to body, outside .app-root.
      await page.screenshot({path:path.join(task,'evidence','trainer-screen-'+seed+'-'+height+'.png')});
    });
    await actionCase('Trainer '+seed+' owns LB/RB and B closes only its submenu',height,async()=>{
      const route=await f.evaluate(()=>window.__currentAuditRoute());
      for(const action of ['page-next','page-prev']){await command(f,action);assert.equal(await f.evaluate(()=>window.__currentAuditRoute()),route);assert.equal(await menu.count(),1);}
      await command(f,'back');await menu.waitFor({state:'detached'});assert.equal(await f.locator('[data-gp-game-quick-menu]').count(),1);assert.ok(await entry.evaluate(el=>document.activeElement===el));
    });
    if(seed==='delayed-scan'){
      await press(f,entry);await menu.waitFor();await menu.locator('[data-trainer-value-scan]').waitFor();
      await actionCase('Trainer small viewport keeps heading/close fixed and scrolls each focused action into view',height,async()=>{
        // The same opened component repositions when the viewport gets short.
        const viewport=f.page().viewportSize(),frame=f.parentFrame()?await f.frameElement():null;
        const previousFrameStyle=frame?await frame.evaluate(el=>({height:el.style.height,width:el.style.width})):null;
        if(frame)await frame.evaluate(el=>{el.style.height='320px';});else await f.page().setViewportSize({width:height===720?535:595,height:320});await page.waitForTimeout(120);
        const compact=await geometry(f);contained(compact);assert.ok(compact.scroll>0,JSON.stringify(compact));
        const controls=menu.locator('button:not(:disabled)');
        await controls.first().evaluate(el=>window.__gamepadAudit.focus(el));
        for(let i=0;i<await controls.count();i++){
          assert.ok(await controls.nth(i).evaluate(el=>document.activeElement===el),'Down skipped trainer item '+i);
          const visible=await controls.nth(i).evaluate(el=>{const r=el.getBoundingClientRect(),owner=el.closest('.trainer-menu-items')||el.closest('[data-trainer-menu]'),v=owner.getBoundingClientRect();return r.top>=v.top-2&&r.bottom<=v.bottom+2;});assert.ok(visible,'Clipped trainer focus '+i);
          if(i+1<await controls.count())await command(f,'nav-down');
        }
        const after=await geometry(f);assert.ok(Math.abs(after.heading.top-compact.heading.top)<1&&Math.abs(after.close.top-compact.close.top)<1,'List scroll must not move header or close');
        if(frame)await frame.evaluate((el,style)=>{el.style.height=style.height;el.style.width=style.width;},previousFrameStyle);else await f.page().setViewportSize(viewport);await page.waitForTimeout(100);
      });
      await command(f,'back');await menu.waitFor({state:'detached'});
      await press(f,entry);await menu.waitFor();
      await actionCase('Trainer native A on close restores original entry focus',height,async()=>{await press(f,menu.locator('.trainer-menu-cancel'));await menu.waitFor({state:'detached'});assert.ok(await entry.evaluate(el=>document.activeElement===el));assert.equal(await f.locator('[data-gp-game-quick-menu]').count(),1);});
    }
    await command(f,'back');await f.locator('[data-gp-game-quick-menu]').waitFor({state:'detached'});
  }
  await actionCase('Trainer launch keeps failure and uncertain receipt visible in the submenu',height,async()=>{
    for(const seed of ['launch-denied','launch-uncertain']){
      const f=await open('/quick',height,{trainerMenu:seed});await command(f,'edit-game');
      const entry=f.locator('[data-gp-game-control="trainer-menu"]');await entry.waitFor();
      assert.doesNotMatch(await entry.innerText(),/等待游戏启动/);
      await press(f,entry);const menu=f.locator('[data-trainer-menu]');await menu.waitFor();
      await press(f,menu.locator('.trainer-menu-action').first());
      const result=menu.locator('.trainer-menu-result');
      await result.filter({hasText:seed==='launch-denied'?'系统拒绝启动':'启动请求已发送'}).waitFor();
      assert.equal(await result.isVisible(),true);assert.equal(await result.evaluate(el=>el.classList.contains('trainer-menu-error')),seed==='launch-denied');
      const calls=await f.evaluate(()=>window.__trainerLaunchUi.dispatches);assert.equal(calls.length,1);assert(calls[0].includes('-InteractiveShell'));assert.equal(calls[0][calls[0].indexOf('-GameProcessId')+1],'77');
      contained(await geometry(f));await page.screenshot({path:path.join(task,'evidence','trainer-'+seed+'-'+height+'.png')});
      await command(f,'back');await menu.waitFor({state:'detached'});assert.equal(await f.locator('[data-gp-game-quick-menu]').count(),1);assert.ok(await entry.evaluate(el=>document.activeElement===el));
    }
  });
  for(const method of ['controller B','mouse close'])await actionCase('Scanner pending startup is cancelled by '+method+' without late launch',height,async()=>{
    const f=await open('/quick',height,{trainerMenu:'scanner-close'});await command(f,'edit-game');
    const entry=f.locator('[data-gp-game-control="trainer-menu"]');await press(f,entry);
    const menu=f.locator('[data-trainer-menu]'),scan=menu.locator('[data-trainer-value-scan]');await scan.waitFor();await press(f,scan);
    const panel=f.locator('[data-value-scan]');await panel.waitFor();await f.waitForFunction(()=>window.__trainerScanUi?.pending.length===1);
    assert.match(await panel.innerText(),/正在连接当前游戏/);
    if(method==='controller B')await command(f,'back');else await panel.locator('.value-close').click();
    await panel.waitFor({state:'detached'});assert.equal(await menu.isVisible(),true);assert.equal(await f.locator('[data-gp-game-quick-menu]').count(),1);
    assert.equal(await scan.evaluate(el=>document.activeElement===el),true);
    await f.evaluate(()=>window.__trainerScanUi.pending.splice(0).forEach(resolve=>resolve()));
    await f.waitForFunction(()=>window.__trainerScanUi.completions===1);await page.waitForTimeout(80);
    assert.deepEqual(await f.evaluate(()=>window.__trainerScanUi.launches),[]);assert.equal(await panel.count(),0);
    await command(f,'back');await menu.waitFor({state:'detached'});await command(f,'back');await f.locator('[data-gp-game-quick-menu]').waitFor({state:'detached'});

    // Same original action: closing during restart must also retire the page.
    {
      const g=await open('/quick',height,{trainerMenu:'scanner-restart'});await command(g,'edit-game');
      await press(g,g.locator('[data-gp-game-control="trainer-menu"]'));
      const parent=g.locator('[data-trainer-menu]'),entry=parent.locator('[data-trainer-value-scan]');await entry.waitFor();await press(g,entry);
      const owner=g.locator('[data-value-scan]');await owner.waitFor();const restart=owner.getByRole('button',{name:'重新开始'});await restart.waitFor();
      await g.evaluate(()=>window.__trainerScanUi.holdStop=true);await press(g,restart);await g.waitForFunction(()=>window.__trainerScanUi.pending.length===1);
      if(method==='controller B')await command(g,'back');else await owner.locator('.value-close').click();
      await owner.waitFor({state:'detached'});await g.evaluate(()=>window.__trainerScanUi.pending.splice(0).forEach(resolve=>resolve()));await g.waitForFunction(()=>window.__trainerScanUi.completions===1);await page.waitForTimeout(100);
      assert.equal(await g.evaluate(()=>window.__trainerScanUi.launches.length),1,'Closed restart page dispatched a replacement CE');assert.equal(await owner.count(),0);assert.equal(await entry.evaluate(el=>document.activeElement===el),true);
      await command(g,'back');await parent.waitFor({state:'detached'});await command(g,'back');
    }

    // A missed power notification must not re-authorize a restart click made
    // before the native ready generation changed while old CE was closing.
    if(method==='controller B'){
      const g=await open('/quick',height,{trainerMenu:'scanner-restart'});await command(g,'edit-game');await press(g,g.locator('[data-gp-game-control="trainer-menu"]'));
      const parent=g.locator('[data-trainer-menu]'),entry=parent.locator('[data-trainer-value-scan]');await entry.waitFor();await press(g,entry);
      const owner=g.locator('[data-value-scan]');await owner.waitFor();const restart=owner.getByRole('button',{name:'重新开始'});await restart.waitFor();
      await g.evaluate(()=>window.__trainerScanUi.holdStop=true);await press(g,restart);await g.waitForFunction(()=>window.__trainerScanUi.pending.length===1);
      await g.evaluate(()=>{window.__uiPowerFixture.state={...window.__uiPowerFixture.state,generation:2};window.__trainerScanUi.pending.splice(0).forEach(resolve=>resolve())});
      await g.waitForFunction(()=>window.__trainerScanUi.completions===1);await page.waitForTimeout(120);
      assert.equal(await g.evaluate(()=>window.__trainerScanUi.launches.length),1,'Old restart click adopted a new native power generation');
      await restart.waitFor();await press(g,restart);await owner.locator('[data-value-first]').waitFor();assert.equal(await g.evaluate(()=>window.__trainerScanUi.launches.length),2,'Fresh explicit restart did not recover');
      await command(g,'back');await owner.waitFor({state:'detached'});await command(g,'back');await parent.waitFor({state:'detached'});await command(g,'back');
    }
    // An explicit restart can reach the same authoritative release recovery.
    {
      const g=await open('/quick',height,{trainerMenu:'scanner-restart'});await command(g,'edit-game');await press(g,g.locator('[data-gp-game-control="trainer-menu"]'));
      const parent=g.locator('[data-trainer-menu]'),entry=parent.locator('[data-trainer-value-scan]');await entry.waitFor();await press(g,entry);
      const owner=g.locator('[data-value-scan]');await owner.waitFor();const restart=owner.getByRole('button',{name:'重新开始'});await restart.waitFor();
      await g.evaluate(()=>window.__trainerScanUi.releaseRequired=true);await press(g,restart);
      await owner.locator('[data-value-first]').waitFor();assert.equal(await g.evaluate(()=>window.__trainerScanUi.launches.length),2);assert.equal(await g.evaluate(()=>window.__trainerScanUi.releases),1);
      await command(g,'back');await owner.waitFor({state:'detached'});await command(g,'back');await parent.waitFor({state:'detached'});await command(g,'back');
    }

  });
}
