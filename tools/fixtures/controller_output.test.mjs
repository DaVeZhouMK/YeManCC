// Run directly from the mainline with node --test. No compiler or device execution.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {withCalibrationRun} from './hc_reviewed_calibration/toolchain.mjs';

test('controller prepare-only branches share the owner lock and never reuse evidence', async () => {
  const root = path.resolve(import.meta.dirname, '../..');
  assert.equal(path.relative(root, process.cwd()), '');
  assert(!process.env.YMCC_SIM_MANAGED_RUN, 'This test exercises a standalone lock');
  const cases = [
    ['motion', 'hc_controller_motion_consumer', '--MainFile', path.join(root, 'native/main.cpp'),
      '--HeaderRoot', path.join(root, 'native')],
    ['frame', 'input_frame_submission'],
    ['pipe', 'input_frame_pipe_issue'],
    ['pipe', 'input_frame_pipe_issue', '--memory-runtime'],
    ['msi-read', 'msi_canonical_submission_r123'],
    ['pipe', 'input_frame_pipe_issue', '--real-pipe-case', 'delay-5s'],
    ['power', 'input_power_gate_r122', '--shared-power-only'],
    ['power', 'input_power_gate_r122', '--resume-only'],
  ];
  await withCalibrationRun(path.resolve(root, '../../..'), true, async (dir, _retire, writer) => {
    assert(Number.isInteger(writer));
    let archivedPipe;
    for (const [index, [leaf, entry, ...args]] of cases.entries()) {
      const parent = path.join(dir, String(index));
      const out = path.join(parent, leaf);
      fs.mkdirSync(parent);
      const invoke = fd => spawnSync(process.execPath, [
        path.join(root, 'tools', entry + '_selftest.mjs'), '--out', out, '--prepare-only', ...args,
      ], {cwd: parent, stdio: [fd, 'pipe', 'pipe'], encoding: 'utf8', windowsHide: true, timeout: 30000});
      assert.match(invoke('ignore').stderr, /unrelated writer/);
      assert(!fs.existsSync(out));
      const prepared = invoke(writer);
      assert.equal(prepared.status, 0, entry + ': ' + prepared.stderr.slice(0,1400) + prepared.stderr.slice(1400).slice(-600));
      const nested = leaf === 'frame' || leaf === 'msi-read';
      const children = fs.readdirSync(out);
      if (nested) assert.equal(children.length, 1);
      const receipt = path.join(out, nested ? children[0] : '', 'PREPARED.json');
      const bytes = fs.readFileSync(receipt);
      const body = JSON.parse(bytes);
      assert.match(body.status, /^PREPARED/);
      if (leaf === 'pipe' && !args.includes('--real-pipe-case')) {
        const compact=args.includes('--memory-runtime');
        const manifest=body.runtimeExpansion;
        assert.equal(fs.existsSync(path.join(out,'runtime-source')),!compact);
        const include=JSON.stringify(path.join(out,'controller-input','HcControllerInputCapabilityCatalog.h').replaceAll('\\','/'));
        const generated=fs.readFileSync(path.join(out,'fixture.cpp'),'utf8');
        assert(generated.startsWith('#include '+include+'\n'));
        const comparable={body:generated.slice(generated.indexOf('\n')+1),parts:body.parts,
          inputs:manifest.inputs.map(({file,bytes,sha256})=>({file,bytes,sha256})),hash:manifest.expandedSha256};
        if(compact){
          assert.equal(manifest.storage,'memory-only');
          assert.equal(manifest.expandedSnapshot,undefined);
          assert.deepEqual(comparable,archivedPipe);
        }else{
          assert(fs.existsSync(manifest.expandedSnapshot));
          assert(manifest.inputs.every(row=>fs.existsSync(row.snapshot)));
          archivedPipe=comparable;
        }
      }
      if (leaf === 'motion') {
        assert.equal(body.compiled, false);
        const {verify} = await import('./legion_motion_consumer/extract_main.mjs');
        const binding = JSON.parse(fs.readFileSync(path.join(out, 'main-source-bindings.json')));
        assert.equal(binding.sourceSha256, body.sourceSha256);
        const generated = fs.readFileSync(path.join(out, 'production_functions.generated.h'));
        const snapshot = fs.readFileSync(body.pins[0].copy);
        for (const symbol of ['inputHostFrameSharedPowerCurrent', 'inputCaptureLegionBankWorkCurrent']) {
          const rows = binding.functionsAndTypes.filter(row => row.symbol === symbol);
          assert.equal(rows.length, 1);
          const [row] = rows;
          assert(generated.includes(snapshot.subarray(row.startUtf8Byte, row.endUtf8ByteExclusive)));
          // Isolate the guard under test. A stale pin must fail the real verifier.
          const stable = entry => verify(root, {binding, entries: [entry], anchors: [],
            motionBinding: {inputs: []}}).selectedMethodsStable;
          assert.equal(stable(row), true);
          assert.equal(stable({...row, sha256: '0'.repeat(64)}), false);
        }
        assert.equal(body.pins[0].sha256, body.sourceSha256);
        assert.equal(path.relative(out, body.pins[0].copy), 'main.cpp.snapshot');
        assert(!fs.existsSync(path.join(out, 'read-root/native/main.cpp')));
        assert.deepEqual(fs.readFileSync(body.source), fs.readFileSync(body.pins[0].copy));
      }
      if (args.includes('--resume-only')) assert.deepEqual([body.compiles, body.executions], [0, 0]);
      const retry = invoke(writer);
      assert.match(retry.stderr, /FRESH_FRAME_REQUIRED|fresh owned --out required|PREPARATION_OUTPUT_MUST_BE_NEW|INPUT_RESUME_FRESH_OUTPUT_REQUIRED/);
      assert.deepEqual(fs.readdirSync(out), children);
      assert.deepEqual(fs.readFileSync(receipt), bytes);
    }
  });
});

