// The startup page now hosts BootModesPanel. Replay its actual components and original
// gamepad engine through the focused memory-only suite; legacy policy constraints stay
// in input_startup_policy_selftest.mjs rather than obsolete PowerView controls.
import {bootFixtureChildEnvironment, createBootFileScratch, fixtureScratchParent, requestedBootOutput} from './boot_modes_fixture/harness.mjs';

const argv = process.argv;
const args = argv.slice(2);
const destination = args[0] === '--out-dir' ? args[1] : args[0];
if (args.length && (!destination || destination.startsWith('--') || args.length !== (args[0] === '--out-dir' ? 2 : 1))) {
  throw Error('Use [--out-dir <directory>] or a single output directory');
}
const requested = destination || process.env.YMCC_UI_BROWSER_OUT;
const scratch = requested ? null : createBootFileScratch();
try {
  const out = requestedBootOutput([requested || scratch.root]);
  const env = bootFixtureChildEnvironment(scratch?.root??fixtureScratchParent());
  for (const name of Object.keys(process.env)) if (!Object.hasOwn(env, name)) delete process.env[name];
  Object.assign(process.env, env);

  process.argv = [argv[0], argv[1], out, ...(requested?['--input-startup-report']:[])];
  await import('./boot_modes_browser_selftest.mjs');
} finally {
  process.argv = argv;
  if (scratch) {
    scratch.remove();
    console.log('Input startup browser scratch removed; use --out-dir to keep evidence.');
  }
}
