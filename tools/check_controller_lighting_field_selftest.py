"""Synthetic complete archive checks; these fixtures are never field proof."""
import hashlib
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
import warnings
from zipfile import ZipFile

sys.dont_write_bytecode = True
if __name__ == '__main__':
    sys.path.insert(0, str(Path(__file__).resolve().parent))
from fixtures.sleep_residency.output_scope import fixture_temporary_directory

from check_controller_lighting_field import REFERENCE_NAMES, check_cycle, check_field, compare_examples, read_references
from check_log_field_inputs import EXPORT_MANIFEST_NAME, NATIVE_BUILD_MARKER, RUNNING_NATIVE_AVAILABILITY, RUNNING_NATIVE_SCOPE
from controller_lighting_receipt_evidence_selftest import OP, row
from verify_log_line_locator import verify_line

sha = lambda data: hashlib.sha256(data).hexdigest()


class LightingFieldTests(unittest.TestCase):
    def setUp(self):
        temp = fixture_temporary_directory(Path(__file__).absolute().parents[1], prefix='controller-lighting-field-', single_slot=True)
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.source = self.directory / 'main.cpp'
        self.source.write_text('const char* kBaseEvents[] = {"gamepad-setLed"};', encoding='utf-8')
        self.build = 'a' * 64
        self.marker = NATIVE_BUILD_MARKER + self.build
        exe = '\0'.join((self.marker, 'gamepad-setLed', *REFERENCE_NAMES.values(), '')).encode()
        self.native = sha(exe)
        self.reference = 'PowerControl/HandheldCompanion-Runtime/Fixture/HandheldCompanion.dll'
        self.package = self.zip('YeManCC', [('YeManCC/YeManCC.exe', exe), (self.reference, b'fixture-hc')])
        (self.directory / 'DELIVERY-VERIFIED.json').write_text(json.dumps(dict(
            nativeBuildId=self.build, nativeSha256=self.native, zipSha256=sha(self.package.read_bytes()))), encoding='utf-8')

    def zip(self, name, members):
        path = self.directory / (name + '.zip')
        with ZipFile(path, 'w') as z, warnings.catch_warnings():
            warnings.simplefilter('ignore', UserWarning)
            for key, value in members:
                z.writestr(key, value)
        return path

    def run_field(self, members, *, marker=None, report_op=OP, native=None, device_local_window=None, export_clock=None):
        manifest = f'processId=37\nnativeSha256={native or self.native}\nexportOperation={json.dumps(OP)}\n'
        if export_clock is not None:
            manifest += f'exportedAtLocal={export_clock}\n'
        avail = dict(exportOperation=report_op, runningNativeBuild=dict(schemaVersion=1,
            evidenceScope=RUNNING_NATIVE_SCOPE, markerKnown=True, compiledMarker=marker or self.marker,
            writerPid=OP['writerPid'], writerProcessCreation100ns=OP['writerProcessCreation100ns']))
        field = self.zip('field', [(EXPORT_MANIFEST_NAME, manifest), (RUNNING_NATIVE_AVAILABILITY, json.dumps(avail))] + [
            (name, rows if isinstance(rows, bytes) else ''.join(json.dumps(r) + '\n' for r in rows))
            for name, rows in members])
        return check_field(self.directory, field, self.source, device_local_window=device_local_window)

    def test_match_mismatch_missing_reference_and_distinct_writer_lane(self):
        yes = row(helperReceipt=dict(reportedHcFileSha256=sha(b'fixture-hc'), reportedDeviceCoreFileSha256='b'*64))
        no = row(helperReceipt=dict(reportedHcFileSha256='c'*64))
        d = self.run_field([('native-lifecycle.log', [yes, no, row(), row(pid=38)]), ('native-detail.log', [yes])])
        self.assertEqual(d['state'], 'retained-examples-reviewed')
        self.assertEqual(d['retainedLightingV1']['lowFrequencyReceiptMisrouteRows'], 1)
        self.assertEqual(d['retainedLightingV1']['exportWriterReceiptStates'], {'backend-ok': 3})
        compared = d['componentComparisonV1']['examples']
        with ZipFile(self.directory / 'field.zip') as z:
            raw = z.read('native-lifecycle.log')
        self.assertEqual([entry['line'] for entry in compared], [3, 2, 1])
        for i, entry in zip([3, 2, 1], compared, strict=True):
            loc = entry['locator']
            start = loc['byteOffset']
            segment = raw[start:start + loc['byteLength']]
            self.assertEqual(loc['line'], i)
            self.assertEqual(loc['archiveSha256'], d['fieldIdentity']['zipSha256'])
            self.assertEqual(loc['rawLineSha256'], sha(segment))
            self.assertTrue(loc['spanIncludesLf'] and segment.endswith(b'\n'))
        c, b, a = [x['fields'] for x in compared]
        self.assertEqual(a['reportedHcFileSha256']['matchingMembers'], [self.reference])
        self.assertEqual(a['reportedDeviceCoreFileSha256']['state'], 'no-packaged-reference')
        self.assertEqual(b['reportedHcFileSha256']['state'], 'differs-from-all-packaged-candidates')
        self.assertEqual(c['reportedHcFileSha256']['state'], 'not-reported-or-invalid')
        self.assertFalse(d['physicalEffectProven'] or d['moduleLoadProven'] or d['actionWindowProven'])

    def test_device_local_window_selects_byte_backed_older_rows_before_example_limit(self):
        t = '2026-12-08T14:03:'
        turn_on = row(time=t+'25.000', requestedColor='#FfaA00', requestedColor2='#040506', speed=55,
                      helperReceipt=dict(reportedHcFileSha256=sha(b'fixture-hc')))
        turn_off = row(time=t+'27.001', enabled=False, speed=True, requestedColor='invalid')
        later = row(time=t+'28.000')  # exactly the exclusive end
        noise = [row(time=t+'29.000')] * 34
        wrong = row(time=t+'25.000', writerProcessCreation100ns='1')
        data = [('native-lifecycle.log', [wrong, row(time=t+'24.999'), turn_on, turn_off, later,
                                         row(time='not-a-time'), *noise]), ('native-detail.log', [turn_on])]
        on_window = self.run_field(data, device_local_window=(t+'25.000', t+'28.000'))
        self.assertEqual(on_window['state'], 'retained-examples-reviewed')
        receipts = on_window['retainedLightingV1']
        self.assertEqual(receipts['deviceLocalWindowV1']['retainedRowsByRelation'],
                         {'before': 1, 'in-window': 2, 'at-or-after': 35, 'unqualified-time': 1})
        self.assertEqual(receipts['exportWriterReceiptStates'], {'backend-ok':39})
        self.assertEqual(receipts['examplesOmitted'], 0)
        off, on = receipts['examples']
        self.assertEqual((off['line'], on['line']), (4,3))
        request = on['reported']
        self.assertEqual((request['requestedColor'], request['requestedColor2'], request['requestedSpeedPercent']),
                         ('#ffaa00', '#040506', 55))
        self.assertIsNone(off['reported']['requestedColor'])
        self.assertIsNone(off['reported']['requestedSpeedPercent'])
        with ZipFile(self.directory / 'field.zip') as z:
            raw = z.read('native-lifecycle.log')
        for example in receipts['examples']:
            loc = example['locator']
            self.assertEqual(loc['rawLineSha256'], sha(raw.splitlines(keepends=True)[loc['line'] - 1]))
        self.assertFalse(on_window['physicalEffectProven'] or on_window['actionWindowProven'])
        self.assertEqual(self.run_field(data, device_local_window=(t+'40.000',t+'41.000'))['state'],
                         'same-writer-low-receipts-not-observed-in-window')

    def test_export_clock_guards_lighting_context_without_fabricating_precision(self):
        t = '2026-12-08T14:03:'
        members = [('native-lifecycle.log', [row(time=t+'25.700')])]
        same_second = self.run_field(members, export_clock=t+'25', device_local_window=(t+'25.500',t+'26.000'))
        self.assertEqual(same_second['state'], 'retained-examples-reviewed')
        self.assertEqual(same_second['deviceLocalWindowExportClockV1']['endState'], 'no-late-end-warning')
        longer = self.run_field(members, export_clock=t+'25', device_local_window=(t+'25.500',t+'26.001'))
        self.assertEqual(longer['state'], 'retained-examples-reviewed')
        self.assertEqual(longer['deviceLocalWindowExportClockV1']['endState'], 'window-end-beyond-export-stamp-second')
        late = self.run_field(members, export_clock=t+'24', device_local_window=(t+'25.000',t+'26.000'))
        self.assertEqual(late['state'], 'window-start-after-reported-export')
        self.assertNotIn('retainedLightingV1', late)
        field = self.directory / 'field.zip'
        sidecar = self.directory / 'late.json'
        sidecar.write_text(json.dumps(dict(schemaVersion=1, fieldZipSha256=sha(field.read_bytes()),
            startLocal=t+'25', endLocalExclusive=t+'26', request={'kind':'off'},
            observations={'left':'not-as-requested', 'right':'unknown'})), encoding='utf-8')
        step = check_field(self.directory, field, self.source, operator_step=sidecar)['operatorStepV1']
        self.assertEqual(step['state'], 'window-start-after-reported-export')
        self.assertEqual(step['reportedStep']['observations']['left'], 'not-as-requested')
        self.assertNotIn('operatorEffectBoundaryV1', step)
        invalid = self.run_field(members, export_clock='unparseable', device_local_window=(t+'25.000',t+'26.000'))
        self.assertEqual(invalid['state'], 'retained-examples-reviewed')
        self.assertEqual(invalid['deviceLocalWindowExportClockV1']['state'], 'export-time-invalid')

    def test_operator_step_requires_bound_unique_exact_request_and_keeps_sides_separate(self):
        t = '2026-12-08T14:03:'
        solid = row(time=t+'25.100', mode='solid', requestedColor='#ff0000', brightness=60)
        off = row(time=t+'28.000', mode='solid', enabled=False, brightness=0)
        note = dict(schemaVersion=1, startLocal=t+'25', endLocalExclusive=t+'28',
                    request=dict(kind='solid', color='#FF0000', brightnessPercent=60),
                    observations=dict(left='as-requested', right='changed-then-reverted'))
        sidecar = self.directory / 'operator-step.json'

        def run(rows, *, patch=None, wrong_zip=False):
            self.run_field([('native-lifecycle.log', rows), ('native-detail.log', [solid])])
            field = self.directory / 'field.zip'
            sidecar.write_text(json.dumps({**note, 'fieldZipSha256': 'f'*64 if wrong_zip else sha(field.read_bytes()),
                                                **(patch or {})}), encoding='utf-8')
            return check_field(self.directory, field, self.source, operator_step=sidecar)

        report = run([solid, off])
        observation = report['operatorStepV1']
        self.assertEqual(observation['state'], 'one-retained-request-matches')
        self.assertEqual(observation['reportedStep']['observations'], note['observations'])
        self.assertEqual(observation['receipt']['locator']['line'], 1)
        sides = observation['operatorEffectBoundaryV1']['sides']
        self.assertEqual(sides['left']['state'], 'reported-as-requested-beside-backend-ok')
        self.assertEqual(sides['right']['state'], 'reported-reversion-beside-backend-ok')
        self.assertFalse(report['physicalEffectProven'] or report['actionWindowProven'])
        self.assertEqual(run([solid, solid])['operatorStepV1']['state'], 'multiple-retained-low-receipts')
        self.assertEqual(run([solid, dict(off, time='unknown')])['operatorStepV1']['state'], 'retained-receipt-time-unqualified')
        mismatch = run([dict(solid, brightness=61)])['operatorStepV1']
        self.assertEqual(mismatch['state'], 'retained-request-does-not-match')
        self.assertNotIn('operatorEffectBoundaryV1', mismatch)
        self.assertEqual(run([off])['operatorStepV1']['state'], 'no-retained-low-receipt')
        self.assertEqual(run([dict(solid, ok=False)])['operatorStepV1']['receipt']['state'], 'backend-not-ok')
        dark = run([dict(off, time=t+'26')], patch=dict(request=dict(kind='off'),
                                                      observations=dict(left='unknown', right='not-as-requested')))
        self.assertEqual(dark['operatorStepV1']['state'], 'one-retained-request-matches')
        self.assertEqual(dark['operatorStepV1']['reportedStep']['observations']['left'], 'unknown')
        wrong = run([solid, off], wrong_zip=True)
        self.assertEqual(wrong['operatorStepV1']['state'], 'field-zip-sha-mismatch')
        self.assertNotIn('reportedStep', wrong['operatorStepV1'])
        self.assertNotIn('deviceLocalWindowV1', wrong['retainedLightingV1'])
        with self.assertRaisesRegex(ValueError, 'window differ'):
            check_field(self.directory, self.directory / 'field.zip', self.source, operator_step=sidecar,
                        device_local_window=(t+'25.000', t+'29.000'))

    def test_cycle_does_not_pair_across_power_overlap_or_repeat_receipts(self):
        t = '2026-12-08T14:03:'
        solid = row(time=t+'25.100', mode='solid', requestedColor='#ff0000', brightness=60)
        off = row(time=t+'26.000', enabled=False, brightness=0)
        restored = dict(solid, time=t+'27.100')
        paths = [self.directory / f'step{i}.json' for i in range(3)]
        field = self.directory / 'field.zip'
        requests = [dict(kind='solid',color='#ff0000',brightnessPercent=60), dict(kind='off'),
                    dict(kind='solid',color='#FF0000',brightnessPercent=60)]

        def run(records, *, note_edit=None, marker=None, extra=(), export_clock=None, detail=None):
            self.run_field([('native-lifecycle.log', records), ('native-detail.log',
                            [solid, off, restored] if detail is None else detail),
                            *extra], marker=marker, export_clock=export_clock)
            for i, path in enumerate(paths):
                note = dict(schemaVersion=1, fieldZipSha256=sha(field.read_bytes()), startLocal=t+str(25+i),
                            endLocalExclusive=t+str(26+i), request=requests[i], observations=dict(left='as-requested',
                            right='changed-then-reverted' if i==2 else 'unknown'))
                path.write_text(json.dumps({**note, **(note_edit or {}).get(i,{})}),encoding='utf-8')
            return check_cycle(self.directory, field, self.source, paths)

        detail_only = run([solid, restored], detail=[off, dict(off, writerProcessCreation100ns='999'),
                                                    dict(off, time=t+'25.999')])
        self.assertEqual(detail_only['state'], 'incomplete-unique-request-candidates')
        routing = detail_only['nextEvidenceDecisionV1']
        self.assertEqual(routing['state'], 'review-existing-detail-lane-lighting-receipt-routing')
        self.assertEqual(routing['highFrequency'], 'keep-off')
        self.assertEqual(routing['affectedSteps'], [dict(step='off', inWindowDetailRows=1)])
        self.assertEqual(detail_only['steps'][1]['state'], 'no-retained-low-receipt')
        self.assertNotIn('receipt', detail_only['steps'][1])
        self.assertNotIn('componentContinuityV1', detail_only)
        unrelated = run([solid, restored], detail=[dict(off, writerProcessCreation100ns='999'),
                                                   dict(off, time=t+'27.000')])
        self.assertNotIn('nextEvidenceDecisionV1', unrelated)

        rainbow = dict(kind='rainbow',brightnessPercent=60,speedPercent=35)
        notes = {0:dict(request=rainbow),2:dict(request=rainbow)}
        rainbow_rows = [dict(solid, mode='rainbow', speed=35),off,dict(restored, mode='rainbow',speed=35)]
        r = run(rainbow_rows, note_edit=notes)
        self.assertEqual(r['state'], 'three-retained-requests-match-same-writer-power')
        self.assertEqual(r['nextEvidenceDecisionV1']['reportedAnomalies'][0]['step'], 'same-rainbow')
        self.assertFalse(r['physicalEffectProven'])
        at_boundary = run(rainbow_rows, note_edit=notes, export_clock=t+'27')
        self.assertEqual(at_boundary['state'], 'three-retained-requests-match-same-writer-power')
        late_notes = dict(notes)
        late_notes[2] = dict(notes[2], endLocalExclusive=t+'28.001')
        late = run(rainbow_rows, note_edit=late_notes, export_clock=t+'27')
        self.assertEqual(late['state'], 'resolve-lighting-cycle-window-export-clock')
        self.assertEqual(late['nextEvidenceDecisionV1']['affectedSteps'], ['same-rainbow'])
        self.assertEqual(late['nextEvidenceDecisionV1']['highFrequency'], 'keep-off')
        step = late['steps'][2]
        self.assertEqual(step['state'], 'matching-receipt-with-window-end-after-export')
        self.assertEqual(step['receipt']['locator']['line'], 3)
        self.assertEqual(step['reportedStep']['observations']['right'], 'changed-then-reverted')
        self.assertNotIn('operatorEffectBoundaryV1', step)
        self.assertNotIn('componentContinuityV1', late)
        for member in ('native-lifecycle.log.1', 'native-detail.log.1'):
            with self.subTest(malformed_member=member):
                damaged = run(rainbow_rows, note_edit=notes, extra=[(member, b'{"incomplete":\n')])
                if member == 'native-detail.log.1':
                    self.assertEqual(damaged['state'], 'three-retained-requests-match-same-writer-power')
                    self.assertNotIn('nativeLowParseWarningsV1', damaged)
                    continue
                self.assertEqual(damaged['state'], 'review-low-frequency-lighting-parse-warnings')
                self.assertEqual(damaged['nextEvidenceDecisionV1']['highFrequency'], 'keep-off')
                self.assertTrue(all('operatorEffectBoundaryV1' not in step for step in damaged['steps']))
                single = check_field(self.directory, field, self.source, operator_step=paths[0])
                self.assertEqual(single['state'], damaged['state'])
                self.assertTrue(single['archiveReadCoverageComplete'])
                self.assertEqual(len(single['retainedLightingV1']['examples']), 1)
                self.assertNotIn('operatorEffectBoundaryV1', single['operatorStepV1'])
                warning, = damaged['nativeLowParseWarningsV1']
                locator = warning['invalidLineLocatorsV1']
                witness, = locator['examples']
                replay = verify_line(field, locator['archiveSha256'], member, warning['archiveEntryOccurrence'],
                                     witness['line'], witness['byteOffset'], witness['byteLength'],
                                     witness['rawLineSha256'], warning_kind=witness['kind'])
                self.assertEqual(replay['warningKindReplayV1']['state'], 'verified')
        r = run(rainbow_rows[:2]+[dict(rainbow_rows[2],speed=36)], note_edit=notes)
        self.assertEqual(r['state'], 'incomplete-unique-request-candidates')
        self.assertEqual(r['steps'][2]['state'], 'retained-request-does-not-match')
        self.assertEqual(run([solid,off,restored],note_edit=notes)['state'],'incomplete-unique-request-candidates')
        with self.assertRaisesRegex(ValueError, 'rainbow with speed'):
            run(rainbow_rows, note_edit={0:dict(request=dict(rainbow,speedPercent=True)),2:notes[2]})
        with self.assertRaisesRegex(ValueError, 'same enabled request'):
            run(rainbow_rows, note_edit={0:notes[0]})

        r=run([solid, off, dict(restored,ok=False)])
        self.assertEqual(r['state'], 'three-retained-requests-match-same-writer-power')
        self.assertFalse(r['physicalEffectProven'])
        self.assertEqual([x['receipt']['locator']['line'] for x in r['steps']], [1,2,3])
        self.assertEqual(r['steps'][2]['receipt']['state'], 'backend-not-ok')
        self.assertEqual(r['steps'][2]['operatorEffectBoundaryV1']['sides']['right']['state'],
                         'reported-effect-beside-backend-failure')
        self.assertEqual(r['steps'][2]['reportedStep']['observations']['right'], 'changed-then-reverted')
        self.assertEqual(r['nextEvidenceDecisionV1']['state'],'review-existing-low-frequency-backend-or-managed-queue')
        helper_ok = dict(reportedHcFileSha256=sha(b'fixture-hc'))
        helper_other = dict(reportedHcFileSha256='c'*64)
        changed = run([dict(solid,helperReceipt=helper_ok),dict(off,helperReceipt=helper_ok),
                       dict(restored,helperReceipt=helper_other)])
        comp = changed['componentContinuityV1']['fields']['reportedHcFileSha256']
        self.assertEqual(comp['state'],'reported-digest-changed')
        self.assertEqual(comp['observedSteps'],['first-solid','off','same-solid'])
        self.assertEqual(comp['stepsDifferFromAllPackageCandidates'],['same-solid'])
        self.assertEqual(changed['nextEvidenceDecisionV1']['state'],'review-low-frequency-lighting-component-identity')
        self.assertEqual(changed['nextEvidenceDecisionV1']['highFrequency'],'keep-off')
        same = run([dict(solid,helperReceipt=helper_ok),off,dict(restored,helperReceipt=helper_ok)])
        comp = same['componentContinuityV1']['fields']['reportedHcFileSha256']
        self.assertEqual(comp['state'],'matching-reported-digests-partial-coverage')
        self.assertEqual(comp['unreportedSteps'],['off'])
        self.assertEqual(same['nextEvidenceDecisionV1']['state'],'review-reported-side-effect-beside-low-frequency-request')
        self.assertEqual(same['nextEvidenceDecisionV1']['reportedAnomalies'],
                         [dict(step='same-solid',side='right',reported='changed-then-reverted')])
        mixed = run([dict(solid,helperReceipt=helper_ok),
                     dict(off,helperReceipt=dict(reportedDeviceCoreFileSha256='c'*64)),
                     dict(restored,helperReceipt=helper_ok)])
        hc, core = (mixed['componentContinuityV1']['fields'][key] for key in
                    ('reportedHcFileSha256','reportedDeviceCoreFileSha256'))
        self.assertEqual(hc['state'],'matching-reported-digests-partial-coverage')
        self.assertEqual(core['state'],'only-one-step-reported')
        self.assertEqual(core['stepsDifferFromAllPackageCandidates'],[])
        self.assertFalse(mixed['componentContinuityV1']['moduleLoadProven'])
        complete = run([dict(solid,helperReceipt=helper_ok),dict(off,helperReceipt=helper_ok),
                        dict(restored,helperReceipt=helper_ok)])
        self.assertEqual(complete['componentContinuityV1']['fields']['reportedHcFileSha256']['state'],
                         'matching-reported-digests-all-steps')
        managed = dict(helper_other,queuedWriteManaged=True,queuedWritesCompleted=True,queuedWriteTasks=2,queuedWriteFailures=1)
        queue = run([dict(solid,helperReceipt=helper_ok),off,dict(restored,helperReceipt=managed)])
        self.assertEqual(queue['nextEvidenceDecisionV1']['state'],'review-existing-low-frequency-backend-or-managed-queue')
        self.assertEqual(queue['nextEvidenceDecisionV1']['problemSteps'][0]['queue'],'managed-queue-failure-reported')
        # A matched request is not a physical observation for either side.
        all_right_unobserved = {2: dict(observations=dict(left='as-requested', right='unknown'))}
        missing = run([solid, off, restored], note_edit=all_right_unobserved)['nextEvidenceDecisionV1']
        self.assertEqual(missing['state'], 'collect-missing-side-observations-with-detail-off')
        self.assertEqual(missing['unobservedStepSidesV1'],
                         [dict(step=step, side='right') for step in ('first-solid', 'off', 'same-solid')])
        self.assertEqual(missing['highFrequency'], 'keep-off')
        self.assertFalse(missing['physicalEffectProven'])
        complete_notes = {i: dict(observations=dict(left='as-requested', right='as-requested')) for i in range(3)}
        normal = run([solid, off, restored], note_edit=complete_notes)['nextEvidenceDecisionV1']
        self.assertEqual(normal['state'], 'no-disagreement-reported-in-retained-steps')
        self.assertEqual(normal['unobservedStepSidesV1'], [])
        self.assertFalse(normal['physicalEffectProven'])
        decision = queue['nextEvidenceDecisionV1']
        self.assertEqual(decision['unobservedStepSidesV1'],
                         [dict(step=step, side='right') for step in ('first-solid', 'off')])
        self.assertEqual(decision['reportedAnomalies'],
                         [dict(step='same-solid', side='right', reported='changed-then-reverted')])
        incomplete = run([solid, off, dict(restored,powerGeneration=11)])
        self.assertEqual(incomplete['state'], 'power-generation-unqualified-or-changed')
        self.assertNotIn('componentContinuityV1', incomplete)
        self.assertEqual(run([solid, off, off, restored])['state'], 'incomplete-unique-request-candidates')
        self.assertEqual(run([solid, off, restored], marker=NATIVE_BUILD_MARKER+'c'*64)['state'], 'field-build-unqualified')
        with self.assertRaisesRegex(ValueError, 'non-overlapping'):
            run([solid, off, restored], note_edit={0:dict(endLocalExclusive=t+'26.001')})
        with self.assertRaisesRegex(ValueError, 'one original ZIP'):
            run([solid, off, restored], note_edit={1:dict(fieldZipSha256='e'*64)})
        with self.assertRaisesRegex(ValueError, 'same enabled request'):
            run([solid, off, restored], note_edit={2:dict(request=dict(requests[2],brightnessPercent=61))})

    def test_disk_marker_or_operation_mismatch_never_compares(self):
        for values in (dict(native='f'*64), dict(marker=NATIVE_BUILD_MARKER + 'c'*64),
                       dict(report_op=dict(OP, id='37-400-2', ordinal='2'))):
            with self.subTest(values=values):
                out = self.run_field([('native-lifecycle.log', [row()])], **values)
                self.assertEqual(out['state'], 'field-build-unqualified')
                self.assertNotIn('componentComparisonV1', out)

    def test_duplicate_low_member_cannot_qualify_examples(self):
        out = self.run_field([('native-lifecycle.log', [row()]), ('native-lifecycle.log', [row()])])
        self.assertIn(out['state'], {'ambiguous-low-member', 'archive-read-incomplete'})
        self.assertNotIn('componentComparisonV1', out)

    def test_no_same_writer_and_example_cap_are_distinct(self):
        no = self.run_field([('native-lifecycle.log', [row(writerProcessCreation100ns='123')])])
        self.assertEqual(no['state'], 'same-writer-low-receipts-not-observed')
        out = self.run_field([('native-lifecycle.log', [row()] * 33)])
        self.assertEqual(len(out['componentComparisonV1']['examples']), 32)
        self.assertEqual(out['componentComparisonV1']['examplesOmitted'], 1)

    def test_missing_raw_span_withholds_component_comparison(self):
        comparison = compare_examples(dict(examples=[dict(file='native-lifecycle.log', line=1,
            reported={'helperReportedComponentFileDigestsV1': {'reportedHcFileSha256': 'a'*64}})], examplesOmitted=0),
            {'reportedHcFileSha256': [dict(member=self.reference, sha256='a'*64)]})
        self.assertEqual(comparison['examples'][0]['state'], 'raw-line-unqualified')
        self.assertNotIn('fields', comparison['examples'][0])

    def test_package_second_read_change_and_normalized_duplicates_rejected(self):
        with self.assertRaisesRegex(ValueError, 'changed'):
            read_references(self.package, 'c' * 64)
        bad = self.zip('duplicate', [(self.reference, b'a'), (self.reference.replace('/', '\\').lower(), b'b')])
        with self.assertRaisesRegex(ValueError, 'ambiguous'):
            read_references(bad, sha(bad.read_bytes()))


    def test_reference_inventory_rejects_alias_before_opening_any_member(self):
        for alias in ('../outside', './nested', 'nested//child', 'suffix. ', 'alternate:stream'):
            with self.subTest(alias=alias):
                bad = self.zip('path-alias', [(self.reference, b'a'),
                    (f'PowerControl/light-setter/{alias}/YeManLightDeviceCore.dll', b'b')])
                with patch.object(ZipFile, 'open', side_effect=AssertionError('preflight opened a member')):
                    with self.assertRaisesRegex(ValueError, 'noncanonical'):
                        read_references(bad, sha(bad.read_bytes()))

    def test_reference_inventory_preflights_count_and_total_bytes(self):
        bad = self.zip('budget', [(self.reference, b'ab'),
            ('PowerControl/light-setter/YeManLightDeviceCore.dll', b'cd')])
        digest = sha(bad.read_bytes())
        for limit, value in [('MAX_REFERENCE_MEMBERS', 1), ('MAX_REFERENCE_TOTAL_BYTES', 3)]:
            with self.subTest(limit=limit), patch('check_controller_lighting_field.' + limit, value):
                with patch.object(ZipFile, 'open', side_effect=AssertionError('preflight opened a member')):
                    with self.assertRaisesRegex(ValueError, 'inventory exceeds'):
                        read_references(bad, digest)
        with patch('check_controller_lighting_field.MAX_REFERENCE_MEMBERS', 2), patch(
                'check_controller_lighting_field.MAX_REFERENCE_TOTAL_BYTES', 4):
            refs = read_references(bad, digest)
        self.assertEqual([ref['bytes'] for values in refs.values() for ref in values], [2, 2])

if __name__ == '__main__':
    unittest.main()
