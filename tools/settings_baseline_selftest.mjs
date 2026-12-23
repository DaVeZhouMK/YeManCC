import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileSettingsConsumer, createSettingsFixture } from './fixtures/settings_baseline.mjs';

export async function runSettingsBaselineChecks(options = {}) {
const root = options.root || fileURLToPath(new URL('../', import.meta.url));
const contract = JSON.parse(fs.readFileSync(path.join(root, 'PowerControl/settings-baseline.json'), 'utf8'));
const defaults = JSON.parse(fs.readFileSync(path.join(root, 'PowerControl', contract.defaultsFile), 'utf8'));
const code = options.compiled || await compileSettingsConsumer(root);
let nativeScope;
const createFixture = (...args) => nativeScope ? nativeScope.createFixture(...args) : (options.createFixture || createSettingsFixture)(...args);
const cases = [], definitions = [];
async function check(name, run) {
  definitions.push({ name, run });
}
const detached = value => JSON.parse(JSON.stringify(value));
const inactive = value => {
  assert.equal(value.input.outputTarget.persona, 'disabled');
  assert.equal(value.input.outputTarget.buttonMappingEnabled, false);
  assert.equal(value.input.outputTarget.gyroEnabled, false);
  assert.equal(value.input.gyroMotion.enabled, false);
  assert.equal(value.input.applyStatus, 'safe-stop');
  for (const name of ['appliedRevision','appliedConfigHash','pendingConfigHash','hostAcknowledgedRevision','hostAcknowledgedConfigHash']) assert.equal(value.input[name], null);
  assert.equal(value.performanceSchedule.enabled, false);
  assert.equal(value.performanceSchedule.suspended, true);
  assert.equal(value.startupDesired.virtualGamepadPersona, 'disabled');
  assert.equal(value.startupDesired.fanControl, false);
  assert.equal(value.fan.featureEnabled, false);
  assert.equal(value.tdp.autoApply.boot, false);
  assert.equal(value.tdp.autoApply.wake, false);
};
const old = () => ({ schemaVersion: 1, ui: { theme: 'user-theme', custom: { keep: true } }, input: { revision: 17 }, extensions: { manualModule: { version: 'user' } }, future: { keep: true } });
await check('controller lighting repository carries the original power publication over IPC', async () => {
  const initial = detached(defaults);
  Object.assign(initial.gamepad.feedback.lighting, { ownership: 'ymcc', enabled: true, off: false, mode: 'breathing', brightness: 65, speed: 55 });
  const power = { powerScope: [7, 3, 19], powerPublicationRevision: 11 };
  let current = true;
  let retireDuringMetadata = false;
  const fixture = createSettingsFixture(code, initial, undefined, { afterExists: () => {
    if (retireDuringMetadata) current = false;
  }, controllerLightingWrite: args => {
    if (args.scope === 'speed') return { ok: false, reason: 'settings-power-superseded', content: '' };
    current = false; // The commit succeeded before the originating publication retired.
    return { ok: true, content: args.content };
  } });
  await fixture.repo.loadSettings();
  const baseline = { value: 65, mode: 'breathing' };
  assert.equal(await fixture.repo.saveControllerLightingTuning('brightness', 76, baseline, () => false, power), undefined);
  assert.equal(fixture.state.calls.filter(message => message.cmd === 'settings.controllerLighting.write').length, 0);
  retireDuringMetadata = true;
  const beforeRetired = fixture.state.calls.length;
  assert.equal(await fixture.repo.saveControllerLightingTuning('brightness', 76, baseline, () => current, power), undefined);
  assert.deepEqual(fixture.state.calls.slice(beforeRetired).map(call=>call.cmd), ['fs.exists']);
  retireDuringMetadata = false;
  current = true;
  const result = await fixture.repo.saveControllerLightingTuning('brightness', 76, baseline, () => current, power);
  assert.equal(result.confirmed, true);
  assert.equal(result.lighting.brightness, 76);
  await assert.rejects(fixture.repo.saveControllerLightingTuning('speed', 81, { value: 55, mode: 'breathing' }, () => true, power), /电源状态已变化/);
  const reads = fixture.state.calls.filter(message => message.cmd === 'fs.readTextFile');
  assert.equal(reads.length, 2);
  for (const {args} of reads) {
    assert.deepEqual(Array.from(args.powerScope), power.powerScope);
    assert.equal(args.powerPublicationRevision, 11);
  }
  const writes = fixture.state.calls.filter(message => message.cmd === 'settings.controllerLighting.write');
  assert.deepEqual(writes.map(({ args }) => [args.scope, Array.from(args.powerScope), args.powerPublicationRevision]), [
    ['brightness', [7, 3, 19], 11], ['speed', [7, 3, 19], 11],
  ]);
});
await check('key feedback queue keeps the original publication and preserves a committed reply', async () => {
  const policy = { sound: true, volume: 100, soundIntensity: 1, vibration: false, intensity: 1 };
  let publication = 11;
  const permit = { wire: { powerScope: [7, 3, 19], powerPublicationRevision: 11 }, current: () => publication === 11 };
  const fixture = createSettingsFixture(code, detached(defaults), undefined, { keyFeedbackWrite: args => {
    assert.equal(args.powerPublicationRevision, 11);
    assert.deepEqual(Array.from(args.powerScope), [7, 3, 19]);
    publication = 12;
    return { status: 'changed', policy: { ...policy, soundIntensity: 2 } };
  } });
  const committed = fixture.repo.saveKeyFeedbackLevel('sound', policy, 2, permit);
  const queued = fixture.repo.saveKeyFeedbackLevel('vibration', policy, 2, permit);
  const rejected = assert.rejects(queued, /电源状态已变化/);
  assert.equal((await committed).policy.soundIntensity, 2);
  await rejected;
  assert.equal(fixture.state.calls.filter(message => message.cmd === 'settings.keyFeedback.write').length, 1);
});
await check('key feedback wake read does not adopt an older settings sample', async () => {
  const initial = detached(defaults);
  initial.ui.keyFeedback = { sound: true, volume: 100, soundIntensity: 1, vibration: false, intensity: 1 };
  for (const retire of [false, true]) {
    const sampled = Promise.withResolvers(), release = Promise.withResolvers();
    let reads = 0, current = true;
    const fixture = createSettingsFixture(code, initial, undefined, { afterReadSample: async () => {
      if (++reads === 1) { sampled.resolve(); await release.promise; }
    } });
    const old = fixture.repo.readKeyFeedbackConfig();
    await sampled.promise;
    const newer = detached(initial);
    newer.ui.keyFeedback.intensity = 2;
    fixture.state.files.set(fixture.state.file.toLowerCase(), JSON.stringify(newer));
    const wire = {powerScope:[7,3,19],powerPublicationRevision:11};
    const wake = fixture.repo.readKeyFeedbackConfig({current:()=>current,wire});
    if (retire) current = false;
    release.resolve();
    assert.equal((await old).policy.intensity, 1);
    const config = await wake;
    assert.equal(config?.policy.intensity, retire ? undefined : 2);
    assert.equal(reads, 1);
    const scopedReads = fixture.state.calls.filter(call=>call.cmd==='fs.readTextFile');
    assert.equal(scopedReads.length,retire?0:1);
    if (!retire) {
      assert.deepEqual(Array.from(scopedReads[0].args.powerScope),wire.powerScope);
      assert.equal(scopedReads[0].args.powerPublicationRevision,11);
    }
    assert.equal(fixture.state.writes.length, 0);
  }
});
await check('monitor placement readback carries the original publication and stops after retired metadata', async () => {
  const power = {powerScope:[7,3,19],powerPublicationRevision:11};
  for (const retireDuringExists of [false,true]) {
    let current = true;
    const fixture = createSettingsFixture(code, detached(defaults), undefined, {
      afterExists: () => { if (retireDuringExists) current = false; },
    });
    const read = fixture.repo.readPersistedMonitorOutput({...power,check:()=>{
      if (!current) throw Error('monitor read retired');
    }});
    if (retireDuringExists) await assert.rejects(read,/monitor read retired/);
    else await read;
    const reads = fixture.state.calls.filter(({cmd})=>cmd==='fs.readTextFile');
    assert.equal(reads.length,retireDuringExists?0:1);
    if (!retireDuringExists) {
      assert.deepEqual(Array.from(reads[0].args.powerScope),power.powerScope);
      assert.equal(reads[0].args.powerPublicationRevision,power.powerPublicationRevision);
    }
    assert.equal(fixture.state.writes.length,0);
  }
});
await check('scoped settings updates bind the preimage read to the write publication', async () => {
  const power = {powerScope:[7,3,19],powerPublicationRevision:11};
  const currentFixture = createSettingsFixture(code, detached(defaults));
  const check = () => {};
  await currentFixture.repo.saveSettingsSection('tray',{resident:true},undefined,{},check,power);
  await currentFixture.repo.updateSettings(value=>{value.tray.resident=false;},{},{...power,check,confirm:async()=>{}});
  const reads = currentFixture.state.calls.filter(({cmd})=>cmd==='fs.readTextFile');
  assert.equal(reads.length,2);
  for(const {args} of reads){
    assert.deepEqual(Array.from(args.powerScope),power.powerScope);
    assert.equal(args.powerPublicationRevision,power.powerPublicationRevision);
  }
  assert.equal(currentFixture.state.writes.length,2);
  let current = true;
  const retired = createSettingsFixture(code, detached(defaults), undefined,{afterExists:()=>{current=false;}});
  await assert.rejects(retired.repo.saveSettingsSection('tray',{resident:true},undefined,{},()=>{
    if(!current)throw Error('retired preimage');
  },power),/retired preimage/);
  assert.equal(retired.state.calls.filter(({cmd})=>cmd==='fs.readTextFile').length,0);
  assert.equal(retired.state.writes.length,0);
});
await check('global mouse defaults to automatic YMCC while retaining saved choices', async () => {
  const mouse = ({gamepad: {mouseMode, mouseBackend}}) => ({mouseMode, mouseBackend});
  const automatic = {mouseMode: 'auto', mouseBackend: 'ymcc'};
  assert.deepEqual(mouse(defaults), automatic);
  assert.deepEqual(mouse(await createFixture(code, null).repo.loadSettings()), automatic);
  for (const [saved, expected] of [
    [{}, automatic],
    [{mouseMode: 'off', mouseBackend: 'joyxoff'}, {mouseMode: 'off', mouseBackend: 'joyxoff'}],
    [{mouseMode: 'on'}, {mouseMode: 'on', mouseBackend: 'ymcc'}],
    [{mouseBackend: 'joyxoff'}, {mouseMode: 'auto', mouseBackend: 'joyxoff'}],
    [{mouseMode: null}, {mouseMode: 'off', mouseBackend: 'ymcc'}],
    [{mouseBackend: null}, {mouseMode: 'auto', mouseBackend: 'joyxoff'}],
    [{mouseBackend: 'unknown-provider'}, {mouseMode: 'auto', mouseBackend: 'joyxoff'}],
    [{mouseMode: 'invalid', mouseBackend: ''}, {mouseMode: 'off', mouseBackend: 'joyxoff'}],
    [{mouseMode: 'off', mouseBackend: 'steam'}, {mouseMode: 'off', mouseBackend: 'steam'}],
    [{mouseMode: 'on', mouseBackend: 'gamebar'}, {mouseMode: 'on', mouseBackend: 'gamebar'}],
    [{mouseMode: 'off', mouseBackend: false}, {mouseMode: 'off', mouseBackend: 'joyxoff'}],
  ]) {
    const initial = detached(defaults);
    delete initial.gamepad.mouseMode;
    delete initial.gamepad.mouseBackend;
    Object.assign(initial.gamepad, saved);
    const fixture = createFixture(code, initial);
    assert.deepEqual(mouse(await fixture.repo.loadSettings()), expected);
    assert.deepEqual(mouse(fixture.document()), expected);
    await fixture.repo.saveSettingsSection('gamepad', {fpsShortcut: false});
    assert.deepEqual(mouse(fixture.document()), expected);
    const savedBytes = fixture.text(), writes = fixture.state.writes.length;
    fixture.repo.clearSettingsCache();
    assert.deepEqual(mouse(await fixture.repo.loadSettings()), expected);
    assert.equal(fixture.state.writes.length, writes);
    assert.equal(fixture.text(), savedBytes);
  }
});
await check('repairing global mouse shape retains the already applied scene preset', async () => {
  for (const [mode, saved, repaired] of [
    ['global', {mouseMode:'auto', mouseBackend:false}, {mouseMode:'auto', mouseBackend:'joyxoff'}],
    ['xbox', {mouseMode:null, mouseBackend:'ymcc'}, {mouseMode:'off', mouseBackend:'ymcc'}],
    ['steam', {mouseMode:'unknown', mouseBackend:''}, {mouseMode:'off', mouseBackend:'joyxoff'}],
    ['xbox-steam', {mouseMode:'on', mouseBackend:'unknown-provider'}, {mouseMode:'on', mouseBackend:'joyxoff'}],
  ]) {
    const initial = detached(defaults);
    Object.assign(initial.gamepad, saved);
    const selection = { schema:1, revision:9, current:mode, boot:mode, bootEnabled:true,
      activeSnapshot:{input:{mouse:'ymcc', desktopMousePreset:2}},
      scenes:{[mode]:{overrides:{input:{mouse:'ymcc', desktopMousePreset:2}}, rememberedOverrides:{input:{mouse:'off'}}}} };
    initial.extensions.bootModes = selection;
    initial.extensions.bootModesAppliedBoot = 'fixture-same-windows-boot';
    const f = createFixture(code, initial);
    await f.repo.loadSettings();
    assert.equal(f.state.writes.length, 1, mode);
    const durable = f.document();
    assert.deepEqual({mouseMode:durable.gamepad.mouseMode, mouseBackend:durable.gamepad.mouseBackend}, repaired, mode);
    assert.deepEqual(durable.extensions.bootModes, selection, mode);
    assert.equal(durable.extensions.bootModesAppliedBoot, initial.extensions.bootModesAppliedBoot, mode);
    f.repo.clearSettingsCache();
    await f.repo.loadSettings();
    assert.equal(f.state.writes.length, 1, mode + ': no repeated repair');
  }
});
await check('common Steam overlay startup preserves missing ON and explicit OFF through legacy and current four-mode storage', async () => {
  const rows = [];
  assert.equal(defaults.startupDesired.steamOverlayOnBoot, true);
  for (const mode of ['global', 'xbox', 'steam', 'xbox-steam']) for (const completed of [false, true]) for (const preference of ['missing', 'off', 'on']) {
    const initial = detached(defaults); if (!completed) delete initial.configurationBaseline;
    if (preference === 'missing') delete initial.startupDesired.steamOverlayOnBoot;
    else initial.startupDesired.steamOverlayOnBoot = preference === 'on';
    initial.startupDesired.overlayFuture = { keep: 'ordinary-user-value' };
    initial.extensions.bootModes = { schema: 1, revision: 9, current: mode, boot: mode, bootEnabled: true,
      global: { background: { theme: 'mode-original' } }, scenes: {} };
    const expectedModes = detached(initial.extensions.bootModes), fixture = createFixture(code, initial), expected = preference !== 'off';
    const loaded = await fixture.repo.loadSettings();
    assert.equal(loaded.startupDesired.steamOverlayOnBoot, expected); assert.equal(fixture.document().startupDesired.steamOverlayOnBoot, expected);
    assert.deepEqual(detached(fixture.document().extensions.bootModes), expectedModes);
    await fixture.repo.saveSettingsSection('startupDesired', { steamOverlayOnBoot: false });
    fixture.repo.clearSettingsCache(); const restarted = await fixture.repo.loadSettings();
    assert.equal(restarted.startupDesired.steamOverlayOnBoot, false);
    assert.deepEqual(detached(restarted.startupDesired.overlayFuture), { keep: 'ordinary-user-value' });
    assert.deepEqual(detached(restarted.extensions.bootModes), expectedModes);
    rows.push({ mode, completed, preference, missingOrSavedValue: expected, savedOffSurvivesRestart: true, modeBankUnchanged: true, unrelatedValuePreserved: true });
  }
  if (process.env.YMCC_BASELINE_OVERLAY_ROWS) fs.writeFileSync(process.env.YMCC_BASELINE_OVERLAY_ROWS, JSON.stringify(rows, null, 2), { flag: 'wx' });
});
await check('scoped Steam overlay startup readback does not replay a retired write', async () => {
  const f=createFixture(code,detached(defaults));
  await f.repo.loadSettings();
  const baseline=f.state.writes.length;
  let revision=11, complete, capture;
  const sent=new Promise(resolve=>capture=resolve);
  f.state.beforeWrite=args=>new Promise(resolve=>{complete=resolve;capture(args);});
  const check=()=>{if(revision!==11)throw Error('STEAM_OVERLAY_BOOT_POWER_SUPERSEDED');};
  const pending=f.repo.saveSettingsSection('startupDesired',{steamOverlayOnBoot:false},undefined,undefined,check,{powerScope:[2,1,3],powerPublicationRevision:11});
  const args=await sent;
  assert.deepEqual(Array.from(args.powerScope),[2,1,3]);
  assert.equal(args.powerPublicationRevision,11);
  revision++;complete();
  await pending.catch(()=>{});
  await assert.rejects(f.repo.readPersistedSteamOverlayBoot(check, {powerScope:[7,3,19],powerPublicationRevision:11}),/SUPERSEDED/);
  assert.equal(await f.repo.readPersistedSteamOverlayBoot(()=>assert.equal(revision,12), {powerScope:[7,3,19],powerPublicationRevision:12}),false);
  assert.equal(f.state.writes.length,baseline+1);
  assert.equal(f.document().startupDesired.fanControl,defaults.startupDesired.fanControl);
});
await check('an existing boot template cannot overwrite a concurrent ordinary mouse preference', async () => {
  // The memory terminal does not implement the native three-way delta.
  for (const competing of ['mouseMode', 'mouseBackend', ...(nativeScope ? ['unrelated'] : [])]) {
    const initial = detached(defaults);
    Object.assign(initial.gamepad, { mouseMode: 'off', mouseBackend: 'joyxoff' });
    initial.extensions.bootModes = { schema: 1, revision: 9, current: 'xbox', boot: 'xbox', bootEnabled: true,
      global: { input: { mouse: 'off', mousePolicy: 'off', mouseBackend: 'joyxoff' } }, scenes: {} };
    const f = createFixture(code, initial);
    await f.repo.loadSettings();
    const writes = f.state.writes.length;
    let peerText, peerBackup;
    f.state.beforeWrite = () => {
      f.state.beforeWrite = null;
      const peer = f.document();
      if (competing === 'mouseMode') peer.gamepad.mouseMode = 'auto';
      else if (competing === 'mouseBackend') peer.gamepad.mouseBackend = 'ymcc';
      else peer.music.volume = 0.83;
      f.seed(f.state.file, peer);
      peerText = f.text(); peerBackup = f.text(f.state.file + '.bak');
    };
    const save = f.repo.updateSettings(settings => {
      Object.assign(settings.gamepad, { mouseMode: 'on', mouseBackend: 'ymcc' });
      settings.extensions.bootModes.revision++;
      settings.extensions.bootModes.global.input = { mouse: 'ymcc', mousePolicy: 'on', mouseBackend: 'ymcc' };
    });
    if (competing === 'unrelated') {
      await save;
      assert.equal(f.state.writes.length, writes + 1);
      assert.equal(f.document().music.volume, 0.83);
      assert.equal(f.document().gamepad.mouseMode, 'on');
      assert.equal(f.document().extensions.bootModes.revision, 10);
    } else {
      await assert.rejects(save, /配置/);
      assert.equal(f.state.writes.length, writes);
      assert.equal(f.text(), peerText);
      assert.equal(f.text(f.state.file + '.bak'), peerBackup);
      assert.equal((await f.repo.loadSettings({ requireReady: true })).gamepad[competing], competing === 'mouseMode' ? 'auto' : 'ymcc');
    }
  }
});
await check('frozen v1 defaults match the actual normalizer and all catalogued sections', () => {
  const f = createFixture(code);
  assert.deepEqual(detached(f.repo.normalizeSettings({})), defaults);
  for (const { name } of contract.sections) assert.equal(typeof defaults[name], 'object');
  assert.equal(f.state.calls.length, 0);
});
await check('a repeated TDP limit skips only a healthy unchanged settings commit', async () => {
  const f = createFixture(code, defaults);
  const { tdpMax } = (await f.repo.loadSettings()).tdp;
  const writes = f.state.writes.length, calls = f.state.calls.length;
  await f.repo.saveSettingsSection('tdp', { tdpMax });
  assert(f.state.calls.slice(calls).some(({ cmd }) => cmd === 'settings.read'));
  assert.equal(f.state.writes.length, writes);

  const changed = f.document();
  changed.tdp.tdpMax = tdpMax + 1;
  f.seed(f.state.file, changed);
  await f.repo.saveSettingsSection('tdp', { tdpMax });
  assert.equal(f.state.writes.length, writes + 1);
  assert.equal(f.document().tdp.tdpMax, tdpMax);

  await f.repo.saveSettingsSection('tdp', { tdpMax, fpsLimit: changed.tdp.fpsLimit });
  assert.equal(f.state.writes.length, writes + 2, 'the fast path is limited to a single TDP field');
});
await check('legacy 035 imports missing sections and commits receipt with an atomic delta', async () => {
  const original = old(), f = createFixture(code, original);
  f.seed(f.state.directory + '\\music_player.json', { volume: 0.42, folder: 'user-music' });
  f.seed(f.state.directory + '\\ui-settings.json', { theme: 'stale-mirror' });
  const loaded = await f.repo.loadSettings();
  assert.equal(loaded.music.volume, 0.42); assert.equal(loaded.ui.theme, 'user-theme');
  assert.equal(loaded.input.revision, 17); assert.equal(loaded.extensions.manualModule.version, 'user');
  assert.equal(loaded.future.keep, true); assert.equal(f.state.writes.length, 1);
  assert.equal(f.state.writes[0].initialize, false); assert.deepEqual(detached(f.state.writes[0].baseline), original);
  assert.equal(loaded.configurationBaseline.revision, contract.revision);
});
await check('scoped input CAS binds its disk preimage to the original Ready publication', async () => {
  const wire = {powerScope:[7,3,19],powerPublicationRevision:11};
  for (const retire of [false,true]) {
    let current = true;
    const initial = detached(defaults);
    initial.input.revision = 17;
    const f = createSettingsFixture(code, initial, undefined, {afterExists:()=>{ if (retire) current=false; }});
    const saving = f.repo.compareAndSwapInputSettings(17,{outputTarget:{persona:'steamdeck'}},undefined,
      {powerPublication:{wire,current:()=>current}});
    if (retire) await assert.rejects(saving,/电源许可已失效/);
    else assert.equal((await saving).ok,true);
    const reads=f.state.calls.filter(({cmd})=>cmd==='fs.readTextFile');
    assert.equal(reads.length,retire?0:1);
    assert.equal(f.state.writes.length,retire?0:1);
    if (!retire) {
      assert.deepEqual(Array.from(reads[0].args.powerScope),wire.powerScope);
      assert.equal(reads[0].args.powerPublicationRevision,11);
    }
  }
});
await check('scoped input CAS retires old success and conflict replies before publication', async () => {
  const wire = {powerScope:[7,3,19],powerPublicationRevision:11};
  for (const conflict of [false,true]) {
    let current = true, notifications = 0;
    const initial = detached(defaults);
    initial.input.revision = 17;
    const f = createSettingsFixture(code, initial);
    const stop = f.repo.onInputSettingsChanged(()=>{ notifications++; });
    try {
      f.state.beforeWrite = () => {
        if (conflict) {
          const newer = f.document();
          newer.input.revision = 19;
          f.state.files.set(f.state.file.toLowerCase(),JSON.stringify(newer));
        }
        current = false;
      };
      const result = await f.repo.compareAndSwapInputSettings(17,{outputTarget:{persona:'steamdeck'}},undefined,
        {powerPublication:{wire,current:()=>current}});
      assert.equal(result.reason,'cancelled');
      assert.equal(result.currentRevision,17);
      assert.equal(notifications,0);
      assert.equal(f.document().input.revision,conflict?19:18);
    } finally { stop(); }
  }
});
await check('first input CAS completes legacy migration before publishing a completion receipt', async () => {
  const overlayRows=[];
  for(const mode of ['global','xbox','steam','xbox-steam'])for(const kind of ['ordinary','runtime','unguarded-boot','boot','rollback','stale','cancelled','native-overlay-race','native-boot-race','write-failed','legacy-before-cas']){
    const initial=detached(defaults);initial.input.revision=17;
    initial.input.gameOverride={sessionId:'current-game',gamePath:'C:/games/preserve.exe',outputTarget:{persona:'steamdeck',buttonMappingEnabled:true,gyroEnabled:false},sentinel:{preserve:true}};
    initial.gameProfiles={'C:/games/preserve.exe':{input:{persona:'steamdeck'},future:{preserve:true}}};
    initial.extensions.bootModes={schema:1,revision:3,current:mode,boot:mode,bootEnabled:true,global:{},scenes:{}};
    const fixture=createFixture(code,initial),loaded=await fixture.repo.loadSettings(),disk=detached(fixture.document()),count=fixture.state.writes.length;
    assert.equal(loaded.input.gameOverride,null,'legacy input overlay must not own the normalized input');
    assert.equal(disk.input.gameOverride,null,'legacy input owner must be retired on load');
    if(kind==='legacy-before-cas'){
      const newer=fixture.document();newer.input.gameOverride=detached(initial.input.gameOverride);fixture.seed(fixture.state.file,newer);
    }
    const guard=current=>current.input.revision===loaded.input.revision&&JSON.stringify(current.extensions.bootModes)===JSON.stringify(loaded.extensions.bootModes);
    if(kind==='native-overlay-race'||kind==='native-boot-race')fixture.state.beforeWrite=()=>{
      fixture.state.beforeWrite=null;const newer=fixture.document();
      if(kind==='native-overlay-race')newer.input.gameOverride={...newer.input.gameOverride,sessionId:'new-game',sentinel:{newOwner:true}};
      else newer.extensions.bootModes.boot=mode==='global'?'steam':'global';
      fixture.seed(fixture.state.file,newer);
    };
    if(kind==='write-failed')fixture.state.writeFailure=true;
    const origin=['ordinary','runtime'].includes(kind)?kind:'boot-mode';
    const decision=await fixture.repo.compareAndSwapInputSettings(kind==='stale'?16:17,{outputTarget:{persona:'dualsense-edge',buttonMappingEnabled:true,gyroEnabled:false},gyroMotion:{enabled:false}},kind==='unguarded-boot'?undefined:kind==='cancelled'?()=>false:guard,{origin});
    if(['ordinary','runtime','unguarded-boot','boot','rollback','legacy-before-cas'].includes(kind)){
      assert.equal(decision.ok,true,`${mode}/${kind}: legacy input overlay must not block edits`);
      assert.equal(fixture.state.writes.length,count+1);
      assert.equal(fixture.document().input.outputTarget.persona,'dualsense-edge');
      assert.equal(fixture.document().input.gameOverride,null);
      assert.deepEqual(detached(fixture.document().gameProfiles),disk.gameProfiles);
      assert.deepEqual(detached(fixture.document().extensions.bootModes),disk.extensions.bootModes);
      assert.equal(fixture.document().input.applyStatus,'saved-pending');assert.equal(fixture.document().input.hostAcknowledgedRevision,null);
      if(kind==='rollback'){
        const rollback=await fixture.repo.compareAndSwapInputSettings(decision.revision,{outputTarget:loaded.input.outputTarget,gyroMotion:loaded.input.gyroMotion},current=>current.input.revision===decision.revision,{origin:'boot-mode'});
        assert.equal(rollback.ok,true,'boot rollback must not restore a retired overlay');
        assert.deepEqual(detached(fixture.document().input.outputTarget),detached(loaded.input.outputTarget));
        assert.equal(fixture.document().input.gameOverride,null);
      }
    }else{
      assert.equal(decision.ok,false,`${mode}/${kind}: stale or failed request must not commit`);assert.equal(decision.reason,kind==='cancelled'?'cancelled':kind==='write-failed'?'write-failed':'revision-conflict');
      assert.equal(fixture.state.writes.length,count,'rejected input request must not commit');
      if(kind==='native-overlay-race')assert.equal(fixture.document().input.gameOverride.sessionId,'new-game');
      else if(kind==='native-boot-race')assert.notEqual(fixture.document().extensions.bootModes.boot,mode);
      else assert.deepEqual(detached(fixture.document()),disk);
    }
    overlayRows.push({mode,kind,ok:decision.ok,reason:decision.reason??null,legacyOverlayRetired:fixture.document().input.gameOverride===null});
  }
  if(process.env.YMCC_OVERLAY_CAS_ROWS)fs.writeFileSync(process.env.YMCC_OVERLAY_CAS_ROWS,JSON.stringify(overlayRows,null,2)+'\n',{flag:'wx'});

  const f = createFixture(code, old());
  f.seed(f.state.directory + '\\music_player.json', { folder: 'legacy-user-folder', volume: 0.42 });
  const decision = await f.repo.compareAndSwapInputSettings(17, { diagnostics: { inputLoggingEnabled: true } });
  assert.equal(decision.ok, true); assert.equal(f.document().input.revision, 18);
  assert.equal(f.document().music.folder, 'legacy-user-folder'); assert.equal(f.document().configurationBaseline.legacyImported, true);
  assert.equal(f.state.writes.length, 2);
});
await check('036 and 037 repeated startups never import old mirrors again or rewrite healthy JSON', async () => {
  const f = createFixture(code, old()); await f.repo.loadSettings();
  f.seed(f.state.directory + '\\music_player.json', { folder: 'obsolete-mirror', volume: 0.99 });
  const after = f.text(), calls = f.state.calls.length;
  for (let cycle = 0; cycle < 5; cycle++) { f.repo.clearSettingsCache(); await f.repo.loadSettings(); }
  assert.equal(f.text(), after); assert.equal(f.state.writes.length, 1);
  assert(!f.state.calls.slice(calls).some(c => c.cmd === 'fs.readTextFile'));
});
await check('missing section after baseline uses current defaults without resurrecting deleted preferences', async () => {
  const current = detached(defaults); delete current.music;
  const f = createFixture(code, current);
  f.seed(f.state.directory + '\\music_player.json', { folder: 'obsolete-music', volume: 0.99 });
  const loaded = await f.repo.loadSettings();
  assert.equal(loaded.music.folder, defaults.music.folder); assert.equal(loaded.music.volume, defaults.music.volume);
  assert(!f.state.calls.some(c => c.cmd === 'fs.readTextFile')); assert.equal(f.state.writes.length, 1);
});
await check('RTSS and nested malformed known shapes are repaired once and persist across restarts', async () => {
  const current = detached(defaults); current.rtss = null; current.ui = [];
  current.input.outputTarget = false; current.input.diagnostics = 'old'; current.cpu.profiles = 5;
  current.future = { untouched: ['user'] };
  const f = createFixture(code, current); await f.repo.loadSettings();
  assert.equal(typeof f.document().rtss, 'object'); assert(!Array.isArray(f.document().ui));
  assert.equal(f.document().future.untouched[0], 'user');
  f.repo.clearSettingsCache(); await f.repo.loadSettings(); assert.equal(f.state.writes.length, 1);
});
await check('reordered object keys cause no startup write or module CAS revision change', async () => {
  const current = Object.fromEntries(Object.entries(defaults).reverse());
  current.input = Object.fromEntries(Object.entries(current.input).reverse());
  const f = createFixture(code, current); await f.repo.loadSettings();
  assert.equal(f.state.writes.length, 0); assert.equal(f.document().input.revision, current.input.revision);
});
await check('unknown fields including baseline extensions and native receipts survive saves', async () => {
  const current = detached(defaults); current.configurationBaseline.note = { keep: true };
  current.domainLogs = { virtual: true }; current.steamDeckMouse = { revision: 27 };
  const f = createFixture(code, current); await f.repo.saveSettingsSection('music', { volume: 0.33 });
  assert.equal(f.document().configurationBaseline.note.keep, true); assert.equal(f.document().domainLogs.virtual, true);
  assert.equal(f.document().steamDeckMouse.revision, 27); assert.equal(f.document().input.revision, current.input.revision);
});
await check('global CCD preference survives unrelated writes and explicit reset without changing legacy CPU preferences', async () => {
  const current = detached(defaults);
  current.cpu.autostart.ccd = { enabled: true, mode: 1 };
  current.cpu.lock.ac = 80;
  const f = createFixture(code, current);
  const original = await f.repo.loadSettings({ requireReady: true });
  assert.equal(original.cpu.ccdMode, undefined, 'legacy autostart must not silently become active intent');
  await f.repo.updateSettings(settings => { settings.cpu.ccdMode = 2; });
  const bank = coreMode => ({ mode: 'manual', tdp: 24, tdpCeiling: 30,
    auto: { bias: 50, saving: 'none', coreSplit: 15, coreLow: 'littleOnly', coreHigh: 'bigFirst' },
    manual: { frequencyMHz: 3000, unlimited: false, aggressiveness: 60, turbo: true, coreMode } });
  const controls = { version: 1, ac: bank('bigOnly'), dc: bank('littleOnly') };
  await f.repo.updateSettings(settings => {
    settings.performanceSchedule.controls = detached(controls);
    settings.performanceSchedule.hyperThreadPolicy = 'off';
    settings.performanceSchedule.templateDefaults = false;
  });
  assert.equal(f.document().cpu.ccdMode, 2, 'saving the performance schedule must not overwrite CCD');
  await f.repo.saveSettingsSection('music', { volume: 0.33 });
  for (const mode of [2, 0]) {
    if (mode === 0) await f.repo.updateSettings(settings => { settings.cpu.ccdMode = 0; });
    f.repo.clearSettingsCache();
    const reopened = await f.repo.loadSettings({ requireReady: true });
    assert.equal(f.document().cpu.ccdMode, mode);
    assert.equal(reopened.cpu.ccdMode, mode);
    assert.equal(f.document().performanceSchedule.hyperThreadPolicy, 'off');
    assert.equal(reopened.performanceSchedule.hyperThreadPolicy, 'off');
    assert.deepEqual(detached(f.document().performanceSchedule.controls), controls);
    assert.deepEqual(detached(reopened.performanceSchedule.controls), controls);
    assert.deepEqual(detached(reopened.cpu.autostart), detached(original.cpu.autostart));
    assert.deepEqual(detached(reopened.cpu.lock), detached(original.cpu.lock));
    assert.equal(reopened.music.volume, 0.33);
  }
  assert.equal(f.state.writes.length, 4, 'reopening a healthy document must not rewrite it');
});
await check('future or malformed baseline cannot read, CAS, rewrite or fall back to stale mirrors', async () => {
  for (const stamp of [null, [], 'future', { id: 'other', revision: 1, legacyImported: true },
    { id: contract.id, revision: 2, legacyImported: true }, { id: contract.id, revision: '1', legacyImported: true },
    { id: contract.id, revision: 1, legacyImported: false }]) {
    const current = detached(defaults); current.configurationBaseline = stamp;
    current.input.outputTarget.persona = 'xbox'; current.input.outputTarget.buttonMappingEnabled = true;
    current.input.outputTarget.gyroEnabled = true; current.input.gyroMotion.enabled = true;
    current.input.applyStatus = 'active'; current.input.appliedRevision = 0;
    current.performanceSchedule.enabled = true; current.startupDesired.fanControl = true;
    const f = createFixture(code, current), before = f.text();
    inactive(await f.repo.loadSettings());
    const recovery = f.repo.getSettingsRecoveryState();
    assert.equal(recovery.status, 'runtime-fallback'); assert.equal(recovery.reason, 'unsupported');
    assert.equal(recovery.persisted, false); assert.match(recovery.message, /配置基准/);
    const decision = await f.repo.compareAndSwapInputSettings(0, {});
    assert.equal(decision.ok, false); assert.equal(decision.reason, 'write-failed');
    await assert.rejects(f.repo.saveSettingsSection('music', { volume: 0.31 }), /配置基准/);
    assert.equal(f.text(), before); assert.equal(f.state.writes.length, 0); assert.equal(f.state.renames.length, 0);
    assert(!f.state.calls.some(c => c.cmd === 'fs.readTextFile' && f.key(c.args.path) !== f.key(f.state.file)));
  }
});
await check('failed first migration preserves originals and retries without a false completion marker', async () => {
  const legacy = old();
  legacy.cpu = { ccdMode: 2 };
  legacy.performanceSchedule = { configured: true, enabled: false, suspended: false,
    profiles: { ac: { balanced: { coreMode: 'only-big' } }, dc: { balanced: { coreMode: 'only-small' } } } };
  const f = createFixture(code, legacy), before = f.text();
  f.state.writeFailure = true;
  const fallback = await f.repo.loadSettings(); inactive(fallback);
  assert.equal(fallback.cpu.ccdMode, undefined, 'uncommitted migration must not expose a CCD startup selection');
  assert.equal(fallback.performanceSchedule.configured, true);
  assert.deepEqual(detached(fallback.performanceSchedule.profiles), legacy.performanceSchedule.profiles);
  const recovery = f.repo.getSettingsRecoveryState();
  assert.equal(recovery.status, 'runtime-fallback'); assert.equal(recovery.reason, 'write-failed');
  assert.equal(recovery.persisted, false); assert.match(recovery.message, /interrupted/);
  assert.equal(f.text(), before); assert.equal(f.state.writes.length, 0);
  assert.equal(Object.hasOwn(f.document(), 'configurationBaseline'), false);
  f.state.writeFailure = false; const loaded = await f.repo.loadSettings();
  assert.equal(loaded.cpu.ccdMode, 2);
  assert.equal(f.document().cpu.ccdMode, 2, 'temporary fallback must not erase the saved CCD preference');
  assert.equal(loaded.performanceSchedule.suspended, false, 'temporary fallback must not persist a pause over the saved schedule');
  assert.equal(loaded.configurationBaseline.legacyImported, true); assert.equal(f.state.writes.length, 1);
  assert.equal(f.repo.getSettingsRecoveryState().status, 'ready');
});
await check('automatic migration and recovery reject a replaced file preimage', async () => {
  const ready = detached(defaults); ready.music = { ...ready.music, volume: 0.83 };
  for (const kind of ['legacy-main', 'repaired-main', 'updated-backup', 'created-main']) {
    const backup = ['repaired-main','updated-backup'].includes(kind) ? old() : undefined;
    const initial = kind === 'legacy-main' ? old() : backup ? '{broken-main' : undefined;
    const f = createFixture(code, initial, backup);
    let newer;
    f.state.beforeWrite = () => {
      f.state.beforeWrite = null;
      f.seed(kind === 'updated-backup' ? f.state.file + '.bak' : f.state.file, ready);
      newer = [...f.state.files];
    };
    await f.repo.loadSettings();
    assert(newer, kind + ': migration did not reach final writer');
    assert.deepEqual([...f.state.files], newer, kind + ': stale migration modified or rotated the newer files');
    assert.equal(f.state.writes.length, 0, kind + ': stale migration reported a commit');
    assert.equal(f.repo.getSettingsRecoveryState().status, 'runtime-fallback');
    assert.equal(f.repo.getSettingsRecoveryState().persisted, false);
    assert.equal((await f.repo.loadSettings({ requireReady: true })).music.volume, ready.music.volume);
    assert.equal(f.document().music.volume, ready.music.volume);
  }
});
await check('transient read failure has no defaults overwrite and can self-recover on the next explicit read', async () => {
  const f = createFixture(code, defaults), before = f.text(); f.state.readFailure = true;
  inactive(await f.repo.loadSettings());
  const recovery = f.repo.getSettingsRecoveryState();
  assert.equal(recovery.status, 'runtime-fallback'); assert.equal(recovery.reason, 'read-failed');
  assert.equal(recovery.persisted, false); assert.match(recovery.message, /read error/);
  assert.equal(f.text(), before);
  const decision = await f.repo.compareAndSwapInputSettings(0, {});
  assert.equal(decision.ok, false); assert.equal(decision.reason, 'write-failed');
  await assert.rejects(f.repo.saveSettingsSection('music', { volume: 0.31 }), /read error/);
  f.state.readFailure = false; await f.repo.loadSettings(); assert.equal(f.state.writes.length, 0);
  assert.equal(f.repo.getSettingsRecoveryState().status, 'ready');
  const healthy = await f.repo.readPerformanceScheduleSettings(true);
  assert.ok(healthy.startupSettings);
  f.state.readFailure = true;
  const view = await f.repo.readPerformanceScheduleSettings();
  assert.equal(f.repo.getSettingsRecoveryState().source, 'cache');
  assert.deepEqual(view.performanceSchedule, healthy.performanceSchedule);
  await assert.rejects(f.repo.readPerformanceScheduleSettings(true), /read error/);
  await assert.rejects(f.repo.readPerformanceScheduleSettings(false, {requireReady:true}), /read error/);
  f.state.readFailure = false;
  assert.deepEqual(await f.repo.readPerformanceScheduleSettings(true), healthy);
  assert.equal(f.state.writes.length, 0);
});
await check('compatible baseline backup restores and closes legacy import without touching standalone game settings', async () => {
  const f = createFixture(code, '{broken-main', defaults);
  const game = '{"version":7,"user-game":{"preserve":true}}';f.seed(f.state.directory + '\\game-custom.json', game);
  f.seed(f.state.directory + '\\music_player.json', { volume: 0.99 });
  await f.repo.loadSettings(); assert.equal(f.document().music.volume, defaults.music.volume);
  assert.equal(f.text(f.state.directory + '\\game-custom.json'), game); assert.equal(f.state.renames.length, 0);
  assert.equal(f.repo.getSettingsRecoveryState().status, 'ready');
  assert.equal(f.repo.getSettingsRecoveryState().source, 'backup');
  assert.equal(f.text(f.state.file + '.bak'), JSON.stringify(defaults));
  assert([...f.state.files.values()].includes('{broken-main'));
  assert(!f.state.calls.some(c => c.cmd === 'fs.readTextFile' && f.key(c.args.path).endsWith('music_player.json')));
});
await check('first monitor toggle after backup recovery preserves global timing, both templates and independent modes', async () => {
  for (const mode of ['global', 'xbox', 'steam', 'xbox-steam']) {
    const backup = detached(defaults), enabled = mode === 'steam' || mode === 'xbox-steam';
    const preferences = {enabled: !enabled, output: 'ymcc', ymccVisibility: 'game-running', ymccTemplate: 'A',
      ymcc: {visibility: 'game-running', scale: 1.25}, ymccTemplates: {A: {scale: 1.25}, B: {scale: .75}}};
    const saved = {schema: 1, current: mode, boot: mode, bootEnabled: true, revision: 11,
      global: {monitor: {preferences}, audioOptimization: {enabled: !enabled}},
      scenes: {steam: {overrides: {monitor: {preferences: {ymccTemplate: 'B'}}, audioOptimization: {enabled}}}},
      presets: {global: {saved: {overrides: {monitor: {preferences: detached(preferences)}}}}}};
    backup.extensions.bootModes = saved;
    backup.cpu.ccdMode = 2;
    backup.cpu.undervolt = {schema:1, enabled:true, value:-4, vendor:'amd', unit:'co_step', identity:{vendor:'amd', family:'fixture'}};
    backup.performanceSchedule.hyperThreadPolicy = 'off';
    delete backup.rtss.monitorOutput;
    const f = createFixture(code, '{broken-main', backup);
    f.state.writeFailure = true;
    const fallback = await f.repo.loadSettings();
    inactive(fallback);
    await assert.rejects(f.repo.readPerformanceScheduleSettings(true), /atomic write interrupted/);
    await assert.rejects(f.repo.readSettingsSection('rtss', {requireReady: true}), /atomic write interrupted/);
    assert.equal(fallback.performanceSchedule.hyperThreadPolicy, 'default', mode + ': uncommitted backup exposed SMT override');
    assert.equal(fallback.cpu.undervolt, undefined, mode + ': uncommitted fallback exposed startup undervolt');
    assert.equal(fallback.cpu.ccdMode, undefined, mode + ': uncommitted backup must not expose a CCD startup selection');
    assert.equal(f.repo.getSettingsRecoveryState().persisted, false);
    assert.equal(f.text(f.state.file + '.bak'), JSON.stringify(backup));
    assert.equal(f.state.writes.length, 0);
    f.state.writeFailure = false;
    const recovered = await f.repo.loadSettings({requireReady: true});
    assert.deepEqual(detached(recovered.cpu.undervolt), backup.cpu.undervolt);
    assert.equal(recovered.cpu.ccdMode, 2);
    assert.equal(recovered.performanceSchedule.hyperThreadPolicy, 'off');
    assert.equal(f.repo.getSettingsRecoveryState().source, 'backup');
    assert.deepEqual(detached(recovered.extensions.bootModes), saved);
    assert.equal(f.text(f.state.file + '.bak'), JSON.stringify(backup));
    f.state.readFailure = true;
    await assert.rejects(f.repo.readPerformanceScheduleSettings(true), /read error/);
    assert.equal(f.repo.getSettingsRecoveryState().source, 'cache');
    f.state.readFailure = false;
    const checkpoint = await f.repo.readPerformanceScheduleSettings(true);
    assert.equal(checkpoint.bootMode, mode);
    assert.equal(checkpoint.performanceSchedule.hyperThreadPolicy, 'off');
    assert.equal(checkpoint.startupSettings.cpu.ccdMode, 2);
    const before = f.document();
    const view = await f.repo.readSettingsSection('rtss', {requireReady: true});
    assert.equal(view.monitorOutput?.ymccVisibility, 'game-running', 'first HUD read lost global timing');
    const wake = await f.repo.readPersistedMonitorOutput({powerScope:[1,0,0],powerPublicationRevision:1,check(){}});
    assert.equal(wake?.ymccVisibility, 'game-running', 'wake HUD read lost global timing');
    assert.deepEqual(f.document(), before, 'a read-only HUD view rewrote recovered settings');
    // The enabled-only shortcut owns the effective switch, not the rest of the saved HUD.
    await f.repo.updateSettingsWithReceipt(settings => {
      settings.rtss.monitorOutput = {...settings.rtss.monitorOutput, enabled};
    }, settings => settings.rtss.monitorOutput);
    assert.deepEqual(JSON.parse(f.text(f.state.file + '.bak')), before);
    f.repo.clearSettingsCache();
    const reopened = await f.repo.loadSettings({requireReady: true});
    const expected = detached(saved);
    expected.global.monitor.preferences.enabled = enabled;
    expected.revision++;
    assert.deepEqual(detached(reopened.extensions.bootModes), expected, mode + ': only the global switch may change');
    assert.equal(reopened.cpu.ccdMode, 2);
    assert.equal(reopened.performanceSchedule.hyperThreadPolicy, 'off');
    assert.equal(f.state.writes.length, 2, 'recovery and toggle must each commit once');
  }
});
await check('recovering malformed compatible backup commits repairs once using its original delta baseline', async () => {
  const backup=detached(defaults);backup.rtss=null;backup.cpu.profiles='old-shape';backup.future={preserve:true};
  const f=createFixture(code,'{broken-main',backup);await f.repo.loadSettings();
  assert.equal(f.state.writes[0].initialize,false);assert.deepEqual(detached(f.state.writes[0].baseline),backup);
  assert.equal(typeof f.document().rtss,'object');assert.equal(typeof f.document().cpu.profiles,'object');
  assert.equal(f.document().future.preserve,true);f.repo.clearSettingsCache();await f.repo.loadSettings();assert.equal(f.state.writes.length,1);
  assert.equal(f.text(f.state.file + '.bak'), JSON.stringify(backup));
  assert([...f.state.files.values()].includes('{broken-main')); assert.equal(f.state.renames.length, 0);
});
await check('future backup and two corrupt originals remain untouched for explicit recovery', async () => {
  const future = detached(defaults); future.configurationBaseline.revision++;
  for (const backup of [future, '{broken-backup']) {
    const f = createFixture(code, '{broken-main', backup), before = [...f.state.files];
    const loaded = await f.repo.loadSettings(); inactive(loaded);
    const recovery = f.repo.getSettingsRecoveryState();
    if (typeof backup !== 'string') {
      assert.equal(recovery.status, 'runtime-fallback'); assert.equal(recovery.reason, 'unsupported');
      assert.equal(recovery.persisted, false); assert.match(recovery.message, /配置基准/);
      assert.deepEqual([...f.state.files], before); assert.equal(f.state.writes.length, 0);
    } else {
      assert.equal(recovery.status, 'ready'); assert.equal(recovery.source, 'defaults'); assert.equal(recovery.persisted, true);
      assert.equal(f.state.writes.length, 1); assert.equal(f.state.writes[0].initialize, true);
      for (const [target, raw] of before) {
        assert([...f.state.files].some(([name, content]) => name.startsWith(target + '.before-auto-recovery-') && content === raw), 'native recovery must archive exact original: ' + target);
      }
      inactive(f.document());
    }
    assert.equal(f.state.renames.length, 0);
  }
});
await check('a delayed migration commit cannot publish into a newly selected configuration directory', async () => {
  const f = createFixture(code, old()); let release;
  f.state.beforeWrite = () => new Promise(resolve => { release = resolve; });
  const loading = f.repo.loadSettings();
  for (let i = 0; i < 200 && !release; i++) await new Promise(resolve => setTimeout(resolve, 1));
  assert.equal(typeof release, 'function'); f.repo.setSettingsDirectory('R:\\different-owned-fixture'); release();
  await assert.rejects(loading, /目录已切换|旧请求已取消/);
  assert.equal(f.repo.SETTINGS_FILE, 'R:\\different-owned-fixture\\yeman-settings.json');
  assert.equal(f.state.writes.length, 1); assert.equal(f.state.writes[0].path, f.state.file);
});
await check('concurrent startup readers share one migration and receive detached snapshots', async () => {
  const f = createFixture(code, old());
  const [a,b,c] = await Promise.all([f.repo.loadSettings(), f.repo.loadSettings(), f.repo.loadSettings()]);
  a.music.volume = 0.88; assert.notEqual(b.music.volume, 0.88); assert.notEqual(c.music.volume, 0.88);
  assert.equal(f.state.writes.length, 1);
});
const selected = options.selectedNames || [];
assert.equal(new Set(selected).size, selected.length, 'duplicate exact baseline selection');
for (const name of selected) assert(definitions.some(row => row.name === name), 'unknown exact baseline case: ' + name);
const scheduled = selected.length ? definitions.filter(row => selected.includes(row.name)) : definitions;
assert(scheduled.length, 'empty baseline selection');
if(options.nativeFilesDir){
  assert(!options.createFixture&&!options.nativeStorage,'Native file mode cannot silently mix an injected/memory backend');
  const {prepareBaselineNative}=await import('./fixtures/settings_baseline_native.mjs');
  nativeScope=prepareBaselineNative(root,options.nativeFilesDir,{individual:options.individualReports});
}
const businessStarted=performance.now();
let finalResult;
try {
for (const { name, run } of scheduled) {
  try { await run(); cases.push({ name, passed: true }); console.log('PASS ' + name); }
  catch (error) { cases.push({ name, passed: false, error: error.stack }); console.error('FAIL ' + name + ': ' + error.message); }
}
const businessElapsedMs=performance.now()-businessStarted;
const result={ status: cases.every(c => c.passed) ? 'PASS' : 'FAIL', passed: cases.filter(c => c.passed).length, failed: cases.filter(c => !c.passed).length, cases, selectedNames: selected, declaredCases: definitions.length, actualConsumers: ['settingsRepository.ts', 'api.ts', 'ipc.ts'], nativeStorage: nativeScope ? 'original public locked native writer; owned Win32 files; InputHost isolated' : options.nativeStorage || 'memory-only; atomic/delta semantics tested separately by native fixture', realConfigurationIO: !!nativeScope, hardwareOperations: false, productVersionChanged: false,
  ...(nativeScope?{native:nativeScope.evidence,businessElapsedMs,businessLimitMs:12000,installedConfigurationIO:false}: {}) };
if(nativeScope){
  if(businessElapsedMs>12000){result.status='FAIL';result.businessLimitExceeded=true;}
  nativeScope.recordResult(result);
}
finalResult=result;return result;
} finally {
  if(nativeScope){const closing=await nativeScope.close();if(finalResult){finalResult.nativeClosing=closing;if(!closing.sourceUnchanged)finalResult.status='FAIL';}}
}
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const selectedNames = [];let nativeFilesDir;
  const temporary=process.argv[2]==='--native-temporary';
  const individualReports=process.argv[2]==='--individual-reports';
  for (let i = temporary||individualReports?3:2; i < process.argv.length; i += 2) {
    assert(['--case','--native-files'].includes(process.argv[i]),'expected --case <exact name> or --native-files <new owned directory>');
    assert(process.argv[i + 1] && !process.argv[i + 1].startsWith('--'), 'missing exact baseline case');
    if(process.argv[i]==='--case')selectedNames.push(process.argv[i+1]);
    else {assert(nativeFilesDir===undefined,'duplicate native file mode');nativeFilesDir=process.argv[i+1];}
  }
  let reportFile;
  if (process.env.YMCC_BASELINE_REPORT) {
    const {fixtureOutputDirectory,bootFixtureOutputFile}=await import('./boot_modes_fixture/harness.mjs');
    const requested=process.env.YMCC_BASELINE_REPORT;
    const parent=fixtureOutputDirectory(path.dirname(requested));
    reportFile=bootFixtureOutputFile(parent,path.basename(requested));
    assert(!fs.existsSync(reportFile),'Baseline report requires fresh output');
  }
  assert(!temporary||!nativeFilesDir,'Choose --native-temporary or --native-files');
  assert(!individualReports||nativeFilesDir,'Use --individual-reports with --native-files');
  const result = temporary
    ? await (await import('./fixtures/hc_reviewed_calibration/toolchain.mjs')).withMotionOutput(
        path.resolve(import.meta.dirname,'../../../..'),undefined,
        out=>runSettingsBaselineChecks({selectedNames,nativeFilesDir:path.join(out,'baseline')}))
    : await runSettingsBaselineChecks({selectedNames,nativeFilesDir,individualReports});
  if(result.nativeClosing?.caseIndex)console.log(JSON.stringify(result.nativeClosing.caseIndex));
  if(temporary)console.log(JSON.stringify(result.nativeClosing?.nativeProcess));
  if (reportFile) fs.writeFileSync(reportFile, JSON.stringify(result,null,2)+'\n', { flag: 'wx' });
  console.log(JSON.stringify({status:result.status,passed:result.passed,failed:result.failed})); if (result.failed||result.status!=='PASS') process.exitCode = 1;
}
