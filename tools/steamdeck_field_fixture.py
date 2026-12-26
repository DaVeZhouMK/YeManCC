"""Read Steam Deck snapshots without extraction or device access."""
import argparse
import errno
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


CAPTURE_MEMBERS = ('input-capture.jsonl.prev','input-capture.jsonl',
                   'input-capture.jsonl.1','input-capture.jsonl.previous')
LOG_MEMBER_LIMIT = 8 * 1024**2


def capture_size_warning(entries, name):
    # Directory metadata only: never decompress over-budget controller logs
    # to explain a refusal, and never treat a duplicate as one large member.
    if name not in CAPTURE_MEMBERS or len(entries) != 1:
        return None
    entry = entries[0]
    if entry.orig_filename != name or entry.flag_bits & 1 or entry.file_size <= LOG_MEMBER_LIMIT:
        return None
    return dict(member=name, declaredBytes=entry.file_size, compressedBytes=entry.compress_size,
                limitBytes=LOG_MEMBER_LIMIT, overBy=entry.file_size-LOG_MEMBER_LIMIT,
                contentVerified=False, rotationFailureProven=False)


def checked_member(z, name, *, cost=False):
    if name in ('YeManCC-export-manifest.txt','log-export-availability.json'):
        from ai_log_reader import unique_export_member
        if not unique_export_member(z.infolist(),name):
            raise ValueError('ambiguous or encrypted log member')
    entries = [e for e in z.infolist() if e.filename == name]
    limit = 20 * 1024**2 if cost else LOG_MEMBER_LIMIT
    if not cost and (warning := capture_size_warning(entries,name)):
        error = ValueError(name)
        error.capture_size_warning = warning
        raise error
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


def checked_log_group(z, names):
    # Eager by design: no sibling payload or cache state is touched before
    # all present directory entries pass the same bounded metadata checks.
    present = set(z.namelist())
    return {name: checked_member(z,name) for name in names if name in present}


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


def monitor_utf8_boundary(z, name):
    # Error path only. TextIOWrapper may read ahead and normalize separators;
    # locate the first invalid scalar independently in decompressed bytes.
    import codecs
    decoder = codecs.getincrementaldecoder('utf-8')()
    offset = 0
    with z.open(checked_member(z, name)) as source:
        while True:
            block = source.read(65536)
            buffered = len(decoder.getstate()[0])
            try:
                decoder.decode(block, final=not block)
            except UnicodeDecodeError as exc:
                following = exc.object[exc.end:exc.end+1]
                if following not in (b'\n', b'\r') and not (not block and exc.reason=='unexpected end of data'):
                    return None
                try:
                    exc.object[exc.start:exc.end].decode('utf-8')
                except UnicodeDecodeError as prefix:
                    if prefix.reason == 'unexpected end of data':
                        end = offset - buffered + exc.end
                        return dict(member=name, prefixBytes=exc.end-exc.start,
                                    boundary='newline' if following else 'member-end', causeProven=False,
                                    prefixEndOffsetExclusive=end, aligned4KiB=end % 4096 == 0)
                return None
            if not block:
                return None
            offset += len(block)


def member_lines(z, name, digest=None, *, separators=False):
    # TextIOWrapper handles BOM and CRLF even across read boundaries. Preserve
    # the other splitlines separators without materializing a whole member.
    chunks = []
    size = 0
    with (z.open(checked_member(z, name)) as raw,
          TextIOWrapper(raw if digest is None else BufferedReader(DigestReader(raw, digest)),
                        encoding='utf-8-sig', newline='' if separators else None) as lines):
        carry = ''
        while True:
            try:
                block = lines.read(64*1024)
            except UnicodeDecodeError as exc:
                # Keep strict decoding. Report only an incomplete scalar at
                # a known line boundary, never raw bytes or a guessed writer.
                if name in ('monitor-detail.log', 'monitor-detail.log.1'):
                    boundary = monitor_utf8_boundary(z, name)
                    if boundary is not None:
                        exc.monitor_boundary = boundary
                raise
            if not block and not carry:
                break
            # A raw CR at a chunk boundary may be half of CRLF.
            defer = block.endswith('\r')
            block = carry + block
            carry = '\r' if defer else ''
            if defer:
                block = block[:-1]
            for part in block.splitlines(keepends=True):
                complete = part[-1] in '\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029'
                ending = ('\r\n' if part.endswith('\r\n') else part[-1]) if complete else ''
                text = part[:-len(ending)] if complete else part
                # A complete short row fits even at four UTF-8 bytes per
                # character. Only count exact bytes for fragmented/long rows.
                if complete and not chunks and len(text) <= MAX_LOG_ROW_BYTES // 4:
                    yield (text, ending) if separators else text
                    continue
                size += len(text) if text.isascii() else len(text.encode('utf-8'))
                if size > MAX_LOG_ROW_BYTES:
                    raise ValueError('oversize log row')
                chunks.append(text)
                if complete:
                    text = ''.join(chunks)
                    chunks.clear()
                    size = 0
                    yield (text, ending) if separators else text
        if chunks:
            text = ''.join(chunks)
            yield (text, '') if separators else text


def no_request_stage(row):
    from ai_log_reader import mouse_isolation_snapshot
    if (row.get('desktopIsolationTrialSupported') is not True or row.get('backend') != 'ymcc'
            or row.get('desktopInputPending') is not True or 'desktopIsolationRequestInput' not in row
            or row['desktopIsolationRequestInput'] is not None):
        return None
    if mouse_isolation_snapshot(row)!='no-request':
        return 'UNQUALIFIED'
    if 'desktopMouseNoRequestStageV1' not in row:
        return 'NOT_RECORDED'
    stage = row['desktopMouseNoRequestStageV1']
    return stage if stage in ('mode-off', 'external-priority-owner', 'power-not-ready', 'virtual-persona',
                              'retry-route-not-ready', 'initial-route-not-ready', 'admission-changed', 'waiting',
                              'request-context-changed', 'power-context-changed', 'policy-context-changed',
                              'request-replaced', 'source-binding-changed') else 'UNQUALIFIED'


_MOUSE_POLICY_REASONS = (
    'steamdeck_managed','manual_off','desktop_virtual_controller_active','ymcc_foreground_paused',
    'physical_steamdeck','power_not_ready','xbox_fse_active','desktop_exclusive_input_lost',
    'desktop_input_owner_unconfirmed','game_library_foreground','mouse_blacklist_foreground','manual_on',
    'game_foreground','foreground_process_starting','mouse_whitelist_foreground','desktop_foreground',
    'emulator_foreground','game_classification_unconfirmed','desktop_surface_required',
    'foreground_unconfirmed','mouse_rules_unavailable','non_game_foreground','foreground_classification_unconfirmed')


def mouse_context_summary(rows, writer, seen):
    from log_lane_audit import mouse_pending_request_projection
    from ai_log_reader import mouse_isolation_snapshot, mouse_observer_identity, mouse_publication_digest
    records = {}
    added = {}
    for row in rows:
        if row.get('event')!='mouse-mode-context' or not matches_writer(row,writer,'pid'):
            continue
        seq, power = row.get('sequence'), row.get('powerGeneration')
        if not positive_u64(seq) or not positive_u64(power):
            continue
        key = (*writer, 'mouse-context', power, seq)
        digest = mouse_publication_digest(row)
        if seen.get(key, added.get(key, digest)) != digest:
            raise ValueError('conflicting mouse context')
        if key in records:
            continue
        if key not in seen:
            added[key] = digest
        # recovery_history has already restricted rows to the exact Native
        # writer. Require a typed receipt, not just two matching numbers.
        projection = mouse_pending_request_projection(row, 'export-writer')
        identity, stamp = projection or ('request-identity-unreported', {})
        isolation = mouse_isolation_snapshot(row)
        relation = mouse_observer_identity(row,stamp,isolation)
        observer = relation
        request = stamp.get('requestSequence')
        if request is not None and stamp['requestPowerGeneration'] != power:
            identity, request = 'different-request-power', None
        stage = no_request_stage(row)
        if stage is not None and 'desktopMouseNoRequestStageV1' in row and identity!='no-request-attached':
            stage='UNQUALIFIED'
        value = tuple(row.get(k) for k in ('mode', 'policyReason', 'foregroundCategory', 'requestedOn',
                                          'on', 'reason', 'time', 'desktopInputPending')) + (request, stage, identity, observer)
        records[key] = value
    counts, next_rows = Counter(), Counter()
    requests = set()
    adjacent_losses = []
    new_losses = []
    no_request = Counter()
    waiting_outcomes = Counter()
    pending = None
    for key in sorted(records):
        mode, policy, category, requested, on, reason, _, desktop_pending, request, stage, identity, observer = records[key]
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
    identities = Counter()
    observers = Counter()
    for key, value in records.items():
        mode, policy, category, requested, on, reason, _, desktop_pending, request, stage, identity, observer = value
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
            if desktop_pending is not True:
                counts['pendingReasonUnconfirmed'] += 1
                continue
            counts['waiting'] += 1
            identities[identity] += 1
            observers[observer] += 1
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
                next_rows[following[1] if following[1] in _MOUSE_POLICY_REASONS else 'unknown'] += 1
    return dict(exportRows=len(records), newRows=len(added), exportAuto=counts,
                autoPendingIdentityV1=identities,
                autoPendingObserverV1=observers,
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
    for name in checked_log_group(z, ('native-lifecycle.log.1', 'native-lifecycle.log')):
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
    # A superseded demand is not a scheduled retry. Only link validated pairs
    # within this export; a later completion does not prove display recovery.
    by_id = {(i['recoveryAttemptId'], i['powerGeneration']): i for i in intervals}
    for key, item in by_id.items():
        if not (item.get('powerChanged') is False and item.get('demandChanged') is True
                and item.get('powerReadyAtDiscard') is True and item['terminal'] == 'hwinfo-management-failed'):
            continue
        attempt, power = key
        _, ends, actions = groups[key]
        action = actions[0]
        next_key = (attempt+1, power)
        if next_key not in by_id or ends[0].get('recoveryDemandGeneration') != action['completedDemandGeneration']:
            continue
        following = by_id[next_key]
        next_demand = groups[next_key][1][0].get('recoveryDemandGeneration')
        if type(next_demand) is not int or next_demand != action['demandGeneration']:
            continue
        try:
            gap = datetime.fromisoformat(following['queuedAt']) - datetime.fromisoformat(action['time'])
        except (TypeError, ValueError):
            continue
        if gap.days >= 0:
            item['nextDemandObservation'] = dict(attempt=attempt+1, demand=next_demand,
                discardToQueueWallMs=round(gap.total_seconds()*1000), terminal=following['terminal'])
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


def monitor_capture_window(doc, join, op):
    # Dispatch and commandStarted share GetTickCount64. This bounds runCapture,
    # not child lifetime, handle ownership or the instant of the rename syscall.
    diag = doc.get('windowsSleepDiagnostics')
    if not isinstance(diag, dict) or diag.get('querySuppressed', False) is not False:
        return None
    admission, phases, query = (diag.get(k) for k in ('queryAdmissionTiming', 'queryPhaseElapsedMs', 'query'))
    if (not all(isinstance(v, dict) for v in (admission, phases, query))
            or type(admission.get('schema')) is not int or admission['schema'] != 1
            or query.get('ran') is not True):
        return None
    try:
        # The async worker can start during earlier file discovery.
        export_start = export_number(op.get('startedTickMs'))
        dispatch = export_number(admission.get('queryDispatchTickMs'))
    except ValueError:
        return None
    prep, duration, elapsed = phases.get('preparation'), phases.get('captureCall'), query.get('elapsedMs')
    if any(type(v) is not int or not 0 <= v < 2**64 for v in (prep, duration, elapsed)):
        return None
    begin = dispatch + prep
    end = begin + duration
    if (not duration or prep + duration > elapsed or dispatch < export_start
            or end > join['endTick']):
        return None
    window = dict(beginTick=begin, endTick=end)
    # Setup and loop are consecutive subintervals of the measured call.
    # Unassigned milliseconds can fall on either side. Intersect every
    # possible placement rather than treating dispatch as the loop start.
    setup, loop = phases.get('setupThroughResume'), phases.get('captureLoop')
    if (type(setup) is int and type(loop) is int and setup >= 0 and loop > 0
            and setup + loop <= duration and end - loop < begin + setup + loop):
        window['loopInterior'] = dict(latestStartTick=end-loop, earliestEndTick=begin+setup+loop,
                                      unallocatedMs=duration-setup-loop)
    # Do not infer the mode from today's device routing for an older export.
    mode = diag.get('queryLaunchMode')
    if mode in ('detached-process', 'no-window'):
        window['reportedLaunchMode'] = mode
    return window


def monitor_file_evidence(doc, op):
    monitor = doc.get('monitorDetail') if isinstance(doc,dict) else None
    if not isinstance(monitor,dict) or 'fileFailureEvidence' not in monitor:
        return None
    if op is None or not same_typed_evidence(doc.get('exportOperation'),op):
        return dict(status='unbound')
    from ai_log_reader import monitor_file_counters
    result = monitor_file_counters(monitor)
    if result['status'] != 'reported':
        return result
    join = monitor_join_window(doc,op)
    if join:
        capture = monitor_capture_window(doc, join, op)
        if capture:
            join['captureCall'] = capture
        result['reportJoinWindow'] = join
    phase = rename_phase_context(doc.get('priorOrdinaryExportTerminal'),op,result)
    if phase:
        result['priorExportPhase'] = phase
    return result


def monitor_queue_progress(history, writer, previous):
    # The counters belong to the process, not a relay generation or ZIP.
    # Measure only newly covered counter span, including out-of-order exports.
    # Neither an initial nonzero value nor a repeated range is a new incident.
    ranges = history.get('exportQueueObservations', {}).get('cumulativeRanges', {})
    if not ranges:
        return
    prior = previous.setdefault(writer, {})
    result = {}
    for field, observed in ranges.items():
        lo, hi = observed['minSeen'], observed['maxSeen']
        old = prior.get(field)
        low, high = (lo, hi) if old is None else (min(old[0], lo), max(old[1], hi))
        prior[field] = (low, high)
        result[field] = dict(minSeen=low, maxSeen=high, span=high-low,
                             addedSpan=high-low-(0 if old is None else old[1]-old[0]))
    history['writerQueueProgress'] = result


def monitor_file_progress(history, op, writer, previous):
    evidence = history.get('fileFailureEvidence')
    if not evidence or evidence['status'] != 'reported':
        return
    ordinal = export_number(op.get('ordinal',op['id'].rpartition('-')[2]))
    start = export_number(op['startedTickMs'])
    from ai_log_reader import monitor_file_window
    prior = previous.get(writer)
    window = monitor_file_window(evidence,ordinal,start,writer,previous)
    # monitor_file_window joins only the exact prior operation and strict
    # interior attempt ticks. Never substitute the current query's mode.
    if prior and window.get('priorCaptureCall'):
        call = (prior[3] or {}).get('captureCall') or {}
        mode = call.get('reportedLaunchMode')
        interior = call.get('loopInterior')
        if interior:
            inside = [key for key in window['priorCaptureCall']
                      if interior['latestStartTick'] < evidence[key]['tick'] < interior['earliestEndTick']]
            if inside:
                window['priorCaptureLoopInterior'] = dict(attempts=sorted(inside),
                    unallocatedMs=interior['unallocatedMs'], childLifetimeProven=False, handleOwnerProven=False)
        if mode in ('detached-process', 'no-window'):
            window['priorCaptureReportedLaunchMode'] = mode
    history['fileProgress'] = window
    delta = window.get('delta') or {}
    if 'droppedIo' not in delta or 'fileFailures' not in delta:
        return
    drops, failures = delta['droppedIo'], delta['fileFailures']
    if not drops and not failures:
        return
    # Counts are read separately. Compare magnitudes, never infer one event per
    # lost row or that a particular reader remained open between observations.
    relation = ('more-drops' if drops > failures else
                'more-file-failures' if failures > drops else 'equal-positive')
    pair = dict(relation=relation, droppedRows=drops, fileFailures=failures,
                adjacentExports=ordinal==window['previousOrdinal']+1,
                atomicSnapshot=False, causeProven=False)
    window['queueFileComparison'] = pair
    # First/last belong to the whole writer lifetime, not the export interval.
    # Only use both when the earlier counter was zero and both fall inside
    # the bracket of export start ticks. Missing middle events remain unknown.
    offsets = window.get('renameAttemptMsFromPreviousStart', {})
    if (failures >= 2 and failures == evidence.get('fileFailures')
            and all(evidence.get(k, {}).get('renameSharingViolation') is True for k in ('first', 'last'))
            and 0 < offsets.get('first', 0) < offsets.get('last', 0) < window['exportStartGapMs']):
        pair['sharingRenameEndpoints'] = dict(
            elapsedMs=offsets['last']-offsets['first'],
            bothInsidePriorCaptureCall=all(k in window.get('priorCaptureCall', {}) for k in ('first','last')),
            intermediateErrorsProven=False, continuousHandleProven=False)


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


def _export_receipts(z):
    # One bounded cache per inspect call, never shared across archives.
    from functools import lru_cache
    from ai_log_reader import unique_export_member
    @lru_cache(maxsize=2)
    def read(name):
        if name not in z.namelist():
            return 'missing',None
        try:
            if not unique_export_member(z.infolist(),name):
                raise ValueError('ambiguous or encrypted log member')
            value=field_json(member(z,name))
        except (ValueError,RecursionError):
            if name!='log-export-snapshot.json':
                raise
            return 'unreadable',None
        return ('read',value) if isinstance(value,dict) else ('invalid',None)
    return read


def monitor_copy_evidence(z, op, counts, *, receipts=None):
    # Compare only the stage and ZIP, without inferring when a line was damaged.
    state,snapshot=(receipts or _export_receipts(z))('log-export-snapshot.json')
    if state!='read':
        return {'status':state}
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


def pm_target_counts(pm):
    # failedOrLost, windowMismatch and tooOld can overlap. Their sum only bounds the union.
    values = tuple(pm.get(k) for k in ('gameEvents', 'failedOrLost', 'windowMismatch', 'tooOld'))
    if any(v is not None and (type(v) is not int or not 0 <= v < 2**64) for v in values):
        return 'invalid'
    total = values[0]
    if total is not None and any(v is not None and v > total for v in values[1:]):
        return 'invalid'
    return values


def pm_unflagged_bounds(counts):
    # Counts describe event observations per sample, not unique frames or display eligibility.
    if counts == 'invalid' or None in counts:
        return None
    total, *flags = counts
    return max(0, total - sum(flags)), total - max(flags)


def pm_chain_evidence(pm):
    # gameChain is the selection result, not a per-event SwapChainAddress.
    return tuple(v if v is None or type(v) is int else 'invalid'
                 for v in (pm.get('zeroChain'), pm.get('hasDisplayPoints')))


def pm_chain_bounds(counts, evidence):
    if counts == 'invalid':
        return 'invalid'
    total = counts[0]
    zero, points = evidence
    if any(v is not None and (type(v) is not int or not 0 <= v < 2**64 or
                              (total is not None and v > total)) for v in evidence):
        return 'invalid'
    if None in counts or None in evidence:
        return 'unknown'
    # Nonempty Displayed does not prove a valid scanout, timing, or selection.
    return pm_unflagged_bounds((*counts, zero, total - points))


def pm_target_bucket(counts):
    if counts == 'invalid':
        return 'invalid'
    total, failed = counts[:2]
    if total is None:
        return 'unknown'
    if not total:
        return 'zeroEvents'
    if failed is None:
        return 'eventsFailureUnknown'
    return 'allFailedOrLost' if failed == total else 'notAllFailedOrLost'


def fps_history(z, writer, snap, prior, intervals=(), resume=(), operation=None, *, pending=None, receipts=None):
    fields = ('session', 'relayEpoch', 'generation', 'seq')
    target = tuple(snap.get(k) for k in fields)
    # Per-writer cumulative readings, not event counts. Repeated exports and
    # overlapping rotations must never cause the same backlog to be summed.
    queue_ranges = {}
    queue_rows = Counter()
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
    for name in checked_log_group(z, ('monitor-detail.log.1', 'monitor-detail.log')):
        last_invalid = False
        counted = counts_by_member[name] = dict(validJsonRows=0,invalidJsonRows=0)
        current_writer = None
        pending_left = None
        # Store lengths only. Require an observed single LF per intact
        # row, never physical ZIP offsets or the identity of the torn writer.
        preceding = []
        digest, prior_count = hashlib.sha256(), malformed
        ending = ''
        for number, (line, next_ending) in enumerate(member_lines(z, name, digest, separators=True), 1):
            prior_ending, ending = ending, next_ending
            left, pending_left = pending_left, None
            prior_writer, current_writer = current_writer, None
            if prior_writer is None or prior_ending != '\n':
                preceding.clear()
            else:
                if preceding and preceding[-1][0] != prior_writer[:2]:
                    preceding.clear()
                text = prior_writer[2]
                preceding.append((prior_writer[:2], 1 + (len(text) if text.isascii() else len(text.encode('utf-8')))))
                if len(preceding) > 3:
                    preceding.pop(0)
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
                if malformed <= 8:
                    size = examples[-1]['utf8Bytes']
                    aligned = [dict(precedingRows=0, bytes=size)] if size and size % 4096 == 0 else []
                    for n, (_, length) in enumerate(reversed(preceding), 1):
                        size += length
                        if size % 4096 == 0:
                            aligned.append(dict(precedingRows=n, bytes=size))
                    issue_context[-1]['utf8Lf4KiBModel'] = dict(
                        rowsChecked=len(preceding), matches=aligned, causeProven=False)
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
            pm = row.get('presentMon')
            pm_state = pm.get('state') if isinstance(pm, dict) else None
            if not isinstance(pm_state, str) or not 0 < len(pm_state) <= 64:
                pm_state = None
            disabled = evidence.get('state') == 'disabled-by-design' and pair == (None, None)
            state = (pair, data.get('fpsActive'), producer.get('healthy'), data.get('hwDown'),
                     producer.get('readable'), at, fps_packet(packet),
                     fps_packet(packet, 'fps1'), poll,
                     selected_row_availability(evidence) if pair == ('foreign-target', 'foreign-target') else None,
                     disabled, pm_state, pm_target_counts(pm) if pm_state == "no-target-events" else None,
                     pm_chain_evidence(pm) if pm_state == "no-target-events" else None)
            if any(x is not None and type(x) is not bool for x in state[1:5]):
                record_issue('invalid-health-flags')
                continue
            counters = row.get('diagnosticCounters')
            if not isinstance(counters, dict):
                queue_rows['invalid' if 'diagnosticCounters' in row else 'missing'] += 1
            else:
                quality = 'complete'
                for field in ('droppedIo', 'fileFailures', 'rotations', 'droppedQueueFull', 'droppedBusy', 'droppedGate'):
                    if field not in counters:
                        if quality == 'complete':
                            quality = 'partial'
                        continue
                    value = counters[field]
                    if type(value) is not int or not 0 <= value < 2**64:
                        quality = 'invalid'
                        continue
                    span = queue_ranges.setdefault(field, dict(minSeen=value, maxSeen=value))
                    span['minSeen'] = min(value, span['minSeen'])
                    span['maxSeen'] = max(value, span['maxSeen'])
                queue_rows[quality] += 1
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
    pm_bounds, pm_chain = Counter(), Counter()
    pm_active, pm_absent, pm_target = Counter(), Counter(), Counter()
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
                if state[11] is not None:
                    pm_active[state[11]] += 1
                    if state[12] is not None:
                        pm_target[pm_target_bucket(state[12])] += 1
                        chain = pm_chain_bounds(state[12], state[13])
                        if isinstance(chain, str):
                            pm_chain[chain] += 1
                        else:
                            pm_chain['boundedSamples'] += 1
                            pm_chain['minObservations'] += chain[0]
                            pm_chain['maxObservations'] += chain[1]
                        bounds = pm_unflagged_bounds(state[12])
                        if bounds is None:
                            pm_bounds['excludedSamples'] += 1
                        else:
                            lower, upper = bounds
                            pm_bounds['boundedSamples'] += 1
                            pm_bounds['minObservations'] += lower
                            pm_bounds['maxObservations'] += upper
                            pm_bounds['samplesWithGuaranteedUnflagged'] += int(lower > 0)
                    if current == 'absent':
                        pm_absent[state[11]] += 1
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
            if state[10]:
                counts["hwinfoDisabledByDesign"] += 1
            elif None in pair:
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
                   exportQueueObservations=dict(snapshotRows=queue_rows, cumulativeRanges=queue_ranges),
                   newActiveNoTargetNonzeroChainWithPoints=pm_chain,
                   newActiveNoTargetUnflaggedBounds=pm_bounds,
                   newActiveNoTargetEventSamples=pm_target,
                   newActivePresentMon=pm_active, newAbsentByPresentMon=pm_absent,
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
        receipts=receipts or _export_receipts(z)
        summary['exportStageComparison'] = monitor_copy_evidence(z,operation,counts_by_member,receipts=receipts)
        state,doc=receipts('log-export-availability.json')
        if state=='invalid':
            raise ValueError('invalid log availability')
        if state=='missing':
            doc={}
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
    if io.get('schema') not in ('ymcc.input-capture-log-failures/1','ymcc.input-capture-log-failures/2'):
        return dict(result, status='unsupported-schema')
    from ai_log_reader import capture_io_identity
    identity=capture_io_identity(io,op)
    if identity is None or (identity.get('writerLifetimeKnown') and identity['writerProcessCreation100ns']!=writer[1]):
        raise ValueError(invalid)
    result.update(identity)
    limit = 2**53-1
    stages = ('stream-open-or-tail','stream-not-ready','stream-write','stream-flush',
              'export-flush','export-flush-exception')
    counts = io.get('countsByStage')
    def counter(value):
        return type(value) is int and 0 <= value <= limit
    total = io.get('failureObservations')
    if (type(io.get('writerPid')) is not int or io['writerPid'] != writer[0]
            or io.get('completeHistoryProven') is not False
            or io.get('serializationExceptionsCounted') is not False
            or io.get('scope') != 'current-Native-input-capture-IO-failure-observations;not-lost-row-or-complete-delivery-proof'
            or not counter(io.get('counterLimit')) or io['counterLimit'] != limit
            or not counter(total) or io.get('counterSaturated') is not (total == limit)
            or not isinstance(counts, dict) or set(counts)!=set(stages) or any(not counter(counts.get(k)) for k in stages)
            or min(limit,sum(counts[k] for k in stages)) != total
            or any(type(io.get(k)) is not bool for k in ('streamOpen','streamGood'))):
        raise ValueError(invalid)
    result.update(status='writer-bound' if result['writerLifetimeKnown'] else 'export-operation-only', failureObservations=total,
                  counterSaturated=io['counterSaturated'], countsByStage={k:counts[k] for k in stages},
                  streamOpenAtSnapshot=io['streamOpen'], streamGoodAtSnapshot=io['streamGood'])
    # Match the Native observation counters, not the last flush or the
    # last rotation. A subsequent good stream does not erase either end.
    if 'first' not in io and 'last' not in io:
        result['failureWitnessesV1']=dict(state='unreported')
    elif 'first' not in io or 'last' not in io:
        raise ValueError(invalid)
    elif not total:
        if io['first'] is not None or io['last'] is not None:
            raise ValueError(invalid)
        result['failureWitnessesV1']=dict(state='no-recorded-failures')
    else:
        ends={}
        for name in ('first','last'):
            item=io[name]
            if (not isinstance(item,dict) or item.get('stage') not in stages or not counts[item['stage']]
                    or type(item.get('tickMs')) is not int or not 0<=item['tickMs']<2**64):
                raise ValueError(invalid)
            ends[name]=dict(stage=item['stage'],tickMs=item['tickMs'])
        first,last=ends['first'],ends['last']
        if (first['tickMs']>last['tickMs'] or (total==1 and first!=last)
                or (total>1 and first['stage']==last['stage'] and counts[first['stage']]<2)):
            raise ValueError(invalid)
        result['failureWitnessesV1']=dict(state='reported',**ends)
    if 'rotationV1' in io:
        from ai_log_reader import capture_rotation_evidence, capture_rotation_summary
        rotation=io['rotationV1']
        if not isinstance(rotation,dict):
            raise ValueError(invalid)
        # Legacy snapshots may omit the optional witness. Do not invent
        # an error stage or claim a successful retry without evidence.
        if 'lastFailure' not in rotation and (rotation.get('closeFailures') or rotation.get('replaceFailures')):
            keys=('replaced','closeFailures','replaceFailures')
            if (not all(counter(rotation.get(k)) for k in keys) or type(rotation.get('lastAttemptFailed')) is not bool
                    or not (rotation['lastAttemptFailed'] or rotation['replaced'])):
                raise ValueError(invalid)
            result['rotation']=dict(state='failure-witness-unreported',lastAttemptFailed=rotation['lastAttemptFailed'],
                                    **{k:rotation[k] for k in keys})
        else:
            view=capture_rotation_evidence({'lastFailure':None,**rotation},limit)
            if view['state']=='unqualified':
                raise ValueError(invalid)
            result['rotation']=capture_rotation_summary(view)
    if 'rotationRetryV1' in io:
        from ai_log_reader import capture_rotation_evidence, capture_rotation_retry
        result['rotationRetryV1']=capture_rotation_retry(io['rotationRetryV1'],
            capture_rotation_evidence(io.get('rotationV1'),limit),limit)
    if isinstance(op,dict) and isinstance(op.get('startedTickMs'),str):
        from ai_log_reader import capture_rotation_timing
        stamp=op['startedTickMs']
        if 0<len(stamp)<=20 and stamp.isascii() and stamp.isdecimal() and str(int(stamp))==stamp:
            capture_rotation_timing(result,int(stamp))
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


def domain_activity_snapshot(doc, writer, op, *, archive=None, receipts=None, backlog=None):
    from ai_log_reader import export_operation_record
    from measure_log_zip_delta import field_inventory_schema_valid, field_virtual_buffer_evidence
    if (not field_inventory_schema_valid(doc, 'discovery-before-snapshot-not-packed-byte-proof')
            or not same_typed_evidence(doc.get('exportOperation'), op)
            or export_operation_record(doc)['state'] != 'reported-process-operation'
            or (op.get('writerPid'), op.get('writerProcessCreation100ns')) != writer):
        return dict(state='operation-unverified')
    view = field_virtual_buffer_evidence(doc, dict(state='selected'), op, include_gyro=True)
    if view['wrapperState'] != 'recognized' or view['exportPidMatch'] is not True:
        return dict(state='writer-unverified')
    clock = view['domainSnapshotClockV1']
    if clock['state'] != 'reported':
        return dict(state='clock-unverified')
    if backlog is not None and archive is not None:
        from measure_log_zip_delta import checked_writer_openings
        state,staged=(receipts or _export_receipts(archive))('log-export-snapshot.json')
        if state=='read':
            _,openings=checked_writer_openings(archive.infolist(),(),view,doc,staged,op)
            if openings:
                for slot in view['slots']:
                    opening=openings.get(slot['file'],{})
                    if opening.get('state')=='reported':
                        opening['acceptedAtSourceOpen']=(slot['appendActivityV1']['streamAcceptedLines']
                                                         +opening['additionalStreamAcceptedLines'])
                backlog['domainSourceOpenV1']=dict(byMember=openings,
                    scope='Within this export only, from availability to each locked active source open. '
                          'Not the cross-export domainActivityV1 interval. Rotation attempts do not prove '
                          'replacement, retained lines, delivery or device activity.')
    slots = {}
    for slot in view['slots']:
        name = slot['file']
        if slot['selectionStatus'] != 'selected' or slot['fieldIssues']:
            slots[name] = dict(state='slot-unverified')
        else:
            slots[name] = slot.get('appendActivityV1', dict(state='activity-unreported'))
    from measure_log_zip_delta import writer_health_snapshot
    health={s['file']:current for s in view['slots']
            if (current:=writer_health_snapshot(s,int(clock['tickMs']))) is not None}
    return dict(state='reported', snapshotTickMs=clock['tickMs'], slots=slots,health=health)


def domain_activity_progress(snapshot, op, writer, seen):
    from measure_log_zip_delta import active_delete_snapshot_issue, retained_active_delete_delta
    if snapshot['state'] != 'reported':
        return snapshot, {}
    tick = int(snapshot['snapshotTickMs'])
    ordinal, start = int(op['ordinal']), int(op['startedTickMs'])
    from measure_log_zip_delta import writer_health_progress
    health,updates=writer_health_progress(snapshot.get('health',{}),op,writer,seen)
    slots={}
    for name, current in snapshot['slots'].items():
        key = (*writer, 'domain-activity', name)
        previous = seen.get(key)
        issue = active_delete_snapshot_issue(current)
        if issue:
            slots[name] = dict(state=current['state'] if current['state'] != 'reported' else issue)
            continue
        row = slots[name] = dict(state='initial', acceptedAtSnapshot=current['streamAcceptedLines'],
                                 activeDeletesAtSnapshot=current['activeFileDeletesV1']['count'])
        if previous is not None:
            old_ordinal, old_start, old_tick, prior = previous
            row['baselineOrdinal'] = old_ordinal
            if ordinal <= old_ordinal or start <= old_start:
                row['state'] = 'repeat-or-older'
                continue
            change = retained_active_delete_delta(prior, current,
                'reported-increasing' if tick > old_tick else 'not-increasing')
            row.update(change)
            if change['state'] != 'reported':
                continue
            row['baselineTickMs'] = str(old_tick)
        updates[key] = ordinal, start, tick, current
    return dict(state='reported', snapshotTickMs=str(tick), slots=slots,healthByMemberV1=health,
                scope='Process-local writer snapshots per lane. Health compares availability snapshots, '
                      'not source opens. Pending rows are not failures. Rotation callbacks and failure '
                      'observations can overlap; never sum them. Active deletes exclude backups. '
                      'Accepted lines are not durable rows, device samples or action-window counts.'), updates


def capture_queue_snapshot(z, writer, op, *, backlog=None, receipts=None):
    receipts=receipts or _export_receipts(z)
    state,doc=receipts('log-export-availability.json')
    if state=='missing':
        return None
    error = 'invalid input queue receipt'
    if not isinstance(doc, dict):
        raise ValueError(error)
    if backlog is not None:
        backlog['ioSnapshot'] = capture_io_evidence(doc, writer, op)
        if 'bufferedNativeLogEvidence' in doc:
            backlog['domainActivitySnapshotV1'] = domain_activity_snapshot(
                doc,writer,op,archive=z,receipts=receipts,backlog=backlog)
        if isinstance(op,dict) and same_typed_evidence(doc.get('exportOperation'), op):
            join = monitor_join_window(doc, op)
            window = monitor_capture_window(doc, join, op) if join else None
            if window:
                backlog['diagnosticCaptureCall'] = window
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
            or q['snapshotTickMs'] < export_number(op['startedTickMs'])
            or (q['queuedRows'] and not q['pendingSignal'])
            or type(q.get('drainCounterSaturated')) is not bool):
        raise ValueError(error)
    from ai_log_reader import capture_drain_problems, capture_detail_gates
    if capture_drain_problems(q):
        raise ValueError(error)
    if 'gyroStatusDueV1' in q:
        due=q['gyroStatusDueV1']
        if type(due) is not int or not 0<=due<=limit:
            raise ValueError(error)
    if 'sensorDetailEnabledV1' in q:
        if type(q['sensorDetailEnabledV1']) is not bool:
            raise ValueError(error)
    if 'neptunePackingV1' in q:
        packing = q['neptunePackingV1']
        if (not isinstance(packing,dict) or set(packing) != {'queuedSlots','foldedOffers'} or
                any(type(v) is not int or not 0 <= v <= limit for v in packing.values()) or
                packing['foldedOffers'] > 15*packing['queuedSlots']):
            raise ValueError(error)
    if 'neptuneExtraCopiesDroppedV1' in q:
        extra = q['neptuneExtraCopiesDroppedV1']
        if type(extra) is not int or not 0 <= extra <= min(limit,15*q['evictionsSinceLastDrainOrReset']):
            raise ValueError(error)
        if 'neptunePackingV1' in q and extra > q['neptunePackingV1']['foldedOffers']:
            raise ValueError(error)
    if 'neptuneTailCopiesV1' in q:
        from ai_log_reader import valid_neptune_tail
        if not valid_neptune_tail(q):
            raise ValueError(error)
    for group, fields in (
            ('drainFailuresV1', ('append-threw','no-path','not-attempted','stream-flush',
                                 'stream-not-ready','stream-open-or-tail','stream-write')),
            ('queueClearV1', ('clears','queuedEvictionsRemoved','queuedRowsRemoved',
                              'takenDropNoticesSkipped','takenRowsSkipped'))):
        if group not in q:
            continue
        values = q[group]
        if not isinstance(values, dict) or set(values)!=set(fields) or any(type(values.get(key)) is not int
                or not 0 <= values[key] <= limit for key in fields):
            raise ValueError(error)
    from ai_log_reader import capture_outcome_problems, capture_queue_snapshot_fields
    if capture_outcome_problems(q,require_failures=False):
        raise ValueError(error)
    # Use the same allowlist as fast intake and verified joint handoff.
    return dict(status='writer-bound',deviceLossProven=False,completeDeliveryProven=False,
                atomicWithStreamFlushOrFileCopy=False,detailGatesV1=capture_detail_gates(q,doc),
                **capture_queue_snapshot_fields(q))


