import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {extract} from './fixtures/legion_motion_consumer/extract_main.mjs';
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import {desktopMouseFixtureEnv,pinMouseBuild} from './fixtures/desktop_mouse_fixture_output.mjs';
import {withMotionOutput} from './fixtures/hc_reviewed_calibration/toolchain.mjs';

// Windows-only: the compiled fixture owns its HWND and never activates its
// private desktop, launches YMCC, or accesses an input device.
const root=path.resolve(import.meta.dirname,'..');
assert.equal(process.platform,'win32','Ordinary window self-test requires Windows');
await withMotionOutput(path.resolve(root,'../../..'),process.argv[2],out=>{
  const main=fs.readFileSync(path.join(root,'native/main.cpp'),'utf8').replaceAll('\r\n','\n');
  const body=name=>extract(main,name).code;
  const write=(name,text)=>fs.writeFileSync(path.join(out,name+'.inc'),text,{flag:'wx'});
  const observer=body('mouseModeObserveForeground').match(/^    const bool summon=enabled&&[^;]+;/m)?.[0];
  assert.ok(observer,'Expected existing summon fence and presentation observation');
  write('summon-observer',observer);
  write('summon-boundary',body('desktopMouseSummonBoundary'));
  write('runtime-notify',body('desktopMousePresentationChanged'));
  const ordinary=extract(main,'DesktopMouseOrdinarySummon','struct').code;
  write('helper',[ordinary,'static DesktopMouseOrdinarySummon g_desktopMouseOrdinarySummon;',
    body('desktopMouseOrdinarySummonPresented'),body('desktopMouseOrdinaryPresentationHidden')].join('\n'));
  const placement=[...main.matchAll(/^    case WM_WINDOWPOSCHANGED: \{[\s\S]*?^    \}/gm)]
    .map(x=>x[0]).filter(x=>x.includes('desktopMouseOrdinaryPresentationHidden'));
  assert.equal(placement.length,1,'Expected one production ordinary recovery case');
  write('windowpos',placement[0]);
  const show=body('showWindowAnimated');
  const confirm=show.match(/    if \(hwnd == g_hwnd && !isMinimize && g_webviewReady &&\n        IsWindowVisible\(hwnd\) && !IsIconic\(hwnd\)\) \{[\s\S]*?\n    \}/)?.[0];
  assert.ok(confirm?.includes('desktopMouseOrdinarySummonPresented(hwnd,mouseSummonTicket,mouseSuspend)'));
  assert.ok(show.indexOf(confirm)>show.indexOf('ShowWindow(hwnd, showCmd);') && show.includes('ShowWindow(hwnd, showCmd);'),
    'Confirmation must run after showing the actual window');
  assert.match(body('bringToFront'),/focusPrepareSummonSession\(&mouseSummonTicket, outsideSteamFse\)[\s\S]*?showWindowAnimated\([^;]*?committed, mouseSummonTicket\);/);
  assert.match(show,/g_desktopMouseDeferredSummon\s*=\s*\{hwnd,mouseSummonTicket,mouseSuspend\}/,
    'A deferred ordinary show must retain the original summon ticket and suspend serial');
  assert.match(body('reconcileRuntimeWebViewReveal'),/showWindowAnimated\([^;]*?work->mouseSummon.ticket, work->mouseSummon.suspend\);/);
  assert.match(body('finalizeWebViewRenderReady'),/showWindowAnimated\([^;]*?mouseSummon.ticket, mouseSummon.suspend\);/);
  assert.match(body('hideWindowAnimated'),/g_desktopMouseDeferredSummon = \{\};/);
  const defer = show.match(/        if \(mouseSummonTicket && mouseSummonTicket == g_desktopMouseSummonTicket\)\n            g_desktopMouseDeferredSummon = \{hwnd,mouseSummonTicket,mouseSuspend\};/)?.[0];
  assert.ok(defer,'A stale deferred show cannot overwrite a newer summon');
  write('show-defer',defer);
  write('show-confirm',confirm);

  const preamble=calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat');
  const cmd=path.join(out,'compile.cmd'),exe=path.join(out,'test.exe');
  fs.writeFileSync(cmd,preamble+`cl /nologo /W4 /std:c++20 /utf-8 /EHsc /O2 /I"${out}" /I"${root}/native" /I"${root}/deps/json" "${root}/tools/desktop_mouse_ordinary_window_selftest.cpp" /Fo"${out}/test.obj" /Fe"${exe}" user32.lib\r\nexit /b %errorlevel%\r\n`);
  const options={cwd:out,encoding:'utf8',windowsHide:true,timeout:90000,env:desktopMouseFixtureEnv(out)};
  const build=spawnSync('cmd.exe',['/d','/c',cmd],options);
  fs.writeFileSync(path.join(out,'compile.log'),(build.stdout??'')+(build.stderr??''));
  assert.equal(build.status,0,build.error?.message??((build.stdout??'')+(build.stderr??'')));
  const retire=pinMouseBuild(out);
  const run=spawnSync(exe,[],{...options,timeout:15000});
  fs.writeFileSync(path.join(out,'run.log'),(run.stdout??'')+(run.stderr??''));
  assert.equal(run.status,0,run.error?.message??run.stderr);
  retire();
  console.log(run.stdout.trimEnd());
});
