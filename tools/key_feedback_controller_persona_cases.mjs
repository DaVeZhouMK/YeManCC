import assert from 'node:assert/strict';

export async function controllerPersonaFeedback(page,input,expected,mode){
  const row=page.locator('.persona-actions');
  const steam=row.getByRole('button',{name:'SteamDeck',exact:true});
  const xbox=row.getByRole('button',{name:'Xbox',exact:true});
  const active=()=>row.locator('.active').innerText();
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const calls=()=>page.evaluate(()=>window.__virtualStartFixture.replies.map(r=>r.cmd));
  const wire=()=>page.evaluate(()=>window.__virtualStartFixture.replies.map(r=>[r.request.powerScope,r.request.powerPublicationRevision]));
  const suspend=async()=>{
    await page.evaluate(()=>{
      const state={...window.__uiPowerFixture.state,phase:'suspended',generation:4,suspendSerial:3,
        observedNotificationSequence:11,publicationRevision:11,hardwareWritesAllowed:false,inputReady:false};
      window.__uiPowerFixture.state=state;window.__emitNativeEvent('power.lifecycleChanged',state);
    });
    await page.waitForFunction(()=>window.__sectionFeedback.scope()===null);
  };
  const flush=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const cover=()=>page.evaluate(()=>{
    const dialog=document.createElement('section');dialog.id='persona-feedback-cover';dialog.dataset.gpModal='';
    dialog.style.cssText='position:fixed;inset:0;z-index:99999';
    dialog.append(document.createElement('button'));document.body.append(dialog);
  });
  const uncover=()=>page.locator('#persona-feedback-cover').evaluate(el=>el.remove());
  const holdClear=()=>page.evaluate(()=>{window.__virtualStartFixture.holdNextClear=true;});
  const held=()=>page.waitForFunction(()=>window.__virtualStartFixture.replies.some(r=>r.cmd==='input.shortcutRuntime.clear'&&r.status==='held'));
  const release=async()=>{
    await page.evaluate(()=>window.__virtualStartFixture.releaseClear());
    await page.waitForFunction(()=>window.__virtualStartFixture.replies.every(r=>r.status==='fulfilled'));
    await flush();
  };
  await steam.and(page.locator('.active')).waitFor();
  await page.evaluate(()=>{window.__virtualStartFixture.armed=true;window.__virtualStartFixture.sameTargetClearSucceeds=true;});
  if(mode==='persona-late-write'){
    await page.evaluate(()=>{window.__virtualStartFixture.holdNextStart=true;});
    await clear();await xbox.tap();
    await page.waitForFunction(()=>window.__virtualStartFixture.replies.some(r=>r.cmd==='settings.write'&&r.status==='held'));
    assert.deepEqual(await wire(),[[[3,2,10],10]]);
    await suspend();
    await page.evaluate(()=>window.__virtualStartFixture.releaseWrite());
    await page.waitForFunction(()=>window.__virtualStartFixture.replies.every(r=>r.status==='fulfilled'));
    await flush();
    assert.deepEqual(await calls(),['settings.write'],'Late durable success must not send a runtime clear');
    assert.equal(await active(),'SteamDeck');
    assert.equal(await page.evaluate(()=>window.__virtualStartFixture.read().input.outputTarget.persona),'elite');
    assert.deepEqual(await sounds(),[]);
    return;
  }
  if(mode==='persona-late-clear'){
    await holdClear();await clear();await xbox.tap();await held();
    assert.deepEqual(await wire(),[[[3,2,10],10],[[3,2,10],10]],'Clear carries the original save permit');
    await suspend();await release();
    assert.deepEqual(await calls(),['settings.write','input.shortcutRuntime.clear']);
    assert.deepEqual(await sounds(),[]);
    return;
  }
  if(mode==='persona-layer'){
    await xbox.focus();await cover();await clear();
    await xbox.dispatchEvent('click');await flush();
    assert.deepEqual(await calls(),[],'A covered stale control must not submit a persona write or runtime clear');
    assert.deepEqual(await sounds(),[]);
    assert.equal(await active(),'SteamDeck');
    await uncover();
    await holdClear();await clear();await xbox.tap();await held();
    assert.deepEqual(await sounds(),[],'Until the runtime operation replies, the tap has no confirmation');
    await release();
    assert.deepEqual(await calls(),['settings.write','input.shortcutRuntime.clear']);
    assert.deepEqual(await sounds(),expected('DefaultOk'));
    assert.equal(await active(),'Xbox');
    return;
  }
  const override=async()=>{
    await page.evaluate(()=>window.__emitNativeEvent('input.shortcutRuntime',{active:true,persona:'elite',virtualEnabled:true,gyroEnabled:true}));
    await xbox.and(page.locator('.active')).waitFor();
  };
  await override();
  if(mode==='persona-conflict'){
    await clear();
    await page.evaluate(()=>{window.__virtualStartFixture.nextPersonaAfterCommit='dualsense-edge';});
    await steam.tap();
    await page.waitForFunction(()=>window.__virtualStartFixture.replies.some(r=>r.cmd==='settings.write'&&r.status==='fulfilled'&&r.response?.ok));
    await steam.and(page.locator(':enabled')).waitFor();await flush();
    assert.deepEqual(await calls(),['settings.write'],'A competing config must prevent the old selection from clearing the runtime override');
    assert.equal(await active(),'Xbox','The temporary runtime selection is still authoritative');
    assert.equal(await page.evaluate(()=>window.__virtualStartFixture.read().input.outputTarget.persona),'dualsense-edge');
    assert.deepEqual(await sounds(),[]);
    return;
  }
  const ps=row.getByRole('button',{name:'PS5',exact:true});
  await ps.focus();
  assert.deepEqual(await input('nav-left'),expected('BasicNav'));
  assert.equal(await steam.evaluate(el=>el===document.activeElement),true,'Direction reaches the saved persona button');
  await holdClear();assert.deepEqual(await input('confirm'),[]);await held();
  assert.equal(await active(),'Xbox');assert.deepEqual(await sounds(),[]);
  await release();
  assert.equal(await active(),'SteamDeck');
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Clearing an override is a real change even when this persona was already saved');
  assert.equal((await calls()).filter(cmd=>cmd==='input.shortcutRuntime.clear').length,1);

  await clear();await holdClear();await steam.tap();await held();await release();
  assert.deepEqual(await sounds(),[],'Reselecting the current visible persona stays silent');
  await override();await clear();await holdClear();await steam.tap();await held();
  await cover();await release();
  assert.equal(await active(),'SteamDeck');
  assert.deepEqual(await sounds(),[],'A valid operation may settle after cover, but may not confirm through it');
  await uncover();await flush();assert.deepEqual(await sounds(),[]);
}