def capture_marker_history(receipts,op,writer,seen):
    # Keep at most two distinct operation-bound markers for each writer.
    # Return a pending update: a later parse or SDK failure must not commit it.
    key=(*writer,'capture-running-marker')
    markers=seen.get(key,())
    update={}
    if len(markers)<2 and 'schema' in op:
        from log_lane_audit import running_native_record
        state,doc=receipts('log-export-availability.json')
        if state=='read':
            marker=running_native_record(doc,op).get('reportedCompiledMarker')
            if marker and (not markers or markers[0][0]!=marker):
                markers=markers+((marker,int(op['ordinal'])),)
                update[key]=markers
    if len(markers)<2:
        return None,update
    return dict(ordinals=[n for _,n in markers],reportedCompiledMarkers=[m for m,_ in markers],
                scope='First conflicting running markers in accepted replay order. Not disk digests.'),update


def queue_progress(snapshot, op, writer, seen):
    # Retain only scalar baseline data. Never add eviction notices, clear
    # counters, pending rows or append failures to the drain totals.
    if not snapshot or snapshot['status'] != 'writer-bound':
        return None, {}
    from ai_log_reader import capture_queue_progress
    ordinal = export_number(op.get('ordinal', op['id'].rpartition('-')[2]))
    return capture_queue_progress(snapshot,ordinal,writer,seen)


class NeptuneImuFootprint:
    # Per-export diagnostic rows, not unique physical packets or device loss.
    limit = 16384

    def __init__(self):
        self.text = set()
        # One fixed-width six-axis value per bounded report key. A repeated
        # key with different values must never corroborate a selected sample.
        self.reports = {}
        self.sequence_prefixes = Counter()
        from ai_log_reader import NeptuneClockCandidates, NeptuneAxisClocks
        self.clock_candidates = NeptuneClockCandidates(self.limit)
        self.axis_clocks = NeptuneAxisClocks(self.limit)
        self.invalid_axes = set()
        self.axis_conflicts = 0
        # Earliest observed tick and compact source reference per key.
        # Never retain raw input rows or re-open the high-frequency stream.
        self.first_axis = {}
        self.capped = False
        self.rows = self.size = self.duplicate_bytes = self.reused = 0
        self.packed = self.extra = 0
        self.invalid = self.legacy = self.after = 0
        self.all_bytes = self.after_bytes = 0
        self.latest_after = None
        self.crossed = Counter()
        self.crossed_limit = False
        self.first = self.last = None

    def add(self, row, line, end, *, source=None):
        # Physical footprint and the export-start evidence cut differ:
        # post-cut and invalid lines consume space but cannot count as offers.
        data = line.encode('utf-8')
        self.all_bytes += len(data)
        power, raw, captured, tick, age = (row.get(k) for k in
            ('powerGeneration','rawGeneration','capturedAt','t','sampleAgeMs'))
        if not all(type(v) is int and 0 <= v < 2**64 for v in (power,raw,captured,tick,age)) or not (
                captured <= tick and age <= tick-captured):
            self.invalid += 1
            return
        if tick > end:
            self.after += 1
            self.after_bytes += len(data)
            self.latest_after = max(self.latest_after or 0, tick-end)
            # Only an identity lookup. Never promote these later records to
            # the through-start axis index, offer count or candidate set.
            pair = row.get('neptuneRevSeqV1')
            copies = row.get('neptuneCopiesV1')
            if (captured<=end and not self.crossed_limit and isinstance(pair,list) and len(pair)==2
                    and positive_u64(pair[0]) and type(pair[1]) is int and 0<=pair[1]<2**32
                    and ('neptuneCopiesV1' not in row or type(copies) is int and 2<=copies<=16)):
                key = (power,raw,captured,*pair)
                if key not in self.crossed and len(self.crossed)>=self.limit:
                    self.crossed_limit = True
                    self.crossed.clear()
                else:
                    self.crossed[key]+=1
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
        if pair is not None and not self.capped:
            self.clock_candidates.observe((power,raw,captured,*pair),age)
        axes = None
        if 'dps' in row or 'g' in row:
            try:
                from ai_log_reader import neptune_axis_bytes
                axes = neptune_axis_bytes(row)
            except (KeyError,TypeError,ValueError,OverflowError):
                self.invalid += 1
                if pair is not None and not self.capped:
                    bad_key=(power,raw,captured,*pair)
                    if bad_key not in self.invalid_axes and len(self.invalid_axes)>=self.limit:
                        self.capped=True
                    else:
                        self.invalid_axes.add(bad_key)
                return
        self.first = tick if self.first is None else min(self.first,tick)
        self.last = tick if self.last is None else max(self.last,tick)
        self.rows += 1
        self.packed += copies > 1
        self.extra += copies - 1
        self.size += len(data)
        if self.capped:
            return
        text_hash = hashlib.sha256(data)
        digest = text_hash.digest()
        if digest in self.text:
            self.duplicate_bytes += len(data)
        elif len(self.text) == self.limit:
            self.capped = True
            self.text.clear()
            self.reports.clear()
            self.sequence_prefixes.clear()
            self.first_axis.clear()
        else:
            self.text.add(digest)
            if pair is not None:
                key = (power,raw,captured,*pair)
                if axes is not None:
                    self.axis_clocks.observe(key,age,tick)
                    if key not in self.first_axis or tick < self.first_axis[key][0]:
                        ref = None
                        if source is not None:
                            member,number,offset,record = source
                            # Reuse the validated UTF-8 text hash unless decoding
                            # stripped the member's initial BOM. Include LF/CRLF.
                            if offset == 0 and record.startswith(b'\xef\xbb\xbf'):
                                raw_digest = hashlib.sha256(record).digest()
                            else:
                                text_hash.update(record[len(data):])
                                raw_digest = text_hash.digest()
                            ref = member,number,offset,len(record),raw_digest
                        self.first_axis[key] = tick,ref
                if key not in self.reports:
                    self.sequence_prefixes[key[:-1]]+=1
                prior = self.reports.setdefault(key,axes)
                if prior is None:
                    self.reports[key] = axes
                elif axes is not None and prior is not False and prior != axes:
                    self.reports[key] = False
                    self.axis_conflicts += 1
        if pair is not None and not self.capped and len(data) <= 4096:
            return len(data)

    def axis_witness(self,key):
        tick,ref = self.first_axis[key]
        if ref is None:
            return None
        member,number,offset,length,digest = ref
        return dict(member=member,line=number,byteOffset=offset,byteLength=length,
                    rawLineSha256=digest.hex(),observedTick=tick)

    def repeat(self, size, copies):
        # Identical validated text: the report key and clock extrema cannot
        # change. Preserve multiplicity and original UTF-8 byte accounting.
        self.rows += 1
        self.size += size
        self.packed += copies > 1
        self.extra += copies - 1
        self.all_bytes += size
        self.duplicate_bytes += size
        self.reused += 1

    def summary(self):
        crossing = {}
        if self.crossed_limit or self.capped:
            crossing = dict(state='index-limit')
        elif self.crossed:
            crossing = dict(state='counted',rows=sum(self.crossed.values()),keys=len(self.crossed),
                onlyAfterStartKeys=sum(k not in self.reports and k not in self.invalid_axes for k in self.crossed))
        return dict(**({'crossingKeysV1':crossing} if crossing else {}),
                    rows=self.rows, invalidRows=self.invalid, afterExportRows=self.after,
                    writerUtf8BytesExcludingSeparators=self.all_bytes,
                    afterExportUtf8BytesExcludingSeparators=self.after_bytes,
                    invalidRowUtf8BytesExcludingSeparators=self.all_bytes-self.after_bytes-self.size,
                    latestAfterExportStartMs=self.latest_after,
                    adjacentParsesReused=self.reused, packedRows=self.packed,
                    representedOffers=self.rows+self.extra,
                    missingRevSeq=self.legacy, utf8BytesExcludingSeparators=self.size,
                    firstTick=self.first, lastTick=self.last, fingerprintLimitReached=self.capped,
                    distinctLines=None if self.capped else len(self.text),
                    repeatedLineBytes=None if self.capped else self.duplicate_bytes,
                    conflictingAxisKeysObserved=self.axis_conflicts,
                    distinctReportKeys=None if self.capped or self.legacy==self.rows else len(self.reports),
                    hardwarePacketCountProven=False)


def controller_motion_key(row):
    from ai_log_reader import controller_motion_key as parse
    return parse(row)


