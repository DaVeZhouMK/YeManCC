"""Read Steam Deck snapshots without extraction or device access."""
import json
from collections import Counter
from pathlib import Path
from zipfile import BadZipFile, ZipFile
from zlib import error as CompressionError


def member(z, name):
    entries = [e for e in z.infolist() if e.filename == name]
    if len(entries) != 1 or entries[0].file_size > 8 * 1024**2:
        raise ValueError(name)
    return z.read(entries[0]).decode('utf-8-sig')


def recovery_history(z, writer):
    failures = {}
    decisions = {}
    for name in ('native-lifecycle.log.1', 'native-lifecycle.log'):
        if name not in z.namelist():
            continue
        for line in member(z, name).splitlines():
            if 'hwinfo-management-failed' not in line and 'hwinfo-recovery-' not in line:
                continue
            row = json.loads(line)
            if (row.get('pid'), row.get('writerProcessCreation100ns')) != writer:
                continue
            event = row.get('event')
            if event in ('hwinfo-recovery-launch', 'hwinfo-recovery-launch-deferred',
                         'hwinfo-recovery-result-discarded', 'hwinfo-recovery-retry-scheduled'):
                decision = {k: row[k] for k in ('event', 'time', 'recoveryAttemptId', 'code',
                            'retryAtTick', 'powerGeneration', 'completedGeneration', 'currentGeneration',
                            'completedDemandGeneration', 'demandGeneration', 'policy', 'reason', 'result',
                            'producerPollTime') if k in row}
                if event == 'hwinfo-recovery-launch-deferred':
                    decision['dataPresentCancellation'] = (
                        row.get('policy') == 'cancel-recovery-data-present'
                        and row.get('reason') == 'shared-memory-data-present')
                decisions[json.dumps(decision, sort_keys=True)] = decision
                continue
            if event != 'hwinfo-management-failed':
                continue
            record = {k: row.get(k) for k in ('time', 'code', 'recoveryAttemptId',
                      'recoveryDemandGeneration', 'recoveryPowerGeneration', 'interruptedAt')}
            record['reason'] = {
                (2, 'HWiNFO64.exe was not found'): 'executable-not-found',
                (15, 'Recovery scope invalidated'): 'scope-invalidated',
                (7, 'Fresh HWiNFO shared memory was not confirmed within 30 seconds'): 'shared-memory-timeout',
            }.get((record['code'], row.get('detail')), 'unknown')
            timeout = row.get('producerTimeout')
            if timeout:
                record['timeout'] = {k: timeout.get(k) for k in
                                     ('attempts', 'missingMappingAttempts', 'qualified', 'pollAdvances')}
            failures[json.dumps(record, sort_keys=True)] = record
    return list(failures.values()), decisions


def recovery_failures(z, writer):
    return recovery_history(z, writer)[0]


def monitor_transitions(samples):
    pending = {}
    transitions = []
    for key, state in sorted(samples.items()):
        group, seq = key[:-1], key[-1]
        _, active, healthy, down, readable, at = state
        if active is not True or type(at) is not int:
            pending.pop(group, None)
        elif healthy is False and readable is False and down is True:
            pending.setdefault(group, (seq, at))
        elif healthy is True and readable is True and down is False:
            start = pending.pop(group, None)
            if start and at >= start[1]:
                transitions.append(dict(session=group[0], relayEpoch=group[1], generation=group[2],
                                        firstUnreadableSeq=start[0], firstHealthySeq=seq,
                                        observedSpanMs=at - start[1]))
        else:
            pending.pop(group, None)
    return transitions


