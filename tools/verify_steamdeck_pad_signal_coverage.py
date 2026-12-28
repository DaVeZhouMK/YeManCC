#!/usr/bin/env python3
"""Offline production-decoder regressions and mutation controls; never starts Host/SDK.

Default output is disposable. Use --output-dir for a fresh managed evidence directory.
Optional --baseline-dir points to this run's frozen before/ tree. Its approved
1.12.0 observer is compiled against FakeSdk; no dependency DLL is loaded.
"""
from pathlib import Path
import argparse
import datetime
import hashlib
import json
import os
import re
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
WORKSPACE = ROOT.parents[2]
DOTNET = str(WORKSPACE / 'Environment/Toolchains/dotnet-sdk/10.0.400/dotnet.exe')
SUB = 'InputHost/SteamDeckPadSubmissionEvidence.cs'
CACHE = 'InputHost/SteamDeckPadReportObservation.cs'
OBSERVER = 'InputHost/UsbipTransportObservation.cs'
SUB_TEST = 'tools/steamdeck_pad_submission_selftest.cs'
CACHE_TEST = 'tools/steamdeck_pad_report_observation_selftest.cs'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def changed(text, old, new):
    if text.count(old) != 1:
        raise RuntimeError(f'Mutation anchor changed: {old!r}')
    return text.replace(old, new, 1)


# Sorted case-name fingerprints keep the complete reviewed matrix without
# retaining duplicate reports. Review changed names and failure sets together.
SUITES = {
    'submission': (180, '47127de2dae8577ce6fad3c1f12f7b4ef52fe3ae838c6773de008bab92849c83'),
    'cached': (169, '3c6bdaa21e027f4c27bdf5069aa21426679accff88b168ea46ac01ebc114eb72'),
}
EXPECTED_FAILURES = {
    'no-button-word-edge': (65, '81360253b39c111302d60298bff10e1b98bd3a2977a0a698526ae0f95618424f'),
    'no-stick-class-edge': (13, '3af54d3619234b089f6ddef53e2b75634770a717b0424a455a01fdbfd1b76f25'),
    'no-IMU-component-edge': (20, 'a2d0b543200c3d8e9a0394b094a70a4d14dc56fe3dd8e4a9ff5fffccf2b5f4cf'),
    'IMU-six-components-only': (10, '62b72d82c23a4cb34ac9fd7dc20bf0d7b71af7f545e25b91f81b4eaa876e7259'),
    'no-pressure-zero-edge': (4, '0432a32d49575fbc2c0f17167a34cdf7f7af39fae57f9eb33a311caa81d0d288'),
    'no-pressure-domain-edge': (3, 'c90602c6482853ac9666e32a25f80febbc1ec050fd267b4d6f16834e53533047'),
    'no-inactive-residue-edge': (1, 'b87e0accab0d5a7f118156bff9b8b68b9cdb3f10e84d34bb54fc1fba230fd559'),
    'stick-deadzone-upper-exclusive': (5, '735caada1e57d8ef007c553985ae954f85c1647dcde14e95c535482636b9da5a'),
    'cached-stick-offset-swapped': (6, 'e2e7659880e50bb32d6b69a81a676c41b62ad3e28d34acf86c3c9323951112ea'),
    'cached-truncated-button-word': (36, 'ebed04f1b8cbdbb853bcbc6adc0d7b8adad1b8ae6d1048cdd34adc8241c44402'),
    'cached-six-IMU-components': (15, '9c4cc8de8c32c233c1946c61d91906183b0188d41883a9cb40ef8bf35dee7999'),
    'cached-wrong-trigger-bit': (2, '853f5699e66714cf7894f69f92a8d2092546fd707cda8284f66b5d3a7e3fbb24'),
}


