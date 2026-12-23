"""Read Steam Deck snapshots without extraction or device access."""
import argparse
from io import BytesIO, TextIOWrapper, RawIOBase, BufferedReader
import os
import runpy
import shutil
import struct
import hashlib
import subprocess
import json
import math
from collections import Counter
from contextlib import contextmanager, nullcontext
from datetime import datetime, timedelta
from pathlib import Path
from zipfile import BadZipFile, ZipFile, ZIP_STORED, ZIP_DEFLATED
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


def finite_number(token):
    value = float(token)
    if not math.isfinite(value):
        raise ValueError('non-finite JSON number')
    return value


def field_json(data):
    return json.loads(data, object_pairs_hook=unique_fields,
                      parse_float=finite_number, parse_constant=finite_number)


def checked_member(z, name, *, cost=False):
    entries = [e for e in z.infolist() if e.filename == name]
    limit = (20 if cost else 8) * 1024**2
    if len(entries) != 1 or entries[0].file_size > limit:
        raise ValueError('unexpected Host cost log size or duplicate' if cost else name)
    entry = entries[0]
    # Bound the compressed input separately, before ZipFile opens a decoder.
    # No compression-ratio floor: repetitive text is a legitimate log.
    if entry.orig_filename != name or entry.flag_bits & 1:
        raise ValueError('ambiguous or encrypted log member')
    if entry.compress_type not in (ZIP_STORED, ZIP_DEFLATED):
        raise ValueError('unsupported log compression')
    if (entry.compress_size > limit + 65536
            or (entry.compress_type == ZIP_STORED and entry.compress_size != entry.file_size)
            or (entry.compress_type == ZIP_DEFLATED and entry.compress_size < 2)):
        raise ValueError('invalid compressed log size')
    return entry


def member(z, name):
    return z.read(checked_member(z, name)).decode('utf-8-sig')


MAX_LOG_ROW_BYTES = 1024**2


class DigestReader(RawIOBase):
    """Observe original member bytes before BOM and newline normalization."""
    def __init__(self, source, digest):
        self.source, self.digest = source, digest

    def readable(self):
        return True

    def readinto(self, buffer):
        count = self.source.readinto(buffer)
        self.digest.update(memoryview(buffer)[:count])
        return count


def member_lines(z, name, digest=None):
    # TextIOWrapper handles BOM and CRLF even across read boundaries. Preserve
    # the other splitlines separators without materializing a whole member.
    chunks = []
    size = 0
    with (z.open(checked_member(z, name)) as raw,
          TextIOWrapper(raw if digest is None else BufferedReader(DigestReader(raw, digest)),
                        encoding='utf-8-sig') as lines):
        while block := lines.read(64*1024):
            for part in block.splitlines(keepends=True):
                complete = part[-1] in '\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029'
                text = part[:-1] if complete else part
                # A complete short row fits even at four UTF-8 bytes per
                # character. Only count exact bytes for fragmented/long rows.
                if complete and not chunks and len(text) <= MAX_LOG_ROW_BYTES // 4:
                    yield text
                    continue
                size += len(text) if text.isascii() else len(text.encode('utf-8'))
                if size > MAX_LOG_ROW_BYTES:
                    raise ValueError('oversize log row')
                chunks.append(text)
                if complete:
                    text = ''.join(chunks)
                    chunks.clear()
                    size = 0
                    yield text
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
                if event == 'hwinfo-recovery-retry-scheduled':
                    for key in ('attempts', 'producerPowerGeneration', 'observedPowerGeneration'):
                        if key in row:
                            decision[key] = row[key]
                if event == 'hwinfo-recovery-result-discarded' and type(row.get('powerReady')) is bool:
                    decision['powerReady'] = row['powerReady']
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
            code, detail = record['code'], row.get('detail')
            record['reason'] = {
                (4, 'HWiNFO64.exe is running; configuration/launch refused'): 'already-running-refusal',
                (2, 'HWiNFO64.exe was not found'): 'executable-not-found',
                (15, 'Recovery scope invalidated'): 'scope-invalidated',
                (15, 'Recovery observation interrupted after producer launch; observation did not stop the producer'):
                    'observation-interrupted-after-launch',
                (7, 'Fresh HWiNFO shared memory was not confirmed within 30 seconds'): 'shared-memory-timeout',
            }.get((code, detail), 'unknown') if type(code) is int and isinstance(detail, str) else 'unknown'
            timeout = row.get('producerTimeout')
            if isinstance(timeout, dict) and timeout:
                record['timeout'] = {k: timeout.get(k) for k in
                                     ('attempts', 'missingMappingAttempts', 'qualified', 'pollAdvances')}
            failures[json.dumps(record, sort_keys=True)] = record
    return list(failures.values()), decisions


def recovery_intervals(events, failures=(), *, writer=None, seen=None, additions=None):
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
    def mark(kind, *records):
        # Fingerprint complete retained evidence, not wall-time sample counts.
        # Commit only after the rest of the export has passed validation.
        if additions is None:
            return
        digest = hashlib.sha256(json.dumps(records, sort_keys=True, separators=(',', ':')).encode()).digest()
        key = (*writer, 'recovery-pair', kind, digest)
        intervals[-1][kind] = key not in seen and key not in additions
        additions[key] = True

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
        mark('firstSeenInterval', start, end)
        if (len(actions) == 1 and type(end.get('code')) is int
                and type(actions[0].get('code')) is int and actions[0]['code'] == end['code']):
            action = actions[0]
            if action['event'] == 'hwinfo-recovery-retry-scheduled':
                # A wrapper can observe a different generation from the retry
                # producer. Keep the decision but do not infer a stable chain.
                if any(key in action and (type(action[key]) is not int or action[key] != power)
                       for key in ('producerPowerGeneration', 'observedPowerGeneration')):
                    intervals[-1]['retryScopeUnverified'] = True
                    continue
            completed = action.get('completedDemandGeneration')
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
                mark('firstSeenAction', start, end, action)
                if action['event'] == 'hwinfo-recovery-retry-scheduled':
                    # This budget resets on health; it is not the process attempt ID.
                    count = action.get('attempts')
                    if type(count) is int and 0 < count < 2**32:
                        intervals[-1]['retryBudgetAttempts'] = count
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
                                mark('firstSeenRetryLink', start, end, action, queued, finished)
                                intervals[-1].update(nextQueuedAttempt=attempt+1,
                                    nextQueuedAt=queued['time'], nextCompletedAt=finished['time'],
                                    scheduleToNextQueueWallMs=round(gap.total_seconds()*1000))
                if action['event'] == 'hwinfo-recovery-result-discarded':
                    if type(action.get('powerReady')) is bool:
                        intervals[-1]['powerReadyAtDiscard'] = action['powerReady']
                    for label, old, new in [('powerChanged', 'completedGeneration', 'currentGeneration'),
                                            ('demandChanged', 'completedDemandGeneration', 'demandGeneration')]:
                        if all(type(action.get(k)) is int and action[k] > 0 for k in (old, new)):
                            intervals[-1][label] = action[old] != action[new]
    return intervals


def recovery_failures(z, writer):
    return recovery_history(z, writer)[0]


def monitor_transitions(samples, *, order=None):
    # Missing sequence numbers are not observations of continued failure.
    transitions = []
    pending = None
    for key in sorted(samples) if order is None else order:
        state = samples[key]
        group, seq = key[:-1], key[-1]
        pair, active, healthy, down, readable, at = state[:6]
        if active is not True or type(at) is not int or at < 0:
            pending = None
            continue
        if pending and (group != pending or at < last_at):
            pending = None
        if healthy is False and readable is False and down is True:
            if not pending:
                pending = group
                first_seq, first_at = seq, at
                count = no_game = 0
            last_at = at
            count += 1
            no_game += pair == ('no-game', 'no-game')
            continue
        if pending and healthy is True and readable is True and down is False:
            transitions.append(dict(session=group[0], relayEpoch=group[1], generation=group[2],
                                    firstUnreadableSeq=first_seq, firstHealthySeq=seq,
                                    observedSpanMs=at - first_at, unreadableSamples=count,
                                    unreadableNoGameSamples=no_game, missingSequences=seq-first_seq-count,
                                    lastUnreadableToHealthyMs=at-last_at))
        pending = None
    return transitions


def readable_recovery(samples, *, order=None):
    results = []
    previous = None
    for key in sorted(samples) if order is None else order:
        state = samples[key]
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


def generation_index(samples):
    # A slot shared by two generations cannot prove continuity.
    slots = {}
    for key in samples:
        slot = key[:2] + key[3:]
        slots[slot] = key if slot not in slots else None
    changes = []
    for slot, key in slots.items():
        session, relay, seq = slot
        prev = slots.get((session, relay, seq-1))
        if key and prev and key[2] > prev[2]:
            changes.append((slot, prev, key))
    changes.sort()
    return slots, changes


def generation_fps_gaps(samples, *, index=None):
    """Describe contiguous, healthy samples after a generation change."""
    slots, changes = generation_index(samples) if index is None else index
    gaps = []
    for (session, relay, seq), prev, key in changes:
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


def generation_health_edges(samples, *, index=None):
    # Sequence continuity can span monitor generations. This describes two
    # observations only, without attributing recovery to a specific action.
    _, changes = generation_index(samples) if index is None else index
    edges = []
    for (session, relay, seq), old, key in changes:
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
    except (KeyError, TypeError, ValueError, RecursionError):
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
    if (any(type(t) is not int or not 0 < t < 2**64 for t in (at, observed, until))
            or not valid_process_identity(pid, birth)
            or type(value) not in (float, int) or (type(value) is float and not math.isfinite(value))
            or not (0 if low else 1) <= value <= 1_000_000 or until <= observed):
        return 'invalid'
    if at < observed:
        return 'future'
    if at >= until:
        return 'expired'
    return source


def foreign_fps(samples, low=False, *, order=None):
    earlier = {}
    counts = Counter()
    for key in sorted(samples) if order is None else order:
        state = samples[key]
        pair, at, packet = state[0], state[5], state[7 if low else 6]
        foreign = pair == ('foreign-target', 'foreign-target')
        if not packet:
            if foreign:
                counts['absent' if packet is None else 'unknown'] += 1
            continue
        publication = fps_publication(packet, at, low)
        if publication != 'expired' and not publication.startswith('hwinfo-'):
            if foreign:
                counts['unknown'] += 1
            continue
        identity = key[:-1] + packet
        if foreign:
            if publication == 'expired':
                counts['expired'] += 1
            elif identity in earlier and earlier[identity] < at:
                counts['matchesEarlierUsable'] += 1
            else:
                counts['unmatched'] += 1
        elif publication != 'expired' and pair[fps_lane(publication, low)] == 'usable-row':
            earlier.setdefault(identity, at)
    return counts


def poll_publication_transitions(samples, *, order=None):
    """Consecutive active snapshots only. A poll advance does not prove the time of game binding."""
    transitions = []
    pending = None
    for key in sorted(samples) if order is None else order:
        state = samples[key]
        pair, active, healthy, down, readable, at, packet, _, poll = state[:9]
        if (active is not True or healthy is not True or down is not False or readable is not True
                or type(at) is not int or type(poll) is not int or not 0 < poll * 1000 <= at < 2**64
                or type(key[-1]) is not int):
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


def rename_phase_context(receipt, op, events):
    # Only strictly interior ticks qualify. An append-entry tick is not the
    # instant of rename, and the phase does not identify a blocking handle.
    if not isinstance(receipt,dict) or type(receipt.get('schema')) is not int or receipt['schema']!=1:
        return None
    prior, terminal = receipt.get('exportOperation'), receipt.get('terminal')
    if not isinstance(prior,dict) or not isinstance(terminal,dict):
        return None
    scope='admitted-ordinary-log-export;diagnostic-correlation-only'
    if not valid_process_identity(op.get('writerPid'),op.get('writerProcessCreation100ns')):
        return None
    if (op.get('scope')!=scope or prior.get('scope')!=scope or type(prior.get('schema')) is not int
            or prior['schema']!=1 or not matches_writer(prior,(op.get('writerPid'),op.get('writerProcessCreation100ns')))):
        return None
    try:
        start, ordinal = export_number(prior.get('startedTickMs')),export_number(prior.get('ordinal'))
        now, current = export_number(op.get('startedTickMs')),export_number(op.get('ordinal'))
    except ValueError:
        return None
    if (not 0<ordinal<current or start>=now or prior.get('id')!=f"{prior['writerPid']}-{start}-{ordinal}"
            or terminal.get('bodyReturned') is not True or terminal.get('terminalStage')!='archive-return'
            or type(terminal.get('phaseTimingBuildFailures')) is not int or terminal['phaseTimingBuildFailures']!=0):
        return None
    order=('flush','steamDiscovery','cachedStateAndFileDiscovery','windowsReportAndRemainingState',
           'manifestWrite','availabilityAndDestination','snapshotIndexAndArchive')
    phases,elapsed=terminal.get('phaseElapsedMs'),terminal.get('exportElapsedMs')
    if (type(elapsed) is not int or not 0<=elapsed<=now-start or not isinstance(phases,dict)
            or set(phases)!=set(order) or any(type(v) is not int or v<0 for v in phases.values())
            or sum(phases.values())>elapsed):
        return None
    result={}
    for key in ('first','last'):
        row=events.get(key,{})
        tick=row.get('tick')
        if row.get('stage')!='active-rename' or tick is None:
            continue
        begin=start
        for name in order:
            end=begin+phases[name]
            if begin<tick<end:
                result[key]=dict(phase=name,msIntoPhase=tick-begin,msBeforePhaseEnd=end-tick)
                break
            begin=end
    if result:
        return dict(ordinal=ordinal,startTick=start,attemptEntry=result,blockingHandleProven=False,renameTimeProven=False)


