import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {extract} from './fixtures/legion_motion_consumer/extract_main.mjs';
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import {desktopMouseFixtureEnv,pinMouseBuild} from './fixtures/desktop_mouse_fixture_output.mjs';
import {withTrackedMotionOutput} from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const root=path.resolve(import.meta.dirname,'..');
const explicit=process.argv[2]?.startsWith('--')?undefined:process.argv[2];
await withTrackedMotionOutput(path.resolve(root,'../../..'),explicit,(out,_keep,spawnSync)=>runFixture(out,spawnSync));

function runFixture(out,spawnSync){
const switches=process.argv.slice(explicit===undefined?2:3);
const sources=switches.filter(arg=>!arg.startsWith('--'));
assert.ok(sources.length<=1,'Expected at most one alternate source file');
const source=path.resolve(sources[0]??path.join(root,'native/main.cpp'));
const flags=new Set(switches.filter(arg=>arg.startsWith('--')));
assert.ok([...flags].every(flag=>flag==='--cursor-only'||flag==='--cadence'),'Unknown fixture option');
const cursorOnly=flags.has('--cursor-only');
const fixtureSource=cursorOnly?path.join(root,'native/main.cpp'):source;
const text=fs.readFileSync(fixtureSource,'utf8');
const cursorText=cursorOnly?fs.readFileSync(source,'utf8'):text;
const hookFunctions=['desktopMouseCursorEvent','desktopMouseScheduleCursorHook','desktopMouseSetCursorDemand','desktopMouseReconcileCursorHook'];
const cursorFunctions=new Set([...hookFunctions,'desktopMouseNoteDisplayRelit','desktopMouseCursorVisibility','desktopMouseDispatchUnbound']);
const cursor=cursorText.match(/^enum class DesktopCursor \{[^\r\n]+\};/m);
assert.ok(cursor);
const definitions=[extract(cursorText,'DesktopCursorObservation','struct'),
  ...[...hookFunctions,'desktopMouseSend','desktopMouseRecordMoveSubmission','desktopMouseCanBridgeFocus','desktopMouseWindowPermitted','desktopMouseShellChromeRoot','desktopMouseNoteDisplayRelit','desktopMouseCursorVisibility',
    'desktopMousePrepareCursorWake','desktopMousePopup','desktopMouseDispatchPendingFocus','desktopMouseDispatch','desktopMouseDispatchUnbound',
    'desktopMouseSilenceRemainingMs','desktopMouseDeadline']
    .map(name=>extract(cursorFunctions.has(name)?cursorText:text,name))];
const mapper=fs.readFileSync(path.join(path.dirname(fixtureSource),'ymcc_desktop_mouse.h'),'utf8');
const mouseTypes=[/^enum Action \{[^}]+\};/gm,/^inline constexpr std::array<WORD,ActionCount> keys\{[^}]+\};/gm].map(pattern=>{
  const matches=mapper.match(pattern);
  assert.equal(matches?.length,1,'Expected a single production mouse action declaration');
  return matches[0];
});
fs.writeFileSync(path.join(out,'events.inc'),[...mouseTypes,extract(mapper,'Event','struct').code].join('\n'));
const exitBlocks=text.match(/^        if\(freshFseExit&&current\(\)&&sharedPowerLifecycleCurrent\(power\)&&[\s\S]*?^        \}\r?$/gm);
assert.equal(exitBlocks?.length,1,'Expected a single current Xbox exit dispatch');
assert.ok(exitBlocks[0].includes('"exit-observed"'));
fs.writeFileSync(path.join(out,'exit.inc'),exitBlocks[0]);
const pump=extract(text,'desktopMousePump').code;
const routing=pump.match(/const bool routed=[^;]+;\s*if\(!g_desktopMouseMapper\.frame\(frame,p,[\s\S]*?\}(?:,c\.exclusiveDesktop&&frame\.source\.kind==Xbox)?\)\)\{/);
assert.ok(routing,'Expected the production mapper routing inside the pump');
const routeFixture='static bool mapFrame(const ymcc::desktopMouse::Frame& frame) {\n'+
  'const auto& c=g_desktopMouseContext;const int p=0;\n'+routing[0]+'return false;} return true;\n}';
fs.writeFileSync(path.join(out,'consumer.inc'),[cursor[0],...definitions.map(x=>x.code),routeFixture].join('\n'));
const preamble=calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat');
const cmd=path.join(out,'compile.cmd'),exe=path.join(out,'test.exe');
fs.writeFileSync(cmd,preamble+`cl /nologo /W4 /std:c++20 /utf-8 /EHsc /O2 /I"${out}" /I"${path.dirname(fixtureSource)}" /I"${root}/deps/json" "${root}/tools/desktop_mouse_first_move_selftest.cpp" /Fo"${out}/test.obj" /Fe"${exe}"\r\nexit /b %errorlevel%\r\n`);
const options={cwd:out,encoding:'utf8',windowsHide:true,timeout:90000,
  env:desktopMouseFixtureEnv(out)};
const build=spawnSync('cmd.exe',['/d','/c',cmd],options);
fs.writeFileSync(path.join(out,'compile.log'),(build.stdout??'')+(build.stderr??''));
assert.equal(build.status,0,(build.stdout??'')+(build.stderr??''));
const retire=pinMouseBuild(out);
const run=spawnSync(exe,flags.has('--cadence')?['--cadence']:[],options);
fs.writeFileSync(path.join(out,'run.log'),(run.stdout??'')+(run.stderr??''));
console.log(run.stdout);
assert.equal(run.status,0,run.stderr??run.error?.message);
retire();
}
