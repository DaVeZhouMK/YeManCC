import assert from 'node:assert/strict';

const active = node => node.evaluate(el => el === document.activeElement);
const output = page => page.evaluate(() => window.__sectionFeedback.sounds.slice());
const clear = page => page.evaluate(() => { window.__sectionFeedback.sounds.length = 0; });

export async function fanBootFeedback(page, input, expected) {
  const boot = page.getByRole('switch',{name:'开机/休眠唤醒启动风扇',exact:true});
  const preset = page.getByRole('button',{name:'转速预设',exact:true});
  const settled = () => page.evaluate(()=>({requests:window.__fixture.fanBootPreference.requests,commits:window.__fixture.fanBootPreference.commits}));
  const checked = () => boot.getAttribute('aria-checked');
  const hold = () => page.evaluate(()=>{window.__fixture.fanBootPreference.hold=true;});
  const held = () => page.waitForFunction(()=>typeof window.__fixture.fanBootPreference.release==='function');
  const release = async value => {
    await page.evaluate(value=>window.__fixture.fanBootPreference.release(value),value);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  };
  await page.evaluate(()=>{window.__fixture.fanBootPreference={requests:[],commits:0};});
  await preset.focus();
  assert.deepEqual(await input('nav-down'), expected('BasicNav'));
  assert.equal(await active(boot),true);
  assert.deepEqual(await settled(),{requests:[],commits:0});
  await hold();
  assert.deepEqual(await input('confirm'),[]);
  await held();await release('peer');
  assert.equal(await checked(),'true');
  assert.deepEqual(await output(page),[],'A cannot confirm a winning peer write');
  await hold();await boot.tap();await held();await release('mismatch');
  assert.equal(await checked(),'true');
  assert.deepEqual(await output(page),[],'A mismatched Native receipt is not a commit');
  await boot.tap();
  await page.waitForFunction(()=>window.__sectionFeedback.sounds.length===1);
  assert.equal(await checked(),'false');
  assert.deepEqual(await output(page),expected('ToggleOff'));
  assert.deepEqual(await settled(),{requests:[{expected:false,enabled:true},{expected:true,enabled:false},{expected:true,enabled:false}],commits:1});

  await boot.focus();
  assert.deepEqual(await input('confirm'),expected('ToggleOn'));
  assert.equal(await checked(),'true');
  await hold();
  await boot.tap();await held();
  const rail=page.locator('.navrail');
  await rail.locator('.nav-item').filter({hasText:'睡眠优化'}).tap();
  await boot.waitFor({state:'hidden'});
  await rail.locator('.nav-item').filter({hasText:'风扇控制'}).tap();
  await boot.waitFor();await clear(page);
  await release('accept');
  assert.equal(await checked(),'false');
  assert.deepEqual(await output(page),[],'The old activation cannot acknowledge after a route round trip');
  assert.deepEqual(await settled(),{requests:[{expected:false,enabled:true},{expected:true,enabled:false},{expected:true,enabled:false},{expected:false,enabled:true},{expected:true,enabled:false}],commits:3});
}

