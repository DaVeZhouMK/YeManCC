"""Verify the AI reader against files emitted by the isolated Native fixture."""
import hashlib
import json
from pathlib import Path
import sys
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
from ai_log_reader import iter_summary_records, verify_compact_summary


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_archive(source, output, case, snapshot_name, raw, writer):
    snapshot_bytes = (source / snapshot_name).read_bytes()
    tick = str(json.loads(snapshot_bytes)['snapshotAtTick'])
    operation = dict(schema=1, id=f"{writer['writerPid']}-{tick}-1", writerPid=writer['writerPid'],
        writerProcessCreation100ns=writer['writerProcessCreation100ns'], ordinal='1', startedTickMs=tick,
        scope='admitted-ordinary-log-export;diagnostic-correlation-only')
    archive = output / f'{case}-fixture.zip'
    summary = output / f'{case}-summary.jsonl'
    manifest = f"processId={writer['writerPid']}\nexportOperation={json.dumps(operation)}\n"
    with zipfile.ZipFile(archive, 'x', compression=zipfile.ZIP_DEFLATED) as package:
        package.writestr('steam-game-link-current.json', snapshot_bytes)
        package.writestr('native-lifecycle.log', raw)
        package.writestr('YeManCC-export-manifest.txt', manifest)
    frames = list(iter_summary_records(archive))
    with summary.open('x', encoding='utf-8') as stream:
        stream.writelines(json.dumps(frame) + '\n' for frame in frames)
    verified = verify_compact_summary(archive, summary)
    require(verified['state'] == 'verified', f'{case}: summary verification failed: {verified}')
    footer = frames[-1]
    comparison = footer['steamGameLinkCurrentReceiptComparisonV1']
    binding = footer['steamGameLinkCurrentBindingDiagnosticsV1']
    require(binding['reportedStage'] == 'window-lookup-cloaked' and
            binding['windowRefusalV1']['state'] == 'lookup-returned-no-eligible-candidate',
            f'{case}: wrong window refusal')
    search = comparison.get('publicationKeySearchV1')
    assessment = comparison['publicationAssessmentV1']
    disposition = comparison['snapshotPublicationDispositionV1']
    require(disposition['state'] == 'consistent-with-key-fields' and
            disposition['reportedDisposition'] == ('not-admitted' if case == 'quiet' else 'key-stamped'),
            f'{case}: snapshot key disposition is inconsistent')
    if case == 'paired':
        require(assessment == 'matching-published-core' and search['state'] == 'one-distinct-line-with-key' and
                comparison['reportedSnapshotPublicationKeyV1'] == writer and search['retainedLineCopies'] == 1 and
                comparison['sameTickBindingStageCoverageV1']['rowsByStageAgreement'] == {'equal': 1},
                'paired: expected exactly one matching publication and binding stage')
        require(search['fieldAgreementV1']['bindingStageAgreementV1']['copiesByAgreement'] == {'equal': 1},
                'paired: exact-key binding stage does not match')
        witness, = search['witnesses']
        digest = hashlib.sha256(raw).hexdigest()
        require(witness['entry'] == 'native-lifecycle.log' and witness['archiveEntryOccurrence'] == 0 and
                witness['line'] == 1 and witness['byteOffset'] == 0 and witness['byteLength'] == len(raw) and
                witness['rawLineSha256'] == witness['memberSha256'] == digest,
                'paired: witness does not identify the produced Native row bytes')
    elif case == 'quiet':
        require(assessment == 'snapshot-publication-not-admitted' and search is None,
                'quiet: unexpectedly identified a publication')
    else:
        expected_assessment, expected_state, copies, relation = {
            'different-key': ('no-retained-line-with-key', 'no-retained-line-with-key', 0, 'different-reported-key'),
            'same-key-stage-conflict': ('binding-stage-disagrees', 'one-distinct-line-with-key', 1, 'equal-reported-key'),
            'same-key-distinct-lines': ('different-line-bytes-share-key', 'different-line-bytes-share-key', 2,
                                        'equal-reported-key'),
        }[case]
        require(assessment == expected_assessment and search['state'] == expected_state and
                search['retainedLineCopies'] == copies, f'{case}: incorrect exact-key verdict')
        if case == 'same-key-stage-conflict':
            require(search['fieldAgreementV1']['bindingStageAgreementV1']['copiesByAgreement'] == {'different': 1},
                    f'{case}: exact-key stage conflict not reported')
        stage_coverage = comparison['sameTickBindingStageCoverageV1']
        expected_counts = {'different': 1, 'equal': 1} if copies == 2 else {'different': 1}
        require(stage_coverage['rowsByStageAgreement'] == expected_counts, f'{case}: incorrect stage counts')
        groups = stage_coverage['stageDifferencesByPublicationKeyV1']['byRelation']
        require(set(groups) == {relation} and groups[relation]['rows'] == 1, f'{case}: incorrect key relation')
        witness = groups[relation]['firstRetainedRow']
        offset = witness['byteOffset']
        conflict_line = raw.splitlines(keepends=True)[-1]
        require(witness['reportedStage'] == 'window-lookup-tool-style' and witness['line'] == (2 if copies == 2 else 1)
                and offset == len(raw) - len(conflict_line) and witness['byteLength'] == len(conflict_line)
                and witness['rawLineSha256'] == hashlib.sha256(conflict_line).hexdigest(),
                f'{case}: stage conflict witness did not identify the changed row')
    return dict(case=case, verification=verified, stage=binding['reportedStage'], assessment=assessment,
                archive=str(archive), summary=str(summary), publicationWitnesses=search['witnesses'] if search else [])


def main(source, output):
    raw = (source / 'native-lifecycle.log').read_bytes()
    line, = raw.splitlines(keepends=True)
    row = json.loads(line)
    writer = row['logPublicationV1']
    changed = dict(row, bindingStageV1='window-lookup-tool-style')
    conflict = (json.dumps(changed) + '\n').encode('utf-8')
    different = dict(changed, logPublicationV1=dict(writer, sequence=str(int(writer['sequence']) + 1)))
    cases = (
        ('paired', 'paired-snapshot.json', raw),
        ('quiet', 'steam-game-link-current.json', raw),
        ('different-key', 'paired-snapshot.json', (json.dumps(different) + '\n').encode('utf-8')),
        ('same-key-stage-conflict', 'paired-snapshot.json', conflict),
        ('same-key-distinct-lines', 'paired-snapshot.json', raw + conflict),
    )
    return [check_archive(source, output, case, snapshot_name, content, writer)
            for case, snapshot_name, content in cases]


if __name__ == '__main__':
    print(json.dumps(main(*(Path(arg).resolve() for arg in sys.argv[1:]))))
