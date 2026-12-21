"""Read Steam Deck snapshots without extraction or device access."""
import argparse
from io import BytesIO, TextIOWrapper
import os
import runpy
import shutil
import struct
import hashlib
import subprocess
import json
import math
from collections import Counter
from datetime import datetime, timedelta
from pathlib import Path
from zipfile import BadZipFile, ZipFile
from zlib import error as CompressionError


class DuplicateField(ValueError):
    pass


def unique_fields(pairs):
    # The default last-key-wins decoder can silently relabel an export or
    # witness. Check decoded names at every depth, including escaped aliases.
    result = dict(pairs)
    if len(result) != len(pairs):
        raise DuplicateField('duplicate JSON field')
    return result


def field_json(data):
    return json.loads(data, object_pairs_hook=unique_fields)


def checked_member(z, name):
    entries = [e for e in z.infolist() if e.filename == name]
    if len(entries) != 1 or entries[0].file_size > 8 * 1024**2:
        raise ValueError(name)
    return entries[0]


def member(z, name):
    return z.read(checked_member(z, name)).decode('utf-8-sig')


MAX_LOG_ROW_BYTES = 1024**2


def member_lines(z, name):
    # TextIOWrapper handles BOM and CRLF even across read boundaries. Preserve
    # the other splitlines separators without materializing a whole member.
    chunks = []
    size = 0
    with z.open(checked_member(z, name)) as raw, TextIOWrapper(raw, encoding='utf-8-sig') as lines:
        while block := lines.read(64*1024):
            for part in block.splitlines(keepends=True):
                complete = part[-1] in '\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029'
                text = part[:-1] if complete else part
                size += len(text.encode('utf-8'))
                if size > MAX_LOG_ROW_BYTES:
                    raise ValueError('oversize log row')
                if complete:
                    yield ''.join(chunks) + text if chunks else text
                    chunks.clear()
                    size = 0
                else:
                    chunks.append(text)
        if chunks:
            yield ''.join(chunks)


def no_request_stage(row):
    if (row.get('desktopIsolationTrialSupported') is not True or row.get('backend') != 'ymcc'
            or row.get('desktopInputPending') is not True or 'desktopIsolationRequestInput' not in row
            or row['desktopIsolationRequestInput'] is not None):
        return None
    if any('desktopIsolation'+field in row for field in ('RequestStartedTick', 'RequestPower', 'RefreshTick',
                                                        'VisibilityStarted', 'ReconnectFlags')):
        return 'UNQUALIFIED'
    if 'desktopMouseNoRequestStageV1' not in row:
        return 'NOT_RECORDED'
    stage = row['desktopMouseNoRequestStageV1']
    return stage if stage in ('mode-off', 'external-priority-owner', 'power-not-ready', 'virtual-persona',
                              'retry-route-not-ready', 'initial-route-not-ready', 'admission-changed', 'waiting',
                              'request-context-changed', 'power-context-changed', 'policy-context-changed',
                              'request-replaced', 'source-binding-changed') else 'UNQUALIFIED'


def mouse_context_summary(rows, writer, seen):
    records = {}
    for row in rows:
        seq, power = row.get('sequence'), row.get('powerGeneration')
        if type(seq) is not int or type(power) is not int:
            continue
        key = (*writer, 'mouse-context', power, seq)
        pending = row.get('desktopMousePendingRequestV1') or {}
        request = pending.get('requestSequence') if pending.get('requestPowerGeneration') == power else None
        value = tuple(row.get(k) for k in ('mode', 'policyReason', 'foregroundCategory', 'requestedOn',
                                          'on', 'reason', 'time', 'desktopInputPending')) + (request, no_request_stage(row))
        if records.setdefault(key, value) != value or seen.get(key, value) != value:
            raise ValueError('conflicting mouse context')
    added = {k:v for k,v in records.items() if k not in seen}
    counts, next_rows = Counter(), Counter()
    requests = set()
    adjacent_losses = []
    new_losses = []
    no_request = Counter()
    waiting_outcomes = Counter()
    pending = None
    for key in sorted(records):
        mode, policy, category, requested, on, reason, _, desktop_pending, request, stage = records[key]
        if pending and (pending[:-1] != key[:-1] or pending[-1]+1 != key[-1]):
            waiting_outcomes['gapOrPowerChange'] += 1
            pending = None
        if (mode == 'auto' and requested is True and on is False
                and reason == 'desktop_exclusive_input_pending' and desktop_pending is True):
            if pending or stage == 'request-context-changed':
                pending = key
        elif pending:
            if mode != 'auto':
                outcome = 'modeChanged'
            elif on is True and reason == 'backend_started':
                outcome = 'backendStarted'
            elif policy in ('game_library_foreground', 'game_foreground', 'ymcc_foreground_paused',
                             'desktop_exclusive_input_lost', 'power_not_ready'):
                outcome = policy
            else:
                outcome = 'unknown'
            waiting_outcomes[outcome] += 1
            pending = None
    if pending:
        waiting_outcomes['endOfExport'] += 1
    for key, value in records.items():
        mode, policy, category, requested, on, reason, _, desktop_pending, request, stage = value
        if mode != 'auto':
            continue
        counts['auto'] += 1
        if requested is True and on is True and reason == 'backend_started':
            following = records.get((*key[:-1], key[-1]+1))
            if (following and following[0] == mode and following[1] == 'desktop_exclusive_input_lost'
                    and following[4] is False):
                try:
                    delta = datetime.fromisoformat(following[6]) - datetime.fromisoformat(value[6])
                except (TypeError, ValueError):
                    delta = None
                # Sequence adjacency only. Repeated backend_started rows may describe one active period.
                first = key
                while (candidate := records.get((*key[:-1], first[-1]-1))) is not None:
                    if (candidate[0] != mode or candidate[3] is not True or candidate[4] is not True
                            or candidate[5] != 'backend_started'):
                        break
                    first = (*key[:-1], first[-1]-1)
                span = None
                try:
                    times = [datetime.fromisoformat(records[(*key[:-1], seq)][6])
                             for seq in range(first[-1], key[-1]+2)]
                    if all(a <= b for a, b in zip(times, times[1:])):
                        span = round((times[-1]-times[0]).total_seconds()*1000)
                except (TypeError, ValueError):
                    pass
                loss = dict(powerGeneration=key[-2], startSeq=key[-1], lossSeq=key[-1]+1,
                            firstObservedOnSeq=first[-1], observedOnRows=key[-1]-first[-1]+1,
                            observedSpanMs=span,
                            wallMs=round(delta.total_seconds()*1000) if delta is not None and delta.days >= 0 else None)
                adjacent_losses.append(loss)
                if key in added or (*key[:-1], key[-1]+1) in added:
                    new_losses.append(loss)
        if policy == 'desktop_exclusive_input_lost':
            counts['exclusiveLost'] += 1
            if category == 'ordinary':
                counts['ordinaryLost'] += 1
        if requested is True and on is False and reason == 'desktop_exclusive_input_pending':
            counts['waiting'] += 1
            if type(request) is int and request > 0:
                requests.add((key[-2],request))
            else:
                counts['noRequestIdentity'] += 1
                if stage is not None:
                    no_request[stage] += 1
            following = records.get((*key[:-1],key[-1]+1))
            if following is None:
                next_rows['noAdjacentSamePower'] += 1
            elif following[0] != mode:
                next_rows['modeChanged'] += 1
            elif following[4] is True:
                next_rows['on'] += 1
            else:
                next_rows[following[1] or 'unknown'] += 1
    return dict(exportRows=len(records), newRows=len(added), exportAuto=counts,
                autoPendingWithoutRequest=no_request,
                exportChangedContextWaitOutcomes=waiting_outcomes,
                newAdjacentAutoLosses=new_losses[:32], newAdjacentAutoLossCount=len(new_losses),
                adjacentAutoLosses=adjacent_losses[:32], adjacentAutoLossCount=len(adjacent_losses),
                exportAutoWaitingRequests=len(requests), nextAfterAutoWaiting=next_rows), added


def isolation_timeline(events):
    """Same writer, power generation and edge only. No physical recovery inference."""
    groups = {}
    for x in events:
        power, edge = x.get('powerGeneration'), x.get('edge')
        if (type(power) is not int or type(edge) is not int or power != x.get('currentPowerGeneration')
                or x.get('desktopMouse') is not True or x.get('desktopMouseBackend') != 'ymcc'):
            continue
        try:
            at = datetime.fromisoformat(x['time'])
        except (ValueError, TypeError, KeyError):
            continue
        if at.tzinfo is not None:
            continue
        group = groups.setdefault((power, edge), {})
        reason = x.get('reason')
        if reason in ('native-foreground-entered', 'desktop-topology-unverified',
                      'desktop-mouse-provider-stop-pending'):
            group.setdefault(reason, set()).add(at)
        if x.get('configurationReturned') is True:
            group.setdefault('returned', set()).add(at)
            if (reason == 'foreground-or-config-transition' and x.get('cycleForRestore') is True
                    and x.get('cycleAccepted') is True and x.get('refreshSeriesActive') is False
                    and x.get('refreshFailed') is False):
                group.setdefault('refresh', set()).add(at)
    results = []
    for (power, edge), group in groups.items():
        failures = group.get('desktop-topology-unverified', set())
        if len(failures) != 1:
            continue
        at, = failures
        row = dict(powerGeneration=power, edge=edge, topologyUnverifiedAt=at.isoformat())
        entered = group.get('native-foreground-entered', set())
        if len(entered) == 1 and min(entered) <= at:
            row['afterEntryMs'] = round((at-min(entered)).total_seconds()*1000)
        for label, field in [('desktop-mouse-provider-stop-pending', 'stopPendingMs'),
                             ('returned', 'configurationReturnedMs'), ('refresh', 'refreshTerminalMs')]:
            first = min((t for t in group.get(label, ()) if t >= at), default=None)
            if first is not None:
                row[field] = round((first-at).total_seconds()*1000)
        results.append(row)
    return results


def resume_windows(notifications, decisions):
    # Export-local wall time only. A notification can arrive after the monitor defers.
    groups = {}
    for row in [*notifications.values(), *decisions]:
        event = row['event']
        if event != 'power-resume-notification' and not (
                event == 'hwinfo-recovery-launch-deferred' and row.get('reason') == 'post-resume-wait'
                and row.get('policy') == 'wait-then-decide'):
            continue
        power = row.get('powerGeneration')
        if type(power) is not int or power <= 0:
            continue
        try:
            wall = datetime.fromisoformat(row['time'])
        except (TypeError, KeyError, ValueError):
            continue
        if wall.tzinfo is not None:
            continue
        groups.setdefault(power, []).append((wall, row))
    windows = []
    for power, entries in sorted(groups.items()):
        entries.sort(key=lambda item: item[0])
        waits = [wall for wall, row in entries if row['event'] == 'hwinfo-recovery-launch-deferred']
        if not waits:
            continue
        edges = [dict(row, wallOffsetMs=round((wall-waits[0]).total_seconds()*1000))
                 for wall, row in entries if row['event'] == 'power-resume-notification']
        windows.append(dict(powerGeneration=power, firstWaitAt=waits[0].isoformat(timespec='milliseconds'),
                            waitRecords=len(waits), notifications=edges))
        first = [row.get('resumeTimerRemainingMs') for wall,row in entries
                 if wall == waits[0] and row['event'] == 'hwinfo-recovery-launch-deferred']
        if all(type(value) is int and value == first[0] for value in first):
            windows[-1]['remainingAtFirstWaitMs'] = first[0]
    return windows


def recovery_history(z, writer, mouse=None, isolation=None, notifications=None):
    failures = {}
    decisions = {}
    for name in ('native-lifecycle.log.1', 'native-lifecycle.log'):
        if name not in z.namelist():
            continue
        for line in member_lines(z, name):
            if ((notifications is None or 'power-resume-notification' not in line)
                    and 'hwinfo-management-' not in line and 'hwinfo-recovery-' not in line
                    and (mouse is None or 'mouse-mode-context' not in line)
                    and (isolation is None or 'native-foreground-isolation' not in line)):
                continue
            row = field_json(line)
            if not matches_writer(row, writer, 'pid'):
                continue
            event = row.get('event')
            if event == 'power-resume-notification' and notifications is not None:
                edge = {k: row.get(k) for k in ('time', 'event', 'powerGeneration', 'powerLifecycle', 'reason', 'work')}
                notifications[json.dumps(edge, sort_keys=True)] = edge
                continue
            if event == 'native-foreground-isolation' and isolation is not None:
                isolation.append({k:row.get(k) for k in ('powerGeneration', 'currentPowerGeneration', 'edge',
                    'desktopMouse', 'desktopMouseBackend', 'time', 'reason', 'configurationReturned',
                    'cycleForRestore', 'cycleAccepted', 'refreshSeriesActive', 'refreshFailed')})
                continue
            if event == 'mouse-mode-context' and mouse is not None:
                mouse.append(row)
                continue
            if event == 'hwinfo-management-complete':
                attempt = row.get('recoveryAttemptId')
                if type(attempt) is not int or attempt <= 0:
                    continue
            if event in ('hwinfo-management-complete', 'hwinfo-recovery-launch', 'hwinfo-recovery-launch-deferred',
                         'hwinfo-recovery-result-discarded', 'hwinfo-recovery-retry-scheduled'):
                decision = {k: row[k] for k in ('event', 'time', 'recoveryAttemptId', 'code',
                            'retryAtTick', 'powerGeneration', 'completedGeneration', 'currentGeneration',
                            'completedDemandGeneration', 'demandGeneration', 'policy', 'reason', 'result',
                            'producerPollTime', 'recoveryDemandGeneration', 'recoveryPowerGeneration',
                            'ok', 'configurationConfirmed', 'dataReady') if k in row}
                if event == 'hwinfo-recovery-launch-deferred':
                    if (row.get('policy') == 'wait-then-decide'
                            and row.get('reason') == 'post-resume-wait'):
                        # A non-ready power phase can defer even after the timer expires.
                        age, wait = row.get('ageMs'), row.get('waitMs')
                        decision.update(ageMs=age, waitMs=wait, powerLifecycle=row.get('powerLifecycle'))
                        if type(age) is int and age >= 0 and type(wait) is int and wait > 0:
                            decision['resumeTimerRemainingMs'] = max(0, wait - age)
                    decision['dataPresentCancellation'] = (
                        row.get('policy') == 'cancel-recovery-data-present'
                        and row.get('reason') == 'shared-memory-data-present')
                if (event == 'hwinfo-management-complete' and row.get('detail') == 'continuing-producer-confirmed'
                        and type(row.get('code')) is int and row['code'] == 0
                        and row.get('ok') is True and row.get('dataReady') is True):
                    decision['reason'] = 'continuing-producer-confirmed'
                decisions[json.dumps(decision, sort_keys=True)] = decision
                continue
            if event != 'hwinfo-management-failed':
                continue
            record = {k: row.get(k) for k in ('time', 'code', 'recoveryAttemptId', 'powerGeneration',
                      'recoveryDemandGeneration', 'recoveryPowerGeneration', 'interruptedAt')}
            record['reason'] = {
                (2, 'HWiNFO64.exe was not found'): 'executable-not-found',
                (15, 'Recovery scope invalidated'): 'scope-invalidated',
                (15, 'Recovery observation interrupted after producer launch; observation did not stop the producer'):
                    'observation-interrupted-after-launch',
                (7, 'Fresh HWiNFO shared memory was not confirmed within 30 seconds'): 'shared-memory-timeout',
            }.get((record['code'], row.get('detail')), 'unknown')
            timeout = row.get('producerTimeout')
            if timeout:
                record['timeout'] = {k: timeout.get(k) for k in
                                     ('attempts', 'missingMappingAttempts', 'qualified', 'pollAdvances')}
            failures[json.dumps(record, sort_keys=True)] = record
    return list(failures.values()), decisions


