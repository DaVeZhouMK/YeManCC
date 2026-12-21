import assert from 'node:assert/strict';

export function checkPreferenceRoundTrips(model) {
  const reference = Object.fromEntries(model.BOOT_MODE_MODULES.map(key => [key, {}]));
  reference.input = { mouse: 'auto', mouseBackend: 'ymcc', mousePolicy: 'auto' };
  reference.monitor = { preferences: { ymccTemplate: 'A', ymcc: {}, ymccTemplates: { A: {}, B: {} } } };
  const seed = model.createBootModeDocument(reference);
  const round = doc => model.normalizeBootModeDocument(JSON.parse(JSON.stringify(doc)), reference);
  const scenes = ['xbox', 'steam', 'xbox-steam'];
  let count = 0;

  function cycle(doc, id, module, check) {
    for (const [mode, own] of [[id,true], ['global',false], [id,false], [id,true], ['global',false]]) {
      if (mode === id) model.setBootModeModuleScope(doc, id, module, own, reference);
      doc.current = doc.boot = mode;
      doc.bootEnabled = true;
      doc = round(doc);
      assert.equal(model.startupBootMode(doc), mode);
      check(model.resolveBootMode(doc, mode), own, mode);
      count++;
    }
  }

  for (const id of scenes) {
    assert.equal(seed.scenes[id].overrides.audioOptimization, undefined);
    assert.equal(model.resolveBootMode(seed, id).audioOptimization.enabled, false);
    for (const visibility of ['always','game-running','game-focused']) {
      for (const enabled of [true,false]) for (const template of ['A','B']) {
        const doc = round(seed);
        const prefs = doc.global.monitor.preferences;
        prefs.ymccVisibility = prefs.ymcc.visibility = visibility;
        doc.global.audioOptimization.enabled = enabled;
        for (const module of ['monitor','audioOptimization'])
          model.setBootModeModuleScope(doc, id, module, true, reference);
        const local = doc.scenes[id].overrides;
        assert.equal(local.audioOptimization, undefined);
        local.audioOptimization = { enabled: !enabled }; // stale pre-v3 override
        local.monitor.preferences.ymccTemplate = template;
        local.monitor.preferences.ymccVisibility = visibility === 'always' ? 'game-running' : 'always';
        cycle(doc, id, 'audioOptimization', (resolved, own, mode) => {
          const monitor = resolved.monitor.preferences;
          assert.equal(resolved.audioOptimization.enabled, enabled);
          assert.equal(monitor.ymccVisibility, visibility);
          assert.equal(monitor.ymcc.visibility, visibility);
          assert.equal(monitor.ymccTemplate, mode === id ? template : 'A');
          assert.equal(resolved.input.mouseBackend, 'ymcc');
          assert.equal(resolved.input.mousePolicy, 'auto');
        });
      }
    }
    for (const backend of ['joyxoff','ymcc']) for (const policy of ['on','off','auto']) {
      const doc = round(seed);
      const global = { mouse: policy === 'on' ? backend : policy, mouseBackend: backend, mousePolicy: policy };
      const local = { mouse: 'off', mouseBackend: backend === 'ymcc' ? 'joyxoff' : 'ymcc', mousePolicy: 'off' };
      Object.assign(doc.global.input, global);
      model.setBootModeModuleScope(doc, id, 'input', true, reference);
      Object.assign(doc.scenes[id].overrides.input, local);
      cycle(doc, id, 'input', ({input}, own) => {
        for (const [key, value] of Object.entries(own ? local : global))
          assert.equal(input[key], value, [id, backend, policy, own, key].join(':'));
      });
    }
  }
  assert.equal(count, 270);
  return { roundTrips: count };
}