def monitor_join_window(doc,op):
    # A reporting task may overlap other collection. Only the measured join
    # interval has an exact location relative to the end of remaining state.
    schedule, timing = doc.get('windowsSleepScheduling'),doc.get('exportPhaseTiming')
    if (not isinstance(schedule,dict) or not isinstance(timing,dict)
            or schedule.get('mode')!='overlapped-task' or type(schedule.get('schema')) is not int
            or schedule['schema']!=1 or schedule.get('scope')!='export-wall-intervals;may-overlap'
            or timing.get('scope')!='completed-pre-snapshot-phases;current-export-archive-and-terminal-not-yet-observed'
            or type(timing.get('evidenceBuildFailures')) is not int or timing['evidenceBuildFailures']!=0):
        return None
    phases=timing.get('elapsedMs')
    names=('flush','steamDiscovery','cachedStateAndFileDiscovery','windowsReportAndRemainingState','manifestWrite')
    keys=('reportAdapterMs','remainingStateMs','overlapMs','joinMs')
    if (not isinstance(phases,dict) or set(phases)!=set(names)
            or any(type(v) is not int or not 0<=v<2**64 for v in
                   [*phases.values(),*(schedule.get(k) for k in keys)])):
        return None
    try:
        start=export_number(op.get('startedTickMs'))
        completed=export_number(timing.get('completedTickMs'))
    except ValueError:
        return None
    report,remaining,overlap,join=(schedule[k] for k in keys)
    if (completed-start!=sum(phases.values()) or overlap>min(report,remaining) or not join
            or remaining+join>phases['windowsReportAndRemainingState']):
        return None
    begin=start+sum(phases[k] for k in names[:3])+remaining
    return dict(beginTick=begin,endTick=begin+join,phaseBeginTick=begin-remaining,phaseMs=phases['windowsReportAndRemainingState'])


def monitor_file_evidence(doc, op):
    monitor = doc.get('monitorDetail') if isinstance(doc,dict) else None
    if not isinstance(monitor,dict) or 'fileFailureEvidence' not in monitor:
        return None
    if op is None or not same_typed_evidence(doc.get('exportOperation'),op):
        return dict(status='unbound')
    value = monitor['fileFailureEvidence']
    invalid = dict(status='invalid-fields')
    def uint(v):
        return type(v) is int and 0 <= v < 2**64
    if (not isinstance(value,dict) or type(value.get('schemaVersion')) is not int
            or value['schemaVersion'] != 1 or value.get('clock') != 'native-monotonic-ms'
            or value.get('sourcePathsIncluded') is not False or type(value.get('observed')) is not bool
            or not uint(monitor.get('fileFailures'))):
        return invalid
    # Native reads counters separately from the first/last witnesses. Do not
    # infer an intervening cause, blocking process, or durable file delivery.
    result = dict(status='reported',fileFailures=monitor['fileFailures'],observed=value['observed'],
                  atomicSnapshot=False,durableDeliveryProven=False)
    # Queue drops count rejected rows; fileFailures counts file operations.
    # One retry delay can affect multiple rows, and close can fail without a row.
    for k in ('written','rotations','accepted','pendingRows','droppedIo','droppedGate'):
        if k in monitor:
            if not uint(monitor[k]):
                return invalid
            result[k] = monitor[k]
    for k in ('first','last'):
        event = value.get(k)
        if not value['observed']:
            if k not in value or event is not None:
                return invalid
            continue
        if not isinstance(event,dict) or not isinstance(event.get('stage'),str):
            return invalid
        tick,code,stage = event.get('tick'),event.get('errorCode'),event['stage']
        if ('tick' not in event or 'errorCode' not in event or not stage or
                event.get('tickKnown') is not (tick is not None) or
                event.get('errorCodeObserved') is not (code is not None) or
                (tick is not None and not uint(tick)) or
                (code is not None and (type(code) is not int or not code or not -2**31 <= code < 2**31))):
            return invalid
        known = ('active-rename','existing-file-over-budget','file-size','file-status','path-empty',
                 'stream-close-flush','stream-close','stream-flush','stream-write-or-open','tail-read','tail-separator-write')
        result[k] = dict(stage=stage if stage in known else 'other',tick=tick,errorCode=code,
                         renameSharingViolation=stage=='active-rename' and code==32)
    join = monitor_join_window(doc,op)
    if join:
        result['reportJoinWindow'] = join
    phase = rename_phase_context(doc.get('priorOrdinaryExportTerminal'),op,result)
    if phase:
        result['priorExportPhase'] = phase
    return result


def monitor_file_progress(history, op, writer, previous):
    evidence = history.get('fileFailureEvidence')
    if not evidence or evidence['status'] != 'reported':
        return
    ordinal = export_number(op.get('ordinal',op['id'].rpartition('-')[2]))
    start = export_number(op['startedTickMs'])
    counters = {k:evidence[k] for k in ('fileFailures','written','rotations','accepted','droppedIo','droppedGate')
                if k in evidence}
    window = dict(comparison='initial',ordinal=ordinal,delta=None,exportOverlapProven=False)
    history['fileProgress'] = window
    # Native passes GetTickCount64 at append entry, not at operation return.
    # Export start is neither the copy start nor the instant the handle closed.
    ticks = {k:evidence[k]['tick'] for k in ('first','last')
             if evidence.get(k,{}).get('stage')=='active-rename' and evidence[k]['tick'] is not None}
    if ticks:
        window['renameAttemptMsFromExportStart'] = {k:t-start for k,t in ticks.items()}
    if writer in previous:
        prior, at, old, join = previous[writer]
        common = counters.keys() & old.keys()
        if ordinal <= prior:
            window['comparison'] = 'repeat-or-older'
            return
        if start <= at or any(counters[k]<old[k] for k in common):
            window['comparison'] = 'clock-or-counter-regression'
            return
        window.update(comparison='later',previousOrdinal=prior,exportStartGapMs=start-at,
                      delta={k:counters[k]-old[k] for k in sorted(common)})
        if ticks:
            window['renameAttemptMsFromPreviousStart'] = {k:t-at for k,t in ticks.items()}
            phase=evidence.get('priorExportPhase')
            if join and phase and (phase['ordinal'],phase['startTick'])==(prior,at):
                for k,t in ticks.items():
                    attempt=phase['attemptEntry'].get(k)
                    if (attempt and attempt['phase']=='windowsReportAndRemainingState'
                            and attempt['msIntoPhase']+attempt['msBeforePhaseEnd']==join['phaseMs']
                            and t-attempt['msIntoPhase']==join['phaseBeginTick']
                            and join['beginTick']<t<join['endTick']):
                        window.setdefault('priorReportJoin',{})[k]=dict(
                            msIntoJoin=t-join['beginTick'],msBeforeReturn=join['endTick']-t)
    previous[writer] = ordinal,start,counters,evidence.get('reportJoinWindow')


def monitor_buffer_evidence(doc, op):
    monitor = doc.get('monitorDetail') if isinstance(doc,dict) else None
    if not isinstance(monitor,dict) or 'bufferEvidenceV1' not in monitor:
        return None
    if op is None or not same_typed_evidence(doc.get('exportOperation'),op):
        return dict(status='unbound')
    value = monitor['bufferEvidenceV1']
    keys = ('hintAccepted','hintDeclined','boundaryFlushOk','boundaryFlushFailed')
    limit = 2**53-1
    if (not isinstance(value,dict) or type(value.get('requestedBytes')) is not int
            or value['requestedBytes'] != 65536 or type(value.get('counterLimit')) is not int
            or value['counterLimit'] != limit or any(type(value.get(k)) is not int
                or not 0 <= value[k] <= limit for k in keys)):
        return dict(status='invalid-fields')
    if not value['hintAccepted'] and (value['boundaryFlushOk'] or value['boundaryFlushFailed']):
        return dict(status='capacity-flush-without-accepted-hint')
    # Process totals, not per-row proof. The counters span rotations,
    # and old file contents may belong to another writer.
    return dict(status='reported',requestedBytes=value['requestedBytes'],
                counters={k:value[k] for k in keys},saturated=any(value[k]==limit for k in keys),
                effectiveCapacityKnown=False,durableDeliveryProven=False)


def monitor_tail_evidence(z, op, examples, doc=None):
    if doc is None:
        name = 'log-export-availability.json'
        if name not in z.namelist():
            return None
        doc = field_json(member(z,name))
    monitor = doc.get('monitorDetail') if isinstance(doc,dict) else None
    if not isinstance(monitor,dict) or 'tailSeparatorEvidence' not in monitor:
        return None
    if not same_typed_evidence(doc.get('exportOperation'),op):
        return dict(status='unbound')
    receipt = monitor['tailSeparatorEvidence']
    def uint(n):
        return type(n) is int and 0 <= n < 2**64
    invalid = dict(status='invalid-fields')
    if (not isinstance(receipt,dict) or type(receipt.get('schemaVersion')) is not int
            or receipt['schemaVersion'] != 1 or not uint(receipt.get('accepted')) or 'last' not in receipt):
        return invalid
    count,last = receipt['accepted'],receipt['last']
    if not count:
        return dict(status='none',accepted=0) if last is None else invalid
    if not isinstance(last,dict) or not uint(last.get('tick')) or not uint(last.get('offsetBytes')) or not last['offsetBytes']:
        return invalid
    offset = last['offsetBytes']
    n = min(offset,256)
    witness = last.get('precedingBytes')
    if 'precedingBytes' in last and (not isinstance(witness,dict) or type(witness.get('length')) is not int
            or witness['length'] != n or not isinstance(witness.get('sha256'),str)
            or len(witness['sha256']) != 64 or set(witness['sha256'])-set('0123456789abcdef')):
        return invalid
    # Offset is a raw byte count including BOM/CR, not a decoded line index.
    # Use only the last separator; rotation may have displaced either file.
    candidates = {}
    for log in ('monitor-detail.log','monitor-detail.log.1'):
        if log not in z.namelist() or checked_member(z,log).file_size <= offset:
            continue
        start = max(0,offset-MAX_LOG_ROW_BYTES-4)
        with z.open(log) as stream:
            stream.seek(start)
            window = stream.read(offset-start+1)
        if not window.endswith(b'\n') or window[-2:-1]==b'\n':
            continue
        suffix = hashlib.sha256(window[-n-1:-1]).hexdigest()
        data = window[:-1]
        cut = data.rfind(b'\n')
        line = data[cut+1:].removesuffix(b'\r')
        if not start and cut < 0:
            line = line.removeprefix(b'\xef\xbb\xbf')
        digest = hashlib.sha256(line).hexdigest()
        # Classify the exact preceding physical row even when it falls beyond
        # the eight retained examples. A separator can follow a complete row.
        state = 'outside-row-window'
        if (not start or cut>=0) and len(line)<=MAX_LOG_ROW_BYTES:
            try:
                value = field_json(line.decode('utf-8'))
            except UnicodeDecodeError:
                state = 'invalid-utf8'
            except DuplicateField:
                state = 'duplicate-field'
            except json.JSONDecodeError as exc:
                state = 'unterminated-string' if exc.msg.startswith('Unterminated string') else 'invalid-json'
            except (ValueError,RecursionError):
                state = 'unverified-json'
            else:
                state = 'valid-object' if isinstance(value,dict) else 'valid-non-object'
        candidates[log] = dict(precedingRowState=state,
            precedingBytesMatch=None if witness is None else suffix==witness['sha256'],
            sameTextAsMalformedExample=(not start or cut>=0) and any(
                x['member']==log and x['utf8LineSha256']==digest for x in examples))
    matches = sum(row['precedingBytesMatch'] is True for row in candidates.values())
    evidence = ('no-lf-candidate' if not candidates else 'offset-only' if witness is None else
                'suffix-mismatch' if not matches else 'multiple-suffix-matches' if matches>1 else 'single-suffix-match')
    return dict(status='reported',accepted=count,lastTick=last['tick'],offsetBytes=offset,matchState=evidence,
                lfCandidates=candidates,fileIdentityProven=False,causationProven=False)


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


