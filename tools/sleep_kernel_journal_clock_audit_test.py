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
    observe_broadcast_receipt, observe_clocks, review,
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

    def test_exact_rows_wrong_writer_and_conflicting_sequence(self):
        with fixture_temporary_directory(Path(__file__).absolute().parents[1], prefix='ymcc-kernel-clock-') as work:
            path = Path(work) / 'fixture.zip'
            previous = line(fact()) + line(fact(8))
            root = line(fact()) + line(fact(8,event='unrelated-but-same-seq')) + line(fact(9,writerProcessCreation100ns='42'))
            root += line(fact(10,event='kernel-power-506',details=dict(reason=12,fileTime='2026-12-06 15:48:30.251')))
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
            for item in x['examples']:
                l=item['locator']
                verified=verify_line(path,l['archiveSha256'],l['member'],l['archiveEntryOccurrence'],l['line'],
                                     l['byteOffset'],l['byteLength'],l['rawLineSha256'])
                self.assertEqual(verified['state'],'verified-line-bytes')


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
