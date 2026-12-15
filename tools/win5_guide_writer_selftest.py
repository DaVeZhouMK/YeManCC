"""Actual Guide observation body -> captured log offer -> ZIP -> joint handoff.

The app's clock, read ports and final append are replaced; no installed binary,
input hardware or live log sink is used. Run with Python and pwsh on Windows.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import pathlib
import shutil
import stat
import subprocess
import sys
import zipfile

if __name__ == '__main__':
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

from ai_log_reader import restore_win5_guide_slot_defaults
from fixtures.sleep_residency.output_scope import (
    bind_output_environment, checked_output, project_workspace, scratch_parent, simulator_areas, simulator_output,
)
from log_frequency_selftest import ROOT, extract
from log_lane_audit import audit_zip, source_policy


def capture_writer(work: pathlib.Path, source: pathlib.Path, *, return_executable=False):
    main = source.read_text(encoding='utf-8-sig')
    body = '\n'.join(extract(main, name) + (';' if i < 2 else '') for i, name in enumerate((
        'enum class Win5GuideProbe :', 'struct Win5GuideRead {', 'static void win5MenuDiagnosticObserve(')))
    (work / 'win5-guide-writer-extracted.h').write_text(body + '\n', encoding='utf-8')
    tools = json.loads((ROOT / 'tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/native-tools.json')
                       .read_text(encoding='utf-8-sig'))['native']
    exe = work / 'guide.exe'
    env = os.environ.copy()
    bind_output_environment(work, env)
    subprocess.run([tools['compiler'], '/nologo', '/std:c++20', '/utf-8', '/EHsc', '/W4', '/WX', '/O2', '/MT',
                    *('/I' + d for d in tools['include']), '/I' + str(work), '/I' + str(ROOT / 'native'),
                    '/I' + str(ROOT / 'deps/json'), str(ROOT / 'tools/fixtures/log_win5_guide_writer.cpp'),
                    '/Fe' + str(exe), '/link', *('/LIBPATH:' + d for d in tools['lib'])], cwd=work, env=env,
                   check=True, timeout=75)
    if return_executable:
        return exe, env
    return subprocess.check_output([str(exe)], cwd=work, env=env, timeout=10)


def run(work: pathlib.Path, baseline: pathlib.Path | None = None):
    source = ROOT / 'native/main.cpp'
    exe, env = capture_writer(work, source, return_executable=True)
    raw = subprocess.check_output([str(exe)], cwd=work, env=env, timeout=10)
    verify_return_link(work, exe, env, source)
    if baseline is not None:
        before = work / 'baseline'
        before.mkdir()
        original = capture_writer(before, baseline)
        current = raw
        pre_attempt_baseline = b'"canonicalReadAttemptSequence":' not in original
        if pre_attempt_baseline:
            import re
            current = re.sub(rb'"canonicalReadAttemptSequence":[0-9]+,', b'', raw)
        if current != original:
            raise AssertionError(f'Guide wire output changed: baseline={hashlib.sha256(original).hexdigest()} '
                                 f'current={hashlib.sha256(raw).hexdigest()}')
        print('GUIDE_WRITER_BASELINE_BYTE_EQUAL' + ('_EXCEPT_ATTEMPT_ID' if pre_attempt_baseline else ''))
    lines = raw.splitlines(keepends=True)
    rows = list(map(json.loads, lines))
    expected = [100, 5100, 5101, 5103, 5104, *range(6100, 6120), 7100, 7103, 7105, 7106]
    assert [row['observedTick'] for row in rows] == expected, rows
    assert [row['sequence'] for row in rows] == list(range(1, len(expected) + 1))
    attempts = [row['canonicalReadAttemptSequence'] for row in rows]
    assert attempts[:6] == [1, 3, 4, 6, 7, 8], attempts
    assert all(a < b for a, b in zip(attempts, attempts[1:]))
    assert {row['event'] for row in rows} == {'win5-menu-guide-read'}
    assert rows[1]['observationKind'] == 'periodic-sample'
    assert all('readEpochMismatchV1' not in row for row in rows if row['readEpochsStable'])
    assert rows[2]['readEpochMismatchV1'] == {'firstFailedCheck': 'power', 'observedValue': 8}
    assert rows[3]['readEpochMismatchV1'] == {'firstFailedCheck': 'topology', 'observedValue': 13}
    assert rows[2]['observationKind'] == rows[3]['observationKind'] == rows[4]['observationKind'] == 'first-or-changed'
    decoded, state = restore_win5_guide_slot_defaults(rows[0])
    assert state == 'restored', state
    assert decoded['slots'][0]['slotPhysicalPath'] == 'fixture-xusb'
    assert [slot['status'] for slot in decoded['slots']] == ['up', 'not-polled', 'not-polled', 'not-polled']
    after_gap, adjacent = (restore_win5_guide_slot_defaults(row)[0]['slots'][0] for row in rows[-2:])
    assert after_gap['status'] == 'up' and after_gap['sampledBitEdge'] is None
    assert adjacent['status'] == 'down' and adjacent['sampledBitEdge'] == 'down'

    capture, control, out = work / 'guide.zip', work / 'control.zip', work / 'audit'
    with zipfile.ZipFile(capture, 'w') as archive:
        archive.writestr('native-detail.log', raw)
    with zipfile.ZipFile(control, 'w') as archive:
        archive.writestr('native-lifecycle.log', b'{}\n')
    # The wrapper's -Zip is an array; pass the fixture paths via a fixed local script.
    driver = work / 'audit.ps1'
    driver.write_text(
        'param($Wrapper, $Capture, $Control, $Output, $FixturePython)\n'
        "$ErrorActionPreference = 'Stop'\n"
        '$command = {\n'
        "    if ($args.Count -lt 2 -or $args[0] -cne '-B') { throw 'Expected no-bytecode invocation' }\n"
        "    if ($args[1] -ceq '-c') { & $FixturePython -B -X utf8 @($args[1..($args.Count - 1)]); return }\n"
        "    $bootstrap = 'import os,runpy,sys; path=sys.argv[1]; sys.path.insert(0,os.path.dirname(path)); "
        'sys.argv=sys.argv[1:]; runpy.run_path(path,run_name="__main__")\'\n'
        '    & $FixturePython -B -X utf8 -c $bootstrap @($args[1..($args.Count - 1)])\n'
        '}.GetNewClosure()\n'
        '& $Wrapper -Zip @($Capture, $Control) -OutputDirectory $Output -PythonCommand $command\n'
        'exit $LASTEXITCODE\n', encoding='utf-8')
    env = os.environ.copy()
    bind_output_environment(work, env)
    subprocess.run(['pwsh', '-NoProfile', '-File', str(driver), str(ROOT / 'tools/Invoke-JointLogAudit.ps1'),
                    str(capture), str(control), str(out), sys.executable], cwd=work, env=env, check=True, timeout=90)
    view = json.loads((out / 'ai-handoff.json').read_text(encoding='utf-8-sig'))['lane']
    assert view['checks']['win5GuideSlotEncodingWitnesses'] == 'verified'
    sha = hashlib.sha256(capture.read_bytes()).hexdigest()
    member, = view['win5GuideObservationKindsV1']['byArchiveSha256'][sha]
    assert member['member'] == 'native-detail.log' and member['archiveEntryOccurrence'] == 0
    assert sum(g['rows'] for g in member['groups']) == len(rows)
    group, = [g for g in member['groups'] if g['observationKind'] == 'omission-catchup']
    receipt = group['omissionEvidenceV1']['reported-omission']
    assert receipt['rows'] == 1 and receipt['example'] == dict(state='reported-omission', omittedRows=3,
        firstOmittedTick=6120, lastOmittedTick=6122, omittedSampledEdges=3)
    assert receipt['locator'] == dict(line=26, byteOffset=sum(map(len, lines[:25])), byteLength=len(lines[25]),
                                      rawLineSha256=hashlib.sha256(lines[25]).hexdigest())
    assert rows[-1]['omittedRows'] == 0 and 'omissionReceiptV1' not in rows[-1]
    print(f'GUIDE_WRITER_JOINT_VERIFIED: {len(rows)} captured offers; 3 omitted offers and 3 sampled bit edges')


def verify_return_link(work, exe, env, source):
    # The Guide record is the exact native fixture stdout; only the lifecycle
    # side, manifest, and final writer identity port are controlled substitutes.
    guide_raw = subprocess.check_output([str(exe), '--return-link'], cwd=work, env=env, timeout=10)
    guide = json.loads(guide_raw)
    assert (guide['sequence'], guide['canonicalReadAttemptSequence']) == (1, 81)
    birth = '134401866149618551'
    op = dict(schema=1, id='37-400-1', writerPid=37, writerProcessCreation100ns=birth,
              ordinal='1', startedTickMs='400', scope='admitted-ordinary-log-export;diagnostic-correlation-only')
    config = dict(event='native-foreground-isolation', pid=37, writerProcessCreation100ns=birth,
                  powerGeneration=7, edge=35, sourceRoot='fixture-root', configurationReturned=True,
                  phase='config-returned')
    writer = dict(attemptId='refresh-37-1', jobName=r'Local\YMCC.Native.Refresh.refresh-37-1',
                  parentPid=37, childPid=38, phase='created-in-exact-job', reserved=True,
                  settled=False, writerFence='inherited-exclusive-owner-file-v1')
    cache = dict(captured=True, inputSource='xinput', connectedMask=1, primarySlot=0, sampleSequence=80,
                 powerGeneration=7, topologyGeneration=10, identityGeneration=11, currentIdentityGeneration=11,
                 captureBeginTick=100, readStartedTick=100, clockCopiesV1=15, cacheReadDefaultsV1=1)
    wait = dict(config, phase='restore-wait', reason='port-refresh-pending', cycleForRestore=True,
                refreshSeriesActive=True, refreshTargetIndex=1, refreshTargetCount=1, refreshAttemptEdge=39,
                nativeRefreshWriter=writer, inputBoundary=cache)
    policy = source_policy(source.read_text(encoding='utf-8-sig'))
    path = work / 'return-link.zip'
    for sample_id, expected in ((81, 'same-read-attempt-cached-root-match'), (1, 'not-observed')):
        terminal = dict(wait, phase='refresh-failed', reason='same-helper-terminal-receipt', helperExitCode=6,
                        helperPending=False, helperFailure='helper-terminal-nonzero-exit',
                        nativeRefreshWriter=dict(writer, phase='durably-settled', settled=True),
                        inputBoundary=dict(cache, sampleSequence=sample_id, captureBeginTick=300,
                                           readStartedTick=299, readCompletedTick=300, clockCopiesV1=13))
        with zipfile.ZipFile(path, 'w') as z:
            z.writestr('YeManCC-export-manifest.txt', 'processId=37\nexportOperation='+json.dumps(op)+'\n')
            z.writestr('native-detail.log', guide_raw)
            z.writestr('native-lifecycle.log', ''.join(json.dumps(r)+'\n' for r in (config, wait, terminal)))
        results = audit_zip(path, policy)['commonEvidence']['win5ReturnSlotContext']
        item, = results['observations']
        match = item['sameReadAttempt']
        assert match['state'] == expected, item
        assert not results['gameConsumptionProven'] and not results['terminalFrameIdentityProven']
        if sample_id == 81:
            loc = match['rawLineLocationV1']
            assert (loc['line'], loc['byteOffset'], loc['byteLength'], loc['rawLineSha256']) == (
                1, 0, len(guide_raw), hashlib.sha256(guide_raw).hexdigest())
        else:
            assert item['overlappingGuideWindowSeen'] and item['state'] == 'bracket-unverified'
    print('GUIDE_RETURN_LINK_VERIFIED: exact emitted bytes; canonical ID accepted, offer ID rejected')


def reclaim_guide_scratch(parser, workspace, work, owned):
    if work != simulator_areas(parser, workspace)[0] / 'ymcc-guide-writer-scratch':
        raise RuntimeError(f'refusing to clean non-Guide scratch: {work}')

    def verify_owner():
        checked = checked_output(parser, workspace, work)
        current = checked.lstat()
        if (checked.resolve(strict=True) != work or not owned.st_ino or not os.path.samestat(owned, current) or
                owned.st_birthtime_ns != current.st_birthtime_ns):
            raise RuntimeError(f'refusing to clean replaced fixture scratch: {work}')

    verify_owner()
    # Reject unexpected entries before deleting any of the fixture output.
    pending = [work]
    while pending:
        for entry in pending.pop().iterdir():
            info = entry.lstat()
            if getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                raise RuntimeError(f'refusing to clean redirected fixture entry: {entry}')
            if stat.S_ISDIR(info.st_mode):
                pending.append(entry)
            elif not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                raise RuntimeError(f'refusing to clean unexpected fixture entry: {entry}')
    verify_owner()
    shutil.rmtree(work)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--baseline', type=pathlib.Path, help='Compare with a pinned pre-change main.cpp')
    parser.add_argument('--output-dir', help='Keep generated test evidence in a new simulator directory')
    args = parser.parse_args()
    workspace = project_workspace(ROOT)
    if workspace != pathlib.Path(r'G:\YeManCC-Work'):
        parser.error('run this fixture from the G: workspace mainline')
    slot = simulator_areas(parser, workspace)[0] / 'ymcc-guide-writer-scratch'
    if args.output_dir is not None:
        work = simulator_output(parser, workspace, args.output_dir)
        if work.is_relative_to(slot) or slot.is_relative_to(work):
            parser.error('explicit evidence cannot overlap the reserved scratch slot')
        work.mkdir()
        run(work, args.baseline)
    else:
        work = checked_output(parser, workspace, scratch_parent(parser, workspace) / slot.name)
        try:
            work.mkdir()
        except FileExistsError:
            parser.error(f'fixture scratch slot is already occupied: {work}')
        owned = work.lstat()
        retain = False
        try:
            run(work, args.baseline)
        except (subprocess.TimeoutExpired, KeyboardInterrupt):
            # A wrapper descendant may still be active after interruption.
            retain = True
            print(f'fixture scratch retained: {work}', file=sys.stderr)
            raise
        finally:
            if not retain:
                reclaim_guide_scratch(parser, workspace, work, owned)
                print(f'GUIDE_WRITER_SCRATCH_RECLAIMED: {work}')
