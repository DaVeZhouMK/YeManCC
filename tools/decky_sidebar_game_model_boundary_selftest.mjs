// Offline characterization of the production EXE store and Decky owner boundary.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(path.join(root, 'package.json'));
import {withMonitorModelOutput} from './fixtures/hwinfo_fixture_output.mjs';
const { transform } = require('esbuild'), ts = require('typescript');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
assert.equal(process.argv.length, 2, 'This fixture emits only stdout; historical staging flags are not supported');
async function load(text, globals = {}, imports = {}) {
  const module = { exports: {} };
  vm.runInNewContext((await withMonitorModelOutput(null,'decky-game-model',()=>transform(text, {loader:'ts', format:'cjs'}))).code, {
    module, exports: module.exports, structuredClone, ...globals, require: name => {
      if (Object.hasOwn(imports,name)) return imports[name];
      throw Error(`Unexpected dependency: ${name}`);
    },
  });
  return module.exports;
}
function extract(file, names) {
  const tree = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  return names.map(name => {
    const hits = tree.statements.filter(node => ts.isFunctionDeclaration(node) && node.body && node.name?.text === name);
    assert.equal(hits.length, 1, `${file}: ${name}`);
    return hits[0].getText(tree);
  }).join('\n');
}
const policy = await load(read('src/bridge/gamePolicyHysteresis.ts'));
const { gamePolicyKey } = policy;
const { createGameMirrorActions } = await load(read('src/bridge/deckyGameActions.ts'), {}, {'./gamePolicyHysteresis':policy});
const snapshot = await load(read('src/bridge/settingsSnapshot.ts'), {}, {vue:require('vue')});
const merge = await load(extract('src/bridge/settingsRepository.ts', ['isObject','mergeSettings','mergeSettingsSnapshots']), snapshot);
const controls = await load(read('src/bridge/performanceControls.ts'));
const persona = await load(read('src/bridge/controllerPersona.ts'));
const frames = await load(read('src/bridge/frameRateModel.ts'));
const base = { cpuPreset:'balanced', coreMode:'big', tdpMax:20, fpsTarget:60, cpuTarget:'none', tdpStrategy:'none' };
const schedule = { active:{ac:'balanced',dc:'eco'}, profiles:{ac:{performance:{...base},balanced:{...base,tdpMax:28}},dc:{eco:{...base,tdpMax:8}}} };
const { normalizeGameCustom, normalizeCustomProfile, resolveGameCustomProfiles } = await load(extract('src/bridge/performanceSchedule.ts', [
  'normalizeProfile','customObject','repairCustomTypes','malformedCustomTypes','savedCustomInputOverrides',
  'normalizeCustomControls','normalizeCustomSide','normalizeCustomProfile','normalizeGameCustom','resolveGameCustomProfiles',
]) + '\nmodule.exports={normalizeGameCustom,normalizeCustomProfile,resolveGameCustomProfiles};', {
  ...snapshot, ...merge, ...controls, ...persona, ...frames, defaultPerformanceScheduleConfig:()=>schedule,
  gameCustomCacheGeneration:0, getSettingsGeneration:()=>1,
});
const results = [];
async function check(name, action) { await action(); results.push(name); }
await check('Steam and non-Steam observations share the EXE key despite different AppIDs and paths', () => {
  for (const steamAppId of [undefined,'480','570'])
    assert.equal(gamePolicyKey({path:'C:/Games/MyGame.EXE',pid:1,steamAppId}), 'mygame.exe');
  assert.equal(gamePolicyKey({path:'D:/Other/MyGame.exe',pid:2,steamAppId:'480'}), 'mygame.exe');
});
await check('path wins over display title; name-only fallback remains; missing game has no key', () => {
  assert.equal(gamePolicyKey({path:'C:/Games/actual.exe',name:'Store title'}), 'actual.exe');
  assert.equal(gamePolicyKey({name:'Portable'}), 'portable.exe');
  assert.equal(gamePolicyKey(null), '');
});
const ac = {...base,tdpMax:25,fpsTarget:90}, dc = {...base,tdpMax:15,fpsTarget:45};
const legacy = {displayName:'First',ac,dc,acMode:'balanced',dcMode:'eco',steamAppId:'480',inheritDc:true,
  padPersona:'elite',gyroOverride:'racing',future:{keep:true}};
