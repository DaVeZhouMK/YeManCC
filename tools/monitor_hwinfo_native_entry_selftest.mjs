// Run the current compatibility BAT against a disposable argv-capture image.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { withHwinfoFixtureOutput } from './fixtures/hwinfo_fixture_output.mjs';

withHwinfoFixtureOutput(undefined, 'native-entry', (out, childEnv) => {
    const root = process.cwd();
    const source = path.join(root, 'PowerControl', 'YeManHWiNFO.bat');
    const sourceBytes = fs.readFileSync(source);
    assert.ok(!/powershell|\.ps1/i.test(sourceBytes.toString('utf8')));
    const sandbox = path.join(out, 'SOFT & test! (entry)');
    const power = path.join(sandbox, 'PowerControl');
    const app = path.join(sandbox, 'YeManCC');
    fs.mkdirSync(power, { recursive: true });
    fs.mkdirSync(app);
    const wrapper = path.join(power, 'YeManHWiNFO.bat');
    fs.writeFileSync(wrapper, sourceBytes);
    const cmd = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
    function invoke(command, env, timeout) {
        const child = spawnSync(cmd, ['/d', '/v:off', '/s', '/c', command], {
            cwd: sandbox, env, windowsHide: true, windowsVerbatimArguments: true,
            encoding: 'utf8', timeout, maxBuffer: 3e6,
        });
        if (child.error) throw child.error;
        assert.equal(child.signal, null);
        return child;
    }
    const nested = path.join(app, 'YeManCC.exe');
    const flat = path.join(sandbox, 'YeManCC.exe');
    const build = path.join(out, 'compile.bat');
    fs.writeFileSync(build, [
        '@echo off',
        'call "C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Auxiliary\\Build\\vcvars64.bat" >nul',
        'if errorlevel 1 exit /b %ERRORLEVEL%',
        `cl /nologo /std:c++20 /EHsc /utf-8 /MT /O2 /DUNICODE /D_UNICODE "${path.join(root, 'tools', 'monitor_hwinfo_native_bat_fixture.cpp')}" /Fo"${path.join(out, 'capture.obj')}" /Fe"${nested}"`,
        'exit /b %ERRORLEVEL%', '',
    ].join('\r\n'));
    const compilation = invoke(`""${build}""`, childEnv, 60000);
    assert.equal(compilation.status, 0, compilation.stdout + compilation.stderr);

    const cases = [];
    function test(name, args, exit, expectedArgv, helperExit = 23) {
        const log = path.join(out, 'argv.json');
        assert.ok(!fs.existsSync(log));
        const command = `""${wrapper}"${args.map(arg => ` "${arg}"`).join('')}"`;
        const r = invoke(command, { ...childEnv, YMCC_HWINFO_BAT_FIXTURE: log, YMCC_HWINFO_BAT_FIXTURE_RC: String(helperExit) }, 10000);
        assert.equal(r.status, exit, `${name}: ${r.stdout}${r.stderr}`);
        assert.deepEqual(fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')) : null, expectedArgv, name);
        if (expectedArgv) fs.unlinkSync(log);
        cases.push(name);
    }
    const argv = (mode, period) => ['--hwinfo-manage', mode, '--period', period, '--power-control', power + '\\.'];
    for (const mode of ['start', 'restart', 'ReStArT', 'unexpected']) {
        for (const period of [null, '0', '1000', '1500', '2000', '3000']) {
            const args = period === null ? [mode] : [mode, period];
            test(`${mode} / ${period ?? 'default'}`, args, 23, argv(mode.toLowerCase() === 'restart' ? 'restart' : 'start', period ?? '0'));
        }
    }
    test('no arguments default to start', [], 23, argv('start', '0'));
    for (const period of ['500', '999', '3001', '5000', '60000', '-1', 'bad', '1000.0', '1001', ' 1000', '1000 ', '1500 & echo fake']) {
        test(`reject period ${JSON.stringify(period)}`, ['restart', period], 8, null);
    }
    for (const rc of [0, 6, 7, 8, 11, 12, 13, 14, 16]) {
        test(`propagate helper exit ${rc}`, ['restart', '2000'], rc, argv('restart', '2000'), rc);
    }
    fs.renameSync(nested, flat);
    test('flat compatibility layout', ['restart', '1500'], 23, argv('restart', '1500'));
    fs.unlinkSync(flat);
    test('no helper image in either layout', ['restart', '1500'], 2, null);
    assert.deepEqual(fs.readFileSync(source), sourceBytes, 'BAT changed during test');
    console.log(JSON.stringify({ ok: true, checks: cases.length, sourceSha256: crypto.createHash('sha256').update(sourceBytes).digest('hex'), realProductInvoked: false }));
});
