"""Synthetic Fan runtime log rotations, in memory only."""
import io
import json
import unittest
from zipfile import ZipFile

from fan_runtime_peaks import compare_candidate, read_rows, summarize


class CandidateIdentity(unittest.TestCase):
    def test_disk_does_not_identify_loaded_module(self):
        module = dict(name='YeManFanHost', mvid='00112233-4455-6677-8899-aabbccddeeff', dllSha256='a'*64)
        inspection = dict(status='PE_PDB_AND_CURRENT_SOURCE_MATCH', modules=[module])
        data = dict(hosts=[dict(loadedMvid=m, startupDiskSha256=h) for m, h in [
            ('33221100554477668899aabbccddeeff', 'b'*64), ('f'*32, 'a'*64), (None, 'a'*64)]])
        compare_candidate(data, inspection)
        self.assertEqual([h['candidateMatch']['loadedMvid'] for h in data['hosts']], [True, False, None])
        self.assertEqual([h['candidateMatch']['startupDiskSha256'] for h in data['hosts']], [False, True, True])
        with self.assertRaises(ValueError):
            compare_candidate(data, dict(inspection, modules=[module, module]))


def row(second, cpu=1, instance='a', event='host.runtime-sample', **details):
    return dict(schemaVersion=2, diagnosticSchemaVersion=1, processId=44,
                hostInstanceId=instance*32, runId='fan-host:44:'+instance*32,
                atUtc=f'2026-12-13T16:00:{second}Z', eventName=event,
                details=dict(intervalMs=10000, cpuMsPerSec=cpu, **details))


def report(current, previous=()):
    buf = io.BytesIO()
    with ZipFile(buf, 'w') as z:
        for filename, records in [('yeman-fan-host-runtime.log', current),
                                  ('yeman-fan-host-runtime.1.log', previous)]:
            z.writestr(filename, '\n'.join(json.dumps(r) for r in records))
        z.writestr('nested/yeman-fan-host-runtime.log', json.dumps(row('12', 888)))
    with ZipFile(buf) as z:
        groups, skipped = read_rows(z)
    return {run[-1]: summarize(run, rows) for run, rows in groups.items()}, skipped


