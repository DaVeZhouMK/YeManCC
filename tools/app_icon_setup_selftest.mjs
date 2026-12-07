import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import * as vue from 'vue';
import { compileScript, parse } from 'vue/compiler-sfc';
import { renderToString } from 'vue/server-renderer';

const filename = 'src/components/AppIcon.vue';
const root = fileURLToPath(new URL('../', import.meta.url));
const icons = JSON.parse(readFileSync(new URL('../src/icons.json', import.meta.url), 'utf8'));

function compile(source) {
  const { descriptor, errors } = parse(source, { filename });
  assert.deepEqual(errors, []);
  const { content } = compileScript(descriptor, { id: 'app-icon-test', inlineTemplate: true, isProd: true });
  const ast = ts.createSourceFile('AppIcon.ts', content, ts.ScriptTarget.Latest, true);
  const locations = new Map();
  function walk(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && ['statusMasks', 'lightIconNames'].includes(node.name.text)) {
      assert(!locations.has(node.name.text));
      locations.set(node.name.text, node.parent.parent.parent === ast);
    }
    ts.forEachChild(node, walk);
  }
  walk(ast);
  const { outputText } = ts.transpileModule(content, { compilerOptions: {
    target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
  } });
  const exports = {};
  const require = (specifier) => {
    if (specifier === 'vue') return vue;
    if (specifier === '@/icons') return { ICONS: icons };
    assert.match(specifier, /^\.\.\/assets\/.+\.(?:png|svg)$/);
    return `/test/${specifier.slice(3)}`;
  };
  new Function('require', 'exports', outputText)(require, exports);
  return { component: exports.default, locations };
}

const candidate = compile(readFileSync(new URL(`../${filename}`, import.meta.url), 'utf8'));
assert.equal(candidate.locations.size, 2);
assert([...candidate.locations.values()].every(Boolean), 'Shared icon lookup allocations escaped module scope');
const baselineRef = process.argv[2];
assert(baselineRef, 'Pass the baseline commit or ref');
const baseline = compile(execFileSync('git', ['show', `${baselineRef}:${filename}`], { cwd: root, encoding: 'utf8' }));
assert.equal(baseline.locations.size, 2);
assert([...baseline.locations.values()].every(value => value === false));

const masks = ['controller-xbox', 'controller-native', 'controller-sd', 'controller-ps5', 'mouse-solid',
  'gyro-on', 'gyro-off', 'touch-steam', 'calibration-steam', 'return-desktop', 'custom-touch'];
const names = [...new Set([...Object.keys(icons), ...masks, 'mouse', 'unknown-icon', 'gauge', 'gamepad', 'rotate'])];
const cases = names.flatMap(name => [undefined, 0, 2.5].map(strokeWidth => ({ name, strokeWidth })));
const render = (component, props) => renderToString(vue.createSSRApp({ render: () => vue.h(component, props) }));
for (const props of cases) assert.equal(await render(candidate.component, props), await render(baseline.component, props), JSON.stringify(props));
console.log(`PASS AppIcon: ${cases.length} Vue renders match; 2 allocations moved from setup to module scope`);
