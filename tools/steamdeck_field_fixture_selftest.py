"""Exercise the SD reader with in-memory exports only."""
import io
import json
import runpy
from pathlib import Path
from zipfile import ZipFile


reader = runpy.run_path(str(Path(__file__).with_name('steamdeck_field_fixture.py')))
inspect = reader['inspect']


def check():
    offline = (('no-game', 'no-game'), True, False, True, False, 100)
    online = (('no-game', 'no-game'), True, True, False, True, 210)
    transitions = reader['monitor_transitions']
    assert transitions({(1, 2, 3, 2): online, (1, 2, 3, 1): offline})[0]['observedSpanMs'] == 110
    for changed in ((2, 2, 3, 2), (1, 3, 3, 2), (1, 2, 4, 2)):
        assert not transitions({(1, 2, 3, 1): offline, changed: online})
    assert not transitions({(1, 2, 3, 1): offline, (1, 2, 3, 2): online[:-1] + (90,)})
    counters = reader['writer_counters']
    before = counters(dict(logWriter=dict(rejected=1, failed=0, sharedQueue=dict(DroppedFull=3)),
                           parameterWindow=dict(loss=dict(queueRejectedAttempts=3, queueRejectedWindows=1))))
    after = counters(dict(logWriter=dict(rejected=2, failed=0, sharedQueue=dict(DroppedFull=5)),
                          parameterWindow=dict(loss=dict(queueRejectedAttempts=5, queueRejectedWindows=2))))
    details = reader['export_gap_details']({'host': {7: (8, after), 1: (4, before)}, 'other': {3: (9, before)}})
    gap, = details
    assert (gap['firstMissing'], gap['lastMissing']) == (5, 6)
    delta = gap['nonAtomicWriterDelta']
    assert delta['rejected'] == 1 and delta['DroppedFull'] == 2 and delta['failed'] == 0
    assert delta['DroppedBusy'] is None
    assert delta['queueRejectedWindows'] == 1 and delta['queueRejectedAttempts'] == 2
    reset, = reader['export_gap_details']({'host': {1: (4, after), 7: (8, before)}})
    assert reset['nonAtomicWriterDelta']['rejected'] is None
    writer = dict(writerPid=7, writerProcessCreation100ns='123')
    op = dict(writer, id='7-30-1', startedTickMs='30')
    rows = [dict(writer, exportOperation=op, snapshotAvailable=True, busyDropsAtSnapshot=0)]
    binding = dict(runId='run', hostInstanceId='host', epoch=1, persona='elite', targetId='target',
                   requestId='frame-1', powerGeneration=1, configHash='hash', configRevision=1,
                   profileIdentity='profile')
    request = dict(requestId='frame-1', command='SUBMIT_FRAME', sequence=3, sampleSequence=1, monotonicTick=8)
    controls = dict(buttons=4096, backButtons=0, screenButtons=0, lx=0, ly=0, rx=0, ry=0, lt=0, rt=0)
    bound = dict(binding, commandSequence=3, sampleSequence=1, monotonicTick=8)
    witness = dict(outcome='returned', sample=dict(canonical=controls, request=bound, ordinal=1))
    receipt = dict(binding, command='SUBMIT_FRAME', sequence=3, status='frame-accepted', ok=True,
                   sdkFirstWitnesses=[witness])
    frame = dict(nativeReceiptJson=receipt, replayRequest=request, requestId='frame-1',
                 commandSequence=3, wireSampleSequence=1, wireMonotonicTick=8)
    rows.append(dict(category='virtual-sdk-first-witness', firstSample=frame))
    for key in ('hostInstanceId', 'requestId', 'sampleSequence', 'commandSequence', 'monotonicTick'):
        original = bound[key]
        bound[key] = 'mismatch'
        try:
            list(reader['sdk_receipts'](frame))
        except ValueError:
            pass
        else:
            raise AssertionError(key)
        bound[key] = original
    for tick, rid, stage in [(10, 1, 'final'), (15, 2, 'inspection'), (20, 2, 'final')]:
        producer = dict(requestId=rid, stage=stage, persona='disabled', outcome='success',
                        resultScope='local-switch-verification')
        rows.append(dict(category='virtual-step-witness', capturedTickMs=tick,
                         firstSample=dict(observedFrom='input-host-switch-verification', producer=producer)))
    base = dict(writer, kind='sample', inputSource='neptune-hid', connected=True,
                busTick=1, lx=0, ly=0, rx=0, ry=0, lt=0, rt=0)
    samples = [dict(base, t=t, buttons=int(t == 12), lx=int(t == 30))
               for t in (10, 11, 12, 13, 15, 20, 21, 30, 31)]
    samples.append(dict(base, t=12, buttons=0, writerProcessCreation100ns='124'))
    good = io.BytesIO()
    controls_seen = dict(calls=1, analogKnownCalls=1, buttonsOrHex='1000', ltMax=0, rtMax=0)
    window = dict(version=2, bindingGeneration=1, windowId=1, attempts=1, sdkReturned=1,
                  sdkThrew=0, pendingCompletions=0, liveFrame=dict(Calls=1), neutral=dict(Calls=0),
                  first=dict(ordinal=1), last=dict(ordinal=1), controls=dict(attempted=controls_seen))
    signal = dict(kind='host-virtual-signal', request=dict(binding, bindingGeneration=1), parameterWindow=window)
    tail = dict(signal, kind='host-virtual-signal-tail', parameterWindow=dict(
        window, version=1, windowId=2, first=dict(ordinal=2), last=dict(ordinal=2),
        liveFrame=dict(Calls=0), neutral=dict(Calls=1), controls=dict(attempted=dict(controls_seen, buttonsOrHex='0'))))
    with ZipFile(good, 'w') as z:
        failure = dict(event='hwinfo-management-failed', pid=7, writerProcessCreation100ns='123',
                       code=7, producerTimeout=dict(attempts=31, missingMappingAttempts=30))
        deferred = dict(event='hwinfo-recovery-launch-deferred', pid=7, writerProcessCreation100ns='123',
                        time='t1', policy='cancel-recovery-data-present', reason='shared-memory-data-present')
        lifecycle = [failure, dict(failure, writerProcessCreation100ns='999', code=15),
                     deferred, dict(deferred, time='t2', reason='other'),
                     dict(deferred, time='t3', writerProcessCreation100ns='999'),
                     dict(deferred, time='t4', event='hwinfo-recovery-retry-scheduled', retryAtTick=45)]
        for name in ('native-lifecycle.log', 'native-lifecycle.log.1'):
            z.writestr(name, '\n'.join(map(json.dumps, lifecycle)))
        z.writestr('input-host-signal.log', '\n'.join(map(json.dumps, [signal, tail, signal])))
        z.writestr('YeManCC-export-manifest.txt',
                   'processId=7\nappVersion=test\nexportOperation=' + json.dumps(op))
        machine = dict(resolved=True, deviceClass='HandheldCompanion.Devices.SteamDeck', board='test')
        snapshot = dict(session=1, relayEpoch=1, generation=1, seq=8, fpsActive=True, hwDown=True)
        z.writestr('monitor-export-state.json', json.dumps(dict(machine=machine, snapshot=snapshot)))
        detail = dict(writer, event='monitor-data-snapshot', snapshot=snapshot, producer=dict(healthy=False),
                      hwinfoFpsEvidence=dict(presented='no-game', displayed='no-game'))
        z.writestr('monitor-detail.log', json.dumps(detail))
        z.writestr('virtual-adaptation-session.jsonl', '\n'.join(map(json.dumps, rows)))
        for name in ('input-capture.jsonl', 'input-capture.jsonl.prev'):
            z.writestr(name, '\n'.join(map(json.dumps, samples)))
        seen = {}
        result = inspect(z, seen, {})
        windows = result['afterDisabledUntilNextObservedRequest']
        assert windows[1]['connectedSamples'] == 3 and windows[1]['buttonMaskChanges'] == 2
        assert windows[2]['connectedSamples'] == 2 and windows[2]['axisChanges'] == 1
        assert result['neptuneAfterLastObservedDisabledFinal'] == windows[2]
        assert result['newLocalFinals'][1]['physicalReturn'] is None
        assert not inspect(z, seen, {})['newLocalFinals']
    conflict = io.BytesIO(good.getvalue())
    with ZipFile(conflict, 'a') as z:
        z.writestr('monitor-detail.log.1', json.dumps(dict(detail, hwinfoFpsEvidence={})))
    partial = io.BytesIO(good.getvalue())
    with ZipFile(partial, 'a') as z:
        z.writestr('monitor-detail.log.1', '{')
    reports = list(reader['replay']([io.BytesIO(b'bad zip'), conflict, good, partial]))
    assert [r['error'] for r in reports[:2]] == ['BadZipFile', 'ValueError']
    assert len(reports[2]['newLocalFinals']) == 2
    timeout, = reports[2]['exportHwinfoFailures']
    cancelled, other, planned = reports[2]['newRecoveryDecisions']
    assert cancelled['dataPresentCancellation'] and not other['dataPresentCancellation']
    assert planned['retryAtTick'] == 45 and 'dataPresentCancellation' not in planned
    assert not reports[3]['newRecoveryDecisions']
    assert timeout['reason'] == 'unknown'
    with ZipFile(io.BytesIO(), 'w') as log:
        events = [dict(failure, code=2, detail='HWiNFO64.exe was not found'),
                  dict(failure, code=15, detail='Recovery scope invalidated'),
                  dict(failure, code=7, detail='Fresh HWiNFO shared memory was not confirmed within 30 seconds')]
        log.writestr('native-lifecycle.log', '\n'.join(map(json.dumps, events)))
        assert [e['reason'] for e in reader['recovery_failures'](log, (7, '123'))] == [
            'executable-not-found', 'scope-invalidated', 'shared-memory-timeout']
    assert timeout['code'] == 7 and timeout['timeout']['missingMappingAttempts'] == 30
    sdk, = reports[2]['newSdkWitnesses']
    assert sdk['nonzeroControls'] and sdk['game'] is None and sdk['driver'] is None
    assert not reports[3]['newSdkWitnesses']
    host = reports[2]['hostWindows']
    assert host['newWindows'] == host['attempts'] == 2
    assert host['neutralCalls'] == host['nonzeroButtonOrTriggerWindows'] == 1
    assert reports[3]['hostWindows']['attempts'] == 0
    for ordinal in (1, 4):
        altered = dict(window, windowId=3, first=dict(ordinal=ordinal), last=dict(ordinal=ordinal),
                       loss=dict(queueRejectedAttempts=2))
        with ZipFile(io.BytesIO(), 'w') as z:
            z.writestr('input-host-signal.log', '\n'.join(map(json.dumps, [signal, dict(signal, parameterWindow=altered)])))
            try:
                stats, _ = reader['host_windows'](z, {'host': {reader['host_binding'](binding)}}, {})
            except ValueError as err:
                assert ordinal == 1 and str(err) == 'overlapping host windows'
            else:
                assert ordinal == 4 and stats['retainedInteriorGaps'] == stats['exportQueueRejectedAttempts'] == 2
    assert reports[2]['fpsHistory']['exact'] == ('no-game', 'no-game')
    assert reports[2]['fpsHistory']['exactProducerHealthy'] is False
    assert reports[2]['fpsHistory']['newHealthCounts']['activeNoGameUnhealthy'] == 1
    assert not reports[3]['fpsHistory']['newHealthCounts']
    assert sum(reports[2]['fpsHistory']['newStates'].values()) == 1
    assert not reports[3]['fpsHistory']['newStates']
    assert reports[3]['fpsHistory']['malformedLines'] == 1
    with ZipFile(io.BytesIO(), 'w') as empty:
        missing = reader['read_input'](empty, (7, '123'), 30)
        assert reader['input_window'](missing, 0, 30)['connectedSamples'] is None
        empty.writestr('input-capture.jsonl', json.dumps(samples[0]))
        single = reader['read_input'](empty, (7, '123'), 30)
        assert reader['input_window'](single, 0, 30)['axisChanges'] is None
        assert reader['input_window'](single, 10, 30)['connectedSamples'] == 0


if __name__ == '__main__':
    check()
    print('Steam Deck field fixture windows PASS')
