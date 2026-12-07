import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {calibrationToolchainPreamble} from '../fixtures/hc_reviewed_calibration/toolchain.mjs';
import {withDesktopMouseFixtureOutput,desktopMouseFixtureEnv} from '../fixtures/desktop_mouse_fixture_output.mjs';

const root=path.resolve(import.meta.dirname,'../..');
const evidence='G:/YeManCC-Work/Testing/YMCC/Evidence/YmccPeakIndex-20261201';
assert.ok(!Object.keys(process.env).some(key=>/^WEBVIEW2_/i.test(key)),'Refusing WebView2 launch overrides');
assert.equal(createHash('sha256').update(fs.readFileSync(path.join(evidence,'PrivateStartupBoundedJob.h'))).digest('hex'),
    '986b2b4057d4e992d26b2fcd8a6a0b86089b901d4e2e63e463ce80f14533ce34');
const space=fs.statfsSync('G:/');
assert.ok(space.bavail*space.bsize>=50*1024**3,'G: below the fixture capacity threshold');
withDesktopMouseFixtureOutput(root,undefined,'wc-',out=>{
    const build=path.join(out,'build.cmd'),exe=path.join(out,'test.exe'),sdk=root+'/deps/webview2/build/native';
    fs.writeFileSync(build,calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat')+
        `cl /nologo /std:c++20 /EHsc /utf-8 /W4 /WX /O2 /MD /I"${root}/native" /I"${sdk}/include" /I"${evidence}" "${root}/tools/cpu-optimization/Test-WebViewCompositionAttach.cpp" /Fo"${out}/test.obj" /Fe"${exe}" /link "${sdk}/x64/WebView2LoaderStatic.lib" user32.lib ole32.lib oleaut32.lib version.lib shlwapi.lib advapi32.lib\r\nexit /b %errorlevel%\r\n`);
    const opts={cwd:out,env:desktopMouseFixtureEnv(out),encoding:'utf8',windowsHide:true,timeout:90000};
    const buildResult=spawnSync('cmd.exe',['/d','/c',build],opts);
    assert.equal(buildResult.status,0,(buildResult.stdout??'')+(buildResult.stderr??''));
    const result=spawnSync(exe,[out],opts);
    process.stdout.write(result.stdout??'');
    assert.equal(result.status,0,JSON.stringify({exit:result.status,stderr:result.stderr,error:result.error?.message}));
});
