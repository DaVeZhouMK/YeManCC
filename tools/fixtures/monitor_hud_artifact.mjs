import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {bootFixtureChildEnvironment, createFixtureCaseScratch, displayOwnerDirectory} from '../boot_modes_fixture/harness.mjs';
import {resolveHwinfoInput, resolveHwinfoOutput, withHwinfoFixtureOutput} from './hwinfo_fixture_output.mjs';

const reportName = 'HUD-OUTPUT-ARTIFACT.json';
const entry = 'hud-output.html';
const maxBytes = 8 * 1024 * 1024;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

// pnpm may share package files by hard link. Only read tools this way, never evidence.
export function hudPackageFile(file) {
  const resolved = fs.realpathSync.native(file);
  displayOwnerDirectory(path.dirname(resolved));
  assert(fs.lstatSync(resolved).isFile() && resolved.split(path.sep).includes('node_modules'),
    'HUD driver and Vite must be workspace dependencies');
  return resolved;
}

function buildPage(work) {
  const vite = hudPackageFile('node_modules/vite/bin/vite.js');
  const config = resolveHwinfoInput('vite.config.ts');
  const dist = path.join(work,'web');
  const env = bootFixtureChildEnvironment(work);
  for (const key of Object.keys(env)) {
    if (/^(YEMAN_BUILD_(PUBLIC|WEB)_DIR|ESBUILD_BINARY_PATH|NODE_PATH)$/i.test(key)) delete env[key];
  }
  // Vite emits a transient ESM config beside the entry. Keep it off the checkout.
  const wrapper = path.join(work,'config.mjs');
  fs.writeFileSync(wrapper,'export {default} from '+JSON.stringify(config.replaceAll('\\','/'))+';\n',{flag:'wx'});
  const build = childProcess.spawnSync(process.execPath,[vite,'build','--config',wrapper,'--outDir',dist],{
    env, encoding:'utf8', timeout:120000, maxBuffer:2*1024*1024, windowsHide:true,
  });
  if (build.error) throw build.error;
  assert.equal(build.status,0,('HUD build failed\n'+build.stdout+build.stderr).slice(-4096));
  return dist;
}

function assetReader(dist,assets) {
  let total = 0;
  return name => {
    assert(name === entry || /^assets\/[\w.-]+\.(js|css)$/.test(name),'Unexpected HUD asset');
    if (assets.has(name)) return assets.get(name);
    const file = resolveHwinfoInput(path.join(dist,name));
    assert(assets.size < 128 && fs.statSync(file).size <= maxBytes-total,'HUD asset budget exceeded');
    const bytes = fs.readFileSync(file);
    total += bytes.length;
    assert(total <= maxBytes,'HUD asset budget exceeded');
    assets.set(name,bytes);
    return bytes;
  };
}

export function replayHudArtifact(input,output,exercise) {
  assert(input && output && (input === '--build' || !input.startsWith('--')),
    'Expected --build or a Vite directory, and a new evidence directory');
  const external = input === '--build' ? null : displayOwnerDirectory(input);
  const destination = resolveHwinfoOutput(output);
  if (external) {
    const relative = path.relative(external,destination);
    assert(path.isAbsolute(relative) || relative === '..' || relative.startsWith('..'+path.sep),
      'HUD evidence must not modify the Vite input');
    resolveHwinfoInput(path.join(external,entry));
  }
  return withHwinfoFixtureOutput(destination,'hud-artifact',async (directory,_env,measure) => {
    const out = path.resolve(directory);
    const page = path.join(out,'hud-page');
    const report = path.join(out,reportName);
    for (const file of [report,page]) assert(!fs.lstatSync(file,{throwIfNoEntry:false}),'HUD evidence already exists');
    const owner = fs.lstatSync(out,{bigint:true});
    function checkOwner() {
      const current = fs.lstatSync(resolveHwinfoOutput(out),{bigint:true});
      assert(current.dev === owner.dev && current.ino === owner.ino && current.birthtimeNs === owner.birthtimeNs,
        'HUD evidence directory was replaced');
    }
    const assets = new Map(), checks = [], errors = [], states = {};
    const scratch = external ? null : createFixtureCaseScratch(out);
    const failures = [];
    let retainedBytes = 0, buildUsage = null;
    try {
      const dist = external ?? buildPage(scratch.root);
      if (scratch) buildUsage = measure(dist);
      resolveHwinfoInput(path.join(dist,entry));
      await exercise({entry,read:assetReader(dist,assets),checks,errors,states});
      assert(assets.has(entry) && [...assets.keys()].some(name => name.endsWith('.js')));
      assert.deepEqual(errors,[]);
    } catch (error) {
      failures.push(error);
    }
    const artifactHashes = Object.fromEntries([...assets].map(([name,bytes])=>[name,digest(bytes)]));
    try {
      checkOwner();
      if (scratch && assets.size) {
        fs.mkdirSync(page);
        fs.mkdirSync(path.join(page,'assets'));
      }
      for (const [name,bytes] of assets) {
        const file = path.join(external ?? page,name);
        if (scratch) {
          const source = resolveHwinfoInput(path.join(scratch.root,'web',name));
          assert.equal(digest(fs.readFileSync(source)),artifactHashes[name],'Changed HUD build resource: '+name);
          fs.writeFileSync(file,bytes,{flag:'wx'});
          retainedBytes += bytes.length;
        }
        assert.equal(digest(fs.readFileSync(resolveHwinfoInput(file))),artifactHashes[name],'Changed HUD resource: '+name);
      }
    } catch (error) {
      failures.push(error);
    }
    try { scratch?.remove(); } catch (error) { failures.push(error); }
    const ok = !failures.length;
    try {
      checkOwner();
      const result = {ok,checks,states,errors,artifactHashes,dist:external ?? page,
        storage:{mode:external?'external-readonly':'served-assets',buildUsage,retainedBytes},
        failures:failures.map(error=>String(error).slice(-4096)),
        scope:'Shipped Vite HUD page; mocked WebView2 transport and clock. No hardware, Windows hit-test or game validation.'};
      const json = JSON.stringify(result,null,2);
      assert(Buffer.byteLength(json)<=1024*1024,'HUD receipt exceeds 1 MiB');
      fs.writeFileSync(report,json,{flag:'wx'});
    } catch (error) {
      failures.push(error);
    }
    if (failures.length===1) throw failures[0];
    if (failures.length) throw new AggregateError(failures,'HUD replay or evidence handling failed',{cause:failures[0]});
    return {ok,passed:checks.length,out,retainedBytes};
  });
}
