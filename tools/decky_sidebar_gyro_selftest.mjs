// Regression coverage for retired per-game gyro controls. All effects are inert.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {root,load,fixture,seed,profile} from './fixtures/decky_game_memory_store.mjs';
import {displayOwnerDirectory} from './boot_modes_fixture/harness.mjs';

const requestedOutput = process.env.YMCC_DECKY_ARTIFACT_ROOT;
assert(requestedOutput === undefined || requestedOutput.trim(), 'Decky fixture output must not be blank');
const validation = requestedOutput === undefined
  ? null
  : displayOwnerDirectory(path.join(displayOwnerDirectory(requestedOutput), 'validation'));
const read = name => fs.readFileSync(path.join(root, 'src/bridge', name + '.ts'), 'utf8');
const actions = load(read('deckyGameActions'), {'./gamePolicyHysteresis': load(read('gamePolicyHysteresis'))});
const overlay = load(read('gameInputOverride'));
const input = {outputTarget: {persona: 'steamdeck', gyroEnabled: true}, gyroMotion: {enabled: true, preset: 'custom'}};
const defaults = load(read('deckyGyroDefaults'), {'./settingsRepository': {
  readSettingsSection: async section => {
    assert.equal(section, 'input');
    return structuredClone(input);
  },
}});
const legacy = {...profile(), padPersona: 'elite', gyroOverride: 'off', gyroPreset: 'racing'};
const cases = [];
async function check(name, action) {
  await action();
  cases.push(name);
  console.log('PASS ' + name);
}

await check('retired per-game gyro requests are rejected before reaching any owner', async () => {
  const rejectPort = () => assert.fail('Retired action reached a dependency');
  const action = actions.createGameMirrorActions(new Proxy({}, {get: rejectPort}));
  for (const [field, value] of [['gyroEnabled', 'on'], ['gyroEnabled', 'off'], ['gyroPreset', 'fps'],
    ['gyroPreset', 'racing'], ['gyroPreset', 'custom'], ['gyroPreset', 'steam'], ['padPersona', 'elite']]) {
    await assert.rejects(action.execute('game.setField', {field, value}, {}), {message: 'GAME_MIRROR_INPUT_GLOBAL'});
  }
  await assert.rejects(action.execute('game.setField', {field: 'gyroPreset'}, {}), {message: 'GAME_MIRROR_INVALID_REQUEST'});
});

await check('global gyro defaults and persona ignore old per-game input fields', async () => {
  const before = structuredClone(input);
  for (const gyroOverride of ['fps', 'racing', 'custom', 'steam', 'off']) {
    const entry = {...legacy, gyroOverride};
    const state = actions.readGameMirrorGyro(entry, await defaults.readGameMirrorGyroDefaults());
    assert.equal(state.enabled, true);
    assert.equal(state.preset, 'custom');
    assert.equal(overlay.buildGameInputOverlay(input, entry, 'game-id', 'session-id'), null);
    assert.equal(overlay.effectiveInputPersona(input), 'steamdeck');
  }
  const noPad = {...input, outputTarget: {...input.outputTarget, persona: 'disabled'}};
  assert.equal(actions.readGameMirrorGyro(legacy, await defaults.readGameMirrorGyroDefaults(async () => noPad)).enabled, false);
  assert.deepEqual(input, before);
});

await check('old EXE input values remain readable and stay out of new performance entries', async () => {
  const initial = seed();
  initial.entries['game.exe'] = legacy;
  const memory = fixture(initial);
  await memory.store.loadGameCustomConfig();
  const entry = memory.view().entries['game.exe'];
  assert.equal(entry.padPersona, 'elite');
  assert.equal(entry.gyroOverride, 'off');
  assert.equal(entry.gyroPreset, 'racing');
  assert.ok(!memory.calls.some(([command]) => command === 'write'));
  const before = JSON.stringify(entry);
  const next = actions.makeGameMirrorEntry(entry, {}, 'Game');
  for (const field of ['gyroOverride', 'gyroPreset', 'padPersona', 'inputOverrides']) {
    assert.equal(Object.hasOwn(next, field), false);
  }
  assert.equal(JSON.stringify(next.ac), JSON.stringify(entry.ac));
  assert.equal(JSON.stringify(next.dc), JSON.stringify(entry.dc));
  assert.equal(JSON.stringify(entry), before);
});

let combinations=0;
await check('global gyro mirror rejects stale per-game overrides and malformed virtual targets', async () => {
  const flags=[true,false,1,'true'];
  for(const persona of ['steamdeck','dualsense-edge','elite','disabled','unknown',undefined])
  for(const preset of ['fps','racing','custom','steam','legacy'])
  for(const gyroEnabled of flags)for(const enabled of flags){
    const settings={outputTarget:{persona,gyroEnabled},gyroMotion:{enabled,preset}};
    const before=structuredClone(settings);
    let reads=0;
    const current=await defaults.readGameMirrorGyroDefaults(async()=>{reads++;return settings;});
    const view=actions.readGameMirrorGyro({...legacy,gyroOverride:'fps',inputOverrides:{gyroEnabled:true}},current);
    const supported=['steamdeck','dualsense-edge','elite'].includes(persona);
    assert.equal(current.padPersona,supported?persona:'disabled');
    assert.equal(view.enabled,supported&&gyroEnabled===true&&enabled===true);
    assert.equal(view.preset,preset==='legacy'?'fps':preset);
    assert.equal(reads,1);
    assert.deepEqual(settings,before);
    combinations++;
  }
  assert.equal(combinations,480);
});

await check('out-of-order gyro reads remain transaction-local across controller disable', async () => {
  let release;
  const pending=defaults.readGameMirrorGyroDefaults(()=>new Promise(resolve=>{release=resolve;}));
  const disabled=()=>defaults.readGameMirrorGyroDefaults(async()=>({
    outputTarget:{persona:'disabled',gyroEnabled:true},gyroMotion:{enabled:true,preset:'steam'}
  }));
  const current=await disabled();
  release(structuredClone(input));
  const old=await pending;
  assert.equal(actions.readGameMirrorGyro(legacy,old).enabled,true);
  assert.notEqual(old.source,current.source);
  for(const value of [current,await disabled()]){
    const view=actions.readGameMirrorGyro(legacy,value);
    assert.equal(view.enabled,false);assert.equal(view.preset,'steam');
  }
  await assert.rejects(defaults.readGameMirrorGyroDefaults(async()=>{throw Error('offline input read');}),/offline input read/);
});

const report = {
  stage: 'Mainline21', combinations, cases: cases.length, results: cases, retiredGameInputControls: true,
  globalInputOwner: true, realConfigWrites: 0, physicalHardwareWrites: 0, actualSteam: false,
};
if (validation) {
  const {writeValidation}=await import('./fixtures/decky_task_paths.mjs');
  displayOwnerDirectory(validation);
  const destination = path.join(validation, 'MAINLINE21-GYRO-ACTIONS.json');
  const existing = fs.lstatSync(destination, {throwIfNoEntry: false});
  if (existing && (!existing.isFile() || existing.isSymbolicLink() || existing.nlink !== 1 ||
      path.relative(destination, fs.realpathSync.native(destination)))) {
    throw Error('Decky gyro receipt must be an ordinary file');
  }
  writeValidation(destination, JSON.stringify(report, null, 2), {flag: existing ? 'w' : 'wx'});
}
console.log(JSON.stringify(report));