def fps_history(z, writer, snap, prior):
    fields = ('session', 'relayEpoch', 'generation', 'seq')
    target = tuple(snap.get(k) for k in fields)
    samples = {}
    malformed = 0
    for name in ('monitor-detail.log.1', 'monitor-detail.log'):
        if name not in z.namelist():
            continue
        for line in member(z, name).splitlines():
            try:
                row = json.loads(line)
            except json.JSONDecodeError:
                malformed += 1
                continue
            if row.get('event') != 'monitor-data-snapshot':
                continue
            if (row.get('writerPid'), row.get('writerProcessCreation100ns')) != writer:
                continue
            data = row['snapshot']
            key = tuple(data.get(k) for k in fields)
            if None in key:
                malformed += 1
                continue
            evidence = row.get('hwinfoFpsEvidence', {})
            pair = (evidence.get('presented'), evidence.get('displayed'))
            producer = row.get('producer') or {}
            state = (pair, data.get('fpsActive'), producer.get('healthy'), data.get('hwDown'),
                     producer.get('readable'), row.get('observedAtMs'))
            if any(x is not None and type(x) is not bool for x in state[1:5]):
                raise ValueError('invalid FPS health flags')
            if samples.setdefault(key, state) != state:
                raise ValueError('conflicting FPS evidence')
    fresh = Counter()
    counts = Counter()
    for key, state in samples.items():
        pair, active, healthy, down = state[:4]
        identity = writer + key
        if identity not in prior:
            fresh[json.dumps(pair)] += 1
            if active is False:
                counts['inactive'] += 1
            if None in pair:
                counts[{True:'activeMissing', False:'inactiveMissing', None:'unknownDemandMissing'}[active]] += 1
            if healthy is False:
                counts['producerUnhealthy'] += 1
                if active is True and pair == ('no-game', 'no-game'):
                    counts['activeNoGameUnhealthy'] += 1
            if down is True:
                counts['hwDown'] += 1
        elif prior[identity] != state:
            raise ValueError('conflicting FPS evidence across exports')
    exact = samples.get(target)
    summary = dict(samples=len(samples), newStates=fresh, newHealthCounts=counts,
                   exportActiveReadTransitions=monitor_transitions(samples),
                   exact=exact[0] if exact else None, malformedLines=malformed,
                   exactProducerHealthy=exact[2] if exact else None,
                   noGame=sum(s[0] == ('no-game', 'no-game') for s in samples.values()))
    prior.update({writer + key: state for key, state in samples.items()})
    return summary


def read_input(z, writer, end):
    samples = {}
    available = False
    for name in ('input-capture.jsonl.prev', 'input-capture.jsonl'):
        if name not in z.namelist():
            continue
        for line in member(z, name).splitlines():
            row = json.loads(line)
            if row.get('kind') != 'sample':
                continue
            if (row.get('writerPid'), row.get('writerProcessCreation100ns')) != writer:
                continue
            if row['t'] > end:
                continue
            available = True
            if row.get('connected') is not True or row.get('inputSource') != 'neptune-hid':
                continue
            key = (row['t'], row['busTick'])
            state = tuple(row[k] for k in ('buttons', 'lx', 'ly', 'rx', 'ry', 'lt', 'rt'))
            if samples.setdefault(key, state) != state:
                raise ValueError('conflicting local input')
    return samples if available else None


def input_window(samples, start, end):
    if samples is None:
        return dict(startExclusive=start, endInclusive=end, connectedSamples=None,
                    buttonMaskChanges=None, axisChanges=None, buttonsHeldSamples=None,
                    firstTick=None, lastTick=None)
    keys = sorted(k for k in samples if start < k[0] <= end)
    states = [samples[k] for k in keys]
    return dict(startExclusive=start, endInclusive=end, connectedSamples=len(keys),
                buttonsHeldSamples=sum(bool(s[0]) for s in states),
                firstTick=keys[0][0] if keys else None, lastTick=keys[-1][0] if keys else None,
                buttonMaskChanges=sum(a[0] != b[0] for a, b in zip(states, states[1:])) if len(keys) > 1 else None,
                axisChanges=sum(a[1:] != b[1:] for a, b in zip(states, states[1:])) if len(keys) > 1 else None)