def motion_axis_state(imu,key,tick):
    if imu.capped:
        return 'indexUnavailable'
    if key in imu.invalid_axes:
        return 'invalidAxes'
    if key not in imu.reports:
        if imu.crossed_limit:
            return 'indexUnavailable'
        return 'captureOnlyAfterStart' if key in imu.crossed else 'noRetainedKey'
    if imu.reports[key] is False:
        return 'conflictingAxes'
    if imu.reports[key] is None:
        return 'missingAxes'
    return 'axesOnlyLater' if imu.first_axis[key][0]>tick else 'matchedWithAxes'


def motion_candidates(imu, projections, counts):
    # Distinct sequences can share one captured millisecond. Even a single
    # retained candidate is not proof of an exact sequence match.
    candidates = Counter()
    # Without a sample sequence every report in this projection is possible.
    # A valid copy must not hide malformed axes, even across file rotation.
    invalid = {key[:4] for key in imu.invalid_axes if key[:4] in projections}
    conflicts, incomplete, differing = set(), set(), set()
    first_axes = {}
    axis_counts = Counter()
    for key, axes in imu.reports.items():
        projection = key[:4]
        if projection not in projections:
            continue
        if axes is False:
            conflicts.add(projection)
        elif axes is None:
            incomplete.add(projection)
        else:
            candidates[projection] += 1
            # Reuse the bounded packed six-axis bytes; no second payload copy.
            if first_axes.setdefault(projection,axes) != axes:
                differing.add(projection)
    for key, n in projections.items():
        label = ('indexUnavailable' if imu.capped else 'invalidAxes' if key in invalid else
                 'indexUnavailable' if not imu.reports else 'conflict' if key in conflicts else
                 'multiple' if candidates[key]>1 else 'single' if candidates[key] else 'none')
        if label not in ('indexUnavailable','invalidAxes','conflict') and key in incomplete:
            label = 'incompleteAxes'
        counts[label] += n
        if label=='multiple':
            axis_counts['different' if key in differing else 'identical'] += n
    return dict(rowsByEvidence=dict(counts),multiSequenceAxes=dict(axis_counts),
                exactSequenceProven=False,gameDeliveryProven=False)


def motion_frame_writer_consistent(row):
    return (type(row.get('formatVersion')) is int and row['formatVersion']==2
            and type(row.get('writerEnvelopeSchema')) is int and row['writerEnvelopeSchema']==1
            and positive_u64(row.get('pid')) and type(row.get('writerPid')) is int
            and row['pid']==row['writerPid'])


def motion_frame_ack(row, example, bindings):
    # This projection lacks target/config. Do not treat an ambiguous binding
    # or the frame's Host ACK as motion admission or game delivery.
    proof = row.get('frameProof')
    receipt = proof.get('hostReceipt') if isinstance(proof,dict) else None
    from ai_log_reader import frame_explicit_failure
    if (frame_explicit_failure(row) or not motion_frame_writer_consistent(row)
            or not isinstance(receipt,dict) or row.get('hostSubmission')!='frame-accepted'
            or row.get('hostActive') is not True or receipt.get('hostAckAccepted') is not True
            or receipt.get('tupleCapturedBeforeRequest') is not True
            or not positive_u64(receipt.get('epoch')) or receipt['epoch']!=example.get('epoch')
            or receipt.get('persona')!=example.get('_persona')
            or not positive_u64(receipt.get('commandSequence')) or not positive_u64(proof.get('sampleSequence'))
            or not positive_u64(receipt.get('receiptCompletedTick'))
            or receipt['receiptCompletedTick']>row['observedTick']
            or not host_text(receipt.get('hostInstanceId'),160)):
        return None
    from ai_log_reader import common_frame_copies_projection
    copies = common_frame_copies_projection(row)
    if copies is not None and copies['state'] != 'restorable':
        return None
    sequence = receipt.get('sampleSequence')
    if copies and 'frameProof' in copies['restoredFields']:
        sequence = copies['restoredFields']['frameProof']['hostReceipt']['sampleSequence']
    if not positive_u64(sequence) or sequence != proof['sampleSequence']:
        return None
    candidates = bindings.get(receipt['hostInstanceId'],())
    projection = (receipt.get('runId'),receipt['hostInstanceId'],receipt['epoch'],
                  receipt['persona'],example['selectedPowerGeneration'],receipt.get('profileIdentity'))
    if sum((b[0],b[1],b[2],b[3],b[5],b[8])==projection for b in candidates)!=1:
        return None
    motion = proof.get('motionPairProofId')
    if 'motionPairProofId' not in proof:
        motion = 'unreported'
    elif not isinstance(motion,str) or not motion:
        motion = 'invalid'
    elif motion not in ('pair-unproven-safe-zero','hc-controller-neptune-hid-v1'):
        motion = 'other'
    neutral = row.get('semanticNeutral')
    return dict(command=receipt['commandSequence'],sample=proof['sampleSequence'],
                receiptCompletedTick=receipt['receiptCompletedTick'],
                semanticNeutral=neutral if type(neutral) is bool else None,motionProof=motion,
                topologyOnly=row.get('frameTopologyOnlyV1') is True, gameDeliveryProven=False)


def selected_frame_read(receipt):
    from ai_log_reader import selected_frame_read as parse
    return parse(receipt)


def _frame_texts(line, terminated):
    # Legacy exports may use non-LF separators between objects. U+0085,
    # U+2028 and U+2029 are also legal data inside JSON strings. Only scan
    # the unusual lines; field_json remains the sole parser of frame values.
    separators = '\r\v\f\x1c\x1d\x1e\x85\u2028\u2029'
    if not any(c in line for c in separators):
        yield line
        return
    quoted = escaped = False
    start = 0
    for i,c in enumerate(line):
        if escaped:
            escaped = False
        elif quoted and c == '\\':
            escaped = True
        elif c == '"':
            quoted = not quoted
        elif not quoted and c in separators:
            yield line[start:i]
            start = i+1
    if terminated or start < len(line):
        yield line[start:]


def _frame_records(z, info):
    offset = ordinal = 0
    for number,(text,raw) in enumerate(_physical_log_records(z,info),1):
        for index,line in enumerate(_frame_texts(text,raw.endswith(b'\n')),1):
            ordinal += 1
            yield ordinal,line,number,index,offset,raw
        offset += len(raw)


def _frame_ref(name,ordinal,line,number,index,offset,raw):
    return dict(member=name,record=ordinal,textSha256=hashlib.sha256(line.encode('utf-8')).hexdigest(),
                line=number,recordInLine=index,byteOffset=offset,byteLength=len(raw),
                rawLineSha256=hashlib.sha256(raw).hexdigest())


def _sdk_witness_key_state(row):
    # Mirror virtualAdaptationFrameReceipt's identity projection. Both copies
    # already passed the Native transport-field filter. Do not emit their text.
    if 'uniqueKey' not in row:
        return 'unreported'
    key=row['uniqueKey']
    if (not isinstance(key,dict) or type(key.get('schema')) is not int or key['schema']!=1
            or key.get('category')!='virtual-sdk-first-witness' or not isinstance(key.get('identity'),dict)):
        return 'invalidStamp'
    identity=key['identity']
    receipt=row['firstSample']['nativeReceiptJson']
    witnesses=sdk_witnesses(receipt)
    expected=[]
    for witness in witnesses:
        sample=witness.get('sample')
        if not isinstance(sample,dict):
            return 'conflict'
        fields=('ordinal','selection','reason','request','targetCreationLifetimeEvidence')
        expected.append(dict(outcome=witness.get('outcome'),**{k:sample[k] for k in fields if k in sample}))
    if not same_typed_evidence(identity.get('sdkWitnesses'),expected):
        return 'conflict'
    if witnesses or 'sdkFirstWitnessCoverage' not in receipt:
        if 'sdkCoverageGap' in identity:
            return 'conflict'
        return 'sample' if witnesses else 'empty'
    coverage=receipt['sdkFirstWitnessCoverage']
    fields=('dropped','emissionFailures','processSampleLimit','replyBudgetDeferralLimit')
    gap={k:coverage[k] for k in fields if k in coverage}
    return 'coverage' if same_typed_evidence(identity.get('sdkCoverageGap'),gap) else 'conflict'


def _sdk_stamp_state(row):
    # FrameStamp is captured before submit; firstSample.source is copied
    # when Native receives the reply. Neither establishes device delivery.
    if 'uniqueKey' not in row:
        return 'unreported'
    key=row['uniqueKey']
    if (not isinstance(key,dict) or type(key.get('schema')) is not int or key['schema']!=1
            or key.get('category')!='virtual-sdk-first-witness' or not isinstance(key.get('identity'),dict)):
        return 'invalidStamp'
    stamp=key['identity']
    frame=row['firstSample']
    receipt=frame['nativeReceiptJson']
    pairs=[(stamp.get(k),receipt.get(v)) for k,v in (
        ('runId','runId'),('hostInstanceId','hostInstanceId'),('power','powerGeneration'),('epoch','epoch'))]
    pairs.append((stamp.get('nativeAccepted'),frame.get('nativeAccepted')))
    if type(stamp.get('nativeAccepted')) is not bool or any(a is None or b is None or not same_typed_evidence(a,b) for a,b in pairs):
        return 'commandConflict'
    source=frame.get('source')
    if not isinstance(source,dict) or source.get('snapshotKnown') is not True:
        return 'sourceUnknown'
    for field,read in (('topology','readTopologyGeneration'),('sourceGeneration','readContinuityGeneration')):
        value=stamp.get(field)
        if type(value) is not int or not 0<=value<2**64 or not same_typed_evidence(value,source.get(read)):
            return 'sourceConflict'
    return 'consistent'


class _SdkFrameJoin:
    """Join already validated same-command SDK samples to retained Domain frames."""
    limit=256

    def __init__(self):
        self.reads={}
        self.spans={}
        self.motion=None
        self.frame_rows=0
        self.counts=Counter()
        self.refs={}
        self.overflow=False

    def add(self,frame,ref,captured,*,source_conflict=False):
        source=frame.get('source')
        if not isinstance(source,dict) or source.get('snapshotKnown') is not True:
            state='sourceUnknown'
        elif source.get('live') is not True or source.get('inputSource')!='neptune-hid':
            state='notLiveDeck'
        else:
            receipt=frame['nativeReceiptJson']
            key=tuple(source.get(k) for k in ('readPowerGeneration','readTopologyGeneration','readAttemptSequence'))
            a,b=source.get('readStartedTick'),source.get('readCompletedTick')
            if (source.get('readContextStable') is not True or not all(map(positive_u64,(*key,a,b)))
                    or key[0]!=receipt['powerGeneration'] or not a<=b<=frame['wireMonotonicTick']):
                state='invalidRead'
            elif key in self.reads:
                self.reads[key]['samples']+=1
                return
            elif len(self.reads)>=self.limit:
                self.overflow=True
                state='indexLimit'
            else:
                self.spans.setdefault(key[:2],None)
                marker=source.get('sdkNeptuneReadV1')
                omission=None
                if 'sdkNeptuneOmissionV1' in source:
                    reason=source['sdkNeptuneOmissionV1']
                    omission=('omitted:'+reason if 'sdkNeptuneReadV1' not in source and reason in
                              ('connected-mask','no-revision','motion-unobserved','no-tick','after-wire') else 'invalid')
                motion=None
                if (omission is None and isinstance(marker,list) and len(marker)==4
                        and type(marker[0]) is int and 0<=marker[0]<2**64
                        and positive_u64(marker[1]) and marker[1]<=frame['wireMonotonicTick']
                        and positive_u64(marker[2]) and type(marker[3]) is int and 0<=marker[3]<2**32):
                    motion=(key[0],*marker)
                self.reads[key]=dict(samples=1,frames=0,ref=ref,captured=captured,binding=host_binding(receipt),
                    marked='sdkNeptuneReadV1' in source or omission=='invalid',motionKey=motion,
                    omission=omission,sourceConflict=source_conflict,
                    command=frame['commandSequence'],sample=frame['wireSampleSequence'],
                    wire=frame['wireMonotonicTick'],clock=(a,b),accepted=receipt['ok'] and frame.get('nativeAccepted',True) is True)
                return
        self.counts[state]+=1
        self.refs.setdefault(state,dict(session=ref))

    def match_motion(self,imu):
        counts,refs=Counter(),{}
        for entry in self.reads.values():
            key=entry.get('motionKey')
            if self.overflow or imu is None:
                state='indexUnavailable'
            elif entry['samples']!=1:
                state='repeatedSdkRead'
            elif entry['sourceConflict']:
                state='sourceConflict'
            elif key is None:
                state=entry['omission'] or ('invalid' if entry['marked'] else 'unreported')
            else:
                state=motion_axis_state(imu,key,entry['wire'])
            entry['axisState']=state
            entry['axisRef']=imu.axis_witness(key) if state in ('matchedWithAxes','axesOnlyLater') else None
            counts[state]+=entry['samples']
            if state not in refs:
                ref=refs[state]=dict(session=entry['ref'])
                if entry['axisRef']:
                    ref['capture']=entry['axisRef']
        self.motion=dict(rows=counts,firstByState=refs,
            scope='Indexed stable live Deck SDK carriers, independent of retained frames. Exact power, raw '
                  'generation, capture tick, revision and sequence. Compare axis row tick to Native wire tick; '
                  'omitted means first reported missing key condition, not sensor failure. '
                  'Not proof that motion was submitted or delivered.')

    def observe(self,row,bindings,misplaced,location):
        from ai_log_reader import neptune_read_clock
        source=row['source']
        if not misplaced:
            self.frame_rows+=1
        key=tuple(source.get(k) for k in ('powerGeneration','topologyGeneration','readAttemptSequence'))
        if not all(map(positive_u64,key)):
            return
        # Index only contexts already requested by SDK samples. A bracketing
        # pair of read numbers says nothing about continuous frame coverage.
        context=key[:2]
        if (not misplaced and context in self.spans and motion_frame_writer_consistent(row)
                and source.get('live') is True and source.get('inputSource')=='neptune-hid'
                and source.get('snapshotKnown') is True and source.get('readContextStable') is True
                and type(row.get('powerGeneration')) is int and row['powerGeneration']==key[0]
                and neptune_read_clock(row) in ('inline','restored','ageUnreported')):
            span=self.spans[context]
            self.spans[context]=(min(span[0],key[2]),max(span[1],key[2])) if span else (key[2],key[2])
        entry=self.reads.get(key)
        if not entry or entry['sourceConflict']:
            return
        entry['frames']+=1
        if entry['frames']>2:
            return
        if entry['frames']==2:
            entry['second']=_frame_ref(*location)
            return
        entry['first']=_frame_ref(*location)
        binding=entry['binding']
        clock=neptune_read_clock(row)
        start=source.get('readStartedTick')
        end=source.get('readCompletedTick',start)
        if misplaced:
            state='misplacedFrame'
        elif (not motion_frame_writer_consistent(row) or source.get('live') is not True
              or source.get('inputSource')!='neptune-hid' or source.get('snapshotKnown') is not True
              or source.get('readContextStable') is not True or type(row.get('powerGeneration')) is not int
              or row['powerGeneration']!=key[0]):
            state='invalidFrame'
        elif clock not in ('inline','restored','ageUnreported') or (start,end)!=entry['clock']:
            state='readClockUnverified'
        else:
            # Read identity and command acknowledgement are independent evidence.
            from ai_log_reader import neptune_frame_read_key,neptune_frame_omission
            domain=neptune_frame_read_key(row)
            omitted=neptune_frame_omission(row)
            sdk=entry['motionKey']
            if (omitted=='invalid' or (entry['marked'] and sdk is None)
                    or ('neptuneReadV1' in source and domain is None)):
                relation='invalid'
            elif omitted and sdk:
                # Do not assume the frame was observed after the SDK wire tick.
                relation=('omissionUnverified' if omitted=='omitted:after-observation'
                          and sdk[2]>row['observedTick'] else 'omissionConflict')
            elif omitted and entry['omission']:
                relation=('sameOmission' if omitted==entry['omission'] else
                          'omissionUnverified' if omitted=='omitted:after-observation' and entry['omission']=='omitted:after-wire'
                          else 'omissionConflict')
            elif omitted:
                relation='frameOmissionOnly'
            elif entry['omission']:
                # Both writers use the same BUS snapshot. A later Domain
                # observation can legitimately expose a tick after the wire.
                mask=source.get('admittedMask')
                omission=entry['omission']
                if (type(row.get('formatVersion')) is not int or row['formatVersion']!=2
                        or 'admittedMask' not in source):
                    relation='omissionUnverified'
                elif type(mask) is not int or not 0<=mask<2**32:
                    relation='invalid'
                elif bool(mask)!=(omission=='omitted:connected-mask'):
                    relation='omissionConflict'
                elif mask:
                    relation='omissionMaskConfirmed'
                elif domain:
                    relation=('omissionAfterWireConfirmed' if omission=='omitted:after-wire'
                              and domain[2]>entry['wire'] else 'omissionConflict')
                else:
                    relation='omissionUnverified'
            elif domain and domain[2]>entry['wire']:
                relation='afterWire'
            elif sdk and domain:
                relation='same' if sdk==domain else 'conflict'
            else:
                relation='sdkOnly' if sdk else 'frameOnly' if domain else 'unreported'
            entry['relation']=relation
            ack=motion_frame_ack(row,dict(epoch=binding[2],_persona=binding[3],
                                         selectedPowerGeneration=key[0]),bindings)
            if not ack or not entry['accepted']:
                state='ackUnverified'
            else:
                receipt=row['frameProof']['hostReceipt']
                if (any(receipt.get(k)!=binding[i] for k,i in
                        (('runId',0),('hostInstanceId',1),('profileIdentity',8)))
                        or ack['command']!=entry['command'] or ack['sample']!=entry['sample']):
                    state='identityConflict'
                elif ack['receiptCompletedTick']<entry['wire']:
                    state='ackBeforeWire'
                elif ack['receiptCompletedTick']>entry['captured']:
                    state='ackAfterCapture'
                else:
                    state='matchedLocalAck'
        entry['state']=state

    def summary(self):
        counts=self.counts.copy()
        refs=self.refs.copy()
        gaps=Counter()
        gap_refs={}
        relations,relation_refs=Counter(),{}
        ack_motion,ack_refs=Counter(),{}
        for key,entry in self.reads.items():
            state=('indexLimit' if self.overflow else 'repeatedSdkRead' if entry['samples']>1 else
                   'sourceConflict' if entry['sourceConflict'] else
                   'multipleFrames' if entry['frames']>1 else entry.get('state','noObservedFrame'))
            counts[state]+=entry['samples']
            if not self.overflow and entry['samples']==entry['frames']==1 and 'relation' in entry:
                relation=entry['relation']
                relations[relation]+=1
                pair=dict(session=entry['ref'],frame=entry['first'])
                relation_refs.setdefault(relation,pair)
                # Marginal ACK, key and capture totals may describe different reads.
                if state=='matchedLocalAck':
                    outcome=relation
                    if relation=='same':
                        axis=entry.get('axisState','indexUnavailable')
                        witness=entry.get('axisRef')
                        if axis=='matchedWithAxes':
                            axis=('noAxisLocation' if not witness else
                                  'axesAtWire' if witness['observedTick']==entry['wire'] else 'axesBeforeWire')
                        outcome='sameKey:'+axis
                        if witness:
                            pair=dict(pair,capture=witness)
                    ack_motion[outcome]+=1
                    ack_refs.setdefault(outcome,pair)
            if state=='noObservedFrame':
                span=self.spans[key[:2]]
                reason=('noWriterFrame' if not self.frame_rows else 'noComparableContext' if not span else
                        'beforeReadRange' if key[2]<span[0] else 'afterReadRange' if key[2]>span[1] else
                        'insideReadRange')
                gaps[reason]+=1
                if reason not in gap_refs:
                    gap_refs[reason]=dict(session=entry['ref'],attempt=key[2],observedRange=span)
            if state not in refs:
                refs[state]=dict(session=entry['ref'],frames=[entry[k] for k in ('first','second') if k in entry])
        return dict(rows=counts,firstByState=refs,
                    **({'motionCandidateV1':self.motion} if self.motion is not None else {}),
                    localAckMotionV1=dict(rows=ack_motion,firstByState=ack_refs,
                        scope='Partition of matchedLocalAck by same-read motion relation. Only identical keys '
                              'use the earliest retained complete axis row versus Native wire tick. Equal ticks '
                              'do not establish order. No proof of motion submission or game delivery.'),
                    frameMotionRelationV1=dict(rows=relations,firstByState=relation_refs,
                        scope='Unique clock-verified SDK and Domain read pairs only. Only same corroborates '
                              'the full motion key at wire time. Omission checks use the Domain admitted mask '
                              'and any later read key; an absent key alone cannot confirm an omission reason. '
                              'Independent of local ACK and axis capture.'),
                    unmatchedReadV1=dict(rows=gaps,firstByState=gap_refs,
                        scope='Subset of noObservedFrame. Through export start only. Range uses stable live '
                              'Deck frames with validated clocks in the same power and topology. '
                              'No writer frame means no eligible diagnostic row observed, not device loss.'),
                    scope='Validated SDK samples in this export only. Same writer, stable Deck read, power, '
                          'topology, attempt and read ticks; matching local ACK requires unique projected '
                          'Host binding, command and sample. No frame is not loss. Not game delivery.')


