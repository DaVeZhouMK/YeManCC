#!/usr/bin/env python3
"""Actual READY case and complete wWinMain message loop on explicit memory ports.

Only a private cleanup thread/event are real Windows resources. The actual full
Host-local predicate and capture-return getter execute. No product Host/worker,
window or module cleanup runs. Exact reviewed raw snippets/dependencies are
required; old code and host/serial-gate deletion are executed negative controls.
Serial ownership is a memory port except in the opt-in same-process cases.
"""
from pathlib import Path
import argparse
import datetime as dt
import hashlib
import importlib.util
import json
import os
import re
import sys
sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
RUNNER = 'tools/input_host_exit_completion_gates_selftest.py'
DIRECTORY = 'tools/fixtures/input_host_exit_completion_gates/'
TEMPLATE = DIRECTORY + 'fixture.cpp.in'
CONTRACT = DIRECTORY + 'source-contract.json'
SERIAL_PORTS = DIRECTORY + 'serial_worker_ports.h'
SERIAL_HEADER = 'native/gamepad_serial_job.h'
REAL_SERIAL_CASE = 'ready:real-serial-join'
REAL_SERIAL_LOOP_CASES = [route + ':real-serial-join' for route in
                          ('no-window-loop', 'fast-completed-top', 'fast-completed-after-wait')]
SERIAL_FUNCTIONS = ('reportDiscardedMouseShortcut', 'gamepadSerialStartLocked', 'gamepadSerialSubmit',
                    'gamepadSerialStop', 'gamepadSerialExitOwnershipReleased')
ADAPTER = 'tools/input_timer_evidence_adapter_selftest.py'
AUTH = 'tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/native-tools.json'
FIXED_PROFILE = 'tools/ymcc_sim/global/controller-host-exit/tool-profile.json'
FIXED_MODULE = 'tools/input_host_exit_build_inputs.py'
DEPENDENCIES = ('native/input_host_exit_owner_runtime.h', 'native/exit_cleanup_wait.h',
                'native/input_host_exit_retirement.h', 'deps/json/json.hpp', ADAPTER, AUTH)
SOURCES = ('native/main.cpp', RUNNER, TEMPLATE, CONTRACT, *DEPENDENCIES)
GLOBAL_NAMES = ('g_exitRequested', 'g_exitReadyPosted', 'g_exitCode', 'g_exitCleanupThread',
                'g_exitCleanupCompleted', 'g_exitCleanupStage', 'g_exitBeginTick',
                'g_exitLastWaitingStage', 'g_captureExitReleased')
LEGACY_FAULTS = ('host-local-not-returned', 'capture-not-returned', 'recovery-not-returned', 'wait-failed',
                 'cleanup-thread-running', 'close-failed', 'all-returned', 'host-process-retained',
                 'host-primary-retained', 'host-server-pipe-retained', 'host-unadopted-pipe-retained',
                 'host-transport-pending', 'host-transport-unavailable', 'host-transport-throws')
LEGACY_CASES = [route + ':' + fault for route in ('ready', 'no-window-loop') for fault in LEGACY_FAULTS]
SERIAL_CASES = [route + ':serial-not-returned' for route in ('ready', 'no-window-loop')]
FAST_CASES = [route + ':' + fault for route in ('fast-completed-top', 'fast-completed-after-wait')
              for fault in ('capture-not-returned', 'host-local-not-returned', 'serial-not-returned')]
SERIAL_SELECTION = [route + ':all-returned' for route in ('ready', 'no-window-loop')] + SERIAL_CASES + [
    route + ':serial-not-returned' for route in ('fast-completed-top', 'fast-completed-after-wait')]


def selected_cases(selection):
    if selection == REAL_SERIAL_CASE:
        return [REAL_SERIAL_CASE]
    if selection == 'real-serial-loop':
        return REAL_SERIAL_LOOP_CASES
    if selection == 'all':
        return LEGACY_CASES + SERIAL_CASES + FAST_CASES
    if selection == 'legacy':
        return LEGACY_CASES
    if selection == 'serial':
        return SERIAL_SELECTION
    need(selection in SERIAL_CASES + FAST_CASES, 'Unknown exact completion-gates selection')
    return [selection]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def need(value, message):
    if not value:
        raise RuntimeError(message)


