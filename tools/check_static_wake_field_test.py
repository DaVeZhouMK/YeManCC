from hashlib import sha256
from io import BytesIO
import json
import unittest
from unittest.mock import patch
import warnings
from zipfile import ZipFile

from check_static_wake_field import STAGE_COUNTS, audit, stages
from sleep_field_retry_audit import EXPORT_OPERATION_SCOPE, MAX_LINE_BYTES, candidate_native
from sleep_field_retry_audit_test import availability, disk_metadata, make_candidate


def fact(event, details, **changes):
    row = dict(event=event, details=details, writerPid=42, writerProcessCreation100ns='1234', observedTickMs=900)
    return json.dumps(row | changes).encode() + b'\n'


def archive(active, previous=None, *, duplicate=False, pid=42, extra=(), manifest_suffix='', running=None):
    operation = dict(writerPid=42, writerProcessCreation100ns='1234', startedTickMs='1000',
                     schema=1, scope=EXPORT_OPERATION_SCOPE, ordinal='1', id='42-1000-1')
    stream = BytesIO()
    with ZipFile(stream, 'w') as output:
        output.writestr('YeManCC-export-manifest.txt',
                        f'processId={pid}\nexportOperation={json.dumps(operation)}\n{manifest_suffix}')
        if running is not None:
            name, payload = availability(operation=operation, writerPid=42, writerProcessCreation100ns='1234')
            output.writestr(name, json.dumps(running(payload)))
        if active is not None:
            output.writestr('sleep-facts.log', active)
        if previous is not None:
            output.writestr('sleep-facts.log.previous', previous)
        for name, data in extra:
            output.writestr(name, data)
        if duplicate:
            with warnings.catch_warnings():
                warnings.simplefilter('ignore', UserWarning)
                output.writestr('sleep-facts.log', active)
    return stream