export async function fanCurveFeedback(page, input, expected) {
  const graph = page.locator('.chart-node-hit-layer');
  const nodes = graph.getByRole('button');
  const first = nodes.nth(0), second = nodes.nth(1);
  const label = node => node.getAttribute('aria-label');
  const tap = async (action, cue) => assert.deepEqual(await input(action), cue ? expected(cue) : [], action);
  const curve = () => page.evaluate(() => window.__fanCurveFixture.snapshot());
  const original = await curve();
  await first.focus();
  await tap('nav-right', 'BasicNav');
  assert.equal(await active(second), true);
  const initial = await label(second);
  await tap('confirm', 'DefaultOk');
  await tap('nav-up', 'SliderUp');
  await tap('nav-down', 'SliderDown');
  assert.equal(await label(second), initial);
  await tap('confirm', 'DefaultOk');
  assert.deepEqual(await curve(), original, 'Returning to the starting value must not save');

  await tap('confirm', 'DefaultOk');
  await tap('nav-right', 'SliderUp');
  await tap('back');
  assert.equal(await label(second), initial);
  assert.deepEqual(await curve(), original);
  await tap('confirm', 'DefaultOk');
  await tap('nav-up', 'SliderUp');
  await first.focus();
  assert.equal(await label(second), initial, 'Losing focus discards the uncommitted curve');
  await tap('nav-right', 'BasicNav');
  assert.equal(await active(second), true);
  assert.deepEqual(await curve(), original);

  await tap('confirm', 'DefaultOk');
  await tap('nav-up', 'SliderUp');
  await tap('confirm', 'DefaultOk');
  const settled = await curve();
  assert.equal(settled.nodes[1].dutyPercent, original.nodes[1].dutyPercent + 1);
  for (const preset of Object.keys(original.presetCurves)) {
    if (preset !== original.preset) assert.deepEqual(settled.presetCurves[preset], original.presetCurves[preset]);
  }

  const touch = await page.context().newCDPSession(page);
  async function drag(delta, cancel = false, beforeRelease = async () => {}) {
    await second.scrollIntoViewIfNeeded();
    const box = await second.boundingBox();
    const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
    const dispatch = (type, touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints });
    await clear(page);
    await dispatch('touchStart', [{ x, y }]);
    if (delta) await dispatch('touchMove', [{ x, y: y + delta }]);
    assert.deepEqual(await output(page), [], 'Drag is silent before release');
    await beforeRelease();
    await dispatch(cancel ? 'touchCancel' : 'touchEnd', []);
  }
  await drag(0);
  assert.deepEqual(await output(page), []);
  assert.deepEqual(await curve(), settled);
  await drag(18, true);
  assert.deepEqual(await output(page), []);
  assert.deepEqual(await curve(), settled);
  await drag(18);
  assert.deepEqual(await output(page), expected('SliderDown'));
  assert.ok((await curve()).nodes[1].dutyPercent < settled.nodes[1].dutyPercent);

  const cover = page.locator('[data-gp-modal="fan-curve-cover"]');
  const coverButton = cover.getByRole('button');
  const showCover = (focusable = true) => page.evaluate(focusable => {
    const modal = document.createElement('section');
    modal.dataset.gpModal = 'fan-curve-cover';
    modal.style.cssText = 'position:fixed;inset:0;z-index:99999';
    if (focusable) modal.append(Object.assign(document.createElement('button'), { textContent: 'Cover' }));
    document.body.append(modal);
  }, focusable);
  const armDraft = async () => {
    await second.focus();
    const before = await label(second);
    await tap('confirm', 'DefaultOk');
    await tap('nav-up', 'SliderUp');
    assert.notEqual(await label(second), before);
    return before;
  };
  const beforeCoverCurve = await curve();
  const reset = page.getByRole('button', { name: '重置转速', exact: true });
  const preset = page.getByRole('button', { name: '转速预设', exact: true });
  await preset.focus();
  await tap('confirm', 'DefaultOk');
  await page.locator('[data-gp-dropdown-menu]:not([inert])').waitFor();
  await clear(page);
  await reset.evaluate(el => el.click());
  assert.deepEqual(await curve(), beforeCoverCurve, 'A stale reset under the preset dropdown cannot save');
  assert.deepEqual(await output(page), []);
  await tap('back', 'DefaultOk');
  await showCover();
  await clear(page);
  await reset.evaluate(el => el.click());
  assert.deepEqual(await curve(), beforeCoverCurve, 'An overlay blocks a stale reset');
  assert.deepEqual(await output(page), []);
  await cover.evaluate(el => el.remove());

  const beforeDirectionLabel = await armDraft();
  await showCover();
  assert.equal(await active(second), true, 'Cover must retain the old DOM focus');
  const direction = await input('nav-up');
  const directionResult = {
    sounds: direction, atCover: await active(coverButton),
    restored: await label(second) === beforeDirectionLabel, armed: await second.getAttribute('aria-pressed'),
  };
  await cover.evaluate(el => el.remove());
  await first.focus();

  const beforeBackLabel = await armDraft();
  await showCover();
  await page.evaluate(() => {
    window.addEventListener('ipc:gamepad-back', event => {
      const modal = document.querySelector('[data-gp-modal="fan-curve-cover"]');
      modal.dataset.backClaimed = String(event.defaultPrevented);
      if (!event.defaultPrevented) event.preventDefault();
    }, { once: true });
  });
  const back = await input('back');
  const backResult = {
    sounds: back, alreadyClaimed: await cover.getAttribute('data-back-claimed'),
    restored: await label(second) === beforeBackLabel, armed: await second.getAttribute('aria-pressed'),
  };
  await cover.evaluate(el => el.remove());

  const beforeConfirmLabel = await armDraft();
  await showCover(false);
  const confirm = await input('confirm');
  const confirmResult = {
    sounds: confirm, restored: await label(second) === beforeConfirmLabel, armed: await second.getAttribute('aria-pressed'),
  };
  await cover.evaluate(el => el.remove());

  const beforeCoveredDrag = await curve(), beforeCoveredDragLabel = await label(second);
  await drag(18, false, async () => {
    assert.notEqual(await label(second), beforeCoveredDragLabel, 'The captured pointer moved a draft');
    await showCover();
  });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const pointerResult = {
    sounds: await output(page), restored: await label(second) === beforeCoveredDragLabel,
    storedCurve: await curve(),
  };
  await cover.evaluate(el => el.remove());
  assert.deepEqual({ directionResult, backResult, confirmResult, pointerResult }, {
    directionResult: { sounds: expected('BasicNav'), atCover: true, restored: true, armed: 'false' },
    backResult: { sounds: [], alreadyClaimed: 'false', restored: true, armed: 'false' },
    confirmResult: { sounds: [], restored: true, armed: 'false' },
    pointerResult: { sounds: [], restored: true, storedCurve: beforeCoveredDrag },
  }, 'Fan draft must yield to the top modal regardless of retained focus or pointer capture');
  assert.deepEqual(await curve(), beforeCoverCurve, 'Covered input cannot save a curve');

  await preset.focus();await tap('nav-right', 'BasicNav');
  assert.equal(await active(reset), true);
  await tap('confirm', 'DefaultOk');
  assert.deepEqual(await curve(), original, 'A resets only the selected curve to its original preset');
  await tap('confirm');
  assert.deepEqual(await curve(), original, 'Confirming an unchanged curve is silent');

  // Sound is an output policy, not permission to edit the curve.
  await page.evaluate(() => window.__sectionFeedback.setSound(false));
  const muted = await curve();
  await second.focus();
  await tap('confirm');
  await tap('nav-up');
  await tap('confirm');
  assert.equal((await curve()).nodes[1].dutyPercent, muted.nodes[1].dutyPercent + 1);

  await page.evaluate(() => window.__sectionFeedback.setSound(true));
  const beforeWake = await curve(), beforeWakeLabel = await label(second);
  await drag(18, false, async () => {
    assert.notEqual(await label(second), beforeWakeLabel, 'The retired pointer really moved a draft');
    await page.evaluate(() => {
      const state = { ...window.__uiPowerFixture.state, generation:4, suspendSerial:3,
        observedNotificationSequence:12, publicationRevision:12 };
      window.__uiPowerFixture.state = state;
      window.__emitNativeEvent('power.lifecycleChanged', state);
    });
    await page.waitForFunction(() => window.__sectionFeedback.scope()?.[0] === 4);
  });
  assert.deepEqual(await output(page), [], 'Releasing a drag from before wake is silent');
  assert.deepEqual(await curve(), beforeWake);
  assert.equal(await label(second), beforeWakeLabel);
  await touch.detach();
}

