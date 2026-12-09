import json
from pathlib import Path
import unittest

from fixtures.sleep_residency.output_scope import fixture_temporary_directory
from zipfile import ZipFile

from log_lane_audit import CrossArchiveExportTerminals, audit_zip, link_windows_deadline_wall, windows_report_wall_assessment
from verify_log_decision_summary import verify_native_export_terminal_coverage


class WindowsQueryCopyConflictTest(unittest.TestCase):
    def test_cohort_exclusion_is_replayed_from_both_original_receipts(self):
        operation = dict(schema=1, id='7-100-1', writerPid=7, writerProcessCreation100ns='10', ordinal='1',
                         startedTickMs='100', scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        query = dict(schema='ymcc.sleep-export-diagnostics.v1', diagnostic='WindowsSystemPowerReport',
                     status='UNKNOWN', reason='query-not-completed-successfully', reportAvailable=False,
                     queryAttempts=1, timeoutMs=10000,
                     query=dict(ran=True, completion='deadline', elapsedMs=10015, exitCode=1460, win32Error=0))
        with fixture_temporary_directory(Path(__file__).absolute().parents[1], prefix='ymcc-windows-query-') as folder:
            paths = [Path(folder) / f'{elapsed}.zip' for elapsed in (10016, 10015)]
            for path, elapsed in zip(paths, (10016, 10015)):
                with ZipFile(path, 'w') as bundle:
                    bundle.writestr('log-export-availability.json',
                                    json.dumps(dict(exportOperation=operation, windowsSleepDiagnostics=query)))
                    bundle.writestr('windows-systempowerreport-{12345678-1234-ABCD-5678-123456789ABC}.json',
                                    json.dumps(dict(query, query=dict(query['query'], elapsedMs=elapsed))))
            archives = [audit_zip(path, {'baseEvents': []}) for path in paths]
            cross = CrossArchiveExportTerminals().evidence(archives)
            report = dict(archives=archives, ordinaryExportProjectionVersion=10, crossArchiveOrdinaryExports=cross)
            cohort = cross['windowsQueryCohort']
            self.assertEqual(cohort['excludedArchives'], {'windows-query-receipt-copies-conflict': 1})
            self.assertEqual(cohort['counts'], {'capture-deadline': 1})
            self.assertEqual(cohort['operations'][0]['archiveSha256Witnesses'], [archives[1]['zipSha256']])
            conflict, good = (receipt['resultAssessment']['windowsReportWall'] for receipt in cross['receipts'])
            self.assertEqual((conflict['queryOutcome'], conflict['timingState']),
                             ('conflicting-receipt-copies', 'conflicting-evidence'))
            self.assertEqual(good['queryOutcome'], 'reported-capture-deadline')
            wall_input = dict(windowsQueryOutcome='reported-capture-deadline',
                              completedWallLowerBoundComparison=dict(checkpointOnly=dict(
                                  reportJoinMs=10000, lowerBoundMs=11000)))
            walls = [windows_report_wall_assessment(dict(wall_input, windowsQueryReceiptCopiesConflict=flag),
                                                     dict(state='checkpoint-only')) for flag in (True, False)]
            link_windows_deadline_wall([dict(operation=operation, resultAssessment=dict(windowsReportWall=wall))
                                        for wall in walls], cohort)
            self.assertNotIn('sameOperationCaptureDeadline', walls[0])
            self.assertEqual(walls[1]['sameOperationCaptureDeadline']['queryElapsedMs'], 10015)
            check = verify_native_export_terminal_coverage(report, paths)
            self.assertEqual(check['state'], 'verified')
            self.assertEqual(check['windowsQueryCohortVerification']['excludedArchives'], cohort['excludedArchives'])
            conflict['queryOutcome'] = good['queryOutcome']
            check = verify_native_export_terminal_coverage(report, paths)
            self.assertEqual(check['state'], 'incomplete-or-mismatch')
            self.assertTrue(check['windowsQueryCohortVerification']['wallAssessmentMismatches'])
            conflict['queryOutcome'] = 'conflicting-receipt-copies'
            cohort['excludedArchives'].clear()
            check = verify_native_export_terminal_coverage(report, paths)
            self.assertEqual(check['state'], 'incomplete-or-mismatch')
            self.assertIn('excludedArchives', check['windowsQueryCohortVerification']['mismatchedFields'])


if __name__ == '__main__':
    unittest.main()
