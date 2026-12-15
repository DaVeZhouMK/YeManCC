import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import { compileScript, parse } from 'vue/compiler-sfc';

const source = name => fs.readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');
const { descriptor, errors } = parse(source('components/HidHideInstallPrompt.vue'));
assert.deepEqual(errors, []);
compileScript(descriptor, { id: 'hid-hide-power', inlineTemplate: true });
const transform = text => transformSync(text, { loader: 'ts', format: 'cjs' }).code;
const script = transform(`${descriptor.scriptSetup.content}\nexport { prompt, panel, confirmButton };`);
const policy = transform(source('bridge/hidHideSetupPrompt.ts'));
const failure = { driverSetup: 3, hidHideSetupNotice: 2, driverSetupSession: 'test' };
const healthy = { driverSetup: 2, hidHideSetupNotice: 0, driverSetupSession: 'test' };
const flush = async () => { for (let i = 0; i < 8; ++i) await Promise.resolve(); };

function fixture() {
  const reads = [], focus = [], ticks = [];
  let mounted, unmounted, visibility, powerListener;
  let visible = true, admitted = true, revision = 1;
  const events = new Map();
  const window = new EventTarget();
  window.sessionStorage = { getItem: () => null };
  window.__YMCC_STARTUP_READY__ = { generation: '1', navigationId: '1' };
  class HTMLElement {}
  const document = { activeElement: new HTMLElement() };
  const top = new HTMLElement(), confirm = new HTMLElement();
  const ref = value => ({ value });
  const mocks = {
    vue: { ref, nextTick: cb => ticks.push(cb), onMounted: fn => { mounted = fn; }, onUnmounted: fn => { unmounted = fn; } },
    '@/components/AppIcon.vue': {}, '@/bridge/api': {}, '@/bridge/keyFeedback': {},
    '@/bridge/ipc': { invoke: (cmd, args, options) => new Promise(resolve => reads.push({ cmd, args, ...options, resolve })),
      on: (name, listener) => { events.set(name, listener); return () => events.delete(name); } },
    '@/bridge/powerLifecycleState': {
      captureSharedPowerPublicationPermit() {
        if (!admitted) return null;
        const original = revision;
        return { wire: { powerPublicationRevision: original }, current: () => admitted && original === revision };
      },
      getSharedPowerLifecycle: () => ({}), sharedPowerOperationKey: () => 'scope',
      onSharedPowerLifecycle(fn, options) {
        assert.equal(options.observePublicationRevision, true);
        powerListener = fn;
        return () => { powerListener = undefined; };
      },
    },
    '@/bridge/uiLifecycle': { isUiVisible: () => visible, onUiVisibilityChange: fn => { visibility = fn; return () => { visibility = undefined; }; } },
    '@/gamepad/controlScope': { topGamepadModal: () => top },
    '@/gamepad/focus': { focusGamepadElement: element => focus.push(element) },
  };
  const policyModule = { exports: {} };
  vm.runInNewContext(policy, { module: policyModule, window });
  mocks['@/bridge/hidHideSetupPrompt'] = policyModule.exports;
  const module = { exports: {} };
  vm.runInNewContext(script, { module, require: name => mocks[name], window, document, HTMLElement, AbortController, queueMicrotask });
  module.exports.panel.value = top;
  module.exports.confirmButton.value = confirm;
  return { reads, focus, confirm, mounted, unmounted, prompt: module.exports.prompt,
    setVisible(value) { visible = value; visibility({ visible }); },
    setPower(value) { admitted = value; ++revision; powerListener?.(); },
    emit: state => events.get('gamepad.driverSetup')(state),
    emitPad: state => events.get('gamepad.state')?.(state),
    tick: () => ticks.splice(0).forEach(fn => fn()),
  };
}

{
  const f = fixture(); f.mounted(); await flush();
  assert.equal(f.reads.length, 1);
  assert.equal(f.reads[0].cmd, 'gamepad.driverSetup.get');
  assert.equal(f.reads[0].args.cachedUsbip, true);
  f.setPower(false);
  assert.equal(f.reads[0].signal.aborted, true);
  f.setPower(true);
  assert.equal(f.reads.length, 2);
  f.reads[0].resolve(failure); await flush();
  assert.equal(f.prompt.value, null, 'late old failure must not present after Ready');
  f.reads[1].resolve(failure); await flush();
  assert.ok(f.prompt.value, 'fresh Ready cache may present the failure');
  f.setPower(false); f.tick();
  assert.equal(f.focus.length, 0, 'focus callback cannot cross the publication');
  f.unmounted();
}
{
  const f = fixture(); f.mounted(); await flush();
  f.emit(healthy);
  f.reads[0].resolve(failure); await flush();
  assert.equal(f.prompt.value, null, 'a newer setup event wins over an older cache reply');
  f.setPower(false); f.emit(failure);
  assert.equal(f.prompt.value, null, 'a Native event records the failure without presenting while suspended');
  f.setPower(true); f.tick();
  assert.ok(f.prompt.value);
  assert.deepEqual(f.focus, [f.confirm]);
  f.unmounted();
}
{
  const f = fixture(); f.mounted(); await flush();
  f.setVisible(false);
  assert.equal(f.reads[0].signal.aborted, true);
  f.reads[0].resolve(failure); await flush();
  f.setVisible(true);
  assert.equal(f.reads.length, 2);
  assert.equal(f.prompt.value, null);
  f.unmounted();
  assert.equal(f.reads[1].signal.aborted, true);
  f.reads[1].resolve(failure); await flush();
  assert.equal(f.prompt.value, null, 'unmount retires the fallback');
}
{
  const f = fixture(); f.mounted(); await flush();
  f.setPower(false);
  f.setPower(true);
  assert.equal(f.reads.length, 2);
  f.emitPad(failure);
  assert.equal(f.prompt.value, null, 'a late generic pad frame cannot open the setup prompt');
  assert.equal(f.reads[1].signal.aborted, false, 'the setup owner keeps its current read');
  f.reads[1].resolve(healthy); await flush();
  assert.equal(f.prompt.value, null);
  f.emit(failure);
  assert.ok(f.prompt.value, 'the dedicated setup owner can still present a real failure');
  f.unmounted();
}
console.log('PASS: HidHide power-bound prompt, late IPC and focus (4 scenarios); Vue SFC compiled');
