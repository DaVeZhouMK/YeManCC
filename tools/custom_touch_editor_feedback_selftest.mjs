import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const root=path.resolve(import.meta.dirname,'..');
assert(process.argv.length===3&&path.isAbsolute(process.argv[2]),'Use a new absolute evidence directory');
const out=path.resolve(process.argv[2]);
assert(!out.toLowerCase().startsWith(root.toLowerCase()+path.sep)&&root!==out,'Evidence must be outside source');
assert(!/["%&|<>^\r\n]/.test(out+root),'Unsupported tool path');
fs.mkdirSync(out);
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const native=path.join(root,'native');
const source=path.join(root,'tools/custom_touch_editor_feedback_selftest.cpp');
const setup='C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
const compiler=path.join(out,'build.cmd'),exe=path.join(out,'editor.exe');
const before=Object.fromEntries([source,...['custom_touch_config.h','custom_touch_overlay.h','screen_touchpads.h','screen_touchpad_owner.h'].map(f=>path.join(native,f))].map(f=>[f,sha(f)]));
fs.writeFileSync(compiler,calibrationToolchainPreamble(setup)+[
 `cl /nologo /EHsc /std:c++20 /utf-8 /O2 /MT /DNOMINMAX /DUNICODE /D_UNICODE /DYMCC_SCREEN_NATIVE_INPUT_CANDIDATE=1 /I"${native}" /I"${path.join(root,'deps/json')}" "${source}" /Fe:"${exe}" /Fo:"${path.join(out,'editor.obj')}" /sourceDependencies "${path.join(out,'dependencies.json')}" /link user32.lib gdi32.lib ole32.lib shell32.lib`,
 'exit /b %errorlevel%','',
].join('\r\n'));
const built=spawnSync(process.env.ComSpec||'cmd.exe',['/d','/c',compiler],{cwd:out,encoding:'utf8',windowsHide:true,timeout:90000});
fs.writeFileSync(path.join(out,'compile.log'),(built.stdout||'')+(built.stderr||''));
assert.equal(built.status,0,'Editor fixture compilation failed: '+out);
const report=path.join(out,'results.json');
const run=spawnSync(exe,[report],{cwd:out,encoding:'utf8',windowsHide:true,timeout:20000});
fs.writeFileSync(path.join(out,'run.log'),(run.stdout||'')+(run.stderr||''));
assert(fs.existsSync(report),'Editor fixture did not produce its report');
const result=JSON.parse(fs.readFileSync(report,'utf8'));
assert(Object.entries(before).every(([file,hash])=>sha(file)===hash),'Selected product inputs changed');
fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify({sources:before,exeSha256:sha(exe),exitCode:run.status,checks:result.checks,ok:result.ok},null,2));
assert.equal(run.status,0,JSON.stringify(result.cases.filter(test=>!test.ok)));
assert.equal(result.ok,true);
console.log(`CUSTOM_TOUCH_EDITOR_FEEDBACK_OK ${result.checks}`);