class FanWindows(unittest.TestCase):
    def test_rotated_sample_identity_never_infers_disk_hash(self):
        sample = row('10', loadedHostMvidGuidBytesHexV1='A'*32)
        result = report([sample])[0]['a']
        self.assertEqual(result['loadedMvid'], 'a'*32)
        self.assertIsNone(result['startupDiskSha256'])
        for value in ('b'*32, 'short', False):
            start = row('01', event='host.instance-started', loadedHostMvidGuidBytesHexV1=value)
            self.assertIsNone(report([sample], [start])[0]['a']['loadedMvid'])

    def test_identity_requires_consistent_same_run_receipts(self):
        def identity(value, **fields):
            data = dict(assemblyFileSha256=value.upper(), payloadDeclaredDllSha256=value, assemblyMatchesPayload=True)
            return row('01', event='host.identity', **{**data, **fields})
        valid = identity('a'*64, assemblyMatchesPayload='true', assemblyMvid='B'*32)
        hosts, _ = report([row('12'), row('13', instance='b'), valid], [valid])
        self.assertEqual(hosts['a']['startupDiskSha256'], 'a'*64)
        self.assertEqual(hosts['a']['loadedMvid'], 'b'*32)
        self.assertIsNone(hosts['b']['startupDiskSha256'])
        self.assertIsNone(hosts['b']['loadedMvid'])
        other = identity('a'*64, assemblyMvid='c'*32)
        self.assertIsNone(report([row('12'), valid, other])[0]['a']['loadedMvid'])
        for bad in (identity('a'*64, assemblyMatchesPayload=False), identity('short'),
                    identity('a'*64, payloadDeclaredDllSha256='b'*64), identity('c'*64)):
            self.assertIsNone(report([row('12'), valid, bad])[0]['a']['startupDiskSha256'])

    def test_probe_source_is_previous_not_current(self):
        def probe(second, source, attributed=False):
            data = dict(runtimeSampleMonoMs=int(second)*1000, processResourcesWallMs=.2,
                        threadsAttributed=attributed, processResourceSource=source)
            if attributed:
                data['threadAttributionWallMs'] = 7
            return row(second, **data)
        rows = [probe('10', 'process', True), probe('20', 'self-thread-snapshot'),
                probe('30', 'process'), probe('40', 'unrecognized'),
                probe('50', 'self-thread-snapshot', True), probe('59', 'process')]
        rows[-1]['details']['intervalMs'] = 9000
        windows = sorted(report(rows)[0]['a']['windows'], key=lambda w: w['end'])
        sources = [w['precedingDiagnosticWall'].get('processResourceSource') for w in windows[1:]]
        self.assertEqual(sources, ['process', 'self-thread-snapshot', 'process', None, None])

    def test_diagnostic_probes_belong_to_next_interval(self):
        def sample(second, clock, **kwargs):
            return row(second, runtimeSampleMonoMs=clock, **kwargs)
        base = sample('10', 10000, processResourcesWallMs=.02, threadsAttributed=True, threadAttributionWallMs=8)
        middle = sample('20', 20000, processResourcesWallMs=7, threadsAttributed=False)
        last = sample('30', 30000, processResourcesWallMs=1, threadsAttributed=False)
        windows = report([middle, last], [base])[0]['a']['windows']
        a, b, c = sorted(windows, key=lambda w: w['end'])
        self.assertIsNone(a['precedingDiagnosticWall'])
        self.assertEqual(b['precedingDiagnosticWall'], dict(processResourcesWallMs=.02, threadAttributionWallMs=8))
        self.assertEqual(c['precedingDiagnosticWall'], dict(processResourcesWallMs=7, threadAttributionWallMs=None))
        for bad in (row('10'), sample('10', 5000, processResourcesWallMs=2, threadsAttributed=False),
                    sample('10', 10000, processResourcesWallMs=True, threadsAttributed=False),
                    sample('10', 10000, processResourcesWallMs=3),
                    sample('10', 10000, processResourcesWallMs=3, threadsAttributed='false'),
                    sample('10', 10000, processResourcesWallMs=3, threadsAttributed=False, threadAttributionWallMs=-1),
                    sample('10', 10000, processResourcesWallMs=3, threadsAttributed=True),
                    sample('10', 10000, processResourcesWallMs=10001, threadsAttributed=False)):
            self.assertTrue(all(w['precedingDiagnosticWall'] is None for w in report([bad, middle])[0]['a']['windows']))

    def test_http_delivery_window(self):
        def mark(second, clock, count, wall):
            return row(second, runtimeSampleMonoMs=clock, heartbeatHttpDelivered=count,
                       heartbeatHttpDeliveredWallTotalMs=wall)
        base = mark('10', 10000, 4, 20)
        def delta(after):
            windows = report([base, after])[0]['a']['windows']
            self.assertEqual(len(windows), 2)
            first, second = sorted(windows, key=lambda w: w['end'])
            self.assertIsNone(first['heartbeatHttpSuccess'])
            return second['heartbeatHttpSuccess']
        self.assertEqual(delta(mark('20', 20000, 6, 26.5)), dict(delivered=2, wallMs=6.5))
        self.assertEqual(delta(mark('20', 20000, 4, 20)), dict(delivered=0, wallMs=0))
        for after in (row('20'), mark('20', 21000, 6, 27), mark('20', 20000, 3, 24),
                      mark('20', 20000, 5, 10), mark('20', 20000, 4, 24), mark('20', 20000, True, 24)):
            self.assertIsNone(delta(after))

    def test_verify_log_spans(self):
        def edge(second, kind='begin', tid=5):
            return dict(row(second, event='hc-operation.' + kind, operation='heartbeat-session-verify'), threadId=tid)
        def spans(*edges):
            return report([*edges, row('20')])[0]['a']['windows'][0]['verifyLogSpansMs']
        first, last = edge('12'), edge('12.002', 'return')
        self.assertEqual(spans(first, last, edge('17'), edge('17.005', 'return')), [2, 5])
        for edges in [(last,), (first,), (first, first, last), (edge('10'), last),
                      (first, edge('13', 'return', 6)), (first, edge('12', 'return')),
                      (edge('11', tid=None), last), (first, last, first, last)]:
            self.assertIsNone(spans(*edges))

    @staticmethod
    def memory(second, clock, allocated=8000, gc=(3, 2, 1), pool=4, threads=12, instance='a'):
        return row(second, instance=instance, runtimeSampleMonoMs=clock,
                   gcAllocatedApproxBytes=allocated, gcGen0Count=gc[0], gcGen1Count=gc[1],
                   gcGen2Count=gc[2], threadPoolCount=pool, threadCount=threads)

    def test_memory_rotations_pool_shrink_and_no_collections(self):
        first = self.memory('10', 10000)
        del first['details']['cpuMsPerSec'], first['details']['intervalMs']
        second = self.memory('20', 20000, 16000, (5, 3, 1), 3, 13)
        third = self.memory('30', 30000, 16000, (5, 3, 1), 3, 13)
        hosts, _ = report([second, third], [first, second])
        a, b = hosts['a']['windows']
        self.assertEqual(a['memory'], dict(allocatedApproxBytes=8000, gen0=2, gen1=1, gen2=0,
                                           poolChange=-1, threadChange=1))
        self.assertEqual(b['memory'], dict(allocatedApproxBytes=0, gen0=0, gen1=0, gen2=0,
                                           poolChange=0, threadChange=0))

    def test_memory_discontinuities(self):
        first = self.memory('10', 10000)
        for second in [self.memory('20', *args) for args in [
                (30000,), (20000, 7999), (20000, 9000, (2, 2, 1)), (20000, 9000, (3, 1, 1)),
                (20000, 9000, (3, 2, 0)), (20000, True), (20000, 8001.2), (20000, 8001, (3, 2, 1), -1),
                (20000, 8001, (3, 2, 1), 1, 4, 'b')]] + [row('20')]:
            with self.subTest(second=second):
                hosts, _ = report([second], [first])
                for host in hosts.values():
                    self.assertTrue(all(w['memory'] is None for w in host['windows']))

    def test_memory_conflict_and_missing_middle(self):
        end = self.memory('30', 30000)
        for middle in [[self.memory('20', 20000), self.memory('20', 20000, 8100)], [row('20')]]:
            hosts, _ = report([*middle, end], [self.memory('10', 10000)])
            self.assertTrue(all(w['memory'] is None for w in hosts['a']['windows']))

    @staticmethod
    def runtime(second, clock, jit, methods, pause, instance='a'):
        return row(second, instance=instance, runtimeSampleMonoMs=clock, jitTimeTotalMs=jit,
                   jitMethodCount=methods, gcPauseTotalMs=pause)

    @staticmethod
    def power(second, clock, checks, unconfirmed, wall, instance='a'):
        return row(second, instance=instance, runtimeSampleMonoMs=clock, powerCurrentChecks=checks,
                   powerCurrentUnconfirmed=unconfirmed, powerCurrentWallTotalMs=wall)

    def test_power_current_rotations_and_steady_zero(self):
        first = self.power('10', 10000, 4, 1, 1.5)
        del first['details']['cpuMsPerSec'], first['details']['intervalMs']
        second = self.power('20', 20000, 9, 2, 12)
        third = self.power('30', 30000, 9, 2, 12)
        hosts, _ = report([second, third], [first, second])
        a, b = hosts['a']['windows']
        self.assertEqual(a['powerCurrent'], dict(checks=5, unconfirmed=1, wallMs=10.5))
        self.assertEqual(b['powerCurrent'], dict(checks=0, unconfirmed=0, wallMs=0))
        self.assertIsNone(a['runtime'])

    def test_verification_subset_and_legacy(self):
        first = self.power('10', 10000, 6, 0, 10)
        second = self.power('20', 20000, 12, 1, 16)
        def verify(record, count, missed, wall):
            record['details'].update(heartbeatVerifyCurrentChecks=count,
                                     heartbeatVerifyCurrentUnconfirmed=missed,
                                     heartbeatVerifyCurrentWallTotalMs=wall)
        verify(first, 5, 0, 8)
        for values in [None, (10, 1, 12), (5, 0, 8), (4, 0, 8), (10, 2, 11),
                       (11, 0, 12), (10, 1, 15), (10, True, 12), (10, 0, 7)]:
            if values:
                verify(second, *values)
            with self.subTest(values=values):
                hosts, _ = report([second], [first])
                w = next(w for w in hosts['a']['windows'] if w['powerCurrent'])
                expected = {(10, 1, 12): dict(checks=5, unconfirmed=1, wallMs=4),
                            (5, 0, 8): dict(checks=0, unconfirmed=0, wallMs=0)}
                self.assertEqual(w['heartbeatVerifyCurrent'],
                                 expected.get(values) if values and type(values[1]) is int else None)
                self.assertEqual(w['powerCurrent']['checks'], 6)

    def test_bad_verification_baseline_cannot_produce_valid_delta(self):
        first = self.power('10', 10000, 4, 0, 10)
        second = self.power('20', 20000, 12, 1, 16)
        for entry, count in [(first, 5), (second, 10)]:
            entry['details'].update(heartbeatVerifyCurrentChecks=count,
                                    heartbeatVerifyCurrentUnconfirmed=0,
                                    heartbeatVerifyCurrentWallTotalMs=count)
        hosts, _ = report([second], [first])
        w = next(w for w in hosts['a']['windows'] if w['powerCurrent'])
        self.assertIsNone(w['heartbeatVerifyCurrent'])

    def test_heartbeat_request_origins(self):
        def sample(second, clock, count, instance='a'):
            return row(second, instance=instance, runtimeSampleMonoMs=clock, heartbeatNativeRequests=count,
                       heartbeatRendererRequests=8, heartbeatUnmarkedRequests=1)
        first = sample('10', 10000, 4)
        hosts, _ = report([sample('20', 20000, 6)], [first])
        w = next(w for w in hosts['a']['windows'] if w['heartbeatRequests'])
        self.assertEqual(w['heartbeatRequests'], dict(native=2, renderer=0, unmarked=0))
        for later in [row('20'), sample('20', 20000, 2), sample('20', 21000, 5),
                      sample('20', 20000, True), sample('20', 20000, 6, 'b')]:
            hosts, _ = report([later], [first])
            self.assertTrue(all(w['heartbeatRequests'] is None for h in hosts.values() for w in h['windows']))

    def test_power_current_discontinuities(self):
        first = self.power('10', 10000, 4, 1, 5)
        for second in [self.power('20', *args) for args in [
                (30000, 5, 1, 7), (20000, 3, 1, 7), (20000, 5, 0, 7), (20000, 5, 1, 4),
                (20000, 5, 3, 7), (20000, 4, 1, 7), (20000, 5, True, 7),
                (20000, 5, 1, None), (20000, 5, 1, 7, 'b')]] + [row('20')]:
            with self.subTest(second=second):
                hosts, _ = report([second], [first])
                for host in hosts.values():
                    self.assertTrue(all(w['powerCurrent'] is None for w in host['windows']))

    def test_runtime_baseline_and_delta_across_rotations(self):
        first = self.runtime('10', 10000, 9.5, 500, 3)
        del first['details']['cpuMsPerSec'], first['details']['intervalMs']
        second = self.runtime('20', 20000, 42, 556, 4)
        third = self.runtime('30', 30000, 42, 556, 4)
        hosts, _ = report([second, third], [first, second])
        self.assertEqual(hosts['a']['valid'], 2)
        self.assertEqual(hosts['a']['duplicateSamples'], 1)
        a, b = hosts['a']['windows']
        self.assertEqual(a['runtime'], dict(jitTimeMs=32.5, jitMethods=56, gcPauseMs=1))
        self.assertEqual(b['runtime'], dict(jitTimeMs=0, jitMethods=0, gcPauseMs=0))

    def test_runtime_discontinuities_are_unknown(self):
        first = self.runtime('10', 10000, 30, 500, 3)
        for second in [self.runtime('20', *args) for args in [
                (30000, 33, 520, 4), (9000, 33, 520, 4), (20000, 29, 520, 4),
                (20000, 30, 499, 4), (20000, 30, 500, 2), (20000, 30, True, 3),
                (20000, None, 520, 4), (20000, 32, 520, 4, 'b')]] + [row('20')]:
            with self.subTest(second=second):
                hosts, _ = report([second], [first])
                for host in hosts.values():
                    self.assertTrue(all(w['runtime'] is None for w in host['windows']))

    def test_runtime_conflicting_rows_do_not_supply_baseline(self):
        a = self.runtime('10', 10000, 1, 1, 1)
        b = self.runtime('10', 10000, 2, 1, 1)
        hosts, _ = report([self.runtime('20', 20000, 3, 4, 5), a], [b])
        self.assertEqual(hosts['a']['conflictingTimes'], 1)
        self.assertIsNone(hosts['a']['windows'][0]['runtime'])

    @staticmethod
    def sta(second, total, clock, offset=8, tid=115, managed=9, birth=12001, instance='a'):
        return row(second, 2, instance=instance, threadsAttributed=False,
                   hcStaThread=dict(osThreadId=tid, managedThreadId=managed, capturedAtUnixMs=birth),
                   hcStaCpu=dict(totalMs=total, processSampleMs=clock, readOffsetMs=offset))

    def test_sta_cpu_after_full_attribution_closes_across_rotations(self):
        first = self.sta('10', 20, 50000)
        second = self.sta('20', 30, 60000, 12)
        third = self.sta('30', 30, 70000)
        hosts, _ = report([third, second], [first])
        a, b, c = hosts['a']['windows']
        self.assertIsNone(a['hcStaCpu'])
        self.assertFalse(b['threadsAttributed'])
        self.assertEqual(b['hcStaCpu']['deltaMs'], 10)
        self.assertEqual(b['hcStaCpu']['intervalMs'], 10004)
        self.assertAlmostEqual(b['hcStaCpu']['cpuMsPerSec'], 10000 / 10004)
        self.assertEqual(c['hcStaCpu']['cpuMsPerSec'], 0)

    def test_first_process_baseline_also_anchors_sta_time(self):
        first = self.sta('10', 31.25, 50000)
        del first['details']['cpuMsPerSec'], first['details']['intervalMs']
        hosts, _ = report([self.sta('20', 31.25, 60000)], [first])
        self.assertEqual(hosts['a']['valid'], 1)
        self.assertEqual(hosts['a']['windows'][0]['hcStaCpu']['deltaMs'], 0)
        self.assertIsNone(hosts['a']['windows'][0]['runtime'])

    def test_sta_cpu_never_crosses_owners_gaps_or_unknowns(self):
        first = self.sta('10', 20, 50000)
        for second in [self.sta('20', 30, 60000, **kw) for kw in (
                dict(tid=12), dict(managed=8), dict(birth=12002), dict(birth=True),
                dict(instance='b'), dict(offset=-1), dict(offset=10000))] + [
                    row('20'), self.sta('20', 30, 70000), self.sta('20', 10, 60000),
                    self.sta('20', True, 60000), self.sta('20', 30, None)]:
            with self.subTest(second=second):
                hosts, _ = report([second], [first])
                for host in hosts.values():
                    self.assertTrue(all(w['hcStaCpu'] is None for w in host['windows']))

    def test_bad_intervening_thread_sample_resets_the_baseline(self):
        for middle in [[row('15')], [row('15'), row('15', 9)]]:
            hosts, _ = report([self.sta('20', 30, 60000), *middle], [self.sta('10', 20, 50000)])
            self.assertTrue(all(w['hcStaCpu'] is None for w in hosts['a']['windows']))

    def test_steady_requires_adjacent_healthy_monitor_and_same_host_verification(self):
        def sample(t, ticks, started='2026-12-13T15:55:00Z', active=True):
            return row(t, temperatureMonitor=dict(active=active, startedAtUtc=started, healthyPollCount=ticks))

        previous = sample('10', 41)
        verify = row('15', event='hc-operation.return', operation='heartbeat-session-verify')
        current = sample('20', 51)
        hosts, _ = report([current, verify], [previous])
        self.assertEqual(hosts['a']['phases']['steady-monitor']['count'], 1)
        self.assertEqual(hosts['a']['phases']['unknown']['count'], 1)
        for before, after, events in [
                (previous, current, []),
                (previous, current, [row('15', instance='b', event='hc-operation.return',
                                         operation='heartbeat-session-verify')]),
                (previous, sample('20', 41), [verify]),
                (previous, sample('20', 51, active=False), [verify]),
                (previous, sample('20', 51, started='2026-12-13T15:56:00Z'), [verify]),
                (sample('05', 41), current, [verify]),
                (previous, current, [verify, row('10', event='api.request-success', path='/api/close')])]:
            with self.subTest(before=before, after=after, events=events):
                hosts, _ = report([after, *events], [before])
                self.assertNotIn('steady-monitor', hosts['a']['phases'])

    def test_completed_polls_only_join_on_a_continuous_monitor(self):
        def sample(second, ticks, total, start='2026-12-13T15:55:00Z'):
            return row(second, temperatureMonitor=dict(active=True, startedAtUtc=start, healthyPollCount=ticks,
                                                      totalPollDurationMs=total, lastPollDurationMs=1))
        verify = row('15', event='hc-operation.return', operation='heartbeat-session-verify')
        for end, expected in [(sample('20', 20, 13), 11), (sample('20', 20, 2), 0),
                              (sample('20', 20, 1), None), (sample('20', 20, None), None),
                              (sample('20', 20, 13, '2026-12-13T15:56:00Z'), None)]:
            hosts, _ = report([end, verify], [sample('10', 10, 2)])
            self.assertEqual(hosts['a']['windows'][1]['completedPollWallMs'], expected)

    def test_lifecycle_evidence_and_phase_priority(self):
        host = row('01', event='host.instance-started')
        wake = row('11', event='api.request-success', path='/api/resume')
        suspend = row('12', event='api.request-success', path='/api/suspend')
        enable = row('14', event='api.request-success', path='/api/enable')
        for phase, events in [('host-start', [host]), ('resume', [wake, enable]),
                              ('transition', [suspend, wake]), ('control-start-or-change', [enable])]:
            with self.subTest(phase=phase):
                hosts, _ = report([row('20', 31), *events])
                self.assertEqual(hosts['a']['windows'][0]['phase'], phase)
                self.assertEqual(hosts['a']['phases'][phase]['max'], 31)

    def test_rotations_and_reused_pid(self):
        event = row('17', event='api.request-success', path='/api/resume')
        current = row('20', 12)
        hosts, _ = report([current, row('20', 70, 'b')], [event, current, row('10', 4)])
        self.assertEqual(hosts['a']['median'], 8)
        self.assertEqual(hosts['a']['duplicateSamples'], 1)
        self.assertEqual(hosts['a']['windows'][0]['retainedEvents'], {'resume': 1})
        self.assertEqual(hosts['b']['windows'][0]['retainedEvents'], {})
        self.assertEqual(hosts['b']['max'], 70)

    def test_end_only_and_old_pairs(self):
        def verify(t, event):
            return row(t, event='hc-operation.'+event, operation='heartbeat-session-verify')
        hosts, _ = report([row('20'), verify('10', 'return'), verify('12', 'begin'),
                           verify('12.001', 'return'), verify('12.022', 'return')])
        self.assertEqual(hosts['a']['windows'][0]['retainedEvents'],
                         {'verifyReturn': 2, 'verifyReturnGapAtMost100ms': 1})
        self.assertEqual(hosts['a']['windows'][0]['verifyReturnGapsMs'], [21])

    def test_interleaved_returns_across_rotation(self):
        def verify(t, instance='a'):
            return row(t, instance=instance, event='hc-operation.return', operation='heartbeat-session-verify')
        hosts, _ = report([row('20'), verify('16'), verify('18'), verify('17', 'b')],
                          [verify('10'), verify('11'), verify('13')])
        self.assertEqual(hosts['a']['windows'][0]['verifyReturnGapsMs'], [2000, 3000, 2000])

    def test_unknown_and_conflicting_samples_are_not_zero(self):
        hosts, skipped = report([row('15', None), row('16', 1), row('16', 2),
                                 row('18', -1), dict(row('19'), runId='wrong')])
        self.assertEqual(hosts['a']['valid'], 0)
        self.assertIsNone(hosts['a']['max'])
        self.assertEqual(hosts['a']['missingOrInvalid'], 2)
        self.assertEqual(hosts['a']['conflictingTimes'], 1)
        self.assertEqual(skipped['unbound'], 1)

    def test_valid_zero_and_unattributed_threads(self):
        hosts, _ = report([row('15', 0, threadsAttributed=False, hotThreads=[{'tid':1}])])
        self.assertEqual(hosts['a']['median'], 0)
        self.assertIsNone(hosts['a']['windows'][0]['hottestTid'])

    @staticmethod
    def ranked(second, clock, total=150, delta=50, birth='12:01:00.123', instance='a', **fields):
        detail = dict(runtimeSampleMonoMs=clock, threadsAttributed=True, threadCpuBaseline=False,
                      threadCpuIntervalBasis='collection-start-to-start', threadCpuIntervalMs=10000, threadCpuStartOffsetMs=2,
                      threadCpuIdKind='os-thread-id', hotThreads=[
                          dict(tid=7, startedAt=birth, cpuDeltaMs=delta, cpuTotalMs=total)])
        detail.update(fields)
        return row(second, instance=instance, **detail)

    def test_peak_baseline_beyond_top_eight(self):
        hot = [dict(tid=i, startedAt='12:01:00.123', cpuTotalMs=0) for i in range(10,18)]
        extra = dict(tid=7, startedAt='12:01:00.123', cpuTotalMs=100)
        for starts, reason, expected in [([extra], 'peak-baseline', 7),
                                         ([extra, hot[0]], 'peak-baseline', None),
                                         ([extra], 'peak-followup', None),
                                         ([extra]+[dict(extra, tid=i) for i in range(30,86)], 'peak-baseline', None)]:
            first = self.ranked('10', 10000, threadCpuBaseline=True, hotThreads=hot,
                                threadCpuCollectionReason=reason, peakThreadStarts=starts)
            hosts, _ = report([self.ranked('20', 20000)], [first])
            self.assertEqual(hosts['a']['windows'][1]['hottestTid'], expected)

    def test_aligned_thread_requires_observed_previous_identity(self):
        first = self.ranked('10', 10000, 100, 0, threadCpuBaseline=True, threadCpuIntervalMs=None)
        second = self.ranked('20', 20000)
        hosts, _ = report([second], [first])
        a, b = hosts['a']['windows']
        self.assertIsNone(a['hottestTid'])
        self.assertEqual((b['hottestTid'], b['hottestThreadDeltaMs']), (7, 50))
        shifted = self.ranked('20', 20000, threadCpuIntervalMs=10002, threadCpuStartOffsetMs=4)
        hosts, _ = report([shifted], [first])
        self.assertEqual(hosts['a']['windows'][1]['hottestTid'], 7)

    def test_unaligned_thread_is_not_a_process_bucket(self):
        first = self.ranked('10', 10000, 100, 0, threadCpuBaseline=True, threadCpuIntervalMs=None)
        for second in [
                self.ranked('20', 20000, threadCpuIntervalMs=60000),
                self.ranked('20', 20000, threadCpuStartOffsetMs=None),
                self.ranked('20', 20000, threadCpuStartOffsetMs=12),
                self.ranked('20', 20000, threadCpuStartOffsetMs=10002, threadCpuIntervalMs=20000),
                self.ranked('20', 20000, threadCpuBaseline=True),
                self.ranked('20', 20000, birth='12:02:00.000'),
                self.ranked('20', 20000, birth='unknown'),
                self.ranked('20', 20000, instance='b'),
                self.ranked('20', 30000),
                self.ranked('20', 20000, total=90),
                self.ranked('20', 20000, delta=20),
                self.ranked('20', 20000, delta=0, total=100),
                self.ranked('20', 20000, threadCpuIntervalBasis=None),
                self.ranked('20', 20000, threadCpuIdKind='managed')]:
            with self.subTest(second=second):
                hosts, _ = report([second], [first])
                w = hosts[second['hostInstanceId'][0]]['windows'][-1]
                self.assertIsNone(w['hottestTid'])
                self.assertIsNone(w['hottestThreadDeltaMs'])
                self.assertEqual(w['reportedTopThread']['tid'], 7)

    def test_thread_baseline_never_bridges_an_unattributed_or_conflicting_row(self):
        first = self.ranked('10', 10000, 100, 0)
        final = self.ranked('20', 20000)
        for mid in [row('15'), self.ranked('10', 10000, total=99)]:
            hosts, _ = report([first, mid, final])
            self.assertIsNone(hosts['a']['windows'][-1]['hottestTid'])

    def test_equal_thread_durations_still_need_overlap_and_a_valid_start(self):
        for offset, birth in [(6000, '12:01:00.123'), (2, '99:99:99.999'), (2, 'unknown')]:
            with self.subTest(offset=offset, birth=birth):
                first = self.ranked('10', 10000, 100, 0, birth, threadCpuStartOffsetMs=offset)
                second = self.ranked('20', 20000, birth=birth, threadCpuStartOffsetMs=offset)
                hosts, _ = report([first, second])
                self.assertIsNone(hosts['a']['windows'][1]['hottestTid'])


if __name__ == '__main__':
    unittest.main()
