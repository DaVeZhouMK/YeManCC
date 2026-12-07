import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import warnings
from zipfile import ZipFile

from log_lane_audit import UiActionLinkEvidence, audit_zip
from verify_log_line_locator import verify_line


class UiActionRepeatHidTest(unittest.TestCase):
    def test_native_route_counts_keep_unknown_and_exclude_nested_carriers(self):
        emitted = dict(event='gamepad-ui-input-emitted', target='yemancc', action='nav-up')
        child = dict(emitted, target='custom-steam-library')
        blocked = dict(event='gamepad-ui-input-dropped', action='nav-up')
        rows = [emitted, dict(emitted, repeat=False), dict(child, repeat=True),
                dict(child, repeat=1), dict(blocked, repeat=True), blocked]
        lines = [json.dumps(row).encode() + b'\r\n' for row in rows[:-1]] + [json.dumps(rows[-1]).encode()]
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'routes.zip'
            with ZipFile(path, 'w') as archive:
                archive.writestr('native-detail.log.1', b''.join(lines))
                archive.writestr('nested/native-detail.log', json.dumps(dict(child, repeat=True))+'\n')
            report = audit_zip(path, {'baseEvents': []})
            evidence = report['commonEvidence']['uiActionLinkEvidence']
            groups = evidence['nativeRepeatRowsV1']['groups']
            self.assertEqual(len(groups), len(lines))
            self.assertEqual(sum(group['physicalLineBytes'] for group in groups), sum(map(len, lines)))
            for group in groups:
                w = group['example']
                self.assertEqual(group['physicalLineBytes'], len(lines[w['line'] - 1]))
                verified = verify_line(path, report['zipSha256'], w['file'], w['archiveEntryOccurrence'],
                                       w['line'], w['byteOffset'], w['byteLength'], w['rawLineSha256'])
                self.assertEqual(verified['state'], 'verified-line-bytes')
        self.assertEqual(evidence['nativeRepeatRowsV1']['byRoute'], {
            'yemancc': {'unknown': 1, 'non-repeat': 1},
            'custom-steam-library': {'repeat': 1, 'invalid': 1},
            'admission-drop': {'repeat': 1, 'unknown': 1},
        })
        self.assertEqual(evidence['keysByState'], {})

    def test_root_rotation_witnesses_bind_member_occurrence_and_original_bytes(self):
        link = dict(schema=1, session='7:10', sequence=1)
        native = dict(event='gamepad-ui-input-emitted', target='yemancc', action='nav-up', pid=7,
                      writerProcessCreation100ns='10', uiActionLink=link, repeat=True)
        frontend = dict(event='frontend-trace', where='gamepad-admission', writerEnvelopeSchema=1,
                        writerPid=7, writerProcessCreation100ns='10',
                        trace=dict(stage='exec-run', action='nav-up', uiActionLink=link))
        with tempfile.TemporaryDirectory() as folder, warnings.catch_warnings():
            warnings.filterwarnings('ignore', message='Duplicate name:', category=UserWarning)
            path = Path(folder) / 'fixture.zip'
            with ZipFile(path, 'w') as z:
                z.writestr('native-detail.log.1', b'{}\n')
                z.writestr('native-detail.log.1', b'{}\r\n' + json.dumps(native).encode() + b'\r\n')
                z.writestr('frontend-trace.log.1', json.dumps(frontend).encode() + b'\n')
            report = audit_zip(path, {'baseEvents': []})
            example, = report['commonEvidence']['uiActionLinkEvidence']['examples']
            self.assertEqual(example['state'], 'matched-reported-stages')
            witnesses = example['firstWitnessByStage']
            route_example = report['commonEvidence']['uiActionLinkEvidence']['nativeRepeatRowsV1']['groups'][0]
            self.assertEqual(route_example['example'], witnesses['native-before-send'])
            self.assertEqual(witnesses['native-before-send']['archiveEntryOccurrence'], 1)
            self.assertEqual(witnesses['native-before-send']['byteOffset'], 4)
            for witness in witnesses.values():
                verified = verify_line(path, report['zipSha256'], witness['file'], witness['archiveEntryOccurrence'],
                                       witness['line'], witness['byteOffset'], witness['byteLength'], witness['rawLineSha256'])
                self.assertEqual(verified['state'], 'verified-line-bytes')
            with patch.object(UiActionLinkEvidence, 'MAX_EXAMPLES', 0):
                evidence = audit_zip(path, {'baseEvents': []})['commonEvidence']['uiActionLinkEvidence']
            self.assertEqual(evidence['examples'], [])
            self.assertEqual(evidence['keysByState'], {'matched-reported-stages': 1})

    def test_hid_sample_does_not_qualify_on_explicit_repeat_or_invalid_flag(self):
        sample = dict(schema=1, reportSequence=3, reportObservedTick=40)
        base = dict(event='gamepad-ui-input-emitted', target='yemancc', action='nav-up', pid=7,
                    writerProcessCreation100ns='10', sharedHidSample=sample)
        audit = UiActionLinkEvidence()
        inputs = ({}, {'repeat': False}, {'repeat': True}, {'repeat': 0}, {'repeat': None})
        for sequence, fields in enumerate(inputs, 1):
            row = dict(base, uiActionLink=dict(schema=1, session='7:10', sequence=sequence), **fields)
            audit.observe('native-detail.log', [(sequence, row)], {'archiveEntryOccurrence': 0})
        self.assertEqual(audit.counts['nativeRowsWithValidSharedHidSample'], 2)
        self.assertEqual(audit.counts['nativeRowsWithInvalidSharedHidSample'], 3)
        witnesses = list(audit.actions.values())
        self.assertEqual([item['nativeRepeat'] for item in witnesses],
                         ['unknown', 'non-repeat', 'repeat', 'invalid', 'invalid'])
        self.assertEqual([item.get('sharedHidSample') for item in witnesses], [sample, sample, None, None, None])


if __name__ == '__main__':
    unittest.main()
