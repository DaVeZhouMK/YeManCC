import hashlib
import json
import os
import subprocess
from pathlib import Path
import sys
import unittest
from zipfile import ZipFile

sys.dont_write_bytecode = True
if __name__ == '__main__':  # Bundled isolated Python omits the script directory.
    sys.path.insert(0, str(Path(__file__).absolute().parent))
from fixtures.sleep_residency.output_scope import bind_output_environment, fixture_temporary_directory

from sleep_kernel_journal_clock_audit import (
    CLOCK_SCOPE, MAX_BROADCAST_EXAMPLES, OBSERVATION_SCOPE, event_id,
    observe_broadcast_receipt, observe_clocks, observe_journal_power, observe_original_event, review,
)
from sleep_field_retry_audit import audit
from verify_log_line_locator import verify_line


OP = dict(schema=1, id='37-400-1', ordinal='1', startedTickMs='400', writerPid=37,
          writerProcessCreation100ns='134411627182416114', scope='admitted-ordinary-log-export;diagnostic-correlation-only')


def fact(seq=7, **changes):
    value = dict(writerPid=37, writerProcessCreation100ns=OP['writerProcessCreation100ns'], writerSequence=seq,
                 event='kernel-power', details=dict(eventId=506, reason=12, fileTime='2026-12-06 15:48:30.251'),
                 factSchemaVersion=2, clockScope=CLOCK_SCOPE, observationScope=OBSERVATION_SCOPE,
                 time='2026-12-06 15:48:31.257', timestampLocal='2026-12-06T15:48:31.257+08:00',
                 timestampUtc='2026-12-06T07:48:31.257Z', utcOffsetMinutes=480, utcEpochMs=1796543311257)
    return dict(value, **changes)


def broadcast(seq=20, observed=1156, source='callback', **detail):
    return fact(seq, event='power-broadcast', observedTickMs=observed,
                details=dict(dict(code=18, receiptSequence=seq, receiptTickMs=1000, receiptSource=source), **detail))


def line(x):
    return json.dumps(x, separators=(',', ':')).encode() + b'\n'