def recovery_intervals(events, failures=()):
    """Match only unique pairs retained in this writer's export, using wall timestamps."""
    groups = {}
    for event in [*events, *(dict(f, event='hwinfo-management-failed') for f in failures)]:
        name = event['event']
        if name not in ('hwinfo-recovery-launch', 'hwinfo-management-complete', 'hwinfo-management-failed',
                        'hwinfo-recovery-result-discarded', 'hwinfo-recovery-retry-scheduled'):
            continue
        attempt, power = event.get('recoveryAttemptId'), event.get('powerGeneration')
        if name == 'hwinfo-recovery-result-discarded':
            power = event.get('completedGeneration', power)
        if type(attempt) is not int or attempt <= 0 or type(power) is not int:
            continue
        starts, ends, actions = groups.setdefault((attempt, power), ([], [], []))
        if name == 'hwinfo-recovery-launch':
            starts.append(event)
        elif name.startswith('hwinfo-management-'):
            ends.append(event)
        else:
            actions.append(event)
    intervals = []
    for (attempt, power), (starts, ends, actions) in groups.items():
        if len(starts) != 1 or len(ends) != 1:
            continue
        start, end = starts[0], ends[0]
        if (start.get('result') != 'queued' or type(end.get('recoveryPowerGeneration')) is not int
                or end['recoveryPowerGeneration'] != power):
            continue
        try:
            delta = datetime.fromisoformat(end['time']) - datetime.fromisoformat(start['time'])
        except (TypeError, KeyError, ValueError):
            continue
        if delta.days < 0:
            continue
        intervals.append(dict(recoveryAttemptId=attempt, powerGeneration=power,
                              queuedAt=start['time'], completedAt=end['time'],
                              wallMs=round(delta.total_seconds()*1000), terminal=end['event'],
                              reason=end.get('reason'), ok=end.get('ok'),
                              code=end.get('code'), dataReady=end.get('dataReady')))
        if (len(actions) == 1 and type(end.get('code')) is int
                and type(actions[0].get('code')) is int and actions[0]['code'] == end['code']):
            completed = actions[0].get('completedDemandGeneration')
            demand = end.get('recoveryDemandGeneration')
            if completed is not None and demand is not None and (
                    type(completed) is not int or type(demand) is not int or completed != demand):
                continue
            try:
                lag = datetime.fromisoformat(actions[0]['time']) - datetime.fromisoformat(end['time'])
            except (TypeError, KeyError, ValueError):
                continue
            if lag.days >= 0:
                intervals[-1].update(action=actions[0]['event'], actionDelayMs=round(lag.total_seconds()*1000))
                action = actions[0]
                if action['event'] == 'hwinfo-recovery-retry-scheduled':
                    # Adjacent attempts within one export. Wall time cannot establish tick expiry.
                    starts_next, ends_next, _ = groups.get((attempt+1, power), ([], [], []))
                    if len(starts_next) == len(ends_next) == 1:
                        queued, finished = starts_next[0], ends_next[0]
                        if (queued.get('result') == 'queued' and type(demand) is int and demand > 0
                                and type(finished.get('recoveryDemandGeneration')) is int
                                and finished['recoveryDemandGeneration'] == demand
                                and type(finished.get('recoveryPowerGeneration')) is int
                                and finished['recoveryPowerGeneration'] == power):
                            try:
                                start_time = datetime.fromisoformat(queued['time'])
                                gap = start_time - datetime.fromisoformat(action['time'])
                                ordered = start_time <= datetime.fromisoformat(finished['time'])
                            except (KeyError, TypeError, ValueError):
                                continue
                            if ordered and gap.days >= 0:
                                intervals[-1].update(nextQueuedAttempt=attempt+1,
                                    scheduleToNextQueueWallMs=round(gap.total_seconds()*1000))
                if action['event'] == 'hwinfo-recovery-result-discarded':
                    for label, old, new in [('powerChanged', 'completedGeneration', 'currentGeneration'),
                                            ('demandChanged', 'completedDemandGeneration', 'demandGeneration')]:
                        if all(type(action.get(k)) is int and action[k] > 0 for k in (old, new)):
                            intervals[-1][label] = action[old] != action[new]
    return intervals


def recovery_failures(z, writer):
    return recovery_history(z, writer)[0]


def monitor_transitions(samples):
    pending = {}
    transitions = []
    for key, state in sorted(samples.items()):
        group, seq = key[:-1], key[-1]
        _, active, healthy, down, readable, at = state[:6]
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


def readable_recovery(samples):
    results = []
    previous = None
    for key, state in sorted(samples.items()):
        if previous is not None:
            old, prior = previous
            if (old[:-1] == key[:-1] and type(old[-1]) is int and key[-1] == old[-1]+1
                    and prior[1:5] == (True, False, True, True)
                    and state[1:5] == (True, True, False, True)
                    and all(type(v) is int and v > 0 for v in (prior[5], state[5], prior[8], state[8]))
                    and state[5] >= prior[5] and state[8] > prior[8]):
                results.append(dict(session=key[0], relayEpoch=key[1], generation=key[2],
                                    previousSeq=old[-1], healthySeq=key[-1],
                                    pollAdvanceSeconds=state[8]-prior[8], observedGapMs=state[5]-prior[5],
                                    publication=fps_publication(state[6], state[5])))
        previous = key, state
    return results


def generation_fps_gaps(samples):
    """Describe contiguous, healthy samples after a generation change."""
    slots = {}
    for key in samples:
        slot = key[:2] + key[3:]
        slots[slot] = key if slot not in slots else None
    gaps = []
    for (session, relay, seq), key in sorted(slots.items()):
        prev = slots.get((session, relay, seq-1))
        if not key or not prev or key[2] <= prev[2]:
            continue
        before = samples[prev]
        if (before[1:5] != (True, True, False, True) or type(before[5]) is not int
                or before[5] <= 0 or not fps_publication(before[6], before[5]).startswith('hwinfo-')):
            continue
        count, last = 0, before[5]
        stop, elapsed = 'end-or-discontinuity', None
        while slots.get((session, relay, seq+count)) == key[:3]+(seq+count,):
            state = samples[key[:3]+(seq+count,)]
            if type(state[5]) is not int or state[5] <= last:
                stop = 'invalid-clock'
                break
            if state[1:5] != (True, True, False, True):
                stop = 'health-or-demand-change'
                break
            publication = fps_publication(state[6], state[5])
            if publication.startswith('hwinfo-'):
                stop, elapsed = publication, state[5]-samples[key][5]
                break
            if publication != 'absent' or 'usable-row' not in state[0]:
                stop = 'row-or-source-change'
                break
            count += 1
            last = state[5]
        if count:
            gaps.append(dict(session=session, relayEpoch=relay, previousGeneration=prev[2],
                             generation=key[2], firstSeq=seq, missingSamples=count,
                             nextObservation=stop, observedToPublicationMs=elapsed))
    return gaps


def generation_health_edges(samples):
    # Sequence continuity can span monitor generations. This describes two
    # observations only, without attributing recovery to a specific action.
    by_sequence = {}
    for key in samples:
        slot = key[:2] + key[3:]
        by_sequence[slot] = key if slot not in by_sequence else None
    edges = []
    for (session, relay, seq), key in sorted(by_sequence.items()):
        old = by_sequence.get((session, relay, seq-1))
        if not old or not key or key[2] <= old[2]:
            continue
        before, after = samples[old], samples[key]
        if (before[1:5] != (True, False, True, True) or after[1:5] != (True, True, False, True)
                or not all(type(v) is int and v > 0 for v in (before[5], after[5], before[8], after[8]))
                or after[5] <= before[5] or after[8] <= before[8]):
            continue
        edges.append(dict(session=session, relayEpoch=relay, previousGeneration=old[2],
                          healthyGeneration=key[2], previousSeq=seq-1, healthySeq=seq,
                          observedGapMs=after[5]-before[5], pollAdvanceSeconds=after[8]-before[8],
                          publication=fps_publication(after[6], after[5]),
                          bothRowsForeign=after[0] == ('foreign-target','foreign-target')))
    return edges


def fps_packet(raw, field='fps'):
    if raw is None:
        return None
    try:
        packet = field_json(raw) if isinstance(raw, str) else raw
        if field == 'fps1' and isinstance(packet, dict) and packet.get(field) is None:
            return None
        return tuple(packet[k] for k in (field+'Source', field+'ObservedAt', field, field+'ValidUntil',
                                         'pid', 'processCreated'))
    except (KeyError, TypeError, ValueError):
        return ()


def fps_lane(source, low=False):
    # Native labels Lossless only on the average. Keep the original label
    # in packet identity, but compare the underlying presented/displayed row.
    if low:
        labels = ('hwinfo-presented-1percent-low', 'hwinfo-displayed-1percent-low')
    else:
        labels = ('hwinfo-presented', 'hwinfo-displayed',
                  'hwinfo-lossless-presented', 'hwinfo-lossless-displayed')
    return labels.index(source) % 2 if source in labels else None


def fps_publication(packet, at, low=False):
    if packet is None:
        return 'absent'
    if not packet:
        return 'incomplete'
    source, observed, value, until, pid, birth = packet
    if fps_lane(source, low) is None:
        return 'other-source'
    if (any(type(t) is not int or t <= 0 for t in (at, observed, until, pid))
            or not isinstance(birth, str) or not birth.isascii() or not birth.isdecimal() or not birth.strip('0')
            or type(value) not in (float, int) or (type(value) is float and not math.isfinite(value))
            or value < (0 if low else 1) or until < observed):
        return 'invalid'
    if at < observed:
        return 'future'
    if at >= until:
        return 'expired'
    return source


def foreign_fps(samples, low=False):
    earlier = {}
    counts = Counter()
    for key, state in sorted(samples.items()):
        pair, at, packet = state[0], state[5], state[7 if low else 6]
        foreign = pair == ('foreign-target', 'foreign-target')
        if not packet:
            if foreign:
                counts['absent' if packet is None else 'unknown'] += 1
            continue
        source, observed, value, until, pid, birth = packet
        if (fps_lane(source, low) is None
                or any(type(t) is not int for t in (at, observed, until))
                or type(pid) is not int or pid <= 0 or not isinstance(birth, str)
                or not birth.isascii() or not birth.isdecimal() or not birth.strip('0')
                or type(value) not in (float, int) or (type(value) is float and not math.isfinite(value))
                or value < (0 if low else 1) or observed > at):
            if foreign:
                counts['unknown'] += 1
            continue
        identity = key[:-1] + packet
        if foreign:
            if at >= until:
                counts['expired'] += 1
            elif identity in earlier and earlier[identity] < at:
                counts['matchesEarlierUsable'] += 1
            else:
                counts['unmatched'] += 1
        elif pair[fps_lane(source, low)] == 'usable-row' and at < until:
            earlier.setdefault(identity, at)
    return counts


def poll_publication_transitions(samples):
    """Consecutive active snapshots only. A poll advance does not prove the time of game binding."""
    transitions = []
    pending = None
    for key, state in sorted(samples.items()):
        pair, active, healthy, down, readable, at, packet, _, poll = state[:9]
        if (active is not True or healthy is not True or down is not False or readable is not True
                or type(at) is not int or type(poll) is not int or poll <= 0 or type(key[-1]) is not int):
            pending = None
            continue
        if pending and (pending[0] != key[:-1] or key[-1] != pending[2]+1 or at < pending[4]):
            pending = None
        if packet is None and 'usable-row' in pair:
            if not pending or poll != pending[5]:
                pending = [key[:-1], key[-1], key[-1], at, at, poll]
            pending[2], pending[4] = key[-1], at
            continue
        if (pending and poll > pending[5] and fps_publication(packet, at).startswith('hwinfo-')
                and packet[1] == poll*1000):
            transitions.append(dict(session=key[0], relayEpoch=key[1], generation=key[2],
                                    firstEmptySeq=pending[1], publishedSeq=key[-1],
                                    emptySamples=key[-1]-pending[1], observedElapsedMs=at-pending[3],
                                    pollAdvanceSeconds=poll-pending[5]))
        pending = None
    return transitions


