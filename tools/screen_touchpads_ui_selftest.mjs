import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import vue from '@vitejs/plugin-vue';
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { createBootFileScratch } from './boot_modes_fixture/harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source=readFileSync(path.join(root,'src/components/ScreenTouchpadsSettings.vue'),'utf8');
function segment(start,end){
  const from=source.indexOf(start),to=source.indexOf(end,from+1);
  assert(from>=0&&to>from,start);
  return source.slice(from,to);
}
const statusCode=transformSync([
  segment('let disposed =','const baseLocked'),
  segment('async function refresh()','async function saveLivePatch('),
  segment('function sliderPower(','function ownsSlider('),
  segment('onMounted(() => {','onActivated(() =>'),
].join('\n'),{loader:'ts'}).code;
{
  const reads=[],state={value:null},loading={value:true};
  let power={phase:'ready',key:'1:2:3:0',publicationRevision:7},listener,options;
  const context={state,loading,saving:{value:false},error:{value:''},props:{},profile:'steamdeck',
    AbortController,isNativeRuntime:true,getSharedPowerLifecycle:()=>power,isUiPowerReady:p=>p.phase==='ready',
    sharedPowerOperationKey:p=>p.key,onMounted:fn=>fn(),window:{addEventListener(){}},syncPlacement(){},loadUiSettings:async()=>{},
    on:()=>()=>{},onSharedPowerLifecycle(fn,config){listener=fn;options=config;return ()=>{};},
    screenTouchpadsGet(persona,signal){assert.equal(persona,'steamdeck');const reply=Promise.withResolvers();reads.push({...reply,signal});return reply.promise;},
  };
  runInNewContext(statusCode,context);
  assert.equal(reads.length,1);
  const republish=()=>{
    power={...power,publicationRevision:power.publicationRevision+1};
    if(options.observePublicationRevision)listener(power);
  };
  republish();
  assert.equal(reads.length,2,'new Ready must read touchpad status before the old reply');
  assert.equal(reads[0].signal.aborted,true);
  reads[1].resolve({persona:'steamdeck',available:true,visible:true});
  await new Promise(resolve=>setImmediate(resolve));
  reads[0].resolve({persona:'steamdeck',available:false,visible:false});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(state.value.available,true);
  assert.equal(state.value.visible,true);
  assert.equal(loading.value,false);
  republish();
  assert.equal(reads.length,2,'a settled status does not need another read');
  console.log('PASS same-scope Ready retires only a pending touchpad status read');
}
const scratch = createBootFileScratch();
let server;
const renders=[];
try {
  // No project config bundling, dependency pre-bundling or file watcher;
  // keep any SSR cache contained in this owned G: directory.
  server = await createServer({ root, configFile: false, envFile: false, publicDir: false,
    cacheDir: scratch.root, plugins: [vue()], resolve: {alias: {'@': path.join(root,'src')}},
    optimizeDeps: {noDiscovery: true, include: []},
    server: {middlewareMode: true, watch: null, hmr: false}, appType: 'custom' });
  const { default: Component } = await server.ssrLoadModule('/src/components/ScreenTouchpadsSettings.vue');
  const originalSetup = Component.setup;
  for (const [name, config, expected] of [
    ['disabled', { enabled: false }, ['屏幕触摸板']],
    ['standalone-steam-error', { enabled:false, standaloneSpecialMode:'steamdeck', standaloneSpecialStatus:'steam-menu-unavailable' }, ['Steam 菜单不可用']],
    ['standalone-microphone-error', { enabled:false, standaloneSpecialMode:'ps5', standaloneSpecialStatus:'microphone-mute-failed' }, ['默认麦克风静音失败']],
    ['legacy-xbox-buttons', { enabled: false, specialMask: 3, specialEnabled: true, standaloneSpecialMode: 'off' }, ['开启Xbox按键']],
    ['legacy-rear-buttons', { enabled: false, rearMask: 2, rearEnabled: true }, ['选择组合']],
    ['steamdeck', { enabled: true, leftMode: 'steamdeck', rightMode: 'steamdeck' }, ['左侧映射', '右侧映射', 'SteamDeck 左触摸板 (Steam内设置)', 'SteamDeck 右触摸板 (Steam内设置)', '触摸板缩放', '触摸板显示透明度']],
    ['dual-ps5', { enabled: true, layout: 'dual', leftMode: 'dualsense', rightMode: 'dualsense' }, ['PS5 左触摸板 (Steam内设置)', 'PS5 右触摸板 (Steam内设置)']],
    ['single-ps5', { enabled: true, layout: 'single', singleMode: 'dualsense' }, ['触摸板映射', 'PS5触摸板 (Steam内设置)', '触摸板缩放']],
    ['single-keyboard', { enabled: true, layout: 'single', singleMode: 'arrows' }, ['触摸板映射', '键盘 ↑ / ← / ↓ / →']],
    ['feedback-explicit-off', { enabled: true, touchFeedback: 'off' }, []],
    ['feedback-missing-field', { enabled: true, touchFeedback: undefined }, ['中震动反馈']],
    ['feedback-explicit-minimal', { enabled: true, touchFeedback: 'minimal' }, ['最小震动反馈']],
    ['feedback-explicit-medium', { enabled: true, touchFeedback: 'medium' }, ['中震动反馈']],
    ['feedback-explicit-strong', { enabled: true, touchFeedback: 'strong' }, ['强震动反馈']],
    ['wasd-mouse', { enabled: true, leftMode: 'wasd', rightMode: 'mouse' }, ['键盘 W / A / S / D', '模拟鼠标', '触摸板鼠标灵敏度']],
    ['arrows-mouse', { enabled: true, leftMode: 'arrows', rightMode: 'mouse', transparency: 100 }, ['键盘 ↑ / ← / ↓ / →', '100%']],
  ]) {
    // Render the actual compiled SFC and shared controls, changing only its
    // setup refs as an IPC receipt would. No forked mock template.
    let expectedOverlays = false;
    const Fixture = { ...Component, setup(props, context) {
      const bindings = originalSetup(props, context);
      assert.ok(bindings.state && bindings.loading, 'Actual SFC setup state must be available');
      bindings.state.value = { ...bindings.state.value, layout: config.enabled ? 'dual' : 'off', ...config, available: true, steamDeckAvailable: true, ps5Available: true, visible: config.enabled };
      bindings.loading.value = false;
      expectedOverlays = bindings.overlaysEnabled.value;
      if (name === 'legacy-xbox-buttons') {
        assert.equal(bindings.specialSelection.value,1,'Legacy mask 3 must select Xbox Guide only');
        assert.deepEqual(bindings.specialOptions.value.map(option=>option.value),[0,'steamdeck',1]);
      }
      if (props.persona === 'steamdeck' || props.persona === 'dualsense-edge') {
        assert.equal(bindings.rearOptions.value.length, 4, 'Rear menu exposes exactly four choices');
        assert.deepEqual(bindings.rearOptions.value.map(option => option.label), props.persona === 'steamdeck'
          ? ['L5+R5', 'L4+R4', '全开启', '全关闭'] : ['LFN+RFN', 'LB+RB', '全开启', '全关闭']);
      }
      return bindings;
    } };
    const html = await renderToString(createSSRApp(Fixture,{persona: name.startsWith('standalone-')?'disabled':['single-ps5','dual-ps5'].includes(name)?'dualsense-edge':name==='dual-ps4'?'dualshock4':name==='legacy-xbox-buttons'?'elite':'steamdeck',ps5Enabled:true,steamDeckEnabled:true}));
    for (const label of expected) assert.ok(html.includes(label.replace(' (Steam内设置)','')), `${name}: missing ${label}`);
    assert.ok(html.includes('aria-label="屏幕触摸板布局"'));
    for(const label of ['呼出YeManCC控制中心位置','专用按键组合','背部按键组合'])assert.ok(html.includes('aria-label="'+label+'"'));
    assert.equal((html.match(/class="screen-control-select(?:\s|")/g) || []).length, 3, 'Three controller-accessible dropdowns are always shown');
    assert.equal(html.includes('aria-label="触摸板触摸反馈"'), expectedOverlays, 'Feedback follows every configured screen control, including special keys when the pad layout is off');
    if(expectedOverlays) {
      const selected=config.touchFeedback??'medium';
      for(const [mode,label] of [['minimal','最小震动反馈'],['medium','中震动反馈'],['strong','强震动反馈']])
        assert.equal(html.includes(label),selected===mode,'Selected feedback label and medium fallback');
    }
    assert.equal((html.match(/role="switch"/g)||[]).length,1,'Exactly one independent persona master switch');
    assert.ok(html.includes('aria-label="触控板总开关"')); 
    assert.ok(!html.includes('屏幕双触摸板'));
    if(name.startsWith('single')){assert.ok(!html.includes('左侧映射'));assert.ok(!html.includes('右侧映射'));}
    if (name === 'disabled') assert.ok(!html.includes('左侧映射'));
    else {
      assert.ok(html.includes('aria-label="触摸板缩放"'), 'Enabled profile must offer scaling');
      assert.ok(html.includes('min="50" max="200" step="5"'), 'Scale bounds and step');
      assert.ok(html.includes('data-gp-accelerate="false"'), 'Scale has exact 5% gamepad/keyboard steps');
    }
    if (name === 'steamdeck') {
      assert.ok(!html.includes('触摸板鼠标灵敏度'));
      assert.ok(html.includes('80%'), 'Default transparency must be 80%');
    }
    for (const removed of ['模拟触摸自测', '键盘模式按区域中心判断方向', '左右区域已显示', 'screen-touchpad-test']) {
      assert.ok(!html.includes(removed), `${name}: removed UI still present: ${removed}`);
    }
    renders.push({case:name,bytes:Buffer.byteLength(html),sha256:createHash('sha256').update(html).digest('hex')});
  }
} finally {
  // A failed close still reports failure; do not erase a live server's cache.
  await server?.close();
  scratch.remove();
}
console.log('SCREEN_TOUCHPADS_UI_RENDER_OK: actual Vue SFC renders disabled/native/WASD+mouse/arrows+mouse states');
console.log(JSON.stringify({ok:true,cases:renders.length,renders,noHtmlWritten:true}));