def validate_cases(name, kind, result, negative, exit_code):
    def signature(names):
        return len(names), sha('\n'.join(sorted(names)).encode())
    rows = result['cases']
    if not isinstance(rows, list) or any(type(c['ok']) is not bool or not isinstance(c['name'], str)
                                         or not c['name'].isprintable() for c in rows):
        raise ValueError(f'{name}: invalid case record')
    names = [c['name'] for c in rows]
    if (type(result['checks']) is not int or result['checks'] != len(set(names))
            or signature(names) != SUITES[kind] or len(names) != result['checks']):
        raise ValueError(f'{name}: incomplete or changed check inventory')
    counters = ('actualSdkOrDeviceCalls',) if kind == 'submission' else ('actualControllersCreated', 'actualDeviceReads')
    if (any(type(result.get(k)) is not int or result[k] != 0 for k in counters)
            or (kind == 'cached' and result.get('actualSdkLoaded') is not False)
            or result.get('fieldFlickerVerified') is not False):
        raise ValueError(f'{name}: invalid offline evidence')
    failures = [c['name'] for c in rows if not c['ok']]
    expected = EXPECTED_FAILURES[name] if negative else signature([])
    accepted = (result['ok'] is (not negative) and exit_code == (3 if negative else 0)
                and signature(failures) == expected)
    return failures, accepted


def run_probe(out, name, kind, frozen, mutation=None, observer=None, *, retain=True):
    work = out / name
    work.mkdir()
    rels = [SUB, SUB_TEST] if kind == 'submission' else [CACHE, CACHE_TEST, OBSERVER]
    identities = []
    for rel in rels:
        data = observer if rel == OBSERVER and observer is not None else frozen[rel]
        if mutation and rel == (SUB if kind == 'submission' else CACHE):
            data = mutation(data.decode('utf-8-sig')).encode('utf-8')
        (work / Path(rel).name).write_bytes(data)
        identities.append({'path': rel, 'compiledSha256': sha(data), 'productionSha256': sha(frozen[rel]),
                           'mutated': rel == (SUB if kind == 'submission' else CACHE) and mutation is not None})
    defines = '<DefineConstants>USBIP_OBSERVER_FIXTURE</DefineConstants>' if kind == 'cached' else ''
    (work / 'Probe.csproj').write_text('<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup>'
        '<OutputType>Exe</OutputType><TargetFramework>net10.0-windows</TargetFramework>'
        '<ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable>'
        '<UseSharedCompilation>false</UseSharedCompilation><NuGetAudit>false</NuGetAudit>'
        + defines + '</PropertyGroup></Project>\n', encoding='utf-8')
    (work / 'NuGet.Config').write_text('<configuration><packageSources><clear /></packageSources></configuration>\n', encoding='utf-8')
    env = dict(os.environ, DOTNET_CLI_TELEMETRY_OPTOUT='1', DOTNET_NOLOGO='1',
               DOTNET_GENERATE_ASPNET_CERTIFICATE='false')
    build = subprocess.run([DOTNET, 'build', 'Probe.csproj', '-c', 'Release', '--nologo'],
        cwd=work, env=env, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=60)
    if retain:
        (work / 'build.log').write_text(build.stdout + build.stderr, encoding='utf-8')
    if build.returncode:
        raise RuntimeError(f'{name}: compilation failed: {(build.stdout + build.stderr)[-1200:]}')
    result_path = work / 'result.json'
    run = subprocess.run([DOTNET, str(work / 'bin/Release/net10.0-windows/Probe.dll'), str(result_path) if retain else '--stdout'],
        cwd=work, env=env, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=60)
    if retain:
        (work / 'run.log').write_text(run.stdout + run.stderr, encoding='utf-8')
    result = json.loads(result_path.read_text(encoding='utf-8-sig') if retain else run.stdout)
    failures, accepted = validate_cases(name, kind, result, mutation is not None, run.returncode)
    receipt = {'name': name, 'kind': kind, 'accepted': accepted, 'mutation': mutation is not None,
               'exitCode': run.returncode, 'checks': result['checks'], 'failedCases': failures,
               'sources': identities, 'allocationWindows': result['allocationWindows'],
               'signalAllocationWindows': result.get('signalAllocationWindows'),
               'hostExecuted': False, 'actualSdkLoaded': False, 'actualDeviceReads': 0}
    if retain:
        write_json(work / 'receipt.json', receipt)
    print(name, 'PASS' if accepted else 'FAIL', f'checks={result["checks"]}', f'failures={len(failures)}', flush=True)
    if not accepted:
        raise RuntimeError(f'{name}: unexpected result: {failures}')
    return receipt