def sdk_receipts(frame):
    receipt = frame['nativeReceiptJson']
    request = frame['replayRequest']
    if (receipt['command'] != 'SUBMIT_FRAME' or request['command'] != receipt['command']
            or not frame['requestId'] or frame['requestId'] != request['requestId']
            or receipt['requestId'] != frame['requestId']
            or not receipt['sequence'] == frame['commandSequence'] == request['sequence']):
        raise ValueError('SDK receipt frame mismatch')
    for witness in receipt['sdkFirstWitnesses']:
        sample = witness['sample']
        bound = sample['request']
        fields = ('runId', 'hostInstanceId', 'epoch', 'persona', 'targetId', 'requestId',
                  'powerGeneration', 'configHash', 'configRevision', 'profileIdentity')
        if (any(bound[k] != receipt[k] or bound[k] is None for k in fields)
                or bound['commandSequence'] != receipt['sequence']
                or not bound['sampleSequence'] == frame['wireSampleSequence'] == request['sampleSequence']
                or not bound['monotonicTick'] == frame['wireMonotonicTick'] == request['monotonicTick']):
            raise ValueError('SDK witness identity mismatch')
        identity = (bound['runId'], bound['hostInstanceId'], bound['epoch'],
                    bound['requestId'], bound['commandSequence'], sample['ordinal'])
        controls = sample['canonical']
        keys = ('buttons', 'backButtons', 'screenButtons', 'lx', 'ly', 'rx', 'ry', 'lt', 'rt')
        values = tuple(controls[k] for k in keys)
        if not all(type(v) in (int, float) for v in values):
            raise ValueError('SDK controls unavailable')
        yield identity, dict(persona=bound['persona'], hostStatus=receipt['status'],
                             hostOk=receipt['ok'], sdkOutcome=witness['outcome'],
                             nonzeroControls=any(values), driver=sample.get('driverDeliveryProven'),
                             steam=sample.get('steamConsumptionProven'), game=sample.get('gameConsumptionProven'))


def host_binding(record):
    return tuple(record[k] for k in ('runId', 'hostInstanceId', 'epoch', 'persona',
                 'targetId', 'powerGeneration', 'configHash', 'configRevision', 'profileIdentity'))


def writer_counters(row):
    writer = row.get('logWriter') or {}
    shared = writer.get('sharedQueue') or {}
    loss = (row.get('parameterWindow') or {}).get('loss') or {}
    return {**{k: writer.get(k) for k in ('rejected', 'failed', 'invalid')},
            **{k: loss.get(k) for k in ('queueRejectedWindows', 'queueRejectedAttempts')},
            **{k: shared.get(k) for k in ('DroppedFull', 'DroppedBusy', 'DroppedClosed', 'Discarded')}}


def export_gap_details(groups):
    details = []
    for windows in groups.values():
        ordered = sorted(windows.items())
        for (_, (last, before)), (first, (_, after)) in zip(ordered, ordered[1:]):
            if first <= last + 1:
                continue
            delta = {}
            for key, a in before.items():
                b = after[key]
                delta[key] = b - a if type(a) is int and type(b) is int and 0 <= a <= b else None
            details.append(dict(firstMissing=last + 1, lastMissing=first - 1,
                                nonAtomicWriterDelta=delta))
    return details