def selected_row_availability(evidence):
    # Only classify the two selected rows. The log intentionally omits captions.
    selected = evidence.get('selectedRowsV1')
    if not isinstance(selected, dict):
        return 'unknown'
    flags = []
    for kind in ('presented', 'displayed'):
        row = selected.get(kind)
        if not isinstance(row, dict) or type(row.get('atLeastOneFps')) is not bool:
            return 'unknown'
        flags.append(row['atLeastOneFps'])
    return ('neither', 'displayedOnly', 'presentedOnly', 'both')[2*flags[0]+flags[1]]


def same_typed_evidence(a, b):
    # Numeric equality alone can merge a rejected packet with a valid one.
    if a is b:
        return True
    if type(a) is not type(b):
        return False
    if isinstance(a, (tuple, list)):
        return len(a) == len(b) and all(same_typed_evidence(x, y) for x, y in zip(a, b))
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(same_typed_evidence(a[k], b[k]) for k in a)
    return a == b


def fps_identity(key):
    # JSON bool and float keys compare equal to integers in Python.
    return all(type(value) is int and 0 <= value < 2**64 for value in key)


def resume_monitor_samples(windows, timed, samples):
    """Limit wall-clock observations to each export's remaining wait timer."""
    from bisect import bisect_left
    times = [wall for wall, _ in timed]
    starts = sorted((datetime.fromisoformat(w['firstWaitAt']), i) for i, w in enumerate(windows))
    for pos, (start, index) in enumerate(starts):
        window = windows[index]
        delay = window.get('remainingAtFirstWaitMs')
        if type(delay) is not int or not 0 < delay <= 86400000:
            continue
        if any(starts[i][0] == start for i in (pos-1, pos+1) if 0 <= i < len(starts)):
            continue
        stop = min(datetime.max-start, timedelta(milliseconds=delay))+start
        if pos+1 < len(starts):
            stop = min(stop, starts[pos+1][0])
        lo, hi = bisect_left(times, start), bisect_left(times, stop)
        info = dict(samples=hi-lo, ambiguousTimes=0)
        window['monitorByWallTime'] = info
        for i in range(lo, hi):
            wall, key = timed[i]
            if (i > lo and times[i-1] == wall) or (i+1 < hi and times[i+1] == wall):
                info['ambiguousTimes'] += 1
                continue
            state = samples[key]
            if state[1] is not True:
                continue
            offset = (wall-start)//timedelta(milliseconds=1)
            if state[2] is False and state[3] is True:
                info.setdefault('firstDownMs', offset)
            if state[2:5] != (True, False, True):
                continue
            publication = fps_publication(state[6], state[5])
            info.setdefault('firstHealthy',dict(offsetMs=offset, session=key[0], relayEpoch=key[1],
                generation=key[2], seq=key[3], publication=publication,
                noGame=state[0] == ('no-game','no-game'), bothForeign=state[0] == ('foreign-target','foreign-target')))
            if publication.startswith('hwinfo-'):
                info.setdefault('firstFpsMs', offset)


def monitor_copy_evidence(z, op, counts):
    # Compare only the stage and ZIP, without inferring when a line was damaged.
    name = 'log-export-snapshot.json'
    if name not in z.namelist():
        return {'status':'missing'}
    try:
        snapshot = field_json(member(z, name))
    except (ValueError, RecursionError):
        return {'status':'unreadable'}
    if not isinstance(snapshot, dict):
        return {'status':'invalid'}
    context = snapshot.get('archiveAttemptContext')
    if not isinstance(context, dict) or not same_typed_evidence(context.get('exportOperation'), op):
        return {'status':'unbound'}
    files = snapshot.get('files')
    if not isinstance(files,list):
        return {'status':'invalid'}
    observations = {}
    for entry in ('monitor-detail.log','monitor-detail.log.1'):
        rows = [item for item in files if isinstance(item,dict) and item.get('entry')==entry]
        if not rows and entry not in counts:
            continue
        if entry not in counts or len(rows)!=1:
            observations[entry] = {'status':'missing-member' if entry not in counts else
                                   'ambiguous' if rows else 'missing-receipt'}
            continue
        row, actual = rows[0], counts[entry]
        info = row.get('copyObservation')
        length = checked_member(z,entry).file_size
        data = dict(**actual, archiveBytes=length)
        observations[entry] = data
        if isinstance(info,dict):
            data['copySizesMatch'] = (info.get('sourceSizeKnown') is True and info.get('copyComplete') is True
                and all(type(info.get(k)) is int and info[k]==length for k in
                        ('sourceBytesAtOpen','successfulReadBytes','successfulWriteBytes')))
            data['writerBoundary'] = info.get('monitorWriterBoundary')=='captured-under-writer-lock'
        partial = row.get('status') == 'snapshot-partial-tail-retained'
        if partial:
            data['reportedPartialTail'] = True
        if ((row.get('status')!='inspected' and not partial)
                or (partial and (row.get('partialOrInvalidTrailingRecord') is not True
                                 or row.get('recordBoundary')!='partial-or-invalid-tail-retained'))
                or row.get('originalBytesRetained') is not True
                or row.get('evidenceScope')!='actual-staged-bytes-not-live-source'
                or row.get('oversizeTrailingRecordNotParsed') is not False
                or any(type(row.get(k)) is not int or row[k]!=0 for k in
                       ('earlierBytesNotInspected','oversizeRowsNotParsed'))
                or any(type(row.get(k)) is not int or row[k]<0 for k in ('validJsonRows','invalidJsonRows','bytes'))):
            data['status'] = 'incomplete'
            continue
        data['status'] = ('counts-and-size-match' if row['bytes']==length and
                          all(row[k]==actual[k] for k in actual) else 'counts-or-size-differ')
    return dict(status='bound', members=observations)


def fps_history(z, writer, snap, prior, intervals=(), resume=(), operation=None, *, pending=None):
    fields = ('session', 'relayEpoch', 'generation', 'seq')
    target = tuple(snap.get(k) for k in fields)
    samples = {}
    observed = {}
    malformed = 0
    invalid_json_at_end = 0
    examples = []
    counts_by_member = {}
    issue_context = []
    issue_scopes = Counter()
    def record_issue(reason):
        nonlocal malformed
        malformed += 1
        scope = 'unknown' if reason.endswith('-writer-unknown') else 'exportWriter'
        issue_scopes[scope] += 1
        if len(examples) < 8:
            raw = line.encode('utf-8')
            examples.append(dict(member=name, line=number, utf8Bytes=len(raw), reason=reason))
            # Adjacent writers are context only. Do not attribute the damaged row
            # to a process, even when both neighbours share the same identity.
            issue_context.append(dict(member=name, line=number, scope=scope,
                utf8LineSha256=hashlib.sha256(raw).hexdigest(), before=prior_writer, after=None))
    for name in ('monitor-detail.log.1', 'monitor-detail.log'):
        if name not in z.namelist():
            continue
        last_invalid = False
        counted = counts_by_member[name] = dict(validJsonRows=0,invalidJsonRows=0)
        current_writer = None
        for number, line in enumerate(member_lines(z, name), 1):
            prior_writer, current_writer = current_writer, None
            last_invalid = False
            try:
                row = field_json(line)
            except DuplicateField:
                # Syntactically complete: not a torn trailing record. Its
                # writer and sample identity cannot safely be attributed.
                counted['validJsonRows'] += 1
                record_issue('duplicate-field-writer-unknown')
                continue
            except (ValueError, RecursionError):
                counted['invalidJsonRows'] += 1
                last_invalid = True
                record_issue('invalid-json-writer-unknown')
                continue
            counted['validJsonRows'] += 1
            if not isinstance(row, dict):
                record_issue('non-object-writer-unknown')
                continue
            if row.get('event') != 'monitor-data-snapshot':
                continue
            pid, birth = row.get('writerPid'), row.get('writerProcessCreation100ns')
            if valid_process_identity(pid,birth):
                current_writer = dict(pid=pid, birth=birth)
                if issue_context and issue_context[-1]['member']==name and issue_context[-1]['line']==number-1:
                    issue_context[-1]['after'] = current_writer
            if not matches_writer(row, writer):
                continue
            data = row.get('snapshot')
            if not isinstance(data, dict):
                record_issue('missing-snapshot')
                continue
            key = tuple(data.get(k) for k in fields)
            if None in key:
                record_issue('missing-identity')
                continue
            if not fps_identity(key):
                record_issue('invalid-identity')
                continue
            evidence = row.get('hwinfoFpsEvidence', {})
            if not isinstance(evidence, dict):
                record_issue('invalid-fps-evidence')
                continue
            pair = (evidence.get('presented'), evidence.get('displayed'))
            if any(value is not None and not isinstance(value, str) for value in pair):
                record_issue('invalid-fps-row-state')
                continue
            producer = row.get('producer')
            if producer is None:
                producer = {}
            if not isinstance(producer, dict):
                record_issue('invalid-producer')
                continue
            state = (pair, data.get('fpsActive'), producer.get('healthy'), data.get('hwDown'),
                     producer.get('readable'), row.get('observedAtMs'), fps_packet(data.get('fps')),
                     fps_packet(data.get('fps'), 'fps1'), producer.get('pollTimeSeconds'),
                     selected_row_availability(evidence) if pair == ('foreign-target', 'foreign-target') else None)
            if any(x is not None and type(x) is not bool for x in state[1:5]):
                record_issue('invalid-health-flags')
                continue
            if not same_typed_evidence(samples.setdefault(key, state), state):
                raise ValueError('conflicting FPS evidence')
            try:
                wall = datetime.fromisoformat(row.get('time'))
            except (ValueError, TypeError):
                continue
            if wall.tzinfo is None:
                observed.setdefault(key, set()).add(wall)
        invalid_json_at_end += int(last_invalid)
    # A key reported at several wall times cannot be assigned to one instant.
    timed = sorted(((next(iter(values)), key) for key, values in observed.items() if len(values) == 1),
                   key=lambda item: item[0])
    resume_monitor_samples(resume, timed, samples)
    times = [wall for wall, _ in timed]
    from bisect import bisect_left, bisect_right
    for interval in intervals:
        start = datetime.fromisoformat(interval['queuedAt'])
        end = datetime.fromisoformat(interval['completedAt'])
        if start.tzinfo is None and end.tzinfo is None:
            lo, hi = bisect_left(times, start), bisect_right(times, end)
            interval['monitorSamplesByWallTime'] = hi - lo
            if lo == hi:
                continue
            interval['unreadableSamples'] = sum(samples[k][4] is False for _, k in timed[lo:hi])
            # Inspect the first subsequent healthy sample only within the same stream.
            stream = timed[hi-1][1][:3]
            for wall, key in timed[hi:]:
                if key[:3] != stream:
                    break
                if samples[key][2:5] == (True, False, True):
                    interval['nextHealthyWallMs'] = round((wall-end).total_seconds()*1000)
                    interval['nextHealthySeq'] = key[3]
                    state = samples[key]
                    interval['nextHealthyPublication'] = fps_publication(state[6], state[5])
                    interval['nextHealthyNoGame'] = state[0] == ('no-game', 'no-game')
                    break
    fresh = Counter()
    published, lows, joint = Counter(), Counter(), Counter()
    foreign_rows = Counter()
    active_foreign = Counter()
    counts = Counter()
    for key, state in samples.items():
        pair, active, healthy, down = state[:4]
        identity = writer + key
        if identity not in prior:
            fresh[json.dumps(pair)] += 1
            if state[9] is not None:
                foreign_rows[state[9]] += 1
            if active is True:
                current = fps_publication(state[6], state[5])
                low = fps_publication(state[7], state[5], low=True)
                published[current] += 1
                if pair == ('foreign-target', 'foreign-target'):
                    active_foreign[current] += 1
                    if current == 'absent' and healthy is True and down is False:
                        counts['healthyActiveForeignWithoutFps'] += 1
                lows[low] += 1
                if current.startswith('hwinfo-') and low.startswith('hwinfo-'):
                    joint['sameSource' if fps_lane(low, True) == fps_lane(current) else 'differentSource'] += 1
                    joint['sameObservedAt' if state[6][1] == state[7][1] else 'differentObservedAt'] += 1
                if current == 'absent' and 'usable-row' in pair:
                    counts['usableRowWithoutPublication'] += 1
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
        elif not same_typed_evidence(prior[identity], state):
            raise ValueError('conflicting FPS evidence across exports')
    exact = samples.get(target) if fps_identity(target) else None
    summary = dict(samples=len(samples), newStates=fresh, newHealthCounts=counts,
                   newActiveFps=published, newActiveLow=lows, newActivePair=joint,
                   exportPollPublicationTransitions=poll_publication_transitions(samples),
                   exportWallTime=dict(first=times[0].isoformat() if times else None,
                                       last=times[-1].isoformat() if times else None,
                                       usable=len(times), unknown=len(samples)-len(times)),
                   newForeignRowsAtLeastOneFps=foreign_rows, newActiveBothForeignFps=active_foreign,
                   exportBothRowsForeign=foreign_fps(samples),
                   exportBothRowsForeignLow=foreign_fps(samples, low=True),
                   exportActiveReadTransitions=monitor_transitions(samples),
                   exportReadableRecovery=readable_recovery(samples),
                   exportGenerationHealthEdges=generation_health_edges(samples),
                   exportGenerationFpsGaps=generation_fps_gaps(samples),
                   exact=exact[0] if exact else None, malformedLines=malformed, malformedExamples=examples,
                   invalidJsonAtMemberEnd=invalid_json_at_end, malformedWriterScope=issue_scopes,
                   malformedContext=issue_context,
                   exactProducerHealthy=exact[2] if exact else None,
                   exactPublication=fps_publication(exact[6], exact[5]) if exact else None,
                   noGame=sum(s[0] == ('no-game', 'no-game') for s in samples.values()))
    if operation is not None:
        summary['exportStageComparison'] = monitor_copy_evidence(z,operation,counts_by_member)
    destination = prior if pending is None else pending
    destination.update((writer + key, state) for key, state in samples.items() if writer + key not in prior)
    return summary