def gate_paths(frozen):
    """Check ordered statements in their own methods, not coincidental file-wide matches."""
    def ordered(file, signature, *statements):
        text = frozen[file].decode('utf-8-sig')
        match = list(re.finditer(r'^([ \t]*)' + re.escape(signature) + r'[^\n]*$', text, re.M))
        if len(match) != 1:
            raise RuntimeError(f'Gate definition changed: {signature}')
        start = match[0].end()
        end = re.search(r'^' + match[0][1] + r'\}[ \t\r]*$', text[start:], re.M)
        if not end:
            raise RuntimeError(f'Gate boundary changed: {signature}')
        body = re.sub(r'//[^\n]*|/\*.*?\*/', '', text[start:start+end.start()], flags=re.S)
        offset = 0
        for statement in statements:
            pos = body.find(statement, offset)
            if pos < 0:
                raise RuntimeError(f'Gate order changed in {signature}: {statement}')
            offset = pos + len(statement)
    ordered('native/main.cpp', 'static void domainLogsLoadConfig() {',
            'bool primaryRead = false;',
            'ymSettingsFields("domainLogs", {"virtual"}, &primaryRead);',
            'const bool selectedOn = logSettingExplicitlyEnabled(section, "virtual");',
            'const bool unifiedEnabled = primaryRead && selectedOn;',
            'g_oemShortcutTrace.setGate(g_domainLogEnabled[1], unifiedEnabled);',
            'inputHostCostFlagSync();')
    ordered('native/main.cpp', 'static void inputHostCostFlagSync() {',
            'const bool enabled = g_domainLogEnabled[1].load(std::memory_order_acquire);',
            'input-host-cost-enabled.flag', 'outcome.store(syncDiagnosticHostFlag(flag, enabled),')
    ordered('native/main.cpp', 'static const char* syncDiagnosticHostFlag(',
            'if (!enabled) {', 'if (DeleteFileW(flag.c_str())) return "delete-returned";',
            'CreateFileW(flag.c_str()', 'FILE_FLAG_OPEN_REPARSE_POINT', 'info.nNumberOfLinks != 1',
            'SetEndOfFile(file)', 'WriteFile(file, "enabled", 7, &written, nullptr)', 'CloseHandle(file)')
    program = 'InputHost/Program.cs'
    ordered(program, 'public HostSession(', '_msiCostDeferredRequested = true;',
            'if (_msiCostDeferredRequested)', '_msiCostDiagnostics = new(_costFlagEnabled, CostStateDir,')
    ordered(program, 'private void MaybeEmitCostWindow()', 'if (windowMs < 1000) return;',
            'if (_msiCostDeferredRequested)', 'QueueMsiCostWindow(now, windowMs);', 'return;',
            '_costFlagEnabled = CostLoggingRequestedByFlag();')
    ordered(program, 'private void QueueMsiCostWindow(',
            '_costFlagEnabled = diagnostic?.LoggingEnabled ?? false;', 'if (diagnostic is null) return;',
            'if (diagnostic.TryRejectBeforeSnapshot()) return;', 'diagnostic.TryRecord(new(',
            'PadCaptureGate = _costFlagEnabled,',
            'SteamDeckPadSubmissions = _costFlagEnabled && _tuple?.Persona == "steamdeck"',
            '? ScreenPadSubmissionEvidence.Capture() : null,')
    worker = 'InputHost/MsiCostWindowDiagnostics.cs'
    ordered(worker, 'internal static bool ReadFlag(string stateDir)',
            'if (!File.Exists(flag)) return false;', 'const int limit = 4096;',
            'FileShare.ReadWrite | FileShare.Delete', 'input.ReadAtLeast(bytes, bytes.Length,',
            'if (count > limit) return false;', 'encoding.GetString(raw[skip..]).Trim()')
    for method, sink in [('private void ConsumeWindow(', 'var runtime = _readRuntime();'),
                         ('private void ConsumeWorkItem(', '_writeSignalLog!(')]:
        ordered(worker, method, 'var enabled = _readFlag();',
                'Volatile.Write(ref _loggingEnabled, enabled ? 1 : 0);',
                'if (!enabled)', 'ResetRuntimeBaseline();', 'return;', sink)