def recovery_sample_index(timed, samples):
    # Index the first disqualifying observation for every possible start.
    n = len(timed)
    unreadable = [0] * (n+1)
    healthy = [n] * (n+1)
    stops = [(n, None)] * (n+1)
    next_tick = None
    for i in range(n-1, -1, -1):
        wall, key = timed[i]
        state = samples[key]
        unreadable[i] = unreadable[i+1] + (state[4] is False)
        healthy[i] = i if state[2:5] == (True, False, True) else healthy[i+1]
        stop = stops[i+1]
        if i+1 < n:
            when, following = timed[i+1]
            # At the same index, ties outrank stream, sequence, then clock.
            if when == wall:
                stop = (i, 'ambiguous-wall-time')
            elif stop[0] > i+1:
                if following[:3] != key[:3]:
                    stop = (i+1, 'stream-change')
                elif following[3] <= key[3]:
                    stop = (i+1, 'sequence-regression')
        tick = state[5]
        if tick is not None:
            # Missing clocks cannot erase a previously observed tick. Only
            # compare two known ticks when both belong to the queried suffix.
            if next_tick is not None and next_tick[0] < stop[0] and next_tick[1] < tick:
                stop = (next_tick[0], 'observation-clock-regression')
            next_tick = (i, tick)
        stops[i] = stop
    return unreadable, healthy, stops


def healthy_publication_window(timed, samples, index, covered=None):
    # A bounded observation window, not an outage duration or a display receipt.
    first_wall, first = timed[index]
    counts = Counter()
    result = dict(session=first[0], relayEpoch=first[1], generation=first[2],
                  firstSeq=first[3], limit=64, states=counts, displayProven=False)
    overlap = 0
    previous_tick = None
    for pos in range(index, len(timed)):
        wall, key = timed[pos]
        state = samples[key]
        tick = state[5]
        if pos-index == result['limit']:
            stop = 'limit'
        elif pos+1 < len(timed) and timed[pos+1][0] == wall:
            stop = 'ambiguous-wall-time'
        elif key[:3] != first[:3]:
            stop = 'stream-change'
        elif key[3] != first[3]+pos-index:
            stop = 'sequence-discontinuity'
        elif tick is not None and previous_tick is not None and tick < previous_tick:
            stop = 'observation-clock-regression'
        elif state[2:5] != (True, False, True):
            stop = 'health-not-confirmed'
        else:
            if tick is not None:
                previous_tick = tick
            if covered is not None:
                overlap += int(key in covered)
                covered.add(key)
            result.update(lastSeq=key[3], observedWallMs=round((wall-first_wall).total_seconds()*1000))
            pair, active = state[:2]
            publication = fps_publication(state[6], tick)
            if active is not True:
                counts['inactive' if active is False else 'unknown-demand'] += 1
            elif pair == ('no-game', 'no-game'):
                counts['no-game'] += 1
            elif pair == ('foreign-target', 'foreign-target'):
                counts['foreign-target'] += 1
            elif 'usable-row' not in pair:
                counts['no-usable-row'] += 1
            else:
                lane = fps_lane(publication)
                if lane is not None and pair[lane] == 'usable-row':
                    counts['published'] += 1
                    result.update(source=publication, publishedSeq=key[3])
                    stop = 'matching-publication'
                    break
                counts['usable-row-without-matching-publication'] += 1
            continue
        break
    else:
        stop = 'retained-end'
    result['stop'] = stop
    result['samples'] = sum(counts.values())
    result['overlapWithPriorWindowsInExport'] = overlap
    return result