def host_windows(z, bindings, seen):
    """Count parameter windows once, including tail summaries without extra SDK calls."""
    added = {}
    matched = 0
    rejected = {}
    groups = {}
    for name in ('input-host-signal.log.1', 'input-host-signal.log'):
        if name not in z.namelist():
            continue
        for line in member(z, name).splitlines():
            row = json.loads(line)
            if row.get('kind') not in ('host-virtual-signal', 'host-virtual-signal-tail'):
                continue
            w = row.get('parameterWindow')
            if not w or w.get('version') not in (1, 2):
                continue
            request = row['request']
            if request.get('hostInstanceId') not in bindings:
                continue
            binding = host_binding(request)
            if binding not in bindings[request['hostInstanceId']]:
                continue
            if w['bindingGeneration'] != request['bindingGeneration']:
                raise ValueError('host generation mismatch')
            key = ('host-window', binding, w['bindingGeneration'], w['windowId'])
            loss = w.get('loss') or {}
            if 'queueRejectedAttempts' in loss:
                rejected[key[:-1]] = max(rejected.get(key[:-1], 0), loss['queueRejectedAttempts'])
            c = w['controls']['attempted']
            counts = (w['attempts'], w['sdkReturned'], w['sdkThrew'], w['pendingCompletions'],
                      w['liveFrame']['Calls'], c['calls'], c['analogKnownCalls'])
            if (any(type(v) is not int or v < 0 for v in counts)
                    or sum(counts[1:4]) != counts[0] or counts[4] > counts[0]
                    or not counts[6] <= counts[5] <= counts[0]):
                raise ValueError('host window accounting')
            first, last = w['first']['ordinal'], w['last']['ordinal']
            groups.setdefault(key[:-1], {})[first] = (last, writer_counters(row))
            if last - first + 1 != counts[0]:
                raise ValueError('host ordinal span')
            value = (*counts, int(c['buttonsOrHex'], 16), c['ltMax'], c['rtMax'],
                     w['neutral']['Calls'], first, last)
            if seen.get(key, added.get(key, value)) != value:
                raise ValueError('conflicting host window')
            matched += 1
            if key not in seen:
                added[key] = value
    stats = None
    if matched:
        spans = {}
        for records in (seen, added):
            for key, value in records.items():
                if key[0] == 'host-window' and key[1][1] in bindings:
                    spans.setdefault(key[:-1], []).append(value[-2:])
        gaps = 0
        for entries in spans.values():
            entries.sort()
            if any(b[0] <= a[1] for a, b in zip(entries, entries[1:])):
                raise ValueError('overlapping host windows')
            gaps += sum(b[0] - a[1] - 1 for a, b in zip(entries, entries[1:]))
        stats = dict(newWindows=len(added), attempts=sum(v[0] for v in added.values()),
                     exportGaps=export_gap_details(groups),
                     retainedInteriorGaps=gaps,
                     exportQueueRejectedAttempts=sum(rejected.values()) if rejected else None,
                     neutralCalls=sum(v[10] for v in added.values()),
                     returned=sum(v[1] for v in added.values()), threw=sum(v[2] for v in added.values()),
                     liveFrameCalls=sum(v[4] for v in added.values()),
                     buttonCallsObserved=sum(v[5] for v in added.values()),
                     triggerCallsObserved=sum(v[6] for v in added.values()),
                     nonzeroButtonOrTriggerWindows=sum(any(v[7:10]) for v in added.values()))
    return stats, added


