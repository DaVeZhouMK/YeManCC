"""Replay the Native mouse policy fixture's captured output through the ZIP audit."""

import argparse
import hashlib
import json
from pathlib import Path
import zipfile

from log_lane_audit import audit_zip, source_policy


WRITER = dict(pid=37, writerProcessCreation100ns='134393820000419716')
OPERATION = dict(schema=1, id='37-400-1', writerPid=WRITER['pid'],
                 writerProcessCreation100ns=WRITER['writerProcessCreation100ns'], ordinal='1',
                 startedTickMs='400', scope='admitted-ordinary-log-export;diagnostic-correlation-only')


def check(condition, message):
    if not condition:
        raise ValueError(message)


def member_bytes(event, observations):
    return b''.join((json.dumps({**fields, **WRITER, 'event': event}) + '\n').encode('utf-8')
                    for fields in observations)


def replay(path, capture, policy):
    check(capture['scope'] == 'fixture-providers-and-capture-sink', 'Unexpected capture scope')
    cycles = member_bytes('mouse-mode-cycle-result', capture['cycleReceipts'])
    contexts = member_bytes('mouse-mode-context', capture['publishedContexts'])
    with zipfile.ZipFile(path, 'x', compression=zipfile.ZIP_DEFLATED) as bundle:
        bundle.writestr('YeManCC-export-manifest.txt', 'processId=37\nexportOperation=' + json.dumps(OPERATION))
        bundle.writestr('native-lifecycle.log', cycles)
        bundle.writestr('native-lifecycle.log.1', contexts)
    report = audit_zip(path, policy)
    check(not report['violations'] and report['memberReadCoverageComplete'], 'ZIP audit failed')
    evidence, = (member['mouseModeCycleEvidence'] for member in report['files'] if 'mouseModeCycleEvidence' in member)
    rows = evidence['lastExportWriterRows']
    check(len(rows) == 3 and evidence['exportWriterRowsOmitted'] == 0, 'Expected three retained cycle receipts')
    for row, source in zip(rows[:2], ('controller-shortcut-handler', 'mouse-toggle-ipc')):
        receipt = row['receipt']
        check(receipt['source'] == source and receipt['admitted'] is True and receipt['ok'] is True,
              'Unexpected Native handler evidence')
        check(receipt['revisionEvidence']['state'] == 'snapshot-published-for-requested-revision',
              'Native publication did not link to the requested revision')
        link = row['returnedContextLink']
        check(link['state'] == 'one-retained-context-row' and link['returnedModeComparison'] == 'agrees' and
              link['comparedBackendFields'] == ['ok', 'on', 'stateKnown'] and not link['differingBackendFields'],
              'Returned fields did not agree with the exact retained context')
        witness = link['context']
        offset, length = witness['byteOffset'], witness['byteLength']
        raw = contexts[offset:offset+length]
        check(witness['file'] == 'native-lifecycle.log.1' and witness['archiveEntryOccurrence'] == 0 and
              contexts[:offset].count(b'\n') + 1 == witness['line'] and
              hashlib.sha256(raw).hexdigest() == witness['rawLineSha256'] and
              json.loads(raw)['sequence'] == receipt['returnedSequence'], 'Context byte witness did not round-trip')
    rejected = rows[2]
    check(rejected['receipt']['admitted'] is False and rejected['receipt']['ok'] is False and
          rejected['receipt']['revisionEvidence'] is None and
          rejected['returnedContextLink']['state'] == 'returned-sequence-unavailable',
          'Unadmitted handler result gained publication evidence')
    return dict(zipPath=str(path), zipSha256=report['zipSha256'], cycleEvidence=evidence)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('fixture_result', type=Path)
    parser.add_argument('output_directory', type=Path)
    args = parser.parse_args()
    exported = json.loads(args.fixture_result.read_bytes())
    source = (Path(__file__).resolve().parent.parent / 'native' / 'main.cpp').read_bytes()
    check(exported['status'] == 'PASS' and exported['sourceHashes']['native/main.cpp'] == hashlib.sha256(source).hexdigest(),
          'Fixture did not pass on this Native source')
    policy = source_policy(source.decode('utf-8-sig'))
    args.output_directory.mkdir(parents=True, exist_ok=True)
    results = {}
    for variant in ('Checked', 'Optimized'):
        result, = (row for row in exported['results'] if row['variant'] == variant)
        check(result['status'] == 'PASS' and result['hardware'] == 'NOT_TOUCHED', 'Unexpected Native fixture result')
        results[variant] = replay(args.output_directory / f'{variant}.zip', result['mouseCycleAuditReplay'], policy)
    target = args.output_directory / 'mouse-cycle-audit-replay.json'
    with target.open('x', encoding='utf-8') as stream:
        json.dump(dict(status='PASS', scope='Native fixture capture; synthetic ZIP and writer identity; no hardware',
                       fixtureResult=str(args.fixture_result.resolve()), results=results), stream, indent=2)
    print(target.resolve())


if __name__ == '__main__':
    main()