def motion_frame_context(z, writer, examples, bindings=None, *, export_tick=None, imu=None, sdk_join=None):
    # Diagnostic frame notices may be coalesced. Compare observations only;
    # they carry no gyro epoch and cannot prove host or game delivery.
    if sdk_join is not None:
        sdk_join.match_motion(imu)
    if not examples and imu is None and sdk_join is None:
        return
    from ai_log_reader import neptune_frame_read_key, neptune_frame_omission, neptune_source_relation, neptune_sequence_context, NEPTUNE_SEQUENCE_SCOPE, neptune_read_clock, neptune_status_read_clock
    motion_counts, sequence_counts = Counter(), Counter()
    from ai_log_reader import frame_snapshot_kind, dedicated_periodic_frame, VIRTUAL_FRAME_FILES, VIRTUAL_EVENT_FILES
    dedicated = VIRTUAL_FRAME_FILES
    aliases = Counter(n.casefold() for n in z.namelist())
    names = VIRTUAL_EVENT_FILES + dedicated
    present = set(z.namelist())
    if any(aliases[n] != int(n in present) for n in names):
        raise ValueError('ambiguous frame log')
    groups = checked_log_group(z, names)
    for example in examples:
        key=example.get('selectedFrameReadV1',{})
        example['frameContext'] = dict(members=len(groups),rows=0,observations=[],
            selectedReadRowsV1=dict(keyState=key.get('state','unreported'),rows=0,
                scope='Same writer, power, topology and BUS read attempt, status through export start. '
                      'Overlaps window at status tick. Same-read nonperiodic frames in the periodic file '
                      'block uniqueness but do not enter frame totals. Not proof of motion submission or game delivery.'),
            snapshotCountsV1=Counter(),omittedObservations=0,
            firstByAckAndSnapshotV1={},
            witnessScopeV1='First in member scan order, not time. One-based record including blanks; '
                           'textSha256 excludes initial BOM and record delimiter. One-based physical LF line '
                           'and recordInLine; byte range and rawLineSha256 cover the entire original line.',
            ackRowsV1=Counter(),matchedAckBySnapshotV1=Counter(),matchedAckMotionV1={},
            receiptTimingV1=Counter(),
            receiptTimingScopeV1='Matched rows by Native receipt completion tick, not frame observation. '
                                 'Same millisecond does not establish order or bind the selected IMU sample.',
            ackScope='Retained rows, not distinct commands. Local ACK is not motion activation or game delivery.',
            sameEpochProven=False, gameDeliveryProven=False)
    for name,info in groups.items():
        for ordinal,line,number,index,offset,raw in _frame_records(z,info):
            # Escaped event values still count toward uniqueness of a BUS read.
            if 'input-host-frame-evidence' not in line and '\\u' not in line:
                continue
            row = _record_json(line,name,number,offset,raw,index)
            if (not isinstance(row,dict) or row.get('event')!='input-host-frame-evidence'
                    or not matches_writer(row,writer) or row.get('diagnosticOnly') is not True):
                continue
            misplaced = name in dedicated and not dedicated_periodic_frame(row)
            tick, source = row.get('observedTick'), row.get('source')
            if type(tick) is not int or not isinstance(source,dict):
                continue
            if sdk_join is not None and sdk_join.reads and 0<tick<=export_tick:
                sdk_join.observe(row,bindings or {},misplaced,(name,ordinal,line,number,index,offset,raw))
            if not misplaced and imu is not None and 'neptuneReadV1' in source:
                key=neptune_frame_read_key(row)
                if not key or not motion_frame_writer_consistent(row):
                    outcome='invalid'
                elif tick>export_tick:
                    outcome='afterExportStart'
                else:
                    outcome=motion_axis_state(imu,key,tick)
                motion_counts[outcome]+=1
                if outcome not in ('invalid','afterExportStart','indexUnavailable'):
                    sequence_counts[neptune_sequence_context(key,key in imu.reports,imu.sequence_prefixes)]+=1
            for example in examples:
                in_window=example['fromTick'] <= tick <= example['toTick']
                key=example.get('selectedFrameReadV1',{})
                candidate=(key.get('state')=='reported' and type(export_tick) is int
                           and example['toTick']<=tick<=export_tick and source.get('live') is True
                           and source.get('inputSource')=='neptune-hid'
                           and source.get('readAttemptSequence')==key['attempt']
                           and source.get('topologyGeneration')==key['topology'])
                if not in_window and not candidate:
                    continue
                power = example['selectedPowerGeneration']
                if (any(type(v) is not int or v!=power for v in
                        (row.get('powerGeneration'),source.get('powerGeneration')))
                        or source.get('readContextStable') is not True or source.get('snapshotKnown') is not True
                        or not positive_u64(source.get('readAttemptSequence'))
                        or not positive_u64(source.get('topologyGeneration'))
                        or type(source.get('live')) is not bool or type(row.get('hostActive')) is not bool):
                    continue
                context=example['frameContext']
                if misplaced:
                    # A disallowed row is not a periodic sample. Keep only the
                    # bounded counterexample to a same-read uniqueness claim.
                    if candidate and positive_u64(power) and motion_frame_writer_consistent(row):
                        selected_read=context['selectedReadRowsV1']
                        rejected=selected_read.setdefault('misplacedFramesV1',Counter())
                        rejected[frame_snapshot_kind(row)]+=1
                        if 'firstMisplacedV1' not in selected_read:
                            selected_read['firstMisplacedV1']=dict(
                                _frame_ref(name,ordinal,line,number,index,offset,raw),
                                snapshot=frame_snapshot_kind(row),msAfterStatus=tick-example['toTick'])
                    continue
                if candidate and positive_u64(power) and motion_frame_writer_consistent(row):
                    selected_read=context['selectedReadRowsV1']
                    selected_read['rows']+=1
                    relation=neptune_frame_omission(row) or neptune_source_relation('neptuneReadV1' in source,
                        neptune_frame_read_key(row),example.get('_selectedImuKey'))
                    selected_read.setdefault('imuKeyRowsV1',Counter())[relation]+=1
                    clock=neptune_status_read_clock(row,neptune_read_clock(row),example['toTick'],example['_busClock'])
                    selected_read.setdefault('readClockRowsV1',Counter())[clock]+=1
                    if selected_read['rows']<=2:
                        slot='first' if selected_read['rows']==1 else 'second'
                        selected_read[slot]=dict(_frame_ref(name,ordinal,line,number,index,offset,raw),
                            msAfterStatus=tick-example['toTick'],snapshot=frame_snapshot_kind(row),
                            imuKeyStateV1=relation,readClockV1=clock)
                    if selected_read['rows']==1:
                        matched=motion_frame_ack(row,example,bindings or {})
                        if relation in ('same','different'):
                            selected_read['sameImuKeyV1']=relation=='same'
                        if (clock in ('inline','restored','ageUnreported','unreported')
                                and relation in ('same','unreported') and matched
                                and matched['receiptCompletedTick']>=example['toTick']):
                            selected_read['uniqueLocalAck']=matched
                    else:
                        selected_read.pop('sameImuKeyV1',None)
                        selected_read.pop('uniqueLocalAck',None)
                if not in_window:
                    continue
                context['rows']+=1
                if name in dedicated:
                    context['dedicatedRows']=context.get('dedicatedRows',0)+1
                reason=frame_snapshot_kind(row)
                context['snapshotCountsV1'][reason]+=1
                # Count eligible physical observations before clipping examples.
                # A suppressed publication did not require an accepted ACK.
                ack=motion_frame_ack(row,example,bindings or {})
                if ack is not None:
                    outcome='matched'
                    # A frame observed in the window can carry an older receipt.
                    # Keep local binding separate from timing and sensor causality.
                    elapsed=ack['receiptCompletedTick']-example['fromTick']
                    selected=example.get('selectedCaptureMsAfterStatus')
                    ack['receiptMsFromStatus']=elapsed
                    if elapsed<0:
                        timing='before-window'
                    elif type(selected) is not int or not 0<=selected<=example['toTick']-example['fromTick']:
                        timing='selection-unknown'
                    else:
                        timing=('before-selected' if elapsed<selected else
                                'after-selected' if elapsed>selected else 'same-tick')
                        ack['receiptMsFromSelected']=elapsed-selected
                    context['receiptTimingV1'][timing]+=1
                    context['matchedAckBySnapshotV1'][reason]+=1
                    # These are independent same-row reports. Safe zero alone
                    # does not identify the reason motion was not submitted.
                    flag=ack['semanticNeutral']
                    bucket='neutral' if flag is True else 'not-neutral' if flag is False else 'unknown'
                    context['matchedAckMotionV1'].setdefault(bucket,Counter())[ack['motionProof']]+=1
                elif (reason!='explicit-failure' and row.get('hostSubmission')=='publication-suppressed'
                      and motion_frame_writer_consistent(row)
                      and isinstance(row.get('frameProof'),dict) and row['frameProof'].get('hostReceipt') is None):
                    outcome='publication-suppressed'
                else:
                    outcome='unverified'
                context['ackRowsV1'][outcome]+=1
                witnesses=context['firstByAckAndSnapshotV1'].setdefault(outcome,{})
                if reason not in witnesses:
                    witnesses[reason]=dict(_frame_ref(name,ordinal,line,number,index,offset,raw),
                                           msFromStatus=tick-example['fromTick'])
                if len(context['observations'])>=8:
                    context['omittedObservations']+=1
                else:
                    kind, result = source.get('inputSource'),row.get('hostSubmission')
                    context['observations'].append(dict(msFromStatus=tick-example['fromTick'],snapshotKindV1=reason,
                        epochMatchedAck=ack,
                        attempt=source['readAttemptSequence'],topology=source['topologyGeneration'],
                        source=kind if kind in ('none','neptune-hid') else 'other',live=source['live'],
                        hostActive=row['hostActive'],
                        submission=result if result in ('publication-suppressed','frame-accepted') else 'other'))
    # Resolve only after all rotations, independent of scan order.
    for example in examples:
        selected=example['frameContext']['selectedReadRowsV1']
        if selected.get('misplacedFramesV1'):
            selected.pop('uniqueLocalAck',None)
            selected.pop('sameImuKeyV1',None)
    if motion_counts:
        return dict(rows=motion_counts,sequenceContextV1=dict(rows=sequence_counts,scope=NEPTUNE_SEQUENCE_SCOPE),
                    scope='Frame rows with read-side marker only; not unique packets, '
                    'motion admission, successful submission or delivery. Same-tick order unknown.')


def output_neutral_plan(row):
    from ai_log_reader import output_neutral_plan as classify
    return classify(row)


def motion_trigger_observation(row):
    from ai_log_reader import motion_trigger_observation as observe
    return observe(row)


def neptune_receipt_join(z, writer, end, imu, bindings=None, sdk_join=None, *, queue=None, capture_partial=False):
    # Both sides are filtered by PID and process creation time. Windows
    # gyroSeq/accelSeq are not Neptune sample identities.
    carriers = tuple(stem+suffix for stem in ('gyro-motion-samples.log','gyro-motion.log')
                     for suffix in ('.1','','.prev','.previous'))
    present = set(z.namelist())
    aliases = Counter(n.casefold() for n in z.namelist())
    if any(aliases[n]!=int(n in present) for n in carriers):
        raise ValueError('ambiguous gyro status log')
    names = checked_log_group(z, carriers)
    # Count across all eligible status rows, not just the four displayed
    # route transitions. A repeated read may select a different IMU key.
    from ai_log_reader import GyroAdmissionWindow, neptune_sequence_context, NEPTUNE_SEQUENCE_SCOPE, neptune_pair_gate
    from ai_log_reader import neptune_processor_path, gyro_host_binding, motion_trigger_observation, motion_trigger_gate
    from ai_log_reader import NEPTUNE_NO_SNAPSHOT_REASONS, gyro_route_conflict
    from ai_log_reader import neptune_not_ready_axes,compare_neptune_input,neptune_input_blocker
    input_counts=Counter()
    blocked_inputs={}
    from ai_log_reader import neptune_capture_carrier
    carrier=neptune_capture_carrier(z.infolist())
    input_examples=[]
    first_difference={}
    trigger_gates={}
    host_binding={}
    pair_gates={}
    processor_paths={}
    def observe_gate(row,name,number,start,raw):
        trigger=motion_trigger_gate(row)
        if trigger not in trigger_gates:
            trigger_gates[trigger]=dict(rows=0,first=dict(member=name,**status_ref(number,start,raw)))
        trigger_gates[trigger]['rows']+=1
        binding=gyro_host_binding(row)
        if binding not in host_binding:
            host_binding[binding]=dict(rows=0,first=dict(member=name,**status_ref(number,start,raw)))
        host_binding[binding]['rows']+=1
        state=neptune_pair_gate(row)
        if state not in pair_gates:
            pair_gates[state]=dict(rows=0,first=dict(member=name,**status_ref(number,start,raw)))
        pair_gates[state]['rows']+=1
        path=neptune_processor_path(row)
        if path not in processor_paths:
            processor_paths[path]=dict(rows=0,first=dict(member=name,**status_ref(number,start,raw)))
        processor_paths[path]['rows']+=1
    sequence_counts = Counter()
    read_counts = Counter()
    unselected_reads = {}
    read_limit = False
    counts = Counter()
    skipped = {}
    deck_scope = 'windows-counters-only;neptuneReceiptV1-for-selected-sample'
    reasons = NEPTUNE_NO_SNAPSHOT_REASONS + ('other-route',)
    route_examples = []
    admissions = GyroAdmissionWindow()
    admission_gaps = Counter()
    damaged_members = set()
    trigger_states = Counter()
    def status_ref(number,start,raw):
        return dict(line=number,byteOffset=start,byteLength=len(raw),
                    rawLineSha256=hashlib.sha256(raw).hexdigest())

    for name,info in names.items():
        pending = None
        offset = 0
        for number,(line,raw) in enumerate(_physical_log_records(z,info),1):
            start,offset = offset,offset+len(raw)
            previous, pending = pending, None
            # Even a row without a recognizable event can hide a missing
            # ordinal. Validate in this pass; do not retain unrelated payloads.
            if not raw.endswith(b'\n'):
                damaged_members.add(name)
            if not line.strip():
                continue
            try:
                row = _record_json(line,name,number,start,raw)
            except (ValueError,RecursionError):
                # Preserve the existing hard failure and raw locator for
                # malformed candidate records, including escaped event names.
                if 'neptuneSampleCurrent' in line or 'gyro-status-second' in line or '\\u' in line:
                    raise
                damaged_members.add(name)
                continue
            if not isinstance(row,dict):
                damaged_members.add(name)
                continue
            if row.get('event')!='gyro-status-second':
                if not isinstance(row.get('event'),str) and matches_writer(row,writer):
                    admissions.note_alias(row,admission_gaps)
                continue
            if not matches_writer(row,writer):
                if ('gyroStatusAdmissionV1' in row and
                        (not valid_process_identity(row.get('writerPid'),row.get('writerProcessCreation100ns'))
                         or type(row.get('writerEnvelopeSchema')) is not int or row['writerEnvelopeSchema']!=1)):
                    admission_gaps['unqualifiedWriterRows'] += 1
                continue
            admissions.observe(row,raw,name,number,start)
            if 'neptuneSampleCurrent' not in row:
                continue
            tick = row.get('sampleTickMs')
            if type(tick) is not int or not 0 <= tick < 2**64:
                counts['invalid'] += 1
                continue
            if tick > end:
                counts['afterExport'] += 1
                continue
            if gyro_route_conflict(row):
                counts['invalid'] += 1
                continue
            if (not read_limit and row.get('sourceFamily')=='neptune-hid'
                    and row.get('neptuneNoSampleReadV1') is not None):
                from ai_log_reader import neptune_no_sample_key
                other=neptune_no_sample_key(row)
                if other is not None and other not in unselected_reads:
                    if len(unselected_reads)>=65536:
                        read_limit=True
                    else:
                        unselected_reads[other]=dict(member=name,**status_ref(number,start,raw))
            trigger_state = motion_trigger_observation(row)
            if row.get('motionEnabled') is True and row.get('hostAlive') is True:
                trigger_states[trigger_state] += 1
            receipt = row.get('neptuneReceiptV1')
            current = row.get('neptuneSampleCurrent')
            choice = row.get('neptuneSelectionV1')
            if type(current) is not bool:
                counts['invalid'] += 1
                continue
            if not current:
                # Older rows may omit route fields. Explicit fields must agree
                # before this row can seed an adjacent other-route observation.
                family = row.get('sourceFamily')
                scope = row.get('sequenceScopeV1')
                windows_scope = 'windows-counters-only'
                if (receipt is not None or choice=='current'
                        or ('neptuneSelectionV1' in row and not isinstance(choice,str))
                        or ('sourceFamily' in row and not isinstance(family,str))
                        or ('sequenceScopeV1' in row and scope not in (windows_scope,deck_scope))
                        or (family is not None and scope is not None and
                            (family=='neptune-hid') != (scope==deck_scope))
                        or (choice=='other-route' and (family=='neptune-hid' or scope==deck_scope))
                        or (choice in reasons and choice!='other-route' and
                            (family not in (None,'neptune-hid') or scope==windows_scope))):
                    counts['invalid'] += 1
                    continue
                if family=='neptune-hid':
                    observe_gate(row,name,number,start,raw)
                # Missing historical reasons cannot be inferred from today's route logic.
                reason = choice if choice in reasons else ('not-recorded' if choice is None else 'other')
                bucket = skipped.setdefault(reason,Counter())
                motion, host = row.get('motionEnabled'), row.get('hostAlive')
                state = ('unknown' if type(motion) is not bool or type(host) is not bool else
                         'enabledHostAlive' if motion and host else 'disabledHostDown' if not motion and not host
                         else 'mixed')
                bucket[state] += 1
                if (state=='enabledHostAlive' and reason=='other-route' and row.get('processorReady') is False
                        and gyro_host_binding(row) in ('unreported','handle-and-run')
                        and positive_u64(row.get('epoch')) and host_text(row.get('persona'),64)):
                    pending = (tick,row['epoch'],row['persona'],trigger_state,output_neutral_plan(row),
                               (number,start,raw))
                continue
            if (not isinstance(receipt,dict) or row.get('sourceFamily','neptune-hid')!='neptune-hid'
                    or row.get('sequenceScopeV1',deck_scope)!=deck_scope):
                counts['invalid'] += 1
                continue
            key = tuple(receipt.get(k) for k in ('powerGeneration','rawGeneration','capturedTickMs',
                                                 'revision','sequence'))
            age = receipt.get('ageMs')
            if (not all(type(v) is int and 0 <= v < 2**64 for v in key)
                    or not key[3] or key[4]>=2**32 or type(age) is not int or not 0 <= age == tick-key[2]
                    or row.get('neptuneSelectionV1','current')!='current'):
                counts['invalid'] += 1
                continue
            observe_gate(row,name,number,start,raw)
            if row.get('processorReady') is False and 'notReadyAxesV1' in receipt:
                sample=neptune_not_ready_axes(receipt)
                axes=None
                eligible=(raw.endswith(b'\n') and neptune_pair_gate(row) in ('unreported','no-processor-result')
                          and neptune_processor_path(row) not in ('invalid','unqualified','conflict'))
                if eligible and not capture_partial and not imu.capped and key not in imu.invalid_axes:
                    axes=imu.reports.get(key)
                comparison=sample['captureComparison']=compare_neptune_input(sample,axes)
                input_counts[comparison]+=1
                if comparison=='not-compared':
                    reason=neptune_input_blocker(sample,eligible,capture_partial,carrier,motion_axis_state(imu,key,tick))
                    reasons=blocked_inputs.setdefault('notComparedByReasonV1',{})
                    if reason not in reasons:
                        reasons[reason]=dict(rows=0,first=dict(status=dict(member=name,**status_ref(number,start,raw))))
                    reasons[reason]['rows']+=1
                different=comparison=='different' and not first_difference
                if len(input_examples)<4 or different:
                    example=dict(processorInputV1=sample,status=dict(member=name,**status_ref(number,start,raw)))
                    if comparison!='not-compared':
                        example['capture']=imu.axis_witness(key)
                    if different:
                        first_difference['firstDifferenceV1']=dict(status=example['status'],capture=example['capture'])
                    if len(input_examples)<4:
                        input_examples.append(example)
            if not imu.capped:
                sequence_counts[neptune_sequence_context(key,key in imu.reports,imu.sequence_prefixes)]+=1
            from ai_log_reader import selected_bus_clock
            read = selected_frame_read(receipt)
            if read['state']=='reported' and not read_limit:
                identity = key[0],read['topology'],read['attempt']
                if row.get('neptuneNoSampleReadV1') is not None and identity not in unselected_reads:
                    if len(unselected_reads)>=65536:
                        read_limit=True
                    else:
                        unselected_reads[identity]=dict(member=name,**status_ref(number,start,raw))
                if identity not in read_counts and len(read_counts)>=65536:
                    read_limit = True
                else:
                    read_counts[identity]+=1
            if imu.capped:
                counts['unknown'] += 1
            elif key in imu.invalid_axes:
                counts['invalidAxes']+=1
            elif imu.reports.get(key) is False:
                counts['conflicting'] += 1
            elif key in imu.reports:
                counts['matched'] += 1
                if imu.reports[key] is not None:
                    counts['withAxes'] += 1
                    # Adjacent lines only; never infer elapsed outage, unseen
                    # frames, or game input from two status observations.
                    if (previous and choice=='current' and imu.first_axis[key][0] <= tick
                            and row.get('processorReady') is True
                            and gyro_host_binding(row) in ('unreported','handle-and-run')
                            and row.get('motionEnabled') is True and row.get('hostAlive') is True
                            and positive_u64(row.get('epoch')) and previous[1:3]==(row['epoch'],row.get('persona'))
                            and previous[0] < key[2] <= tick):
                        counts['adjacentReady'] += 1
                        if len(route_examples)<4:
                            # The same captured millisecond may contain multiple
                            # sequences. Limit scans to four examples over the
                            # already bounded index; do not infer packet counts.
                            earliest = key[2]
                            earliest_key = key
                            earliest_count = retained = 0
                            for candidate, (observed,_) in imu.first_axis.items():
                                if (candidate not in imu.invalid_axes and imu.reports[candidate] is not False and observed <= tick
                                        and candidate[:2]==key[:2] and candidate[3]==key[3]
                                        and previous[0] < candidate[2] <= key[2]):
                                    if candidate[2] < earliest:
                                        earliest,earliest_key,earliest_count = candidate[2],candidate,0
                                    if candidate[2] == earliest:
                                        earliest_count += 1
                                    retained += 1
                            route_examples.append(dict(fromTick=previous[0],toTick=tick,
                                statusWitnessV1=dict(member=name,before=status_ref(*previous[5]),
                                                     after=status_ref(number,start,raw)),
                                imuWitnessV1=dict(selected=imu.axis_witness(key),
                                    earliestKeys=earliest_count,
                                    earliestUnique=imu.axis_witness(earliest_key) if earliest_count==1 else None,
                                    scope='Exact selected receipt key, earliest retained axis observation by row tick. '
                                          'Earliest capture in the window is identified only for a unique key. '
                                          'Equal observation ticks use first in member scan order. Not submission proof.'),
                                selectedPowerGeneration=key[0],_persona=previous[2],
                                selectedFrameReadV1=read,_selectedImuKey=key,_busClock=selected_bus_clock(receipt,tick),
                                triggerAtStart=previous[3],triggerAtEnd=trigger_state,
                                neutralPlanAtStart=previous[4],neutralPlanAtEnd=output_neutral_plan(row),
                                firstRetainedCaptureMsAfterStatus=earliest-previous[0],
                                selectedCaptureMsAfterStatus=key[2]-previous[0],
                                retainedKeysThroughSelectedTick=retained,
                                gapMs=tick-previous[0],epoch=previous[1],continuousInputProven=False))
            elif imu.crossed_limit:
                counts['unknown'] += 1
            elif key in imu.crossed:
                counts['onlyAfterStart'] += 1
            else:
                counts['notRetained'] += 1
                if imu.first is not None and tick < imu.first:
                    counts['earlier'] += 1
    for example in route_examples:
        read=example['selectedFrameReadV1']
        if read['state']=='reported':
            identity=example['selectedPowerGeneration'],read['topology'],read['attempt']
            if read_limit:
                read['state']='status-read-limit'
            elif identity in unselected_reads:
                read.update(state='selection-conflict',conflictV1=unselected_reads[identity])
            elif read_counts[identity]>1:
                read.update(state='repeated-status-read',statusRows=read_counts[identity])
    frame_join=motion_frame_context(z,writer,route_examples,bindings,export_tick=end,imu=imu,sdk_join=sdk_join)
    for example in route_examples:
        del example['_persona'],example['_selectedImuKey'],example['_busClock']
    if damaged_members:
        admission_gaps['damagedMembers'] = len(damaged_members)
    admission_view = (dict(state='incomplete-carriers',coverage=dict(admission_gaps))
                      if admissions.has_marker(admission_gaps) and admission_gaps else admissions.summary(end))
    boundary=admissions.queue_boundary(admission_view,queue,end)
    conflict=admissions.conflict_evidence(admission_view.get('state'))
    return dict(**({'gyroStatusAdmissionsV1':admission_view} if admission_view else {}),
                **({'gyroAdmissionConflictV1':conflict} if conflict else {}),
                **({'gyroAdmissionQueueV1':boundary} if boundary else {}),
                **({'processorInputsV1':dict(comparisons=input_counts,examples=input_examples,**first_difference,**blocked_inputs,
                      scope='Through export start. First four retained input receipts, not distinct samples or outputs.')}
                   if input_counts else {}),
                **({'motionTriggerGateV1':trigger_gates} if set(trigger_gates)-{'unreported'} else {}),
                **({'gyroHostBindingV1':host_binding} if set(host_binding)-{'unreported'} else {}),
                **({'neptuneProcessorPathV1':processor_paths} if set(processor_paths)-{'unreported'} else {}),
                **({'neptunePairGateV1':pair_gates} if set(pair_gates)-{'unreported'} else {}),
                **({'frameMotionSourceV1':frame_join} if frame_join else {}),
                **({'invalidAxisRows':counts['invalidAxes']} if counts['invalidAxes'] else {}),
                **({'captureOnlyAfterStart':counts['onlyAfterStart']} if counts['onlyAfterStart'] else {}),
                sequenceContextV1=dict(rows=sequence_counts,indexUnavailable=imu.capped,scope=NEPTUNE_SEQUENCE_SCOPE),
                adjacentOtherRouteToReady=counts['adjacentReady'],routeExamples=route_examples,
                enabledHostTriggerStates=trigger_states, members=len(names), nonCurrentByReason=skipped, matchedRows=counts['matched'], noExactKeyRows=counts['notRetained'],
                conflictingAxisRows=counts['conflicting'], matchedWithAxes=counts['withAxes'],
                unmatchedStatusBeforeFirstImuTick=counts['earlier'],
                indexUnavailableRows=counts['unknown'], invalidRows=counts['invalid'],
                afterExportRows=counts['afterExport'], deviceLossProven=False, gameConsumptionProven=False)