INPUT_LIMITS = (('slot', -2**31, 2**31-1), ('buttons', 0, 65535), ('lt', 0, 255), ('rt', 0, 255),
                ('lx', -32768, 32767), ('ly', -32768, 32767), ('rx', -32768, 32767), ('ry', -32768, 32767))


def read_input(z, writer, end, *, capture=None, powers=None):
    samples = {}
    available = False
    for name in ('input-capture.jsonl.prev', 'input-capture.jsonl'):
        if name not in z.namelist():
            continue
        for line in member_lines(z, name):
            row = field_json(line)
            if row.get('kind') != 'sample':
                continue
            if not matches_writer(row, writer):
                continue
            tick = row.get('t')
            if type(tick) is not int or not 0 <= tick < 2**64:
                raise ValueError('invalid input tick')
            if tick > end:
                continue
            bus = row.get('busTick')
            if type(bus) is not int or not 0 <= bus < 2**64:
                raise ValueError('invalid input busTick')
            if type(row.get('connected')) is not bool:
                raise ValueError('invalid input connected')
            for field, lower, upper in INPUT_LIMITS:
                if field in row and (type(row[field]) is not int or not lower <= row[field] <= upper):
                    raise ValueError('invalid input '+field)
            available = True
            if capture is not None:
                identity = (row['t'], row['busTick'])
                if powers is not None:
                    generation = row.get('powerGeneration')
                    if type(generation) is not int or generation <= 0:
                        generation = None
                    if powers.setdefault(identity, generation) != generation:
                        raise ValueError('conflicting sample power')
                event = (row.get('connected'), row.get('inputSource'), row.get('slot'), row.get('buttons'))
                if capture.setdefault(identity, event) != event:
                    raise ValueError('conflicting input slot samples')
            if row.get('connected') is not True or row.get('inputSource') != 'neptune-hid':
                continue
            key = (row['t'], row['busTick'])
            state = tuple(row[k] for k in ('buttons', 'lx', 'ly', 'rx', 'ry', 'lt', 'rt'))
            if samples.setdefault(key, state) != state:
                raise ValueError('conflicting local input')
    return samples if available else None


MAX_PAIR_MS = 100


def sample_power_scope(powers, start, stop, generation):
    observed = [v for (tick, _), v in powers.items() if start < tick <= stop]
    known = generation if type(generation) is int and generation > 0 else None
    complete = known is not None and bool(observed) and None not in observed
    return dict(finalPowerGeneration=known, sampled=len(observed),
                unknownPower=observed.count(None),
                samePower=all(v == known for v in observed) if complete else None)


def input_sources(capture, start, end, powers=None):
    # Native detail logging samples at 50 ms. Two periods is a reporting
    # boundary only, not a claim about physical polling or lost packets.
    max_pair_ms = MAX_PAIR_MS
    groups = {}
    previous = None
    missing = disconnected = 0
    for (tick, bus), (connected, source, slot, buttons) in sorted(capture.items()):
        if not start < tick <= end:
            continue
        if (connected is not True or not isinstance(source, str) or not source or source == 'none'
                or type(slot) is not int or type(buttons) is not int or not 0 <= buttons <= 65535):
            disconnected += int(connected is False)
            missing += int(connected is not False)
            previous = None
            continue
        key = source, slot
        stats = groups.setdefault(key, dict(source=source, slot=slot, samples=0, nonzero=0,
                                             firstNonzeroDelayMs=None, segments=0, comparisons=0,
                                             pressedEdges=0, releasedEdges=0, longGaps=0,
                                             maxGapMs=None, maxChangedPairMs=None))
        stats['samples'] += 1
        if buttons:
            stats['nonzero'] += 1
            if stats['firstNonzeroDelayMs'] is None:
                stats['firstNonzeroDelayMs'] = tick - start
        generation = powers.get((tick, bus)) if powers is not None else None
        same = (previous is not None and previous[0] == key and previous[1] < bus
                and generation == previous[4])
        gap = tick - previous[3] if same else 0
        if same:
            stats['maxGapMs'] = max(stats['maxGapMs'] or 0, gap)
            stats['longGaps'] += int(gap > max_pair_ms)
        if same and 0 < gap <= max_pair_ms:
            stats['comparisons'] += 1
            if buttons != previous[2]:
                stats['maxChangedPairMs'] = max(stats['maxChangedPairMs'] or 0, gap)
            stats['pressedEdges'] += (buttons & ~previous[2]).bit_count()
            stats['releasedEdges'] += (previous[2] & ~buttons).bit_count()
        else:
            stats['segments'] += 1
        previous = key, bus, buttons, tick, generation
    return dict(startExclusive=start, endInclusive=end, sources=list(groups.values()),
                disconnectedSamples=disconnected, unknownSamples=missing,
                observed=bool(groups or disconnected or missing), maxPairMs=max_pair_ms)


def input_window(samples, start, end, capture=None, powers=None):
    if samples is None:
        return dict(startExclusive=start, endInclusive=end, connectedSamples=None,
                    buttonMaskChanges=None, axisChanges=None, buttonsHeldSamples=None,
                    firstTick=None, lastTick=None)
    keys = sorted(k for k in samples if start < k[0] <= end)
    states = [samples[k] for k in keys]
    ordered = sorted(k for k in (capture if capture is not None else samples) if start < k[0] <= end)
    pairs = [(samples[a], samples[b]) for a, b in zip(ordered, ordered[1:])
             if a in samples and b in samples and a[1] < b[1] and 0 < b[0] - a[0] <= MAX_PAIR_MS
             and (powers is None or powers.get(a) == powers.get(b))
             and (capture is None or capture[a][2] == capture[b][2])]
    return dict(startExclusive=start, endInclusive=end, connectedSamples=len(keys),
                comparisons=len(pairs), maxPairMs=MAX_PAIR_MS,
                buttonsHeldSamples=sum(bool(s[0]) for s in states),
                firstTick=keys[0][0] if keys else None, lastTick=keys[-1][0] if keys else None,
                buttonMaskChanges=sum(a[0] != b[0] for a, b in pairs) if pairs else None,
                axisChanges=sum(a[1:] != b[1:] for a, b in pairs) if pairs else None)


def sd64_argument(sample, receipt):
    arg = sample.get('sdkArguments') or {}
    if receipt.get('persona') != 'steamdeck' or arg.get('kind') != 'SubmitRawReport-argument':
        return None
    if (arg.get('scope') != 'actual-before-SDK-byte-array-argument'
            or arg.get('truncated', False) is not False
            or type(arg.get('bytes')) is not int or type(arg.get('hexBytes')) is not int
            or arg.get('bytes') != 64 or arg.get('hexBytes') != 64 or len(arg['hex']) != 128):
        raise ValueError('Incomplete SD64 argument')
    data = bytes.fromhex(arg['hex'])
    if (len(data) != 64 or data[:4] != bytes((1, 0, 9, 64))
            or hashlib.sha256(data).hexdigest() != arg['sha256'].lower()):
        raise ValueError('SD64 integrity')
    controls = sample.get('canonical')
    if controls:
        buttons = controls['buttons']
        dpad = buttons & 15
        if dpad not in (0, 1, 2, 4, 8, 5, 6, 9, 10):
            raise ValueError('Conflicting SD64 directions')
        expected = sum(1 << bit for mask, bit in ((1, 8), (8, 9), (4, 10), (2, 11)) if dpad & mask)
        if buttons & 0x400 or controls['screenButtons'] & 1:
            expected |= 1 << 13
        if int.from_bytes(data[8:16], 'little') & 0x2f00 != expected:
            raise ValueError('SD64 direction or Guide mismatch')
    return data


def edge_frame(payload):
    if len(payload) != 63:
        raise ValueError('Invalid Edge data-only length')
    # Wire positions from the pinned profile's inputDefaults, including the report ID.
    return b'\x01' + payload[:48] + b'\x80\x00\x00\x00' + payload[52:]


def elite_state_packet(state):
    # Fixture-private representation of the submitted HMGamepadState fields.
    axes = state['Axes']
    names = ('X','Y','Rx','Ry','Z','Rz')
    if set(axes) != set(names) or any(type(axes[k]) not in (float,int) or not 0 <= axes[k] <= 1 for k in names):
        raise ValueError('Invalid Elite axes')
    for key,value in state.items():
        if key not in ('Axes','Buttons','Hat') and value is not None and (
                type(value) not in (bool,int,float) or value != 0):
            raise ValueError('Unsupported non-default Elite field')
    if (type(state['Hat']) is not int or not 0 <= state['Hat'] <= 8 or
            type(state['Buttons']) is not int or not 0 <= state['Buttons'] <= 2047):
        raise ValueError('Invalid Elite controls')
    return struct.pack('<HB6f',state['Buttons'],state['Hat'],*(axes[k] for k in names))


def elite_frame(payload):
    if len(payload) != 27:
        raise ValueError('Invalid Elite state packet')
    buttons,hat,*axes = struct.unpack('<HB6f',payload)
    if buttons>2047 or hat>8 or not all(0 <= v <= 1 for v in axes):
        raise ValueError('Invalid Elite control value')
    scaled = [round(v*(65535 if index<4 else 1023)) for index,v in enumerate(axes)]
    return struct.pack('<7HBBB',*scaled,buttons & 1023,hat,buttons >> 10,0)


def replay_sd64(packets):
    return replay_layout(packets, 64)


def replay_layout(packets, length):
    script = Path(__file__).absolute().with_name('steamdeck_pad_fixture_memory.ps1')
    if not 1 <= len(packets) <= 512 or any(len(p) != length for p in packets):
        raise ValueError('Invalid SDK batch')
    flag, field, project = {
        64: ('-ReadSdkReports', 'recordedSd64ReadbackHashes', bytes),
        63: ('-ReadEdgeReports', 'recordedEdgeReadbackHashes', edge_frame),
        27: ('-ReadEliteStates', 'recordedEliteReadbackHashes', elite_frame)
    }[length]
    expected = [hashlib.sha256(project(p)).hexdigest().upper() for p in packets]
    shell = shutil.which('pwsh')
    if not shell:
        raise RuntimeError('PowerShell with .NET 10 is required')
    boundary = runpy.run_path(str(script.parent/'fixtures/sleep_residency/output_scope.py'))
    with boundary['fixture_temporary_directory'](script.parent.parent, prefix='sd-memory-') as scratch:
        env = dict(os.environ, PSModuleAnalysisCachePath='NUL', POWERSHELL_TELEMETRY_OPTOUT='1',
                   DOTNET_CLI_HOME=str(scratch), DOTNET_CLI_TELEMETRY_OPTOUT='1', DOTNET_NOLOGO='1')
        boundary['bind_output_environment'](scratch, env)
        result = subprocess.run([shell, '-NoProfile', '-NonInteractive', '-File', str(script),
                                 '-Suite', 'sdk_memory', '-Worker', flag],
                                input=json.dumps([p.hex() for p in packets]), text=True,
                                cwd=scratch, env=env, stdout=subprocess.PIPE, check=True, timeout=60)
    summary = json.loads(result.stdout)
    if summary.get('ok') is not True or summary.get(field) != expected:
        raise ValueError('SDK readback mismatch')
    return dict(reports=len(packets), checks=summary['checks'], runtime=summary['fixtureRuntime'])


def replay_recorded_arguments(packets):
    if not 1 <= len(packets) <= 512 or any(len(p) not in (27,63,64) for p in packets):
        raise ValueError('Invalid SDK batch')
    by_layout = {}
    for length, layout in ((64,'sd64'), (63,'dualsense-edge'), (27,'elite-state')):
        selected = [p for p in packets if len(p)==length]
        if selected:
            by_layout[layout] = replay_layout(selected, length)
    runtimes = {row['runtime'] for row in by_layout.values()}
    if len(runtimes)!=1:
        raise ValueError('SDK worker runtime changed during replay')
    return dict(reports=len(packets), checks=sum(row['checks'] for row in by_layout.values()),
                runtime=runtimes.pop(), layouts=by_layout, scope='private-memory-only')


