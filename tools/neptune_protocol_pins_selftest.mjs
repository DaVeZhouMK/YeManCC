import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {withMotionOutput, calibrationToolchainPreamble, calibrationFixtureChildEnvironment}
  from './fixtures/hc_reviewed_calibration/toolchain.mjs';

assert.equal(process.argv.length, 2);
const repo = path.resolve(import.meta.dirname, '..');
const fixture = path.join(repo, 'tools/fixtures/neptune_input_protocol');
const vcvars = process.env.YMCC_VCVARS64 || 'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
await withMotionOutput(path.resolve(repo, '../../..'), undefined, async out => {
  const sources = [path.join(repo, 'native/neptune_input_protocol.h'),
    path.join(fixture, 'harness.cpp'), path.join(fixture, 'raw-logical-packets.json')];
  const inputs = sources.map(file => fs.readFileSync(file));
  sources.forEach((file,i) => fs.writeFileSync(path.join(out,path.basename(file)), inputs[i]));
  const raw = JSON.parse(inputs[2].toString());
  assert.equal(raw.buttons.length, 28);
  assert.equal(raw.axes.length, 22);
  assert(raw.packets.length >= 4);
  const rows = [];
  for (const p of raw.packets) {
    assert.match(p.hex, /^[a-f0-9]{120}$/i);
    assert.equal(p.axes.length, 22);
    assert(p.down.every(name => raw.buttons.includes(name)));
    const mask = raw.buttons.reduce((m,name,i) => p.down.includes(name) ? m + 2 ** i : m, 0);
    for (const n of [60,61,62,63,64,65,66,80,129]) {
      const hex = p.hex + (n === 64 ? 'a5' : '5a').repeat(n - 60);
      rows.push([p.id + '-' + n, hex, p.seq, mask, ...p.axes].join('\t'));
    }
  }
  fs.writeFileSync(path.join(out,'pins.tsv'),rows.join('\n')+'\n');
  const opts = {cwd:out, env:calibrationFixtureChildEnvironment(out), timeout:60000, windowsHide:true, encoding:'utf8'};
  for (const flags of ['/O2', '/Od /RTC1']) {
    fs.writeFileSync(path.join(out,'build.cmd'),calibrationToolchainPreamble(vcvars) +
      'cl /nologo /std:c++17 /EHsc /W4 /WX /utf-8 ' + flags + ' harness.cpp /Fe:pins.exe\r\nexit /b %errorlevel%\r\n');
    execFileSync('cmd.exe',['/d','/c','build.cmd'],opts);
    const result = execFileSync(path.join(out,'pins.exe'),['pins.tsv'],opts).trim();
    const match = /^SUMMARY packets=(\d+) checks=([1-9]\d*) failures=0$/.exec(result);
    assert(match && Number(match[1]) === rows.length, result);
    console.log('Synthetic pins only', flags, result);
  }
  sources.forEach((file,i) => assert(fs.readFileSync(file).equals(inputs[i]), file + ' changed'));
});