def capture_sample_field_bytes(line, length, totals, previous):
    # Called only after strict UTF-8, JSON and duplicate-key validation.
    # Measure raw value tokens, not reserialized objects or claimed savings.
    decoder = json.JSONDecoder()
    spans = []
    selected = ('hcMatrixCandidate', 'event', 'controllerMotion', 'testLane')
    def skip(i):
        while i < len(line) and line[i] in ' \t\r\n':
            i += 1
        return i
    i = skip(skip(0)+1)
    current = {}
    measured = 0
    while line[i] != '}':
        key, i = decoder.raw_decode(line, i)
        start = skip(skip(i)+1)
        _, end = decoder.raw_decode(line, start)
        if key in selected:
            spans.append((key,start,end))
            token = line[start:end].encode('utf-8')
            digest = hashlib.sha256(token).digest()
            current[key] = digest
            entry = totals.setdefault(key, dict(rows=0, valueBytes=0, repeatedValueBytes=0))
            entry['rows'] += 1
            entry['valueBytes'] += len(token)
            measured += len(token)
            if previous.get(key) == digest:
                entry['repeatedValueBytes'] += len(token)
        i = skip(end)
        if line[i] == ',':
            i = skip(i+1)
    totals['otherBytes'] = totals.get('otherBytes', 0) + length - measured
    totals['physicalBytes'] = totals.get('physicalBytes', 0) + length
    previous.clear()
    previous.update(current)
    return spans


def observe_capture_tail(crossing, tick, length, window, start, crossed, kind=None):
    # Row timestamps, not append completion times or handle ownership.
    if crossed:
        if tick is not None:
            crossing['writerTickMsFromExportStart'] = tick-start
        if window and tick is not None and window['beginTick'] < tick < window['endTick']:
            crossing['captureTiming'] = dict(msIntoCall=tick-window['beginTick'],
                msBeforeReturn=window['endTick']-tick, followingBytesStrictlyInside=0,
                followingBytesAtBoundary=0, followingBytesOutside=0, followingBytesUnknown=0,
                childHandleProven=False)
            interior = window.get('loopInterior')
            if interior:
                crossing['captureTiming']['loopBounds'] = dict(
                    crossingStrictlyInside=interior['latestStartTick'] < tick < interior['earliestEndTick'],
                    followingBytesDefinitelyInside=0, followingBytesPossiblyInsideOnly=0,
                    followingBytesNotStrictlyInside=0, followingBytesUnknown=0,
                    writeTimeProven=False)
        return
    timing = crossing.get('captureTiming')
    if timing:
        category = ('Unknown' if tick is None else
                    'StrictlyInside' if window['beginTick'] < tick < window['endTick'] else
                    'AtBoundary' if tick in (window['beginTick'],window['endTick']) else 'Outside')
        timing['followingBytes'+category] += length
        if 'loopBounds' in timing:
            # For a fixed loop duration, shift the unallocated interval
            # entirely before or after the loop to bound membership.
            inner = window['loopInterior']
            lo, hi, slack = inner['latestStartTick'], inner['earliestEndTick'], inner['unallocatedMs']
            bucket = ('Unknown' if tick is None else
                      'DefinitelyInside' if lo < tick < hi else
                      'PossiblyInsideOnly' if lo-slack < tick < hi+slack else 'NotStrictlyInside')
            bounds = timing['loopBounds']
            bounds['followingBytes'+bucket] += length
            if kind is not None:
                # Physical bytes only. A packed IMU row still occupies one line.
                groups = bounds.setdefault('physicalTailByKind', {})
                group = groups.setdefault(kind, dict(rows=0, bytes=0, definitelyInsideBytes=0))
                group['rows'] += 1
                group['bytes'] += length
                if bucket == 'DefinitelyInside':
                    group['definitelyInsideBytes'] += length


def _bad_record(name,number,offset,raw):
    # Diagnostic pointer only. Do not copy log text or decoder messages.
    return dict(member=name,line=number,byteOffset=offset,byteLength=len(raw),
                rawLineSha256=hashlib.sha256(raw).hexdigest(),lfTerminated=raw.endswith(b'\n'))


def _record_json(line,name,number,offset,raw,index=None):
    try:
        return field_json(line)
    except (ValueError,RecursionError) as error:
        error.record_failure=_bad_record(name,number,offset,raw)
        if index is not None:
            error.record_failure['recordInLine']=index
        raise


def _physical_log_records(z, info):
    # Match the joint audit's physical LF records. Unicode line separators
    # inside JSON strings are data; never reconstruct bytes from decoded text.
    with z.open(info) as stream:
        offset = number = 0
        while raw := stream.readline(MAX_LOG_ROW_BYTES + 6):
            number += 1
            # Allow one initial BOM and a CRLF, plus one byte to detect overflow.
            prefix = 3 if offset == 0 and raw.startswith(b'\xef\xbb\xbf') else 0
            end = len(raw) - (2 if raw.endswith(b'\r\n') else int(raw.endswith(b'\n')))
            if end-prefix > MAX_LOG_ROW_BYTES:
                error=ValueError('oversize log row')
                # readline may have stopped before the terminator. No full-row hash.
                error.record_failure=dict(member=info.filename,line=number,byteOffset=offset,
                                          observedBytesAtLeast=len(raw))
                raise error
            try:
                text=raw[prefix:end].decode('utf-8')
            except UnicodeDecodeError as error:
                error.record_failure=_bad_record(info.filename,number,offset,raw)
                error.record_failure['invalidByteOffset']=offset+prefix+error.start
                raise
            yield text, raw
            offset += len(raw)
        if offset != info.file_size:
            raise ValueError('incomplete physical log')


def read_input(z, writer, end, *, capture=None, powers=None, backlog=None, bindings=None, sdk_join=None):
    samples = {}
    available = False
    imu = NeptuneImuFootprint() if backlog is not None else None
    imu_tails={}
    notice_tails={}
    notices = Counter()
    from ai_log_reader import (CaptureNoticeWindow, _reported_writer_bucket, capture_volume_key,
                               capture_volume_add, capture_physical_volume)
    window=CaptureNoticeWindow(backlog.get('queueSnapshot'),end) if backlog is not None else None
    members = invalid = later = notice_count = total_dropped = 0
    extra_rows = extra_copies = extra_invalid = 0
    context_rows = context_slots = context_invalid = 0
    context_limit = False
    extra_limit = False
    capped = False
    # main.cpp tests g_inputCaptureBytes > kLogMaxBytes BEFORE the next
    # append. The crossing row alone does not show a delayed rotation.
    threshold = 5 * 1024**2
    footprints = {}
    projections, projected_counts, exact_motion = Counter(), Counter(), Counter()
    legacy_ticks = Counter()
    compact_sensor = Counter()
    motion_fingerprints = {}
    duplicate_samples = 0
    capture_window = (backlog or {}).get('diagnosticCaptureCall')
    io_snapshot = (backlog or {}).get('ioSnapshot') or {}
    rotation = io_snapshot.get('rotation') or {}
    failure = rotation.get('lastFailure')
    edges = {}
    edge_refs = {}
    from ai_log_reader import deck_observation_fault, observe_sample_context, sample_recipe_state, sample_config_state, SAMPLE_CONTEXT_SCOPE
    from ai_log_reader import SampleConfigComparisons
    context_members,recipe_rows,config_rows,config_comparisons = {},{},{},{}
    # Do not resolve case collisions by selecting the canonical sibling.
    aliases = Counter(n.casefold() for n in z.namelist())
    present = set(z.namelist())
    if any(aliases[n]!=int(n in present) for n in CAPTURE_MEMBERS):
        raise ValueError('ambiguous capture log')
    # Validate all directory entries before opening any member. A
    # rejected active log must not consume a rotation or mutate sample maps.
    for name, info in checked_log_group(z, CAPTURE_MEMBERS).items():
        members += 1
        previous_imu = None
        comparisons=SampleConfigComparisons()
        measured = dict(memberBytes=info.file_size, compressedBytes=info.compress_size,
                        referenceBytes=threshold, excessBytes=max(0,info.file_size-threshold),
                        rotationFailureProven=False)
        footprints[name] = measured
        volume={}
        tail=0
        volume_writer=(str(writer[0]),writer[1])
        offset = 0
        crossing = None
        previous_fields = {}
        first_tick = last_tick = None
        for number, (line, raw) in enumerate(_physical_log_records(z, info), 1):
            crossed = False
            length = len(raw)
            offset += length
            # Hash only the two physical endpoints, including a repeated
            # final IMU row, before the repeated-row shortcut below.
            if failure and ((name==CAPTURE_MEMBERS[0] and offset==info.file_size)
                            or (name==CAPTURE_MEMBERS[1] and number==1)):
                edge_refs[name]=_bad_record(name,number,offset-length,raw)
            if info.file_size > threshold:
                crossed = offset-length <= threshold < offset
                if crossed:
                    crossing = dict(row=number, rowBytes=length, bytesFollowing=info.file_size-offset,
                                    writerTickMsFromExportStart=None)
            complete=raw.endswith(b'\n')
            if not complete:
                tail=length
                if imu is not None:
                    before_tail=imu.rows,imu.extra,imu.invalid,imu.after
                    tail_ref=_bad_record(name,number,offset-length,raw)
            if previous_imu is not None and line == previous_imu[0]:
                if complete:
                    capture_volume_add(volume,previous_imu[4],name,number,offset-length,raw)
                last_tick = previous_imu[3]
                if crossing:
                    observe_capture_tail(crossing,previous_imu[3],length,capture_window,end,crossed,
                                         previous_imu[4][0] if complete else 'unterminated')
                imu.repeat(previous_imu[1], previous_imu[2])
                continue
            previous_imu = None
            row = _record_json(line,name,number,offset-length,raw)
            if backlog is not None and complete:
                owner=_reported_writer_bucket(row.get('writerPid'),row.get('writerProcessCreation100ns'),volume_writer)
                volume_key=capture_volume_key(row,owner,end)
                capture_volume_add(volume,volume_key,name,number,offset-length,raw,row=row)
            if crossing or failure:
                tick = row.get('t') if matches_writer(row,writer) else None
                if type(tick) is not int or not 0 <= tick < 2**64:
                    tick = None
                if number == 1:
                    first_tick = tick
                last_tick = tick
                if crossing and not crossed and row.get('kind') == 'sample':
                    if complete and matches_writer(row,writer):
                        capture_sample_field_bytes(line, length,
                            crossing.setdefault('writerSampleFieldsV1', {}), previous_fields)
                    else:
                        previous_fields.clear()
                if crossing:
                    observe_capture_tail(crossing,tick,length,capture_window,end,crossed,
                                         volume_key[0] if complete and backlog is not None else 'unterminated')
            if imu is not None and row.get('kind') == 'controller-family-imu':
                if row.get('family') == 'neptune-hid' and matches_writer(row, writer):
                    size = imu.add(row, line, end, source=(name,number,offset-length,raw))
                    if size is not None:
                        if complete:
                            previous_imu = (line, size, row.get('neptuneCopiesV1', 1), row['t'],volume_key)
                continue
            if backlog is not None and row.get('kind') == 'sample-queue-drop':
                if not matches_writer(row, writer):
                    continue
                window.add(row,name,number,offset-length,raw)
                comparisons.drop_notice(row,number,(offset-length,raw))
                if not complete:
                    notice_tails[name]=dict(tail_ref,state='invalid')
                tick, dropped = row.get('t'), row.get('dropped')
                if type(tick) is not int or not 0 <= tick < 2**64:
                    invalid += 1
                elif tick > end:
                    later += 1
                    if not complete:
                        notice_tails[name]['state']='after-start'
                elif (row.get('reason') != 'diagnostic-writer-backlog' or
                      type(dropped) is not int or not 0 < dropped < 2**64):
                    invalid += 1
                else:
                    notice_count += 1
                    total_dropped += dropped
                    if not complete:
                        notice_tails[name].update(state='through-start',reportedSlots=dropped)
                    # Preserve slot counts even if the optional copy count is malformed.
                    if 'contextSlotsDroppedV1' in row:
                        slots=row['contextSlotsDroppedV1']
                        if type(slots) is int and 0<=slots<=min(dropped,2**53-1):
                            context_rows+=1
                            context_slots+=slots
                            context_limit |= slots==2**53-1
                        else:
                            context_invalid+=1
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
            if backlog is not None:
                recipe=sample_recipe_state(row)
                refresh=observe_sample_context(context_members.setdefault(name,Counter()),row,recipe)
                recipe_rows.setdefault(name,Counter())[recipe]+=1
                config=sample_config_state(config_rows.setdefault(name,Counter()),row,recipe)
                comparisons.observe(row,config,number,(offset-length,raw),refresh=refresh)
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
            key = (tick,bus)
            state = tuple(row[k] for k in ('buttons', 'lx', 'ly', 'rx', 'ry', 'lt', 'rt'))
            repeated = key in samples
            if samples.setdefault(key, state) != state:
                raise ValueError('conflicting local input')
            if imu is not None:
                # Same writer, tick and bus iteration. Check the original
                # controls before skipping any repeated motion observation.
                signature = None
                fields = {k:row[k] for k in ('controllerMotion','imu','matrixIdentity') if k in row}
                fault=deck_observation_fault(row)
                if fault:
                    fields['observationFault']=fault
                if fields:
                    signature = hashlib.sha256(json.dumps(fields,sort_keys=True,separators=(',',':')).encode()).digest()
                if repeated:
                    if motion_fingerprints.get(key) != signature:
                        raise ValueError('conflicting controller motion sample')
                    duplicate_samples += 1
                    continue
                if signature is not None:
                    if len(motion_fingerprints)>=imu.limit:
                        raise ValueError('controller motion sample limit')
                    motion_fingerprints[key] = signature
                projection = controller_motion_key(row)
                # main.cpp shrinks imu using Windows gyro/accel sequence
                # counters. It is independent of the Neptune processor.
                sensor = row.get('imu')
                if isinstance(sensor,dict) and sensor.get('imuActive') is False and len(sensor)==1:
                    compact_sensor['rows'] += 1
                    if isinstance(projection,tuple):
                        compact_sensor['processedNeptune'] += 1
                        if row.get('matrixIdentity')=='hc-neptune-report-body-axes':
                            compact_sensor['processedWithBodyAxes'] += 1
                    elif projection=='unobserved':
                        compact_sensor['neptuneUnobserved'] += 1
                    else:
                        compact_sensor['unqualifiedOrUnknown'] += 1
                if isinstance(projection,tuple) and len(projection)==5:
                    # Delay until all rotations are checked for conflicting axes.
                    exact_motion[projection,tick]+=1
                elif isinstance(projection,tuple):
                    if len(projections)<imu.limit or projection in projections:
                        projections[projection]+=1
                        legacy_ticks[projection,tick]+=1
                    else:
                        projected_counts['indexUnavailable']+=1
                elif projection:
                    projected_counts[projection]+=1

        comparisons.end_member(config_comparisons,name)
        if backlog is not None:
            measured['physicalVolumeV1']=capture_physical_volume(volume,info.file_size,tail)
            if tail:
                # The final record may have used the identical-row shortcut.
                rows,extra,bad,after=before_tail
                if imu.rows!=rows or imu.invalid!=bad or imu.after!=after:
                    imu_tails[name]=dict(tail_ref,state='invalid' if imu.invalid!=bad else
                        'after-start' if imu.after!=after else 'through-start',
                        representedOffers=imu.rows-rows+imu.extra-extra)
        if info.file_size > threshold:
            bounds = (crossing.get('captureTiming') or {}).get('loopBounds')
            if bounds:
                groups = bounds.get('physicalTailByKind', {})
                if (sum(g['bytes'] for g in groups.values()) != crossing['bytesFollowing'] or
                        sum(g['definitelyInsideBytes'] for g in groups.values()) != bounds['followingBytesDefinitelyInside']):
                    raise ValueError('capture tail physical volume mismatch')
            measured['crossing'] = crossing
        edges[name] = first_tick,last_tick
    if backlog is not None:
        backlog.pop('afterDropByMemberV1',None)
        if context_members:
            backlog['sampleContextV1']=dict(members=context_members,recipeRowsV1=recipe_rows,configRowsV1=config_rows,
                configComparisonsV1=config_comparisons,scope=SAMPLE_CONTEXT_SCOPE)
        else:
            backlog.pop('sampleContextV1',None)
            gaps={name:view['afterDropV1'] for name,view in config_comparisons.items() if 'afterDropV1' in view}
            if gaps:
                backlog['afterDropByMemberV1']=gaps
        backlog['memberFootprints'] = footprints
        backlog.pop('rotationBoundary',None)
        # Never skip an unbound endpoint to manufacture an adjacent pair.
        # These are row ticks, not times of writes or proof of a particular move.
        if failure and failure['stage']=='replace' and set(edges)==set(CAPTURE_MEMBERS[:2]):
            from ai_log_reader import capture_rotation_boundary
            prev,active=CAPTURE_MEMBERS[:2]
            boundary=capture_rotation_boundary(io_snapshot,(edges[prev][1],edge_refs.get(prev)),
                                                (edges[active][0],edge_refs.get(active)))
            if boundary:
                backlog['rotationBoundary']=boundary
        # t is the diagnostic drain time, not the time or kind of a lost
        # record. Equal tick/count pairs may be repeated rows or distinct drains.
        backlog['controllerMotionCandidates'] = motion_candidates(imu,projections,projected_counts)
        if legacy_ticks:
            clock=imu.clock_candidates.summary(legacy_ticks,unavailable=imu.capped)
            if clock:
                backlog['controllerMotionCandidates']['legacyClockV1']=clock
        if exact_motion:
            exact_counts, clocks=Counter(),Counter()
            for (identity,tick),n in exact_motion.items():
                state=motion_axis_state(imu,identity,tick)
                exact_counts[state]+=n
                if state in ('matchedWithAxes','axesOnlyLater'):
                    clocks[imu.axis_clocks.classify(identity,tick)]+=n
            backlog['controllerMotionCandidates']['reportedSequenceV1']=dict(
                readClockV1=imu.axis_clocks.summary(clocks),rowsByEvidence=exact_counts,scope='Deduplicated qualified controller samples only. '
                'Exact report key and retained IMU axes, not processing order, Host or game delivery.')
        backlog['controllerMotionCandidates']['duplicateSamples'] = duplicate_samples
        backlog['controllerMotionCandidates']['compactWindowsImu'] = dict(compact_sensor,
            neptuneInactivityProven=False)
        partial=any(m['physicalVolumeV1']['unterminatedTailBytes'] or m['physicalVolumeV1']['unclassifiedCompleteBytes']
                    for m in footprints.values())
        backlog['neptuneReceiptJoin'] = neptune_receipt_join(z,writer,end,imu,bindings,sdk_join,
            queue=backlog.get('queueSnapshot'),capture_partial=partial)
        backlog['noticeWindowV1']=window.summary()
        slots=[t['reportedSlots'] for t in notice_tails.values() if t['state']=='through-start']
        complete_count=notice_count-len(slots)
        backlog['noticeLineBoundaryV1']=dict(completeRows=complete_count,
            completeReportedSlots=total_dropped-sum(slots) if complete_count else None,
            unterminatedRows=len(slots),unterminatedReportedSlots=sum(slots) if slots else None,
            tails=notice_tails,scope='Writer notices through export start. Repeats included; not device loss.')
        backlog['contextEvictionsV1']=dict(reportedRows=context_rows,invalidRows=context_invalid,
            unreportedRows=notice_count-context_rows-context_invalid,limitReached=context_limit,
            slots=context_slots if context_rows else None,
            scope='Through export start only. Context slots are already included in dropped, not device loss.')
        summary=imu.summary()
        tail_rows=sum(t['state']=='through-start' for t in imu_tails.values())
        tail_offers=sum(t['representedOffers'] for t in imu_tails.values())
        summary['lineBoundaryV1']=dict(completeRows=imu.rows-tail_rows,
            completeRepresentedOffers=summary['representedOffers']-tail_offers,
            unterminatedRows=tail_rows,unterminatedRepresentedOffers=tail_offers,tails=imu_tails,
            scope='Partition of accepted writer IMU rows through export start. Not hardware packets or delivery.')
        backlog.update(neptuneImu=summary, members=members, noticeRows=notice_count, fingerprintLimitReached=capped,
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
    with boundary['fixture_temporary_directory'](script.parent.parent, prefix='sd-memory-', single_slot=True) as scratch:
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
                or c['emittedSamples'] != len(rows) or c['remainingSamples'] + len(rows) > 16
                or (not rows and c['remainingSamples']!=0)
                or any(k in c and not positive_u64(c[k]) for k in ('processSampleLimit','replyBudgetDeferralLimit'))):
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