def inspect(z, seen, prior):
    manifest = dict(line.split('=', 1) for line in
                    member(z, 'YeManCC-export-manifest.txt').splitlines() if '=' in line)
    op = json.loads(manifest['exportOperation'])
    monitor = json.loads(member(z, 'monitor-export-state.json'))
    machine = monitor['machine']
    if not machine['resolved'] or machine['deviceClass'] != 'HandheldCompanion.Devices.SteamDeck':
        raise ValueError('not resolved SteamDeck')
    snap = monitor['snapshot']
    lines = iter(member(z, 'virtual-adaptation-session.jsonl').splitlines())
    header = json.loads(next(lines))
    writer = (op['writerPid'], op['writerProcessCreation100ns'])
    if (header['exportOperation'] != op or not header['snapshotAvailable']
            or writer != (header['writerPid'], header['writerProcessCreation100ns'])
            or str(writer[0]) != manifest['processId']):
        raise ValueError('session identity')
    finals = {}
    sdk = {}
    bindings = {}
    visibility = []
    latest = None
    requests = {}
    disabled = {}
    for line in lines:
        row = json.loads(line)
        if row.get('category') == 'virtual-sdk-first-witness':
            for identity, evidence in sdk_receipts(row['firstSample']):
                bindings.setdefault(identity[1], set()).add(host_binding(row['firstSample']['nativeReceiptJson']))
                key = (*writer, 'sdk', *identity)
                if seen.get(key, sdk.get(key, evidence)) != evidence:
                    raise ValueError('conflicting SDK witness')
                if key not in seen:
                    sdk[key] = evidence
            continue
        if row.get('category') != 'virtual-step-witness':
            continue
        sample = row['firstSample']
        if sample['observedFrom'].startswith('input-host-switch-'):
            producer = sample['producer']
            rid = producer.get('requestId')
            tick = row['capturedTickMs']
            if rid and not producer.get('replay'):
                requests[rid] = min(requests.get(rid, tick), tick)
        if sample['observedFrom'] == 'input-host-release-visibility':
            p = sample['producer']
            visibility.append(dict(tick=row.get('capturedTickMs'), phase=p.get('snapshotPhase'),
                                   disposition=p.get('disposition'), readback=p.get('readback'),
                                   hidden=p.get('physicalHiddenByHidHide')))
            continue
        if sample['observedFrom'] != 'input-host-switch-verification':
            continue
        p = sample['producer']
        if p['stage'] != 'final' or p.get('replay') is True:
            continue
        key = (*writer, p['requestId'])
        if latest is None or row['capturedTickMs'] >= latest[0]:
            latest = (row['capturedTickMs'], p['persona'], p['requestId'])
        if p.get('resultScope') != 'local-switch-verification':
            raise ValueError('unexpected verification scope')
        result = dict(persona=p['persona'], outcome=p['outcome'], reason=p.get('finalReason'),
                      evidence=p.get('lastInspectionEvidence'), physicalReturn=p.get('physicalReturnVerified'),
                      gameInput=p.get('gameInputVerified'))
        if p['persona'] == 'disabled':
            disabled[p['requestId']] = (row['capturedTickMs'], p['outcome'])
            result.update(signalRequired=p.get('offSignalCheckRequired'),
                          returnPending=p.get('offSignalReturnDutyPending'))
        if seen.get(key, finals.get(key, result)) != result:
            raise ValueError('conflicting final')
        if key not in seen:
            finals[key] = result
    end = int(op['startedTickMs'])
    samples = read_input(z, writer, end)
    windows = {}
    for rid, (start, outcome) in disabled.items():
        stop = min([end] + [t - 1 for other, t in requests.items() if other > rid])
        if start <= stop:
            windows[rid] = dict(input_window(samples, start, stop), requestId=rid, outcome=outcome)
    local = windows.get(latest[2]) if latest else None
    failures, decisions = recovery_history(z, writer)
    new_decisions = {(*writer, 'recovery', key): value for key, value in decisions.items()
                     if (*writer, 'recovery', key) not in seen}
    report = dict(version=manifest['appVersion'], export=op['id'], board=machine['board'],
                  exportHwinfoFailures=failures, newRecoveryDecisions=list(new_decisions.values()),
                  neptuneAfterLastObservedDisabledFinal=local,
                  afterDisabledUntilNextObservedRequest=windows,
                  retainedNeptune=input_window(samples, -1, end),
                  releaseVisibilityFirstSamples=visibility,
                  newSdkWitnesses=list(sdk.values()),
                  fpsActive=snap.get('fpsActive'), fpsPresent=snap.get('fpsPresent'),
                  topPresent=snap.get('topPresent'), busyDrops=header['busyDropsAtSnapshot'],
                  newLocalFinals={k[-1]: v for k, v in finals.items()})
    report['hostWindows'], added = host_windows(z, bindings, seen)
    report['fpsHistory'] = fps_history(z, writer, snap, prior)
    seen.update(added)
    seen.update(new_decisions)
    seen.update(finals)
    seen.update(sdk)
    return report


def replay(paths):
    seen, prior = {}, {}
    for path in paths:
        try:
            with ZipFile(path) as archive:
                report = inspect(archive, seen, prior)
        except (BadZipFile, CompressionError, EOFError, OSError, ValueError, KeyError,
                StopIteration, TypeError, AttributeError, RuntimeError) as error:
            yield dict(rejected=True, archive=getattr(path, 'name', 'memory'),
                       error=type(error).__name__)
            continue
        yield report


if __name__ == '__main__':
    root = Path(__file__).resolve().parents[4] / '\u65e5\u5fd7' / 'SD'
    paths = sorted(root.glob('YeManCC-logs-*.zip'))
    if not paths:
        raise SystemExit('No SD exports found')
    failed = False
    for report in replay(paths):
        failed |= report.get('rejected', False) or bool(report['fpsHistory']['malformedLines'])
        print(json.dumps(report))
    raise SystemExit(int(failed))