class KernelJournalClockTests(unittest.TestCase):
    def test_direct_cli_from_owned_directory_matches_read_only_api(self):
        tools = Path(__file__).absolute().parent
        with fixture_temporary_directory(tools.parent, prefix='ymcc-kernel-clock-') as work:
            archive = Path(work) / 'fixture.zip'
            with ZipFile(archive, 'w') as z:
                z.writestr('YeManCC-export-manifest.txt', f'processId=37\nexportOperation={json.dumps(OP)}\n')
                z.writestr('sleep-facts.log', line(fact()) + line(broadcast(8)))
            before = archive.read_bytes()
            env = os.environ.copy()
            bind_output_environment(archive.parent, env)
            cases = (('sleep_kernel_journal_clock_audit.py', ['--broadcast-receipts'],
                      review(archive, include_broadcast_receipts=True)),
                     ('sleep_field_retry_audit.py', [], audit(archive)))
            for script, flags, expected in cases:
                with self.subTest(script=script):
                    # No -B or PYTHONPATH workaround: the CLI itself must not write caches
                    # and must find its adjacent modules under the isolated interpreter.
                    result = subprocess.run([sys.executable, str(tools/script), str(archive), *flags],
                                            env=env, cwd=work, capture_output=True, text=True,
                                            encoding='utf-8', timeout=30)
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertEqual(json.loads(result.stdout), expected)
            self.assertEqual(list(archive.parent.iterdir()), [archive])
            self.assertEqual(archive.read_bytes(), before)

    def test_millisecond_wall_labels_are_not_a_latency_or_physical_claim(self):
        self.assertEqual(observe_clocks(fact())['journalMinusOriginalWallLabelMs'], 1006)
        later = fact(details=dict(eventId=506, reason=12, fileTime='2026-12-06 15:48:32.251'))
        self.assertEqual(observe_clocks(later)['state'], 'original-wall-label-after-record-wall-label')
        self.assertIsNone(event_id(fact(event='kernel-power-506', details=dict(eventId=507))))
        self.assertIsNone(event_id(fact(details=dict(eventId='506'))))

    def test_bad_clock_evidence_does_not_invent_wall_differences(self):
        for mutation, state in (
                ({'clockScope': 'unknown'}, 'unsupported-clock-contract'),
                ({'details': dict(fileTime='2026-02-30 15:48:30.251')}, 'original-event-local-time-unreported-or-invalid'),
                ({'utcEpochMs': 1796543311258}, 'journal-wall-clock-conflicting'),
                ({'utcOffsetMinutes': 10**20}, 'journal-wall-clock-unreported-or-invalid'),
                ({'timestampLocal': '2026-12-06T15:48:31.257+07:60'}, 'journal-wall-clock-unreported-or-invalid'),
                ({'time': '2026-12-06 15:48:30.251'}, 'journal-wall-clock-conflicting')):
            with self.subTest(mutation=mutation):
                result = observe_clocks(fact(**mutation))
                self.assertEqual(result['state'], state)
                self.assertNotIn('journalMinusOriginalWallLabelMs', result)

    def test_explicit_invalid_filetime_is_not_replaced_by_legacy_wall_label(self):
        self.assertEqual(observe_original_event(fact())['state'], 'legacy-no-original-filetime')
        for value in (None, 134414867754432831, True, '0', '01', ' 10', '18446744073709551616'):
            row = fact()
            row['details']['originalFileTime100ns'] = value
            expected = 'original-filetime-not-admitted-at-ingress' if value is None else 'malformed-original-filetime'
            with self.subTest(value=value):
                self.assertEqual(observe_original_event(row), {'state': expected})
                self.assertEqual(observe_clocks(row), {'state': expected})

    def test_same_millisecond_original_order_survives_reverse_receipt_order(self):
        with fixture_temporary_directory(Path(__file__).absolute().parents[1], prefix='ymcc-kernel-clock-') as work:
            path = Path(work) / 'fixture.zip'
            label = '2026-12-06 15:48:30.251'
            entry = fact(10, event='kernel-power-506', details=dict(reason=28, fileTime=label,
                originalFileTime100ns='134414867754432831', bootId=1, scenarioInstanceIdV2=3,
                entryAdmission='control-suspend'))
            exit = fact(11, details=dict(eventId=507, reason=28, fileTime=label,
                originalFileTime100ns='134414867754430513'))
            with ZipFile(path,'w') as z:
                z.writestr('YeManCC-export-manifest.txt',f'processId=37\nexportOperation={json.dumps(OP)}\n')
                z.writestr('sleep-facts.log',line(entry)+line(exit))
            result = review(path)
            self.assertEqual(result['retainedOriginalEventByState'], {'reported-original-filetime': 2})
            a, b = result['examples']
            self.assertEqual(a['clock']['originalEventLocalLabel'], b['clock']['originalEventLocalLabel'])
            self.assertEqual(int(a['originalEvent']['fileTime100ns'])-int(b['originalEvent']['fileTime100ns']), 2318)
            self.assertEqual(a['originalEvent']['bootId'], '1')
            self.assertEqual(a['originalEvent']['scenarioInstanceIdV2'], '3')
            self.assertEqual(a['originalEvent']['entryAdmission'], 'control-suspend')
            self.assertNotIn('entryAdmission', b['originalEvent'])
            self.assertFalse(result['matchedOriginalEventsCounted'] or result['independentWindowsEventProven'])

    def test_admission_is_only_reported_not_inferred(self):
        row = fact(event='kernel-power-506', details=dict(reason=12, originalFileTime100ns='134414867754432831'))
        self.assertNotIn('entryAdmission', observe_original_event(row))
        row['details']['entryAdmission'] = {'unrecognized': True}
        self.assertNotIn('entryAdmission', observe_original_event(row))
        row['details']['entryAdmission'] = 'display-only'
        self.assertEqual(observe_original_event(row)['entryAdmission'], 'display-only')

    def test_exact_rows_wrong_writer_and_conflicting_sequence(self):
        with fixture_temporary_directory(Path(__file__).absolute().parents[1], prefix='ymcc-kernel-clock-') as work:
            path = Path(work) / 'fixture.zip'
            previous = line(fact()) + line(fact(8))
            root = line(fact()) + line(fact(8,event='unrelated-but-same-seq')) + line(fact(9,writerProcessCreation100ns='42'))
            root += line(fact(10, details=dict(eventId=506, reason=12,
                fileTime='2026-12-06 15:48:30.251', sharedPowerAtJournalRead=dict(known=False))))
            root += line(fact(11)).removesuffix(b'\n')
            with ZipFile(path,'w') as z:
                z.writestr('YeManCC-export-manifest.txt',f'processId=37\nexportOperation={json.dumps(OP)}\n')
                z.writestr('sleep-facts.log.previous', previous)
                z.writestr('sleep-facts.log', root)
            x = review(path)
            self.assertEqual(x['archiveSha256'],hashlib.sha256(path.read_bytes()).hexdigest())
            self.assertFalse(x['physicalSleepOrFanOutcomeProven'] or x['matchedOriginalEventsCounted'])
            self.assertEqual(x['excluded'],dict(otherOrUnknownWriterRows=1,unqualifiedSequenceOrLineRows=1,conflictingSequences=1))
            self.assertEqual([(w['writerSequence'],w['duplicatePhysicalCopies']) for w in x['examples']],[(7,1),(10,0)])
            self.assertEqual(x['retainedJournalPowerByState'], {'unavailable-at-read': 1, 'unreported': 1})
            self.assertEqual(x['examples'][-1]['sharedPowerAtJournalRead'], {'state': 'unavailable-at-read'})
            for item in x['examples']:
                l=item['locator']
                verified=verify_line(path,l['archiveSha256'],l['member'],l['archiveEntryOccurrence'],l['line'],
                                     l['byteOffset'],l['byteLength'],l['rawLineSha256'])
                self.assertEqual(verified['state'],'verified-line-bytes')


    def test_journal_power_preserves_the_read_point_and_rejects_invalid_values(self):
        def row(value):
            item = fact()
            item['details']['sharedPowerAtJournalRead'] = value
            return item

        power = dict(known=True, generation=12, publicationRevision=8, observedNotificationSequence=7,
                     suspendSerial=1, phase=0, hardwareWritesAllowed=True, notificationPending=False)
        expected = {key: value for key, value in power.items() if key != 'known'}
        self.assertEqual(observe_journal_power(row(power)), dict(state='reported-at-journal-read', **expected))
        self.assertEqual(observe_journal_power(fact()), dict(state='unreported'))
        self.assertEqual(observe_journal_power(row(dict(known=False))), dict(state='unavailable-at-read'))
        for invalid in (None, dict(known=0), dict(power, known=1), dict(power, phase=True),
                        dict(power, generation=0), dict(power, notificationPending=0),
                        dict(power, observedNotificationSequence=2**64)):
            with self.subTest(invalid=invalid):
                self.assertEqual(observe_journal_power(row(invalid)), dict(state='malformed'))

    def test_broadcast_monotonic_contract(self):
        self.assertEqual(observe_broadcast_receipt(broadcast())['journalMinusReceiptTickMs'], 156)
        self.assertEqual(observe_broadcast_receipt(broadcast(observed=1000, source='window'))['journalMinusReceiptTickMs'], 0)
        for row, state in (
                (broadcast(observed=999), 'journal-tick-before-receipt-tick'),
                (broadcast(observed=None), 'receipt-fields-unreported-or-invalid'),
                (broadcast(observed=True), 'receipt-fields-unreported-or-invalid'),
                (broadcast(code=True), 'receipt-fields-unreported-or-invalid'),
                (broadcast(receiptSequence=0), 'receipt-fields-unreported-or-invalid'),
                (broadcast(receiptTickMs='1000'), 'receipt-fields-unreported-or-invalid'),
                (broadcast(receiptTickMs=2**64), 'receipt-fields-unreported-or-invalid'),
                (broadcast(source='other'), 'receipt-fields-unreported-or-invalid'),
                (dict(broadcast(), details=[]), 'receipt-fields-unreported-or-invalid'),
                (dict(broadcast(), observationScope='other'), 'unsupported-clock-contract')):
            with self.subTest(row=row):
                result = observe_broadcast_receipt(row)
                self.assertEqual(result['state'], state)
                self.assertNotIn('journalMinusReceiptTickMs', result)

    def test_broadcast_is_optional_independently_bounded_and_line_bound(self):
        start = 100
        rows = [line(broadcast(i)) for i in range(start, start + MAX_BROADCAST_EXAMPLES + 2)]
        with fixture_temporary_directory(Path(__file__).absolute().parents[1], prefix='ymcc-kernel-clock-') as work:
            path = Path(work) / 'fixture.zip'
            previous = rows[-1] + line(broadcast(50)) + line(fact(51))
            root = (b''.join(rows) + line(fact()) + line(fact(50, event='unrelated')) +
                    line(broadcast(51)) + line(dict(broadcast(52), writerPid=38)) +
                    line(broadcast(53)).removesuffix(b'\n'))
            with ZipFile(path, 'w') as z:
                z.writestr('YeManCC-export-manifest.txt', f'processId=37\nexportOperation={json.dumps(OP)}\n')
                z.writestr('sleep-facts.log.previous', previous)
                z.writestr('sleep-facts.log', root)
            default = review(path)
            self.assertNotIn('broadcastReceipts', default)
            both = review(path, include_broadcast_receipts=True)
            report = both.pop('broadcastReceipts')
            self.assertEqual(both, default)
            self.assertEqual([w['writerSequence'] for w in default['examples']], [7])
            self.assertEqual(default['excluded'], dict(conflictingSequences=1))
            self.assertEqual(report['excluded'], dict(otherOrUnknownWriterRows=1,
                                                     unqualifiedSequenceOrLineRows=1, conflictingSequences=2))
            self.assertEqual(report['retainedRowsByState'], {'reported-monotonic-ticks-compared': len(rows)})
            self.assertEqual(report['examplesOmitted'], 2)
            self.assertEqual([w['writerSequence'] for w in report['examples']], list(range(start+2, start+len(rows))))
            self.assertEqual(report['examples'][-1]['duplicatePhysicalCopies'], 1)
            self.assertFalse(any(report[k] for k in ('osNotificationLatencyProven', 'handlerDurationProven',
                                                    'physicalOutcomeProven')))
            for item in report['examples']:
                l = item['locator']
                verified = verify_line(path, l['archiveSha256'], l['member'], l['archiveEntryOccurrence'], l['line'],
                                       l['byteOffset'], l['byteLength'], l['rawLineSha256'])
                self.assertEqual(verified['state'], 'verified-line-bytes')


if __name__ == '__main__':
    unittest.main()
