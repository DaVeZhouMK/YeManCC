import {withMonitorModelOutput} from './fixtures/hwinfo_fixture_output.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { parse, compileScript } from 'vue/compiler-sfc';
import { transform } from 'esbuild';

const filename = 'src/components/Slider.vue';
const { descriptor, errors } = parse(readFileSync(filename, 'utf8'), { filename });
assert.deepEqual(errors, []);
const script = compileScript(descriptor, { id: 'scoped-slider' });
const code = (await withMonitorModelOutput(null,'slider-gesture-power',()=>transform(script.content, { loader: 'ts', format: 'cjs' }))).code;
const monitor = parse(readFileSync('src/components/MonitorOutputSettings.vue', 'utf8')).descriptor.template.content;
const tags = monitor.match(/<Slider\b[^]*?\/>/g);
assert(tags.length > 0 && tags.every(tag => tag.includes(':edit-scope="monitorSliderScope"')));

function fixture(scoped = true) {
  let scope = 'ready:1', retiredOnEnd = false;
  const calls = [], sounds = [], props = { modelValue: 40, min: 0, max: 100, step: 1, accelerate: false,
    editScope: scoped ? () => scope : undefined };
  class Input {
    value = '40'; isConnected = true;
    dispatchEvent(event) {
      if (event.type === 'gp:slider-edit-cancel') calls.push(['cancel']);
      if (event.type === 'gp:slider-edit-end' && retiredOnEnd) scope = 'ready:2';
    }
  }
  const input = new Input(), module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, HTMLInputElement: Input,
    CustomEvent: class { constructor(type) { this.type = type; } }, performance,
    require(name) {
      if (name === 'vue') return { defineComponent: x => x, computed: get => ({ get value() { return get(); } }), onBeforeUnmount() {}, onDeactivated() {} };
      if (name.endsWith('InlineIcon.vue')) return {};
      if (name.endsWith('sliderRepeat')) return {};
      if (name.endsWith('controlScope')) return { gamepadTargetInCurrentLayer: () => true, isControlAvailable: () => true };
      if (name.endsWith('keyFeedback')) return { captureKeyFeedbackPower: () => scope, sendKeyFeedback: cue => sounds.push(cue) };
      throw Error('Unexpected import ' + name);
    },
  });
  const handlers = module.exports.default.setup(props, { expose() {}, emit(name, value) {
    calls.push([name, value]);
    if (name === 'update:modelValue') props.modelValue = value;
  } });
  const event = { target: input, pointerId: 1, key: 'ArrowRight', isTrusted: true, preventDefault() {} };
  return { calls, sounds, input, handlers, event, power(next) { scope = next; }, retireOnEnd() { retiredOnEnd = true; } };
}

const cases = [];
for (const source of ['pointer', 'keyboard', 'gamepad']) {
  const begin = f => {
    if (source === 'pointer') f.handlers.beginPointerEdit(f.event);
    if (source === 'keyboard') { f.handlers.onKeydown(f.event); return; }
    if (source === 'gamepad') f.handlers.resumeEdit(f.event);
    f.input.value = f.input.value === '65' ? '75' : '65'; f.handlers.onInput(f.event);
  };
  const finish = f => {
    if (source === 'pointer') f.handlers.onPointerup(f.event);
    if (source === 'keyboard') f.handlers.onKeyup(f.event);
    if (source === 'gamepad') f.handlers.onChange(f.event);
  };
  const blocked = fixture();
  blocked.power(undefined);
  begin(blocked);
  finish(blocked);
  assert.deepEqual(blocked.calls.filter(([name]) => name !== 'cancel'), [], `${source}: missing permit`);
  assert.deepEqual(blocked.sounds, []);
  blocked.power('ready:2');
  begin(blocked);
  finish(blocked);
  assert.equal(blocked.calls.filter(([name]) => name === 'commit').length, 1, `${source}: fresh edit after missing permit`);
  cases.push(`${source}: missing permit then fresh edit`);
  for (const boundary of ['retired', 'release-only-retired', 'end-listener-retired', 'current', 'unscoped']) {
    const f = fixture(boundary !== 'unscoped');
    begin(f);
    assert.equal(f.calls[0][0], 'update:modelValue');
    if (boundary === 'retired' || boundary === 'release-only-retired' || boundary === 'unscoped') f.power('ready:2');
    if (boundary === 'end-listener-retired') f.retireOnEnd();
    if (boundary === 'retired') {
      f.input.value = '78'; f.handlers.onInput(f.event);
      assert.equal(f.calls.filter(([name]) => name === 'update:modelValue').length, 1);
    }
    finish(f);
    const retired = boundary.endsWith('retired');
    assert.equal(f.calls.filter(([name]) => name === 'commit').length, retired ? 0 : 1, `${source}: ${boundary}`);
    if (retired) assert.deepEqual(f.sounds, []);
    if (boundary === 'retired') {
      f.handlers.onChange(f.event);
      assert.equal(f.calls.filter(([name]) => name === 'commit').length, 0);
      begin(f); finish(f);
      assert.equal(f.calls.filter(([name]) => name === 'commit').length, 1, `${source}: fresh edit after retirement`);
    }
    cases.push(`${source}: ${boundary}`);
  }
}
console.log(JSON.stringify({ cases, wiredMonitorSliders: tags.length, scope: 'compiled production Slider setup with simulated DOM events and power' }, null, 2));
