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
import re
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


def static_scan_timing(evidence,summary):
    # Requested Sleep slices are not actual elapsed waits. Do not subtract
    # them from uptime or treat either as CPU use or wake attribution.
    def counter(n):
        return type(n) is int and 0<=n<2**64
    elapsed=evidence.get('elapsedMs')
    if (counter(elapsed) and evidence.get('elapsedScope')==
            'operation-uptime;may-include-suspension;not-CPU-time'):
        summary['operationUptimeMs']=elapsed
    if 'collectionReadPacing' not in evidence:
        return
    summary['collectionPacing']='unverified'
    p=evidence['collectionReadPacing']
    if (not isinstance(p,dict) or p.get('scope')!=
            'discovery-collection-and-between-observations-only;snapshot-loads-unpaced;not-CPU-time;strict-readback-and-restore-unpaced'
            or not counter(p.get('minimumGapMs')) or not p['minimumGapMs']):
        return
    phases=p.get('phases')
    if not isinstance(phases,dict) or set(phases)!={'discovery','betweenObservations'}:
        return
    fields=('admittedReads','requestedWaitMs')
    if not all(isinstance(item,dict) and all(counter(item.get(k)) for k in fields)
               for item in (p,*phases.values())):
        return
    if any(p[k]!=sum(item[k] for item in phases.values()) for k in fields):
        return
    summary['collectionPacing']=dict(minimumGapMs=p['minimumGapMs'],admittedReads=p['admittedReads'],
        requestedWaitMs=p['requestedWaitMs'],phases={name:{k:item[k] for k in fields} for name,item in phases.items()})


def observe_static_scan(scans,key,gate,event,seq,tick,d):
    # One unambiguous delayed sequence only. A manual scan, cancellation
    # or second arm cannot supply the missing terminal of an earlier scan.
    previous=scans.get(key)
    scans[key]=None
    if not gate or not isinstance(d,dict) or (previous is None and event!='static-wake-delay-armed'):
        return
    if not all(type(v) is int and 0<v<2**64 for v in (seq,tick,d.get('generation'))) or d['generation']!=key[2]:
        return
    last_seq,last_tick,summary=previous or (gate[0],gate[1],{})
    if seq<=last_seq or tick<last_tick:
        return
    if event=='static-wake-delay-armed':
        serial=d.get('suspendSerial')
        if (previous or type(serial) is not int or serial<=0 or serial!=gate[6]
                or d.get('periodic') is not False or d.get('mandatoryEvidence') is not True
                or d.get('trigger')!='confirmed-wake-or-enable' or type(d.get('delayMs')) is not int or d['delayMs']!=60000):
            return
        summary=dict(state='armed',armAfterReadyJournalMs=tick-gate[1],delayMs=60000)
    elif event=='static-wake-scan-start':
        if (summary.get('state')!='armed' or d.get('trigger')!='delayed-boot-or-confirmed-wake'
                or d.get('mandatoryEvidence') is not True or type(d.get('delayMs')) is not int or d['delayMs']!=60000):
            return
        summary.update(state='started',startAfterArmMs=tick-last_tick)
    elif event=='static-wake-scan-result':
        status,evidence=d.get('status'),d.get('operationEvidence')
        if (summary.get('state')!='started' or not isinstance(status,dict) or not isinstance(evidence,dict)
                or evidence.get('action')!='scan' or evidence.get('mandatoryEvidence') is not True
                or evidence.get('diagnosticOnly') is not True or type(d.get('ok')) is not bool):
            return
        summary.update(state='result',reportedOk=d['ok'],resultAfterStartMs=tick-last_tick)
        static_scan_timing(evidence,summary)
        # Native status counts policy journal entries, not enumerated hardware.
        # The diagnostic source is a separate abnormal-wake observation gate.
        for field in ('devices','protectedDevices','failed','timers','software','restorePending'):
            value=status.get(field)
            if type(value) is int and 0<=value<2**32:
                summary[field]=value
        for field in ('enabled','diagnosticSourceReady'):
            if type(status.get(field)) is bool:
                summary[field]=status[field]
        matched=d.get('wakeListMatched')
        if type(matched) is int and 0<=matched<2**32:
            summary['wakeListMatched']=matched
    else:
        return
    scans[key]=(seq,tick,summary)


def classic_suspend_anchor(row,d):
    # The broadcast details may still describe the pre-suspend generation.
    # Only the journal writer generation is compared to the later 107 callback.
    pid,birth,gen,seq,tick=(row.get(k) for k in ('writerPid','writerProcessCreation100ns',
        'writerPowerGeneration','writerSequence','observedTickMs'))
    receipt,wall,serial=(d.get(k) for k in ('receiptTickMs','receiptFileTime100ns','receiptSequence'))
    if (type(d.get('code')) is int and d['code']==4 and type(row.get('factSchemaVersion')) is int
            and row['factSchemaVersion']==2 and row.get('writerIdentityStatus')=='pid-and-process-creation-known'
            and isinstance(birth,str) and 0<len(birth)<=20 and birth.isascii() and birth.isdecimal()
            and all(type(v) is int and 0<v<2**64 for v in (pid,gen,seq,tick,receipt,wall,serial))
            and receipt<=tick and row.get('writerInstanceId')==f'native:{pid}:{birth}'):
        return (pid,birth,gen),seq,tick,receipt,wall,serial


def adjacent_classic_completion(previous,row,suspend=None):
    # Only consecutive facts from the very same writer and generation.
    # The 107 FILETIME and the callback's boot tick describe different events.
    if not previous or previous.get('event')!='sleep-classic-completion-evidence':
        return
    for key in ('factSchemaVersion','writerIdentityStatus','writerInstanceId','writerPid',
                'writerProcessCreation100ns','writerPowerGeneration'):
        if type(previous.get(key)) is not type(row.get(key)) or previous[key]!=row[key]:
            return
    d=previous.get('details')
    if not isinstance(d,dict) or d.get('sleepMode')!='S3' or type(d.get('eventId')) is not int or d['eventId']!=107:
        return
    original=d.get('originalFileTime100ns')
    if (not isinstance(original,str) or not 0<len(original)<=20 or not original.isascii()
            or not original.isdecimal() or original.startswith('0') or int(original)>=2**64):
        return
    seq,tick=previous.get('writerSequence'),previous.get('observedTickMs')
    received=row['details'].get('receiptFileTime100ns')
    if (not all(type(n) is int and 0<n<2**64 for n in (seq,tick,received,d.get('callbackGeneration')))
            or d['callbackGeneration']!=row['writerPowerGeneration'] or seq+1!=row['writerSequence']
            or tick>row['observedTickMs'] or d.get('powerActionAuthorized') is not False
            or d.get('userWakeProven') is not False or d.get('mandatoryEvidence') is not True
            or d.get('admissionSource') not in ('live','original-readback')):
        return
    evidence=dict(source=d['admissionSource'],broadcastJournalMinusCallbackJournalMs=row['observedTickMs']-tick,
                  broadcastReceiptMinusOriginal100ns=received-int(original),userWakeProven=False,powerActionAuthorized=False)
    if suspend:
        owner,sseq,st,sreceipt,swall,sserial=suspend
        rt=row['details'].get('receiptTickMs')
        serial=row['details'].get('receiptSequence')
        if (owner==(row['writerPid'],row['writerProcessCreation100ns'],row['writerPowerGeneration'])
                and sseq<seq and st<=tick and type(rt) is int and sreceipt<=rt<=row['observedTickMs']
                and type(serial) is int and sserial<serial<2**64):
            evidence['priorSuspendBroadcast']=dict(originalMinusSuspend100ns=int(original)-swall,
                receiptGapTickMs=rt-sreceipt,receiptGap100ns=received-swall,
                wallMinusTickGap100ns=received-swall-(rt-sreceipt)*10000)
    admission=d.get('preAdmissionFileTime100nsV1')
    if (isinstance(admission,str) and 0<len(admission)<=20 and admission.isascii() and admission.isdecimal()
            and not admission.startswith('0') and int(admission)<2**64):
        evidence['preAdmissionMinusOriginal100ns']=int(admission)-int(original)
    return evidence


def sleep_input_receipts(z, writer, records, joins=None):
    # Journal observation only; never feed these ticks into monitor wall-time windows.
    import heapq
    retained=[]
    dropped=set()
    groups={}
    ready={}
    scans={}
    previous=None
    suspend=None
    pairs=[]
    try:
        # Rotation may split one resume across the two journals. Keep each
        # member's decoder independent; never splice partial JSON fragments.
        names=checked_log_group(z,('sleep-facts.log.previous','sleep-facts.log'))
        if not names:
            return dict(status='absent')
        for line in (line for name in names for line in member_lines(z,name)):
            if not line.strip():
                continue
            row=field_json(line)
            if not isinstance(row,dict):
                raise ValueError('sleep journal')
            prior,previous=previous,row
            event=row.get('event')
            if event in ('shared-ready-gate-committed','static-wake-delay-armed','static-wake-delay-canceled',
                         'static-wake-scan-start','static-wake-scan-result'):
                # Optional, bounded by the already admitted input groups.
                pid,birth,gen,seq,tick=(row.get(k) for k in ('writerPid','writerProcessCreation100ns',
                    'writerPowerGeneration','writerSequence','observedTickMs'))
                if (type(pid) is not int or type(gen) is not int or not isinstance(birth,str)
                        or (pid,birth,gen) not in groups or row.get('factSchemaVersion')!=2
                        or row.get('writerIdentityStatus')!='pid-and-process-creation-known'
                        or row.get('writerInstanceId')!=f'native:{pid}:{birth}'):
                    continue
                key=(pid,birth,gen)
                d=row.get('details')
                if event!='shared-ready-gate-committed':
                    if key in ready and (key not in scans or scans[key] is not None):
                        observe_static_scan(scans,key,ready[key],event,seq,tick,d)
                    continue
                if key in ready or not isinstance(d,dict):
                    ready[key]=None
                    continue
                notification=d.get('notificationSequence')
                commit=d.get('readyCommitTickV1',tick)
                origin=d.get('readyReceiptOrigin')
                if (not all(type(v) is int and 0<v<2**64 for v in (seq,tick,notification,commit,d.get('generation'),d.get('readyTicket')))
                        or d['generation']!=gen or d.get('mandatoryEvidence') is not True
                        or d.get('fanOnly') is not False or commit>tick
                        or origin not in ('automatic-resume','interactive-resume','kernel-s4-107')):
                    ready[key]=None
                    continue
                ready[key]=(seq,tick,notification,commit,origin,'readyCommitTickV1' in d,d.get('suspendSerial') if type(d.get('suspendSerial')) is int else None)
                continue
            if event not in ('power-broadcast','handheld-input-resume'):
                continue
            d=row.get('details')
            if not isinstance(d,dict):
                raise ValueError('sleep journal')
            if event=='power-broadcast' and d.get('code')==4:
                suspend=classic_suspend_anchor(row,d)
            if event=='power-broadcast' and d.get('code') not in (7,18):
                continue
            pid,birth,gen,seq,tick=(row.get(k) for k in ('writerPid','writerProcessCreation100ns',
                'writerPowerGeneration','writerSequence','observedTickMs'))
            if (row.get('factSchemaVersion')!=2 or row.get('writerIdentityStatus')!='pid-and-process-creation-known'
                    or not all(type(v) is int and 0<v<2**64 for v in (pid,gen,seq,tick))
                    or not isinstance(birth,str) or not birth.isascii() or not birth.isdecimal()
                    or not 0<len(birth)<=20 or not 0<int(birth)<2**64
                    or row.get('writerInstanceId')!=f'native:{pid}:{birth}'):
                raise ValueError('sleep journal')
            anchor,suspend=suspend,None
            key=(pid,birth,gen)
            if key not in groups:
                # Rank is immutable for a group. The cutoff never falls, so a
                # discarded prefix cannot later be accepted as a complete pair.
                rank=(key[:2]==writer,int(birth),gen,key)
                if len(retained)==256:
                    removed=heapq.heappushpop(retained,rank)
                    dropped.add('exporter' if removed[0] else 'otherWriter')
                    if removed==rank:
                        continue
                    del groups[removed[-1]]
                    ready.pop(removed[-1],None)
                    scans.pop(removed[-1],None)
                else:
                    heapq.heappush(retained,rank)
            group=groups.setdefault(key,[])
            if len(group)<4:
                def number(k):
                    value=d.get(k)
                    return value if type(value) is int and 0<value<2**64 else None
                reason=d.get('reason')
                expected=7 if reason=='resume_suspend' else 18 if reason=='resume-awaiting-classification' else None
                group.append((event,seq,tick,number('receiptTickMs'),number('generation'),
                              expected,number('code'),d.get('lifecycle')=='resuming',number('receiptSequence'),
                              adjacent_classic_completion(prior,row,anchor) if event=='power-broadcast' else None))
    except (ValueError,RecursionError,OverflowError):
        return dict(status='invalid-or-unsupported')
    if dropped:
        records[None]=None
    for key,group in groups.items():
        if len(group) not in (2,3):
            continue
        a,b=group[:2]
        # The opposite notification may follow input at the same tick. It
        # does not start another resume or replace the first receipt.
        if len(group)==3:
            tail=group[2]
            if not (tail[0]=='power-broadcast' and tail[7] and tail[6] in (7,18)
                    and tail[6]!=a[6] and tail[4]==key[2] and b[1]<tail[1] and b[2]<=tail[2]
                    and a[3] is not None and tail[3] is not None and a[3]<=tail[3]<=tail[2]):
                continue
        if not (a[0]=='power-broadcast' and a[6] in (7,18) and b[0]=='handheld-input-resume'
                and b[5]==a[6] and type(a[4]) is int and a[4]==key[2]
                and a[1]<b[1] and type(a[3]) is int and 0<a[3]<=a[2]<=b[2]):
            continue
        role='exporter' if key[:2]==writer else 'otherWriter'
        records[(*key,a[6],a[1],a[3],b[1],b[2])]=role
        pairs.append(dict(writer=role,powerGeneration=key[2],receiptToJournalMs=b[2]-a[3]))
        if a[9] is not None:
            pairs[-1]['adjacentClassicCompletion']=a[9]
        if key in ready:
            gate=ready[key]
            latest=group[-1] if len(group)==3 else a
            if (gate and gate[0]>group[-1][1] and gate[3]>=group[-1][2] and gate[2]==latest[8]
                    and (len(group)==2 or (a[8] is not None and latest[8]>a[8]))):
                pairs[-1]['sharedReady']=dict(origin=gate[4],journalOffsetMs=gate[1]-b[2])
                if key in scans:
                    pairs[-1]['staticWakeScan']=scans[key][2] if scans[key] else dict(state='unverified')
                if gate[5]:
                    pairs[-1]['sharedReady']['commitOffsetMs']=gate[3]-b[2]
            else:
                pairs[-1]['sharedReadyUnverified']=True
        if a[6]==18:
            pairs[-1]['awaitingClassificationAtInput']=True
        if joins is not None:
            joins[key]=pairs[-1]
            pairs[-1]['inputJournalTickMs']=b[2]
            pairs[-1]['sameGenerationHwinfo']='notObserved'
    return dict(status='partial-limit' if dropped else 'scanned',journalMembers=len(names),
                truncatedRoles=sorted(dropped),pairs=pairs,unpairedGroups=len(groups)-len(pairs),
                inputReadyProven=False)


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


def deck_drain_row(row,*,retained_after=None):
    from ai_log_reader import oem_hid_read_flags_projection, OEM_HID_READ_FLAGS
    if not isinstance(row,dict) or row.get('event')!='oem-hid-read-lifecycle' or row.get('source')!='neptune-cloaked':
        return None
    pid,birth=row.get('pid'),row.get('writerProcessCreation100ns')
    status,power=row.get('status'),row.get('powerGeneration')
    if (not valid_process_identity(pid,birth) or type(power) is not int or not 0<power<2**64
            or status not in ('cancel-requested','drain-complete','closed','retained')):
        return None
    # A terminal close cannot double as a cancel or completion receipt.
    if (status!='cancel-requested' and 'sent' in row or
            status!='drain-complete' and ('success' in row or 'lateBytesDiscarded' in row) or
            status in ('closed','retained') and 'error' in row or
            status=='drain-complete' and 'readPending' in row):
        return None
    projection=oem_hid_read_flags_projection(row)
    if projection is not None:
        if projection['state']!='restorable':
            return None
    elif any(row.get(k) is not v for k,v in OEM_HID_READ_FLAGS[status].items()):
        return None
    generation=row.get('readGeneration')
    if 'closedCancelGenerationV1' in row:
        generation=row['closedCancelGenerationV1']
        if status!='closed' or type(generation) is not int or not 0<generation<2**64:
            return None
    if status=='retained':
        # A one-shot pending notice explains the break but cannot stand
        # in for a drain. Legacy notices without a generation stay unbound.
        outcome=row.get('reason')
        if (not retained_after or retained_after[1]!='cancel-requested' or
                (pid,birth,power)!=retained_after[0] or type(generation) is not int or
                generation!=retained_after[2] or outcome not in ('cancel-drain-notice','completion-observation-failed')):
            return None
    elif status!='closed':
        if type(generation) is not int or not 0<generation<2**64 or type(row.get('error')) is not int:
            return None
        if status=='cancel-requested':
            if row.get('sent') is False and row['error']==1168:
                outcome='notFound1168'
            elif row.get('sent') is True and row['error']==0:
                outcome='sent'
            else:
                return None
        elif type(row.get('lateBytesDiscarded')) is not int:
            return None
        elif row.get('success') is True and row['error']==0 and row['lateBytesDiscarded']==65:
            outcome='late65'
        elif row.get('success') is False and row['error']==995 and row['lateBytesDiscarded']==0:
            outcome='aborted995'
        else:
            return None
    elif 'readGeneration' in row:
        return None
    else:
        outcome=None
    stamp=row.get('time')
    if not isinstance(stamp,str) or not 0<len(stamp)<=40:
        return None
    return (pid,birth,power),status,generation,stamp,outcome


def deck_close_state(candidate,chain):
    if candidate is None:
        return 'invalid'
    if len(chain)!=2 or candidate[0]!=chain[0][0]:
        return 'standalone'
    suffix=('unmarked' if candidate[2] is None else
            'matched' if candidate[2]==chain[0][2] else 'mismatch')
    return chain[1][4]+'-'+suffix


def deck_drain_overlap(records,known,*,by_sequence=None):
    # The same historical writer can be included by different exporters.
    # Retain fixed-size digests only. Never count overflow as a new event.
    fresh,repeated,unknown=Counter(),Counter(),Counter()
    for key,role in records.items():
        if key is None:
            continue
        digest=hashlib.sha256(json.dumps(key,separators=(',',':')).encode('ascii')).digest()
        if digest in known:
            bucket='previouslyObserved'
            repeated[role]+=1
        elif len(known)>=1024:
            bucket='untracked'
            unknown[role]+=1
        else:
            known.add(digest)
            bucket='firstObserved'
            fresh[role]+=1
        if by_sequence is not None:
            by_sequence.setdefault(key[-1],{}).setdefault(bucket,Counter())[role]+=1
    return dict(firstObserved=fresh,previouslyObserved=repeated,untracked=unknown,
                exportTruncated=None in records)


def finish_sleep_coverage(joins, bounds):
    # Extrema for this archive only, never fill a rotated gap from another export.
    for key,pair in joins.items():
        span=bounds.get(key[:2])
        tick=pair['inputJournalTickMs']
        if span is None:
            pair['monitorJournalCoverage']='noWriterTicks'
        elif tick<span[0]:
            pair['monitorJournalCoverage']='resumeBeforeFirstRetainedTick'
            pair['monitorUnobservedPrefixMs']=span[0]-tick
        elif tick>span[1]:
            pair['monitorJournalCoverage']='resumeAfterLastRetainedTick'
        else:
            pair['monitorJournalCoverage']='withinWriterExtremaOnly'


def join_sleep_producer(row, joins, polls=None, bounds=None):
    # Record creation ticks, not sensor sample times or management completion.
    window=row.get('cpuPolicyWindow')
    producer=row.get('producer')
    if not isinstance(window,dict) or not isinstance(producer,dict):
        return
    gen,tick=window.get('generation'),window.get('recordTick')
    if not all(type(v) is int and 0<v<2**64 for v in (gen,tick)):
        return
    writer=(row.get('writerPid'),row.get('writerProcessCreation100ns'))
    if bounds is not None and writer in bounds:
        previous=bounds[writer]
        bounds[writer]=(tick,tick) if previous is None else (min(previous[0],tick),max(previous[1],tick))
    pair=joins.get((*writer,gen))
    if pair is None or tick<pair['inputJournalTickMs']:
        return
    readable,healthy=producer.get('readable'),producer.get('healthy')
    if type(readable) is not bool or type(healthy) is not bool or (healthy and not readable):
        return
    state='healthy' if healthy else 'unhealthy' if readable else 'unreadable'
    delta=tick-pair['inputJournalTickMs']
    # Extrema are independent of member rotation order and duplicate rows.
    span=pair.setdefault('producerJournalOffsetsMs',{}).setdefault(state,dict(first=delta,last=delta))
    span['first']=min(span['first'],delta)
    span['last']=max(span['last'],delta)
    if polls is not None:
        key=(row['writerPid'],row['writerProcessCreation100ns'],gen)
        samples=polls.setdefault(key,{})
        period,poll=producer.get('periodMs'),producer.get('pollTimeSeconds')
        value=None
        if (healthy and producer.get('periodKnown') is True and
                all(type(v) is int and 0<v<2**63 for v in (period,poll))):
            value=(period,poll)
        # Retain only the first 16 distinct record ticks, independent of file order.
        counters=row.get('diagnosticCounters')
        accepted=counters.get('accepted') if isinstance(counters,dict) else None
        if type(accepted) is not int or not 0<=accepted<2**64:
            accepted=None
        record=(state,value,accepted)
        samples[delta]=record if samples.get(delta,record)==record else None
        if len(samples)>16:
            del samples[max(samples)]


def finish_sleep_polls(joins,polls):
    # Monitor observations are not the management worker's private layout proofs.
    for key,samples in polls.items():
        ordered=sorted(samples.items())
        pair=joins[key]
        first=None
        for index,(offset,record) in enumerate(ordered):
            if record is None:
                break
            state,value,_=record
            if first is None and state!='healthy':
                continue
            if first is None:
                # These are retained journal records, not uninterrupted coverage.
                prefix=ordered[:index+1]
                counts=Counter(entry[0] for _,entry in prefix[:-1])
                counters=[entry[2] for _,entry in prefix]
                pair['firstHealthyWindow']=dict(
                    firstRecordOffsetMs=prefix[0][0],firstHealthyOffsetMs=offset,
                    unreadableRows=counts['unreadable'],unhealthyRows=counts['unhealthy'],
                    largestRecordGapMs=max((b[0]-a[0] for a,b in zip(prefix,prefix[1:])),default=None),
                    acceptedCounterSequential=(all(b==a+1 for a,b in zip(counters,counters[1:]))
                        if index and None not in counters else None))
            if value is None:
                break
            period,poll=value
            if first is None:
                first=(offset,period,poll)
                continue
            if period!=first[1] or poll<first[2]:
                break
            if poll>first[2]:
                joins[key]['observedHealthyPollAdvance']=dict(periodMs=period,
                    firstOffsetMs=first[0],nextOffsetMs=offset,pollDeltaSeconds=poll-first[2],
                    recordGapMs=offset-first[0])
                break


def renderer_dom_hint(row):
    renderer=row.get('renderer')
    if not isinstance(renderer,dict):
        return 'missing'
    bounds,style=renderer.get('appBounds'),renderer.get('appStyle')
    if not isinstance(bounds,dict) or not isinstance(style,dict):
        return 'incomplete'
    if (renderer.get('app') is True and renderer.get('body') is True
            and renderer.get('readyState')=='complete' and renderer.get('visibility')=='visible'
            and style.get('display')=='block' and style.get('visibility')=='visible' and style.get('opacity')=='1'
            and all(type(bounds.get(k)) in (int,float) and 0<bounds[k]<2**31 for k in ('height','width'))):
        return 'visibleStylePositiveBounds'
    return 'other'


def renderer_viewport_hint(row):
    # DOM rectangles and innerWidth/Height are CSS pixels. Focus is a
    # separate observation: a non-activating overlay may not own focus.
    dom=row.get('renderer')
    if not isinstance(dom,dict):
        return 'unknown','unknown','unknown'
    focused=dom.get('hasFocus')
    focus='focused' if focused is True else 'notFocused' if focused is False else 'unknown'
    n=dom.get('children')
    content=('nonempty' if n else 'empty') if type(n) is int and 0<=n<2**32 else 'unknown'
    rect=dom.get('appBounds')
    w,h=dom.get('width'),dom.get('height')
    if not isinstance(rect,dict) or not all(type(v) is int and 0<=v<2**31 for v in (w,h)):
        return 'unknown',content,focus
    x,y,a,b=(rect.get(k) for k in ('x','y','width','height'))
    if (not all(type(v) in (int,float) and -2**31<v<2**31 for v in (x,y,a,b))
            or a<0 or b<0):
        return 'unknown',content,focus
    if not (w and h and a and b):
        result='zeroArea'
    elif x>=w or y>=h or x+a<=0 or y+b<=0:
        result='outside'
    elif x>=0 and y>=0 and x+a<=w and y+b<=h:
        result='inside'
    else:
        result='partial'
    return result,content,focus


def surface_alpha_hint(display):
    # WS_EX_LAYERED alone does not imply a global alpha. LWA_COLORKEY
    # without LWA_ALPHA ignores the returned alpha byte.
    style=display.get('exStyle')
    if type(style) is not int or not 0<=style<2**64:
        return 'unknown'
    if not style&0x80000:
        return 'notLayered' if 'layered' not in display else 'unknown'
    layer=display.get('layered')
    if not isinstance(layer,dict) or layer.get('attributesRead') is not True:
        return 'unknown'
    flags,alpha=layer.get('flags'),layer.get('alpha')
    if type(flags) is not int or flags not in (1,2,3) or type(alpha) is not int or not 0<=alpha<=255:
        return 'unknown'
    if flags==1:
        return 'colorKeyOnly'
    if not alpha:
        return 'zeroConstantAlpha'
    if alpha<255:
        return 'partialConstantAlpha'
    return 'fullAlphaWithColorKey' if flags==3 else 'fullConstantAlpha'


def window_rect(value):
    return (isinstance(value,list) and len(value)==4
            and all(type(n) is int and -2**31<=n<2**31 for n in value))


def surface_frame_hints(row):
    # Compact projections are independent. A conflict in any marked window
    # invalidates the whole corresponding projection, not the other one.
    from log_lane_audit import (restore_game_overlay_frame_bounds,
                                restore_game_overlay_observation_limits, GAME_OVERLAY_LIMITS)
    restored,status,copies=restore_game_overlay_frame_bounds(row)
    display=restored['presentation']['display']
    hr,rect=display.get('frameHresult'),display.get('frameBounds')
    if status not in ('legacy','restored'):
        frame='markerConflict'
    elif type(hr) is not int or not -(2**31)<=hr<2**31:
        frame='unknown'
    elif hr<0:
        frame='readFailed'
    elif not window_rect(rect):
        frame='unknown'
    elif rect[2]<=rect[0] or rect[3]<=rect[1]:
        frame='nonpositive'
    elif display.get('boundsRead') is not True or not window_rect(display.get('bounds')):
        frame='comparisonUnavailable'
    elif 'display' in copies:
        frame='sameCompact'
    else:
        frame='sameExplicit' if rect==display['bounds'] else 'different'
    limits,state,_=restore_game_overlay_observation_limits(row)
    p=limits['presentation']
    if state not in ('legacy','restored'):
        return frame,'markerConflict'
    complete=True
    for child,field in GAME_OVERLAY_LIMITS:
        owner=p if child is None else p.get(child)
        if not isinstance(owner,dict) or field not in owner:
            complete=False
        elif owner[field] is not False:
            return frame,'unexpectedClaim'
    return frame,'explicitlyUnverified' if complete else 'incomplete'


def surface_hint(row,p):
    hints=surface_window_hints(row,p)
    return hints+(('unknown','unknown') if hints==('unknown',)*3 else surface_frame_hints(row))


def surface_window_hints(row,p):
    # The outer hwnd is the main window, not the independent display.
    # Report sampled window flags and overlap candidates, never pixel visibility.
    d=p.get('display')
    if (not isinstance(d,dict) or p.get('overlayActive') is not True
            or row.get('screenVisibleVerified') is not False or row.get('displayReceiverSeparated') is not True
            or type(d.get('pid')) is not int or d['pid']!=row.get('pid')
            or type(d.get('hwnd')) is not int or not 0<d['hwnd']<2**64
            or type(row.get('target')) is not int or not 0<row['target']<2**64
            or type(p['overlay'].get('target')) is not int or p['overlay']['target']!=row['target']):
        return 'unknown','unknown','unknown'
    alpha=surface_alpha_hint(d)
    bounds=d.get('bounds')
    flags=((d,'valid',True),(d,'visibleFlag',True),(d,'iconic',False),(d,'boundsRead',True),
           (d,'positiveArea',True),(d,'intersectsMonitor',True),(row,'controllerReady',True),
           (row,'panelReady',True),(row,'panelRetired',False))
    state='windowFlagsConsistent'
    if any(type(obj.get(k)) is not bool for obj,k,_ in flags):
        state='unknown'
    elif any(obj[k]!=expected for obj,k,expected in flags):
        state='windowOrPanelFlagMismatch'
    elif not window_rect(bounds):
        state='boundsUnknown'
    elif bounds[2]<=bounds[0] or bounds[3]<=bounds[1]:
        state='boundsConflict'
    elif type(d.get('cloakHresult')) is not int or d['cloakHresult']!=0 or type(d.get('cloaked')) is not int:
        state='cloakUnknown'
    elif d['cloaked']!=0:
        state='cloaked'
    z=p.get('zOrder')
    if (not isinstance(z,dict) or z.get('displayFound') is not True or z.get('captureFailed') is not False
            or z.get('truncated') is not False or not isinstance(z.get('above'),list) or len(z['above'])>8):
        return state,'unknown',alpha
    # EnumWindows counts the display itself. Above entries are distinct
    # intersections, not arbitrary window rectangles or pixel observations.
    if (type(z.get('visited')) is not int or not len(z['above'])<z['visited']<=128
            or d.get('boundsRead') is not True or not window_rect(bounds)
            or bounds[2]<=bounds[0] or bounds[3]<=bounds[1]):
        return state,'unknown',alpha
    seen={d['hwnd']}
    kinds=set()
    for item in z['above']:
        if not isinstance(item,dict) or type(item.get('pid')) is not int or not 0<item['pid']<2**32:
            return state,'unknown',alpha
        handle,rect=item.get('hwnd'),item.get('overlap')
        if (type(handle) is not int or not 0<handle<2**64 or handle in seen
                or not window_rect(rect) or not bounds[0]<=rect[0]<rect[2]<=bounds[2]
                or not bounds[1]<=rect[1]<rect[3]<=bounds[3]):
            return state,'unknown',alpha
        seen.add(handle)
        if item['pid']!=d['pid']:
            kinds.add('externalCandidate')
        elif item.get('class')!='YMCC_OverlayMonitorPanelInput':
            kinds.add('otherOwnCandidate')
        else:
            kinds.add('inputPanel')
    return state,('externalCandidate' if 'externalCandidate' in kinds else
                  'candidateLimitReached' if len(z['above'])==8 else
                  'otherOwnCandidate' if 'otherOwnCandidate' in kinds else
                  'inputPanelOnlyRecorded' if kinds else 'noneRecorded'),alpha


