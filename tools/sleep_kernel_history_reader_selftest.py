import hashlib
import json
from io import BytesIO
import unittest
from zipfile import ZipFile

from sleep_kernel_history_reader import MEMBER, NS, PROVIDER, read_archive


def xml(event_id, record, fields=(), *, time="2026-11-19T02:07:24.5820001Z", computer="TEST-PC"):
    payload = ''.join(f'<Data Name="{name}">{value}</Data>' for name, value in fields)
    return (f'<Event xmlns="{NS["e"]}"><System><Provider Name="{PROVIDER}"/>'
            f'<EventID>{event_id}</EventID><EventRecordID>{record}</EventRecordID>'
            f'<TimeCreated SystemTime="{time}"/>'
            f'<Channel>System</Channel><Computer>{computer}</Computer></System>'
            f'<EventData>{payload}</EventData></Event>')


class KernelHistoryReaderTests(unittest.TestCase):
    def run_zip(self, rows=None, capture_status='events-collected', exhausted=True):
        payload = {} if rows is None else {'windowsKernelPowerHistory': {
            'schemaVersion': 1, 'provider': PROVIDER, 'channel': 'System', 'lookbackMs': 10800000,
            'queryExhausted': exhausted, 'status': capture_status, 'events': [{'xml': text} for text in rows],
        }}
        with BytesIO() as stream:
            with ZipFile(stream, 'w') as archive:
                archive.writestr(MEMBER, json.dumps(payload))
            stream.seek(0)
            result = read_archive(stream)
        self.assertIsNone(result['archive'])
        self.assertFalse(result['automaticRepairAuthorized'])
        self.assertFalse(result['requestAttributionProven'])
        self.assertFalse(result['completeWindowsCoverageProven'])
        return result

    def test_confirmed_entry_and_explicit_no_entry_do_not_depend_on_drips(self):
        # Sleep interval from the retained Win5 R21 field projection; XML envelope is synthetic.
        entered = [('SleepEntered', 'true'), ('SleepDurationInUs', '670890398'),
                   ('IsCsSessionInProgressOnExit', 'false'), ('ScenarioInstanceIdV2', '9007199254740993')]
        no_entry = [('SleepEntered', 'false'), ('SleepDurationInUs', '0'), ('IsCsSessionInProgressOnExit', '0')]
        rows = [xml(507, 102, entered), xml(507, 101, entered + [('SleepHwDripsResidencyInUs', '0')]),
                xml(507, 100, no_entry)]
        result = self.run_zip(rows)
        self.assertEqual(result['windowsExitStages'], {'entered': 2, 'not-entered': 1})
        first = result['events'][0]
        self.assertEqual(first['recordId'], '102')
        self.assertEqual(first['timeUtc'], '2026-11-19T02:07:24.5820001Z')
        self.assertEqual(first['xml'], rows[0])
        self.assertEqual(first['xmlSha256'], hashlib.sha256(rows[0].encode()).hexdigest())
        self.assertEqual(first['scenarioInstanceIdV2'], '9007199254740993')

    def test_missing_or_conflicting_stage_fields_are_indeterminate(self):
        closed = [('IsCsSessionInProgressOnExit', 'false')]
        rows = [xml(507, 99, closed + [('SleepDurationInUs', '0')]),
                xml(507, 98, closed + [('SleepDurationInUs', '0'), ('SleepEntered', 'true')]),
                xml(507, 97, closed + [('SleepDurationInUs', '0'), ('SleepEntered', 'false'), ('SleepEntered', 'true')]),
                xml(507, 96, [('IsCsSessionInProgressOnExit', '1'), ('SleepDurationInUs', '0'), ('SleepEntered', 'false')])]
        result = self.run_zip(rows)
        self.assertEqual(result['windowsExitStages'], {'unknown': 4})
        self.assertEqual(result['events'][2]['duplicateFields'], ['SleepEntered'])

    def test_missing_truncated_or_discarded_history_does_not_assign_an_outcome(self):
        self.assertEqual(self.run_zip()['status'], 'raw-history-absent')
        self.assertEqual(self.run_zip([], 'no-matching-records')['windowsExitStages'], {})
        rows = [xml(506, 91), xml(187, 90)]
        result = self.run_zip(rows, 'checkpoint-budget-reached', False)
        self.assertEqual(result['captureStatus'], 'checkpoint-budget-reached')
        self.assertFalse(result['queryExhausted'])
        self.assertEqual(result['windowsExitStages'], {})
        self.assertEqual(self.run_zip(rows, 'export-power-observation-changed')['events'], [])

    def test_contradictory_capture_cannot_supply_events_or_stages(self):
        row = xml(507, 2, [('SleepEntered', 'false'), ('SleepDurationInUs', '0'),
                           ('IsCsSessionInProgressOnExit', 'false')])
        for status, exhausted, rows in [
            ('query-failed', False, [row]), ('no-matching-records', True, [row]),
            ('unknown-control-status', False, [row]), ('event-limit-reached', False, [row]),
            ('checkpoint-budget-reached', True, [row]), ('events-collected', False, [row]),
            ('events-collected', True, []), ('events-collected', 1, [row]),
        ]:
            with self.subTest(status=status, exhausted=exhausted):
                result = self.run_zip(rows, status, exhausted)
                self.assertEqual(result['status'], 'invalid-history')
                self.assertEqual(result['error'], 'capture-state-contradiction')
                self.assertEqual(result['events'], [])
                self.assertFalse(result['queryExhausted'])
                self.assertNotIn('windowsExitStages', result)
        interrupted = self.run_zip([row], 'next-failed', False)
        self.assertEqual(interrupted['windowsExitStages'], {'not-entered': 1})
        self.assertFalse(interrupted['queryExhausted'])
        self.assertEqual(self.run_zip([], 'query-failed', False)['status'], 'no-raw-events')

    def test_display_only_accounting_requires_two_explicit_unique_zero_drips(self):
        base = [('SleepEntered', 'false'), ('SleepDurationInUs', '0'),
                ('IsCsSessionInProgressOnExit', 'false'), ('DurationInUs', '12000000'),
                ('ScreenOffDurationInUs', '11000000')]
        zero = [('DripsResidencyInUs', '0'), ('HwDripsResidencyInUs', '0')]
        controls = [
            (base + zero, 'explicit-zero-drips'),
            (base + zero[:1], 'missing-or-invalid-drips'),
            (base + zero + zero[:1], 'missing-or-invalid-drips'),
            (base + zero[:1] + [('HwDripsResidencyInUs', 'unknown')], 'missing-or-invalid-drips'),
            (base + [('DripsResidencyInUs', '1')], 'nonzero-drips'),
            (base + [('SleepSwDripsResidencyInUs', '0'), ('SleepHwDripsResidencyInUs', '0')],
             'missing-or-invalid-drips'),
            ([(key, '1' if key == 'ScreenOffDurationInUs' else value) for key, value in base] + zero, None),
        ]
        rows = [xml(507, i, fields) for i, (fields, _) in enumerate(controls, 1)]
        result = self.run_zip(rows)
        for decoded, (_, state) in zip(result['events'], controls):
            with self.subTest(state=state, record=decoded['recordId']):
                expected = {'state': state, 'scope': 'closed-507-counters-only'} if state else None
                self.assertEqual(decoded.get('displayOnlyAccounting'), expected)
        # Reported SleepEntered stays distinct from the counter consistency and from decisions.
        self.assertEqual(result['windowsExitStages'], {'not-entered': len(rows)})
        self.assertEqual(result['modernStandbyPairs'], [])

    def test_malformed_or_wrong_provider_cannot_supply_a_stage(self):
        rows = [xml(507, 88).replace(PROVIDER, 'OtherProvider'), '<not-xml',
                '<!DOCTYPE x [<!ENTITY entity "text">]>' + xml(507, 87)]
        result = self.run_zip(rows)
        self.assertEqual(result['status'], 'event-decode-errors')
        self.assertEqual(result['invalidEvents'], 3)
        self.assertEqual(result['windowsExitStages'], {})


    def test_ambiguous_or_untimed_envelopes_cannot_supply_stage_or_pair(self):
        identity = [('BootId', '1'), ('ScenarioInstanceIdV2', '7')]
        start = xml(506, 1, identity, time='2026-11-19T02:08:00Z')
        detail = identity + [('Reason', '1'), ('SleepEntered', 'true'), ('SleepDurationInUs', '800000'),
                             ('DurationInUs', '900000'), ('IsCsSessionInProgressOnExit', 'false')]
        end = xml(507, 2, detail, time='2026-11-19T02:08:01Z')
        self.assertEqual(len(self.run_zip([start, end])['modernStandbyPairs']), 1)
        for original, suffix in [
            ('</Channel>', '<Channel>Application</Channel>'),
            ('</EventID>', '<EventID>506</EventID>'),
            ('</EventRecordID>', '<EventRecordID>3</EventRecordID>'),
            ('</Computer>', '<Computer>OTHER</Computer>'),
            ('<Provider Name="Microsoft-Windows-Kernel-Power"/>', '<Provider Name="Other"/>'),
            ('<TimeCreated SystemTime="2026-11-19T02:08:01Z"/>', '<TimeCreated SystemTime="2026-11-19T02:08:02Z"/>'),
            ('</EventData>', '<EventData/>'),
            ('</System>', '<System/>'),
            ('2026-11-19T02:08:01Z', ''),
        ]:
            with self.subTest(original=original, suffix=suffix):
                invalid = (end.replace(original, original + suffix) if suffix else
                           end.replace(original, '2026-02-30T02:08:01Z'))
                result = self.run_zip([start, invalid])
                self.assertEqual(result['status'], 'event-decode-errors')
                self.assertEqual(result['modernStandbyPairs'], [])
                self.assertEqual(result['windowsExitStages'], {})
                self.assertEqual(result['events'][1]['xmlSha256'], hashlib.sha256(invalid.encode()).hexdigest())

    def test_s3_and_s4_pair_only_as_windows_record_intervals(self):
        def event(event_id, record, state, tick):
            return xml(event_id, record, [('TargetState', str(state)), ('EffectiveState', str(state))],
                       time=f'2026-11-19T02:07:24.582000{tick}Z')
        rows = [event(107, 8, 5, 9), event(42, 7, 5, 5), event(107, 5, 4, 3), event(42, 3, 4, 1)]
        result = self.run_zip(rows, 'checkpoint-budget-reached', False)
        self.assertFalse(result['queryExhausted'])
        self.assertEqual(result['windowsExitStages'], {})
        s3, s4 = result['classicSleepPairs']
        self.assertEqual((s3['reportedMode'], s4['reportedMode']), ('S3', 'S4'))
        self.assertEqual((s3['windowsEventInterval100ns'], s4['windowsEventInterval100ns']), ('2', '4'))
        self.assertEqual(s3['entry']['recordId'], '3')
        self.assertEqual(s3['resume']['xmlSha256'], hashlib.sha256(rows[2].encode()).hexdigest())
        self.assertIn('not-button-to-entry', result['classicPairScope'])

    def test_s0_pair_keeps_three_windows_metrics_separate(self):
        identity = [('BootId', '1'), ('ScenarioInstanceIdV2', '9007199254740993')]
        entry = xml(506, 10, identity + [('Reason', '1')], time='2026-11-19T02:08:00.0000001Z')
        exit_fields = identity + [('ScenarioInstanceId', '9007199254740995'), ('Reason', '1'),
                                  ('IsCsSessionInProgressOnExit', 'false'), ('SleepEntered', 'true'),
                                  ('DurationInUs', '100000000'), ('SleepDurationInUs', '99900000'),
                                  ('FirstDripsEntryInUs', '65500000')]
        exit = xml(507, 12, exit_fields, time='2026-11-19T02:09:41.0000002Z')
        result = self.run_zip([exit, xml(187, 11, time='2026-11-19T02:08:20Z'), entry],
                              'checkpoint-budget-reached', False)
        self.assertEqual(result['classicSleepPairs'], [])
        pair, = result['modernStandbyPairs']
        self.assertEqual((pair['reportedMode'], pair['windowsSleepStage']), ('S0', 'entered'))
        self.assertEqual(pair['windowsEventInterval100ns'], '1010000001')
        self.assertEqual(pair['reportedSleepDurationUs'], '99900000')
        self.assertEqual(pair['reportedFirstDripsEntryUs'], '65500000')
        self.assertEqual(pair['scenarioInstanceIdV2'], '9007199254740993')
        self.assertEqual(pair['entry']['xmlSha256'], hashlib.sha256(entry.encode()).hexdigest())
        self.assertIn('not-button-to-entry', result['modernPairScope'])
        for invalid in ('0', '100000001', '18446744073709551615'):
            bad_exit = exit.replace('>65500000<', f'>{invalid}<')
            self.assertIsNone(self.run_zip([entry, bad_exit])['modernStandbyPairs'][0]['reportedFirstDripsEntryUs'])
        not_entered = exit.replace('>true<', '>false<').replace('>99900000<', '>0<')
        pair, = self.run_zip([entry, not_entered])['modernStandbyPairs']
        self.assertEqual(pair['windowsSleepStage'], 'not-entered')
        self.assertIsNone(pair['reportedFirstDripsEntryUs'])

    def test_s0_pair_does_not_cross_handoff_continuation_or_identity_conflict(self):
        identity = [('BootId', '1'), ('ScenarioInstanceIdV2', '7')]
        entry = xml(506, 1, identity, time='2026-11-19T02:08:00Z')
        detail = dict(identity + [('Reason', '1'), ('IsCsSessionInProgressOnExit', 'false'),
                                    ('SleepEntered', 'true'), ('DurationInUs', '900000'),
                                    ('SleepDurationInUs', '800000')])
        for change in ({'BootId': '2'}, {'ScenarioInstanceIdV2': '8'}, {'ScenarioInstanceIdV2': ''},
                       {'Reason': '20'}, {'Reason': ''}, {'IsCsSessionInProgressOnExit': 'true'},
                       {'SleepDurationInUs': '900001'}, {'DurationInUs': ''}):
            with self.subTest(change=change):
                end = xml(507, 3, (detail | change).items(), time='2026-11-19T02:08:01Z')
                self.assertEqual(self.run_zip([entry, end])['modernStandbyPairs'], [])
        end = xml(507, 3, detail.items(), time='2026-11-19T02:08:01Z')
        duplicate_identity = xml(507, 3, list(detail.items()) + [('BootId', '1')], time='2026-11-19T02:08:01Z')
        self.assertEqual(self.run_zip([entry, duplicate_identity])['modernStandbyPairs'], [])
        barrier = xml(506, 2, time='2026-11-19T02:08:00.5000000Z')
        self.assertEqual(self.run_zip([entry, barrier, end])['modernStandbyPairs'], [])
        self.assertEqual(self.run_zip([entry, end.replace('TEST-PC', 'OTHER')])['modernStandbyPairs'], [])

    def test_classic_conflicts_and_legacy_target_only_are_not_pairs(self):
        entry = xml(42, 1, [('TargetState', '5'), ('EffectiveState', '5')])
        control = [('TargetState', '5'), ('EffectiveState', '5')]
        for fields, reason in [([('TargetState', '5')], 'legacy-s4-target-only'),
                               ([('TargetState', '4'), ('EffectiveState', '5')], 'not-confirmed'),
                               (control + [('EffectiveState', '5')], 'not-confirmed'),
                               (control + [('WakeFromState', '4')], 'not-confirmed'),
                               (control + [('WakeFromState', '')], 'not-confirmed')]:
            with self.subTest(fields=fields):
                resume = xml(107, 2, fields, time='2026-11-19T02:08:01Z')
                result = self.run_zip([resume, entry])
                self.assertEqual(result['events'][0]['classicPowerObservation']['evidence'], reason)
                self.assertEqual(result['events'][0]['classicPowerObservation']['reportedMode'], 'unknown')
                self.assertEqual(result['classicSleepPairs'], [])

    def test_classic_pairs_refuse_a_newer_transition_duplicate_or_unordered_scope(self):
        fields = [('TargetState', '4'), ('EffectiveState', '4')]
        entry = xml(42, 1, fields, time='2026-11-19T02:08:00Z')
        resume = xml(107, 3, fields, time='2026-11-19T02:08:02Z')
        for barrier in (xml(506, 2, time='2026-11-19T02:08:01Z'),
                        xml(42, 2, [('TargetState', '5')], time='2026-11-19T02:08:01Z'),
                        entry, '<not-xml'):
            with self.subTest(barrier=barrier):
                self.assertEqual(self.run_zip([entry, barrier, resume])['classicSleepPairs'], [])
        for invalid_resume in (xml(107, 3, fields, time='2026-11-19T02:07:59Z'),
                               xml(107, 3, fields, time='2026-02-30T02:08:02Z'),
                               xml(107, 3, fields, time='2026-11-19T02:08:02Z', computer='OTHER')):
            self.assertEqual(self.run_zip([entry, invalid_resume])['classicSleepPairs'], [])
        intent_setting = xml(187, 2, time='2026-11-19T02:08:01Z')
        self.assertEqual(len(self.run_zip([entry, intent_setting, resume])['classicSleepPairs']), 1)

    def test_transition_timeline_explains_when_pairs_cannot_be_assessed(self):
        fields = [('TargetState', '4'), ('EffectiveState', '4')]
        entry = xml(42, 1, fields, time='2026-11-19T02:08:00Z')
        cases = [
            ([entry], 'ordered-captured-transitions', 1),
            ([xml(187, 2)], 'no-captured-transitions', 0),
            ([entry, entry], 'duplicate-record-id', None),
            ([entry, '<not-xml'], 'event-decode-errors', None),
            ([entry, xml(107, 2, fields, time='2026-11-19T02:07:59Z')], 'record-time-reversal', None),
            ([entry, xml(107, 2, fields, time='2026-11-19T02:08:01Z', computer='OTHER')], 'mixed-computers', None),
        ]
        for rows, state, count in cases:
            with self.subTest(state=state):
                result = self.run_zip(rows)
                self.assertEqual(result['transitionTimeline'], {'state': state, 'orderedTransitions': count})
                self.assertEqual(result['classicSleepPairs'], [])
                self.assertEqual(result['modernStandbyPairs'], [])
                self.assertFalse(result['completeWindowsCoverageProven'])

    def test_failed_capture_is_not_an_empty_ordered_timeline(self):
        failed = self.run_zip([], capture_status='query-failed', exhausted=False)
        empty = self.run_zip([], capture_status='no-matching-records', exhausted=True)
        self.assertEqual(failed['transitionTimeline'], {'state': 'query-failed', 'orderedTransitions': None})
        self.assertEqual(empty['transitionTimeline'], {'state': 'no-captured-transitions', 'orderedTransitions': 0})


if __name__ == '__main__':
    unittest.main()