def gate_audit(out, frozen, *, retain=True):
    gate_paths(frozen)
    patterns = {
        'InputHost/ScreenTouchpadReport.cs': [
            'bool observePadData = false', 'controller.SubmitRawReport(report);',
            'ScreenPadSubmissionEvidence.Record(observePadData, report,'],
        'InputHost/Program.cs': [
            'private bool _costFlagEnabled = CostLoggingRequestedByFlag();',
            'SubmitSteamDeckWithScreenPads(_controller, profile, envelope, _costFlagEnabled, signalSession: this, signalCause: envelope)',
            'SubmitSteamDeckWithScreenPads(_controller, profile, neutral, _costFlagEnabled, isNeutralCommand: true,',
            'signalSession: this, signalCause: diagnosticEnvelope, signalReason: diagnosticReason)',
            'return MsiCostWindowDiagnostics.ReadFlag(CostStateDir);',
            'if (_msiCostDeferredRequested) MaybeEmitCostWindow();',
            'if (windowMs < 1000) return;',
            '_costFlagEnabled = CostLoggingRequestedByFlag();',
            '_costFlagEnabled = diagnostic?.LoggingEnabled ?? false;',
            'steamDeckPadSubmissions = _tuple?.Persona == "steamdeck" ? ScreenPadSubmissionEvidence.Capture() : null,',
            'SteamDeckPadSubmissions = _costFlagEnabled && _tuple?.Persona == "steamdeck"',
            'if (!loggingRequested || !_assetVerified || _tuple?.Persona != "steamdeck") return null;',
            'CaptureUsbipTransportSafely(phase, CostLoggingRequestedByFlag())'],
        'InputHost/MsiCostWindowDiagnostics.cs': [
            'var enabled = _readFlag();', 'Volatile.Write(ref _loggingEnabled, enabled ? 1 : 0);',
            'steamDeckPadSubmissions = window.SteamDeckPadSubmissions,'],
        'native/main.cpp': [
            'static void inputHostCostFlagSync() {',
            'outcome.store(syncDiagnosticHostFlag(flag, enabled), std::memory_order_relaxed);',
            'ymSettingsFields("domainLogs", {"virtual"}, &primaryRead);',
            'const bool selectedOn = logSettingExplicitlyEnabled(section, "virtual");',
            'const bool unifiedEnabled = primaryRead && selectedOn;',
            'inputHostCostFlagSync();',
            'addFile(dataDir + L"\\\\input-host-cost.log");']}
    evidence = []
    for rel, anchors in patterns.items():
        text = frozen[rel].decode('utf-8-sig')
        hits = []
        for anchor in anchors:
            # Match actual C++ literal: two backslashes in source.
            if anchor not in text:
                raise RuntimeError(f'Gating source anchor changed: {rel}: {anchor}')
            line = text[:text.index(anchor)].count('\n') + 1
            hits.append({'line': line, 'source': anchor})
        evidence.append({'path': rel, 'sha256': sha(frozen[rel]), 'anchors': hits})
    program = frozen['InputHost/Program.cs'].decode('utf-8-sig')
    off = re.search(r'private void RecordCostFrame\(long submitUs, bool rejected\)\s*\{\s*'
                    r'if \(!_costFlagEnabled\)\s*\{\s*(?://[^\n]*\n\s*)*'
                    r'if \(_msiCostDeferredRequested\) MaybeEmitCostWindow\(\);\s*return;\s*\}', program)
    if not off:
        raise RuntimeError('Off-gate refresh branch changed; re-audit manually')
    screen = frozen['InputHost/ScreenTouchpadReport.cs'].decode('utf-8-sig')
    if screen.index('controller.SubmitRawReport(report);') >= screen.index('ScreenPadSubmissionEvidence.Record(observePadData, report,'):
        raise RuntimeError('Submission observer moved before successful API return')
    audit = {'kind': 'static-production-source-audit; no Host/SDK or flag I/O executed', 'sources': evidence,
        'successfulApiReturnPrecedesRecord': True, 'frameAndNeutralPassCostFlag': True,
        'flagAuthority': 'Startup requires primary domainLogs.virtual=true; off requests flag removal, not proof of removal or Host observation.',
        'hostSessionPath': 'Deferred requested for all personas including Steam Deck. Worker construction may fail; a missing worker clears the producer gate at the next due window.',
        'defaultNormalUseCollectsHostSignalHistory': False,
        'offRecordBehavior': 'No decode/count/edge; clears latest/continuity; retains historical ring until Reset.',
        'enabledBehavior': 'Every successful Host API return decoded; ring holds finite edges; export on existing ~1Hz cost window.',
        'offToOnSynchronous': 'Inactive branch under current HostSession constructor; not evidence that a Steam Deck session must restart.',
        'offToOnDeferredMsi': 'Off frames reach MaybeEmitCostWindow. Worker publishes flag reads from consumed cost windows or signal work. A later due producer window copies LoggingEnabled before snapshot admission. No strict latency bound.',
        'onToOff': 'Sampling follows cached gate until flag refresh; after next disabled Record latest/continuity clear. No historical backfill.',
        'cachedObservation': 'Cost window/lifecycle only; also gated; not per-report history or Steam receipt.',
        'exportGap': 'Ordinary export copies existing input-host-cost.log; it does not enable Host recording or recover off-gate history.',
        'controlGatingChanged': False}
    if retain:
        write_json(out / 'GATING-AUDIT.json', audit)
    return audit


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output-dir', type=Path)
    parser.add_argument('--baseline-dir', type=Path)
    args = parser.parse_args()
    node = WORKSPACE / 'Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe'
    baseline = args.baseline_dir.resolve(strict=True) if args.baseline_dir else None
    if baseline and not baseline.is_relative_to(WORKSPACE):
        parser.error('Baseline must be in the workspace')
    return subprocess.call([node, ROOT / 'tools/steamdeck_signal_coverage_fixture.mjs',
                            sys.executable, str(args.output_dir.absolute()) if args.output_dir else '',
                            str(baseline or '')], cwd=ROOT)