class _EarlierSdkCommand(ValueError):
    # Kept distinct from arbitrary identity mismatches. No replay or binding.
    pass


def _sdk_emission_observation(view,receipt,ref,*,earlier=False):
    # Called only after sdk_receipts has validated the envelope. Counters
    # can repeat across replies and are not deltas of physical input loss.
    coverage=receipt.get('sdkFirstWitnessCoverage')
    emitted=bool(receipt['sdkFirstWitnesses'])
    state=('sample' if emitted else 'coverageOnly') if coverage else (
        'legacySample' if emitted else 'emptyUnreported')
    if earlier:
        state='earlierCommand'
    view['rows'][state]+=1
    view['firstByState'].setdefault(state,ref)
    if coverage:
        for key in ('remainingSamples','dropped','emissionFailures'):
            if coverage[key]:
                view['positiveRows'][key]+=1
                if key not in view['firstPositive']:
                    view['firstPositive'][key]=dict(ref,reported=coverage[key])


def _sdk_creation(sample):
    # HostSdkFirstWitness caches TargetCreationLifetimeEvidence.Capture at
    # creation. It is not a current target lookup or an OS device identity.
    life=sample.get('targetCreationLifetimeEvidence')
    if 'lifetimeKnown' not in sample:
        return dict(state='unreported')
    error='invalid SDK creation snapshot'
    known=sample['lifetimeKnown']
    if (type(known) is not bool or sample.get('lifetimeSnapshotScope')!=
            'captured-at-create;closed-is-not-current-dispose-result'):
        raise ValueError(error)
    if not known:
        if life is not None and (not isinstance(life,dict) or life.get('lifetimeToken') is not None
                                 or life.get('closed') is not True):
            raise ValueError(error)
        return dict(state='unknown')
    if (not isinstance(life,dict) or not same_typed_evidence((life.get('schema'),life.get('version')),(1,1))
            or life.get('source')!='caller-confirmed-sdk-target-object-lifecycle'
            or life.get('scope')!='host-local-SDK-object-creation-lifetime-diagnostic-only'
            or life.get('state')!='live' or life.get('reason')!='sdk-object-created'
            or life.get('gameInputUnverified') is not True
            or any(life.get(k) is not False for k in ('closed','disabled','osIncarnationProven',
                   'sdkOwnershipProven','steamConsumptionProven','protocolTupleIncluded'))):
        raise ValueError(error)
    namespace=life.get('namespace')
    prefix='target-creation-local:v1:'
    if not isinstance(namespace,str) or not namespace.startswith(prefix):
        raise ValueError(error)
    local=namespace[len(prefix):]
    if len(local)!=32 or any(c not in '0123456789abcdef' for c in local):
        raise ValueError(error)
    def ordinal(key):
        value=life.get(key)
        if (not isinstance(value,str) or not 1<=len(value)<=20 or not value.isascii()
                or not value.isdecimal() or value.startswith('0') or int(value)>=2**64):
            raise ValueError(error)
        return int(value)
    creation=ordinal('creationOrdinal')
    token='target-creation:v1:'+local+':'
    if creation>ordinal('attemptOrdinal') or life.get('lifetimeToken')!=token+str(creation):
        raise ValueError(error)
    if life.get('closedCreationOrdinal') is not None or life.get('closedLifetimeToken') is not None:
        prior=ordinal('closedCreationOrdinal')
        if prior>=creation or life.get('closedLifetimeToken')!=token+str(prior):
            raise ValueError(error)
    return dict(state='atCreation',tokenSha256=hashlib.sha256(life['lifetimeToken'].encode('ascii')).hexdigest())


def _creation_history(creations,writer,export,seen):
    # Classify against completed exports only. Store one first observation per
    # binding/token and one anchor per binding; no scan of unrelated history.
    counts,refs,updates=Counter(),{},{}
    for binding,tokens in creations.items():
        anchor=(*writer,'sdk-creation-anchor',*binding)
        previous=seen.get(anchor)
        for digest,ref in tokens.items():
            key=(*writer,'sdk-creation',*binding,digest)
            current=dict(ref,export=export)
            prior=seen.get(key)
            state=('seenEarlier' if prior else 'differentFromPrior' if previous else 'firstObservedBinding')
            counts[state]+=1
            if state not in refs:
                pair=refs[state]=dict(current=current.copy())
                if prior or previous:
                    pair['prior']=(prior or previous).copy()
            if not prior:
                updates[key]=current
            if not previous:
                updates.setdefault(anchor,current)
    return dict(bindingTokenPairs=counts,firstByState=refs,
                scope='Distinct known creation per writer PID/birth and complete Host binding; prior accepted '
                      'exports in replay order only. Different tokens do not date a recreation or prove a '
                      'disconnect. Multiple new tokens in a first export all count as first observed.'),updates


def sdk_receipts(frame, packets=None):
    # Session snapshots need not carry all modern scope fields. A reported
    # contradiction, however, cannot seed a binding for subsequent windows.
    if (any(k in frame and frame[k] is not expected for k,expected in (
            ('bindingCapturedBeforeRequest',True),('bindingTruncated',False),
            ('requestJsonDecoded',True),('transportSecretsRetained',False),
            ('hostSdkDeliveryProven',False),('physicalSuppressionProven',False),
            ('steamConsumptionProven',False),('gameConsumptionProven',False)))):
        raise ValueError('invalid SDK frame scope')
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
        # Some fast requests omit the binding tuple. Compare any actual
        # replay fields with the receipt, including exact numeric types.
        if ('commandSequenceSource' in bound and bound['commandSequenceSource']!='actual-command-envelope'
                or any(k in request and not same_typed_evidence(request[k],receipt[k]) for k in fields)):
            raise ValueError('SDK request binding mismatch')
        # TryAppend can emit a queued sample on a later ACK. Only quarantine
        # a strictly older command with the same complete binding. Never
        # reconstruct its wire request from the current ACK's replay fields.
        if (bound.get('commandSequenceSource')=='actual-command-envelope'
                and bound['commandSequence']<receipt['sequence']
                and host_text(bound.get('requestId'),160) and bound['requestId']!=receipt['requestId']
                and host_binding(bound)==host_binding(receipt)
                and frame['wireSampleSequence']==request['sampleSequence']
                and frame['wireMonotonicTick']==request['monotonicTick']
                and bound['monotonicTick']<=frame['wireMonotonicTick']):
            raise _EarlierSdkCommand('SDK sample from earlier command')
        if (any(bound[k] != receipt[k] or bound[k] is None for k in fields)
                or bound['commandSequence'] != receipt['sequence']
                or not bound['sampleSequence'] == frame['wireSampleSequence'] == request['sampleSequence']
                or not bound['monotonicTick'] == frame['wireMonotonicTick'] == request['monotonicTick']):
            raise ValueError('SDK witness identity mismatch')
        ordinal = sample['ordinal']
        if isinstance(ordinal, str) and ordinal.isascii() and ordinal.isdecimal() and len(ordinal) <= 20:
            ordinal = int(ordinal)
        if type(ordinal) is not int or not 0 < ordinal < 2**64:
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
        # HostSdkFirstWitness.Begin keys on canonical controls and live vs
        # other reason, not IMU, touch, device motion or SDK success.
        nonzero=any(values)
        first=witness.get('firstAttempt')
        returned=witness.get('firstReturned')
        selection='unreported'
        if 'selection' in sample:
            prefix='first-controls-nonzero-' if nonzero else 'first-controls-zero-'
            if sample['selection']==prefix+'attempt' and first is not False:
                selection='attempt'
            elif sample['selection']==prefix+'return-candidate' and first is not True and witness['outcome']=='returned':
                selection='returnCandidate'
            else:
                raise ValueError('invalid SDK selection')
        reason=sample.get('reason')
        selection_evidence=dict(selection=selection,firstAttempt=first,firstReturned=returned,
            reasonClass='liveFrame' if reason=='live-frame' else 'other' if isinstance(reason,str) and reason else 'unknown',
            scope='Host canonical buttons, sticks and triggers only. Zero does not exclude touch or IMU. '
                  'First attempt and first return may share a call. Not game delivery.')
        creation=_sdk_creation(sample)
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
                             argumentCheck=argument_check,creationV1=creation,
                             hostOk=receipt['ok'], sdkOutcome=witness['outcome'],
                             nonzeroControls=nonzero, selectionV1=selection_evidence, driver=sample.get('driverDeliveryProven'),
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
    def optional_object(value):
        if value is None:
            return {}
        if not isinstance(value, dict):
            raise ValueError('invalid host writer counters')
        return value
    writer = optional_object(row.get('logWriter'))
    shared = optional_object(writer.get('sharedQueue'))
    loss = (row.get('parameterWindow') or {}).get('loss') or {}
    values = {**{k: writer.get(k) for k in ('rejected', 'failed', 'invalid')},
            **{k: loss.get(k) for k in ('queueRejectedWindows', 'queueRejectedAttempts')},
            **{k: shared.get(k) for k in ('DroppedFull', 'DroppedBusy', 'DroppedClosed', 'Discarded')}}


    if any(v is not None and (type(v) is not int or not 0 <= v < 2**63) for v in values.values()):
        raise ValueError('invalid host writer counters')
    return values


def export_gap_details(groups):
    details = []
    for index, windows in enumerate(groups.values()):
        ordered = sorted(windows.items())
        for (_, (last, before, left_id)), (first, (_, after, right_id)) in zip(ordered, ordered[1:]):
            if first <= last + 1:
                continue
            delta = {}
            for key, a in before.items():
                b = after[key]
                delta[key] = b - a if type(a) is int and type(b) is int and 0 <= a <= b else None
            # HostVirtualSignalEvidence counts attempts in rejected diagnostic
            # windows. Neither shared queue drops nor these counters measure
            # input delivered to a game. Never sum different counter domains.
            missing = first - last - 1
            attempts = delta['queueRejectedAttempts']
            rejected = delta['queueRejectedWindows']
            comparison = 'unknown'
            if attempts is not None and rejected is not None:
                if rejected > attempts or (rejected == 0) != (attempts == 0):
                    comparison = 'inconsistent'
                elif attempts == missing:
                    comparison = 'equal'
                else:
                    comparison = 'below' if attempts < missing else 'above'
            # Window IDs advance even for unsuccessful diagnostic emission.
            # A reset or a missing counter cannot confirm a two-counter match.
            skipped = right_id-left_id-1 if right_id > left_id else None
            both = None if skipped is None or comparison in ('unknown','inconsistent') else (
                comparison == 'equal' and skipped == rejected)
            details.append(dict(bindingIndex=index, skippedWindowIds=skipped,
                                bothDiagnosticCountsMatch=both, firstMissing=last + 1, lastMissing=first - 1,
                                missingAttempts=missing, diagnosticRejectsVsGap=comparison,
                                gameInputLossProven=False,
                                nonAtomicWriterDelta=delta))
    return details


def _host_control_domain(controls):
    # These labels identify the SDK argument shape, not the physical device.
    domain=controls.get('domain')
    if domain=='SD64-button-bits;trigger-u16':
        return 'sd64'
    if domain=='Sony-data-only63-digital-mask;trigger-u8':
        return 'sony63'
    if domain=='HM-typed-buttons-and-Z/Rz-only;no-encoded-report-or-touch-semantics':
        return 'hmTyped'
    return 'unknown'


def _sony_stick_range(w):
    # HostVirtualSignalEvidence retains bytewise OR and AND, not numeric
    # extrema. An unequal bit proves variation, never direction or timing.
    raw=w.get('rawBytes')
    if raw is None:
        return 'unreported',None
    if not isinstance(raw,dict):
        return 'invalid',None
    n=w['attempts']
    if not n or w['controls']['attempted']['calls']!=n:
        return 'incomplete',None
    for field in ('rawArguments','typedArguments','missingArguments','rawOnlyCalls',
                  'mixedSemanticDomainCallsOmitted','observationFailures'):
        if field not in w:
            return 'incomplete',None
        if type(w[field]) is not int or not 0<=w[field]<2**63:
            return 'invalid',None
        if w[field]!=(n if field=='rawArguments' else 0):
            return 'incomplete',None
    for k in ('minLength','maxLength','coveredPrefixBytes'):
        if type(raw.get(k)) is not int or raw[k]!=63:
            return 'invalid',None
    masks=[]
    for k in ('orHex','andHex'):
        text=raw.get(k)
        if not isinstance(text,str) or len(text)!=126 or any(c not in '0123456789abcdefABCDEF' for c in text):
            return 'invalid',None
        masks.append(bytes.fromhex(text))
    union,common=masks
    if any(b & ~a for a,b in zip(union,common)) or (n==1 and union!=common):
        return 'invalid',None
    state=('varied' if union[:4]!=common[:4] else
           'centered' if union[:4]==bytes([128]*4) else 'constantOffCenter')
    return state,(union[:4],common[:4])


def _elite_stick_range(w):
    # HostVirtualSignalEvidence.AxisCounts aggregates SDK argument extrema,
    # not per-call values. Only Elite's first four axes use UnitStickAxis.
    typed=w.get('typed')
    if typed is None:
        return 'unreported',None
    axes=typed.get('axes') if isinstance(typed,dict) else None
    if not isinstance(axes,list) or len(axes)!=6:
        return 'invalid',None
    n=w['attempts']
    for field in ('typedArguments','rawArguments','missingArguments','mixedSemanticDomainCallsOmitted','observationFailures'):
        if field not in w:
            return 'incomplete',None
        if type(w[field]) is not int or not 0<=w[field]<2**63:
            return 'invalid',None
        if w[field]!=(n if field=='typedArguments' else 0):
            return 'incomplete',None
    if not n or w['controls']['attempted']['calls']!=n:
        return 'incomplete',None
    values=[]
    for name,axis in zip(('X','Y','Rx','Ry','Z','Rz'),axes):
        if not isinstance(axis,dict) or axis.get('axis')!=name:
            return 'invalid',None
        if name in ('Z','Rz'):
            continue
        counts=[axis.get(k) for k in ('finiteCalls','missingCalls','nonfiniteCalls')]
        if not all(type(v) is int and 0<=v<=n for v in counts) or sum(counts)!=n:
            return 'invalid',None
        if counts[0]!=n:
            return 'incomplete',None
        lo,hi=axis.get('min'),axis.get('max')
        if (not all(type(v) in (int,float) and 0<=v<=1 for v in (lo,hi))
                or lo>hi or (n==1 and lo!=hi)):
            return 'invalid',None
        values.append((float(lo),float(hi)))
    state=('varied' if any(lo!=hi for lo,hi in values) else
           'constantOffCenter' if any(lo!=0.5 for lo,_ in values) else 'centered')
    return state,tuple(values)


def sd64_sticks(window):
    """Aggregate OR only proves a nonzero axis somewhere in the SDK argument window."""
    raw = window.get('rawBytes') or {}
    if (window['controls'].get('domain') != 'SD64-button-bits;trigger-u16'
            or not isinstance(raw,dict)
            or any(type(raw.get(k)) is not int or raw[k]!=64 for k in ('minLength','maxLength','coveredPrefixBytes'))
            or any(not isinstance(raw.get(k),str) or len(raw[k])!=128 for k in ('orHex','andHex'))):
        return 'unknown'
    try:
        bits = bytes.fromhex(raw['orHex'])
        common = bytes.fromhex(raw['andHex'])
    except (KeyError, TypeError, ValueError):
        return 'unknown'
    if (len(bits)!=64 or len(common)!=64 or bits[:4]!=common[:4] or bits[:4]!=bytes((1,0,9,64))
            or any(b & ~a for a,b in zip(bits,common))
            or (window.get('attempts')==1 and bits!=common)):
        return 'unknown'
    return ('zero', 'left', 'right', 'bothInWindow')[any(bits[48:52]) + 2 * any(bits[52:56])]


def _activity_accounting(row, restored, frames):
    # Accumulator::submit observes each attempt, then either accepts the
    # same pad or increments rejected. These are not distinct packets.
    attempted=restored.get('actualSubmitAttempts',row.get('actualSubmitAttempts'))
    accepted=restored.get('hostAcceptedContent',row.get('hostAcceptedContent'))
    def count(obj,key):
        if not isinstance(obj,dict) or key not in obj:
            return None
        value=obj[key]
        if type(value) is not int or not 0<=value<2**64:
            raise ValueError('invalid activity counter')
        return value
    attempts=count(attempted,'samples')
    received=count(accepted,'samples')
    rejected=count(row,'hostRejectedAttempts')
    meaningful=count(attempted,'meaningfulFrames')
    if ((received is not None and frames>received) or
            (meaningful is not None and (frames>meaningful or
                (attempts is not None and meaningful>attempts) or
                (rejected is not None and meaningful-frames>rejected)))):
        raise ValueError('inconsistent activity content')
    if None in (attempts,received,rejected):
        return 'unreported',None
    if attempts!=received+rejected:
        raise ValueError('inconsistent activity submissions')
    state=('noAttempts' if not attempts else 'allRejected' if not received else
           'acceptedMeaningful' if frames else 'acceptedBelowThreshold')
    return state,(attempts,received,rejected)


def _activity_context(row,restored):
    # Accumulator::take clears channel counters and transitions but retains
    # the last source. A remembered Deck label alone is not a live sample.
    transitions=row.get('contextTransitions')
    mixed=row.get('mixedSourceOrTargetWindow')
    if (type(transitions) is not int or not 0<=transitions<2**64 or
            type(mixed) is not bool or mixed!=bool(transitions)):
        return 'unknown'
    if mixed:
        return 'mixed'
    if row.get('contextKnown') is not True or not isinstance(row.get('source'),str):
        return 'unknown'
    physical=restored.get('physicalBeforePublication',row.get('physicalBeforePublication'))
    samples=physical.get('samples') if isinstance(physical,dict) else None
    if type(samples) is not int or not 0<=samples<2**64:
        return 'unknown'
    if not samples:
        return 'noPhysicalSamples'
    if not row['source']:
        return 'unknown'
    return 'deckObserved' if row['source']=='neptune-hid' else 'otherObserved'