const file = {version:1,entries:{'MyGame.EXE':legacy,'mygame.exe':{...legacy,displayName:'Duplicate',enabled:false}}};
const stored = normalizeGameCustom(file), entry = stored.entries['mygame.exe'];
await check('lowercase EXE map keeps the first case-collision record; metadata does not become a lookup key', () => {
  assert.deepEqual(Object.keys(stored.entries), ['mygame.exe']);
  assert.equal(entry.displayName,'First'); assert.equal(entry.steamAppId,'480'); assert.equal(entry.inheritDc,true);
  entry.future.keep=false; assert.equal(legacy.future.keep,true);
});
await check('legacy missing enabled remains active; explicit false and malformed enables do not activate', () => {
  assert.equal(entry.enabled,true);
  for (const enabled of [false,null,'true']) assert.equal(normalizeCustomProfile({...legacy,enabled},base).enabled,false);
});
await check('retained AC/DC mode metadata does not make saved banks follow changing presets', () => {
  assert.deepEqual([entry.acMode,entry.dcMode], ['balanced','eco']);
  for(const active of ['balanced','performance']) {
    schedule.active.ac=active; schedule.profiles.dc.eco.tdpMax++;
    const value=resolveGameCustomProfiles(entry,schedule);
    assert.deepEqual([value.ac.tdpMax,value.dc.tdpMax],[25,15]);
    assert.notEqual(value.ac,entry.ac);
  }
});
await check('continuous AC/DC controls remain independent and detached from legacy performance snapshots', () => {
  const seed = {version:1,ac:controls.defaultContinuousBank('ac'),dc:controls.defaultContinuousBank('dc')};
  seed.ac.tdp=28; seed.dc.tdp=16;
  const normalized=normalizeCustomProfile({...legacy,controls:seed},base), resolved=resolveGameCustomProfiles(normalized,schedule);
  assert.deepEqual([resolved.ac.controls.tdp,resolved.dc.controls.tdp],[28,16]);
  resolved.ac.controls.tdp=10;
  assert.equal(normalized.controls.ac.tdp,28); assert.equal(seed.ac.tdp,28);
});
await check('legacy FPS splits into a separate EXE record without changing enable state or replacing explicit zero', () => {
  assert.deepEqual([stored.rtss['mygame.exe'].acFps,stored.rtss['mygame.exe'].dcFps],[90,45]);
  const separate=normalizeGameCustom({...file,rtss:{'MYGAME.exe':{enabled:true,acFps:0,dcFps:60}}});
  assert.deepEqual([separate.rtss['mygame.exe'].acFps,separate.rtss['mygame.exe'].dcFps],[0,60]);
  assert.equal(separate.entries['mygame.exe'].enabled,true);
});
await check('legacy game-input adapter refuses supported-looking writes without consulting any storage or hardware dependency', async () => {
  for(const args of [{field:'padPersona',value:'elite'},{field:'gyroPreset',value:'fps'}]) {
    const deps=new Proxy({}, {get(){throw Error('Unexpected legacy dependency');}});
    await assert.rejects(createGameMirrorActions(deps).execute('game.setField',args,{}), /GAME_MIRROR_INPUT_GLOBAL/);
  }
  assert.equal(entry.padPersona,'elite'); assert.equal(entry.gyroOverride,'racing');
});
await check('host statically routes profile creation to the shared owner and controller edits to global actions', () => {
  const host=read('src/bridge/deckyMirrorHost.ts');
  assert.match(host,/profileConfig\.entries\[gamePolicyKey\(game\)\]/);
  assert.match(host,/createProfileMirrorActions\(\{[^\n]*import:\s*importGameCustomProfile/);
  assert.match(host,/args\.field === 'profile'\)return profileActions\.execute\(args,context\)/);
  const predicate=host.match(/const globalInput=([^;\n]+);/)?.[0];
  const dispatch=host.match(/if\(globalInput\)\{[^{}]*return globalActions\.execute\(args,\{\.\.\.context,inputPower\}\);\s*\}/)?.[0];
  assert(predicate && dispatch && host.indexOf(predicate)<host.indexOf(dispatch));
  const route=vm.runInNewContext('(command,args,context,globalActions)=>{'+predicate+dispatch+'}');
  for(const field of ['padPersona','gyroEnabled','gyroPreset','gyro.sensitivity']){
    const args={field},calls=[];
    let active=true;
    const permit={current:()=>active};
    const context={checkpoint:()=>calls.push('checkpoint'),globalControlPowerPermit:permit};
    const owner={execute:(a,c)=>{assert.equal(a,args);assert.equal(c.inputPower,permit);calls.push('execute');return true;}};
    assert.equal(route('game.setField',args,context,owner),true);
    active=false;
    assert.throws(()=>route('game.setField',args,context,owner),/GLOBAL_MIRROR_POWER_NOT_READY/);
    assert.equal(route('frame.setField',args,context,owner),undefined);
    assert.equal(route('game.setField',{field:'profile'},context,owner),undefined);
    assert.deepEqual(calls,['checkpoint','execute','checkpoint']);
  }
});
console.log(JSON.stringify({pass:true,count:results.length,cases:results,configurationIO:false,hardwareIO:false}));
