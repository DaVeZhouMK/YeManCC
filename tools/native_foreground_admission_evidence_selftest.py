"""Win5 admission link regressions using synthetic exports, no product execution."""
import hashlib
import json
from pathlib import Path
import unittest

from fixtures.sleep_residency.output_scope import fixture_temporary_directory
import warnings
import zipfile

from log_lane_audit import audit_zip
from native_foreground_admission_evidence import (ADMISSION_EVENT, OVERLAY_ANCHOR, OVERLAY_SCOPE,
                                                   WORKER_SCOPE, WORKER_FLAGS, AdmissionEvidence, row_kind)

WRITER = dict(pid=37, writerProcessCreation100ns='134411627182416114')
OPERATION = dict(schema=1, writerPid=37, writerProcessCreation100ns=WRITER['writerProcessCreation100ns'],
                 id='37-400-1', ordinal='1', startedTickMs='400',
                 scope='admitted-ordinary-log-export;diagnostic-correlation-only')


def anchor(**kwargs):
    return dict(dict(WRITER, event=OVERLAY_ANCHOR, isolationMode='original', inputMechanism='original-native-ui',
                     powerGeneration=3, summonGeneration=7), **kwargs)


def overlay(**kwargs):
    return dict(dict(WRITER, event=ADMISSION_EVENT, schema=1, phase='overlay-edge', edge=23,
                     isolationPower=3, summonGeneration=7, uiOutputOwnedAtEdge=True, scope=OVERLAY_SCOPE), **kwargs)


def worker(**kwargs):
    defaults = dict(WRITER, event=ADMISSION_EVENT, schema=1, phase='worker-decision', edge=23,
                    isolationPower=3, suspendSerial=1, reason='cold-target-return-pending', scope=WORKER_SCOPE,
                    **dict.fromkeys(WORKER_FLAGS, False))
    defaults.update(uiOwned=True, observerActive=True, nativeChoice=True, powerReady=True, coldTargetReturnPending=True)
    return dict(defaults, **kwargs)


def line(d, ending=b'\n'):
    return json.dumps(d, separators=(',', ':')).encode() + ending


