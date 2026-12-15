// Native source projection. Uses model ports, not a live game or audio device.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootFixtureChildEnvironment, createBootFileScratch, displayOwnerDirectory } from './boot_modes_fixture/harness.mjs';
import { calibrationToolchainPreamble, makeFreshCalibrationFixtureOutput } from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import { extract } from './fixtures/legion_motion_consumer/extract_main.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2), options = new Map();
for (let i = 0; i < args.length; i += 2) {
    const [flag, value] = args.slice(i, i + 2);
    assert(['--ref', '--out-dir'].includes(flag) && value && !value.startsWith('--') && !options.has(flag),
        'Use [--ref <git revision>] [--out-dir <fresh evidence directory>]');
    options.set(flag, value);
}
const requestedRef = options.get('--ref');
const destination = options.get('--out-dir');
const explicit = destination && displayOwnerDirectory(destination);
const git = (...args) => execFileSync('git', args, { cwd: root, maxBuffer: 16 * 1024 * 1024 });
const revision = requestedRef && git('rev-parse', '--verify', requestedRef + '^{commit}').toString().trim();
const scratch = explicit ? null : createBootFileScratch();
try {
    const out = explicit ? makeFreshCalibrationFixtureOutput('G:/YeManCC-Work', explicit) : scratch.root;
    console.log(explicit ? 'Evidence:' : 'Temporary fixture output:', out);
    process.exitCode = runFixture(out);
} finally {
    scratch?.remove();
}

function runFixture(out) {
    const inputs = {};
    const sha = bytes => createHash('sha256').update(bytes).digest('hex');
    const read = (file, snapshot) => {
        const bytes = revision && file.startsWith('native/') ? git('show', revision + ':' + file)
            : fs.readFileSync(path.join(root, file));
        inputs[file] = sha(bytes);
        if (snapshot) fs.writeFileSync(path.join(out, snapshot), bytes);
        return bytes.toString('utf8');
    };
    const main = read('native/main.cpp');
    const surface = read('native/game_overlay_surface.h');
    const processControl = read('native/game_process_control.h');
    const blocks = {};
    const take = (source, name, kind) => {
        const { code, ...entry } = extract(source, name, kind);
        blocks[name] = entry;
        return code;
    };
    const identities = ['identityArguments', 'resumedIdentity'].map(name => take(processControl, name));
    const stickyHandoff = main.includes('g_quickGameHandoff = QuickGameHandoff{pid, birth, presentation, power, resume, std::move(admission)}');
    const consumers = ['gameOverlayStop', 'focusClearSession', 'sgManualResumePowerStamp', 'sgQuickGamePresentationCurrent',
        'sgHideQuickGameUi', 'sgQueueQuickGameHandoff'].map(name => take(main, name));
    if (stickyHandoff) consumers.push(...['sgQueueQuickPauseLanding', 'sgQuickGameMinimizeWorker',
        'sgQuickGameMinimizeStillRunning', 'sgQuickGameWindowTick'].map(name => take(main, name)));
    const close = [...surface.matchAll(/(?<=\}\s*else\{\r?\n)(?:[ \t]*\/\/[^\r\n]*\r?\n)*(?:[ \t]*g_gameOverlayPanel\.hide\(\);\r?\n)?[ \t]*const auto cause = std::string_view\(reason \? reason : ""\);[\s\S]*?(?=\r?\n[ \t]*\}\r?\n[ \t]*\/\/ Publish semantic ownership)/g)];
    assert.equal(close.length, 1, 'Expected the independent surface close branch');
    blocks.surfaceClose = {sha256: sha(close[0][0]), startLine: surface.slice(0, close[0].index).split('\n').length};
    fs.writeFileSync(path.join(out, 'production.inc'), [
        ...(close[0][0].includes('g_gameOverlayPanel.hide();') ? ['#define FIXTURE_CLOSE_HIDES_PANEL 1'] : []),
        ...(stickyHandoff ? ['#define FIXTURE_STICKY_HANDOFF 1'] : []),
        take(main, 'QuickGameHandoff', 'struct'), 'static std::optional<QuickGameHandoff> g_quickGameHandoff;',
        ...(stickyHandoff ? [take(main, 'QuickGameMinimizeJob', 'struct'),
            'static HANDLE g_quickGameMinimizeThread;', 'static HWND g_quickGameWindow;',
            'static ULONGLONG g_quickGameWindowDeadline, g_quickGameWindowRetryAt;',
            'static std::optional<QuickGameHandoff> g_quickGameWindowPending;'] : []),
        'namespace GameProcessControl {', ...identities, '}', take(surface, 'gameOverlayMainPresented'),
        'static void surfaceClose(HWND display, const Binding* returnBinding, const char* reason) {', close[0][0], '}',
        ...consumers,
    ].join('\n'));
    for (const file of ['native/presentation_power_scope.h', 'native/sleep_power_observation.h', 'native/sleep_power_state.h',
        'deps/json/json.hpp', 'tools/fixtures/quick_game_overlay_dismiss.cpp']) read(file, path.basename(file));
    if (stickyHandoff) read('native/quick_pause_landing.h', 'quick_pause_landing.h');
    fs.writeFileSync(path.join(out, 'inputs.json'), JSON.stringify({ revision: revision || 'working tree', inputs, blocks }, null, 2));
    const vcvars = path.join(process.env['ProgramFiles(x86)'], 'Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat');
    const compilerArgs = ['/nologo', '/std:c++20', '/EHsc', '/W4', '/WX', '/utf-8', '/MT', 'quick_game_overlay_dismiss.cpp', '/Fe:fixture.exe', '/sourceDependencies', 'dependencies.json'];
    const offlineCl = process.env.YMCC_OFFLINE_CL;
    if (!offlineCl) fs.writeFileSync(path.join(out, 'compile.cmd'), calibrationToolchainPreamble(vcvars) +
        'cl ' + compilerArgs.join(' ') + '\r\nexit /b %errorlevel%\r\n');
    const run = (command, args, log) => {
        const env = bootFixtureChildEnvironment(out, Object.fromEntries(Object.entries(process.env)
            .filter(([name]) => name.toUpperCase() !== 'VSCMD_SKIP_SENDTELEMETRY')));
        env.VSCMD_SKIP_SENDTELEMETRY = '1';
        const result = spawnSync(command, args, { cwd: out, env, encoding: 'utf8', windowsHide: true, timeout: 90000 });
        const text = (result.stdout || '') + (result.stderr || '');
        fs.writeFileSync(path.join(out, log), text);
        process.stdout.write(text);
        if (result.error) throw result.error;
        return result.status ?? 1;
    };
    const build = offlineCl ? run(offlineCl, compilerArgs, 'compile.log') : run(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'compile.cmd'], 'compile.log');
    const status = build || run(path.join(out, 'fixture.exe'), [], 'run.log');
    if (status === 0) fs.unlinkSync(path.join(out, 'quick_game_overlay_dismiss.obj'));
    return status;
}