def surface_return_step(row,surfaces,key):
    # The Native hide request is logged AFTER dispatch. Only bind the
    # surface-return and hidden observations, not request log adjacency.
    p=row.get('presentation')
    o=p.get('overlay') if isinstance(p,dict) else None
    if (not isinstance(o,dict) or type(o.get('power')) is not int or o['power']!=key[2]
            or type(o.get('session')) is not int or not 0<o['session']<2**64):
        return
    index=(*key,o['session'])
    if index not in surfaces:
        return
    state=surfaces[index]
    phase=row['phase']
    if state=='conflicting':
        return
    if row.get('screenVisibleVerified') is not False:
        state='conflicting'
    elif phase=='surface-return':
        hr=row.get('hresult')
        if (state not in ('notObserved','treeIncomplete') or type(hr) is not int or not -(2**31)<=hr<2**31
                or row.get('originalParentRestored') is not (hr>=0)):
            state='conflicting'
        else:
            state=('treeIncomplete+' if state=='treeIncomplete' else '')+('parentRestored' if hr>=0 else 'parentRestoreFailed')
    elif phase=='hidden':
        if (state not in ('notObserved','parentRestored','parentRestoreFailed','returnException','treeIncomplete','treeIncomplete+parentRestored','treeIncomplete+parentRestoreFailed')
                or row.get('independentSurface') is not True or type(row.get('carrierVisible')) is not bool):
            state='conflicting'
        else:
            state+=('+carrierVisible' if row['carrierVisible'] else '+carrierHidden')
    else:
        state=('treeIncomplete' if phase=='display-child-restore-incomplete' else 'returnException') if state=='notObserved' else 'conflicting'
    surfaces[index]=state


def observe_resume_renderer(row, joins, sessions, details=None, retained=None, surfaces=None):
    # Per-export evidence only. A renderer callback cannot prove screen visibility.
    if not isinstance(row,dict) or row.get('event')!='game-overlay-surface':
        return
    phase=row.get('phase')
    if surfaces is not None and phase in ('preparing','presented','begin-rejected','surface-return','hidden','hide-request','display-child-restore-incomplete','surface-return-exception'):
        # A closed or superseded presentation cannot back a later probe.
        pid,birth,gen=(row.get(k) for k in ('pid','writerProcessCreation100ns','powerGeneration'))
        if type(pid) is not int or type(gen) is not int or not isinstance(birth,str):
            return
        if phase in ('surface-return','hidden','display-child-restore-incomplete','surface-return-exception'):
            surface_return_step(row,surfaces,(pid,birth,gen))
        surfaces.pop((pid,birth,gen),None)
        if phase!='presented':
            return
        p=row.get('presentation')
        overlay=p.get('overlay') if isinstance(p,dict) else None
        if not isinstance(overlay,dict):
            return
        session=overlay.get('session')
        if (not isinstance(birth,str) or not all(type(v) is int and 0<v<2**64 for v in (pid,gen,session,overlay.get('power')))
                or overlay['power']!=gen or (pid,birth,gen) not in joins):
            return
        # Native presents immediately before requesting the renderer probe.
        # Keep one pending hint per wake, never associate by time proximity.
        key=(pid,birth,gen)
        surfaces[key]=(session,surface_hint(row,p))
        return
    if phase not in ('renderer-requested','renderer-replied','renderer-reply-invalid'):
        return
    pid,birth,gen,session,tick=(row.get(k) for k in
        ('pid','writerProcessCreation100ns','powerGeneration','session','requestedTick'))
    if not isinstance(birth,str) or not all(type(v) is int and 0<v<2**64 for v in (pid,gen,session,tick)):
        return
    key=(pid,birth,gen)
    pair=joins.get(key)
    pending=surfaces.pop(key,None) if surfaces is not None and phase=='renderer-requested' else None
    if pair is None or tick<pair['inputJournalTickMs']:
        return
    token=(*key,session,tick)
    if token not in sessions:
        import heapq
        # Rank by the immutable request, never by reply arrival order. A
        # discarded request cannot re-enter the retained set via a late reply.
        def priority(item):
            return (joins[item[:3]].get('writer')=='exporter',int(item[1]),item[4],item)
        if retained is None:
            retained=[priority(item) for item in sessions]
            heapq.heapify(retained)
        rank=priority(token)
        if len(sessions)>=256:
            removed=heapq.heappushpop(retained,rank)[-1]
            joins[removed[:3]]['rendererEvidenceTruncated']=True
            if removed==token:
                return
            del sessions[removed]
            if surfaces is not None:
                surfaces.pop(removed,None)
                if not any(t[:4]==removed[:4] for t in sessions):
                    surfaces.pop(removed[:4],None)
            if details is not None:
                details.pop(removed,None)
        else:
            heapq.heappush(retained,rank)
    if details is not None:
        details.pop(token,None)
    previous=sessions.get(token)
    if surfaces is not None and phase=='renderer-requested':
        surfaces.pop(token,None)
        if previous is None and pending and pending[0]==session:
            surfaces[token]=pending[1]
            surfaces[token[:4]]='conflicting' if token[:4] in surfaces else 'notObserved'
    status='unresolved'
    hr=row.get('hresult')
    reply=row.get('replyTick')
    # Only a single terminal callback can complete a successful dispatch.
    # Invalid replies have no currentSession field in the Native catch path.
    if (type(hr) is int and -(2**31)<=hr<2**31 and row.get('screenVisibleVerified') is False):
        if phase=='renderer-requested' and previous is None:
            if hr==0:
                status='requestOnly'
            elif hr<0:
                status='dispatchFailed'
        elif (phase!='renderer-requested' and previous=='requestOnly'
              and ('replyTick' not in row or (type(reply) is int and tick<=reply<2**64))):
            if phase=='renderer-reply-invalid':
                status='invalidReply'
            elif hr<0:
                status='callbackFailed'
            elif hr==0 and row.get('currentSession') is False:
                status='sessionNoLongerCurrent'
            elif hr==0 and row.get('currentSession') is True:
                parse=row.get('parse')
                if parse=='oversize':
                    status='replyOversize'
                elif parse=='unavailable':
                    status='replyUnavailable'
                elif parse=='parsed':
                    status='currentParsedVisibilityUnverified'
                    if details is not None and reply is not None:
                        details[token]=(reply-tick,renderer_dom_hint(row),renderer_viewport_hint(row))
    sessions[token]=status


EDGE_CONTEXT=('hidhide.unplugged-unhide-held','native-foreground-isolation',
              'summon-isolation-selected','game-overlay-surface')


def xusb_refresh_identity(row,key,settled,operation='xusb-game-interface-refresh'):
    pid,birth,gen=key
    writer=row.get('nativeRefreshWriter')
    if not isinstance(writer,dict) or row.get('helperOperation')!=operation:
        return
    attempt=writer.get('attemptId')
    edge,slot,count=(row.get(k) for k in ('edge','refreshTargetIndex','refreshTargetCount'))
    child=writer.get('childPid')
    if (not isinstance(attempt,str) or len(attempt)>96 or not attempt.startswith(f'{pid}-{birth}-')
            or not all(type(v) is int and 0<v<2**64 for v in (edge,slot,count,child))
            or slot>count or type(writer.get('parentPid')) is not int or writer['parentPid']!=pid
            or type(row.get('currentPowerGeneration')) is not int or row['currentPowerGeneration']!=gen
            or writer.get('reserved') is not True or writer.get('settled') is not settled
            or row.get('helperPending') is not (not settled)
            or writer.get('phase')!=('durably-settled' if settled else 'created-in-exact-job')):
        return
    if settled and (row.get('phase')!='refresh-completed' or row.get('reason')!='same-helper-terminal-receipt'
                    or type(row.get('helperExitCode')) is not int or row['helperExitCode']!=0):
        return
    return attempt,child,edge,slot,count


def evidence_text_valid(value,limit,*,reject_c1=False):
    # Screen decoded JSON before encoding. Apply the wire-specific byte or
    # UTF-16 unit limit separately; never silently replace damaged text.
    return (isinstance(value,str) and 0<len(value)<=limit
            and not any(ord(c)<32 or 127<=ord(c)<=(159 if reject_c1 else 127)
                        or 0xd800<=ord(c)<=0xdfff for c in value))


def evidence_text_digest(value):
    # JSON escapes can represent unpaired surrogates. Reject only the bad
    # identifier; replacement encoding could falsely join unrelated events.
    if not evidence_text_valid(value,512):
        return None
    return hashlib.sha256(value.encode('utf-8')).digest()


def refresh_series_terminal(row,key,first):
    # This joins two distinct terminal receipts, not the start of helper 2.
    identity=xusb_refresh_identity(row,key,True,'game-interface-refresh' if first else 'xusb-game-interface-refresh')
    if identity is None:
        return
    attempt,child,edge,index,count=identity
    root=evidence_text_digest(row.get('sourceRoot'))
    if (count!=2 or index!=(1 if first else 2) or row.get('refreshSeriesActive') is not True
            or type(row.get('refreshAttemptEdge')) is not int or row['refreshAttemptEdge']!=edge
            or type(row.get('cycleForRestore')) is not bool or root is None):
        return
    return (edge,row['cycleForRestore'],root),attempt,child


def wake_edge_contiguous(a,b):
    return b[3]>=a[3] and (a[0]=='snapshot' or
            (b[1]==a[1]+1 and b[2]>a[2] and a[0]!=b[0]))


def wake_connection_edge(row,joins,edges,pending=None):
    # Same-writer journal order, not a physical device or OS wake claim.
    if not isinstance(row,dict):
        return
    event=row.get('event')
    if event not in EDGE_CONTEXT and event not in ('wake-input-chain-snapshot','gamepad-controller-sleep','gamepad-controller-wake'):
        return
    key=pid,birth,gen=row.get('pid'),row.get('writerProcessCreation100ns'),row.get('powerGeneration')
    if type(pid) is not int or not isinstance(birth,str) or type(gen) is not int or key not in joins:
        return
    if event=='wake-input-chain-snapshot':
        if pending is not None:
            pending.pop(key,None)
        join_wake_snapshot(row,joins)
        if joins[key]['wakeInputSnapshot']['status']!='observed':
            edges.pop(key,None)
            return
        if row.get('powerLifecycle')=='ready':
            edges[key]=[]
    if key not in edges or row.get('powerLifecycle')!='ready':
        return
    samples=edges[key]
    if event=='native-foreground-isolation' and pending is not None:
        # Only the last isolation record before disconnect can supply a pending token.
        token=xusb_refresh_identity(row,key,False)
        pending[key]=(token,refresh_series_terminal(row,key,True))
        # Keep post-reconnect receipts separate from events inside the gap.
        # Require a pending observation on both sides with the same helper.
        if (len(samples)>=2 and samples[-1] and samples[-2] and samples[-1][0]=='wake'
                and samples[-2][0]=='disconnect' and 'refreshCompleted' not in samples[-2][4]):
            prior=samples[-2][5]
            flags=samples[-1][4]
            if prior and prior[0] and 'closed' not in flags:
                if token==prior[0]:
                    flags.add('stillPending')
                else:
                    flags.add('closed')
                    if 'stillPending' in flags and prior[0]==xusb_refresh_identity(row,key,True):
                        try:
                            stamp=datetime.fromisoformat(row['time'])
                            if stamp.tzinfo is None and stamp>=samples[-1][3]:
                                flags.add(round((stamp-samples[-1][3]).total_seconds()*1000))
                        except (ValueError,TypeError,KeyError):
                            pass
    if event in EDGE_CONTEXT:
        # Count once per completed gap. Only the hold has an explicit edge ID.
        if not samples or not samples[-1] or samples[-1][0]!='disconnect':
            return
        _,seq,_,_,flags,prior=samples[-1]
        if event=='hidhide.unplugged-unhide-held':
            if type(row.get('connectionEdgeSequence')) is int and row['connectionEdgeSequence']==seq:
                flags.add('holdSameEdge')
        elif event=='native-foreground-isolation':
            if type(row.get('currentPowerGeneration')) is int and row['currentPowerGeneration']==gen:
                flags.add('isolation')
                if row.get('phase')=='refresh-completed':
                    if 'refreshCompleted' in flags:
                        flags.discard('sameXusbHelperPendingBeforeDisconnect')
                        flags.discard('twoTargetTerminalsAcrossDisconnect')
                        flags.add('multipleRefreshCompletions')
                    elif prior is not None:
                        pending_token,first=prior
                        if pending_token is not None and pending_token==xusb_refresh_identity(row,key,True):
                            flags.add('sameXusbHelperPendingBeforeDisconnect')
                        elif first is not None:
                            second=refresh_series_terminal(row,key,False)
                            if second and first[0]==second[0] and first[1]!=second[1] and first[2]!=second[2]:
                                flags.add('twoTargetTerminalsAcrossDisconnect')
                    flags.add('refreshCompleted')
        elif event=='summon-isolation-selected':
            flags.add('summonSelected')
        else:
            flags.add('overlaySurface')
        return
    if len(samples)>=257:
        # Keep the snapshot and latest 256 edges. Never discard an invalid
        # prefix or bridge a sequence break at the moving retention boundary.
        if (not all(samples[:3]) or not wake_edge_contiguous(samples[0],samples[1])
                or not wake_edge_contiguous(samples[1],samples[2])):
            joins[key]['wakeSnapshotCoverageIncomplete']=True
            return
        del samples[1]
        joins[key]['wakeEdgesTrimmed']=joins[key].get('wakeEdgesTrimmed',0)+1
    try:
        stamp=datetime.fromisoformat(row['time'])
        if stamp.tzinfo is not None:
            raise ValueError
    except (ValueError,TypeError,KeyError):
        samples.append(None)
        return
    if event=='wake-input-chain-snapshot':
        samples.append(('snapshot',0,0,stamp))
        return
    seq,attempt=row.get('connectionEdgeSequence'),row.get('controllerReadAttemptV1')
    wake=event=='gamepad-controller-wake'
    mask=row.get('connectedMask')
    if (not all(type(x) is int and 0<x<2**64 for x in (seq,attempt))
            or (wake and not (type(mask) is int and 0<mask<16))
            or (not wake and row.get('reason')!='xinput-disconnect')):
        samples.append(None)
        return
    prior=pending.pop(key,None) if pending is not None else None
    samples.append(('wake' if wake else 'disconnect',seq,attempt,stamp,set(),prior))


def record_wake_gap(records,key,off,on):
    # Same edge IDs can gain a delayed completion in a later archive. Do not
    # count a changed receipt as a second disconnect or merge distinct writers.
    token=(*key,off[1],on[1])
    if len(records)-int(None in records)>=512 and token not in records:
        return False
    flags=off[4]
    delay=next((v for v in on[4] if type(v) is int),None)
    if 'sameXusbHelperPendingBeforeDisconnect' in flags:
        kind='sameHelperDuringGap'
    elif 'twoTargetTerminalsAcrossDisconnect' in flags:
        kind='twoTargets'
    elif delay is not None:
        kind='sameHelperAfterWake'
    else:
        kind='unresolved'
    evidence=(off[2],on[2],off[3].isoformat(),on[3].isoformat(),sorted(flags),delay)
    records[token]=(kind,hashlib.sha256(json.dumps(evidence).encode('ascii')).digest())
    return True


def finish_wake_edges(joins,edges,gap_records=None,writer=None):
    # Retain exporter evidence before older writers. Within a writer, the
    # latest generation and latest completed pairs get the remaining budget.
    def priority(key):
        return (key[:2]==writer,joins[key].get('inputJournalTickMs',0))
    for key in sorted(edges,key=priority,reverse=True):
        samples=edges[key]
        if not samples or samples[0] is None or samples[0][0]!='snapshot':
            continue
        summary=joins[key]['postSnapshotEdges']=dict(status='observed',wakeRows=0,disconnectRows=0)
        if None in samples or joins[key].get('wakeSnapshotCoverageIncomplete'):
            summary['status']='incomplete'
            continue
        if any(not wake_edge_contiguous(a,b) for a,b in zip(samples,samples[1:])):
            summary['status']='discontinuous'
            continue
        trimmed=joins[key].get('wakeEdgesTrimmed',0)
        if trimmed:
            summary.update(status='partial-tail',replayTruncated=True,omittedEdgeRows=trimmed)
        gaps=[]
        late=[]
        for a,b in zip(samples,samples[1:]):
            summary[b[0]+'Rows']+=1
            if b[0]=='wake':
                summary.setdefault('firstRetainedWakeWallMs' if trimmed else 'firstWakeWallMs',
                                   round((b[3]-samples[0][3]).total_seconds()*1000))
                if a[0]=='disconnect':
                    gaps.append(round((b[3]-a[3]).total_seconds()*1000))
                    summary.setdefault('gapJournalCooccurrence',Counter()).update(sorted(a[4]))
                    late.extend(ms for ms in b[4] if type(ms) is int)
        if gap_records is not None:
            for i in range(len(samples)-1,0,-1):
                a,b=samples[i-1],samples[i]
                if a[0]=='disconnect' and b[0]=='wake' and record_wake_gap(gap_records,key,a,b) is False:
                    summary['replayTruncated']=True
                    break
        if late:
            summary['sameXusbHelperCompletionAfterWakeWallMs']=dict(count=len(late),minimum=min(late),maximum=max(late))
        if gaps:
            summary['pairedDisconnectWallMs']=dict(count=len(gaps),minimum=min(gaps),maximum=max(gaps))


def join_wake_snapshot(row,joins):
    # A single native observation is not a controller recovery verdict.
    if not isinstance(row,dict) or row.get('event')!='wake-input-chain-snapshot':
        return
    pid,birth,gen=(row.get(k) for k in ('pid','writerProcessCreation100ns','powerGeneration'))
    if type(pid) is not int or not isinstance(birth,str) or type(gen) is not int:
        return
    pair=joins.get((pid,birth,gen))
    if pair is None:
        return
    if 'wakeInputSnapshot' in pair:
        pair['wakeInputSnapshot']={'status':'multiple'}
        return
    pair['wakeInputSnapshot']={'status':'invalid'}
    masks=('connectedMask','admittedMask','physicalSourceMask')
    flags=('physicalSourceLocked','neutralGate','hostAlive','hostActive','exitFence')
    slot=row.get('primarySlot')
    if (type(row.get('generation')) is not int or row['generation']!=gen
            or row.get('path') not in ('modern-standby-keep-writer','full-recover')
            or not all(type(row.get(k)) is bool for k in flags)
            or not all(type(row.get(k)) is int and 0<=row[k]<16 for k in masks)
            or type(slot) is not int or not 0<=slot<4):
        return
    if row['admittedMask']!=(1<<slot if row['physicalSourceLocked'] else 0):
        pair['wakeInputSnapshot']={'status':'inconsistentAdmission'}
        return
    pair['wakeInputSnapshot']=dict(status='observed',**{k:row[k] for k in (*masks,*flags,'path','primarySlot')})


def join_sleep_wake(row, joins, pending):
    # Neither an armed nor a retired wake candidate is a final input result.
    if not isinstance(row,dict):
        return
    key=pid,birth,gen=(row.get('pid'),row.get('writerProcessCreation100ns'),row.get('powerGeneration'))
    if type(pid) is not int or not isinstance(birth,str) or type(gen) is not int or key not in joins:
        return
    pair=joins[key]
    if row.get('event')=='hwinfo-recovery-launch-deferred':
        if (row.get('reason')=='post-resume-wait' and row.get('policy')=='wait-then-decide'
                and type(row.get('ageMs')) is int and type(row.get('waitMs')) is int
                and 0<=row['ageMs']<row['waitMs']<2**32):
            pair['hwinfoPostResumeWaitObserved']=True
        return
    if row.get('event')!='input-host-wake-execution':
        return
    token=tuple(row.get(k) for k in ('wakeSerial','requestId','armedAt'))
    previous=pair.get('virtualWake','notObserved')
    pair['virtualWake']='unresolved'
    # Zero is an observed request slot, not proof of a user action or active target.
    zero_request=token[1]==0
    if not (all(type(v) is int and 0<=v<2**64 for v in token) and token[0] and token[2]
            and (not zero_request or (row.get('protectedPlayer') is False
                 and type(row.get('hostEpoch')) is int and row['hostEpoch']==0))
            and all(type(row.get(k)) is int and row[k]==gen for k in
                    ('producerPowerGeneration','observedPowerGeneration'))
            and row.get('role')=='normal-power-execution' and row.get('candidateIsFinal') is False
            and all(type(row.get(k)) is int and row[k]==0 for k in ('startAttempts','recreateAttempts'))):
        return
    if previous=='notObserved' and row.get('stage')=='armed' and row.get('reason')=='explicit-power-wake':
        pending[key]=token
        pair['virtualWake']='armedOnly'
    elif (previous=='armedOnly' and pending.get(key)==token and row.get('stage')=='retired'
          and row.get('reason')=='player-intent-off'):
        pair['virtualWake']=('retiredIntentOffZeroRequestNoAttempts' if zero_request
                             else 'retiredIntentOffNoAttempts')


def collect_sleep_attempt(row, joins, attempts):
    # Only a single unambiguous transaction per generation is summarized.
    event=row.get('event')
    if event not in ('hwinfo-recovery-launch','hwinfo-management-complete',
                     'hwinfo-management-failed','hwinfo-recovery-result-discarded'):
        return
    pid,birth,gen=row.get('pid'),row.get('writerProcessCreation100ns'),row.get('powerGeneration')
    if event=='hwinfo-recovery-result-discarded':
        gen=row.get('completedGeneration',gen)
    if type(pid) is not int or not isinstance(birth,str) or type(gen) is not int:
        return
    key=(pid,birth,gen)
    if key not in joins:
        return
    rows=attempts.setdefault(key,[])
    if len(rows)>=3:
        return
    stamp=row.get('time')
    attempt=row.get('recoveryAttemptId')
    if (row.get('owner')!='ymcc-native' or not isinstance(stamp,str) or len(stamp)>40
            or type(attempt) is not int or not 0<attempt<2**64):
        rows.append(None)
        return
    entry=dict(event=event,time=stamp,powerGeneration=gen,recoveryAttemptId=attempt)
    if event=='hwinfo-recovery-launch' and row.get('result')=='queued':
        entry['result']='queued'
        entry['mappingUnavailable']=row.get('reason')=='shared-memory-unavailable'
    elif (event=='hwinfo-management-complete' and row.get('requestOrigin')=='automatic-recovery'
          and type(row.get('recoveryPowerGeneration')) is int and row['recoveryPowerGeneration']==gen):
        entry['recoveryPowerGeneration']=gen
        entry['continuingProducer']=row.get('detail')=='continuing-producer-confirmed'
    else:
        entry=None
    rows.append(entry)


def finish_sleep_attempts(joins, attempts):
    for key,rows in attempts.items():
        pair=joins[key]
        pair['hwinfoAttemptStatus']='unresolved'
        if len(rows)!=2 or None in rows or rows[0]['event']!='hwinfo-recovery-launch':
            continue
        intervals=recovery_intervals(rows)
        if len(intervals)!=1:
            continue
        pair['hwinfoAttemptStatus']='paired'
        pair['hwinfoAttempt']=dict(attemptId=rows[0]['recoveryAttemptId'],
            queueToCompletionWallMs=intervals[0]['wallMs'],
            sharedMemoryUnavailableAtQueue=rows[0]['mappingUnavailable'],
            continuingProducerConfirmed=rows[1]['continuingProducer'] and pair['sameGenerationHwinfo']=='reportedReady')


def join_sleep_hwinfo(row, joins):
    # Co-occurrence only: the completion has no boot tick to order against input.
    if not isinstance(row,dict) or row.get('event')!='hwinfo-management-complete' or (
            row.get('requestOrigin')!='automatic-recovery' or row.get('owner')!='ymcc-native'):
        return
    pid,birth,gen=(row.get(k) for k in ('pid','writerProcessCreation100ns','powerGeneration'))
    if type(pid) is not int or not isinstance(birth,str) or type(gen) is not int:
        return
    pair=joins.get((pid,birth,gen))
    if pair is None:
        return
    status='incompleteEvidence'
    if (type(row.get('recoveryPowerGeneration')) is int and row['recoveryPowerGeneration']==gen
            and all(type(row.get(k)) is int and row[k]>0 for k in ('recoveryAttemptId','recoveryDemandGeneration'))
            and all(type(row.get(k)) is bool for k in ('ok','configurationConfirmed','dataReady'))
            and type(row.get('code')) is int):
        status=('reportedReady' if row['ok'] and row['configurationConfirmed'] and row['dataReady']
                and row['code']==0 else 'notConfirmed')
    previous=pair['sameGenerationHwinfo']
    pair['sameGenerationHwinfo']=status if previous in ('notObserved',status) else 'mixedEvidence'


def page_drop_reason(msg):
    # Only the original short-circuit observation identifies the failing gate.
    # Top-level guard fields are a later re-read, not a substitute.
    stage=msg['stage']
    if stage=='exec-dedup':
        return 'executionDeduplicated'
    gate=msg.get('entryGate')
    if stage=='entry-drop':
        return {'engine-not-ready':'entryEngineUnavailable','power-scope-changed':'entryPowerChanged',
                'test-mode':'entryTestMode'}.get(gate,'entryDropUnknown') if isinstance(gate,str) else 'entryDropUnknown'
    if 'execGuard' not in msg:
        if gate=='engine-gone-at-exec':
            return 'executionEngineUnavailable'
        if gate=='power-scope-changed':
            return 'executionPowerChanged'
        # Ownership changed and returned before execution. Do not infer
        # which owner intervened from a later snapshot of the active owner.
        if stage=='exec-drop' and gate=='input-owner-changed':
            return 'executionOwnerChanged'
        return 'executionDropUnknown'
    guard=msg['execGuard']
    if (gate is not None or not isinstance(guard,dict) or type(guard.get('schema')) is not int
            or guard['schema']!=1 or guard.get('scope')!='original-short-circuit-at-execution;null=not-evaluated'):
        return 'executionGuardInvalid'
    fields=('overlaySessionMatch','epochMatch','loopAllowed','childOwned')
    if not all(k in guard and (guard[k] is None or type(guard[k]) is bool) for k in fields):
        return 'executionGuardInvalid'
    return {(False,None,None,None):'executionOverlayChanged',
            (True,False,None,None):'executionEpochChanged',
            (True,True,False,None):'executionLoopDenied',
            (True,True,True,True):'executionChildOwned'}.get(tuple(guard[k] for k in fields),'executionGuardInvalid')


def page_stage_evidence(msg):
    # Store bounded route fingerprints only; no paths or raw trace messages.
    def route(field):
        value=msg.get(field)
        if isinstance(value,str) and value.startswith('/'):
            return evidence_text_digest(value)
    def number(field):
        value=msg.get(field)
        return value if type(value) is int and 0<=value<2**53 else None
    reason=msg.get('initialFocusReason')
    if reason not in ('arrival-invalid','focus-changed','focus-not-established'):
        reason='unknown'
    return (number('epoch'),number('qSeq'),number('t'),number('admissionEpoch'),
            route('from'),route('to'),route('route'),msg.get('initialFocusApplied') if type(msg.get('initialFocusApplied')) is bool else None,
            reason if msg.get('initialFocusApplied') is False else None)


def page_outcome(stages):
    chain=[stages[k] for k in ('entry-pass','exec-run','nav-start','nav-done')]
    entry,run,start,done=chain
    if any(None in row[:3] for row in chain) or entry[3] is None or run[3] is None:
        return 'missingOrdering'
    if not all(row[0]==entry[0] for row in chain) or entry[3]!=entry[0] or run[3]!=entry[0]:
        return 'epochMismatch'
    if any(a[1]>=b[1] or a[2]>b[2] for a,b in zip(chain,chain[1:])):
        return 'orderMismatch'
    if None in start[4:6] or None in done[4:7]:
        return 'missingRoute'
    if start[4:6]!=done[4:6] or done[5]!=done[6] or start[4]==start[5]:
        return 'routeMismatchOrUnchanged'
    if done[7] is False:
        return 'routeReportedFocusNotApplied'
    return 'routeAndFocusReported' if done[7] else 'routeReportedFocusUnconfirmed'


# Report only known public route labels. Never echo unknown paths, query
# parameters or dynamic identifiers, even for a failed focus observation.
_PAGE_LABELS={evidence_text_digest('/'+name):name for name in (
    'schedule','fan','button-mapping','gyro-motion','touch-mouse','steam',
    'power','sleep','rtss','radial','settings','quick')}


def page_trace_timing(stages,group):
    # Renderer trace clock only: no inference about screen visibility, CPU or wake latency.
    result=stages.get('outcome')
    if result not in ('routeAndFocusReported','routeReportedFocusNotApplied','routeReportedFocusUnconfirmed'):
        return
    if page_outcome(stages)!=result:
        return
    entry,run,start,done=(stages[k][2] for k in ('entry-pass','exec-run','nav-start','nav-done'))
    origin,target=(_PAGE_LABELS.get(key,'other') for key in stages['nav-start'][4:6])
    group.setdefault('pageTransitionOutcomes',{}).setdefault(origin+'>'+target,Counter())[result]+=1
    if result=='routeReportedFocusNotApplied':
        terminal=stages['nav-done']
        reason=terminal[8] if len(terminal)>8 else 'unknown'
        group.setdefault('pageFocusNotAppliedReasons',Counter())[reason]+=1
    bucket=group.setdefault('pageTraceTimingMs',{}).setdefault(result,{'count':0})
    bucket['count']+=1
    for key,value in (('entryToExecution',run-entry),('executionToNavigation',start-run),
                      ('navigationToDone',done-start),('entryToDone',done-entry)):
        span=bucket.setdefault(key,dict(minimum=value,maximum=value))
        span['minimum']=min(span['minimum'],value)
        span['maximum']=max(span['maximum'],value)


def adjacent_page_focus(records,generations):
    # A later page can report focus without proving focus on the preceding page.
    for (gen,session,seq),stages in records.items():
        if stages.get('outcome')!='routeReportedFocusNotApplied':
            continue
        following=records.get((gen,session,seq+1),{})
        done=stages['nav-done']
        status='noVerifiedAdjacentAction'
        if following.get('outcome') in ('routeAndFocusReported','routeReportedFocusNotApplied'):
            entry=following['entry-pass']
            if (entry[0]==done[0] and entry[1]==done[1]+1 and entry[2]>=done[2]
                    and following['nav-start'][4]==done[6]):
                status=('nextPageFocusReported' if following['nav-done'][7] else 'nextPageFocusNotApplied')
                gap=entry[2]-done[2]
                span=generations[gen].setdefault('nextPageEntryGapMs',dict(minimum=gap,maximum=gap))
                span['minimum']=min(span['minimum'],gap)
                span['maximum']=max(span['maximum'],gap)
        generations[gen].setdefault('focusNotAppliedFollowup',Counter())[status]+=1


# Prefilter only. Keep key spelling case-sensitive while allowing either
# hex case in JSON escapes. Decode and validate the original message below.
_NAVIGATION_LINK_HINT=re.compile(''.join(
    '(?:'+ch+r'|\\u(?i:'+format(ord(ch),'04x')+'))' for ch in 'uiActionLink'))


