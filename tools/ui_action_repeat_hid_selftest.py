import json
from datetime import datetime
from pathlib import Path
import unittest
from unittest.mock import patch
import warnings
from zipfile import ZipFile

from fixtures.sleep_residency.output_scope import fixture_temporary_directory

from log_lane_audit import UiActionLinkEvidence, audit_zip
from verify_log_line_locator import verify_line

PROJECT = Path(__file__).absolute().parents[1]


class UiActionRepeatHidTest(unittest.TestCase):
    def test_window_drop_receipts_are_writer_scoped_even_when_join_index_is_full(self):
        def row(seq, stamp, birth='10'):
            return dict(event='frontend-trace', where='gamepad-admission', writerEnvelopeSchema=1,
                        writerPid=7, writerProcessCreation100ns=birth, time=stamp,
                        trace=dict(stage='entry-drop', action='nav-up', entryGate='test-mode',
                                   uiActionLink=dict(schema=1, session='7:10', sequence=seq)))

        audit = UiActionLinkEvidence()
        t = '2026-12-08T12:00:'
        window = tuple(datetime.fromisoformat(t + s) for s in ('00.000', '01.000'))
        op = dict(writerPid=7, writerProcessCreation100ns='10')
        common = dict(drop_window=window, export_operation=op)
        meta = dict(containerOnly=False, archiveEntryOccurrence=0)
        records = [row(1,t+'00.000'),row(2,t+'01.000'),row(3,t+'00.500','11'),row(4,'unknown')]
        raw = b''.join(json.dumps(r).encode()+b'\r\n' for r in records)
        with patch.object(UiActionLinkEvidence,'MAX_KEYS',0):
            audit.observe('frontend-trace.log.1', enumerate(records,1), meta, raw_member=raw, **common)
            audit.observe('frontend-trace-detail.log', [(1,records[0])], meta, raw_member=raw, **common)
            audit.observe('nested/frontend-trace.log', [(1,records[0])], meta, raw_member=raw, **common)
        groups = audit.window_drop_groups
        self.assertEqual({key:group['rows'] for key,group in groups.items()}, {
            ('frontend-trace.log','entry-drop','in-window'):1,
            ('frontend-trace.log','entry-drop','unqualified-time'):1,
            ('frontend-trace-detail.log','entry-drop','in-window'):1})
        example, = groups[('frontend-trace.log','entry-drop','in-window')]['examples']
        self.assertEqual((example['byteOffset'],example['byteLength'],example['reportedDropReason']),
                         (0,len(raw.splitlines(keepends=True)[0]),'test-mode'))
        self.assertEqual(audit.actions,{})
        audit = UiActionLinkEvidence()
        audit.observe('frontend-trace.log.1', [(1,records[0])], meta, raw_member=raw, **common)
        self.assertEqual(audit.evidence()['keysByState'], {'frontend-only':1})
        self.assertEqual(len(audit.window_drop_groups),1)
        clock = tuple((key,datetime.fromisoformat(t+stamp)) for key,stamp in (
            ('overlayOpen','00.100'),('overlayPress','00.300'),('overlayClose','00.700')))
        records = [row(seq,t+stamp) for seq,stamp in enumerate(
            ('00.000','00.200','00.300','00.600','00.700','00.800'),1)]
        raw = b''.join(json.dumps(r).encode()+b'\n' for r in records)
        audit = UiActionLinkEvidence()
        audit.observe('frontend-trace.log',enumerate(records,1),meta,raw_member=raw,
                      drop_operator_clock=clock,**common)
        self.assertEqual([g['operatorClockRelation'] for g in audit.window_drop_groups.values()], [
            'before-overlayOpen','between-overlayOpen-and-overlayPress','same-local-label-as-overlayPress',
            'between-overlayPress-and-overlayClose','same-local-label-as-overlayClose','after-overlayClose'])
        records = [dict(row(i,t+'00.200'),powerGeneration=p) for i,p in enumerate((3,4,True,5,3),1)]
        raw = b''.join(json.dumps(r).encode()+b'\n' for r in records)
        audit = UiActionLinkEvidence()
        with patch.object(UiActionLinkEvidence,'MAX_DROP_POWER_GROUPS',2):
            audit.observe('frontend-trace.log',enumerate(records,1),meta,raw_member=raw,
                          drop_operator_clock=clock,**common)
        group, = audit.window_drop_groups.values()
        self.assertEqual(group['rowsByReportedPowerGeneration'], {'3':2,'4':1})
        self.assertEqual((group['rowsWithoutQualifiedPower'],group['rowsBeyondPowerGroupLimit']), (1,1))


    def test_native_route_counts_keep_unknown_and_exclude_nested_carriers(self):
        emitted = dict(event='gamepad-ui-input-emitted', target='yemancc', action='nav-up')
        child = dict(emitted, target='custom-steam-library')
        blocked = dict(event='gamepad-ui-input-dropped', action='nav-up')
        rows = [emitted, dict(emitted, repeat=False), dict(child, repeat=True),
                dict(child, repeat=1), dict(blocked, repeat=True), blocked]
        lines = [json.dumps(row).encode() + b'\r\n' for row in rows[:-1]] + [json.dumps(rows[-1]).encode()]
        with fixture_temporary_directory(PROJECT, prefix='ymcc-action-repeat-', single_slot=True) as folder:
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
        with fixture_temporary_directory(PROJECT, prefix='ymcc-action-repeat-', single_slot=True) as folder, warnings.catch_warnings():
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
