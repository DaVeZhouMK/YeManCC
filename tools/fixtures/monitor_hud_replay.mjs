import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {resolveHwinfoInput, resolveHwinfoOutput, withHwinfoFixtureOutput, withMonitorModelOutput} from './hwinfo_fixture_output.mjs';

export function openHudReplay(variable, inputName, resultName) {
  const inputVariable = variable.replace(/_OUT$/, '_INPUT');
  const directory = process.env[variable] && resolveHwinfoOutput(process.env[variable]);
  if (!directory && !process.env[inputVariable]) throw Error('Set ' + inputVariable + ' to the archived ' + inputName);
  if (directory && fs.lstatSync(path.join(directory,resultName),{throwIfNoEntry:false})) {
    throw Error('HUD replay requires a fresh receipt: ' + resultName);
  }
  const input = resolveHwinfoInput(process.env[inputVariable] ?? path.join(directory,inputName));
  const read = () => {
    const file = resolveHwinfoInput(input);
    assert(fs.statSync(file).size <= 4*1024*1024, 'HUD input exceeds 4 MiB');
    const raw = fs.readFileSync(file);
    assert(raw.length <= 4*1024*1024, 'HUD input exceeds 4 MiB');
    return raw;
  };
  const raw = read();
  const source = {name: path.basename(input), bytes: raw.length, sha256: createHash('sha256').update(raw).digest('hex')};
  return {
    data: JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)),
    write(report) {
      if (!directory) {
        assert(raw.equals(read()), 'HUD input changed during replay');
        return;
      }
      withHwinfoFixtureOutput(directory, 'hud', out => {
        assert(raw.equals(read()), 'HUD input changed during replay');
        const data = JSON.stringify({...report, input:source}, null, 2);
        assert(Buffer.byteLength(data) <= 1024*1024, 'HUD report exceeds 1 MiB');
        fs.writeFileSync(path.join(out,resultName), data, {flag:'wx'});
      });
    },
  };
}

export function assertHudRows(rows, names) {
  assert(Array.isArray(rows), 'Missing native HUD rows');
  assert.deepEqual(rows.map(row => row.name), names, 'Missing, reordered or duplicate native HUD rows');
  for (const row of rows) {
    assert(row.top && typeof row.top === 'object' && !Array.isArray(row.top), 'Missing top: ' + row.name);
  }
}

// Keep the real hub and both output protocols. Only external reads are substituted.
export async function loadHudModel({sampleSource = false} = {}) {
  const {build} = await import('esbuild');
  const root = process.cwd();
  const modules = ['monitorHudModel', 'monitorHudFreshness', 'monitorDisplayFeed',
    'monitorData', 'desktopHudProtocol', 'monitorHudProtocol'];
  if (sampleSource) modules.push('monitorHudSampleSource');
  const mocks = new Map([
    ['./ipc', 'export const isNativeRuntime=false;export async function invoke(){throw Error("no IO")}export function on(){return()=>{}}'],
    ['./api', 'export const fs={};export const windowApi={};'],
    ['./monitorAppliedTdp', 'export function advanceMonitorTdpDisplay(){}export function subscribeMonitorTdpState(){return()=>{}}'],
  ]);
  const bundle = await withMonitorModelOutput(null,'hud-replay',()=>build({
    stdin: {resolveDir: root, loader: 'ts', contents: modules.map(name =>
      "export * from './src/bridge/" + name + ".ts';").join('\n')},
    bundle: true, platform: 'node', format: 'esm', write: false, alias: {'@': path.join(root, 'src')},
    plugins: [{name: 'no-io', setup(b) {
      b.onResolve({filter: /.*/}, a => mocks.has(a.path) ? {path:a.path, namespace:'mock'} : null);
      b.onLoad({filter: /.*/, namespace:'mock'}, a => ({contents:mocks.get(a.path), loader:'ts'}));
    }}],
  }));
  const text = bundle.outputFiles[0].text + '\n//# sourceURL=monitor-hud-replay.mjs';
  return import('data:text/javascript;base64,' + Buffer.from(text).toString('base64'));
}