def resume_navigation(z,writer,joins,page_records=None,*,witnesses=None,candidates=None):
    # Same generation, not a binding to a particular overlay or a visibility proof.
    from ai_log_reader import native_ui_action_link_projection,frontend_trace_message_projection
    generations={key[2]:pair for key,pair in joins.items() if key[:2]==writer}
    if not generations:
        return
    import heapq
    retained=[]
    records={}
    damaged=set()
    locations={}
    sampled=set()
    names=('native-detail.log.1','native-detail.log','frontend-trace.log.1','frontend-trace.log',
           'frontend-trace-detail.log.1','frontend-trace-detail.log')
    try:
        members=checked_log_group(z,names)
        # Collect native emissions first. Unmatched frontend traces cannot
        # evict a retained action or recreate one after truncation.
        for name in names:
            if name not in members:
                continue
            native=name.startswith('native-')
            # JSON strings may contain real Unicode line separators. They
            # are not record boundaries, including inside the nested message.
            next_offset=0
            for number,(line,raw) in enumerate(_physical_log_records(z,members[name]),1):
                offset=next_offset
                next_offset+=len(raw)
                if 'uiActionLink' not in line and '\\u' not in line:
                    continue
                try:
                    row=field_json(line)
                except (ValueError,RecursionError,OverflowError):
                    # Unrelated escaped text must not poison every generation.
                    if not _NAVIGATION_LINK_HINT.search(line.replace('\\\\','\\')):
                        continue
                    raise
                if not isinstance(row,dict) or not matches_writer(row,writer,'pid' if native else 'writerPid'):
                    continue
                gen=row.get('powerGeneration')
                if type(gen) is not int or gen not in generations:
                    continue
                if native:
                    projected=native_ui_action_link_projection(row)
                    if not projected or projected['state']!='restored':
                        continue
                    link=projected['fields']['uiActionLink']
                    action,stage=row.get('action'),'emitted'
                else:
                    # A matching link alone cannot establish the producer of a
                    # navigation stage. Other channels share both trace files.
                    if (row.get('event')!='frontend-trace' or row.get('where')!='gamepad-admission'
                            or row.get('messageTruncated') is not False):
                        continue
                    if not isinstance(row.get('message'),str):
                        continue
                    # An escape elsewhere in the outer envelope must not
                    # promote unrelated plain messages to damaged links.
                    if 'uiActionLink' not in line and not _NAVIGATION_LINK_HINT.search(row['message']):
                        continue
                    # The outer trace has already established writer, channel
                    # and power generation. A damaged inner link cannot safely
                    # be assigned to one action, but cannot taint other wakes.
                    try:
                        projection=frontend_trace_message_projection(row)
                        if projection is not None:
                            if projection.get('state')!='restorable':
                                raise ValueError('invalid frontend trace projection')
                            msg=projection['restoredFields']['trace']
                        else:
                            msg=field_json(row['message'])
                            # Legacy dual representations must agree, including
                            # boolean vs integer types that Python treats as equal.
                            if 'frontendMessageFromTraceV1' in row or ('trace' in row and
                                    json.dumps(row['trace'],sort_keys=True)!=json.dumps(msg,sort_keys=True)):
                                raise ValueError('conflicting frontend trace')
                    except (ValueError,RecursionError,OverflowError):
                        damaged.add(gen)
                        pair=generations[gen]
                        pair['navigationEvidenceIncomplete']=True
                        pair['invalidNavigationMessages']=pair.get('invalidNavigationMessages',0)+1
                        if page_records is not None:
                            page_records[None]=None
                        continue
                    if not isinstance(msg,dict):
                        continue
                    if msg.get('testMode') is not False and not (
                            msg.get('stage')=='entry-drop' and msg.get('testMode') is True and msg.get('entryGate')=='test-mode'):
                        continue
                    link=msg.get('uiActionLink')
                    action,stage=msg.get('action'),msg.get('stage')
                    if stage not in ('entry-drop','exec-drop','exec-dedup','entry-pass','exec-run','nav-start','nav-done','nav-not-started','nav-rejected','nav-fail'):
                        continue
                if action not in ('page-next','page-prev') or not isinstance(link,dict):
                    continue
                session,seq=link.get('session'),link.get('sequence')
                if (type(link.get('schema')) is not int or link['schema']!=1 or type(seq) is not int
                        or not 0<seq<2**53 or not isinstance(session,str) or len(session)>32):
                    continue
                key=(gen,session,seq)
                if key not in records:
                    if not native:
                        continue
                    # Native projection validates the PID:session and sequence.
                    rank=(gen,int(session.split(':')[1]),seq,key)
                    if len(retained)==512:
                        removed=heapq.heappushpop(retained,rank)[-1]
                        generations[removed[0]]['navigationEvidenceIncomplete']=True
                        if page_records is not None:
                            page_records[None]=None
                        if removed==key:
                            continue
                        del records[removed]
                        locations.pop(removed,None)
                    else:
                        heapq.heappush(retained,rank)
                if witnesses is not None or candidates is not None:
                    # Bound duplicate evidence and never mix byte coordinates
                    # into the cross-archive semantic fingerprint.
                    refs=locations.setdefault(key,{}).setdefault(stage,[])
                    if len(refs)<2:
                        refs.append(_physical_record_locator(name,number,offset,raw))
                stages=records.setdefault(key,{})
                if stage in stages or stages.setdefault('action',action)!=action:
                    stages['conflict']=True
                if stage in ('entry-drop','exec-drop','exec-dedup'):
                    stages[stage]=page_drop_reason(msg)
                else:
                    stages[stage]=True if native else page_stage_evidence(msg)
    except (ValueError,RecursionError,OverflowError):
        for pair in generations.values():
            pair['navigationEvidenceIncomplete']=True
        if page_records is not None:
            page_records[None]=None
        return
    for (gen,session,seq),stages in records.items():
        if gen in damaged or 'emitted' not in stages:
            continue
        terminals=stages.keys() & {'nav-done','nav-not-started','nav-rejected','nav-fail'}
        drops=stages.keys() & {'entry-drop','exec-drop','exec-dedup'}
        if ('conflict' in stages or len(terminals)+len(drops)>1 or
                (drops and ('exec-run' in stages or 'nav-start' in stages)) or
                ('entry-drop' in stages and 'entry-pass' in stages) or
                ('nav-not-started' in stages and 'nav-start' in stages)):
            status='conflicting'
        elif drops:
            status=stages[next(iter(drops))]
        elif 'nav-not-started' in stages:
            status='notStarted'
        elif 'nav-rejected' in stages:
            status='routerRejected'
        elif 'nav-fail' in stages:
            status='navigationException'
        elif all(k in stages for k in ('entry-pass','exec-run','nav-start','nav-done')):
            status='allStagesObserved'
            stages['outcome']=page_outcome(stages)
            page_trace_timing(stages,generations[gen])
            generations[gen].setdefault('pageOutcomes',Counter())[stages['outcome']]+=1
        else:
            status='partial'
        pair=generations[gen]
        pair.setdefault('sameGenerationPageActions',Counter())[status]+=1
        if witnesses is not None or candidates is not None:
            outcome=stages.get('outcome',status)
            example=dict(powerGeneration=gen,action=stages['action'],outcome=outcome,
                         stages=locations[gen,session,seq])
            if candidates is not None:
                candidates[(*writer,gen,session,seq)]=example
        if witnesses is not None:
            sample_key=(stages['action'],outcome)
            if sample_key not in sampled:
                if len(sampled)<16:
                    sampled.add(sample_key)
                    witnesses.setdefault('examples',[]).append(example)
                else:
                    witnesses['exampleLimitReached']=True
        if page_records is not None:
            # Same action can acquire a terminal receipt later. Keep a compact
            # fingerprint of the projected evidence, not raw routes or messages.
            fingerprint=hashlib.sha256(repr(sorted(stages.items())).encode('ascii')).digest()
            page_records[(*writer,gen,session,seq)]=(stages.get('outcome',status),fingerprint)
        if 'rendererReceipts' not in pair:
            pair['pageActionsWithoutRendererReceipt']=True
    adjacent_page_focus(records,generations)


def wake_gap_overlap(records,known,writer,pairs,truncated_roles=()):
    result={}
    for role in ('exporter','otherWriter'):
        group={k:v for k,v in records.items() if k is not None and (k[:2]==writer)==(role=='exporter')}
        if role in truncated_roles or None in records or any(pair['writer']==role and (
                pair.get('wakeSnapshotCoverageIncomplete') or
                pair.get('postSnapshotEdges',{}).get('replayTruncated') or
                (pair.get('wakeInputSnapshot') and pair.get('postSnapshotEdges',{}).get('status')!='observed'))
                for pair in pairs):
            group[None]=None
        result[role]=renderer_overlap(group,known)
    return result


def page_overlap(records,known,*,candidates=None,witnesses=None):
    classes={} if candidates and witnesses is not None else None
    result=_page_counts(records,known,classes)
    if classes is not None:
        # Preserve archive traversal within each class. Never advance the
        # baseline twice just to select examples from this export.
        sampled=set()
        for bucket in ('firstObserved','changedSinceFirst','untracked','sameAsFirst'):
            for token,sample in candidates.items():
                if classes.get(token)!=bucket:
                    continue
                key=(bucket,sample['action'],sample['outcome'])
                if key in sampled:
                    continue
                if len(sampled)>=16:
                    witnesses['exampleLimitReached']=True
                    return result
                sampled.add(key)
                witnesses.setdefault('examples',[]).append(dict(sample,replayClass=bucket))
    return result


def _page_counts(records,known,classes):
    # An ambiguous action's projected fields may depend on archive order.
    # Keep its conflict count but never promote it to a replay baseline.
    rejected=sum(1 for key,value in records.items() if key is not None and value[0]=='conflicting')
    if not rejected:
        return renderer_overlap(records,known,classifications=classes)
    eligible={key:value for key,value in records.items() if key is not None and value[0]!='conflicting'}
    eligible[None]=None
    if classes is not None:
        classes.update((k,'untracked') for k,v in records.items() if k is not None and v[0]=='conflicting')
    result=renderer_overlap(eligible,known,classifications=classes)
    result['untracked']['conflicting']+=rejected
    return result


def renderer_overlap(records, known, *, return_seen=None, exporter=None, position=None,classifications=None):
    # A previously observed resume may contain new overlay sessions on re-export.
    # Compare each session to its first retained receipt, not just the resume key.
    result={k:Counter() for k in ('firstObserved','sameAsFirst','changedSinceFirst','untracked')}
    for token,receipt in records.items():
        if token is None:
            continue
        digest=hashlib.sha256(json.dumps(token,separators=(',',':')).encode('ascii')).digest()
        if digest in known:
            bucket='sameAsFirst' if known[digest]==receipt else 'changedSinceFirst'
            if return_seen is not None:
                # Order is replay order, not proof of a new event after export.
                # Only a changed terminal on an otherwise identical observation
                # can resolve an earlier gap. Carried history keeps its writer.
                first=known[digest]
                if first[3]=='notObserved' and receipt[3] not in (None,'notObserved'):
                    role='exporter' if token[:2]==exporter else 'otherWriter'
                    origin,stamp,incomplete,matched=return_seen[digest]
                    order=(export_pair_order(stamp,position) if origin==exporter and stamp and position else None)
                    if incomplete or None in records:
                        label='incompleteEvidence'
                    elif origin==exporter and order not in ('adjacentSameWriter','sameWriterOrdinalGap'):
                        label='orderUnproven'
                    elif first[:3]!=receipt[:3]:
                        label='otherEvidenceChanged'
                    elif receipt[3]!='parentRestored+carrierHidden':
                        label='otherReturnEvidence'
                    elif matched:
                        label='repeatedReturn'
                    else:
                        # Never infer export chronology across different writers.
                        if origin!=exporter:
                            label='firstCarriedReturn'
                        else:
                            label='firstMatchingReturn' if order=='adjacentSameWriter' else 'firstMatchingReturnAfterGap'
                        return_seen[digest]=(origin,stamp,incomplete,True)
                    result.setdefault('surfaceReturnFollowup',{}).setdefault(role,Counter())[label]+=1
        elif len(known)>=1024:
            bucket='untracked'
        else:
            known[digest]=receipt
            if return_seen is not None and receipt[3]=='notObserved':
                # Only unresolved first observations, bounded by the same 1024 keys.
                return_seen[digest]=(exporter,position,None in records,False)
            bucket='firstObserved'
        if classifications is not None:
            classifications[token]=bucket
        result[bucket][receipt[0]]+=1
    result['exportIncomplete']=None in records
    return result


def recovery_history(z, writer, mouse=None, isolation=None, notifications=None, deck_drains=None, sleep_joins=None,
                     renderer_records=None,gap_records=None,*,deck_aborts=None,close_evidence=None,deck_retained=None):
    failures = {}
    decisions = {}
    from collections import OrderedDict
    # Each queue follows journal order (.1, then active), not local wall time
    # or readGeneration, which can restart when a reader is recreated.
    # Separate budgets: an aborted read must not evict a late completion.
    if deck_retained is not None and close_evidence is None:
        close_evidence={}
    drain_outputs={'late65':deck_drains,'aborted995':deck_aborts,'retained':deck_retained}
    drain_queues={kind:{'exporter':OrderedDict(),'otherWriter':OrderedDict()}
                  for kind,output in drain_outputs.items() if output is not None}
    pending_wakes={}
    wake_edges={}
    pending_refresh={}
    renderer_sessions={}
    renderer_details={}
    renderer_ranks=[]
    surfaces={}
    sleep_attempts={}

    def remember_drain(kind,role,key):
        queues=drain_queues[kind]
        queue=queues[role]
        if key not in queue:
            queue[key]=None
            if sum(map(len,queues.values()))>256:
                (queues['otherWriter'] or queues['exporter']).popitem(last=False)
                drain_outputs[kind][None]='overflow'

    def incomplete_prefix(reason):
        # This is a physical evidence gap, not a cancellation failure. Keep
        # the next row as a locator only; it need not belong to this writer.
        role='exporter' if chain[0][0][:2]==writer else 'otherWriter'
        bucket=close_evidence.setdefault(role,dict(counts=Counter(),first={}))
        gaps=bucket.setdefault('incompletePrefixesV1',dict(counts=Counter(),first={}))
        key=chain[-1][4]+('-cancel-' if len(chain)==1 else '-drain-')+reason
        gaps['counts'][key]+=1
        if key not in gaps['first']:
            sample=dict(cancel=chain[0][5])
            if len(chain)==2:
                sample['drain']=chain[1][5]
            if reason!='memberEnd':
                sample['next']=_physical_record_locator(name,line_number,offset,raw)
            gaps['first'][key]=sample

    for name,info in checked_log_group(z, ('native-lifecycle.log.1', 'native-lifecycle.log')).items():
        # Keep the same adjacency requirement even with a matching close
        # generation. A generation is not a unique handle or read ID.
        chain=[]
        retained=[]
        next_offset=0
        for line_number,(line,raw) in enumerate(_physical_log_records(z,info),1):
            offset=next_offset
            next_offset+=len(raw)
            if drain_queues or close_evidence is not None:
                candidate=None
                if ('oem-hid-read-lifecycle' in line and 'neptune-cloaked' in line) or '\\u' in line:
                    try:
                        record=field_json(line)
                    except (ValueError,RecursionError):
                        record=None
                    candidate=deck_drain_row(record,retained_after=chain[0] if len(chain)==1 else None)
                    if (close_evidence is not None and isinstance(record,dict)
                            and record.get('event')=='oem-hid-read-lifecycle'
                            and record.get('source')=='neptune-cloaked' and record.get('status')=='closed'):
                        identity=record.get('pid'),record.get('writerProcessCreation100ns')
                        role=('unresolved' if not valid_process_identity(*identity) else
                              'exporter' if identity==writer else 'otherWriter')
                        state=deck_close_state(candidate,chain)
                        bucket=close_evidence.setdefault(role,dict(counts=Counter(),first={}))
                        bucket['counts'][state]+=1
                        if state not in bucket['first']:
                            loc=_physical_record_locator(name,line_number,offset,raw)
                            if state not in ('invalid','standalone'):
                                loc.update(cancel=chain[0][5],drain=chain[1][5])
                            bucket['first'][state]=loc
                # A sent cancellation can still end in late data. Track exactly
                # four adjacent records separately, never as a strict triple.
                if close_evidence is not None and (retained or (candidate and candidate[1]=='retained')):
                    if candidate and candidate[1]=='retained':
                        retained=[chain[0],(*candidate,_physical_record_locator(name,line_number,offset,raw))]
                    elif not candidate or candidate[0]!=retained[0][0] or candidate[2]!=retained[0][2]:
                        retained=[]
                    elif len(retained)==2 and candidate[1]=='drain-complete':
                        retained.append((*candidate,_physical_record_locator(name,line_number,offset,raw)))
                    else:
                        if len(retained)==3 and candidate[1]=='closed':
                            owner='exporter' if candidate[0][:2]==writer else 'otherWriter'
                            evidence=close_evidence[owner].setdefault('retainedTerminalV1',dict(counts=Counter(),first={}))
                            label='-'.join(r[4] for r in retained)
                            if deck_retained is not None:
                                # Role and byte locations can change on re-export.
                                key=(*candidate[0],candidate[2],*(r[3] for r in retained),candidate[3],label)
                                remember_drain('retained',owner,key)
                            evidence['counts'][label]+=1
                            if label not in evidence['first']:
                                evidence['first'][label]=dict(cancel=retained[0][5],retained=retained[1][5],
                                    drain=retained[2][5],closed=_physical_record_locator(name,line_number,offset,raw))
                        retained=[]
                extends=(candidate is not None and len(chain)==1 and candidate[1]=='drain-complete' and
                         candidate[0]==chain[0][0] and candidate[2]==chain[0][2] and
                         (chain[0][4],candidate[4]) in (('sent','aborted995'),('notFound1168','late65')))
                closes=(candidate is not None and len(chain)==2 and candidate[1]=='closed' and
                        candidate[0]==chain[0][0] and (candidate[2] is None or candidate[2]==chain[0][2]))
                if chain and close_evidence is not None and not (extends or closes):
                    incomplete_prefix('interrupted' if candidate is None else
                                      candidate[4] if candidate[1]=='retained' else 'incompatible')
                if candidate is None:
                    chain=[]
                elif candidate[1]=='cancel-requested':
                    chain=[(*candidate,_physical_record_locator(name,line_number,offset,raw)
                            if close_evidence is not None else None)]
                elif extends:
                    chain.append((*candidate,_physical_record_locator(name,line_number,offset,raw)
                                  if close_evidence is not None else None))
                else:
                    if closes:
                        outcome=chain[1][4]
                        if sleep_joins and candidate[0] in sleep_joins:
                            pair=sleep_joins[candidate[0]]
                            pair.setdefault('neptuneAdjacentDrainObserved',{})[outcome]=True
                            if candidate[2] is not None:
                                pair.setdefault('neptuneDrainCloseGenerationV1',{})[outcome]=True
                        if outcome not in drain_queues:
                            chain=[]
                            continue
                        key=(*candidate[0],chain[0][2],chain[0][3],chain[1][3],candidate[3])
                        role='exporter' if candidate[0][:2]==writer else 'otherWriter'
                        remember_drain(outcome,role,key)
                    chain=[]
            if sleep_joins and ('wake-input-chain-snapshot' in line or 'gamepad-controller-wake' in line
                                or 'gamepad-controller-sleep' in line or any(event in line for event in EDGE_CONTEXT)):
                try:
                    wake_connection_edge(field_json(line),sleep_joins,wake_edges,pending_refresh)
                except (ValueError,RecursionError):
                    for pair in sleep_joins.values():
                        pair['wakeSnapshotCoverageIncomplete']=True
            if sleep_joins and 'game-overlay-surface' in line:
                try:
                    observe_resume_renderer(field_json(line),sleep_joins,renderer_sessions,renderer_details,renderer_ranks,surfaces)
                except (ValueError,RecursionError):
                    for pair in sleep_joins.values():
                        pair['rendererEvidenceTruncated']=True
            if sleep_joins and 'input-host-wake-execution' in line:
                try:
                    join_sleep_wake(field_json(line),sleep_joins,pending_wakes)
                except (ValueError,RecursionError):
                    for pair in sleep_joins.values():
                        pair['virtualWake']='unresolved'
            if ((notifications is None or 'power-resume-notification' not in line)
                    and 'hwinfo-management-' not in line and 'hwinfo-recovery-' not in line
                    and (mouse is None or 'mouse-mode-context' not in line)
                    and (isolation is None or 'native-foreground-isolation' not in line)):
                continue
            row = field_json(line)
            if sleep_joins:
                collect_sleep_attempt(row,sleep_joins,sleep_attempts)
                join_sleep_hwinfo(row,sleep_joins)
                if row.get('event')=='hwinfo-recovery-launch-deferred':
                    join_sleep_wake(row,sleep_joins,pending_wakes)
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
        if chain and close_evidence is not None:
            incomplete_prefix('memberEnd')
    if renderer_records is not None:
        if any(pair.get('rendererEvidenceTruncated') for pair in sleep_joins.values()):
            renderer_records[None]=None
        for token,status in renderer_sessions.items():
            renderer_records[token]=(status,renderer_details.get(token),surfaces.get(token),surfaces.get(token[:4]) if token in surfaces else None)
    for token,status in renderer_sessions.items():
        pair=sleep_joins[token[:3]]
        pair.setdefault('rendererReceipts',Counter())[status]+=1
        if token in surfaces:
            flags,above,alpha,frame,limits=surfaces[token]
            pair.setdefault('surfaceReturnHints',Counter())[surfaces[token[:4]]]+=1
            pair.setdefault('presentedFrameBounds',Counter())[frame]+=1
            pair.setdefault('presentationLimits',Counter())[limits]+=1
            pair.setdefault('presentedAlphaHints',Counter())[alpha]+=1
            pair.setdefault('presentedWindowHints',Counter())[flags]+=1
            pair.setdefault('presentedOverlapHints',Counter())[above]+=1
    for token,(delay,hint,(viewport,content,focus)) in renderer_details.items():
        pair=sleep_joins[token[:3]]
        pair.setdefault('rendererDomHints',Counter())[hint]+=1
        pair.setdefault('rendererViewport',Counter())[viewport]+=1
        pair.setdefault('rendererAppChildren',Counter())[content]+=1
        pair.setdefault('rendererDocumentFocus',Counter())[focus]+=1
        span=pair.setdefault('rendererReplyMs',dict(minimum=delay,maximum=delay))
        span['minimum']=min(span['minimum'],delay)
        span['maximum']=max(span['maximum'],delay)
    for outcome,queues in drain_queues.items():
        # Give the remaining cross-export digest budget to current, recent
        # observations first; historical copies must not crowd them out.
        for role,queue in queues.items():
            drain_outputs[outcome].update((key,role) for key in reversed(queue))
    finish_wake_edges(sleep_joins,wake_edges,gap_records,writer)
    finish_sleep_attempts(sleep_joins,sleep_attempts)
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


def fps_omission(data):
    # The native bounded recorder can omit top and FPS together. No raw
    # packet means we cannot validate its source, target, or freshness.
    if not any(k in data for k in ('rawPayloadOmitted','omissionReason','topBytes','fpsBytes')):
        # The recorder writes explicit null for a known empty cache. A
        # missing key in a partial or legacy snapshot is not that evidence.
        return None if 'fps' in data else ('missing-fps-field',)
    sizes=(data.get('topBytes'),data.get('fpsBytes'))
    if (data.get('rawPayloadOmitted') is not True
            or data.get('omissionReason')!='raw-snapshot-byte-limit'
            or 'fps' in data or 'top' in data
            or not all(type(v) is int and 0<=v<2**64 for v in sizes)
            or sum(sizes)<=12*1024):
        raise ValueError('invalid omission metadata')
    return ('payload-omitted',*sizes)


def fps_publication(packet, at, low=False):
    if packet==('missing-fps-field',):
        return 'missing-fps-field'
    if packet and len(packet)==3 and packet[0]=='payload-omitted':
        return 'payload-omitted'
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


def quarantine_restore_bucket(row):
    # Remaining hidden paths and virtual endpoint absence are independent.
    # A sent command does not prove that configuration was returned.
    if row.get('reason')!='quarantine-endpoint-absent':
        return None
    flags=('hostAlive','hostTransportFault','virtualEndpointAbsent','unhideAttempted',
           'unhideSent','ownedConfigurationReturned')
    counts=('targetsChecked','remaining','unknown','missingIdentity')
    if (any(type(row.get(k)) is not bool for k in flags) or
            any(type(row.get(k)) is not int or not 0<=row[k]<2**32 for k in counts)):
        return 'incomplete'
    if row['ownedConfigurationReturned']:
        return 'reportedReturned'
    if row['remaining'] or row['unknown'] or row['missingIdentity']:
        return 'unresolvedPaths'
    if (not row['hostAlive'] and row['hostTransportFault'] and not row['virtualEndpointAbsent']
            and row['unhideAttempted'] and row['unhideSent'] and row['targetsChecked']==2):
        return 'twoCheckedUnhideSentNoRemainingEndpointUnproven'
    return 'otherNotReturned'


def quarantine_readback_run(row,previous,stats):
    # Consecutive restore reports, not uninterrupted device state. These
    # post-command observations cannot authorize skipping a future unhide.
    key=(row.get('transactionId'),row.get('powerGeneration'))
    if (quarantine_restore_bucket(row)!='twoCheckedUnhideSentNoRemainingEndpointUnproven'
            or not return_token(key[0]) or type(key[1]) is not int or not 0<key[1]<2**64
            or row.get('powerLifecycle')!='ready'
            or row.get('scope')!='transaction-targets' or row.get('configReadback')!='not-hidden'
            or row.get('visibilityVia')!='cli-fallback' or row.get('commandResult')!='cli-fallback-accepted'
            or row.get('status')!='release-unproven' or row.get('externalAccess')!='unverified'
            or row.get('physicalReturnObserved')!='UNKNOWN'
            or row.get('durablePhysicalSettlementAttempted') is not False
            or row.get('durablePhysicalSettlementComplete') is not False):
        return None
    length=previous[1]+1 if previous and previous[0]==key else 1
    stats['rows']+=1
    stats['runs']+=int(length==1)
    stats['longestRun']=max(stats['longestRun'],length)
    return key,length


def ps_probe_step(row,previous):
    # Ordered probe observations only. Restore rows lack the full host tuple;
    # never infer that an earlier PnP result was consumed by that transaction.
    power=row.get('powerGeneration')
    producer=row.get('producerPowerGeneration')
    epoch=row.get('epoch')
    run,host=row.get('runId'),row.get('hostInstanceId')
    if (row.get('hostTupleKnown') is not True or row.get('powerLifecycle')!='ready'
            or not all(type(v) is int and 0<v<2**64 for v in (power,producer,epoch))
            or power!=producer or not return_token(run) or not return_token(host)):
        return None
    key=(power,run,host,epoch)
    scope=row.get('virtualEndpointAbsentScope')
    if scope=='PS-return-proof-pending' and row.get('virtualEndpointAbsent') is False:
        return key,'pending'
    if (scope=='PS-retired-target-PnP' and row.get('virtualEndpointAbsent') is True
            and previous==(key,'pending')):
        return key,'pnp'
    return None


def cli_settlements(z,writer,*,restore_counts=None,readback_runs=None,windows=None,boundary=None):
    # Exact same-writer receipts only. Bound both archive input and memory.
    # No inference about arguments, effective device state or caller success.
    names=('virtual-gamepad.log.1','virtual-gamepad.log')
    attempts={}
    previous_restore=None
    # Only count a complete ordered signature; CLI receipts do not carry
    # transaction IDs. This is log adjacency, not a causal attribution.
    expected=('dev-list','cloak-state','dev-unhide','dev-unhide',
              'dev-list','app-list','cloak-state','inv-state')
    try:
        members=checked_log_group(z,names)
        if not members:
            return 'missing',{}
        for name in members:
            probe=None  # no inferred continuity across log rotation
            previous_restore=None
            sequence=None
            for line in member_lines(z,name):
                if not any(k in line for k in ('hidhide-cli-writer','hidhide.p-hid-restore','input-host-quarantine-endpoint-probe')):
                    continue
                row=field_json(line)
                if not isinstance(row,dict) or row.get('event') not in ('hidhide-cli-writer','hidhide.p-hid-restore','input-host-quarantine-endpoint-probe'):
                    continue
                identity=(row.get('writerPid'),row.get('writerProcessCreation100ns'))
                if not valid_process_identity(*identity) or identity!=writer:
                    continue
                if row['event']=='input-host-quarantine-endpoint-probe':
                    probe=(ps_probe_step(row,probe) if type(row.get('pid')) is int and row['pid']==writer[0] else None)
                    if probe and probe[1]=='pending':
                        sequence=[]
                    elif not probe or sequence is None or len(sequence)!=2:
                        sequence=None
                    continue
                if row['event']=='hidhide.p-hid-restore':
                    if readback_runs is not None:
                        previous_restore=(quarantine_readback_run(row,previous_restore,readback_runs)
                                          if type(row.get('pid')) is int and row['pid']==writer[0] else None)
                        if (previous_restore and probe and probe[1]=='pnp'
                                and probe[0][0]==row['powerGeneration']
                                and row.get('virtualEndpointAbsentScope')=='xinput-plane'):
                            readback_runs['afterPendingThenPnpWithXinputUnproven']+=1
                            if sequence is not None and len(sequence)==len(expected):
                                readback_runs['orderedEightDistinctCliReceipts']+=1
                                if windows is not None:
                                    tokens=tuple(t for t,_ in sequence)
                                    windows.append(tokens)
                                    if boundary is not None:
                                        boundary.setdefault('scope',{})[tokens[0]]=probe[0]
                    sequence=None
                    probe=None
                    bucket=quarantine_restore_bucket(row)
                    if restore_counts is not None and bucket and type(row.get('pid')) is int and row['pid']==writer[0]:
                        restore_counts[bucket]+=1
                    continue
                if row.get('phase')!='settled' or row.get('reason')!='exact-owned-CLI-root-and-subtree-exited':
                    sequence=None
                    continue
                # Cleanup can settle a reservation without ever launching a
                # child. Do not count it as a normal command or a bad launch.
                if ('writerReadSettlementV1' not in row and
                        row.get('writerResidentSettlementV1') in ('cleanup','pending-reap')):
                    sequence=None
                    continue
                token=row.get('attemptId')
                child=(row.get('childPid'),row.get('childBirth'))
                if (not return_token(token) or len(token)>100 or not valid_process_identity(*child)
                        or type(row.get('pid')) is not int or row['pid']!=writer[0]
                        or any(row.get(k,True) is not True for k in ('ok','success'))):
                    return 'invalidReceipt',{}
                kind='unclassified'
                if 'writerReadSettlementV1' in row:
                    kind=row['writerReadSettlementV1']
                    if (kind not in ('dev-list','app-list','cloak-state','inv-state')
                            or 'writerResidentSettlementV1' in row or 'writerNormalCommandV1' in row):
                        return 'invalidReceipt',{}
                elif row.get('writerResidentSettlementV1')=='normal-other-command':
                    kind='dev-unhide' if row.get('writerNormalCommandV1')=='dev-unhide' else 'otherNormal'
                if sequence is not None:
                    limit=2 if probe[1]=='pending' else len(expected)
                    if (len(sequence)>=limit or kind!=expected[len(sequence)] or token in attempts
                            or any(c==child for _,c in sequence) or type(row.get('powerGeneration')) is not int
                            or row['powerGeneration']!=probe[0][0] or row.get('powerLifecycle')!='ready'):
                        sequence=None
                    else:
                        sequence.append((token,child))
                if len(attempts)>=8192 and token not in attempts:
                    return 'overBudget',{}
                if attempts.setdefault(token,(child,kind))!=(child,kind):
                    return 'conflictingAttempt',{}
        # Last active member only. Never treat an unfinished rotated member
        # as the end of the export or carry it across a failed read.
        if boundary is not None and name=='virtual-gamepad.log' and sequence:
            boundary['tail']=(probe[0],tuple(t for t,_ in sequence))
    except (ValueError,RecursionError,BadZipFile,CompressionError,EOFError):
        return 'unreadable',{}
    return 'observed',attempts