class StaticWakeFieldTest(unittest.TestCase):
    def test_restore_identity_tag_covers_all_stages_without_echoing_targets(self):
        errors = (
            'restore-read: device-name-or-instance-identity-changed',
            'restore-prewrite-read: device-name-or-instance-identity-changed',
            'restore-write: device-identity-ambiguous',
            'restore-readback: device-name-or-instance-identity-changed',
            'restore-write: device-identity-ambiguous private target',
        )
        raw = b''.join(fact('static-wake-restore-result', dict(ok=False,
                            status=dict(restorePending=1, lastError=error))) for error in errors)
        observations = audit(archive(raw))['sameWriterObservations']
        self.assertEqual([row.get('reportedStatusErrorTag') for row in observations],
                         ['restore-device-identity-unconfirmed'] * 4 + [None])
        self.assertNotIn('private target', json.dumps(observations))

    def test_armed_query_rejections_do_not_disclose_device_text(self):
        for code in ('wake-armed-unrecognized-output', 'wake-armed-empty-output-unproven',
                     'wake-armed-embedded-nul', 'wake-armed-invalid-label-format', 'wake-armed-invalid-utf8',
                     'wake-armed-label-conversion-failed', 'wake-armed-label-not-in-inventory',
                     'wake-armed-numbered-label-base-known'):
            raw = b''.join(fact('static-wake-scan-result', dict(ok=False,
                                status=dict(restorePending=0, lastError=error)))
                           for prefix in ('', 'read: ', 'prewrite-read: ', 'readback: ',
                                          'restore-read: ', 'restore-prewrite-read: ', 'restore-readback: ')
                           for error in (prefix + code, prefix + code + ' private target'))
            rows = audit(archive(raw))['sameWriterObservations']
            self.assertEqual([row.get('reportedStatusErrorTag') for row in rows], [code, None] * 7)
            self.assertNotIn('private target', json.dumps(rows))

    def test_restore_distinct_identity_reasons_are_exact_allowlist_tags(self):
        for stage in ('restore-read', 'restore-prewrite-read', 'restore-write', 'restore-readback'):
            for reason in ('device-label-not-found', 'device-label-not-unique', 'device-instance-id-mismatch',
                      'device-instance-present-original-label-missing'):
                with self.subTest(stage=stage, reason=reason):
                    prefix = f'{stage}: {reason}'
                    raw = b''.join(fact('static-wake-restore-result', dict(ok=False,
                                        status=dict(restorePending=1, lastError=error)))
                                   for error in (prefix, prefix + ' private target'))
                    rows = audit(archive(raw))['sameWriterObservations']
                    self.assertEqual([row.get('reportedStatusErrorTag') for row in rows],
                                     [f'restore-{reason}', None])
                    self.assertNotIn('private target', json.dumps(rows))

    def test_retired_prerequisite_keeps_restore_result_separate_from_scan_skip(self):
        key = 'sameWriterRetiredPrerequisiteSequencesV1'
        start = fact('static-wake-auto-restore-start', dict(trigger='scan-prerequisite', generation=7,
                     restorePending=2, restorePrerequisiteOrdinal=4))
        for ok in (True, False):
            result = fact('static-wake-restore-result', dict(trigger='automatic-scan-prerequisite',
                          ok=ok, status=dict(restorePending=0 if ok else 1), restorePrerequisiteOrdinal=4))
            details = dict(reason='restore-prerequisite-retired', retry=False, generation=7,
                           restorePrerequisiteOrdinal=4)
            for reported in (ok, not ok, None, int(ok)):
                with self.subTest(ok=ok, reported=reported):
                    skip = fact('static-wake-auto-skipped', details | dict(restoreReportedOk=reported))
                    report = audit(archive(result + skip, start))
                    self.assertEqual(report['sameWriterFailedPrerequisiteSequencesV1']['state'], 'not-observed')
                    if reported is ok:
                        sequence, = report[key]['sequences']
                        self.assertEqual(sequence['restorePrerequisiteOrdinal'], 4)
                        self.assertIs(sequence['restoreReportedOk'], ok)
                        self.assertEqual(sequence['reportedPendingAtResult'], 0 if ok else 1)
                    else:
                        self.assertEqual(report[key]['state'], 'not-observed')
            skip = fact('static-wake-auto-skipped', details | dict(restoreReportedOk=ok,
                        restorePrerequisiteOrdinal=5))
            self.assertEqual(audit(archive(start + result + skip))[key]['state'], 'not-observed')

    def test_collection_pacing_is_scoped_and_zero_is_not_missing(self):
        pacing = dict(minimumGapMs=16, admittedReads=0, requestedWaitMs=0,
                      scope='discovery-collection-and-between-observations-only;snapshot-loads-unpaced;'
                            'not-CPU-time;strict-readback-and-restore-unpaced')
        phases = dict(discovery=dict(admittedReads=1, requestedWaitMs=0),
                      betweenObservations=dict(admittedReads=1, requestedWaitMs=16))
        split = pacing | dict(admittedReads=2, requestedWaitMs=16, phases=phases)
        key = 'reportedOperationMetricsV1'
        for action, data, expected in (
                ('restore', pacing, {'collectionReadPacing': pacing}),
                ('restore', split, {'collectionReadPacing': split}),
                ('restore', pacing | dict(phases=phases), {'collectionReadPacing': pacing}),
                ('scan', pacing, None),
                ('restore', pacing | dict(scope='unknown'), None),
                ('restore', pacing | dict(requestedWaitMs=True), None),
                ('restore', pacing | dict(minimumGapMs=0), None),
                ('restore', {k: v for k, v in pacing.items() if k != 'admittedReads'}, None)):
            with self.subTest(action=action, pacing=data):
                row = fact('static-wake-restore-result', dict(operationEvidence=dict(
                    action=action, collectionReadPacing=data)))
                result, = audit(archive(row))['sameWriterObservations']
                self.assertEqual(result.get(key), expected)

    def test_failed_prerequisite_sequence_reports_counts_not_restorations(self):
        start = fact('static-wake-auto-restore-start', dict(trigger='scan-prerequisite', generation=7,
                                                          restorePending=1430))
        result = fact('static-wake-restore-result', dict(trigger='automatic-scan-prerequisite', ok=False,
                                                        status=dict(restorePending=1271)), observedTickMs=910)
        skip_details = dict(reason='restore-prerequisite-failed', generation=7, retry=False)
        skip = fact('static-wake-auto-skipped', skip_details, observedTickMs=910)
        key = 'sameWriterFailedPrerequisiteSequencesV1'
        report = audit(archive(result + skip, start))
        self.assertEqual(report[key]['state'], 'ordered-receipts-observed')
        self.assertEqual(report['sameWriterStartupScreeningV1']['state'], 'restore-prerequisite-skip-observed')
        self.assertEqual(report[key]['sequences'], [dict(
            generation=7, reportedPendingAtStart=1430, reportedPendingAtResult=1271,
            observedStartToResultMs=10, locators=[row['locator'] for row in report['sameWriterObservations']])])
        for change in (dict(generation=8), dict(retry=True), dict(restoreReportedOk=True),
                       dict(reason='restore-prerequisite-retired')):
            with self.subTest(change=change):
                other = fact('static-wake-auto-skipped', skip_details | change, observedTickMs=910)
                self.assertEqual(audit(archive(start + result + other))[key]['state'], 'not-observed')
        broken_runs = (start + result + fact('static-wake-delay-canceled', {}) + skip,
                       start + result.replace(b'1271', b'true') + skip,
                       start + result.replace(b'910', b'890') + skip,
                       start + result + skip.replace(b'"1234"', b'"4321"'))
        for rows in broken_runs:
            self.assertEqual(audit(archive(rows))[key]['state'], 'not-observed')
        with patch('check_static_wake_field.MAX_LOCATORS', 2):
            self.assertEqual(audit(archive(start + result + skip))[key]['state'], 'insufficient-log-coverage')
        def tagged(raw, ordinal):
            row = json.loads(raw)
            row['details']['restorePrerequisiteOrdinal'] = ordinal
            return json.dumps(row).encode() + b'\n'
        joined = audit(archive(tagged(start, 4) + tagged(result, 4) + tagged(skip, 4)))[key]
        self.assertEqual(joined['sequences'][0]['restorePrerequisiteOrdinal'], 4)
        for tail in (skip, tagged(skip, 5), tagged(skip, True), tagged(skip, 0)):
            self.assertEqual(audit(archive(tagged(start, 4) + tagged(result, 4) + tail))[key]['state'], 'not-observed')

    def test_legacy_journal_stop_preserves_reported_deadline_status(self):
        stage = dict.fromkeys(STAGE_COUNTS, 0) | {'stop': 'journal-update-stopped', 'prewriteRead': 1}
        row = fact('static-wake-restore-result', dict(ok=False, restoreFailureStages=stage,
                   status=dict(lastError='operation-canceled-or-deadline')))
        result, = audit(archive(row))['sameWriterObservations']
        self.assertEqual(result['reportedStatusErrorTag'], 'operation-canceled-or-deadline')
        self.assertEqual(result['restoreFailureStages']['values'], stage)
        self.assertNotIn('reportedJournalSecurity', result)

    def test_journal_commit_preserves_legacy_and_exact_failure_stage(self):
        for suffix, expected in (
                ('commit:5', dict(state='legacy-undifferentiated', windowsError=5)),
                ('write:112', dict(state='write', windowsError=112)),
                ('short-write', dict(state='short-write')),
                ('flush:5', dict(state='flush', windowsError=5)),
                ('replace:32', dict(state='replace', windowsError=32)),
                ('replace', dict(state='replace')),
                ('commit', None), ('short-write:5', None), ('replace:4294967296', None),
                ('replace:5:private-path', None)):
            with self.subTest(suffix=suffix):
                status = dict(lastError='journal-persist: journal-' + suffix)
                failed = fact('static-wake-restore-result', dict(ok=False, status=status))
                successful = fact('static-wake-restore-result', dict(ok=True, status=status))
                first, second = audit(archive(failed + successful))['sameWriterObservations']
                self.assertEqual(first.get('reportedJournalCommit'), expected)
                self.assertNotIn('reportedJournalCommit', second)

    def test_operation_metrics_keep_scope_and_action_and_do_not_echo_error_text(self):
        software = dict(loadAttempts=479, stoppedOnGlobalFailure=True,
                        attemptScope='loader-invocations-including-caller-validation;not-powercfg-process-count',
                        firstFailure='operation-deadline-180s')
        payload = dict(action='restore', elapsedMs=180031,
                       elapsedScope='operation-uptime;may-include-suspension;not-CPU-time',
                       softwareSnapshot=software)
        events = [fact('static-wake-restore-result', dict(operationEvidence=payload)),
                  fact('static-wake-scan-result', dict(operationEvidence=payload)),
                  fact('static-wake-restore-result', dict(operationEvidence=payload | dict(
                      elapsedScope='cpu', softwareSnapshot=software | dict(firstFailure='private path')))),
                  fact('static-wake-restore-result', dict(operationEvidence=payload | dict(
                      elapsedMs=True, softwareSnapshot=software | dict(loadAttempts=True))))]
        accepted, wrong_action, unknown_error, bad_metrics = audit(archive(b''.join(events)))['sameWriterObservations']
        key = 'reportedOperationMetricsV1'
        self.assertEqual(accepted[key], dict(elapsedUptimeMs=180031, softwareSnapshot=dict(
            loaderInvocations=479, stoppedOnGlobalFailure=True, firstFailureTag='operation-deadline')))
        self.assertNotIn(key, wrong_action)
        self.assertEqual(unknown_error[key], dict(softwareSnapshot=dict(
            loaderInvocations=479, stoppedOnGlobalFailure=True, firstFailureTag='other-unclassified')))
        self.assertNotIn(key, bad_metrics)
        for stop in ('operation-canceled', 'operation-deadline-180s', 'private path'):
            snapshot = dict(loadAttempts=2, stoppedOnGlobalFailure=False,
                            attemptScope=software['attemptScope'], operationStop=stop)
            record = fact('static-wake-restore-result', dict(
                operationEvidence=payload | dict(softwareSnapshot=snapshot)))
            metrics = audit(archive(record))['sameWriterObservations'][0][key]['softwareSnapshot']
            expected = dict(loaderInvocations=2, stoppedOnGlobalFailure=False)
            if stop != 'private path':
                expected['operationStop'] = stop
            self.assertEqual(metrics, expected)

    def test_disjoint_work_timing_requires_qualified_complete_aggregates(self):
        timing = dict(scope='disjoint-call-uptime;may-include-suspension;not-CPU-time',
                      softwareSnapshot=dict(calls=3, elapsedMs=70), write=dict(calls=0, elapsedMs=0),
                      journalPersist=dict(calls=2, elapsedMs=30))
        for changes, expected in (({}, timing),
                                  (dict(scope='cpu'), None),
                                  (dict(write=dict(calls=0, elapsedMs=1)), None),
                                  (dict(write=dict(calls=True, elapsedMs=0)), None),
                                  (dict(write=dict(calls=1, elapsedMs=1)), None),
                                  (dict(journalPersist=None), None)):
            with self.subTest(changes=changes):
                row = fact('static-wake-restore-result', dict(operationEvidence=dict(
                    action='restore', elapsedMs=100, elapsedScope='operation-uptime;may-include-suspension;not-CPU-time',
                    workTimingV1=timing | changes)))
                result, = audit(archive(row))['sameWriterObservations']
                self.assertEqual(result['reportedOperationMetricsV1'].get('workTimingV1'), expected)

    def test_snapshot_purposes_partition_existing_totals(self):
        total = dict(calls=3, elapsedMs=70)
        split = dict(planning=dict(calls=1, elapsedMs=10), strict=dict(calls=2, elapsedMs=60))
        for changes in ({}, dict(strict=None), dict(strict=dict(calls=1, elapsedMs=60)),
                        dict(planning=dict(calls=True, elapsedMs=10)), dict(extra={}),
                        dict(strict=dict(calls=2, elapsedMs=59))):
            with self.subTest(changes=changes):
                timing = dict(scope='disjoint-call-uptime;may-include-suspension;not-CPU-time',
                              softwareSnapshot=total | dict(byPurpose=split | changes),
                              write=dict(calls=0, elapsedMs=0), journalPersist=dict(calls=0, elapsedMs=0))
                row = fact('static-wake-scan-result', dict(operationEvidence=dict(
                    action='scan', elapsedMs=70, elapsedScope='operation-uptime;may-include-suspension;not-CPU-time',
                    workTimingV1=timing)))
                result, = audit(archive(row))['sameWriterObservations']
                snapshot = result['reportedOperationMetricsV1']['workTimingV1']['softwareSnapshot']
                self.assertEqual(snapshot, total if changes else total | dict(byPurpose=split))

    def test_snapshot_phase_counts_are_nested_and_ordered(self):
        phases = dict(callerNames=dict(calls=3, elapsedMs=10), command=dict(calls=3, elapsedMs=55),
                      parse=dict(calls=2, elapsedMs=5))
        total = dict(calls=3, elapsedMs=70)
        for changes in ({}, dict(command=None), dict(parse=dict(calls=4, elapsedMs=0)),
                        dict(callerNames=dict(calls=2, elapsedMs=0)), dict(parse=dict(calls=0, elapsedMs=1)),
                        dict(command=dict(calls=True, elapsedMs=0)), dict(parse=dict(calls=2, elapsedMs=6))):
            with self.subTest(changes=changes):
                timing = dict(scope='disjoint-call-uptime;may-include-suspension;not-CPU-time',
                              softwareSnapshot=total | dict(phases=phases | changes),
                              write=dict(calls=0, elapsedMs=0), journalPersist=dict(calls=2, elapsedMs=30))
                row = fact('static-wake-restore-result', dict(operationEvidence=dict(
                    action='restore', elapsedMs=100, elapsedScope='operation-uptime;may-include-suspension;not-CPU-time',
                    workTimingV1=timing)))
                result, = audit(archive(row))['sameWriterObservations']
                snapshot = result['reportedOperationMetricsV1']['workTimingV1']['softwareSnapshot']
                self.assertEqual(snapshot, total if changes else total | dict(phases=phases))

    def test_timer_cancellation_qualifies_due_and_check_without_synthesizing_legacy_values(self):
        timing = dict(clock='windows-boot-tick-ms', dueTickMs=60000, checkedTickMs=180000,
                      armedGeneration=7, armedSuspendSerial=0, armedNotificationSequence=0,
                      scopeCurrentAtCheck=True, continuationPresent=True, revocationObserved=True)
        cases = ((timing, 120000), (timing | dict(dueTickMs=200000), -20000),
                 (None, None), (timing | dict(checkedTickMs=180002), None),
                 (timing | dict(continuationPresent=False), None),
                 (timing | dict(revocationObserved=False), None),
                 (timing | dict(armedGeneration=True), None))
        for evidence, expected in cases:
            with self.subTest(evidence=evidence):
                row = fact('static-wake-delay-canceled', dict(reason='admission-retired', timerAdmission=evidence),
                           observedTickMs=180001)
                result, = audit(archive(row))['sameWriterObservations']
                self.assertEqual(result['reason'], 'admission-retired')
                actual = result.get('timerAdmission')
                self.assertEqual(actual, None if expected is None else evidence | dict(checkedMinusDueMs=expected))

    def test_ordered_restore_and_followup_scan_across_rotation(self):
        rows = [
            fact('static-wake-auto-restore-start', dict(trigger='scan-prerequisite', generation=7,
                                                       restorePending=1585)),
            fact('static-wake-restore-result', dict(trigger='automatic-scan-prerequisite', ok=True,
                                                   status=dict(restorePending=0)), observedTickMs=910),
            fact('static-wake-delay-armed', dict(trigger='restore-completed', generation=7, delayMs=60000),
                 observedTickMs=920),
            fact('static-wake-scan-start', dict(trigger='delayed-boot-or-confirmed-wake', generation=7),
                 observedTickMs=60920),
            fact('static-wake-scan-result', dict(ok=False), observedTickMs=60921),
        ]
        key = 'sameWriterRestoreScanSequencesV1'
        report = audit(archive(b''.join(rows[2:]), b''.join(rows[:2])))
        self.assertEqual(report[key]['state'], 'ordered-receipts-observed')
        result, = report[key]['sequences']
        self.assertEqual((result['generation'], result['observedArmToScanMs'], result['scanReportedOk']),
                         (7, 60000, False))
        self.assertEqual(result['locators'], [row['locator'] for row in report['sameWriterObservations']])

    def test_successful_prerequisite_requires_matching_ordinal_when_present(self):
        rows = [
            fact('static-wake-auto-restore-start', dict(trigger='scan-prerequisite', generation=7,
                                                       restorePending=2, restorePrerequisiteOrdinal=9), observedTickMs=900),
            fact('static-wake-restore-result', dict(trigger='automatic-scan-prerequisite', generation=7, ok=True,
                                                   status=dict(restorePending=0), restorePrerequisiteOrdinal=9), observedTickMs=910),
            fact('static-wake-delay-armed', dict(trigger='restore-completed', generation=7, delayMs=60000), observedTickMs=920),
            fact('static-wake-scan-start', dict(trigger='delayed-boot-or-confirmed-wake', generation=7), observedTickMs=60920),
            fact('static-wake-scan-result', dict(ok=False), observedTickMs=60930),
        ]
        key = 'sameWriterRestoreScanSequencesV1'
        report = audit(archive(b''.join(rows)))
        sequence, = report[key]['sequences']
        self.assertEqual(sequence['restorePrerequisiteOrdinal'], 9)
        mismatch = rows[1].replace(b'"restorePrerequisiteOrdinal": 9', b'"restorePrerequisiteOrdinal": 10')
        self.assertEqual(audit(archive(rows[0] + mismatch + b''.join(rows[2:])))[key]['state'], 'not-observed')
        missing = json.loads(rows[1]); del missing['details']['restorePrerequisiteOrdinal']
        missing = json.dumps(missing).encode() + b'\n'
        self.assertEqual(audit(archive(rows[0] + missing + b''.join(rows[2:])))[key]['state'], 'not-observed')
        interruptions = (
            rows[:3] + [fact('static-wake-delay-canceled', dict(reason='admission-retired'))] + rows[3:],
            rows[:3] + [fact('static-wake-scan-start', dict(trigger='manual'))] + rows[3:],
            rows[:3] + [rows[3].replace(b'"generation": 7', b'"generation": 8')] + rows[4:],
            rows[:1] + [rows[1].replace(b'"generation": 7', b'"generation": 8')] + rows[2:],
            rows[:4] + [fact('static-wake-scan-result', dict(ok=True, generation=8), observedTickMs=60930)],
            rows[:4] + [fact('static-wake-scan-result', dict(ok=True, generation='invalid'), observedTickMs=60930)],
            rows[:4] + [rows[4].replace(b'"1234"', b'"1334"')],
            rows[:4] + [fact('static-wake-scan-result', dict(ok=True), observedTickMs=800)],
            rows[:1] + [rows[1].replace(b'"restorePending": 0', b'"restorePending": 1')] + rows[2:],
        )
        for broken in interruptions:
            self.assertEqual(audit(archive(b''.join(broken)))[key], dict(state='not-observed', sequences=[]))
        for extra in (b'{broken\n', fact('static-wake-scan-result', dict(ok=True), writerPid=None)):
            self.assertEqual(audit(archive(b''.join(rows) + extra))[key],
                             dict(state='insufficient-log-coverage', sequences=[]))
        with patch('check_static_wake_field.MAX_LOCATORS', 4):
            self.assertEqual(audit(archive(b''.join(rows)))[key],
                             dict(state='insufficient-log-coverage', sequences=[]))

    def test_restore_blockers_are_counted_by_writer_even_without_locators(self):
        result = {'ok': False, 'status': {'lastError': 'restore-pending: retry OFF before new scan'}}
        event = 'static-wake-scan-result'
        rows = (fact(event, result), fact(event, result, writerProcessCreation100ns='333'),
                fact(event, result, writerPid=None), fact(event, result | {'ok': True}),
                fact('static-wake-restore-result', result))
        with patch('check_static_wake_field.MAX_LOCATORS', 0):
            report = audit(archive(b''.join(rows)))
        self.assertEqual(report['scanResultsBlockedByRestore'],
                         {'same-writer': 1, 'other-writer': 1, 'unknown-writer': 1})
        self.assertEqual(report['sameWriterObservations'], [])

    def test_journal_counts_are_opt_in_and_separate_from_operation_evidence(self):
        first = dict(key='sensitive-target', kind='software', stage='applied', owned=True, error='')
        second = dict(key='private-device', kind='devices', stage='restore-prepared', owned=True, error='retained error')
        third = dict(key='other-target', kind='software', stage='observed', owned=False, error='')
        fourth = dict(third, key='previously-restored', stage='restored')
        doc = dict(schema=1, owner='ymcc.static-wake.v1', enabled=False, scanInProgress=False,
                   lastScanEpoch=12, entries=[first, second, third, fourth], scanErrors=[])
        def make(value):
            return archive(None, extra=(('journal-v1.json', json.dumps(value)),))
        self.assertNotIn('journalSnapshotV1', audit(make(doc)))
        report = audit(make(doc), include_journal=True)
        snap = report['journalSnapshotV1']
        self.assertEqual(snap['state'], 'retained-summary')
        self.assertEqual(snap['restorePendingByJournalRule'], 2)
        self.assertEqual(snap['ownedByKind'], {'software': 1, 'devices': 1})
        self.assertEqual(snap['entriesWithRetainedError'], 1)
        self.assertEqual(snap['unownedRestoredByKindV1'], {'software': 1})
        self.assertIn('not a restore operation delta or causal link', snap['scope'])
        self.assertEqual(report['sameWriterObservations'], [])
        self.assertNotIn('sensitive-target', json.dumps(snap))
        self.assertNotIn('retained error', json.dumps(snap))
        self.assertNotIn('previously-restored', json.dumps(snap))
        self.assertEqual(audit(make(doc | {'enabled': True}), include_journal=True)
                         ['journalSnapshotV1']['restorePendingByJournalRule'], 1)
        self.assertEqual(audit(make(doc | {'entries': [first, first]}), include_journal=True)
                         ['journalSnapshotV1']['state'], 'unqualified-entry')
        self.assertEqual(audit(archive(None), include_journal=True)['journalSnapshotV1']['state'], 'not-retained')

    def test_writer_delay_and_original_bytes(self):
        armed = fact('static-wake-delay-armed', dict(delayMs=60000))
        history = fact('static-wake-scan-result', dict(ok=False), writerProcessCreation100ns='1200')
        unknown = fact('static-wake-scan-start', {}, writerPid=None)
        prefix = b'{"event":"other"}\n'
        summary = audit(archive(prefix + armed + unknown, history))
        obs, = summary['sameWriterObservations']
        self.assertEqual(obs['relativeToExportStartMs'], -100)
        self.assertEqual(obs['remainingDelayAtExportStartFromObservedTickMs'], 59900)
        self.assertEqual(obs['locator']['line'], 2)
        self.assertEqual(obs['locator']['byteOffset'], len(prefix))
        self.assertEqual(obs['locator']['rawLineSha256'], sha256(armed).hexdigest())
        self.assertEqual(summary['eventCounts']['other-writer'], {'static-wake-scan-result': 1})
        self.assertEqual(summary['eventCounts']['unknown-writer'], {'static-wake-scan-start': 1})

    def test_startup_screening_does_not_count_other_writers_or_late_export_as_a_failure(self):
        armed = fact('static-wake-delay-armed', dict(trigger='startup', delayMs=60000))
        history = fact('static-wake-scan-result', dict(ok=False, status=dict(
            phase='restore-pending', lastError='restore-pending: retry OFF before new scan',
            restorePending=1585)), writerProcessCreation100ns='1200')
        report = audit(archive(armed, history))
        self.assertEqual(report['scanResultsBlockedByRestore'],
                         {'same-writer': 0, 'other-writer': 1, 'unknown-writer': 0})
        review = report['sameWriterStartupScreeningV1']
        self.assertEqual(review['state'], 'export-started-during-observed-startup-delay')
        self.assertEqual(review['remainingAtExportStartMs'], 59900)
        elapsed = fact('static-wake-delay-armed', dict(trigger='startup', delayMs=100))
        self.assertEqual(audit(archive(elapsed))['sameWriterStartupScreeningV1']['state'], 'not-established')
        unknown = fact('static-wake-scan-result', dict(ok=False), writerPid=None)
        self.assertEqual(audit(archive(armed + unknown))['sameWriterStartupScreeningV1']['state'], 'not-established')

    def test_startup_screening_recognizes_a_direct_scan_result(self):
        key = 'sameWriterStartupScreeningV1'
        arm = fact('static-wake-delay-armed', dict(trigger='startup', generation=7, delayMs=60000))
        scan = dict(trigger='delayed-boot-or-confirmed-wake', generation=7)
        for ok in (True, False):
            with self.subTest(ok=ok):
                result = fact('static-wake-scan-result', dict(generation=7, ok=ok), observedTickMs=64000)
                raw = arm + fact('static-wake-scan-start', scan, observedTickMs=60916) + result
                review = audit(archive(raw))[key]
                self.assertEqual(review['state'], 'startup-scan-result-observed')
                self.assertIs(review['scanReportedOk'], ok)
                self.assertEqual(review['observedArmToScanMs'], 60016)
                self.assertEqual([loc['line'] for loc in review['locators']], [1, 2, 3])
        for details, tick in ((scan | {'trigger': 'manual'}, 60916), (scan | {'generation': 8}, 60916),
                              (scan, 60899), (scan, 64001)):
            with self.subTest(details=details, tick=tick):
                raw = arm + fact('static-wake-scan-start', details, observedTickMs=tick) + result
                self.assertEqual(audit(archive(raw))[key]['state'], 'not-established')
        raw = arm + fact('static-wake-scan-start', scan, observedTickMs=60916) + result
        self.assertEqual(audit(archive(raw + fact('static-wake-scan-result', {}, writerPid=None)))[key]['state'],
                         'not-established')

    def test_automatic_prerequisite_evidence_is_separate_from_scan_and_history(self):
        start = fact('static-wake-auto-restore-start', dict(trigger='scan-prerequisite', restorePending=1585))
        result = fact('static-wake-restore-result', dict(trigger='automatic-scan-prerequisite', ok=False,
                                                        status=dict(restorePending=1, failed=1)))
        skipped = fact('static-wake-auto-skipped', dict(reason='restore-prerequisite-failed', retry=False,
                                                       lastError='private target name'))
        manual = fact('static-wake-restore-result', dict(ok=True, status=dict(restorePending=0)))
        scan = fact('static-wake-scan-result', dict(ok=True), writerProcessCreation100ns='1200')
        summary = audit(archive(start + result + skipped + manual, scan))
        begin, failed, skip, unrelated = summary['sameWriterObservations']
        self.assertEqual((begin['trigger'], begin['restorePendingAtStart']), ('scan-prerequisite', 1585))
        self.assertEqual((failed['trigger'], failed['ok'], failed['statusCounts']['restorePending']),
                         ('automatic-scan-prerequisite', False, 1))
        self.assertEqual((skip['reason'], skip['retry']), ('restore-prerequisite-failed', False))
        self.assertNotIn('trigger', unrelated)
        self.assertEqual(summary['eventCounts']['other-writer'], {'static-wake-scan-result': 1})
        self.assertNotIn('private target name', json.dumps(summary))

    def test_worker_retirement_preserves_only_known_stage_values(self):
        summary = audit(archive(b'', b''.join(fact('static-wake-auto-skipped', dict(
            reason='worker-admission-retired', retry=False, stage=stage))
            for stage in ('before-status-read', 'after-status-read', 'private detail'))))
        before, after, unknown = summary['sameWriterObservations']
        self.assertEqual((before['stage'], after['stage']), ('before-status-read', 'after-status-read'))
        self.assertNotIn('stage', unknown)

    def test_retired_restore_reports_outcome_without_claiming_scan(self):
        event = 'static-wake-auto-skipped'
        summary = audit(archive(b'', b''.join(fact(event, dict(
            reason='restore-prerequisite-retired', retry=False, restoreReportedOk=value))
            for value in (True, False, 1))))
        success, failure, invalid = summary['sameWriterObservations']
        self.assertEqual(success['reason'], 'restore-prerequisite-retired')
        self.assertIs(success['restoreReportedOk'], True)
        self.assertIs(failure['restoreReportedOk'], False)
        self.assertNotIn('restoreReportedOk', invalid)

    def test_restore_failure_stages_absence_and_exact_counts(self):
        event = 'static-wake-restore-result'
        values = dict.fromkeys(STAGE_COUNTS, 0) | {'stop': 'none', 'write': 1, 'readback': 1}
        old = fact(event, dict(ok=False, status=dict(failed=2, restorePending=1585)))
        new = fact(event, dict(ok=False, restoreFailureStages=values), observedTickMs=1010)
        first, second = audit(archive(old + new))['sameWriterObservations']
        self.assertEqual(first['restoreFailureStages'], {'state': 'not-retained'})
        self.assertEqual(first['statusCounts'], {'failed': 2, 'restorePending': 1585})
        self.assertEqual(second['restoreFailureStages'], {'state': 'reported', 'values': values})
        self.assertEqual(second['relativeToExportStartMs'], 10)
        for invalid in (None, {}, values | {'write': True}, values | {'write': -1}, values | {'stop': 'unknown'}):
            with self.subTest(invalid=invalid):
                self.assertEqual(stages({'restoreFailureStages': invalid})['state'], 'invalid-or-unsupported')

    def test_bad_rows_and_locator_budget_are_visible(self):
        start = fact('static-wake-scan-start', {})
        broken, tail = b'{broken\n', start.rstrip(b'\n')
        with (patch('check_static_wake_field.MAX_LOCATORS', 1),
              patch('check_static_wake_field.MAX_WARNING_SAMPLES_PER_MEMBER', 1)):
            bundle = archive(start * 2 + tail, broken * 2, extra=(('nested/sleep-facts.log', broken),))
            summary = audit(bundle)
        self.assertEqual(summary['rowCounts']['unqualifiedRows'], 3)
        self.assertEqual(summary['sameWriterObservationsNotListed'], 1)
        self.assertEqual(summary['sameWriterObservations'][0]['locator']['line'], 1)
        previous, active = summary['lowParseWarningsV1']
        for view, name, count, line, offset, raw, reason in (
                (previous, 'sleep-facts.log.previous', 2, 1, 0, broken, 'invalid-json-or-shape'),
                (active, 'sleep-facts.log', 1, 3, len(start) * 2, tail, 'unterminated-row')):
            self.assertEqual(view['member'], name)
            self.assertEqual(view['rows'], count)
            self.assertEqual(view['reasons'], {reason: count})
            self.assertEqual(view['rowsWithoutSample'], count - 1)
            self.assertEqual(view['samples'], [dict(reason=reason, locator=dict(
                archiveSha256=sha256(bundle.getvalue()).hexdigest(), member=name, archiveEntryOccurrence=0,
                line=line, byteOffset=offset, byteLength=len(raw), rawLineSha256=sha256(raw).hexdigest(),
                spanIncludesLf=raw.endswith(b'\n')))])

    def test_oversized_rows_count_without_locator_and_do_not_hide_later_rows(self):
        huge, bad_utf8 = b'x' * MAX_LINE_BYTES + b'\n', b'\xff\n'
        valid = fact('static-wake-scan-start', {})
        report = audit(archive(huge + bad_utf8 + valid))
        warning, = report['lowParseWarningsV1']
        self.assertEqual(warning['reasons'], {'oversized-row': 1, 'invalid-utf8-row': 1})
        self.assertEqual(warning['rowsWithoutSample'], 1)
        sample, = warning['samples']
        self.assertEqual(sample['locator']['byteOffset'], len(huge))
        self.assertEqual(sample['locator']['rawLineSha256'], sha256(bad_utf8).hexdigest())
        obs, = report['sameWriterObservations']
        self.assertEqual(obs['locator']['byteOffset'], len(huge) + len(bad_utf8))

    def test_ambiguous_members_and_export_identity_rejected(self):
        with self.assertRaisesRegex(ValueError, 'duplicated or oversized member'):
            audit(archive(b'', duplicate=True))
        with self.assertRaisesRegex(ValueError, 'export writer'):
            audit(archive(b'', pid=43))

    def test_exported_root_rotations_stay_readable_without_active_member(self):
        armed = fact('static-wake-delay-armed', {'delayMs': 60000})
        scan = fact('static-wake-scan-result', {'ok': False})
        extra = (('sleep-facts.log.1', armed), ('sleep-facts.log.prev', scan),
                 ('nested/sleep-facts.log', scan), ('sleep-facts.log.2', scan))
        report = audit(archive(None, extra=extra))
        self.assertFalse(report['activeMemberPresent'])
        self.assertCountEqual(report['availableMembers'], ['sleep-facts.log.1', 'sleep-facts.log.prev'])
        self.assertEqual(report['rowCounts']['retainedRows'], 2)
        self.assertEqual({row['locator']['member'] for row in report['sameWriterObservations']},
                         set(report['availableMembers']))
        missing = audit(archive(None))
        self.assertFalse(missing['activeMemberPresent'])
        self.assertEqual(missing['availableMembers'], [])

    def test_static_wake_skip_cancel_and_pending_scan_are_distinct(self):
        data = b''.join((
            fact('static-wake-delay-armed', {'trigger': 'startup', 'delayMs': 60000}),
            fact('static-wake-delay-canceled', {'reason': 'timer-unavailable'}),
            fact('static-wake-auto-skipped', {'reason': 'worker-unavailable', 'retry': False}),
            fact('static-wake-auto-skipped', {'reason': 'unqualified arbitrary text', 'retry': 0}),
            fact('static-wake-scan-start', {'trigger': 'manual'}),
            fact('static-wake-scan-result', {'ok': False, 'status': {'phase': 'restore-pending',
                'lastError': 'restore-pending: retry OFF before new scan', 'restorePending': 1585}}),
        ))
        report = audit(archive(data))
        armed, canceled, skipped, unknown, start, result = report['sameWriterObservations']
        self.assertEqual(armed['trigger'], 'startup')
        self.assertEqual(canceled['reason'], 'timer-unavailable')
        self.assertEqual(skipped['reason'], 'worker-unavailable')
        self.assertIs(skipped['retry'], False)
        self.assertIsNone(unknown['reason'])
        self.assertNotIn('retry', unknown)
        self.assertEqual(start['trigger'], 'manual')
        self.assertEqual(result['reportedScanBlocker'], 'restore-pending')
        self.assertEqual(result['statusCounts']['restorePending'], 1585)
        self.assertEqual(report['eventCounts']['same-writer']['static-wake-auto-skipped'], 2)

    def test_cancel_reasons_preserve_known_source_and_legacy_label(self):
        reasons = ('coordinator-gate-closed', 'kernel-power-506', 'setting-off',
                   'manual-operation', 'sleep-setting-off-or-exit', 'arbitrary text')
        rows = b''.join(fact('static-wake-delay-canceled', {'reason': reason}, observedTickMs=900 + i)
                        for i, reason in enumerate(reasons))
        report = audit(archive(rows))
        self.assertEqual([row['reason'] for row in report['sameWriterObservations']],
                         [*reasons[:-1], None])

    def test_candidate_distinguishes_disk_running_and_export_identity(self):
        candidate = BytesIO()
        make_candidate(candidate)
        row = fact('static-wake-restore-result', {'ok': False})
        cases = (
            (lambda payload: payload, 'RUNNING_MARKER_MATCH', True),
            (lambda payload: payload | {'runningNativeBuild': payload['runningNativeBuild'] |
                                        {'compiledMarker': 'YMCC-NATIVE-BUILD:v1:' + 'a' * 64}},
             'RUNNING_MARKER_MISMATCH', False),
            (lambda payload: payload | {'exportOperation': payload['exportOperation'] | {'id': '42-1000-2'}},
             'EXPORT_OPERATION_NOT_BOUND', False),
        )
        for transform, running_state, match in cases:
            with self.subTest(running_state=running_state):
                report = audit(archive(row, manifest_suffix=disk_metadata(), running=transform), candidate_path=candidate)
                build = report['buildComparisonV1']
                self.assertEqual(build['state'], 'EXPORT_DISK_MATCH')
                self.assertEqual(build['runningMarker']['state'], running_state)
                self.assertIs(build['candidateBuildIdentitiesMatch'], match)
                self.assertFalse(build['loadedImageProven'])
                self.assertEqual(len(report['sameWriterObservations']), 1)
        ambiguous = audit(archive(row, manifest_suffix=disk_metadata() * 2, running=lambda payload: payload),
                          candidate_path=candidate)['buildComparisonV1']
        self.assertEqual(ambiguous['state'], 'AMBIGUOUS_EXPORT_NATIVE_METADATA')
        self.assertFalse(ambiguous['candidateBuildIdentitiesMatch'])

    def test_candidate_receipt_binds_the_exact_zip_before_comparing_logs(self):
        candidate = BytesIO()
        make_candidate(candidate)
        identity = candidate_native(candidate)
        proof = {key: identity[key] for key in ('zipBytes', 'zipSha256', 'nativeBuildId',
                                                 'exportBuildId', 'sourceTreeSha256')}
        proof.update(status='LOCAL_TESTEXPORT_VERIFIED', candidate=78, formalRelease=False,
                     nativeExeSha256=identity['nativeSha256'])
        row = fact('static-wake-restore-result', {'ok': False})
        logs = archive(row, manifest_suffix=disk_metadata(), running=lambda payload: payload)
        def receipt(values):
            return BytesIO(json.dumps(values).encode())
        build = audit(logs, candidate_path=candidate, candidate_receipt_path=receipt(proof))['buildComparisonV1']
        self.assertTrue(build['candidateBuildIdentitiesMatch'])
        self.assertEqual(build['candidateVerification']['state'], 'VERIFIED_LOCAL_PACKAGE_MATCH')
        self.assertEqual(build['candidateVerification']['candidate'], 78)
        with self.assertRaisesRegex(ValueError, 'does not match'):
            audit(logs, candidate_path=candidate, candidate_receipt_path=receipt(proof | {'zipSha256': 'a' * 64}))
        with self.assertRaisesRegex(ValueError, 'requires candidate ZIP'):
            audit(logs, candidate_receipt_path=receipt(proof))

    def test_journal_security_distinguishes_read_rejection_and_legacy(self):
        cases = (
            ('journal-load: journal-directory-security-read:5',
             dict(operation='load', target='directory', state='read-failed', windowsError=5)),
            ('journal-persist: journal-file-security-rejected',
             dict(operation='persist', target='file', state='rejected')),
            ('journal-load: journal-file-owner-or-ACL-untrusted',
             dict(operation='load', target='file', state='legacy-undifferentiated')),
            ('journal-load: journal-directory-security-read:0', None),
            ('journal-load: journal-directory-security-read:4294967296', None),
            ('journal-load: journal-directory-security-read:5 private path', None),
        )
        rows = b''.join(fact('static-wake-restore-result', dict(ok=False, status={'lastError': error}))
                        for error, _ in cases)
        rows += fact('static-wake-scan-result', dict(ok=True, status={'lastError': cases[0][0]}))
        observations = audit(archive(rows))['sameWriterObservations']
        self.assertEqual([row.get('reportedJournalSecurity') for row in observations],
                         [result for _, result in cases] + [None])
        self.assertNotIn('private path', json.dumps(observations))

    def test_status_reasons_do_not_invent_stages_or_expose_exception_text(self):
        cases = (
            ('power-admission-retired', 'power-admission-retired'),
            ('static-wake-operation-busy', 'operation-busy'),
            ('machine-journal-owner-lock-unavailable', 'machine-owner-lock-unavailable'),
            ('operation-deadline-180s', 'operation-deadline'),
            ('static-wake-exception: private target detail', 'execution-exception'),
            ('restore-read: private target detail', None),
            (['malformed'], None),
        )
        rows = b''.join(fact('static-wake-restore-result', dict(ok=False, status={'lastError': error}))
                        for error, _ in cases)
        rows += fact('static-wake-restore-result', dict(ok=True, status={'lastError': 'power-admission-retired'}))
        review = audit(archive(rows))['sameWriterObservations']
        self.assertEqual([row.get('reportedStatusErrorTag') for row in review],
                         [tag for _, tag in cases] + [None])
        self.assertTrue(all(row['restoreFailureStages'] == {'state': 'not-retained'} for row in review))
        self.assertNotIn('private target detail', json.dumps(review))


if __name__ == '__main__':
    unittest.main()