export async function sleepControlFeedback(page, input, expected) {
  const names = ['睡眠暂停游戏', '唤醒需要密码', '睡眠电源修复', '自动扫描并屏蔽', '入睡失败重试', '睡眠超时', '供电变动唤醒重睡'];
  const options = ['pauseGameOnSleep', null, null, null, 'retryOnEntryFailure', 'retryOnSleepTimeout', 'retryOnNonUserWake'];
  const control = name => page.getByRole('switch', { name, exact: true });
  const writes = () => page.evaluate(() => window.__sleepWrites?.slice() ?? []);
  const passwordWrites = () => page.evaluate(() => (window.__previewCalls ?? []).filter(call => call.cmd === 'power.wakePassword.set'));
  let before = await writes();
  async function tapFor(target, cue, message) {
    await clear(page);
    await target.tap();
    await page.evaluate(async () => {
      while (window.__sectionFeedback.pending()) await new Promise(requestAnimationFrame);
    });
    assert.deepEqual(await output(page), cue, message);
  }
  async function checkSwitch(index, name, source) {
    const toggle = control(name);
    const passwordBefore = (await passwordWrites()).length;
    const old = await toggle.getAttribute('aria-checked');
    const value = old !== 'true';
    const cue = expected(value ? 'ToggleOn' : 'ToggleOff');
    if (source === 'gamepad') {
      assert.deepEqual(await input('confirm'), cue, name);
    } else {
      await tapFor(toggle, cue, `${name}: touch must use the same switch cue, once`);
    }
    assert.equal(await toggle.getAttribute('aria-checked'), String(value), name);
    const delta = (await writes()).slice(before.length), option = options[index];
    if (option) assert.deepEqual(delta, [{name:'config',value:{mode:'custom',[option]:value}}]);
    else if (index === 1) assert.deepEqual(delta, []);
    else if (index === 2) assert.deepEqual(delta, [{name:'plan',value}]);
    else assert.deepEqual(delta, [{name:'staticWakeAutoScanEnabled',value}, ...(!value ? [{name:'staticWake',value:'restore'}] : [])]);
    const passwordDelta = (await passwordWrites()).slice(passwordBefore);
    assert.deepEqual(passwordDelta.map(call => call.args.enabled), index === 1 ? [value] : [], name);
    before = await writes();
  }
  await control(names[0]).focus();
  for (const [index, name] of names.entries()) {
    const toggle = control(name);
    await toggle.waitFor();
    if (index) assert.deepEqual(await input('nav-down'), expected('BasicNav'), name);
    assert.equal(await active(toggle), true, name);
    assert.deepEqual(await writes(), before, 'Directions never save sleep preferences');
    await checkSwitch(index, name, 'gamepad');
    assert.equal(await active(toggle), true, name);
  }
  for (const [index, name] of names.entries()) await checkSwitch(index, name, 'touch');
  const powerTab = page.getByRole('button', { name:'按键与休眠', exact:true });
  await powerTab.focus();
  assert.deepEqual(await input('confirm'), expected('InnerTabs'));
  const hibernate = control('系统休眠开关');
  const cancel = page.locator('[data-sleep-hibernate-cancel]');
  await hibernate.focus();
  assert.deepEqual(await input('confirm'), expected('ShowModal'));
  assert.equal(await active(cancel), true);
  assert.deepEqual(await input('back'), expected('HideModal'));
  assert.equal(await active(hibernate), true);
  assert.deepEqual(await writes(), before);
  assert.deepEqual(await input('confirm'), expected('ShowModal'));
  assert.deepEqual(await input('nav-left'), expected('BasicNav'));
  assert.deepEqual(await input('confirm'), expected('ToggleOff'));
  assert.deepEqual((await writes()).slice(before.length), [{name:'hibernate',value:false}]);
  await tapFor(hibernate, expected('ToggleOn'), 'Touch re-enables hibernation once');
  before = await writes();
  await tapFor(hibernate, expected('ShowModal'), 'Touch opens the same hibernation confirmation');
  await tapFor(cancel, expected('HideModal'), 'Touch cancellation must not add a switch or navigation cue');
  assert.deepEqual(await writes(), before);
  await tapFor(hibernate, expected('ShowModal'));
  await tapFor(page.getByRole('button', {name:'确认关闭', exact:true}), expected('ToggleOff'));
  assert.deepEqual((await writes()).slice(before.length), [{name:'hibernate',value:false}]);

  // The side rail and LB/RB own page changes; title focus and activation are distinct.
  const protection = page.locator('[data-settings-section="protection"]');
  await powerTab.focus();
  assert.deepEqual(await input('nav-left'), expected('BasicNav'));
  assert.equal(await active(protection), true);
  assert.deepEqual(await input('confirm'), expected('InnerTabs'));
  assert.deepEqual(await input('confirm'), []);
  await tapFor(powerTab, expected('InnerTabs'));
  await tapFor(powerTab, [], 'Touching the current section never repeats the title cue');
  const rail = page.locator('.navrail');
  const sleepPage = rail.locator('.nav-item').filter({hasText:'睡眠优化'});
  const bootPage = rail.locator('.nav-item').filter({hasText:'开机'});
  await clear(page);
  await bootPage.tap();
  await page.waitForFunction(() => document.querySelector('.navrail .nav-item.active')?.textContent.includes('开机'));
  assert.deepEqual(await output(page), expected('ChangeTabs'));
  await clear(page);
  await bootPage.tap();
  assert.deepEqual(await output(page), [], 'Touching the current page never repeats the page cue');
  assert.deepEqual(await input('page-next'), expected('ChangeTabs'));
  assert.match(await sleepPage.getAttribute('class'), /\bactive\b/);
  assert.deepEqual(await input('page-prev', [2,2,9]), [], 'A stale stamp can navigate but must not play');
  assert.match(await bootPage.getAttribute('class'), /\bactive\b/);

  const route=()=>page.evaluate(()=>window.__currentAuditRoute());
  const settle=()=>page.evaluate(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);});
  const guard=mode=>page.evaluate(mode=>{
    const f=window.__settingsNoticeRoute;
    f.guard=()=>mode==='hold'?new Promise(resolve=>{f.release=resolve;}):mode==='redirect'?'/settings':false;
  },mode);
  const held=()=>page.waitForFunction(()=>window.__settingsNoticeRoute.release);
  const release=()=>page.evaluate(()=>{const f=window.__settingsNoticeRoute;const release=f.release;f.release=null;release(true);});
  const jump=path=>page.evaluate(path=>window.__settingsNoticeRoute.router.push(path),path);
  const cover=()=>page.evaluate(()=>{
    const panel=document.createElement('section');panel.id='primary-route-cover';panel.dataset.gpModal='';
    panel.style.cssText='position:fixed;inset:0;z-index:99999';const button=document.createElement('button');
    panel.append(button);document.body.append(panel);button.focus();
  });
  const panel=page.locator('#primary-route-cover');
  const uncover=()=>panel.evaluate(el=>el.remove());
  const panelFocused=()=>active(panel.locator('button'));
  await clear(page);await cover();
  await sleepPage.evaluate(el=>el.click());await settle();
  assert.equal(await route(),'/power','A covered sidebar item may not route beneath the dialog');
  assert.deepEqual(await output(page),[]);
  assert.deepEqual(await input('page-next'),[]);
  assert.equal(await route(),'/power');await uncover();

  await guard('deny');await sleepPage.tap();await settle();
  assert.equal(await route(),'/power');assert.deepEqual(await output(page),[]);
  await guard('redirect');await sleepPage.tap();await page.waitForFunction(()=>window.__currentAuditRoute()==='/settings');
  assert.deepEqual(await output(page),[]);await jump('/power');

  await guard('hold');await sleepPage.tap();await held();assert.deepEqual(await output(page),[]);
  await cover();await release();await page.waitForFunction(()=>window.__currentAuditRoute()==='/sleep');await settle();
  assert.deepEqual(await output(page),[]);assert.ok(await panelFocused());await uncover();

  await guard('hold');
  const coveredGamepad=input('page-prev');await held();assert.deepEqual(await output(page),[]);
  await cover();await release();assert.deepEqual(await coveredGamepad,[],'A covered route receipt has no controller switch cue');
  assert.equal(await route(),'/power');assert.ok(await panelFocused(),'Delayed controller focus must not take over the dialog');
  await uncover();

  await guard('hold');
  const cancelledGamepad=input('page-next');await held();await jump('/settings');await release();
  const appearance=page.locator('[data-settings-section="appearance"]');await appearance.focus();
  assert.deepEqual(await cancelledGamepad,[]);assert.ok(await active(appearance),'A cancelled route has no authority to refocus');
}