def cli_export_position(op):
    # export_identity already validated the embedded operation ID. Older
    # manifests carry the ordinal only in the final component.
    return (export_number(op['startedTickMs']),
            export_number(op.get('ordinal',op['id'].rpartition('-')[2])))


def export_pair_order(previous,current):
    tick,ordinal=previous
    now,seq=current
    if current==previous:
        return 'repeatedExport'
    if seq<=ordinal or now<=tick:
        return 'nonIncreasingExport'
    return 'adjacentSameWriter' if seq==ordinal+1 else 'sameWriterOrdinalGap'


def cli_ordered_overlap(previous,current,windows,boundary,position):
    if previous is None:
        return cli_overlap(None,current)
    prior,rows,tail=previous
    order=export_pair_order(prior,position)
    if order in ('repeatedExport','nonIncreasingExport'):
        result=cli_overlap(None,current)
        result['comparison']=order
        return result
    # A skipped ordinal still permits a set comparison, never a continuation.
    contiguous=order=='adjacentSameWriter'
    result=cli_overlap(rows,current,windows,prior_tail=tail if contiguous else None,
                       boundary=boundary if contiguous else None)
    if not contiguous and result.get('comparison')=='adjacentSameWriter':
        result['comparison']='sameWriterOrdinalGap'
    return result


def cli_overlap(previous,current,windows=None,*,prior_tail=None,boundary=None):
    state,rows=current
    summary=dict(status=state,observed=Counter(kind for _,kind in rows.values()))
    if state=='observed' and previous is not None:
        shared=previous.keys() & rows.keys()
        if any(previous[k]!=rows[k] for k in shared):
            summary['comparison']='conflictingAttempt'
        else:
            summary.update(comparison='adjacentSameWriter',overlap=len(shared),
                           onlyInCurrent=Counter(v[1] for k,v in rows.items() if k not in previous),
                           onlyInPrevious=len(previous)-len(shared))
            if windows is not None:
                # Compare individual receipt identities, not differences of
                # cumulative window counts. No assumption of a prefix overlap.
                coverage=Counter()
                fresh=Counter()
                for window in windows:
                    mask=''.join('S' if k in shared else 'N' for k in window)
                    coverage[mask]+=1
                    fresh.update(rows[k][1] for k in window if k not in shared)
                summary['orderedEightOverlap']=dict(
                    sharedOrNewByPosition=coverage,newReceipts=fresh,
                    newOutsideCompleteWindows=summary['onlyInCurrent']-fresh)
                if boundary is not None:
                    tail=boundary.get('tail')
                    tail_keys=tail[1] if tail else ()
                    tail_new=Counter(rows[t][1] for t in tail_keys if t not in shared)
                    # Only an identical ordered prefix with matching Host and
                    # power generation qualifies. Do not publish raw keys.
                    prefix=0
                    if prior_tail:
                        scope,keys=prior_tail
                        for window in windows:
                            if (keys and window[:len(keys)]==keys and
                                    boundary.get('scope',{}).get(window[0])==scope):
                                prefix=len(keys)
                                break
                    outside=summary['onlyInCurrent']-fresh
                    assert all(outside[k]>=n for k,n in tail_new.items())
                    summary['exportBoundary']=dict(previousTailNowCompleteSteps=prefix,
                        currentTailSteps=len(tail_keys),newInTail=tail_new,
                        newOutsideWindowsAndTail=outside-tail_new)
    return summary


def return_parent_links(items, op):
    # Same PID without the exact process creation stamp is not the same
    # exporter. This is an identity comparison, never a liveness probe.
    writer=(op.get('writerPid'),op.get('writerProcessCreation100ns'))
    links=Counter()
    for item in items:
        parent=item.get('parent') if isinstance(item,dict) else None
        if (not isinstance(parent,dict) or set(parent)!={'pid','creationTime'}
                or not valid_process_identity(parent['pid'],parent['creationTime'])):
            links['invalidParent']+=1
        elif not valid_process_identity(*writer):
            links['unknownExporter']+=1
        elif parent['pid']!=writer[0]:
            links['differentPid']+=1
        elif parent['creationTime']!=writer[1]:
            links['samePidDifferentBirth']+=1
        else:
            links['sameExporter']+=1
    return links


def return_instance(value):
    import re
    if not isinstance(value,str) or len(value)>512:
        return False
    parts=value.split(chr(92))
    return len(parts)==3 and all(p not in ('.','..') and re.fullmatch(r'[A-Za-z0-9&_{}.#-]+',p) for p in parts)
def return_token(value):
    import re
    return isinstance(value,str) and value not in ('.','..') and re.fullmatch(r'[A-Za-z0-9_{}.:-]{1,128}',value)

def return_writer_attempt(active,native):
    # Check recorded intent, not actual child execution or present ownership.
    if active is None:
        return 'notListed'
    keys={'attemptId','parent','child','jobName'}
    keys.update(('physicalRoot','deviceInstanceId','locationPaths') if native else ('stage',))
    invalid='invalidAttempt'
    if not isinstance(active,dict) or set(active)!=keys:
        return invalid
    token=active['attemptId']
    prefix='Local'+chr(92)+('YMCC.Native.Refresh.' if native else 'YMCC.HidHide.Cli.')
    if not return_token(token) or len(token)>100 or active['jobName']!=prefix+token:
        return invalid
    child=active['child']
    for peer in [active['parent']]+([] if child is None else [child]):
        if (not isinstance(peer,dict) or set(peer)!={'pid','creationTime'}
                or not valid_process_identity(peer['pid'],peer['creationTime'])):
            return invalid
    if not native:
        expected='reserved' if child is None else 'may-run'
        return expected if active['stage']==expected else invalid
    locations=active['locationPaths']
    if (not return_instance(active['physicalRoot']) or not return_instance(active['deviceInstanceId'])
            or not isinstance(locations,list) or not 1<=len(locations)<=16):
        return invalid
    for location in locations:
        if not evidence_text_valid(location,1024,reject_c1=True) or len(location.encode())>1024:
            return invalid
    return 'childRecorded' if child is not None else 'noChildRecorded'


def return_ledger_pin(pin):
    # ReturnLedger accepts PS identity only, not an installation witness.
    if not isinstance(pin,dict) or set(pin)!={'sdkRootInstanceId','hidInstanceIds','bindingGeneration'}:
        return False
    generation=pin['bindingGeneration']
    ids=pin['hidInstanceIds']
    if (type(generation) is not int or not 0<generation<2**64
            or not return_instance(pin['sdkRootInstanceId'])
            or not isinstance(ids,list) or not 1<=len(ids)<=128):
        return False
    seen=set()
    for instance in ids:
        if not return_instance(instance):
            return False
        folded=instance.upper()
        if not folded.startswith('HID'+chr(92)) or folded in seen:
            return False
        seen.add(folded)
    return True


def return_path_summary(items,binding):
    # Mirror the origin/path subset of virtual_target_return_record.h.
    # A dispatch marker is not proof that an operation actually ran.
    invalid={'status':'invalidOriginOrPath'}
    paths=set()
    transactions=set()
    stages=Counter()
    targets=pins=0
    roles=Counter()
    for item in items:
        origin=item.get('origin')
        rows=item.get('paths')
        target=item.get('targetMayExist',False)
        pin=item.get('acceptedPsPin')
        # ReturnLedger is not an Elite/PS witness sidecar. Never let a
        # mixed-role record establish a predecessor for path comparisons.
        if (set(item)-{'origin','paths','targetMayExist','acceptedPsPin'}
                or (pin is not None and not return_ledger_pin(pin))):
            return invalid
        if not isinstance(origin,dict) or set(origin)-{
                'transactionId','parent','host','hostInstanceId','runId','epoch',
                'targetId','persona','physicalRoot','cliWriterProtocol'}:
            return invalid
        if (not isinstance(rows,list) or len(rows)>32
                or type(target) is not bool or (not target and not rows and pin is None)):
            return invalid
        for role in ('parent','host'):
            peer=origin.get(role)
            if (not isinstance(peer,dict) or set(peer)!={'pid','creationTime'}
                    or not valid_process_identity(peer['pid'],peer['creationTime'])):
                return invalid
        protocol=origin.get('cliWriterProtocol',0)
        root=origin.get('physicalRoot')
        epoch=origin.get('epoch')
        if (type(protocol) is not int or protocol not in (0,1)
                or type(epoch) is not int or not 0<epoch<2**64
                or origin.get('persona') not in ('steamdeck','dualsense-edge','elite')
                or (pin is not None and origin['persona']!='dualsense-edge')
                or not (return_instance(root) or (not rows and root==''))
                or not all(return_token(origin.get(k)) for k in ('transactionId','hostInstanceId','runId','targetId'))
                or origin['transactionId'] in transactions):
            return invalid
        transactions.add(origin['transactionId'])
        # A target marker in another transaction does not own these paths.
        roles[('pathsAndTarget' if target else 'pathsWithoutTarget') if rows else
              ('targetWithoutPaths' if target else 'pinOnly')]+=1
        targets+=int(target)
        pins+=int(pin is not None)
        for row in rows:
            if not isinstance(row,dict) or set(row)!={'instanceId','stage'} or not return_instance(row['instanceId']):
                return invalid
            key=row['instanceId'].upper()
            stage=row['stage']
            if (key in paths or len(paths)>=128
                    or stage not in ('pre-dispatch-reservation','may-have-issued','hide-may-have-issued')
                    or (stage=='hide-may-have-issued' and (protocol!=1 or not binding.startswith('windows-machine-guid:')))):
                return invalid
            paths.add(key)
            stages[stage]+=1
    return dict(status='summarized',targetMayExist=targets,pinObjects=pins,pathStages=stages,obligationRoles=roles)


def compare_return_exports(previous,writer,position,record):
    # Keep one qualified predecessor. Never use process-local ticks or
    # export ordinals to order observations from different process births.
    if record is None:
        return 'unqualified','noComparablePair',None
    current=(writer,position,record)
    if previous is None:
        return 'firstQualified','noComparablePair',current
    owner,prior_position,prior_record=previous
    if owner!=writer:
        return 'differentWriterInputOrderOnly',adjacent_return_revision(prior_record,record),current
    order=export_pair_order(prior_position,position)
    if order=='repeatedExport':
        if record!=prior_record:
            return 'conflictingRepeatedExport','noComparablePair',None
        return order,'noComparablePair',previous
    if order=='nonIncreasingExport':
        return order,'noComparablePair',None
    return order,adjacent_return_revision(prior_record,record),current


def adjacent_return_revision(previous,current):
    # Replay input order only. A later empty list does not prove a device
    # operation succeeded, nor that the same store survived a reinstall.
    if current is None or previous is None:
        return 'noComparablePair'
    binding,revision,count,digest=current[:4]
    if previous[0]!=binding:
        return 'differentBinding'
    if revision<previous[1]:
        return 'lowerRevision'
    if revision==previous[1]:
        return 'sameRecord' if digest==previous[3] else 'sameRevisionDifferentBytes'
    if previous[2] and not count:
        return 'higherRevisionNowEmpty'
    if not previous[2] and count:
        return 'higherRevisionNowListed'
    return 'higherRevisionStillListed' if count else 'higherRevisionStillEmpty'


def return_obligation_keys(items):
    # Only after return_path_summary validates unique ASCII paths and tokens.
    # Retain one bounded predecessor in memory; no identifiers in reports.
    tokens={}
    paths={}
    witnesses={}
    for item in items:
        # Native sameOrigin compares the complete validated identity, including
        # both process births and exact root spelling. Only protocol defaults.
        origin={'cliWriterProtocol':0,**item['origin']}
        token=hashlib.sha256(origin['transactionId'].encode('ascii')).digest()
        canonical=json.dumps(origin,sort_keys=True,separators=(',',':'),ensure_ascii=True)
        tokens[token]=hashlib.sha256(canonical.encode('ascii')).digest()
        # Native samePin compares exact spelling and HID list order.
        pin=item.get('acceptedPsPin')
        pin_key=None if pin is None else hashlib.sha256(
            json.dumps(pin,sort_keys=True,separators=(',',':')).encode('ascii')).digest()
        witnesses[token]=(item.get('targetMayExist',False),pin_key)
        for row in item['paths']:
            path=hashlib.sha256(row['instanceId'].upper().encode('ascii')).digest()
            paths[path]=(token,row['stage'],item['origin']['persona'],
                         row['instanceId'].upper()==item['origin']['physicalRoot'].upper())
    return tokens,paths,witnesses


def return_path_overlap(before,after):
    common=before.keys() & after.keys()
    return dict(shared=len(common),previousOnly=len(before)-len(common),
                currentOnly=len(after)-len(common),
                differentTransaction=sum(before[k][0]!=after[k][0] for k in common),
                differentStage=sum(before[k][1]!=after[k][1] for k in common),
                differentPersona=sum(before[k][2]!=after[k][2] for k in common),
                rootInBoth=sum(before[k][3] and after[k][3] for k in common),
                changedRootRole=sum(before[k][3]!=after[k][3] for k in common))


def return_carry_constraints(prior,current):
    # Hypothetical only: prior as inherited, current as destination. These
    # independent checks do not establish a carry attempt or full validity.
    old,paths=prior[4:6]
    new,dest=current[4:6]
    rewrites={t for t in old.keys() & new.keys() if old[t]!=new[t]}
    conflicts=upgrades=0
    rank={'pre-dispatch-reservation':0,'hide-may-have-issued':1,'may-have-issued':2}
    sizes=Counter(row[0] for row in dest.values())
    for key,(token,stage,*_) in paths.items():
        if token in rewrites:
            continue  # Native rejects the origin before comparing its paths.
        if key not in dest:
            sizes[token]+=1
        elif dest[key][0]!=token:
            conflicts+=1
        elif rank[stage]>rank[dest[key][1]]:
            upgrades+=1
    result=dict(originRewrites=len(rewrites),crossOriginPaths=conflicts,
                sameOriginStageUpgrades=upgrades)
    pin_conflicts=pin_additions=target_additions=0
    for token in (old.keys() & new.keys())-rewrites:
        inherited_target,inherited_pin=prior[6][token]
        target,pin=current[6][token]
        target_additions+=int(inherited_target and not target)
        if inherited_pin is not None:
            pin_additions+=int(pin is None)
            pin_conflicts+=int(pin is not None and pin!=inherited_pin)
    result.update(pinRewrites=pin_conflicts,sameOriginPinAdditions=pin_additions,
                  sameOriginTargetAdditions=target_additions)
    if not rewrites and not conflicts and not pin_conflicts:
        changed=bool(old.keys()-new.keys() or paths.keys()-dest.keys() or
                     upgrades or pin_additions or target_additions)
        result.update(revisionBumpRequired=changed,
                      revisionOverflow=changed and current[1]==2**64-1,
                      originLimitExceeded=len(old.keys()|new.keys())>16,
                      pathLimitExceeded=sum(sizes.values())>128,
                      originPathLimitExceeded=any(n>32 for n in sizes.values()))
    return result


def return_transaction_overlap(previous,current,change):
    # Input order only. A matching token is not proof of device ownership,
    # and a disappearing token is not proof of successful restoration.
    if change!='higherRevisionStillListed' or not previous or not current:
        return None
    prior=previous[2]
    if prior[0]!=current[0] or prior[1]>=current[1]:
        return None
    before,after=prior[4],current[4]
    shared=before.keys() & after.keys()
    exact=sum(before[k]==after[k] for k in shared)
    return dict(shared=len(shared),previousOnly=len(before)-len(shared),
                currentOnly=len(after)-len(shared),sameOrigin=exact,
                sameTokenDifferentOrigin=len(shared)-exact)


def return_envelopes(z, records, op, *, observation=None):
    # Historical shape only. Never emit machine identifiers, writer payloads
    # or paths. No nested obligation/attempt is trusted as a live device fact.
    shapes={}
    path_summary=None
    attempts={}
    parents={}
    bindings=[]
    for name,label in records.items():
        if label!='archived':
            continue
        info=z.getinfo(name)
        if info.file_size>65536 or info.compress_size>131072:
            shapes[name]='overReadBudget'
            continue
        try:
            raw=z.read(checked_member(z,name))
            doc=field_json(raw.decode('utf-8-sig'))
            if not isinstance(doc,dict):
                raise ValueError()
            schema,revision,binding=doc['schemaVersion'],doc['revision'],doc['machineBinding']
            if (type(schema) is not int or type(revision) is not int or not 0<revision<2**64
                    or not evidence_text_valid(binding,4096) or len(binding.encode())>4096):
                raise ValueError()
            native=name=='native-refresh-writer.json'
            if schema not in ((1,2) if native else (1,)):
                shapes[name]='unknownSchema'
                continue
            if name=='target-return.json':
                items=doc['obligations']
                if not isinstance(items,list) or len(items)>16 or not all(isinstance(i,dict) for i in items):
                    raise ValueError()
                status='obligationsListed' if items else 'emptyObligations'
                if set(doc)!={'schemaVersion','revision','machineBinding','obligations'} or raw.startswith(b'\xef\xbb\xbf'):
                    path_summary={'status':'invalidLedgerEnvelope'}
                else:
                    path_summary=return_path_summary(items,binding)
                if observation is not None and path_summary['status']=='summarized':
                    observation['target']=(binding,revision,len(items),hashlib.sha256(raw).digest(),
                                           *return_obligation_keys(items))
            else:
                active=doc['active']
                if active is not None and not isinstance(active,dict):
                    raise ValueError()
                status='activeObject' if active is not None else 'activeNull'
                if native:
                    if (doc['writerFence']!='inherited-exclusive-owner-file-v1'
                            or ('nativeVisibility' in doc)!=(schema==2)):
                        raise ValueError()
                    visibility=doc.get('nativeVisibility')
                    if visibility is not None:
                        if not isinstance(visibility,dict):
                            raise ValueError()
                        status+='+visibilityObject'
            if name=='target-return.json':
                parents[name]=return_parent_links((item.get('origin') for item in items),op)
            elif active is not None:
                parents[name]=return_parent_links([active],op)
            if name!='target-return.json':
                attempts[name]=return_writer_attempt(active,native)
            bindings.append(binding)
            shapes[name]=status
        except (KeyError,ValueError,RecursionError,BadZipFile,CompressionError,EOFError):
            shapes[name]='unreadableOrInvalid'
    return dict(shapes=shapes,writerAttempts=attempts,pathSummary=path_summary,parentLinks=parents,bindingComparison='different' if len(set(bindings))>1 else
                'same' if len(bindings)>=2 else 'insufficient',
                nativeDecodeProven=False)


def return_copy_sizes(z, receipts, op, records):
    # Only compare lengths. Opaque-file inspection does not authenticate
    # contents, prove a stable source, or establish durable writes.
    names=[k for k,v in records.items() if v in ('archived','emptyMember')]
    if not names:
        return {'status':'noComparableMember'}
    state,snapshot=receipts('log-export-snapshot.json')
    if state!='read':
        return {'status':state}
    context=snapshot.get('archiveAttemptContext')
    if not isinstance(context,dict) or not same_typed_evidence(context.get('exportOperation'),op):
        return {'status':'unbound'}
    files=snapshot.get('files')
    if not isinstance(files,list):
        return {'status':'invalid'}
    results={}
    for name in names:
        rows=[row for row in files if isinstance(row,dict) and isinstance(row.get('entry'),str)
              and row['entry'].casefold()==name]
        if not rows:
            results[name]='missingReceipt'
            continue
        if len(rows)!=1 or rows[0]['entry']!=name:
            results[name]='ambiguousReceipt'
            continue
        row=rows[0]
        info=row.get('copyObservation')
        length=z.getinfo(name).file_size
        if (row.get('status')!='inspected' or row.get('format')!='opaque-file'
                or row.get('originalBytesRetained') is not True
                or row.get('evidenceScope')!='actual-staged-bytes-not-live-source'
                or type(row.get('bytes')) is not int or row['bytes']<0):
            results[name]='incompleteStage'
        elif row['bytes']!=length:
            results[name]='stageSizeMismatch'
        elif (not isinstance(info,dict) or info.get('copyComplete') is not True
              or info.get('sourceSizeKnown') is not True or info.get('stage')!='copied'
              or info.get('destinationCreated') is not True):
            results[name]='stageMatchesCopyUnconfirmed'
        else:
            sizes=[info.get(k) for k in ('sourceBytesAtOpen','successfulReadBytes','successfulWriteBytes')]
            results[name]=('invalidCopySizes' if any(type(n) is not int or n<0 for n in sizes)
                           else 'sizesMatch' if all(n==length for n in sizes) else 'copySizeMismatch')
    return dict(status='bound',members=results)


def return_archive_summary(z, receipts, op, *, observation=None):
    # Compare metadata only: a selected record may disappear before staging.
    # Neither agreement nor an absent record proves current controller state.
    from ai_log_reader import unique_export_member
    names=('target-return.json','hidhide-cli-writer.json','native-refresh-writer.json')
    state,doc=receipts('log-export-availability.json')
    if state!='read':
        return {'status':state}
    if not same_typed_evidence(doc.get('exportOperation'),op):
        return {'status':'unbound'}
    rows=doc.get('files')
    if not isinstance(rows,list):
        return {'status':'noFileList'}
    entries=z.infolist()
    result={}
    for name in names:
        selected=[r for r in rows if isinstance(r,dict) and isinstance(r.get('name'),str)
                  and r['name'].casefold()==name]
        members=[i for i in entries if i.filename.casefold()==name]
        if members and (not unique_export_member(entries,name) or members[0].flag_bits&1):
            label='ambiguousOrEncrypted'
        elif not selected:
            label='unlistedMember' if members else 'notListed'
        elif (len(selected)!=1 or selected[0]['name']!=name or type(selected[0].get('present')) is not bool
              or (selected[0]['present'] and 'missingReason' in selected[0])):
            label='invalidAvailability'
        elif selected[0]['present']:
            label=('archived' if members[0].file_size else 'emptyMember') if members else 'selectedNotArchived'
        elif members:
            label='archivedButNotSelected'
        elif selected[0].get('missingReason')=='not-created-or-not-retained':
            label='notRetained'
        elif selected[0].get('missingReason')=='file-status-error':
            label='statusError'
        else:
            label='unknownAbsence'
        result[name]=label
    return dict(status='compared',records=result,currentInputProof=False,
                copySizes=return_copy_sizes(z,receipts,op,result),
                historicalEnvelopes=return_envelopes(z,result,op,observation=observation))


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


def pm_binding_key(pm):
    # A game can rebind without a PID change, or keep a binding across a
    # monitor restart. A binding timestamp is not a power or relay generation.
    fields=('gamePid','birth','bindingQpc','sampleQpc','qpcHz')
    if any(k not in pm for k in fields):
        return 'missing'
    pid=pm['gamePid']
    if type(pid) is not int or not 0<pid<2**32:
        return 'invalid'
    try:
        birth,bound,now,hz=(export_number(pm[k]) for k in fields[1:])
    except ValueError:
        return 'invalid'
    if not birth or not hz or not 0<bound<=now:
        return 'invalid'
    return pid,birth,bound,hz,now


def pm_trace_counter(pm):
    value=pm.get('lost')
    return value if type(value) is int and 0<=value<2**64 else None