test('linked batch preserves all six objects on a late collision or changed input', async () => {
  const {pinActivationBuild,releaseLinkedBatch}=await import('./baseline_build_storage.mjs');
  await withCalibrationRun(path.resolve(import.meta.dirname,'../../../../..'),true,async dir=>{
    for(const fault of ['activation.obj','activation.exe','linked-artifacts.json',null]){
      const entries=Array.from({length:6},(_,index)=>{
        const root=path.join(dir,String(fault)+index);
        fs.mkdirSync(root);
        const obj=path.join(root,'activation.obj'),exe=path.join(root,'activation.exe');
        fs.writeFileSync(obj,'obj',{flag:'wx'});
        fs.writeFileSync(exe,'exe',{flag:'wx'});
        return {root,obj,exe,pin:pinActivationBuild(root)};
      });
      const pins=entries.map(row=>row.pin);
      if(fault){
        const changed=path.join(entries.at(-1).root,fault);
        fs.writeFileSync(changed,'new');
        assert.throws(()=>releaseLinkedBatch(pins),/artifact changed|EEXIST/);
        assert.equal(fs.readFileSync(changed,'utf8'),'new');
        for(const {obj,exe} of entries)assert(fs.existsSync(obj)&&fs.existsSync(exe));
      }else{
        releaseLinkedBatch(pins);
        for(const {root,obj,exe,pin} of entries){
          assert(!fs.existsSync(obj)&&fs.existsSync(exe));
          const receipt=path.join(root,'linked-artifacts.json');
          assert.deepEqual(JSON.parse(fs.readFileSync(receipt)).object,pin.retire(true).removedObject);
          fs.writeFileSync(receipt,'changed');
          assert.throws(()=>pin.retire(false),/artifact changed/);
          assert(fs.existsSync(exe));
        }
      }
    }
  });
});