def verify(out, baseline, *, retain=True):
    def probe(name, kind, *args, **kwargs):
        if retain:
            return run_probe(out, name, kind, frozen, *args, **kwargs)
        with TemporaryDirectory(dir=out, prefix='case-') as temp:
            receipt = run_probe(Path(temp), name, kind, frozen, *args, retain=False, **kwargs)
            size = sum(p.stat().st_size for p in Path(temp).rglob('*') if p.is_file())
        print(f'{name} reclaimedCaseBytes={size}', flush=True)
        return receipt
    rels = [SUB, CACHE, SUB_TEST, CACHE_TEST, OBSERVER, 'InputHost/ScreenTouchpadReport.cs',
            'InputHost/Program.cs', 'InputHost/MsiCostWindowDiagnostics.cs', 'native/main.cpp',
            'InputHost/YeManInputHost.csproj', 'deps/hidmaestro/dependency-lock.json',
            'tools/verify_steamdeck_pad_signal_coverage.py']
    frozen = {rel: (ROOT / rel).read_bytes() for rel in rels}
    for rel, data in (frozen.items() if retain else ()):
        dst = out / 'source' / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_bytes(data)
    result = {'startedAtUtc': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'ok': False,
        'hostExecuted': False, 'actualSdkLoaded': False, 'devicePathExecuted': False,
        'steamConsumptionProven': False, 'profiles': [], 'negativeControls': []}
    try:
        audit = gate_audit(out, frozen, retain=retain)
        result['defaultNormalUseCollectsHostSignalHistory'] = audit['defaultNormalUseCollectsHostSignalHistory']
        result['profiles'].append(probe('submission-release', 'submission'))
        result['profiles'].append(probe('cached-current-observer', 'cached'))
        if baseline:
            observer = (baseline / OBSERVER).resolve(strict=True)
            if not observer.is_relative_to(baseline):
                raise ValueError('Redirected baseline observer')
            original_observer = observer.read_bytes()
            result['profiles'].append(probe('cached-frozen-1.12-observer', 'cached', observer=original_observer))
        mutants = [
            ('no-button-word-edge', 'submission', lambda s: changed(s, 'bits != _previous.ButtonBits || ', '')),
            ('no-stick-class-edge', 'submission', lambda s: changed(s, 'row.StickClassBits != _previous.StickClassBits || ', '')),
            ('no-IMU-component-edge', 'submission', lambda s: changed(s, 'row.ImuNonzeroMask != _previous.ImuNonzeroMask ||', 'false ||')),
            ('IMU-six-components-only', 'submission', lambda s: changed(s, 'axis < 10;', 'axis < 6;')),
            ('no-pressure-zero-edge', 'submission', lambda s: changed(s, 'row.PressureNonzeroMask != _previous.PressureNonzeroMask || ', '')),
            ('no-pressure-domain-edge', 'submission', lambda s: changed(s, 'row.PressureOutOfRangeMask != _previous.PressureOutOfRangeMask ||', 'false ||')),
            ('no-inactive-residue-edge', 'submission', lambda s: changed(s, 'row.InactivePadDataMask != _previous.InactivePadDataMask ||', 'false ||')),
            ('stick-deadzone-upper-exclusive', 'submission', lambda s: changed(s, '<= 4096 => 0', '< 4096 => 0')),
            ('cached-stick-offset-swapped', 'cached', lambda s: changed(s, 'LeftStickX = I16(bytes, 48), LeftStickY = I16(bytes, 50)', 'LeftStickX = I16(bytes, 50), LeftStickY = I16(bytes, 48)')),
            ('cached-truncated-button-word', 'cached', lambda s: changed(s, 'ButtonBits = bits,', 'ButtonBits = (uint)bits,')),
            ('cached-six-IMU-components', 'cached', lambda s: changed(s, 'axis < 10;', 'axis < 6;')),
            ('cached-wrong-trigger-bit', 'cached', lambda s: changed(s, 'LeftTriggerButton => ButtonBits is ulong b ? (b & (1UL << 1))', 'LeftTriggerButton => ButtonBits is ulong b ? (b & (1UL << 0))')),
        ]
        if len(mutants) != len(EXPECTED_FAILURES) or {m[0] for m in mutants} != EXPECTED_FAILURES.keys():
            raise RuntimeError('Incomplete negative controls')
        for name, kind, mutate in mutants:
            result['negativeControls'].append(probe(name, kind, mutate))
        # Changes made by a concurrent task are never silently accepted into a receipt.
        stable = [{'path': rel, 'sha256': sha(data), 'unchangedDuringRun': (ROOT / rel).read_bytes() == data}
                  for rel, data in frozen.items()]
        result['sources'] = stable
        if not all(row['unchangedDuringRun'] for row in stable):
            raise RuntimeError('A source changed during this run; preserve evidence and re-run against a fresh snapshot')
        result['ok'] = True
    finally:
        result['finishedAtUtc'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        if retain:
            write_json(out / 'VERIFICATION.json', result)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