class NativeForegroundAdmissionTests(unittest.TestCase):
    def run_zip(self, members, *, report_identity=True, action_window=None, operator_clock=()):
        with fixture_temporary_directory(Path(__file__).absolute().parents[1], prefix='ymcc-native-foreground-', single_slot=True) as directory:
            path = Path(directory) / 'admission.zip'
            with warnings.catch_warnings(), zipfile.ZipFile(path, 'w') as z:
                warnings.simplefilter('ignore', UserWarning)
                if report_identity:
                    z.writestr(zipfile.ZipInfo('YeManCC-export-manifest.txt'),
                               f'processId=37\nexportOperation={json.dumps(OPERATION)}\n')
                for name, data in members:
                    z.writestr(zipfile.ZipInfo(name), data)
            result = audit_zip(path, {'baseEvents': [ADMISSION_EVENT, OVERLAY_ANCHOR]},
                               admission_action_window=action_window, admission_operator_clock=operator_clock)
            self.assertEqual(result['zipSha256'], hashlib.sha256(path.read_bytes()).hexdigest())
            return result, result['commonEvidence'].get('nativeForegroundAdmission')

    def test_source_discovery_replay_rejects_omitted_or_changed_rotation_projection(self):
        from copy import deepcopy
        from log_lane_audit import lane_audit_decision_summary
        from verify_log_decision_summary import verify_native_source_discovery

        field = 'nativeSourceDiscoveryIntakeV1'
        row = dict(WRITER, event='native-foreground-isolation', edge=23, producerPowerGeneration=3,
                   phase='deferred', reason='native-source-not-unique', time='2026-12-12T12:00:00',
                   verificationScope='config-and-cycle-command-only', externalInputBlocked='unverified',
                   admissionBlocker='no-native-game-source', nativeSourceDiscoveryCompleteV1=True,
                   nativeSourceEvaluationV1='same-edge-rescan')
        with fixture_temporary_directory(Path(__file__).absolute().parents[1], prefix='ymcc-source-replay-', single_slot=True) as directory:
            path = Path(directory) / 'source.zip'
            with zipfile.ZipFile(path, 'w') as archive:
                archive.writestr('YeManCC-export-manifest.txt',
                                 f'processId=37\nexportOperation={json.dumps(OPERATION)}\n')
                archive.writestr('native-lifecycle.log.1', line(row))
                archive.writestr('native-detail.log', line(row))
                archive.writestr('nested/native-lifecycle.log', line(row))
            item = audit_zip(path, {'baseEvents': []})
            report = dict(archives=[item], laneAuditDecisionSummary=lane_audit_decision_summary([item], {}))
            projection = item['commonEvidence']['nativeForegroundAdmission'][field]
            self.assertEqual(projection['sourceEvaluationV1']['rowsByBlockerAndState'],
                             {'no-native-game-source': {'same-edge-rescan': 1}})
            self.assertEqual(verify_native_source_discovery(report, [path])['countsByState'], {'verified': 1})

            missing = deepcopy(report)
            del missing['laneAuditDecisionSummary']['inputs'][0][field]
            self.assertEqual(verify_native_source_discovery(missing, [path])['countsByState'],
                             {'native-source-summary-projection-mismatch': 1, 'verified': 1})
            del missing['archives'][0]['commonEvidence']['nativeForegroundAdmission'][field]
            self.assertEqual(verify_native_source_discovery(missing, [path])['countsByState'],
                             {'native-source-projection-mismatch': 1})

            omitted_input = deepcopy(report)
            omitted_input['laneAuditDecisionSummary']['inputs'].clear()
            self.assertEqual(verify_native_source_discovery(omitted_input, [path])['countsByState'],
                             {'native-source-summary-projection-mismatch': 1, 'verified': 1})
            duplicate_input = deepcopy(report)
            entries = duplicate_input['laneAuditDecisionSummary']['inputs']
            entries.append(deepcopy(entries[0]))
            self.assertEqual(verify_native_source_discovery(duplicate_input, [path])['countsByState'],
                             {'native-source-summary-projection-mismatch': 1, 'verified': 1})

            changed = deepcopy(report)
            changed_item = changed['archives'][0]
            changed_projection = changed_item['commonEvidence']['nativeForegroundAdmission'][field]
            locator = changed_projection['firstLocationByBlockerAndState']['no-native-game-source']['reported-complete']
            locator['byteOffset'] += 1
            changed['laneAuditDecisionSummary'] = lane_audit_decision_summary([changed_item], {})
            self.assertEqual(verify_native_source_discovery(changed, [path])['countsByState'],
                             {'native-source-projection-mismatch': 1})

    def test_exact_cross_rotation_join_with_raw_locators_and_no_time_inference(self):
        old = line(overlay()) + line(anchor())
        other = line(worker(writerProcessCreation100ns='10'))
        cold = line(worker(time='01:00'), b'\r\n')
        admitted = line(worker(reason='initial-predicate-passed', coldTargetReturnPending=False, time='00:59'))
        active = other + cold + line(worker(edge=24)) + admitted
        result, e = self.run_zip([('native-lifecycle.log',active),('native-lifecycle.log.1',old)])
        self.assertEqual(e['linksByState'], {'linked-worker-decisions': 1})
        self.assertEqual(e['workerRowsWithoutOverlayEdge'], 1)
        self.assertEqual(e['reasonsOnLinkedEdges'], {'cold-target-return-pending':1,'initial-predicate-passed':1})
        x, = e['examples']; self.assertEqual(x['anchor']['line'], 2)
        self.assertEqual(x['overlay']['member'], 'native-lifecycle.log.1')
        loc = x['workers'][0]['locator']
        self.assertEqual(loc['byteOffset'],len(other))
        self.assertEqual(loc['byteLength'],len(cold))
        self.assertEqual(loc['rawLineSha256'],hashlib.sha256(cold).hexdigest())
        self.assertFalse(e['workerTerminalProven'] or e['candidateDeliveriesProven'] or e['gameInputProven'])
        self.assertEqual(result['violations'], [])

    @staticmethod
    def surface_row(phase, seconds, *, power=3, session=38, token=7, **kwargs):
        binding = dict(power=power, session=session)
        if phase != 'hide-request':
            binding.update(originalUiToken=token, originalUiInput=True, visualProbe=False)
        return dict(dict(WRITER, event='game-overlay-surface', phase=phase,
                         time=f'2026-12-08T12:20:{seconds}', powerGeneration=power,
                         presentation=dict(overlay=binding), recordedAfterDispatch=phase == 'hide-request'), **kwargs)

    def test_surface_session_cross_rotation_joins_summon_not_dismissal_edge(self):
        from native_foreground_admission_evidence import admission_local_window, local_stamp
        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24', '40'))
        start = b''.join(map(line, [anchor(time=t+'25'), self.surface_row('presented','26'), overlay(time=t+'26')]))
        hidden = line(self.surface_row('hidden','41', powerGeneration=4, carrierVisible=False, reason='original-close-action'))
        active = (line(worker(time=t+'27')) + hidden +
                  line(self.surface_row('hide-request','41', entrypoint='summon-shortcut', dismissUs=746)) +
                  line(self.surface_row('surface-return','41', originalParentRestored=False,
                                        hresult=-2147467259, prepareReturnUs=0, retargetUs=918)) +
                  line(self.surface_row('hide-request','30', power=4)) +
                  line(self.surface_row('hidden','30', writerProcessCreation100ns='10')) +
                  line(self.surface_row([], '30')))
        _, evidence = self.run_zip([('native-lifecycle.log.1',start),('native-lifecycle.log',active),
            ('native-detail.log',line(self.surface_row('hidden','29')))], action_window=bounds)
        window = admission_local_window(evidence, *bounds)
        self.assertEqual(window['state'], 'linked-retained-edge-in-window')
        surface = window['candidate']['surfaceSessionV1']
        self.assertEqual((surface['session'], surface['summonGeneration'], surface['bindingPower']), (38,7,3))
        self.assertEqual(surface['rowsByPhase'], {'presented':1, 'hidden':1, 'hide-request':1, 'surface-return':1})
        close, = surface['receiptExamplesByPhase']['hidden']
        self.assertEqual((close['windowRelation'],close['observedPowerGeneration'],close['carrierVisible']), ('at-or-after',4,False))
        self.assertEqual(close['locator']['rawLineSha256'], hashlib.sha256(hidden).hexdigest())
        returned, = surface['receiptExamplesByPhase']['surface-return']
        self.assertFalse(returned['originalParentRestored'])
        self.assertEqual((returned['reportedRetargetHresult'], returned['reportedPrepareReturnUs'],
                          returned['reportedRetargetUs']), (-2147467259, 0, 918))
        dismiss, = surface['receiptExamplesByPhase']['hide-request']
        self.assertEqual((dismiss['recordedAfterDispatch'], dismiss['reportedEntrypoint'],
                          dismiss['reportedDismissUs']), (True, 'summon-shortcut', 746))
        overview = evidence['examples'][0]['surfaceSessionV1']
        self.assertEqual(overview['rowsByPhase'], surface['rowsByPhase'])
        overview_close, = overview['receiptExamplesByPhase']['hidden']
        self.assertEqual(overview_close['windowRelation'], 'whole-retained-index')
        self.assertEqual(overview_close['locator'], close['locator'])
        self.assertEqual(window['surfaceSessionContextV1']['rowsByPhase'], {'presented':1, 'hide-request':1})
        self.assertFalse(evidence['gameInputProven'])

    def test_surface_restore_failures_require_exact_binding_and_low_writer(self):
        records = [anchor(), overlay(), worker(), self.surface_row('presented', '26'),
                   self.surface_row('display-child-restore-incomplete', '41'),
                   self.surface_row('surface-return-exception', '41'),
                   self.surface_row('surface-return-exception', '41', writerProcessCreation100ns='10'),
                   self.surface_row('display-child-restore-incomplete', '41', session=99, token=8)]
        _, evidence = self.run_zip([('native-lifecycle.log', b''.join(map(line, records))),
            ('native-detail.log', line(self.surface_row('surface-return-exception', '41')))])
        binding = evidence['examples'][0]['surfaceSessionV1']
        self.assertEqual(binding['rowsByPhase'], {'presented': 1, 'display-child-restore-incomplete': 1,
                                                  'surface-return-exception': 1})
        witness, = binding['receiptExamplesByPhase']['surface-return-exception']
        self.assertEqual(witness['locator']['rawLineSha256'], hashlib.sha256(line(records[5])).hexdigest())
        self.assertFalse(evidence['gameInputProven'])

    def test_surface_target_conflicts_are_indexed_beyond_receipt_samples(self):
        from native_foreground_admission_evidence import admission_local_window, local_stamp
        t = '2026-12-08T12:20:'
        bounds = tuple(map(local_stamp,(t+'24',t+'40')))
        def target(phase, stamp, pid, birth, **kwargs):
            x = self.surface_row(phase,stamp,**kwargs)
            x['presentation']['overlay'].update(targetPid=pid,targetBirth=birth)
            return x
        first = target('presented','26',808,1000)
        changed = target('presented','28',808,1001)
        base = [anchor(time=t+'25'),overlay(time=t+'26'),worker(time=t+'27'),first,first,
                self.surface_row('hide-request','35'),target('hidden','35',808,1000),
                target('hidden','35',808,True),target('hidden','35',809,1002,power=4),
                target('hidden','35',809,1002,writerProcessCreation100ns='10')]
        for extra,state in (([], 'one-target-reported-incomplete'),([changed],'target-identity-conflict')):
            with self.subTest(state=state):
                raw = b''.join(map(line,base + extra))
                _, evidence = self.run_zip([('native-lifecycle.log',raw),
                                             ('native-detail.log',line(target('presented','27',901,2000)))],action_window=bounds)
                window = admission_local_window(evidence,*bounds)
                target_info = window['candidate']['surfaceSessionV1']['retainedTargetIdentityV1']
                self.assertEqual(target_info['state'],state)
                self.assertEqual(target_info['rowsWithoutQualifiedIdentity'],1)
                self.assertEqual(target_info['targetIdentities'][0]['rows'],3)
                self.assertEqual([x['targetPid'] for x in target_info['targetIdentities']],[808]*(len(extra)+1))
                if extra:
                    loc = target_info['targetIdentities'][1]['firstEncounteredLocator']
                    self.assertEqual(raw[loc['byteOffset']:loc['byteOffset'] + loc['byteLength']],line(changed))
                self.assertFalse(evidence['gameInputProven'])

    def test_surface_export_overlap_uses_positive_exact_low_lane_renderer_requests(self):
        from native_foreground_admission_evidence import admission_local_window, local_stamp
        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24', '40'))
        opening = self.surface_row('presented','26')
        probe = dict(WRITER, event='game-overlay-surface', phase='renderer-requested',
                     session=38, powerGeneration=3, requestedTick=409, hresult=0)
        other_writer = dict(probe, requestedTick=410, writerProcessCreation100ns='10')
        other_power = dict(probe, requestedTick=411,powerGeneration=4)
        other_session = dict(probe, requestedTick=412,session=39)
        detail = dict(probe, requestedTick=413)
        duplicate = dict(probe, requestedTick=414)
        before = dict(probe, requestedTick=399)
        without_request = dict(probe, requestedTick=415, phase='renderer-replied', replyTick=416)
        receipt = line(probe)
        data = [opening, other_writer, other_power, other_session, probe, duplicate, duplicate, before, without_request]
        _, e = self.run_zip([('native-lifecycle.log', b''.join(map(line,data))), ('native-detail.log',line(detail))],
                            action_window=bounds)
        window = admission_local_window(e, *bounds)
        binding, = window['surfaceSessionContextV1']['examples']
        context = binding['rendererExportOverlapWitnessesV1']
        witness, = context['probeRequests']
        self.assertEqual((context['exportStartedTickMs'], witness['requestTickMinusExportStartMs']), (400,9))
        self.assertEqual(witness['witness']['rawLineSha256'],hashlib.sha256(receipt).hexdigest())
        self.assertEqual(binding['rowsByPhase'], {'presented':1})
        self.assertNotIn('candidate', window)

    def test_surface_operator_clock_counts_all_rows_and_separates_power_and_equal_labels(self):
        from check_win5_isolation_field import OPERATOR_TIMES
        from native_foreground_admission_evidence import admission_local_window, local_stamp
        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('20', '40'))
        clock = tuple(zip(OPERATOR_TIMES, (local_stamp(t + sec) for sec in ('21','24','25','30','30','42'))))
        records = [anchor(time=t+'24'), overlay(time=t+'24.001'), self.surface_row('presented','24.001')]
        records.extend(self.surface_row('hidden','29',carrierVisible=False) for _ in range(4))
        records += [self.surface_row('hidden','30',powerGeneration=4,carrierVisible=False),
                    self.surface_row('surface-return','41',powerGeneration=None, originalParentRestored=False),
                    self.surface_row('hide-request','29',session=39)]
        _, evidence = self.run_zip([('native-lifecycle.log', b''.join(map(line, records)))],
                                   action_window=bounds, operator_clock=clock)
        w = admission_local_window(evidence, *bounds)
        self.assertEqual(w['state'], 'worker-decision-not-retained')
        context = w['candidate']['surfaceSessionV1']
        self.assertEqual(len(context['receiptExamplesByPhase']['hidden']), 2)
        groups = {(row['phase'], row['operatorClockRelation'], row['observedPowerRelation']): row
                  for row in context['indexedOperatorClockV1']['groups']}
        multiple = groups['hidden', 'between-overlayPress-and-overlayClose', 'same-binding-power']
        self.assertEqual(multiple['rows'], 4)
        self.assertEqual([row['locator']['line'] for row in multiple['examples']], [4, 7])
        self.assertEqual(groups['hidden','same-local-label-as-overlayClose-and-returnPress','different-binding-power']['rows'], 1)
        returned, = groups['surface-return','between-returnPress-and-exportRequested','unreported']['examples']
        self.assertEqual(returned['windowRelation'], 'at-or-after')
        self.assertFalse(returned['originalParentRestored'])
        self.assertFalse(any(key[0]=='hide-request' for key in groups))

    def test_surface_session_legacy_summary_and_ambiguous_keys_do_not_change_worker_join(self):
        from native_foreground_admission_evidence import admission_local_window, local_stamp
        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24', '40'))
        surface = line(self.surface_row('presented','26')) + line(self.surface_row('hidden','32',carrierVisible=False))
        _, evidence = self.run_zip([('native-lifecycle.log', surface)], action_window=bounds)
        window = admission_local_window(evidence, *bounds)
        self.assertEqual(window['surfaceSessionContextV1']['bindingSessionsTouchingWindow'], 1)
        self.assertNotIn('candidate', window)
        start = line(anchor(time=t+'25')) + line(overlay(time=t+'26')) + line(worker(time=t+'27'))
        for other, expected in ((dict(session=39), 'ambiguous-surface-summon'), (dict(token=8), 'ambiguous-surface-session')):
            with self.subTest(other=other):
                # Even an outside-window conflicting receipt prohibits the optional exact join.
                _, evidence = self.run_zip([('native-lifecycle.log', start + surface +
                    line(self.surface_row('presented','42', **other)))], action_window=bounds)
                window = admission_local_window(evidence, *bounds)
                self.assertEqual(window['state'], 'linked-retained-edge-in-window')
                self.assertEqual(window['candidate']['surfaceSessionV1']['state'], expected)

    def test_scoped_window_uses_all_retained_edges_without_hiding_ambiguity(self):
        from native_foreground_admission_evidence import admission_local_window, local_stamp
        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24', '40'))
        outside = b''.join(line(overlay(edge=i, summonGeneration=i, time=t+'00'))
                           for i in range(100, 125))
        target = line(overlay(time=t+'25')) + line(anchor(time=t+'24.500')) + line(worker(time=t+'26'))
        _, overview = self.run_zip([('native-lifecycle.log', outside + target)])
        self.assertEqual(admission_local_window(overview, *bounds)['state'], 'edge-examples-incomplete')

        for extra, expected in (
            (b'', 'linked-retained-edge-in-window'),
            (line(overlay(edge=90, summonGeneration=90, time=t+'27')), 'multiple-edges-touch-window'),
            (line(overlay(edge=90, summonGeneration=90)), 'edge-time-coverage-incomplete'),
            (line(overlay(edge=23, summonGeneration=8, time=t+'02')), 'ambiguous-overlay-edge'),
            (line(overlay(edge=90, summonGeneration=90, time=t+'02')) +
             line(anchor(summonGeneration=90, time=t+'03')) + line(anchor(summonGeneration=90, time=t+'27')),
             'multiple-edges-touch-window'),
            (b''.join(line(overlay(edge=i, summonGeneration=i, time=t+'30')) for i in range(200, 226)),
             'multiple-edges-touch-window'),
        ):
            with self.subTest(expected=expected, added=len(extra)):
                members = [('native-lifecycle.log', outside + target + extra)]
                _, evidence = self.run_zip(members, action_window=bounds)
                _, same_input_overview = self.run_zip(members)
                self.assertEqual(evidence['examples'], same_input_overview['examples'])
                self.assertGreater(evidence['examplesOmitted'], 0)
                view = admission_local_window(evidence, *bounds)
                self.assertEqual(view['state'], expected)
                self.assertEqual(view['edgeSelection'], 'full-retained-index')
                if not extra:
                    self.assertEqual(view['candidate']['edge'], 23)
                    self.assertEqual(view['candidate']['overlay']['byteOffset'], len(outside))
                    self.assertEqual(view['candidate']['overlay']['rawLineSha256'],
                                     hashlib.sha256(target.splitlines(keepends=True)[0]).hexdigest())
                    self.assertEqual(admission_local_window(evidence, local_stamp(t+'25'), bounds[1])['state'],
                                     'edge-examples-incomplete')

    def test_window_cannot_select_a_nearby_good_edge_over_an_unlinked_ui_request(self):
        from native_foreground_admission_evidence import admission_local_window, local_stamp
        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24', '40'))
        good = line(anchor(time=t+'25')) + line(overlay(time=t+'25.100')) + line(worker(time=t+'26'))
        missing_edge = line(anchor(summonGeneration=8, time=t+'32'))
        for data, state in ((good + missing_edge, 'unlinked-ui-request-in-window'),
                            (missing_edge, 'unlinked-ui-request-in-window'),
                            (good + line(anchor(summonGeneration=8, time='unknown')), 'unlinked-ui-request-time-unqualified'),
                            (good + line(anchor(summonGeneration=8, time=t+'40')), 'linked-retained-edge-in-window'),
                            (good + line(anchor(summonGeneration=8, time=t+'32', writerProcessCreation100ns='1')),
                             'linked-retained-edge-in-window')):
            with self.subTest(state=state):
                _, audit = self.run_zip([('native-lifecycle.log', data), ('native-detail.log', missing_edge)],
                                        action_window=bounds)
                view = admission_local_window(audit, *bounds)
                self.assertEqual(view['state'], state)
                if state.startswith('unlinked-'):
                    self.assertNotIn('candidate', view)
                    witness, = view['unlinkedUiRequestsV1']['examples']
                    self.assertEqual(witness['summonGeneration'], 8)
                    self.assertEqual(witness['locator']['byteOffset'], 0 if data == missing_edge else len(good))

    def test_scoped_presence_keeps_low_and_detail_exact_writer_and_clock_separate(self):
        from native_foreground_admission_evidence import local_stamp
        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24', '40'))
        unrelated = dict(WRITER, event='unrelated')
        low = (line(dict(unrelated, time=t+'23.999')) + line(anchor(time=t+'25')) + line(overlay(time=t+'24')) +
               line(worker(time=t+'40')) + line(worker(time=t+'24', writerProcessCreation100ns='123')) +
               line(worker(time='bad-clock')) + b'{cut')
        detail = line(dict(unrelated, time=t+'41')) + line(dict(unrelated, time=t+'30', pid=79))
        result, _ = self.run_zip([('native-lifecycle.log', low), ('native-detail.log.1', detail),
                                  ('nested/native-detail.log', detail)], action_window=bounds)
        context = result['commonEvidence']['isolationWindowLanePresenceV1']
        self.assertFalse(context['continuousCoverageProven'])
        a,b = context['members']
        self.assertEqual((a['lane'], b['lane']), ('native-low', 'native-detail'))
        self.assertEqual(a['sha256'], hashlib.sha256(low).hexdigest())
        self.assertFalse(a['endsWithLf'])
        self.assertEqual((a['physicalLines'], a['validObjectRows']), (7, 6))
        self.assertEqual(a['exportWriterRowsByLocalWindow'], {'before': 1, 'in-window': 2,
                                                              'at-or-after': 1, 'unqualified-time': 1})
        self.assertEqual(a['exportWriterLocalLabelExtrema']['in-window'], dict(
            earliest=dict(timeLocal=t+'24', line=3), latest=dict(timeLocal=t+'25', line=2)))
        self.assertEqual(b['exportWriterRowsByLocalWindow'], {'at-or-after': 1})
        self.assertEqual(b['parsedRowsByWriterRelation']['export-writer'], 1)

    def test_scoped_legacy_ui_requests_stay_context_without_a_worker_or_lease_join(self):
        from native_foreground_admission_evidence import MAX_UI_REQUEST_EXAMPLES, admission_local_window, local_stamp
        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24.000500', '40'))
        legacy = anchor(time=t+'24.000500', pointerRequested=True, controllerRequested=True, configurationChanged=False)
        del legacy['summonGeneration']
        original = line(legacy)
        before = line(dict(legacy, time=t+'24.000499'))
        low = (before + original*(MAX_UI_REQUEST_EXAMPLES+1) + line(dict(legacy, time=t+'40')) +
               line(dict(legacy, writerProcessCreation100ns='123')) + line(dict(legacy, time='invalid')))
        detail = line(dict(legacy, configurationChanged=0))
        report, admission = self.run_zip([('native-lifecycle.log', low), ('native-detail.log.1', detail)], action_window=bounds)
        a, b = (m['overlayUiRequestContextV1'] for m in report['commonEvidence']['isolationWindowLanePresenceV1']['members'])
        self.assertEqual(a['rowsByShape'], {'legacy-anchor': MAX_UI_REQUEST_EXAMPLES+1})
        self.assertEqual(a['examplesOmitted'], 1)
        first = a['examples'][0]
        self.assertIs(first['configurationChanged'], False)
        self.assertTrue(first['controllerRequested'] and first['pointerRequested'])
        loc = first['rawLocation']
        self.assertEqual((loc['line'], loc['byteOffset'], loc['byteLength']), (2, len(before), len(original)))
        self.assertEqual(loc['rawLineSha256'], hashlib.sha256(original).hexdigest())
        self.assertEqual(b['rowsByShape'], {'legacy-anchor': 1})
        self.assertNotIn('configurationChanged', b['examples'][0])
        self.assertEqual(admission_local_window(admission, *bounds)['state'], 'no-new-admission-receipts-retained')

    def test_legacy_original_ui_request_cannot_claim_a_same_time_worker(self):
        from native_foreground_admission_evidence import admission_local_window, local_stamp
        stamp = '2026-12-08T12:21:22.122'
        bounds = tuple(map(local_stamp, ('2026-12-08T12:21:20', '2026-12-08T12:21:23')))
        request = anchor(time=stamp, controllerRequested=True, pointerRequested=True, configurationChanged=False)
        del request['summonGeneration']
        _, evidence = self.run_zip([('native-lifecycle.log', line(request) + line(worker(time=stamp)))],
                                   action_window=bounds)
        view = admission_local_window(evidence, *bounds)
        self.assertEqual(evidence['workerRowsWithoutOverlayEdge'], 1)
        self.assertEqual(view['unlinkedWorkerEvidenceV1']['examples'][0]['windowRelation'], 'in-window')
        self.assertNotIn('candidate', view)
        self.assertFalse(evidence['gameInputProven'])

    def test_overlay_route_context_is_low_lane_writer_scoped_and_bounded(self):
        from native_foreground_admission_evidence import MAX_ROUTE_TARGETS, local_stamp
        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24', '40'))
        route = dict(WRITER, event='game-overlay-decision', time=t+'25', targetPid=101,
                     targetCreated='876', fseKnown=True, fse=True)
        first = line(route)
        low = (first + line(dict(route, fse=False)) + line(dict(route, fse=1, targetCreated='0')) +
               line(dict(route, fseKnown=False, targetPid=True)) +
               b''.join(line(dict(route, targetPid=102+i)) for i in range(MAX_ROUTE_TARGETS)) +
               line(dict(route, writerProcessCreation100ns='123')) + line(dict(route, time=t+'40')))
        report, admission = self.run_zip([('native-lifecycle.log', low), ('native-detail.log', first),
                                          ('nested/native-lifecycle.log', first)], action_window=bounds)
        low_view, detail_view = report['commonEvidence']['isolationWindowLanePresenceV1']['members']
        route_view = low_view['overlayRouteDecisionContextV1']
        self.assertNotIn('overlayRouteDecisionContextV1', detail_view)
        self.assertEqual(route_view['rowsByFse'], {'reported-true': MAX_ROUTE_TARGETS+1,
                                                  'reported-false': 1, 'unqualified': 2})
        self.assertEqual(route_view['rowsWithoutQualifiedTarget'], 2)
        self.assertEqual(route_view['rowsBeyondTargetIndex'], 1)
        self.assertEqual(len(route_view['targets']), MAX_ROUTE_TARGETS)
        target = route_view['targets'][0]
        self.assertEqual(target['rowsByFse'], {'reported-true': 1, 'reported-false': 1})
        witness = target['example']['rawLocation']
        self.assertEqual((witness['line'], witness['byteOffset'], witness['byteLength']), (1, 0, len(first)))
        self.assertEqual(witness['rawLineSha256'], hashlib.sha256(first).hexdigest())
        self.assertIsNone(admission)

    def test_main_window_selection_is_low_lane_context_not_an_overlay_anchor(self):
        from native_foreground_admission_evidence import MAX_UI_REQUEST_EXAMPLES, local_stamp
        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24', '40'))
        row = dict(WRITER, event='summon-isolation-selected', time=t+'25',
                   entrypoint='foreground-main-window', mode='light-no-game')
        raw = line(row)
        prefix = (line(dict(row, writerProcessCreation100ns='123')) + line(dict(row, time=t+'40')) +
                  line(dict(row, entrypoint=None)) + line(dict(row, mode='original')))
        report, admission = self.run_zip([('native-lifecycle.log', prefix + raw * (MAX_UI_REQUEST_EXAMPLES + 2)),
                                          ('native-detail.log', raw), ('nested/native-lifecycle.log', raw)],
                                         action_window=bounds)
        low, detail = report['commonEvidence']['isolationWindowLanePresenceV1']['members']
        self.assertNotIn('mainWindowSelectionContextV1', detail)
        self.assertIsNone(admission)
        view = low['mainWindowSelectionContextV1']
        self.assertEqual((view['rows'], len(view['examples']), view['examplesOmitted']),
                         (MAX_UI_REQUEST_EXAMPLES + 2, MAX_UI_REQUEST_EXAMPLES, 2))
        witness = view['examples'][0]['rawLocation']
        self.assertEqual((witness['line'], witness['byteOffset'], witness['byteLength'], witness['rawLineSha256']),
                         (5, len(prefix), len(raw), hashlib.sha256(raw).hexdigest()))

    def test_detail_presence_witnesses_keep_exact_writer_and_original_rotation_bytes(self):
        from check_win5_isolation_field import retained_detail_overlap
        from native_foreground_admission_evidence import local_stamp

        t = '2026-12-08T12:20:'
        names = ('baselinePress', 'overlayOpen', 'overlayPress', 'overlayClose', 'returnPress', 'exportRequested')
        clock = tuple((key, local_stamp(t + sec)) for key, sec in zip(names, ('24', '25', '28', '30', '35', '40')))
        row = dict(WRITER, event='fixture-sample')
        during = line(dict(row, time=t+'26'), b'\r\n')
        after = line(dict(row, time=t+'33'))
        undated = line(row)
        prefix = line(dict(row, time=t+'23')) + line(dict(row, time=t+'26', writerProcessCreation100ns='123'))
        raw = prefix + during * 3 + after + undated + line(dict(row, time=t+'40'))
        result, _ = self.run_zip([('native-lifecycle.log', raw), ('native-detail.log.1', raw)],
                                 action_window=(clock[0][1], clock[-1][1]), operator_clock=clock)
        low, detail = result['commonEvidence']['isolationWindowLanePresenceV1']['members']
        self.assertNotIn('detailPresenceWitnessesV1', low)
        candidates = ['overlay-input-leak', 'post-close-input-return']
        view, = retained_detail_overlap(dict(exportWriterKnown=True, members=[detail]), candidates)
        self.assertEqual((view['inWindowRows'], view['undatedRows']), (4, 1))
        samples = view['detailPresenceWitnessesV1']
        self.assertEqual([sample['possibleOverlapWindows'] for sample in samples],
                         [[candidates[0]], [candidates[1]], candidates])
        self.assertNotIn('timeLocal', samples[-1])
        for sample, expected, number, offset in zip(samples, (during, after, undated), (3, 6, 7),
                (len(prefix), len(prefix + during * 3), len(prefix + during * 3 + after))):
            ref = sample['rawLocation']
            self.assertEqual(ref['archiveSha256'], result['zipSha256'])
            self.assertEqual((ref['member'], ref['archiveEntryOccurrence']), ('native-detail.log.1', 0))
            self.assertEqual((ref['line'], ref['byteOffset'], ref['byteLength']), (number, offset, len(expected)))
            self.assertEqual(ref['rawLineSha256'], hashlib.sha256(expected).hexdigest())

    def test_duplicate_main_window_only_members_require_archive_review_before_recapture(self):
        from check_win5_isolation_field import next_isolation_evidence
        from native_foreground_admission_evidence import admission_local_window, local_stamp

        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24', '40'))
        raw = line(dict(WRITER, event='summon-isolation-selected', time=t+'25',
                        entrypoint='foreground-main-window', mode='light-no-game'))
        for second in ('native-lifecycle.log.1', 'native-lifecycle.log'):
            with self.subTest(second=second):
                result, evidence = self.run_zip([('native-lifecycle.log', raw), (second, raw)], action_window=bounds)
                common = result['commonEvidence']
                window = admission_local_window(evidence, *bounds)
                report = dict(fieldIdentity=dict(runningNativeBuildV1=dict(state='matching-same-writer-executing-marker')),
                              archiveReadCoverageComplete=result['memberReadCoverageComplete'], admissionWindowV1=window,
                              isolationWindowLanePresenceV1=common['isolationWindowLanePresenceV1'])
                decision = next_isolation_evidence(report)
                if second == 'native-lifecycle.log':
                    self.assertEqual(window['state'], 'ambiguous-native-low-members')
                    self.assertEqual(decision['state'], 'resolve-low-frequency-admission-index-before-recapture')
                    self.assertNotIn('mainWindowSelectionReviewV1', decision)
                else:
                    self.assertEqual(decision['state'], 'verify-game-overlay-entry-before-recapture')
                self.assertEqual(decision['highFrequency'], 'keep-off')
                self.assertFalse(decision['physicalOutcomeProven'])

    def test_bad_writer_epoch_and_wrong_lane_do_not_complete_join(self):
        active = line(anchor()) + line(overlay()) + line(worker(isolationPower=4)) + line(worker(pid=38))
        result,e = self.run_zip([('native-lifecycle.log',active),('native-detail.log.1',line(worker()))])
        self.assertEqual(e['linksByState'],{'worker-decision-not-retained':1})
        self.assertEqual(e['workerRowsWithoutOverlayEdge'],1)
        self.assertTrue(any(v.get('kind')=='native-foreground-admission-in-native-detail' for v in result['violations']))

    def test_unlinked_worker_keeps_raw_diagnostic_evidence_without_action_join(self):
        from native_foreground_admission_evidence import admission_local_window, local_stamp
        t = '2026-12-08T12:20:'
        raw = line(worker(edge=24, time=t+'25.105'), b'\r\n')
        detail = line(worker(edge=25, time=t+'25.999'))
        second = line(worker(edge=26, time=t+'45.000'))
        foreign = line(worker(edge=27, writerProcessCreation100ns='10', time=t+'25.111'))
        result, e = self.run_zip([('native-lifecycle.log', foreign+raw+second), ('native-detail.log',detail)])
        self.assertEqual(e['workerRowsWithoutOverlayEdge'], 2)
        view=admission_local_window(e, local_stamp(t+'24'), local_stamp(t+'40'))
        self.assertEqual(view['state'], 'no-edge-in-window')
        self.assertNotIn('candidate',view)
        first, last = view['unlinkedWorkerEvidenceV1']['examples']
        self.assertEqual((first['edge'],first['windowRelation'],last['edge'],last['windowRelation']),
                         (24,'in-window',26,'at-or-after'))
        self.assertEqual(first['locator']['archiveSha256'],result['zipSha256'])
        self.assertEqual(first['locator']['byteOffset'],len(foreign))
        self.assertEqual(first['locator']['rawLineSha256'],hashlib.sha256(raw).hexdigest())
        capped = b''.join(line(worker(edge=i)) for i in range(30, 43))
        _, e = self.run_zip([('native-lifecycle.log.1', capped)])
        self.assertEqual(e['workerRowsWithoutOverlayEdge'], 13)
        self.assertEqual(len(e['unlinkedWorkerEvidenceV1']['examples']),12)
        self.assertEqual(e['unlinkedWorkerEvidenceV1']['examplesOmitted'],1)

    def test_indexed_unlinked_worker_window_retains_reason_after_overview_cap(self):
        from native_foreground_admission_evidence import admission_local_window, local_stamp
        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24', '40'))
        older = b''.join(line(worker(edge=i,time=t+'23.999')) for i in range(30,48))
        focus = line(worker(edge=50,time=t+'24',reason='initial-predicate-passed',coldTargetReturnPending=False), b'\r\n')
        outside = line(worker(edge=51,time=t+'40'))
        unknown = line(worker(edge=52,time='unknown'))
        other = line(worker(edge=53,time=t+'25',writerProcessCreation100ns='1'))
        mirror = line(worker(edge=55,time=t+'25'))
        data = older + focus + outside + unknown + other
        _, evidence = self.run_zip([('native-lifecycle.log',data),('native-detail.log',mirror)],action_window=bounds)
        window = admission_local_window(evidence, *bounds)
        self.assertEqual(window['state'], 'no-edge-in-window')
        self.assertNotIn('candidate', window)
        self.assertTrue(all(x['windowRelation']=='before' for x in window['unlinkedWorkerEvidenceV1']['examples']))
        index = window['indexedUnlinkedWorkerWindowV1']
        self.assertEqual(index['rowsByRelation'],{'before':18,'in-window':1,'at-or-after':1,'unqualified-time':1})
        before, = [x for x in index['groups'] if x['windowRelation']=='before']
        self.assertEqual([x['edge'] for x in before['examples']],[30,47])
        inside, = [x for x in index['groups'] if x['windowRelation']=='in-window']
        self.assertEqual(inside['reason'], 'initial-predicate-passed')
        self.assertEqual(inside['examples'][0]['locator']['rawLineSha256'],hashlib.sha256(focus).hexdigest())
        self.assertNotIn('indexedUnlinkedWorkerWindowV1', admission_local_window(evidence,bounds[0],local_stamp(t+'41')))

    def test_distinct_ambiguities_never_select_worker_rows(self):
        for extras, state in (([overlay()], 'ambiguous-overlay-edge'),
                              ([anchor()], 'ambiguous-summon-anchor'),
                              ([worker(suspendSerial=2)], 'ambiguous-worker-suspend-serial'),
                              ([overlay(edge=24)], 'ambiguous-edges-for-summon')):
            with self.subTest(state=state):
                data = b''.join(map(line,[anchor(),overlay(),worker(),*extras]))
                _,e = self.run_zip([('native-lifecycle.log',data)])
                self.assertIn(state,e['linksByState'])
                self.assertTrue(all(not v['workers'] for v in e['examples']))

    def test_repeated_member_and_missing_manifest_are_closed(self):
        data = b''.join(map(line,[anchor(),overlay(),worker()]))
        for members, flag, state in (([('native-lifecycle.log',data),('native-lifecycle.log',b'{}\n')],True,
                                      'ambiguous-native-low-members'),
                                     ([('native-lifecycle.log',data)],False,'export-writer-unresolved')):
            _,e = self.run_zip(members,report_identity=flag)
            self.assertEqual(e['state'],state)
            self.assertEqual(e['examples'],[])

    def test_lease_link_uses_producer_power_not_later_envelope_and_not_game_proof(self):
        terminal = dict(WRITER, event='native-foreground-isolation', phase='restored', edge=23,
                        producerPowerGeneration=3, powerGeneration=4, refreshAttemptEdge=42, externalInputBlocked='unverified',
                        verificationScope='config-and-cycle-command-only',
                        nativeRefreshWriter={'attemptId': 'refresh-42-a'})
        wrong = dict(terminal, phase='restore-failed', producerPowerGeneration=4, powerGeneration=3)
        old = dict(terminal, phase='hide-wait'); del old['producerPowerGeneration']
        special = dict(terminal, phase='before-hide', helperOperation='selected-xusb-post-hide-port-cycle')
        obsolete = dict(terminal, phase='restored-config', writerProcessCreation100ns='10')
        compact = dict(terminal, phase='config-returned', refreshAttemptEdge=True, foregroundStaticScopesV1=1, foregroundProofLimitsV1=1)
        compact['nativeRefreshWriter'] = {'attemptId': '..'}
        del compact['verificationScope'], compact['externalInputBlocked']
        conflict = dict(compact, phase='refresh-completed', externalInputBlocked='unverified')
        active = b''.join(map(line,[anchor(), overlay(), worker(), terminal, wrong, old, special, obsolete, compact, conflict]))
        _,e = self.run_zip([('native-lifecycle.log',active),('native-detail.log',line(terminal))])
        x, = e['examples']
        self.assertEqual(e['leasePhasesOnLinkedEdges'],{'restored':1,'config-returned':1})
        self.assertEqual([(r['phase'], r['locator']['line']) for r in x['leaseObservations']], [('restored',4),('config-returned',9)])
        self.assertEqual(x['edge'], 23)
        self.assertEqual(x['leaseObservations'][0]['refreshAttemptEdge'], 42)
        self.assertEqual(x['leaseObservations'][0]['refreshAttemptId'], 'refresh-42-a')
        self.assertNotIn('refreshAttemptEdge', x['leaseObservations'][1])
        self.assertNotIn('refreshAttemptId', x['leaseObservations'][1])
        self.assertFalse(e['workerTerminalProven'] or e['gameInputProven'])

    def test_unlinked_lease_diagnostics_preserve_raw_rows_without_promoting_an_action(self):
        from native_foreground_admission_evidence import admission_local_window, local_stamp
        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24', '40'))
        receipt = dict(WRITER, event='native-foreground-isolation', edge=23, producerPowerGeneration=4,
                       powerGeneration=3, foregroundStaticScopesV1=1, foregroundProofLimitsV1=1)
        terminal = line(dict(receipt, phase='restored', time=t+'40'), b'\r\n')
        pending = line(dict(receipt, phase='deferred', time=t+'26', reason='game-interface-inventory-incomplete'))
        negative = line(dict(receipt, phase='restore-refresh-unverified', time=t+'27'))
        wrong = line(dict(receipt, phase='restored', writerProcessCreation100ns='1', time=t+'25'))
        unrelated = line(dict(receipt, phase='restored', producerPowerGeneration=3, time=t+'32'))
        for prefix, state in ((b'', 'unlinked-lease-receipts-retained'),
                              (line(anchor(time=t+'25'))+line(overlay(time=t+'25'))+line(worker(time=t+'26'))+unrelated,
                               'linked-retained-edge-in-window')):
            _, report = self.run_zip([('native-lifecycle.log', prefix+wrong+terminal+pending+negative),
                                      ('native-detail.log', pending)], action_window=bounds)
            view = admission_local_window(report, *bounds)
            self.assertEqual(view['state'], state)
            self.assertEqual('candidate' in view, bool(prefix))
            rows = {g['kind']: g for g in view['unlinkedLeaseReceiptsV1']['groups']}
            self.assertEqual({k:(g['windowRelation'], g['rows']) for k,g in rows.items()}, {
                'lease-observation':('at-or-after',1), 'lease-stage':('in-window',1), 'return-diagnostic':('in-window',1)})
            where = rows['lease-observation']['examples'][0]['locator']
            self.assertEqual((where['byteOffset'], where['rawLineSha256']),
                             (len(prefix)+len(wrong), hashlib.sha256(terminal).hexdigest()))
            self.assertEqual(rows['lease-observation']['examples'][0]['producerPowerGeneration'],4)

    def test_unlinked_return_failure_types_cannot_hide_behind_repeated_rows(self):
        from native_foreground_admission_evidence import admission_local_window, local_stamp
        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24', '40'))
        base = dict(WRITER, event='native-foreground-isolation', edge=23, producerPowerGeneration=4,
                    powerGeneration=5, foregroundStaticScopesV1=1, foregroundProofLimitsV1=1, time=t+'26')
        repeat = line(dict(base, phase='restore-refresh-unverified'))
        budget = line(dict(base, phase='configuration-return-retry-exhausted'))
        _, audit = self.run_zip([('native-lifecycle.log', repeat * 30 + budget)], action_window=bounds)
        result = admission_local_window(audit, *bounds)
        group, = result['unlinkedLeaseReceiptsV1']['groups']
        self.assertEqual(group['rowsByPhase'], {'restore-refresh-unverified':30, 'configuration-return-retry-exhausted':1})
        self.assertEqual([x['locator']['line'] for x in group['examples']], [1, 30, 31])
        self.assertEqual(group['examplesOmitted'], 28)
        self.assertNotIn('candidate', result)

    def test_missing_worker_preserves_unique_anchored_lease_only(self):
        from native_foreground_admission_evidence import admission_local_window, local_stamp
        t = '2026-12-08T12:20:'
        base = [anchor(time=t+'25.000'), overlay(time=t+'25.001')]
        receipt = dict(WRITER,event='native-foreground-isolation', edge=23, producerPowerGeneration=3,
                       powerGeneration=4, foregroundStaticScopesV1=1, foregroundProofLimitsV1=1)
        restored = dict(receipt, phase='restored', time=t+'41.000')
        deferred = dict(receipt, phase='deferred', time=t+'26.001', reason='game-interface-inventory-incomplete')
        wrong = dict(restored, phase='restore-failed', producerPowerGeneration=4, powerGeneration=3)
        other = dict(restored, phase='config-returned', writerProcessCreation100ns='10')
        payload = lambda rows: b''.join(map(line, rows))
        bounds = tuple(map(local_stamp, (t+'24.000',t+'40.000')))
        _, evidence = self.run_zip([('native-lifecycle.log',payload([*base,restored,deferred,wrong,other])),
                                    ('native-detail.log',line(deferred))])
        selected = admission_local_window(evidence, *bounds)
        self.assertEqual(selected['state'], 'worker-decision-not-retained')
        x = selected['candidate']
        self.assertEqual(x['leaseLinkStateV1'], 'anchored-edge-without-retained-worker')
        self.assertEqual(x['workers'], [])
        self.assertEqual([(w['phase'],w['windowRelation']) for w in x['leaseObservations']],
                         [('restored','at-or-after')])
        self.assertEqual([(w['phase'],w['windowRelation']) for w in x['leaseStageObservations']],
                         [('deferred','in-window')])
        self.assertEqual(evidence['leasePhasesOnLinkedEdges'], {})
        self.assertEqual(evidence['leasePhasesOnAnchoredEdgesWithoutWorkerV1'], {'restored':1})
        self.assertEqual(evidence['leaseStagesOnAnchoredEdgesWithoutWorkerV1'], {'deferred':1})
        self.assertFalse(evidence['gameInputProven'] or evidence['workerTerminalProven'])
        # A unique exact edge key is not enough if it cannot be uniquely tied to the action.
        for bad in (base[1:], [*base,base[0]], [*base,base[1]], [*base,overlay(edge=24,time=t+'27.000')],
                    [*base,worker(suspendSerial=1),worker(suspendSerial=2)]):
            _, mutant = self.run_zip([('native-lifecycle.log',payload([*bad,restored,deferred]))])
            self.assertEqual(mutant['leasePhasesOnAnchoredEdgesWithoutWorkerV1'], {})
            self.assertTrue(all(not item['leaseObservations'] and not item['leaseStageObservations']
                                for item in mutant['examples']))

    def test_existing_deferrals_do_not_replace_or_crowd_out_lease_receipts(self):
        from native_foreground_admission_evidence import MAX_WORKER_EXAMPLES
        common = dict(WRITER, event='native-foreground-isolation', edge=23, producerPowerGeneration=3,
                      powerGeneration=4, foregroundStaticScopesV1=1, foregroundProofLimitsV1=1)
        first = dict(common, phase='deferred', reason='game-interface-inventory-incomplete')
        rows = [anchor(), overlay(), worker(), dict(first, reason='native-visibility-contract-not-admitted',
                admissionBlocker='hidhide-active-state-unverified')]+[first]*(MAX_WORKER_EXAMPLES-1)
        rows += [dict(common, phase='before-return', reason='native-input-before-visibility-return'),
                 dict(common, phase='restored'), dict(common, phase='restore-wait', producerPowerGeneration=4),
                 dict(common, phase='restore-wait', writerProcessCreation100ns='10'),
                 dict(common, phase='restore-wait', helperOperation='selected-xusb-cold-return-port-cycle')]
        _, e = self.run_zip([('native-lifecycle.log', b''.join(map(line, rows))),
                             ('native-detail.log', line(dict(common, phase='restore-wait')))])
        x, = e['examples']
        self.assertEqual(e['leaseStagesOnLinkedEdges'], {'deferred':MAX_WORKER_EXAMPLES, 'before-return':1})
        self.assertEqual(e['leasePhasesOnLinkedEdges'], {'restored':1})
        self.assertEqual(x['leaseStageExamplesOmitted'],1)
        self.assertEqual(x['leaseExamplesOmitted'],0)
        self.assertEqual(x['leaseStageObservations'][0]['admissionBlocker'],'hidhide-active-state-unverified')
        self.assertEqual(x['leaseStageObservations'][1]['reason'],'game-interface-inventory-incomplete')
        self.assertEqual(x['leaseStageObservations'][0]['role'],'prepare-deferred')
        self.assertEqual(x['leaseObservations'][0]['phase'],'restored')
        self.assertFalse(e['workerTerminalProven'] or e['gameInputProven'])

    def test_game_source_refresh_wait_uses_low_lane_and_original_lease_key(self):
        attempt_id = '37-134411627182416114-100-58'
        wait = dict(WRITER, event='native-foreground-isolation', edge=23, producerPowerGeneration=3,
                    powerGeneration=4, phase='game-source-refresh-wait', reason='current-same-root-game-interface',
                    foregroundStaticScopesV1=1, foregroundProofLimitsV1=1,
                    refreshAttemptEdge=24, nativeRefreshWriter={'attemptId': attempt_id})
        terminal = dict(wait, phase='refresh-completed', reason='same-helper-terminal-receipt')
        prefix = b''.join(map(line, [anchor(), overlay(), worker()]))
        raw_wait = line(wait, b'\r\n')
        controls = [dict(wait, producerPowerGeneration=4), dict(wait, edge=24), dict(wait, pid=38),
                    dict(wait, writerProcessCreation100ns='10'), dict(wait, reason='other-reason')]
        _, evidence = self.run_zip([
            ('native-lifecycle.log', prefix + raw_wait + b''.join(map(line, [terminal, *controls]))),
            ('native-detail.log', raw_wait),
        ])
        candidate, = evidence['examples']
        stage, = candidate['leaseStageObservations']
        completed, = candidate['leaseObservations']
        self.assertEqual(evidence['leaseStagesOnLinkedEdges'], {'game-source-refresh-wait': 1})
        self.assertEqual(stage['role'], 'game-source-refresh-pending')
        self.assertIsNone(stage['admissionBlocker'])
        for witness in (stage, completed):
            self.assertEqual(witness['refreshAttemptEdge'], 24)
            self.assertEqual(witness['refreshAttemptId'], attempt_id)
        where = stage['locator']
        self.assertEqual((where['member'], where['line'], where['byteOffset'], where['byteLength'],
                          where['rawLineSha256']),
                         ('native-lifecycle.log', 4, len(prefix), len(raw_wait), hashlib.sha256(raw_wait).hexdigest()))
        self.assertFalse(evidence['workerTerminalProven'] or evidence['gameInputProven'])

    def test_refresh_wait_pair_rejects_ambiguous_attempt_or_member_order(self):
        from native_foreground_admission_evidence import admission_local_window, local_stamp
        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + second) for second in ('24', '40'))
        wait = dict(WRITER, event='native-foreground-isolation', edge=23, producerPowerGeneration=3,
                    powerGeneration=4, phase='game-source-refresh-wait', reason='current-same-root-game-interface',
                    foregroundStaticScopesV1=1, foregroundProofLimitsV1=1, time=t+'27',
                    helperOperation='game-interface-refresh', refreshAttemptEdge=24,
                    nativeRefreshWriter={'attemptId': 'attempt-123'})
        terminal = dict(wait, phase='refresh-completed', reason='same-helper-terminal-receipt', time=t+'28')
        prefix = b''.join(map(line, [anchor(time=t+'25'), overlay(time=t+'26'), worker(time=t+'26')]))
        for state, active, rotation in (
                ('refresh-completed', [wait, terminal], []),
                ('refresh-failed', [wait, dict(terminal, phase='refresh-failed')], []),
                ('terminal-not-retained-for-pair', [wait, dict(terminal, nativeRefreshWriter={'attemptId': 'other'}),
                                                    dict(terminal, producerPowerGeneration=4)], []),
                ('ambiguous-retained-receipts', [wait, terminal, terminal], []),
                ('different-retained-members', [terminal], [wait]),
                ('terminal-not-after-wait-in-member', [terminal, wait], [])):
            with self.subTest(state=state):
                members = [('native-lifecycle.log', prefix + b''.join(map(line, active)))]
                if rotation:
                    members.append(('native-lifecycle.log.1', b''.join(map(line, rotation))))
                _, audit = self.run_zip(members, action_window=bounds)
                field = admission_local_window(audit, *bounds)
                result = field['candidate']['gameSourceRefreshAttemptsV1']
                self.assertEqual(result['countsByState'], {state: 1})
                example, = result['examples']
                self.assertEqual(example['refreshAttemptId'], 'attempt-123')
                self.assertEqual(example['refreshAttemptEdge'], 24)
                self.assertFalse(audit['workerTerminalProven'] or audit['gameInputProven'])

    def test_inventory_blocker_is_only_reported_for_an_exact_deferred_stage(self):
        common = dict(WRITER, event='native-foreground-isolation', edge=23, producerPowerGeneration=3,
                      powerGeneration=4, foregroundStaticScopesV1=1, foregroundProofLimitsV1=1)
        deferred = dict(common, phase='deferred', reason='game-interface-inventory-incomplete')
        blocker = 'hid-instance-changed-during-probe'
        rows = [anchor(), overlay(), worker(), dict(deferred, admissionBlocker=blocker), deferred,
                dict(deferred, admissionBlocker='unknown-inventory-stage'),
                dict(deferred, reason='native-source-not-unique', admissionBlocker=blocker),
                dict(deferred, phase='source-recheck-queued', admissionBlocker=blocker)]
        _, e = self.run_zip([('native-lifecycle.log', b''.join(map(line, rows)))])
        x, = e['examples']
        self.assertEqual([w['admissionBlocker'] for w in x['leaseStageObservations']],
                         [blocker, None, None, None, None])
        self.assertEqual(x['leaseObservations'], [])
        self.assertFalse(e['workerTerminalProven'] or e['gameInputProven'])

    def test_native_source_blockers_require_matching_deferred_reason(self):
        common = dict(WRITER, event='native-foreground-isolation', edge=23, producerPowerGeneration=3,
                      powerGeneration=4, foregroundStaticScopesV1=1, foregroundProofLimitsV1=1)
        empty = 'no-native-game-source'
        root = 'native-root-not-unique-or-unrecognized'
        mixed = 'mixed-msi-native-and-dinput-sources'
        coarse = 'native-source-not-unique'
        rows = [anchor(), overlay(), worker()]
        for phase, reason, blocker in (
                ('deferred', coarse, empty), ('deferred', coarse, empty), ('deferred', coarse, root),
                ('deferred', mixed, mixed), ('deferred', coarse, mixed), ('deferred', coarse, None),
                ('deferred', mixed, empty), ('source-recheck-queued', coarse, root),
                ('deferred', coarse, 'unknown-source'), ('deferred', coarse, [])):
            rows.append(dict(common, phase=phase, reason=reason, admissionBlocker=blocker))
        _, result = self.run_zip([('native-lifecycle.log', b''.join(map(line, rows)))])
        example, = result['examples']
        self.assertEqual([w['admissionBlocker'] for w in example['leaseStageObservations']],
                         [empty, empty, root, mixed, None, None, None, None, None, None])
        self.assertEqual(example['leaseObservations'], [])
        self.assertFalse(result['workerTerminalProven'] or result['gameInputProven'])
        _, unlinked = self.run_zip([('native-lifecycle.log', b''.join(map(line, rows[3:])))])
        group, = unlinked['unlinkedLeaseReceiptsV1']['groups']
        self.assertEqual({key: value['rows'] for key, value in group['nativeSourceBlockersV1'].items()},
                         {empty: 2, root: 1, mixed: 1})
        self.assertEqual(group['nativeSourceBlockersV1'][empty]['firstEncountered']['locator']['line'], 1)
        self.assertEqual(unlinked['examples'], [])

    def test_native_reader_registration_readback_is_a_stage_not_return_or_input_proof(self):
        from native_foreground_admission_evidence import admission_local_window, local_stamp
        t = '2026-12-08T12:20:'
        readback = dict(WRITER, event='native-foreground-isolation', edge=23, producerPowerGeneration=3,
                        powerGeneration=4, foregroundStaticScopesV1=1, foregroundProofLimitsV1=1,
                        phase='reader-registration-verified', reason='current-native-reader-restored',
                        family='gpd', time=t+'27.000')
        variants = [dict(readback, **other) for other in (
            {'family':'msi'}, {'reason':'unsupported-claim'}, {'event':'msi-native-foreground-isolation'},
            {'edge':24}, {'producerPowerGeneration':4}, {'writerProcessCreation100ns':'10'},
            {'desktopMouse':True}, {'helperOperation':'selected-xusb-cold-return-port-cycle'})]
        prefix = b''.join(map(line, (anchor(time=t+'25.000'), overlay(time=t+'25.001'),
                                      worker(time=t+'26.000'), *variants)))
        raw = line(readback)
        bounds = tuple(map(local_stamp,(t+'24.000',t+'40.000')))
        worker_clock = tuple(zip(('overlayOpen','overlayPress','overlayClose'), map(local_stamp,(t+'25.000',t+'30.000',t+'35.000'))))
        _, report = self.run_zip([('native-lifecycle.log',prefix+raw), ('native-detail.log',raw)],
                                 action_window=bounds, operator_clock=worker_clock)
        candidate = admission_local_window(report,*bounds)['candidate']
        self.assertEqual(report['leaseStagesOnLinkedEdges'],{'reader-registration-verified':1})
        self.assertEqual(candidate['leaseObservations'],[])
        stage, = candidate['leaseStageObservations']
        self.assertEqual(stage['role'],'native-reader-registration-readback')
        self.assertEqual(stage['reason'],'current-native-reader-restored')
        self.assertEqual(stage['locator']['byteOffset'],len(prefix))
        self.assertEqual(stage['locator']['rawLineSha256'],hashlib.sha256(raw).hexdigest())
        clock, = candidate['operatorClockLeaseGroupsV1']
        self.assertEqual((clock['kind'],clock['operatorClockRelation']),('lease-stage','between-overlayOpen-and-overlayPress'))
        self.assertFalse(report['gameInputProven'] or report['workerTerminalProven'])

    def test_existing_negative_return_receipts_retained_separately_and_exact_keyed(self):
        from native_foreground_admission_evidence import MAX_WORKER_EXAMPLES, admission_local_window, local_stamp
        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24', '40'))
        receipt = dict(WRITER, event='native-foreground-isolation', edge=23, producerPowerGeneration=3,
                       powerGeneration=4, foregroundStaticScopesV1=1, foregroundProofLimitsV1=1)
        waited = dict(receipt, phase='restore-wait', time=t+'26')
        refresh = dict(receipt, phase='restore-refresh-unverified', time=t+'33', reason='public-power-refresh-not-admitted')
        budget = dict(receipt, phase='configuration-return-retry-exhausted', time=t+'41', reason='configuration-still-unverified')
        base = [anchor(time=t+'25'), overlay(time=t+'25.001'), worker(time=t+'26')]
        good = [refresh, dict(refresh, time=t+'34'), dict(refresh, time=t+'39'), budget]
        foreign = [dict(budget, edge=24), dict(budget, producerPowerGeneration=4),
                   dict(budget, desktopMouse=True), dict(budget, writerProcessCreation100ns='10'),
                   dict(budget, helperOperation='selected-xusb-post-hide-port-cycle')]
        full = base + [waited] * (MAX_WORKER_EXAMPLES + 2) + good + foreign
        _, evidence = self.run_zip([('native-lifecycle.log', b''.join(map(line,full))),
                                    ('native-detail.log',line(budget))], action_window=bounds)
        scoped = admission_local_window(evidence, *bounds)
        self.assertEqual(scoped['state'], 'linked-retained-edge-in-window')
        candidate = scoped['candidate']
        self.assertEqual(candidate['leaseStageExamplesOmitted'], 2)
        self.assertEqual(candidate['returnDiagnosticRowsV1'], 4)
        self.assertEqual(candidate['returnDiagnosticExamplesOmittedV1'], 1)
        witnesses = candidate['returnDiagnosticObservationsV1']
        self.assertEqual([w['role'] for w in witnesses], ['return-refresh-not-verified'] * 2 +
                         ['configuration-return-budget-exhausted'])
        self.assertEqual([w['windowRelation'] for w in witnesses], ['in-window'] * 2 + ['at-or-after'])
        self.assertEqual([w['locator']['rawLineSha256'] for w in witnesses],
                         [hashlib.sha256(line(r)).hexdigest() for r in (good[0],good[2],good[3])])
        _, ambiguous = self.run_zip([('native-lifecycle.log', b''.join(map(line, [*full, base[0]])))])
        self.assertEqual(ambiguous['examples'][0]['returnDiagnosticObservationsV1'], [])
        self.assertFalse(evidence['workerTerminalProven'] or evidence['gameInputProven'])

    def test_scoped_linked_lease_phase_witnesses_survive_caps_and_preserve_window(self):
        from native_foreground_admission_evidence import MAX_WORKER_EXAMPLES, admission_local_window, local_stamp
        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24', '40'))
        receipt = dict(WRITER, event='native-foreground-isolation', edge=23, producerPowerGeneration=3,
                       powerGeneration=4, foregroundStaticScopesV1=1, foregroundProofLimitsV1=1)
        prep = [dict(receipt, phase='before-hide', time=t+'27')] * (MAX_WORKER_EXAMPLES + 3)
        returned = [dict(receipt, phase='restored', time=t+sec, refreshAttemptEdge=attempt)
                    for sec, attempt in zip(('40', '30', '41', '29', '42'), (24, 25, 26, False, 24))]
        returned[0]['nativeRefreshWriter'] = {'attemptId': 'refresh-24-a'}
        returned[4]['nativeRefreshWriter'] = {'attemptId': 'refresh-24-b'}
        returned[3]['nativeRefreshWriter'] = {'attemptId': 'a' * 101}
        waited = [dict(receipt, phase='restore-wait', time=t+'28')] * (MAX_WORKER_EXAMPLES + 3)
        before_return = dict(receipt, phase='before-return', time=t+'39')
        failed = dict(receipt, phase='restore-refresh-unverified', time='invalid')
        rows = [anchor(time=t+'25'), overlay(time=t+'25.001'), worker(time=t+'26'),
                *prep, *returned, *waited, before_return, failed,
                dict(returned[0], producerPowerGeneration=4), dict(returned[0], writerProcessCreation100ns='10')]
        _, evidence = self.run_zip([('native-lifecycle.log', b''.join(map(line, rows))),
                                    ('native-detail.log', line(returned[0]))], action_window=bounds)
        scoped = admission_local_window(evidence, *bounds)
        self.assertEqual(scoped['state'], 'linked-retained-edge-in-window')
        candidate = scoped['candidate']
        self.assertEqual({x['phase'] for x in candidate['leaseObservations']}, {'before-hide'})
        self.assertEqual({x['phase'] for x in candidate['leaseStageObservations']}, {'restore-wait'})
        groups = {(g['phase'], g['windowRelation']): g for g in candidate['leasePhaseWindowEvidenceV1']['groups']}
        self.assertEqual({k: v['rows'] for k, v in groups.items()}, {
            ('before-hide', 'in-window'): len(prep), ('restore-wait', 'in-window'): len(waited),
            ('restored', 'in-window'): 2, ('restored', 'at-or-after'): 3,
            ('before-return', 'in-window'): 1, ('restore-refresh-unverified', 'unqualified-time'): 1})
        for relation, indexes in [('in-window', (1, 3)), ('at-or-after', (0, 4))]:
            group = groups['restored', relation]
            self.assertEqual(group['examplesOmitted'], int(relation == 'at-or-after'))
            self.assertEqual([x['locator']['rawLineSha256'] for x in group['examples']],
                             [hashlib.sha256(line(returned[i])).hexdigest() for i in indexes])
            self.assertEqual([x.get('refreshAttemptEdge') for x in group['examples']],
                             [25, None] if relation == 'in-window' else [24, 24])
            self.assertEqual([x.get('refreshAttemptId') for x in group['examples']],
                             [None, None] if relation == 'in-window' else ['refresh-24-a', 'refresh-24-b'])
        self.assertNotIn('leasePhaseWindowEvidenceV1', evidence['examples'][0])
        # Same receipts cannot be bound to an ambiguous summon.
        _, ambiguous = self.run_zip([('native-lifecycle.log', b''.join(map(line, [*rows, rows[0]])))],
                                    action_window=bounds)
        result = admission_local_window(ambiguous, *bounds)
        self.assertEqual(result['state'], 'both-action-anchors-not-in-window')
        self.assertEqual(result['candidate']['linkState'], 'ambiguous-summon-anchor')
        self.assertNotIn('leasePhaseWindowEvidenceV1', result['candidate'])

    def test_inventory_stage_summary_survives_caps_without_borrowing_an_overlay(self):
        from native_foreground_admission_evidence import MAX_WORKER_EXAMPLES, admission_local_window, local_stamp

        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24', '40'))
        clock = tuple(zip(('overlayOpen', 'overlayPress', 'overlayClose'),
                          (local_stamp(t + sec) for sec in ('25', '30', '35'))))
        base = dict(WRITER, event='native-foreground-isolation', edge=23, producerPowerGeneration=3,
                    phase='deferred', reason='game-interface-inventory-incomplete', time=t+'26',
                    verificationScope='config-and-cycle-command-only', externalInputBlocked='unverified')
        first = dict(base, time=t+'27', admissionBlocker='hid-instance-changed-during-probe')
        second = dict(first, time=t+'28')
        reopen = dict(base, time=t+'29', admissionBlocker='hid-scoped-interface-probe-failed')
        linked = [anchor(time=t+'25'), overlay(time=t+'25.001'), worker(time=t+'26')]
        rows = [*linked, *([base]*(MAX_WORKER_EXAMPLES+1)), first, second, reopen,
                dict(first, desktopMouse=True), dict(first, phase='source-recheck-queued'),
                dict(first, reason='native-visibility-contract-not-admitted'),
                dict(first, admissionBlocker='not-a-known-stage'),
                dict(first, writerProcessCreation100ns='10'),
                dict(first, producerPowerGeneration=4), dict(reopen, edge=24),
                dict(reopen, time=t+'40')]
        _, evidence = self.run_zip([('native-lifecycle.log', b''.join(map(line, rows))),
                                    ('native-detail.log', line(first))], action_window=bounds, operator_clock=clock)
        candidate = admission_local_window(evidence, *bounds)['candidate']
        self.assertTrue(all(w['admissionBlocker'] is None for w in candidate['leaseStageObservations']))

        def verify(group, expected):
            blockers = group['hidInventoryBlockersV1']
            self.assertEqual({key: value['rows'] for key, value in blockers.items()},
                             {raw['admissionBlocker']: count for count, raw in expected})
            for _, raw in expected:
                record = blockers[raw['admissionBlocker']]['firstEncountered']
                self.assertEqual(record['locator']['rawLineSha256'], hashlib.sha256(line(raw)).hexdigest())
                self.assertEqual(record['reportedTimeLocal'], raw['time'])

        phase_scope = candidate['leasePhaseWindowEvidenceV1']
        for groups, clock_field, relation in ((phase_scope['groups'], 'windowRelation', 'in-window'),
                (candidate['operatorClockLeaseGroupsV1'], 'operatorClockRelation', 'between-overlayOpen-and-overlayPress')):
            during, = (g for g in groups if g['phase'] == 'deferred' and g[clock_field] == relation)
            verify(during, [(2, first), (1, reopen)])
        boundary, = (g for g in phase_scope['groups'] if g['windowRelation'] == 'at-or-after')
        verify(boundary, [(1, dict(reopen, time=t+'40'))])
        isolated, = evidence['unlinkedLeaseReceiptsV1']['groups']
        verify(isolated, [(1, dict(first, producerPowerGeneration=4)), (1, dict(reopen, edge=24))])
        self.assertEqual(isolated['windowRelation'], 'in-window')
        self.assertFalse(evidence['workerTerminalProven'] or evidence['gameInputProven'])

    def test_rejected_overlay_join_preserves_inventory_stages_without_attribution(self):
        from check_win5_isolation_field import next_isolation_evidence
        from native_foreground_admission_evidence import admission_local_window, local_stamp

        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24', '40'))
        a, e, w = anchor(time=t+'25'), overlay(time=t+'26'), worker(time=t+'27')
        stage = dict(WRITER, event='native-foreground-isolation', edge=23, producerPowerGeneration=3,
                     phase='deferred', reason='game-interface-inventory-incomplete', time=t+'28',
                     admissionBlocker='hid-instance-changed-during-probe',
                     verificationScope='config-and-cycle-command-only', externalInputBlocked='unverified')
        after = dict(stage, time=t+'40')
        for state, edges_and_anchors in (
                ('summon-anchor-not-retained', [e, w]),
                ('ambiguous-overlay-edge', [a, e, e, w]),
                ('ambiguous-edges-for-summon', [a, e, dict(e, edge=24), w]),
                ('ambiguous-summon-anchor', [a, a, e, w]),
                ('ambiguous-worker-suspend-serial', [a, e, w, dict(w, suspendSerial=2)]),
                ('linked-worker-decisions', [a, e, w]),
                ('worker-decision-not-retained', [a, e])):
            with self.subTest(state=state):
                ignored = [dict(stage, desktopMouse=True), dict(stage, admissionBlocker='unknown-stage'),
                           dict(stage, writerProcessCreation100ns='10')]
                rows = [*edges_and_anchors, stage, after, *ignored]
                _, evidence = self.run_zip([('native-lifecycle.log', b''.join(map(line, rows))),
                                            ('native-detail.log', line(stage))], action_window=bounds)
                window = admission_local_window(evidence, *bounds)
                self.assertIn(state, evidence['linksByState'])
                self.assertNotIn('unlinkedLeaseReceiptsV1', window)
                if state in ('linked-worker-decisions', 'worker-decision-not-retained'):
                    self.assertNotIn('unjoinedHidInventoryStagesV1', window)
                    self.assertEqual(window['candidate']['leaseStageObservations'][0]['admissionBlocker'],
                                     stage['admissionBlocker'])
                    continue
                groups = window['unjoinedHidInventoryStagesV1']['groups']
                self.assertEqual({group['windowRelation'] for group in groups}, {'in-window', 'at-or-after'})
                for group, raw in ((g, stage if g['windowRelation'] == 'in-window' else after) for g in groups):
                    self.assertEqual(group['linkState'], state)
                    counted = group['hidInventoryBlockersV1'][stage['admissionBlocker']]
                    self.assertEqual(counted['rows'], 1)
                    witness = counted['firstEncountered']
                    self.assertEqual(witness['edge'], 23)
                    self.assertEqual(witness['producerPowerGeneration'], 3)
                    self.assertEqual(witness['locator']['rawLineSha256'], hashlib.sha256(line(raw)).hexdigest())
                if 'candidate' in window:
                    self.assertNotIn('leaseStageObservations', window['candidate'])
                self.assertNotIn('unjoinedHidInventoryStagesV1', admission_local_window(
                    evidence, local_stamp(t+'25'), bounds[1]))
                identity = dict(runningNativeBuildV1=dict(state='matching-same-writer-executing-marker'))
                decision = next_isolation_evidence(dict(fieldIdentity=identity,
                    archiveReadCoverageComplete=True, admissionWindowV1=window))
                self.assertEqual(decision['unjoinedHidInventoryReviewV1']['groups'],
                                 [g for g in groups if g['windowRelation'] == 'in-window'])
                self.assertFalse(decision['physicalOutcomeProven'])
                self.assertEqual(decision['highFrequency'], 'keep-off')

    def test_source_blocker_survives_caps_and_rejected_overlay_without_attribution(self):
        from check_win5_isolation_field import next_isolation_evidence
        from log_lane_audit import lane_audit_decision_summary
        from native_foreground_admission_evidence import admission_local_window, local_stamp

        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24', '40'))
        clock = tuple(zip(('overlayOpen', 'overlayPress', 'overlayClose'),
                          (local_stamp(t + sec) for sec in ('26', '29', '35'))))
        a, o, w = anchor(time=t+'25'), overlay(time=t+'26'), worker(time=t+'27')
        base = dict(WRITER, event='native-foreground-isolation', edge=23, producerPowerGeneration=3,
                    phase='deferred', reason='native-source-not-unique', time=t+'28',
                    verificationScope='config-and-cycle-command-only', externalInputBlocked='unverified')
        stage = dict(base, admissionBlocker='no-native-game-source')
        cache = dict(captured=True, readContextStable=True, readWindowCurrent=True, readAgeMs=0,
                     inputSource='none', connectedMask=0, live=False)
        incomplete = dict(stage, nativeSourceDiscoveryCompleteV1=False, inputBoundary=cache,
                          nativeSourceEvaluationV1='regular')
        complete = dict(stage, nativeSourceDiscoveryCompleteV1=True, inputBoundary=dict(captured=False),
                        nativeSourceEvaluationV1='same-edge-rescan')
        invalid = dict(stage, nativeSourceDiscoveryCompleteV1=1, inputBoundary=dict(cache, connectedMask=False),
                       nativeSourceEvaluationV1=['same-edge-rescan'])
        tail = [base]*20 + [stage, incomplete, complete, invalid, dict(stage, time=t+'40'),
                           dict(stage, writerProcessCreation100ns='10'), dict(stage, desktopMouse=True)]
        identity = dict(runningNativeBuildV1=dict(state='matching-same-writer-executing-marker'))
        for prefix, expected in (([a, o, w], 'linked'), ([o, w], 'rejected'), ([w], 'missing')):
            with self.subTest(link=expected):
                audit, evidence = self.run_zip([('native-lifecycle.log', b''.join(map(line, prefix + tail))),
                                            ('native-detail.log', line(stage))], action_window=bounds, operator_clock=clock)
                discovery = evidence['nativeSourceDiscoveryIntakeV1']
                self.assertEqual(discovery['rowsByBlockerAndState'], {'no-native-game-source': {
                    'not-reported': 2, 'reported-incomplete': 1, 'reported-complete': 1, 'unverified': 1}})
                loc = discovery['firstLocationByBlockerAndState']['no-native-game-source']['reported-incomplete']
                self.assertEqual(loc['rawLineSha256'], hashlib.sha256(line(incomplete)).hexdigest())
                cache_intake = discovery['noNativeGameSourceCacheV1']
                self.assertEqual(cache_intake['rowsByState'], {'not-reported': 2, 'reported-current-empty-cache': 1,
                    'reported-not-captured': 1, 'unverified': 1})
                self.assertEqual(cache_intake['firstLocationByState']['reported-current-empty-cache'], loc)
                paired = cache_intake['sameRowByDiscoveryAndCacheV1']
                self.assertEqual(paired['rowsByState'], {
                    'not-reported': {'not-reported': 2},
                    'reported-incomplete': {'reported-current-empty-cache': 1},
                    'reported-complete': {'reported-not-captured': 1},
                    'unverified': {'unverified': 1}})
                self.assertEqual(paired['firstLocationByState']['reported-incomplete']['reported-current-empty-cache'], loc)
                self.assertEqual(paired['firstLocationByState']['reported-complete']['reported-not-captured']['rawLineSha256'],
                                 hashlib.sha256(line(complete)).hexdigest())
                summary = lane_audit_decision_summary([audit], {})['inputs'][0]['nativeSourceDiscoveryIntakeV1']
                self.assertEqual(summary, dict(discovery, memberReadCoverageComplete=True))
                window = admission_local_window(evidence, *bounds)
                if expected == 'linked':
                    candidate = window['candidate']
                    self.assertTrue(all(x['admissionBlocker'] is None for x in candidate['leaseStageObservations']))
                    groups = candidate['leasePhaseWindowEvidenceV1']['groups']
                    decision = next_isolation_evidence(dict(fieldIdentity=identity,
                        archiveReadCoverageComplete=True, admissionWindowV1=window,
                        operatorCycleV1=dict(retainedOverlayJoinV1='anchors-and-worker-retained',
                            operatorObservationV1=dict(phaseObservationsV1=dict(rows=[
                                dict(symptom='game-responded-in-overlay')])),
                            retainedReceiptClockV1=dict(indexedLeaseClockGroupsV1=candidate['operatorClockLeaseGroupsV1']))))
                    self.assertEqual(decision['state'], 'review-same-edge-low-frequency-native-source-blockers')
                    self.assertEqual(decision['highFrequency'], 'keep-off')
                    self.assertFalse(decision['physicalOutcomeProven'])
                    reviewed, = decision['linkedNativeSourceReviewV1']['groups']
                    receipt = reviewed['nativeSourceBlockersV1'][stage['admissionBlocker']]
                    self.assertEqual(receipt['rows'], 4)
                    self.assertEqual(receipt['firstEncountered']['locator']['rawLineSha256'],
                                     hashlib.sha256(line(stage)).hexdigest())
                else:
                    decision = next_isolation_evidence(dict(fieldIdentity=identity,
                        archiveReadCoverageComplete=True, admissionWindowV1=window))
                    review = decision['unjoinedNativeSourceReviewV1']
                    key = 'rejectedOverlayGroups' if expected == 'rejected' else 'missingOverlayGroups'
                    during, = review[key]
                    self.assertEqual(during['windowRelation'], 'in-window')
                    self.assertEqual(decision['highFrequency'], 'keep-off')
                    self.assertNotIn('leaseStageObservations', window.get('candidate', {}))
                    context = 'unjoinedNativeSourceStagesV1' if expected == 'rejected' else 'unlinkedLeaseReceiptsV1'
                    groups = window[context]['groups']
                self.assertEqual({g['windowRelation'] for g in groups}, {'in-window', 'at-or-after'})
                during, = (g for g in groups if g['windowRelation'] == 'in-window')
                witness = during['nativeSourceBlockersV1']['no-native-game-source']
                self.assertEqual(witness['rows'], 4)
                self.assertEqual(witness['firstEncountered']['locator']['rawLineSha256'],
                                 hashlib.sha256(line(stage)).hexdigest())
                pairs = witness['sameRowByDiscoveryAndCacheV1']
                self.assertEqual(set(pairs), {'not-reported', 'reported-incomplete', 'reported-complete', 'unverified'})
                self.assertEqual(pairs['reported-complete']['reported-not-captured']['rows'], 1)
                evaluations = witness['sourceEvaluationV1']
                self.assertEqual({key: item['rows'] for key, item in evaluations.items()},
                                 {'regular': 1, 'same-edge-rescan': 1, 'unverified': 1})
                self.assertEqual(evaluations['same-edge-rescan']['firstEncountered']['locator']['rawLineSha256'],
                                 hashlib.sha256(line(complete)).hexdigest())
                scans = witness['discoveryCompletenessV1']
                self.assertEqual(set(scans), {'reported-incomplete', 'reported-complete', 'unverified'})
                for state, raw in (('reported-incomplete', incomplete), ('reported-complete', complete),
                                   ('unverified', invalid)):
                    self.assertEqual(scans[state]['rows'], 1)
                    self.assertEqual(scans[state]['firstEncountered']['locator']['rawLineSha256'],
                                     hashlib.sha256(line(raw)).hexdigest())
                self.assertFalse(evidence['workerTerminalProven'] or evidence['gameInputProven'])

    def test_bounded_rollback_cause_survives_the_ordinary_phase_sample_cap(self):
        from native_foreground_admission_evidence import admission_local_window, local_stamp
        t = '2026-12-08T12:20:'
        bounds = tuple(map(local_stamp,(t+'24',t+'40')))
        clock = tuple(zip(('overlayOpen','overlayPress','overlayClose'),map(local_stamp,(t+'25',t+'30',t+'35'))))
        returned = dict(WRITER,event='native-foreground-isolation',edge=23,producerPowerGeneration=3,
                        phase='config-returned',reason='foreground-or-config-transition',time=t+'28',
                        foregroundStaticScopesV1=1,foregroundProofLimitsV1=1)
        cause = dict(returned,reason='hide-refresh-failed')
        payload = b''.join(map(line,[anchor(time=t+'25'),overlay(time=t+'25.001'),worker(time=t+'26'),
                  *([returned]*13),cause,dict(cause,producerPowerGeneration=4),
                  dict(cause,writerProcessCreation100ns='10'), *([returned]*13)]))
        _, e = self.run_zip([('native-lifecycle.log',payload),('native-detail.log',line(cause))],
                             action_window=bounds,operator_clock=clock)
        candidate = admission_local_window(e,*bounds)['candidate']
        self.assertNotIn('rollbackCauseV1',candidate['leaseObservations'][0])
        qualified, = [g for g in candidate['operatorClockLeaseGroupsV1'] if 'rollbackCausesV1' in g]
        self.assertEqual((qualified['phase'],qualified['rows']),('config-returned',27))
        matched = qualified['rollbackCausesV1']['hide-refresh-failed']
        self.assertEqual(matched['rows'],1)
        loc = matched['firstEncountered']['locator']
        self.assertEqual(payload[loc['byteOffset']:loc['byteOffset']+loc['byteLength']],line(cause))
        self.assertFalse(e['gameInputProven'] or e['workerTerminalProven'])

    def test_delivery_identity_then_selects_only_one_device_wall_clock_action(self):
        from check_log_field_inputs import NATIVE_BUILD_MARKER, RUNNING_NATIVE_AVAILABILITY, RUNNING_NATIVE_SCOPE
        from check_win5_isolation_field import action_window, check_field
        from native_foreground_admission_evidence import admission_local_window
        from unittest.mock import patch
        day='2026-12-08T'
        a,b=day+'12:34:00.000+08:00',day+'12:34:01.000+08:00'
        with self.assertRaises(ValueError):
            action_window(a,b[:-6]+'+07:00')
        with self.assertRaises(ValueError):
            action_window(b,a)
        start,end,_=action_window(a,b)
        rows = [anchor(time=day+'12:34:00.001'), overlay(time=day+'12:34:00.000'),
                worker(time=day+'12:34:00.050'),
                worker(time=day+'12:34:01.000', reason='initial-predicate-passed', coldTargetReturnPending=False),
                anchor(time=day+'12:34:01.100', summonGeneration=8),
                overlay(time=day+'12:34:01.100', summonGeneration=8, edge=24),
                worker(time=day+'12:34:01.100', edge=24)]
        payload=lambda events: b''.join(map(line,events))
        _, evidence=self.run_zip([('native-lifecycle.log',payload(rows))])
        result=admission_local_window(evidence,start,end)
        self.assertEqual(result['state'],'linked-retained-edge-in-window')
        self.assertEqual(result['candidate']['edge'],23)
        self.assertEqual([w['windowRelation'] for w in result['candidate']['workers']],['in-window','at-or-after'])
        self.assertEqual(admission_local_window(dict(evidence,examplesOmitted=1),start,end)['state'],'edge-examples-incomplete')
        for update,state in (({4:dict(rows[4],time=day+'12:34:00.200')},'multiple-edges-touch-window'),
                             ({0:dict(rows[0],time=day+'12:33:59.999')},'both-action-anchors-not-in-window'),
                             ({5:dict(rows[5],time=day+'12:34:01.100+08:00')},'edge-time-coverage-incomplete')):
            _, mutant=self.run_zip([('native-lifecycle.log',payload([update.get(i,x) for i,x in enumerate(rows)]))])
            self.assertEqual(admission_local_window(mutant,start,end)['state'],state)
        with fixture_temporary_directory(Path(__file__).absolute().parents[1], prefix='ymcc-native-foreground-', single_slot=True) as directory:
            root=Path(directory); build='a'*64; marker=NATIVE_BUILD_MARKER+build
            exe=b'\0'.join(s.encode() for s in (marker,ADMISSION_EVENT,'overlay-edge','worker-decision',''))
            native=hashlib.sha256(exe).hexdigest(); package=root/'YeManCC.zip'; field=root/'field.zip'
            with zipfile.ZipFile(package,'w') as z:
                z.writestr('YeManCC/YeManCC.exe',exe)
            (root/'DELIVERY-VERIFIED.json').write_text(json.dumps(dict(zipSha256=hashlib.sha256(package.read_bytes()).hexdigest(),
                nativeSha256=native,nativeBuildId=build)),encoding='utf-8')
            source=root/'main.cpp'; source.write_text('kBaseEvents[] = {"native-foreground-admission"};',encoding='utf-8')
            def export(report_marker, extra_rows=()):
                with zipfile.ZipFile(field,'w') as z:
                    z.writestr('YeManCC-export-manifest.txt',f'processId=37\nnativeSha256={native}\nexportOperation={json.dumps(OPERATION)}\n')
                    z.writestr(RUNNING_NATIVE_AVAILABILITY,json.dumps(dict(exportOperation=OPERATION,
                        runningNativeBuild=dict(schemaVersion=1,evidenceScope=RUNNING_NATIVE_SCOPE,markerKnown=True,
                            compiledMarker=report_marker,writerPid=37,writerProcessCreation100ns=WRITER['writerProcessCreation100ns']))))
                    z.writestr('native-lifecycle.log',payload([*rows[:4], *extra_rows]))
            export(marker)
            accepted=check_field(root,field,source,a,b)
            self.assertEqual(accepted['state'],'linked-retained-edge-in-window')
            self.assertFalse(accepted['gameInputProven'] or accepted['physicalReturnProven'])
            # Even a valid join from a second read of another ZIP cannot qualify.
            actual=audit_zip(field,{'baseEvents':[]})
            with patch('check_win5_isolation_field.audit_zip',return_value=dict(actual,zipSha256='f'*64)):
                self.assertEqual(check_field(root,field,source,a,b)['state'],'archive-or-writer-drift-between-reads')
            receipt = dict(WRITER, event='native-foreground-isolation', phase='restored', edge=23,
                           producerPowerGeneration=3, foregroundStaticScopesV1=1, foregroundProofLimitsV1=1)
            observed = [dict(receipt, time=day+'12:34:00.'+ms) for ms in ('900','600','750','700','950')]
            export(marker, observed)
            note = root/'operator.json'
            def write_note(open_label, sha=None):
                times = dict(baselinePress='00.000', overlayOpen=open_label, overlayPress='00.400',
                             overlayClose='00.500', returnPress='00.700', exportRequested='01.000')
                note.write_text(json.dumps(dict(schemaVersion=1, fieldZipSha256=sha or hashlib.sha256(field.read_bytes()).hexdigest(),
                    game='fixture only', displayMode='fixture only', sameGameInstance=True,
                    times={k:day+'12:34:'+v+'+08:00' for k,v in times.items()},
                    responses=dict(baselineGame='responded', overlayYmcc='responded', overlayGame='no-response', returnGame='no-response'),
                    settings=dict(ordinaryIsolation='on', virtualController='off', highFrequencyLogs='off'))),encoding='utf-8')
            write_note('00.001')
            rejected = check_field(root,field,source,a,b,operator_cycle=note)
            self.assertEqual(rejected['operatorCycleV1']['retainedOverlayJoinV1'], 'retained-anchors-outside-operator-overlay-interval')
            self.assertNotIn('retainedReceiptClockV1', rejected['operatorCycleV1'])
            self.assertNotIn('operatorClockLeaseGroupsV1', rejected['admissionWindowV1']['candidate'])
            # Place opening before both anchors while keeping baseline inside the broader window.
            write_note('00.000')
            data = json.loads(note.read_bytes())
            data['times']['baselinePress'] = day+'12:33:59.990+08:00'
            note.write_text(json.dumps(data),encoding='utf-8')
            a2 = day+'12:33:59.980+08:00'
            qualified = check_field(root,field,source,a2,b,operator_cycle=note)
            clock = qualified['operatorCycleV1']['retainedReceiptClockV1']
            buckets = {g['operatorClockRelation']: g for g in clock['indexedLeaseClockGroupsV1']}
            self.assertEqual({k:g['rows'] for k,g in buckets.items()}, {
                'between-overlayClose-and-returnPress':1, 'same-local-label-as-returnPress':1,
                'between-returnPress-and-exportRequested':3})
            late = buckets['between-returnPress-and-exportRequested']
            self.assertEqual(late['examplesOmitted'], 1)
            self.assertEqual([r['locator']['rawLineSha256'] for r in late['examples']],
                             [hashlib.sha256(line(observed[i])).hexdigest() for i in (0,4)])
            data['times']['overlayClose'] = data['times']['returnPress']
            note.write_text(json.dumps(data),encoding='utf-8')
            tied = check_field(root,field,source,a2,b,operator_cycle=note)['operatorCycleV1']
            self.assertEqual(tied['reportedClockTiesV1'], [['overlayClose', 'returnPress']])
            tied_buckets = {g['operatorClockRelation']: g['rows'] for g in
                            tied['retainedReceiptClockV1']['indexedLeaseClockGroupsV1']}
            self.assertEqual(tied_buckets['same-local-label-as-overlayClose-and-returnPress'], 1)
            self.assertNotIn('between-overlayClose-and-returnPress', tied_buckets)
            data['fieldZipSha256'] = 'c'*64
            note.write_text(json.dumps(data),encoding='utf-8')
            wrong_zip = check_field(root,field,source,a2,b,operator_cycle=note)
            self.assertNotIn('retainedReceiptClockV1', wrong_zip['operatorCycleV1'])
            self.assertNotIn('operatorClockLeaseGroupsV1', wrong_zip['admissionWindowV1']['candidate'])
            from native_foreground_admission_evidence import MAX_WORKER_EXAMPLES
            enabled = worker(time=day+'12:34:00.199', reason='virtual-target-enabled', virtualEnabled=True)
            later_pass = worker(time=day+'12:34:00.450', reason='initial-predicate-passed', coldTargetReturnPending=False)
            export(marker, [worker(time=day+'12:34:00.100')]*MAX_WORKER_EXAMPLES+[enabled,later_pass])
            data['fieldZipSha256'] = hashlib.sha256(field.read_bytes()).hexdigest()
            note.write_text(json.dumps(data),encoding='utf-8')
            observed = check_field(root,field,source,a2,b,operator_cycle=note)
            self.assertFalse(any(w['facts']['virtualEnabled'] for w in observed['admissionWindowV1']['candidate']['workers']))
            facts = observed['operatorCycleV1']['nativeVirtualOffReproductionV1']
            self.assertEqual(facts['state'], 'operator-off-but-worker-reported-enabled')
            self.assertEqual(facts['retainedWorkerFactsWithinOverlay'], {'disabled':MAX_WORKER_EXAMPLES+2,'enabled':1})
            groups = observed['operatorCycleV1']['retainedReceiptClockV1']['indexedWorkerClockGroupsV1']
            reasons = {(g['reason'],g['operatorClockRelation']):g for g in groups}
            self.assertEqual(reasons['cold-target-return-pending','between-overlayOpen-and-overlayPress']['rows'], MAX_WORKER_EXAMPLES+1)
            self.assertNotIn(('initial-predicate-passed','between-overlayOpen-and-overlayPress'), reasons)
            after = reasons['initial-predicate-passed','between-overlayPress-and-overlayClose']
            self.assertEqual(after['examples'][0]['locator']['rawLineSha256'], hashlib.sha256(line(later_pass)).hexdigest())
            data['settings']['virtualController'] = 'unknown'
            note.write_text(json.dumps(data),encoding='utf-8')
            unknown = check_field(root,field,source,a2,b,operator_cycle=note)['operatorCycleV1']
            self.assertEqual(unknown['nativeVirtualOffReproductionV1']['state'], 'operator-virtual-setting-unknown')
            self.assertIn('phaseObservationsV1', unknown['operatorObservationV1'])
            export(NATIVE_BUILD_MARKER+'b'*64)
            self.assertEqual(check_field(root,field,source,a,b)['state'],'field-build-unqualified')

    def test_valid_object_without_lf_is_not_a_link_anchor(self):
        data = line(anchor()) + line(overlay()) + line(worker(), b'')
        _, e = self.run_zip([('native-lifecycle.log', data)])
        self.assertEqual(e['state'], 'byte-location-unresolved')
        self.assertEqual(e['rowsWithoutByteLocator'], 1)
        self.assertEqual(e['examples'], [])

    def test_unlinked_stage_coverage_gap_is_not_an_empty_capture(self):
        from check_win5_isolation_field import next_isolation_evidence
        from native_foreground_admission_evidence import admission_local_window, local_stamp

        t = '2026-12-08T12:20:'
        bounds = tuple(local_stamp(t + sec) for sec in ('24', '40'))
        row = dict(WRITER, event='native-foreground-isolation', edge=23, producerPowerGeneration=3,
                   phase='deferred', reason='native-source-not-unique', admissionBlocker='no-native-game-source',
                   time=t+'27', verificationScope='config-and-cycle-command-only', externalInputBlocked='unverified')
        identity = dict(runningNativeBuildV1=dict(state='matching-same-writer-executing-marker'))
        for has_locator in (False, True):
            with self.subTest(has_locator=has_locator):
                index = AdmissionEvidence(row_limit=1)
                retained = index.select(row, low=True, writer_relation='export-writer')
                if has_locator:
                    retained[2] = dict(member='native-lifecycle.log', line=1,
                                       rawLineSha256=hashlib.sha256(line(row)).hexdigest())
                index.select(row, low=True, writer_relation='export-writer')
                evidence = index.summarize(export_writer_known=True, action_window=bounds)
                window = admission_local_window(evidence, *bounds)
                decision = next_isolation_evidence(dict(fieldIdentity=identity,
                    archiveReadCoverageComplete=True, admissionWindowV1=window))
                expected = dict(rowsOverLimit=1, rowsWithoutByteLocator=int(not has_locator))
                self.assertEqual(window['leaseStageCoverage'], expected)
                self.assertEqual(decision['leaseStageCoverage'], expected)
                self.assertEqual(decision['state'], 'review-unlinked-low-frequency-downstream-before-recapture'
                                 if has_locator else 'resolve-low-frequency-lease-stage-index-before-recapture')
                self.assertEqual(decision['highFrequency'], 'keep-off')
                self.assertFalse(decision['physicalOutcomeProven'])
                self.assertEqual('unjoinedNativeSourceReviewV1' in decision, has_locator)

    def test_legacy_bad_shape_missing_anchor_and_budget(self):
        legacy = anchor(); del legacy['summonGeneration']
        _,e = self.run_zip([('native-lifecycle.log',line(legacy))])
        self.assertEqual(e['state'],'no-new-admission-receipts-retained')
        self.assertEqual(row_kind(worker(schema=True)),'unrecognized-schema')
        self.assertEqual(row_kind(worker(hostPresent=0)),'invalid-admission')
        self.assertEqual(row_kind(worker(coldTargetReturnPending=False)),'invalid-admission')
        self.assertEqual(row_kind(worker(reason='initial-predicate-passed')),'invalid-admission')
        self.assertEqual(row_kind(overlay(edge=True)),'invalid-admission')
        _,e = self.run_zip([('native-lifecycle.log',line(overlay())+line(worker()))])
        self.assertEqual(e['linksByState'],{'summon-anchor-not-retained':1})
        bounded = AdmissionEvidence(row_limit=1)
        self.assertIsNotNone(bounded.select(overlay(),low=True,writer_relation='export-writer'))
        self.assertIsNone(bounded.select(worker(),low=True,writer_relation='export-writer'))
        self.assertEqual(bounded.summarize(export_writer_known=True)['state'],'join-budget-exceeded')


if __name__ == '__main__':
    unittest.main()