def fps_history(z, writer, snap, prior, intervals=(), resume=(), operation=None, *, pending=None):
    fields = ('session', 'relayEpoch', 'generation', 'seq')
    target = tuple(snap.get(k) for k in fields)
    samples = {}
    observed = {}
    malformed = 0
    invalid_json_at_end = 0
    examples = []
    counts_by_member = {}
    damaged_members = {}
    issue_context = []
    invalid_neighbours = Counter()
    issue_scopes = Counter()
    def neighbour(context):
        if context is None:
            return None
        pid, birth, text = context
        return dict(pid=pid, birth=birth, utf8LineSha256=hashlib.sha256(text.encode('utf-8')).hexdigest())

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
                utf8LineSha256=hashlib.sha256(raw).hexdigest(), before=neighbour(prior_writer), after=None))
    for name in ('monitor-detail.log.1', 'monitor-detail.log'):
        if name not in z.namelist():
            continue
        last_invalid = False
        counted = counts_by_member[name] = dict(validJsonRows=0,invalidJsonRows=0)
        current_writer = None
        pending_left = None
        digest, prior_count = hashlib.sha256(), malformed
        for number, line in enumerate(member_lines(z, name, digest), 1):
            left, pending_left = pending_left, None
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
            except (ValueError, RecursionError) as error:
                counted['invalidJsonRows'] += 1
                last_invalid = True
                # Count every invalid JSON line, not just the eight examples.
                # Only adjacent complete snapshot identities in this member
                # qualify. They do not establish ownership of the broken row.
                invalid_neighbours['incomplete'] += 1
                pending_left = prior_writer[:2] if prior_writer else None
                record_issue('invalid-json-writer-unknown')
                # Decoder position refers to the decoded line, not a ZIP offset.
                # Never emit raw fragments or infer a writer from a broken prefix.
                if malformed <= 8 and isinstance(error, json.JSONDecodeError):
                    issue_context[-1].update(jsonErrorChar=error.pos,
                        unterminatedString=error.msg.startswith('Unterminated string'))
                continue
            counted['validJsonRows'] += 1
            if not isinstance(row, dict):
                record_issue('non-object-writer-unknown')
                continue
            if row.get('event') != 'monitor-data-snapshot':
                continue
            pid, birth = row.get('writerPid'), row.get('writerProcessCreation100ns')
            if valid_process_identity(pid,birth):
                if left is not None:
                    kind = ('differentPid' if left[0] != pid else
                            'samePidDifferentBirth' if left[1] != birth else 'sameWriter')
                    invalid_neighbours['incomplete'] -= 1
                    invalid_neighbours[kind] += 1
                current_writer = (pid, birth, line)
                if issue_context and issue_context[-1]['member']==name and issue_context[-1]['line']==number-1:
                    issue_context[-1]['after'] = neighbour(current_writer)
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
            # Legacy snapshots can omit clocks; zero poll means not sampled.
            # Native monitorProducerTimeRepresentable uses signed ms.
            at, poll = row.get('observedAtMs'), producer.get('pollTimeSeconds')
            if ((at is not None and (type(at) is not int or not 0 <= at < 2**64))
                    or (poll is not None and (type(poll) is not int or not 0 <= poll <= (2**63-1)//1000))):
                record_issue('invalid-monitor-clock')
                continue
            packet = data.get('fps')
            if packet is not None:
                if isinstance(packet, str):
                    try:
                        packet = field_json(packet)
                    except DuplicateField:
                        record_issue('duplicate-fps-field')
                        continue
                    except (ValueError, RecursionError):
                        record_issue('invalid-fps-json')
                        continue
                if not isinstance(packet, dict):
                    record_issue('invalid-fps-object')
                    continue
            state = (pair, data.get('fpsActive'), producer.get('healthy'), data.get('hwDown'),
                     producer.get('readable'), at, fps_packet(packet),
                     fps_packet(packet, 'fps1'), poll,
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
        if malformed > prior_count:
            damaged_members[name] = dict(sha256=digest.hexdigest(), malformedLines=malformed-prior_count)
    # A key reported at several wall times cannot be assigned to one instant.
    timed = sorted(((next(iter(values)), key) for key, values in observed.items() if len(values) == 1),
                   key=lambda item: item[0])
    resume_monitor_samples(resume, timed, samples)
    times = [wall for wall, _ in timed]
    from bisect import bisect_left, bisect_right
    indexed = None
    covered_healthy = set()
    for interval in intervals:
        start = datetime.fromisoformat(interval['queuedAt'])
        end = datetime.fromisoformat(interval['completedAt'])
        # A retained wall-time range is not continuous coverage or proof of
        # process uptime. Never infer health from samples outside the interval.
        if start.tzinfo is not None or end.tzinfo is not None:
            interval['monitorWallPosition'] = 'incompatible-clock'
            continue
        if end < start:
            interval['monitorWallPosition'] = 'inverted-interval'
            continue
        lo, hi = bisect_left(times, start), bisect_right(times, end)
        interval['monitorSamplesByWallTime'] = hi - lo
        if not times:
            interval['monitorWallPosition'] = 'no-usable-timestamps'
        elif end < times[0]:
            interval['monitorWallPosition'] = 'before-retained-range'
            interval['untilFirstRetainedWallMs'] = round((times[0]-end).total_seconds()*1000)
        elif start > times[-1]:
            interval['monitorWallPosition'] = 'after-retained-range'
            interval['sinceLastRetainedWallMs'] = round((start-times[-1]).total_seconds()*1000)
        else:
            interval['monitorWallPosition'] = ('between-samples' if lo == hi else
                'extends-both-ends' if start < times[0] and end > times[-1] else
                'extends-before' if start < times[0] else
                'extends-after' if end > times[-1] else 'within-retained-range')
            if lo == hi:
                continue
            if indexed is None:
                indexed = recovery_sample_index(timed, samples)
            unreadable, healthy_at, stops = indexed
            interval['unreadableSamples'] = unreadable[lo] - unreadable[hi]
            # Independent wall-time evidence within the attempt. In contrast
            # to the post-terminal search this makes no continuity claim.
            inside = healthy_at[lo]
            if inside < hi:
                wall, key = timed[inside]
                observation = dict(at=wall.isoformat(),
                    beforeTerminalWallMs=round((end-wall).total_seconds()*1000),
                    attributionProven=False, displayProven=False)
                interval['firstHealthyWithinInterval'] = observation
                if ((inside > lo and times[inside-1] == wall)
                        or (inside+1 < hi and times[inside+1] == wall)):
                    observation['identity'] = 'ambiguous-wall-time'
                else:
                    state = samples[key]
                    observation.update(identity='unique-wall-time', session=key[0], relayEpoch=key[1],
                        generation=key[2], seq=key[3], sameStreamAsFirstSample=key[:3]==timed[lo][1][:3],
                        fpsActive=state[1], noGame=state[0]==('no-game','no-game'),
                        publication=fps_publication(state[6], state[5]))

            index = healthy_at[hi]
            stop, reason = stops[lo]
            if reason and stop <= index:
                interval['healthySearchStopped'] = reason
            elif index < len(timed):
                wall, key = timed[index]
                # A later observation is not a receipt for this attempt.
                interval['nextHealthyAttributionProven'] = False
                if 'nextQueuedAt' in interval:
                    queued = datetime.fromisoformat(interval['nextQueuedAt'])
                    finished = datetime.fromisoformat(interval['nextCompletedAt'])
                    interval['nextHealthyVsRetryWall'] = ('before' if wall < queued else
                        'after' if wall > finished else 'boundary' if wall in (queued,finished) else 'during')
                interval['nextHealthyWallMs'] = round((wall-end).total_seconds()*1000)
                interval['nextHealthySeq'] = key[3]
                interval['healthyPublicationWindow'] = healthy_publication_window(timed, samples, index, covered_healthy)
                state = samples[key]
                interval['nextHealthyPublication'] = fps_publication(state[6], state[5])
                interval['nextHealthyNoGame'] = state[0] == ('no-game', 'no-game')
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
    order = sorted(samples)
    polls = poll_publication_transitions(samples, order=order)
    foreign = foreign_fps(samples, order=order)
    foreign_low = foreign_fps(samples, low=True, order=order)
    transitions = monitor_transitions(samples, order=order)
    recovery = readable_recovery(samples, order=order)
    del order
    generations = generation_index(samples)
    edges = generation_health_edges(samples, index=generations)
    gaps = generation_fps_gaps(samples, index=generations)
    del generations
    summary = dict(samples=len(samples), newStates=fresh, newHealthCounts=counts,
                   newActiveFps=published, newActiveLow=lows, newActivePair=joint,
                   exportPollPublicationTransitions=polls,
                   exportWallTime=dict(first=times[0].isoformat() if times else None,
                                       last=times[-1].isoformat() if times else None,
                                       usable=len(times), unknown=len(samples)-len(times)),
                   newForeignRowsAtLeastOneFps=foreign_rows, newActiveBothForeignFps=active_foreign,
                   exportBothRowsForeign=foreign,
                   exportBothRowsForeignLow=foreign_low,
                   exportActiveReadTransitions=transitions,
                   exportReadableRecovery=recovery,
                   exportGenerationHealthEdges=edges,
                   exportGenerationFpsGaps=gaps,
                   exact=exact[0] if exact else None, malformedLines=malformed, malformedExamples=examples,
                   invalidJsonNeighbourCounts=+invalid_neighbours,
                   invalidJsonAtMemberEnd=invalid_json_at_end, malformedWriterScope=issue_scopes,
                   malformedContext=issue_context, malformedMembers=damaged_members,
                   exactProducerHealthy=exact[2] if exact else None,
                   exactPublication=fps_publication(exact[6], exact[5]) if exact else None,
                   noGame=sum(s[0] == ('no-game', 'no-game') for s in samples.values()))
    if operation is not None:
        summary['exportStageComparison'] = monitor_copy_evidence(z,operation,counts_by_member)
        name = 'log-export-availability.json'
        doc = field_json(member(z,name)) if name in z.namelist() else {}
        file_evidence = monitor_file_evidence(doc,operation)
        if file_evidence is not None:
            summary['fileFailureEvidence'] = file_evidence
        buffer = monitor_buffer_evidence(doc,operation)
        if buffer is not None:
            summary['bufferEvidenceV1'] = buffer
        tail = monitor_tail_evidence(z,operation,issue_context,doc)
        if tail is not None:
            summary['tailSeparatorEvidence'] = tail
    destination = prior if pending is None else pending
    destination.update((writer + key, state) for key, state in samples.items() if writer + key not in prior)
    return summary


INPUT_LIMITS = (('slot', -2**31, 2**31-1), ('buttons', 0, 65535), ('lt', 0, 255), ('rt', 0, 255),
                ('lx', -32768, 32767), ('ly', -32768, 32767), ('rx', -32768, 32767), ('ry', -32768, 32767))


def capture_io_evidence(doc, writer, op):
    # The stream flush and IO counter snapshot are separate observations.
    # In particular, flush returns true for a closed stream too.
    io = doc.get('inputCaptureLogFailureEvidence')
    flush = doc.get('inputCaptureStreamFlush')
    if io is None and flush is None:
        return None
    invalid = 'invalid input capture IO receipt'
    if not same_typed_evidence(doc.get('exportOperation'), op):
        raise ValueError(invalid)
    result = dict(durableDeliveryProven=False, writerLifetimeKnown=False)
    if flush is not None:
        if (not isinstance(flush, dict) or type(flush.get('schemaVersion')) is not int
                or flush['schemaVersion'] != 1 or type(flush.get('ok')) is not bool
                or flush.get('scope') != 'current-open-stream-only;not-sample-queue-drain-snapshot-or-durable-proof'):
            raise ValueError(invalid)
        result['exportFlushOk'] = flush['ok']
    if io is None:
        return result
    if not isinstance(io, dict):
        raise ValueError(invalid)
    if io.get('schema') != 'ymcc.input-capture-log-failures/1':
        return dict(result, status='unsupported-schema')
    limit = 2**53-1
    stages = ('stream-open-or-tail','stream-not-ready','stream-write','stream-flush',
              'export-flush','export-flush-exception')
    counts = io.get('countsByStage')
    def counter(value):
        return type(value) is int and 0 <= value <= limit
    total = io.get('failureObservations')
    if (type(io.get('writerPid')) is not int or io['writerPid'] != writer[0]
            or io.get('writerLifetimeKnown') is not False or io.get('completeHistoryProven') is not False
            or io.get('serializationExceptionsCounted') is not False
            or io.get('scope') != 'current-Native-input-capture-IO-failure-observations;not-lost-row-or-complete-delivery-proof'
            or not counter(io.get('counterLimit')) or io['counterLimit'] != limit
            or not counter(total) or io.get('counterSaturated') is not (total == limit)
            or not isinstance(counts, dict) or any(not counter(counts.get(k)) for k in stages)
            or min(limit,sum(counts[k] for k in stages)) != total
            or any(type(io.get(k)) is not bool for k in ('streamOpen','streamGood'))):
        raise ValueError(invalid)
    result.update(status='export-operation-only', failureObservations=total,
                  counterSaturated=io['counterSaturated'], countsByStage={k:counts[k] for k in stages},
                  streamOpenAtSnapshot=io['streamOpen'], streamGoodAtSnapshot=io['streamGood'])
    if 'rotationV1' in io:
        rotation = io['rotationV1']
        keys = ('replaced','closeFailures','replaceFailures')
        if (not isinstance(rotation,dict) or not all(counter(rotation.get(k)) for k in keys)
                or type(rotation.get('lastAttemptFailed')) is not bool
                or (rotation['lastAttemptFailed'] and not (rotation['closeFailures'] or rotation['replaceFailures']))):
            raise ValueError(invalid)
        result['rotation'] = dict(lastAttemptFailed=rotation['lastAttemptFailed'],
                                  **{key:rotation[key] for key in keys})
    # Snapshot only: priorBytes is not a write total or a queue loss count.
    if 'maintenanceV1' in io:
        m = io['maintenanceV1']
        if not isinstance(m, dict) or not all(counter(m.get(k)) for k in ('resets','resetFailures')):
            raise ValueError(invalid)
        resets, failures = m['resets'], m['resetFailures']
        last, failed = m.get('lastReset'), m.get('lastResetFailure')
        def timed(row):
            return isinstance(row, dict) and counter(row.get('tickMs'))
        if (failures > resets or (not timed(last) if resets else last is not None)
                or (not timed(failed) if failures else failed is not None)
                or (resets and (type(last.get('ok')) is not bool or
                    (not last['ok'] and (not failures or failed['tickMs'] != last['tickMs']))))):
            raise ValueError(invalid)
        result['resetSummary'] = dict(attempts=resets, failures=failures,
                                      lastOk=last['ok'] if resets else None)
        # Native closes the stream, processes active then previous, and only
        # then rechecks the power lease under the queue lock. Two empty files
        # do not imply that the queued samples were removed.
        clear = m.get('lastClear')
        if clear is not None:
            if (not timed(clear) or any(type(clear.get(k)) is not bool
                    for k in ('closeFailed','queueBoundaryApplied'))):
                raise ValueError(invalid)
            states = ('deleted','missing','skipped','error','not-attempted')
            active, previous = clear.get('active'), clear.get('previous')
            closed_failed, applied = clear['closeFailed'], clear['queueBoundaryApplied']
            files_clear = active in states[:2] and previous in states[:2]
            if (active not in states or previous not in states or
                    (closed_failed and (active, previous) != ('not-attempted','not-attempted')) or
                    (active == 'not-attempted' and previous != 'not-attempted') or
                    (applied and not files_clear)):
                raise ValueError(invalid)
            result['lastCaptureClear'] = dict(tickMs=clear['tickMs'], active=active, previous=previous,
                closeFailed=closed_failed, filesCleared=files_clear, queueBoundaryApplied=applied)
        restart = io.get('restartV1')
        if restart is not None:
            if (not timed(restart) or not resets or restart['tickMs'] != last['tickMs']
                    or not isinstance(restart.get('state'), str) or not 0 < len(restart['state']) <= 64
                    or 'priorBytes' not in restart):
                raise ValueError(invalid)
            # Native observes reset.ok() and restart under the same capture lock.
            success = ('empty','stop-reset','moved-to-previous')
            failure = ('open-failed','inspect-failed','truncate-failed','replace-failed',
                       'close-failed','moved-new-file-failed')
            state = restart['state']
            if state in success + failure and last['ok'] != (state in success):
                raise ValueError(invalid)
            prior = restart['priorBytes']
            if ((state == 'empty' and prior != 0)
                    or (state in ('stop-reset','moved-to-previous') and not prior)):
                raise ValueError(invalid)
            if prior is not None and (type(prior) is not int or not 0 <= prior < 2**64):
                raise ValueError(invalid)
            result['restart'] = dict(state=restart['state'], priorBytes=prior, tickMs=restart['tickMs'])
    return result


def capture_queue_snapshot(z, writer, op, *, backlog=None):
    name = 'log-export-availability.json'
    if name not in z.namelist():
        return None
    doc = field_json(member(z, name))
    error = 'invalid input queue receipt'
    if not isinstance(doc, dict):
        raise ValueError(error)
    if backlog is not None:
        backlog['ioSnapshot'] = capture_io_evidence(doc, writer, op)
    if 'inputCaptureQueueEvidence' not in doc:
        return None
    q = doc['inputCaptureQueueEvidence']
    if not isinstance(q, dict):
        raise ValueError(error)
    if q.get('schema') != 'ymcc.input-capture-queue-export/2':
        return dict(status='unsupported-schema')
    if not same_typed_evidence(doc.get('exportOperation'), op):
        raise ValueError(error)
    if q.get('writerLifetimeKnown') is False:
        return dict(status='unverified-writer')
    limit = 2**53-1
    totals = ('drainBatchesStarted','rowsTakenByDrains','evictionsTakenByDrains')
    current = ('snapshotTickMs','queuedRows','capacityRows','activeDrainBatches','evictionsSinceLastDrainOrReset')
    disclaimers = ('evictionCounterIsLifetimeHistory','queueDrainedByExport','completeDeliveryProven',
                   'atomicWithStreamFlushOrFileCopy','detachedRowsKnown','counterSaturationProtected')
    if (q.get('writerLifetimeKnown') is not True or not matches_writer(q, writer)
            or q.get('scope') != 'current-Native-queue-and-drain-batches;not-row-completion-or-file-delivery'
            or q.get('snapshotTickKnown') is not True or type(q.get('pendingSignal')) is not bool
            or any(q.get(k) is not False for k in disclaimers) or q.get('detachedRows') is not None
            or type(q.get('drainCounterLimit')) is not int or q['drainCounterLimit'] != limit
            or any(type(q.get(k)) is not int or not 0 <= q[k] <= limit for k in totals)
            or any(type(q.get(k)) is not int or not 0 <= q[k] < 2**64 for k in current)
            or q['capacityRows'] == 0 or q['queuedRows'] > q['capacityRows']
            or q['drainBatchesStarted'] > q['rowsTakenByDrains'] + q['evictionsTakenByDrains']
            or (q['drainBatchesStarted'] < limit and q['activeDrainBatches'] > q['drainBatchesStarted'])
            or q.get('drainCounterSaturated') is not any(q[k] == limit for k in totals)):
        raise ValueError(error)
    details = {}
    if 'neptuneExtraCopiesDroppedV1' in q:
        extra = q['neptuneExtraCopiesDroppedV1']
        if type(extra) is not int or not 0 <= extra <= min(limit,15*q['evictionsSinceLastDrainOrReset']):
            raise ValueError(error)
        details['neptuneExtraCopiesDroppedV1'] = extra
    for group, fields in (
            ('drainFailuresV1', ('append-threw','no-path','not-attempted','stream-flush',
                                 'stream-not-ready','stream-open-or-tail','stream-write')),
            ('queueClearV1', ('clears','queuedEvictionsRemoved','queuedRowsRemoved',
                              'takenDropNoticesSkipped','takenRowsSkipped'))):
        if group not in q:
            continue
        values = q[group]
        if not isinstance(values, dict) or any(type(values.get(key)) is not int
                or not 0 <= values[key] <= limit for key in fields):
            raise ValueError(error)
        details[group] = {key:values[key] for key in fields}
    clear = details.get('queueClearV1')
    if clear is not None:
        # Clear generation advances under both locks. A detached batch can
        # skip one drop notice and its remaining rows, not one per eviction.
        # The destructor records not-attempted later, so don't equate them.
        notices = clear['takenDropNoticesSkipped']
        if ((not clear['clears'] and any(clear.values()))
                or clear['takenRowsSkipped'] > q['rowsTakenByDrains']
                or notices > min(q['drainBatchesStarted'], q['evictionsTakenByDrains'])
                or clear['queuedRowsRemoved'] > clear['clears'] * q['capacityRows']):
            raise ValueError(error)
    # Drain counters already include evictions described by retained notices.
    # Never add those notices or imply that the native device lost input.
    return dict(status='writer-bound', deviceLossProven=False, completeDeliveryProven=False, **details,
                atomicWithStreamFlushOrFileCopy=False,
                **{k:q[k] for k in totals+current+('drainCounterSaturated','pendingSignal')})


def queue_progress(snapshot, op, writer, seen):
    # Retain only scalar baseline data. Never add eviction notices, clear
    # counters, pending rows or append failures to the drain totals.
    if not snapshot or snapshot['status'] != 'writer-bound':
        return None, {}
    key = (*writer, 'capture-queue')
    ordinal = export_number(op.get('ordinal', op['id'].rpartition('-')[2]))
    tick = snapshot['snapshotTickMs']
    totals = {k:snapshot[k] for k in ('drainBatchesStarted','rowsTakenByDrains','evictionsTakenByDrains')}
    progress = dict(comparison='initial', ordinal=ordinal, delta=None)
    old = seen.get(key)
    # Saturating native totals never reset within a writer lifetime. An
    # out-of-order packet must not poison the newest accepted watermark.
    if old is not None and ordinal <= old[0]:
        progress['comparison'] = 'repeat-or-older'
    elif old is not None and tick <= old[1]:
        progress['comparison'] = 'clock-not-advancing'
    elif snapshot['drainCounterSaturated'] or (old is not None and old[2] is None):
        progress['comparison'] = 'saturated'
    elif old is not None:
        prior, at, before = old
        if any(totals[k] < before[k] for k in totals):
            progress['comparison'] = 'counter-regression'
        else:
            progress.update(comparison='later', previousOrdinal=prior, elapsedMs=tick-at,
                            delta={k:v-before[k] for k,v in totals.items()})
    update = {}
    if progress['comparison'] in ('initial','later','saturated'):
        update[key] = (ordinal,tick,None if progress['comparison']=='saturated' else totals)
    # Optional group counters have independent saturation and can lag drain
    # start (a detached batch may finish after the next export). Never merge
    # their deltas with device input, eviction counts or stream failures.
    if update:
        for group in ('queueClearV1','drainFailuresV1'):
            if group not in snapshot:
                continue
            values = snapshot[group]
            group_key = (*key,group)
            previous = seen.get(group_key)
            window = dict(comparison='initial',delta=None)
            progress[group] = window
            if (any(value == 2**53-1 for value in values.values()) or
                    (previous is not None and previous[2] is None)):
                window['comparison'] = 'saturated'
                update[group_key] = (ordinal,tick,None)
            elif previous is not None:
                start, start_tick, baseline = previous
                if any(value < baseline[k] for k,value in values.items()):
                    window['comparison'] = 'counter-regression'
                else:
                    window.update(comparison='later',previousOrdinal=start,elapsedMs=tick-start_tick,
                                  delta={k:value-baseline[k] for k,value in values.items()})
            if window['comparison'] in ('initial','later'):
                update[group_key] = (ordinal,tick,values.copy())
    return progress, update


class NeptuneImuFootprint:
    # Per-export diagnostic rows, not unique physical packets or device loss.
    limit = 16384

    def __init__(self):
        self.text = set()
        self.reports = set()
        self.capped = False
        self.rows = self.size = self.duplicate_bytes = self.reused = 0
        self.packed = self.extra = 0
        self.invalid = self.legacy = self.after = 0
        self.first = self.last = None

    def add(self, row, line, end):
        power, raw, captured, tick, age = (row.get(k) for k in
            ('powerGeneration','rawGeneration','capturedAt','t','sampleAgeMs'))
        if not all(type(v) is int and 0 <= v < 2**64 for v in (power,raw,captured,tick,age)) or not (
                captured <= tick and age <= tick-captured):
            self.invalid += 1
            return
        if tick > end:
            self.after += 1
            return
        copies = row.get('neptuneCopiesV1', 1)
        if 'neptuneCopiesV1' in row and (type(copies) is not int or not 2 <= copies <= 16
                                         or 'neptuneRevSeqV1' not in row):
            self.invalid += 1
            return
        pair = row.get('neptuneRevSeqV1')
        if 'neptuneRevSeqV1' not in row:
            self.legacy += 1
        elif not (isinstance(pair,list) and len(pair)==2 and type(pair[0]) is int
                  and 0 < pair[0] < 2**64 and type(pair[1]) is int and 0 <= pair[1] < 2**32):
            self.invalid += 1
            return
        self.first = tick if self.first is None else min(self.first,tick)
        self.last = tick if self.last is None else max(self.last,tick)
        self.rows += 1
        self.packed += copies > 1
        self.extra += copies - 1
        data = line.encode('utf-8')
        self.size += len(data)
        if self.capped:
            return
        digest = hashlib.sha256(data).digest()
        if digest in self.text:
            self.duplicate_bytes += len(data)
        elif len(self.text) == self.limit:
            self.capped = True
            self.text.clear()
            self.reports.clear()
        else:
            self.text.add(digest)
            if pair is not None:
                self.reports.add((power,raw,captured,*pair))
        if pair is not None and not self.capped and len(data) <= 4096:
            return len(data)

    def repeat(self, size, copies):
        # Identical validated text: the report key and clock extrema cannot
        # change. Preserve multiplicity and original UTF-8 byte accounting.
        self.rows += 1
        self.size += size
        self.packed += copies > 1
        self.extra += copies - 1
        self.duplicate_bytes += size
        self.reused += 1

    def summary(self):
        return dict(rows=self.rows, invalidRows=self.invalid, afterExportRows=self.after,
                    adjacentParsesReused=self.reused, packedRows=self.packed,
                    representedOffers=self.rows+self.extra,
                    missingRevSeq=self.legacy, utf8BytesExcludingSeparators=self.size,
                    firstTick=self.first, lastTick=self.last, fingerprintLimitReached=self.capped,
                    distinctLines=None if self.capped else len(self.text),
                    repeatedLineBytes=None if self.capped else self.duplicate_bytes,
                    distinctReportKeys=None if self.capped or self.legacy==self.rows else len(self.reports),
                    hardwarePacketCountProven=False)


def read_input(z, writer, end, *, capture=None, powers=None, backlog=None):
    samples = {}
    available = False
    imu = NeptuneImuFootprint() if backlog is not None else None
    notices = Counter()
    members = invalid = later = notice_count = total_dropped = 0
    extra_rows = extra_copies = extra_invalid = 0
    extra_limit = False
    capped = False
    for name in ('input-capture.jsonl.prev', 'input-capture.jsonl'):
        if name not in z.namelist():
            continue
        members += 1
        previous_imu = None
        for line in member_lines(z, name):
            if previous_imu is not None and line == previous_imu[0]:
                imu.repeat(previous_imu[1], previous_imu[2])
                continue
            previous_imu = None
            row = field_json(line)
            if imu is not None and row.get('kind') == 'controller-family-imu':
                if row.get('family') == 'neptune-hid' and matches_writer(row, writer):
                    size = imu.add(row, line, end)
                    if size is not None:
                        previous_imu = (line, size, row.get('neptuneCopiesV1', 1))
                continue
            if backlog is not None and row.get('kind') == 'sample-queue-drop':
                if not matches_writer(row, writer):
                    continue
                tick, dropped = row.get('t'), row.get('dropped')
                if type(tick) is not int or not 0 <= tick < 2**64:
                    invalid += 1
                elif tick > end:
                    later += 1
                elif (row.get('reason') != 'diagnostic-writer-backlog' or
                      type(dropped) is not int or not 0 < dropped < 2**64):
                    invalid += 1
                else:
                    notice_count += 1
                    total_dropped += dropped
                    # Preserve slot counts even if the optional copy count is malformed.
                    if 'neptuneExtraCopiesDroppedV1' in row:
                        extra = row['neptuneExtraCopiesDroppedV1']
                        if type(extra) is int and 0 <= extra <= min(2**53-1,15*dropped):
                            extra_rows += 1
                            extra_copies += extra
                            extra_limit |= extra == 2**53-1
                        else:
                            extra_invalid += 1
                    if len(notices) < 1024 or (tick, dropped) in notices:
                        notices[tick, dropped] += 1
                    else:
                        capped = True
                continue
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
                    generation = input_generation(row.get('powerGeneration'))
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
    if backlog is not None:
        # t is the diagnostic drain time, not the time or kind of a lost
        # record. Equal tick/count pairs may be repeated rows or distinct drains.
        backlog.update(neptuneImu=imu.summary(), members=members, noticeRows=notice_count, fingerprintLimitReached=capped,
            repeatedRows=None if capped else notice_count-len(notices), invalidRows=invalid,
            afterExportRows=later, deviceLossProven=False, completeHistoryProven=False,
            reportedAcrossRows=total_dropped if notice_count else None,
            packedEvictionsV1=dict(reportedRows=extra_rows, extraCopies=extra_copies if extra_rows else None,
                                   invalidRows=extra_invalid, limitReached=extra_limit),
            examples=[dict(tick=t, dropped=n, occurrences=notices[t,n]) for t,n in sorted(notices)[:8]])
    return samples if available else None


MAX_PAIR_MS = 100


def switch_cutoffs(requests, disabled, end):
    # Arrival order need not match request IDs. Any higher ID closes the
    # window, even if its first observation predates the next ID's.
    stops = {}
    limit = end
    for rid in sorted(requests, reverse=True):
        if rid in disabled:
            stops[rid] = limit
        limit = min(limit, requests[rid] - 1)
    return stops


def capture_keys(index, start, end):
    # read_input validates busTick as uint64. Exclude all ties at start,
    # include all ties at end, without materializing a per-window slice.
    from bisect import bisect_left
    lo = bisect_left(index, (start, 1 << 64))
    hi = bisect_left(index, (end, 1 << 64), lo)
    for i in range(lo, hi):
        yield index[i]


def input_generation(value):
    return value if type(value) is int and 0 < value < 2**64 else None


def sample_power_scope(powers, start, stop, generation, *, index=None):
    known = input_generation(generation)
    sampled = unknown = 0
    same = True
    keys = (k for k in powers if start < k[0] <= stop) if index is None else capture_keys(index, start, stop)
    for key in keys:
        value = input_generation(powers[key])
        sampled += 1
        unknown += value is None
        same = same and value == known
    return dict(finalPowerGeneration=known, sampled=sampled, unknownPower=unknown,
                samePower=same if known is not None and sampled and not unknown else None)


def input_sources(capture, start, end, powers=None, *, index=None):
    # Native detail logging samples at 50 ms. Two periods is a reporting
    # boundary only, not a claim about physical polling or lost packets.
    max_pair_ms = MAX_PAIR_MS
    groups = {}
    previous = None
    missing = disconnected = 0
    for tick, bus in capture_keys(sorted(capture) if index is None else index, start, end):
        connected, source, slot, buttons = capture[tick, bus]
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
                                             maxGapMs=None, maxChangedPairMs=None,
                                             sameKnownGeneration=dict(comparisons=0, pressedEdges=0, releasedEdges=0),
                                             unknownGenerationComparisons=0))
        stats['samples'] += 1
        if buttons:
            stats['nonzero'] += 1
            if stats['firstNonzeroDelayMs'] is None:
                stats['firstNonzeroDelayMs'] = tick - start
        generation = input_generation(powers.get((tick, bus))) if powers is not None else None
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
            pressed = (buttons & ~previous[2]).bit_count()
            released = (previous[2] & ~buttons).bit_count()
            stats['pressedEdges'] += pressed
            stats['releasedEdges'] += released
            if generation is None:
                stats['unknownGenerationComparisons'] += 1
            else:
                scoped = stats['sameKnownGeneration']
                scoped['comparisons'] += 1
                scoped['pressedEdges'] += pressed
                scoped['releasedEdges'] += released
        else:
            stats['segments'] += 1
        previous = key, bus, buttons, tick, generation
    return dict(startExclusive=start, endInclusive=end, sources=list(groups.values()),
                disconnectedSamples=disconnected, unknownSamples=missing,
                observed=bool(groups or disconnected or missing), maxPairMs=max_pair_ms)


def input_window(samples, start, end, capture=None, powers=None, *, index=None):
    if samples is None:
        return dict(startExclusive=start, endInclusive=end, connectedSamples=None,
                    buttonMaskChanges=None, axisChanges=None, buttonsHeldSamples=None,
                    firstTick=None, lastTick=None)
    # Account once for each Neptune sample after the first. A break describes
    # retained evidence only, never the number of lost HID packets.
    count = held = comparisons = changes = axes = 0
    scoped = dict(comparisons=0, buttonMaskChanges=0, axisChanges=0)
    first = last = previous = None
    breaks = Counter()
    longest_gap = gap_bounds = None
    timeline = capture if capture is not None else samples
    for key in capture_keys(sorted(timeline) if index is None else index, start, end):
        a, previous = previous, key
        if key not in samples:
            continue
        count += 1
        held += bool(samples[key][0])
        last = key[0]
        if first is None:
            first = last
            continue
        if a not in samples:
            reason = 'after-disconnected' if capture[a][0] is False else 'after-other-or-unknown-source'
        elif capture is not None and any(type(capture[k][2]) is not int for k in (a,key)):
            reason = 'unknown-slot'
        elif capture is not None and capture[a][2] != capture[key][2]:
            reason = 'slot-change'
        elif powers is not None and input_generation(powers.get(a)) != input_generation(powers.get(key)):
            reason = 'power-scope-change'
        elif a[1] >= key[1]:
            reason = 'bus-not-advancing'
        elif a[0] == key[0]:
            reason = 'same-sample-tick'
        elif key[0] - a[0] > MAX_PAIR_MS:
            reason = 'sample-gap'
            if longest_gap is None or key[0] - a[0] > longest_gap:
                longest_gap = key[0] - a[0]
                gap_bounds = dict(fromTick=a[0], toTick=key[0], fromBusTick=a[1], toBusTick=key[1],
                                  sameEndpointValues=samples[a] == samples[key], packetLossProven=False)
        else:
            reason = None
        if reason:
            breaks[reason] += 1
            continue
        left, right = samples[a], samples[key]
        comparisons += 1
        changes += left[0] != right[0]
        axes += left[1:] != right[1:]
        if powers is not None and input_generation(powers.get(key)) is not None:
            scoped['comparisons'] += 1
            scoped['buttonMaskChanges'] += left[0] != right[0]
            scoped['axisChanges'] += left[1:] != right[1:]
    if not scoped['comparisons']:
        scoped.update(buttonMaskChanges=None, axisChanges=None)
    return dict(startExclusive=start, endInclusive=end, connectedSamples=count,
                comparisons=comparisons, maxPairMs=MAX_PAIR_MS, sameKnownGeneration=scoped,
                comparisonBreaks=dict(breaks), longestExcludedSampleGapMs=longest_gap,
                longestExcludedSampleGapBounds=gap_bounds,
                unknownGenerationComparisons=comparisons-scoped['comparisons'],
                buttonsHeldSamples=held, firstTick=first, lastTick=last,
                buttonMaskChanges=changes if comparisons else None,
                axisChanges=axes if comparisons else None)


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


SDK_SHA256 = '8FE7BDB21EC497591F527B7B87C4BC7B41B45C35A06CC211A7A0DCE48838ED2C'


def sdk_readback(stdout, field, expected):
    summary = field_json(stdout)
    # Match the pinned worker's receipt, not just its top-level success bit.
    zero = ('serialBadFrames', 'concurrentBadFrames', 'actualDriverOrDeviceCalls',
            'actualSocketsCreated', 'actualInputEvents', 'sdkContextConstructorCalls',
            'sdkControllerConstructorCalls', 'sdkBackendConstructorCalls', 'pollingWorkersCreated')
    if (not isinstance(summary, dict) or summary.get('ok') is not True
            or summary.get('contract') != 'HIDMaestro-2.0.0-shared-input-v4'
            or summary.get('sdkSha256') != SDK_SHA256
            or type(summary.get('sdkBytes')) is not int or summary['sdkBytes'] != 63076352
            or summary.get('realSteamConsumerObserved') is not False
            or any(type(summary.get(k)) is not int or summary[k] != 0 for k in zero)
            or not all(positive_u64(summary.get(k)) for k in
                       ('checks', 'serialFrames', 'concurrentWrites', 'concurrentReads'))
            or summary['checks'] < len(expected)
            or not host_text(summary.get('fixtureRuntime'), 64)
            or {k for k in summary if k.endswith('ReadbackHashes')} != {field}
            or summary.get(field) != expected):
        raise ValueError('SDK readback mismatch')
    return dict(reports=len(expected), checks=summary['checks'], runtime=summary['fixtureRuntime'])


def prepare_layout(packets, length):
    if (length not in (27, 63, 64) or not 1 <= len(packets) <= 512
            or any(not isinstance(p, (bytes, bytearray)) or len(p) != length for p in packets)):
        raise ValueError('Invalid SDK batch')
    packets = tuple(bytes(p) for p in packets)
    if length == 64 and any(p[:4] != bytes((1, 0, 9, 64)) for p in packets):
        raise ValueError('Invalid SD64 report header')
    flag, field, project = {
        64: ('-ReadSdkReports', 'recordedSd64ReadbackHashes', bytes),
        63: ('-ReadEdgeReports', 'recordedEdgeReadbackHashes', edge_frame),
        27: ('-ReadEliteStates', 'recordedEliteReadbackHashes', elite_frame)
    }[length]
    expected = [hashlib.sha256(project(p)).hexdigest().upper() for p in packets]
    return flag, field, expected, json.dumps([p.hex() for p in packets], separators=(',', ':'))


def replay_layout(packets, length):
    return run_prepared_layout(*prepare_layout(packets, length))


def run_prepared_layout(flag, field, expected, payload):
    script = Path(__file__).absolute().with_name('steamdeck_pad_fixture_memory.ps1')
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
                                input=payload, text=True,
                                cwd=scratch, env=env, stdout=subprocess.PIPE, check=True, timeout=60)
    return sdk_readback(result.stdout, field, expected)


def replay_recorded_arguments(packets):
    if not 1 <= len(packets) <= 512:
        raise ValueError('Invalid SDK batch')
    groups = {64: [], 63: [], 27: []}
    for packet in packets:
        if not isinstance(packet, (bytes, bytearray)) or len(packet) not in groups:
            raise ValueError('Invalid SDK batch')
        groups[len(packet)].append(packet)
    # Freeze and validate every layout before starting a worker or creating scratch.
    prepared = {layout: prepare_layout(groups[length], length)
                for length, layout in ((64, 'sd64'), (63, 'dualsense-edge'), (27, 'elite-state'))
                if groups[length]}
    by_layout = {layout: run_prepared_layout(*args) for layout, args in prepared.items()}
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


def sdk_witnesses(receipt):
    # HostSdkFirstWitness.TryAppend emits at most one item per ACK. Check
    # the complete envelope before a packet can enter the replay queue.
    rows = receipt.get('sdkFirstWitnesses')
    error = 'invalid SDK witness coverage'
    if not isinstance(rows, list) or len(rows) > 1:
        raise ValueError(error)
    if 'sdkFirstWitnessCoverage' in receipt:
        c = receipt['sdkFirstWitnessCoverage']
        if (not isinstance(c, dict)
                or c.get('scope') != 'response-emission-only;not-durable-native-receipt'
                or c.get('attemptAndReturnedSeparate') is not True
                or any(type(c.get(k)) is not int or not 0 <= c[k] < 2**63 for k in
                       ('emittedSamples', 'remainingSamples', 'dropped', 'emissionFailures'))
                or c['emittedSamples'] != len(rows) or c['remainingSamples'] + len(rows) > 16):
            raise ValueError(error)
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError(error)
        if 'firstAttempt' in row or 'firstReturned' in row or 'sdkFirstWitnessCoverage' in receipt:
            attempt, returned = row.get('firstAttempt'), row.get('firstReturned')
            if (type(attempt) is not bool or type(returned) is not bool or not (attempt or returned)
                    or (returned and row.get('outcome') != 'returned')):
                raise ValueError(error)
    return rows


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
    for witness in sdk_witnesses(receipt):
        sample = witness['sample']
        # HostSdkFirstWitness records the SDK call, not downstream delivery.
        # Legacy omissions are unknown. Numeric zero must not pass as False.
        if (type(receipt.get('ok')) is not bool or witness.get('outcome') not in ('returned', 'threw')
                or ('scope' in witness and witness['scope'] != 'SDK-call-only;not-driver/game/physical-feel-proof')
                or any(sample.get(k) is not None and sample[k] is not False for k in
                       ('driverDeliveryProven', 'steamConsumptionProven', 'gameConsumptionProven'))):
            raise ValueError('invalid SDK witness scope')
        status = receipt.get('status')
        if (not isinstance(status, str) or not status.strip()
                or any(ord(c) < 32 or 127 <= ord(c) <= 159 for c in status)
                or receipt['ok'] != (status == 'frame-accepted')):
            raise ValueError('invalid SDK host status')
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
            if receipt['lockedCoreSha256'].upper() != SDK_SHA256:
                raise ValueError('SDK build mismatch')
        payload = json.dumps([values, sample.get('sdkArguments'), bound['sampleSequence'], bound['monotonicTick']],
                             sort_keys=True, separators=(',', ':'), allow_nan=False).encode('utf-8')
        evidence = dict(persona=bound['persona'], hostStatus=status,
                             witnessSha256=hashlib.sha256(payload).hexdigest(),
                             argumentCheck=argument_check,
                             hostOk=receipt['ok'], sdkOutcome=witness['outcome'],
                             nonzeroControls=any(values), driver=sample.get('driverDeliveryProven'),
                             steam=sample.get('steamConsumptionProven'), game=sample.get('gameConsumptionProven'))
        # Commit only after the complete evidence, including its digest, exists.
        if packets is not None and data is not None and packets.setdefault(identity, data) != data:
            raise ValueError('Conflicting SDK argument')
        yield identity, evidence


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

    def __init__(self, previous=None):
        self.previous = previous
        self.unbound_members = None
        self.unbound_cost = None
        self.rows = Counter()
        self.matched = Counter()
        self.neutral = {}
        self.total = 0
        self.complete = True
        self.missing_log = False
        self.incomplete_windows = False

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
        if previous.missing_log:
            return dict(result, status='previous-signal-log-missing')
        if self.incomplete_windows or previous.incomplete_windows:
            return dict(result, status='incomplete-parameter-windows')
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
    names = [name for name in ('input-host-signal.log.prev', 'input-host-signal.log.1',
                               'input-host-signal.log') if name in z.namelist()]
    cache = unmatched is not None and names and not bindings
    if unmatched is not None:
        unmatched.missing_log = not names
        previous, unmatched.previous = unmatched.previous, None  # never chain exports
    if cache and previous is not None and previous.unbound_members is not None:
        # Only identical, previously validated unbound logs can skip JSON.
        # Read through EOF for ZIP CRC, with the same duplicate and size gates.
        if tuple(previous.unbound_members) == tuple(names):
            for name in names:
                digest = hashlib.sha256()
                with z.open(checked_member(z, name)) as stream:
                    while block := stream.read(65536):
                        digest.update(block)
                if digest.digest() != previous.unbound_members[name]:
                    break
            else:
                unmatched.unbound_members = previous.unbound_members.copy()
                unmatched.rows = previous.rows.copy()
                unmatched.neutral = previous.neutral.copy()
                unmatched.total = previous.total
                if row_counts is not None and unmatched.total:
                    row_counts['unwitnessedHost'] = unmatched.total
                return None, {}
    digests = {}
    for name in names:
        digest = digests[name] = hashlib.sha256() if cache else None
        for line in member_lines(z, name, digest):
            row = field_json(line)
            if row.get('kind') not in ('host-virtual-signal', 'host-virtual-signal-tail'):
                continue
            w = row.get('parameterWindow')
            # Older ordinary receipts omit the window. A disk tail always
            # captures calls; only the separate pending snapshot permits null.
            if 'parameterWindow' not in row and row['kind'] == 'host-virtual-signal':
                rows['withoutParameterWindow'] += 1
                if unmatched is not None:
                    unmatched.incomplete_windows = True
                continue
            if not isinstance(w, dict) or type(w.get('version')) is not int:
                raise ValueError('invalid host window identity')
            if w['version'] not in (1, 2):
                raise ValueError('unsupported host window version')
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
                   (w['bindingGeneration'], request['bindingGeneration'], w['windowId'])):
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
    if cache and unmatched.complete and not unmatched.incomplete_windows:
        unmatched.unbound_members = {name: h.digest() for name, h in digests.items()}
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


