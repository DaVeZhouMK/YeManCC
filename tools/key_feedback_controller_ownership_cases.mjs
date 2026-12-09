import assert from 'node:assert/strict';

export async function controllerOwnershipFeedback(page,input,expected,mode){
  const isolate=page.getByRole('switch',{name:'呼出隔离',exact:true});
  const priority=page.getByRole('switch',{name:'外置优先',exact:true});
  const isolateKey='frontendIsolationEnabled', priorityKey='externalControllerPriority';
  const hold=()=>page.evaluate(()=>{
    window.__fixture.controllerOwnershipFeedback={attempts:[],permits:[],commits:0,hold:true};
    window.__sectionFeedback.sounds.length=0;
  });
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const held=()=>page.waitForFunction(()=>typeof window.__fixture.controllerOwnershipFeedback.release==='function');
  const release=reply=>page.evaluate(reply=>window.__fixture.controllerOwnershipFeedback.release(reply),reply);
  const permits=()=>page.evaluate(()=>window.__fixture.controllerOwnershipFeedback.permits);
  const power=ready=>page.evaluate(ready=>{
    const state={...window.__uiPowerFixture.state,phase:ready?'ready':'suspended',generation:4,suspendSerial:3,
      observedNotificationSequence:ready?12:11,publicationRevision:ready?12:11,hardwareWritesAllowed:ready,inputReady:ready};
    window.__uiPowerFixture.state=state;window.__emitNativeEvent('power.lifecycleChanged',state);
  },ready);
  const trace=()=>page.evaluate(()=>{
    const {attempts,commits,document}=window.__fixture.controllerOwnershipFeedback;
    return document ? {attempts,commits,ownership:document.input.ownership} : {attempts,commits};
  });
  const finish=async()=>{
    await priority.and(page.locator(':enabled')).waitFor();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  };
  const cover=()=>page.evaluate(()=>{
    const layer=document.createElement('section');layer.id='ownership-cover';layer.dataset.gpModal='';
    layer.style.cssText='position:fixed;inset:0;z-index:99999';layer.append(document.createElement('button'));
    document.body.append(layer);
  });
  await isolate.and(page.locator(':enabled')).waitFor();
  assert.equal(await isolate.getAttribute('aria-checked'),'true');
  assert.equal(await priority.getAttribute('aria-checked'),'false');
  if(mode==='ownership-late-success'){
    await hold();await priority.tap();await held();
    assert.deepEqual(await permits(),[[[3,2,10],10]]);
    await page.evaluate(()=>window.__fixture.controllerOwnershipFeedback.commitBeforeReceipt());
    await power(false);
    await page.waitForFunction(()=>window.__sectionFeedback.scope()===null);
    await release(null);await finish();
    assert.equal((await trace()).commits,1);
    assert.equal(await priority.getAttribute('aria-checked'),'false','Old success must not publish while asleep');
    await power(true);
    await priority.and(page.locator('[aria-checked="true"]')).waitFor();
    assert.equal((await trace()).attempts.length,1);
    assert.deepEqual(await sounds(),[]);
    return;
  }
  if(mode==='ownership-conflict'){
    await hold();await isolate.tap();await held();await cover();
    await release({peer:{[priorityKey]:true}});await finish();
    assert.deepEqual(await trace(),{attempts:[[isolateKey]],commits:0},'A covered conflict must not retry');
    assert.equal(await isolate.getAttribute('aria-checked'),'true');
    assert.equal(await priority.getAttribute('aria-checked'),'true');
    assert.deepEqual(await sounds(),[]);
    await page.locator('#ownership-cover').evaluate(el=>el.remove());

    await hold();await isolate.tap();await held();
    await release({peer:{[isolateKey]:false}});await finish();
    assert.deepEqual(await trace(),{attempts:[[isolateKey]],commits:0},'A peer settled the same field; do not write again');
    assert.equal(await isolate.getAttribute('aria-checked'),'false');
    assert.deepEqual(await sounds(),[]);

    await hold();await isolate.tap();await held();
    await release({peer:{[priorityKey]:false}});await finish();
    const retry=await trace();
    assert.deepEqual(retry.attempts,[[isolateKey],[isolateKey]]);
    assert.deepEqual(await permits(),[[[3,2,10],10],[[3,2,10],10]],'Retry retains the exact original wire permit');
    assert.equal(retry.commits,1);
    assert.equal(retry.ownership[priorityKey],false,'Retry preserves the other writer');
    assert.deepEqual(await sounds(),expected('ToggleOn'));

    await hold();await priority.tap();await held();
    await page.evaluate(()=>{
      window.dispatchEvent(new Event('ipc:window.minimized'));
      window.dispatchEvent(new Event('ipc:window.restored'));
    });
    await release({peer:{frontendSummonVirtualControl:true}});await finish();
    assert.deepEqual(await trace(),{attempts:[[priorityKey]],commits:0},'Minimizing retires this attempt even if the window returns before the reply');
    assert.deepEqual(await sounds(),[]);

    await hold();await isolate.tap();await held();
    await page.evaluate(()=>{
      const state={...window.__uiPowerFixture.state,phase:'suspended',generation:4,suspendSerial:3,observedNotificationSequence:11,
        publicationRevision:11,hardwareWritesAllowed:false,inputReady:false};
      window.__uiPowerFixture.state=state;window.__emitNativeEvent('power.lifecycleChanged',state);
    });
    await page.waitForFunction(()=>window.__sectionFeedback.scope()===null);
    await release({peer:{[priorityKey]:true}});await finish();
    assert.deepEqual(await trace(),{attempts:[[isolateKey]],commits:0},'A retired power epoch cannot launch a retry');
    assert.deepEqual(await sounds(),[]);
    return;
  }

  await isolate.focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await priority.evaluate(el=>el===document.activeElement),true);
  await hold();assert.deepEqual(await input('confirm'),[]);await held();
  assert.deepEqual(await sounds(),[]);
  await release(null);await finish();
  assert.equal(await priority.getAttribute('aria-checked'),'true');
  assert.deepEqual(await sounds(),expected('ToggleOn'),'A valid priority save owns one switch cue');

  await hold();await isolate.tap();await held();await release(null);await finish();
  assert.equal(await isolate.getAttribute('aria-checked'),'false');
  assert.deepEqual(await sounds(),expected('ToggleOff'),'The touch save owns the other switch cue');

  await hold();await isolate.tap();await held();await release({reject:true});await finish();
  assert.equal(await isolate.getAttribute('aria-checked'),'false');
  assert.equal((await trace()).commits,0);assert.deepEqual(await sounds(),[]);

  await page.evaluate(()=>window.__sectionFeedback.setSound(false));
  await hold();await priority.tap();await held();await release(null);await finish();
  assert.equal(await priority.getAttribute('aria-checked'),'false');
  assert.equal((await trace()).commits,1);assert.deepEqual(await sounds(),[]);
  await page.evaluate(()=>window.__sectionFeedback.setSound(true));

  await hold();await isolate.tap();await held();await cover();await release(null);await finish();
  assert.equal((await trace()).commits,1);assert.deepEqual(await sounds(),[]);
  await page.locator('#ownership-cover').evaluate(el=>el.remove());
  await finish();assert.deepEqual(await sounds(),[]);
}
