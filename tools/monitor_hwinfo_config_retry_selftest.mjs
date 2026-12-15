import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { withHwinfoFixtureOutput } from './fixtures/hwinfo_fixture_output.mjs';

assert.equal(process.argv.length, 2, 'HWiNFO retry fixture takes no arguments');
withHwinfoFixtureOutput(undefined, 'config-retry', (out, env) => {
    const root = process.cwd().replaceAll('\\', '/');
    const headerPath = path.join(root, 'native/monitor_hwinfo_manager.h');
    const commitPath = path.join(root, 'native/monitor_hwinfo_config_commit.h');
    const fixturePath = path.join(root, 'tools/monitor_hwinfo_config_retry_selftest.cpp');
    const inputs = [headerPath, commitPath, fixturePath].map(file => [file, fs.readFileSync(file)]);
    const header = inputs[0][1].toString('utf8');
    const start = header.indexOf('    void configure(const std::wstring&,const Request&request){');
    const end = header.indexOf('    std::string sensorBudget(', start);
    assert(start >= 0 && end > start, 'production configure boundaries changed');
    const body = header.slice(start, end);
    const fixture = inputs[2][1].toString('utf8');
    assert(body.includes('commitConfiguration(previous,plan') && fixture.split(' // YMCC_CONFIGURE_BODY').length === 2);
    fs.writeFileSync(`${out}/after.cpp`, fixture
        .replace('"../native/monitor_hwinfo_manager.h"', '"monitor_hwinfo_manager.h"')
        .replace(' // YMCC_CONFIGURE_BODY', body));

    const batch = `${out}/after.bat`;
    fs.writeFileSync(batch, `@echo off\r\ncall "C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat" >nul\r\nif errorlevel 1 exit /b %ERRORLEVEL%\r\ncl /nologo /std:c++20 /EHsc /utf-8 /MT /O2 /DUNICODE /D_UNICODE /I"${root}/native" "${out}/after.cpp" /Fo"${out}/after.obj" /Fe"${out}/after.exe" /link advapi32.lib shell32.lib\r\nexit /b %ERRORLEVEL%\r\n`);
    for (const key of Object.keys(env)) {
        if (/^(CL|_CL_|LINK|_LINK_|LIBPATH|VSCMD_DEBUG)$/i.test(key)) delete env[key];
    }
    const options = { cwd: out, env, windowsHide: true, encoding: 'utf8', maxBuffer: 3e6 };
    const check = (result, stage) => {
        if (result.error) throw result.error;
        assert.equal(result.status, 0, `${stage}\n${result.stdout ?? ''}${result.stderr ?? ''}`);
    };
    check(spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `""${batch}""`],
        { ...options, windowsVerbatimArguments: true, timeout: 60000 }), 'compile');
    const resultFile = `${out}/result.json`;
    const execution = spawnSync(`${out}/after.exe`, [`${out}/fixture-files`, resultFile],
        { ...options, timeout: 15000 });
    const result = fs.existsSync(resultFile) ? JSON.parse(fs.readFileSync(resultFile)) : null;
    const receipts = result?.cases ?? [];
    const changedInputs = inputs.filter(([file, bytes]) => !fs.readFileSync(file).equals(bytes)).map(([file]) => file);
    const ok = !execution.error && execution.status === 0 && result?.ok === true &&
        receipts.length > 0 && receipts.every(test => test.ok === true) && changedInputs.length === 0;
    console.log(JSON.stringify({ ok, cases: receipts.length, scope: result?.scope, receipts,
        exitCode: execution.status, signal: execution.signal, changedInputs,
        configureBodySha256: createHash('sha256').update(body).digest('hex') }));
    check(execution, 'run');
    assert.deepEqual(changedInputs, [], 'fixture source changed');
    assert(ok, 'HWiNFO config retry returned missing or failing case receipts');
}, { logCleanup: console.error });
