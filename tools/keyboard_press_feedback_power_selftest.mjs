import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';

const source = path => transformSync(fs.readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8'),
  { loader: 'ts', format: 'cjs' }).code;
function fixture(isNativeRuntime) {
  const win = new EventTarget(), events = new Map(), timers = new Map();
  let serial = 0, mounted, unmount, visible = true, power, powerListener, visibilityListener;
  const time = { Date: { now: () => 100 }, setTimeout: fn => { timers.set(++serial, fn); return serial; },
    clearTimeout: id => timers.delete(id) };
  const pulse = { exports: {} };
  vm.runInNewContext(source('bridge/controllerPressFeedback.ts'), { module: pulse, ...time });
  const mocks = {
    vue: { onMounted(fn) { mounted = fn; }, onBeforeUnmount(fn) { unmount = fn; }, shallowRef: value => ({ value }) },
    '@/bridge/controllerShortcutRules': { keyboardCodePattern: /^Key[A-Z]$/ },
    '@/bridge/controllerPressFeedback': pulse.exports,
    '@/bridge/ipc': { isNativeRuntime },
    '@/bridge/powerLifecycleState': { getSharedPowerLifecycle: () => power,
      isUiPowerReady: p => p.phase === 'ready' && !p.notificationPending && !p.scopeReadbackPending,
      onSharedPowerLifecycle(fn, options) {
        assert.equal(options.observeSuspendSerial, true);
        assert.equal(options.observeNotificationSequence, true);
        powerListener = fn; return () => { powerListener = undefined; };
      } },
    '@/bridge/uiLifecycle': { isUiVisible: () => visible,
      onUiVisibilityChange(fn) { visibilityListener = fn; return () => { visibilityListener = undefined; }; } },
  };
  const window = { addEventListener(name, fn) { events.set(name, fn); win.addEventListener(name, fn); },
    removeEventListener(name, fn) { events.delete(name); win.removeEventListener(name, fn); } };
  const module = { exports: {} };
  vm.runInNewContext(source('composables/useKeyboardPressFeedback.ts'), { module, window, require: name => mocks[name] });
  const live = module.exports.useKeyboardPressFeedback({ value: { getClientRects: () => [1] } });
  mounted();
  return { get keys() { return [...live.value]; }, timers, events, unmount,
    get subscribed() { return Boolean(powerListener || visibilityListener); },
    power(patch, deliver = true) { power = { known: true, phase: 'ready', generation: 1, suspendSerial: 0,
      observedNotificationSequence: 1, admissionRevision: 0, ...power, ...patch }; if (deliver) powerListener?.(power); },
    show(next) { visible = next; visibilityListener?.({ visible }); },
    key(type, code, repeat = false) { win.dispatchEvent(Object.assign(new Event(type), { code, repeat })); },
  };
}

const f = fixture(true);
f.key('keydown', 'KeyA'); assert.deepEqual(f.keys, [], 'unconfirmed Native power cannot highlight');
f.power({}); f.key('keydown', 'KeyA'); f.key('keyup', 'KeyA');
f.key('keydown', 'KeyB');
assert.deepEqual(f.keys, ['KeyA', 'KeyB']); assert.equal(f.timers.size, 1);
f.power({ phase: 'suspending', suspendSerial: 1 });
assert.deepEqual(f.keys, []); assert.equal(f.timers.size, 0, 'suspend clears both held and minimum-duration feedback');
f.key('keydown', 'KeyC'); assert.deepEqual(f.keys, []);
f.power({ phase: 'ready' });
f.key('keydown', 'KeyB', true); f.key('keyup', 'KeyB'); assert.deepEqual(f.keys, [], 'old repeat/release cannot revive the highlight');
f.key('keydown', 'KeyB'); assert.deepEqual(f.keys, ['KeyB']);
f.power({ observedNotificationSequence: 2 }); assert.deepEqual(f.keys, [], 'same-generation new notification retires held state');
f.key('keydown', 'KeyC'); f.power({ scopeReadbackPending: true }, false);
f.key('keydown', 'KeyD'); assert.deepEqual(f.keys, [], 'direct check catches unpublished scope fence at input');
f.power({ scopeReadbackPending: false }); f.key('keydown', 'KeyD'); f.show(false);
assert.deepEqual(f.keys, []); f.key('keydown', 'KeyE'); assert.deepEqual(f.keys, []);
f.unmount(); assert.equal(f.events.size, 0); assert.equal(f.subscribed, false);

const standalone = fixture(false);
standalone.key('keydown', 'KeyA'); assert.deepEqual(standalone.keys, ['KeyA'], 'standalone preview still works without Native');
standalone.unmount();
console.log('PASS: keyboard preview power retirement, repeats, visibility, teardown and standalone fallback');
