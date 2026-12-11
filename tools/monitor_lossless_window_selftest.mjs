import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { calibrationToolchainPreamble } from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import { withHwinfoFixtureOutput } from './fixtures/hwinfo_fixture_output.mjs';

const root = process.cwd();
const names = ['native/monitor_lossless_output.h', 'tools/monitor_lossless_window_selftest.cpp', 'tools/monitor_lossless_window_selftest.mjs', 'tools/fixtures/monitor_lossless_window_seam.h'];
const pins = () => names.map(name => [name, createHash('sha256').update(fs.readFileSync(name)).digest('hex')]);
assert.equal(process.argv.length, 2);
withHwinfoFixtureOutput(undefined, 'ls-window', (out, env) => {
  const inputs = pins();
  for (const key of Object.keys(env)) if (/^(CL|_CL_|LINK|_LINK_)$/i.test(key)) delete env[key];
  const command = calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat', { boundInheritedPath: true }) +
    `cl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX /I"${path.join(root,'native')}" "${path.join(root,names[1])}" /Fo:test.obj /Fe:test.exe user32.lib\r\nexit /b %errorlevel%\r\n`;
  fs.writeFileSync(path.join(out,'build.cmd'), command, { flag: 'wx' });
  const run = (exe,args) => {
    const r = spawnSync(exe,args,{cwd:out,env,encoding:'utf8',timeout:30000,windowsHide:true});
    process.stdout.write((r.stdout??'')+(r.stderr??''));
    if(r.error||r.signal)throw r.error??new Error(r.signal);
    return r.status;
  };
  const compileExit=run(process.env.ComSpec??'cmd.exe',['/d','/c','build.cmd']);
  const nativeExit=compileExit===0?run(path.join(out,'test.exe'),[]):null;
  assert.deepEqual(pins(),inputs);
  const transientBytes=fs.readdirSync(out).reduce((bytes,name)=>bytes+fs.statSync(path.join(out,name)).size,0);
  console.log(JSON.stringify({compileExit,nativeExit,transientBytes,inputs,scope:'Actual proof with simulated Win32 state changes; no real windows/processes/HWiNFO'}));
  process.exitCode=compileExit||nativeExit||0;
});