def check_controller_argument(sample, persona, request):
    arg = sample.get('sdkArguments')
    if not arg or persona not in ('elite', 'dualsense-edge'):
        return None
    c = sample['canonical']
    def single(value):
        if type(value) not in (float, int) or not -1 <= value <= 1:
            raise ValueError('Invalid stick or trigger')
        return struct.unpack('<f', struct.pack('<f', value))[0]
    sticks = [single(c[k]) * sign for k, sign in (('lx',1), ('ly',-1), ('rx',1), ('ry',-1))]
    # CommandEnvelope.Lt/Rt are gated. Only the bound raw values reach these encoders.
    triggers = [single(request[k]) if request.get(k) is not None else None for k in ('ltRaw','rtRaw')]
    suffix = '-raw-triggers' if None not in triggers else '-raw-incomplete'
    if any(t is not None and t < 0 for t in triggers) or type(c['buttons']) is not int:
        raise ValueError('Invalid canonical input')
    octant = (0,1,2,3,4,5,6,7,8)
    directions = dict(zip((1,9,8,10,2,6,4,5,0), octant))
    buttons, back, screen = (c[k] for k in ('buttons', 'backButtons', 'screenButtons'))
    if any(type(v) is not int or v < 0 for v in (buttons, back, screen)):
        raise ValueError('Invalid controller button mask')
    def mapped(bits, source):
        return sum(mask for bit, mask in source if bits & bit)
    guide = bool(buttons & 0x0400 or screen & 1)
    hat = directions.get(c['buttons'] & 15)
    if hat is None:
        raise ValueError('Conflicting directions')
    if persona == 'elite':
        if (arg.get('kind') != 'SubmitState-argument'
                or arg.get('scope') != 'actual-HMGamepadState;encoded-report-unavailable'):
            return None
        state = arg['state']
        axes = state['Axes']
        expected = [single((value+1)*.5) for value in sticks] + triggers
        actual = [single(axes[k]) for k in ('X','Y','Rx','Ry','Z','Rz')]
        if (min(actual) < 0 or any(b is not None and a != b for a,b in zip(actual, expected))
                or type(state['Hat']) is not int or state['Hat'] != (hat+1)%9):
            raise ValueError('Elite axis or hat mismatch')
        # BuildEliteStateCore uses HMButton flags and ignores OEM paddles.
        bits = mapped(buttons, ((0x1000,1),(0x2000,2),(0x4000,4),(0x8000,8),
                       (0x100,16),(0x200,32),(0x20,64),(0x10,128),(0x40,256),(0x80,512)))
        if type(state.get('Buttons')) is not int or state['Buttons'] != bits | (1024 if guide else 0):
            raise ValueError('Elite buttons mismatch')
        return 'elite-state-axes-hat-buttons' + suffix
    if arg.get('kind') != 'SubmitRawReport-argument':
        return None
    data = bytes.fromhex(arg['hex'])
    if (arg.get('scope') != 'actual-before-SDK-byte-array-argument' or arg.get('truncated') is not False
            or type(arg.get('bytes')) is not int or type(arg.get('hexBytes')) is not int
            or arg.get('bytes') != 63 or arg.get('hexBytes') != 63 or len(arg['hex']) != 126 or len(data) != 63
            or hashlib.sha256(data).hexdigest() != arg['sha256'].lower()):
        raise ValueError('DualSense argument integrity')
    def rounded(value):
        return round(struct.unpack('<f', struct.pack('<f', value))[0])
    expected = [rounded(single((v+1)*.5)*255) for v in sticks]
    if (list(data[:4]) != expected or data[7] & 15 != hat
            or any(t is not None and rounded(t*255) != data[4+i] for i,t in enumerate(triggers))):
        raise ValueError('DualSense axis or hat mismatch')
    faces = mapped(buttons, ((0x4000,16),(0x1000,32),(0x2000,64),(0x8000,128)))
    digital = mapped(buttons, ((0x100,1),(0x200,2),(0x20,16),(0x10,32),(0x40,64),(0x80,128)))
    mask = 0xf3
    for i, trigger in enumerate(triggers):
        if trigger is not None:
            mask |= 4 << i
            if trigger > 0:
                digital |= 4 << i
    special = (int(guide) | mapped(back, ((1,64),(2,128),(4,16),(8,32)))
               | mapped(screen, ((2,4),(4,16),(16,32),(8,64),(32,128))))
    if data[7] != faces | hat or data[8] & mask != digital or data[9] != special:
        raise ValueError('DualSense buttons mismatch')
    index = sample.get('encoderIndex')
    if index is not None:
        if type(index) is not int or not 0 <= index < 2**63:
            raise ValueError('Invalid DualSense index')
        timestamp = ((index & 0xffffff) * 24024) & 0xffffffff
        if data[6] != index & 255 or int.from_bytes(data[27:31],'little') != timestamp:
            raise ValueError('DualSense sequence mismatch')
    return 'dualsense-edge-63-axes-hat-buttons' + suffix


def positive_u64(value):
    return type(value) is int and 0 < value < 2**64


def host_text(value, limit):
    # InputHost.TryReadString counts UTF-16 units and rejects C0/C1 controls.
    return (isinstance(value, str) and 0 < len(value) <= limit
            and len(value.encode('utf-16-le')) <= 2*limit
            and not any(ord(c) < 32 or 127 <= ord(c) <= 159 for c in value))


def sdk_receipts(frame, packets=None):
    receipt = frame['nativeReceiptJson']
    request = frame['replayRequest']
    if any(not positive_u64(v) for v in (
            frame['commandSequence'], request['sequence'], receipt['sequence'],
            frame['wireSampleSequence'], request['sampleSequence'],
            frame['wireMonotonicTick'], request['monotonicTick'])):
        raise ValueError('invalid SDK sequence')
    if (receipt['command'] != 'SUBMIT_FRAME' or request['command'] != receipt['command']
            or not host_text(frame['requestId'], 160) or frame['requestId'] != request['requestId']
            or receipt['requestId'] != frame['requestId']
            or not receipt['sequence'] == frame['commandSequence'] == request['sequence']):
        raise ValueError('SDK receipt frame mismatch')
    for witness in receipt['sdkFirstWitnesses']:
        sample = witness['sample']
        bound = sample['request']
        fields = ('runId', 'hostInstanceId', 'epoch', 'persona', 'targetId', 'requestId',
                  'powerGeneration', 'configHash', 'configRevision', 'profileIdentity')
        if any(not positive_u64(bound[k])
               for k in ('commandSequence', 'sampleSequence', 'monotonicTick')):
            raise ValueError('invalid SDK sequence')
        host_binding(receipt)
        if (any(bound[k] != receipt[k] or bound[k] is None for k in fields)
                or bound['commandSequence'] != receipt['sequence']
                or not bound['sampleSequence'] == frame['wireSampleSequence'] == request['sampleSequence']
                or not bound['monotonicTick'] == frame['wireMonotonicTick'] == request['monotonicTick']):
            raise ValueError('SDK witness identity mismatch')
        ordinal = sample['ordinal']
        if isinstance(ordinal, str) and ordinal.isascii() and ordinal.isdecimal() and len(ordinal) <= 20:
            ordinal = int(ordinal)
        if type(ordinal) is not int or not 0 <= ordinal < 2**64:
            raise ValueError('invalid SDK ordinal')
        identity = (*host_binding(bound), bound['requestId'], bound['commandSequence'], ordinal)
        controls = sample['canonical']
        keys = ('buttons', 'backButtons', 'screenButtons', 'lx', 'ly', 'rx', 'ry', 'lt', 'rt')
        values = tuple(controls[k] for k in keys)
        # Validate the canonical Host envelope before decoding or queuing any
        # SDK packet, including SD64 and witnesses without captured arguments.
        screen_max = 1 if bound['persona'] == 'elite' else 63
        if (any(type(v) is not int or not 0 <= v <= limit
                for v, limit in zip(values[:3], (0xffff, 15, screen_max)))
                or any(type(v) not in (int, float) or not low <= v <= 1
                       for v, low in zip(values[3:], (-1, -1, -1, -1, 0, 0)))):
            raise ValueError('SDK controls unavailable')
        data = sd64_argument(sample, receipt)
        argument_check = ('sd64-integrity' if data is not None else
                          check_controller_argument(sample, bound['persona'], request))
        if data is None and argument_check and bound['persona']=='dualsense-edge':
            data = bytes.fromhex(sample['sdkArguments']['hex'])
        if packets is not None and argument_check and bound['persona']=='elite':
            data = elite_state_packet(sample['sdkArguments']['state'])
        if packets is not None and data is not None:
            if receipt['lockedCoreSha256'].lower() != '8fe7bdb21ec497591f527b7b87c4bc7b41b45c35a06cc211a7a0dce48838ed2c':
                raise ValueError('SDK build mismatch')
            if packets.setdefault(identity, data) != data:
                raise ValueError('Conflicting SDK argument')
        payload = json.dumps([values, sample.get('sdkArguments'), bound['sampleSequence'], bound['monotonicTick']],
                             sort_keys=True, separators=(',', ':'), allow_nan=False).encode('utf-8')
        yield identity, dict(persona=bound['persona'], hostStatus=receipt['status'],
                             witnessSha256=hashlib.sha256(payload).hexdigest(),
                             argumentCheck=argument_check,
                             hostOk=receipt['ok'], sdkOutcome=witness['outcome'],
                             nonzeroControls=any(values), driver=sample.get('driverDeliveryProven'),
                             steam=sample.get('steamConsumptionProven'), game=sample.get('gameConsumptionProven'))


def host_binding(record):
    if any(not host_text(record.get(k), limit) for k, limit in
           (('runId',160), ('targetId',160), ('persona',64), ('profileIdentity',96))):
        raise ValueError('invalid host binding text')
    if any(not isinstance(record.get(k),str) or not record[k] for k in
           ('hostInstanceId','configHash')):
        raise ValueError('invalid host binding text')
    if any(not positive_u64(record[k])
           for k in ('epoch', 'powerGeneration', 'configRevision')):
        raise ValueError('invalid host binding counters')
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


def sd64_sticks(window):
    """Aggregate OR only proves a nonzero axis somewhere in the SDK argument window."""
    raw = window.get('rawBytes') or {}
    if (window['controls'].get('domain') != 'SD64-button-bits;trigger-u16'
            or any(raw.get(k) != 64 for k in ('minLength', 'maxLength', 'coveredPrefixBytes'))):
        return 'unknown'
    try:
        bits = bytes.fromhex(raw['orHex'])
        common = bytes.fromhex(raw['andHex'])
    except (KeyError, TypeError, ValueError):
        return 'unknown'
    if len(bits) != 64 or len(common) != 64 or bits[:4] != common[:4] or bits[:4] != bytes((1, 0, 9, 64)):
        return 'unknown'
    return ('zero', 'left', 'right', 'bothInWindow')[any(bits[48:52]) + 2 * any(bits[52:56])]


def observed_activity(z, writer, sticks):
    windows = {}
    for name in ('virtual-gamepad-samples.log.1', 'virtual-gamepad-samples.log'):
        if name not in z.namelist():
            continue
        for line in member_lines(z, name):
            if 'input-idle-window' not in line:
                continue
            row = field_json(line)
            if (row.get('event') != 'input-idle-window' or row.get('virtualTargetEnabled') is not True
                    or not matches_writer(row, writer)):
                continue
            frames = (row.get('hostAcceptedContent') or {}).get('meaningfulFrames')
            if type(frames) is not int or frames < 0:
                continue
            key = row['windowStartTick'], row['windowEndTick']
            if key[0] > key[1] or windows.setdefault(key, frames) != frames:
                raise ValueError('invalid native activity window')
    if not windows:
        return None
    active = [key for key, frames in windows.items() if frames]
    return dict(meaningfulFrames=sum(windows.values()), activeWindows=len(active),
                sd64StickWindowsOverlapping=sum(any(a < end and b >= start for start, end in active)
                                               for a, b in sticks.values()))


def sd64_summary_check(window, sticks):
    if sticks == 'unknown':
        return 'unknown'
    raw = window['rawBytes']
    bits = bytes.fromhex(raw['orHex'])
    common = bytes.fromhex(raw['andHex'])
    controls = window['controls']['attempted']
    if not (window['attempts'] == controls['calls'] == controls['analogKnownCalls']):
        return 'partial'
    conflicts = []
    for name, shift in (('touch', 19), ('click', 17)):
        if name + 'Calls' not in controls:
            continue
        count = controls[name + 'Calls']
        for suffix, data in (('Or', bits), ('And', common)):
            field = name + 'Mask' + suffix
            expected = (int.from_bytes(data[8:16], 'little') >> shift) & 3
            if controls.get(field) != expected:
                conflicts.append(field)
        if (type(count) is not int or not 0 <= count <= controls['calls']
                or bool(count) != bool(controls.get(name + 'MaskOr'))
                or (controls.get(name + 'MaskAnd') and count != controls['calls'])):
            conflicts.append(name + 'Calls')
    for field, data in (('buttonsOrHex', bits), ('buttonsAndHex', common)):
        if int(controls[field], 16) != int.from_bytes(data[8:16], 'little'):
            conflicts.append(field)
    for field, offset in (('ltMax', 44), ('rtMax', 46)):
        maximum = controls[field]
        if type(maximum) is not int or not 0 <= maximum <= 65535 or bool(maximum) != any(bits[offset:offset+2]):
            conflicts.append(field)
    return ','.join(conflicts) or 'matched'


def pad_window_groups(windows):
    """Adjacent marked SDK argument windows. Packet order inside each window is unknown."""
    counts = Counter()
    for entries in windows.values():
        last = active = None
        quiet = False
        def finish(right):
            if active:
                counts['markedGroups'] += 1
                counts['bounded' if active['left'] and right else 'openBoundary'] += 1
                counts[{1:'leftOnly', 2:'rightOnly', 3:'bothSides'}[active['mask']]] += 1
                if active['click']:
                    counts['withClick'] += 1
        for first, end, mask, clicked in sorted(entries):
            if first != last or mask is None:
                finish(False)
                active = None
                quiet = False
            last = end + 1
            if mask is None:
                continue
            if mask == 0:
                finish(True)
                active = None
                quiet = True
            else:
                if not active:
                    active = dict(left=quiet, mask=0, click=False)
                active['mask'] |= mask
                active['click'] |= clicked
                quiet = False
        finish(False)
    return counts


def unmatched_neutral_reason(row):
    # Text classification only. Do not bind these rows to a writer or replay them.
    if not isinstance(row, dict) or row.get('kind') != 'host-virtual-signal':
        return None
    reason = row.get('reason')
    if (reason not in ('submit-neutral-command', 'release-neutral')
            or row.get('joinEligible') is not False or row.get('outcome') != 'returned'):
        return None
    w = row.get('parameterWindow')
    if not isinstance(w, dict) or type(w.get('version')) is not int or w['version'] not in (1, 2):
        return None
    for key, expected in (('attempts', 1), ('sdkReturned', 1), ('sdkThrew', 0), ('pendingCompletions', 0)):
        if type(w.get(key)) is not int or w[key] != expected:
            return None
    for field in ('liveFrame', 'internalTouch', 'neutral', 'internalIdle', 'other'):
        group = w.get(field)
        if not isinstance(group, dict) or type(group.get('Calls')) is not int or group['Calls'] != int(field == 'neutral'):
            return None
    return reason