def observed_activity(z, writer, sticks, *, export_tick=None):
    from ai_log_reader import VIRTUAL_SAMPLE_FILES, idle_empty_channels_projection
    aliases=Counter(n.casefold() for n in z.namelist())
    present=set(z.namelist())
    if any(aliases[n]!=int(n in present) for n in VIRTUAL_SAMPLE_FILES):
        raise ValueError('ambiguous activity log')
    windows = {}
    counts = Counter()
    refs = {}
    submission_states,submission_refs=Counter(),{}
    contexts={}
    totals=Counter(attempts=0,accepted=0,rejected=0)
    for name,info in checked_log_group(z, VIRTUAL_SAMPLE_FILES).items():
        offset=0
        for number,(line,raw) in enumerate(_physical_log_records(z,info),1):
            start,offset=offset,offset+len(raw)
            if 'input-idle-window' not in line and '\\u' not in line:
                continue
            row = _record_json(line,name,number,start,raw)
            if (not isinstance(row,dict) or row.get('event') != 'input-idle-window'
                    or row.get('virtualTargetEnabled') is not True or not matches_writer(row, writer)):
                continue
            key = row.get('windowStartTick'),row.get('windowEndTick')
            if not all(type(t) is int and 0<=t<2**64 for t in key) or key[0]>key[1]:
                raise ValueError('invalid native activity window')
            if export_tick is not None and key[1]>export_tick:
                state='endsAfterStart'
            else:
                projection=idle_empty_channels_projection(row)
                if projection and projection['state']!='restored':
                    raise ValueError('invalid activity channel mask')
                restored=(projection or {}).get('fields',{})
                channel=restored.get('hostAcceptedContent',row.get('hostAcceptedContent'))
                frames=channel.get('meaningfulFrames') if isinstance(channel,dict) else None
                if type(frames) is not int or not 0<=frames<2**64:
                    state='unknownFrames'
                else:
                    category,balance=_activity_accounting(row,restored,frames)
                    context=_activity_context(row,restored)
                    if key not in windows:
                        windows[key]=frames,balance,context
                        if context not in contexts:
                            contexts[context]=dict(windows=0,meaningfulFrames=0,accountedWindows=0,
                                first=dict(member=name,line=number,byteOffset=start,byteLength=len(raw),
                                           rawLineSha256=hashlib.sha256(raw).hexdigest()))
                        bucket=contexts[context]
                        bucket['windows']+=1
                        bucket['meaningfulFrames']+=frames
                        if balance is not None:
                            bucket['accountedWindows']+=1
                            bucket.setdefault('totals',Counter()).update(dict(zip(('attempts','accepted','rejected'),balance)))
                        submission_states[category]+=1
                        if balance is not None:
                            totals.update(dict(zip(('attempts','accepted','rejected'),balance)))
                        if category not in submission_refs:
                            submission_refs[category]=dict(member=name,line=number,byteOffset=start,
                                byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
                    elif windows[key]!=(frames,balance,context):
                        raise ValueError('invalid native activity window')
                    state='restoredEmpty' if 'hostAcceptedContent' in restored else 'inline'
            counts[state]+=1
            if state not in refs:
                refs[state]=dict(member=name,line=number,byteOffset=start,byteLength=len(raw),
                                 rawLineSha256=hashlib.sha256(raw).hexdigest())
    if not windows:
        return None
    # Native windows are [start,end); SDK first and last are inclusive.
    # Index the maximum end at each start, including overlapping rotations.
    from bisect import bisect_right
    active = sorted(key for key,(frames,_,_) in windows.items() if frames)
    starts,ends=[],[]
    for left,right in active:
        if left<right:
            starts.append(left)
            ends.append(max(ends[-1],right) if ends else right)
    timing=Counter()
    for first,last in sticks.values():
        if first is None or last is None:
            timing['missingTick']+=1
        elif export_tick is not None and last>export_tick:
            timing['crossesExportStart' if first<=export_tick else 'afterExportStart']+=1
        else:
            i=bisect_right(starts,last)
            timing['overlap' if i and ends[i-1]>first else 'noOverlap']+=1
    return dict(meaningfulFrames=sum(frames for frames,_,_ in windows.values()), activeWindows=len(active),
                sd64StickWindowsOverlapping=timing['overlap'],
                windowEvidenceV1=dict(rows=counts,distinctWindows=len(windows),firstByState=refs,
                    stickTimingV1=dict(windows=timing,scope='Distinct nonzero SD64 stick windows. '
                        'Only complete SDK time spans through export start are compared to active Native '
                        'intervals. The nonzero value has no individual timestamp. Not a frame match.'),
                    contextV1=dict(byState=contexts,
                        scope='Distinct windows. deckObserved requires known Neptune source, physical samples '
                              'and no reported context transition. Mixed includes source, target, mask or power '
                              'changes. Totals cover accounted windows only. Co-occurrence is not attribution.'),
                    submissionV1=dict(windows=submission_states,firstByState=submission_refs,
                        totals=totals if submission_states['unreported']<len(windows) else None,
                        scope='Totals only for distinct windows reporting attempts, accepted and rejected. '
                              'Below threshold includes neutral pads. Mixed contexts possible. Not unique '
                              'packets, game consumption or evidence of a specific device.'),
                    scope='Enabled export-writer rows. Whole windows ending through export start; '
                          'totals deduplicate identical tick bounds. Empty accepted content is not '
                          'proof of idle hardware or game delivery. Overlap is temporal only.'))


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
            if type(controls.get(field)) is not int or controls[field]!=expected:
                conflicts.append(field)
        if (type(count) is not int or not 0 <= count <= controls['calls']
                or bool(count) != bool(controls.get(name + 'MaskOr'))
                or (controls.get(name + 'MaskAnd') and count != controls['calls'])):
            conflicts.append(name + 'Calls')
    for field, data in (('buttonsOrHex', bits), ('buttonsAndHex', common)):
        mask=controls.get(field)
        if (not isinstance(mask,str) or not 1<=len(mask)<=16
                or any(c not in '0123456789abcdefABCDEF' for c in mask)
                or int(mask,16)!=int.from_bytes(data[8:16],'little')):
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
        self.signal_members = {}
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


def _host_stick_period(ticks,export_tick):
    first,last=ticks
    if first is None or last is None:
        return 'missingTick'
    if export_tick is None:
        return 'unbound'
    if first>export_tick:
        return 'afterExportStart'
    return 'crossesExportStart' if last>export_tick else 'throughStart'


def host_signal_inventory(members):
    state=('missing' if not members else 'empty' if not any(m['bytes'] for m in members.values())
           else 'windowsListed' if any(m['windows'] for m in members.values())
           else 'legacyOnly' if any(m['ordinary'] for m in members.values()) else 'noSignalRows')
    return dict(state=state,members={name:m.copy() for name,m in members.items()},
                scope='Physical rows across rotations, including duplicates and unbound Hosts. '
                      'Windows include tails, not extra SDK calls. Absence does not prove inactivity.')


def host_windows(z, bindings, seen, *, sticks=None, row_counts=None, unmatched=None, export_tick=None, inventory=None):
    """Count parameter windows once, including tail summaries without extra SDK calls."""
    added = {}
    matched = 0
    rows = Counter()
    local = set()
    rejected = {}
    groups = {}
    carriers=tuple('input-host-signal.log'+suffix for suffix in ('.prev','.1','','.previous'))
    present=set(z.namelist())
    aliases=Counter(n.casefold() for n in z.namelist())
    if any(aliases[n]!=int(n in present) for n in carriers):
        raise ValueError('ambiguous host signal log')
    members=checked_log_group(z, carriers)
    names=list(members)
    elite_refs,sony_refs,sd_refs={},{},{}
    # A later export may contain the same immutable Host window but a
    # different boundary. Never store period classifications in history.
    elite_periods,sony_periods,sd_periods={},{},{}
    signals=unmatched.signal_members if unmatched is not None else {}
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
                signals.update({n:m.copy() for n,m in previous.signal_members.items()})
                if inventory is not None:
                    inventory.update(host_signal_inventory(signals))
                unmatched.rows = previous.rows.copy()
                unmatched.neutral = previous.neutral.copy()
                unmatched.total = previous.total
                if row_counts is not None and unmatched.total:
                    row_counts['unwitnessedHost'] = unmatched.total
                return None, {}
    digests = {}
    for name in names:
        signal=signals[name]=dict(bytes=members[name].file_size,ordinary=0,tails=0,windows=0)
        digest = digests[name] = hashlib.sha256() if cache else None
        offset=0
        for record,(line,raw) in enumerate(_physical_log_records(z,members[name]),1):
            start,offset=offset,offset+len(raw)
            if digest is not None:
                digest.update(raw)
            row = _record_json(line,name,record,start,raw)
            if row.get('kind') not in ('host-virtual-signal', 'host-virtual-signal-tail'):
                continue
            signal['ordinary' if row['kind']=='host-virtual-signal' else 'tails']+=1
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
            signal['windows']+=1
            request = row['request']
            if request.get('hostInstanceId') not in bindings:
                rows['unwitnessedHost'] += 1
                if unmatched is not None:
                    unmatched.add(line, row=row)
                continue
            # CaptureBindingTuple and ordinary signal rows clip identity
            # strings. A matching prefix cannot establish an exact binding.
            if request.get('bindingTextTruncated') is not False:
                flag=request.get('bindingTextTruncated')
                reason=('bindingTruncationUnreported' if 'bindingTextTruncated' not in request else
                        'bindingTextTruncated' if flag is True else 'invalidBindingTruncation')
                rows[reason]+=1
                if unmatched is not None:
                    unmatched.add(line,row=row)
                continue
            binding = host_binding(request)
            if binding not in bindings[request['hostInstanceId']]:
                rows['unwitnessedBinding'] += 1
                if unmatched is not None:
                    unmatched.add(line, row=row)
                continue
            # JSON booleans and floats can compare equal to integer history keys.
            if any(type(value) is not int or not 0 <= value < 2**63 for value in
                   (w['bindingGeneration'], request['bindingGeneration'], w['windowId'])):
                raise ValueError('invalid host window identity')
            if w['bindingGeneration'] != request['bindingGeneration']:
                raise ValueError('host generation mismatch')
            key = ('host-window', binding, w['bindingGeneration'], w['windowId'])
            loss = w.get('loss', {})
            if not isinstance(loss, dict):
                raise ValueError('invalid host loss counters')
            if any(type(loss[k]) is not int or not 0 <= loss[k] < 2**63 for k in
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
            if type(first) is not int or type(last) is not int or not 0 <= first <= last < 2**63:
                raise ValueError('invalid host ordinal')
            diagnostic_counts = writer_counters(row)
            groups.setdefault(key[:-1], {})[first] = (last, diagnostic_counts, w['windowId'])
            if last - first + 1 != counts[0]:
                raise ValueError('host ordinal span')
            neutral = w['neutral']['Calls']
            if type(neutral) is not int or not 0 <= neutral <= counts[0]-counts[4]:
                raise ValueError('invalid host neutral calls')
            ticks = (w['first'].get('tick'),w['last'].get('tick'))
            if any(type(t) is not int or not 0<=t<2**64 for t in ticks if t is not None):
                raise ValueError('invalid host tick')
            if any(t is not None and (type(t) not in (int,float) or not 0 <= t <= 65535)
                   for t in (c['ltMax'],c['rtMax'])):
                raise ValueError('invalid host trigger')
            bits = c['buttonsOrHex']
            if not isinstance(bits,str) or not 1 <= len(bits) <= 16 or any(x not in '0123456789abcdefABCDEF' for x in bits):
                raise ValueError('invalid host button mask')
            domain=_host_control_domain(w['controls'])
            axes=sd64_sticks(w)
            check=sd64_summary_check(w,axes)
            sd_masks=None
            if domain=='sd64':
                if (binding[3],binding[8])!=('steamdeck','steam-deck-composite'):
                    check='binding-mismatch'
                elif check in ('matched','unknown') and any(k in w and (type(w[k]) is not int or w[k]!=expected) for k,expected in (
                        ('rawArguments',counts[0]),('typedArguments',0),('missingArguments',0),
                        ('rawOnlyCalls',0),('mixedSemanticDomainCallsOmitted',0),('observationFailures',0))):
                    check='partial'
                if axes!='unknown':
                    sd_masks=tuple(bytes.fromhex(w['rawBytes'][k])[48:56] for k in ('orHex','andHex'))
                if check!='matched':
                    axes='unknown'
            elite=sony=None
            if domain=='sony63' and binding[3]==binding[8]=='dualsense-edge':
                sony=_sony_stick_range(w)
            if domain=='hmTyped' and (binding[3],binding[8])==('elite','xbox-elite-v2'):
                elite=_elite_stick_range(w)
            value = (*counts, int(c['buttonsOrHex'], 16), c['ltMax'], c['rtMax'],
                     w['neutral']['Calls'], axes, check,
                     tuple(c.get(k) for k in ('touchCalls', 'clickCalls', 'touchMaskOr', 'clickMaskOr'))
                     if axes != 'unknown' else None,
                     # Loss is captured with this immutable disk window. A duplicate
                     # must not silently replace a counter used for gap diagnostics.
                     tuple(diagnostic_counts.values()),
                     w['first'].get('tick'), w['last'].get('tick'), sd_masks, sony, elite, domain, first, last)
            if not same_typed_evidence(seen.get(key, added.get(key, value)), value):
                raise ValueError('conflicting host window')
            if None not in ticks and ticks[1] < ticks[0]:
                raise ValueError('invalid host tick order')
            if key not in local and (elite or sony or domain=='sd64'):
                if domain=='sd64':
                    state,refs,periods=axes,sd_refs,sd_periods
                elif sony:
                    state,refs,periods=sony[0],sony_refs,sony_periods
                else:
                    state,refs,periods=elite[0],elite_refs,elite_periods
                period=_host_stick_period(ticks,export_tick)
                view=periods.setdefault(period,dict(windows=Counter(),firstByState={}))
                view['windows'][state]+=1
                if state not in view['firstByState']:
                    ref=dict(member=name,record=record,line=record,firstTick=ticks[0],lastTick=ticks[1],
                             byteOffset=start,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest(),
                             textSha256=hashlib.sha256(line.encode('utf-8')).hexdigest())
                    view['firstByState'][state]=ref
                    refs.setdefault(state,ref)
            if sticks is not None and axes in ('left','right','bothInWindow'):
                sticks[key]=ticks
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
        # Export totals include previously seen windows once per binding.
        # HostVirtualSignalEvidence._loss survives binding resets. A snapshot
        # is a lifetime counter, not a delta attributable to this binding.
        host_max = {}
        for group, count in rejected.items():
            host = group[1][1]
            host_max[host] = max(host_max.get(host, 0), count)
        missing_hosts = {group[1][1] for group in groups} - host_max.keys()
        export_counts = {group: Counter() for group in groups}
        domains,eligibility=Counter(),Counter()
        elite_states,sony_states=Counter(),Counter()
        for key in local:
            v = added[key] if key in added else seen[key]
            domain=v[-3]
            if v[-5] is not None:
                sony_states[v[-5][0]]+=1
            if v[-4] is not None:
                elite_states[v[-4][0]]+=1
            domains[domain]+=1
            eligibility['otherFormat' if domain in ('sony63','hmTyped') else
                        'unknownFormat' if domain=='unknown' else
                        'insufficientSd64' if v[11]=='unknown' else
                        'zeroSd64' if v[11]=='zero' else 'nonzeroSd64']+=1
            export_counts[key[:-1]].update(windows=1, attempts=v[0], returned=v[1],
                threw=v[2], pending=v[3], live=v[4], neutral=v[10],
                nonzeroButtonOrTriggerWindows=int(any(v[7:10])))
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
                     controlDomainsV1=dict(exportWindows=domains,newWindows=Counter(v[-3] for v in added.values()),
                         stickEligibility=eligibility,
                         scope='Distinct bound windows in this export, including previously seen windows. '
                               'SDK argument format only, not physical source or game delivery. Sony and HM '
                               'are not SD64. Nonzero aggregate does not prove individual frame timing.'),
                     newSd64StickWindows=Counter(v[11] for v in added.values()),
                     newSd64ControlChecks=Counter(v[12] for v in added.values()),
                     exportBindingCounts=[dict(bindingIndex=index, persona=g[1][3], epoch=g[1][2],
                         powerGeneration=g[1][5], bindingGeneration=g[2], firstOrdinal=min(groups[g]),
                         hostLifetimeRejectedAttemptsObservedMax=rejected.get(g), **counts)
                         for index, (g, counts) in enumerate(export_counts.items())],
                     exportRanges=[dict(persona=group[1][3], firstOrdinal=min(entries),
                                        lastOrdinal=max(last for last, _, _ in entries.values()))
                                   for group, entries in groups.items()],
                     exportGaps=export_gaps,
                     exportInteriorGaps=sum(g['lastMissing']-g['firstMissing']+1 for g in export_gaps),
                     retainedInteriorGaps=gaps,
                     exportQueueRejectedAttempts=sum(host_max.values()) if not missing_hosts else None,
                     exportQueueRejectedHostsUnknown=len(missing_hosts),
                     neutralCalls=sum(v[10] for v in added.values()),
                     returned=sum(v[1] for v in added.values()), threw=sum(v[2] for v in added.values()),
                     liveFrameCalls=sum(v[4] for v in added.values()),
                     buttonCallsObserved=sum(v[5] for v in added.values()),
                     triggerCallsObserved=sum(v[6] for v in added.values()),
                     nonzeroButtonOrTriggerWindows=sum(any(v[7:10]) for v in added.values()))
        if sd_refs:
            stats['sd64StickRangesV1']=dict(
                exportWindows=Counter({state:sum(v['windows'][state] for v in sd_periods.values())
                                       for state in sd_refs}),
                newWindows=Counter(v[11] for v in added.values() if v[-3]=='sd64'),
                firstByState=sd_refs,byAttemptSpanV1=sd_periods,
                scope='Bound windows reporting the SD64 domain only. Require Steam Deck composite binding '
                      'and matching controls for stick classification. Aggregate nonzero stick bytes '
                      'do not identify a particular frame or demonstrate delivery.')
        if sony_refs:
            stats['sonyStickRangesV1']=dict(
                exportWindows=sony_states,
                newWindows=Counter(v[-5][0] for v in added.values() if v[-5] is not None),
                firstByState=sony_refs,byAttemptSpanV1=sony_periods,
                scope='Bound DualSense Edge 63-byte SDK arguments only. OR/AND across bytes 0-3; '
                      'centered means constant encoded 128, not physical rest or game delivery. '
                      'Variation has no direction or time. One-based member record; text hash excludes BOM and delimiter.')
        if elite_states:
            stats['eliteStickRangesV1']=dict(exportWindows=elite_states,firstByState=elite_refs,
                newWindows=Counter(v[-4][0] for v in added.values() if v[-4] is not None),
                byAttemptSpanV1=elite_periods,
                scope='Distinct bound Elite HM windows. Stick argument extrema only: exact 0.5 center, '
                      'not a deadzone, device input, SDK success or delivery. Record is one-based in member '
                      'scan order; text hash excludes initial BOM and separator.')
        for label in ('sonyStickRangesV1','eliteStickRangesV1','sd64StickRangesV1'):
            if label in stats:
                stats[label]['scope']+=(' One-based physical LF line; raw byte span and SHA256 include '
                    'any initial BOM and terminator. All retained windows; byAttemptSpanV1 partitions first/last SDK '
                    'argument ticks against this export start, not write time. Crossing windows are not split.')
    if inventory is not None:
        inventory.update(host_signal_inventory(signals))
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
    from ai_log_reader import DuplicateJsonKeyError, evidence_json_loads, export_operation_record
    if len(manifest['exportOperation'])>4096:
        raise ValueError('invalid export operation')
    try:
        op = evidence_json_loads(manifest['exportOperation'])
    except DuplicateJsonKeyError:
        raise DuplicateField('duplicate JSON field') from None
    if not isinstance(op,dict):
        raise ValueError('invalid export operation')
    writer = (op.get('writerPid'), op.get('writerProcessCreation100ns'))
    pid, birth = writer
    if not valid_process_identity(pid, birth) or str(pid) != manifest['processId']:
        raise ValueError('manifest writer identity')
    # Native constructs PID-startTick-ordinal before the export starts.
    # Validate the embedded counters even for monitor-only replay, which
    # has no controller session header to cross-check. Never trust filenames.
    if 'schema' in op or 'scope' in op:
        # Versioned exports must agree with quick intake and joint replay.
        # Never downgrade a malformed modern receipt to legacy parsing.
        if export_operation_record(dict(exportOperation=op))['state']!='reported-process-operation':
            raise ValueError('invalid export operation')
        return manifest, op, writer
    # Older unversioned receipts can omit the separate ordinal.
    identifier = op.get('id')
    if not isinstance(identifier,str):
        raise ValueError('invalid export operation')
    tick = op.get('startedTickMs')
    ordinal = op.get('ordinal', identifier.rpartition('-')[2])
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
        warnings = [w for name in CAPTURE_MEMBERS
                    if (w := capture_size_warning([e for e in z.infolist() if e.filename == name],name))]
        if warnings:
            report['unreadCaptureSizeWarnings'] = warnings
        if device is None:
            report['machineResolved'] = False
            report['manufacturer'] = machine['manufacturer']
        seen.update(new_decisions)
        seen.update(fresh_failures)
        seen.update(interval_keys)
        return report
    lines = _session_records(z)
    header = next(lines)[0]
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
    sdk_join=_SdkFrameJoin()
    sdk_periods,sdk_refs=Counter(),{}
    stamp_states,stamp_refs=Counter(),{}
    creation_states,creation_refs,creations=Counter(),{},{}
    key_states,key_refs=Counter(),{}
    wire_states,wire_refs=Counter(),{}
    emission=dict(rows=Counter(),firstByState={},positiveRows=Counter(),firstPositive={},
                  scope='Session rows through export start. Only a validated sample can seed a Host binding. '
                        'Earlier-command samples are excluded from replay and binding; sequence order alone '
                        'does not prove why a later reply carried the sample. '
                        'Positive rows overlap; remainingSamples is pending at response, dropped and emissionFailures '
                        'are cumulative observations. Do not sum counters or infer input loss or delivery.')
    for row,number,offset,raw in lines:
        if row.get('category') == 'virtual-sdk-first-witness':
            # The session snapshot may be copied after export admission.
            # Neither late nor undated rows can seed Host binding, seen
            # history or the optional replay queue for this export.
            period=_sdk_capture_period(row,end)
            sdk_periods[period]+=1
            ref=dict(member='virtual-adaptation-session.jsonl',line=number,
                     byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
            sdk_refs.setdefault(period,ref)
            if period not in ('beforeStart','atStart'):
                continue
            clock=_sdk_native_clock(row)
            wire_states[clock]+=1
            wire_refs.setdefault(clock,ref)
            if clock=='wireAfterCapture':
                continue
            key_state=_sdk_witness_key_state(row)
            if key_state in ('invalidStamp','conflict'):
                error=ValueError('invalid SDK witness key')
                error.record_failure=_bad_record(ref['member'],number,offset,raw)
                raise error
            key_states[key_state]+=1
            key_refs.setdefault(key_state,ref)
            try:
                # sdk_witnesses enforces at most one sample per response.
                receipts=tuple(sdk_receipts(row['firstSample'], packets))
            except _EarlierSdkCommand:
                _sdk_emission_observation(emission,row['firstSample']['nativeReceiptJson'],ref,earlier=True)
                continue
            for identity, evidence in receipts:
                stamp=_sdk_stamp_state(row)
                stamp_states[stamp]+=1
                stamp_refs.setdefault(stamp,ref)
                if stamp in ('invalidStamp','commandConflict'):
                    error=ValueError('invalid SDK carrier stamp')
                    error.record_failure=_bad_record(ref['member'],number,offset,raw)
                    raise error
                sdk_join.add(row['firstSample'],ref,row['capturedTickMs'],source_conflict=stamp=='sourceConflict')
                if packets is not None and identity in packets:
                    field = 'projectedStateSha256' if evidence['persona']=='elite' else 'argumentHash'
                    evidence[field] = hashlib.sha256(packets[identity]).hexdigest()
                binding=host_binding(row['firstSample']['nativeReceiptJson'])
                bindings.setdefault(identity[1], set()).add(binding)
                creation=evidence['creationV1']
                creation_states[creation['state']]+=1
                creation_refs.setdefault(creation['state'],ref)
                if creation['state']=='atCreation':
                    creations.setdefault(binding,{}).setdefault(creation['tokenSha256'],ref)
                key = (*writer, 'sdk', *identity)
                if seen.get(key, sdk.get(key, evidence)) != evidence:
                    raise ValueError('conflicting SDK witness')
                if key not in seen:
                    sdk[key] = evidence
            _sdk_emission_observation(emission,row['firstSample']['nativeReceiptJson'],ref)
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
    receipts=_export_receipts(z)
    backlog['queueSnapshot'] = capture_queue_snapshot(z, writer, op, backlog=backlog,receipts=receipts)
    conflict,marker_update=capture_marker_history(receipts,op,writer,seen)
    baseline={} if conflict else seen
    backlog['queueProgress'], queue_update = queue_progress(backlog['queueSnapshot'], op, writer, baseline)
    domain_update = {}
    if 'domainActivitySnapshotV1' in backlog:
        backlog['domainActivityV1'], domain_update = domain_activity_progress(
            backlog.pop('domainActivitySnapshotV1'), op, writer, baseline)
    from ai_log_reader import capture_io_progress
    ordinal=int(op.get('ordinal',op['id'].rpartition('-')[2]))
    progress,io_update=capture_io_progress(backlog.get('ioSnapshot'),ordinal,writer,baseline)
    if progress:
        backlog['ioProgressV1']=progress
    if conflict:
        backlog['captureMarkerConflictV1']=conflict
        for field in ('queueProgress','ioProgressV1'):
            if backlog.get(field):
                backlog[field]=dict(comparison='running-marker-conflict',ordinal=ordinal,delta=None)
        queue_update,domain_update,io_update={},{},{}
    samples = read_input(z, writer, end, capture=capture, powers=powers, backlog=backlog, bindings=bindings, sdk_join=sdk_join)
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
    creation_history,creation_updates=_creation_history(creations,writer,op['id'],seen)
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
                  sdkCaptureWindowV1=dict(rows=sdk_periods,firstByPeriodV1=sdk_refs,emissionV1=emission,frameJoinV1=sdk_join.summary(),
                      creationV1=dict(rows=creation_states,firstByState=creation_refs,
                          historyV1=creation_history,bindingsWithKnownCreation=len(creations),
                          bindingsWithMultipleCreations=sum(len(v)>1 for v in creations.values()),
                          scope='Same-command SDK rows in this export only. Creation snapshot per Host binding, '
                                'not current liveness, disposal, OS incarnation, ownership or game delivery.'),
                      witnessKeyV1=dict(rows=key_states,firstByState=key_refs,
                          scope='Through export start, excluding inverted clocks. Native SDK identity projection '
                                'versus receipt, including earlier commands. Not proof of same-command delivery.'),
                      carrierStampV1=dict(rows=stamp_states,firstByState=stamp_refs,
                          scope='Same-command SDK witnesses. Pre-submit Host, epoch, power and final acceptance '
                                'versus receipt and sample. Topology or continuity conflicts exclude the read '
                                'from frame and IMU joins, not the SDK call. Legacy missing keys are unknown.'),
                      nativeClockV1=dict(rows=wire_states,firstByState=wire_refs,
                          scope='Dated rows through export start only. Native wire and capture ticks, not Host '
                                'clock or SDK duration. Same tick does not prove order. Inverted rows excluded '
                                'from emission summary, binding, history and replay.'),
                      scope='Session rows by Native capturedTickMs, '
                      'not SDK invocation time. Only dated rows through export start can supply bindings. '
                      'Coverage-only rows need not contain an SDK witness.'),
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
    report['hostSignalInventoryV1'] = {}
    report['hostWindows'], added = host_windows(z, bindings, host_history, sticks=sticks,
        row_counts=report['hostWindowRows'], unmatched=unmatched, export_tick=end,
        inventory=report['hostSignalInventoryV1'])
    report['padCounterEvidence'] = pad_counter_evidence(flow, report['hostWindows'])
    # Check the remaining archive evidence before launching any private SDK
    # work. Keep FPS rows provisional until the SDK batch also succeeds.
    pending_fps = {}
    report['exportActivityTimeOverlapOnly'] = observed_activity(z, writer, sticks, export_tick=end)
    report['fpsHistory'] = fps_history(z, writer, snap, prior, recovery['exportRecoveryIntervals'], recovery['exportResumeWindows'], op, pending=pending_fps, receipts=receipts)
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
    seen.update(marker_update)
    seen.update(queue_update)
    seen.update(domain_update)
    seen.update(io_update)
    seen.update(observed_exports)
    seen.update(new_decisions)
    seen.update(fresh_failures)
    seen.update(interval_keys)
    seen.update(finals)
    seen.update(sdk)
    seen.update(creation_updates)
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


def _session_records(archive):
    name='virtual-adaptation-session.jsonl'
    if sum(n.casefold()==name for n in archive.namelist())!=1:
        raise ValueError('missing or ambiguous virtual session')
    offset=0
    for number,(line,raw) in enumerate(_physical_log_records(archive,checked_member(archive,name)),1):
        yield _record_json(line,name,number,offset,raw),number,offset,raw
        offset+=len(raw)


def _sdk_capture_period(row,end):
    captured=row.get('capturedTickMs')
    if type(captured) is not int or not 0<=captured<2**64:
        return 'invalidTick' if 'capturedTickMs' in row else 'unreportedTick'
    return 'afterStart' if captured>end else 'atStart' if captured==end else 'beforeStart'


def _sdk_native_clock(row):
    # Both are GetTickCount64 in Native. Only quarantine a consistent pair
    # of reported wire ticks. Malformed or disagreeing copies still have
    # to be rejected by the normal sequence and identity checks.
    frame=row['firstSample']
    wire=frame['wireMonotonicTick']
    replay=frame['replayRequest']['monotonicTick']
    if not positive_u64(wire) or not positive_u64(replay) or wire!=replay:
        raise ValueError('invalid SDK sequence')
    captured=row['capturedTickMs']
    return 'wireAfterCapture' if wire>captured else 'sameTick' if wire==captured else 'wireBeforeCapture'


def session_hosts(archive,end):
    # Reserve history for all potentially eligible bindings, but never read
    # a late or undated row's payload when full replay would skip it.
    hosts=set()
    records=_session_records(archive)
    next(records,None)
    for row,_,_,_ in records:
        if (row.get('category')=='virtual-sdk-first-witness'
                and _sdk_capture_period(row,end) in ('beforeStart','atStart')
                and _sdk_native_clock(row)!='wireAfterCapture'):
            receipt=row['firstSample']['nativeReceiptJson']
            if receipt.get('sdkFirstWitnesses'):
                hosts.add(receipt['hostInstanceId'])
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
    if isinstance(error, RuntimeError) and str(error).startswith('FIXTURE_STORAGE_PENDING_SCRATCH: '):
        report.update(reason='FIXTURE_STORAGE_PENDING_SCRATCH', batchStopped=True)
    if ((isinstance(error, RuntimeError) and str(error)=='FIXTURE_STORAGE_FREE_SPACE') or
            (isinstance(error, OSError) and (error.errno==errno.ENOSPC or getattr(error,'winerror',None) in (39,112)))):
        report.update(reason='FIXTURE_STORAGE_FREE_SPACE', batchStopped=True)
    if hasattr(error,'record_failure'):
        report['rejectedRecordV1']=error.record_failure
    if isinstance(error, ValueError) and hasattr(error, 'capture_size_warning'):
        report['unreadCaptureSizeWarnings'] = [error.capture_size_warning]
    if isinstance(error, UnicodeDecodeError) and hasattr(error, 'monitor_boundary'):
        report['monitorUtf8Boundary'] = error.monitor_boundary
    if isinstance(error, BadZipFile) and hasattr(error, 'container_reason'):
        report['reason'] = error.container_reason
    if isinstance(error, ValueError) and str(error) in ('missing export identity', 'missing session export identity',
                                                'oversize log row', 'oversize Host cost row', 'duplicate JSON field',
                                                'conflicting controller motion sample','controller motion sample limit',
                                                'ambiguous or encrypted log member', 'unsupported log compression',
                                                'invalid compressed log size', 'unexpected Host cost log size or duplicate',
                                                'invalid SDK witness scope', 'invalid SDK witness coverage', 'invalid SDK selection', 'invalid SDK creation snapshot',
                                                'invalid SDK frame scope', 'invalid SDK carrier stamp', 'invalid SDK witness key', 'SDK request binding mismatch',
                                                'invalid SDK host status', 'invalid export operation',
                                                'invalid host writer counters', 'invalid host window identity', 'unsupported host window version', 'invalid native pad flow', 'invalid native pad withdrawal', 'invalid input queue receipt', 'invalid input capture IO receipt',
                                                        'invalid touchpad consumer evidence'):
        report['reason'] = str(error)
        if report['reason'] == 'missing session export identity' and hasattr(error, 'pad_diagnostic'):
            report['unboundPadDiagnostic'] = error.pad_diagnostic
    return report


def replay(paths, monitor_only=None, *, win5=False, sdk_replay=False):
    gap_starts, gap_views, file_windows, queue_windows = {}, {}, {}, {}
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
                    _,operation,writer = export_identity(archive)
                    if host_plan is not None:
                        hosts = session_hosts(archive,export_number(operation['startedTickMs']))
            except (BadZipFile, CompressionError, EOFError, OSError, ValueError, KeyError,
                    TypeError, AttributeError, RuntimeError) as error:
                # No writer means no history was reserved. Preserve the original
                # failure without holding tracebacks or rereading a damaged ZIP.
                # Host-only failures still need full replay for diagnostics.
                refusal = rejection(path, error)
                if refusal.get('batchStopped'):
                    yield refusal
                    return
                if writer is None:
                    preflight_failures[len(planned)] = refusal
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
                    monitor_queue_progress(history,writer,queue_windows)
        except (BadZipFile, CompressionError, EOFError, OSError, ValueError, KeyError,
                StopIteration, TypeError, AttributeError, RuntimeError, subprocess.SubprocessError) as error:
            report = rejection(path, error)
            if report.get('batchStopped'):
                yield report
                return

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
                queue_windows.pop(writer,None)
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


_LOADER_STOP_CAUSES=frozenset((
    'job-create-failed','launch-failed','ownership-failed','environment-failed','runtime-stop',
    'loader-exited','connection-recycle','connection-rebuild','connection-reopen','explicit-off',
    'steam-unknown','steam-absent','wait-failed','launch-policy-blocked','launch-power-retired'))


def _loader_stop_result(row):
    # GetExitCodeProcess runs only after WAIT_OBJECT_0. It has a distinct
    # last-error slot from the wait. Neither proves Job or binding teardown.
    wait='loaderStopWait'
    err='loaderStopWaitError'
    query='loaderStopExitQueryErrorV1'
    code='loaderStopExitCode'
    root='loaderStopRootExited'
    known='loaderStopExitKnown'
    job='loaderStopHadJobV1'
    empty='loaderStopJobEmptyConfirmed'
    flags=(root,known,job,empty,'loaderStopBindingDestroyed')
    out={k:row[k] for k in flags if type(row.get(k)) is bool}
    if (any(k in row and k not in out for k in flags) or
        any(k in row and (type(row[k]) is not int or not 0<=row[k]<1<<32) for k in (wait,err,query,code)) or
        (out.get(job) is False and out.get(empty) is True)):
        return dict(state='inconsistent')
    observation='loaderStopJobObservationV1'
    job_error='loaderStopJobQueryError'
    if observation in row or job_error in row:
        label=row.get(observation)
        if (out.get(job) is not True or out.get(empty) is not False or
                label not in ('query-failed','deadline','closed-before-query') or
                (job_error in row and (label!='query-failed' or type(row[job_error]) is not int
                                       or not 0<=row[job_error]<1<<32))):
            return dict(state='inconsistent')
        out[observation]=label
        if job_error in row:
            out[job_error]=row[job_error]
    if wait not in row:
        return dict(out,state='unreported' if query not in row else 'inconsistent')
    status=row[wait]
    if (status not in (0,258,0xffffffff) or
        (root in out and out[root]!=(status==0)) or
        (status!=0xffffffff and row.get(err,0)!=0) or
        (status!=0 and (out.get(known) or code in row or query in row)) or
        (code in row and out.get(known) is not True) or
        (query in row and (out.get(known) is not False or out.get(root) is not True))):
        return dict(state='inconsistent')
    if status==258:
        return dict(out,state='wait-timeout')
    if status==0xffffffff:
        if err in row:
            out[err]=row[err]
        return dict(out,state='wait-failed')
    if code in row:
        out[code]=row[code]
        return dict(out,state='exit-code-reported')
    if query in row:
        out[query]=row[query]
        return dict(out,state='exit-query-failed')
    return dict(out,state='signaled-code-unverified')


class LoaderStopCopies:
    """Bounded, archive-local comparison of the two retained stop projections."""
    fields=('event','scope','bootstrapStage','pid','time','processPid','writerProcessCreation100ns',
            'nativePowerGeneration','diagnosticSchema','loaderBirth100ns','loaderStopCause')
    finished=('elapsedMs','loaderStopRootExited','loaderStopExitKnown','loaderStopJobEmptyConfirmed',
              'loaderStopBindingDestroyed','loaderStopWait','loaderStopWaitError','loaderStopExitCode',
              'loaderStopExitQueryErrorV1','loaderStopHadJobV1','loaderStopJobObservationV1','loaderStopJobQueryError')

    def __init__(self):
        self.groups={}
        self.skipped=Counter()

    def observe(self,side,row,name,line,start,raw):
        stage=row.get('bootstrapStage')
        if (row.get('event')!='bootstrap-watch' or row.get('scope')!='loader-stop' or
                stage not in ('loader-stop-started','loader-stop-finished')):
            return
        if (type(row.get('diagnosticSchema')) is not int or row['diagnosticSchema']!=2 or
                not valid_process_identity(row.get('processPid'),row.get('writerProcessCreation100ns')) or
                not valid_process_identity(row.get('pid'),row.get('loaderBirth100ns')) or
                not isinstance(row.get('time'),str) or not 0<len(row['time'])<=64 or
                type(row.get('nativePowerGeneration')) is not int or not 0<=row['nativePowerGeneration']<1<<64):
            self.skipped['unbound']+=1
            return
        fields=self.fields+(self.finished if stage=='loader-stop-finished' else ())
        projection={k:row[k] for k in fields if k in row}
        if any(type(v) not in (bool,int,str) for v in projection.values()):
            self.skipped['invalid']+=1
            return
        # JSON encoding distinguishes true from 1. Never output timestamps,
        # paths, user strings or the internal projection digest.
        key=hashlib.sha256(json.dumps(projection,separators=(',',':')).encode()).digest()
        if key not in self.groups and len(self.groups)>=512:
            self.skipped['overBudget']+=1
            return
        group=self.groups.setdefault(key,{})
        if side not in group:
            group[side]=dict(rows=0,member=name,line=line,byteOffset=start,byteLength=len(raw),
                             rawLineSha256=hashlib.sha256(raw).hexdigest())
        group[side]['rows']+=1

    def summary(self,loader,modes):
        if not self.groups and not self.skipped:
            return
        counts=Counter()
        examples=[]
        for group in self.groups.values():
            state=('multiple' if any(v['rows']>1 for v in group.values()) else
                   'both' if len(group)==2 else 'sidebar-only' if 'sidebar' in group else 'lifecycle-only')
            counts[state]+=1
            if len(examples)<12:
                examples.append(dict(state=state,**group))
        partial=self.skipped or loader['state']=='partial' or any(v['state']!='reviewed' for v in modes.values())
        loader['stopCopiesV1']=dict(state='partial' if partial else 'reviewed',byProjection=dict(counts),
            skippedRows=dict(self.skipped),examples=examples,omitted=len(self.groups)-len(examples),
            scope='Same archive, writer, loader, stage, timestamp, power generation and projected fields. '
                  'Not byte equality, event totals or delivery proof. One-sided coverage is not a write failure.')


def decky_loader_evidence(archive,op,sha,*,copies=None):
    """Retained rare sink only. The sidebar may contain copies of these rows."""
    from ai_log_reader import unique_export_member, _reported_writer_bucket, checked_zip_member_bytes, ZIP_READ_ERRORS
    entries=archive.infolist()
    names={e.filename.casefold() for e in entries}
    writer=(str(op['writerPid']),op['writerProcessCreation100ns'])
    members={}
    stops={}
    exits=Counter()
    queries={}
    issues=Counter()
    limit=256
    for name in ('decky-loader-lifecycle.log.1','decky-loader-lifecycle.log'):
        if name not in names:
            continue
        if not unique_export_member(entries,name):
            members[name]=dict(state='ambiguous-or-noncanonical')
            continue
        info=archive.getinfo(name)
        if info.file_size>256*1024:
            members[name]=dict(state='over-budget')
            continue
        try:
            data=checked_zip_member_bytes(info,archive.read(checked_member(archive,name)))
        except (ValueError,NotImplementedError,*ZIP_READ_ERRORS):
            members[name]=dict(state='member-unreadable')
            continue
        meta=members[name]=dict(state='reviewed',rows=0,invalidRows=0)
        offset=0
        for line,raw in enumerate(BytesIO(data),1):
            start=offset
            offset+=len(raw)
            if not raw.endswith(b'\n'):
                meta.update(state='partial',unterminatedTailBytes=len(raw))
                continue
            try:
                row=field_json(raw.decode('utf-8-sig' if line==1 else 'utf-8'))
            except (ValueError,RecursionError):
                row=None
            stage=row.get('bootstrapStage') if isinstance(row,dict) else None
            if (not isinstance(row,dict) or row.get('event')!='bootstrap-watch' or
                    type(row.get('diagnosticSchema')) is not int or row['diagnosticSchema']!=2 or
                    (row.get('scope'),stage) not in (('loader-stop','loader-stop-started'),
                        ('loader-stop','loader-stop-finished'),('loader-exit','loader-exited')) or
                    type(row.get('pid')) is not int or not 0<row['pid']<1<<32):
                meta['invalidRows']+=1
                meta['state']='partial'
                continue
            meta['rows']+=1
            if copies is not None:
                copies.observe('lifecycle',row,name,line,start,raw)
            pid,birth=row.get('processPid'),row.get('writerProcessCreation100ns')
            bucket=_reported_writer_bucket(pid,birth,writer)
            if stage=='loader-exited':
                # Native exit notices have no loader birth; never pair by PID.
                exits[bucket]+=1
                known=row.get('loaderExitKnownV1')
                code,error=row.get('error'),row.get('loaderExitQueryError')
                if 'loaderExitKnownV1' not in row and 'loaderExitQueryError' not in row:
                    state='legacy-unverified'
                elif (known is True and type(code) is int and 0<=code<1<<32 and
                      'loaderExitQueryError' not in row):
                    state='reported-zero' if code==0 else 'reported-nonzero'
                elif known is False and 'error' not in row and type(error) is int and 0<=error<1<<32:
                    state='query-failed'
                else:
                    state='inconsistent'
                    meta['state']='partial'
                group=queries.setdefault(bucket,{}).setdefault(state,dict(rows=0))
                group['rows']+=1
                if group['rows']==1:
                    ref=group['first']=dict(member=name,line=line,byteOffset=start,byteLength=len(raw),
                        rawLineSha256=hashlib.sha256(raw).hexdigest())
                    if state.startswith('reported-'):
                        ref['exitCode']=code
                    elif state=='query-failed':
                        ref['queryError']=error
                continue
            loader=row['pid'],row.get('loaderBirth100ns')
            if not valid_process_identity(pid,birth) or not valid_process_identity(*loader):
                issues['unboundStopRows']+=1
                continue
            key=(pid,birth,*loader)
            if key not in stops:
                if len(stops)>=limit:
                    issues['overBudgetStopRows']+=1
                    continue
                stops[key]=dict(reportedWriter=bucket,processPid=pid,writerProcessCreation100ns=birth,
                                loaderPid=loader[0],loaderBirth100ns=loader[1],starts=0,finishes=0)
            group=stops[key]
            kind='starts' if stage=='loader-stop-started' else 'finishes'
            group[kind]+=1
            if kind=='finishes':
                result=_loader_stop_result(row)
                counts=group.setdefault('finishStatesV1',{})
                state=result['state']
                counts[state]=counts.get(state,0)+1
                if state=='inconsistent':
                    meta['state']='partial'
            if group[kind]!=1:
                continue
            ref=dict(member=name,line=line,byteOffset=start,byteLength=len(raw),
                     rawLineSha256=hashlib.sha256(raw).hexdigest())
            group['firstStart' if kind=='starts' else 'firstFinish']=ref
            cause=row.get('loaderStopCause')
            if isinstance(cause,str) and cause in _LOADER_STOP_CAUSES:
                ref['loaderStopCause']=cause
            elif 'loaderStopCause' in row:
                ref['unrecognizedCause']=True
            if kind=='finishes':
                elapsed=row.get('elapsedMs')
                if type(elapsed) is int and 0<=elapsed<1<<64:
                    ref['elapsedMs']=elapsed
                ref.update(result)
    for group in stops.values():
        a,b=group['starts'],group['finishes']
        group['coverage']='multiple' if max(a,b)>1 else 'both-retained' if a and b else 'start-only' if a else 'finish-only'
        # Compare exactly one of each. A shared process identity cannot
        # disambiguate repeated stops or order two retained rotations.
        if a==b==1:
            start,finish=group['firstStart'],group['firstFinish']
            if any('unrecognizedCause' in ref for ref in (start,finish)):
                group['causeComparisonV1']='unrecognized'
            elif not all('loaderStopCause' in ref for ref in (start,finish)):
                group['causeComparisonV1']='unreported'
            elif start['loaderStopCause']==finish['loaderStopCause']:
                group['causeComparisonV1']='agrees'
            else:
                group['causeComparisonV1']='conflict'
                issues['stopCauseConflicts']+=1
    partial=bool(issues) or any(v['state']!='reviewed' for v in members.values())
    return dict(archiveSha256=sha,state='partial' if partial else 'reviewed' if members else 'not-reported',
                members=members,issues=dict(issues),exitRowsByWriter=dict(exits),exitQueriesV1=queries,
                stopIdentities=list(stops.values()),
                scope='Separate loader sink only. Coverage by writer and loader PID plus birth, not stop attempts, '
                      'ordering or success. Missing finish does not imply failure. Do not add sidebar copies.')


def decky_sd_snapshot(source):
    """Opt-in, independent of controller backlog, FPS and SDK replay."""
    from ai_log_reader import unique_export_member
    from measure_log_zip_delta import DECKY_FIELD_MEMBERS
    from verify_log_decision_summary import replay_decky_modes

    def digest(stream):
        stream.seek(0)
        return hashlib.file_digest(stream,'sha256').hexdigest()

    owned = isinstance(source, (str, os.PathLike))
    with (checked_log_path(source).open('rb') if owned else nullcontext(source)) as stream:
        sha = digest(stream)
        stream.seek(0)
        with open_export(stream) as archive:
            _, op, _ = export_identity(archive)
            monitor = 'monitor-export-state.json'
            if not unique_export_member(archive.infolist(),monitor):
                raise ValueError('ambiguous or encrypted log member')
            machine = field_json(member(archive,monitor))['machine']
            if machine['resolved'] is not True or machine['deviceClass'] != 'HandheldCompanion.Devices.SteamDeck':
                raise ValueError('unexpected device')
            checked_log_group(archive,DECKY_FIELD_MEMBERS)
            copies=LoaderStopCopies()
            loader = decky_loader_evidence(archive,op,sha,copies=copies)
            members = replay_decky_modes(archive,op,sha,copies=copies if loader['members'] else None)
            copies.summary(loader,members)
        if digest(stream) != sha:
            raise ValueError('archive changed during replay')
    state = ('not-reported' if not members else 'reviewed' if
             all(v['state']=='reviewed' for v in members.values()) else 'partial')
    return dict(archiveSha256=sha,exportOperationId=op['id'],
                deckyModeReadReplayV1=dict(state=state,members=members),deckyLoaderV1=loader)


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
    mode.add_argument('--decky-only', action='store_true', help='SD Decky mode reads, lock waits and loader lifecycle')
    parser.add_argument('--latest', type=int)
    parser.add_argument('--replay-sdk', action='store_true', help='Replay verified SD64, DualSense Edge and Elite arguments in private SDK memory')
    args = parser.parse_args()
    if (args.monitor_only or args.decky_only) and args.replay_sdk:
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
    if args.decky_only:
        for path in paths:
            try:
                report = decky_sd_snapshot(path)
                failed |= any(report[k]['state']=='partial' for k in ('deckyModeReadReplayV1','deckyLoaderV1'))
            except (BadZipFile, CompressionError, EOFError, OSError, ValueError, KeyError,
                    TypeError, AttributeError, RuntimeError) as error:
                report = rejection(path,error)
                failed = True
            print(json.dumps(report))
            if report.get('batchStopped'):
                break
        raise SystemExit(int(failed))
    ran = 0
    for report in replay(paths, args.monitor_only, win5=args.win5, sdk_replay=args.replay_sdk):
        if report.get('batchStopped'):
            print(json.dumps(report))
            raise SystemExit(1)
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
        motion_rows=report.get('inputCaptureBacklog', {}).get('controllerMotionCandidates',{}).get('rowsByEvidence',{})
        failed |= bool(motion_rows.get('invalid') or motion_rows.get('conflictingFlags'))
        failed |= bool(report.get('inputCaptureBacklog', {}).get('neptuneImu', {}).get('invalidRows'))
        failed |= bool(report.get('inputCaptureBacklog', {}).get('neptuneImu', {}).get('conflictingAxisKeysObserved'))
        failed |= bool(report.get('inputCaptureBacklog', {}).get('neptuneReceiptJoin', {}).get('invalidRows'))
        failed |= any(k.startswith(('mismatch-', 'invalid-')) for k in
                      (report.get('padCostSnapshots') or {}).get('cacheComparisons', {}))
        failed |= bool(set(checks) - {'unknown', 'partial', 'matched'})
        print(json.dumps(report))
    if args.replay_sdk and not ran:
        raise SystemExit('No verified SDK arguments replayed')
    raise SystemExit(int(failed))
