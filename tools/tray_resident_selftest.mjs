import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const root = process.cwd();
const require = createRequire(path.join(root, 'package.json'));
const { transformSync } = require('esbuild');
const source = fs.readFileSync(path.join(root, 'src/bridge/trayResident.ts'), 'utf8');
const cases = [];
async function check(name, fn) { await fn(); cases.push(name); console.log('PASS:', name); }
function fixture(initial = false) {
  const f = { persisted: initial, replies: [], requests: [], saves: [], generation: 1, replyHook: null, saveHook: null, readHook: null, readmits: true, requestProofs: [], writeProofs: [], readProofs: [] };
  const repository = {
    getSettingsGeneration: () => f.generation,
    assertSettingsGeneration: generation => { if(generation !== f.generation) throw Error('settings generation changed'); },
    readSettingsSection: async section => { assert.equal(section,'tray'); return { resident:f.persisted, preserved:'extra field' }; },
    loadScopedSettings: async ({ check, ...proof }) => {
      check();
      f.readProofs.push(proof);
      if (f.readHook) await f.readHook();
      check();
      return { tray: { resident: f.persisted } };
    },
    saveSettingsSection: async (section, value, generation, _options, check, proof) => {
      check?.();
      f.writeProofs.push(proof);
      assert.equal(section,'tray'); assert.equal(generation === undefined || generation === f.generation,true);
      if(f.saveHook) await f.saveHook(value.resident);
      check?.();
    f.saves.push(value.resident); f.persisted = value.resident;
    },
  };
  const api = { tray: { setResident: async (value, proof) => {
    f.requestProofs.push(proof);
    f.requests.push(value);
    if(f.replyHook) return f.replyHook(value);
    return f.replies.length ? f.replies.shift() : value;
  } } };
  const module = { exports: {} };
  const js = transformSync(source,{loader:'ts',format:'cjs',target:'es2022'}).code;
  vm.runInNewContext(js,{module,exports:module.exports,require:name=>{
    if(name==='./api') return api;
    if(name==='./powerLifecycleState') return { confirmSharedPowerPublication: async permit => {
      assert.equal(permit.wire, f.requestProofs.at(-1));
      if (!permit.current()) return false;
      if (!f.nativeRetired) return true;
      f.readmits = false;
      return false;
    } };
    if(name==='./settingsRepository') return repository;
    throw Error('Unexpected dependency: '+name);
  },console});
  f.bridge = module.exports;
  f.permit = { wire: { powerScope: [2, 1, 4], powerPublicationRevision: 7 }, current: () => f.readmits };
  return f;
}
await check('disable accepts the native false state and persists off without rollback',async()=>{
  const f=fixture(true); await f.bridge.setTrayResident(false);
  assert.equal(f.persisted,false); assert.deepEqual(f.requests,[false]); assert.deepEqual(f.saves,[false]);
  assert.equal(await f.bridge.readTrayResident(),false);
});
await check('enable accepts the native true state and persists on',async()=>{
  const f=fixture(); await f.bridge.setTrayResident(true);
  assert.equal(f.persisted,true); assert.deepEqual(f.saves,[true]);
});
await check('opposite returned states are genuine failures and restore the saved preference',async()=>{
  for(const requested of [true,false]){
    const f=fixture(!requested);f.replies.push(!requested);
    await assert.rejects(f.bridge.setTrayResident(requested),/任务栏设置未被系统接受/);
    assert.equal(f.persisted,!requested);assert.deepEqual(f.saves,[requested,!requested]);
  }
});
await check('undefined, null and non-boolean IPC replies are not accepted as success',async()=>{
  for(const reply of [undefined,null,0,1,'false','true',{}]){
    const f=fixture(true);f.replies.push(reply);
    await assert.rejects(f.bridge.setTrayResident(false),/任务栏设置未被系统接受/);
    assert.equal(f.persisted,true);
  }
});
await check('IPC rejection rolls back preference, and later disable can still succeed',async()=>{
  const f=fixture(true);f.replyHook=async()=>{throw Error('IPC unavailable');};
  await assert.rejects(f.bridge.setTrayResident(false),/IPC unavailable/);assert.equal(f.persisted,true);
  f.replyHook=null;await f.bridge.setTrayResident(false);assert.equal(f.persisted,false);
});
await check('preference save failure never calls the native interface',async()=>{
  const f=fixture(true);f.saveHook=async()=>{throw Error('save unavailable');};
  await assert.rejects(f.bridge.setTrayResident(false),/save unavailable/);
  assert.equal(f.persisted,true);assert.equal(f.requests.length,0);
});
await check('rollback save failure is reported instead of claiming the previous state persisted',async()=>{
  const f=fixture(true);f.replies.push(true);f.saveHook=async value=>{if(value)throw Error('rollback blocked');};
  await assert.rejects(f.bridge.setTrayResident(false),/偏好回滚失败：rollback blocked/);assert.equal(f.persisted,false);
});
await check('queued enable then disable preserves native false and finishes off',async()=>{
  const f=fixture();await Promise.all([f.bridge.setTrayResident(true),f.bridge.setTrayResident(false)]);
  assert.equal(f.persisted,false);assert.deepEqual(f.requests,[true,false]);assert.deepEqual(f.saves,[true,false]);
});
await check('stale settings generation aborts before save or native mutation',async()=>{
  const f=fixture(true);const pending=f.bridge.setTrayResident(false);f.generation++;
  await assert.rejects(pending,/settings generation changed/);assert.equal(f.persisted,true);
  assert.equal(f.requests.length,0);assert.equal(f.saves.length,0);
});
await check('startup applies saved off as native false without rewriting preference',async()=>{
  const f=fixture();await f.bridge.applyTrayResident();assert.deepEqual(f.requests,[false]);assert.equal(f.saves.length,0);
});
await check('startup drops a preference read that returns after the original Ready retires', async () => {
  const f = fixture(true);
  let finishRead;
  f.readHook = () => new Promise(resolve => { finishRead = resolve; });
  const old = f.bridge.applyTrayResident(f.permit);
  f.readmits = false;
  finishRead();
  await assert.rejects(old, /电源状态已变化/);
  assert.deepEqual(f.requests, []);
  const fresh = { ...f.permit, wire: { ...f.permit.wire, powerPublicationRevision: 8 } };
  f.readHook = null;
  f.readmits = true;
  await f.bridge.applyTrayResident(fresh);
  assert.deepEqual(f.requestProofs, [fresh.wire]);
  assert.deepEqual(f.readProofs, [f.permit.wire, fresh.wire]);
});
await check('retired migration acknowledgement cannot roll back the saved preference', async () => {
  const f = fixture(true);
  f.replyHook = () => { f.readmits = false; return true; };
  await assert.rejects(f.bridge.setTrayResident(false, f.permit), /电源状态已变化/);
  assert.deepEqual(f.readProofs, [f.permit.wire]);
  assert.deepEqual(f.writeProofs, [f.permit.wire]);
  assert.deepEqual(f.requestProofs, [f.permit.wire]);
  assert.deepEqual(f.saves, [false]);
});
await check('Native-first revocation retires a queued tray acknowledgement before startup claims success', async () => {
  const f = fixture(true);
  f.replyHook = value => { f.nativeRetired = true; return value; };
  await assert.rejects(f.bridge.applyTrayResident(f.permit), /电源状态已变化/);
  assert.deepEqual(f.requests, [true]);
  assert.deepEqual(f.saves, []);
});
await check('Native-first revocation prevents commit acknowledgement or rollback under a retired tray permit', async () => {
  for (const result of ['requested', 'opposite', 'rejected']) {
    const f = fixture(true);
    f.replyHook = value => {
      f.nativeRetired = true;
      if (result === 'rejected') throw Error('Native rejected tray change');
      return result === 'requested' ? value : !value;
    };
    await assert.rejects(f.bridge.setTrayResident(false, f.permit), /电源状态已变化/);
    assert.deepEqual(f.saves, [false]);
    assert.equal(f.persisted, false);
  }
});
await check('App startup survives two retired Ready attempts and settles one submitted application', async () => {
  const app = fs.readFileSync(path.join(root, 'src/App.vue'), 'utf8');
  const start = app.indexOf('  void (async () => {', app.indexOf("startupPhase('tray')"));
  const stop = app.indexOf('  // ── 音乐播放', start);
  assert(start >= 0 && stop > start);
  const helper = fs.readFileSync(path.join(root, 'src/bridge/startupTaskPower.ts'), 'utf8')
    .replace(/^import .*$/m, '').replace(/^export /m, '');
  const js = transformSync(helper + '\n' + app.slice(start, stop).replace('void (async', '(async'), { loader: 'ts' }).code;
  const lifetime = new AbortController();
  const scopes = [], migrations = [], applications = [], publications = [];
  let admitted = 0;
  const done = vm.runInNewContext(js, {
    startupTaskLifetime: lifetime, aiFanMockActive: false, aiCpuIsolated: false,
    async withFirstTaskPower(signal, run) {
      assert.equal(signal, lifetime.signal);
      const publicationRevision = await new Promise(resolve => publications.push(resolve));
      admitted = publicationRevision;
      await run({ publicationRevision, powerScope: [2, 1, 4], check() {
        if (admitted !== publicationRevision) throw Error('retired');
      } });
    },
    bindScheduledTaskPower: power => power,
    async migrateBootTrayPreference(permit) {
      assert.ok(permit.current());
      migrations.push(permit.wire.powerPublicationRevision);
      if (migrations.length < 3) admitted = 0;
    },
    async applyTrayResident(permit, beforeWrite) {
      if (!permit.current()) throw Error('retired');
      beforeWrite?.();
      applications.push(permit.wire.powerPublicationRevision);
      scopes.push(permit.wire.powerScope);
      admitted = 0;
      throw Error('late acknowledgement');
    },
  });
  assert.deepEqual(migrations, []);
  publications[0](7);
  await new Promise(setImmediate);
  assert.deepEqual(applications, []);
  assert.equal(publications.length, 2);
  publications[1](8);
  await new Promise(setImmediate);
  assert.equal(publications.length, 3);
  publications[2](9);
  await done;
  assert.equal(publications.length, 3);
  assert.deepEqual(migrations, [7, 8, 9]);
  assert.deepEqual(applications, [9]);
  assert.deepEqual(scopes, [[2, 1, 4]]);
});
await check('boot migration and receipt reads do not reuse a pending read from a retired publication',async()=>{
  const boot=fs.readFileSync(path.join(root,'src/bridge/bootModes.ts'),'utf8');
  const section=(start,end)=>{
    const first=boot.indexOf(start),last=boot.indexOf(end,first+start.length);
    assert(first>=0&&last>first);
    return boot.slice(first,last);
  };
  let publication=7;
  const reads=[],writes=[];
  const ctx={getSettingsGeneration:()=>1,assertSettingsGeneration:()=>{},setTimeout,clearTimeout,READ_TIMEOUT_MS:4000,
    pendingReads:new Map(),readGeneration:1,SettingsPowerSuperseded:class extends Error {},
    async loadScopedSettings(scope){
      scope.check();
      return await new Promise(resolve=>reads.push({scope,resolve}));
    },
    async setTrayResident(value,power){writes.push([value,power.wire.powerPublicationRevision]);},
    async updateSettings(edit,_options,power){power.check();const doc={};edit(doc);assert.equal(doc.extensions.bootTrayMigration,1);},
  };
  const code=section('async function readOnce<T>','async function optional<T>')+
    section('export async function migrateBootTrayPreference','export async function addBootSharedApplication').replace('export async','async');
  const [migrate,readReceipt]=vm.runInNewContext(transformSync(code+'\n[migrateBootTrayPreference, readStartupSettings]',{loader:'ts'}).code,ctx);
  const permit=revision=>({wire:{powerScope:[2,1,4],powerPublicationRevision:revision},current:()=>publication===revision});
  const old=migrate(permit(7));
  const retired=assert.rejects(old,/电源状态已变化/);
  await Promise.resolve();
  publication=8;
  const fresh=migrate(permit(8));
  await Promise.resolve();
  assert.deepEqual(reads.map(x=>x.scope.powerPublicationRevision),[7,8]);
  reads[1].resolve({extensions:{}});
  await fresh;
  reads[0].resolve({extensions:{}});
  await retired;
  assert.deepEqual(writes,[[false,8]]);
  const oldReceipt=readReceipt('receipt',permit(8));
  const retiredReceipt=assert.rejects(oldReceipt,ctx.SettingsPowerSuperseded);
  await Promise.resolve();
  publication=9;
  const newReceipt=readReceipt('receipt',permit(9));
  await Promise.resolve();
  assert.deepEqual(reads.slice(2).map(x=>x.scope.powerPublicationRevision),[8,9]);
  const currentDocument={extensions:{receipt:'current'}};
  reads[3].resolve(currentDocument);
  assert.equal(await newReceipt,currentDocument);
  reads[2].resolve({extensions:{receipt:'retired'}});
  await retiredReceipt;
});
await check('contract check: native tray.setResident returns requested resident state, not a success flag',()=>{
  const native=fs.readFileSync(path.join(root,'native/main.cpp'),'utf8');
  const handler=native.match(/ipc_on\("tray\.setResident",[\s\S]*?\n    \}\);/)?.[0];
  assert(handler);assert(handler.includes('return g_taskbarResident;'));
  assert(!handler.includes('return true;'));
  assert(handler.indexOf('!power.publicationCurrent()') < handler.indexOf('g_taskbarResident ='));
  assert(handler.includes('!power.publicationCurrent()'));
});
console.log('\n'+cases.length+' checks passed. Preferences and IPC were mocked; no host state was queried or changed.');