class UnmatchedHostRows:
    """Adjacent export text overlap only, never a Host identity or SDK event."""
    limit = 8192

    def __init__(self):
        self.rows = Counter()
        self.matched = Counter()
        self.neutral = {}
        self.total = 0
        self.complete = True

    def add(self, line, *, matched=False, row=None):
        if not matched:
            self.total += 1
        if not self.complete:
            return
        digest = hashlib.sha256(line.encode('utf-8')).digest()
        bucket = self.matched if matched else self.rows
        if len(self.rows) + len(self.matched) >= self.limit and digest not in bucket:
            self.complete = False
            self.rows.clear()
            self.matched.clear()
            self.neutral.clear()
            return
        bucket[digest] += 1
        if not matched and (reason := unmatched_neutral_reason(row)):
            self.neutral[digest] = reason

    def compare(self, previous):
        result = dict(rows=self.total, overlap=None, unmatchedInPrevious=None,
                      previouslyMatched=None, absentFromPrevious=None, absentNeutralReasons=None)
        if previous is None:
            return dict(result, status='no-previous-export')
        if not self.complete or not previous.complete:
            return dict(result, status='fingerprint-limit')
        # Preserve the legacy difference against unmatched rows alone. Consume
        # each occurrence only once before comparing with previously bound rows.
        remainder = self.rows - previous.rows
        different = sum(remainder.values())
        absent = remainder - previous.matched
        reasons = Counter()
        for digest, count in absent.items():
            if digest in self.neutral:
                reasons[self.neutral[digest]] += count
        transitioned = different - sum(absent.values())
        return dict(status='compared', rows=self.total, overlap=self.total-different,
                    unmatchedInPrevious=different, previouslyMatched=transitioned,
                    absentFromPrevious=different-transitioned, absentNeutralReasons=dict(reasons))


def host_windows(z, bindings, seen, *, sticks=None, row_counts=None, unmatched=None):
    """Count parameter windows once, including tail summaries without extra SDK calls."""
    added = {}
    matched = 0
    rows = Counter()
    local = set()
    rejected = {}
    groups = {}
    for name in ('input-host-signal.log.prev', 'input-host-signal.log.1', 'input-host-signal.log'):
        if name not in z.namelist():
            continue
        for line in member_lines(z, name):
            row = field_json(line)
            if row.get('kind') not in ('host-virtual-signal', 'host-virtual-signal-tail'):
                continue
            w = row.get('parameterWindow')
            if not w or w.get('version') not in (1, 2):
                continue
            request = row['request']
            if request.get('hostInstanceId') not in bindings:
                rows['unwitnessedHost'] += 1
                if unmatched is not None:
                    unmatched.add(line, row=row)
                continue
            binding = host_binding(request)
            if binding not in bindings[request['hostInstanceId']]:
                rows['unwitnessedBinding'] += 1
                if unmatched is not None:
                    unmatched.add(line, row=row)
                continue
            # JSON booleans and floats can compare equal to integer history keys.
            if any(type(value) is not int or value < 0 for value in
                   (w['version'], w['bindingGeneration'], request['bindingGeneration'], w['windowId'])):
                raise ValueError('invalid host window identity')
            if w['bindingGeneration'] != request['bindingGeneration']:
                raise ValueError('host generation mismatch')
            key = ('host-window', binding, w['bindingGeneration'], w['windowId'])
            loss = w.get('loss') or {}
            if any(type(loss[k]) is not int or loss[k] < 0 for k in
                   ('queueRejectedAttempts','queueRejectedWindows') if k in loss):
                raise ValueError('invalid host loss counters')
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
            if type(first) is not int or type(last) is not int or first < 0 or last < first:
                raise ValueError('invalid host ordinal')
            groups.setdefault(key[:-1], {})[first] = (last, writer_counters(row))
            if last - first + 1 != counts[0]:
                raise ValueError('host ordinal span')
            neutral = w['neutral']['Calls']
            if type(neutral) is not int or not 0 <= neutral <= counts[0]-counts[4]:
                raise ValueError('invalid host neutral calls')
            ticks = (w['first'].get('tick'),w['last'].get('tick'))
            if any(type(t) is not int or t < 0 for t in ticks if t is not None):
                raise ValueError('invalid host tick')
            if any(t is not None and (type(t) not in (int,float) or not 0 <= t <= 65535)
                   for t in (c['ltMax'],c['rtMax'])):
                raise ValueError('invalid host trigger')
            bits = c['buttonsOrHex']
            if not isinstance(bits,str) or not 1 <= len(bits) <= 16 or any(x not in '0123456789abcdefABCDEF' for x in bits):
                raise ValueError('invalid host button mask')
            axes = sd64_sticks(w)
            value = (*counts, int(c['buttonsOrHex'], 16), c['ltMax'], c['rtMax'],
                     w['neutral']['Calls'], axes, sd64_summary_check(w, axes),
                     tuple(c.get(k) for k in ('touchCalls', 'clickCalls', 'touchMaskOr', 'clickMaskOr'))
                     if axes != 'unknown' else None,
                     w['first'].get('tick'), w['last'].get('tick'), first, last)
            if sticks is not None and value[11] in ('left', 'right', 'bothInWindow'):
                sticks[key] = (w['first']['tick'], w['last']['tick'])
            if not same_typed_evidence(seen.get(key, added.get(key, value)), value):
                raise ValueError('conflicting host window')
            if None not in ticks and ticks[1] < ticks[0]:
                raise ValueError('invalid host tick order')
            rows['duplicateInExport' if key in local else 'seenEarlier' if key in seen else 'new'] += 1
            local.add(key)
            matched += 1
            if unmatched is not None:
                unmatched.add(line, matched=True)
            if key not in seen:
                added[key] = value
    stats = None
    if matched:
        spans = {}
        marked = {}
        for records in (seen, added):
            for key, value in records.items():
                if key[0] == 'host-window' and key[1] in bindings.get(key[1][1], ()):
                    spans.setdefault(key[:-1], []).append(value[-2:])
                    pad = value[13]
                    known = value[12] == 'matched' and pad is not None and None not in pad
                    marked.setdefault(key[:-1], []).append((*value[-2:], (pad[2] | pad[3]) if known else None,
                                                            bool(known and pad[1])))
        gaps = 0
        for entries in spans.values():
            entries.sort()
            if any(b[0] <= a[1] for a, b in zip(entries, entries[1:])):
                raise ValueError('overlapping host windows')
            gaps += sum(b[0] - a[1] - 1 for a, b in zip(entries, entries[1:]))
        pads = [v[13] for v in added.values() if v[13] is not None and None not in v[13]]
        export_gaps = export_gap_details(groups)
        stats = dict(newWindows=len(added), attempts=sum(v[0] for v in added.values()),
                     newSd64PadWindows=len(pads),
                     retainedPadWindowGroups=pad_window_groups(marked),
                     touchMarkedSubmissions=sum(p[0] for p in pads) if pads else None,
                     clickMarkedSubmissions=sum(p[1] for p in pads) if pads else None,
                     activePadMasks=Counter(f'touch={p[2]},click={p[3]}' for p in pads if p[0] or p[1]),
                     newSd64StickWindows=Counter(v[11] for v in added.values()),
                     newSd64ControlChecks=Counter(v[12] for v in added.values()),
                     exportRanges=[dict(persona=group[1][3], firstOrdinal=min(entries),
                                        lastOrdinal=max(last for last, _ in entries.values()))
                                   for group, entries in groups.items()],
                     exportGaps=export_gaps,
                     exportInteriorGaps=sum(g['lastMissing']-g['firstMissing']+1 for g in export_gaps),
                     retainedInteriorGaps=gaps,
                     exportQueueRejectedAttempts=sum(rejected.values()) if rejected else None,
                     neutralCalls=sum(v[10] for v in added.values()),
                     returned=sum(v[1] for v in added.values()), threw=sum(v[2] for v in added.values()),
                     liveFrameCalls=sum(v[4] for v in added.values()),
                     buttonCallsObserved=sum(v[5] for v in added.values()),
                     triggerCallsObserved=sum(v[6] for v in added.values()),
                     nonzeroButtonOrTriggerWindows=sum(any(v[7:10]) for v in added.values()))
    if row_counts is not None:
        row_counts.update(rows)
    return stats, added


def valid_process_identity(pid, birth):
    return (type(pid) is int and 0 < pid < 2**32
            and isinstance(birth, str) and 1 <= len(birth) <= 20
            and birth.isascii() and birth.isdecimal() and not birth.startswith('0')
            and int(birth) < 2**64)


def compare_pad_cache(row):
    transport = row.get('usbipTransport')
    submissions = row.get('steamDeckPadSubmissions')
    if any(v is not None and not isinstance(v, dict) for v in (transport, submissions)):
        return 'invalid-envelope'
    transport = transport or {}
    cached = transport.get('snapshot')
    submitted = (submissions or {}).get('LastSuccessfulReport')
    if any(v is not None and not isinstance(v, dict) for v in (cached, submitted)):
        return 'invalid-envelope'
    cached = cached or {}
    report = cached.get('LastSteamDeckPadReport')
    if report is not None and not isinstance(report, dict):
        return 'invalid-envelope'
    if not submitted or not report:
        return 'unavailable'
    if (any(type(source.get(k)) is not int for source in (row, transport)
            for k in ('epoch', 'powerGeneration'))
            or type(transport.get('hostPid')) is not int or type(row.get('writerPid')) is not int
            or any(row.get(k) is None or row[k] != transport.get(k)
            for k in ('hostInstanceId', 'runId', 'epoch', 'powerGeneration'))
            or transport.get('hostPid') != row['writerPid'] or transport.get('persona') != 'steamdeck'
            or transport.get('controllerGenerationCurrentBefore') is not True
            or transport.get('controllerGenerationCurrentAfter') is not True):
        return 'unbound'
    if (type(cached.get('LastInputReportLength')) is not int or cached['LastInputReportLength'] != 64 or report.get('Status') != 'decoded-cached-steamdeck-report'
            or cached.get('InputReportCacheObservation') != 'observed-primary-report-cache'
            or any(type(r.get('PacketCounter')) is not int or not 0 <= r['PacketCounter'] < 2**32
                   for r in (report, submitted))):
        return 'unavailable'
    if report['PacketCounter'] != submitted['PacketCounter']:
        return 'differentPacket'
    fields = ('ButtonBits', 'LeftX', 'LeftY', 'RightX', 'RightY', 'LeftPressure', 'RightPressure',
              'LeftStickX', 'LeftStickY', 'RightStickX', 'RightStickY', 'LeftTrigger', 'RightTrigger',
              'AccelX', 'AccelY', 'AccelZ', 'GyroPitch', 'GyroYaw', 'GyroRoll', 'QuatW', 'QuatX', 'QuatY', 'QuatZ')
    for k in fields:
        if k == 'ButtonBits':
            lower, upper = 0, 2**64-1
        elif k.endswith(('Pressure', 'Trigger')):
            lower, upper = 0, 65535
        else:
            lower, upper = -32768, 32767
        for record in (report, submitted):
            value = record.get(k)
            if value is not None and (type(value) is not int or not lower <= value <= upper):
                return 'invalid-' + k
    differences = [k for k in fields if k in submitted and k in report and report[k] != submitted[k]]
    if differences:
        return 'mismatch-' + ','.join(differences)
    if any(r.get(k) is None for r in (report, submitted) for k in fields):
        return 'incomplete'
    return 'matched'