def pm_low_pair(raw):
    # Only compare metadata in the same HUD packet. The bounded relay
    # may omit the native sample count, so -1 alone never proves warm-up.
    if not isinstance(raw,dict):
        return None
    source=raw.get('fpsSource')
    if source not in ('pm-displayed','pm-lossless-displayed','pm-lossless-presented','pm-kernel-submit'):
        return None
    value=raw.get('fps1')
    meta=('fps1Source','fps1ObservedAt','fps1ValidUntil','fps1PollPeriodMs')
    # Older relays omit all three fields. Never infer the 30s clock
    # from the shorter HUD rate window.
    stats=('lowSamples','lowTail','lowClock')
    if any(k in raw for k in stats):
        if not all(k in raw for k in stats):
            return 'partialLowWindow'
        n,tail,clock=(raw[k] for k in stats)
        if any(type(x) is not int or not 0<=x<2**64 for x in (n,tail)):
            return 'invalidLowWindow'
        if tail!=((n+99)//100 if n>=100 else 0):
            return 'lowTailMismatch'
        clocks=(('ls-dxgi',) if source=='pm-lossless-presented' else
                () if source=='pm-kernel-submit' else
                ('display',) if n<100 or source=='pm-lossless-displayed' else ('display','submit'))
        # Native packet() must admit the strip before hudLow can use
        # submit. Older intervals can veto it, never the reverse.
        if clock=='submit' and 'frameTimeSource' in raw and raw['frameTimeSource']!='pm-present-start':
            return 'lowClockMismatch'
        if clock not in clocks:
            return 'lowClockMismatch'
        if value is not None and (value==-1)!=(n<100):
            return 'lowAvailabilityMismatch'
    if value is None or value==-1:
        if any(k in raw for k in meta):
            return 'metadataWithoutLow'
        return 'notReported' if value is None else 'unavailableSentinel'
    if type(value) not in (int,float) or not 0<value<=1000000:
        return 'invalidLow'
    if source=='pm-kernel-submit':
        return 'unexpectedKernelLow'
    expected='pm-display-low' if source=='pm-displayed' else 'pm-lossless-low'
    if raw.get('fps1Source')!=expected:
        return 'sourceMismatch'
    for suffix in ('ObservedAt','ValidUntil','PollPeriodMs'):
        a,b='fps'+suffix,'fps1'+suffix
        if suffix=='PollPeriodMs' and a not in raw and b not in raw:
            continue
        if any(type(raw.get(k)) is not int or not 0<raw[k]<2**64 for k in (a,b)) or raw[a]!=raw[b]:
            return 'clockMismatch'
    return 'paired'


def pm_packet_status(packet,at,binding):
    if packet==('missing-fps-field',):
        return 'missing-fps-field'
    # Distinct from HWiNFO lane voting. A PM state is not a published
    # frame: require an in-window packet for the exact target process.
    if packet and len(packet)==3 and packet[0]=='payload-omitted':
        return 'payload-omitted'
    if packet is None:
        return 'absent'
    if not packet:
        return 'incomplete'
    source,observed,value,until,pid,birth=packet
    if source not in ('pm-displayed','pm-lossless-displayed','pm-lossless-presented','pm-kernel-submit'):
        return 'otherSource'
    if (not valid_process_identity(pid,birth)
            or any(type(t) is not int or not 0<t<2**64 for t in (at,observed,until))
            or until<=observed or type(value) not in (int,float) or not 1<=value<=1000000):
        return 'invalid'
    if not isinstance(binding,tuple):
        return 'unqualifiedTarget'
    if (pid,int(birth))!=binding[:2]:
        return 'differentTarget'
    if at<observed:
        return 'future'
    if at>=until:
        return 'expired'
    return source


def pm_loss_intervals(old_qpc,new_qpc,hz,old_ms,new_ms):
    # QPC is sampled inside collect; observedAtMs is an iteration epoch.
    # Compare intervals only. Their difference is NOT a latency estimate.
    if old_ms is None or new_ms is None:
        return dict(status='missingEpoch')
    if new_ms<=old_ms or new_qpc<=old_qpc:
        return dict(status='nonIncreasingClock')
    ticks=new_qpc-old_qpc
    return dict(status='paired',epochDeltaMs=new_ms-old_ms,qpcDeltaUs=ticks*1000000//hz,
                epochAtLeast5s=new_ms-old_ms>=5000,qpcAtLeast5s=ticks>=5*hz)


def pm_endpoint_triggers(old_now,now,hz,old_lost,lost):
    # monitor_presentmon.cpp collect(): evaluate all three terms, even
    # when one is unknown. Relay adjacency does not establish native adjacency.
    changed=None if old_lost is None or lost is None else old_lost!=lost
    regressed=now<old_now
    gap=bool(old_now) and now-old_now>=5*hz
    return dict(counterChanged=changed,qpcRegressed=regressed,gapAtLeast5s=gap,
                anyTrigger=regressed or gap or changed)


def pm_excludes_monotone_gap(old_now,now,hz,old_lost,lost):
    # Conditional only: one collector, stable frequency, nondecreasing QPC
    # and cumulative totals without wrap/reset. Equal endpoints force every
    # intermediate total equal; no subinterval exceeds the full QPC span.
    # False is not evidence that any hidden sample actually occurred.
    return (old_lost is not None and old_lost==lost and
            0<old_now<=now and now-old_now<5*hz)


def pm_loss_observation(samples,key,state,summary,writer,prior,intervals_out):
    # Adjacent monitor sequences are not necessarily consecutive native calls.
    # Compare exported endpoints only; never infer an ETW loss or an outage.
    summary['samples']+=1
    binding,lost=state[17:19]
    if not isinstance(binding,tuple):
        summary['unqualifiedBinding']+=1
        return
    pid,birth,bound,hz,now=binding
    summary['boundAtSample' if bound==now else 'earlierBinding']+=1
    previous=(*key[:-1],key[-1]-1)
    prev=samples.get(previous)
    if prev is None:
        prev=prior.get(writer+previous)
        if prev is not None:
            summary['priorExportPredecessor']+=1
    if not prev or prev[1] is not True or not isinstance(prev[17],tuple):
        summary['noAdjacentActiveBinding']+=1
        return
    old_pid,old_birth,old_bound,old_hz,old_now=prev[17]
    if (pid,birth,hz)!=(old_pid,old_birth,old_hz):
        summary['differentTargetOrClock']+=1
        return
    if len(intervals_out)<8:
        # Same process does not mean the same binding. A changed stamp
        # alone cannot tell us why the native history was reset.
        relation=('nonIncreasingSample' if now<=old_now else
                  'sameStamp' if bound==old_bound else
                  'regressedStamp' if bound<old_bound else
                  'atOrBeforePreviousSample' if bound<=old_now else
                  'atCurrentSample' if bound==now else 'betweenSamples')
        intervals_out.append(dict(seq=key[-1],bindingTransition=relation,
            previousNoTarget=prev[11]=='no-target-events',
            previousEventLoss=prev[11]=='event-loss',
            detailFields=dict(kernel=state[23][0],present=state[23][1],
                              sameShapeAsPrevious=prev[23]==state[23]),
            endpointTriggers=pm_endpoint_triggers(old_now,now,hz,prev[18],lost),
            excludesSkippedSamplesAsSoleCauseIfSingleCollectorAndMonotone=pm_excludes_monotone_gap(
                old_now,now,hz,prev[18],lost),
            **pm_loss_intervals(old_now,now,hz,prev[5],state[5])))
    old_lost=prev[18]
    if lost is None or old_lost is None:
        summary['unknownCounter']+=1
    elif lost!=old_lost:
        summary['changedCounter']+=1
    elif now<old_now:
        summary['clockRegressed']+=1
    elif now==old_now:
        summary['repeatedSampleClock']+=1
    elif now-old_now>=5*hz:
        summary['atLeastFiveSeconds']+=1
    else:
        summary['unchangedCounterUnderFiveSeconds']+=1


def pm_after_reset(samples,prior,writer,key,state,summary):
    # Attribute each fresh snapshot at most once. Look back at most eight
    # exact relay sequences; do not bridge missing rows, rebinds or clock stalls.
    binding=state[17]
    if not isinstance(binding,tuple):
        return
    now=binding[-1]
    known_loss=state[18]
    for distance in range(1,9):
        previous=(*key[:-1],key[-1]-distance)
        row=samples.get(previous)
        if row is None:
            row=prior.get(writer+previous)
        if row is None or row[1] is not True or not isinstance(row[17],tuple):
            return
        stamp=row[17]
        if stamp[:-1]!=binding[:-1] or stamp[-1]>=now:
            return
        # A known counter change means another discontinuity may intervene.
        # Never attribute across it, even if an intermediate row lacks lost.
        if row[18] is not None:
            if known_loss is not None and row[18]!=known_loss:
                return
            known_loss=row[18]
        if row[11]=='event-loss':
            if stamp[2]!=stamp[-1]:
                return
            counts=summary.setdefault(str(distance),Counter())
            # Relay distance is not elapsed time. Use the endpoint (not the
            # last intermediate row) and the verified common QPC frequency.
            elapsed=(binding[-1]-stamp[-1])*1000//binding[3]
            counts['minSinceResetMs']=min(elapsed,counts.get('minSinceResetMs',elapsed))
            counts['maxSinceResetMs']=max(elapsed,counts.get('maxSinceResetMs',elapsed))
            counts['samples']+=1
            counts['absentPublication']+=int(fps_publication(state[6],state[5])=='absent')
            if state[11]=='no-target-events':
                counts['noTarget']+=1
                counts[pm_target_bucket(state[12])]+=1
                values=state[12]
                # Max submit time need not belong to an unflagged event.
                # Keep the logged flags separate from stricter eligibility.
                flags=pm_unflagged_bounds(values)
                if flags is not None:
                    counts['flagSamples']+=1
                    counts['minUnflagged']+=flags[0]
                    counts['maxUnflagged']+=flags[1]
                zero=state[13][0]
                counts['missingZeroChain']+=int(zero is None)
                bounds=pm_recent_candidates(values,zero,state[16])
                if isinstance(bounds,tuple):
                    counts['boundedSamples']+=1
                    counts['minRecentCandidates']+=bounds[0]
                    counts['maxRecentCandidates']+=bounds[1]
                else:
                    counts['candidatesInvalid' if bounds=='invalid' else 'candidatesUnknown']+=1
                if values!='invalid' and None not in values[:2]:
                    counts['gameEvents']+=values[0]
                    counts['failedOrLost']+=values[1]
            elif state[11] in ('game-display','game-display-late'):
                counts['gameDisplay']+=1
            else:
                counts['otherState']+=1
            return
        now=stamp[-1]


def pm_sample_qpc_summary(samples):
    # One native snapshot can be copied into multiple relay sequences, including
    # across monitor generations. Count only agreeing observations of each QPC
    # in this export's fresh rows; these are not unique displayed frames.
    totals=dict(distinctSamples=len(samples),repeatedRows=0,conflictingSamples=0,
                incompleteSamples=0,countedSamples=0,gameEvents=0,failedOrLost=0)
    for count,values in samples.values():
        totals['repeatedRows']+=count-1
        if values is None:
            totals['conflictingSamples']+=1
        elif values=='invalid' or None in values[:2]:
            totals['incompleteSamples']+=1
        else:
            totals['countedSamples']+=1
            totals['gameEvents']+=values[0]
            totals['failedOrLost']+=values[1]
    return totals


def pm_binding_age_summary(samples):
    # Track::choose uses one second, consume uses two seconds for ordinary
    # work and three for display backfill. This measures time since binding,
    # not the age of any particular submit or the duration of an outage.
    windows={}
    for (_,_,bound,hz,now),(_,values) in samples.items():
        band=('under1s','1to2s','2to3s','atLeast3s')[min(3,(now-bound)//hz)]
        counts=windows.setdefault(band,Counter())
        counts['samples']+=1
        if values is None:
            counts['conflictingSamples']+=1
        elif values=='invalid' or None in values[:2]:
            counts['incompleteSamples']+=1
        else:
            counts[pm_target_bucket(values)]+=1
            counts['gameEvents']+=values[0]
            counts['failedOrLost']+=values[1]
            counts['outsideFailureUnion']+=values[0]-values[1]
    return windows


def pm_binding_summary(groups,unqualified):
    # Keep the report bounded and do not expose game identities. The examples
    # are the largest observed groups, not a sequence of contiguous failures.
    import heapq
    largest=heapq.nsmallest(8,groups,key=lambda key:(-sum(groups[key].values()),key))
    return dict(groups=len(groups),unqualified=dict(unqualified),
                qualifiedSamples=sum(sum(v.values()) for v in groups.values()),
                omittedGroups=len(groups)-len(largest),
                largest=[dict(generation=k[2],samples=sum(groups[k].values()),
                              eventSamples=dict(groups[k])) for k in largest])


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


def pm_address_bounds(counts, zero):
    # Track::choose can select a chain before its first confirmed display.
    # Count nonzero-address observations outside the three logged flags only:
    # tooOld uses 2 s, not choose's 1 s, and binding time is not per event.
    if counts == 'invalid':
        return 'invalid'
    total = counts[0]
    if zero is not None and (type(zero) is not int or not 0 <= zero < 2**64 or
                             (total is not None and zero > total)):
        return 'invalid'
    if total is None:
        return 'unknown'
    flags = (*counts[1:], zero)
    # Missing flags can cover every remaining event or none of them.
    if None in flags:
        return 0, total - max((v for v in flags if v is not None), default=0)
    return pm_unflagged_bounds((*counts, zero))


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


def pm_trace_status(pm):
    # The trace counter is cumulative. Classify the observation, never sum it
    # or attribute a trace loss to an individual game present.
    flush, lost = pm.get('flushCode'), pm.get('lost')
    for value, bits in ((flush, 32), (lost, 64)):
        if value is not None and (type(value) is not int or not 0 <= value < 2**bits):
            return 'invalid'
    if flush is None or lost is None:
        return 'unknown'
    code = {0: 'flushZero', 997: 'flush997'}.get(flush, 'flushOther')
    return code + ('TraceLossNonzero' if lost else 'TraceLossZero')


def pm_failure_split(pm, counts):
    # monitor_presentmon.cpp counts IsLost OR PresentFailed once per game event.
    # "lost" is a separate cumulative trace statistic, never a substitute for IsLost.
    if counts == 'invalid':
        return 'invalid'
    total, union = counts[:2]
    lost, failed = pm.get('isLost'), pm.get('presentFailed')
    for v in (lost, failed):
        if v is not None and (type(v) is not int or not 0 <= v < 2**64 or
                              any(n is not None and v > n for n in (total, union))):
            return 'invalid'
    if None not in (union, lost, failed) and lost + failed < union:
        return 'invalid'
    if None in (total, union, lost, failed):
        return 'unknown'
    both = lost + failed - union
    return lost - both, failed - both, both, total - union


def pm_empty_predecessor(samples, prior, writer, key, state):
    # Qualify relay adjacency, not ETW continuity. Never bridge an absent
    # sequence, inactive reader, changed binding or non-monotonic QPC.
    previous=(*key[:-1],key[-1]-1)
    row=samples.get(previous)
    if row is None:
        row=prior.get(writer+previous)
    if row is None or row[1] is not True:
        return 'noActivePredecessor'
    before,now=row[17],state[17]
    if not isinstance(before,tuple) or not isinstance(now,tuple):
        return 'unqualifiedClock'
    if before[:-1]!=now[:-1]:
        return 'differentBinding'
    if before[-1]>=now[-1]:
        return 'repeatedClock' if before[-1]==now[-1] else 'backwardsClock'
    if row[18] is not None and state[18] is not None and row[18]!=state[18]:
        return 'changedLossCounter'
    if row[21]!='empty':
        return 'otherBatch' if row[21] is not None else 'otherState'
    return 'adjacentEmpty'


PM_KERNEL_FIELDS=('kernelEvents','kernelMatched','kernelForeign','kernelNoWindow',
                  'kernelOverflow','kernelConflict','kernelSubmitFps')
PM_PRESENT_FIELDS=('isLost','presentFailed','zeroChain','runtimeOther','hasDisplayPoints','seenDxgkPresent')


def pm_detail_shape(pm):
    # Presence only, not validation or binary identity. The PM version string
    # can remain identical across different YMCC diagnostic layouts.
    def group(names):
        count=sum(k in pm for k in names)
        return 'complete' if count==len(names) else 'partial' if count else 'absent'
    return (group(PM_KERNEL_FIELDS),group(PM_PRESENT_FIELDS))


def pm_kernel_batch(pm):
    # Six or more intervals in at most one QPC second imply at least 6 FPS.
    # KernelSubmits::drain/sample: matched counts precede conflict and
    # duplicate filtering. A rate may use retained points from earlier batches.
    names=PM_KERNEL_FIELDS
    if not any(k in pm for k in names):
        return 'missing'
    # Missing fields cannot erase contradictions among the known ones.
    # Use lower bounds only for validation, never to report missing counters.
    if (any(type(pm[k]) is not int or not 0<=pm[k]<=2048 for k in names[:4] if k in pm)
            or any(type(pm[k]) is not bool for k in names[4:6] if k in pm)):
        return 'invalid'
    rate=pm.get('kernelSubmitFps')
    total=pm.get('kernelEvents',2048)
    matched=pm.get('kernelMatched',int(rate is not None))
    foreign,untagged=pm.get('kernelForeign',0),pm.get('kernelNoWindow',0)
    overflow,conflict=pm.get('kernelOverflow'),pm.get('kernelConflict')
    if matched+foreign+untagged>total:
        return 'invalid'
    if overflow and (total!=2048 or matched or foreign or untagged or conflict):
        return 'invalid'
    if rate is not None and (type(rate) not in (int,float) or not 6<=rate<=1000 or not matched or conflict):
        return 'invalid'
    if not all(k in pm for k in names):
        return 'partial'
    if overflow:
        return 'overflow'
    if rate is not None:
        return 'rateReported'
    if conflict:
        return 'threadConflict'
    if matched:
        return 'matchedNotReady'
    if not total:
        return 'empty'
    if foreign+untagged==0:
        return 'filteredBeforeWindow'
    return 'noWindowMatch'


def pm_submit_gates(pm, counts):
    # Only two necessary fallback conditions, not proof of HUD publication.
    # IsLost alone does not veto kernel-submit. Missing != explicit null.
    if pm_failure_split(pm, counts)=='invalid' or pm_kernel_batch(pm)=='invalid':
        return 'invalid'
    failed=pm.get('presentFailed')
    # A missing component is not a measured zero. Keep logical implications
    # separate from direct observations: |F union L| - |L| counts F-only.
    total,union=counts[:2]
    lost=pm.get('isLost')
    if failed is not None:
        gate='failedVeto' if failed else 'failedClear'
    elif union==0 or total==0:
        gate='failedClearInferred'
    elif union is not None and lost is not None and union>lost:
        gate='failedVetoInferred'
    else:
        gate='failedUnknown'
    rate=pm.get('kernelSubmitFps')
    if 'kernelSubmitFps' not in pm:
        return gate+'/rateMissing'
    if rate is None:
        return gate+'/rateNotReady'
    if type(rate) not in (int,float) or not 6<=rate<=1000:
        return 'invalid'
    return gate+'/rateReported'


def pm_newest_window(pm, counts):
    # PresentStartTime maximum is captured BEFORE loss/window filtering.
    # A recent maximum never proves the unflagged subset is recent.
    age = pm.get('newestSubmitAgeMs')
    if counts == 'invalid':
        return 'invalid'
    if age is None:
        return 'noEvents' if counts[0] == 0 else 'unknown'
    if (counts[0] == 0 or type(age) not in (int, float) or not 0 <= age < 2**64
            or (type(age) is float and not math.isfinite(age))):
        return 'invalid'
    try:
        now, bound, hz = (export_number(pm[k]) for k in ('sampleQpc','bindingQpc','qpcHz'))
    except KeyError:
        return 'unknown'
    except ValueError:
        return 'invalid'
    if not hz or not 0 < bound <= now:
        return 'invalid'
    # round3(ms); preserve uncertainty within half a microsecond of either edge.
    delta = (now - bound) * 1000 / hz
    if age > delta + .0005:
        return 'beforeBinding'
    if age > 1000.0005:
        return 'olderThanOneSecond'
    if age >= min(delta, 1000) - .0005:
        return 'roundedBoundary'
    return 'recentAfterBinding'



def pm_recent_candidates(counts, zero, window):
    # Same-batch necessary conditions only, not distinct frames or chosen chains.
    # A sample's maximum can belong to a failed, foreign-window or zero-chain
    # event. Only an entirely clean set of those flags binds it to a candidate.
    address = pm_address_bounds(counts, zero)
    if window == 'invalid' or address == 'invalid':
        return 'invalid'
    if address == 'unknown':
        return 'unknown'
    total, failed, mismatch, old = counts
    if window in ('beforeBinding', 'olderThanOneSecond', 'noEvents'):
        return 0, 0
    lower = 0
    if window == 'recentAfterBinding':
        if old == total:
            return 'invalid'
        if failed == mismatch == zero == 0:
            lower = 1
    return lower, address[1]



def pm_no_target_selection(pm):
    # no-target-events is downstream of both multi and g in collect().
    # Retain only the class, never the address itself.
    if 'gameChain' not in pm:
        return 'missing'
    try:
        return 'selected' if export_number(pm['gameChain']) else 'none'
    except ValueError:
        return 'invalid'


def pm_chain_exclusion(counts,zero,window,binding):
    # Conditional on current Track::consume/choose and no-target-events:
    # a clean nonzero chain younger than 1s would be selected or ambiguous.
    # A numeric recent maximum rules out future timestamps. A binding at
    # least 1s old cannot exclude a younger event. tooOld starts at 2s.
    bounds=pm_unflagged_bounds(counts)
    if not bounds or not bounds[0] or window!='recentAfterBinding':
        return None
    if not isinstance(binding,tuple) or binding[4]-binding[2]<binding[3]:
        return None
    address=pm_address_bounds(counts,zero)
    if isinstance(address,str):
        return None
    return bounds[0],address[0]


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


def rotation_failure_context(edges,evidence):
    # Only a single lifetime failure can be linked without guessing which
    # first/last event corresponds to a boundary. Do not mix wall and tick time.
    if not evidence or evidence.get('status')!='reported' or evidence.get('observed') is not True:
        return None
    if edges[0][1][0]!=0 or evidence.get('fileFailures')!=1:
        return None
    first=evidence.get('first')
    if (not isinstance(first,dict) or not same_typed_evidence(first,evidence.get('last'))
            or first.get('stage')!='active-rename' or type(first.get('tick')) is not int
            or type(first.get('errorCode')) is not int):
        return None
    code=first['errorCode']
    label={32:'sharingViolation',5:'accessDenied'}.get(code,'otherRenameError')
    return dict(kind=label,errorCode=code,attemptTick=first['tick'],retrySucceededProven=False)


def monitor_rotation_boundary(edges):
    # Physical last backup row and first two active rows only. The queue
    # counters are snapshots, not an atomic assignment of a failed write.
    if len(edges)!=3 or any(x is None for x in edges):
        return None
    (a,old),(b,first),(c,second)=edges
    if a[:-1]!=b[:-1] or b[:-1]!=c[:-1] or not a[-1]<b[-1] or c[-1]!=b[-1]+1:
        return None
    failures,drops,rotations=old
    if first!=(failures+1,drops+1,rotations) or second!=(failures+1,drops+1,rotations+1):
        return None
    return dict(lastBackupSeq=a[-1],firstActiveSeq=b[-1],rotationObservedSeq=c[-1],
                interveningSequenceNumbers=b[-1]-a[-1]-1,failedRowIdentified=False,
                handleOwnerProven=False,scope='single-export-counter-transition')


def pm_history_scope(previous,writer,position):
    # A deduplication index can span many exports. It is not a continuous
    # timeline. Only the immediately preceding intact export can supply rows.
    if previous is None:
        return 'noPreviousExport',{}
    owner,stamp,rows=previous
    if owner!=writer:
        return 'differentWriter',{}
    order=export_pair_order(stamp,position)
    return order,rows if order=='adjacentSameWriter' else {}


def fps_history(z, writer, snap, prior, intervals=(), resume=(), operation=None, *, pending=None, receipts=None,
                pm_context=None, sleep_joins=None):
    sleep_polls={}
    sleep_bounds={key[:2]:None for key in (sleep_joins or {})}
    fields = ('session', 'relayEpoch', 'generation', 'seq')
    target = tuple(snap.get(k) for k in fields)
    # Per-writer cumulative readings, not event counts. Repeated exports and
    # overlapping rotations must never cause the same backlog to be summed.
    queue_ranges = {}
    rotation_edges=[None]*3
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
            edge_index=0 if name=='monitor-detail.log.1' else number if number<=2 else None
            if edge_index is not None:
                rotation_edges[edge_index]=None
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
                if sleep_joins:
                    join_sleep_producer(row,sleep_joins,sleep_polls,sleep_bounds)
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
            try:
                omission=fps_omission(data)
            except ValueError:
                record_issue('invalid-raw-omission')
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
            target_counts = pm_target_counts(pm) if pm_state == 'no-target-events' else None
            disabled = evidence.get('state') == 'disabled-by-design' and pair == (None, None)
            state = (pair, data.get('fpsActive'), producer.get('healthy'), data.get('hwDown'),
                     producer.get('readable'), at, omission or fps_packet(packet),
                     omission or fps_packet(packet, 'fps1'), poll,
                     selected_row_availability(evidence) if pair == ('foreign-target', 'foreign-target') else None,
                     disabled, pm_state, target_counts,
                     pm_chain_evidence(pm) if pm_state == "no-target-events" else None,
                     pm_failure_split(pm, target_counts) if target_counts is not None else None,
                     pm_trace_status(pm) if target_counts is not None else None,
                     pm_newest_window(pm, target_counts) if target_counts is not None else None,
                     pm_binding_key(pm) if pm_state else None,
                     pm_trace_counter(pm) if pm_state else None,
                     pm_target_counts(pm) if pm_state=='event-loss' else None,
                     pm_submit_gates(pm,target_counts) if target_counts is not None else None,
                     pm_kernel_batch(pm) if target_counts is not None else None,
                     pm_low_pair(packet) if pm_state else None,
                     pm_detail_shape(pm) if pm_state else None,
                     pm_no_target_selection(pm) if target_counts is not None else None)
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
                if edge_index is not None and quality=='complete':
                    rotation_edges[edge_index]=(key,tuple(counters[k] for k in ('fileFailures','droppedIo','rotations')))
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
    pm_bounds, pm_chain, pm_split = Counter(), Counter(), Counter()
    pm_address = Counter()
    pm_trace = {}
    pm_publication = {}
    pm_newest = {}
    pm_candidates = {}
    pm_exclusion = Counter()
    pm_groups, pm_unqualified, pm_qpc = {}, Counter(), {}
    pm_loss=Counter()
    loss_intervals=[]
    pm_reset_batches={}
    pm_followup={}
    pm_packets={}
    pm_low_pairs={}
    pm_prior=prior
    if pm_context is not None:
        pm_prior={} if malformed else pm_context['prior']
    pm_submit,pm_kernel,pm_empty=Counter(),Counter(),Counter()
    pm_submit_by_events={}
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
                    category=state[11] if state[11] in ('game-display','game-display-late','kernel-submit',
                        'ls-presented','ls-display-late','ls-output','ls-held','no-target-events','event-loss',
                        'inactive','ambiguous-chain','display-warmup') else 'other'
                    packet_status=pm_packet_status(state[6],state[5],state[17])
                    pm_packets.setdefault(category,Counter())[packet_status]+=1
                    if packet_status.startswith('pm-'):
                        pm_low_pairs.setdefault(packet_status,Counter())[state[22]]+=1
                    pm_after_reset(samples,pm_prior,writer,key,state,pm_followup)
                    if state[11]=='event-loss':
                        pm_loss_observation(samples,key,state,pm_loss,writer,
                                            pm_prior if pm_context is not None else {},loss_intervals)
                        # Track::consume accepts only after < submit <= now.
                        # A fresh binding at now leaves no eligible timestamp,
                        # regardless of the observed failure union. Keep this
                        # separate from the no-target-events observations.
                        binding=state[17]
                        if isinstance(binding,tuple) and binding[2]==binding[4]:
                            copies,previous=pm_reset_batches.get(binding,(0,state[19]))
                            pm_reset_batches[binding]=(copies+1,previous if previous==state[19] else None)
                    if state[12] is not None:
                        pm_submit[state[20]]+=1
                        pm_kernel[state[21]]+=1
                        if state[21]=='empty':
                            pm_empty[pm_empty_predecessor(samples,pm_prior,writer,key,state)]+=1
                        bucket = pm_target_bucket(state[12])
                        pm_target[bucket] += 1
                        # Zero game events also imply no PresentFailed. Do not
                        # mistake that for affirmative evidence of a game frame.
                        pm_submit_by_events.setdefault(bucket,Counter())[state[20]]+=1
                        binding=state[17]
                        if isinstance(binding,tuple):
                            pm_groups.setdefault(key[:3]+binding[:-1],Counter())[bucket]+=1
                            copies,previous=pm_qpc.get(binding,(0,state[12]))
                            pm_qpc[binding]=(copies+1,previous if previous==state[12] else None)
                        else:
                            pm_unqualified[binding]+=1
                        pm_trace.setdefault(bucket, Counter())[state[15]] += 1
                        pm_newest.setdefault(bucket, Counter())[state[16]] += 1
                        # Retain the observed union even when older builds omit both components.
                        event_counts = state[12]
                        if event_counts != 'invalid' and None not in event_counts[:2]:
                            pm_split['unionSamples'] += 1
                            pm_split['gameEvents'] += event_counts[0]
                            pm_split['failedOrLost'] += event_counts[1]
                        split = state[14]
                        if isinstance(split, str):
                            pm_split[split] += 1
                        else:
                            pm_split['samples'] += 1
                            for key, value in zip(('lostOnly', 'failedOnly', 'both', 'neither'), split):
                                pm_split[key] += value
                        zero = state[13][0]
                        address = pm_address_bounds(event_counts, zero)
                        candidates = pm_recent_candidates(event_counts, zero, state[16])
                        exclusion=pm_chain_exclusion(event_counts,zero,state[16],state[17])
                        # Never infer stale frames from a snapshot that
                        # contradicts the current selection rules.
                        if state[24] in ('selected','invalid'):
                            pm_exclusion['selectedDespiteNoTarget' if state[24]=='selected'
                                         else 'invalidGameChain']+=1
                        elif isinstance(candidates,tuple) and candidates[0]>0:
                            pm_exclusion['recentNonzeroDespiteNoTarget']+=1
                        elif exclusion is not None:
                            pm_exclusion['samples']+=1
                            pm_exclusion['confirmedNoSelection' if state[24]=='none'
                                         else 'missingGameChain']+=1
                            pm_exclusion['minZeroAddressOrAge1To2s']+=exclusion[0]
                            pm_exclusion['minNonzeroAddressAge1To2s']+=exclusion[1]
                            pm_exclusion['missingZeroChain']+=int(zero is None)
                        totals = pm_candidates.setdefault(bucket, Counter())
                        if isinstance(candidates, str):
                            totals[candidates] += 1
                        else:
                            minimum, maximum = candidates
                            totals['minObservations'] += minimum
                            totals['maxObservations'] += maximum
                            totals['guaranteed' if minimum else 'possibleOnly' if maximum else 'excluded'] += 1
                        # Same snapshot only. PM diagnostic state does not imply the
                        # absence of a valid HWiNFO publication, or vice versa.
                        eligibility = (address if isinstance(address, str) else
                                       'guaranteed' if address[0] else
                                       'possibleOnly' if address[1] else 'excluded')
                        by_address = pm_publication.setdefault(bucket, {})
                        by_address.setdefault(eligibility, Counter())[current] += 1
                        if isinstance(address, str):
                            pm_address[address] += 1
                        else:
                            lo, hi = address
                            pm_address['missingZeroChain'] += int(zero is None)
                            pm_address['minObservations'] += lo
                            pm_address['maxObservations'] += hi
                            pm_address['guaranteed' if lo else 'possibleOnly' if hi else 'excluded'] += 1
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
    finish_sleep_polls(sleep_joins,sleep_polls)
    finish_sleep_coverage(sleep_joins or {},sleep_bounds)
    summary = dict(samples=len(samples), newStates=fresh, newHealthCounts=counts,
                   exportQueueObservations=dict(snapshotRows=queue_rows, cumulativeRanges=queue_ranges),
                   newActiveNoTargetNonzeroChainWithPoints=pm_chain,
                   newActiveNoTargetUnflaggedNonzeroAddress=pm_address,
                   newActiveNoTargetUnflaggedBounds=pm_bounds,
                   newActiveNoTargetEventSamples=pm_target,
                   newActiveNoTargetBindings=pm_binding_summary(pm_groups,pm_unqualified),
                   newActiveNoTargetBySampleQpc=pm_sample_qpc_summary(pm_qpc),
                   newActiveNoTargetByBindingAge=pm_binding_age_summary(pm_qpc),
                   newActiveNoTargetFailureObservations=pm_split,
                   newActiveNoTargetTraceByEventSample=pm_trace,
                   newActiveNoTargetNewestSubmitWindow=pm_newest,
                   newActiveNoTargetRecentCandidateBounds=pm_candidates,
                   noTargetExclusionIfCurrentTrackRules=pm_exclusion,
                   newActiveNoTargetPublicationByEventAndAddress=pm_publication,
                   newActiveEventLossEndpoints=pm_loss,
                   eventLossIntervalExamples=loss_intervals,
                   newActiveAfterLossBySequence=pm_followup,
                   newActiveEventLossClosedWindow=pm_sample_qpc_summary(pm_reset_batches),
                   newEmptyKernelPredecessor=pm_empty,
                   newActiveNoTargetKernelBatch=pm_kernel,
                   newActiveNoTargetSubmitGates=pm_submit,
                   newActiveNoTargetSubmitByEventSample=pm_submit_by_events,
                   newActivePresentMonPackets=pm_packets,
                   newValidPresentMonLowPairs=pm_low_pairs,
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
    if not malformed and (rotation:=monitor_rotation_boundary(rotation_edges)):
        summary['exportRotationBoundary']=rotation
        context=rotation_failure_context(rotation_edges,summary.get('fileFailureEvidence'))
        if context is not None:
            rotation['singleFailure']=context
            if pm_context is not None:
                signature=tuple(rotation_edges)+(context['attemptTick'],context['errorCode'])
                context['sameBoundaryAsPreviousExport']=(
                    signature==pm_context['previousBoundary'] if pm_context.get('previousBoundary') else None)
                pm_context['boundary']=signature
    if pm_context is not None:
        summary['presentMonPredecessorScope']='malformedExport' if malformed else pm_context['order']
        if not malformed:
            # Share the already bounded row tuples; retain only one export.
            pm_context['current']={writer+k:v for k,v in samples.items()
                                   if v[1] is True and isinstance(v[17],tuple)}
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
    from ai_log_reader import project_rotation_starts
    project_rotation_starts(result,io,op)
    if isinstance(op,dict) and isinstance(op.get('startedTickMs'),str):
        from ai_log_reader import capture_rotation_timing
        stamp=op['startedTickMs']
        if 0<len(stamp)<=20 and stamp.isascii() and stamp.isdecimal() and str(int(stamp))==stamp:
            capture_rotation_timing(result,int(stamp))
    from ai_log_reader import project_deck_append_failure,project_deck_rotation_sample,project_deck_clear_boundary,project_deck_reset_order
    project_deck_append_failure(result,io,op)
    project_deck_rotation_sample(result,io,op)
    project_deck_clear_boundary(result,io)
    project_deck_reset_order(result,io)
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
    if backlog is not None and backlog.get('ioSnapshot') and isinstance(doc.get('inputCaptureLogFailureEvidence'),dict):
        from ai_log_reader import project_deck_failure_batches
        project_deck_failure_batches(backlog['ioSnapshot'],doc['inputCaptureLogFailureEvidence'],q)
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
    return capture_queue_progress(snapshot,ordinal,writer,seen,gates=snapshot.get('detailGatesV1'))


class NeptuneImuFootprint:
    rotation_ticks=()
    sample_range=None
    # Per-export diagnostic rows, not unique physical packets or device loss.
    limit = 16384

    def __init__(self):
        self.sample_edges = {}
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
        # Bounded by the invalid_axes and reports indexes respectively.
        self.sparse_refs = {}
        self.conflicting_refs = {}
        self.capped = False
        self.rows = self.size = self.duplicate_bytes = self.reused = 0
        self.packed = self.extra = 0
        self.invalid = self.legacy = self.after = 0
        self.all_bytes = self.after_bytes = 0
        self.latest_after = None
        self.after_capture = {}
        self.after_reused = self.after_repeat_bytes = 0
        self.after_tail = None
        self.after_runs = Counter()
        self.crossed = Counter()
        self.crossed_limit = False
        self.first = self.last = None

    def observe_late_tail(self,row,source):
        # Offline upper bound only. ZIP adjacency cannot establish whether
        # the live queue drained, changed writer thread or evicted a slot.
        from ai_log_reader import neptune_axis_bytes
        prior,self.after_tail=self.after_tail,None
        if not source or not source[3].endswith(b'\n'):
            return
        member,number=source[:2]
        pair=row.get('neptuneRevSeqV1')
        copies=row.get('neptuneCopiesV1',1)
        if (not isinstance(pair,list) or len(pair)!=2 or not positive_u64(pair[0]) or
                type(pair[1]) is not int or not 0<=pair[1]<2**32 or
                type(copies) is not int or not (2 if 'neptuneCopiesV1' in row else 1)<=copies<=16):
            return
        # Share the reader's bounded raw line, never a digest or a mutable
        # parsed object. Only a fully validated adjacent row can seed reuse.
        adjacent=prior is not None and prior[0]==member and prior[1]+1==number
        raw=source[3]
        if adjacent and prior[5] is not None and prior[5]==raw:
            axes=prior[2][-1]
        else:
            try:
                axes=neptune_axis_bytes(row)
            except (ValueError,TypeError,KeyError,OverflowError):
                return
            if axes is None:
                return
        key=(row['t'],row['powerGeneration'],row['rawGeneration'],row['capturedAt'],
             row['sampleAgeMs'],pair[0],pair[1],axes)
        counts=self.after_runs
        counts['eligibleRows']+=1
        counts['declaredCopies']+=copies
        if adjacent and prior[2]==key:
            counts['equalAdjacentPairs']+=1
            counts['afterFullSlot' if prior[3]==16 else 'afterNonFullSlot']+=1
            size=prior[4]+copies
            counts['idealSlotsAt16']+=(size+15)//16-(prior[4]+15)//16
        else:
            counts['runs']+=1
            counts['idealSlotsAt16']+=1
            size=copies
        counts['longestRunCopies']=max(counts['longestRunCopies'],size)
        self.after_tail=(member,number,key,copies,size,raw if type(raw) is bytes and len(raw)<=4096 else None)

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
            self.observe_late_tail(row,source)
            self.latest_after = max(self.latest_after or 0, tick-end)
            # Two bounded physical-line counters only, not device samples.
            # A copy made during export can include fresh post-cut captures
            # as well as earlier captures reported after the export started.
            period='throughStart' if captured<=end else 'afterStart'
            bucket=self.after_capture.get(period)
            if bucket is None:
                bucket=self.after_capture[period]=dict(rows=0,utf8BytesExcludingSeparators=0,
                    firstReportOffsetMs=tick-end,lastReportOffsetMs=tick-end)
            bucket['rows']+=1
            bucket['utf8BytesExcludingSeparators']+=len(data)
            bucket['firstReportOffsetMs']=min(bucket['firstReportOffsetMs'],tick-end)
            bucket['lastReportOffsetMs']=max(bucket['lastReportOffsetMs'],tick-end)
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
                        if bad_key not in self.invalid_axes and source is not None:
                            self.sparse_refs[bad_key]=self.blocker_ref(source,tick)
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
                if (axes is None and source is not None and key not in self.first_axis
                        and key not in self.sparse_refs):
                    self.sparse_refs[key]=self.blocker_ref(source,tick)
                if axes is not None:
                    # Retain the original side before a lower-tick conflict
                    # can replace the earliest observed tick below.
                    previous=self.first_axis.get(key)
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
                    if previous and previous[1] is not None and source is not None:
                        self.conflicting_refs[key]=(previous,self.blocker_ref(source,tick))
                    self.reports[key] = False
                    self.axis_conflicts += 1
        if pair is not None and not self.capped and len(data) <= 4096:
            return len(data)

    @staticmethod
    def blocker_ref(source,tick):
        member,number,offset,record=source
        return tick,(member,number,offset,len(record),hashlib.sha256(record).digest())

    def blocker_witness(self,key,reason):
        if reason in ('invalid-axes','key-without-axes') and key in self.sparse_refs:
            return dict(capture=self.axis_location(self.sparse_refs[key]))
        if reason=='conflicting-axes' and key in self.conflicting_refs:
            left,right=self.conflicting_refs[key]
            return dict(capture=self.axis_location(left),conflict=self.axis_location(right))
        return {}

    def axis_witness(self,key):
        return self.axis_location(self.first_axis[key])

    @staticmethod
    def axis_location(entry):
        tick,ref = entry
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
                    afterExportByCaptureTimeV1=self.after_capture,
                    afterExportAdjacentParsesReused=self.after_reused,
                    afterExportAdjacentRepeatBytes=self.after_repeat_bytes,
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
    from ai_log_reader import deck_frame_motion_label
    motion = deck_frame_motion_label(proof)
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


def motion_frame_context(z, writer, examples, bindings=None, *, export_tick=None, imu=None, sdk_join=None, capture_partial=False, carrier='present'):
    # Diagnostic frame notices may be coalesced. Compare observations only;
    # they carry no gyro epoch and cannot prove host or game delivery.
    if sdk_join is not None:
        sdk_join.match_motion(imu)
    if not examples and imu is None and sdk_join is None:
        return
    from ai_log_reader import neptune_frame_read_key, neptune_frame_omission, neptune_source_relation, neptune_sequence_context, NEPTUNE_SEQUENCE_SCOPE, neptune_read_clock, neptune_status_read_clock
    motion_counts, sequence_counts = Counter(), Counter()
    from ai_log_reader import DeckFrameRetention,DeckFrameTailCapture,neptune_frame_tail
    tail_capture=DeckFrameTailCapture()
    retention=DeckFrameRetention()
    if imu is not None:
        retention.sample_range=imu.sample_range
        retention.sample_edges=imu.sample_edges
        retention.rotation_ticks=imu.rotation_ticks
    def retained():
        # Axis validity is separate from a structurally qualified report key.
        yield from imu.reports
        yield from imu.invalid_axes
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
            if (not misplaced and imu is not None and 'neptuneUnobservedTailV1' in source
                    and 0<tick<=export_tick and motion_frame_writer_consistent(row)
                    and type(row.get('hostActive')) is bool and source.get('snapshotKnown') is True
                    and source.get('readContextStable') is True and source.get('inputSource')=='neptune-hid'
                    and positive_u64(row.get('powerGeneration')) and row['powerGeneration']==source.get('powerGeneration')
                    and positive_u64(source.get('readAttemptSequence')) and positive_u64(source.get('topologyGeneration'))
                    and frame_snapshot_kind(row) in ('periodic','state-change','topology-only','recovery-reoffer','explicit-failure')):
                tail=neptune_frame_tail(row)
                if isinstance(tail,tuple):
                    def locations(state):
                        if state=='matchedWithAxes':
                            return dict(capture=imu.axis_witness(tail))
                        return imu.blocker_witness(tail,{'invalidAxes':'invalid-axes','missingAxes':'key-without-axes',
                                                        'conflictingAxes':'conflicting-axes'}.get(state))
                    tail_capture.observe(motion_axis_state(imu,tail,export_tick),
                        lambda:_frame_ref(name,ordinal,line,number,index,offset,raw),locations)
            if not misplaced and imu is not None and 'neptuneReadV1' in source:
                key=neptune_frame_read_key(row)
                if not key or not motion_frame_writer_consistent(row):
                    outcome='invalid'
                elif tick>export_tick:
                    outcome='afterExportStart'
                else:
                    outcome=(carrier+'-carrier' if carrier in ('missing','empty') else motion_axis_state(imu,key,tick))
                motion_counts[outcome]+=1
                if outcome=='noRetainedKey':
                    retention.observe(key,retained,lambda:_frame_ref(name,ordinal,line,number,index,offset,raw),observed_tick=tick)
                if outcome not in ('invalid','afterExportStart','indexUnavailable','missing-carrier','empty-carrier'):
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
    tail_fields=tail_capture.fields(capture_partial,carrier)
    tail_fields.update(retention.fields(capture_partial))
    if motion_counts or tail_fields:
        return dict(rows=motion_counts,**tail_fields,sequenceContextV1=dict(rows=sequence_counts,scope=NEPTUNE_SEQUENCE_SCOPE),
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
    from ai_log_reader import NEPTUNE_NO_SNAPSHOT_REASONS, gyro_route_conflict, deck_submission_guard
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
    submission_guards={}
    zero_tails={}
    zero_batches={}
    zero_clocks={}
    periodic_power={}
    elapsed_states={}
    zero_keys=set()
    def observe_gate(row,name,number,start,raw):
        nonlocal zero_keys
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
        if 'neptuneDetailElapsedMsV1' in row:
            from ai_log_reader import neptune_detail_window
            elapsed=(neptune_detail_window(row)[1] if state=='no-snapshot' and
                     path in ('no-snapshot','session-reset') else 'conflict')
            if elapsed not in elapsed_states:
                elapsed_states[elapsed]=dict(rows=0,first=dict(member=name,**status_ref(number,start,raw)))
            elapsed_states[elapsed]['rows']+=1
        if 'neptuneBusPowerV1' in row:
            from ai_log_reader import neptune_periodic_power
            relation=neptune_periodic_power(row,state,path)
            if relation not in periodic_power:
                periodic_power[relation]=dict(rows=0,first=dict(member=name,**status_ref(number,start,raw)))
            periodic_power[relation]['rows']+=1
        if any(k in row for k in ('neptuneZeroTailV1','neptuneZeroBatchV1','neptuneZeroClockV1')):
            from ai_log_reader import neptune_zero_tail,neptune_zero_batch,neptune_zero_clock
            tail=neptune_zero_tail(row)
            if isinstance(tail,tuple) or 'neptuneZeroClockV1' in row:
                clock=neptune_zero_clock(row,tail)
                if clock not in zero_clocks:
                    zero_clocks[clock]=dict(rows=0,first=dict(member=name,**status_ref(number,start,raw)))
                zero_clocks[clock]['rows']+=1
            batch=neptune_zero_batch(row,tail)
            if batch:
                if batch not in zero_batches:
                    zero_batches[batch]=dict(rows=0,first=dict(member=name,**status_ref(number,start,raw)))
                zero_batches[batch]['rows']+=1
        if 'neptuneZeroTailV1' in row:
            if isinstance(tail,tuple):
                label='reported'
                if zero_keys is not None:
                    if tail not in zero_keys and len(zero_keys)>=8192:
                        zero_keys=None
                    else:
                        zero_keys.add(tail)
            else:
                label=tail
            if label not in zero_tails:
                zero_tails[label]=dict(rows=0,first=dict(member=name,**status_ref(number,start,raw)))
            zero_tails[label]['rows']+=1
        if 'neptuneSubmissionGuardV1' in row:
            reason=(row.get('neptuneSelectionV1') if state=='no-snapshot' and
                    path in ('no-snapshot','session-reset') else None)
            guard=deck_submission_guard(row,reason,status=True)
            if guard not in submission_guards:
                submission_guards[guard]=dict(rows=0,first=dict(member=name,**status_ref(number,start,raw)))
            submission_guards[guard]['rows']+=1
    sequence_counts = Counter()
    read_counts = Counter()
    unselected_reads = {}
    read_limit = False
    counts = Counter()
    skipped = {}
    deck_scope = 'windows-counters-only;neptuneReceiptV1-for-selected-sample'
    selection_reasons = NEPTUNE_NO_SNAPSHOT_REASONS + ('other-route',)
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
            # Keep exact in-window competing keys as vetoes before rejecting
            # a contradictory status. They cannot supply a selected receipt.
            if (not read_limit and row.get('sourceFamily')=='neptune-hid'
                    and row.get('neptuneNoSampleReadV1') is not None):
                from ai_log_reader import neptune_no_sample_key
                other=neptune_no_sample_key(row)
                if other is not None and other not in unselected_reads:
                    if len(unselected_reads)>=65536:
                        read_limit=True
                    else:
                        unselected_reads[other]=dict(member=name,**status_ref(number,start,raw))
            if gyro_route_conflict(row):
                counts['invalid'] += 1
                continue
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
                        or (choice in selection_reasons and choice!='other-route' and
                            (family not in (None,'neptune-hid') or scope==windows_scope))):
                    counts['invalid'] += 1
                    continue
                if family=='neptune-hid':
                    observe_gate(row,name,number,start,raw)
                # Missing historical reasons cannot be inferred from today's route logic.
                reason = choice if choice in selection_reasons else ('not-recorded' if choice is None else 'other')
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
                    # Comparison failures must never change the selection
                    # vocabulary for later rows or rotated members.
                    blockers=blocked_inputs.setdefault('notComparedByReasonV1',{})
                    if reason not in blockers:
                        first=dict(status=dict(member=name,**status_ref(number,start,raw)))
                        first.update(imu.blocker_witness(key,reason))
                        blockers[reason]=dict(rows=0,first=first)
                    blockers[reason]['rows']+=1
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
    frame_join=motion_frame_context(z,writer,route_examples,bindings,export_tick=end,imu=imu,sdk_join=sdk_join,capture_partial=capture_partial,carrier=carrier)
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
                **({'neptuneSubmissionGuardV1':submission_guards} if submission_guards else {}),
                **({'neptuneZeroBatchV1':zero_batches} if zero_batches else {}),
                **({'neptuneZeroClockV1':zero_clocks} if zero_clocks else {}),
                **({'neptuneBusPowerV1':periodic_power} if periodic_power else {}),
                **({'neptuneDetailElapsedMsV1':elapsed_states} if elapsed_states else {}),
                **({'neptuneZeroTailV1':dict(byState=zero_tails,
                    distinctKeys=len(zero_keys) if zero_keys is not None else None,
                    keyLimitReached=zero_keys is None,
                    scope='Through-start status rows. Distinct reported power/raw/tick/revision/sequence keys only. '
                          'Not selected IMU reports, physical loss or sensor state.')} if zero_tails else {}),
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
    return _physical_record_locator(name,number,offset,raw)


def _physical_record_locator(name,number,offset,raw):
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
    processor_paths = {}
    motion_fingerprints = {}
    duplicate_samples = 0
    capture_window = (backlog or {}).get('diagnosticCaptureCall')
    late_phases={}
    queue_clock=(backlog or {}).get('queueSnapshot') or {}
    queue_cut=queue_clock.get('snapshotTickMs') if queue_clock.get('status')=='writer-bound' else None
    late_queue={}
    io_snapshot = (backlog or {}).get('ioSnapshot') or {}
    if (imu is not None and writer and io_snapshot.get('status')=='writer-bound'
            and io_snapshot.get('writerProcessCreation100ns')==writer[1]):
        starts=io_snapshot.get('rotationStartsV1',{})
        if (starts.get('state')=='reported' and starts['writerPid']==writer[0]
                and starts['exportStartTickMs']==end):
            imu.rotation_ticks=tuple(starts['ticks'])
    rotation = io_snapshot.get('rotation') or {}
    failure = rotation.get('lastFailure')
    edges = {}
    edge_refs = {}
    from ai_log_reader import deck_observation_fault, deck_sample_processor, observe_sample_context, sample_recipe_state, sample_config_state, SAMPLE_CONTEXT_SCOPE
    from ai_log_reader import SampleConfigComparisons
    context_members,recipe_rows,config_rows,config_comparisons = {},{},{},{}
    # Do not resolve case collisions by selecting the canonical sibling.
    aliases = Counter(n.casefold() for n in z.namelist())
    present = set(z.namelist())
    if any(aliases[n]!=int(n in present) for n in CAPTURE_MEMBERS):
        raise ValueError('ambiguous capture log')
    # Validate all directory entries before opening any member. A
    # rejected active log must not consume a rotation or mutate sample maps.
    from ai_log_reader import DeckSampleEdges
    for name, info in checked_log_group(z, CAPTURE_MEMBERS).items():
        sample_edges=DeckSampleEdges()
        members += 1
        previous_imu = previous_late_imu = None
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
            # Reuse only the parse of the immediately preceding identical
            # complete post-cut line. All physical accounting still runs.
            if previous_late_imu is not None and raw == previous_late_imu[0]:
                row=previous_late_imu[1]
                imu.after_reused+=1
                imu.after_repeat_bytes+=length
            else:
                row = _record_json(line,name,number,offset-length,raw)
            previous_late_imu=None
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
                    before_after=imu.after
                    size = imu.add(row, line, end, source=(name,number,offset-length,raw))
                    if imu.after>before_after:
                        if complete and length<=4096:
                            previous_late_imu=(raw,row)
                        phase='windowUnknown'
                        if capture_window:
                            start,stop=capture_window['beginTick'],capture_window['endTick']
                            stamp=row['t']
                            phase=('beforeCall' if stamp<start else 'afterCall' if stamp>stop else
                                   'boundary' if stamp in (start,stop) else 'insideCall')
                        # Only compare clocks. A later diagnostic offer cannot be
                        # explained by earlier queue counters, even for old samples.
                        if type(queue_cut) is int and 0<=queue_cut<2**64:
                            report_delta=row['t']-queue_cut
                            capture_delta=row['capturedAt']-queue_cut
                            relation=('beforeSnapshot' if report_delta<0 else 'atSnapshot' if report_delta==0 else
                                      'capturedEarlierReportedLater' if capture_delta<0 else
                                      'capturedAtSnapshotReportedLater' if capture_delta==0 else 'bothLater')
                            window_row=late_queue.get(relation)
                            if window_row is None:
                                window_row=late_queue[relation]=dict(rows=0,physicalBytes=0,
                                    firstReportOffsetMs=report_delta,lastReportOffsetMs=report_delta)
                            window_row['rows']+=1
                            window_row['physicalBytes']+=length
                            window_row['firstReportOffsetMs']=min(window_row['firstReportOffsetMs'],report_delta)
                            window_row['lastReportOffsetMs']=max(window_row['lastReportOffsetMs'],report_delta)
                        slot=late_phases.get(phase)
                        if slot is None:
                            slot=late_phases[phase]=Counter()
                        slot['rows']+=1
                        slot['physicalBytes']+=length
                        copies=row.get('neptuneCopiesV1')
                        if not complete:
                            slot['unterminatedRows']+=1
                        elif 'neptuneCopiesV1' not in row:
                            slot['singleRows']+=1
                        elif type(copies) is int and 2<=copies<=16:
                            slot['packedRows']+=1
                            slot['declaredPackedCopies']+=copies
                        else:
                            slot['invalidCopyCounts']+=1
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
                sample_edges.observe(tick,number,offset-length,raw,row.get('controllerMotion'))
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
                # Count the same sample only once across rotations. A cached
                # result can still have a matching retained six-axis report.
                path=deck_sample_processor(row)
                if path not in processor_paths:
                    processor_paths[path]=dict(rows=0,qualification=Counter(),
                        first=_bad_record(name,number,offset-length,raw))
                bucket=processor_paths[path]
                bucket['rows']+=1
                qualification=(('exactKey' if len(projection)==5 else 'legacyKey')
                               if isinstance(projection,tuple) else projection or 'unbound')
                bucket['qualification'][qualification]+=1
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
                    exact_motion[projection,tick,path]+=1
                elif isinstance(projection,tuple):
                    if len(projections)<imu.limit or projection in projections:
                        projections[projection]+=1
                        legacy_ticks[projection,tick]+=1
                    else:
                        projected_counts['indexUnavailable']+=1
                elif projection:
                    projected_counts[projection]+=1

        if imu is not None:
            sample_edges.merge(imu,name)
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
            for (identity,tick,path),n in exact_motion.items():
                state=motion_axis_state(imu,identity,tick)
                exact_counts[state]+=n
                bucket=processor_paths[path]
                bucket.setdefault('exactAxisStates',Counter())[state]+=n
                if state in ('matchedWithAxes','axesOnlyLater'):
                    clock=imu.axis_clocks.classify(identity,tick)
                    clocks[clock]+=n
                    bucket.setdefault('exactReadClocks',Counter())[clock]+=n
                    imu.axis_clocks.record_timing(bucket,identity,tick,n)
            backlog['controllerMotionCandidates']['reportedSequenceV1']=dict(
                readClockV1=imu.axis_clocks.summary(clocks),rowsByEvidence=exact_counts,scope='Deduplicated qualified controller samples only. '
                'Exact report key and retained IMU axes, not processing order, Host or game delivery.')
        backlog['controllerMotionCandidates']['processorEvidenceV1']=dict(
            byPath=processor_paths,
            scope='Connected Deck samples through export start, once per writer tick and bus iteration. '
                  'Includes parseable final lines without LF. Axis and clock summaries require a qualified '
                  'sequence key; they do not establish use of these axes. Reused is cached; unreported '
                  'does not distinguish new and cached results. No Host or game delivery inferred.')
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
        if late_queue:
            summary['afterExportQueueClockV1']=dict(snapshotTickMs=queue_cut,periods=late_queue,
                scope='Post-cut physical lines vs writer queue snapshot. Equal ticks unordered. Not append times, queue membership or loss.')
        if imu.after_runs:
            summary['afterExportTailModelV1']=dict(imu.after_runs,queueContinuityProven=False,
                scope='Complete post-cut Neptune rows only; ideal slots ignore drains, thread changes and evictions.')
        if late_phases:
            summary['afterExportCallPhasesV1']=dict(byReportTick=late_phases,
                scope='Post-cut physical lines and literal copy counters only. Not packet counts, write times or causation.')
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
    return (evidence_text_valid(value,limit,reject_c1=True)
            and len(value.encode('utf-16-le')) <= 2*limit)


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


def _activity_count(obj,key):
    if not isinstance(obj,dict) or key not in obj:
        return None
    value=obj[key]
    if type(value) is not int or not 0<=value<2**64:
        raise ValueError('invalid activity counter')
    return value
# Channel::observe partitions every raw-active pad into meaningful or
# small-analog-only. A change can refer to a previous window's last pad,
# so changes may equal samples and are not a subset of attempted changes.
def _activity_channel(obj):
    samples,raw,meaningful,small,changes=(_activity_count(obj,k) for k in (
        'samples','rawActiveFrames','meaningfulFrames','smallAnalogOnlyFrames','contentChanges'))
    if meaningful is not None and small is not None:
        if raw is not None and raw!=meaningful+small:
            raise ValueError('inconsistent activity partition')
        raw=meaningful+small
    if raw is not None:
        if meaningful is not None and small is None:
            small=raw-meaningful
        if small is not None and meaningful is None:
            meaningful=raw-small
    if any(v is not None and (not 0<=v<2**64 or (samples is not None and v>samples))
           for v in (raw,meaningful,small,changes)):
        raise ValueError('inconsistent activity content')
    neutral=samples-raw if samples is not None and raw is not None else None
    return samples,raw,meaningful,small,neutral,changes


def _activity_accounting(row, restored, frames):
    # Accumulator::submit observes each attempt, then either accepts the
    # same pad or increments rejected. These are not distinct packets.
    attempted=restored.get('actualSubmitAttempts',row.get('actualSubmitAttempts'))
    accepted=restored.get('hostAcceptedContent',row.get('hostAcceptedContent'))
    sent=_activity_channel(attempted)
    taken=_activity_channel(accepted)
    attempts,received=sent[0],taken[0]
    rejected=_activity_count(row,'hostRejectedAttempts')
    if attempts is not None and received is not None and received>attempts:
        raise ValueError('inconsistent activity totals')
    if attempts is not None and rejected is not None and rejected>attempts:
        raise ValueError('inconsistent activity rejections')
    limit=attempts-received if attempts is not None and received is not None else rejected
    for offered,accepted_count in zip(sent[1:5],taken[1:5]):
        if accepted_count is not None and attempts is not None and accepted_count>attempts:
            raise ValueError('activity exceeds attempts')
        if offered is not None and accepted_count is not None and (
                accepted_count>offered or (limit is not None and offered-accepted_count>limit)):
            raise ValueError('inconsistent accepted activity subset')
    signature=sent+taken+(rejected,)
    if None in (attempts,received,rejected):
        return 'unreported',None,signature
    if attempts!=received+rejected:
        raise ValueError('inconsistent activity submissions')
    state=('noAttempts' if not attempts else 'allRejected' if not received else
           'acceptedMeaningful' if frames else 'acceptedBelowThreshold')
    return state,(attempts,received,rejected),signature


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


def _disabled_activity_class(row,export_tick):
    # Last source and last pad may outlive the window. Require fresh samples.
    start,end=row.get('windowStartTick'),row.get('windowEndTick')
    if not all(type(t) is int and 0<=t<2**64 for t in (start,end)) or start>end:
        return 'invalid-clock'
    if export_tick is None:
        return 'no-export-clock'
    if end>export_tick:
        return 'after-start'
    if 'windowMs' in row and (type(row['windowMs']) is not int or row['windowMs']!=end-start):
        return 'invalid-duration'
    from ai_log_reader import idle_empty_channels_projection
    projection=idle_empty_channels_projection(row)
    if projection and projection['state']!='restored':
        return 'invalid-mask'
    restored=(projection or {}).get('fields',{})
    context=_activity_context(row,restored)
    physical=restored.get('physicalBeforePublication',row.get('physicalBeforePublication'))
    try:
        _activity_channel(physical)
        meaningful=_activity_count(physical,'meaningfulFrames')
    except ValueError:
        return 'invalid-physical'
    if context!='deckObserved':
        return context
    if meaningful is None:
        return 'deck-unknown-content'
    return 'deck-meaningful' if meaningful else 'deck-below-threshold'


def _activity_identity(row,restored):
    # Normalize compact physical channels before comparing copies. Do not
    # retain arbitrary source strings or pad contents in the index or report.
    fields=('source','contextKnown','contextTransitions','mixedSourceOrTargetWindow',
            'samplePowerGeneration','sourceAbsentObservations','connectedMask')
    evidence={k:row[k] for k in fields if k in row}
    evidence['physical']=restored.get('physicalBeforePublication',row.get('physicalBeforePublication'))
    return hashlib.sha256(json.dumps(evidence,sort_keys=True).encode()).digest()


class _DisabledWindows:
    # One archive, one bound writer. Remember enabled/unknown peers too:
    # rotation order must not decide whether a disabled row is trusted.
    limit=16384

    def __init__(self):
        self.index={}
        self.overflow=False

    def add(self,row,category,ref,export_tick):
        key=row.get('windowStartTick'),row.get('windowEndTick')
        if (self.overflow or export_tick is None or
                not all(type(t) is int and 0<=t<2**64 for t in key) or
                not key[0]<=key[1]<=export_tick):
            return
        if key not in self.index and len(self.index)>=self.limit:
            self.overflow=True
            self.index.clear()
            return
        disabled=row.get('virtualTargetEnabled') is False
        state=category.removeprefix('target-disabled:')
        if disabled and (key[0]==key[1] or any(type(row.get(k)) is not int or
                not 0<=row[k]<2**64 for k in ('windowMs','samplePowerGeneration','sourceAbsentObservations'))):
            state='incomplete-metadata'
        fields=('virtualTargetEnabled','windowMs','samplePowerGeneration','sourceAbsentObservations',
                'contextKnown','contextTransitions','mixedSourceOrTargetWindow','source',
                'physicalBeforePublication','emptyChannelMaskV1')
        evidence={k:row[k] for k in fields if k in row}
        digest=hashlib.sha256(json.dumps(evidence,sort_keys=True).encode()).digest()
        if key not in self.index:
            self.index[key]=dict(disabled=disabled,state=state,digest=digest,first=ref,copies=1)
            return
        item=self.index[key]
        item['copies']+=1
        if digest!=item['digest'] and ('conflict' not in item or (disabled and not item['disabled'])):
            item['conflict']=ref
        item['disabled'] |= disabled

    def report(self,groups,export_tick):
        if not groups or export_tick is None or self.overflow:
            return dict(state='missing-carrier' if not groups else
                        'no-export-clock' if export_tick is None else 'limit-exceeded')
        states={}
        for item in self.index.values():
            if not item['disabled']:
                continue
            state='conflict' if 'conflict' in item else item['state']
            if state not in states:
                states[state]=dict(windows=0,rows=0,first=item['first'])
                if state=='conflict':
                    states[state]['contradiction']=item['conflict']
            states[state]['windows']+=1
            states[state]['rows']+=item['copies']
        return dict(state='reviewed',byState=states)


def observed_activity(z, writer, sticks, *, export_tick=None, coverage=None):
    from ai_log_reader import VIRTUAL_SAMPLE_FILES
    aliases=Counter(n.casefold() for n in z.namelist())
    present=set(z.namelist())
    if any(aliases[n]!=int(n in present) for n in VIRTUAL_SAMPLE_FILES):
        raise ValueError('ambiguous activity log')
    groups={}
    def records():
        for name,info in checked_log_group(z, VIRTUAL_SAMPLE_FILES).items():
            if coverage is not None:
                groups[name]={}
            offset=0
            for number,(line,raw) in enumerate(_physical_log_records(z,info),1):
                start,offset=offset,offset+len(raw)
                if 'input-idle-window' not in line and '\\u' not in line:
                    continue
                row = _record_json(line,name,number,start,raw)
                if not isinstance(row,dict) or row.get('event')!='input-idle-window':
                    continue
                yield name,number,start,raw,row
    return activity_from_records(records(),writer,sticks,groups,export_tick=export_tick,coverage=coverage)


class ActivityRecordError(ValueError):
    """Semantic failure of one decoded idle row, never an archive I/O error."""


def activity_from_records(records,writer,sticks,groups,*,export_tick,coverage):
    from ai_log_reader import idle_empty_channels_projection
    windows = {}
    counts = Counter()
    refs = {}
    submission_states,submission_refs=Counter(),{}
    signatures={}
    contexts={}
    totals=Counter(attempts=0,accepted=0,rejected=0)
    candidates={}
    veto={}
    indexed=set()
    overflow=False
    disabled_windows=_DisabledWindows() if coverage is not None else None
    for name,number,start,raw,row in records:
        try:
            same=matches_writer(row,writer)
            enabled=row.get('virtualTargetEnabled')
            if coverage is not None:
                if not raw.endswith(b'\n'):
                    category='unterminated'
                elif not same:
                    category='other-or-unbound-writer'
                elif enabled is True:
                    category='target-enabled'
                elif enabled is False:
                    category='target-disabled:'+_disabled_activity_class(row,export_tick)
                else:
                    category='unknown-target'
                if category not in groups[name]:
                    groups[name][category]=dict(rows=0,first=_bad_record(name,number,start,raw))
                groups[name][category]['rows']+=1
                if same and raw.endswith(b'\n'):
                    disabled_windows.add(row,category,_bad_record(name,number,start,raw),export_tick)
            if not same:
                continue
            key = row.get('windowStartTick'),row.get('windowEndTick')
            if not all(type(t) is int and 0<=t<2**64 for t in key) or key[0]>key[1]:
                if enabled is not True:
                    continue
                raise ValueError('invalid native activity window')
            if overflow:
                continue
            if (enabled is True or raw.endswith(b'\n')) and (export_tick is None or key[1]<=export_tick):
                indexed.add(key)
                if len(indexed)>_DisabledWindows.limit:
                    overflow=True
                    windows.clear()
                    continue
            if enabled is not True:
                if raw.endswith(b'\n') and (export_tick is None or key[1]<=export_tick):
                    veto.setdefault(key,('target-conflict',_bad_record(name,number,start,raw)))
                continue
            if export_tick is not None and key[1]>export_tick:
                state='endsAfterStart'
            else:
                projection=idle_empty_channels_projection(row)
                if projection and projection['state']!='restored':
                    raise ValueError('invalid activity channel mask')
                restored=(projection or {}).get('fields',{})
                channel=restored.get('hostAcceptedContent',row.get('hostAcceptedContent'))
                frames=channel.get('meaningfulFrames') if isinstance(channel,dict) else None
                ref=dict(member=name,line=number,byteOffset=start,byteLength=len(raw),
                         rawLineSha256=hashlib.sha256(raw).hexdigest())
                if type(frames) is not int or not 0<=frames<2**64:
                    state='unknownFrames'
                    if raw.endswith(b'\n'):
                        veto.setdefault(key,('unknown-frames-copy',ref))
                else:
                    category,balance,signature=_activity_accounting(row,restored,frames)
                    # Compare only overlapping evidence. Missing legacy fields
                    # cannot replace a prior explicit counter or hide a later conflict.
                    if key in signatures:
                        previous=signatures[key]
                        if any(a is not None and b is not None and a!=b for a,b in zip(previous,signature)):
                            raise ValueError('conflicting activity counter copies')
                        signature=tuple(a if a is not None else b for a,b in zip(previous,signature))
                    signatures[key]=signature
                    context=_activity_context(row,restored)
                    if key not in windows:
                        windows[key]=frames,balance,context
                        candidates[key]=category,ref,_activity_identity(row,restored)
                    elif windows[key]!=(frames,balance,context):
                        raise ValueError('invalid native activity window')
                    elif candidates[key][2]!=_activity_identity(row,restored):
                        veto.setdefault(key,('context-conflict',ref))
                    if (key[0]==key[1] or ('windowMs' in row and
                            (type(row['windowMs']) is not int or row['windowMs']!=key[1]-key[0]))):
                        veto.setdefault(key,('invalid-duration',ref))
                    if any(k in row and (type(row[k]) is not int or not 0<=row[k]<2**64)
                           for k in ('samplePowerGeneration','sourceAbsentObservations')):
                        veto.setdefault(key,('invalid-metadata',ref))
                    state='restoredEmpty' if 'hostAcceptedContent' in restored else 'inline'
            counts[state]+=1
            if state not in refs:
                refs[state]=dict(member=name,line=number,byteOffset=start,byteLength=len(raw),
                                 rawLineSha256=hashlib.sha256(raw).hexdigest())
        except (ValueError,RecursionError,OverflowError) as exc:
            error=ActivityRecordError(str(exc))
            error.record_failure=_bad_record(name,number,start,raw)
            raise error from exc
    # Delay all totals and overlap indexing until every rotation has been read.
    excluded={}
    for key in list(windows):
        category,ref,_=candidates[key]
        if key in veto:
            reason,peer=veto[key]
            group=excluded.setdefault(reason,dict(windows=0,first=ref,evidence=peer))
            group['windows']+=1
            del windows[key]
            continue
        frames,balance,context=windows[key]
        bucket=contexts.setdefault(context,dict(windows=0,meaningfulFrames=0,accountedWindows=0,first=ref))
        bucket['windows']+=1
        bucket['meaningfulFrames']+=frames
        if balance is not None:
            bucket['accountedWindows']+=1
            values=dict(zip(('attempts','accepted','rejected'),balance))
            bucket.setdefault('totals',Counter()).update(values)
            totals.update(values)
        submission_states[category]+=1
        submission_refs.setdefault(category,ref)
    if coverage is not None:
        integrity=(dict(state='limit-exceeded') if overflow else
                   dict(state='reviewed',retainedWindows=len(windows),excluded=excluded) if groups else
                   dict(state='missing-carrier'))
        coverage.update(enabledIntegrityV1=integrity,
            disabledWindowsV1=disabled_windows.report(groups,export_tick),
            members=groups,state='reviewed' if groups else 'missing-carrier',
            scope='Physical idle rows per member, including rotation copies. Target is the reported context, '
                  'not the logging gate. Disabled Deck content requires current physical samples, a stable '
                  'context and an end through export start. No submission, receipt or game activity inferred. '
                  'Enabled rows are counted before time filtering; see exportActivityTimeOverlapOnly.')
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
                              'Where present, raw-active counts partition into meaningful and small analog. '
                              'Accepted content is a subset of attempts; changes can cross a window boundary. '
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


def _cost_context_key(run, host, epoch, power):
    if not (host_text(run,160) and host_text(host,160) and positive_u64(epoch) and positive_u64(power)):
        return None
    return run, host, epoch, power


class NullCostHistory:
    """Batch maximum multiplicities of exact legacy null cost lines, not event IDs."""
    limit = 65536

    def __init__(self):
        self.maximum = Counter()

    def compare(self, tracker):
        lines = tracker.null_cost_lines
        total = sum(tracker.null_cost_keys.values())
        result = dict(rows=total, repeatedRows=None, firstSeenRows=None,
                      scope='SHA256 of physical null-unknown lines including terminators. Maximum multiplicity '
                            'across earlier accepted archives in replay order, not event identity or chronology.')
        if lines is None or self.maximum is None or sum(lines.values()) != total:
            self.maximum = None
        else:
            additions = 0
            for digest in lines:
                if digest not in self.maximum:
                    additions += 1
            if len(self.maximum) + additions > self.limit:
                self.maximum = None
        if self.maximum is None:
            return dict(result,state='history-unavailable')
        repeated = sum(min(n,self.maximum[digest]) for digest,n in lines.items())
        for digest,n in lines.items():
            if self.maximum[digest] < n:
                self.maximum[digest] = n
        result.update(state='compared',repeatedRows=repeated,firstSeenRows=total-repeated)
        return result


class UnmatchedHostRows:
    """Adjacent export text overlap only, never a Host identity or SDK event."""
    limit = 8192

    def __init__(self, previous=None):
        self.previous = previous
        self.unbound_members = None
        self.signal_members = {}
        self.unbound_cost = None
        self.null_cost_keys = Counter()
        self.null_cost_lines = Counter()
        self.signal_personas = {}
        self.signal_overflow = False
        self.rows = Counter()
        self.matched = Counter()
        self.neutral = {}
        self.total = 0
        self.complete = True
        self.missing_log = False
        self.incomplete_windows = False

    def observe_null_cost(self, context, line):
        self.null_cost_keys[context] += 1
        if self.null_cost_lines is not None:
            digest = hashlib.sha256(line).digest()
            if digest not in self.null_cost_lines and len(self.null_cost_lines) >= NullCostHistory.limit:
                self.null_cost_lines = None
            else:
                self.null_cost_lines[digest] += 1

    def observe_signal_persona(self, request, window):
        generation = request.get('bindingGeneration')
        if (self.signal_overflow or request.get('bindingTextTruncated') is not False
                or not positive_u64(generation) or not positive_u64(window.get('bindingGeneration'))
                or generation != window['bindingGeneration']):
            return
        try:
            b = host_binding(request)
        except (ValueError, KeyError, TypeError):
            return
        key = _cost_context_key(b[0], b[1], b[2], b[5])
        if key is None:
            return
        if key not in self.signal_personas and len(self.signal_personas) >= self.limit:
            self.signal_overflow = True
            self.signal_personas.clear()
            return
        persona = b[3] if b[3] in ('steamdeck','elite','dualsense-edge') else 'other-or-unknown'
        previous = self.signal_personas.setdefault(key, persona)
        if previous != persona:
            self.signal_personas[key] = 'mixed'

    def null_cost_context(self):
        counts = Counter()
        for key, n in self.null_cost_keys.items():
            label = ('unverified' if key is None else 'signal-limit' if self.signal_overflow
                     else self.signal_personas.get(key,'no-qualified-signal'))
            counts[label] += n
        return dict(windowsBySignalPersona=dict(counts),
            scope='Legacy null-unknown physical windows only. Same archive run, Host, epoch and power key '
                  'in qualified signal requests. No PID/birth or time join, SDK binding, selection cause or loss proof.')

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
                unmatched.signal_personas = previous.signal_personas.copy()
                unmatched.signal_overflow = previous.signal_overflow
                unmatched.incomplete_windows = previous.incomplete_windows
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
            if unmatched is not None:
                unmatched.observe_signal_persona(request, w)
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
    # Check redundant representations within each report. A matching counter
    # and identical raw axes must not hide a corrupt mask. Older rows may
    # omit the derived fields entirely.
    if submitted.get('ButtonBits') is not None:
        for field, mask in zip(('TouchMask','ClickMask'), deck_pad_masks(submitted['ButtonBits'])):
            if field in submitted and (type(submitted[field]) is not int or submitted[field] != mask):
                return 'invalid-submitted-' + field
    if report.get('ButtonBits') is not None:
        for suffix, mask in zip(('Touch','Click'), deck_pad_masks(report['ButtonBits'])):
            for side, bit in (('Left',1),('Right',2)):
                field = side + suffix
                if field in report and report[field] is not bool(mask & bit):
                    return 'invalid-cached-' + field
    differences = [k for k in fields if k in submitted and k in report and report[k] != submitted[k]]
    if differences:
        return 'mismatch-' + ','.join(differences)
    if any(r.get(k) is None for r in (report, submitted) for k in fields):
        return 'incomplete'
    return 'matched'


from ai_log_reader import (msi_pad_cost_payload as _pad_cost_payload, msi_pad_sdk_omission,
                           msi_cost_deferred_window_identity, PadWitnessInventory, deck_pad_masks)


def pad_cost_incomplete(snapshot):
    # A retained tail is a coverage gap, not a malformed complete row.
    return bool(snapshot and (snapshot.get('malformedLines') or
                              'unterminatedTailV1' in snapshot.get('coverage', {}) or
                              'compactionTailLinesV1' in snapshot.get('coverage', {}) or
                              'appendTailV1' in snapshot.get('coverage', {})))


def pad_cost_snapshots(z, bindings, seen=None, additions=None, *, tracker=None):
    """Keep one cumulative observation per bound Host and target generation."""
    name = 'input-host-cost.log'
    if name not in z.namelist():
        return None
    cost_member = checked_member(z, name, cost=True)
    unbound, bound, sdk_omissions = Counter(), Counter(), Counter()
    pad_witnesses = PadWitnessInventory()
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
    # A cost key has no persona. A second SDK persona on the same key
    # rules out a unique Deck association, even if one Deck witness exists.
    expected.difference_update((b[0], b[1], b[2], b[5]) for group in bindings.values()
                               for b in group if b[3] != 'steamdeck')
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
    # Cache only cost-side summaries. Rejoin signal personas per archive;
    # neither signal history nor retention follows from equal cost bytes.
    fingerprint = hashlib.sha256() if tracker is not None and not bindings else None
    prior = tracker.previous if fingerprint is not None else None
    cached = prior.unbound_cost if prior is not None else None
    signature = (cost_member.file_size, cost_member.CRC)
    reused = False
    compacted_tails = None
    from ai_log_reader import cost_append_separator
    if cached is not None and len(cached)==12 and cached[0] == signature:
        with z.open(cost_member) as stream:
            digest = hashlib.file_digest(stream, 'sha256').digest()
        if digest == cached[1]:
            malformed = cached[2]
            examples = [dict(line=n, reason=r) for n,r in cached[3]]
            unbound.update(dict(cached[4]))
            sdk_omissions.update(dict(cached[5]))
            pad_witnesses.restore(cached[6])
            tracker.null_cost_keys.update(dict(cached[7]))
            tracker.null_cost_lines = None if cached[8] is None else Counter(dict(cached[8]))
            if cached[9]:
                coverage['unterminatedTailV1'] = dict(cached[9])
            compacted_tails = cached[10]
            if cached[11]:
                coverage['appendTailV1'] = dict(cached[11])
            tracker.unbound_cost = cached
            reused = True
    with (nullcontext(None) if reused else z.open(cost_member)) as stream:
        number = 0
        # An append recovery receipt binds only the preceding physical line.
        # Hold one bounded lookahead, not the full cost member.
        following = stream.readline(1024**2 + 1) if stream is not None else b''
        while following:
            line = following
            if fingerprint is not None:
                fingerprint.update(line)
            number += 1
            if len(line) > 1024**2:
                raise ValueError('oversize Host cost row')
            following = stream.readline(1024**2 + 1)
            if cost_append_separator(line, following):
                tail = coverage.setdefault('appendTailV1',dict(rows=0,firstLine=number))
                tail['rows'] += 1
                tail['lastLine'] = number
                continue
            # HostCostLog writes the body and LF separately. Even a complete
            # JSON object at EOF is not a confirmed line until the LF exists.
            if not line.endswith(b'\n'):
                try:
                    syntax = 'object' if isinstance(field_json(line), dict) else 'non-object'
                except (ValueError, RecursionError):
                    syntax = 'invalid-json'
                coverage['unterminatedTailV1'] = dict(line=number, byteOffset=cost_member.file_size-len(line),
                    byteLength=len(line), rawLineSha256=hashlib.sha256(line).hexdigest(), syntax=syntax)
                continue
            try:
                row = field_json(line)
            except (ValueError, RecursionError):
                issue('invalid-json')
                continue
            if not isinstance(row, dict):
                issue('non-object')
                continue
            # Only a partial-source begin can introduce a known synthetic
            # separator. Keep normal scans streaming. Validate all candidate
            # marker spans once against this already size-checked member.
            if (compacted_tails is None and row.get('event')=='log-retention-begin'
                    and row.get('sourceEndedWithNewline') is False):
                from ai_log_reader import cost_compacted_tail_lines
                compacted_tails = tuple(sorted(cost_compacted_tail_lines(z.read(cost_member))))
            if compacted_tails and number in compacted_tails:
                continue
            pad_witnesses.observe(row, number)
            if omission := msi_pad_sdk_omission(row):
                sdk_omissions[omission] += 1
            key = tuple(row.get(k) for k in ('runId', 'hostInstanceId', 'epoch', 'powerGeneration'))
            if any(isinstance(v, (list, dict)) for v in key):
                issue('invalid-host-key')
                continue
            if type(row.get('windowMs')) is int and row['windowMs']>0 and type(row.get('t')) is int:
                qualified = (key in expected and positive_u64(key[2]) and positive_u64(key[3])
                             and valid_process_identity(row.get('writerPid'), row.get('writerBirthFileTime')))
                reason = _pad_cost_payload(row)
                if tracker is not None and reason == 'null-unknown':
                    context = _cost_context_key(*key)
                    if (context is None or not valid_process_identity(row.get('writerPid'),row.get('writerBirthFileTime'))
                            or (context not in tracker.null_cost_keys and len(tracker.null_cost_keys) >= tracker.limit)
                            or (msi_cost_deferred_window_identity(row) or {}).get('state') != 'reported-same-row-identity'):
                        context = None
                    tracker.observe_null_cost(context,line)
                if qualified and reason in ('other-persona','no-persona'):
                    reason = 'binding-conflict'
                (bound if qualified and reason!='invalid-window' else unbound)[reason] += 1
            if key not in expected:
                continue
            record = row.get('steamDeckPadSubmissions')
            if record is not None and not isinstance(record, dict):
                issue('invalid-submissions')
                continue
            if not record or record.get('Version') != 1:
                continue
            if 'padSelectionV1' in row and _pad_cost_payload(row) != 'object':
                issue('contradictory-pad-selection')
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
                                tuple((v['line'], v['reason']) for v in examples), tuple(unbound.items()), tuple(sdk_omissions.items()),
                                pad_witnesses.freeze(), tuple(tracker.null_cost_keys.items()),
                                None if tracker.null_cost_lines is None else tuple(tracker.null_cost_lines.items()),
                                tuple(coverage.get('unterminatedTailV1', {}).items()), compacted_tails,
                                tuple(coverage.get('appendTailV1', {}).items()))
    if compacted_tails:
        coverage['compactionTailLinesV1'] = list(compacted_tails)
    if pad_witnesses.slots:
        coverage['padWitnessesV1'] = pad_witnesses.report()
    if sdk_omissions:
        coverage['padSdkOmissionV1'] = dict(rowsByState=dict(sdk_omissions),
            scope='Physical Host cost rows, not bound to an SDK session. Separate from producer selection and input loss.')
    coverage['padPayloadV1'] = dict(boundDeckWindows=dict(bound), otherOrUnverifiedWindows=dict(unbound),
        scope='LF-complete physical cost rows, including overlaps. Only SDK-bound Deck keys with writer identity are separated. '
              'Producer selection precedes worker flag read. Not submission counts, delivery or input loss.')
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


def rtss_input_clock(report,op):
    # Both receipts use GetTickCount64. The RTSS cache has no power
    # generation, so compare labels only, never attribute a request to wake.
    snap=report.get('rtssExportSnapshot',{})
    gap=snap.get('exportStartMinusReplyMs')
    if type(gap) is not int:
        return
    if snap.get('saveClaim')!='saved' or snap.get('stageCopy')!='sizesMatch':
        return
    sleep=report.get('sleepInputReceipts',{})
    if sleep.get('status')!='scanned':
        return
    start=export_number(op['startedTickMs'])
    reply=start-gap
    rows=[p for p in sleep.get('pairs',[]) if p.get('writer')=='exporter'
          and type(p.get('inputJournalTickMs')) is int and 0<p['inputJournalTickMs']<=start]
    if not rows or not 0<reply<=start:
        return
    latest=max(p['inputJournalTickMs'] for p in rows)
    matches=[p for p in rows if p['inputJournalTickMs']==latest]
    if len(matches)!=1:
        return
    pair=matches[0]
    clock=dict(scope='latest retained exporter input journal at export start; no RTSS wake binding',
               replyMinusJournalMs=reply-latest,journalGeneration=pair['powerGeneration'])
    ready=pair.get('sharedReady',{})
    for key,label in [('journalOffsetMs','replyMinusReadyJournalMs'),('commitOffsetMs','replyMinusReadyCommitMs')]:
        offset=ready.get(key)
        if type(offset) is int and 0<=offset<=start-latest:
            clock[label]=reply-latest-offset
    healthy=pair.get('producerJournalOffsetsMs',{}).get('healthy',{}).get('first')
    if type(healthy) is int and 0<=healthy<=start-latest:
        clock['replyMinusFirstRetainedHealthyMs']=reply-latest-healthy
    snap['inputClockComparison']=clock


def power_deadline_context(view):
    # Windows-query diagnostics only. Nested timings overlap. Neither an
    # empty pipe nor a signalled root proves a cause or complete cleanup.
    context=dict(allResourcesReturnedProven=False)
    for key,state,fields in (
        ('commandCaptureDeadlineWait','reported-wait-timeout-count',('waitTimeoutCount',)),
        ('commandCaptureDeadlineWaitTiming','reported-wait-timeout-elapsed',('waitTimeoutElapsedMs',)),
        ('deadlineRetryPolicy','reported',('deadlineStreak','cooldownMs')),
        ('deadlineReportPath','reported-attribute-lookup',('state','bytes')),
        ('commandCaptureFinalization','reported-post-capture-api-returns',('jobTerminationAccepted','rootWaitResult')),
        ('deadlineJobAccounting','reported-job-accounting',('activeProcesses','totalProcesses')),
        ('deadlinePostWaitJobAccounting','reported-post-wait-job-accounting',('activeProcesses','totalProcesses'))):
        evidence=view.get(key,{})
        data=evidence.get('reported',{})
        if evidence.get('state')!=state or data.get('available') is False:
            continue
        selected={field:data[field] for field in fields if field in data and data[field] is not None}
        if selected:
            context[key]=selected
    boundary=view.get('currentDeadlineOutputBoundaryV1',{})
    if boundary:
        context['output']={key:boundary[key] for key in ('loopPipe','returnedBuffer','returnedBufferBytes') if key in boundary}
    timing=view.get('currentDeadlineTiming',{})
    if timing.get('state')=='reported-completed-phases':
        context['captureLoopMs']=timing['captureLoopMs']
    return context


def power_query_basis(view,diagnostic,av,op):
    # No inference of launch mode from device family or today's source.
    # Keep the validated running marker separate from any on-disk hashes.
    from log_lane_audit import running_native_record
    basis={}
    if 'schema' in op:
        marker=running_native_record(av,op).get('reportedCompiledMarker')
        if marker:
            basis['reportedCompiledMarker']=marker
    history=view.get('reportHistoryScope',{})
    if history.get('state')=='reported-history-days':
        basis['historyDays']=history['reported']['days']
    if diagnostic.get('queryLaunchMode') in ('no-window','detached-process'):
        basis['launchMode']=diagnostic['queryLaunchMode']
    phases=view.get('queryPhaseElapsedMs',{})
    if phases.get('state')=='reported-completed-phases':
        basis['phaseMs']={k:v for k,v in phases['reported'].items()
                          if k in ('preparation','captureCall','setupThroughResume','captureLoop','reportFileRead')}
    return basis


def power_report_prefix(head,size):
    # Mirror sleep_export_diagnostics.h::xmlPrefix for a bounded prefix.
    # Do not parse XML, resolve entities, or expose any report text.
    import re
    if head.startswith((b'\xff\xfe',b'\xfe\xff')):
        if size%2:
            return 'invalid'
        little=head[:2]==b'\xff\xfe'
        body=head[2:]
        # Convert only ASCII code units; a nonzero high byte cannot be
        # whitespace or part of the Native opening token.
        lo,hi=(body[::2],body[1::2]) if little else (body[1::2],body[::2])
        text=bytes(v if not h else 255 for v,h in zip(lo,hi))
    else:
        text=head.removeprefix(b'\xef\xbb\xbf')
    text=text.lstrip(b' \t\r\n')
    if re.match(rb'<(?:[A-Za-z_:]|\?xml[ \t\r\n?])',text):
        return 'matched'
    if len(head)<size and b'<?xml'.startswith(text):
        return 'prefixBudgetReached'
    return 'invalid'


def power_history_header(head,days):
    # Recognize only the bounded UTF-8 SleepStudy header. No XML parser,
    # entity processing, stylesheet loading, host names or trace bodies.
    import re
    result=dict(state='unrecognized',sessionCoverageProven=False)
    if len(head)>4096:
        return result
    prefix=head.removeprefix(b'\xef\xbb\xbf').partition(b'</ReportInformation>')
    if not prefix[1]:
        return result
    header=prefix[0]
    opening=re.match(
        rb'\s*<\?xml version="1\.0" encoding="utf-8"\?>\s*'
        rb'(?:<\?xml-stylesheet [^<>?]{1,512}\?>\s*)?'
        rb'<SleepStudy xmlns="http://schemas\.microsoft\.com/sleepstudy/2012">\s*'
        rb'<ReportInformation>\s*',header)
    if not opening:
        return result
    fields={}
    pos=opening.end()
    while pos<len(header):
        item=re.compile(rb'<([A-Za-z]{1,32})>([^<>&]{0,96})</\1>\s*').match(header,pos)
        if not item or item[1] in fields or len(fields)>=16:
            return result
        fields[item[1]]=item[2]
        pos=item.end()
    if fields.get(b'ReportDuration') not in (b'1',b'2',b'3'):
        return result
    try:
        def utc(key):
            value=fields[key]
            if not re.fullmatch(rb'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ',value):
                raise ValueError()
            return datetime.fromisoformat(value.decode('ascii'))
        delta=utc(b'ScanTime')-utc(b'ReportStartTime')
    except (ValueError,KeyError):
        return result
    span=int(fields[b'ReportDuration'])
    # ScanTime may follow the start of collection. Preserve the exact
    # difference instead of assuming an exact multiple of 24 hours.
    seconds=int(delta.total_seconds())
    if seconds<=0:
        return dict(result,state='timestampOrderConflict')
    state='requestedDaysUnknown' if type(days) is not int or not 1<=days<=3 else (
        'matchesRequestedDays' if days==span else 'requestedDaysConflict')
    return dict(result,state=state,reportedDays=span,spanMinusDeclaredSeconds=seconds-86400*span)


def power_report_member(z,name,diagnostic,available):
    # Only stream a uniquely named, size-matched entry within the read cap.
    from ai_log_reader import unique_export_member
    xml=name[:-5]+'.xml'
    present=any(i.filename.casefold()==xml.casefold() for i in z.infolist())
    if not available:
        return dict(state='unexpectedMember',contentsVerified=False) if present else None
    count=diagnostic.get('reportBytes')
    limit=diagnostic.get('maxReportBytes')
    if (diagnostic.get('reportFile')!=xml or type(count) is not int or type(limit) is not int
            or not 0<count<=limit<=LOG_MEMBER_LIMIT
            or diagnostic.get('reportValidation')!='encoding-and-xml-prefix-only'):
        return dict(state='invalidClaim',contentsVerified=False)
    if not present:
        return dict(state='missing',contentsVerified=False)
    if not unique_export_member(z.infolist(),xml):
        return dict(state='ambiguous',contentsVerified=False)
    try:
        entry=checked_member(z,xml)
    except ValueError:
        return dict(state='invalidMetadata',contentsVerified=False)
    if entry.file_size!=count:
        return dict(state='sizeMismatch',contentsVerified=False)
    try:
        with z.open(entry) as stream:
            head=stream.read(4096)
            total=len(head)
            while block:=stream.read(64*1024):
                total+=len(block)
                if total>count:
                    return dict(state='sizeMismatch',contentsVerified=False)
    except (BadZipFile,CompressionError,EOFError,NotImplementedError):
        return dict(state='streamInvalid',contentsVerified=False)
    if total!=count:
        return dict(state='sizeMismatch',contentsVerified=False)
    return dict(state='sizeMatched',bytes=count,crcChecked=True,
                nativePrefix=power_report_prefix(head,count),contentsVerified=False,
                historyHeader=power_history_header(head,diagnostic.get('historyDays')))


def windows_power_snapshot(z,op,receipts=None):
    # Export diagnostics are not wake events. Never parse XML or run powercfg.
    from log_lane_audit import (WINDOWS_POWER_RECEIPT_MEMBER,MAX_WINDOWS_POWER_RECEIPT_BYTES,
        windows_power_receipt_evidence,windows_export_query_record)
    from ai_log_reader import unique_export_member
    result=dict(state='missing',wakeCauseProven=False)
    names=[n for n in z.namelist() if WINDOWS_POWER_RECEIPT_MEMBER.fullmatch(n.lower())]
    if len(names)>1:
        return dict(result,state='ambiguous')
    try:
        state,av=(receipts or _export_receipts(z))('log-export-availability.json')
        if state!='read' or not same_typed_evidence(av.get('exportOperation'),op):
            return dict(result,state='unbound') if names else result
        diagnostic=av.get('windowsSleepDiagnostics')
        if not names:
            # Suppression intentionally emits no new query report. Validate
            # the operation-bound availability copy, never count the old timeout.
            if (isinstance(diagnostic,dict) and diagnostic.get('schema')=='ymcc.sleep-export-diagnostics.v1'
                    and diagnostic.get('diagnostic')=='WindowsSystemPowerReport'
                    and diagnostic.get('querySuppressed') is True):
                view=windows_export_query_record(av)
                previous=view['recentDeadline']
                if (view['state']!='reported' or view['fieldIssues']
                        or diagnostic.get('diagnosticOnly') is not True
                        or diagnostic.get('powerActionAuthorized') is not False
                        or diagnostic.get('sleepSuccessWitness') is not False
                        or diagnostic.get('selectedSessionInReportVerified') is not False
                        or diagnostic['recentDeadline'].get('scope')!='previous-query-only;not-a-current-query-or-report'):
                    return dict(result,state='invalidFields')
                return dict(result,state='cooldownSkipped',queryAttempts=0,
                            cooldownMs=previous['cooldownMs'],retryAfterMs=previous['retryAfterMs'])
            return dict(result,state='noRootReceipt') if 'windowsSleepDiagnostics' in av else result
        name=names[0]
        if not WINDOWS_POWER_RECEIPT_MEMBER.fullmatch(name) or not unique_export_member(z.infolist(),name):
            return dict(result,state='ambiguous')
        entry=checked_member(z,name)
        if entry.file_size>MAX_WINDOWS_POWER_RECEIPT_BYTES:
            return dict(result,state='overBudget')
        copies=windows_power_receipt_evidence(1,(name,z.read(entry)),av,dict(status='selected'))
        if copies['state']!='copies-agree':
            return dict(result,state='unverifiedCopies')
        view=windows_export_query_record(av)
        reported,query=view['reported'],view['query']
        if view['fieldIssues']:
            return dict(result,state='invalidFields')
        if view['state']=='reported-skipped-by-request':
            return dict(result,state='skipped')
        if view['state']!='reported':
            return dict(result,state='unverified')
        if diagnostic.get('querySuppressed') is True or 'recentDeadline' in diagnostic:
            return dict(result,state='invalidFields')
        result['state']='matchingReceipts'
        basis=power_query_basis(view,diagnostic,av,op)
        if basis:
            result['queryBasis']=basis
        if (reported.get('status')=='AVAILABLE' and reported.get('reportAvailable') is True
                and reported.get('reason')=='diagnostic-report-available' and reported.get('queryAttempts')==1
                and query.get('ran') is True and query.get('completion')=='child-exit'
                and query.get('exitCode')==0 and query.get('win32Error')==0 and 'elapsedMs' in query):
            return dict(result,state='reportAvailabilityClaimed',elapsedMs=query['elapsedMs'],
                        archiveReport=power_report_member(z,name,diagnostic,True))
        if reported.get('reportAvailable') is False:
            unexpected=power_report_member(z,name,diagnostic,False)
            if unexpected:
                result['archiveReport']=unexpected
        if (query.get('ran') is True and query.get('completion')=='deadline'
                and query.get('exitCode')==1460 and reported.get('reportAvailable') is False
                and reported.get('status')=='UNKNOWN' and reported.get('reason')=='query-not-completed-successfully'
                and reported.get('queryAttempts')==1 and reported.get('timeoutMs',0)>0
                and query.get('elapsedMs',-1)>=reported['timeoutMs']):
            result.update(state='queryDeadline',timeoutMs=reported['timeoutMs'],elapsedMs=query['elapsedMs'],
                          context=power_deadline_context(view))
        return result
    except (ValueError,TypeError,KeyError,OverflowError,RecursionError,BadZipFile,CompressionError,EOFError):
        return dict(result,state='unreadable')


def rtss_field_snapshot(z,op,receipts=None):
    # Export-scoped labels only. No live FPS assertion, wake attribution,
    # raw profile content, file paths, or unbounded diagnostic payloads.
    from ai_log_reader import unique_export_member
    from log_lane_audit import RTSS_CONFIG_EXPORT as name, rtss_config_export_evidence
    summary=dict(state='missing',effectiveLimit='not-verified')
    present=any(i.filename.casefold()==name for i in z.infolist())
    if present and not unique_export_member(z.infolist(),name):
        summary['state']='invalid'
        return summary
    # Compare only the export's own save claim and staged lengths. Even
    # matching lengths do not authenticate the bytes or establish live FPS.
    read=receipts or _export_receipts(z)
    try:
        state,availability=read('log-export-availability.json')
        saved='missing'
        if state=='read':
            claim=availability.get('rtssConfigurationEvidence')
            if not same_typed_evidence(availability.get('exportOperation'),op):
                saved='unbound'
            elif 'rtssConfigurationEvidence' in availability:
                if not isinstance(claim,dict) or claim.get('file')!=name or type(claim.get('saved')) is not bool:
                    saved='invalid'
                else:
                    saved='saved' if claim['saved'] else 'notSaved'
        elif state!='missing':
            saved='invalid'
        copy=return_copy_sizes(z,read,op,{name:'archived'} if present else {})
        stage=copy.get('members',{}).get(name,copy['status'])
    except (ValueError,TypeError,RecursionError,OverflowError,BadZipFile,CompressionError,EOFError):
        summary['state']='invalidReceipts'
        return summary
    summary.update(saveClaim=saved,stageCopy=stage)
    if (saved in ('invalid','unbound') or (saved=='saved' and not present)
            or (saved=='notSaved' and present)
            or stage not in ('sizesMatch','missing','missingReceipt','stageMatchesCopyUnconfirmed','noComparableMember')):
        summary['state']='receiptConflict'
        return summary
    if not present:
        return summary
    summary['state']='invalid'
    try:
        data=field_json(member(z,name))
        if not isinstance(data,dict):
            return summary
        view=rtss_config_export_evidence(data,export_operation=op)
    except (KeyError,ValueError,TypeError,OverflowError,RecursionError,BadZipFile,CompressionError,EOFError):
        return summary
    summary['state']=view['state']
    if view['state'] not in ('observed','directory-unregistered','invalid-registered-path'):
        return summary
    observation=view['frameLimitObservation']
    summary['dispatch']=observation['dedicatedDispatch']
    summary['savedProfile']=observation['savedProfile']
    for file in view.get('files',[]):
        if file['entry']=='Profiles/Config':
            summary['sharedVisibility']=file.get('sharedOsdVisibility','unverified')
        if file['entry']=='Profiles/Global' and 'savedFrameLimitFields' in file:
            summary['saved']=file['savedFrameLimitFields']
    if 'latestFrameLimitReply' in view:
        reply=view['latestFrameLimitReply']
        summary['request']={k:reply[k] for k in ('requestedFrameLimitFps','ok','frameLimitUiRefreshed','frameLimitUiNotificationCompleted') if k in reply}
        # Absent flags do not prove that RTSS repainted or applied a limit.
        summary['replyVsExportStart']=view['frameLimitReplyExportStartV1']['state']
        summary['exportStartMinusReplyMs']=view['frameLimitReplyExportStartV1']['exportStartTickMinusReplyTickMs']
        context=view.get('frameLimitReplyClockContextV1',{}).get('replies',{}).get('dedicated')
        if context:
            summary['replyVsCapture']=context['state']
    if 'frameLimitSavedRequestComparisonV1' in view:
        summary['comparison']=view['frameLimitSavedRequestComparisonV1']['state']
    return summary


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


def inspect(z, seen, prior, monitor_only=None, *, win5=False, sdk_replay=False, identity=None, host_history=None, planned_hosts=None, unmatched=None, return_observation=None, pm_context=None):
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
    deck_drains={}
    deck_aborts={}
    deck_retained={} if return_observation is not None else None
    close_evidence={}
    sleep_pairs={}
    sleep_joins={}
    sleep_summary=sleep_input_receipts(z,writer,sleep_pairs,sleep_joins)
    renderer_records={} if sleep_summary['status']=='scanned' else {None:None}
    gap_records={} if sleep_summary['status'] in ('scanned','partial-limit') else {None:None}
    failures, decisions = recovery_history(z, writer, mouse, isolation, notifications,deck_drains,sleep_joins,
                                          renderer_records,gap_records,deck_aborts=deck_aborts,close_evidence=close_evidence,
                                          deck_retained=deck_retained)
    if return_observation is not None:
        return_observation['deckDrains']=deck_drains
        return_observation['deckAborts']=deck_aborts
        return_observation['deckRetained']=deck_retained
        return_observation['rendererRecords']=renderer_records
        return_observation['wakeGaps']=gap_records
        return_observation['gapWriter']=writer
        return_observation['sleepPairs']=sleep_pairs
    new_decisions = {(*writer, 'recovery', key): value for key, value in decisions.items()
                     if (*writer, 'recovery', key) not in seen}
    fresh_failures = {(*writer, 'hwinfo-failure', json.dumps(row, sort_keys=True)): row for row in failures}
    fresh_failures = {key:row for key,row in fresh_failures.items() if key not in seen}
    interval_keys = {}
    archive_receipts=_export_receipts(z)
    recovery = dict(virtualReturnArchive=return_archive_summary(z,archive_receipts,op,observation=return_observation),
                    exportHwinfoFailures=failures, newHwinfoFailures=list(fresh_failures.values()),
                    newRecoveryDecisions=list(new_decisions.values()),
                    windowsPowerReport=windows_power_snapshot(z,op,archive_receipts),
                    sleepInputReceipts=sleep_summary,rtssExportSnapshot=rtss_field_snapshot(z,op,archive_receipts),
                    exportResumeWindows=resume_windows(notifications, decisions.values()),
                    exportDeckCloseEvidenceV1=dict(byWriter=close_evidence,
                        scope='Decoded Neptune closed rows in retained lifecycle members, before replay deduplication. '
                              'Matched means adjacent cancel and drain with matching close generation. '
                              'Standalone means no qualifying adjacent pair, not failed cancellation or loss. '
                              'Incomplete prefixes are separate physical counts per cancel or drain stage: '
                              'memberEnd, incompatible recognized row, adjacent same-generation retained notice by reason, '
                              'or interrupted by another row. Retained is not completion or a closed handle. '
                              'Next row need not share the writer. No cross-member joins or failure inference. '
                              'Cancel prefixes identify sent or notFound1168, never a predicted terminal result. '
                              'retainedTerminalV1 counts adjacent cancel, retained, drain and generation-marked close '
                              'with matching writer, power and read generation. Overlaps standalone and prefix counts; '
                              'not additional reads or a unique handle identity. '
                              'First location follows physical LF scan order, not event time. SHA includes '
                              'the original terminator if present. A decoded final fragment is marked lfTerminated=false.'),
                    exportDeckCancelSentDrain995Adjacent=dict(
                        counts=Counter(v for k,v in deck_aborts.items() if k is not None),
                        truncated=None in deck_aborts,
                        scope='Adjacent cancel sent, terminal error 995 with zero discarded bytes, then closed. '
                              'Close generation checked when present. Not device failure, sleep causality or a count of unique reads.'),
                    exportDeckCancel1168Drain65Adjacent=dict(counts=Counter(v for k,v in deck_drains.items() if k is not None),
                                                            truncated=None in deck_drains),
                    exportRecoveryIntervals=recovery_intervals(decisions.values(), failures,
                        writer=writer, seen=seen, additions=interval_keys))
    if monitor_only:
        report = dict(version=manifest['appVersion'], export=op['id'], device=device, board=machine.get('board'),
                      fpsHistory=fps_history(z, writer, snap, prior, recovery['exportRecoveryIntervals'], recovery['exportResumeWindows'], op, receipts=archive_receipts, pm_context=pm_context, sleep_joins=sleep_joins), **recovery)
        rtss_input_clock(report,op)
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
    page_records={} if sleep_summary['status'] in ('scanned','partial-limit') and 'exporter' not in sleep_summary.get('truncatedRoles',()) else {None:None}
    witnesses={}
    candidates={} if return_observation is not None else None
    resume_navigation(z,writer,sleep_joins,page_records,witnesses=witnesses,candidates=candidates)
    if witnesses:
        recovery['resumePageWitnessesV1']=dict(**witnesses,
            scope='First retained exporter example per action and outcome, up to 16; up to two physical '
                  'rows per stage. Hash includes original line ending. Not event order, visible focus or sleep causality.')
    if return_observation is not None:
        return_observation['pageRecords']=page_records
        return_observation['pageCandidates']=candidates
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
    receipts=archive_receipts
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
    if unmatched is None:
        unmatched = UnmatchedHostRows()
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
    if unmatched.null_cost_keys:
        report['padCostSnapshots']['coverage']['nullCostSignalContextV1'] = unmatched.null_cost_context()
    report['padCounterEvidence'] = pad_counter_evidence(flow, report['hostWindows'])
    # Check the remaining archive evidence before launching any private SDK
    # work. Keep FPS rows provisional until the SDK batch also succeeds.
    pending_fps = {}
    activity_coverage={}
    report['exportActivityTimeOverlapOnly'] = observed_activity(z, writer, sticks, export_tick=end,coverage=activity_coverage)
    report['nativeActivityCoverageV1']=activity_coverage
    report['fpsHistory'] = fps_history(z, writer, snap, prior, recovery['exportRecoveryIntervals'], recovery['exportResumeWindows'], op, pending=pending_fps, receipts=receipts, pm_context=pm_context, sleep_joins=sleep_joins)
    rtss_input_clock(report,op)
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


def export_stamp(stream):
    info = os.fstat(stream.fileno())
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns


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
        stamp = export_stamp(stream) if owned else None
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
            archive.source_stamp = stamp
            try:
                yield archive
            finally:
                # Even a parse failure may have touched shared replay history.
                if owned:
                    try:
                        unchanged = export_stamp(stream) == stamp
                    except OSError:
                        unchanged = False
                    if not unchanged:
                        raise RuntimeError('EXPORT_CHANGED_DURING_REPLAY')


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


# This is a deduplication budget, not an export admission limit. If the
# archive is growing, too large or unreadable, keep it for ordinary replay.
MAX_DEDUP_BYTES = 128 * 1024**2


def export_path_stamp(path):
    if isinstance(path,Path):
        checked_log_path(path)
    info=path.stat()
    return (getattr(info,'st_dev',None),getattr(info,'st_ino',None),
            info.st_size,getattr(info,'st_mtime_ns',None))


def stable_export_digest(path,size,*,with_stamp=False,edges_only=False):
    if isinstance(path,Path):
        checked_log_path(path)
    with path.open('rb') as stream:
        before=export_stamp(stream) if isinstance(path,Path) else export_path_stamp(path)
        if before[2]!=size:
            raise OSError('export size changed before comparison')
        remaining=size
        digest=hashlib.sha256()
        if edges_only and size>128*1024:
            head=stream.read(64*1024)
            if len(head)!=64*1024:
                raise OSError('short export prefix')
            digest.update(head)
            remaining=64*1024
            stream.seek(size-remaining)
        while remaining:
            chunk=stream.read(min(remaining,256*1024))
            if not chunk:
                raise OSError('export shortened during comparison')
            digest.update(chunk)
            remaining-=len(chunk)
        if stream.read(1) or (isinstance(path,Path) and before!=export_stamp(stream)) or before!=export_path_stamp(path):
            raise OSError('export changed during comparison')
        return (digest.digest(),before) if with_stamp else digest.digest()


def latest_exports(paths, limit=None):
    # Only hash same-size candidates. Preserve unreadable inputs for replay's rejection report.
    kept, sizes, digests, edges = [], {}, {}, {}
    for path in sorted(paths, key=export_order, reverse=True):
        if limit is not None and len(kept) >= limit:
            break
        try:
            if isinstance(path, Path):
                checked_log_path(path)
            size = path.stat().st_size
            if size>MAX_DEDUP_BYTES:
                kept.append(path)
                continue
            if size in sizes:
                # A different prefix or trailer rules out equality cheaply.
                # Never discard a ZIP without the full stable comparison below.
                first=sizes[size]
                bucket=(size,None)
                if size>=1024**2:
                    if size not in edges:
                        edges[size]={}
                        try:
                            edges[size][stable_export_digest(first,size,edges_only=True)]=first
                        except OSError:
                            pass
                    edge=stable_export_digest(path,size,edges_only=True)
                    if edge not in edges[size]:
                        edges[size][edge]=path
                        kept.append(path)
                        continue
                    first=edges[size][edge]
                    bucket=(size,edge)
                if bucket not in digests:
                    digests[bucket] = {}
                    try:
                        digest,stamp=stable_export_digest(first,size,with_stamp=True)
                        digests[bucket][digest]=(first,stamp)
                    except OSError:
                        # Keep the unreadable first path for rejection, but
                        # still compare every readable candidate in its bucket.
                        pass
                digest,stamp=stable_export_digest(path,size,with_stamp=True)
                previous=digests[bucket].get(digest)
                if previous:
                    # The winning path can be replaced while a later ZIP is
                    # hashing. Never discard the surviving copy on stale evidence.
                    winner,prior=previous
                    try:
                        if export_path_stamp(winner)==prior and export_path_stamp(path)==stamp:
                            continue
                    except OSError:
                        pass
                digests[bucket][digest]=(path,stamp)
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
    if isinstance(error, RuntimeError) and str(error)=='EXPORT_CHANGED_DURING_REPLAY':
        report.update(reason=str(error), batchStopped=True)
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


def timer_serial_tail(row,group,counts):
    """Strict single-thread BUS witness, not an estimate from callback frequency."""
    trace=row['snapshot'].get('trace')
    events=trace.get('recent') if isinstance(trace,dict) else None
    if not isinstance(events,list) or not 2<=len(events)<=64 or not positive_u64(counts.get('ordinal')):
        return None
    thread=last_tick=last_bus=None
    pairs=0
    for i,r in enumerate(events):
        if (not isinstance(r,dict) or not all(positive_u64(r.get(k)) for k in
                ('threadId','ordinal','entryOrdinal','timerId','eventHandle','powerGeneration','nowMs','entryMs'))
                or r['ordinal']!=counts['ordinal']-len(events)+1+i or r['powerGeneration']!=row['powerGeneration']
                or r['timerId']!=group['timerId'] or r['eventHandle']!=group['eventHandle']
                or r.get('clockRollback') is not False or r.get('stopObserved') is not False
                or type(r.get('outcome')) is not int or type(r.get('busOrdinal')) is not int
                or (thread is not None and (r['threadId']!=thread or r['nowMs']<last_tick))):
            return None
        thread,last_tick=r['threadId'],r['nowMs']
        if r.get('type')=='entry':
            if (r['entryOrdinal']!=r['ordinal'] or r['entryMs']!=last_tick or r['outcome'] or r['busOrdinal']
                    or (i and events[i-1]['type']!='exit')):
                return None
        elif r.get('type')=='exit':
            if (r['outcome']!=1 or not positive_u64(r['busOrdinal']) or r.get('matchedEntry') is not True
                    or r.get('durationKnown') is not True or type(r.get('durationMs')) is not int
                    or r['entryMs']>last_tick or last_tick-r['entryMs']!=r['durationMs']
                    or r['entryOrdinal']+1!=r['ordinal'] or (last_bus is not None and r['busOrdinal']!=last_bus+1)):
                return None
            last_bus=r['busOrdinal']
            if i:
                if events[i-1]['type']!='entry' or events[i-1]['nowMs']!=r['entryMs']:
                    return None
                pairs+=1
        else:
            return None
    if not pairs or last_tick>row['capturedTick']:
        return None
    return dict(threadId=thread,completePairs=pairs,lastBusOrdinal=last_bus,
                retainedSpanMs=last_tick-events[0]['nowMs'],lastEventAgeMs=row['capturedTick']-last_tick)


def timer_anomaly_delta(e,end):
    """Two retained WinMM counter snapshots, not a continuous callback trace."""
    unknown={'status':'notComparable'}
    def uint(n):
        return type(n) is int and 0<=n<2**64
    if not isinstance(e,dict) or not uint(e.get('version')) or e['version']!=1 or e.get('anomalySnapshotKnown') is not True:
        return unknown
    count=e.get('anomalyCaptureCount')
    if not uint(count) or not uint(e.get('anomalyCaptureDrops')) or e['anomalyCaptureDrops']:
        return unknown
    if count<2:
        return dict(status='insufficientSnapshots',captureCount=count)
    retained=e.get('retainedAnomalies')
    if not isinstance(retained,dict):
        return unknown
    fields=('entered','exited','busCalled','coalesced','busySkip','stopReturn','exceptionOrUnknown','matchedLeaves')
    pair=[]
    for role in ('first','latest'):
        row=retained.get(role)
        if not isinstance(row,dict) or not all(positive_u64(row.get(k)) for k in ('powerGeneration','capturedTick','windowMs','busTicks')):
            return unknown
        snap=row.get('snapshot')
        if (not isinstance(snap,dict) or not uint(snap.get('schema')) or snap['schema']!=1
                or snap.get('known') is not True or snap.get('accountingComplete') is not True):
            return unknown
        drops=snap.get('drops')
        groups=snap.get('groups')
        counts=snap.get('counts')
        if (not isinstance(drops,dict) or not {'createResult','enter','killResult','leave','ownerBegin','snapshot','summary'}<=drops.keys()
                or any(not uint(v) or v for v in drops.values()) or not isinstance(counts,dict)
                or not isinstance(groups,list) or len(groups)!=1 or not isinstance(groups[0],dict)):
            return unknown
        g=groups[0]
        if (g.get('inFlightKnown') is not True or not all(positive_u64(g.get(k)) for k in ('timerId','eventHandle'))
                or not all(uint(counts.get(k)) for k in ('clockRollbacks','ownerBegins','createResults','killResults','groupCapacityDrop'))
                or counts['clockRollbacks'] or counts['groupCapacityDrop']
                or not all(uint(g.get(k)) and uint(counts.get(k)) and g[k]==counts[k] for k in fields+('inFlight','unmatchedLeaves'))
                or g['unmatchedLeaves'] or g['entered']!=g['exited']+g['inFlight'] or g['exited']!=g['matchedLeaves']
                or g['exited']!=sum(g[k] for k in fields[2:-1])):
            return unknown
        pair.append((row,g,counts))
    (a,x,c),(b,y,d)=pair
    if (a['powerGeneration']!=b['powerGeneration'] or a['capturedTick']>=b['capturedTick']
            or any(c[k]!=d[k] for k in ('ownerBegins','createResults','killResults'))
            or any(x[k]!=y[k] for k in ('timerId','eventHandle','inFlight')) or any(y[k]<x[k] for k in fields)):
        return unknown
    tails=[timer_serial_tail(*p) for p in pair]
    serial=None
    if all(tails):
        first,last=tails
        serial=dict(first=first,latest=last,sameThreadId=first['threadId']==last['threadId'],
            ordinalDeltaMatchesCalls=last['lastBusOrdinal']-first['lastBusOrdinal']==y['busCalled']-x['busCalled'],
            continuousTraceProven=False)
    return dict(status='observed',captureCount=count,powerGeneration=a['powerGeneration'],
        serialBusTailsV1=serial,
        firstWindow=[a['busTicks'],a['windowMs']],lastWindow=[b['busTicks'],b['windowMs']],
        spanMs=b['capturedTick']-a['capturedTick'],firstDeltaMs=a['capturedTick']-end,lastDeltaMs=b['capturedTick']-end,
        counters={k:y[k]-x[k] for k in fields},ownerBindingProven=False,
        scope='Retained first/latest, same observed timer/event. May cross export start; not a per-window count, hardware rate or credit trace.')


def timer_manifest_slice(z,end):
    raw=None
    for line in member_lines(z,'YeManCC-export-manifest.txt'):
        if line.startswith('inputTimerEvidence='):
            if raw is not None or len(line)>512*1024:
                return {'status':'notComparable'}
            raw=line.partition('=')[2]
    if raw is None:
        return None
    try:
        return timer_anomaly_delta(field_json(raw),end)
    except (ValueError,RecursionError,OverflowError):
        return {'status':'notComparable'}


class TimerWindowCheck:
    """Cross-check legacy untimed rows without assigning them export timestamps."""
    def __init__(self,timer):
        self.timer=timer
        self.starts=self.ends=self.rows=self.ticks=self.ms=self.outside=0
        self.member=None
        self.broken=False

    def add(self,name,row):
        t=self.timer
        ticks,ms,gen,flags=(row.get(k) for k in ('tickCount','windowMs','powerGeneration','rateFlags'))
        valid=(positive_u64(gen) and gen==t['powerGeneration'] and positive_u64(ticks) and positive_u64(ms)
               and 'busRateTickV1' not in row and type(flags) is int and 4<=flags<=7)
        if valid and [ticks,ms]==t['firstWindow']:
            self.starts+=1
            self.member=name
        elif self.starts==1 and not self.ends:
            if not valid or self.member!=name:
                self.broken=True
            else:
                self.rows+=1
                self.ticks+=ticks
                self.ms+=ms
                self.outside+=int(not (1000<=ms<=2000 and ticks>=2*ms))
        if valid and [ticks,ms]==t['lastWindow']:
            self.ends+=1
            if not self.starts:self.broken=True

    def result(self):
        t=self.timer
        if self.broken or self.starts!=1 or self.ends!=1 or self.rows+1!=t['captureCount']:
            return {'status':'notComparable'}
        return dict(status='countsAgree' if self.ticks==t['counters']['busCalled'] else 'countsDiffer',
                    rowsAfterFirstThroughLast=self.rows,tickSum=self.ticks,windowMsSum=self.ms,
                    outsideNumericStormPredicate=self.outside,identityProven=False,
                    scope='Whole member, unique untimed flagged endpoints by generation/count/duration. '
                          'No clock binding, no export-cut attribution; duration and capture clocks differ.')


def bus_export_slice(z,writer,position,previous=None,timer=None):
    """Adjacent same-process sample prefix only. Do not infer device or timer Hz."""
    names=('native-detail.log.1','native-detail.log')
    if not checked_log_group(z,names):
        return None,None
    end,ordinal=position
    comparable=previous and previous[0]==writer and previous[1][0]<end and previous[1][1]<ordinal
    digest=hashlib.sha256()
    check=TimerWindowCheck(timer) if timer and timer.get('status')=='observed' else None
    count=matched=0
    totals=Counter()
    interrupted=Counter()
    severe=Counter()
    untimed_peak=None
    peak=ready_peak=peak_row=None
    for name in names:
        last=None
        if name not in z.namelist():
            continue
        for line in member_lines(z,name):
            if 'input-capture-bus-rate-sample' not in line and '\\u' not in line:
                continue
            row=field_json(line)
            if not isinstance(row,dict) or row.get('event')!='input-capture-bus-rate-sample' or not matches_writer(row,writer,'pid'):
                continue
            raw=line.encode('utf8')
            if check:check.add(name,row)
            digest.update(len(raw).to_bytes(8,'little'))
            digest.update(raw)
            count+=1
            if comparable and count==previous[2] and digest.digest()==previous[3]:
                matched=count
                totals.clear()
                interrupted.clear()
                severe.clear()
                untimed_peak=peak=ready_peak=peak_row=last=None
                continue
            tick,window,ticks=(row.get(k) for k in ('busRateTickV1','windowMs','tickCount'))
            valid_counts=positive_u64(window) and type(ticks) is int and 0<=ticks<2**64
            # Current inputCaptureStormWindow numeric predicate only. Older SD
            # samples have no boot tick; wall time cannot place them at the cut.
            if valid_counts and 'busRateTickV1' not in row:
                totals['untimed']+=1
                if 1000<=window<=2000 and ticks>=2*window:
                    severe['untimed']+=1
                    if untimed_peak is None or ticks>untimed_peak['tickCount']:
                        gen=row.get('powerGeneration')
                        untimed_peak=dict(tickCount=ticks,windowMs=window,
                            powerGeneration=gen if positive_u64(gen) else None,
                            interrupted='windowInterruption' in row)
                last=None
                continue
            if not positive_u64(tick) or not valid_counts:
                totals['invalidOrMissing']+=1
                last=None
                continue
            period='before' if tick<end else 'after' if tick>end else 'boundary'
            totals[period]+=1
            if 1000<=window<=2000 and ticks>=2*window:
                severe[period]+=1
            # Context only: adjacent writer samples in this member, not proof
            # of continuous capture. Never bridge the cut or a removed prefix.
            generation=row.get('powerGeneration')
            phase=row.get('powerLifecycle')
            current=None
            if period=='before' and positive_u64(generation) and phase in ('ready','suspended','suspending','resuming'):
                current=dict(powerGeneration=generation,phase=phase,tickCount=ticks,windowMs=window,
                             deltaMs=tick-end,interrupted='windowInterruption' in row)
                if phase=='ready' and not current['interrupted'] and (ready_peak is None or ticks>ready_peak['tickCount']):
                    ready_peak=current
            adjacent=bool(last and current and last['powerGeneration']==generation and last['deltaMs']<tick-end)
            if adjacent and peak and last is peak_row:
                peak['nextSample']=current
            if 'windowInterruption' in row:
                interrupted[period]+=1
                if period=='before' and (peak is None or ticks>peak['tickCount']):
                    peak_row=current
                    peak=dict(tickCount=ticks,windowMs=window,deltaMs=tick-end,
                              powerGeneration=generation if positive_u64(generation) else None,
                              phase=current['phase'] if current else None,
                              previousSample=last if adjacent else None,nextSample=None,
                              powerContextChanged=row['windowInterruption']=='power-context-changed')
            last=current
    if check:timer['untimedWindowCheckV1']=check.result()
    return dict(writerRows=count,matchedPrefixRows=matched,remainingByTick=totals,
                numericStormWindowsV1=dict(byPeriod=severe,largestUntimed=untimed_peak,
                    scope='1000..2000 ms and ticks >= 2*ms only; no timer rearm, device rate or power eligibility inferred.'),
                largestReadyWithoutInterruptionBefore=ready_peak,
                interruptedByTick=interrupted,largestInterruptedBefore=peak,
                scope='Adjacent increasing exports only; normalized sample lines, not unique events. '
                      'No subtraction on prefix mismatch. Tick count is not device Hz.'), (writer,position,count,digest.digest())


def replay(paths, monitor_only=None, *, win5=False, sdk_replay=False):
    bus_prior=None
    gap_starts, gap_views, file_windows, queue_windows = {}, {}, {}, {}
    writers, histories, host_history = {}, {}, {}
    null_cost_history = NullCostHistory()
    # Preflight writer and Host identities for finite disk batches. Keep streams single-pass.
    preflight_failures = {}
    source_stamps = {}
    planned = host_plan = None
    if isinstance(paths, (list, tuple)) and len(paths) > 1 and all(isinstance(p, Path) for p in paths):
        planned = []
        host_plan = None if monitor_only else []
        for path in paths:
            writer, hosts = None, set()
            try:
                with open_export(path) as archive:
                    source_stamps[len(planned)] = getattr(archive,'source_stamp',None)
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
    previous_return=None
    known_deck_drains=set()
    known_deck_aborts=set()
    known_deck_retained=set()
    known_sleep_pairs=set()
    known_renderer_sessions={}
    matched_surface_returns={}
    known_page_actions={}
    known_wake_gaps={}
    cli_writer=cli_previous=None
    pm_previous=prior_boundary=None
    for index, path in enumerate(paths):
        last_boundary,prior_boundary=prior_boundary,None
        pm_last,pm_previous=pm_previous,None
        pm_context={}
        last_writer,last_cli=cli_writer,cli_previous
        cli_writer=cli_previous=None
        prior_return,previous_return=previous_return,None
        observation={}
        if index in preflight_failures:
            previous_unmatched = None
            previous_issues.clear()
            previous_members.clear()
            yield preflight_failures.pop(index)
            continue
        unmatched = None if monitor_only else UnmatchedHostRows(previous_unmatched)
        try:
            with open_export(path) as archive:
                if planned is not None and getattr(archive,'source_stamp',None) != source_stamps.get(index):
                    raise RuntimeError('EXPORT_CHANGED_DURING_REPLAY')
                identity = export_identity(archive)
                writer = identity[2]
                if planned is not None and writer != planned[index]:
                    raise ValueError('writer changed during replay')
                pm_position=cli_export_position(identity[1])
                pm_order,pm_rows=pm_history_scope(pm_last,writer,pm_position)
                pm_context=dict(order=pm_order,prior=pm_rows,
                                previousBoundary=last_boundary if pm_order=='adjacentSameWriter' else None)
                report = inspect(archive, writers.setdefault(writer, {}), histories.setdefault(writer, {}),
                                 monitor_only, win5=win5, sdk_replay=sdk_replay, identity=identity,
                                 host_history=host_history, unmatched=unmatched, return_observation=observation, pm_context=pm_context,
                                 planned_hosts=host_plan[index] if host_plan is not None else None)
                if not monitor_only and not report.get('rejected'):
                    prior_bus=bus_prior[1] if bus_prior and bus_prior[0]==index-1 else None
                    timer=timer_manifest_slice(archive,pm_position[0])
                    try:
                        summary,current_bus=bus_export_slice(archive,writer,pm_position,prior_bus,timer)
                    except (ValueError,RecursionError,OverflowError):
                        summary,current_bus={'status':'unavailable'},None
                    if summary is not None:
                        report['busSampleReplayV1']=summary
                    bus_prior=(index,current_bus)
                    if timer is not None:
                        report['timerAnomalyReplayV1']=timer
                if report.get('fpsHistory') is not None:
                    history = report['fpsHistory']
                    gaps = writer_generation_gaps(history, writer, histories[writer], gap_views.setdefault(writer, {}))
                    count_generation_gaps(history, gap_starts.setdefault(writer, set()), gaps)
                    monitor_file_progress(history,identity[1],writer,file_windows)
                    monitor_queue_progress(history,writer,queue_windows)
                if 'virtualReturnArchive' in report and not report.get('rejected'):
                    restores=Counter()
                    readbacks=Counter()
                    windows=[]
                    boundary={}
                    current=cli_settlements(archive,writer,restore_counts=restores,readback_runs=readbacks,
                                            windows=windows,boundary=boundary)
                    position=cli_export_position(identity[1])
                    summary=cli_ordered_overlap(last_cli if last_writer==writer else None,current,
                                                windows,boundary,position)
                    if current[0]=='observed':
                        summary['exportQuarantineRestoreRows']=restores
                        summary['exportUnprovenReleaseAfterClearReadback']=readbacks
                    report['virtualReturnArchive']['cliSettlements']=summary
                    if (current[0]=='observed' and summary.get('comparison') not in
                            ('conflictingAttempt','nonIncreasingExport','repeatedExport')):
                        cli_writer,cli_previous=writer,(position,current[1],boundary.get('tail'))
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
                if unmatched.null_cost_keys:
                    report['padCostSnapshots']['coverage']['nullCostOverlapV1'] = null_cost_history.compare(unmatched)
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
        if (not report.get('rejected') and 'current' in pm_context
                and pm_order not in ('nonIncreasingExport','repeatedExport')):
            pm_previous=(writer,pm_position,pm_context['current'])
            prior_boundary=pm_context.get('boundary')
        pm_last=pm_rows=pm_context=None
        if not report.get('rejected') and 'exportDeckCancel1168Drain65Adjacent' in report:
            gaps=observation['wakeGaps']
            report['wakeGapReplay']=wake_gap_overlap(gaps,known_wake_gaps,observation['gapWriter'],
                                                       report['sleepInputReceipts'].get('pairs',[]),
                                                       report['sleepInputReceipts'].get('truncatedRoles',()))
            report['resumeRendererReplay']=renderer_overlap(observation['rendererRecords'],known_renderer_sessions,
                return_seen=matched_surface_returns,exporter=observation['gapWriter'],position=pm_position)
            if 'pageRecords' in observation:
                examples={}
                report['resumePageReplay']=page_overlap(observation['pageRecords'],known_page_actions,
                    candidates=observation.pop('pageCandidates',None),witnesses=examples)
                if examples:
                    report['resumePageWitnessesV1']=dict(**examples,
                        scope='First retained exporter example per replay class, action and outcome, up to 16; '
                              'up to two rows per stage including line endings in hashes. First observed in '
                              'replay does not imply a new event, visible focus or sleep causality.')
            report['sleepInputReplay']=deck_drain_overlap(observation['sleepPairs'],known_sleep_pairs)
            report['deckCancel1168Drain65Replay']=deck_drain_overlap(observation['deckDrains'],known_deck_drains)
            report['deckCancelSentDrain995Replay']=deck_drain_overlap(observation['deckAborts'],known_deck_aborts)
            if observation.get('deckRetained'):
                sequences={}
                overlap=deck_drain_overlap(observation['deckRetained'],known_deck_retained,by_sequence=sequences)
                report['deckRetainedTerminalReplayV1']=dict(**overlap,bySequence=sequences,
                    scope='Retained quartet signatures by writer, power, generation, four timestamps and outcomes. '
                          'Up to 256 per export, 1024 across replay. First seen is not event time or unique I/O.')
        archive_view=report.get('virtualReturnArchive')
        if archive_view and not report.get('rejected'):
            if (archive_view.get('copySizes',{}).get('members',{}).get('target-return.json')=='sizesMatch'
                    and archive_view['historicalEnvelopes']['bindingComparison']!='different'):
                target_record=observation.get('target')
            else:
                target_record=None
            order,change,previous_return=compare_return_exports(
                prior_return,identity[2],cli_export_position(identity[1]),target_record)
            archive_view['targetComparisonScope']=order
            archive_view['adjacentTargetRevision']=change
            overlap=return_transaction_overlap(prior_return,target_record,change)
            if overlap is not None:
                archive_view['listedTransactionOverlap']=overlap
                archive_view['listedPathOverlap']=return_path_overlap(prior_return[2][5],target_record[5])
                archive_view['ifPriorCarriedIntoCurrent']=return_carry_constraints(prior_return[2],target_record)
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
        failed |= pad_cost_incomplete(report.get('padCostSnapshots'))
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