export async function checkHudTimingBatch(model, boot, ports) {
  const { compileMonitorOwner } = await import('./monitorOwner.mjs');
  const { m: owner } = await compileMonitorOwner(null, { inMemory: true });
  const seed = model.createBootModeDocument(await boot.captureBootModeSnapshot());
  let count = 0;
  for (const from of ['A','B']) for (const partial of [false,true]) {
    for (const timing of ['always','game-running','game-focused']) {
      const to = from === 'A' ? 'B' : 'A';
      const live = owner.normalizeMonitorOutput({
        enabled: true, output: 'ymcc', ymccTemplate: from, ymccTemplateRevision: 1, ymccVisibility: 'always',
      });
      const doc = structuredClone(seed);
      doc.global.monitor.preferences = structuredClone(live);
      if (partial) delete doc.global.monitor.preferences.ymcc;
      const before = { extensions: { bootModes: doc }, rtss: { monitorOutput: live } };
      const next = structuredClone(before);
      owner.state.editorWrite = (mutate, select, confirm, power, project) => {
        mutate(next);
        owner.rememberOrdinaryBootPreferences(before, next, {}, undefined, project);
        const saved = select(next);
        assert(confirm(saved));
        return saved;
      };
      const context = owner.monitorEditorContext(live);
      await owner.monitor.saveMonitorEditorChanges(new Map([
        ['template', { context, matches: p => p.ymccTemplate === to,
          update: p => Object.assign(p, owner.switchMonitorHudTemplate(p, to, 2)) }],
        ['visibility', { context, matches: p => p.ymccVisibility === timing,
          update: p => { p.ymccVisibility = p.ymcc.visibility = timing; } }],
      ]));
      assert.equal(next.rtss.monitorOutput.ymccVisibility, timing);
      const stored = JSON.parse(JSON.stringify(next.extensions.bootModes));
      assert.equal(stored.global.monitor.preferences.ymccVisibility, timing);
      for (const id of model.BOOT_MODE_IDS) {
        const prefs = model.resolveBootMode(stored, id).monitor.preferences;
        assert.equal(prefs.ymccTemplate, to);
        assert.equal(prefs.ymccVisibility, timing);
        count++;
      }
    }
  }
  assert.equal(count, 48);
  let reconfirmed = 0, startupRepairs = 0;
  for (const timing of ['always','game-running','game-focused']) for (const shape of ['full','partial','missing']) {
    const partial = shape === 'partial';
    const doc = structuredClone(seed);
    const stale = timing === 'always' ? 'game-focused' : 'always';
    const global = owner.normalizeMonitorOutput({
      output: 'ymcc', ymccTemplate: 'B', ymccVisibility: stale, ymcc: { scale: 1.2 },
    });
    if (partial) delete global.ymcc;
    if (shape === 'missing') delete doc.global.monitor;
    else doc.global.monitor.preferences = global;
    const live = owner.normalizeMonitorOutput({
      output: 'ymcc', ymccTemplate: 'A', ymccTemplateRevision: 1, ymccVisibility: timing, ymcc: { scale: .7 },
    });
    const before = { extensions: { bootModes: doc }, rtss: { monitorOutput: live } };
    const next = structuredClone(before);
    owner.state.editorWrite = (mutate, select, confirm, power, project) => {
      mutate(next);
      owner.rememberOrdinaryBootPreferences(before, next, {}, undefined, project);
      const saved = select(next);
      assert(confirm(saved));
      return saved;
    };
    await owner.monitor.saveMonitorHudChoice('ymcc:A:1:0', { key: 'visibility', value: timing });
    const stored = JSON.parse(JSON.stringify(next.extensions.bootModes));
    if (shape === 'missing') assert.deepEqual(stored.global.monitor.preferences, { ymccVisibility: timing });
    else {
      assert.equal(stored.global.monitor.preferences.ymccTemplate, 'B');
      assert.equal(stored.global.monitor.preferences.ymcc?.scale, global.ymcc?.scale);
      if (!partial) assert.equal(stored.global.monitor.preferences.ymcc.visibility, timing);
    }
    for (const id of model.BOOT_MODE_IDS) {
      assert.equal(model.resolveBootMode(stored, id).monitor.preferences.ymccVisibility, timing);
      reconfirmed++;
      ports.reset();
      ports.settings.extensions.bootModes = structuredClone({ ...stored, bootEnabled: true, boot: id });
      ports.settings.rtss.monitorOutput = structuredClone(next.rtss.monitorOutput);
      ports.state.monitor = structuredClone(live);
      ports.state.monitor.ymcc.visibility = ports.state.monitor.ymccVisibility = stale;
      const { document } = await boot.loadBootModes();
      const selected = model.startupBootMode(document);
      assert.equal(selected, id);
      ports.calls.length = 0;
      await boot.applyBootMode(selected, document, { startup: true });
      const commands = ports.calls.filter(row => row.op === 'monitor.apply');
      assert.equal(commands.length, 1, [id, shape, timing].join(':'));
      assert.equal(commands[0].value.ymccVisibility, timing);
      assert.equal(commands[0].value.ymcc.visibility, timing);
      assert.equal(ports.settings.extensions.bootModes.global.monitor.preferences.ymccVisibility, timing);
      startupRepairs++;
    }
  }
  assert.equal(reconfirmed, 36);
  assert.equal(startupRepairs, 36);
  const { compileSettingsConsumer, createSettingsFixture } = await import('../fixtures/settings_baseline.mjs');
  const compiled = await compileSettingsConsumer(process.cwd());
  for (const scoped of [false,true]) for (const scenario of ['unchanged','blocked','stale-receipt','confirmed','missing-module','missing-prefs','volume-change']) {
    const stale = scenario !== 'unchanged';
    const live = owner.normalizeMonitorOutput({
      output: 'ymcc', enabled: true, ymccTemplate: 'A', ymccTemplateRevision: 1, ymccVisibility: 'game-running',
    });
    const doc = structuredClone(seed);
    const prefs = doc.global.monitor.preferences = structuredClone(live);
    if (stale) prefs.ymccVisibility = prefs.ymcc.visibility = 'always';
    if (scenario === 'missing-module') delete doc.global.monitor;
    if (scenario === 'missing-prefs') delete doc.global.monitor.preferences;
    const memory = createSettingsFixture(compiled, { extensions: { bootModes: doc }, rtss: { monitorOutput: live } }, undefined, {
      monitorEditorReply: stale && scenario !== 'blocked'
        ? ({ content, baseline }) => {
            const receipt = scenario === 'stale-receipt' ? baseline : JSON.parse(content);
            if (scenario === 'volume-change') receipt.music.volume = 37;
            return { ok: true, content: JSON.stringify(receipt) };
          }
        : undefined,
    });
    await memory.repo.loadSettings();
    owner.state.editorWrite = memory.repo.updateMonitorEditorWithReceipt;
    const power = scoped ? { powerScope: [3,1,2], powerPublicationRevision: 9, check() {} } : undefined;
    const submit = () => owner.monitor.saveMonitorHudChoice('ymcc:A:1:0', { key: 'visibility', value: 'game-running' }, undefined, power);
    // Only the receipt is simulated; no Native write or disk readback is involved.
    if (scenario === 'blocked') await assert.rejects(submit(), /forbidden native operation: settings\.monitorEditor\.write/);
    else if (scenario === 'stale-receipt') await assert.rejects(submit(), /配置写入回执未确认请求的更改/);
    else assert.equal((await submit()).ymccVisibility, 'game-running');
    const requests = memory.state.calls.filter(row => row.cmd === 'settings.monitorEditor.write');
    assert.equal(requests.length, Number(stale));
    if (stale) {
      const { baseline, content } = requests[0].args;
      assert.deepEqual(structuredClone(requests[0].args.powerScope), power?.powerScope);
      assert.equal(requests[0].args.powerPublicationRevision, power?.powerPublicationRevision);
      const expected = structuredClone(baseline);
      const modes = expected.extensions.bootModes;
      modes.revision++;
      if (scenario === 'missing-module') {
        modes.global.monitor = {};
        modes.unresolvedGlobal = ['monitor'];
      }
      const target = modes.global.monitor.preferences ??= {};
      target.ymccVisibility = 'game-running';
      if (target.ymcc) target.ymcc.visibility = 'game-running';
      assert.deepEqual(JSON.parse(content), expected);
    }
  }
  return { resolvedModes: count, reconfirmed, startupRepairs, editorRequestChecks: 14 };
}