def pad_cost_snapshots(z, bindings, seen=None, additions=None):
    """Keep one cumulative observation per bound Host and target generation."""
    name = 'input-host-cost.log'
    members = [entry for entry in z.infolist() if entry.filename == name]
    if not members:
        return None
    if len(members) != 1 or members[0].file_size > 20 * 1024**2:
        raise ValueError('unexpected Host cost log size or duplicate')
    retention_file = 'input-host-cost-retention.json'
    info = field_json(member(z, retention_file)) if retention_file in z.namelist() else {}
    retention = info.get('retention') or {}
    ceiling = retention.get('totalMaxBytes')
    coverage = dict(fileBytes=members[0].file_size, declaredMaxBytes=ceiling,
                    declaredHistoryComplete=info.get('historyComplete'),
                    overDeclaredLimit=members[0].file_size > ceiling if type(ceiling) is int else None,
                    firstMatchedAt=None, lastMatchedAt=None)
    expected = {(b[0], b[1], b[2], b[5]) for group in bindings.values()
                for b in group if b[3] == 'steamdeck'}
    latest = {}
    comparisons = Counter()
    first_seen = Counter()
    shifts = Counter()
    examples_by_counter = []
    previous_rows = {} if seen is None else seen
    fresh_rows = {}
    malformed = matched = 0
    examples = []
    def issue(reason):
        nonlocal malformed
        malformed += 1
        if len(examples) < 8:
            examples.append(dict(line=number, reason=reason))
    with z.open(members[0]) as stream:
        number = 0
        while line := stream.readline(1024**2 + 1):
            number += 1
            if len(line) > 1024**2:
                raise ValueError('oversize Host cost row')
            try:
                row = field_json(line)
            except (ValueError, RecursionError):
                issue('invalid-json')
                continue
            if not isinstance(row, dict):
                issue('non-object')
                continue
            key = tuple(row.get(k) for k in ('runId', 'hostInstanceId', 'epoch', 'powerGeneration'))
            if any(isinstance(v, (list, dict)) for v in key):
                issue('invalid-host-key')
                continue
            if key not in expected:
                continue
            record = row.get('steamDeckPadSubmissions')
            if record is not None and not isinstance(record, dict):
                issue('invalid-submissions')
                continue
            if not record or record.get('Version') != 1:
                continue
            if (not valid_process_identity(row.get('writerPid'), row.get('writerBirthFileTime'))
                    or any(type(v) is not int or v < 0 for v in
                           (key[2], key[3], record['Version'], record.get('TargetGeneration')))):
                raise ValueError('invalid Host cost identity')
            matched += 1
            if type(row.get('t')) is not int:
                raise ValueError('invalid Host cost timestamp')
            if coverage['firstMatchedAt'] is None or row['t'] < coverage['firstMatchedAt']:
                coverage['firstMatchedAt'] = row['t']
            if coverage['lastMatchedAt'] is None or row['t'] > coverage['lastMatchedAt']:
                coverage['lastMatchedAt'] = row['t']
            comparison = compare_pad_cache(row)
            comparisons[comparison] += 1
            identity = key + (row['writerPid'], row['writerBirthFileTime'], record['TargetGeneration'])
            token = ('pad-cost', *identity, row['t'])
            signature = hashlib.sha256(json.dumps([record, row.get('usbipTransport')], sort_keys=True,
                                                  separators=(',', ':')).encode()).digest()
            if token in previous_rows or token in fresh_rows:
                if previous_rows.get(token, fresh_rows.get(token)) != signature:
                    raise ValueError('conflicting Host cost evidence')
            else:
                fresh_rows[token] = signature
                first_seen[comparison] += 1
                if comparison == 'differentPacket':
                    # Submitted and cached counters are sampled separately. A modular
                    # distance alone cannot establish loss, transfer or consumption.
                    submitted = record['LastSuccessfulReport']['PacketCounter']
                    cached = row['usbipTransport']['snapshot']['LastSteamDeckPadReport']['PacketCounter']
                    delta = (cached-submitted) % (1 << 32)
                    direction = ('halfRange' if delta == 1 << 31 else
                                 'positive' if delta < 1 << 31 else 'negative')
                    shifts[direction] += 1
                    if len(examples_by_counter) < 8:
                        examples_by_counter.append(dict(timestamp=row['t'], submitted=submitted, cached=cached,
                            moduloDifference=delta, direction=direction, reports=record.get('Reports'),
                            counterDiscontinuities=record.get('CounterDiscontinuities'),
                            hostInstanceId=key[1], epoch=key[2], powerGeneration=key[3],
                            writerPid=row['writerPid'], writerBirthFileTime=row['writerBirthFileTime'],
                            targetGeneration=record['TargetGeneration']))
            summary = {k: record.get(k) for k in ('Reports', 'InvalidFrames', 'TouchChanges', 'ClickChanges',
                       'TouchMismatch', 'ClickMismatch', 'CoordinateMismatch', 'PressureMismatch',
                       'CounterDiscontinuities', 'ObservationErrors', 'OmittedRows',
                       'TransferCompletedProven', 'SteamConsumptionProven')}
            summary.update(epoch=row['epoch'], timestamp=row['t'], targetGeneration=record['TargetGeneration'],
                           powerGeneration=row['powerGeneration'], writerPid=row['writerPid'],
                           writerBirthFileTime=row['writerBirthFileTime'], hostInstanceId=row['hostInstanceId'])
            previous = latest.get(identity)
            if previous and previous['timestamp'] == row['t'] and previous != summary:
                raise ValueError('conflicting Host cost snapshot')
            if not previous or previous['timestamp'] < row['t']:
                latest[identity] = summary
    if additions is not None:
        additions.update(fresh_rows)
    return dict(matchedRows=matched, malformedLines=malformed, malformedExamples=examples,
                cacheComparisons=comparisons, coverage=coverage,
                newCacheComparisons=first_seen, newPacketCounterDirections=shifts,
                newPacketCounterExamples=examples_by_counter, duplicateRows=matched-len(fresh_rows),
                latestByTarget=list(latest.values()))


def pad_flow(z, op, previous):
    name = 'screen-touchpads-export-state.json'
    if name not in z.namelist():
        return None
    state = field_json(member(z, name)).get('state') or {}
    flow = state.get('nativePadFlow') or {}
    if flow.get('version') != 2 or flow.get('scope') != 'process-lifetime;native-screen-pads-only;not-downstream-receipt':
        return None
    totals = {k: flow.get(k) for k in ('admittedDowns', 'frameSnapshotsWithContacts',
              'blockedAtCoreDowns', 'blockedFeedbackDowns', 'predatesReadyDowns')}
    if any(type(n) is not int or n < 0 for n in totals.values()):
        return None
    ordinal = export_number(op['ordinal'])
    result = dict(ordinal=ordinal, totals=totals, delta=None, comparison='initial',
                  appliedPersona=state.get('appliedPersona'), lastContactEpoch=flow.get('lastContactSnapshotEpoch'))
    if previous:
        if ordinal <= previous['ordinal']:
            result['comparison'] = 'repeat-or-older'
        elif any(n < previous['totals'][k] for k, n in totals.items()):
            result['comparison'] = 'counter-regression'
        else:
            result['comparison'] = 'later'
            result['delta'] = {k: n - previous['totals'][k] for k, n in totals.items()}
    return result


def pad_counter_evidence(flow, windows):
    if not flow or flow['comparison'] != 'later' or not windows or not windows['newSd64PadWindows']:
        return None
    return dict(nativeContactFrameDelta=flow['delta']['frameSnapshotsWithContacts'],
                nativeDownDelta=flow['delta']['admittedDowns'],
                newHostTouchSubmissions=windows['touchMarkedSubmissions'],
                newHostClickSubmissions=windows['clickMarkedSubmissions'],
                exportOrdinalGaps=windows['exportInteriorGaps'],
                retainedOrdinalGaps=windows['retainedInteriorGaps'],
                frameCorrelationProven=False)


def touchpad_export(z):
    name = 'steam-touchpad-consumer.json'
    if name not in z.namelist():
        return None
    data = field_json(member(z, name))
    fields = ('available', 'status', 'reason', 'profile', 'diskProfileVerified',
              'selectedControllerProven', 'readBytes', 'memoryApiCalls', 'exportOnly')
    return {key: data.get(key) for key in fields}


def matches_writer(row, writer, pid_key='writerPid'):
    pid = row.get(pid_key)
    return (type(pid) is int and pid == writer[0]
            and row.get('writerProcessCreation100ns') == writer[1])


def export_number(value):
    if isinstance(value, str) and len(value) <= 20 and value.isascii() and value.isdecimal():
        value = int(value)
    if type(value) is not int or not 0 <= value < 2**64:
        raise ValueError('invalid export number')
    return value


def export_identity(z):
    manifest = {}
    for line in member_lines(z, 'YeManCC-export-manifest.txt'):
        key, sep, value = line.partition('=')
        if sep and key in ('processId', 'exportOperation', 'appVersion'):
            if key in manifest:
                raise ValueError('duplicate export identity')
            manifest[key] = value
    if not all(manifest.get(key) for key in ('processId', 'exportOperation', 'appVersion')):
        raise ValueError('missing export identity')
    op = field_json(manifest['exportOperation'])
    writer = (op['writerPid'], op['writerProcessCreation100ns'])
    pid, birth = writer
    if not valid_process_identity(pid, birth) or str(pid) != manifest['processId']:
        raise ValueError('manifest writer identity')
    return manifest, op, writer


def inspect(z, seen, prior, monitor_only=None, *, win5=False, sdk_replay=False, identity=None, host_history=None, planned_hosts=None, unmatched=None):
    manifest, op, writer = identity if identity is not None else export_identity(z)
    if host_history is None:
        host_history = seen
    monitor = field_json(member(z, 'monitor-export-state.json'))
    machine = monitor['machine']
    if monitor_only and (win5 or sdk_replay):
        raise ValueError('monitor-only cannot include controller replay')
    device = {None: 'GPDWin5' if win5 else 'SteamDeck', 'SD': 'SteamDeck',
              'Win5': 'GPDWin5', 'ROG-Xbox-2025': 'XboxROGAllyX', 'MSI-A8': 'ClawBZ2EM',
              'MSI-C8': 'ClawA2VM',
              'Lenovo-unresolved': None}[monitor_only]
    if device is None:
        if not (machine.get('resolved') is False and machine.get('deviceClass') == ''
                and machine.get('manufacturer') == 'LENOVO' and machine.get('board') == 'LNVNB161216'):
            raise ValueError('unexpected unresolved machine')
    elif machine['resolved'] is not True or machine['deviceClass'] != 'HandheldCompanion.Devices.' + device:
        raise ValueError('unexpected device')
    if monitor_only == 'MSI-A8' and machine.get('board') != 'MS-1T8K':
        raise ValueError('unexpected A8 board')
    if monitor_only == 'MSI-C8' and machine.get('board') != 'MS-1T52':
        raise ValueError('unexpected C8 board')
    snap = monitor['snapshot']
    mouse = [] if win5 else None
    isolation = [] if win5 else None
    notifications = {}
    failures, decisions = recovery_history(z, writer, mouse, isolation, notifications)
    new_decisions = {(*writer, 'recovery', key): value for key, value in decisions.items()
                     if (*writer, 'recovery', key) not in seen}
    fresh_failures = {(*writer, 'hwinfo-failure', json.dumps(row, sort_keys=True)): row for row in failures}
    fresh_failures = {key:row for key,row in fresh_failures.items() if key not in seen}
    recovery = dict(exportHwinfoFailures=failures, newHwinfoFailures=list(fresh_failures.values()),
                    newRecoveryDecisions=list(new_decisions.values()),
                    exportResumeWindows=resume_windows(notifications, decisions.values()),
                    exportRecoveryIntervals=recovery_intervals(decisions.values(), failures))
    if monitor_only:
        report = dict(version=manifest['appVersion'], export=op['id'], device=device, board=machine.get('board'),
                      fpsHistory=fps_history(z, writer, snap, prior, recovery['exportRecoveryIntervals'], recovery['exportResumeWindows'], op), **recovery)
        if device is None:
            report['machineResolved'] = False
            report['manufacturer'] = machine['manufacturer']
        seen.update(new_decisions)
        seen.update(fresh_failures)
        return report
    lines = member_lines(z, 'virtual-adaptation-session.jsonl')
    header = field_json(next(lines))
    if isinstance(header, dict) and 'exportOperation' not in header:
        raise ValueError('missing session export identity')
    end = export_number(op['startedTickMs'])
    if (not same_typed_evidence(header['exportOperation'], op) or header['snapshotAvailable'] is not True
            or not matches_writer(header, writer) or not matches_writer(header['exportOperation'], writer)):
        raise ValueError('session identity')
    finals = {}
    sdk = {}
    packets = {} if sdk_replay else None
    bindings = {}
    visibility = []
    outside_window = 0
    latest = None
    requests = {}
    disabled = {}
    for line in lines:
        row = field_json(line)
        if row.get('category') == 'virtual-sdk-first-witness':
            for identity, evidence in sdk_receipts(row['firstSample'], packets):
                if packets is not None and identity in packets:
                    field = 'projectedStateSha256' if evidence['persona']=='elite' else 'argumentHash'
                    evidence[field] = hashlib.sha256(packets[identity]).hexdigest()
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
        origin = sample['observedFrom']
        if origin.startswith('input-host-switch-') or origin == 'input-host-release-visibility':
            tick = row.get('capturedTickMs')
            if type(tick) is not int or not 0 <= tick < 2**64:
                raise ValueError('invalid switch or visibility tick')
            # Match read_input's inclusive cutoff and leave later evidence for its own export.
            if tick > end:
                outside_window += 1
                continue
        if origin.startswith('input-host-switch-'):
            producer = sample['producer']
            rid = producer.get('requestId')
            if (rid is not None and (type(rid) is not int or not 0 <= rid < 2**64)
                    or 'replay' in producer and type(producer['replay']) is not bool):
                raise ValueError('invalid switch witness')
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
        if not p.get('requestId'):
            raise ValueError('missing final switch identity')
        generation = p.get('powerGeneration')
        if generation is not None and (type(generation) is not int or not 0 <= generation < 2**64):
            raise ValueError('invalid final power generation')
        key = (*writer, p['requestId'])
        if latest is None or tick > latest[0]:
            latest = (tick, p['requestId'])
        elif tick == latest[0] and latest[1] != p['requestId']:
            latest = (tick, None)  # Log order cannot resolve simultaneous finals.
        if p.get('resultScope') != 'local-switch-verification':
            raise ValueError('unexpected verification scope')
        result = dict(capturedTickMs=tick, persona=p['persona'], outcome=p['outcome'], reason=p.get('finalReason'),
                      powerGeneration=p.get('powerGeneration'),
                      evidence=p.get('lastInspectionEvidence'), physicalReturn=p.get('physicalReturnVerified'),
                      gameInput=p.get('gameInputVerified'))
        if p['persona'] == 'disabled':
            disabled[p['requestId']] = (row['capturedTickMs'], p['outcome'], p.get('powerGeneration'))
            result.update(signalRequired=p.get('offSignalCheckRequired'),
                          returnPending=p.get('offSignalReturnDutyPending'))
        if not same_typed_evidence(seen.get(key, finals.get(key, result)), result):
            raise ValueError('conflicting final')
        if key not in seen:
            finals[key] = result
    capture = {}
    powers = {}
    samples = read_input(z, writer, end, capture=capture, powers=powers)
    source_windows = {}
    observed_exports = {}
    windows = {}
    for rid, (start, outcome, generation) in disabled.items():
        stop = min([end] + [t - 1 for other, t in requests.items() if other > rid])
        if start <= stop:
            source_windows[rid] = dict(input_sources(capture, start, stop, powers), outcome=outcome)
            scope = sample_power_scope(powers, start, stop, generation)
            source_windows[rid]['powerScope'] = scope
            evidence_key = (*writer, 'local-input', rid, start, generation)
            if source_windows[rid]['sources']:
                observed_exports[evidence_key] = (op['id'], stop)
            elif evidence_key in seen:
                earlier, limit = seen[evidence_key]
                if limit <= stop:
                    source_windows[rid]['earlierSampleExport'] = earlier
            windows[rid] = dict(input_window(samples, start, stop, capture, powers), requestId=rid, outcome=outcome, powerScope=scope)
    local = windows.get(latest[1]) if latest else None
    report = dict(version=manifest['appVersion'], export=op['id'], board=machine['board'],
                  **recovery,
                  latestFinalAmbiguous=latest is not None and latest[1] is None,
                  neptuneAfterLastObservedDisabledFinal=local,
                  afterDisabledUntilNextObservedRequest=windows,
                  retainedNeptune=input_window(samples, -1, end, capture, powers),
                  releaseVisibilityFirstSamples=visibility,
                  switchAndVisibilityAfterCutoff=outside_window,
                  newSdkWitnesses=list(sdk.values()),
                  fpsActive=snap.get('fpsActive'), fpsPresent=snap.get('fpsPresent'),
                  topPresent=snap.get('topPresent'), busyDrops=header['busyDropsAtSnapshot'],
                  newLocalFinals={k[-1]: v for k, v in finals.items()})
    report['device'] = device
    if win5:
        report['mouseContexts'], mouse_added = mouse_context_summary(mouse, writer, seen)
        report['mouseContexts']['exportTopologyEvents'] = isolation_timeline(isolation)
    report['touchpadExportSnapshot'] = touchpad_export(z)
    if planned_hosts is not None and not bindings.keys() <= planned_hosts:
        raise ValueError('Host changed during replay')
    cost_added = {}
    report['padCostSnapshots'] = pad_cost_snapshots(z, bindings, host_history, cost_added)
    pad_key = (*writer, 'native-pad-flow')
    flow = pad_flow(z, op, seen.get(pad_key))
    report['nativePadFlow'] = flow
    report['localSourcesAfterDisabledFinal'] = source_windows
    if win5:
        for field in ('retainedNeptune', 'neptuneAfterLastObservedDisabledFinal',
                      'afterDisabledUntilNextObservedRequest'):
            del report[field]
    sticks = {}
    report['hostWindowRows'] = {}
    report['hostWindows'], added = host_windows(z, bindings, host_history, sticks=sticks, row_counts=report['hostWindowRows'], unmatched=unmatched)
    report['padCounterEvidence'] = pad_counter_evidence(flow, report['hostWindows'])
    # Check the remaining archive evidence before launching any private SDK
    # work. Keep FPS rows provisional until the SDK batch also succeeds.
    pending_fps = {}
    report['exportActivityTimeOverlapOnly'] = observed_activity(z, writer, sticks)
    report['fpsHistory'] = fps_history(z, writer, snap, prior, recovery['exportRecoveryIntervals'], recovery['exportResumeWindows'], op, pending=pending_fps)
    if packets:
        fresh = [data for identity, data in packets.items() if (*writer, 'sdk', *identity) in sdk]
        if fresh:
            report['sdkPrivateReplay'] = replay_recorded_arguments(fresh)
    prior.update(pending_fps)
    host_history.update(added)
    host_history.update(cost_added)
    if win5:
        seen.update(mouse_added)
    if flow and flow['comparison'] in ('initial', 'later'):
        seen[pad_key] = flow
    seen.update(observed_exports)
    seen.update(new_decisions)
    seen.update(fresh_failures)
    seen.update(finals)
    seen.update(sdk)
    return report


