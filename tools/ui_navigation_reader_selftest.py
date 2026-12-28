import json
from pathlib import Path
import unittest
import zipfile

from log_lane_audit import UiActionLinkEvidence, audit_zip
from fixtures.sleep_residency.output_scope import fixture_temporary_directory
from ai_log_reader import native_ui_action_link_projection


class UiNavigationReaderTests(unittest.TestCase):
    birth = '134394455061639721'

    def row(self, stage, sequence=1, action='page-next', **detail):
        return dict(event='frontend-trace', where='gamepad-admission', writerEnvelopeSchema=1, writerPid=314,
                    writerProcessCreation100ns=self.birth, trace=dict(stage=stage, action=action,
                    uiActionLink=dict(schema=1, session='314:121', sequence=sequence), **detail))

    def audit(self, front, *, anchor=True):
        collector = UiActionLinkEvidence()
        collector.observe('frontend-trace.log.1', enumerate(front, 1), {'archiveEntryOccurrence': 0})
        if anchor:
            native = dict(self.row('nav-start')['trace'], event='gamepad-ui-input-emitted', target='yemancc',
                          pid=314, writerProcessCreation100ns=self.birth)
            collector.observe('native-detail.log', [(1, native)], {'archiveEntryOccurrence': 0})
        return collector.evidence()

    def test_exact_begin_and_resolved_failure(self):
        result = self.audit([self.row('nav-start'), self.row('nav-rejected', routerFailure=16)])
        self.assertEqual(result['keysByState'], {'matched-reported-stages': 1})
        match = result['examples'][0]
        self.assertEqual(match['frontendStages'], {'nav-start': 1, 'nav-rejected': 1})
        self.assertEqual(match['firstWitnessByStage']['nav-rejected']['routerFailure'], 16)
        self.assertNotIn('nav-done', match['frontendStages'])

    def test_native_compact_link_preserves_join_and_rejects_conflicts(self):
        native = dict(event='gamepad-ui-input-emitted', target='yemancc', pid=314,
                      writerProcessCreation100ns=self.birth, action='page-next', uiActionLinkV2=['314:121', 1])
        before = json.dumps(native)
        projected = native_ui_action_link_projection(native)
        self.assertEqual(projected, {'state': 'restored', 'fields': {'uiActionLink': self.row('nav-done')['trace']['uiActionLink']}})
        self.assertEqual(json.dumps(native), before)

        def evaluate(row):
            collector = UiActionLinkEvidence()
            collector.observe('native-detail.log', [(1, row)], {'archiveEntryOccurrence': 0})
            collector.observe('frontend-trace.log.1', [(1, self.row('nav-rejected', routerFailure=16))],
                              {'archiveEntryOccurrence': 0})
            return collector.evidence()

        legacy = {**native, **projected['fields']}
        del legacy['uiActionLinkV2']
        v3 = {k: v for k, v in native.items() if k != 'uiActionLinkV2'}
        v3['uiActionLinkV3'] = ['121', 1]
        self.assertEqual(evaluate(legacy), evaluate(native))
        self.assertEqual(evaluate(v3), evaluate(native))
        self.assertEqual(evaluate(native)['keysByState'], {'matched-reported-stages': 1})
        for malformed in (dict(native, **projected['fields']), dict(native, pid=315),
                          dict(native, uiActionLinkV2=['314:121', True]),
                          dict(native, uiActionLinkV2=['314:121', 1 << 53]),
                          dict(native, uiActionLinkV2=['314:18446744073709551616', 1]),
                          dict(native, uiActionLinkV2=['314:121', 1, 2]),
                          dict(native, writerProcessCreation100ns=None),
                          dict(v3, uiActionLinkV2=native['uiActionLinkV2']),
                          dict(v3, uiActionLinkV3=['0', 1]), dict(v3, uiActionLinkV3=['0121', 1]),
                          dict(v3, uiActionLinkV3=['18446744073709551616', 1]),
                          dict(v3, uiActionLinkV3=['314:121', 1]), dict(v3, uiActionLinkV3=[121, 1]),
                          dict(v3, pid=True), dict(v3, writerProcessCreation100ns=None)):
            with self.subTest(malformed=malformed):
                view = evaluate(malformed)
                self.assertEqual(view['keysByState'], {'frontend-only': 1})
                self.assertEqual(view['counts']['invalidLinkOrWriterRows'], 1)
        self.assertIsNone(native_ui_action_link_projection(dict(native, target='custom-steam-library')))

    def test_gate_and_exception_keep_separate_action_keys(self):
        result = self.audit([self.row('nav-not-started', gate='after-queue', reason='page-lock'),
                             self.row('nav-fail', sequence=2, failureAt='after-push')])
        self.assertEqual(result['keysByState'], {'matched-reported-stages': 1, 'frontend-only': 1})
        gate, error = result['examples']
        self.assertEqual(gate['firstWitnessByStage']['nav-not-started']['reason'], 'page-lock')
        self.assertEqual(error['firstWitnessByStage']['nav-fail']['failureAt'], 'after-push')

    def test_writer_mismatch_and_legacy_are_not_joined(self):
        other = dict(self.row('nav-done'), writerProcessCreation100ns='12')
        legacy = self.row('nav-start'); del legacy['trace']['uiActionLink']
        bad = self.row('nav-done', action='back')
        result = self.audit([other, legacy, bad])
        self.assertEqual(result['keysByState'], {'frontend-only': 1, 'native-only': 1})
        self.assertEqual(result['counts']['legacyNavigationRowsWithoutLink'], 1)
        self.assertEqual(result['counts']['invalidLinkOrWriterRows'], 1)

    def test_invalid_optional_fields_do_not_become_witnesses(self):
        result = self.audit([self.row('nav-rejected', routerFailure=True),
                             self.row('nav-not-started', gate='after-queue', reason='page-command-handled')])
        seen = result['examples'][0]['firstWitnessByStage']
        self.assertNotIn('routerFailure', seen['nav-rejected'])
        self.assertNotIn('reason', seen['nav-not-started'])

    def test_power_scope_change_is_only_reported_after_queue(self):
        for gate, expected in (('after-queue', 'power-scope-changed'), ('before-queue', None)):
            with self.subTest(gate=gate):
                result = self.audit([self.row('nav-not-started', gate=gate, reason='power-scope-changed')])
                witness = result['examples'][0]['firstWitnessByStage']['nav-not-started']
                self.assertEqual(witness.get('reason'), expected)

    def test_linked_drop_reason_preserves_first_guard_and_rejects_conflicts(self):
        guard = dict(schema=1, scope='original-short-circuit-at-execution;null=not-evaluated',
                     overlaySessionMatch=True, epochMatch=False, loopAllowed=None, childOwned=None)
        result = self.audit([
            self.row('exec-drop', action='confirm', execGuard=guard, loopAllowed=False),
            self.row('exec-drop', 2, action='nav-down', entryGate='power-scope-changed'),
            self.row('entry-drop', 3, action='back', entryGate='test-mode'),
            self.row('exec-drop', 4, action='confirm', execGuard=guard, entryGate='engine-gone-at-exec'),
            self.row('exec-drop', 5, action='nav-left', execGuard=dict(guard, loopAllowed=False)),
            self.row('entry-drop', 6, action='back', entryGate=['test-mode']),
        ], anchor=False)
        self.assertEqual(result['linkedDropRowsV1']['byStageAndReportedReason'], {
            'entry-drop': {'test-mode': 1, 'unknown': 1},
            'exec-drop': {'owner-epoch': 1, 'power-scope-changed': 1, 'unknown': 2}})
        by_sequence = {e['sequence']: e['firstWitnessByStage'] for e in result['examples']}
        self.assertEqual(by_sequence[1]['exec-drop']['reportedDropReason'], 'owner-epoch')
        self.assertNotIn('reportedDropReason', by_sequence[4]['exec-drop'])
        self.assertNotIn('reportedDropReason', by_sequence[5]['exec-drop'])

    def test_archive_rotation_retains_failed_stage(self):
        with fixture_temporary_directory(Path(__file__).absolute().parents[1], prefix='ymcc-ui-navigation-', single_slot=True) as directory:
            file = Path(directory) / 'navigation.zip'
            with zipfile.ZipFile(file, 'w') as archive:
                archive.writestr('frontend-trace.log.1', json.dumps(self.row('nav-fail', failureAt='router-push'))+'\n')
            result = audit_zip(file, {'baseEvents': []})['commonEvidence']['uiActionLinkEvidence']
        self.assertEqual(result['examples'][0]['firstWitnessByStage']['nav-fail']['file'], 'frontend-trace.log.1')
        self.assertTrue(result['missingStageIsUnknown'])
        self.assertFalse(result['postAcceptedOrNavigationProven'])

    def test_native_repeat_requires_a_unique_native_identity(self):
        def native(seq, **fields):
            return dict(event='gamepad-ui-input-emitted', target='yemancc', pid=314, action='page-next',
                        writerProcessCreation100ns=self.birth, uiActionLink=dict(schema=1, session='314:121',
                        sequence=seq), **fields)

        with fixture_temporary_directory(Path(__file__).absolute().parents[1], prefix='ymcc-ui-navigation-', single_slot=True) as directory:
            file = Path(directory) / 'repeat.zip'
            rows = [native(1, repeat=True), native(2, repeat=False), native(3), native(4, repeat=1),
                    native(5, repeat=True), native(5, repeat=False)]
            front = [self.row('nav-done', 1), dict(self.row('nav-done', 2), writerProcessCreation100ns='12'),
                     self.row('nav-start', 5)]
            with zipfile.ZipFile(file, 'w') as archive:
                archive.writestr('native-detail.log', ''.join(json.dumps(row)+'\n' for row in rows))
                archive.writestr('frontend-trace.log', ''.join(json.dumps(row)+'\n' for row in front))
            result = audit_zip(file, {'baseEvents': []})['commonEvidence']['uiActionLinkEvidence']
        self.assertEqual(result['keysByNativeRepeatAndLinkState'], {
            'matched-reported-stages': {'repeat': 1}, 'native-only': {'non-repeat': 1, 'unknown': 1, 'invalid': 1}})
        self.assertNotIn('nativeRepeat', next(row for row in result['examples'] if row['state'] == 'ambiguous'))
        self.assertNotIn('nativeRepeat', next(row for row in result['examples'] if row['state'] == 'frontend-only'))
        self.assertFalse(result['postAcceptedOrNavigationProven'])


if __name__ == '__main__':
    unittest.main()
