"""Regression for the optional operator cycle note; no hardware interaction."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import unittest
import zipfile
from unittest.mock import patch

sys.dont_write_bytecode = True
from fixtures.sleep_residency.output_scope import fixture_temporary_directory

from check_win5_isolation_field import (OPERATOR_TIMES, action_window, load_operator_cycle, operator_cycle_state, check_field,
                                        detail_gate_context, operator_observation, operator_receipt_clock, operator_retained_join)


class OperatorCycleTests(unittest.TestCase):
    def setUp(self):
        tmp = fixture_temporary_directory(Path(__file__).absolute().parents[1], prefix='win5-isolation-field-')
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / 'operator.json'
        self.bounds = action_window('2026-12-08T12:20:20+08:00', '2026-12-08T12:20:40+08:00')
        self.note = dict(schemaVersion=1, fieldZipSha256='a'*64, sameGameInstance=True, game='Example',
            displayMode='Fullscreen', times=dict(zip(OPERATOR_TIMES, [
                f'2026-12-08T12:20:{i}+08:00' for i in (21, 23, 26, 29, 33, 42)])),
            responses=dict(baselineGame='responded', overlayYmcc='no-response', overlayGame='responded', returnGame='responded'),
            settings=dict(ordinaryIsolation='on', virtualController='off', highFrequencyLogs='off'))
        self.export = dict(zipSha256='a'*64, runningNativeBuildV1=dict(state='matching-same-writer-executing-marker'),
                           exportLocalClockV1=dict(state='reported', timeLocal='2026-12-08T12:20:42'))
        self.window = dict(state='linked-retained-edge-in-window', candidate=dict(
            anchorTimeLocal='2026-12-08T12:20:23.400', overlayTimeLocal='2026-12-08T12:20:23.401'))

    def load(self, note=None):
        self.path.write_text(json.dumps(self.note if note is None else note), encoding='utf-8')
        return load_operator_cycle(self.path, *self.bounds)

    def state(self, *, note=None, export=None, window=None):
        cycle, times = self.load(note)
        return operator_cycle_state(cycle, times, self.export if export is None else export,
                                    self.window if window is None else window)

    def test_complete_high_frequency_off_reports_only_operator_evidence(self):
        cycle, _ = self.load()
        self.assertIn('operator-reported', cycle['scope'])
        self.assertEqual(self.state(), 'retained-edge-and-complete-operator-observations')

    def test_high_detail_gate_context_preserves_microsecond_bounds_and_note_identity(self):
        note, _ = self.load()
        start, end, _ = action_window('2026-12-08T12:20:21.000500+08:00', '2026-12-08T12:20:26.000500+08:00')
        observations = [dict(line=i, timeLocal=f'2026-12-08T12:20:{sec}.000', value=value)
                        for i, (sec, value) in enumerate((('21', 'off'), ('26', 'on')), 1)]
        identity = dict(self.export, writerPid=37, exportVirtualDetail=dict(state='on'), exportGateTimelineV1=dict(
            state='reported', processId=37, observations=observations, historyAtLimit=False))
        explicit = detail_gate_context(identity, start, end, note)
        self.assertEqual(explicit['timelineReference'], 'operator-reported-setting')
        self.assertEqual(explicit['exportTimeSetting'], 'on')
        self.assertEqual(explicit['operatorSetting'], 'off')
        timeline = explicit['timeline']
        self.assertEqual(timeline['state'], 'opposite-state-reported-in-window')
        self.assertEqual(timeline['lastObservationBeforeWindow'], observations[0])
        self.assertEqual(timeline['observationsInWindow'], observations[1:])
        self.assertEqual(timeline['endLocalExclusive'], '2026-12-08T12:20:26.000500')
        self.assertFalse(explicit['continuousGateProven'] or explicit['receiptAdmissionDependsOnGate'])
        # The exact upper boundary excludes the transition.
        self.assertEqual(detail_gate_context(identity, start, end.replace(microsecond=0), note)['timeline']['state'],
                         'consistent-retained-timeline')
        wrong = detail_gate_context(identity, start, end, dict(note, fieldZipSha256='b'*64))
        self.assertEqual(wrong['operatorSetting'], 'note-bound-to-different-archive')
        self.assertEqual(wrong['timelineReference'], 'export-time-setting-only')
        self.assertEqual(wrong['timeline']['expectedGate'], 'on')
        unknown = detail_gate_context(self.export, start, end)
        self.assertNotIn('timeline', unknown)
        self.assertEqual(unknown['timelineReference'], 'none')

    def test_cross_archive_and_old_native_do_not_qualify(self):
        self.assertEqual(self.state(export=dict(self.export, zipSha256='b'*64)), 'field-zip-sha-mismatch')
        self.assertEqual(self.state(export=dict(self.export, runningNativeBuildV1={})), 'field-build-unqualified')

    def test_not_same_game_and_incomplete_observations(self):
        self.assertEqual(self.state(note=dict(self.note, sameGameInstance=False)), 'operator-reports-game-instance-changed')
        for key, value, expected in (('baselineGame', 'no-response', 'no-positive-operator-baseline'),
                                      ('returnGame', 'unknown', 'operator-observation-incomplete')):
            note = copy.deepcopy(self.note)
            note['responses'][key] = value
            self.assertEqual(self.state(note=note), expected)
        note = copy.deepcopy(self.note)
        note['settings']['ordinaryIsolation'] = 'off'
        self.assertEqual(self.state(note=note), 'ordinary-isolation-not-confirmed-on-by-operator')

    def test_manifest_stamp_only_checks_contradiction_in_same_clock_labels(self):
        self.assertEqual(self.state(export=dict(self.export, exportLocalClockV1=dict(
            state='reported', timeLocal='2026-12-08T12:20:41'))), 'operator-export-request-after-manifest-stamp')
        self.assertEqual(self.state(window={}), 'awaiting-qualified-retained-edge')

    def test_close_exclusive_and_no_cross_phase_anchors(self):
        for time in ('2026-12-08T12:20:22.999', '2026-12-08T12:20:29', '2026-12-08T12:20:30'):
            candidate = dict(self.window['candidate'], overlayTimeLocal=time)
            self.assertEqual(self.state(window=dict(self.window,candidate=candidate)),
                             'retained-anchors-outside-operator-overlay-interval')

    def test_rejects_close_export_and_time_order_conflicts(self):
        for key, value in (('exportRequested', '2026-12-08T12:20:32+08:00'),
                           ('exportRequested', '2026-12-08T12:20:38+08:00'),
                           ('overlayClose', '2026-12-08T12:20:23+08:00'),
                           ('overlayPress', '2026-12-08T12:20:26-08:00'),
                           ('returnPress', '2026-12-08T12:20:40+08:00')):
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                note = copy.deepcopy(self.note)
                note['times'][key] = value
                self.load(note)

    def test_export_window_check_does_not_round_away_microsecond_overrun(self):
        from check_log_field_inputs import export_local_window_check
        start, exact, _ = action_window('2026-12-08T12:20:42.123456+08:00', '2026-12-08T12:20:43+08:00')
        at = export_local_window_check(self.export, (start, exact))
        self.assertEqual(at['state'], 'no-late-start-warning')
        self.assertEqual(at['endState'], 'no-late-end-warning')
        past = export_local_window_check(self.export, (start, exact.replace(microsecond=1)))
        self.assertEqual(past['startLocal'], '2026-12-08T12:20:42.123456')
        self.assertEqual(past['endLocalExclusive'], '2026-12-08T12:20:43.000001')
        self.assertEqual(past['endState'], 'window-end-beyond-export-stamp-second')
        from check_win5_isolation_field import next_isolation_evidence
        report = dict(fieldIdentity=self.export, operatorWindowExportClockV1=past,
                      archiveReadCoverageComplete=True, admissionWindowV1=self.window)
        decision = next_isolation_evidence(report)
        self.assertEqual(decision['state'], 'reconcile-isolation-window-with-export-clock')
        self.assertEqual(decision['clockConflict'], past['endState'])
        self.assertEqual(decision['retainedWindowState'], self.window['state'])
        self.assertEqual(decision['highFrequency'], 'keep-off')
        self.assertNotIn('detailWindows', decision)
        late = export_local_window_check(self.export, (exact, exact.replace(microsecond=1000)))
        decision = next_isolation_evidence(dict(fieldIdentity=self.export, operatorWindowExportClockV1=late))
        self.assertEqual(decision['state'], 'reconcile-isolation-window-with-export-clock')
        self.assertEqual(decision['clockConflict'], late['state'])
        self.assertEqual(decision['highFrequency'], 'keep-off')

    def test_retention_only_exposes_copy_context_for_matched_snapshot(self):
        from check_win5_isolation_field import isolation_retention_context
        name = 'native-lifecycle.log'
        boundary = dict(countsByState={'flush-failed': 1}, flushFailureCopyOutcomes={'completedCopyBytes': 423})
        common = dict(ordinaryExportSnapshotBoundary=dict(state='snapshot-operation-conflict', snapshotOperationMatched=False),
                      copyObservationEvidence=dict(ordinaryNativeActiveWriterBoundariesV1=dict(
                          nativeLifecycleWriterBoundary=boundary)),
                      bufferedNativeSinkEvidence=dict(wrapperState='recognized', writerPid='37', writerLifetimeKnown=False,
                                                     sinks=[dict(file=name, reported=dict(failureObservations=0))]))
        report = isolation_retention_context(common)
        self.assertNotIn('matchedSnapshotCopyBoundary', report['lanes'][name])
        self.assertFalse(report['continuousCoverageProven'] or report['bufferWriterLifetimeKnown'])
        self.assertEqual(report['lanes'][name]['independentBufferSlot']['reported']['failureObservations'], 0)
        common['ordinaryExportSnapshotBoundary'].update(state='matched-staging-attempt', snapshotOperationMatched=True)
        self.assertEqual(isolation_retention_context(common)['lanes'][name]['matchedSnapshotCopyBoundary'], boundary)

    def test_tied_operator_labels_are_not_invented_or_ordered(self):
        coarse = copy.deepcopy(self.note)
        coarse['times']['returnPress'] = coarse['times']['overlayClose']
        note, times = self.load(coarse)
        self.assertEqual(note['reportedClockTiesV1'], [['overlayClose', 'returnPress']])
        self.assertEqual(operator_retained_join(times, self.window), 'anchors-and-worker-retained')
        worker = dict(reportedTimeLocal='2026-12-08T12:20:29', locator={'line': 99})
        candidate = dict(self.window['candidate'], workers=[worker])
        clock = operator_receipt_clock(times, dict(candidate=candidate, leaseStageCoverage={}))
        self.assertEqual(clock['groups']['workers']['examples'][0]['relation'],
                         'same-local-label-as-overlayClose-and-returnPress')
        coarse['times']['overlayOpen'] = coarse['times']['overlayPress'] = coarse['times']['overlayClose']
        note, times = self.load(coarse)
        self.assertEqual(operator_observation(note, times, self.export)['state'], 'complete-operator-observations')
        self.assertEqual(operator_retained_join(times, self.window), 'operator-overlay-clock-interval-collapsed')

    def test_unknown_game_instance_is_not_certified_or_treated_as_a_restart(self):
        partial = dict(self.note,sameGameInstance=None)
        note, times = self.load(partial)
        self.assertIsNone(note['reportedSameGameInstance'])
        observation = operator_observation(note,times,self.export)
        self.assertEqual(observation['state'],'operator-game-instance-unconfirmed')
        self.assertNotIn('phaseObservationsV1', observation)
        self.assertEqual(note['reportedResponses'], self.note['responses'])
        with self.assertRaisesRegex(ValueError, 'sameGameInstance'):
            self.load({k:v for k,v in partial.items() if k!='sameGameInstance'})

    def test_unrecorded_action_time_preserves_symptoms_but_never_joins_retained_edge(self):
        for missing in (('overlayOpen','overlayClose','exportRequested'), OPERATOR_TIMES, ('returnPress',)):
            with self.subTest(missing=missing):
                partial = copy.deepcopy(self.note)
                partial['times'].update(dict.fromkeys(missing))
                note, times = self.load(partial)
                self.assertEqual(note['missingOperatorClockFieldsV1'], list(missing))
                self.assertEqual(note['reportedClockTiesV1'], [])
                observation = operator_observation(note, times, self.export)
                self.assertEqual(observation['state'], 'complete-operator-observations')
                self.assertEqual(observation['reportedSymptoms'],
                                 ['ymcc-did-not-respond-in-overlay','game-responded-in-overlay'])
                if 'returnPress' in missing:
                    self.assertIsNone(observation['phaseObservationsV1']['rows'][-1]['reportedPressLocal'])
                self.assertEqual(operator_cycle_state(note, times, self.export, self.window),
                                 'operator-clock-incomplete-no-retained-cycle-join')
                other = dict(self.export, zipSha256='c'*64)
                self.assertNotIn('phaseObservationsV1', operator_observation(note, times, other))
        reversed_clock = copy.deepcopy(self.note)
        reversed_clock['times'].update(overlayOpen=None, overlayClose='2026-12-08T12:20:24+08:00')
        with self.assertRaisesRegex(ValueError, 'go backwards'):
            self.load(reversed_clock)
        too_late = copy.deepcopy(self.note)
        too_late['times'].update(overlayOpen=None, exportRequested='2026-12-08T12:20:45+08:00')
        note,times=self.load(too_late)
        self.assertEqual(operator_observation(note,times,self.export)['state'],
                         'operator-export-request-after-manifest-stamp')

    def test_operator_symptoms_are_retained_without_worker_or_log_join(self):
        note, times = self.load()
        independent = operator_observation(note, times, self.export)
        self.assertEqual(independent['state'], 'complete-operator-observations')
        self.assertEqual(independent['reportedSymptoms'],
                         ['ymcc-did-not-respond-in-overlay', 'game-responded-in-overlay'])
        self.assertEqual(operator_retained_join(times, None), 'awaiting-qualified-retained-edge')
        missing = dict(self.window, state='worker-decision-not-retained')
        self.assertEqual(operator_retained_join(times, missing), 'anchors-retained-worker-unobserved')
        self.assertEqual(operator_cycle_state(note, times, self.export, missing),
                         'retained-anchors-and-complete-operator-observations-worker-unobserved')
        self.assertEqual(operator_retained_join(times, dict(missing, state='multiple-edges-touch-window')),
                         'awaiting-qualified-retained-edge')
        unrelated = dict(missing, candidate=dict(missing['candidate'], overlayTimeLocal='2026-12-08T12:20:29'))
        self.assertEqual(operator_retained_join(times, unrelated), 'retained-anchors-outside-operator-overlay-interval')

    def test_independent_summary_does_not_qualify_unbound_or_incomplete_note(self):
        note, times = self.load()
        wrong_zip = operator_observation(note, times, dict(self.export, zipSha256='c'*64))
        self.assertEqual(wrong_zip['state'], 'field-zip-sha-mismatch')
        self.assertNotIn('reportedSymptoms', wrong_zip)
        incomplete = copy.deepcopy(note)
        incomplete['reportedResponses']['returnGame'] = 'unknown'
        self.assertEqual(operator_observation(incomplete, times, self.export)['state'], 'operator-observation-incomplete')
        self.assertNotIn('reportedSymptoms', operator_observation(incomplete, times, self.export))

    def test_partial_phases_keep_symptoms_without_qualifying_a_cycle(self):
        note, times = self.load()
        for unknown, expected, press in (
                ('returnGame', ['ymcc-did-not-respond-in-overlay', 'game-responded-in-overlay'], 'returnPress'),
                ('overlayGame', ['ymcc-did-not-respond-in-overlay', 'game-did-not-respond-after-close'], 'overlayPress')):
            with self.subTest(unknown=unknown):
                partial = copy.deepcopy(note)
                partial['reportedResponses']['returnGame'] = 'no-response'
                partial['reportedResponses'][unknown] = 'unknown'
                obs = operator_observation(partial, times, self.export)
                self.assertEqual(obs['state'], 'operator-observation-incomplete')
                self.assertNotIn('reportedSymptoms', obs)
                rows = obs['phaseObservationsV1']['rows']
                self.assertEqual([r['symptom'] for r in rows if r['symptom']], expected)
                unobserved, = [r for r in rows if r['response'] == 'unknown']
                self.assertEqual(unobserved['pressField'], press)
                self.assertEqual(unobserved['reportedPressLocal'], partial['reportedTimes'][press])
                self.assertIsNone(unobserved['symptom'])
                self.assertEqual(operator_cycle_state(partial, times, self.export, self.window),
                                 'operator-observation-incomplete')
                for identity in (dict(self.export, zipSha256='c'*64), dict(self.export, runningNativeBuildV1={})):
                    self.assertNotIn('phaseObservationsV1', operator_observation(partial, times, identity))
                partial['reportedResponses']['baselineGame'] = 'unknown'
                self.assertNotIn('phaseObservationsV1', operator_observation(partial, times, self.export))

    def test_receipt_clock_separates_press_close_return_and_missing_time(self):
        _, times = self.load()
        candidate = dict(self.window['candidate'], leaseObservations=[], leaseStageObservations=[],
                         workerExamplesOmitted=2, leaseExamplesOmitted=0, leaseStageExamplesOmitted=0)
        samples = [
            ('12:20:20.999', 'before-baselinePress'),
            ('12:20:25.999', 'between-overlayOpen-and-overlayPress'),
            ('12:20:26', 'same-local-label-as-overlayPress'),
            ('12:20:26.001', 'between-overlayPress-and-overlayClose'),
            ('12:20:29', 'same-local-label-as-overlayClose'),
            ('12:20:31', 'between-overlayClose-and-returnPress'),
            ('12:20:33.001', 'between-returnPress-and-exportRequested'),
            ('12:20:42.001', 'after-exportRequested'),
            (None, 'unqualified-local-time'),
        ]
        candidate['workers'] = [dict(reportedTimeLocal='2026-12-08T' + stamp if stamp else None,
                                     locator={'line': i}) for i, (stamp, _) in enumerate(samples, 1)]
        result = operator_receipt_clock(times, dict(candidate=candidate, leaseStageCoverage={'rowsOverLimit': 1}))
        workers = result['groups']['workers']
        self.assertEqual(workers['examplesOmitted'], 2)
        self.assertEqual(result['leaseStageCoverage']['rowsOverLimit'], 1)
        self.assertEqual(workers['examples'], [dict(locator={'line': i}, relation=expected)
                                              for i, (_, expected) in enumerate(samples, 1)])

    def test_next_evidence_separates_clock_gaps_from_missing_edge(self):
        from check_win5_isolation_field import next_isolation_evidence
        for kind, expected in (
                ('missing', 'review-retained-receipts-with-unjoined-operator-clock'),
                ('collapsed', 'review-retained-receipts-with-collapsed-overlay-clock'),
                ('outside', 'collect-single-timed-cycle-or-resolve-edge-link')):
            with self.subTest(kind=kind):
                raw = copy.deepcopy(self.note)
                if kind == 'missing':
                    raw['times']['overlayClose'] = None
                    raw['conversionV1'] = dict(unjoinedClockLabels={
                        '发出关闭动作时间': dict(rawLabel='12:20', reason='minute-precision-only')})
                elif kind == 'collapsed':
                    raw['times']['overlayOpen'] = raw['times']['overlayPress'] = raw['times']['overlayClose']
                note, times = self.load(raw)
                window = dict(self.window)
                if kind == 'outside':
                    window['candidate'] = dict(window['candidate'], overlayTimeLocal='2026-12-08T12:20:38')
                join = operator_retained_join(times, window)
                decision = next_isolation_evidence(dict(fieldIdentity=self.export, archiveReadCoverageComplete=True,
                    admissionWindowV1=window, operatorCycleV1=dict(note, retainedOverlayJoinV1=join)))
                self.assertEqual(decision['state'], expected)
                self.assertEqual(decision['retainedWindowState'], window['state'])
                self.assertEqual(decision['highFrequency'], 'keep-off')
                if kind == 'outside':
                    with_bad_rows = dict(fieldIdentity=self.export, archiveReadCoverageComplete=True,
                        admissionWindowV1=window, operatorCycleV1=dict(note, retainedOverlayJoinV1=join),
                        nativeLowParseWarningsV1=[dict(member='native-lifecycle.log.1', archiveEntryOccurrence=0)])
                    review = next_isolation_evidence(with_bad_rows)
                    self.assertEqual(review['state'], 'review-native-low-parse-warnings-before-recapture')
                    self.assertEqual(review['highFrequency'], 'keep-off')
                    self.assertEqual(review['operatorJoinState'], join)
                    self.assertNotIn('detailWindows', review)
                if kind == 'missing':
                    self.assertEqual(decision['missingOperatorClockFieldsV1'], ['overlayClose'])
                    self.assertEqual(decision['reportedUnjoinedClockLabelsV1']['overlayClose']['rawLabel'], '12:20')
                if kind == 'collapsed':
                    self.assertIn(['overlayOpen','overlayPress','overlayClose'], decision['reportedClockTiesV1'])

    def test_unjoined_downstream_review_does_not_use_outside_rows(self):
        from check_win5_isolation_field import next_isolation_evidence
        retained = dict(kind='return-diagnostic', windowRelation='unqualified-time', rows=1,
                        rowsByPhase={'restore-refresh-unverified': 1})
        outside = dict(retained, windowRelation='at-or-after')
        for counts, groups, expected in (
                ({'in-window': 2, 'before': 5}, [retained, outside], True),
                ({'unqualified-time': 1}, [], True),
                ({}, [retained], True),
                ({'before': 5}, [outside], False)):
            with self.subTest(counts=counts, groups=groups):
                window = dict(state='no-edge-in-window', indexedUnlinkedWorkerWindowV1=dict(rowsByRelation=counts),
                              unlinkedLeaseReceiptsV1=dict(groups=groups))
                report = dict(fieldIdentity=self.export, archiveReadCoverageComplete=True, admissionWindowV1=window)
                decision = next_isolation_evidence(report)
                self.assertEqual(decision['state'], 'review-unlinked-low-frequency-downstream-before-recapture' if expected
                                 else 'collect-single-timed-cycle-or-resolve-edge-link')
                self.assertEqual(decision['highFrequency'], 'keep-off')
                self.assertFalse(decision['physicalOutcomeProven'])
                if expected:
                    self.assertEqual(decision['unlinkedWorkerRowsByRelationV1'], {k:v for k,v in counts.items() if k != 'before'})
                    self.assertEqual(decision['unlinkedLeaseGroupsV1'], [g for g in groups if g != outside])

    def test_worker_virtual_intent_requires_ordered_overlay_evidence(self):
        from check_win5_isolation_field import virtual_off_reproduction_context
        from native_foreground_admission_evidence import local_stamp, operator_worker_evidence
        start = '2026-12-08T12:20:'
        clock = (('overlayOpen', local_stamp(start+'01'), 1_000_000),
                 ('overlayPress', local_stamp(start+'02.250'), 1000),
                 ('overlayClose', local_stamp(start+'03'), 1_000_000))
        def fact(label, enabled):
            return (dict(time=start+label if label else None, reason='unclassified', virtualEnabled=enabled), {})

        note = dict(reportedSettings=dict(virtualController='off'))
        boundary = [fact('01.999999', False), fact('03.500', False), fact('04', True)]
        for records, state, inside, unordered in (
                (boundary, 'operator-off-worker-disabled-timing-unresolved', {}, {'disabled':2}),
                (boundary + [fact('02.250', False)], 'operator-off-and-worker-observed-disabled',
                 {'disabled':1}, {'disabled':2}),
                (boundary + [fact('02', False), fact(None, True)], 'operator-off-worker-enabled-timing-unresolved',
                 {'disabled':1}, {'enabled':1,'disabled':2}),
                (boundary + [fact('02', True)], 'operator-off-but-worker-reported-enabled',
                 {'enabled':1}, {'disabled':2})):
            with self.subTest(state=state):
                _, counts = operator_worker_evidence(records, clock)
                result = virtual_off_reproduction_context(note, counts)
                self.assertEqual(result['state'], state)
                self.assertEqual(result['retainedWorkerFactsWithinOverlay'], inside)
                self.assertEqual(result['retainedWorkerFactsUnorderedAgainstOverlayV1'], unordered)

    def test_frontend_power_context_keeps_unindexed_rows_unknown(self):
        from check_win5_isolation_field import frontend_drop_power_context
        groups = [dict(rowsByReportedPowerGeneration={'3':2,'4':1}, rowsWithoutQualifiedPower=1,
                       rowsBeyondPowerGroupLimit=1)]
        self.assertEqual(frontend_drop_power_context(groups,3), dict(isolationPower='3',sameReportedPower=2,
            differentReportedPower=1,unqualifiedPower=1,unindexedPower=1,
            powerFieldScope='reported-frontend-log-envelope-not-action-origin',actionJoinProven=False))
        self.assertIsNone(frontend_drop_power_context(groups,None))

    def test_detail_overlap_keeps_symptom_windows_independent(self):
        from check_win5_isolation_field import retained_detail_overlap
        overlay, returned = 'overlay-input-leak', 'post-close-input-return'
        for label, undated, expected in (
                ('between-baselinePress-and-overlayOpen', 0, []),
                ('between-overlayPress-and-overlayClose', 0, [overlay]),
                ('same-local-label-as-overlayClose-and-returnPress', 0, [overlay, returned]),
                ('between-returnPress-and-exportRequested', 0, [returned]),
                ('between-baselinePress-and-overlayOpen', 1, [overlay, returned]),
                ('not-classified', 0, [overlay, returned])):
            with self.subTest(label=label, undated=undated):
                member = dict(lane='native-detail', member='native-detail.log.1', archiveEntryOccurrence=0,
                              exportWriterRowsByLocalWindow={'in-window': 1, 'unqualified-time': undated},
                              exportWriterInWindowRowsByOperatorClockV1={label: 1})
                row, = retained_detail_overlap(dict(exportWriterKnown=True, members=[member]), [overlay, returned])
                self.assertEqual(row['possibleOverlapWindows'], expected)

    def test_renderer_entry_context_requires_exact_export_operation(self):
        from check_win5_isolation_field import frontend_detail_export_context, renderer_entry_export_context
        op = dict(id='37-100-1', writerPid=37, writerProcessCreation100ns='92', startedTickMs='100', ordinal='1')
        counts = dict(state='projected', counts=dict(activePass=251, activeReject=0))
        for status, record, bound in (
                ('selected',op,True), ('selected',dict(op, writerProcessCreation100ns='93'),False),
                ('selected',dict(op, ordinal='2'),False), ('ambiguous',op,False)):
            with self.subTest(status=status, record=record):
                common = dict(rendererOverlaySessionEntry=counts, exportOperationEvidence=dict(
                    receiptSelectionStatus=status, record=dict(state='reported-process-operation', reported=record)))
                view = renderer_entry_export_context(common, op)
                self.assertEqual(view['state'], 'bound-export-snapshot' if bound else 'unbound-export-snapshot')
                self.assertEqual(view['counterEvidence'], counts if bound else None)
                self.assertFalse(view['windowCoverageProven'])
                common['frontendDetailCaptureEvidence'] = dict(gateState='reported-on',
                    retainedDetailCoverageState='retained-members-parsed', suppressionCounterState='reported',
                    suppressedRows=0)
                detail = frontend_detail_export_context(common, op)
                self.assertEqual(detail['exportGateState'], 'reported-on')
                self.assertEqual(detail['retainedDetailCoverageState'], 'retained-members-parsed')
                self.assertEqual(detail['suppressedRowsAtExport'], 0 if bound else None)
                self.assertEqual(detail['suppressionCounterState'], 'reported' if bound else 'unbound-export-snapshot')
                self.assertFalse(detail['actionWindowCoverageProven'])
                common['frontendDetailCaptureEvidence']['suppressionCounterState'] = 'invalid'
                self.assertIsNone(frontend_detail_export_context(common, op)['suppressedRowsAtExport'])

    def test_gamepad_action_window_has_independent_key_budget(self):
        from check_win5_isolation_field import action_window
        from log_lane_audit import UiActionLinkEvidence

        start, end, _ = action_window('2026-12-08T12:00:00+08:00', '2026-12-08T12:01:00+08:00')
        evidence = UiActionLinkEvidence()
        evidence.MAX_KEYS = 2
        metadata = dict(containerOnly=False, archiveEntryOccurrence=0)
        writer = dict(writerPid=37, writerProcessCreation100ns='92')
        t = '2026-12-08T12:00:00.001'
        outside = '2026-12-08T12:01:00'

        def action(sequence):
            return dict(action='page-next', uiActionLink=dict(schema=1, session='37:92', sequence=sequence))

        def native(sequence, time):
            return dict(event='gamepad-ui-input-emitted', target='yemancc', pid=37, time=time,
                        writerProcessCreation100ns='92', **action(sequence))

        def frontend(sequence, time, stage):
            return dict(event='frontend-trace', where='gamepad-admission', time=time, writerEnvelopeSchema=1,
                        trace=dict(stage=stage, **action(sequence)), **writer)

        for name, rows in (
            ('native-detail.log', [native(1, outside), native(2, outside), native(3, t), native(4, t), native(5, t)]),
            ('frontend-trace-detail.log.1', [frontend(3, t, 'entry-pass'), frontend(3, t, 'exec-run'),
                                           frontend(4, outside, 'entry-pass'), frontend(4, None, 'exec-run')]),
        ):
            data = b'{}\n' * len(rows)
            evidence.observe(name, list(enumerate(rows, 1)), metadata, raw_member=data,
                             drop_window=(start, end), export_operation=writer)
        report = evidence.window_action_evidence()
        self.assertEqual(report['indexedKeysByAction'], {
            'page-next': {'matched-reported-stages': 1, 'same-key-time-unqualified': 1}})
        self.assertEqual(report['rowsBeyondKeyLimit'], 1)
        self.assertEqual(report['validLinkRowsByLane'], {'native-detail.log': {'in-window': {'native-before-send': 3}},
            'frontend-trace-detail.log': {'in-window': {'entry-pass': 1, 'exec-run': 1},
                                          'unqualified-time': {'exec-run': 1}}})
        self.assertFalse(report['provesActionDelivery'])
        more_undated = [frontend(6, None, 'exec-run'), frontend(7, None, 'exec-run')]
        evidence.observe('frontend-trace-detail.log', list(enumerate(more_undated, 1)), metadata,
                         raw_member=b'{}\n{}\n', drop_window=(start, end), export_operation=writer)
        limited = evidence.window_action_evidence()
        self.assertEqual(limited['undatedRowsBeyondKeyLimit'], 1)
        self.assertEqual(limited['indexedKeysByAction'], {
            'page-next': {'undated-key-index-limited': 1, 'same-key-time-unqualified': 1}})

    def test_gamepad_ipc_failure_context_only_lists_qualified_witnesses(self):
        from check_win5_isolation_field import action_window, gamepad_ipc_failure_context

        start, end, _ = action_window('2026-12-08T12:00:00+08:00', '2026-12-08T12:01:00+08:00')
        writer = dict(writerPid=37, writerProcessCreation100ns='92')
        example = dict(file='native-lifecycle.log', line=1, event='ipc-response-delivery-failed',
                       writerPid='37', writerProcessCreation100ns='92', containerOnly=False,
                       time='2026-12-08T12:00:00.001', failure=dict(message=dict(
                           state='reported-event', reported=dict(eventName='gamepad.ui-input'))))
        evidence = dict(rowsNotListed=11, writerLaneSelectionsV1=dict(reportedExportWriter=writer),
                        observations=[example, dict(example, line=2, file='native-detail.log.1', time=None),
                                      dict(example, line=3, writerProcessCreation100ns='93'),
                                      dict(example, line=4, containerOnly=True),
                                      dict(example, line=5, time='2026-12-08T12:01:00'),
                                      dict(example, line=6, failure=dict(message=dict(state='reported-event',
                                          reported=dict(eventName='lossless.runtime'))))])
        common = dict(nativeIpcFailureEvidence=evidence)
        view = gamepad_ipc_failure_context(common, writer, start, end)
        self.assertEqual([(w['line'], w['lane'], w['windowRelation']) for w in view['witnesses']],
                         [(1, 'low', 'in-window'), (2, 'detail', 'unqualified-time')])
        self.assertEqual(view['allIpcRowsNotListed'], 11)
        self.assertFalse(view['provesActionDelivery'])
        self.assertEqual(gamepad_ipc_failure_context(common, dict(writer, writerPid=38), start, end)['state'],
                         'audit-writer-unverified')

    def test_frontend_delivery_export_context_requires_exact_receipt(self):
        from check_win5_isolation_field import frontend_delivery_export_context

        op = dict(id='37-100-1', writerPid=37, writerProcessCreation100ns='92', startedTickMs='100', ordinal='1')
        selection = dict(receiptSelectionStatus='selected',
                         record=dict(state='reported-process-operation', reported=op))
        common = dict(exportOperationEvidence=selection)
        channel = dict(channel='gamepad-admission', sourceMatches=1, countsObjectPresent=True,
                       counts={'response-timeout': 2}, capacityRejectedRequests=1)
        receipt = dict(rendererDiagnosticDeliveryEvidence=dict(schema=1, status='projected',
            scope='renderer-reported-counters;not-native-write-proof', failureCount=3, channels=[channel]))
        view = frontend_delivery_export_context(common, receipt, op)
        self.assertEqual(view['state'], 'bound-export-snapshot')
        evidence = view['counterEvidence']
        self.assertEqual(evidence['state'], 'partial-counters')
        self.assertEqual(evidence['nativeWriteOutcome'], 'UNKNOWN')
        self.assertEqual(evidence['nonzeroCountersByChannel'],
                         {'gamepad-admission': {'response-timeout': 2, 'capacityRejectedRequests': 1}})
        self.assertFalse(view['actionWindowCoverageProven'])
        self.assertFalse(view['provesActionDelivery'])
        self.assertEqual(frontend_delivery_export_context(common, {}, op)['counterEvidence']['state'],
                         'not-reported')
        self.assertIsNone(frontend_delivery_export_context(common, receipt, dict(op, ordinal='2'))['counterEvidence'])
        selection['receiptSelectionStatus'] = 'ambiguous'
        self.assertIsNone(frontend_delivery_export_context(common, receipt, op)['counterEvidence'])

    def test_gate_export_snapshot_requires_exact_operation_and_counter_writer(self):
        from check_win5_isolation_field import gamepad_ui_gate_export_context
        from log_lane_audit import gamepad_ui_gate_evidence_record

        op = dict(id='37-100-1', writerPid=37, writerProcessCreation100ns='92', startedTickMs='100', ordinal='1')
        counts = {gate: dict(calls=7, nonzeroButtons=2, changedButtons=3)
                  for gate in ('radial-owner', 'ui-ineligible', 'ui-eligible')}
        snapshot = dict(schema=1, writerPid=37, writerProcessCreation100ns='92',
                        detailedEnabledAtExport=False, counters=counts)
        for status, record, availability, expected in (
                ('selected', op, {'gamepadUiGateEvidence': snapshot}, 'bound-process-lifetime-snapshot'),
                ('selected', op, {'gamepadUiGateEvidence': dict(snapshot, writerProcessCreation100ns='93')}, 'writer-mismatch'),
                ('selected', op, {'gamepadUiGateEvidence': dict(snapshot, writerPid=38)}, 'writer-mismatch'),
                ('selected', op, {'gamepadUiGateEvidence': dict(snapshot, writerProcessCreation100ns=None)}, 'writer-birth-unreported'),
                ('selected', op, {'gamepadUiGateEvidence': dict(snapshot, counters={})}, 'invalid-fields'),
                ('selected', op, {}, 'missing'),
                ('ambiguous', op, {'gamepadUiGateEvidence': snapshot}, 'unbound-export-snapshot'),
                ('selected', dict(op, ordinal='2'), {'gamepadUiGateEvidence': snapshot}, 'unbound-export-snapshot')):
            with self.subTest(expected=expected, status=status, availability=availability):
                common = dict(gamepadUiGateEvidence=gamepad_ui_gate_evidence_record(availability),
                              exportOperationEvidence=dict(receiptSelectionStatus=status,
                                  record=dict(state='reported-process-operation', reported=record)))
                view = gamepad_ui_gate_export_context(common, op)
                bound = expected == 'bound-process-lifetime-snapshot'
                self.assertEqual(view['state'], expected)
                self.assertEqual(view['counters'], counts if bound else None)
                self.assertIs(view['detailedEnabledAtExport'], False if bound else None)
                self.assertFalse(view['actionWindowCoverageProven'])
                self.assertFalse(view['provesActionDelivery'])

    def test_incomplete_low_frequency_index_is_not_a_missing_event(self):
        from check_win5_isolation_field import next_isolation_evidence
        from native_foreground_admission_evidence import admission_local_window
        start, end, _ = action_window('2026-12-08T12:20:20+08:00', '2026-12-08T12:20:42+08:00')
        for state, counts in (
                ('export-writer-unresolved', {}),
                ('ambiguous-native-low-members', {'duplicateLowMembers':True}),
                ('join-budget-exceeded', {'rowLimit':100,'rowsOverLimit':7}),
                ('byte-location-unresolved', {'rowsWithoutByteLocator':3})):
            with self.subTest(state=state):
                window = admission_local_window(dict(state=state, **counts), start, end)
                self.assertNotIn('candidate', window)
                result = next_isolation_evidence(dict(fieldIdentity=self.export,
                    archiveReadCoverageComplete=(state != 'ambiguous-native-low-members'), admissionWindowV1=window))
                self.assertEqual(result['state'], 'resolve-low-frequency-admission-index-before-recapture')
                self.assertEqual(result['retainedWindowState'], state)
                self.assertEqual(result['indexCoverageV1'], counts)
                self.assertEqual(result['highFrequency'], 'keep-off')
                self.assertFalse(result['physicalOutcomeProven'])

    def test_next_evidence_names_operator_prerequisites_without_hiding_low_lane(self):
        from check_win5_isolation_field import next_isolation_evidence
        for state, expected in (
                ('field-zip-sha-mismatch','bind-note-to-original-zip'),
                ('operator-game-instance-unconfirmed','confirm-same-game-instance'),
                ('operator-reports-game-instance-changed','observe-one-game-instance'),
                ('operator-export-request-after-manifest-stamp','reconcile-note-and-export-clock'),
                ('ordinary-isolation-not-confirmed-on-by-operator','confirm-ordinary-isolation-setting'),
                ('no-positive-operator-baseline','observe-game-response-before-opening-overlay')):
            with self.subTest(state=state):
                report = dict(fieldIdentity=self.export, archiveReadCoverageComplete=True,
                              operatorCycleV1=dict(operatorObservationV1=dict(state=state),
                                                   retainedOverlayJoinV1='not-evaluated'))
                choice = next_isolation_evidence(report)
                self.assertEqual(choice['state'], 'resolve-operator-observation-prerequisite')
                self.assertEqual(choice['operatorObservationPrerequisiteV1'], dict(state=state,nextCheck=expected))
                self.assertEqual(choice['highFrequency'], 'keep-off')
                self.assertFalse(choice['physicalOutcomeProven'])
                report['admissionWindowV1'] = dict(unlinkedUiRequestsV1=dict(rowsByRelation={'in-window':1}))
                choice = next_isolation_evidence(report)
                self.assertEqual(choice['state'], 'review-unlinked-low-frequency-ui-request-before-recapture')
                self.assertEqual(choice['operatorObservationPrerequisiteV1']['nextCheck'], expected)

    def test_unlinked_ui_review_keeps_independent_downstream_and_ignores_outside_ui(self):
        from check_win5_isolation_field import next_isolation_evidence
        for relation in ('in-window', 'unqualified-time', 'outside-window'):
            with self.subTest(relation=relation):
                window = dict(state='unlinked-ui-request-in-window' if relation == 'in-window' else
                              'unlinked-ui-request-time-unqualified' if relation == 'unqualified-time' else
                              'no-edge-in-window',
                              unlinkedUiRequestsV1=dict(rowsByRelation={relation:2}),
                              indexedUnlinkedWorkerWindowV1=dict(rowsByRelation={'in-window':1}))
                decision = next_isolation_evidence(dict(fieldIdentity=self.export,
                    archiveReadCoverageComplete=True, admissionWindowV1=window))
                if relation == 'outside-window':
                    self.assertEqual(decision['state'], 'review-unlinked-low-frequency-downstream-before-recapture')
                    self.assertNotIn('unlinkedUiRowsByRelationV1',decision)
                else:
                    self.assertEqual(decision['state'], 'review-unlinked-low-frequency-ui-request-before-recapture')
                    self.assertEqual(decision['unlinkedUiRowsByRelationV1'], {relation:2})
                self.assertEqual(decision['unlinkedWorkerRowsByRelationV1'], {'in-window':1})
                self.assertEqual(decision['highFrequency'], 'keep-off')
                self.assertFalse(decision['physicalOutcomeProven'])

    def test_unjoined_frontend_low_context_does_not_attribute_a_press(self):
        from check_win5_isolation_field import next_isolation_evidence

        symptom = dict(symptom='ymcc-did-not-respond-in-overlay')
        low = dict(memberLane='frontend-trace.log', windowRelation='in-window', rows=2)
        undated = dict(low, windowRelation='unqualified-time', rows=3)
        detail = dict(low, memberLane='frontend-trace-detail.log', rows=9)
        outside = dict(low, windowRelation='out-of-window', rows=8)
        cycle = dict(retainedOverlayJoinV1='not-evaluated', operatorObservationV1=dict(
            phaseObservationsV1=dict(rows=[symptom])))
        report = dict(fieldIdentity=self.export, archiveReadCoverageComplete=True, operatorCycleV1=cycle,
                      frontendDropWindowV1=dict(groups=[low, detail], unlinkedGroupsV1=[undated, outside]))
        decision = next_isolation_evidence(report)
        context = decision['unjoinedFrontendLowDropReviewV1']
        self.assertEqual(decision['state'], 'review-existing-frontend-low-evidence-before-recapture')
        self.assertEqual(context['retainedRowsByLinkState'], {'valid-link': 2, 'no-qualified-link': 3})
        self.assertEqual(decision['highFrequency'], 'keep-off')
        self.assertFalse(decision['physicalOutcomeProven'])
        self.assertNotIn('detailWindows', decision)
        self.assertNotIn('ymccOverlayInputReviewV1', decision)

        native = next_isolation_evidence(dict(report, admissionWindowV1=dict(
            unlinkedUiRequestsV1=dict(rowsByRelation={'in-window': 1}))))
        self.assertEqual(native['state'], 'review-unlinked-low-frequency-ui-request-before-recapture')
        self.assertEqual(native['unjoinedFrontendLowDropReviewV1'], context)

        cycle.update(retainedOverlayJoinV1='operator-clock-incomplete-no-retained-cycle-join',
                     missingOperatorClockFieldsV1=['overlayPress'])
        incomplete = next_isolation_evidence(report)
        self.assertEqual(incomplete['state'], 'review-retained-receipts-with-unjoined-operator-clock')
        self.assertEqual(incomplete['unjoinedFrontendLowDropReviewV1'], context)
        cycle['retainedOverlayJoinV1'] = 'not-evaluated'

        report['frontendDropWindowV1'] = dict(groups=[detail, outside])
        self.assertNotIn('unjoinedFrontendLowDropReviewV1', next_isolation_evidence(report))
        report['frontendDropWindowV1']['lowDedupGroupsV1'] = [low, detail, outside]
        dedup = next_isolation_evidence(report)
        self.assertEqual(dedup['state'], 'review-existing-low-gamepad-dedup-before-recapture')
        self.assertEqual(dedup['overlayLowDedupReviewV1']['groups'], [low])
        self.assertFalse(dedup['overlayLowDedupReviewV1']['provesPriorDispatch'])
        self.assertEqual(dedup['highFrequency'], 'keep-off')
        report['frontendLowParseWarningsV1'] = [{'member': 'frontend-trace.log.1'}]
        warnings = next_isolation_evidence(report)['unjoinedFrontendLowDropReviewV1']
        self.assertTrue(warnings['lowParseWarningsPresent'])
        self.assertEqual(warnings['retainedRowsByLinkState'], {'valid-link': 0, 'no-qualified-link': 0})
        cycle['operatorObservationV1'] = dict(state='field-zip-sha-mismatch')
        self.assertNotIn('unjoinedFrontendLowDropReviewV1', next_isolation_evidence(report))

    def test_identity_decision_distinguishes_archive_writer_and_build(self):
        from check_win5_isolation_field import next_isolation_evidence

        for identity, expected in (
                (dict(state='archive-changed-during-identity'), 'verify-original-archive-before-build-decision'),
                (dict(state='manifest-missing'), 'verify-original-archive-before-build-decision'),
                (dict(state='matching-digest-writer-unqualified'), 'verify-export-writer-before-build-decision'),
                (dict(state='matching-export-time-disk-exe', runningNativeBuildV1=dict(state='availability-unreadable')),
                 'verify-export-writer-before-build-decision'),
                (dict(state='native-digest-mismatch'), 'collect-qualified-running-build'),
                (dict(state='matching-export-time-disk-exe', runningNativeBuildV1=dict(state='running-marker-mismatch')),
                 'collect-qualified-running-build')):
            with self.subTest(identity=identity):
                result = next_isolation_evidence(dict(fieldIdentity=identity))
                self.assertEqual(result['state'], expected)
                self.assertEqual(result['highFrequency'], 'keep-off')
                self.assertFalse(result['physicalOutcomeProven'])

    def test_field_zip_checks_build_then_projects_real_low_lane_rows(self):
        from check_win5_isolation_field import check_field_identity
        from check_log_field_inputs import NATIVE_BUILD_MARKER, RUNNING_NATIVE_SCOPE

        folder = self.path.parent
        build = 'd' * 64
        marker = NATIVE_BUILD_MARKER + build
        native = '\0'.join((marker, 'native-foreground-admission', 'overlay-edge', 'worker-decision', '')).encode()
        digest = lambda data: hashlib.sha256(data).hexdigest()
        package = folder / 'YeManCC.zip'
        with zipfile.ZipFile(package, 'w') as z:
            z.writestr('YeManCC/YeManCC.exe', native)
        (folder / 'DELIVERY-VERIFIED.json').write_text(json.dumps(dict(nativeBuildId=build,
            nativeSha256=digest(native), zipSha256=digest(package.read_bytes()))), encoding='utf-8')
        source = Path(__file__).resolve().parents[1] / 'native' / 'main.cpp'
        archive = folder / 'SYNTHETIC-NEVER-FIELD.zip'
        op = dict(schema=1, id='37-400-1', writerPid=37, writerProcessCreation100ns='10', ordinal='1',
                  startedTickMs='400', scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        low = dict(event='ipc-response-gamepad-main-target-unavailable', pid=37, writerProcessCreation100ns='10',
                   time='2026-12-08T12:20:26.000', childId=0, command='', messageKind='event', requestId=None,
                   requestIdPresent=False, eventNamePresent=True, eventNameOmitted=False, eventName='gamepad.ui-input')
        writer = dict(attemptId='refresh-37-1', jobName=r'Local\YMCC.Native.Refresh.refresh-37-1',
                      parentPid=37, childPid=38, phase='created-in-exact-job', reserved=True,
                      settled=False, writerFence='inherited-exclusive-owner-file-v1')
        config = dict(event='native-foreground-isolation', pid=37, writerProcessCreation100ns='10',
                      time='2026-12-08T12:19:00.000', powerGeneration=4, edge=35, sourceRoot='source',
                      configurationReturned=True, phase='config-returned')
        isolation_writer = dict(writer,attemptId='refresh-37-0',jobName=r'Local\YMCC.Native.Refresh.refresh-37-0',childPid=36)
        config.update(cycleForRestore=False,helperPending=True,helperExitCode=259,
                      refreshAttemptEdge=35,nativeRefreshWriter=isolation_writer)
        isolation_end = dict(config,phase='refresh-failed',reason='same-helper-terminal-receipt',helperExitCode=6,
                             helperPending=False,helperFailure='helper-terminal-nonzero-exit',
                             nativeRefreshWriter=dict(isolation_writer,phase='durably-settled',settled=True),
                             helperExitQuery=dict(schema=1,api='GetExitCodeProcess',attempted=True,succeeded=True,
                                                  errorDomain=None,error=None))
        cache = dict(captured=True,inputSource='xinput',connectedMask=1,primarySlot=0,sampleSequence=1,
                     powerGeneration=4,topologyGeneration=7,identityGeneration=2,currentIdentityGeneration=2,
                     captureBeginTick=100,readStartedTick=100,clockCopiesV1=15,cacheReadDefaultsV1=1)
        wait = dict(config,phase='restore-wait',reason='port-refresh-pending',cycleForRestore=True,
                    refreshSeriesActive=True,refreshTargetIndex=1,refreshTargetCount=1,refreshAttemptEdge=39,
                    nativeRefreshWriter=writer,inputBoundary=cache)
        terminal = dict(wait,phase='refresh-failed',reason='same-helper-terminal-receipt',helperExitCode=6,
                        helperPending=False, helperFailure='helper-terminal-nonzero-exit',
                        nativeRefreshWriter=dict(writer,phase='durably-settled',settled=True),
                        helperTerminalObservedTick=199,helperExitQuery=dict(schema=1,api='GetExitCodeProcess',
                            attempted=True,succeeded=True,errorDomain=None,error=None),
                        inputBoundary=dict(cache,sampleSequence=2,captureBeginTick=200,readStartedTick=200))
        guide = dict(event='win5-menu-guide-read', schema=1, pid=37, writerProcessCreation100ns='10',
                     readStartedTick=200, observedTick=200, canonicalReadAttemptSequence=2, sequence=1,
                     readEpochsStable=True, readPower=4, readTopology=7, readIdentity=2, xinputSelectedSlot=0,
                     effectiveInputSource='xinput', configuredPersona='disabled',
                     selectedPhysicalCache=dict(root='SOURCE',xusbPath='XUSB-PATH'),
                     slots=[dict(slot=0,admitted=True,classifiedVirtual=False,identityUnknown=False,
                                 canonicalRc=0,canonicalPacket=400,slotEpisode=61,slotIdentityResolvedEpoch=2,
                                 slotPhysicalPath='xusb-path'), *({'slot':i} for i in range(1,4))])
        for reported, keep_valid, disk_matches in ((marker, True, True), (marker, False, True),
                (NATIVE_BUILD_MARKER + 'e' * 64, True, True), (marker, True, False)):
            with self.subTest(reported=reported), zipfile.ZipFile(archive, 'w') as z:
                native_digest = digest(native if disk_matches else b'other disk image')
                z.writestr('YeManCC-export-manifest.txt', 'processId=37\nnativeSha256=' + native_digest +
                           '\nexportOperation=' + json.dumps(op) + '\nexportedAtLocal=2026-12-08T12:20:50\n')
                running = dict(schemaVersion=1, markerKnown=True, compiledMarker=reported,
                               evidenceScope=RUNNING_NATIVE_SCOPE, writerPid=37, writerProcessCreation100ns='10')
                z.writestr('log-export-availability.json', json.dumps(dict(exportOperation=op, runningNativeBuild=running)))
                rejected = [dict(low, childId=1)] * 5 + [dict(low, time=None, requestIdPresent=True),
                            dict(low, time='2026-12-08T12:20:19.000', childId=1),
                            dict(low, writerProcessCreation100ns='11', childId=1),
                            dict(low, eventNamePresent=False)]
                z.writestr('native-lifecycle.log', ''.join(json.dumps(row) + '\n' for row in
                           ([low] if keep_valid else []) + rejected + [config, isolation_end, wait, terminal]))
                z.writestr('nested/native-lifecycle.log', ''.join(json.dumps(row) + '\n' for row in (config, isolation_end, wait)))
                z.writestr('native-detail.log', ''.join(json.dumps(row) + '\n' for row in (
                    dict(low, event='ipc-response-delivery-failed', hresult=-1), dict(low, childId=1),
                    guide if keep_valid else {k:v for k,v in guide.items() if k!='canonicalReadAttemptSequence'})))
            extra = dict(state='retained', text='Synthetic observation only')
            note = dict(self.note, fieldZipSha256=digest(archive.read_bytes()), game='SYNTHETIC ONLY',
                        otherObservationV1=extra)
            self.path.write_text(json.dumps(note), encoding='utf-8')
            report = check_field(folder, archive, source, '2026-12-08T12:20:20+08:00',
                                 '2026-12-08T12:20:42+08:00', operator_cycle=self.path)
            preflight = check_field_identity(folder, archive)
            if not disk_matches:
                identity = preflight['fieldIdentity']
                context = identity['diskMismatchRunningContextV1']
                self.assertEqual(context['observation']['state'], 'matching-same-writer-executing-marker')
                self.assertFalse(context['qualifyingBuildProven'])
                self.assertNotIn('runningNativeBuildV1', identity)
                self.assertEqual(preflight['state'], 'field-build-unqualified')
                self.assertEqual(preflight['nextEvidenceDecisionV1']['state'], 'reconcile-export-disk-and-running-build')
                self.assertEqual(preflight['nextEvidenceDecisionV1']['highFrequency'], 'keep-off')
                self.assertEqual(report['state'], 'field-build-unqualified')
                self.assertEqual(report['fieldIdentity'], identity)
                self.assertEqual(report['nextEvidenceDecisionV1'], preflight['nextEvidenceDecisionV1'])
                self.assertTrue({'gamepadIpcFailureContextV1', 'admissionWindowV1'}.isdisjoint(report))
                self.assertFalse(report['physicalReturnProven'])
                continue
            self.assertEqual(preflight['fieldIdentity'], report['fieldIdentity'])
            self.assertEqual(preflight['state'], 'field-build-qualified-window-unreviewed' if reported == marker
                             else 'field-build-unqualified')
            self.assertEqual(preflight['nextEvidenceDecisionV1']['highFrequency'], 'keep-off')
            self.assertFalse(preflight['physicalReturnProven'])
            self.assertTrue({'operatorWindow', 'operatorCycleV1', 'gamepadIpcFailureContextV1'}.isdisjoint(preflight))
            next_evidence = report['nextEvidenceDecisionV1']
            self.assertEqual(report['operatorCycleV1']['reportedOtherObservationV1'], extra)
            self.assertEqual(next_evidence['highFrequency'], 'keep-off')
            if reported != marker:
                self.assertEqual(report['state'], 'field-build-unqualified')
                self.assertNotIn('gamepadIpcFailureContextV1', report)
                self.assertNotIn('win5ReturnSlotArchiveContextV1', report)
                self.assertNotIn('win5IsolationReturnHandoffArchiveContextV1', report)
                continue
            context=report['win5IsolationReturnHandoffArchiveContextV1']
            self.assertEqual(context['archiveSha256'],digest(archive.read_bytes()))
            self.assertTrue(context['memberReadCoverageComplete'])
            self.assertFalse(context['operatorWindowApplied'] or context['physicalReturnProven'] or context['gameConsumptionProven'])
            handoff,=context['observations']
            self.assertEqual((handoff['member'],handoff['archiveEntryOccurrence']),('native-lifecycle.log',0))
            self.assertEqual((handoff['leaseEdge'],handoff['isolationRefreshAttemptEdge'],handoff['returnRefreshAttemptEdge']),(35,35,39))
            with zipfile.ZipFile(archive) as z:
                native_rows=z.read('native-lifecycle.log')
            for key,expected in [('configurationReturnedWhileIsolationPending',config),
                                 ('isolationTerminal',isolation_end),('firstReturnWait',wait)]:
                loc=handoff[key]
                segment=native_rows[loc['byteOffset']:loc['byteOffset']+loc['byteLength']]
                self.assertEqual(segment,(json.dumps(expected)+'\n').encode())
                self.assertEqual(loc['rawLineSha256'],digest(segment))
            self.assertEqual(context['listedHandoffsOmitted'],0)
            evidence=report['win5ReturnSlotArchiveContextV1']
            self.assertEqual(evidence['archiveSha256'], digest(archive.read_bytes()))
            self.assertTrue(evidence['memberReadCoverageComplete'])
            self.assertFalse(evidence['operatorWindowApplied'])
            self.assertFalse(evidence['gameConsumptionProven'])
            self.assertFalse(evidence['terminalFrameIdentityProven'])
            item, = evidence['observations']
            self.assertEqual(item['terminal']['refreshAttemptEdge'], 39)
            self.assertEqual(item['terminal']['rawLineSha256'], digest((json.dumps(terminal)+'\n').encode()))
            observation=item['terminal']['terminalObservationClockV1']
            self.assertEqual((observation['observedTick'],observation['state']),
                             (199,'cache-read-started-after-native-terminal-observation'))
            self.assertFalse(observation['exactProcessExitTimeProven'] or observation['gameConsumptionProven'])
            match=item['sameReadAttempt']
            self.assertEqual(match['state'], 'same-read-attempt-cached-root-match' if keep_valid else 'not-observed')
            if keep_valid:
                self.assertEqual((match['line'],match['sampleSequence']), (3,2))
                loc=match['rawLineLocationV1']
                with zipfile.ZipFile(archive) as z:
                    raw=z.read('native-detail.log')
                self.assertEqual(loc['member'], 'native-detail.log')
                self.assertEqual(loc['archiveEntryOccurrence'], 0)
                self.assertEqual(loc['archiveSha256'], evidence['archiveSha256'])
                self.assertEqual(loc['byteOffset'], raw.rindex(b'\n', 0, len(raw)-1)+1)
                self.assertTrue(loc['spanIncludesLf'])
                segment=raw[loc['byteOffset']:loc['byteOffset']+loc['byteLength']]
                self.assertEqual(segment, (json.dumps(guide)+'\n').encode())
                self.assertEqual(loc['rawLineSha256'], digest(segment))
            self.assertFalse(next_evidence['physicalOutcomeProven'])
            self.assertEqual(next_evidence['highFrequency'], 'keep-off')
            ipc = report['gamepadIpcFailureContextV1']
            self.assertEqual(ipc['retainedRowsByLane'], {'low': {'in-window': 1} if keep_valid else {},
                                                         'detail': {'in-window': 1}})
            rejected_view = next_evidence['overlayLowIpcRejectedReviewV1']
            self.assertEqual(rejected_view['rowsByWindowRelation'], {
                'in-window': {'main-target-shape': 5, 'message-shape': 1},
                'unqualified-time': {'main-target-shape': 1}})
            selected = rejected_view['rawRowSamplesV1']
            shift = int(keep_valid)
            self.assertEqual([(w['line'] - shift, w['rejectionReason']) for w in selected],
                             [(i, 'main-target-shape') for i in (1, 2, 3, 4, 6)] + [(9, 'message-shape')])
            raw = [(json.dumps(row) + '\n').encode() for row in ([low] if keep_valid else []) + rejected]
            for sample in selected:
                i = sample['line'] - 1
                self.assertEqual(sample['member'], 'native-lifecycle.log')
                self.assertNotIn('sameWindowActionContext', sample)
                self.assertEqual(sample['rawLineLocationV1']['byteOffset'], sum(map(len, raw[:i])))
                self.assertEqual(sample['rawLineLocationV1']['rawLineSha256'], digest(raw[i]))
            self.assertFalse(rejected_view['provesTargetFailure'])
            if not keep_valid:
                self.assertNotIn('overlayLowIpcFailureReviewV1', next_evidence)
                self.assertEqual(next_evidence['state'], 'review-unqualified-low-gamepad-ipc-before-recapture')
                continue
            self.assertEqual(next_evidence['state'], 'review-existing-low-gamepad-ipc-before-recapture')
            review = next_evidence['overlayLowIpcFailureReviewV1']
            self.assertEqual(review['mainTargetUnavailableLowRowsV1'], dict(inWindow=1, unqualifiedTime=0))
            witness, = review['witnesses']
            self.assertEqual(witness['rawLineLocationV1']['rawLineSha256'], digest((json.dumps(low) + '\n').encode()))
            self.assertEqual(review['lowMainTargetUnavailableWitnessesV1'], [witness])
            self.assertFalse(review['provesOperatorPressOrTargetFailure'])

    def test_isolation_handoff_archive_listing_is_bounded_and_writer_scoped(self):
        from check_win5_isolation_field import isolation_return_handoff_archive_context
        op=dict(writerPid=37,writerProcessCreation100ns='10',id='export-1')
        writer=dict(writerPid=37,writerProcessCreation100ns='10')
        handoff=dict(state='reported-isolation-terminal-before-distinct-return-wait')
        def entry(member,occurrence,w=writer):
            progress=dict(reportedExportWriter=w,rows=[dict(edge=35,powerGeneration=4,isolationToReturnHandoffV1=handoff)])
            return dict(file=member,archiveEntryOccurrence=occurrence,nativeForegroundConfigurationReturnProgress={
                        'native-foreground-isolation':progress})
        audit=dict(files=[entry('nested/native-lifecycle.log',0),entry('native-lifecycle.log',0,dict(writer,writerProcessCreation100ns='11')),
                          *[entry('native-lifecycle.log',i) for i in range(1,11)]],zipSha256='b'*64,
                   memberReadCoverageComplete=False,crcFirstBadEntry=None)
        projected=isolation_return_handoff_archive_context(audit,op)
        self.assertEqual([x['archiveEntryOccurrence'] for x in projected['observations']],list(range(1,9)))
        self.assertEqual(projected['listedHandoffsOmitted'],2)
        self.assertFalse(projected['memberReadCoverageComplete'])
        self.assertIsNone(isolation_return_handoff_archive_context(dict(audit,crcFirstBadEntry='native-lifecycle.log'),op))
        self.assertIsNone(isolation_return_handoff_archive_context(audit,dict(op,writerProcessCreation100ns='12')))

    def test_overlay_ipc_review_uses_targeted_low_lane_without_attributing_a_press(self):
        from check_win5_isolation_field import next_isolation_evidence
        note, times = self.load()
        report = dict(fieldIdentity=self.export, archiveReadCoverageComplete=True, admissionWindowV1=self.window,
                      operatorCycleV1=dict(operatorObservationV1=operator_observation(note, times, self.export)))
        low = dict(lane='low', windowRelation='in-window', line=7,
                   sameWindowActionContext=dict(state='matched-reported-key'))
        unknown = dict(lane='low', windowRelation='unqualified-time', line=9)
        detail = dict(lane='detail', windowRelation='in-window', line=11)
        ipc = dict(state='targeted-retained-rows-reviewed', witnesses=[low, unknown, detail],
                   retainedRowsByLane={'low': {'in-window': 2, 'unqualified-time': 1, 'outside-window': 12},
                                       'detail': {'in-window': 10}},
                   mainTargetUnavailableRowsByLane={'low': {'in-window': 1, 'outside-window': 12},
                                                   'detail': {'in-window': 10}})
        key = 'overlayLowIpcFailureReviewV1'
        result = next_isolation_evidence(dict(report, gamepadIpcFailureContextV1=ipc))
        self.assertEqual(result['highFrequency'], 'keep-off')
        self.assertEqual(result['state'], 'review-existing-low-gamepad-ipc-before-recapture')
        self.assertEqual((result[key]['retainedInWindowRows'], result[key]['retainedRowsWithUnqualifiedTime']), (2, 1))
        self.assertEqual(result[key]['witnesses'], [low, unknown])
        self.assertEqual(result[key]['mainTargetUnavailableLowRowsV1'], dict(inWindow=1, unqualifiedTime=0))
        self.assertFalse(result[key]['provesOperatorPressOrTargetFailure'])
        for delta in (dict(state='selected-witnesses-reviewed'),
                      dict(retainedRowsByLane={'low': {'outside-window': 12}, 'detail': {'in-window': 10}})):
            choice = next_isolation_evidence(dict(report, gamepadIpcFailureContextV1=dict(ipc, **delta)))
            self.assertNotIn(key, choice)
            self.assertNotEqual(choice['state'], 'review-existing-low-gamepad-ipc-before-recapture')

    def test_joined_overlay_only_failure_surfaces_specific_low_ipc_review(self):
        from check_win5_isolation_field import next_isolation_evidence
        note, times = self.load()
        observations = operator_observation(note, times, self.export)
        for row in observations['phaseObservationsV1']['rows']:
            if row['symptom'] != 'ymcc-did-not-respond-in-overlay':
                row['symptom'] = None
        cycle = dict(retainedOverlayJoinV1='anchors-and-worker-retained',
                     nativeVirtualOffReproductionV1={'state': 'operator-off-and-worker-observed-disabled'},
                     operatorObservationV1=observations)
        report = dict(fieldIdentity=self.export, archiveReadCoverageComplete=True,
                      admissionWindowV1=self.window, operatorCycleV1=cycle)
        targeted = dict(state='targeted-retained-rows-reviewed')
        for ipc, expected in (
                (dict(targeted, retainedRowsByLane={'low': {'in-window': 1}},
                      rejectedRowsByLaneAndWindowV1={'low': {'in-window': {'main-target-shape': 1}}}),
                 'review-existing-low-gamepad-ipc-before-recapture'),
                (dict(targeted, rejectedRowsByLaneAndWindowV1={'low': {'in-window': {'main-target-shape': 1}}}),
                 'review-unqualified-low-gamepad-ipc-before-recapture'),
                (dict(targeted, retainedRowsByLane={'low': {'outside-window': 1}, 'detail': {'in-window': 1}}),
                 'review-low-frequency-boundary-before-adding-detail')):
            with self.subTest(expected=expected):
                choice = next_isolation_evidence(dict(report, gamepadIpcFailureContextV1=ipc))
                self.assertEqual(choice['state'], expected)
                self.assertEqual(choice['highFrequency'], 'keep-off')
                self.assertFalse(choice['physicalOutcomeProven'])
                self.assertIn('ymccOverlayInputReviewV1', choice)

    def test_next_evidence_keeps_high_frequency_off_until_specific_linked_disagreement(self):
        from check_win5_isolation_field import next_isolation_evidence
        note,times=self.load()
        report=dict(fieldIdentity=self.export, archiveReadCoverageComplete=True,
                    admissionWindowV1=self.window)
        self.assertEqual(next_isolation_evidence(report)['highFrequency'],'keep-off')
        clock = dict(indexedWorkerClockGroupsV1=[dict(reason='initial-predicate-passed',
            operatorClockRelation='between-overlayOpen-and-overlayPress')], indexedLeaseClockGroupsV1=[])
        cycle=dict(retainedOverlayJoinV1='anchors-and-worker-retained',
                   nativeVirtualOffReproductionV1={'state':'operator-off-and-worker-observed-disabled'},
                   operatorObservationV1=operator_observation(note,times,self.export),retainedReceiptClockV1=clock)
        report['operatorCycleV1']=cycle
        rows=cycle['operatorObservationV1']['phaseObservationsV1']['rows']
        rows[-1]['symptom']='game-did-not-respond-after-close'
        for label in ('same-local-label-as-overlayPress','between-overlayPress-and-overlayClose','unqualified-local-time'):
            clock['indexedLeaseClockGroupsV1']=[dict(phase='config-cycle-accepted',operatorClockRelation=label)]
            self.assertEqual(next_isolation_evidence(report)['highFrequency'],'keep-off')
        clock['indexedLeaseClockGroupsV1']=[dict(phase='config-cycle-accepted',
            operatorClockRelation='between-overlayOpen-and-overlayPress'),dict(phase='restored',
            operatorClockRelation='between-overlayClose-and-returnPress')]
        decision=next_isolation_evidence(report)
        self.assertEqual(decision['detailWindows'],['overlay-input-leak','post-close-input-return'])
        self.assertFalse(decision['physicalOutcomeProven'] or decision['changesIsolationPolicy'])
        start, end, _ = self.bounds
        for stamp, reference, expected in (
                ('2026-12-08T12:20:26.000', 'operator', 'reconcile-operator-detail-gate-before-recapture'),
                ('2026-12-08T12:20:40.000', 'operator', decision['state']),
                ('2026-12-08T12:20:26.000', 'export', decision['state'])):
            with self.subTest(gate_stamp=stamp, reference=reference):
                identity = dict(self.export, writerPid=37, exportVirtualDetail=dict(state='off'),
                    exportGateTimelineV1=dict(state='reported', processId=37, historyAtLimit=False,
                        observations=[dict(line=1, timeLocal=stamp, value='on')]))
                gate = detail_gate_context(identity, start, end, note if reference == 'operator' else None)
                result = next_isolation_evidence(dict(report, detailGateContextV1=gate))
                self.assertEqual(result['state'], expected)
                if expected != decision['state']:
                    self.assertEqual(result['highFrequency'], 'keep-off')
                    self.assertEqual(result['candidateDetailWindowsV1'], decision['detailWindows'])
                    self.assertNotIn('detailWindows', result)
                    self.assertTrue(all(item['nextStep'] == expected for item in result['detailWindowPlanV1']))
                else:
                    self.assertEqual(result, decision)
        for label in ('in-window', 'unqualified-time', 'outside-window'):
            with self.subTest(unlinked_ui_request=label):
                window = dict(self.window, unlinkedUiRequestsV1=dict(rowsByRelation={label: 1}))
                result = next_isolation_evidence(dict(report, admissionWindowV1=window))
                if label == 'outside-window':
                    self.assertEqual(result, decision)
                else:
                    self.assertEqual(result['state'], 'review-unlinked-low-frequency-ui-request-before-recapture')
                    self.assertEqual(result['highFrequency'], 'keep-off')
                    self.assertEqual(result['unlinkedUiRowsByRelationV1'], {label: 1})
                    self.assertEqual(result['candidateDetailWindowsV1'], decision['detailWindows'])
                    self.assertNotIn('detailWindows', result)
        observation = cycle['operatorObservationV1']
        for responses, expected in (
                (dict(overlayYmcc='responded', overlayGame='no-response', returnGame='unknown'),
                 'collect-missing-operator-press-observations'),
                (dict(overlayYmcc='responded', overlayGame='no-response', returnGame='responded'),
                 'no-linked-disagreement-demonstrated'),
                (dict(overlayYmcc='no-response', overlayGame='no-response', returnGame='unknown'),
                 'review-low-frequency-boundary-before-adding-detail')):
            with self.subTest(responses=responses):
                updated = copy.deepcopy(note)
                updated['reportedResponses'].update(responses)
                cycle['operatorObservationV1'] = operator_observation(updated,times,self.export)
                choice = next_isolation_evidence(report)
                self.assertEqual(choice['state'], expected)
                self.assertEqual(choice['highFrequency'], 'keep-off')
                self.assertFalse(choice['physicalOutcomeProven'])
                self.assertEqual(choice['unobservedResponseFieldsV1'],
                                 ['returnGame'] if responses['returnGame'] == 'unknown' else [])
                if responses['overlayYmcc'] == 'no-response':
                    self.assertEqual(choice['ymccOverlayInputReviewV1']['frontendSuccessTraceActionsInReviewedSource'],
                                     ['page-prev', 'page-next'])
                    self.assertFalse(choice['ymccOverlayInputReviewV1']['provesActionDelivery'])
                    self.assertIsNone(choice['ymccOverlayInputReviewV1']['retainedLowDropsStrictlyBetweenOpenAndCloseLabelsV1'])
                    self.assertIsNone(choice['ymccOverlayInputReviewV1']['retainedLowDropsUnorderedAgainstOverlayV1'])
                    groups = [dict(memberLane='frontend-trace.log',windowRelation='in-window',rows=1,
                                   operatorClockRelation=label) for label in ('before-overlayOpen',
                        'between-overlayOpen-and-overlayPress','same-local-label-as-overlayPress',
                        'same-local-label-as-overlayClose-and-returnPress','between-overlayClose-and-returnPress')]
                    groups += [dict(memberLane=lane,windowRelation='unqualified-time',rows=3,
                                    operatorClockRelation='unqualified-local-time')
                               for lane in ('frontend-trace.log','frontend-trace-detail.log')]
                    choice = next_isolation_evidence(dict(report, frontendDropWindowV1=dict(
                        operatorClockCompared=True, groups=groups)))
                    ui = choice['ymccOverlayInputReviewV1']
                    self.assertEqual(ui['retainedInWindowLowDropRows'],5)
                    self.assertEqual(ui['retainedLowDropsStrictlyBetweenOpenAndCloseLabelsV1'],2)
                    self.assertEqual(ui['retainedLowDropsUnorderedAgainstOverlayV1'],
                                     dict(tiedToOpenOrCloseLabel=1,unqualifiedLocalTime=3))
                else:
                    self.assertNotIn('ymccOverlayInputReviewV1', choice)
        normal_note = copy.deepcopy(note)
        normal_note['reportedResponses'].update(overlayYmcc='responded', overlayGame='no-response', returnGame='responded')
        cycle['operatorObservationV1'] = operator_observation(normal_note,times,self.export)
        exact_groups = clock['indexedLeaseClockGroupsV1']
        for retained in ([], exact_groups):
            clock['indexedLeaseClockGroupsV1'] = retained
            for key, field in (('leaseStageCoverage', 'rowsOverLimit'),
                               ('returnDiagnosticCoverageV1', 'rowsWithoutByteLocator')):
                with self.subTest(coverage=key, retained=len(retained)):
                    clock[key] = {field: 1}
                    try:
                        decision = next_isolation_evidence(report)
                        self.assertEqual(decision['state'], 'resolve-low-frequency-index-despite-normal-observations')
                        self.assertEqual(decision['incompleteLowFrequencyIndexesV1'], {key: {field: 1}})
                        self.assertEqual(decision['highFrequency'], 'keep-off')
                        self.assertNotIn('unobservedLeaseReceiptPhasesV1', decision)
                    finally:
                        clock.pop(key)
        for retained, missing in (([], ['config-cycle-accepted', 'restored']),
                                  (exact_groups[:1], ['restored']), (exact_groups[1:], ['config-cycle-accepted'])):
            with self.subTest(missing=missing):
                clock['indexedLeaseClockGroupsV1'] = retained
                choice = next_isolation_evidence(report)
                self.assertEqual(choice['state'], 'review-missing-low-frequency-lease-receipts-despite-normal-observations')
                self.assertEqual(choice['unobservedLeaseReceiptPhasesV1'], missing)
                self.assertEqual(choice['highFrequency'], 'keep-off')
                self.assertFalse(choice['physicalOutcomeProven'])
        for slot, relation in ((0, 'same-local-label-as-overlayPress'),
                               (1, 'between-overlayPress-and-overlayClose'),
                               (1, 'between-returnPress-and-exportRequested'), (1, 'unqualified-local-time')):
            with self.subTest(lease_clock=relation):
                late_groups = list(exact_groups)
                late_groups[slot] = dict(late_groups[slot], operatorClockRelation=relation)
                clock['indexedLeaseClockGroupsV1'] = late_groups
                choice = next_isolation_evidence(report)
                self.assertEqual(choice['state'], 'review-low-frequency-lease-timing-despite-normal-observations')
                self.assertEqual(choice['leaseReceiptClockRelationsNeedingReviewV1'], {late_groups[slot]['phase']: [relation]})
                self.assertEqual(choice['highFrequency'], 'keep-off')
                self.assertFalse(choice['physicalOutcomeProven'])
        clock['indexedLeaseClockGroupsV1'] = exact_groups
        choice = next_isolation_evidence(dict(report, nativeLowParseWarningsV1=[
            dict(member='native-lifecycle.log.1', archiveEntryOccurrence=0)]))
        self.assertEqual(choice['state'], 'review-native-low-parse-warnings-despite-normal-observations')
        self.assertEqual(choice['highFrequency'], 'keep-off')
        self.assertFalse(choice['physicalOutcomeProven'])
        self.assertNotIn('candidateDetailWindowsV1', choice)
        cycle['operatorObservationV1'] = observation
        retained_detail = dict(member='native-detail.log.1', archiveEntryOccurrence=0, lane='native-detail',
                               exportWriterRowsByLocalWindow={'in-window':4})
        for reported, export_gate, member, known_writer, review_existing in (
                ('on','off',retained_detail,True,True),
                ('off','off',retained_detail,True,True),
                ('unreported','on',retained_detail,True,True),
                ('on','on',retained_detail,False,False),
                ('on','on',dict(retained_detail, exportWriterRowsByLocalWindow={'before':4}),True,False),
                ('on','on',dict(retained_detail, lane='native-low'),True,False)):
            with self.subTest(operator_detail=reported, export_gate=export_gate, member=member):
                view=dict(report, detailGateContextV1=dict(operatorSetting=reported, exportTimeSetting=export_gate),
                          isolationWindowLanePresenceV1=dict(exportWriterKnown=known_writer, members=[member]))
                choice=next_isolation_evidence(view)
                self.assertEqual(choice['detailWindows'], ['overlay-input-leak','post-close-input-return'])
                self.assertEqual(choice['detailWindowPlanV1'], [
                    dict(window=target, nextStep=('review-retained-detail-first' if review_existing else
                         'consider-targeted-recapture-only-after-low-frequency-review'))
                    for target in choice['detailWindows']])
                if review_existing:
                    self.assertEqual(choice['state'],'review-already-retained-detail-before-recapture')
                    self.assertEqual(choice['highFrequency'],'keep-off')
                    self.assertEqual(choice['retainedDetailWindowContextV1']['members'][0]['inWindowRows'],4)
                    self.assertFalse(choice['retainedDetailWindowContextV1']['relevantSampleCoverageProven'])
                    self.assertEqual(choice['retainedDetailWindowContextV1']['operatorReportedSetting'],reported)
                    self.assertEqual(choice['retainedDetailWindowContextV1']['exportTimeSetting'],export_gate)
                else:
                    self.assertEqual(choice['state'],'review-receipt-and-observation-disagreement')
        for matched in (True, False):
            with self.subTest(export_copy_matched=matched):
                boundary = dict(countsByState={'flush-failed': 1, 'captured-under-writer-lock': 1})
                view = dict(report, isolationRetentionContextV1=dict(snapshotOperationMatched=matched, lanes={
                    'native-lifecycle.log': dict(matchedSnapshotCopyBoundary=boundary),
                    'native-detail.log': dict(matchedSnapshotCopyBoundary=dict(countsByState={'not-recorded': 1}))}))
                choice = next_isolation_evidence(view)
                if matched:
                    self.assertEqual(choice['state'], 'review-matched-native-export-copy-boundary-before-sampling')
                    self.assertEqual(choice['matchedNativeExportCopyGapsV1'], {'native-lifecycle.log': {'flush-failed': 1}})
                    self.assertEqual(choice['highFrequency'], 'keep-off')
                    self.assertNotIn('detailWindows', choice)
                else:
                    self.assertEqual(choice['state'], 'review-receipt-and-observation-disagreement')
        overlay_only = dict(retained_detail, exportWriterInWindowRowsByOperatorClockV1={
            'between-overlayOpen-and-overlayPress': 4})
        mixed_window = dict(self.window, unlinkedUiRequestsV1=dict(rowsByRelation={'in-window': 1}))
        mixed = next_isolation_evidence(dict(report, admissionWindowV1=mixed_window,
            isolationWindowLanePresenceV1=dict(exportWriterKnown=True, members=[overlay_only])))
        self.assertEqual(mixed['state'], 'review-already-retained-detail-before-recapture')
        self.assertEqual(mixed['highFrequency'], 'keep-off')
        self.assertEqual(mixed['unlinkedUiRowsByRelationV1'], {'in-window': 1})
        self.assertEqual(mixed['detailWindowPlanV1'], [
            dict(window='overlay-input-leak', nextStep='review-retained-detail-first'),
            dict(window='post-close-input-return', nextStep='review-unlinked-low-frequency-ui-request-before-recapture')])
        choice = next_isolation_evidence(dict(report,
            isolationWindowLanePresenceV1=dict(exportWriterKnown=True, members=[overlay_only]),
            nativeDetailParseWarningsV1=[dict(member='native-detail.log.2', archiveEntryOccurrence=0)]))
        self.assertEqual(choice['state'], 'review-already-retained-detail-before-recapture')
        self.assertEqual(choice['highFrequency'], 'keep-off')
        self.assertEqual(choice['detailWindowPlanV1'], [
            dict(window='overlay-input-leak', nextStep='review-retained-detail-first'),
            dict(window='post-close-input-return', nextStep='review-native-detail-parse-warnings-before-recapture')])
        conflict = dict(report, admissionWindowV1=dict(candidate=dict(surfaceSessionV1=dict(
            retainedTargetIdentityV1=dict(state='target-identity-conflict')))))
        choice=next_isolation_evidence(conflict)
        self.assertEqual(choice['state'],'review-conflicting-low-frequency-surface-target-identity')
        self.assertEqual(choice['highFrequency'],'keep-off')
        # A positive receipt and a competing exact-edge transition in the
        # same press interval do not establish which state held at the press.
        for phase,label,window in (
                ('config-returned','between-overlayOpen-and-overlayPress','overlay-input-leak'),
                ('restored','same-local-label-as-overlayPress','overlay-input-leak'),
                ('handoff-config-returned','unqualified-local-time','overlay-input-leak'),
                ('before-hide','between-overlayClose-and-returnPress','post-close-input-return'),
                ('config-cycle-accepted','same-local-label-as-returnPress','post-close-input-return')):
            with self.subTest(competing_transition=(phase,label)):
                receipts = clock['indexedLeaseClockGroupsV1']
                receipts.append(dict(phase=phase,operatorClockRelation=label))
                try:
                    choice=next_isolation_evidence(report)
                    self.assertEqual(choice['highFrequency'],'keep-off')
                    self.assertEqual(choice['state'],'review-competing-low-frequency-transition')
                    self.assertIn(dict(window=window,phase=phase,clockRelation=label),choice['prePressTransitions'])
                finally:
                    receipts.pop()
        receipts = clock['indexedLeaseClockGroupsV1']
        receipts.append(dict(phase='config-returned', operatorClockRelation='between-overlayPress-and-overlayClose',
                             rollbackCausesV1={'hide-refresh-failed':dict(rows=1)}))
        try:
            choice=next_isolation_evidence(report)
            self.assertEqual(choice['state'],'review-existing-low-frequency-rollback-cause')
            self.assertEqual(choice['highFrequency'],'keep-off')
            self.assertEqual(choice['rollbackCauses'],['hide-refresh-failed'])
        finally:
            receipts.pop()
        # A normally timed return does not disqualify the earlier overlay press.
        receipts = clock['indexedLeaseClockGroupsV1']
        receipts.append(dict(phase='config-returned', operatorClockRelation='between-overlayPress-and-overlayClose'))
        try:
            self.assertEqual(next_isolation_evidence(report)['detailWindows'],['overlay-input-leak','post-close-input-return'])
        finally:
            receipts.pop()
        qualified_virtual = cycle['nativeVirtualOffReproductionV1']
        unresolved_virtual = 'operator-off-worker-disabled-timing-unresolved'
        for groups, receipt, state in (
                (receipts, dict(phase='restore-refresh-unverified', operatorClockRelation='unqualified-local-time'),
                 'review-existing-low-frequency-failure-receipts'),
                (receipts, dict(phase='config-returned', operatorClockRelation='between-overlayPress-and-overlayClose',
                                rollbackCausesV1={'hide-refresh-failed':dict(rows=1)}),
                 'review-existing-low-frequency-rollback-cause'),
                (clock['indexedWorkerClockGroupsV1'], dict(reason='cold-target-return-pending',
                                                          operatorClockRelation='same-local-label-as-overlayOpen'),
                 'review-same-edge-pending-return-obligations')):
            with self.subTest(unresolved_virtual_with=state):
                cycle['nativeVirtualOffReproductionV1'] = dict(state=unresolved_virtual)
                groups.append(receipt)
                try:
                    choice = next_isolation_evidence(report)
                    self.assertEqual(choice['state'], state)
                    self.assertEqual(choice['virtualIntentStateV1'], unresolved_virtual)
                    self.assertEqual(choice['highFrequency'], 'keep-off')
                    self.assertNotIn('detailWindows', choice)
                finally:
                    groups.pop()
                    cycle['nativeVirtualOffReproductionV1'] = qualified_virtual
        # Boundary ties do not prove order, but an exact-edge low-frequency
        # failure must be reviewed before recommending a new sampling run.
        for label in ('same-local-label-as-overlayOpen-and-overlayPress',
                      'same-local-label-as-overlayClose',
                      'same-local-label-as-returnPress-and-exportRequested',
                      'unqualified-local-time'):
            with self.subTest(label=label):
                receipts = clock['indexedLeaseClockGroupsV1']
                receipts.append(dict(phase='restore-refresh-unverified', operatorClockRelation=label))
                try:
                    decision=next_isolation_evidence(report)
                    self.assertEqual(decision['highFrequency'],'keep-off')
                    self.assertEqual(decision['failurePhases'],['restore-refresh-unverified'])
                    self.assertEqual(decision['failureClockRelations'],[label])
                finally:
                    receipts.pop()
        for label in ('before-baselinePress','between-returnPress-and-exportRequested'):
            with self.subTest(outside_relevant_window=label):
                receipts = clock['indexedLeaseClockGroupsV1']
                receipts.append(dict(phase='restore-refresh-unverified', operatorClockRelation=label))
                try:
                    choice = next_isolation_evidence(report)
                    self.assertEqual(choice['state'], 'review-receipt-and-observation-disagreement')
                    if label == 'between-returnPress-and-exportRequested':
                        self.assertEqual(choice['postReturnPressLowFrequencyFaultsV1']['phases'],
                                         ['restore-refresh-unverified'])
                        self.assertEqual(choice['detailWindows'], ['overlay-input-leak', 'post-close-input-return'])
                    else:
                        self.assertNotIn('postReturnPressLowFrequencyFaultsV1', choice)
                finally:
                    receipts.pop()
        # Pending obligations on the same edge are useful for review, even
        # when timestamps tie or cannot prove ordering at a button press.
        worker_groups = clock['indexedWorkerClockGroupsV1']
        for label, review in (
                ('same-local-label-as-overlayOpen-and-overlayPress', True),
                ('same-local-label-as-overlayClose-and-returnPress', True),
                ('between-overlayClose-and-returnPress', True),
                ('unqualified-local-time', True),
                ('before-baselinePress', False),
                ('between-baselinePress-and-overlayOpen', False),
                ('between-returnPress-and-exportRequested', False)):
            for reason in ('cold-target-return-pending', 'native-visibility-return-pending'):
                with self.subTest(pending=reason, label=label):
                    worker_groups.append(dict(reason=reason, operatorClockRelation=label))
                    try:
                        decision = next_isolation_evidence(report)
                        if review:
                            self.assertEqual(decision['highFrequency'], 'keep-off')
                            self.assertEqual(decision['state'], 'review-same-edge-pending-return-obligations')
                            self.assertEqual(decision['pendingObligationClockRelationsV1'], [label])
                            self.assertIn(reason, decision['workerReasons'])
                            self.assertFalse(decision['physicalOutcomeProven'])
                        else:
                            self.assertEqual(decision['state'], 'review-receipt-and-observation-disagreement')
                    finally:
                        worker_groups.pop()
        late = 'between-overlayPress-and-overlayClose'
        ties = 'same-local-label-as-overlayPress'
        def surface_group(phase, label, power='same-binding-power'):
            return dict(phase=phase, operatorClockRelation=label, observedPowerRelation=power, rows=1)

        for groups, reasons in (
                ([surface_group('presented', late)], ['only-late-presentation-retained']),
                ([surface_group('hidden', 'between-overlayOpen-and-overlayPress')], ['hide-retained-before-press']),
                ([surface_group('presented', late, 'different-binding-power')], []),
                ([surface_group('presented', late, 'unreported')], ['surface-power-unreported-near-overlay-press']),
                ([surface_group('presented', late), surface_group('presented', ties)],
                 ['presentation-or-hide-order-unresolved']),
                ([surface_group('presented', late), surface_group('presented', 'unqualified-local-time')],
                 ['presentation-or-hide-order-unresolved']),
                ([surface_group('hidden', ties)], ['presentation-or-hide-order-unresolved']),
                ([surface_group('surface-return', 'between-overlayOpen-and-overlayPress')], [])):
            with self.subTest(surface_timing=groups):
                clock['indexedSurfaceClockV1'] = dict(groups=groups)
                try:
                    choice = next_isolation_evidence(report)
                    if reasons:
                        self.assertEqual(choice['state'], 'review-low-frequency-surface-timing-at-overlay-press')
                        self.assertEqual(choice['surfaceTimingReasonsV1'], reasons)
                        self.assertEqual(choice['highFrequency'], 'keep-off')
                        self.assertFalse(choice['physicalOutcomeProven'])
                    else:
                        self.assertEqual(choice['state'], 'review-receipt-and-observation-disagreement')
                finally:
                    clock.pop('indexedSurfaceClockV1')
        post_press = surface_group('hidden','between-returnPress-and-exportRequested')
        return_note = copy.deepcopy(normal_note)
        return_note['reportedResponses']['returnGame'] = 'no-response'
        return_cycle = dict(cycle, operatorObservationV1=operator_observation(return_note,times,self.export))
        return_report = dict(report, operatorCycleV1=return_cycle)
        for groups, reasons in (
                ([post_press], ['only-post-return-press-hide-retained']),
                ([surface_group('hidden','same-local-label-as-returnPress')], ['hide-order-unresolved']),
                ([surface_group('hidden','unqualified-local-time')], ['hide-order-unresolved']),
                ([surface_group('presented','between-overlayClose-and-returnPress')],
                 ['presentation-retained-between-close-and-return-press']),
                ([surface_group('presented','same-local-label-as-overlayClose')], ['presentation-order-unresolved']),
                ([surface_group('presented','same-local-label-as-returnPress')], ['presentation-order-unresolved']),
                ([surface_group('presented','unqualified-local-time')], ['presentation-order-unresolved']),
                ([surface_group('presented','between-returnPress-and-exportRequested')], []),
                ([surface_group('presented','between-overlayClose-and-returnPress','different-binding-power')], []),
                ([surface_group('presented','between-overlayClose-and-returnPress','unreported')],
                 ['surface-power-unreported-near-return-press']),
                ([surface_group('hidden','same-local-label-as-returnPress','unreported')],
                 ['surface-power-unreported-near-return-press']),
                ([surface_group('presented','between-returnPress-and-exportRequested','unreported')], []),
                ([dict(post_press, observedPowerRelation='different-binding-power')], []),
                ([post_press, surface_group('hidden','between-overlayClose-and-returnPress')], [])):
            with self.subTest(return_surface_timing=groups):
                clock['indexedSurfaceClockV1'] = dict(groups=groups)
                try:
                    choice = next_isolation_evidence(return_report)
                    if reasons:
                        self.assertEqual(choice['state'], 'review-low-frequency-surface-timing-at-return-press')
                        self.assertEqual(choice['surfaceTimingReasonsV1'], reasons)
                        self.assertEqual(choice['highFrequency'], 'keep-off')
                        self.assertFalse(choice['physicalOutcomeProven'])
                    else:
                        self.assertEqual(choice['state'], 'review-receipt-and-observation-disagreement')
                finally:
                    clock.pop('indexedSurfaceClockV1')
        for state in ('surface-index-budget-exceeded', 'surface-byte-location-unresolved',
                      'ambiguous-surface-summon', 'ambiguous-surface-session', 'surface-binding-not-retained'):
            with self.subTest(surface_index=state):
                window = dict(report['admissionWindowV1'])
                window['candidate'] = dict(window.get('candidate', {}), surfaceSessionV1=dict(state=state))
                choice = next_isolation_evidence(dict(report, admissionWindowV1=window))
                if state == 'surface-binding-not-retained':
                    self.assertEqual(choice['state'], 'review-receipt-and-observation-disagreement')
                    continue
                self.assertEqual(choice['state'], 'resolve-low-frequency-surface-index-before-sampling')
                self.assertEqual(choice['surfaceBindingState'], state)
                self.assertEqual(choice['highFrequency'], 'keep-off')
                self.assertEqual(choice['candidateDetailWindowsV1'], ['overlay-input-leak', 'post-close-input-return'])
                self.assertNotIn('detailWindows', choice)
        for field in ('rowsOverLimit','rowsWithoutByteLocator'):
            with self.subTest(incomplete_return_diagnostics=field):
                clock['returnDiagnosticCoverageV1']={field:1}
                try:
                    decision=next_isolation_evidence(report)
                    self.assertEqual(decision['highFrequency'],'keep-off')
                    self.assertEqual(decision['state'],'resolve-return-diagnostic-index-before-sampling')
                finally:
                    clock.pop('returnDiagnosticCoverageV1')
        for stage_coverage, held in (({'rowsOverLimit': 1}, True), ({'rowsWithoutByteLocator': 1}, True),
                                     ({'rowsOverLimit': 0, 'rowsWithoutByteLocator': 0}, False)):
            with self.subTest(stage_coverage=stage_coverage):
                clock['leaseStageCoverage'] = stage_coverage
                try:
                    decision = next_isolation_evidence(report)
                    if held:
                        self.assertEqual(decision['state'], 'resolve-low-frequency-lease-stage-index-before-sampling')
                        self.assertEqual(decision['leaseStageCoverage'], stage_coverage)
                        self.assertEqual(decision['highFrequency'], 'keep-off')
                        self.assertNotIn('detailWindows', decision)
                    else:
                        self.assertEqual(decision['detailWindows'], ['overlay-input-leak','post-close-input-return'])
                finally:
                    clock.pop('leaseStageCoverage')
        self.assertEqual(next_isolation_evidence(dict(report,archiveReadCoverageComplete=False))['highFrequency'],'keep-off')
        cycle['nativeVirtualOffReproductionV1']['state']='operator-off-but-worker-reported-enabled'
        self.assertEqual(next_isolation_evidence(report)['state'],'resolve-native-virtual-intent-before-sampling')
        cycle['nativeVirtualOffReproductionV1']['state']='operator-off-and-worker-observed-disabled'
        clock['indexedLeaseClockGroupsV1'].append(dict(phase='restore-refresh-unverified',
                                                       operatorClockRelation='between-overlayClose-and-returnPress'))
        self.assertEqual(next_isolation_evidence(report)['failurePhases'],['restore-refresh-unverified'])
        clock['indexedWorkerClockGroupsV1'].append(dict(reason='cold-target-return-pending',
                                                        operatorClockRelation='between-overlayOpen-and-overlayPress'))
        self.assertEqual(next_isolation_evidence(report)['state'],'review-same-edge-pending-return-obligations')

    def test_duplicate_untrusted_json_is_rejected(self):
        self.path.write_text('{"schemaVersion":1,"schemaVersion":1}', encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'duplicate'):
            load_operator_cycle(self.path, *self.bounds)


    def test_nested_and_nonfinite_operator_note_does_not_qualify(self):
        valid = json.dumps(self.note)[:-1]
        for payload, error in (('[' * 130 + '0' + ']' * 130, 'depth budget'),
                               ('1e1000', 'non-finite'), ('NaN', 'non-standard')):
            with self.subTest(error=error):
                self.path.write_text(valid + ',"ignored":' + payload + '}', encoding='utf-8')
                with self.assertRaisesRegex(ValueError, error):
                    load_operator_cycle(self.path, *self.bounds)

    def test_unbound_operator_note_withholds_the_foreign_cycle_payload(self):
        note = copy.deepcopy(self.note)
        note['times']['overlayClose'] = None
        unjoined = dict(rawLabel='12:20', reason='minute-precision-only')
        note['conversionV1'] = dict(unjoinedClockLabels={'发出关闭动作时间': unjoined})
        note['otherObservationV1'] = dict(state='retained', text='Only for the selected original ZIP')
        self.path.write_text(json.dumps(note), encoding='utf-8')
        delivery = self.path.parent
        (delivery / 'DELIVERY-VERIFIED.json').write_text(json.dumps(dict(nativeBuildId='d' * 64)), encoding='utf-8')

        def qualify_package(_zip, _receipt, *, native_markers):
            native_markers.update(dict.fromkeys(native_markers, True))
            return 'e' * 64, 'f' * 64

        for identity in (dict(zipSha256='b' * 64), dict(state='archive-changed-during-identity', zipSha256=None)):
            with self.subTest(identity=identity), patch('check_win5_isolation_field.package_identity', qualify_package), patch(
                    'check_win5_isolation_field.log_identity', return_value=identity):
                report = check_field(delivery, delivery / 'export.zip', delivery / 'main.cpp',
                                     '2026-12-08T12:20:20+08:00', '2026-12-08T12:20:40+08:00', operator_cycle=self.path)
            sidecar = report['operatorCycleV1']
            self.assertEqual(sidecar['state'], 'field-zip-sha-mismatch')
            self.assertTrue({'game', 'displayMode', 'reportedTimes', 'reportedResponses', 'reportedSettings'}.isdisjoint(sidecar))
            self.assertNotIn('reportedUnjoinedClockLabelsV1', sidecar)
            self.assertNotIn('reportedOtherObservationV1', sidecar)
            self.assertEqual(report['nextEvidenceDecisionV1']['highFrequency'], 'keep-off')
        # Keep actual reported context from the right archive, without claiming that
        # its executing build qualified or its symptoms were independently verified.
        with patch('check_win5_isolation_field.package_identity', qualify_package), patch(
                'check_win5_isolation_field.log_identity', return_value=dict(zipSha256='a' * 64)):
            bound = check_field(delivery, delivery / 'export.zip', delivery / 'main.cpp',
                                '2026-12-08T12:20:20+08:00', '2026-12-08T12:20:40+08:00', operator_cycle=self.path)
        self.assertEqual(bound['operatorCycleV1']['state'], 'field-build-unqualified')
        self.assertEqual(bound['operatorCycleV1']['reportedResponses'], self.note['responses'])
        self.assertEqual(bound['operatorCycleV1']['reportedUnjoinedClockLabelsV1'], {'overlayClose': unjoined})
        self.assertIsNone(bound['operatorCycleV1']['reportedTimes']['overlayClose'])

if __name__ == '__main__':
    unittest.main()