def latest_exports(paths, limit=None):
    # Only hash same-size candidates. Preserve unreadable inputs for replay's rejection report.
    kept, sizes, digests = [], {}, {}
    for path in sorted(paths, reverse=True):
        if limit is not None and len(kept) >= limit:
            break
        try:
            size = path.stat().st_size
            if size in sizes:
                if size not in digests:
                    with sizes[size].open('rb') as stream:
                        digests[size] = {hashlib.file_digest(stream, 'sha256').digest()}
                with path.open('rb') as stream:
                    digest = hashlib.file_digest(stream, 'sha256').digest()
                if digest in digests[size]:
                    continue
                digests[size].add(digest)
            else:
                sizes[size] = path
        except OSError:
            pass
        kept.append(path)
    return kept[::-1]


def session_hosts(archive):
    # A Host may be shared by several writers. Use a conservative superset
    # of candidate IDs and only retire after the last possible consumer.
    hosts = set()
    for line in member_lines(archive, 'virtual-adaptation-session.jsonl'):
        row = field_json(line)
        if row.get('category') == 'virtual-sdk-first-witness':
            hosts.add(row['firstSample']['nativeReceiptJson']['hostInstanceId'])
    return hosts


def retire_host_history(history, expired):
    for key in list(history):
        host = key[1][1] if key[0] == 'host-window' else key[2]
        if host in expired:
            del history[key]


def writer_generation_gaps(history, writer, prior, previous):
    # The export-local list is immutable evidence. Only the merged view can
    # cross a rotation boundary; never infer missing sequence numbers.
    # Counts are snapshots per writer, deltas are additive across exports.
    # Updating the end of a window must not count its start again.
    history['writerGenerationFpsGapCount'] = len(previous)
    history['writerGenerationFpsGapDelta'] = 0
    history['writerGenerationFpsMissingSampleDelta'] = 0
    history['writerGenerationFpsRecoveredDelta'] = 0
    if 'newStates' in history and not history['newStates']:
        # An identical re-export cannot extend or invalidate a window.
        history['writerGenerationFpsGapUpdates'] = []
        history['writerGenerationFpsGapWithdrawals'] = []
        return ()
    if not previous and len(prior) == history['samples']:
        gaps = history['exportGenerationFpsGaps']
    else:
        gaps = generation_fps_gaps({k[2:]: v for k, v in prior.items() if k[:2] == writer})
    current = {generation_gap_key(g): g for g in gaps}
    history['writerGenerationFpsGapUpdates'] = [
        g.copy() for key, g in current.items() if previous.get(key) != g]
    # A later packet can make a previously unique sequence ambiguous.
    history['writerGenerationFpsGapWithdrawals'] = [
        previous[key].copy() for key in sorted(previous.keys() - current.keys())]
    history['writerGenerationFpsGapCount'] = len(current)
    history['writerGenerationFpsGapDelta'] = len(current) - len(previous)
    def totals(view):
        return (sum(g['missingSamples'] for g in view.values()),
                sum(g['observedToPublicationMs'] is not None for g in view.values()))
    old_missing, old_recovered = totals(previous)
    missing, recovered = totals(current)
    history['writerGenerationFpsMissingSampleDelta'] = missing - old_missing
    history['writerGenerationFpsRecoveredDelta'] = recovered - old_recovered
    previous.clear()
    previous.update((key, g.copy()) for key, g in current.items())
    return gaps


def generation_gap_key(gap):
    return tuple(gap[k] for k in ('session', 'relayEpoch', 'previousGeneration', 'generation', 'firstSeq'))


def count_generation_gaps(history, seen, gaps=None):
    # Caller scopes seen to the exact writer. A later export may extend an
    # incomplete window, so retain all observations but count its start once.
    fresh = 0
    if gaps is None:
        gaps = history.get('exportGenerationFpsGaps', ())
    for gap in gaps:
        key = generation_gap_key(gap)
        if key not in seen:
            seen.add(key)
            fresh += 1
    history['newGenerationFpsGapStarts'] = fresh


def replay(paths, monitor_only=None, *, win5=False, sdk_replay=False):
    gap_starts, gap_views = {}, {}
    writers, histories, host_history = {}, {}, {}
    # Preflight writer and Host identities for finite disk batches. Keep streams single-pass.
    planned = host_plan = None
    if isinstance(paths, (list, tuple)) and len(paths) > 1 and all(isinstance(p, Path) for p in paths):
        planned = []
        host_plan = None if monitor_only else []
        for path in paths:
            writer, hosts = None, set()
            try:
                with ZipFile(path) as archive:
                    writer = export_identity(archive)[2]
                    if host_plan is not None:
                        hosts = session_hosts(archive)
            except (BadZipFile, CompressionError, EOFError, OSError, ValueError, KeyError,
                    TypeError, AttributeError, RuntimeError):
                # Reopen below for the original diagnostic. No unplanned writer or
                # Host can be admitted after its previous history was retired.
                pass
            planned.append(writer)
            if host_plan is not None:
                host_plan.append(hosts)
    host_remaining = Counter(host for group in (host_plan or ()) for host in group)
    remaining = Counter(writer for writer in (planned or ()) if writer is not None)
    previous_unmatched = None
    for index, path in enumerate(paths):
        unmatched = None if monitor_only else UnmatchedHostRows()
        try:
            with ZipFile(path) as archive:
                identity = export_identity(archive)
                writer = identity[2]
                if planned is not None and writer != planned[index]:
                    raise ValueError('writer changed during replay')
                report = inspect(archive, writers.setdefault(writer, {}), histories.setdefault(writer, {}),
                                 monitor_only, win5=win5, sdk_replay=sdk_replay, identity=identity,
                                 host_history=host_history, unmatched=unmatched,
                                 planned_hosts=host_plan[index] if host_plan is not None else None)
                if report.get('fpsHistory') is not None:
                    history = report['fpsHistory']
                    gaps = writer_generation_gaps(history, writer, histories[writer], gap_views.setdefault(writer, {}))
                    count_generation_gaps(history, gap_starts.setdefault(writer, set()), gaps)
        except (BadZipFile, CompressionError, EOFError, OSError, ValueError, KeyError,
                StopIteration, TypeError, AttributeError, RuntimeError, subprocess.SubprocessError) as error:
            report = dict(rejected=True, archive=getattr(path, 'name', 'memory'),
                          error=type(error).__name__)
            if isinstance(error, ValueError) and str(error) in ('missing export identity', 'missing session export identity',
                                                        'oversize log row', 'oversize Host cost row', 'duplicate JSON field'):
                report['reason'] = str(error)

        if unmatched is not None:
            if report.get('rejected') or 'hostWindowRows' not in report:
                previous_unmatched = None
            else:
                if unmatched.total:
                    report['unmatchedHostText'] = unmatched.compare(previous_unmatched)
                previous_unmatched = unmatched

        if planned is not None and planned[index] is not None:
            writer = planned[index]
            remaining[writer] -= 1
            if not remaining[writer]:
                histories.pop(writer, None)
                gap_starts.pop(writer, None)
                gap_views.pop(writer, None)
                writers.pop(writer, None)
        if host_plan is not None:
            expired = set()
            for host in host_plan[index]:
                host_remaining[host] -= 1
                if not host_remaining[host]:
                    expired.add(host)
            if expired:
                retire_host_history(host_history, expired)
        yield report


def nested_monitor(outer):
    # One level only. Ignore screenshots and reject ambiguous or oversized input.
    with ZipFile(outer) as z:
        names = [name for name in z.namelist() if name.startswith('YeManCC-logs-')
                 and name.endswith('.zip') and '/' not in name and '\\' not in name]
        if len(names) != 1:
            raise ValueError('expected exactly one nested monitor export')
        return BytesIO(z.read(checked_member(z, names[0])))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--monitor-only', choices=('Win5', 'SD', 'ROG-Xbox-2025', 'MSI-A8', 'MSI-C8', 'Lenovo-unresolved'))
    mode.add_argument('--win5', action='store_true', help='Win5 monitor and virtual controller logs')
    parser.add_argument('--latest', type=int)
    parser.add_argument('--replay-sdk', action='store_true', help='Replay verified SD64, DualSense Edge and Elite arguments in private SDK memory')
    args = parser.parse_args()
    if args.monitor_only and args.replay_sdk:
        parser.error('SDK replay requires controller logs')
    root = Path(__file__).resolve().parents[4] / '\u65e5\u5fd7' / ('Win5' if args.win5 else args.monitor_only or 'SD')
    if args.monitor_only in ('MSI-A8', 'MSI-C8'):
        paths = (root.parent / '\u5176\u4ed6').glob(f'YeManCC-logs-*{args.monitor_only[4:]}*.zip')
    else:
        paths = root.glob('YeManCC-logs-*.zip')
    if args.latest is not None:
        if args.latest < 1:
            parser.error('--latest must be positive')
    paths = latest_exports(paths, args.latest)
    if args.monitor_only == 'Lenovo-unresolved':
        outer = root.parent / '\u5176\u4ed6' / '\u8054\u60f3legiongo.zip'
        if not outer.resolve().is_relative_to(root.parent.resolve()):
            parser.error('nested monitor path outside log root')
        try:
            paths = [nested_monitor(outer)]
        except (BadZipFile, CompressionError, EOFError, OSError, ValueError, RuntimeError) as error:
            parser.error('nested monitor export rejected: '+type(error).__name__)
    if not paths:
        raise SystemExit('No exports found')
    failed = False
    ran = 0
    for report in replay(paths, args.monitor_only, win5=args.win5, sdk_replay=args.replay_sdk):
        ran += report.get('sdkPrivateReplay', {}).get('reports', 0)
        failed |= report.get('rejected', False) or bool(report['fpsHistory']['malformedLines'])
        checks = (report.get('hostWindows') or {}).get('newSd64ControlChecks', {})
        failed |= bool((report.get('padCostSnapshots') or {}).get('malformedLines'))
        failed |= any(k.startswith(('mismatch-', 'invalid-')) for k in
                      (report.get('padCostSnapshots') or {}).get('cacheComparisons', {}))
        failed |= bool(set(checks) - {'unknown', 'partial', 'matched'})
        print(json.dumps(report))
    if args.replay_sdk and not ran:
        raise SystemExit('No verified SDK arguments replayed')
    raise SystemExit(int(failed))