export async function checkStartupPreferenceCommands(model, boot, ports) {
  let count = 0;
  for (const id of model.BOOT_MODE_IDS) for (const visibility of ['always','game-running','game-focused']) {
    for (const backend of ['joyxoff','ymcc']) for (const enabled of [false,true]) {
      ports.reset();
      Object.assign(ports.settings.gamepad, { mouseMode: 'auto', mouseBackend: backend });
      const doc = model.createBootModeDocument(await boot.captureBootModeSnapshot());
      // Deliberately conflict with the saved global backend and HUD timing.
      Object.assign(doc.global.input, {
        mouse: 'auto', mousePolicy: 'auto', mouseBackend: backend === 'ymcc' ? 'joyxoff' : 'ymcc',
      });
      Object.assign(doc.global.monitor.preferences, {
        enabled: true, output: 'ymcc', ymccVisibility: visibility, ymcc: { visibility }, ymccTemplate: 'A',
      });
      if (id !== 'global') doc.scenes[id].overrides.monitor = {
        preferences: { ymccTemplate: 'B', ymccVisibility: visibility === 'always' ? 'game-running' : 'always' },
      };
      doc.global.audioOptimization.enabled = enabled;
      ports.settings.extensions.bootModes = structuredClone(doc);
      ports.calls.length = 0;
      await boot.applyBootMode(id, doc, { startup: true });
      const values = op => ports.calls.filter(row => row.op === op).map(row => row.value);
      const label = [id, visibility, backend, enabled].join(':');
      assert.deepEqual(values('mouse.backend'), [backend], label);
      assert.deepEqual(values('mouse.policy'), ['auto'], label);
      assert.deepEqual(values('ipc.fxsound.setEnabled').map(value => value.enabled), enabled ? [true] : [], label);
      for (const op of ['monitor.save','monitor.apply']) {
        const rows = values(op);
        assert.equal(rows.length, 1, label);
        assert.equal(rows[0].ymccVisibility, visibility, label);
        assert.equal(rows[0].ymcc.visibility, visibility, label);
        assert.equal(rows[0].ymccTemplate, id === 'global' ? 'A' : 'B', label);
      }
      count++;
    }
  }
  assert.equal(count, 48);
  return { startupCases: count };
}
