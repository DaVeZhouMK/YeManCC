import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const entries = new Map([
  ['input-runtime-admission', 'input_runtime_admission_selftest.ts'],
  ['input-owner-runtime', 'input_owner_runtime_selftest.ts'],
  ['input-owner-runtime-integration', 'input_owner_runtime_integration_selftest.ts'],
]);
const [, , suite, ...fixtureArgs] = process.argv;
const entry = entries.get(suite);
if (!entry || (suite !== 'input-owner-runtime' && fixtureArgs.length)) {
  throw new Error('usage: node tools/input_runtime_memory_selftest.mjs <input-runtime-admission|input-owner-runtime|input-owner-runtime-integration>');
}
const entryPath = fileURLToPath(new URL(entry, import.meta.url));
const { outputFiles: [bundle] } = await build({
  entryPoints: [entryPath], bundle: true, platform: 'node', format: 'esm', write: false,
});
process.argv.splice(1, process.argv.length - 1, entryPath, ...fixtureArgs);
await import(`data:text/javascript;base64,${Buffer.from(bundle.contents).toString('base64')}`);
