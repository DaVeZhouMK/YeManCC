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
import subprocess
import sys
import zipfile

if __name__ == '__main__':
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

from ai_log_reader import restore_win5_guide_slot_defaults
from fixtures.sleep_residency.output_scope import (bind_output_environment, checked_output,
                                                   fixture_temporary_directory, project_workspace)
from log_frequency_selftest import ROOT, extract


def capture_writer(work: pathlib.Path, source: pathlib.Path):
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
    return subprocess.check_output([str(exe)], cwd=work, env=env, timeout=10)


def run(work: pathlib.Path, baseline: pathlib.Path | None = None):
    raw = capture_writer(work, ROOT / 'native/main.cpp')
    if baseline is not None:
        before = work / 'baseline'
        before.mkdir()
        original = capture_writer(before, baseline)
        if raw != original:
            raise AssertionError(f'Guide wire output changed: baseline={hashlib.sha256(original).hexdigest()} '
                                 f'current={hashlib.sha256(raw).hexdigest()}')
        print(f'GUIDE_WRITER_BASELINE_BYTE_EQUAL: {len(raw)} bytes; SHA-256 {hashlib.sha256(raw).hexdigest()}')
    lines = raw.splitlines(keepends=True)
    rows = list(map(json.loads, lines))
    expected = [100, 5100, 5101, 5103, 5104, *range(6100, 6120), 7100, 7103, 7105, 7106]
    assert [row['observedTick'] for row in rows] == expected, rows
    assert [row['sequence'] for row in rows] == list(range(1, len(expected) + 1))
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


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--baseline', type=pathlib.Path, help='Compare with a pinned pre-change main.cpp')
    parser.add_argument('--output-dir', type=pathlib.Path, help='Keep generated test evidence in a new directory')
    args = parser.parse_args()
    if args.output_dir is not None:
        work = checked_output(parser, project_workspace(ROOT), args.output_dir)
        work.mkdir()
        run(work, args.baseline)
    else:
        with fixture_temporary_directory(ROOT, prefix='ymcc-guide-writer-') as temp:
            run(pathlib.Path(temp), args.baseline)