def save(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def brace_end(code, start):
    end = code.index('{', start) + 1
    depth = 1
    while depth:
        need(end < len(code), 'Unclosed actual source block')
        depth += (code[end] == '{') - (code[end] == '}')
        end += 1
    return end


def function(text, name, mask):
    code = mask(text)
    matches = list(re.finditer(r'^static[^\n;{}]*\b' + re.escape(name) +
                              r'\s*\([^;{}]*\)\s*(?:noexcept\s*)?\{', code, re.M))
    need(len(matches) == 1, 'Unique complete actual function required: ' + name)
    start = matches[0].start()
    return text[start:brace_end(code, start)]


def main_blocks(text, mask, entry_name='wWinMain'):
    code = mask(text)
    cases = list(re.finditer(r'^    case WM_APP_EXIT_READY:\s*\{', code, re.M))
    need(len(cases) == 1, 'Unique complete READY case required')
    start = cases[0].start()
    ready = text[start:brace_end(code, start)]
    loops = list(re.finditer(r'^    MSG msg\{\};\s*\n    for \(;;\) \{', code, re.M))
    need(len(loops) == 1, 'Unique complete wWinMain message loop required')
    start = loops[0].start()
    opening = code.index('for (;;)', start)
    loop = text[start:brace_end(code, opening)]
    # Bind the loop to its real containing entry point, never to a lookalike.
    wmain = list(re.finditer(r'\b' + re.escape(entry_name) + r'\s*\([^;{}]*\)\s*\{', code))
    need(len(wmain) == 1 and wmain[0].start() < start < brace_end(code, wmain[0].start()),
         'Message loop is not inside the actual complete wWinMain definition')
    return {'readyCase': ready, 'messageLoop': loop}


def capture_scope(source, mask):
    text = source['native/main.cpp'].decode('utf-8-sig')
    scope = main_blocks(text, mask)
    scope['hostLocalPredicate'] = function(source['native/input_host_exit_owner_runtime.h'].decode('utf-8-sig'),
                                           'inputHostExitLocalOwnershipReleased', mask)
    scope['capturePredicate'] = function(text, 'inputCaptureExitOwnershipReleased', mask)
    for name in GLOBAL_NAMES:
        matches = list(re.finditer(r'^static[^\n;{}]*\b' + name + r'\b[^;]*;', text, re.M))
        need(len(matches) == 1, 'Unique actual global required: ' + name)
        scope['global:' + name] = matches[0].group()
    owner_text = source['native/input_host_exit_owner_runtime.h'].decode('utf-8-sig')
    name = 'g_inputHostExitLocalReturned'
    matches = list(re.finditer(r'^static[^\n;{}]*\b' + name + r'\b[^;]*;', owner_text, re.M))
    need(len(matches) == 1, 'Unique actual Host-return flag required')
    scope['global:' + name] = matches[0].group()
    return scope


def verify_sources(source, contract, mask):
    need(contract.get('schemaVersion') == 1, 'Unknown completion-gates source contract')
    need(set(contract['dependencyHashes']) == set(DEPENDENCIES), 'Exact reviewed dependency closure required')
    for name in DEPENDENCIES:
        need(sha(source[name]) == contract['dependencyHashes'][name], 'Unreviewed dependency raw source: ' + name)
    scope = capture_scope(source, mask)
    actual = {name: sha(text.encode()) for name, text in scope.items()}
    need(actual == contract['scopeRawHashes'], 'Unreviewed complete exit case/loop/predicate/global raw source shape')
    return scope


def serial_scope(source, mask):
    text = source['native/main.cpp'].decode('utf-8-sig')
    kinds = list(re.finditer(r'^enum class SerialJobKind\s*\{[^}]+\};', mask(text), re.M))
    need(len(kinds) == 1, 'Unique actual serial job kind required')
    kind = kinds[0]
    return {'SerialJobKind': text[kind.start():kind.end()],
            **{name: function(text, name, mask) for name in SERIAL_FUNCTIONS}}


def variants(scope, historical, *, serial_only=False, host_only=False, real_serial_ready=False, real_serial_loop=False):
    current = {name: scope[name] for name in ('readyCase', 'messageLoop')}
    if real_serial_ready:
        return [('current', current, [], REAL_SERIAL_CASE)]
    if real_serial_loop:
        return [('current', current, [], 'real-serial-loop')]
    remove_ready = dict(current)
    anchor = '||!inputHostExitLocalOwnershipReleased()'
    need(remove_ready['readyCase'].count(anchor) == 1, 'Exact READY host-gate mutation anchor changed')
    remove_ready['readyCase'] = remove_ready['readyCase'].replace(anchor, '', 1)
    remove_loop = dict(current)
    anchor = 'if(inputCaptureExitOwnershipReleased()&&inputHostExitLocalOwnershipReleased()'
    need(remove_loop['messageLoop'].count(anchor) == 1, 'Exact main-loop host-gate mutation anchor changed')
    remove_loop['messageLoop'] = remove_loop['messageLoop'].replace(
        anchor, 'if(inputCaptureExitOwnershipReleased()', 1)
    result = [('current', current, [], 'all'),
              ('historical-before-host-gate', historical, ['ready', 'no-window-loop'], 'legacy'),
              ('delete-ready-host-gate', remove_ready, ['ready'], 'legacy'),
              ('delete-no-window-host-gate', remove_loop, ['no-window-loop'], 'legacy')]
    if host_only:
        return [result[0], *result[2:]]
    for route, block, anchor in (
        ('ready', 'readyCase', '||!gamepadSerialExitOwnershipReleased()'),
        ('no-window-loop', 'messageLoop',
         'if(inputCaptureExitOwnershipReleased()&&inputHostExitLocalOwnershipReleased()&&gamepadSerialExitOwnershipReleased()'),
    ):
        changed = dict(current)
        need(changed[block].count(anchor) == 1, 'Exact serial mutation anchor changed: ' + route)
        replacement = '' if route == 'ready' else anchor.replace('&&gamepadSerialExitOwnershipReleased()', '')
        changed[block] = changed[block].replace(anchor, replacement, 1)
        result.append(('delete-' + route + '-serial-gate', changed, [route], route + ':serial-not-returned'))
    anchor = 'if(g_exitCleanupCompleted&&inputCaptureExitOwnershipReleased()&&inputHostExitLocalOwnershipReleased()&&gamepadSerialExitOwnershipReleased())'
    need(current['messageLoop'].count(anchor) == 2, 'Both complete fast-completed gate anchors required')
    for index, route in enumerate(('fast-completed-top', 'fast-completed-after-wait')):
        changed = dict(current)
        starts = [m.start() for m in re.finditer(re.escape(anchor), changed['messageLoop'])]
        start = starts[index]
        replacement = anchor.replace('&&gamepadSerialExitOwnershipReleased()', '')
        changed['messageLoop'] = changed['messageLoop'][:start] + replacement + changed['messageLoop'][start + len(anchor):]
        result.append(('delete-' + route + '-serial-gate', changed, [route], route + ':serial-not-returned'))
    if serial_only:
        return [('current', current, [], 'serial'), *result[4:]]
    return result[:4]


def load_fixed_native_build(snapshot, source, run, *, real_serial=False):
    file = snapshot / FIXED_MODULE
    need(file.read_bytes() == source[FIXED_MODULE], 'Fixed Native reader snapshot differs')
    spec = importlib.util.spec_from_file_location('host_exit_fixed_native_build', file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    fixed = module.FixedNativeBuild(source, run)
    if real_serial:
        headers = {
            'future': '999707cdad4b19a8007ffb9769b6a77080ea413e6549b0e4fabbba9a5dd3498f',
            'ppltasks.h': '3d03ca7e3adf0164fa76caa3c8a1aa0f9f5a5ba23d75e88d38c2a0437a67aedc',
            'pplwin.h': 'ff322a8707ee3d84386dd46c6fc921397c7f95ce594115922008ceb926c5e83b',
            'pplinterface.h': 'b7a3697e1285cc03cddacf25dccbe1aa444e194b397adba823615000cb592b60',
            'ppltaskscheduler.h': 'e26280040ae00860751c5f172fd47ccdb96fed29124a4d9d9f96a3feca05524c',
            'pplcancellation_token.h': '96d80acdfd872ca88b2376e5f2ff44a9bcb63678a2964e8996effa7552dfe6ca',
        }
        include = fixed.compiler.parent.parents[2] / 'include'
        need(include in fixed.include, 'Real serial MSVC include root not declared')
        rows = []
        for name, expected in headers.items():
            path = include / name
            row = module.fixed_pin(path)
            need(row['sha256'] == expected and fixed.pins.get(path, expected) == expected,
                 'Real serial MSVC header identity changed: ' + name)
            fixed.pins[path] = expected
            rows.append(row)
        fixed.receipt['realSerialHeaderPins'] = rows
    return fixed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output-root', type=Path, required=True)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--source-only', action='store_true', help='Verify/extract only; exit 12, never a passing runtime receipt')
    mode.add_argument('--serial-only', action='store_true', help='Explicit serial memory-port baseline and four gate deletions only; original Host/historical controls NOT_RUN')
    mode.add_argument('--real-serial-ready', action='store_true', help='One READY case with a real same-process serial worker; historical controls NOT_RUN')
    mode.add_argument('--real-serial-loop', action='store_true', help='No-window and both fast loop paths with real same-process serial workers; historical controls NOT_RUN')
    mode.add_argument('--host-only', action='store_true', help='Current baseline and two Host gate deletions only; historical control NOT_RUN')
    mode.add_argument('--build-only-current', action='store_true', help='Compile both current profiles; no scenario is executed')
    parser.add_argument('--build-profile', choices=('Release', 'Checked'), help='Limit an explicit current build-only observation')
    parser.add_argument('--fixed-native-build', action='store_true', help='Use the pinned compiler environment and validate actual header/library inputs before runtime')
    args = parser.parse_args()
    if args.build_only_current and not args.fixed_native_build:
        parser.error('--build-only-current requires --fixed-native-build')
    if args.build_profile and not args.build_only_current:
        parser.error('--build-profile requires --build-only-current')
    if args.source_only and args.fixed_native_build:
        parser.error('--source-only cannot validate a fixed Native build')
    real_serial = args.real_serial_ready or args.real_serial_loop
    directed = args.serial_only or args.host_only or real_serial
    source_names = (*SOURCES, FIXED_PROFILE, FIXED_MODULE) if args.fixed_native_build else SOURCES
    if real_serial:
        source_names = (*source_names, SERIAL_PORTS, SERIAL_HEADER)
    out = args.output_root.resolve()
    need(not out.is_relative_to(ROOT), 'Evidence must be outside repository')
    run = out / ('run-' + dt.datetime.now().strftime('%Y%m%d-%H%M%S-%f') + '-' + str(os.getpid()))
    run.mkdir(parents=True)
    receipt = {'schemaVersion': 1, 'status': 'RUNNING', 'pass': False, 'run': str(run),
               'profiles': [], 'runtimeEvidenceComplete': False, 'sourceStable': False,
               'wholeMainAcceptance': False, 'wholeLifecycleAcceptance': False,
               'realProductHostOrCaptureExecuted': False, 'realWindowsOrModuleCleanupExecuted': False,
               'realSerialWorkerExecuted': False, 'realSerialWaitOrJoinProven': False,
               'serialOwnershipPort': 'explicit memory fact only; actual serial getter/worker not executed',
               'selectionScope': ('current-builds-only' if args.build_only_current else
                                  'serial-only' if args.serial_only else
                                  'host-only' if args.host_only else 'default-with-original-host-controls'),
               'originalHostAndHistoricalControlsExecuted': False,
               'privateCleanupThreadHandleIsReal': True, 'processExitUsedAsCleanup': False,
               'startedAt': dt.datetime.now().astimezone().isoformat()}
    if real_serial:
        receipt.update(selectionScope='real-serial-loop' if args.real_serial_loop else 'real-serial-ready',
                       serialOwnershipPort='actual same-process serial getter and worker')

    def publish():
        save(run / 'RESULT.json', receipt)
        save(out / 'RESULT.json', receipt)

    try:
        source = {name: (ROOT / name).read_bytes() for name in source_names}
        contract = json.loads(source[CONTRACT])
        historical_path = None
        historical_bytes = historical = None
        if not directed:
            historical_path = Path(contract['historicalMain']['path'])
            historical_bytes = historical_path.read_bytes()
            need(sha(historical_bytes) == contract['historicalMain']['sha256'], 'Preserved historical whole-main raw identity changed')
            source['historical/native/main.cpp'] = historical_bytes
        else:
            receipt['historicalSourceStatus'] = 'NOT_RUN_UNSELECTED'
        snapshot = run / 'source'
        for name, data in source.items():
            path = snapshot / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        receipt['sourceHashes'] = {name: sha(data) for name, data in source.items()}
        spec = importlib.util.spec_from_file_location('completion_gate_snapshot_utilities', snapshot / ADAPTER)
        helper = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(helper)
        need(Path(helper.__file__).resolve() == (snapshot / ADAPTER).resolve(), 'Utilities escaped immutable snapshot')
        scope = verify_sources(source, contract, helper.mask_cpp)
        serial = serial_scope(source, helper.mask_cpp) if real_serial else {}
        if serial:
            receipt['compiledSerialRawHashes'] = {name: sha(text.encode()) for name, text in serial.items()}
        if historical_path is not None:
            historical = main_blocks(historical_bytes.decode('utf-8-sig'), helper.mask_cpp)
            historical_hashes = {n: sha(v.encode()) for n, v in historical.items()}
            need(historical_hashes == contract['historicalMain']['scopeRawHashes'],
                 'Preserved complete historical case/loop identity changed')
            receipt['historicalScopeRawHashes'] = historical_hashes
        receipt.update(actualScopeRawHashes={n: sha(v.encode()) for n, v in scope.items()},
                       dependencyRawHashes=contract['dependencyHashes'], syntaxR2Provenance=contract['syntaxR2Provenance'],
                       leaves=contract['leaves'], exclusiveSourceContract=True)
        save(run / 'COMPLETE-SCOPE-START.json', scope)
        if historical_path is not None:
            save(run / 'HISTORICAL-COMPLETE-BLOCKS.json', historical)
        publish()

        def stable(label):
            live = {name: (ROOT / name).read_bytes() for name in source_names}
            for name in source_names:
                if name != 'native/main.cpp':
                    need(live[name] == source[name], 'Consumer/dependency source drift ' + label + ': ' + name)
            live_scope = capture_scope(live, helper.mask_cpp)
            need(live_scope == scope, 'Complete tested source scope changed ' + label)
            if serial:
                need(serial_scope(live, helper.mask_cpp) == serial, 'Actual serial scope changed ' + label)
            if historical_path is not None:
                need(historical_path.read_bytes() == historical_bytes, 'Historical raw source changed ' + label)
            return live, live_scope

        stable('before compilation')
        if args.source_only:
            receipt['status'] = 'SOURCE_VERIFIED_RUNTIME_UNEXECUTED'
            receipt['sourceStable'] = True
            publish()
            return 12
        authority = json.loads(source[AUTH])
        fixed = None
        if args.fixed_native_build:
            fixed = load_fixed_native_build(snapshot, source, run, real_serial=real_serial)
            compiler, env = fixed.compiler, fixed.env
            receipt['compiler'], receipt['fixedNativeBuild'] = fixed.compiler_receipt, fixed.receipt
        else:
            compiler, env = helper.compiler_environment(run)
            pins = {str(Path(row['path']).resolve()).lower(): row['sha256'] for row in authority['files']}
            need(compiler.resolve() == Path(authority['native']['compiler']).resolve(), 'Native compiler path changed')
            for path in (compiler, Path(authority['native']['linker']), Path(authority['native']['dumpbin'])):
                need(sha(path.read_bytes()) == pins[str(path.resolve()).lower()], 'Native tool raw identity changed: ' + str(path))
            env['INCLUDE'] = ';'.join(authority['native']['include'])
            env['LIB'] = ';'.join(authority['native']['lib'])
            receipt['compiler'] = {'path': str(compiler), 'sha256': sha(compiler.read_bytes()),
                                  'vcvarsPath': str(helper.VCVARS), 'vcvarsSha256': sha(helper.VCVARS.read_bytes()),
                                  'sdkVersion': env.get('WindowsSDKVersion')}
        selected = variants(scope, historical, serial_only=args.serial_only, host_only=args.host_only,
                            real_serial_ready=args.real_serial_ready, real_serial_loop=args.real_serial_loop)
        if args.build_only_current:
            selected = [variant for variant in selected if variant[0] == 'current']
            need(len(selected) == 1, 'Expected exactly one current build variant')
        for profile, flags in [('Release', ['/O2', '/MT']), ('Checked', ['/Od', '/RTC1', '/D_DEBUG', '/MTd'])]:
            if args.build_profile and profile != args.build_profile:
                continue
            for route, blocks, bad_exits, selection in selected:
                stable('before ' + profile + '-' + route)
                folder = run / (profile + '-' + route)
                folder.mkdir()
                cpp, exe, deps = folder / 'gates.cpp', folder / 'gates.exe', folder / 'deps.json'
                globals_text = '\n'.join(v for n, v in scope.items() if n.startswith('global:'))
                body = source[TEMPLATE].decode('utf-8-sig')
                serial_text = ''
                if serial:
                    body = '#define YMCC_FIXTURE_REAL_SERIAL\n' + body
                    serial_text = '#include "serial_worker_ports.h"\n' + '\n'.join(serial.values()) + '\n// End actual serial scope'
                for marker, text in {'GLOBALS': globals_text, 'HOST_PREDICATE': scope['hostLocalPredicate'],
                                     'CAPTURE_PREDICATE': scope['capturePredicate'],
                                     'SERIAL_WORKER': serial_text,
                                     'CHECK_SUCCESSOR_READY_PORTS': 'false' if route == 'historical-before-host-gate' else 'true',
                                     'READY_CASE': blocks['readyCase'], 'MESSAGE_LOOP': blocks['messageLoop']}.items():
                    need(body.count('@' + marker + '@') == 1, 'Unique exclusive fixture marker required: ' + marker)
                    body = body.replace('@' + marker + '@', text, 1)
                need(not re.search(r'@[A-Z_]+@', body), 'Unexpanded exclusive fixture source marker')
                cpp.write_bytes(body.encode())
                # Whole snippets received by the compiler must be byte-identical
                # to the selected actual/historical bodies, not mirrored logic.
                check = main_blocks(body, helper.mask_cpp, 'fixtureWWinMainLoop')
                need(check == blocks, 'Generated actual case/message loop differs from complete selected source')
                need(function(body, 'inputHostExitLocalOwnershipReleased', helper.mask_cpp) == scope['hostLocalPredicate'],
                     'Actual Host-local predicate was changed in fixture')
                need(function(body, 'inputCaptureExitOwnershipReleased', helper.mask_cpp) == scope['capturePredicate'],
                     'Actual capture-return getter was changed in fixture')
                compile_args = [compiler, '/nologo', '/std:c++20', '/utf-8', '/EHsc', '/permissive-', '/W4', *flags,
                    '/sourceDependencies', deps, '/I' + str(snapshot / 'deps/json'), '/I' + str(snapshot / 'native'), cpp,
                    '/Fo' + str(folder / 'gates.obj'), '/Fe' + str(exe), '/link', '/INCREMENTAL:NO']
                expected = {(snapshot / 'native/exit_cleanup_wait.h').resolve(), (snapshot / 'deps/json/json.hpp').resolve()}
                if serial:
                    generated_serial = body.split('#include "serial_worker_ports.h"\n', 1)[1].split('\n// End actual serial scope', 1)[0]
                    need(serial_scope({'native/main.cpp': generated_serial.encode()}, helper.mask_cpp) == serial,
                         'Generated actual serial implementation changed')
                    compile_args[compile_args.index(cpp):compile_args.index(cpp)] = ['/I' + str(snapshot / DIRECTORY)]
                    compile_args.append('ole32.lib')
                    expected.update((snapshot / name).resolve() for name in (SERIAL_PORTS, SERIAL_HEADER))
                if fixed:
                    local_pins = {p: sha(source[p.relative_to(snapshot).as_posix()]) for p in expected}
                    binary = fixed.compile(helper.execute, compile_args, folder, cpp, exe, profile, route,
                                           local_pins, expected, 90)
                    publish()
                else:
                    build = helper.execute(compile_args, folder, env, folder / 'build.log', 90)
                    need(build.returncode == 0, 'Completion-gates consumer compile failed: ' + str(folder / 'build.log'))
                includes = [Path(p).resolve() for p in json.loads(deps.read_text(encoding='utf-8-sig'))['Data']['Includes']]
                local = {p for p in includes if p.is_relative_to(snapshot.resolve())}
                need(local == expected, 'Actual compiled local dependency closure changed')
                tool_roots = [Path(p).resolve() for p in authority['native']['include']]
                need(all(p in expected or any(p.is_relative_to(root) for root in tool_roots) for p in includes),
                     'Unreviewed dependency outside exact snapshot and approved compiler/SDK')
                need(all(not p.is_relative_to(ROOT) for p in includes), 'Live repository include was compiled')
                if fixed:
                    if args.build_only_current:
                        stable('after ' + profile + '-' + route)
                        continue
                    fixed.admit_runtime(binary)
                observed = helper.execute([exe, selection], folder, env, folder / 'run.log', 45)
                save(folder / 'PROCESS-EXIT.json', {'exitCode': observed.returncode})
                need(bool(observed.stdout.strip()), 'Fixture produced no JSON; process exit=' + str(observed.returncode))
                value = json.loads(observed.stdout.strip().splitlines()[-1])
                row = {'profile': profile, 'route': route, 'isCurrentSource': route == 'current',
                       'selection': selection, 'expectedCases': selected_cases(selection),
                       'exitCode': observed.returncode, **value, 'compiledBlockRawHashes': {n: sha(v.encode()) for n, v in blocks.items()},
                       'compiledHostPredicateRawHash': sha(scope['hostLocalPredicate'].encode()),
                       'compiledLocalRawHashes': {p.relative_to(snapshot.resolve()).as_posix(): sha(p.read_bytes()) for p in local},
                       'cppSha256': sha(cpp.read_bytes()), 'executableSha256': sha(exe.read_bytes()),
                       'sourceDependenciesSha256': sha(deps.read_bytes())}
                receipt['profiles'].append(row)
                publish()
                names = [case['name'] for case in value['cases']]
                expected_cases = selected_cases(selection)
                need(names == expected_cases and len(set(names)) == len(names), 'Exact declared scenario set not executed')
                expected_threads = sum(not name.startswith('fast-completed-top:') for name in expected_cases)
                need(value['privateThreadsStarted'] == expected_threads, 'Exact selected private-thread count changed')
                if args.real_serial_loop:
                    need(not value['serialOwnershipIsExplicitMemoryPort'] and value['realSerialWorkerExecuted']
                         and value['realSerialWaitOrJoinProven'] and value['readyCaseInvocations'] == 0
                         and value['messageLoopInvocations'] == 9, 'Actual same-process loop wait/join evidence incomplete')
                    for case in value['cases']:
                        need(all(case[key] is True for key in ('pass', 'retainedOnTimeout', 'workerSignalledBeforeJoin',
                             'retainedBeforeJoin', 'joinedAndOwnershipReleased')) and
                             all(case[key]['pass'] is True for key in ('whileWorkerLive', 'afterSignalBeforeJoin', 'afterJoin')),
                             'Actual serial ownership transition not proven: ' + case['name'])
                elif serial:
                    need(not value['serialOwnershipIsExplicitMemoryPort'] and value['realSerialWorkerExecuted']
                         and value['realSerialWaitOrJoinProven'] and value['readyCaseInvocations'] == 3
                         and value['messageLoopInvocations'] == 0, 'Actual same-process READY wait/join evidence incomplete')
                    case, = value['cases']
                    need(all(case[key] is True for key in ('pass', 'retainedOnTimeout', 'readyBlockedWhileLive',
                         'workerSignalledBeforeJoin', 'retainedBeforeJoin', 'readyBlockedBeforeJoin',
                         'joinedAndOwnershipReleased', 'readyCompletedAfterJoin')), 'Actual serial ownership transition not proven')
                else:
                    need(value['serialOwnershipIsExplicitMemoryPort'] and not value['realSerialWorkerExecuted']
                         and not value['realSerialWaitOrJoinProven'], 'Serial memory port misrepresented as real worker return')
                need(value['allPrivateResourcesZeroBeforeExit'] and value['privateHandlesRemaining'] == 0
                     and value['privateThreadsStarted'] == value['privateThreadsSignalledAndObserved']
                     and value['privateThreadsStillRunning'] == 0 and value['fixtureForcedRealCleanupCount'] == 0,
                     'Actual private resources were not returned before fixture exit')
                need(value['completeReadyCaseExecuted'] == any(name.startswith('ready:') for name in expected_cases)
                     and value['completeWWinMainMessageLoopExecuted'] == any(not name.startswith('ready:') for name in expected_cases)
                     and value['actualHostLocalPredicateExecuted'] and not value['processExitUsedAsCleanup'], 'Actual selected consumer scope not executed')
                if bad_exits:
                    need(observed.returncode == 1 and not value['pass'] and value['failures'] > 0, 'Specified old/deleted gate did not fail')
                    for exit_name in bad_exits:
                        if selection != 'legacy':
                            prefix = exit_name + ':serial-not-returned:'
                            suffix = ('pending-loop-must-not-return-to-final-cleanup'
                                      if exit_name.startswith('fast-completed-') else 'retain-cleanup-owner')
                            need(prefix + suffix in value['failedChecks'], 'Serial deletion escaped original necessary-gate assertion: ' + exit_name)
                            if not exit_name.startswith('fast-completed-'):
                                need(prefix + 'do-not-mark-completed' in value['failedChecks'], 'Deleted serial gate marked completion')
                                need(prefix + 'checked-close-only-after-all-gates' in value['failedChecks'], 'Deleted serial gate did not witness forbidden close')
                            continue
                        prefix = exit_name + ':host-local-not-returned:'
                        need(prefix + 'retain-cleanup-owner' in value['failedChecks'] and
                             prefix + 'do-not-mark-completed' in value['failedChecks'], 'Specified actual host gate defect not witnessed: ' + exit_name)
                        if exit_name == 'ready':
                            need(prefix + 'no-window-or-module-teardown' in value['failedChecks'], 'Deleted READY host gate did not reach forbidden real case teardown')
                    need(all(any(name.startswith(exit_name + (':host-' if selection == 'legacy' else ':serial-not-returned:'))
                                 for exit_name in bad_exits) for name in value['failedChecks']),
                         'Negative failed for unrelated assertions')
                    row['specifiedNegativeObserved'] = True
                else:
                    need(observed.returncode == 0 and value['pass'] and value['failures'] == 0, 'Current actual completion consumers failed')
                stable('after ' + profile + '-' + route)
                row['testedScopeStable'] = True
                publish()
                print(profile + ' ' + route + ': checks=' + str(value['checks']) + ' failures=' + str(value['failures']) +
                      ' exit=' + str(observed.returncode) + ' privateHandles=0', flush=True)
        live, end_scope = stable('at final publication')
        save(run / 'COMPLETE-SCOPE-END.json', end_scope)
        if args.build_only_current:
            receipt.update(status='BUILD_ONLY_NOT_RUN', sourceStable=True, sourceScopeRawUnchanged=True,
                           sourceEndHashes={n: sha(b) for n, b in live.items()},
                           wholeMainSourceStable=live['native/main.cpp'] == source['native/main.cpp'],
                           finishedAt=dt.datetime.now().astimezone().isoformat())
            publish()
            return 0
        receipt.update(status=('PASS_ACTUAL_REAL_SERIAL_LOOP_JOIN' if args.real_serial_loop else
                               'PASS_ACTUAL_REAL_SERIAL_READY_JOIN' if serial else
                               'PASS_ACTUAL_SERIAL_UI_COMPLETION_GATES' if args.serial_only else
                               'PASS_CURRENT_HOST_EXIT_COMPLETION_GATES_ONLY' if args.host_only else
                               'PASS_ACTUAL_EXIT_COMPLETION_GATES'),
                       originalHostAndHistoricalControlsExecuted=not directed,
                       runtimeEvidenceComplete=True, sourceStable=True,
                       sourceScopeRawUnchanged=True, sourceEndHashes={n: sha(b) for n, b in live.items()},
                       wholeMainSourceStable=live['native/main.cpp'] == source['native/main.cpp'],
                       finishedAt=dt.datetime.now().astimezone().isoformat())
        receipt['pass'] = True
        if serial:
            receipt.update(realSerialWorkerExecuted=True, realSerialWaitOrJoinProven=True)
        publish()
        print(receipt['status'] + ' RESULT=' + str(out / 'RESULT.json'))
        return 0
    except Exception as error:
        receipt.update(status='FAIL_TOOL_SOURCE_OR_ACTUAL_CONSUMER', error=str(error),
                       finishedAt=dt.datetime.now().astimezone().isoformat())
        publish()
        print(str(error), file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