def pad_cost_snapshots(z, bindings, seen=None, additions=None, *, tracker=None):
    """Keep one cumulative observation per bound Host and target generation."""
    name = 'input-host-cost.log'
    if name not in z.namelist():
        return None
    cost_member = checked_member(z, name, cost=True)
    retention_file = 'input-host-cost-retention.json'
    info = field_json(member(z, retention_file)) if retention_file in z.namelist() else {}
    if not isinstance(info, dict) or not isinstance(info.get('retention', {}), dict):
        raise ValueError('invalid Host cost retention receipt')
    retention = info.get('retention', {})
    ceiling = retention.get('totalMaxBytes')
    if (('historyComplete' in info and type(info['historyComplete']) is not bool)
            or ('totalMaxBytes' in retention and (type(ceiling) is not int or not 0 < ceiling < 2**63))):
        raise ValueError('invalid Host cost retention receipt')
    coverage = dict(fileBytes=cost_member.file_size, declaredMaxBytes=ceiling,
                    declaredHistoryComplete=info.get('historyComplete'),
                    overDeclaredLimit=cost_member.file_size > ceiling if type(ceiling) is int else None,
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
    # With no Host binding only structural issues can survive filtering.
    # Never cache the payload or coverage: retention is a separate receipt.
    fingerprint = hashlib.sha256() if tracker is not None and not bindings else None
    prior = tracker.previous if fingerprint is not None else None
    cached = prior.unbound_cost if prior is not None else None
    signature = (cost_member.file_size, cost_member.CRC)
    reused = False
    if cached is not None and cached[0] == signature:
        with z.open(cost_member) as stream:
            digest = hashlib.file_digest(stream, 'sha256').digest()
        if digest == cached[1]:
            malformed = cached[2]
            examples = [dict(line=n, reason=r) for n,r in cached[3]]
            tracker.unbound_cost = cached
            reused = True
    with (nullcontext(None) if reused else z.open(cost_member)) as stream:
        number = 0
        while stream is not None and (line := stream.readline(1024**2 + 1)):
            if fingerprint is not None:
                fingerprint.update(line)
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
    if fingerprint is not None and not reused:
        tracker.unbound_cost = (signature, fingerprint.digest(), malformed,
                                tuple((v['line'], v['reason']) for v in examples))
    if additions is not None:
        additions.update(fresh_rows)
    return dict(matchedRows=matched, malformedLines=malformed, malformedExamples=examples,
                cacheComparisons=comparisons, coverage=coverage,
                newCacheComparisons=first_seen, newPacketCounterDirections=shifts,
                newPacketCounterExamples=examples_by_counter, duplicateRows=matched-len(fresh_rows),
                latestByTarget=list(latest.values()))


def pad_withdrawal(flow, previous, comparison):
    # screen_touchpads.h retains only the most recent nonempty withdrawal.
    # Idle transitions and ordinary UP do not clear it or identify a Host.
    if 'lastTransportWithdrawal' not in flow:
        return dict(status='not-reported')
    raw = flow['lastTransportWithdrawal']
    if raw is None:
        return dict(status='empty')
    fields = ('tick', 'fromEpoch', 'toEpoch', 'fromReady', 'toReady', 'heldMask', 'tapMask', 'reason')
    if not isinstance(raw, dict) or not all(key in raw for key in fields):
        raise ValueError('invalid native pad withdrawal')
    item = {key: raw[key] for key in fields}
    if (any(type(item[k]) is not int or not 0 <= item[k] < 2**64 for k in fields[:3])
            or any(type(item[k]) is not bool for k in fields[3:5])
            or any(type(item[k]) is not int or not 0 <= item[k] <= 3 for k in fields[5:7])
            or not (item['heldMask'] or item['tapMask'])
            or any(item[k+'Ready'] and not item[k+'Epoch'] for k in ('from','to'))
            # On first observation the default prior (0, false) can match
            # the next state. No transition or disconnect is proven then.
            or (item['fromEpoch'] != 0 and (item['fromEpoch'], item['fromReady']) ==
                (item['toEpoch'], item['toReady']))
            or not isinstance(item['reason'], str) or not 1 <= len(item['reason']) <= 64
            or not all(c in 'abcdefghijklmnopqrstuvwxyz0123456789-' for c in item['reason'])):
        raise ValueError('invalid native pad withdrawal')
    prior = (previous or {}).get('withdrawal', {}).get('snapshot')
    match = None if comparison != 'later' or prior is None else item == prior
    return dict(status='observed', snapshot=item, sameAsPrevious=match,
                stateChanged=(item['fromEpoch'],item['fromReady']) != (item['toEpoch'],item['toReady']),
                heldPads=item['heldMask'].bit_count(), tapPads=item['tapMask'].bit_count(),
                downstreamReceiptProven=False)


def pad_flow(z, op, previous):
    name = 'screen-touchpads-export-state.json'
    if name not in z.namelist():
        return None
    document = field_json(member(z, name))
    if not isinstance(document, dict) or not isinstance(document.get('state', {}), dict):
        raise ValueError('invalid native pad flow')
    state = document.get('state', {})
    if 'nativePadFlow' not in state:
        return None
    flow = state['nativePadFlow']
    if not isinstance(flow, dict) or type(flow.get('version')) is not int:
        raise ValueError('invalid native pad flow')
    if flow['version'] != 2:
        return None
    if flow.get('scope') != 'process-lifetime;native-screen-pads-only;not-downstream-receipt':
        raise ValueError('invalid native pad flow')
    totals = {k: flow.get(k) for k in ('admittedDowns', 'frameSnapshotsWithContacts',
              'blockedAtCoreDowns', 'blockedFeedbackDowns', 'predatesReadyDowns', 'foregroundFeedbackDowns')}
    if any(type(n) is not int or not 0 <= n < 2**64
           for n in (*totals.values(), flow.get('lastContactSnapshotEpoch'))):
        raise ValueError('invalid native pad flow')
    # export_identity already validates canonical IDs for older receipts
    # without a separate ordinal. Do not alter the session comparison object.
    ordinal = export_number(op['ordinal'] if 'ordinal' in op else op['id'].rpartition('-')[2])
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
    result['withdrawal'] = pad_withdrawal(flow, previous, result['comparison'])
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
    # A consumer snapshot is export-only, never proof of the selected
    # controller or the cause of flicker. Keep absent legacy fields unknown.
    if (not isinstance(data, dict)
            or any(data.get(key, False) is not False for key in
                   ('selectedControllerProven', 'flickerCauseProven', 'atomic'))
            or data.get('exportOnly', True) is not True
            or any(type(data[key]) is not bool for key in ('available', 'diskProfileVerified') if key in data)
            or any(type(data[key]) is not int or not 0 <= data[key] < 2**64
                   for key in ('readBytes', 'memoryApiCalls') if key in data)
            or any(not isinstance(data[key], str) for key in ('status', 'reason', 'profile') if key in data)):
        raise ValueError('invalid touchpad consumer evidence')
    if data.get('available') is True or data.get('status') == 'observed':
        if (data.get('status') != 'observed' or data.get('exportOnly') is not True
                or data.get('selectedControllerProven') is not False
                or any(data.get(key) is not True for key in
                       ('available', 'diskProfileVerified', 'identityBracketComplete'))):
            raise ValueError('invalid touchpad consumer evidence')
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


def missing_session_error(z, header, op, writer):
    # A process match does not bind this session to the manifest operation.
    # Preserve the rejection; never admit the snapshot into replay history.
    error = ValueError('missing session export identity')
    if (header.get('record') != 'process_begin' or header.get('snapshotAvailable') is not True
            or header.get('schema') != 'ymcc.adaptation-process-export/1'
            or not matches_writer(header, writer)):
        return error
    try:
        flow = pad_flow(z, op, None)
    except (BadZipFile, CompressionError, EOFError, OSError, ValueError, KeyError, TypeError,
            RecursionError, RuntimeError) as fault:
        error.pad_diagnostic = dict(status='unreadable', error=type(fault).__name__)
        return error
    if flow and flow['withdrawal']['status'] == 'observed':
        error.pad_diagnostic = dict(status='archive-only', manifestOperation=op['id'],
            headerMatchesManifestWriter=True, sessionOperationBound=False,
            padWriterProven=False, downstreamReceiptProven=False,
            withdrawal=flow['withdrawal']['snapshot'])
    return error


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
    # Native constructs PID-startTick-ordinal before the export starts.
    # Validate the embedded counters even for monitor-only replay, which
    # has no controller session header to cross-check. Never trust filenames.
    identifier = op.get('id')
    schema = op.get('schema', 1)
    if not isinstance(identifier, str) or type(schema) is not int or schema != 1:
        raise ValueError('invalid export operation')
    tick = op.get('startedTickMs')
    # Older unversioned receipts can omit the separate ordinal.
    ordinal = op.get('ordinal', identifier.rpartition('-')[2] if 'schema' not in op else None)
    try:
        start, sequence = export_number(tick), export_number(ordinal)
    except ValueError as exc:
        raise ValueError('invalid export operation') from exc
    if (not sequence or str(start) != str(tick) or str(sequence) != str(ordinal)
            or identifier != f'{pid}-{start}-{sequence}'):
        raise ValueError('invalid export operation')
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
    interval_keys = {}
    recovery = dict(exportHwinfoFailures=failures, newHwinfoFailures=list(fresh_failures.values()),
                    newRecoveryDecisions=list(new_decisions.values()),
                    exportResumeWindows=resume_windows(notifications, decisions.values()),
                    exportRecoveryIntervals=recovery_intervals(decisions.values(), failures,
                        writer=writer, seen=seen, additions=interval_keys))
    if monitor_only:
        report = dict(version=manifest['appVersion'], export=op['id'], device=device, board=machine.get('board'),
                      fpsHistory=fps_history(z, writer, snap, prior, recovery['exportRecoveryIntervals'], recovery['exportResumeWindows'], op), **recovery)
        if device is None:
            report['machineResolved'] = False
            report['manufacturer'] = machine['manufacturer']
        seen.update(new_decisions)
        seen.update(fresh_failures)
        seen.update(interval_keys)
        return report
    lines = member_lines(z, 'virtual-adaptation-session.jsonl')
    header = field_json(next(lines))
    if isinstance(header, dict) and 'exportOperation' not in header:
        raise missing_session_error(z, header, op, writer)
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
        # Null or absent is unknown; never promote numeric or textual substitutes.
        for field in ('physicalReturnVerified', 'gameInputVerified',
                      'offSignalCheckRequired', 'offSignalReturnDutyPending'):
            if p.get(field) is not None and type(p[field]) is not bool:
                raise ValueError('invalid final verification flag')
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
    backlog = {}
    backlog['queueSnapshot'] = capture_queue_snapshot(z, writer, op, backlog=backlog)
    backlog['queueProgress'], queue_update = queue_progress(backlog['queueSnapshot'], op, writer, seen)
    samples = read_input(z, writer, end, capture=capture, powers=powers, backlog=backlog)
    # Capture contains every power and Neptune key for this export.
    index = sorted(capture)
    source_windows = {}
    observed_exports = {}
    windows = {}
    stops = switch_cutoffs(requests, disabled, end)
    for rid, (start, outcome, generation) in disabled.items():
        stop = stops[rid]
        if start <= stop:
            source_windows[rid] = dict(input_sources(capture, start, stop, powers, index=index), outcome=outcome)
            scope = sample_power_scope(powers, start, stop, generation, index=index)
            source_windows[rid]['powerScope'] = scope
            evidence_key = (*writer, 'local-input', rid, start, generation)
            if source_windows[rid]['sources']:
                observed_exports[evidence_key] = (op['id'], stop)
            elif evidence_key in seen:
                earlier, limit = seen[evidence_key]
                if limit <= stop:
                    source_windows[rid]['earlierSampleExport'] = earlier
            windows[rid] = dict(input_window(samples, start, stop, capture, powers, index=index), requestId=rid, outcome=outcome, powerScope=scope)
    local = windows.get(latest[1]) if latest else None
    report = dict(version=manifest['appVersion'], export=op['id'], board=machine['board'],
                  **recovery,
                  latestFinalAmbiguous=latest is not None and latest[1] is None,
                  neptuneAfterLastObservedDisabledFinal=local,
                  afterDisabledUntilNextObservedRequest=windows,
                  inputCaptureBacklog=backlog,
                  retainedNeptune=input_window(samples, -1, end, capture, powers, index=index),
                  releaseVisibilityFirstSamples=visibility,
                  switchAndVisibilityAfterCutoff=outside_window,
                  newSdkWitnesses=list(sdk.values()),
                  fpsActive=snap.get('fpsActive'), fpsPresent=snap.get('fpsPresent'),
                  topPresent=snap.get('topPresent'), busyDrops=header['busyDropsAtSnapshot'],
                  newLocalFinals={k[-1]: v for k, v in finals.items()})
    del index, capture, powers, samples, stops
    report['device'] = device
    if win5:
        report['mouseContexts'], mouse_added = mouse_context_summary(mouse, writer, seen)
        report['mouseContexts']['exportTopologyEvents'] = isolation_timeline(isolation)
    report['touchpadExportSnapshot'] = touchpad_export(z)
    if planned_hosts is not None and not bindings.keys() <= planned_hosts:
        raise ValueError('Host changed during replay')
    cost_added = {}
    report['padCostSnapshots'] = pad_cost_snapshots(z, bindings, host_history, cost_added, tracker=unmatched)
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
    seen.update(queue_update)
    seen.update(observed_exports)
    seen.update(new_decisions)
    seen.update(fresh_failures)
    seen.update(interval_keys)
    seen.update(finals)
    seen.update(sdk)
    return report


LOG_ROOT = Path('G:/YeManCC-Work') / '\u65e5\u5fd7'


def checked_log_path(path, *, folder=False):
    import stat
    path = Path(path)
    parts = path.relative_to(LOG_ROOT).parts
    if (len(parts) != (1 if folder else 2)
            or any(p in ('.', '..') or ':' in p or p.endswith((' ', '.')) for p in parts)
            or (not folder and path.suffix.lower() != '.zip')):
        raise ValueError('invalid log path')
    chain = [LOG_ROOT.parent, LOG_ROOT, LOG_ROOT / parts[0]]
    if not folder:
        chain.append(path)
    for entry in chain:
        info = entry.lstat()
        expected = stat.S_ISREG if not folder and entry == path else stat.S_ISDIR
        if (not expected(info.st_mode)
                or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
            raise ValueError('redirected or invalid log path')
    return path


class ExportDirectoryReader:
    # ZipFile reads its entire central directory before member limits apply.
    # Bound those reads (including ZIP64 and archive-comment probes) on the
    # same handle, then leave normal per-member streaming limits in charge.
    def __init__(self, stream):
        self.stream = stream
        self.seek, self.tell = stream.seek, stream.tell
        self.remaining = 1024**2

    def seekable(self):
        return True

    def read(self, size=-1):
        if self.remaining is not None:
            if size < 0:
                position = self.tell()
                size = self.seek(0, os.SEEK_END) - position
                self.seek(position)
            if not 0 <= size <= min(self.remaining, 512*1024):
                error = BadZipFile('export directory read limit')
                error.container_reason = 'export directory read limit'
                raise error
            self.remaining -= size
        return self.stream.read(size)


@contextmanager
def open_export(source):
    owned = isinstance(source, (str, os.PathLike))
    with (checked_log_path(source).open('rb') if owned else nullcontext(source)) as stream:
        directory = ExportDirectoryReader(stream)
        try:
            archive = ZipFile(directory)
        except BadZipFile as error:
            if hasattr(error, 'container_reason'):
                raise
            # Inspect only the rejected container, on the same handle. Never
            # infer zero-fill from a prefix or rescan a large damaged archive.
            size = stream.seek(0, os.SEEK_END)
            if size == 0:
                error.container_reason = 'empty archive'
            elif 0 < size <= 8 * 1024**2:
                stream.seek(0)
                remaining = size
                while remaining:
                    block = stream.read(min(remaining, 65536))
                    if not block or block.count(0) != len(block):
                        break
                    remaining -= len(block)
                if not remaining and not stream.read(1):
                    error.container_reason = 'all-zero archive'
            raise
        with archive:
            if len(archive.infolist()) > 4096:
                error = BadZipFile('export member count limit')
                error.container_reason = 'export member count limit'
                raise error
            directory.remaining = None
            yield archive


def export_order(path):
    # Export nonce = PID-startTick-ordinal. Compare counters numerically
    # within a timestamp/PID; filenames never establish writer ownership.
    import re
    name = Path(path).name
    match = re.match(r'^(YeManCC-logs-[0-9]{8}-[0-9]{6}-[0-9]{1,10}-)([0-9]{1,20})-([0-9]{1,20})(?![0-9])', name, re.I)
    if match:
        prefix, tick, ordinal = match.groups()
        name = prefix + tick.zfill(20) + '-' + ordinal.zfill(20) + name[match.end():]
    return name.casefold(), path


def latest_exports(paths, limit=None):
    # Only hash same-size candidates. Preserve unreadable inputs for replay's rejection report.
    kept, sizes, digests = [], {}, {}
    for path in sorted(paths, key=export_order, reverse=True):
        if limit is not None and len(kept) >= limit:
            break
        try:
            if isinstance(path, Path):
                checked_log_path(path)
            size = path.stat().st_size
            if size in sizes:
                if size not in digests:
                    digests[size] = set()
                    try:
                        if isinstance(sizes[size], Path):
                            checked_log_path(sizes[size])
                        with sizes[size].open('rb') as stream:
                            digests[size].add(hashlib.file_digest(stream, 'sha256').digest())
                    except OSError:
                        # Keep the unreadable first path for rejection, but
                        # still compare every readable candidate in its bucket.
                        pass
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


def member_overlap(history, previous):
    # Compare whole members, not just the first eight examples. A match
    # does not prove a common writer or an independent incident count.
    current = history.get('malformedMembers', {})
    for item in current.values():
        item['sameBytesAsPrevious'] = [name for name, digest in previous.items()
                                       if item['sha256'] == digest]
    return {name: item['sha256'] for name, item in current.items()}


def malformed_overlap(history, previous, recent=None):
    # At most eight examples per export. This compares retained evidence, not
    # incidents or writer ownership; never suppress a malformed row.
    current = Counter()
    roles = {}
    for item in history.get('malformedContext', ()):
        before, after = item['before'], item['after']
        if item['scope'] == 'unknown' and before and after:
            key = (item['utf8LineSha256'], before['pid'], before['birth'],
                   after['pid'], after['birth'], before['utf8LineSha256'], after['utf8LineSha256'])
            current[key] += 1
            roles.setdefault(key,set()).add(item['member'])
    # Compare distinct three-line contexts, not whole files. A log can grow
    # before rotation and still carry the same broken row into the next ZIP.
    if recent is not None and current:
        history['malformedContextOverlap'] = dict(
            distinctExamples=len(current), matchedEarlier=sum(k in recent for k in current),
            activeToRotated=sum('monitor-detail.log.1' in names and
                'monitor-detail.log' in recent.get(k,()) for k,names in roles.items()),
            windowLimit=256)
        for key,names in roles.items():
            recent.pop(key,None)
            recent[key] = names
            if len(recent)>256:
                del recent[next(iter(recent))]
    if current and previous:
        history['malformedExamplesMatchingPreviousContext'] = sum((previous & current).values())
    return current


def rejection(path, error):
    report = dict(rejected=True, archive=getattr(path, 'name', 'memory'),
                  error=type(error).__name__)
    if isinstance(error, BadZipFile) and hasattr(error, 'container_reason'):
        report['reason'] = error.container_reason
    if isinstance(error, ValueError) and str(error) in ('missing export identity', 'missing session export identity',
                                                'oversize log row', 'oversize Host cost row', 'duplicate JSON field',
                                                'ambiguous or encrypted log member', 'unsupported log compression',
                                                'invalid compressed log size', 'unexpected Host cost log size or duplicate',
                                                'invalid SDK witness scope', 'invalid SDK witness coverage',
                                                'invalid SDK host status', 'invalid export operation',
                                                'invalid host window identity', 'unsupported host window version', 'invalid native pad flow', 'invalid native pad withdrawal', 'invalid input queue receipt', 'invalid input capture IO receipt',
                                                        'invalid touchpad consumer evidence'):
        report['reason'] = str(error)
        if report['reason'] == 'missing session export identity' and hasattr(error, 'pad_diagnostic'):
            report['unboundPadDiagnostic'] = error.pad_diagnostic
    return report


def replay(paths, monitor_only=None, *, win5=False, sdk_replay=False):
    gap_starts, gap_views, file_windows = {}, {}, {}
    writers, histories, host_history = {}, {}, {}
    # Preflight writer and Host identities for finite disk batches. Keep streams single-pass.
    preflight_failures = {}
    planned = host_plan = None
    if isinstance(paths, (list, tuple)) and len(paths) > 1 and all(isinstance(p, Path) for p in paths):
        planned = []
        host_plan = None if monitor_only else []
        for path in paths:
            writer, hosts = None, set()
            try:
                with open_export(path) as archive:
                    writer = export_identity(archive)[2]
                    if host_plan is not None:
                        hosts = session_hosts(archive)
            except (BadZipFile, CompressionError, EOFError, OSError, ValueError, KeyError,
                    TypeError, AttributeError, RuntimeError) as error:
                # No writer means no history was reserved. Preserve the original
                # failure without holding tracebacks or rereading a damaged ZIP.
                # Host-only failures still need full replay for diagnostics.
                if writer is None:
                    preflight_failures[len(planned)] = rejection(path, error)
            planned.append(writer)
            if host_plan is not None:
                host_plan.append(hosts)
    host_remaining = Counter(host for group in (host_plan or ()) for host in group)
    remaining = Counter(writer for writer in (planned or ()) if writer is not None)
    previous_unmatched = None
    recent_issues = {}
    previous_issues = Counter()
    previous_members = {}
    for index, path in enumerate(paths):
        if index in preflight_failures:
            previous_unmatched = None
            previous_issues.clear()
            previous_members.clear()
            yield preflight_failures.pop(index)
            continue
        unmatched = None if monitor_only else UnmatchedHostRows(previous_unmatched)
        try:
            with open_export(path) as archive:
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
                    monitor_file_progress(history,identity[1],writer,file_windows)
        except (BadZipFile, CompressionError, EOFError, OSError, ValueError, KeyError,
                StopIteration, TypeError, AttributeError, RuntimeError, subprocess.SubprocessError) as error:
            report = rejection(path, error)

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
                file_windows.pop(writer,None)
                writers.pop(writer, None)
        if host_plan is not None:
            expired = set()
            for host in host_plan[index]:
                host_remaining[host] -= 1
                if not host_remaining[host]:
                    expired.add(host)
            if expired:
                retire_host_history(host_history, expired)
        history = report.get('fpsHistory', {})
        previous_issues = malformed_overlap(history, previous_issues, recent_issues)
        previous_members = member_overlap(history, previous_members)
        yield report


def nested_monitor(outer):
    # One level only. Ignore screenshots and reject ambiguous or oversized input.
    with open_export(outer) as z:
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
    if args.latest is not None and args.latest < 1:
        parser.error('--latest must be positive')
    other = LOG_ROOT / '\u5176\u4ed6'
    try:
        if args.monitor_only == 'Lenovo-unresolved':
            paths = [nested_monitor(other / '\u8054\u60f3legiongo.zip')]
        else:
            root = LOG_ROOT / ('Win5' if args.win5 else args.monitor_only or 'SD')
            pattern = 'YeManCC-logs-*.zip'
            if args.monitor_only in ('MSI-A8', 'MSI-C8'):
                root = other
                pattern = f'YeManCC-logs-*{args.monitor_only[4:]}*.zip'
            paths = latest_exports(checked_log_path(root, folder=True).glob(pattern), args.latest)
    except (BadZipFile, CompressionError, EOFError, OSError, ValueError, RuntimeError) as error:
        parser.error('log input rejected: '+type(error).__name__)
    if not paths:
        raise SystemExit('No exports found')
    failed = False
    ran = 0
    for report in replay(paths, args.monitor_only, win5=args.win5, sdk_replay=args.replay_sdk):
        ran += report.get('sdkPrivateReplay', {}).get('reports', 0)
        failed |= report.get('rejected', False) or bool(report['fpsHistory']['malformedLines'])
        buffer = report.get('fpsHistory',{}).get('bufferEvidenceV1')
        failed |= buffer is not None and buffer.get('status') != 'reported'
        file_evidence = report.get('fpsHistory',{}).get('fileFailureEvidence')
        failed |= file_evidence is not None and file_evidence.get('status') != 'reported'
        checks = (report.get('hostWindows') or {}).get('newSd64ControlChecks', {})
        failed |= bool((report.get('padCostSnapshots') or {}).get('malformedLines'))
        failed |= bool(report.get('inputCaptureBacklog', {}).get('invalidRows'))
        failed |= bool(report.get('inputCaptureBacklog', {}).get('packedEvictionsV1', {}).get('invalidRows'))
        failed |= bool(report.get('inputCaptureBacklog', {}).get('neptuneImu', {}).get('invalidRows'))
        failed |= any(k.startswith(('mismatch-', 'invalid-')) for k in
                      (report.get('padCostSnapshots') or {}).get('cacheComparisons', {}))
        failed |= bool(set(checks) - {'unknown', 'partial', 'matched'})
        print(json.dumps(report))
    if args.replay_sdk and not ran:
        raise SystemExit('No verified SDK arguments replayed')
    raise SystemExit(int(failed))
