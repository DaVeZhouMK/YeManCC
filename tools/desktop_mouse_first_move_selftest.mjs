import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {extract} from './fixtures/legion_motion_consumer/extract_main.mjs';
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import {withDesktopMouseFixtureOutput,desktopMouseFixtureEnv} from './fixtures/desktop_mouse_fixture_output.mjs';

const root=path.resolve(import.meta.dirname,'..');
withDesktopMouseFixtureOutput(root,process.argv[2],'mouse-first-',runFixture);

function runFixture(out){
const text=fs.readFileSync(process.argv[3]??path.join(root,'native/main.cpp'),'utf8');
const cursor=text.match(/^enum class DesktopCursor \{[^\r\n]+\};/m);
assert.ok(cursor);
const definitions=[extract(text,'DesktopCursorObservation','struct'),
  ...['desktopMouseRecordMoveSubmission','desktopMouseCanBridgeFocus','desktopMouseWindowPermitted','desktopMouseShellChromeRoot','desktopMouseCursorVisibility',
    'desktopMousePrepareCursorWake','desktopMousePopup','desktopMouseDispatchPendingFocus','desktopMouseDispatch','desktopMouseDispatchUnbound',
    'desktopMouseSilenceRemainingMs','desktopMouseDeadline']
    .map(name=>extract(text,name))];
const pump=extract(text,'desktopMousePump').code;
const routing=pump.match(/const bool routed=[^;]+;\s*if\(!g_desktopMouseMapper\.frame\(frame,p,[\s\S]*?\}\)\)\{/);
assert.ok(routing,'Expected the production mapper routing inside the pump');
const routeFixture='static bool mapFrame(const ymcc::desktopMouse::Frame& frame) {\n'+
  'const auto& c=g_desktopMouseContext;const int p=0;\n'+routing[0]+'return false;} return true;\n}';
fs.writeFileSync(path.join(out,'consumer.inc'),[cursor[0],...definitions.map(x=>x.code),routeFixture].join('\n'));
const preamble=calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat');
const cmd=path.join(out,'compile.cmd'),exe=path.join(out,'test.exe');
fs.writeFileSync(cmd,preamble+`cl /nologo /W4 /std:c++20 /utf-8 /EHsc /O2 /I"${out}" /I"${root}/native" /I"${root}/deps/json" "${root}/tools/desktop_mouse_first_move_selftest.cpp" /Fo"${out}/test.obj" /Fe"${exe}"\r\nexit /b %errorlevel%\r\n`);
const options={cwd:out,encoding:'utf8',windowsHide:true,timeout:90000,
  env:desktopMouseFixtureEnv(out)};
const build=spawnSync('cmd.exe',['/d','/c',cmd],options);
fs.writeFileSync(path.join(out,'compile.log'),(build.stdout??'')+(build.stderr??''));
assert.equal(build.status,0,(build.stdout??'')+(build.stderr??''));
const run=spawnSync(exe,[],options);
fs.writeFileSync(path.join(out,'run.log'),(run.stdout??'')+(run.stderr??''));
console.log(run.stdout);
assert.equal(run.status,0,run.stderr??run.error?.message);
}
