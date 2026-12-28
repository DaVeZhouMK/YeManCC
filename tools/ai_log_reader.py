"""AI-first, read-only log envelopes. Stdlib only; never executes evidence content.

python tools/ai_log_reader.py EXPORT.zip --output records.jsonl
python tools/ai_log_reader.py EXPORT.zip --index-only --output index.jsonl
python tools/ai_log_reader.py EXPORT.zip --summary-only --output summary.jsonl
python tools/ai_log_reader.py EXPORT.zip --verify-summary summary.jsonl
The original archive is always authoritative. Packing order is not chronology.
Reserved root guide/index payloads are marked as metadata, not runtime events.
Reader wrapper fileId and an index payload's value.fileId are separate scopes.
"""
from __future__ import annotations
import argparse
import base64
import collections
import contextlib
from datetime import datetime, timedelta
import errno
import hashlib
import io
import json
import math
import os
from pathlib import Path, PurePosixPath
import re
import sys
import tempfile
import zipfile
import zlib

ZIP_READ_ERRORS = (zipfile.BadZipFile, RuntimeError, OSError, EOFError, zlib.error)
ZIP_INTEGRITY_ERRORS = (zipfile.BadZipFile, zlib.error, EOFError)
try:
    from lzma import LZMAError
except ImportError:
    pass  # LZMA remains optional, as in zipfile itself.
else:
    ZIP_READ_ERRORS += (LZMAError,)
    ZIP_INTEGRITY_ERRORS += (LZMAError,)

COST_ARCHIVE = re.compile(r'input-host-cost\.log\.archive\.[0-9]{19}\.[0-9a-f]{24}\.zip\Z')
MAX_MEMBER = 512 * 1024 * 1024
MAX_TOTAL = 2 * 1024 * 1024 * 1024
MAX_MEMBERS = 16384
LINE_BYTES = 64 * 1024
LONG_JSON_RECHECK_LINE_BYTES = 256 * 1024
LONG_JSON_RECHECK_ARCHIVE_BYTES = 8 * 1024 * 1024
LONG_INPUT_EDGE_RECHECK_ARCHIVE_BYTES = 2 * 1024 * 1024
LONG_INPUT_EDGE_WITNESSES = 32
INVALID_JSON_POSITION_WITNESSES = 32
MAX_JSON_CONTAINER_DEPTH = 128
BYTE_EXCERPTS = 8
BYTE_EXCERPT_BYTES = 256
ASCII_BYTE_RUN = re.compile(rb'[\x20-\x7e\t]{8,}')
JSONL = {
    'input-capture.jsonl', 'model-adaptation.log', 'virtual-adaptation.log', 'virtual-adaptation-session.jsonl', 'model-adaptation-session.jsonl', 'model-adaptation-signals-session.jsonl', 'native-lifecycle.log', 'native-detail.log', 'monitor-detail.log',
    'tdp.log', 'tdp-detail.log', 'frontend-errors.log', 'frontend-trace.log', 'frontend-trace-detail.log',
    'webview-failures.log', 'fan-api.log', 'fan-lifecycle.log', 'gyro-motion.log', 'gyro-motion-samples.log', 'virtual-gamepad.log', 'virtual-gamepad-samples.log', 'virtual-gamepad-frames.log',
    'focus-trace.log', 'hardware-coordinator.log', 'input-host-fatal.log', 'input-host-rejects.log', 'decky-sidebar.log',
    'input-host-cost.log', 'input-host-signal.log', 'input-host-report-chain.log', 'input-host-xbox-sdk.log',
    'recovery-service.log', 'steam-original-recovery.jsonl', 'fan-host-fault.log', 'yeman-fan-host-runtime.log', 'sleep-facts.log',
    'battery-charge-client.log', 'battery-charge-host.log', 'msi-controller-visibility.log', 'ai-log-index.jsonl',
}


class DuplicateJsonKeyError(ValueError):
    """Rejected decoded key only;no member value or ambiguous object survives."""
    def __init__(self,key):
        super().__init__('duplicate JSON object key')
        prefix=key[:128].encode('utf-8',errors='surrogatepass')
        retained=prefix[:128]
        self.key_evidence={'schemaVersion':1,'decodedKeyCharacters':len(key),
            'prefixHex':retained.hex(),'prefixBytes':len(retained),'maxPrefixBytes':128,
            'prefixComplete':len(key)<=128 and len(prefix)<=128,
            'encoding':'UTF-8-surrogatepass-of-decoded-key;not-original-JSON-spelling',
            'selection':'first-duplicate-rejected-by-bottom-up-object-hook;not-byte-order-or-all-duplicates',
            'minimumOccurrences':2,'objectPathKnown':False,'duplicateValuesRetained':False,'documentAccepted':False}


class JsonNestingLimitError(ValueError):
    def __init__(self, boundary):
        budget = boundary == 'container-depth-budget'
        super().__init__('JSON container depth budget exceeded; original retained' if budget else
                         'JSON nesting exceeds parser recursion capacity; original retained')
        self.nesting_evidence = {'boundary':boundary, 'maxProjectedContainerDepth':MAX_JSON_CONTAINER_DEPTH,
                                 'minObservedContainerDepth':MAX_JSON_CONTAINER_DEPTH+1 if budget else None}


def evidence_error_type(error):
    return 'ValueError' if isinstance(error,JsonNestingLimitError) else type(error).__name__


def json_rejection_evidence(error):
    if isinstance(error,DuplicateJsonKeyError):
        return {'duplicateKeyEvidence':error.key_evidence}
    if isinstance(error,JsonNestingLimitError):
        return {'jsonNestingEvidence':error.nesting_evidence}
    return {}


def unique_json_object(pairs):
    value = {}
    for key, item in pairs:
        if key in value:
            raise DuplicateJsonKeyError(key)
        value[key] = item
    return value


def finite_json_float(token):
    value = float(token)
    if not math.isfinite(value):
        raise ValueError('non-finite JSON number')
    return value


def reject_json_constant(token):
    raise ValueError('non-standard JSON number')


def evidence_json_loads(data):
    """Reject ambiguous keys/nonfinite values before projecting evidence.

    Ordinary payload failures retain their exact raw bytes. Index/volume
    validation uses its existing rejection policy; byte coverage is separate
    from whether retained JSON can be interpreted. At most 128 container
    levels are projected; deeper or interpreter-unparseable values stay raw.
    """
    try:
        value = json.loads(data, object_pairs_hook=unique_json_object,
                           parse_float=finite_json_float, parse_constant=reject_json_constant)
    except RecursionError as exc:
        raise JsonNestingLimitError('parser-recursion-capacity') from exc
    # Bound nesting independently of Python's interpreter recursion setting.
    # The iterator stack grows with depth, never with the width of an array.
    # This also prevents accepted data from later breaking JSON envelope output.
    frames = [(iter((value,)), 0)]
    while frames:
        children, depth = frames[-1]
        for child in children:
            if isinstance(child, dict):
                nested = iter(child.values())
            elif isinstance(child, list):
                nested = iter(child)
            else:
                continue
            if depth >= MAX_JSON_CONTAINER_DEPTH:
                raise JsonNestingLimitError('container-depth-budget')
            frames.append((nested, depth + 1))
            break
        else:
            frames.pop()
    return value


def canonical_name(name):
    name = name.rsplit('!', 1)[-1].rsplit('/', 1)[-1]
    name = re.sub(r'\.(?:prev|previous|pending|[0-9]+)$', '', name)
    return re.sub(r'\.(?:prev|previous|[0-9]+)\.log$', '.log', name)


def safe_entry(name):
    p = PurePosixPath(name.replace('\\', '/'))
    if p.is_absolute() or '..' in p.parts or ':' in name or '\x00' in name:
        raise ValueError('unsafe archive member path: ' + repr(name))


class MemberCountBudgetExceeded(ValueError):
    def __init__(self, count, limit):
        super().__init__('member-count budget exceeded; coverage incomplete')
        self.evidence = dict(stage='archive-member-count-budget', errorType=type(self).__name__,
                             outerDirectoryEntryCount=count, outerDirectoryEntryLimit=limit,
                             zipIntegrityFailure=False, reason=str(self))


class ReadByteBudgetExceeded(ValueError):
    def __init__(self, entry, occurrence, declared, accounted, max_member, max_total, *, container=None):
        reason = ('nested read-byte budget exceeded' if container is not None else
                  'read-byte budget exceeded at ' + entry) + '; coverage incomplete'
        super().__init__(reason)
        self.evidence = dict(stage='archive-read-byte-budget', errorType=type(self).__name__,
                             entry=entry, archiveEntryOccurrence=occurrence, zipIntegrityFailure=False,
                             declaredMemberBytes=declared, budgetAccountedBytesBeforeMember=accounted,
                             memberByteLimit=max_member, totalByteLimit=max_total,
                             memberLimitExceeded=declared > max_member,
                             totalLimitExceeded=accounted + declared > max_total,
                             reason=reason[:512], reasonTruncated=len(reason) > 512)
        if container is not None:
            self.evidence['container'] = container


def checked_zip_member_bytes(info, data):
    if len(data) != info.file_size:
        raise zipfile.BadZipFile(f'Member length mismatch: {len(data)} bytes read, {info.file_size} declared')
    return data


def iter_log_members(archive, *, max_member=MAX_MEMBER, max_total=MAX_TOTAL, on_member_error=None,
                     verify_directories=None, read_outer_member=None):
    """(logical entry, original bytes, metadata), including verified cost volumes.

    No extraction and no arbitrary recursive ZIP parsing. Duplicate outer entries
    remain separate and carry their original occurrence ordinal.
    The default is fail-fast. An explicit error handler may retain a failure
    receipt and continue with other members; no failed payload is yielded.
    Handler mode also verifies directory entries, without yielding them as logs.
    A handler returning False rethrows the original failure. An explicit
    verify_directories=False keeps the ordinary file-only reader policy.
    """
    total = 0
    counts = collections.Counter()
    infos = archive.infolist()
    if len(infos) > MAX_MEMBERS:
        raise MemberCountBudgetExceeded(len(infos), MAX_MEMBERS)
    if verify_directories is None:
        verify_directories = on_member_error is not None
    read_outer_member = read_outer_member if read_outer_member is not None else archive.read
    for info in infos:
        if info.is_dir() and not verify_directories:
            continue
        safe_entry(info.filename)
        occurrence = counts[info.filename]
        if info.file_size > max_member or total + info.file_size > max_total:
            raise ReadByteBudgetExceeded(info.filename, occurrence, info.file_size, total, max_member, max_total)
        counts[info.filename] += 1
        try:
            # Keep exact occurrences; ZIP CRC success alone does not verify the length.
            data = checked_zip_member_bytes(info, read_outer_member(info))
        except ZIP_READ_ERRORS as ex:
            if on_member_error is None:
                raise
            total += info.file_size  # Failed reads still consume the declared byte budget.
            reason = str(ex)
            handled = on_member_error({'entry': info.filename, 'archiveEntryOccurrence': occurrence,
                'stage': 'outer-member-read', 'errorType': type(ex).__name__,
                'zipIntegrityFailure': isinstance(ex, ZIP_INTEGRITY_ERRORS),
                'reason': reason[:512], 'reasonTruncated': len(reason) > 512})
            if handled is False:
                raise
            continue
        total += len(data)
        if info.is_dir():
            continue
        nested = COST_ARCHIVE.fullmatch(info.filename) is not None
        yield info.filename, data, {'archiveEntryOccurrence': occurrence, 'containerOnly': nested}
        if not nested:
            continue
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as volume:
                expected = ['BEGIN.json', 'input-host-cost.log', 'END.json']
                if sorted(volume.namelist()) != sorted(expected):
                    raise ValueError('invalid or duplicate volume members: ' + info.filename)
                for member in volume.infolist():
                    if member.file_size > max_member or total + member.file_size > max_total:
                        raise ReadByteBudgetExceeded(info.filename + '!' + member.filename, occurrence,
                                                     member.file_size, total, max_member, max_total,
                                                     container=info.filename)
                    total += member.file_size
                def read_member(name):
                    member = volume.getinfo(name)
                    return checked_zip_member_bytes(member, volume.read(member))

                begin_data, end_data = read_member('BEGIN.json'), read_member('END.json')
                if len(begin_data) > LINE_BYTES or len(end_data) > LINE_BYTES:
                    raise ValueError('oversize volume markers')
                begin, end = evidence_json_loads(begin_data), evidence_json_loads(end_data)
                if not isinstance(begin, dict) or not isinstance(end, dict):
                    raise ValueError('volume markers must be objects')
                payload = read_member('input-host-cost.log')
                digest = hashlib.sha256(payload).hexdigest()
                volume_id = PurePosixPath(info.filename).name
                if (begin.get('schema') != 'ymcc-log-volume/1' or end.get('schema') != 'ymcc-log-volume/1'
                        or begin.get('record') != 'file_begin' or end.get('record') != 'file_end'
                        or begin.get('volumeId') != volume_id or end.get('volumeId') != volume_id
                        or begin.get('payloadEntry') != 'input-host-cost.log'
                        or any(marker.get('sha256') != digest or marker.get('sourceBytes') != len(payload)
                               for marker in (begin, end))
                        or end.get('completePayloadRetained') is not True):
                    raise ValueError('volume marker/size/SHA256 mismatch: ' + info.filename)
                yield info.filename + '!input-host-cost.log', payload, {
                    'archiveEntryOccurrence': occurrence, 'container': info.filename,
                    'volumeBegin': begin, 'volumeEnd': end, 'volumeIntegrity': 'verified',
                }
        except ReadByteBudgetExceeded:
            raise
        except ZIP_READ_ERRORS + (ValueError, KeyError, TypeError) as ex:
            if on_member_error is None:
                raise
            reason = str(ex)
            handled = on_member_error({'entry': info.filename + '!input-host-cost.log',
                'archiveEntryOccurrence': occurrence, 'container': info.filename,
                'stage': 'nested-volume-validation', 'errorType': evidence_error_type(ex),
                'zipIntegrityFailure': isinstance(ex, ZIP_INTEGRITY_ERRORS),
                'reason': reason[:512], 'reasonTruncated': len(reason) > 512,**json_rejection_evidence(ex)})
            if handled is False:
                raise


def format_for(name):
    if name.startswith('steam/logs/'):
        return 'text-or-opaque'
    base = canonical_name(name)
    if base in JSONL or re.fullmatch(r'msi-controller-visibility-wake-\d+\.log', base):
        return 'json-lines'
    if base.endswith('.json'):
        return 'json-document'
    return 'text-or-opaque'


def byte_excerpt_index(raw, offset):
    """Bounded, exact ASCII views; no encoding, event or process inference.

    Inspect only the existing <=64KiB payload chunk. Keep first/last four
    candidate spans, with at most two non-overlapping spans per printable run.
    raw/rawBase64 remains the complete authoritative payload representation.
    """
    first, last = [], collections.deque(maxlen=BYTE_EXCERPTS // 2)
    runs = run_bytes = candidates = 0
    for match in ASCII_BYTE_RUN.finditer(raw):
        start, end = match.span()
        runs += 1
        run_bytes += end - start
        spans = [(start, min(start + BYTE_EXCERPT_BYTES, end))]
        if end - start > BYTE_EXCERPT_BYTES:
            spans.append((max(start + BYTE_EXCERPT_BYTES, end - BYTE_EXCERPT_BYTES), end))
        for begin, stop in spans:
            item = {'byteOffset': offset + begin, 'byteLength': stop - begin,
                    'ascii': raw[begin:stop].decode('ascii'),
                    'runByteOffset': offset + start, 'runByteLength': end - start}
            candidates += 1
            if len(first) < BYTE_EXCERPTS // 2:
                first.append(item)
            else:
                last.append(item)
    excerpts = first + list(last)
    return {'schemaVersion': 1, 'coordinates': 'uncompressed-member-bytes',
            'scope': 'sampled-ascii-byte-spans;not-lines-events-or-encoding-proof',
            'encodingInferred': False, 'nulBytes': raw.count(b'\x00'),
            'minRunBytes': 8, 'maxExcerpts': BYTE_EXCERPTS, 'maxExcerptBytes': BYTE_EXCERPT_BYTES,
            'asciiRuns': runs, 'asciiRunBytes': run_bytes, 'candidateExcerpts': candidates,
            'omittedCandidateExcerpts': candidates - len(excerpts),
            'unexcerptedAsciiRunBytes': run_bytes - sum(item['byteLength'] for item in excerpts),
            'payloadRetainedSeparately': True, 'excerpts': excerpts}


TDP_HELPER_START_ROOT_MEMBER = re.compile(r'tdp(?:-detail)?(?:\.log(?:\.(?:prev|previous|[0-9]+))?|\.(?:prev|previous|[0-9]+)\.log)')
TDP_HELPER_START_CONTEXT = {
    'owner': 'YMCC-parent', 'machineIdentitySource': 'existing-native-startup-cache', 'processStarted': False,
    'hardwareCommandReturned': 'not-observed', 'readbackMatched': 'not-observed',
}


def fan_heartbeat_receipt_projection(value):
    if not isinstance(value, dict) or value.get('event') != 'api.response':
        return None
    detail = value.get('details')
    if not isinstance(detail, dict) or 'heartbeatReceiptSchema' not in detail:
        return None
    version = detail['heartbeatReceiptSchema']
    request_id = detail.get('requestId')
    schema = detail.get('observationSchemaVersion')
    if (type(version) is not int or version not in (1, 2) or type(schema) is not int or schema != 2 or
            detail.get('method') != 'POST' or detail.get('path') != '/api/heartbeat' or
            not isinstance(request_id, str) or not re.fullmatch(r'[0-9a-f]{32}', request_id) or 'errorCode' in detail):
        return {'state': 'invalid-marker-or-context'}
    success = dict(status=200, ok=True, receiptValid=True, bodyCompleteObserved=True, bodyComplete=True)
    fields = dict(request={'leasePresent': True}, receipt={'ok': True}, response={'ok': True})
    if version == 1:
        if any(type(detail.get(k)) is not type(v) or detail[k] != v for k, v in success.items()):
            return {'state': 'invalid-success-fields'}
        fields = {k: v for k, v in fields.items() if k not in detail}
    else:
        fields.update(success)
        if fields.keys() & detail.keys():
            return {'state': 'conflicting-inline-fields'}
    return dict(state='restored', fields=fields)


def fan_display_window_evidence(host_rows, api_rows, host_instance_id, off_at, on_at, fault_rows=()):
    """Correlate control observations, not physical RPM or full field acceptance.

    Supply raw rows from one capture, with the Host already identified for that run.
    Missing samples are not evidence of a lease loss.
    """
    def aware(value):
        if not isinstance(value, str):
            return None
        try:
            timestamp = datetime.fromisoformat(value.replace('Z', '+00:00'))
        except ValueError:
            return None
        return timestamp if timestamp.utcoffset() is not None else None

    off, on = aware(off_at), aware(on_at)
    if not isinstance(host_instance_id, str) or not host_instance_id or off is None or on is None or off >= on:
        return {'state': 'invalid-window-or-host'}
    state_sample_margin = timedelta(minutes=1)

    def receipt_ids(rows, event_key, event):
        receipts = {}
        for row in rows:
            if not isinstance(row, dict) or row.get(event_key) != event:
                continue
            detail = row.get('details')
            if not isinstance(detail, dict):
                continue
            request_id = detail.get('requestId')
            if isinstance(request_id, str) and re.fullmatch(r'[a-f0-9]{32}', request_id):
                receipts.setdefault(request_id, []).append(row)
        return receipts

    host = receipt_ids(host_rows, 'eventName', 'api.request-success')
    api = receipt_ids(api_rows, 'event', 'api.response')
    heartbeats, before, after = [], [], []
    for request_id, rows in host.items():
        if len(rows) != 1 or rows[0].get('hostInstanceId') != host_instance_id:
            continue
        row = rows[0]
        when, detail = aware(row.get('timestampUtc')), row['details']
        if when is None or type(detail.get('httpStatus')) is not int or detail['httpStatus'] != 200:
            continue
        route = detail.get('method'), detail.get('path')
        if route == ('POST', '/api/heartbeat') and off <= when < on and detail.get('state') == 'Ready':
            heartbeats.append((when, request_id))
        elif route == ('GET', '/api/state'):
            if when < off and off - when <= state_sample_margin:
                before.append((when, request_id, detail.get('state')))
            elif when >= on and when - on <= state_sample_margin:
                after.append((when, request_id, detail.get('state')))

    def state_observation(samples, latest):
        if not samples:
            return None
        when, request_id, host_state = (max if latest else min)(samples, key=lambda sample: sample[0])
        rows = api.get(request_id, [])
        if len(rows) != 1 or sum(sample[0] == when for sample in samples) != 1:
            return None
        detail = rows[0]['details']
        response = detail.get('response')
        if (detail.get('method'), detail.get('path')) != ('GET', '/api/state') or (
                type(detail.get('status')) is not int or detail['status'] != 200 or
                detail.get('ok') is not True or detail.get('receiptValid') is not True or
                detail.get('bodyComplete') is not True or not isinstance(response, dict) or
                response.get('state') != host_state):
            return None
        generation = response.get('leaseGeneration')
        writable = response.get('hardwareWritesEnabled')
        if not isinstance(host_state, str) or type(writable) is not bool:
            return None
        ready = host_state == 'Ready' and writable
        return request_id, generation if type(generation) is int and generation > 0 else None, ready

    prior, subsequent = state_observation(before, True), state_observation(after, False)
    result = {'state': 'insufficient-evidence', 'hostInstanceId': host_instance_id,
              'heartbeatCount': len(heartbeats)}
    release_decisions, close_scopes = set(), {}
    for row in fault_rows:
        if not isinstance(row, dict) or row.get('hostInstanceId') != host_instance_id:
            continue
        when, detail = aware(row.get('timestampUtc')), row.get('details')
        if when is None or not off <= when < on or not isinstance(detail, dict):
            continue
        event = row.get('eventName')
        if event == 'power.suspend-preclose-release-decision' and detail.get('decision') == 'bounded-release-before-close':
            release_decisions.add(when)
        if event != 'oem.power-boundary':
            continue
        metadata = detail.get('metadata')
        if not isinstance(metadata, dict) or (metadata.get('owner'), metadata.get('callSite'), metadata.get('phase')) != (
                'FanHost.HC.OemRelease', 'CloseHcDevice', 'close.virtual-device-close'):
            continue
        operation, edge = metadata.get('operationId'), detail.get('state')
        if isinstance(operation, str) and operation and edge in ('entered', 'scope-ended'):
            close_scopes.setdefault(operation, {}).setdefault(edge, set()).add(when)
    entered = [(min(edges['entered']), operation, edges) for operation, edges in close_scopes.items() if edges.get('entered')]
    if entered:
        when, operation, edges = min(entered)
        start, end = edges['entered'], edges.get('scope-ended', set())
        result['hcCloseScope'] = dict(operationId=operation, enteredAt=when.isoformat())
        if len(start) == len(end) == 1 and when < min(end):
            result['hcCloseScope']['endedAt'] = min(end).isoformat()
    if release_decisions:
        return dict(result, state='preclose-release-decision-observed',
                    firstReleaseDecisionAt=min(release_decisions).isoformat())
    if entered:
        return dict(result, state='hc-close-entry-observed')
    if prior is None or subsequent is None:
        return result
    result.update(beforeRequestId=prior[0], afterRequestId=subsequent[0])
    if not prior[2] or not subsequent[2] or (None not in (prior[1], subsequent[1]) and prior[1] != subsequent[1]):
        result['state'] = 'control-state-mismatch'
    elif heartbeats and prior[1] is not None and prior[1] == subsequent[1]:
        result.update(state='correlated-observations', leaseGeneration=prior[1],
                      heartbeatRequestId=min(heartbeats)[1])
    return result


def fan_display_window_archive(path, host_instance_id, off_at, on_at):
    """Read original root log lanes and their rotations without extracting files."""
    host, api, fault = [], [], []
    invalid = 0
    with zipfile.ZipFile(path) as source:
        for name, data, _ in iter_log_members(source):
            if not re.fullmatch(r'(?:fan-api|yeman-fan-host-runtime|fan-host-fault)\.log(?:\.(?:[0-9]+|prev|previous))?', name):
                continue
            if name.startswith('fan-api.'):
                lane, event_key, events = api, 'event', ('api.response',)
            elif name.startswith('fan-host-fault.'):
                lane, event_key, events = fault, 'eventName', ('power.suspend-preclose-release-decision', 'oem.power-boundary')
            else:
                lane, event_key, events = host, 'eventName', ('api.request-success',)
            for line in io.BytesIO(data):
                if not line.strip():
                    continue
                try:
                    if len(line) > LINE_BYTES:
                        raise ValueError('oversize log row')
                    row = evidence_json_loads(line.decode('utf-8-sig'))
                except (ValueError, RecursionError):
                    invalid += 1
                    continue
                if isinstance(row, dict) and row.get(event_key) in events:
                    lane.append(row)
    result = fan_display_window_evidence(host, api, host_instance_id, off_at, on_at, fault)
    if invalid and result['state'] == 'correlated-observations':
        result['state'] = 'incomplete-log-rows'
    return dict(result, invalidRows=invalid)


def tdp_time_offset_projection(value):
    marker = 'timeOffsetV1'
    if not isinstance(value, dict) or marker not in value:
        return None
    event = value.get('event')
    if (not isinstance(event, str) or not event.startswith('tdp.') or value.get('source') != 'autofloat' or
            any(type(value.get(k)) is not int or value[k] != 1 for k in (marker, 'schemaVersion'))):
        return {'state': 'invalid-marker-or-context'}
    if 'timeWithOffset' in value:
        return {'state': 'conflicting-inline-time'}
    base, offset = value.get('time'), value.get('utcOffsetMinutes')
    if (not isinstance(base, str) or not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}', base) or
            type(offset) is not int or not -1439 <= offset <= 1439):
        return {'state': 'invalid-source-fields'}
    hours, minutes = divmod(abs(offset), 60)
    return {'state': 'restored', 'timeWithOffset': f"{base}{'-' if offset < 0 else '+'}{hours:02}:{minutes:02}"}


def tdp_schedule_preparation_projection(value):
    if not isinstance(value, dict) or 'schedulePrepV1' not in value:
        return None
    event = value.get('event')
    if (value.get('source') != 'schedule' or value.get('apply') is not True or
            event not in ('tdp.request','tdp.target-resolved','tdp.route-selected','tdp.lifecycle') or
            (event == 'tdp.lifecycle' and value.get('lifecycleStep') not in ('config-saved','power-write-gate')) or
            any(type(value.get(k)) is not int or value[k] != 1 for k in ('schedulePrepV1','schemaVersion')) or
            any(k in value for k in ('noProbeV1','error','rc','ok','ignored','stale','outcomeUnknown')) or
            ('rangeLimited' in value if event == 'tdp.request' else value.get('rangeLimited') is not False)):
        return {'state':'invalid-envelope'}
    defaults = dict(processStarted=False, hardwareCommandReturned='not-observed', readbackMatched='not-observed')
    present = sorted((defaults.keys() | {'policy'}) & value.keys())
    if present:
        return {'state':'conflicting-inline-fields', 'fields':present}
    if event != 'tdp.request':
        defaults['policy'] = 'existing-target-in-device-range'
    return {'state':'restorable', 'restoredFields':defaults}


def tdp_floating_no_probe_projection(value):
    if not isinstance(value, dict) or 'noProbeV1' not in value:
        return None
    if (value.get('source') != 'autofloat' or
            value.get('event') not in ('tdp.lifecycle','tdp.request','tdp.target-resolved','tdp.route-selected',
                                       'tdp.helper-result','tdp.completed') or
            any(type(value.get(k)) is not int or value[k] != 1 for k in ('schemaVersion','noProbeV1'))):
        return {'state':'invalid-envelope'}
    defaults = dict(processStarted=False, hardwareCommandReturned='not-observed', readbackMatched='not-observed')
    present = sorted(defaults.keys() & value.keys())
    if present:
        return {'state':'conflicting-inline-fields', 'fields':present}
    return {'state':'restorable', 'restoredFields':defaults}


def tdp_helper_start_context_projection(value):
    marker = 'helperStartContextV1'
    if not isinstance(value, dict) or value.get('event') != 'tdp.helper-start' or marker not in value:
        return None
    if (type(value[marker]) is not int or value[marker] != 1 or type(value.get('schemaVersion')) is not int or
            value['schemaVersion'] != 1 or value.get('route') not in ('daemon', 'cli')):
        return {'state': 'invalid-envelope'}
    present = sorted(TDP_HELPER_START_CONTEXT.keys() & value.keys())
    if present:
        return {'state': 'conflicting-inline-fields', 'fields': present}
    return {'state': 'restorable', 'restoredFields': dict(TDP_HELPER_START_CONTEXT)}


MSI_WMI_CALL_DEFAULTS_V1 = {
    'owner': 'YMCC-native-MSI-TDP', 'verificationScope': 'existing-WMI-call-boundary-only',
    'machineIdentitySource': 'existing-native-startup-cache', 'runtimeHelperRelevant': False,
    'processStarted': False, 'physicalPowerVerified': False,
}


def msi_wmi_call_defaults_projection(value):
    if not isinstance(value, dict) or 'msiWmiCallDefaultsV1' not in value:
        return None
    if (value['msiWmiCallDefaultsV1'] is not True or
            type(value.get('schemaVersion')) is not int or value['schemaVersion'] != 1 or
            value.get('event') not in ('tdp.oem-call-start', 'tdp.oem-call-result') or
            value.get('route') != 'msi-g3e-wmi'):
        return {'state': 'invalid-envelope'}
    present = sorted(MSI_WMI_CALL_DEFAULTS_V1.keys() & value.keys())
    if present:
        return {'state': 'conflicting-inline-fields', 'fields': present}
    return {'state': 'restorable', 'restoredFields': dict(MSI_WMI_CALL_DEFAULTS_V1)}


FRONTEND_CANONICAL_MESSAGE_MEMBER = re.compile(
    r'frontend-trace(?:-detail)?(?:\.log(?:\.(?:prev|previous|[0-9]+))?|\.(?:prev|previous|[0-9]+)\.log)')


def frontend_canonical_message_projection(value):
    if not isinstance(value, dict) or 'frontendMessageFromTraceV1' not in value:
        return None
    if (value['frontendMessageFromTraceV1'] is not True or value.get('event') != 'frontend-trace' or
            value.get('where') not in ('monitor-notice-lifecycle', 'monitor-hud-startup') or
            value.get('traceParseStatus') != 'parsed' or value.get('messageTruncated') is not False):
        return {'state': 'invalid-envelope'}
    if 'message' in value:
        return {'state': 'conflicting-inline-fields', 'fields': ['message']}
    trace = value.get('trace')
    if (not isinstance(trace, dict) or not 0 < len(trace) <= 40 or
            any(type(item) not in (type(None), bool, str) and
                (type(item) is not int or not -(1 << 53) < item < 1 << 53) for item in trace.values())):
        return {'state': 'unsupported-trace'}
    try:
        message = json.dumps(trace, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
        if len(message.encode('utf-8')) > 8192:
            return {'state': 'unsupported-trace'}
    except UnicodeError:
        return {'state': 'unsupported-trace'}
    return {'state': 'restorable', 'restoredFields': {'message': message}}


def _frontend_preview_trace_value(trace):
    if (not isinstance(trace, dict) or type(trace.get('schemaVersion')) is not int or
            trace['schemaVersion'] != 1 or trace.get('stage') != 'window' or
            trace.get('policy') != 'VC-PREVIEW-TRACE-20261024-R1'):
        return False
    nodes = 0

    def bounded(value, depth):
        nonlocal nodes
        nodes += 1
        if depth > 10 or nodes > 512:
            return False
        if isinstance(value, dict):
            for key in value:
                key.encode('utf-8')
            return all(bounded(item, depth + 1) for item in value.values())
        if isinstance(value, list):
            return all(bounded(item, depth + 1) for item in value)
        if isinstance(value, str):
            value.encode('utf-8')
            return True
        if type(value) in (int, float):
            return -(1 << 53) < value < 1 << 53
        return value is None or type(value) is bool

    return bounded(trace, 0)


def frontend_trace_message_projection(value):
    if not isinstance(value, dict):
        return None
    gamepad = 'frontendTraceFromMessageV1' in value
    preview = 'frontendPreviewTraceFromMessageV1' in value
    linked = 'frontendLinkedNavigationFromMessageV1' in value
    if not (gamepad or preview or linked):
        return None
    marker = ('frontendPreviewTraceFromMessageV1' if preview else 'frontendLinkedNavigationFromMessageV1' if linked
              else 'frontendTraceFromMessageV1')
    where = 'controller-preview' if preview else 'gamepad-admission'
    if (sum((gamepad, preview, linked)) != 1 or value[marker] is not True or value.get('event') != 'frontend-trace' or
            value.get('where') != where or ((preview or linked) and value.get('lane') != 'event') or
            value.get('traceParseStatus') != 'parsed' or
            value.get('messageTruncated') is not False or 'frontendMessageFromTraceV1' in value):
        return {'state': 'invalid-envelope'}
    if 'trace' in value:
        return {'state': 'conflicting-inline-fields', 'fields': ['trace']}
    message = value.get('message')
    if not isinstance(message, str) or not message.startswith('{') or len(message) > 8192:
        return {'state': 'unsupported-message'}
    try:
        if len(message.encode('utf-8')) > 8192:
            return {'state': 'unsupported-message'}
        trace = evidence_json_loads(message)
        if preview:
            return ({'state': 'restorable', 'restoredFields': {'trace': trace}} if _frontend_preview_trace_value(trace)
                    else {'state': 'unsupported-message'})
        if not isinstance(trace, dict) or not 6 <= len(trace) <= 40:
            return {'state': 'unsupported-message'}
        link = trace.get('uiActionLink')
        if linked and (trace.get('stage') not in ('nav-not-started', 'nav-start', 'nav-done', 'nav-rejected', 'nav-fail') or
                       trace.get('action') not in ('page-prev', 'page-next') or not isinstance(link, dict) or
                       link.keys() != {'schema', 'sequence', 'session'} or type(link['schema']) is not int or
                       link['schema'] != 1 or type(link['sequence']) is not int or not 0 < link['sequence'] < 1 << 53 or
                       not isinstance(link['session'], str) or
                       re.fullmatch(r'[1-9][0-9]{0,9}:[1-9][0-9]{0,19}', link['session']) is None):
            return {'state': 'unsupported-message'}
        # An escaped lone surrogate is valid to Python's parser but cannot
        # have passed the Native parser. Check strings including object keys.
        for key, item in trace.items():
            if linked and key == 'uiActionLink':
                continue
            if type(item) not in (type(None), bool, str) and (type(item) is not int or not -(1 << 53) < item < 1 << 53):
                return {'state': 'unsupported-message'}
            key.encode('utf-8')
            if isinstance(item, str):
                item.encode('utf-8')
    except (ValueError, UnicodeError, RecursionError):
        return {'state': 'unsupported-message'}
    return {'state': 'restorable', 'restoredFields': {'trace': trace}}


NATIVE_FILE_PROJECTION_MEMBER = re.compile(r'native-(?:lifecycle|detail)(?:\.log(?:\.(?:prev|previous|[0-9]+))?|\.(?:prev|previous|[0-9]+)\.log)')
STEAM_RECOVERY_ROOT_MEMBER = re.compile(r'steam-original-recovery\.jsonl(?:\.(?:prev|previous|[0-9]+))?')


def steam_recovery_waiting_routes_projection(row):
    marker = 'steamRecoveryWaitingRoutesV1'
    if not isinstance(row, dict) or marker not in row:
        return None
    reason = row.get('reason')
    if (type(row[marker]) is not int or row[marker] != 1 or row.get('event') != 'state' or
            row.get('schema') != 'ymcc.steam-original-recovery.v1' or row.get('phase') != 'waiting' or
            row.get('engineDispatched') is not False or not isinstance(reason, str) or not reason):
        return {'state': 'invalid-envelope'}
    if any(key in row for key in ('dualRoutes', 'steamRecoveryDualTerminalCopiesV1',
                                  'steamRecoveryTerminalCopyV1', 'steamRecoveryResultCopyV1')):
        return {'state': 'conflicting-inline-field'}
    routes = [dict(route=route, phase='waiting', reason=reason, engineDispatched=False, result=None,
                   eventId=None, terminalEvidence=None, terminalEvidenceHistorical=False,
                   lastResultState='no-current-result') for route in ('legacy-dynamic', 'semi-static')]
    return {'state': 'restorable', 'restoredFields': {'dualRoutes': routes}}


def steam_recovery_terminal_copy_projection(row):
    marker = 'steamRecoveryTerminalCopyV1'
    if not isinstance(row, dict) or marker not in row:
        return None
    route, slots = row.get('recoveryRoute'), row.get('routeTerminals')
    if (type(row[marker]) is not int or row[marker] != 1 or row.get('event') != 'state' or
            row.get('schema') != 'ymcc.steam-original-recovery.v1' or route not in ('legacy-dynamic', 'semi-static')):
        return {'state': 'invalid-envelope'}
    if 'terminalEvidence' in row:
        return {'state': 'conflicting-inline-field'}
    source = slots.get(route) if isinstance(slots, dict) else None
    if not isinstance(source, dict) or not source:
        return {'state': 'missing-source'}
    return {'state': 'restorable', 'restoredFields': {'terminalEvidence': source}}


def steam_recovery_dual_terminal_copies_projection(row):
    marker = 'steamRecoveryDualTerminalCopiesV1'
    if not isinstance(row, dict) or marker not in row:
        return None
    mask, routes, slots = row[marker], row.get('dualRoutes'), row.get('routeTerminals')
    bits = {'legacy-dynamic': 1, 'semi-static': 2}
    if (type(mask) is not int or not 1 <= mask <= 3 or row.get('event') != 'state' or
            row.get('schema') != 'ymcc.steam-original-recovery.v1' or not isinstance(routes, list) or len(routes) != 2 or
            any(not isinstance(item, dict) or not isinstance(item.get('route'), str) for item in routes) or
            {item['route'] for item in routes} != bits.keys()):
        return {'state': 'invalid-envelope'}
    restored = []
    for item in routes:
        route = item['route']
        if mask & bits[route]:
            if 'terminalEvidence' in item:
                return {'state': 'conflicting-inline-field'}
            source = slots.get(route) if isinstance(slots, dict) else None
            if not isinstance(source, dict) or not source:
                return {'state': 'missing-source'}
            item = {**item, 'terminalEvidence': source}
        restored.append(item)
    return {'state': 'restorable', 'restoredFields': {'dualRoutes': restored}}


def steam_recovery_result_copy_projection(row):
    marker = 'steamRecoveryResultCopyV1'
    if not isinstance(row, dict) or marker not in row:
        return None
    route, routes = row.get('recoveryRoute'), row.get('dualRoutes')
    known_routes = ('legacy-dynamic', 'semi-static')
    if (type(row[marker]) is not int or row[marker] != 1 or row.get('event') != 'state' or
            row.get('schema') != 'ymcc.steam-original-recovery.v1' or route not in known_routes or
            not isinstance(routes, list) or len(routes) != 2 or
            any(not isinstance(item, dict) or item.get('route') not in known_routes for item in routes) or
            routes[0]['route'] == routes[1]['route']):
        return {'state': 'invalid-envelope'}
    if 'lastResult' in row:
        return {'state': 'conflicting-inline-field'}
    result = next(item.get('result') for item in routes if item['route'] == route)
    if not isinstance(result, dict) or not result:
        return {'state': 'missing-source'}
    return {'state': 'restorable', 'restoredFields': {'lastResult': result}}


GYRO_FILE_PROJECTION_MEMBER = re.compile(r'gyro-motion(?:\.log(?:\.(?:prev|previous|[0-9]+))?|\.(?:prev|previous|[0-9]+)\.log)')


STEAM_LIGHT_LEASE_RECEIPT_MARKER = 'lightLeaseReceiptV1'
STEAM_LIGHT_LEASE_RECEIPT_CONSTANTS = {
    'scope': 'steam-gamepad-navigation', 'leaseMs': 3000, 'renewalMs': 750, 'deviceVisibilityChanged': False,
}


def steam_light_lease_receipt_projection(value):
    marker = STEAM_LIGHT_LEASE_RECEIPT_MARKER
    if not isinstance(value, dict) or value.get('event') != 'summon-light-gamepad' or marker not in value:
        return None
    ack = value.get('acknowledged')
    if type(value[marker]) is not int or value[marker] != 1 or type(ack) is not bool:
        return {'state': 'invalid-envelope'}
    fields = {**STEAM_LIGHT_LEASE_RECEIPT_CONSTANTS, 'result': 'acknowledged' if ack else 'unconfirmed'}
    conflicts = sorted(fields.keys() & value.keys())
    if conflicts:
        return {'state': 'conflicting-inline-fields', 'fields': conflicts}
    return {'state': 'restorable', 'restoredFields': fields}


TARGET_RETURN_RECORD_SCOPE_MARKER = 'returnRecordScopeV1'
TARGET_RETURN_MIRROR_MEMBER = re.compile(r'virtual-gamepad(?:\.log(?:\.(?:prev|previous|[0-9]+))?|\.(?:prev|previous|[0-9]+)\.log)')
VIRTUAL_GAMEPAD_SAMPLES_MEMBER = re.compile(r'virtual-gamepad-samples(?:\.log(?:\.(?:prev|previous|[0-9]+))?|\.(?:prev|previous|[0-9]+)\.log)')
TICK_REASON_EVENT = 'input-capture-tick-cost'
TICK_REASON_MARKER = 'zeroTickReasonsV1'
TICK_REASON_GROUPS = {
    'callbackProvenance': ('elapsedReasons', 'cycleReasons'),
    'legacyCycleProvenance': ('preHostCpuUs', 'sampleLogCpuUs'),
}
TICK_REASON_KEYS = ('valid', 'no-scope', 'start-disabled', 'end-disabled', 'wrong-thread',
                    'backwards-elapsed', 'start-cycles-unavailable', 'end-cycles-unavailable',
                    'backwards-cycles')


def tick_reason_eligible(row):
    if not isinstance(row, dict) or row.get('event') != TICK_REASON_EVENT:
        return False
    if any(not isinstance(row.get(field), dict) for field in TICK_REASON_GROUPS):
        return False
    schema = row['callbackProvenance'].get('scopeSchema')
    return type(schema) is int and schema == 1


def tick_reason_projection(row):
    if not isinstance(row, dict) or TICK_REASON_MARKER not in row:
        return None
    marker = row[TICK_REASON_MARKER]
    if (type(marker) is not int or marker != 1 or not tick_reason_eligible(row)
            or any(key in row and row[key] is not True for key in ('ok', 'success'))
            or any(name in row[field] for field, names in TICK_REASON_GROUPS.items() for name in names)):
        return {'state': 'invalid-or-conflicting-marker'}
    return {'state': 'restorable', 'omittedFields': {
        field: {name: dict.fromkeys(TICK_REASON_KEYS, 0) for name in names}
        for field, names in TICK_REASON_GROUPS.items()}}

TARGET_RETURN_RECORD_SCOPE = {
    'scope': 'target-and-owned-physical-write-ahead;current-owner-settlement;R3-bounded-cold-return',
    'historyOnly': True, 'currentAdmission': False, 'gameInputVerified': False,
}


def target_return_record_scope_projection(value):
    marker = TARGET_RETURN_RECORD_SCOPE_MARKER
    if not isinstance(value, dict) or value.get('event') != 'input-host-target-return-record' or marker not in value:
        return None
    if type(value[marker]) is not int or value[marker] != 1:
        return {'state': 'invalid-envelope'}
    conflicts = sorted(TARGET_RETURN_RECORD_SCOPE.keys() & value.keys())
    if conflicts:
        return {'state': 'conflicting-inline-fields', 'fields': conflicts}
    return {'state': 'restorable', 'restoredFields': dict(TARGET_RETURN_RECORD_SCOPE)}


OEM_HID_READ_FLAGS_MARKER = 'hidReadFlagsV1'
OEM_HID_READ_FLAGS = {
    'cancel-requested': {'readPending': True, 'resourceTerminal': False},
    'retained': {'readPending': True, 'resourceTerminal': False},
    'drain-complete': {'resourceTerminal': True},
    'closed': {'readPending': False, 'resourceTerminal': True},
}


def oem_hid_read_flags_projection(value):
    marker = OEM_HID_READ_FLAGS_MARKER
    if not isinstance(value, dict) or value.get('event') != 'oem-hid-read-lifecycle' or marker not in value:
        return None
    status = value.get('status')
    if type(value[marker]) is not int or value[marker] != 1 or not isinstance(status, str) or status not in OEM_HID_READ_FLAGS:
        return {'state': 'invalid-envelope'}
    conflicts = [key for key in ('readPending', 'resourceTerminal') if key in value]
    if conflicts:
        return {'state': 'conflicting-inline-fields', 'fields': conflicts}
    return {'state': 'restorable', 'restoredFields': dict(OEM_HID_READ_FLAGS[status])}


LATE_HIDE_STAGE_DEFAULTS_MARKER = 'lateHideStageDefaultsV1'
LATE_HIDE_STAGE_DEFAULTS = {
    'late-hide-dequeue': {'reason': 'physical-source-returned-after-skip', 'owner': 'capture-lifecycle-thread'},
    'late-hide-exec-decision': {'reason': 'physical-source-returned-after-skip'},
}


def late_hide_stage_defaults_projection(value):
    marker = LATE_HIDE_STAGE_DEFAULTS_MARKER
    if not isinstance(value, dict) or marker not in value or not isinstance(value.get('event'), str):
        return None
    defaults = LATE_HIDE_STAGE_DEFAULTS.get(value['event'])
    if defaults is None:
        return None
    if type(value[marker]) is not int or value[marker] != 1:
        return {'state': 'invalid-envelope'}
    conflicts = sorted(defaults.keys() & value.keys())
    if conflicts:
        return {'state': 'conflicting-inline-fields', 'fields': conflicts}
    return {'state': 'restorable', 'restoredFields': dict(defaults)}


COMMON_FRAME_COPIES_MARKER = 'frameCopiesV1'


def deck_frame_motion_label(proof):
    # Closed vocabulary; never echo an arbitrary producer label in summaries.
    if 'motionPairProofId' not in proof:
        return 'unreported'
    motion = proof['motionPairProofId']
    if not isinstance(motion, str) or not motion:
        return 'invalid'
    return motion if motion in ('pair-unproven-safe-zero', 'hc-controller-neptune-hid-v1') else 'other'


def common_frame_copies_projection(value):
    marker = COMMON_FRAME_COPIES_MARKER
    if not isinstance(value, dict) or value.get('event') != 'input-host-frame-evidence' or marker not in value:
        return None
    mask, version = value[marker], value.get('formatVersion')
    if (type(mask) is not int or mask not in (1, 2, 3) or type(version) is not int or version != 2 or
            value.get('snapshotReason') not in ('periodic', 'state-change')):
        return {'state': 'invalid-envelope'}

    def uint64(number):
        return type(number) is int and 0 <= number < 2**64

    restored = {}
    if mask & 1:
        source = value.get('source')
        if not isinstance(source, dict) or not uint64(source.get('readStartedTick')):
            return {'state': 'invalid-copy-source'}
        if 'readCompletedTick' in source:
            return {'state': 'conflicting-inline-fields'}
        restored['source'] = {'readCompletedTick': source['readStartedTick']}
    if mask & 2:
        proof = value.get('frameProof')
        receipt = proof.get('hostReceipt') if isinstance(proof, dict) else None
        if not isinstance(receipt, dict) or not uint64(proof.get('sampleSequence')):
            return {'state': 'invalid-copy-source'}
        if 'sampleSequence' in receipt:
            return {'state': 'conflicting-inline-fields'}
        restored['frameProof'] = {'hostReceipt': {'sampleSequence': proof['sampleSequence']}}
    return {'state': 'restorable', 'restoredFields': restored}


def native_frame_activity(row):
    if 'inactiveFrameDefaultsV1' in row and inactive_frame_defaults_projection(row)['state']!='restorable':
        return 'unqualified-marker'
    return _native_frame_activity_fields(row)


def _native_frame_activity_fields(row):
    source=row.get('source')
    if not isinstance(source,dict) or 'inactiveWithoutSource' not in source:
        return 'unreported'
    if source['inactiveWithoutSource'] is False:
        return 'not-marked-inactive'
    projection=common_frame_copies_projection(row)
    def positive(v):
        return type(v) is int and 0<v<1<<64
    if (source['inactiveWithoutSource'] is not True or source.get('snapshotKnown') is not True or
            source.get('live') is not False or source.get('readContextStable') is not True or
            source.get('inputSource')!='none' or type(source.get('admittedMask')) is not int or
            source['admittedMask']!=0 or not positive(source.get('powerGeneration')) or
            not positive(source.get('topologyGeneration')) or row.get('hostActive') is not False or
            row.get('hostSubmission')!='publication-suppressed' or row.get('frameProof')!={} or
            row.get('publicationReason')!='virtual-target-disabled' or
            any(k in source for k in ('physicalReader','hidReport','neptuneReadV1')) or
            (projection is not None and projection['state']!='restorable') or
            ('inactiveTopologySample' in source and
             (source['inactiveTopologySample'] is not True or not dedicated_periodic_frame(row))) or
            frame_snapshot_kind(row) not in ('periodic','state-change','recovery-reoffer','topology-only')):
        return 'unqualified-marker'
    return 'inactive-topology' if 'inactiveTopologySample' in source else 'inactive-without-source'


def inactive_frame_defaults_projection(row):
    if not isinstance(row,dict) or 'inactiveFrameDefaultsV1' not in row:
        return None
    if (type(row['inactiveFrameDefaultsV1']) is not int or row['inactiveFrameDefaultsV1']!=1 or
            not dedicated_periodic_frame(row) or row.get('frameCopiesV1')!=1 or
            'ok' in row or 'success' in row or row.get('steamConsumptionProven') is not False or
            'physicalIdentityCache' not in row or row['physicalIdentityCache'] is not None or
            _native_frame_activity_fields(row)!='inactive-without-source'):
        return dict(state='invalid-envelope')
    if ('physicalIdentitySampleBindingProven' in row or 'hardwarePacketAgeKnown' in row['source'] or
            'steamConsumptionProven' in row['source']):
        return dict(state='conflicting-inline-fields')
    return dict(state='restorable',restoredFields=dict(physicalIdentitySampleBindingProven=False,
        source=dict(hardwarePacketAgeKnown=False,steamConsumptionProven=False)))


def gyro_calibration_storage_projection(value):
    marker = 'gyroStorageDefaultsV1'
    if not isinstance(value, dict) or value.get('event') != 'gyro-calibration-result' or marker not in value:
        return None
    if (type(value[marker]) is not int or value[marker] != 1 or value.get('sourceQualified') is not True or
            value.get('saved') is not False or value.get('storageReason') != 'not-attempted'):
        return {'state': 'invalid-envelope'}
    restored = {'storageReplaced': False, 'storageReadbackVerified': False, 'storageError': 0, 'recoveryPath': ''}
    conflicts = sorted(restored.keys() & value.keys())
    if conflicts:
        return {'state': 'conflicting-inline-fields', 'fields': conflicts}
    return {'state': 'restorable', 'restoredFields': restored}
OEM_KEY_CATALOG_COLUMNS = ('keyId', 'label', 'backIndex', 'triggerCapability', 'physicalForm', 'captureImplemented')


def oem_key_catalog_projection(value):
    if not isinstance(value, dict) or value.get('event') != 'oem-key-usage-query' or 'oemKeyCatalogV1' not in value:
        return None
    if 'keys' in value:
        return {'state': 'conflicting-inline-fields', 'fields': ['keys']}
    packed = value['oemKeyCatalogV1']
    version = value.get('schemaVersion')
    if type(version) is not int or version != 1 or not isinstance(packed, list) or not 1 <= len(packed) <= 32:
        return {'state': 'invalid-envelope'}
    keys = []
    for entry in packed:
        if (not isinstance(entry, list) or len(entry) != len(OEM_KEY_CATALOG_COLUMNS) or
                any(not isinstance(entry[i], str) for i in (0, 1, 3, 4)) or
                type(entry[2]) is not int or not 0 <= entry[2] <= 255 or type(entry[5]) is not bool):
            return {'state': 'invalid-descriptor'}
        keys.append(dict(zip(OEM_KEY_CATALOG_COLUMNS, entry)))
    return {'state': 'restorable', 'restoredFields': {'keys': keys}}


UI_OUTPUT_SCOPE_MARKER = 'uiOutputScopeV1'
UI_OUTPUT_VERIFICATION_SCOPES = {'virtual-ui-output': 'final-virtual-output-only', 'dsu-ui-output': 'dsu-feed-only'}


def ui_output_scope_projection(value):
    if not isinstance(value, dict) or UI_OUTPUT_SCOPE_MARKER not in value:
        return None
    event = value.get('event')
    if not isinstance(event, str) or event not in UI_OUTPUT_VERIFICATION_SCOPES:
        return None
    encoded = value[UI_OUTPUT_SCOPE_MARKER]
    if type(encoded) is not int or encoded != 1:
        return {'state': 'invalid-envelope'}
    restored = {'verificationScope': UI_OUTPUT_VERIFICATION_SCOPES[event], 'diagnosticRecoveryReoffer': False}
    if conflicts := sorted(key for key in restored if key in value):
        return {'state': 'conflicting-inline-fields', 'fields': conflicts}
    return {'state': 'restorable', 'restoredFields': restored}


CONNECTION_TRUTH_SCOPE_MARKER = 'connectionTruthScopeV1'
CONNECTION_TRUTH_SCOPE = 'current-connection-truth;not-input-edge-or-device-recovery'


def connection_truth_scope_projection(value):
    if (not isinstance(value, dict) or value.get('event') != 'domain-pad-truth' or
            CONNECTION_TRUTH_SCOPE_MARKER not in value):
        return None
    marker = value[CONNECTION_TRUTH_SCOPE_MARKER]
    if type(marker) is not int or marker != 1 or type(value.get('diagnosticRecoveryReoffer')) is not bool:
        return {'state': 'invalid-envelope'}
    if 'observationScope' in value:
        return {'state': 'conflicting-inline-fields', 'fields': ['observationScope']}
    return {'state': 'restorable', 'restoredFields': {'observationScope': CONNECTION_TRUTH_SCOPE}}


_SWITCH_PAD_CONTEXT_KEY = 'disabledSwitchPadContextV1'
_SWITCH_PAD_CONTEXT_LIMIT = 16
_SWITCH_PAD_GENERATION_LIMIT = 64
_SWITCH_PAD_OTHER_CONTEXT_KEY = 'zeroMaskAndDisconnectedSnapshotsV1'
_SWITCH_XINPUT_KEY = 'disabledSwitchXInputContextV1'
_SWITCH_XINPUT_LIMIT = 4096
_SWITCH_XINPUT_WINDOW_MS = 1000
_SWITCH_XINPUT_WINDOW_KEY = 'localWallTimeWindowV1'
_SWITCH_TARGET_GATE_KEY = 'switchHistoricalTargetGateV1'
_SWITCH_TARGET_GATE_ORDER_KEY = 'retainedByteOrderV1'
_SWITCH_TARGET_RETIREMENT_KEY = 'retainedContinuationRetirementV1'
_SWITCH_TARGET_NO_FINAL_RETIREMENT_KEY = 'retainedRetirementWithoutLocalFinalV1'
_SWITCH_TARGET_COVERAGE_KEY = 'switchTargetEvidenceScanCoverageV1'
_SWITCH_TARGET_SCAN_GAPS_KEY = 'scanGapWitnessesV1'
_SWITCH_TARGET_ATTRIBUTION_KEY = 'receiptAttributionV1'
_SWITCH_TARGET_PAIRED_RETURN_KEY = 'pairedPhysicalReturnTargetPresenceV1'
_SWITCH_TARGET_PAIRED_RETURN_REASON = 'physical-returned-target-still-unproven'
_SWITCH_TARGET_OUTCOME_KEY = 'retainedOutcomeInventoryV1'
_SWITCH_TARGET_CHAIN_KEY = 'retainedFailureChainAssessmentV1'
_SWITCH_TARGET_CHAIN_ATTRIBUTION_KEY = 'incompleteRequestKeysV1'
_SWITCH_TARGET_CHAIN_KEY_WITNESSES = 'sourceWitnessesV1'
_SWITCH_TARGET_PRESENT = 'exactHistoricalTargetReportedPresent'
_SWITCH_TARGET_GATE_REQUEST_LIMIT = 128
_ONE_MILLISECOND = timedelta(milliseconds=1)
_HOST_FATAL_MEMBER = re.compile(r'input-host-fatal\.log(?:\.(?:prev|previous|[0-9]+))?')
_HOST_FATAL_TIME_KEY = 'inputHostFatalTimeAgainstExportWriterV1'
_HOST_FATAL_COVERAGE_KEY = 'inputHostFatalScanCoverageV1'
_UNIX_EPOCH_FILETIME = 116444736000000000


def _observe_switch_pad_row(row, operation, latest, generation_examples, other_latest, other_pending,
                            summary, xinput, target_gate, data, entry, occurrence, digest):
    value = row['value']
    event = value.get('event')
    if event not in ('domain-pad-truth', 'input-host-switch-verification', 'gamepad-xinput-input',
                     'input-host-cold-return', 'input-host-switch-execution'):
        return
    if event in ('input-host-switch-verification', 'input-host-cold-return', 'input-host-switch-execution'):
        _observe_switch_target_gate(target_gate, operation, row, data, entry, occurrence, digest)
        if event != 'input-host-switch-verification':
            return
    if (type(value.get('pid')) is not int or value['pid'] != operation['writerPid'] or
            value.get('writerProcessCreation100ns') != operation['writerProcessCreation100ns']):
        return
    generation = value.get('powerGeneration')
    if type(generation) is not int or not 0 <= generation < 1 << 64:
        return
    if event == 'gamepad-xinput-input':
        wall = _reported_native_wall_time(value.get('time'))
        mask = value.get('buttonMask')
        source = value.get('source')
        if 'xinputDefaultSlotContextV3' in value:
            projection = xinput_default_slot_context_projection(value)
            source = projection['fields']['source'] if projection['state'] == 'restored' else None
        if (wall is None or source != 'xinput' or value.get('connected') is not True or
                type(mask) is not int or not 0 < mask <= 0xffff):
            return
        if len(xinput['rows']) == _SWITCH_XINPUT_LIMIT:
            xinput['omitted'] += 1
            return
        xinput['rows'].append((generation, wall, mask, _switch_input_locator(row, data, entry, occurrence, digest)))
        return
    is_pad = event == 'domain-pad-truth'
    if is_pad:
        projection = connection_truth_scope_projection(value)
        mask = value.get('buttonMask')
        connected = value.get('connected')
        if (projection is None or projection['state'] != 'restorable' or type(connected) is not bool or
                type(mask) is not int or not 0 <= mask < 1 << 32):
            return
        kind = ('connected-nonzero-mask' if mask else 'connected-zero-mask') if connected else 'disconnected'
        # Preserve the original generation budget: these additional observations do not reserve a slot.
        if (kind != 'connected-nonzero-mask' and generation not in other_latest and
                len(other_latest) >= _SWITCH_PAD_GENERATION_LIMIT):
            summary['additionalSnapshotRowsOutsideMemberGenerationLimit'] += 1
            return
    else:
        request = value.get('requestId')
        if (value.get('stage') != 'final' or value.get('resultScope') != 'local-switch-verification' or
                value.get('persona') != 'disabled' or value.get('outcome') != 'failure' or
                not isinstance(value.get('finalReason'), str) or not value['finalReason'] or
                type(request) is not int or not 0 < request < 1 << 64):
            return
        summary['qualifiedFinalRows'] += 1
        if len(summary['examples']) >= _SWITCH_PAD_CONTEXT_LIMIT:
            return
    if generation not in latest and (not is_pad or kind == 'connected-nonzero-mask'):
        if len(latest) >= _SWITCH_PAD_GENERATION_LIMIT:
            if not is_pad:
                summary['finalRowsOutsideMemberGenerationLimit'] += 1
            return
        latest[generation] = None

    witness = _switch_input_locator(row, data, entry, occurrence, digest)
    if is_pad:
        witness.update(buttonMask=mask, diagnosticRecoveryReoffer=value['diagnosticRecoveryReoffer'])
        if kind == 'connected-nonzero-mask':
            latest[generation] = witness
            for example in generation_examples.pop(generation, ()):
                example['nextNonzeroButtonSnapshotInMember'] = witness
        else:
            witness['reportedConnected'] = connected
            other_latest.setdefault(generation, {})[kind] = witness
            for example in other_pending.get(generation, ()):
                slot = example[_SWITCH_PAD_OTHER_CONTEXT_KEY][kind]
                if slot['next'] is None:
                    slot['next'] = witness
    else:
        example = dict(writerPid=operation['writerPid'], writerProcessCreation100ns=operation['writerProcessCreation100ns'],
            powerGeneration=generation, requestId=request, finalRow=witness,
            previousNonzeroButtonSnapshotInMember=latest[generation], nextNonzeroButtonSnapshotInMember=None)
        summary['examples'].append(example)
        xinput['finals'].append((example, _reported_native_wall_time(value.get('time'))))
        generation_examples.setdefault(generation, []).append(example)
        previous_other = other_latest.get(generation, {})
        example[_SWITCH_PAD_OTHER_CONTEXT_KEY] = {
            kind: dict(previous=previous_other.get(kind), next=None) for kind in ('connected-zero-mask', 'disconnected')}
        other_pending.setdefault(generation, []).append(example)


def _switch_input_locator(row, data, entry, occurrence, digest):
    offset, length = row['byteOffset'], row['byteLength']
    return dict(entry=entry, archiveEntryOccurrence=occurrence, memberSha256=digest, line=row['line'],
        byteOffset=offset, byteLength=length,
        rawLineSha256=hashlib.sha256(memoryview(data)[offset:offset+length]).hexdigest())


def _switch_native_line_witness(line, start, data, entry, occurrence, digest):
    lf = data.find(b'\n', start)
    stop = lf + 1 if lf >= 0 else len(data)
    return _switch_input_locator(dict(line=line, byteOffset=start, byteLength=stop-start),
                                 data, entry, occurrence, digest)


def _observe_switch_target_gate(index, operation, row, data, entry, occurrence, digest):
    value = row['value']
    if value['event'] == 'input-host-switch-execution':
        reason = value.get('reason')
        if (value.get('stage') != 'return-continuation-retired' or value.get('resultScope') != 'execution-only' or
                value.get('pending') is not False or value.get('queued') is not False or
                not isinstance(reason, str) or not reason):
            return
        category = 'reportedContinuationRetirement'
        cold = value.get('coldHistoricalReturn')
        details = dict(reason=reason if re.fullmatch(r'[a-z0-9-]{1,96}', reason) else None,
                       coldHistoricalReturn=cold if type(cold) is bool else None)
    elif value['event'] == 'input-host-switch-verification':
        outcome, reason = value.get('outcome'), value.get('finalReason')
        if (value.get('stage') != 'final' or value.get('resultScope') != 'local-switch-verification' or
                outcome not in ('success', 'failure') or not isinstance(reason, str) or not reason):
            return
        category = 'reportedLocal' + outcome.capitalize()
        details = dict(finalReason=reason if re.fullmatch(r'[a-z0-9-]{1,96}', reason) else None)
    elif (value.get('stage') == 'execution-deferred' and
          value.get('reason') in ('complete-target-absence-unproven', _SWITCH_TARGET_PAIRED_RETURN_REASON) and
          value.get('targetAbsenceObserved') is True and value.get('targetAbsenceState') == 'present' and
          value.get('targetAbsenceReason') == 'exact-historical-id-present'):
        category = (_SWITCH_TARGET_PAIRED_RETURN_KEY if value['reason'] == _SWITCH_TARGET_PAIRED_RETURN_REASON
                    else _SWITCH_TARGET_PRESENT)
        details = {key: n for key in ('targetAbsenceScannedNodes', 'originsRemaining', 'unhideAttempts')
                   if type(n := value.get(key)) is int and 0 <= n < 1 << 32}
    else:
        return
    generation, request = value.get('powerGeneration'), value.get('requestId')
    bucket = _reported_writer_bucket(value.get('pid'), value.get('writerProcessCreation100ns'),
                                     (str(operation['writerPid']), operation['writerProcessCreation100ns']))
    if bucket == 'export-writer':
        valid_generation = type(generation) is int and 0 <= generation < 1 << 64
        valid_request = type(request) is int and 0 < request < 1 << 64
        if not valid_generation:
            bucket = 'export-writer-invalid-power-generation'
        elif not valid_request:
            bucket = 'export-writer-invalid-request-id'
        if bucket != 'export-writer' and category != _SWITCH_TARGET_PAIRED_RETURN_KEY:
            pattern = generation if valid_generation else None, request if valid_request else None
            incomplete = index['incompleteRequestKeys']
            if pattern in incomplete or len(incomplete) < _SWITCH_TARGET_GATE_REQUEST_LIMIT:
                if pattern not in incomplete:
                    index['incompleteRequestKeyExamples'][pattern] = _switch_target_incomplete_key_witness(
                        pattern, category, row, data, entry, occurrence, digest)
                incomplete[pattern] += 1
            else:
                if not index['incompleteRequestKeyRowsBeyondLimit']:
                    index['firstIncompleteRequestKeyBeyondLimit'] = _switch_target_incomplete_key_witness(
                        pattern, category, row, data, entry, occurrence, digest)
                index['incompleteRequestKeyRowsBeyondLimit'] += 1
    if category == _SWITCH_TARGET_PAIRED_RETURN_KEY:
        index['pairedReturnCounts'][bucket] += 1
        if bucket not in index['pairedReturnExamples']:
            witness = dict(_switch_input_locator(row, data, entry, occurrence, digest), **details)
            if bucket == 'export-writer':
                witness.update(powerGeneration=generation, requestId=request)
            index['pairedReturnExamples'][bucket] = witness
        return
    index['attributionCounts'][category][bucket] += 1
    if bucket != 'export-writer':
        witnesses = index['attributionExamples'][category]
        if bucket not in witnesses:
            witnesses[bucket] = _switch_input_locator(row, data, entry, occurrence, digest)
        return
    key = generation, request
    if category == 'reportedContinuationRetirement':
        retirements = index['retirements']
        if key not in retirements:
            if len(retirements) >= _SWITCH_TARGET_GATE_REQUEST_LIMIT:
                index['retirementRowsBeyondLimit'] += 1
                return
            retirements[key] = dict(rows=0, firstRetainedRow=dict(
                _switch_input_locator(row, data, entry, occurrence, digest), **details))
        retirements[key]['rows'] += 1
        return
    requests = index['requests']
    if key not in requests and len(requests) >= _SWITCH_TARGET_GATE_REQUEST_LIMIT:
        index['rowsBeyondRequestLimit'] += 1
        return
    categories = requests.setdefault(key, {})
    group = categories.get(category)
    if group is None:
        group = categories[category] = dict(rows=0, firstRetainedRow=dict(
            _switch_input_locator(row, data, entry, occurrence, digest), **details))
        if category == _SWITCH_TARGET_PRESENT:
            group['lastInFirstMember'] = group['firstRetainedRow']
    elif category == _SWITCH_TARGET_PRESENT:
        first = group['firstRetainedRow']
        if (entry, occurrence) != (first['entry'], first['archiveEntryOccurrence']):
            group['lastInFirstMember'] = None
        elif group['lastInFirstMember'] is not None:
            group['lastInFirstMember'] = dict(_switch_input_locator(row, data, entry, occurrence, digest), **details)
    group['rows'] += 1


def _switch_target_gate_order(requests):
    def member(row):
        return row['entry'], row['archiveEntryOccurrence']

    def before(a, b):
        return a['byteOffset'] + a['byteLength'] <= b['byteOffset']

    ordered = []
    for (generation, request), groups in requests.items():
        present, failure = groups.get(_SWITCH_TARGET_PRESENT), groups.get('reportedLocalFailure')
        if present is None or failure is None:
            continue
        first, last, final = present['firstRetainedRow'], present['lastInFirstMember'], failure['firstRetainedRow']
        if failure['rows'] != 1:
            state = 'multiple-retained-failure-rows'
        elif last is None:
            state = 'presence-rows-span-different-zip-members'
        elif member(first) != member(final):
            state = 'different-zip-members'
        elif before(last, final):
            state = 'all-presence-rows-before-failure'
        elif before(final, first):
            state = 'all-presence-rows-after-failure'
        elif before(first, final) and before(final, last):
            state = 'presence-rows-on-both-sides-of-failure'
        else:
            state = 'overlapping-byte-spans'
        ordered.append(dict(powerGeneration=generation, requestId=request, state=state,
                            lastPresenceRowInSingleMember=last))
    return dict(requests=ordered, scope='Retained byte spans within the same ZIP member occurrence only, and only '
        'ordered against one retained local failure row. Does not establish runtime order, current device state, '
        'physical handback, game input or causality.')


def _switch_target_gate_retirement(index, order):
    evidence = []
    missed = index['retirementRowsBeyondLimit']
    for item in order['requests']:
        key = item['powerGeneration'], item['requestId']
        group = index['retirements'].get(key)
        if group is None:
            state = 'retirement-index-budget-exceeded' if missed else 'no-matching-retirement-row-retained'
        elif group['rows'] != 1:
            state = 'multiple-retained-retirement-rows'
        elif item['state'] != 'all-presence-rows-before-failure':
            state = 'presence-before-unique-failure-not-established'
        else:
            retired = group['firstRetainedRow']
            last = item['lastPresenceRowInSingleMember']
            failure = index['requests'][key]['reportedLocalFailure']['firstRetainedRow']
            if (retired['entry'], retired['archiveEntryOccurrence']) != (last['entry'], last['archiveEntryOccurrence']):
                state = 'retirement-in-different-zip-member'
            elif (last['byteOffset'] + last['byteLength'] <= retired['byteOffset'] and
                  retired['byteOffset'] + retired['byteLength'] <= failure['byteOffset']):
                state = 'presence-rows-before-retirement-before-failure'
            else:
                state = 'retirement-not-between-last-presence-and-failure'
        evidence.append(dict(powerGeneration=key[0], requestId=key[1], state=state,
            retirementRows=group['rows'] if group else None if missed else 0,
            firstRetainedRetirementRow=group['firstRetainedRow'] if group else None))
    return dict(requests=evidence, rowsBeyondRequestLimit=missed, requestLimit=_SWITCH_TARGET_GATE_REQUEST_LIMIT,
        scope='Execution-only continuation retirement receipts for the exact export writer, generation and request. '
              'Only same-member byte order is compared. Retirement is not a successful return or proof of cause.')


def _switch_retirement_without_local_final(index):
    witnesses = []
    for (power, request), groups in index['requests'].items():
        if 'reportedLocalSuccess' in groups or 'reportedLocalFailure' in groups:
            continue
        presence = groups.get(_SWITCH_TARGET_PRESENT)
        retirement = index['retirements'].get((power, request))
        if presence is None or retirement is None:
            continue
        witness = retirement['firstRetainedRow']
        last = presence['lastInFirstMember']
        ordered = (retirement['rows'] == 1 and last is not None and
                   (last['entry'], last['archiveEntryOccurrence']) ==
                   (witness['entry'], witness['archiveEntryOccurrence']) and
                   last['byteOffset'] + last['byteLength'] <= witness['byteOffset'])
        witnesses.append(dict(powerGeneration=power, requestId=request, presenceRows=presence['rows'],
            retirementRows=retirement['rows'], firstRetainedRetirementRow=witness,
            presenceBeforeUniqueRetirementInSameMember=ordered))
    return witnesses


def _switch_target_outcome_inventory(requests):
    states, outcomes = collections.Counter(), []
    for (generation, request), groups in requests.items():
        success = groups.get('reportedLocalSuccess', {}).get('rows', 0)
        failure = groups.get('reportedLocalFailure', {}).get('rows', 0)
        presence = groups.get(_SWITCH_TARGET_PRESENT, {}).get('rows', 0)
        if success and failure:
            state = 'conflicting-retained-local-finals'
        elif success + failure > 1:
            state = 'multiple-same-outcome-final-rows'
        elif failure:
            state = 'local-failure-with-retained-presence' if presence else 'local-failure-without-retained-presence'
        elif success:
            state = 'local-success-with-retained-presence' if presence else 'local-success-without-retained-presence'
        else:
            state = 'retained-presence-without-local-final'
        states[state] += 1
        outcomes.append(dict(powerGeneration=generation, requestId=request, state=state,
            localSuccessRows=success, localFailureRows=failure, historicalTargetPresenceRows=presence))
    return dict(requests=outcomes, indexedRequestKeysByState=dict(states),
        scope='Indexed request keys for the exact export writer only. Outcomes and presence are retained row copies. '
              'No retained match does not establish absence or success, and co-occurrence does not establish cause.')


def _switch_target_incomplete_key_witness(pattern, category, row, data, entry, occurrence, digest):
    return dict(_switch_input_locator(row, data, entry, occurrence, digest), receiptCategory=category,
                validPowerGeneration=pattern[0], validRequestId=pattern[1])


def _switch_target_failure_chain(outcomes, retirements, coverage, index):
    retirement_states = {(item['powerGeneration'], item['requestId']): item['state']
                         for item in retirements['requests']}
    scan_complete = coverage.get('state') == 'all-retained-native-lines-inspected'
    assessments, limited, witnesses = [], [], []
    incomplete = index['incompleteRequestKeys']
    beyond_limit = index['incompleteRequestKeyRowsBeyondLimit']
    for item in outcomes['requests']:
        if not item['localFailureRows']:
            continue
        key = item['powerGeneration'], item['requestId']
        byte_state = retirement_states.get(key)
        if item['localSuccessRows']:
            state = 'conflicting-retained-local-finals'
        elif item['localFailureRows'] != 1:
            state = 'multiple-retained-failure-rows'
        elif not scan_complete:
            state = 'native-scan-incomplete'
        elif not item['historicalTargetPresenceRows']:
            state = 'no-matching-presence-row-retained'
        elif byte_state == 'presence-rows-before-retirement-before-failure':
            state = 'ordered-retained-failure-chain'
        else:
            state = 'retained-failure-chain-not-established'
        patterns = [(g, r) for g, r in ((key[0], None), (None, key[1]), (None, None)) if (g, r) in incomplete]
        compatible = sum(incomplete[pattern] for pattern in patterns)
        if (compatible or beyond_limit) and state in ('ordered-retained-failure-chain', 'no-matching-presence-row-retained'):
            limited.append(dict(powerGeneration=key[0], requestId=key[1],
                compatibleIndexedRowCopies=compatible, assessmentBeforeRequestKeyCheck=state))
            if patterns:
                witnesses.append(dict(powerGeneration=key[0], requestId=key[1], compatiblePatterns=[
                    dict(rows=incomplete[pattern], firstRetainedRow=index['incompleteRequestKeyExamples'][pattern])
                    for pattern in patterns]))
            state = 'incomplete-request-key-attribution'
        assessments.append(dict(powerGeneration=key[0], requestId=key[1], state=state,
                                retirementByteOrderState=byte_state))
    return dict(requests=assessments, scope='Assessment of indexed failure requests in retained root Native logs. '
        'An ordered chain requires one local final, a matching retirement between presence and failure, and no '
        'Native scan gaps. This is not evidence of runtime causation, physical return, or game input.',
        **{_SWITCH_TARGET_CHAIN_ATTRIBUTION_KEY: dict(limitedRequests=limited,
            rowsBeyondPatternLimit=beyond_limit, patternLimit=_SWITCH_TARGET_GATE_REQUEST_LIMIT,
            scope='Scope-compatible same-writer receipt rows with incomplete request keys limit the assessment; '
                  'they are not assigned to any request. Pattern overflow may limit all otherwise decisive requests.',
            **{_SWITCH_TARGET_CHAIN_KEY_WITNESSES: dict(requests=witnesses,
                firstRowBeyondPatternLimit=index['firstIncompleteRequestKeyBeyondLimit'],
                scope='First retained row per compatible indexed pattern. The overflow example proves a budget '
                      'limit, not compatibility with any listed request.')})})


def _strip_switch_target_chain_request_key_check(chain):
    attribution = chain.pop(_SWITCH_TARGET_CHAIN_ATTRIBUTION_KEY, {})
    base_states = {(item['powerGeneration'], item['requestId']): item['assessmentBeforeRequestKeyCheck']
                   for item in attribution.get('limitedRequests', ())}
    for item in chain.get('requests', ()):
        key = item['powerGeneration'], item['requestId']
        if key in base_states:
            item['state'] = base_states[key]


def _observe_host_fatal_time(view, writer_birth, row, data, entry, occurrence, digest):
    value = row['value']
    if not isinstance(value, dict) or value.get('kind') != 'fatal':
        return
    tick = value.get('t')
    valid = type(tick) is int and -62135596800000 <= tick <= 253402300799999
    if not valid:
        relation = 'invalid-or-missing-host-utc-ms'
    elif writer_birth is None:
        relation = 'export-writer-birth-unavailable'
    else:
        birth_ms = (int(writer_birth) - _UNIX_EPOCH_FILETIME) // 10000
        relation = ('before-writer-birth-ms' if tick < birth_ms else 'after-writer-birth-ms' if tick > birth_ms
                    else 'same-ms-as-writer-birth')
    counts = view['rowsByRelation']
    counts[relation] = counts.get(relation, 0) + 1
    examples = view['representativeRowByRelation']
    prior = examples.get(relation)
    if prior is None or (valid and tick > prior['reportedUtcUnixMs']):
        examples[relation] = dict(_switch_input_locator(row, data, entry, occurrence, digest),
                                  reportedUtcUnixMs=tick if valid else None)


def _switch_xinput_context(index):
    examples = []
    for final, wall in index['finals']:
        example = {k: final[k] for k in ('writerPid', 'writerProcessCreation100ns', 'powerGeneration', 'requestId', 'finalRow')}
        bounds = {}
        window_counts = dict(before=0, same=0, after=0) if wall is not None else None
        if wall is not None:
            final_time = datetime.fromisoformat(wall)
            for generation, observed, mask, locator in index['rows']:
                if generation != final['powerGeneration']:
                    continue
                side = 'before' if observed < wall else 'after' if observed > wall else 'same'
                delta = datetime.fromisoformat(observed) - final_time
                delta_ms = delta // _ONE_MILLISECOND
                if abs(delta_ms) <= _SWITCH_XINPUT_WINDOW_MS:
                    window_counts[side] += 1
                old = bounds.get(side)
                if old is None or (side == 'before' and observed > old['reportedLogWallTime']) or (
                        side == 'after' and observed < old['reportedLogWallTime']):
                    bounds[side] = dict(locator, reportedLogWallTime=observed, buttonMask=mask, rowsAtTime=1,
                                        reportedWallTimeMinusFinalMs=delta_ms)
                elif observed == old['reportedLogWallTime']:
                    old['rowsAtTime'] += 1
        examples.append(dict(example, finalReportedLogWallTime=wall, examplesByWallTimeRelation=bounds,
                             indexedRowsInWindowByRelation=window_counts))
    return dict(examples=examples, indexedRows=len(index['rows']), rowCopiesBeyondLimit=index['omitted'],
        rowLimit=_SWITCH_XINPUT_LIMIT,
        **{_SWITCH_XINPUT_WINDOW_KEY: dict(radiusMs=_SWITCH_XINPUT_WINDOW_MS, inclusive=True,
            scope='Descriptive window on reported local log times only; counts are indexed nonzero row copies, '
                  'not input events, uptime, continuity, or complete capture. Null means no usable final wall time.')},
        scope='Retained connected nonzero XInput reports for the exact export writer and final power generation. '
              'Nearest indexed local log wall times only; no offset, monotonic order, input continuity, physical '
              'source identity or game delivery inferred. At equal wall time the first retained witness is shown.')


PHYSICAL_IDENTITY_EVENT = 'physical-controller-identity'
PHYSICAL_IDENTITY_SCOPE_MARKER = 'physicalIdentityScopeV1'
PHYSICAL_IDENTITY_SCOPE_FIELDS = {'source': 'raw-input-pnp-resolution',
                                 'observationScope': 'per-interface-identity;selected-interface-trajectory-in-detail'}


def physical_identity_scope_projection(value):
    if (not isinstance(value, dict) or value.get('event') != PHYSICAL_IDENTITY_EVENT or
            PHYSICAL_IDENTITY_SCOPE_MARKER not in value):
        return None
    marker = value[PHYSICAL_IDENTITY_SCOPE_MARKER]
    if type(marker) is not int or marker != 1 or value.get('snapshotReason') not in ('state-change', 'repeat'):
        return {'state': 'invalid-envelope'}
    if conflicts := sorted(PHYSICAL_IDENTITY_SCOPE_FIELDS.keys() & value.keys()):
        return {'state': 'conflicting-inline-fields', 'fields': conflicts}
    return {'state': 'restorable', 'restoredFields': dict(PHYSICAL_IDENTITY_SCOPE_FIELDS)}


def physical_identity_hid_path_projection(value):
    if (not isinstance(value, dict) or value.get('event') != PHYSICAL_IDENTITY_EVENT or
            'hidPathV1' not in value):
        return None
    scope = physical_identity_scope_projection(value)
    if scope is None or scope['state'] != 'restorable':
        return {'state': 'invalid-envelope'}
    return _resolved_identity_hid_path_projection(value)


def _resolved_identity_hid_path_projection(value):
    marker, instance = value['hidPathV1'], value.get('deviceInstanceId')
    if (type(marker) is not int or marker != 1 or value.get('resolved') is not True or not isinstance(instance, str) or
            not instance.startswith('HID\\') or not all(c.isascii() and (c.isalnum() or c in '\\_&-.') for c in instance)):
        return {'state': 'invalid-envelope'}
    if 'sourcePath' in value:
        return {'state': 'conflicting-inline-fields', 'fields': ['sourcePath']}
    path = '\\\\?\\' + instance.lower().replace('\\', '#') + '#{4d1e55b2-f16f-11cf-88cb-001111000030}'
    return {'state': 'restorable', 'restoredFields': {'sourcePath': path}}


def physical_identity_selection_paths_projection(value):
    if not isinstance(value, dict) or value.get('event') != 'physical-controller-identities':
        return None
    sources = value.get('sources')
    if not isinstance(sources, list):
        return None
    restored = []
    marked = False
    for source in sources:
        if isinstance(source, dict) and 'hidPathV1' in source:
            projection = _resolved_identity_hid_path_projection(source)
            if projection['state'] != 'restorable':
                return {'state': projection['state']}
            source = {key: item for key, item in source.items() if key != 'hidPathV1'}
            source.update(projection['restoredFields'])
            marked = True
        restored.append(source)
    return {'state': 'restorable', 'restoredFields': {'sources': restored}} if marked else None


def input_host_dequeue_reason_projection(value):
    marker = 'initialAdmV1'
    if not isinstance(value, dict) or value.get('event') != 'input-host-switch-audit' or marker not in value:
        return None
    if (type(value[marker]) is not int or value[marker] != 1 or value.get('beat') != 'dequeue' or
            value.get('switchWaitSample') is not True):
        return {'state': 'invalid-envelope'}
    if 'reason' in value:
        return {'state': 'conflicting-inline-fields', 'fields': ['reason']}
    return {'state': 'restorable', 'restoredFields': {'reason': 'initial-target-admission'}}


def rog_tree_noise_scope_projection(value):
    marker = 'rogTreeScopeV1'
    if not isinstance(value, dict) or value.get('event') != 'rog.controller-remap-noise-ignored' or marker not in value:
        return None
    if type(value[marker]) is not int or value[marker] != 1:
        return {'state': 'invalid-envelope'}
    if 'scope' in value:
        return {'state': 'conflicting-inline-fields', 'fields': ['scope']}
    return {'state': 'restorable', 'restoredFields': {'scope': 'cached-bound-signature;not-fresh-device-read'}}


def rog_discovery_scope_projection(value):
    marker = 'rogDiscoveryScopeV1'
    if not isinstance(value, dict) or value.get('event') != 'rog.hid-discovery-summary' or marker not in value:
        return None
    schema = value.get('schema')
    if type(schema) is not int or schema != 2 or type(value[marker]) is not int or value[marker] != 1:
        return {'state': 'invalid-envelope'}
    restored = {'interfaceInspectionCoverage': 'not-measured', 'physicalAbsenceProven': False}
    if conflicts := sorted(restored.keys() & value.keys()):
        return {'state': 'conflicting-inline-fields', 'fields': conflicts}
    return {'state': 'restorable', 'restoredFields': restored}


SUMMON_PREFLIGHT_DEFAULTS = {
    'authority': 'unique-game-observation', 'phase': 'before-window-show',
    'foregroundIsGameAuthority': False, 'deviceWorkIssued': False,
}


def summon_preflight_defaults_projection(value):
    marker = 'summonPreflightDefaultsV1'
    if not isinstance(value, dict) or value.get('event') != 'summon-isolation-preflight' or marker not in value:
        return None
    if type(value[marker]) is not int or value[marker] != 1:
        return {'state': 'invalid-envelope'}
    if conflicts := sorted(SUMMON_PREFLIGHT_DEFAULTS.keys() & value.keys()):
        return {'state': 'conflicting-inline-fields', 'fields': conflicts}
    return {'state': 'restorable', 'restoredFields': dict(SUMMON_PREFLIGHT_DEFAULTS)}


SUMMON_SELECTION_DEFAULTS = 'summonSelectionDefaultsV1'


def summon_selection_defaults_projection(value):
    if (not isinstance(value, dict) or value.get('event') != 'summon-isolation-selected' or
            SUMMON_SELECTION_DEFAULTS not in value):
        return None
    marker, mode = value[SUMMON_SELECTION_DEFAULTS], value.get('mode')
    if type(marker) is not int or marker != 1 or mode not in ('light-no-game', 'original'):
        return {'state': 'invalid-envelope'}
    light = mode == 'light-no-game'
    restored = {'authority': 'unique-game-observation', 'nativeBorrowExemptionRequested': light,
                'physicalIsolationPolicy': 'keep-device-steam-navigation-lease' if light else 'original-owner'}
    if conflicts := sorted(key for key in restored if key in value):
        return {'state': 'conflicting-inline-fields', 'fields': conflicts}
    return {'state': 'restorable', 'restoredFields': restored}


SCREEN_MENU_ORIGIN_POWER = 'screenMenuOriginPowerV1'


TOUCHPAD_IDLE_CURSOR_OBSERVER_MARKER = 'touchpadIdleCursorObserverV1'


def touchpad_idle_cursor_observer_projection(value):
    if not isinstance(value, dict) or TOUCHPAD_IDLE_CURSOR_OBSERVER_MARKER not in value:
        return None
    marker = value[TOUCHPAD_IDLE_CURSOR_OBSERVER_MARKER]
    state = value.get('state')
    if (value.get('event') != 'screen-touchpads-state' or value.get('callSite') != 'screenTouchpads.get' or
            type(marker) is not int or marker != 1 or not isinstance(state, dict)):
        return {'state': 'invalid-envelope'}
    mask = value.get('touchpadScopeDefaultsV1', 0)
    if ('cursorVisibilityObserver' in state or
            ('touchpadScopeDefaultsV1' in value and (type(mask) is not int or not 1 <= mask <= 15 or mask & 6))):
        return {'state': 'conflicting-inline-fields'}
    observer = dict.fromkeys(('attempted', 'cleanupPending', 'pending', 'registered'), False)
    observer.update(dict.fromkeys(('coalesced', 'edgeUpdates', 'error', 'generation', 'hiddenQueryDeferrals',
                                   'lastEvent', 'lastEventTick', 'lastUnhookError', 'notifications',
                                   'positionDeferrals', 'posts', 'queries', 'stale', 'unchanged', 'unhookFailures'), 0))
    observer['eventTrace'] = dict(capacity=64, entries=[], total=0, version=2,
                                 scope='WinEvent payload thread only; not hidden-API caller identity or a binding to later GetCursorInfo samples')
    observer['sourceOwnerObservations'] = dict(capacity=16, cursorApiCallerProven=False, entries=[],
        historicalEventProcessProven=False, limitHits=0, perGenerationThreadLimit=8, queriesPending=False, total=0, version=1,
        scope='First source-TID delivery per hook generation, owner queried on existing dispatch. TID reuse/delivery delay remain possible; later events referencing this observation do not prove unchanged ownership.')
    return {'state': 'restorable', 'cursorVisibilityObserver': observer}


TOUCHPAD_IDLE_EXIT_RELEASE_MARKER = 'touchpadIdleExitReleaseV1'
TOUCHPAD_IDLE_CURSOR_CONTEXT_MARKER = 'touchpadIdleCursorContextV1'


def _touchpad_initial_object_status(value, field, key, scope_bit):
    if not isinstance(value, dict) or field not in value:
        return None
    marker, state = value[field], value.get('state')
    if (value.get('event') != 'screen-touchpads-state' or value.get('callSite') != 'screenTouchpads.get' or
            type(marker) is not int or marker != 1 or not isinstance(state, dict)):
        return 'invalid-envelope'
    mask = value.get('touchpadScopeDefaultsV1', 0)
    if (key in state or
            ('touchpadScopeDefaultsV1' in value and (type(mask) is not int or not 1 <= mask <= 15 or mask & scope_bit))):
        return 'conflicting-inline-fields'
    return 'restorable'


def touchpad_idle_exit_release_projection(value):
    status = _touchpad_initial_object_status(value, TOUCHPAD_IDLE_EXIT_RELEASE_MARKER, 'exitInputRelease', 8)
    if status != 'restorable':
        return {'state': status} if status else None
    return {'state': 'restorable', 'exitInputRelease': dict(version=1, terminalAdmissionClosed=False,
            rounds=0, requiredConsecutiveCleanRounds=3, verified=False, checks=[],
            scope='Touchpad sender-owned signals, controlled sources and original window handles only',
            driverReceiptProven=False, downstreamConsumptionProven=False)}


def touchpad_idle_cursor_context_projection(value):
    status = _touchpad_initial_object_status(value, TOUCHPAD_IDLE_CURSOR_CONTEXT_MARKER, 'cursorVisibilityContext', 1)
    if status != 'restorable':
        return {'state': status} if status else None
    return {'state': 'restorable', 'cursorVisibilityContext': dict(version=1, capacity=16, total=0, gestures=0,
            maxCapturesPerGesture=2, entries=[], cursorApiCallerProven=False, windowIdentityHistorical=False,
            windowTextRetained=False, scope='Sequential current-window reads at first active Deck SHOWING/hidden pair only; '
            'WindowFromPoint is context, not hardware hit delivery, cursor owner/API caller, historical process identity, or an atomic snapshot')}


FAN_RUNTIME_ENVELOPE_DEFAULTS = ('source', 'phase', 'deviceType', 'sku', 'provider', 'protocolResult',
    'transportResult', 'callbackResult', 'readback', 'readbackMatch', 'physicalObservation', 'physicalWindow',
    'owner', 'ownerPid', 'generation', 'error', 'timeout')
FAN_POWER_ENVELOPE_EVENTS = ('oem.power-boundary', 'power.remote-resource-settlement',
    'power.suspend-preclose-release-decision', 'power.resume-placeholder-lease-created',
    'power.resume-placeholder-lease-revoked')


def periodic_keyboard_modifiers_projection(row):
    if not isinstance(row, dict) or row.get('event') != 'input-idle-window':
        return None
    mods = row.get('keyboardModifiers')
    if not isinstance(mods, dict) or mods.get('schemaVersion') != 3:
        return None
    limits = {'captureBeginTick': (1 << 64) - 1, 'foregroundPidBefore': 0xffffffff,
              'callingThreadId': 0xffffffff, 'asyncDownMask': 255, 'callingThreadQueueDownMask': 255}
    if (type(row.get('scopeSchema')) is not int or row['scopeSchema'] != 1 or
            type(mods['schemaVersion']) is not int or mods.keys() != {'schemaVersion', *limits} or
            any(type(mods[k]) is not int or not 0 <= mods[k] <= maximum for k, maximum in limits.items())):
        return {'state': 'invalid-v3-shape'}
    return {'state': 'restored', 'fields': {'schemaVersion': 2, 'captureEndTick': mods['captureBeginTick'],
            'foregroundPidAfter': mods['foregroundPidBefore'], 'foregroundStableDuringCapture': True,
            'callingThreadQueueReadOk': True, 'callingThreadQueueError': None}}


IDLE_EMPTY_CHANNEL_MASK = 'emptyChannelMaskV1'
IDLE_CHANNEL_FIELDS = ('physicalBeforePublication', 'actualSubmitAttempts', 'hostAcceptedContent')
IDLE_EMPTY_CHANNEL = dict(samples=0, contentChanges=0, rawActiveFrames=0, meaningfulFrames=0,
                          smallAnalogOnlyFrames=0, haveLast=False, lastContent=None, lastMeaningfulAgeMs=None)


def idle_empty_channels_projection(row):
    if not isinstance(row, dict) or row.get('event') != 'input-idle-window' or IDLE_EMPTY_CHANNEL_MASK not in row:
        return None
    invalid = {'state': 'invalid-empty-channel-mask'}
    mask, schema = row[IDLE_EMPTY_CHANNEL_MASK], row.get('scopeSchema')
    if type(schema) is not int or schema != 1 or type(mask) is not int or not 1 <= mask <= 7:
        return invalid
    fields = {}
    for i, field in enumerate(IDLE_CHANNEL_FIELDS):
        channel = row.get(field)
        if not isinstance(channel, dict):
            return invalid
        if mask & (1 << i):
            if channel.keys() != {'samples'} or type(channel['samples']) is not int or channel['samples'] != 0:
                return invalid
            fields[field] = dict(IDLE_EMPTY_CHANNEL)
        elif not IDLE_EMPTY_CHANNEL.keys() <= channel.keys():
            return invalid
    return {'state': 'restored', 'fields': fields}


IDLE_COUNTER_METADATA_MARKER = 'counterMetadataV1'


def idle_counter_metadata_projection(row, value, *, native):
    marker = IDLE_COUNTER_METADATA_MARKER
    if not isinstance(value, dict) or marker not in value:
        return None
    fields = {'cpuCounterSource': 'GetProcessTimes', 'cpuCounterUnit': '100ns'}
    if native:
        fields['memorySource'] = 'GetProcessMemoryInfo'
    def version_one(mapping, field):
        return isinstance(mapping, dict) and type(mapping.get(field)) is int and mapping[field] == 1
    valid = (row.get('event') == 'input-idle-window' and version_one(row, 'scopeSchema') and
             version_one(row, 'processCostScopeSchema') and version_one(value, marker) and
             version_one(value, 'schemaVersion') and value.get('cpuStatus') == 'observed' and
             value.get('cpuRateAvailable') is True and value.get('cpuCounterAvailable') is True and
             all(type(value.get(k)) is int and 0 < value[k] < (1 << 64) for k in ('pid', 'processCreation100ns')) and
             not (value.keys() & (fields.keys() | {'cpuError', 'win32Error', 'memoryError'})))
    if native:
        valid = valid and value.get('memoryAvailable') is True
    else:
        valid = (valid and version_one(row.get('steamDeckyProcessCost'), 'schemaVersion') and
                 value.get('identityVerified') is True and not (value.keys() & {'memorySource', 'memoryAvailable'}))
    return {'state': 'restored', 'fields': fields} if valid else {'state': 'invalid-compact-counter-metadata'}


def idle_window_counter_metadata_projection(row):
    result = {}
    native = idle_counter_metadata_projection(row, row.get('nativeProcessCost'), native=True)
    if native is not None:
        result['nativeProcessCost'] = native
    steam = row.get('steamDeckyProcessCost')
    if isinstance(steam, dict) and isinstance(steam.get('processes'), list):
        processes = []
        for index, value in enumerate(steam['processes']):
            projection = idle_counter_metadata_projection(row, value, native=False)
            if projection is not None:
                processes.append({'processIndex': index, **projection})
        if processes:
            result['steamDeckyProcesses'] = processes
    return result or None


BACKEND_COST_V3 = 'ymcc-gamepad-backend-cost-v3'
BACKEND_COST_SOURCES = ('bus', 'ui-wm-input', 'ui-timer', 'other')
BACKEND_COST_PURPOSES = ('realtime', 'discovery', 'guard')
BACKEND_COST_APIS = ('canonical', 'ordinal100')
BACKEND_COST_STANDALONE = ('system32Diagnostic', 'msiPoll', 'msiGetDeviceState')
BACKEND_COST_DESCRIPTION = {
    'measurement': 'steady_clock elapsed around calls; not thread CPU or pure hardware I/O',
    'windowSemantics': 'enabled observations since preceding drain; gate gaps may exist; independent atomic counters may straddle emissions',
    'resultCodeCapacityPerRoute': 8,
    'resultCodeAssignment': 'first eight distinct U32 results per route per process; assignments retained across drains; overflow counted with last observed sample',
    'coverage': 'gamepadReadState wrappers (before fault override), MSI Poll/GetDeviceState and System32 diagnostic; lifecycle target probes excluded',
    'msiCanonicalSnapshot': 'published atomic frame copy inside gpRead; no new device call and no separate duration here',
}


def backend_cost_routes_projection(value, *, validate_only=False):
    if not isinstance(value, dict) or value.get('event') != 'input-capture-tick-cost':
        return None
    block = value.get('gpBackendCost')
    if not isinstance(block, dict) or block.get('schema') != BACKEND_COST_V3:
        return None
    def invalid(path, reason):
        result = {'state': 'invalid-v3-shape'}
        if validate_only:
            result['issue'] = dict(path=path, reason=reason)
        return result

    if block.keys() != {'schema', 'xinputWrappers', *BACKEND_COST_STANDALONE}:
        return invalid('gpBackendCost', 'block-fields')

    def uint(n, limit=(1 << 64) - 1):
        return type(n) is int and 0 <= n <= limit

    def snapshot_issue(s, path):
        counters = ('n', 'sumUs', 'maxUs', 'success', 'nonSuccess', 'otherCodeCount')
        if not isinstance(s, dict) or s.keys() != {*counters, 'meanUs', 'lastOtherCodeU32', 'resultCodes'}:
            return invalid(path, 'snapshot-fields')
        for key in counters:
            if not uint(s[key]):
                return invalid(path+'.'+key, 'invalid-counter')
        codes = s['resultCodes']
        # Only check fields derived from the same drained snapshot. Independent
        # counters can legitimately straddle windows and need not sum to n.
        if not (s['meanUs'] is None if not s['n'] else
                uint(s['meanUs']) and s['meanUs'] == s['sumUs'] // s['n']):
            return invalid(path+'.meanUs', 'mean-mismatch')
        if not (s['lastOtherCodeU32'] is None if not s['otherCodeCount'] else
                uint(s['lastOtherCodeU32'], 0xffffffff)):
            return invalid(path+'.lastOtherCodeU32', 'overflow-mismatch')
        if not isinstance(codes, list) or len(codes) > BACKEND_COST_DESCRIPTION['resultCodeCapacityPerRoute']:
            return invalid(path+'.resultCodes', 'invalid-histogram')
        seen = set()
        for i, c in enumerate(codes):
            if not (isinstance(c, dict) and c.keys() == {'codeU32', 'n'} and uint(c['codeU32'], 0xffffffff)
                    and uint(c['n']) and c['n'] > 0):
                return invalid(f'{path}.resultCodes[{i}]', 'invalid-code-count')
            if c['codeU32'] in seen:
                return invalid(f'{path}.resultCodes[{i}].codeU32', 'duplicate-code')
            seen.add(c['codeU32'])

    wrappers = block['xinputWrappers']
    if not isinstance(wrappers, dict) or wrappers.keys() - set(BACKEND_COST_SOURCES):
        return invalid('xinputWrappers', 'invalid-sources')
    for source, purposes in wrappers.items():
        if not isinstance(purposes, dict) or not purposes or purposes.keys() - set(BACKEND_COST_PURPOSES):
            return invalid('xinputWrappers.'+source, 'invalid-purposes')
        for purpose, apis in purposes.items():
            path = f'xinputWrappers.{source}.{purpose}'
            if not isinstance(apis, dict) or not apis or apis.keys() - set(BACKEND_COST_APIS):
                return invalid(path, 'invalid-apis')
            for api, route in apis.items():
                if issue := snapshot_issue(route, path+'.'+api):
                    return issue
    for field in BACKEND_COST_STANDALONE:
        route = block[field]
        if type(route) is int and route == 0:
            continue
        if issue := snapshot_issue(route, field):
            return issue
    if validate_only:
        return {'state': 'valid-v3'}
    # Keep the raw record intact; only exact V3 wrapper omissions expand to V2 zero tokens.
    complete = {src: {purpose: {api: wrappers.get(src, {}).get(purpose, {}).get(api, 0)
                                 for api in BACKEND_COST_APIS} for purpose in BACKEND_COST_PURPOSES}
                for src in BACKEND_COST_SOURCES}
    return {'state': 'restored', 'fields': {**BACKEND_COST_DESCRIPTION, 'xinputWrappers': complete}}


def fan_runtime_envelope_projection(value):
    marker = 'runtimeEnvelopeDefaultsV1'
    if (not isinstance(value, dict) or value.get('eventName') not in (
            'host.runtime-sample', 'hc-operation.return', 'api.request-success', *FAN_POWER_ENVELOPE_EVENTS) or
            marker not in value):
        return None
    if any(type(value.get(key)) is not int or value[key] != expected for key, expected in (
            (marker, 1), ('schemaVersion', 2), ('diagnosticSchemaVersion', 1))):
        return {'state': 'invalid-marker-or-schema'}
    if any(key in value for key in FAN_RUNTIME_ENVELOPE_DEFAULTS):
        return {'state': 'conflicting-inline-fields'}
    if value['eventName'] == 'hc-operation.return':
        detail = value.get('details')
        if (value.get('operation') != 'heartbeat-session-verify' or not isinstance(detail, dict) or
                detail.keys() != {'operation', 'timedOut'} or detail.get('operation') != 'heartbeat-session-verify' or
                detail.get('timedOut') is not False):
            return {'state': 'invalid-heartbeat-return-context'}
    if value['eventName'] == 'api.request-success':
        detail = value.get('details')
        if not isinstance(detail, dict) or detail.keys() != {'requestId', 'method', 'path', 'state', 'durationMs', 'httpStatus'}:
            return {'state': 'invalid-polling-reply-context'}
        duration = detail['durationMs']
        if (value.get('operation') != 'api.request-success' or
                (detail['method'], detail['path']) not in (('GET', '/api/state'), ('POST', '/api/heartbeat')) or
                not isinstance(detail['requestId'], str) or not detail['requestId'] or not isinstance(detail['state'], str) or
                type(detail['httpStatus']) is not int or detail['httpStatus'] != 200 or
                type(duration) not in (int, float) or duration < 0 or (type(duration) is float and not math.isfinite(duration))):
            return {'state': 'invalid-polling-reply-context'}
    if value['eventName'] in FAN_POWER_ENVELOPE_EVENTS:
        detail = value.get('details')
        if (not isinstance(detail, dict) or any(key in detail and detail[key] != 'not-observed'
                                                for key in FAN_RUNTIME_ENVELOPE_DEFAULTS)):
            return {'state': 'invalid-power-envelope-context'}
    return {'state': 'restored', 'fields': dict.fromkeys(FAN_RUNTIME_ENVELOPE_DEFAULTS, 'not-observed')}


def fan_dispatch_begin_copies_projection(value):
    if not isinstance(value, dict) or not isinstance(value.get('details'), dict):
        return None
    details = value['details']
    marker = 'perFanBeginCopiesV1'
    if marker not in details:
        return None
    if (value.get('eventName') != 'hc.fan-dispatch.begin' or type(value.get('schemaVersion')) is not int or
            value['schemaVersion'] != 2 or type(value.get('diagnosticSchemaVersion')) is not int or
            value['diagnosticSchemaVersion'] != 1 or type(details[marker]) is not int or details[marker] != 1):
        return {'state': 'invalid-envelope'}
    if 'perFan' in details:
        return {'state': 'conflicting-inline-fields', 'fields': ['perFan']}
    fan_ids = details.get('fanIds')
    curves = ('requestedCurve', 'normalizedCurve') if 'normalizedCurve' in details else ('requestedCurve',)
    defaults = ('transportResult', 'callbackResult', 'readback', 'readbackMatch', 'physicalObservation',
                'physicalWindow', 'owner')
    if (not isinstance(fan_ids, list) or len(fan_ids) > 8 or
            any(not isinstance(fan, str) or not 0 < len(fan) <= 64 for fan in fan_ids) or
            any(details.get(key) != 'not-observed' for key in defaults) or
            any(not isinstance(details.get(key), list) or
                any(type(point) not in (int, float) or (type(point) is float and not math.isfinite(point))
                    for point in details[key]) for key in curves)):
        return {'state': 'unsupported-details'}
    per_fan = [dict(fanId=fan, **{key: details[key] for key in (*curves, *defaults)}) for fan in fan_ids]
    return {'state': 'restorable', 'restoredFields': {'perFan': per_fan}}


def fan_remote_settlement_resource_projection(value):
    details = value.get('details') if isinstance(value, dict) else None
    marker = 'resourceEvidenceAllReturnedV1'
    if not isinstance(details, dict) or marker not in details:
        return None
    if (value.get('eventName') != 'power.remote-resource-settlement' or
            type(value.get('schemaVersion')) is not int or value['schemaVersion'] != 2 or
            type(value.get('diagnosticSchemaVersion')) is not int or value['diagnosticSchemaVersion'] != 1):
        return {'state': 'unsupported-envelope'}
    if 'resourceEvidence' in details:
        return {'state': 'conflicting-inline-fields'}
    if (type(details[marker]) is not int or details[marker] != 1 or details.get('outcome') != 'Returned' or
            type(details.get('flags')) is not int or details['flags'] != 31 or details.get('delivery') != 'Acknowledged'):
        return {'state': 'invalid-marker-or-settlement'}
    return {'state': 'restorable', 'resourceEvidence': dict(references=0, workers=0, calls=0, sdk=0, leases=0,
            deliveryAttempted=True, delivery='Acknowledged', finalFlags='AllReturned')}


def screen_menu_route_projection(value):
    marker = 'screenMenuRouteV1'
    if not isinstance(value, dict) or value.get('event') != 'screen-standalone-special' or marker not in value:
        return None
    action = value.get('action')
    if (value.get('phase') != 'completed' or value.get('signal') != 'steam-native-button' or
            type(value[marker]) is not int or value[marker] != 1 or type(action) is not int or action not in (1, 2)):
        return {'state': 'invalid-envelope'}
    fields = dict(zip(('actionName', 'menu', 'handler'),
        ('steam-quick-access', 'quick-access', 'OnQuickAccessButtonPressed') if action == 2 else
        ('steam-main-menu', 'main', 'OnHomeButtonPressed')))
    if conflicts := sorted(fields.keys() & value.keys()):
        return {'state': 'conflicting-inline-fields', 'fields': conflicts}
    return {'state': 'restorable', 'restoredFields': fields}


def screen_menu_output_defaults_projection(value):
    marker = 'screenMenuOutputDefaultsV1'
    if not isinstance(value, dict) or value.get('event') != 'screen-standalone-special' or marker not in value:
        return None
    defaults = {'virtual': False, 'inputSubmitted': 0, 'focusChangedByYmcc': False}
    if value.get('phase') != 'completed' or type(value[marker]) is not int or value[marker] != 1:
        return {'state': 'invalid-envelope'}
    if conflicts := sorted(defaults.keys() & value.keys()):
        return {'state': 'conflicting-inline-fields', 'fields': conflicts}
    return {'state': 'restorable', 'restoredFields': defaults}


NATIVE_CONTROL_FIELDS = ('rawLtByte','rawRtByte','lt','rt','ltRaw','rtRaw','lxShort','lyShort','rxShort','ryShort',
    'leftTouchX','leftTouchY','rightTouchX','rightTouchY','leftPressure','rightPressure','gyroX','gyroY','gyroZ',
    'accelX','accelY','accelZ','qw','qx','qy','qz')


def native_control_field_order_projection(value):
    if (not isinstance(value, dict) or value.get('event') != 'input-native-signal-window' or
            'nativeControlFieldOrderSchema' not in value):
        return None
    if any(type(value.get(key)) is not int or value[key] != 1
           for key in ('formatVersion', 'nativeSignalScopeSchema', 'nativeControlFieldOrderSchema')):
        return {'state': 'invalid-marker-or-schema'}
    controls = value.get('allObservedControls')
    if not isinstance(controls, dict) or type(controls.get('schemaVersion')) is not int or controls['schemaVersion'] != 1:
        return {'state': 'invalid-control-window-schema'}
    if 'fieldOrder' in controls:
        return {'state': 'explicit-field-order-preserved'}
    return {'state': 'restored', 'fieldOrder': list(NATIVE_CONTROL_FIELDS)}


XINPUT_ANALOG_FIELDS = ('leftTrigger', 'rightTrigger', 'leftX', 'leftY', 'rightX', 'rightY')


def xinput_digital_change_projection(value):
    field = 'digitalChangeMaskV1'
    if not isinstance(value, dict) or value.get('event') != 'gamepad-xinput-input' or field not in value:
        return None
    mask = value[field]
    if type(mask) is not int or not (mask == 1 or 2 <= mask <= 30 and not mask & 1):
        return {'state': 'invalid-change-mask'}
    reasons = ('initial-sample', 'admitted-mask-changed', 'buttons-changed',
               'left-trigger-threshold-crossed', 'right-trigger-threshold-crossed')
    return {'state': 'reported', 'reasons': [reason for i, reason in enumerate(reasons) if mask & (1 << i)]}


def xinput_analog_zero_projection(value):
    marker = 'xinputAnalogZeroMaskV1'
    if not isinstance(value, dict) or value.get('event') != 'gamepad-xinput-input' or marker not in value:
        return None
    mask = value[marker]
    if type(mask) is not int or not 1 <= mask < (1 << len(XINPUT_ANALOG_FIELDS)):
        return {'state': 'invalid-mask'}
    fields = {}
    for i, field in enumerate(XINPUT_ANALOG_FIELDS):
        if mask & (1 << i):
            if field in value:
                return {'state': 'conflicting-inline-fields'}
            fields[field] = 0
        elif type(value.get(field)) is not int:
            return {'state': 'invalid-inline-fields'}
    return {'state': 'restored', 'fields': fields}


def xinput_default_slot_context_projection(value):
    if not isinstance(value, dict) or value.get('event') != 'gamepad-xinput-input':
        return None
    legacy, v2, v3 = 'xinputDefaultSlotContextV1', 'xinputDefaultSlotContextV2', 'xinputDefaultSlotContextV3'
    markers = [key for key in (legacy, v2, v3) if key in value]
    if len(markers) > 1:
        return {'state': 'conflicting-markers'}
    if not markers:
        return None
    marker = markers[0]
    if type(value[marker]) is not int or value[marker] != 1:
        return {'state': 'invalid-marker'}
    fields = dict(connectedMask=value.get('admittedMask'), primarySlot=0, multipleActive=False,
                  specialXbox=False, rogRawInputSubstitution=False)
    if marker != legacy:
        fields['inputSlotPolicy'] = 'single-lowest-connected-slot'
    connected, mask = value.get('connected'), value.get('admittedMask')
    if marker == v3:
        if 'source' in value or 'admittedMask' in value:
            return {'state': 'conflicting-inline-fields'}
        if type(connected) is not bool:
            return {'state': 'invalid-context'}
        fields.update(source='xinput' if connected else 'none', admittedMask=int(connected), connectedMask=int(connected))
    if any(key in value for key in fields):
        return {'state': 'conflicting-inline-fields'}
    if marker == v3:
        return {'state': 'restored', 'fields': fields}
    if ((marker == legacy and value.get('inputSlotPolicy') != 'single-lowest-connected-slot') or type(connected) is not bool or
            type(mask) is not int or mask != int(connected) or
            value.get('source') != ('xinput' if connected else 'none')):
        return {'state': 'invalid-context'}
    return {'state': 'restored', 'fields': fields}


FOREGROUND_IDLE_RETRY_DEFAULTS = dict(selfHealMaxAttempts=5, selfHealMaxMs=30000, selfHealAttempts=0,
                                      selfHealDueTick=0, desktopReturnRetryAttempts=0, desktopReturnRetryDueTick=0)


def foreground_idle_retry_projection(value):
    marker = 'foregroundIdleRetryDefaultsV1'
    if (not isinstance(value, dict) or value.get('event') not in
            ('native-foreground-isolation', 'msi-native-foreground-isolation') or marker not in value):
        return None
    if type(value[marker]) is not int or value[marker] != 1:
        return {'state': 'invalid-marker'}
    if any(key in value for key in FOREGROUND_IDLE_RETRY_DEFAULTS):
        return {'state': 'conflicting-inline-fields'}
    return {'state': 'restored', 'fields': FOREGROUND_IDLE_RETRY_DEFAULTS.copy()}


def native_ui_action_link_projection(value):
    if (not isinstance(value, dict) or value.get('event') != 'gamepad-ui-input-emitted' or
            value.get('target') != 'yemancc'):
        return None
    v2, v3 = 'uiActionLinkV2', 'uiActionLinkV3'
    if v2 not in value and v3 not in value:
        return None
    if 'uiActionLink' in value or (v2 in value and v3 in value):
        return {'state': 'conflicting-inline-fields'}
    compact = value[v3] if v3 in value else value[v2]
    if not isinstance(compact, list) or len(compact) != 2:
        return {'state': 'invalid-link'}
    session, sequence = compact
    pid = value.get('pid')
    if (type(pid) is not int or not 0 < pid < 1 << 32 or not isinstance(session, str) or
            type(sequence) is not int or not 0 < sequence < 1 << 53):
        return {'state': 'invalid-link'}
    if v3 in value:
        if not re.fullmatch(r'[1-9][0-9]{0,19}', session) or int(session) >= 1 << 64:
            return {'state': 'invalid-link'}
        session = f'{pid}:{session}'
    elif (
            not re.fullmatch(r'[1-9][0-9]{0,9}:[1-9][0-9]{0,19}', session) or
            session.split(':')[0] != str(pid) or int(session.split(':')[1]) >= 1 << 64):
        return {'state': 'invalid-link'}
    return {'state': 'restored', 'fields': {'uiActionLink': {'schema': 1, 'session': session, 'sequence': sequence}}}


def system_xinput_disconnected_slots_projection(value):
    marker = 'disconnectedSlotZerosV1'
    if not isinstance(value, dict) or value.get('event') != 'system-xinput-readback' or marker not in value:
        return None
    mask = value.get('connectedMask')
    if (type(value[marker]) is not int or value[marker] != 1 or type(mask) is not int or not 0 <= mask < 15 or
            type(value.get('observerScopeSchema')) is not int or value['observerScopeSchema'] != 1 or
            value.get('reason') != 'buttons-change' or value.get('source') != 'system32-xinput1_4' or
            'observerScope' in value or 'available' in value):
        return {'state': 'invalid-envelope'}
    fields = {}
    for slot in range(4):
        for name in (f'packets{slot}', f'buttons{slot}'):
            if mask & (1 << slot):
                if type(value.get(name)) is not int:
                    return {'state': 'missing-or-invalid-connected-field'}
            elif name in value:
                return {'state': 'conflicting-inline-fields'}
            else:
                fields[name] = 0
    return {'state': 'restored', 'fields': fields}


def mouse_publication_digest(row):
    """Private equality key for a decoded Native publication, not a raw-line locator."""
    return hashlib.sha256(json.dumps(row,sort_keys=True,ensure_ascii=True,separators=(',',':')).encode('ascii')).digest()


def mouse_isolation_snapshot(row):
    # Policy and isolation are sampled separately. A missing request
    # object differs from a retained request whose input has retired.
    supported='desktopIsolationTrialSupported'
    field='desktopIsolationRequestInput'
    extras=('SequenceV1','RequestPower','RequestStartedTick','VisibilityStarted','RefreshTick','ReconnectFlags',
            'ExternalLoan','StartupRetrySpent','RootReturnedTick','ResumeTick')
    if row.get(supported) is not True or field not in row or row[field] is None:
        if any('desktopIsolation'+name in row for name in extras):
            return 'conflict'
        if supported not in row:
            return 'unreported' if field not in row else 'unqualified'
        if row[supported] is False:
            return 'unsupported' if field not in row else 'conflict'
        if row[supported] is not True:
            return 'invalid'
        return 'no-request' if field in row else 'missing-input'
    value=row[field]
    if type(value) is not int:
        return 'invalid'
    return {-3:'yielding',-2:'stopping',-1:'retired',0:'waiting',1:'fresh',2:'output-claimed'}.get(value,'unknown-value')


def mouse_observer_identity(row,stamp,isolation):
    # The observer reads a separate request pointer after the policy
    # decision. Neither a policy sequence nor elapsed time identifies it.
    if 'requestSequence' not in stamp:
        return 'unexpected-field' if 'desktopIsolationSequenceV1' in row else 'not-applicable'
    if isolation=='no-request':
        return 'no-observed-request'
    if isolation not in ('yielding','stopping','retired','waiting','fresh','output-claimed'):
        return 'unqualified'
    if 'desktopIsolationSequenceV1' not in row:
        return 'unreported'
    seq,power=row['desktopIsolationSequenceV1'],row.get('desktopIsolationRequestPower')
    if not all(type(v) is int and 0<v<1<<64 for v in (seq,power)):
        return 'invalid'
    if power!=stamp['requestPowerGeneration']:
        return 'different-power'
    return 'same-key' if seq==stamp['requestSequence'] else 'different-sequence'


def mouse_backend_defaults_projection(value):
    marker = 'mouseBackendDefaultsV1'
    if not isinstance(value, dict) or value.get('event') != 'mouse-mode-context' or marker not in value:
        return None
    if type(value[marker]) is not int or value[marker] != 1:
        return {'state': 'invalid-marker'}
    fields = dict(ymccAvailable=True, joyxoffAvailable=True, joyxoffOn=False, desktopVirtualBlocked=False,
                  mappingVerified=False, foregroundTransientGraceMs=250)
    if any(key in value for key in fields):
        return {'state': 'conflicting-inline-fields'}
    if value.get('backend') != 'ymcc' or value.get('verification') != 'backend-state' or 'cachedWindowSample' in value:
        return {'state': 'invalid-context'}
    return {'state': 'restored', 'fields': fields}


def mouse_empty_foreground_projection(value):
    marker = 'mouseEmptyForegroundV1'
    if not isinstance(value, dict) or value.get('event') != 'mouse-mode-context' or marker not in value:
        return None
    if type(value[marker]) is not int or value[marker] != 1:
        return {'state': 'invalid-marker'}
    fields = dict(foregroundImage='', foregroundClass='', foregroundCategory='', gameObservation='',
                  foregroundCreated='0')
    if any(key in value for key in fields):
        return {'state': 'conflicting-inline-fields'}
    if value.get('backendReadbackFresh') is not False or 'cachedWindowSample' in value:
        return {'state': 'invalid-context'}
    return {'state': 'restored', 'fields': fields}


MONITOR_INVENTORY_FALLBACK_FLAGS = ('mandatory', 'basicValid', 'foreground', 'selective', 'topologyChanged',
                                    'workingSetDue', 'available')


def monitor_inventory_fallback_flags_projection(value):
    marker = 'fallbackFlagsV1'
    if (not isinstance(value, dict) or value.get('event') != 'monitor-inventory-detail-fallback' or
            marker not in value):
        return None
    mask = value[marker]
    if type(mask) is not int or not 0 <= mask < 1 << len(MONITOR_INVENTORY_FALLBACK_FLAGS):
        return {'state': 'invalid-mask'}
    if any(field in value for field in MONITOR_INVENTORY_FALLBACK_FLAGS):
        return {'state': 'conflicting-inline-fields'}
    return {'state': 'restored', 'fields': {field: bool(mask & (1 << i))
            for i, field in enumerate(MONITOR_INVENTORY_FALLBACK_FLAGS)}}


MONITOR_INVENTORY_FAILURE_DEFAULTS = dict(firstFailureStage=0, firstFailureCode=0,
                                          firstFailurePid=0, firstFailureSequence='0')


def monitor_inventory_process_birth_projection(value):
    marker = 'birthFromWriterV1'
    if (not isinstance(value, dict) or value.get('event') != 'monitor-inventory-detail-fallback' or
            marker not in value):
        return None
    if type(value[marker]) is not int or value[marker] != 1:
        return {'state': 'invalid-marker'}
    if 'processBirth' in value or 'producerWriterProcessCreation100ns' in value:
        return {'state': 'conflicting-inline-fields'}
    birth = value.get('writerProcessCreation100ns')
    if not isinstance(birth, str) or not re.fullmatch(r'[1-9][0-9]{0,19}', birth) or int(birth) >= 1 << 64:
        return {'state': 'invalid-writer-birth'}
    return {'state': 'restored', 'fields': {'processBirth': birth}}


def monitor_inventory_failure_projection(value):
    marker = 'firstFailureDefaultsV1'
    if (not isinstance(value, dict) or value.get('event') != 'monitor-inventory-detail-fallback' or
            marker not in value):
        return None
    if type(value[marker]) is not int or value[marker] != 1:
        return {'state': 'invalid-marker'}
    if any(field in value for field in MONITOR_INVENTORY_FAILURE_DEFAULTS):
        return {'state': 'conflicting-inline-fields'}
    return {'state': 'restored', 'fields': MONITOR_INVENTORY_FAILURE_DEFAULTS.copy()}


def monitor_inventory_outcome(value):
    """Interpret the two independent reported outcomes, without filling legacy gaps."""
    flags = monitor_inventory_fallback_flags_projection(value)
    raw_available = value.get('available')
    if flags is None:
        availability = ('not-reported' if 'available' not in value else 'invalid' if type(raw_available) is not bool
                        else 'available' if raw_available else 'unavailable')
    elif flags['state'] != 'restored':
        availability = flags['state']
    else:
        availability = 'available' if flags['fields']['available'] else 'unavailable'
    marker = monitor_inventory_failure_projection(value)
    result = {'availability': availability}
    if marker is not None:
        result['firstFailureState'] = 'no-first-failure-recorded' if marker['state'] == 'restored' else marker['state']
        return result
    keys = MONITOR_INVENTORY_FAILURE_DEFAULTS
    if not (keys.keys() & value.keys()):
        return dict(result, firstFailureState='not-reported')
    stage, code, pid, seq = (value.get(key) for key in keys)
    if (any(type(v) is not int or not 0 <= v < 1 << 32 for v in (stage, code, pid)) or
            not isinstance(seq, str) or re.fullmatch(r'0|[1-9][0-9]{0,19}', seq) is None or int(seq) >= 1 << 64):
        return dict(result, firstFailureState='invalid-inline-fields')
    if stage == 0 and code == pid == 0 and seq == '0':
        return dict(result, firstFailureState='no-first-failure-recorded')
    stages = ('', 'open', 'memory', 'times', 'birth', 'name', 'wait')
    if not 1 <= stage < len(stages):
        return dict(result, firstFailureState='invalid-inline-fields')
    return dict(result, firstFailureState='reported-first-failure', firstFailureStage=stages[stage],
                firstFailure=dict(stage=stage, code=code, candidatePid=pid, sequence=seq))


COMMON_HID_READ_SCOPE_DEFAULTS = dict(
    diagnosticOnly=True, absenceIsControllerFault=False, repairRequested=False, gameConsumptionProven=False,
    minimumReasonChangeMs=1000, waitingRepeatMs=10000,
    scope='original read-path observation; bounded read-only process registration; no input authority or recovery action')
COMMON_HID_READ_NESTED_DEFAULTS = {
    'pipeline': dict(snapshotAtomic=False,
                     scope='current-process diagnostic-enabled observations only; no device absence or delivery proof'),
    'isolationSharedReader': dict(scope='actual completed shared HID reads; separate from Raw Input pipeline counters'),
    'eligibility': dict(scope="this read's original short-circuit conditions; null means not evaluated; no extra platform query"),
}
COMMON_HID_REGISTRATION_DEFAULTS = dict(evidenceVersion=2,
    scope='current-process raw-input registration snapshot;not OS report delivery', capacity=32, controlsChanged=False)
COMMON_HID_ELIGIBILITY_BITS = ('captureEnabled', 'externalPriorityPermits', 'physicalReleasePermits', 'fseActive')


def common_hid_read_scope_projection(value):
    marker = 'commonHidScopeV1'
    if not isinstance(value, dict) or value.get('event') != 'gamepad-common-hid-observation':
        return None
    registration = value.get('registration')
    registration_marked = isinstance(registration, dict) and 'commonHidRegistrationV1' in registration
    eligibility = value.get('eligibility')
    eligibility_marked = isinstance(eligibility, dict) and 'valueMaskV1' in eligibility
    if marker not in value:
        if eligibility_marked:
            return {'state': 'eligibility-marker-without-scope'}
        return {'state': 'registration-marker-without-scope'} if registration_marked else None
    if any(type(value.get(k)) is not int or value[k] != 1 for k in ('schemaVersion', marker)):
        return {'state': 'invalid-marker-or-schema'}
    kind = value.get('observationKind')
    if kind not in ('first-or-changed', 'steady-sample', 'pipeline-update') or any(
            not isinstance(value.get(k), dict) for k in COMMON_HID_READ_NESTED_DEFAULTS):
        return {'state': 'invalid-observation-shape'}
    if kind == 'pipeline-update' and (type(value.get('applicableSession')) is not bool or
            type(value.get('selected')) is not bool or (value['applicableSession'] and not value['selected'])):
        return {'state': 'invalid-pipeline-update-context'}
    if COMMON_HID_READ_SCOPE_DEFAULTS.keys() & value.keys() or any(
            defaults.keys() & value[k].keys() for k, defaults in COMMON_HID_READ_NESTED_DEFAULTS.items()):
        return {'state': 'conflicting-inline-fields'}
    nested = {k: defaults.copy() for k, defaults in COMMON_HID_READ_NESTED_DEFAULTS.items()}
    if eligibility_marked:
        evaluated, flags = eligibility.get('evaluatedMask'), eligibility['valueMaskV1']
        if (type(evaluated) is not int or not 0 <= evaluated <= 15 or type(flags) is not int or
                not 0 <= flags <= 15 or flags & ~evaluated):
            return {'state': 'invalid-eligibility-masks'}
        if any(key in eligibility for key in COMMON_HID_ELIGIBILITY_BITS):
            return {'state': 'conflicting-inline-eligibility-fields'}
        nested['eligibility'].update({key: bool(flags & (1 << i)) if evaluated & (1 << i) else None
                                      for i, key in enumerate(COMMON_HID_ELIGIBILITY_BITS)})
    if registration_marked:
        flag = registration['commonHidRegistrationV1']
        if type(flag) is not int or flag != 1:
            return {'state': 'invalid-registration-marker'}
        if COMMON_HID_REGISTRATION_DEFAULTS.keys() & registration.keys():
            return {'state': 'conflicting-inline-registration-fields'}
        nested['registration'] = COMMON_HID_REGISTRATION_DEFAULTS.copy()
    return dict(state='restored', observationKind=kind, fields=COMMON_HID_READ_SCOPE_DEFAULTS.copy(), nestedFields=nested)


def common_hid_read_encoding_state(row):
    projection = common_hid_read_scope_projection(row) or {}
    state = projection.get('state')
    if state == 'restored' and 'captureEnabled' in projection['nestedFields']['eligibility']:
        return ('restored-with-eligibility-v1-and-registration-v1' if 'registration' in projection['nestedFields']
                else 'restored-with-eligibility-v1')
    if state == 'restored' and 'registration' in projection['nestedFields']:
        return 'restored-with-registration-v1'
    return state


def sleep_device_tree_idle_projection(value):
    if not isinstance(value, dict) or value.get('event') != 'sleep-device-tree-sample':
        return None
    legacy, current = 'idleDetailsV1', 'idleDetailsV2'
    if legacy not in value and current not in value:
        return None
    if legacy in value and current in value:
        return {'state': 'conflicting-markers'}
    marker = current if current in value else legacy
    if type(value[marker]) is not int or value[marker] != 1 or (marker == legacy and value.get('factEvent') != 'device-change'):
        return {'state': 'invalid-marker-or-context'}
    if marker == current and 'factEvent' in value:
        return {'state': 'conflicting-inline-fact-event'}
    if 'details' in value:
        return {'state': 'conflicting-inline-details'}
    result = {'state': 'restored', 'details': dict(code=7, guardEnabled=True, resleepEnabled=False,
              retryCandidate=True, standbyAgeEligible=False, standbyAgeMs=0, userStandby=False)}
    if marker == current:
        result['factEvent'] = 'device-change'
    return result


def bus_rate_sample_derived_projection(value):
    if (not isinstance(value, dict) or value.get('event') != 'input-capture-bus-rate-sample' or
            type(value.get('busRateSampleScope')) is not int or value['busRateSampleScope'] not in (2, 3, 4, 5)):
        return None
    zero_busy = value['busRateSampleScope'] in (3, 4, 5)
    default_publish = value['busRateSampleScope'] in (4, 5)
    zero_flags = value['busRateSampleScope'] == 5
    if ('meanIntervalUs' in value or 'excessiveCallbackRate' in value or (zero_busy and 'busySkips' in value) or
            (default_publish and 'expectedPublishHz' in value) or (zero_flags and 'rateFlags' in value)):
        return {'state': 'conflicting-inline-fields'}
    if any(k in value and (type(value[k]) is not type(expected) or value[k] != expected)
           for k, expected in (('dispatch', 'direct-timer-callback'), ('highRateThresholdMultiplier', 2))):
        return {'state': 'conflicting-inline-fields'}
    ticks, window, flags = (value.get(k) for k in ('tickCount', 'windowMs', 'rateFlags'))
    if zero_flags:
        flags = 0
    signed_max = (1 << 63) - 1
    if (any(type(x) is not int for x in (ticks, window, flags)) or not 0 <= ticks <= signed_max or
            not 1 <= window <= signed_max // 1000 or not 0 <= flags <= 7):
        return {'state': 'invalid-source-fields'}
    fields = {'meanIntervalUs': window * 1000 // (ticks - 1) if ticks > 1 else 0,
              'excessiveCallbackRate': bool(flags & 4)}
    if zero_busy:
        if flags or not ticks or not 1000 <= window <= 2000 or 'windowInterruption' in value:
            return {'state': 'invalid-zero-busy-scope'}
        fields['busySkips'] = 0
    if default_publish:
        fields['expectedPublishHz'] = 125
    if zero_flags:
        fields['rateFlags'] = 0
    return {'state': 'restored', 'fields': fields}


WIN5_GUIDE_EPOCH_CHECKS = {
    'power': ('readPower', 1 << 64), 'topology': ('readTopology', 1 << 32),
    'identity': ('readIdentity', 1 << 32), 'virtual-intent': ('virtualIntentRevision', 1 << 64),
    'virtual-intent-writer-active': (None, 1 << 32),
}


def win5_guide_read_epoch_projection(value):
    if not isinstance(value, dict) or value.get('event') != 'win5-menu-guide-read':
        return None
    if 'readEpochMismatchV1' not in value:
        return {'state': 'not-reported'} if value.get('readEpochsStable') is False else None
    mismatch = value['readEpochMismatchV1']
    if (type(value.get('schema')) is not int or value['schema'] != 1 or value.get('readEpochsStable') is not False or
            not isinstance(mismatch, dict) or mismatch.keys() != {'firstFailedCheck', 'observedValue'}):
        return {'state': 'invalid-mismatch'}
    check = mismatch['firstFailedCheck']
    if not isinstance(check, str) or check not in WIN5_GUIDE_EPOCH_CHECKS:
        return {'state': 'invalid-mismatch'}
    key, limit = WIN5_GUIDE_EPOCH_CHECKS[check]
    expected, observed = value.get(key) if key is not None else 0, mismatch['observedValue']
    if any(type(v) is not int or not 0 <= v < limit for v in (expected, observed)):
        return {'state': 'invalid-mismatch'}
    if expected == observed:
        return {'state': 'conflicting-mismatch'}
    return dict(state='reported-first-mismatch', firstFailedCheck=check, expectedValue=expected, observedValue=observed)


def win5_guide_omission_projection(value):
    if not isinstance(value, dict) or value.get('event') != 'win5-menu-guide-read':
        return None
    count = value.get('omittedRows')
    def uint(item):
        return type(item) is int and 0 <= item < 1 << 64

    if 'omissionReceiptV1' not in value:
        if value.get('observationKind') == 'omission-catchup':
            return {'state': 'missing-receipt'}
        if 'omittedRows' not in value:
            return None
        return ({'state': 'reported-count-only', 'omittedRows': count} if uint(count) else
                {'state': 'invalid-count'})
    receipt = value['omissionReceiptV1']
    fields = ('firstOmittedTick', 'lastOmittedTick', 'omittedSampledEdges')
    now = value.get('observedTick')
    if (type(value.get('schema')) is not int or value['schema'] != 1 or not uint(count) or not count or
            value.get('observationKind') not in ('first-or-changed', 'omission-catchup') or not uint(now) or
            not isinstance(receipt, dict) or receipt.keys() != set(fields) or not all(uint(receipt[k]) for k in fields)):
        return {'state': 'invalid-receipt'}
    if not receipt['firstOmittedTick'] <= receipt['lastOmittedTick'] <= now or receipt['omittedSampledEdges'] > 4 * count:
        return {'state': 'conflicting-receipt'}
    return {'state': 'reported-omission', 'omittedRows': count, **receipt}


def win5_guide_read_window_projection(value):
    marker = 'readWindowDerivedV1'
    if not isinstance(value, dict) or value.get('event') != 'win5-menu-guide-read' or marker not in value:
        return None
    if any(type(value.get(key)) is not int or value[key] != 1 for key in ('schema', marker)):
        return {'state': 'invalid-marker-or-schema'}
    if 'readWindowMs' in value or 'embeddedMenuVerified' in value:
        return {'state': 'conflicting-inline-fields'}
    start, end = value.get('readStartedTick'), value.get('observedTick')
    if type(start) is not int or type(end) is not int or not 0 <= start <= end < 1 << 64:
        return {'state': 'invalid-read-ticks'}
    return {'state': 'restored', 'fields': {'readWindowMs': end - start, 'embeddedMenuVerified': False}}


def restore_win5_guide_slot_defaults(value):
    marker = 'slotPathFromCacheV1'
    idle_marker = 'idleSlotMaskV1'
    disconnected_marker = 'canonicalDisconnectedMaskV1'
    known_marker = 'knownSlotMaskV1'
    if (not isinstance(value, dict) or value.get('event') != 'win5-menu-guide-read' or
            not any(k in value for k in ('slotDefaultsV1', marker, idle_marker, disconnected_marker, known_marker))):
        return value, None
    if any(type(value.get(key)) is not int or value[key] != 1 for key in ('schema', 'slotDefaultsV1')):
        return value, 'invalid-marker-or-schema'
    slots = value.get('slots')
    if not isinstance(slots, list) or len(slots) != 4 or any(
            not isinstance(slot, dict) or type(slot.get('slot')) is not int or slot['slot'] != i
            for i, slot in enumerate(slots)):
        return value, 'invalid-slot-order-or-shape'
    mask, source = 0, None
    if marker in value:
        mask = value[marker]
        cache = value.get('selectedPhysicalCache')
        source = cache.get('xusbPath') if isinstance(cache, dict) else None
        if type(mask) is not int or not 1 <= mask <= 15 or not isinstance(source, str) or not source:
            return value, 'invalid-slot-cache-path'
        if any(mask & (1 << i) and 'slotPhysicalPath' in slot for i, slot in enumerate(slots)):
            return value, 'conflicting-slot-cache-path'
    idle_mask = value.get(idle_marker, 0)
    if idle_marker in value:
        if type(idle_mask) is not int or not 1 <= idle_mask <= 15:
            return value, 'invalid-idle-slot-mask'
        if mask & idle_mask or any(idle_mask & (1 << i) and slot.keys() != {'slot'} for i, slot in enumerate(slots)):
            return value, 'conflicting-idle-slot-fields'
    disconnected_mask = value.get(disconnected_marker, 0)
    if disconnected_marker in value:
        if type(disconnected_mask) is not int or not 1 <= disconnected_mask <= 15:
            return value, 'invalid-disconnected-slot-mask'
        if disconnected_mask & idle_mask or any(disconnected_mask & (1 << i) and
                ('status' in slot or 'canonicalRc' in slot) for i, slot in enumerate(slots)):
            return value, 'conflicting-disconnected-slot-fields'
    known_mask = value.get(known_marker, 0)
    if known_marker in value:
        if type(known_mask) is not int or not 1 <= known_mask <= 15:
            return value, 'invalid-known-slot-mask'
        if known_mask & (idle_mask | disconnected_mask) or any(known_mask & (1 << i) and
                (slot.get('status') not in ('up', 'down') or
                 any(k in slot for k in ('canonicalRc', 'ordinalRc', 'ordinalGuideDown'))) for i, slot in enumerate(slots)):
            return value, 'conflicting-known-slot-fields'
    defaults = dict.fromkeys(('canonicalPacket', 'canonicalRc', 'ordinalEventCount', 'ordinalGuideDown',
                              'ordinalRc', 'sampledBitEdge', 'slotPhysicalPath'))
    defaults.update(admitted=False, classifiedVirtual=False, identityUnknown=False, slotIdentityResolvedEpoch=0)
    expanded = {**value, 'slots': [{**defaults, **slot} for slot in slots]}
    del expanded['slotDefaultsV1']
    if idle_mask:
        del expanded[idle_marker]
        for i, slot in enumerate(expanded['slots']):
            if idle_mask & (1 << i):
                slot.update(status='not-polled', slotEpisode=0)
    if mask:
        del expanded[marker]
        for i, slot in enumerate(expanded['slots']):
            if mask & (1 << i):
                slot['slotPhysicalPath'] = source
    if disconnected_mask:
        del expanded[disconnected_marker]
        for i, slot in enumerate(expanded['slots']):
            if disconnected_mask & (1 << i):
                slot.update(status='canonical-failed', canonicalRc=1167)
    if known_mask:
        del expanded[known_marker]
        for i, slot in enumerate(expanded['slots']):
            if known_mask & (1 << i):
                slot.update(canonicalRc=0, ordinalRc=0, ordinalGuideDown=slot['status'] == 'down')
    return expanded, 'restored'


def foreground_refresh_writer_job_projection(value):
    if not isinstance(value, dict) or value.get('event') not in (
            'native-foreground-isolation', 'msi-native-foreground-isolation'):
        return None
    writer = value.get('nativeRefreshWriter')
    marker = 'jobNameFromAttemptV1'
    if not isinstance(writer, dict) or marker not in writer:
        return None
    attempt = writer.get('attemptId')
    if (type(writer[marker]) is not int or writer[marker] != 1 or
            writer.get('writerFence') != 'inherited-exclusive-owner-file-v1' or
            type(attempt) is not str or not 0 < len(attempt) <= 100 or attempt in ('.', '..') or
            re.fullmatch(r'[A-Za-z0-9_{}:.\-]+', attempt) is None):
        return {'state': 'invalid-envelope'}
    if 'jobName' in writer:
        return {'state': 'conflicting-inline-fields', 'fields': ['jobName']}
    return {'state': 'restorable', 'jobName': 'Local\\YMCC.Native.Refresh.' + attempt}


def screen_menu_focus_cache_projection(value):
    marker = 'afterFocusCacheFromBeforeV1'
    key = 'steamFocusCache'
    if not isinstance(value, dict) or value.get('event') != 'screen-standalone-special':
        return None
    target = value.get('menuTarget')
    context = target.get('inputContext') if isinstance(target, dict) else None
    if not isinstance(context, dict) or marker not in context:
        return None
    before, after = context.get('before'), context.get('after')
    cache = before.get(key) if isinstance(before, dict) else None
    if (value.get('phase') != 'completed' or type(context[marker]) is not int or context[marker] != 1 or
            type(context.get('schema')) is not int or context['schema'] != 1 or
            context.get('scope') != 'selected-overlay-cached-navigation' or
            context.get('diagnosticOnly') is not True or context.get('atomic') is not False or
            not isinstance(after, dict) or not isinstance(cache, dict) or len(cache) != 9 or
            any(type(field) not in (str, int, bool, type(None)) for field in cache.values())):
        return {'state': 'invalid-envelope'}
    if key in after:
        return {'state': 'conflicting-inline-fields', 'fields': [key]}
    return {'state': 'restorable', 'afterSteamFocusCache': dict(cache)}


def screen_menu_origin_projection(value):
    marker = SCREEN_MENU_ORIGIN_POWER
    if not isinstance(value, dict) or value.get('event') != 'screen-standalone-special' or marker not in value:
        return None
    if 'menuActionOrigin' in value:
        return {'state': 'conflicting-inline-fields', 'fields': ['menuActionOrigin']}
    power = value[marker]
    ids = ('requestId', 'generation')
    if (value.get('phase') != 'completed' or not isinstance(power, str) or
            not re.fullmatch(r'0|[1-9][0-9]{0,19}', power) or int(power) >= 1 << 64 or
            any(type(value.get(k)) is not int or not 0 < value[k] < 1 << 64 for k in ids)):
        return {'state': 'invalid-envelope'}
    origin = {'schema': 1, 'channel': 'screen', 'powerGeneration': power, 'powerSource': 'native-before-action-queue',
              **{k: str(value[k]) for k in ids}}
    return {'state': 'restorable', 'restoredFields': {'menuActionOrigin': origin}}


HIDHIDE_TARGET_LISTS = ('physicalTargets', 'gameInputTargets', 'excludedNonGameTargets')


def hidhide_target_inventory_projection(value):
    marker = 'targetInventoryCopiesV1'
    if not isinstance(value, dict) or value.get('event') != 'hidhide.visibility-snapshot' or marker not in value:
        return None
    lists, inventory = value[marker], value.get('targetInventory')
    if (not isinstance(lists, dict) or not lists or not set(lists).issubset(HIDHIDE_TARGET_LISTS) or
            not isinstance(inventory, list) or not 1 <= len(inventory) <= 64):
        return {'state': 'invalid-envelope'}
    if conflicts := sorted(set(value) & set(lists)):
        return {'state': 'conflicting-inline-fields', 'fields': conflicts}
    instances = [entry.get('instance') if isinstance(entry, dict) else None for entry in inventory]
    restored = {}
    for field, entries in lists.items():
        if not isinstance(entries, list) or not 1 <= len(entries) <= 64:
            return {'state': 'invalid-list'}
        physical = field == 'physicalTargets'
        expanded = []
        references = 0
        for entry in entries:
            if physical and (not isinstance(entry, dict) or type(entry.get('hidden')) is not bool):
                return {'state': 'invalid-list'}
            target = entry.get('instance') if physical else entry
            if isinstance(target, str):
                expanded.append(entry)
            else:
                if type(target) is not int or not 0 <= target < len(instances):
                    return {'state': 'invalid-index'}
                instance = instances[target]
                if not isinstance(instance, str) or not instance or instances.count(instance) != 1:
                    return {'state': 'invalid-index'}
                expanded.append({**entry, 'instance': instance} if physical else instance)
                references += 1
        if not references:
            return {'state': 'invalid-list'}
        restored[field] = expanded
    return {'state': 'restorable', 'restoredFields': restored}


BATTERY_CLIENT_IDENTITY_MEMBER = re.compile(r'battery-charge-client\.log(?:\.(?:prev|previous|[0-9]+))?')
BATTERY_CLIENT_IDENTITY_FIELDS = {
    'assemblyPath': 'componentPath', 'processPath': 'nativePath', 'execution': 'execution',
    'implementation': 'implementation', 'sourceId': 'sourceId', 'protocol': 'protocol',
    'pollingIntervalMs': 'pollingIntervalMs',
}


def battery_client_identity_projection(value):
    detail = value.get('detail') if isinstance(value, dict) else None
    if not isinstance(detail, dict) or 'hostIdentitySharesRuntimeV1' not in detail:
        return None
    host, runtime = detail.get('hostIdentity'), detail.get('runtime')
    if (detail['hostIdentitySharesRuntimeV1'] is not True or value.get('event') != 'request-result' or
            type(value.get('schema')) is not int or value['schema'] != 1 or not isinstance(host, dict) or
            not isinstance(runtime, dict) or runtime.get('execution') != 'in-process'):
        return {'state': 'invalid-envelope'}
    present = sorted(BATTERY_CLIENT_IDENTITY_FIELDS.keys() & host.keys())
    if present:
        return {'state': 'conflicting-inline-fields', 'fields': present}
    restored = {}
    for host_key, runtime_key in BATTERY_CLIENT_IDENTITY_FIELDS.items():
        field = runtime.get(runtime_key)
        if host_key in ('protocol', 'pollingIntervalMs'):
            valid = type(field) is int and 0 < field < 1 << 53
        else:
            valid = isinstance(field, str)
        if not valid:
            return {'state': 'unsupported-runtime', 'field': runtime_key}
        restored[host_key] = field
    return {'state': 'restorable', 'restoredHostIdentityFields': restored}


VIRTUAL_JOURNAL_WRITER_COPIES_MARKER = 'journalWriterCopiesV1'


def virtual_journal_writer_copies(value):
    if (not isinstance(value, dict) or value.get('event') != 'virtual-adaptation-witness' or
            value.get('schema') != 'ymcc.model-adaptation/1' or VIRTUAL_JOURNAL_WRITER_COPIES_MARKER not in value):
        return None
    marker = value[VIRTUAL_JOURNAL_WRITER_COPIES_MARKER]
    pid, birth = value.get('writerPid'), value.get('writerProcessCreation100ns')
    if (type(marker) is not int or marker != 1 or type(pid) is not int or not 0 < pid < 1 << 32 or
            not isinstance(birth, str) or not 0 < len(birth) <= 20 or birth[0] == '0' or
            not birth.isascii() or not birth.isdecimal() or int(birth) >= 1 << 64):
        return {'state': 'invalid-envelope'}
    restored = {'writerInstanceId': f'native:{pid}:{birth}', 'writerIdentityStatus': 'pid-and-process-creation-known'}
    if conflicts := sorted(key for key in restored if key in value):
        return {'state': 'conflicting-inline-fields', 'fields': conflicts}
    return {'state': 'restorable', 'restoredFields': restored}


VIRTUAL_PRODUCER_COPIES_MARKER = 'producerIdentityCopiesV1'
VIRTUAL_PRODUCER_COPY_FIELDS = ('runId', 'epoch', 'phase', 'hostInstanceId', 'reason', 'requestId',
    'sourceGeneration', 'sourcePath', 'ok', 'command', 'powerGeneration', 'stage', 'hostEpoch', 'status', 'policy',
    'persona', 'wakeSerial', 'generation', 'candidateOutcome', 'outcome', 'currentBindingValid')


def virtual_step_producer_copies(value):
    if not isinstance(value, dict):
        return None
    mask, key, sample = (value.get(k) for k in (VIRTUAL_PRODUCER_COPIES_MARKER, 'uniqueKey', 'firstSample'))
    if (type(mask) is not int or not 0 < mask < 1 << len(VIRTUAL_PRODUCER_COPY_FIELDS) or
            value.get('schema') != 'ymcc.model-adaptation/1' or value.get('event') != 'virtual-adaptation-witness' or
            'virtualFrameSampleSchema' in value or
            value.get('category') != 'virtual-step-witness' or not isinstance(key, dict) or
            type(key.get('schema')) is not int or key['schema'] != 1 or key.get('category') != 'virtual-step-witness' or
            not isinstance(key.get('identity'), dict) or not isinstance(sample, dict) or
            not isinstance(sample.get('producer'), dict)):
        return None
    identity, producer = key['identity'], sample['producer']
    copies = {}
    for bit, field in enumerate(VIRTUAL_PRODUCER_COPY_FIELDS):
        if not mask & (1 << bit):
            continue
        source = identity.get(field)
        if (field in producer or type(source) not in (str, bool, int) or
                (type(source) is int and not -(1 << 63) <= source < 1 << 64)):
            return None
        copies[field] = source
    return copies


def monitor_file_counters(monitor):
    # Callers bind the export operation before projecting this allowlist.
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
    return result


def native_disk_scope(lines):
    scopes = [line.partition('=')[2] for line in lines if line.startswith('nativeSha256Scope=')]
    if not scopes:
        return 'unreported'
    if scopes == ['export-time-disk;not-loaded-image-proof;not-atomic-with-logs']:
        return 'export-time-disk'
    return 'invalid-or-ambiguous'


def neptune_axis_bytes(row):
    # Preserve signed zero. No raw axis values are emitted by the join.
    import struct
    if 'dps' not in row and 'g' not in row:
        return None
    values = [row[group][component] for group in ('dps','g') for component in 'xyz']
    if not all(type(v) in (int,float) and math.isfinite(v) for v in values):
        raise ValueError('invalid Neptune axes')
    return struct.pack('<6d',*values)


def neptune_not_ready_axes(receipt):
    # A selected input is not a processor output or an IMU log write.
    if 'notReadyAxesV1' not in receipt:
        return dict(state='unreported')
    values=receipt['notReadyAxesV1']
    if not isinstance(values,list) or len(values)!=6:
        return dict(state='invalid')
    try:
        raw=neptune_axis_bytes(dict(dps=dict(zip('xyz',values[:3])),g=dict(zip('xyz',values[3:]))))
    except (ValueError,TypeError,OverflowError):
        return dict(state='invalid')
    return dict(state='finite',axisSha256=hashlib.sha256(raw).hexdigest())


def neptune_capture_carrier(entries):
    sizes=[entry.file_size for entry in entries if entry.filename in NEPTUNE_CAPTURE_FILES]
    return 'present' if any(sizes) else 'empty' if sizes else 'missing'


def neptune_input_blocker(sample,eligible,partial,carrier,axis_state):
    # Use only after comparison was withheld. Never turn absent evidence
    # into a claim about physical sample loss.
    if sample['state']!='finite':
        return 'invalid-status-axes'
    if not eligible:
        return 'unqualified-status'
    if partial:
        return 'partial'
    if carrier=='missing':
        return 'no-capture-carrier'
    if carrier=='empty':
        return 'empty-capture-carrier'
    return {'invalidAxes':'invalid-axes','conflictingAxes':'conflicting-axes',
            'noRetainedKey':'no-retained-key','captureOnlyAfterStart':'only-after-start',
            'missingAxes':'key-without-axes','indexUnavailable':'index-limit'}.get(axis_state,'unverified-capture')


def compare_neptune_input(sample,axes):
    if sample['state']!='finite' or not isinstance(axes,bytes):
        return 'not-compared'
    return 'same' if sample['axisSha256']==hashlib.sha256(axes).hexdigest() else 'different'


def domain_snapshot_clock(wrapper,operation):
    # Caller has already checked wrapper and operation ownership.
    if 'domainSnapshotTickMs' not in wrapper:
        return dict(state='not-reported')
    tick=wrapper['domainSnapshotTickMs']
    if not (isinstance(tick,str) and re.fullmatch(r'0|[1-9][0-9]{0,19}',tick) and int(tick)<1<<64):
        return dict(state='invalid')
    if int(tick)<int(operation['startedTickMs']):
        return dict(state='before-export-start',tickMs=tick)
    return dict(state='reported',tickMs=tick)


def _queue_domain_clock(queue,wrapper,op):
    # Domain counters are read under a separate lock after the queue snapshot.
    # Compare clock labels only: neither label timestamps an individual event.
    view=dict(state='wrapper-unverified',atomic=False,
              scope='Queue and domain snapshot ticks only. Same tick does not prove simultaneity. '
                    'Not gate times, append latency or a window for subtracting counters.')
    if not (type(wrapper.get('schemaVersion')) is int and wrapper['schemaVersion']==1
            and wrapper.get('evidenceScope')=='current-Native-owned-buffer-slots;not-file-write-or-whole-history-proof'
            and type(wrapper.get('counterLimit')) is int and wrapper['counterLimit']==2**53-1
            and wrapper.get('snapshotAtomicAcrossSinks') is False and wrapper.get('fileWriteProof') is False
            and isinstance(wrapper.get('sinks'),list) and type(wrapper.get('writerPid')) is int
            and wrapper['writerPid']==queue['writerPid']==op['writerPid']):
        return view
    clock=domain_snapshot_clock(wrapper,op)
    if clock['state']!='reported':
        return dict(view,state=clock['state'])
    gap=int(clock['tickMs'])-queue['snapshotTickMs']
    if gap<0:
        return dict(view,state='domain-before-queue')
    return dict(view,state='later-domain-tick' if gap else 'same-tick',gapMs=gap)


def _domain_gate_applied(data,bound,requests):
    if not bound:
        return dict(state='unverified')
    if not isinstance(data,dict) or set(data)!={'enable','disable'}:
        return dict(state='invalid')
    result=dict(state='reported',scope='Last published explicit outcome per direction. Counters sampled separately. '
                'Not a click, current state, settings durability, host acknowledgement or renderer delivery.')
    for side,cell in data.items():
        if cell is None:
            continue
        if (not isinstance(cell,dict) or set(cell)-{'settingsLockTimeoutV1'}!={'ordinal','save','hostIssue'} or
                ('settingsLockTimeoutV1' in cell and (cell['settingsLockTimeoutV1'] is not True or cell['save']!='threw')) or
                type(cell['ordinal']) is not int or not 0<cell['ordinal']<1<<53 or
                cell['save'] not in ('returnedTrue','returnedFalse','threw') or
                cell['hostIssue'] not in ('none','fan','input','both')):
            return dict(state='invalid')
        relation='unverified'
        if requests['state']=='reported':
            count=requests[side]['applied']
            relation='equal' if count==cell['ordinal'] else 'ahead' if cell['ordinal']>count else 'behind'
        result[side]=dict(cell,vsApplied=relation)
    return result


def _domain_gate_counters(availability,bound,field,scope,keys):
    if not bound:
        return dict(state='unverified')
    if field not in availability:
        return dict(state='not-reported')
    data=availability[field]
    if (not isinstance(data,dict) or set(data)!={'scope','enable','disable'}
            or data['scope']!=scope):
        return dict(state='invalid')
    result=dict(state='reported',scope=scope)
    for direction in ('enable','disable'):
        cell=data[direction]
        if (not isinstance(cell,dict) or set(cell)!=set(keys)
                or not all(type(n) is int and 0<=n<1<<64 for n in cell.values())):
            return dict(state='invalid')
        result[direction]={k:cell[k] for k in keys}
    return result


def _renderer_gate_stages(availability,bound):
    if not bound:
        return dict(state='unverified')
    if 'rendererGateStagesV1' not in availability:
        return dict(state='not-reported')
    row=availability['rendererGateStagesV1']
    if row=={'state':'not-reported'}:
        return dict(state='not-reported')
    scope='renderer-module-only-not-native-write-proof'
    if (not isinstance(row,dict) or set(row)!={'state','scope','enable','disable'} or
            row['state']!='reported' or row['scope']!=scope):
        return dict(state='invalid')
    keys=('noPermit','invoked','retried','powerRejected','otherRejected','opposite','replyUnknown','confirmed')
    result=dict(state='reported',scope=scope)
    for direction in ('enable','disable'):
        counts=row[direction]
        if (not isinstance(counts,dict) or set(counts)!=set(keys)
                or not all(type(n) is int and 0<=n<1<<53 for n in counts.values())):
            return dict(state='invalid')
        # Pending operations can leave fewer replies than invocations.
        if counts['invoked']<2**53-1 and (sum(counts[k] for k in keys[3:])>counts['invoked']
                or counts['retried']>counts['powerRejected'] or counts['retried']*2>counts['invoked']):
            return dict(state='inconsistent')
        result[direction]={k:counts[k] for k in keys}
    return result


def renderer_fan_sender(availability,bound):
    if not bound:
        return dict(state='unverified')
    gate=availability.get('rendererFanGateV1',dict(state='not-reported'))
    if gate==dict(state='not-reported'):
        return dict(state='not-reported')
    if (isinstance(gate,dict) and set(gate)=={'state','enabled','observed'} and
            gate['state']=='reported' and type(gate['enabled']) is bool and type(gate['observed']) is bool):
        return dict(gate)
    return dict(state='invalid')


def fan_detail_close(availability,bound):
    return _fan_close(availability,bound,lifecycle=False)


def fan_lifecycle_close(availability,bound):
    return _fan_close(availability,bound,lifecycle=True)


def _fan_close(availability,bound,*,lifecycle):
    field='fanLifecycleLogFailureEvidence' if lifecycle else 'fanDetailLogFailureEvidence'
    key='closeAfterFlushV1' if lifecycle else 'closeAfterWriteV1'
    scope='current-Native-Fan-lifecycle-failure-observations' if lifecycle else 'current-Native-Fan-api-detail-failure-observations'
    receipt=availability.get(field) if isinstance(availability,dict) else None
    stats=receipt.get('stats') if isinstance(receipt,dict) else None
    if not isinstance(stats,dict) or key not in stats:
        return None
    operation=export_operation_record(availability)
    writer=operation['reported']
    if (not bound or operation['state']!='reported-process-operation' or
            type(receipt.get('writerPid')) is not int or receipt['writerPid']!=writer['writerPid'] or
            receipt.get('writerProcessCreation100ns')!=writer['writerProcessCreation100ns']):
        return dict(state='unverified')
    values=stats[key]
    limit=2**64-1
    if (type(stats.get('schemaVersion')) is not int or stats['schemaVersion']!=1 or
            stats.get('scope')!=scope or
            type(stats.get('counterLimit')) is not int or stats['counterLimit']!=limit or
            (not lifecycle and (stats.get('explicitFlushPerformed') is not False or
                                stats.get('openBoundaryRepairPerformed') is not False)) or
            not isinstance(values,dict) or set(values)!={'failed','threw'} or
            not all(type(n) is int and 0<=n<=limit for n in values.values())):
        return dict(state='invalid')
    return dict(state='reported',**values,saturated=limit in values.values(),
                scope='Native fan-lifecycle close after good insertion and explicit flush only. Not proof of loss or durability.'
                      if lifecycle else 'Native fan-api close after good buffered insertion only. Not a flush counter, '
                      'renderer outcome, unique loss count or durability proof.')


def _renderer_fan_writes(row,bound):
    if not bound:
        return dict(state='unverified')
    if not isinstance(row,dict) or set(row)!={'state','detail','lifecycle'} or row['state']!='reported':
        return dict(state='invalid')
    limit=2**53-1
    outcomes=('returnedTrue','returnedFalse','otherReply','timeout','error')
    result=dict(state='reported',scope='Renderer module entry points, not Native files. '
                'Boolean replies do not prove disk writes. Timeout is not proof of loss.')
    for lane in ('detail','lifecycle'):
        counts=row[lane]
        if (not isinstance(counts,dict) or set(counts)!={'invoked','prepareFailed',*outcomes}
                or not all(type(v) is int and 0<=v<=limit for v in counts.values())):
            return dict(state='invalid')
        settled=sum(counts[k] for k in outcomes)
        invoked=counts['invoked']
        if invoked<limit and settled>invoked:
            return dict(state='invalid')
        result[lane]=dict(counts,unsettled=None if invoked==limit else invoked-settled,
                          saturated=limit in counts.values())
    return result


def _renderer_fan_read(availability,bound):
    if not bound:
        return dict(state='unverified')
    read=availability['rendererFanGateReadV1']
    if (not isinstance(read,dict) or set(read)!={'state','outcome'} or read['state']!='reported'
            or read['outcome'] not in ('not-observed','pending','on','off','invalid','rejected','timeout','error','gate-busy')):
        return dict(state='invalid')
    return dict(state='reported',outcome=read['outcome'],sender=renderer_fan_sender(availability,bound),
                scope='Last optional Fan query vs separate local sender at export. Not proof of adoption, '
                      'Native persistence, Fan Host state or delivery.')


def _renderer_runtime_only(row,bound,stages):
    if not bound:
        return dict(state='unverified')
    if (stages['state']!='reported' or not isinstance(row,dict) or
            set(row)!={'state','enable','disable'} or row['state']!='reported' or
            any(type(row[k]) is not int or not 0<=row[k]<=stages[k]['otherRejected']
                for k in ('enable','disable'))):
        return dict(state='invalid')
    return dict(row)


def _renderer_gate_recheck(row,bound,gates):
    if not bound:
        return dict(state='unverified')
    if row in (dict(state='invalid'),dict(state='inconsistent'),dict(state='unverified')):
        return dict(row)
    if (not isinstance(row,dict) or set(row)-{'readback'}!={'state','direction','reason','reply'}
            or ('readback' in row and row['readback'] not in ('pending','skipped','retired','on','off','invalid',
                'conflict','pair-incomplete','gate-busy','timeout','error','retired-timeout','retired-error'))
            or row['state']!='reported' or row['direction'] not in ('enable','disable')
            or row['reason'] not in ('split','read-opposes-reply')
            or row['reply'] not in ('confirmed','opposite','runtime-only')):
        return dict(state='invalid')
    runtime=row['reply']=='runtime-only'
    stages=gates.get('rendererGateRuntimeOnlyV1' if runtime else 'rendererGateStagesV1',{})
    if stages.get('state')!='reported':
        return dict(state='unverified')
    counts=stages[row['direction']]
    if not (counts if runtime else counts[row['reply']]):
        return dict(state='inconsistent')
    return dict(row,scope='Last recheck and optional direct readback, not current state, Native order or save result.')


def _renderer_gate_read(availability,bound):
    if not bound:
        return dict(state='unverified')
    r=availability.get('rendererGateReadV1',dict(state='not-reported'))
    if r==dict(state='not-reported'):
        return r
    if (not isinstance(r,dict) or set(r)-{'manualRefreshV1'}!={'state','lastRead','display','needsPair'}
            or ('manualRefreshV1' in r and (r['manualRefreshV1'] is not True or r['lastRead']=='not-observed'))
            or r['state']!='reported' or type(r['needsPair']) is not bool
            or (r['lastRead']=='pair-incomplete' and not r['needsPair'])
            or (r['lastRead']=='manual-ready-retired' and r.get('manualRefreshV1') is not True)
            or r['lastRead'] not in ('manual-ready-retired','pair-incomplete','blocked-rejected-proof','manual-ready-pending','manual-ready-deadline','manual-ready-mismatch',
                                     'not-observed','pending','no-permit','retired','retired-timeout','retired-error','invalid',
                                     'conflict','gate-busy','timeout','error','on','off')
            or r['display'] not in ('unconfirmed','on','off')
            or ((r['needsPair'] or r['lastRead']=='blocked-rejected-proof' or
                 r['lastRead'].startswith('manual-ready-')) and r['display']!='unconfirmed')):
        return dict(state='invalid')
    return dict(r,scope='Last renderer read and separate displayed state at export request. '
                        'Not a Native gate reading, write receipt, persistence or proof of sleep.')


def _renderer_gate_display(row,bound,read):
    if not bound:
        return dict(state='unverified')
    if row in (dict(state='invalid'),dict(state='inconsistent'),dict(state='unverified')):
        return dict(row)
    if (not isinstance(row,dict) or set(row)!={'state','source'} or row['state']!='reported'
            or row['source'] not in ('read-single','read-pair','write-confirmed','write-opposite',
                                     'runtime-only','unconfirmed')):
        return dict(state='invalid')
    if read['state']!='reported':
        return dict(state='unverified')
    source=row['source']
    if ((source=='unconfirmed')!=(read['display']=='unconfirmed') or
            (source in ('read-single','read-pair') and read['display']!=read['lastRead']) or
            (read['display']!='unconfirmed' and read['lastRead']=='pending')):
        return dict(state='inconsistent')
    return dict(row,scope='Source of displayed value at export request, not a Native gate or persistence receipt.')


def _gate_action_budget_exceeded(counts,side,power,recovery,display=None):
    # Each explicit start spends one retry pair or one standalone invocation.
    if counts['invoked']==2**53-1:
        return False
    actions={}
    if display is not None:
        actions[display['initialInvocation']]=display['initialInvocation']!=display['invocation']
    if (recovery.get('state')=='reported' and recovery['direction']==side
            and 'initialInvocation' in recovery):
        first=recovery['initialInvocation']
        actions[first]=first!=recovery['invocation']
    if power.get('state')=='reported' and power['direction']==side:
        actions[power['invocation']]=power['decision'] in ('retried','rejected-again')
    pairs=sum(actions.values())
    return pairs>counts['retried'] or len(actions)-pairs>counts['invoked']-2*counts['retried']


def _renderer_display_write(row,bound,gates):
    if not bound:
        return dict(state='unverified')
    if row in (dict(state='invalid'),dict(state='inconsistent'),dict(state='unverified')):
        return dict(row)
    fields={'state','direction','invocation'}
    if (not isinstance(row,dict) or set(row) not in (fields,fields|{'initialInvocation'}) or row['state']!='reported'
            or row['direction'] not in ('enable','disable') or type(row['invocation']) is not int
            or not 0<row['invocation']<2**53-1):
        return dict(state='invalid')
    initial=row.get('initialInvocation',row['invocation'])
    if type(initial) is not int or not 0<initial<=row['invocation']:
        return dict(state='invalid')
    origin=gates.get('rendererGateDisplayV1',{})
    stages=gates['rendererGateStagesV1']
    if origin.get('state')!='reported' or stages['state']!='reported':
        return dict(state='unverified')
    source=origin['source']
    side,n=row['direction'],row['invocation']
    retry=initial!=n
    counts=stages[side]
    if 'initialInvocation' in row and (not counts['retried'] if retry else 2*counts['retried']==counts['invoked']):
        return dict(state='inconsistent')
    shown=gates['rendererGateReadV1']['display']=='on'
    opposite=source=='write-opposite'
    if (source not in ('runtime-only','write-confirmed','write-opposite')
            or ((side=='enable')!=shown)!=opposite or n>stages[side]['invoked']):
        return dict(state='inconsistent')
    if source=='runtime-only':
        runtime=gates.get('rendererGateRuntimeOnlyV1',{})
        if runtime.get('state')!='reported':
            return dict(state='unverified')
        count=runtime[side]
    else:
        count=stages[side]['opposite' if opposite else 'confirmed']
    if not count:
        return dict(state='inconsistent')
    for key in ('rendererGatePowerV1','rendererGateRecoveryV1','rendererGateRefusalV1'):
        other=gates.get(key,{})
        if other.get('state')!='reported' or other['direction']!=side:
            continue
        if (n==other['invocation'] or other.get('retryInvocation') in (initial,n)
                or other.get('initialInvocation') in (initial,n)):
            return dict(state='inconsistent')
        if retry and initial==other['invocation'] and (key=='rendererGateRecoveryV1' or
                key=='rendererGatePowerV1' and other['decision']!='retried'):
            return dict(state='inconsistent')
    if 'initialInvocation' in row and _gate_action_budget_exceeded(counts,side,
            gates.get('rendererGatePowerV1',{}),gates.get('rendererGateRecoveryV1',{}),row):
        return dict(state='inconsistent')
    attempt=('retry' if retry else 'initial') if 'initialInvocation' in row else 'unreported'
    return dict(row,attempt=attempt,scope='Renderer display source only. Not a Native transaction or persistence receipt.')


def _renderer_applied_ordinal(row,bound,gates):
    if not bound:
        return dict(state='unverified')
    if row in (dict(state='invalid'),dict(state='inconsistent'),dict(state='unverified')):
        return dict(row)
    if (not isinstance(row,dict) or set(row)!={'state','ordinal'} or row['state']!='reported' or
            type(row['ordinal']) is not int or not 0<row['ordinal']<1<<53):
        return dict(state='invalid')
    binding=gates.get('rendererGateDisplayWriteV1',{})
    if binding.get('state')!='reported' or 'initialInvocation' not in binding:
        return dict(state='unverified')
    side=binding['direction']
    source=gates['rendererGateDisplayV1']['source']
    if source not in ('runtime-only','write-confirmed'):
        return dict(state='inconsistent')
    link=dict(direction=side,ordinal=row['ordinal'],invocation=binding['invocation'])
    applied=gates.get('domainGateAppliedV1',{})
    if applied.get('state')!='reported' or side not in applied:
        return dict(link,state='no-outcome')
    latest=applied[side]
    if latest['ordinal']!=row['ordinal']:
        return dict(link,state='superseded' if latest['ordinal']>row['ordinal'] else 'ordinal-conflict')
    if (source=='write-confirmed')!=(latest['save']=='returnedTrue'):
        return dict(link,state='save-conflict')
    return dict(link,state='same-outcome',save=latest['save'],hostIssue=latest['hostIssue'])


def _renderer_gate_counter_floor(link,gates):
    # The display receipt was captured before requesting this export. A later
    # outcome may race the counter snapshots, so use only the displayed ordinal.
    side,n=link['direction'],link['ordinal']
    requests,saves=gates['domainGateRequestsV1'],gates['domainGateSaveV1']
    issues=[]
    if requests['state']=='reported' and requests[side]['applied']<n:
        issues.append('applied-below-reply')
    if saves['state']=='reported':
        counts=saves[side]
        if sum(counts.values())<n:
            issues.append('saves-below-reply')
        if gates['rendererGateDisplayV1']['source']=='write-confirmed':
            observed=counts['returnedTrue']
        elif link.get('save') in ('returnedFalse','threw'):
            observed=counts[link['save']]
        else:
            observed=counts['returnedFalse']+counts['threw']
        if not observed:
            issues.append('reply-save-not-counted')
    complete=requests['state']==saves['state']=='reported'
    return dict(state='conflict' if issues else 'compatible' if complete else 'unverified',
                direction=side,issues=issues,scope='Same direction, assuming no wrap. Counter floors only, '
                'not a paired write, durable save or current display proof.')


def _domain_gate_at_read(row,bound,virtual,gyro,gates):
    if not bound:
        return dict(state='unverified')
    if (not isinstance(row,dict) or set(row)!={'direction','ordinal'} or
            row['direction'] not in ('enable','disable') or type(row['ordinal']) is not int or
            not 0<row['ordinal']<1<<53):
        return dict(state='invalid')
    if virtual not in ('on','off') or gyro not in ('on','off'):
        return dict(state='inconsistent')
    side,n=row['direction'],row['ordinal']
    domains=('split' if virtual!=gyro else
             'agrees' if (side=='enable')==(virtual=='on') else 'disagrees')
    link=gates.get('rendererGateAppliedOrdinalV1',{})
    relation='unverified'
    if link.get('state') in ('same-outcome','superseded','no-outcome'):
        # Ordinals from different directions have independent counters.
        relation=('opposite-direction' if link['direction']!=side else
                  'same-key' if link['ordinal']==n else
                  'newer-key' if link['ordinal']<n else 'ordinal-conflict')
    applied=gates.get('domainGateAppliedV1',{}).get(side)
    outcome=('unverified' if not applied else 'same-key' if applied['ordinal']==n else
             'advanced' if applied['ordinal']>n else 'ordinal-conflict')
    # Native publishes under the gate mutex, after save classification
    # and the applied increment. Export reads that mutex-protected key
    # before requests, then saves, then outcome. Later writes can raise
    # the totals; an outcome newer than the key need not be in them.
    requests=gates['domainGateRequestsV1']
    saves=gates['domainGateSaveV1']
    floor=n
    issues=[]
    if requests['state']=='reported':
        count=requests[side]['applied']
        if count<n:
            issues.append('applied-below-key')
        floor=max(n,count)
    if saves['state']=='reported':
        if sum(saves[side].values())<floor:
            issues.append('saves-below-applied-floor')
        if outcome=='same-key' and not saves[side][applied['save']]:
            issues.append('same-key-save-not-counted')
    complete=requests['state']==saves['state']=='reported'
    counters=dict(state='conflict' if issues else 'compatible' if complete else 'unverified',
                  issues=issues,scope='Same direction only, assuming no counter wrap. '
                  'Lower bounds, not an atomic snapshot or persistence proof.')
    return dict(state='reported',direction=side,ordinal=n,vsDomains=domains,vsDisplayKey=relation,
                counterFloorV1=counters,
                vsLaterOutcome=outcome,scope='Last published domain write at availability gate read. '
                'Not the cause of current values, an invocation count, or proof of persistence.')


def _gate_read_relations(read,virtual,gyro):
    def relation(a,b):
        if a not in ('on','off') or b not in ('on','off'):
            return 'unverified'
        return 'agrees' if a==b else 'disagrees'
    display=read.get('display')
    return dict(lastReadVsDisplay=relation(read.get('lastRead'),display),
                displayVsVirtual=relation(display,virtual['availability']),
                displayVsGyro=relation(display,gyro['availability']),
                virtualVsGyro=relation(virtual['availability'],gyro['availability']),
                scope='Separate observations. Native values are operation-bound availability fields, '
                      'not manifest fallbacks. A difference does not establish a failed write or save.')


_GATE_ADMISSION_CAUSES=('snapshot-unavailable','generation','suspend-serial','notification',
    'publication','registration','recheck-unavailable','recheck-scope','recheck-publication','final-check')


_GATE_RETIREMENT_CAUSES=('missing-binding','snapshot-unavailable','scope-changed','publication-changed','revoked')


def _renderer_gate_cause(row,bound,pair,*,retirement=False):
    labels=_GATE_RETIREMENT_CAUSES if retirement else _GATE_ADMISSION_CAUSES
    stage='retired-before-write' if retirement else 'admission-rejected'
    if not bound:
        return dict(state='unverified')
    if row==dict(state='inconsistent'):
        return dict(state='inconsistent')
    if not pair or pair['state']!='reported':
        return dict(state='unverified')
    if not isinstance(row,dict) or row.get('state')!='reported':
        return dict(state='invalid')
    fields={'state','direction','invocation'}
    if 'initial' in row:
        fields.add('initial')
    if 'retry' in row:
        fields.update(('retry','retryInvocation'))
    if (set(row)!=fields or not {'initial','retry'} & fields or
            any(type(row[k]) is not int for k in ('invocation','retryInvocation') if k in fields) or
            any(row[k] not in labels for k in ('initial','retry') if k in fields)):
        return dict(state='invalid')
    if (any(row[k]!=pair.get(k) for k in ('direction','invocation','retryInvocation') if k in fields)
            or any(pair.get(k)!=stage for k in ('initial','retry') if k in fields)):
        return dict(state='inconsistent')
    return dict(row,scope='Same renderer refusal only. No association with process totals or later settings.')


def _domain_gate_retirement(row,bound):
    if not bound:
        return dict(state='unverified')
    labels=('not-observed',*_GATE_RETIREMENT_CAUSES)
    if (not isinstance(row,dict) or set(row)!={'enable','disable'} or
            any(value not in labels for value in row.values())):
        return dict(state='invalid')
    return dict(state='reported',**row,
                scope='Last failed post-admission publication check per direction. '
                      'Independent process snapshots, not a click, sleep event or save failure.')


def _domain_gate_admission(row,bound):
    if not bound:
        return dict(state='unverified')
    labels=('not-observed','unspecified',*_GATE_ADMISSION_CAUSES)
    if (not isinstance(row,dict) or set(row)!={'enable','disable'} or
            any(value not in labels for value in row.values())):
        return dict(state='invalid')
    return dict(state='reported',**row,
                scope='Last Native admission rejection per direction in this process, first failed '
                      'predicate only. Separate snapshots, not a renderer pairing or sleep proof.')


def _renderer_gate_power(availability,bound,stages):
    if not bound:
        return dict(state='unverified')
    if 'rendererGatePowerV1' not in availability:
        return dict(state='not-reported')
    r=availability['rendererGatePowerV1']
    if (not isinstance(r,dict) or set(r)!={'state','direction','invocation','decision'}
            or r['state']!='reported' or r['direction'] not in ('enable','disable')
            or type(r['invocation']) is not int or not 0<r['invocation']<1<<53
            or r['decision'] not in ('pending','exiting','missing-proof','scope-unavailable','inactive','unconfirmed','scope-changed',
                                     'confirmation-deadline','confirmation-mismatch',
                                     'revision-not-newer','revoked','retried','rejected-again')):
        return dict(state='invalid')
    if stages['state']!='reported':
        return dict(state='unverified')
    counts=stages[r['direction']]
    retry=r['decision'] in ('retried','rejected-again')
    # A retry needs a distinct initial power refusal. A non-retried
    # decision also occupies an invocation outside all the retry pairs.
    retries=counts['retried']
    if counts['invoked']<2**53-1 and (
            counts['invoked']<2*retries+int(not retry) or
            counts['powerRejected']<retries+int(r['decision']!='retried')):
        return dict(state='inconsistent')
    if (counts['powerRejected']<(2 if r['decision']=='rejected-again' else 1)
            or r['invocation']>counts['invoked']
            or retry and (not counts['retried'] or r['invocation']==counts['invoked'])):
        return dict(state='inconsistent')
    return dict(r,scope='Last initial power refusal in this renderer only. Not sleep, write or save proof.')


def _renderer_gate_refusal(row,bound,stages,power):
    if not bound:
        return dict(state='unverified')
    if row=={'state':'inconsistent'}:
        return dict(state='inconsistent')
    labels=('exiting','missing-proof','admission-rejected','retired-before-write','unspecified')
    if (not isinstance(row,dict) or row.get('state')!='reported' or row.get('initial') not in labels or
            type(row.get('invocation')) is not int or row.get('direction') not in ('enable','disable')):
        return dict(state='invalid')
    if power['state']!='reported' or stages['state']!='reported':
        return dict(state='unverified')
    first=row['initial']
    decision=power['decision']
    if (row['direction']!=power['direction'] or row['invocation']!=power['invocation'] or
            row['invocation']>=2**53-1 or (first=='exiting')!=(decision=='exiting') or
            (first=='missing-proof')!=(decision=='missing-proof')):
        return dict(state='inconsistent')
    fields={'state','direction','invocation','initial'}
    if decision=='rejected-again':
        retry=row.get('retryInvocation')
        if (set(row)!=fields|{'retry','retryInvocation'} or type(retry) is not int or
                row['retry'] not in labels or first==row['retry']=='unspecified'):
            return dict(state='invalid')
        if not row['invocation']<retry<2**53-1 or retry>stages[row['direction']]['invoked']:
            return dict(state='inconsistent')
    elif set(row)!=fields or first=='unspecified':
        return dict(state='invalid')
    return dict(row,scope='Same renderer action only. Not a Native ID, sleep or persistence proof.')


def _renderer_gate_recovery(availability,bound,stages):
    if not bound:
        return dict(state='unverified')
    if 'rendererGateRecoveryV1' not in availability:
        return dict(state='not-reported')
    r=availability['rendererGateRecoveryV1']
    fields={'state','direction','invocation','cause','readback'}
    if (not isinstance(r,dict) or set(r) not in (fields,fields|{'initialInvocation'})
            or r['state']!='reported' or r['direction'] not in ('enable','disable')
            or type(r['invocation']) is not int or not 0<r['invocation']<1<<53
            or r['cause'] not in ('timeout','native-error','post-failed','invoke-error','invalid-reply')
            or r['readback'] not in ('timeout','pending','skipped','unconfirmed','on','off')):
        return dict(state='invalid')
    if stages['state']!='reported':
        return dict(state='unverified')
    counts=stages[r['direction']]
    if not counts['replyUnknown'] or r['invocation']>counts['invoked']:
        return dict(state='inconsistent')
    if 'initialInvocation' in r:
        first=r['initialInvocation']
        if type(first) is not int or not 0<first<=r['invocation']<2**53-1:
            return dict(state='invalid')
        retry=first!=r['invocation']
        if (not counts['retried'] if retry else 2*counts['retried']==counts['invoked']):
            return dict(state='inconsistent')
        r=dict(r,attempt='retry' if retry else 'initial')
    return dict(r,scope='Last unknown response in this renderer only. Readback is neither a save receipt '
                        'nor evidence of the current or final gate. Ordinal is per direction, not a Native key.')


def gate_counter_delta(previous_sha,old,new):
    # Compare only after checking process lifetime, operation clocks and
    # marker conflicts. Native reads are independent, not a transaction.
    view=dict(previousZipSha256=previous_sha,
              scope='Per-counter differences between process snapshots, not clicks, retries, persistence or final state.')
    for state in ('invalid','unverified','not-reported'):
        if state in (old['state'],new['state']):
            return dict(view,state=state)
    changes={}
    regressed={}
    for direction in ('enable','disable'):
        diff={k:value-old[direction][k] for k,value in new[direction].items()}
        lower=[k for k,n in diff.items() if n<0]
        if lower:
            regressed[direction]=lower
        changes[direction]=diff
    if regressed:
        # Report all affected validated fields, but never salvage selected
        # positive differences from an incomparable counter family.
        return dict(view,state='counter-regression',regressedFieldsV1=regressed)
    return dict(view,state='reported',**changes)


GATE_MANIFEST_VALUES = ('detailedLogging','domainLogsVirtual','domainLogsGyro','fanDiagnosticEnabled')


def gate_manifest_read(lines):
    """Qualify only this observation. Never shift physical timeline locations."""
    markers = [line for line in lines if line.partition('=')[0]=='domainGateReadV1']
    if not markers:
        return None, lines
    filtered = list(lines)
    conflict = False
    for i,line in enumerate(filtered):
        if line.partition('=')[0] in GATE_MANIFEST_VALUES:
            filtered[i] = ''
            conflict = True
    state = ('ambiguous' if len(markers)!=1 else
             'invalid' if markers[0]!='domainGateReadV1=gate-busy' or conflict else 'gate-busy')
    return state, filtered


def gate_availability_state(availability,bound,key):
    if bound and 'domainGateReadV1' in availability:
        if availability['domainGateReadV1']!='gate-busy' or any(
                k in availability for k in ('detailEnabled','gyroDetailEnabled','fanDiagnosticEnabled')):
            return 'invalid'
        return 'missing'
    value=availability.get(key)
    return ('unverified' if not bound else 'missing' if key not in availability else
            'on' if value is True else 'off' if value is False else 'invalid')


def _input_host_cost_flag(availability,bound,virtual):
    if not bound:
        return dict(state='unverified')
    if 'inputHostCostFlagV1' not in availability:
        return dict(state='not-reported')
    token=availability['inputHostCostFlagV1']
    if token not in ('enabled-token','legacy-one','missing','empty','unsupported-file',
                     'unreadable','unrecognized','over-limit'):
        return dict(state='invalid')
    expected={'enabled-token':'on','legacy-one':'on','empty':'off','missing':'off'}.get(token)
    relation=('unverified' if not expected or virtual not in ('on','off') else
              'agrees' if virtual==expected else 'disagrees')
    return dict(state='reported',token=token,tokenVsVirtual=relation,
                scope='separate-export-observations-not-host-read-or-activity')


def _host_flag_sync(value,bound):
    if not bound:
        return dict(state='unverified')
    if value=='not-observed':
        return dict(state='not-observed')
    enabled=('open-failed','unsupported-file','truncate-failed','write-failed','close-failed',
             'write-or-close-failed','write-returned','enable-exception')
    if value not in enabled+('delete-failed','delete-returned','already-absent','disable-exception'):
        return dict(state='invalid')
    return dict(state='reported',attempt='enable' if value in enabled else 'disable',outcome=value,
                scope='Last Native flag attempt only; not a settings save, current file or Host read.')


def _domain_gate_startup(value,bound):
    if not bound:
        return dict(state='unverified')
    if value=='not-observed':
        return dict(state='not-observed')
    if value not in ('primary-on','primary-off','primary-key-absent','primary-key-invalid',
                     'fallback-on-ignored','primary-unconfirmed'):
        return dict(state='invalid')
    return dict(state='reported',origin=value,decision='on' if value=='primary-on' else 'off',
                scope='Startup only. Not a save receipt, current gate or cause of a missing primary read.')


def detail_gate_receipts(availability,bound,*,manifest_read=None):
    """Whitelist separate observations, never associate clicks by counter equality."""
    read_states={}
    if manifest_read in ('gate-busy','ambiguous','invalid'):
        read_states['manifest']=manifest_read
    if isinstance(availability,dict) and 'domainGateReadV1' in availability:
        read_states['availability']=('unverified' if not bound else
            'gate-busy' if gate_availability_state(availability,bound,'detailEnabled')=='missing' else 'invalid')
    virtual=dict(availability=gate_availability_state(availability,bound,'detailEnabled'))
    gyro_gate=dict(availability=gate_availability_state(availability,bound,'gyroDetailEnabled'))
    stages=_renderer_gate_stages(availability,bound)
    read=_renderer_gate_read(availability,bound)
    power=_renderer_gate_power(availability,bound,stages)
    recovery=_renderer_gate_recovery(availability,bound,stages)
    # The same renderer invocation cannot return an explicit power refusal
    # and an unknown reply. Directions have separate counters; a saturated
    # ordinal is reusable. Never infer that adjacent ordinals are a retry.
    if (bound and stages['state']=='reported' and
            availability.get('rendererGatePowerV1')==availability.get('rendererGateRecoveryV1')==dict(state='inconsistent')):
        # New exports suppress both conflicting details at source.
        power,recovery=dict(state='inconsistent'),dict(state='inconsistent')
    elif (power['state']==recovery['state']=='reported' and power['direction']==recovery['direction']
            and power['invocation']<2**53-1 and (power['invocation']==recovery['invocation']
            or power['invocation']==recovery.get('initialInvocation') and power['decision']!='retried'
            or _gate_action_budget_exceeded(stages[power['direction']],power['direction'],power,recovery))):
        power,recovery=dict(state='inconsistent'),dict(state='inconsistent')
    refusal=None
    if 'rendererGateRefusalV1' in availability:
        refusal=_renderer_gate_refusal(availability['rendererGateRefusalV1'],bound,stages,power)
        if (refusal['state']=='reported' and recovery['state']=='reported' and
                refusal['direction']==recovery['direction'] and
                'retryInvocation' in refusal and
                refusal['retryInvocation'] in (recovery['invocation'],recovery.get('initialInvocation'))):
            # Pre-sanitization receipts can still contain the explicit pair.
            power,recovery,refusal=(dict(state='inconsistent') for _ in range(3))
    result=dict(
        **({'domainGateReadV1':read_states} if read_states else {}),
        inputHostCostFlagV1=_input_host_cost_flag(availability,bound,virtual['availability']),
        **({'fanDetailCloseV1':close} if (close:=fan_detail_close(availability,bound)) else {}),
        **({'fanLifecycleCloseV1':close} if (close:=fan_lifecycle_close(availability,bound)) else {}),
        **({'rendererFanWritesV1':_renderer_fan_writes(availability['rendererFanWritesV1'],bound)}
           if 'rendererFanWritesV1' in availability else {}),
        **({'rendererFanGateReadV1':_renderer_fan_read(availability,bound)}
           if 'rendererFanGateReadV1' in availability else {}),
        rendererGateStagesV1=stages,
        **({'rendererGateRuntimeOnlyV1':_renderer_runtime_only(availability['rendererGateRuntimeOnlyV1'],bound,stages)}
           if 'rendererGateRuntimeOnlyV1' in availability else {}),
        **({'rendererGateDisplayV1':_renderer_gate_display(availability['rendererGateDisplayV1'],bound,read)}
           if 'rendererGateDisplayV1' in availability else {}),
        rendererGateReadV1=read,rendererGateRelationsV1=_gate_read_relations(read,virtual,gyro_gate),
        rendererGatePowerV1=power,rendererGateRecoveryV1=recovery,
        **({'rendererGateRefusalV1':refusal} if refusal is not None else {}),
        **({'rendererGateRetirementV1':_renderer_gate_cause(availability['rendererGateRetirementV1'],bound,refusal,retirement=True)}
           if 'rendererGateRetirementV1' in availability else {}),
        **({'rendererGateAdmissionV1':_renderer_gate_cause(availability['rendererGateAdmissionV1'],bound,refusal)}
           if 'rendererGateAdmissionV1' in availability else {}),
        **{key:_host_flag_sync(availability[key],bound) for key in ('fanHostFlagSyncV1','inputHostFlagSyncV1')
           if key in availability},
        **({'domainGateStartupV1':_domain_gate_startup(availability['domainGateStartupV1'],bound)}
           if 'domainGateStartupV1' in availability else {}),
        **({'domainGateRetirementV1':_domain_gate_retirement(availability['domainGateRetirementV1'],bound)}
           if 'domainGateRetirementV1' in availability else {}),
        **({'domainGateAdmissionV1':_domain_gate_admission(availability['domainGateAdmissionV1'],bound)}
           if 'domainGateAdmissionV1' in availability else {}),
        domainGateRequestsV1=_domain_gate_counters(availability,bound,'domainGateRequestsV1',
            'process-domain-set-requests-nonatomic-not-clicks-or-persistence',
            ('missingProof','admissionRejected','exiting','retired','applied')),
        domainGateSaveV1=_domain_gate_counters(availability,bound,'domainGateSaveV1',
            'process-domain-set-settings-call-nonatomic-not-restart-proof',
            ('returnedTrue','returnedFalse','threw')))
    if 'domainGateObserverFaultsV1' in availability:
        mask=availability['domainGateObserverFaultsV1']
        result['domainGateObserverFaultsV1']=(
            dict(state='unverified') if not bound else
            dict(state='invalid') if type(mask) is not int or not 0<=mask<=31 else
            dict(state='reported',caught=[name for bit,name in
                 ((1,'timeline'),(2,'monitor'),(4,'flush'),(8,'lifecycle'),(16,'fan-event')) if mask & bit],
                 scope='Process-wide caught exceptions across gate sources. Not counts, write outcome or delivery.'))
    if 'domainGateAppliedV1' in availability:
        result['domainGateAppliedV1']=_domain_gate_applied(availability['domainGateAppliedV1'],bound,
                                                         result['domainGateRequestsV1'])
    if 'rendererGateRecheckV1' in availability:
        result['rendererGateRecheckV1']=_renderer_gate_recheck(availability['rendererGateRecheckV1'],bound,result)
    if 'rendererGateDisplayWriteV1' in availability:
        result['rendererGateDisplayWriteV1']=_renderer_display_write(availability['rendererGateDisplayWriteV1'],bound,result)
    if 'rendererGateAppliedOrdinalV1' in availability:
        result['rendererGateAppliedOrdinalV1']=_renderer_applied_ordinal(
            availability['rendererGateAppliedOrdinalV1'],bound,result)
        link=result['rendererGateAppliedOrdinalV1']
        if link['state'] in ('same-outcome','superseded','no-outcome'):
            result['rendererGateCounterFloorV1']=_renderer_gate_counter_floor(link,result)
    if 'domainGateAtReadV1' in availability:
        result['domainGateAtReadV1']=_domain_gate_at_read(availability['domainGateAtReadV1'],bound,
            virtual['availability'],gyro_gate['availability'],result)
    return result


def capture_maintenance_evidence(value, limit):
    def _control_uint(value):
        return type(value) is int and 0<=value<2**64
    bad = dict(state='unqualified')
    if not isinstance(value,dict) or set(value) != {
            'resets','resetFailures','lastReset','lastResetFailure','lastClear'}:
        return bad
    total, failures = value['resets'],value['resetFailures']
    if type(total) is not int or type(failures) is not int or not 0 <= failures <= total <= limit:
        return bad
    last, failed, clear = value['lastReset'],value['lastResetFailure'],value['lastClear']
    reset_state = 'no-reset-observed'
    if total:
        if (not isinstance(last,dict) or set(last) != {'tickMs','ok'} or
                not _control_uint(last['tickMs']) or type(last['ok']) is not bool or
                (not last['ok'] and not failures) or (last['ok'] and total == failures < limit)):
            return bad
        reset_state = ('last-reset-failed' if not last['ok'] else
                       'reset-after-failure' if failures else 'reset-observed')
    elif last is not None:
        return bad
    if failures:
        if (not isinstance(failed,dict) or set(failed) != {'tickMs','observedBytes'} or
                not _control_uint(failed['tickMs']) or failed['tickMs'] > last['tickMs'] or
                (not last['ok'] and failed['tickMs'] != last['tickMs']) or
                (failed['observedBytes'] is not None and not _control_uint(failed['observedBytes']))):
            return bad
    elif failed is not None:
        return bad
    clear_state = 'no-admitted-clear-observed'
    if clear is not None:
        keys = {'tickMs','closeFailed','active','previous'}
        if (not isinstance(clear,dict) or set(clear) not in (keys,keys|{'queueBoundaryApplied'}) or
                not _control_uint(clear['tickMs']) or type(clear['closeFailed']) is not bool):
            return bad
        pair = clear['active'],clear['previous']
        if (any(item not in ('not-attempted','skipped','error','deleted','missing') for item in pair) or
                (pair[0]=='not-attempted' and pair[1]!='not-attempted') or
                (clear['closeFailed'] and pair != ('not-attempted','not-attempted'))):
            return bad
        cleared = sum(item in ('deleted','missing') for item in pair)
        if 'queueBoundaryApplied' in clear and (type(clear['queueBoundaryApplied']) is not bool or
                                               (clear['queueBoundaryApplied'] and cleared!=2)):
            return bad
        clear_state = ('close-failed' if clear['closeFailed'] else 'both-cleared-or-missing' if cleared==2
                       else 'partial-clear' if cleared else 'neither-cleared')
    return dict(state='recognized',reported=value,resetState=reset_state,clearState=clear_state,
                **({'queueBoundaryApplied':clear['queueBoundaryApplied']} if clear and 'queueBoundaryApplied' in clear else {}),
                countersCapped=total==limit,
                scope='Latest admitted file clear only; no queue drain, lasting absence or device state inferred.')


def queue_file_reset(bound_queue,io,clock):
    # Startup takes the queue lock first, then the IO lock. Export observes
    # IO first, then the queue. Never infer a missing attempt from a lead.
    limit=2**53-1
    result=dict(state='unverified',scope='Latest file attempt versus later queue snapshot. '
                'Separate locks. A queue lead does not establish a failed or skipped file reset.')
    if clock.get('state') not in ('same-tick','later-queue-tick'):
        return result
    queue=bound_queue.get('queueStartupResetV1')
    if not valid_queue_startup_reset(queue):
        return result
    observed=capture_maintenance_evidence(io.get('maintenanceV1'),limit)
    if observed['state']!='recognized':
        return dict(result,state='invalid-maintenance')
    m=observed['reported']
    attempts,failures,total=m['resets'],m['resetFailures'],queue['resets']
    ordinal=io.get('startupQueueOrdinalV1')
    if 'startupQueueOrdinalV1' in io and (type(ordinal) is not int or not 0<ordinal<=limit or not attempts):
        return dict(result,state='invalid-ordinal')
    result.update(queueResets=total,fileAttempts=attempts,fileFailures=failures,
                  ioTick=io['snapshotTickMs'],queueTick=bound_queue['snapshotTickMs'])
    if max(total,attempts)==limit or ordinal==limit:
        return dict(result,state='saturated')
    if attempts>total or (ordinal is not None and ordinal>total):
        return dict(result,state='counter-conflict')
    if not attempts:
        return dict(result,state='queue-only' if total else 'no-resets')
    result['lastFileOk']=m['lastReset']['ok']
    if ordinal is None:
        return dict(result,state='legacy-counts-only')
    return dict(result,state='same-reset' if total==ordinal else 'later-queue-reset',
                fileQueueOrdinal=ordinal,queueResetsAfterLinked=total-ordinal)


def capture_detail_gates(bound_queue, availability):
    # Only compare validated queue data and its own export operation.
    gates = {}
    def flag(doc,key):
        if doc is availability and 'domainGateReadV1' in doc:
            return 'unreported' if gate_availability_state(doc,True,key)=='missing' else 'invalid'
        if key not in doc:
            return 'unreported'
        if type(doc[key]) is not bool:
            return 'invalid'
        return 'on' if doc[key] else 'off'
    gates.update(sensor=flag(bound_queue,'sensorDetailEnabledV1'),
                 virtual=flag(availability,'detailEnabled'),gyro=flag(availability,'gyroDetailEnabled'))
    values = set(gates.values())
    gates['comparison'] = ('differ' if {'on','off'} <= values else
                           'agree' if values <= {'on','off'} else 'incomplete')
    io=availability.get('inputCaptureLogFailureEvidence')
    if isinstance(io,dict) and io.get('schema')=='ymcc.input-capture-log-failures/2':
        # Native copies IO counters under the file lock, releases it,
        # then takes the queue lock. Equal ticks do not make these atomic.
        clock=gates['ioQueueClockV1']=dict(state='unverified',atomic=False,
            scope='Reported writer clocks only; not flush latency, delivery or a counter subtraction window.')
        op=availability.get('exportOperation')
        if (isinstance(op,dict) and capture_io_identity(io,op) and io['writerLifetimeKnown']
                and io['writerPid']==bound_queue.get('writerPid')
                and io['writerProcessCreation100ns']==bound_queue.get('writerProcessCreation100ns')):
            gap=bound_queue['snapshotTickMs']-io['snapshotTickMs']
            if gap<0:
                clock['state']='queue-before-io'
            else:
                clock.update(state='later-queue-tick' if gap else 'same-tick',gapMs=gap)
        if ('startupQueueOrdinalV1' in io or
                ('queueStartupResetV1' in bound_queue and 'maintenanceV1' in io)):
            gates['queueFileResetV1']=queue_file_reset(bound_queue,io,clock)
    wrapper=availability.get('bufferedNativeLogEvidence')
    if isinstance(wrapper,dict) and 'domainSnapshotTickMs' in wrapper:
        gates['queueDomainClockV1']=_queue_domain_clock(bound_queue,wrapper,availability['exportOperation'])
    gates['scope'] = 'Same export, separate reads. Not gate history, logging completeness or device activity.'
    return gates


SAMPLE_CONTEXT_SCOPE = ('Export-writer samples through export start. Prefix counts precede the first nonempty '
                        'object per member. Refresh checks require matching same-row recipes. Reason counts '
                        'are subsets of refreshRows, not additional samples. Revision is a shared hint. '
                        'configRowsV1 validates configuration independently of the refresh marker. missingValidPrefix '
                        'counts samples before the first valid configuration and overlaps absent and invalidConfig. '
                        'deckObservation compares the two same-row sample flags for neptune-hid independently of text validity. '
                        'Matrix-only rows retain recipe metadata, not selector history, provider binding or configuration. '
                        'No backfill across files, setting-change or delivery inference.')


def sample_recipe_state(row):
    # A rotated-away delta need not erase the per-row recipe. Expand only
    # the current matrix; never substitute an earlier/later selector.
    if 'hcMatrixCandidate' not in row:
        return 'matrixAbsent'
    matrix=row['hcMatrixCandidate']
    if (not isinstance(matrix,dict) or type(matrix.get('resolved')) is not bool or
            matrix.get('providerBindingProven') is not False):
        return 'invalidMatrix'
    from input_capture_recipe import expand_recipe_receipt,deck_empty_recipe,recipe_binding_state
    receipt=matrix.get('recipeReceipt')
    # Only V2 depends on the surrounding Deck sample to decode. Preserve
    # distinct selector, matrix and recipe errors on ordinary V1 rows.
    if isinstance(receipt,dict) and receipt.get('accelSharedRecipeSchema')==2:
        _,expanded=deck_empty_recipe(row)
    else:
        expanded=expand_recipe_receipt(receipt)
    return recipe_binding_state(row,expanded)


_CONFIG_FLAGS=('enabled','motionRuntimeEnabled','virtualTargetEnabled','targetGyroEnabled','motionActionEnabled','motionEnabled')
_CONFIG_TEXT=('virtualTargetPersona','motionMode','motionTrigger','targetStick','gyroProvider','accelProvider')


def _valid_sample_config(config):
    return (isinstance(config,dict) and all(type(config.get(k)) is bool for k in _CONFIG_FLAGS)
            and all(isinstance(config.get(k),str) for k in _CONFIG_TEXT))


class SampleConfigComparisons:
    # One instance per member and bound export writer. Never export field values.
    def __init__(self):
        self.last_tick=self.last_bus=self.previous=self.config_tick=self.pending=None
        self.drop_window=None
        self.has_config=False
        self.view=dict(changedPairs=0,unchangedPairs=0,changedFields=collections.Counter(),
                       examples=[],omittedExamples=0,breaks=collections.Counter(),
                       scope='Adjacent explicit valid testLaneConfig observations in one member only. '
                             'Require increasing BUS ticks and unique configuration ticks within ordered runs; '
                             'gaps do not measure loss. '
                             'Same-writer drop notices can interrupt comparisons in file order even when drained '
                             'after export start. No setting action, continuous coverage or transition time inferred.')

    def drop_notice(self,row,line,span=None):
        # The drain writes its notice before the detached samples. Its own
        # clock cannot establish when a particular slot was evicted.
        tick,dropped,slots=row.get('t'),row.get('dropped'),row.get('contextSlotsDroppedV1')
        known=(row.get('reason')=='diagnostic-writer-backlog' and type(tick) is int and 0<=tick<2**64
               and type(dropped) is int and 0<dropped<2**64
               and type(slots) is int and 0<=slots<=min(dropped,2**53-1))
        if known and not slots:
            return
        reason='contextDropReported' if known else 'contextDropUnknown'
        self.finish()
        self.previous=None
        self.view['breaks'][reason]+=1
        refs=self.view.setdefault('firstBreakV1',{})
        if reason not in refs:
            refs[reason]=self._location(line,span)
        coverage=self.view.setdefault('afterDropV1',dict(notices=0,withLaterConfig=0,withoutConfigRows=0,
            withLaterRefresh=0,withoutRefreshRows=0,refreshReasonsV1=collections.Counter(),
            windowStatesV1=collections.Counter(),
            examples=[],omittedExamples=0,
            scope='Same-member file order, export-writer samples through export start. Track first valid '
                  'testLaneConfig and first validated Deck refresh separately until another possible context '
                  'drop, unreadable range, invalid sample tick or member end. First and last four windows. Refresh reasons are first matching guards, '
                  'not causes of a drop. Window states partition notices, not samples. No eligible sample '
                  'means no retained opportunity to observe a refresh, not a failed refresh.'))
        coverage['notices']+=1
        if self.drop_window is not None:
            if self.drop_window['end']=='member-end':
                self.drop_window['end']='next-notice'
            self.drop_window['refreshEnd']='next-notice'
            self._close_drop_window()
        self.drop_window=dict(reason=reason,withoutConfigRows=0,end='member-end',
                              withoutRefreshRows=0,refreshEnd='member-end')
        if len(coverage['examples'])==8:
            del coverage['examples'][4]
            coverage['omittedExamples']+=1
        self.drop_window['notice']=self._location(line,span)
        coverage['examples'].append(self.drop_window)

    def read_gap(self,line,span,*,invalid_tick=False):
        # Unknown rows can hide a configuration or a new drop notice. Do not
        # charge them to a writer or pair readable endpoints across the gap.
        self.finish()
        self.previous=self.last_tick=self.config_tick=self.last_bus=None
        reason='invalidSampleTick' if invalid_tick else 'unreadableRange'
        end='invalid-sample-tick' if invalid_tick else 'unreadable-range'
        self.view['breaks'][reason]+=1
        refs=self.view.setdefault('firstBreakV1',{})
        if reason not in refs:
            refs[reason]=self._location(line,span)
        if self.drop_window is not None:
            if self.drop_window['end']=='member-end':
                self.drop_window['end']=end
            self.drop_window['refreshEnd']=end
            self._close_drop_window()

    def _close_drop_window(self):
        window=self.drop_window
        if window is None:
            return
        state=('incompleteRead' if window['refreshEnd'] in ('unreadable-range','invalid-sample-tick') else
               'validatedRefresh' if window['refreshEnd']=='valid-refresh' else
               'configWithoutRefresh' if window['end']=='valid-config' else
               'samplesWithoutConfig' if window['withoutConfigRows'] else 'noEligibleSample')
        self.view['afterDropV1']['windowStatesV1'][state]+=1
        window['state']=state
        self.drop_window=None

    def observe(self,row,state,line,span=None,*,refresh=None):
        tick=row['t']
        window=self.drop_window
        if window is not None:
            coverage=self.view['afterDropV1']
            if window['end']=='member-end':
                if state in ('absent','invalidConfig'):
                    window['withoutConfigRows']+=1
                    coverage['withoutConfigRows']+=1
                else:
                    coverage['withLaterConfig']+=1
                    window['end']='valid-config'
                    window.update(config=self._location(line,span),configState=state)
            if refresh=='refreshRows' and state=='withSelectorMatch':
                coverage['withLaterRefresh']+=1
                # Only validated refresh rows reach this branch. Do not infer
                # a revision signal just because a drop precedes the refresh.
                reason=row.get('deckRefreshReasonV1','unreported')
                coverage['refreshReasonsV1'][reason]+=1
                location=window['config'] if window['config']['line']==line else self._location(line,span)
                window.update(refreshEnd='valid-refresh',refresh=location,refreshReason=reason)
                self._close_drop_window()
            else:
                window['withoutRefreshRows']+=1
                coverage['withoutRefreshRows']+=1
        # A second explicit block at this tick makes the previous endpoint
        # ambiguous too. Do not publish its pair until the tick is closed.
        if tick!=self.last_tick:
            self.finish()
            self.config_tick=None
        same_tick=self.config_tick==tick
        if state!='absent':
            self.has_config=True
            self.config_tick=tick
            if same_tick:
                self.pending=None
                self.previous=None
                self.view['breaks']['sameTick']+=1
        if self.last_tick is not None and tick<self.last_tick:
            self.previous=None
            self.view['breaks']['tickRegression']+=1
        self.last_tick=tick
        bus=row.get('busTick')
        if type(bus) is not int or not 0<=bus<2**64:
            self.pending=self.previous=self.last_bus=None
            self.view['breaks']['invalidBusTick']+=1
            return
        prior_bus=self.last_bus
        self.last_bus=bus
        if prior_bus is not None and bus<=prior_bus:
            self.pending=self.previous=None
            self.view['breaks']['nonAdvancingBus']+=1
            return
        if state=='absent' or same_tick:
            return
        if state=='invalidConfig':
            self.previous=None
            self.view['breaks']['invalidConfig']+=1
            return
        ref=self._ref(line,tick,bus,span) if len(self.view['examples'])<8 else None
        self.pending=row['testLaneConfig'],ref

    def end_member(self,output,name):
        self.finish()
        self._close_drop_window()
        if self.has_config or 'afterDropV1' in self.view or 'invalidSampleTick' in self.view['breaks']:
            output[name]=self.view

    def finish(self):
        if self.pending is None:
            return
        current,current_ref=self.pending
        self.pending=None
        if self.previous is not None:
            before,ref=self.previous
            fields=[k for k in _CONFIG_FLAGS+_CONFIG_TEXT if current[k]!=before[k]]
            if not fields:
                self.view['unchangedPairs']+=1
            else:
                self.view['changedPairs']+=1
                self.view['changedFields'].update(fields)
                if len(self.view['examples'])<8:
                    self.view['examples'].append(dict(fields=fields,before=ref,after=current_ref))
                else:
                    self.view['omittedExamples']+=1
        self.previous=current,current_ref

    @classmethod
    def _ref(cls,line,tick,bus,span):
        return dict(cls._location(line,span),sampleTick=tick,busTick=bus)

    @staticmethod
    def _location(line,span):
        ref=dict(line=line)
        if span is not None:
            start,raw=span
            ref.update(byteOffset=start,byteLength=len(raw),
                       rawLineSha256=hashlib.sha256(raw).hexdigest())
        return ref


def sample_config_state(counts,row,recipe):
    # A config delta can be useful even without the matching selector. Never
    # treat it as a full context refresh or assign it to earlier samples.
    if 'testLaneConfig' not in row:
        state='absent'
    elif not _valid_sample_config(row['testLaneConfig']):
        state='invalidConfig'
    elif recipe=='selectorMatch':
        state='withSelectorMatch'
    elif 'hcSelectorCandidate' not in row:
        state='configOnly'
    else:
        state='withoutSelectorMatch'
    counts[state]+=1
    if not (counts['withSelectorMatch'] or counts['configOnly'] or counts['withoutSelectorMatch']):
        counts['missingValidPrefix']+=1
    return state


_DECK_REFRESH_REASONS={'cadence':'refreshCadence','revision':'refreshRevision',
                       'clock-regression':'refreshClockRegression','gap':'refreshGap'}


def deck_observation_state(row):
    # Optional for older rows: an absent corroborator is not a contradiction.
    matrix=row.get('hcMatrixCandidate')
    cap=matrix.get('motionCapability') if isinstance(matrix,dict) else None
    motion=row.get('controllerMotion')
    if (('controllerMotion' in row and not isinstance(motion,dict)) or
            ('hcMatrixCandidate' in row and not isinstance(matrix,dict)) or
            (isinstance(matrix,dict) and 'motionCapability' in matrix and not isinstance(cap,dict)) or
            (isinstance(cap,dict) and 'controllerSampleObserved' in cap and type(cap['controllerSampleObserved']) is not bool) or
            (isinstance(motion,dict) and 'sampleObserved' in motion and type(motion['sampleObserved']) is not bool)):
        return 'Invalid'
    if (not isinstance(cap,dict) or 'controllerSampleObserved' not in cap or
            not isinstance(motion,dict) or 'sampleObserved' not in motion):
        return 'Incomplete'
    if cap['controllerSampleObserved']!=motion['sampleObserved']:
        return 'Conflict'
    return 'BothTrue' if motion['sampleObserved'] else 'BothFalse'


def deck_sample_processor(row):
    motion=row.get('controllerMotion')
    if (isinstance(motion,dict) and motion.get('sampleObserved') is True and
            _deck_rejection_evidence(motion)):
        return 'conflict'
    if not isinstance(motion,dict) or 'processorV1' not in motion:
        return 'unreported' if isinstance(motion,dict) and motion.get('sampleObserved') is True else 'not-applicable'
    path=motion['processorV1']
    success=path in ('processed','reused')
    if not success and path not in ('session-reset','submission-check-rejected','replay-expired',
                                     'session-select-failed','calibration-mode-failed','empty-result'):
        return 'invalid'
    if (row.get('kind')!='sample' or row.get('inputSource')!='neptune-hid' or
            motion.get('calibrationOwner')!='neptune-session' or motion.get('sampleObserved') is not True or
            motion.get('processed') is not success or deck_observation_state(row) in ('Conflict','Invalid') or
            _neptune_sample_flags(motion) in ('conflict','invalid-flags','incomplete')):
        return 'conflict'
    # This marker was introduced after seqV1. Unlike an unmarked legacy
    # sample, it cannot represent a selection without the full report key.
    seq=motion.get('seqV1')
    tick=row.get('t')
    if (type(seq) is not int or not 0<=seq<2**32 or type(tick) is not int or not 0<=tick<2**64 or
            any(type(motion.get(k)) is not int or not 0<motion[k]<2**64 for k in
                ('powerGeneration','rawGeneration','captureEpoch')) or
            type(motion.get('capturedAt')) is not int or not 0<=motion['capturedAt']<=tick):
        return 'invalid'
    if motion.get('physicalIdentity')!='neptune-hid':
        return 'conflict'
    return path


def _deck_rejection_evidence(motion):
    # All three belong exclusively to the unselected submission rejection branch.
    return ('submissionGuardV1' in motion or 'submissionClockV1' in motion or 'rejectedReportV1' in motion)


def deck_observation_fault(row):
    # Same-row evidence only. Carry the fault into both duplicate fingerprints
    # so a clean copy cannot hide a conflicting copy from another rotation.
    state=deck_observation_state(row)
    if state=='Invalid':
        return 'invalid-flags'
    if state=='Conflict':
        return 'conflict'
    motion=row.get('controllerMotion')
    if (isinstance(motion,dict) and _deck_rejection_evidence(motion) and
            (motion.get('missingSelectionV1')!='submission-check-rejected' or
             motion.get('sampleObserved') is not False)):
        return 'conflict'
    path=deck_sample_processor(row)
    if path in ('invalid','conflict'):
        return 'invalid-flags' if path=='invalid' else 'conflict'
    return None


def deck_submission_clock(row,reason):
    # Only the report clock is stable here. Never substitute a status read
    # or infer which live generation/admission check rejected the report.
    motion=row.get('controllerMotion')
    if not isinstance(motion,dict) or 'submissionClockV1' not in motion:
        return 'unreported' if reason=='submission-check-rejected' else 'not-applicable'
    if reason!='submission-check-rejected':
        return 'conflict'
    pair=motion['submissionClockV1']
    tick=row.get('t')
    if (not isinstance(pair,list) or len(pair)!=2 or
            any(type(n) is not int or not 0<=n<2**64 for n in (tick,*pair)) or not pair[1]):
        return 'invalid'
    report,limit=pair
    return ('zero-tick' if not report else 'future' if report>tick else
            'over-limit' if tick-report>limit else 'within-window')


_DECK_REPORT_CLOCK = {
    'report-zero-tick':'zero-tick', 'report-future':'future', 'report-expired':'over-limit',
    'report-unpublished':'within-window', 'report-revision':'within-window',
}


def deck_submission_guard(record,reason,*,status=False,clock=None):
    key='neptuneSubmissionGuardV1' if status else 'submissionGuardV1'
    if not isinstance(record,dict) or key not in record:
        return None
    if reason!='submission-check-rejected':
        return 'conflict'
    value=record[key]
    if not isinstance(value,str):
        return 'invalid'
    if value in ('family','provider','epoch','report'):
        return value
    if value not in _DECK_REPORT_CLOCK and value not in (
            'source-age','power','raw','topology','identity','stopping','lifecycle'):
        return 'invalid'
    if status:
        return value
    identity=deck_rejected_identity({'controllerMotion':record},reason)
    return deck_guard_witness_issue(value,clock,identity,own_guard=True) or value


def deck_guard_witness_issue(value,clock,identity,*,own_guard=False):
    """Compare a decoded guard to prerequisites from the same BUS sample."""
    if value in _DECK_REPORT_CLOCK:
        # New detailed report guards require their own clock. A periodic
        # guard cannot require a legacy detail row to have recorded one.
        if clock in (None,'unreported'):
            return 'invalid' if own_guard else None
        if clock=='invalid':
            return 'invalid'
        return None if clock==_DECK_REPORT_CLOCK[value] else 'conflict'
    if value in ('family','provider','epoch','report'):
        return None
    # These guards follow reportRefusal. Nonzero IDs need not be current.
    if clock in ('zero-tick','future','over-limit'):
        return 'conflict'
    if clock not in (None,'unreported','within-window'):
        return 'invalid'
    if value not in ('source-age','power') and identity!='unreported':
        if not isinstance(identity,tuple):
            return 'invalid'
        power,raw=identity[:2]
        if not power or (value!='raw' and not raw):
            return 'conflict'
    return None


def deck_rejected_identity(row,reason):
    motion=row.get('controllerMotion')
    if not isinstance(motion,dict) or 'rejectedReportV1' not in motion:
        return 'unreported' if reason=='submission-check-rejected' else 'not-applicable'
    if reason!='submission-check-rejected':
        return 'conflict'
    values=motion['rejectedReportV1']
    if (not isinstance(values,list) or len(values)!=4 or
            not all(type(n) is int and 0<=n<2**64 for n in values) or
            not values[2] or values[3]>=2**32):
        return 'invalid'
    return tuple(values)


def deck_rejection_conditions(identity,clock):
    # Only fixed labels. A nonzero generation need not be current.
    if isinstance(identity,tuple):
        power,raw=identity[:2]
        generations=('nonzero' if power and raw else 'raw-zero' if power else
                     'power-zero' if raw else 'both-zero')
    else:
        generations=identity
    return clock+':'+generations


def deck_rejected_report(row,reason,clock,identity=None):
    if identity is None:
        identity=deck_rejected_identity(row,reason)
    if not isinstance(identity,tuple):
        return identity
    power,raw,revision,seq=identity
    if not power or not raw:
        return 'zero-generation'
    if clock not in ('within-window','over-limit'):
        return 'unusable-clock'
    return power,raw,row['controllerMotion']['submissionClockV1'][0],revision,seq


def deck_missing_selection(row):
    motion=row.get('controllerMotion')
    if not isinstance(motion,dict):
        return None
    if 'missingSelectionV1' not in motion:
        if motion.get('calibrationOwner')=='neptune-session' and motion.get('sampleObserved') is False:
            return 'conflict' if _deck_rejection_evidence(motion) else 'unreported'
        return None
    reason=motion['missingSelectionV1']
    if reason not in NEPTUNE_NO_SNAPSHOT_REASONS:
        return 'invalid'
    if (row.get('kind')!='sample' or row.get('inputSource')!='neptune-hid' or
            motion.get('calibrationOwner')!='neptune-session' or
            _neptune_sample_flags(motion)!='no-snapshot' or deck_observation_fault(row)):
        return 'conflict'
    return reason


def observe_sample_context(counts,row,recipe_state=None):
    counts['samples']+=1
    matrix=row.get('hcMatrixCandidate')
    cap=matrix.get('motionCapability') if isinstance(matrix,dict) else None
    if isinstance(cap,dict) and ('deckTextV1' in cap or 'deckImplV1' in cap):
        from input_capture_recipe import deck_capability_states
        text,impl=deck_capability_states(row,cap)
        if text!='unmarked':
            counts['deckTextRows' if text=='reported' else 'invalidDeckTextRows']+=1
        if impl!='unmarked':
            counts['deckImplRows' if impl=='reported' else 'invalidDeckImplRows']+=1
    if row.get('inputSource')=='neptune-hid':
        counts['deckObservation'+deck_observation_state(row)]+=1
        reason=deck_missing_selection(row)
        if reason is not None:
            counts['deckMissingSelection:'+reason]+=1
    if isinstance(row.get('testLane'),dict) and 'deckLaneV1' in row['testLane']:
        from input_capture_recipe import expand_sample_lane
        counts['deckLaneRows' if expand_sample_lane(row) is not None else 'invalidDeckLaneRows']+=1
    if isinstance(matrix,dict) and 'deckZeroCandidateV1' in matrix:
        from input_capture_recipe import deck_zero_candidate
        state,_=deck_zero_candidate(row)
        counts['deckZeroCandidateRows' if state=='reported' else 'invalidDeckZeroCandidateRows']+=1
    if 'deckZeroSpacesV1' in row:
        from input_capture_recipe import deck_zero_spaces
        state,_=deck_zero_spaces(row)
        counts['deckZeroSpacesRows' if state=='reported' else 'invalidDeckZeroSpacesRows']+=1
    if isinstance(row.get('event'),dict) and 'deckZeroAxesV1' in row['event']:
        from input_capture_recipe import expand_sample_event
        counts['deckZeroAxesRows' if expand_sample_event(row) is not None else 'invalidDeckZeroAxesRows']+=1
    for field in ('testLaneConfig','hcSelectorCandidate'):
        if isinstance(row.get(field),dict) and row[field]:
            counts[field]+=1
        elif not counts[field]:
            counts[field+'MissingPrefix']+=1
    state=_sample_refresh_state(row,recipe_state)
    if state is None:
        return None
    reason=row.get('deckRefreshReasonV1')
    counts[state]+=1
    if state!='refreshRows':
        counts['invalidRefreshRows']+=1
    elif reason is not None:
        counts[_DECK_REFRESH_REASONS[reason]]+=1
    return state


def _sample_refresh_state(row,recipe_state=None):
    if 'deckContextRefreshV1' not in row and 'deckRefreshReasonV1' not in row:
        return None
    config=row.get('testLaneConfig')
    reason=row.get('deckRefreshReasonV1')
    if row.get('deckContextRefreshV1') is not True:
        state='invalidMarker'
    elif 'deckRefreshReasonV1' in row and (not isinstance(reason,str) or reason not in _DECK_REFRESH_REASONS):
        state='invalidRefreshReason'
    elif not _valid_sample_config(config):
        state='invalidConfig'
    else:
        recipe=recipe_state or sample_recipe_state(row)
        if recipe=='selectorMatch':
            state='refreshRows'
        elif recipe in ('matrixOnlyFull','matrixOnlyCompact'):
            state='invalidSelector'
        elif recipe in ('matrixAbsent','invalidMatrix'):
            matrix=row.get('hcMatrixCandidate')
            state=('matrixMismatch' if not isinstance(matrix,dict) or type(matrix.get('resolved')) is not bool
                   or matrix.get('providerBindingProven') is not False else 'recipeMismatch')
            selector=row.get('hcSelectorCandidate')
            from input_capture_recipe import _full_sample_recipe
            if not isinstance(selector,dict) or not _full_sample_recipe(selector.get('effectiveRecipeReceipt')):
                state='invalidSelector'
        else:
            state=recipe
    return state


def deck_row_projection(row):
    from input_capture_recipe import deck_sample_defaults
    patch=deck_sample_defaults(row)
    if patch['state']!='not-deck-sample':
        state=_sample_refresh_state(row)
        if state is not None:
            # This validates explicit context only, independently of other markers.
            patch['contextRefreshV1']=row.get('deckRefreshReasonV1','unreported') if state=='refreshRows' else state
    return patch


class NeptuneAxisClocks:
    # Feed only writer-qualified, through-start rows with validated axes.
    # One report can be reused across BUS ticks; IMU t is the log clock.
    def __init__(self,limit):
        self.limit=limit
        self.refs={}
        self.capped=False

    def observe(self,key,age,log_tick,ref=None):
        if self.capped:
            return
        lookup=key,key[-3]+age
        if lookup not in self.refs and len(self.refs)>=self.limit:
            self.refs.clear()
            self.capped=True
            return
        if lookup not in self.refs or log_tick<self.refs[lookup][0]:
            self.refs[lookup]=log_tick,ref

    def classify(self,key,tick):
        if self.capped:
            return 'indexUnavailable'
        match=self.refs.get((key,tick))
        if match is None:
            return 'otherReadTickOnly'
        return 'sameReadLogLater' if match[0]>tick else 'sameReadAndLogTick'

    def record_timing(self,bucket,key,tick,n=1):
        # Call only for an exact, axis-consistent key. A different read of
        # that report is not evidence of the age at this sample.
        match=self.refs.get((key,tick))
        if self.capped or match is None:
            return
        if 'sameReadTimingV1' not in bucket:
            bucket['sameReadTimingV1']=dict(rows=0,reportAgeMs={},imuLogOffsetMs={},
                scope='Same read tick and exact consistent report only. Age = sample t minus capturedAt. '
                      'Offset = earliest retained matching IMU t minus sample t. Separate histograms, '
                      'not write latency, physical sensor age, fresh computation or delivery.')
        summary=bucket['sameReadTimingV1']
        summary['rows']+=n
        for field,value in (('reportAgeMs',tick-key[-3]),('imuLogOffsetMs',match[0]-tick)):
            histogram=summary[field]
            label=str(value) if value<=32 else '33+'
            histogram[label]=histogram.get(label,0)+n

    @staticmethod
    def summary(counts):
        return dict(rows=dict(counts),scope='Exact sequence with consistent axes only. Compare controller sample t '
                    'to capturedAt + sampleAgeMs. IMU t is the log tick. Same millisecond does not prove '
                    'the same BUS iteration or Host delivery.')


class NeptuneClockCandidates:
    # Writer and export cutoff are qualified by the caller. A retained report
    # can be read at several BUS ticks, and one tick can contain many reports.
    def __init__(self, limit):
        self.limit=limit
        self.by_capture={}
        self.by_clock={}
        self.capped=False

    def observe(self,key,age):
        if self.capped:
            return
        power,raw,captured,revision,seq=key
        prefix=power,raw,captured,revision
        clock=prefix,captured+age
        if clock not in self.by_clock and len(self.by_clock)>=self.limit:
            self.by_capture.clear()
            self.by_clock.clear()
            self.capped=True
            return
        for table,k in ((self.by_capture,prefix),(self.by_clock,clock)):
            if table.setdefault(k,seq)!=seq:
                table[k]=None

    def summary(self,projections,*,unavailable=False):
        if self.capped or unavailable:
            return dict(state='index-limit',exactSequenceProven=False)
        if not self.by_capture or not projections:
            return None
        rows={}
        for (prefix,tick),n in projections.items():
            clock=prefix,tick
            state=('noCaptureKey' if prefix not in self.by_capture else
                   'noClockCandidate' if clock not in self.by_clock else
                   'severalAtClock' if self.by_clock[clock] is None else
                   'oneOfSeveralAtClock' if self.by_capture[prefix] is None else 'singleAtClock')
            rows[state]=rows.get(state,0)+n
        return dict(state='counted',rows=rows,exactSequenceProven=False,
                    scope='Legacy qualified controller samples only. Compare sample t with capturedAt + '
                          'sampleAgeMs, not IMU log t. Distinct retained sequences, not axis validation, '
                          'exact report identity, motion admission or delivery.')


def controller_motion_key(row):
    # Older controllerMotion rows have no sequence. Never guess it from time.
    m = row.get('controllerMotion')
    if not isinstance(m,dict) or m.get('calibrationOwner')!='neptune-session':
        return None
    flags=deck_observation_fault(row) or _neptune_sample_flags(m)
    if flags=='conflict':
        return 'conflictingFlags'
    if flags=='invalid-flags':
        return 'invalid'
    if m.get('sampleObserved') is False:
        return 'unobserved'
    key = tuple(m.get(k) for k in ('powerGeneration','rawGeneration','capturedAt','captureEpoch'))
    if (m.get('sampleObserved') is not True or m.get('physicalIdentity')!='neptune-hid'
            or not all(type(n) is int and 0 <= n < 2**64 for n in key)
            or not key[3] or key[2]>row['t']
            or any(type(m.get(k)) is not bool for k in ('processed','sourcePairProven','orientationFinite'))):
        return 'invalid'
    if not (m['processed'] and m['sourcePairProven'] and m['orientationFinite']):
        return 'notQualified'
    if 'seqV1' in m:
        seq=m['seqV1']
        if type(seq) is not int or not 0<=seq<2**32:
            return 'invalidSequence'
        return (*key,seq)
    return key


def neptune_sequence_context(key, exact, prefix_counts):
    # Keys are already unique, writer-qualified and cut at export start.
    # A different sequence is never substituted for the requested one.
    count = prefix_counts.get(key[:-1],0)
    if exact:
        return 'exactAndOther' if count>1 else 'exactOnly'
    return 'otherOnly' if count else 'noSamePrefix'


NEPTUNE_SEQUENCE_SCOPE = ('Through export start, same writer, power, raw generation, capture tick and revision. '
                          'Other sequences are context only, never matches. Counts are rows, not packets or admission.')


def neptune_frame_omission(row):
    # Caller binds the stable Deck frame and writer. Never echo arbitrary text.
    source=row.get('source')
    if not isinstance(source,dict) or 'neptuneReadOmissionV1' not in source:
        return None
    value=source['neptuneReadOmissionV1']
    if ('neptuneReadV1' in source or type(source.get('admittedMask')) is not int
            or source['admittedMask']!=0 or source.get('live') is not True
            or type(row.get('formatVersion')) is not int or row['formatVersion']!=2
            or value not in ('no-revision','motion-unobserved','no-tick','after-observation')):
        return 'invalid'
    return 'omitted:'+value


def deck_bus_power(motion):
    if not isinstance(motion,dict) or 'busPowerV1' not in motion:
        return 'unreported',None
    value=motion['busPowerV1']
    if (motion.get('calibrationOwner')!='neptune-session' or
            type(value) is not int or not 0<=value<2**64):
        return 'invalid',None
    return ('reported',value) if value else ('unknown',None)


def deck_bus_relation(row,reason,processor,rejected,guard):
    # Compare only identities on this physical row. The current BUS
    # observation is not the power at the time of a selected or refused read.
    motion=row.get('controllerMotion')
    state,power=deck_bus_power(motion)
    if row.get('connected') is not True:
        return ('not-applicable' if state=='unreported' else 'conflict'),'unavailable'
    if state!='reported':
        return ('absent' if state=='unreported' else state),'unavailable'
    if (any(type(row.get(k)) is not int or not 0<=row[k]<2**64 for k in ('t','busTick'))
            or reason in ('conflict','invalid') or processor in ('invalid','conflict')
            or guard in ('invalid','conflict') or deck_observation_fault(row)):
        return state,'unqualified'
    if reason=='submission-check-rejected':
        if not isinstance(rejected,tuple):
            return state,'unqualified'
        return state,'rejected-same' if rejected[0]==power else 'rejected-different'
    if _neptune_sample_flags(motion)=='no-snapshot':
        return state,'no-selection'
    if processor not in ('unreported','not-applicable') and motion.get('sampleObserved') is True:
        # deck_sample_processor already verified the complete report identity.
        return state,'selected-same' if motion['powerGeneration']==power else 'selected-different'
    return state,'unqualified'


class DeckSampleEdges:
    # Temporary per-member locations only. Never keep a view of a capture
    # member in the cross-member index, or hash every increasing sample.
    def __init__(self):
        self.low=self.high=None

    def observe(self,tick,line,offset,raw,motion):
        if self.low is None or tick<self.low[0]:
            self.low=tick,line,offset,raw,motion
        if self.high is None or tick>self.high[0]:
            self.high=tick,line,offset,raw,motion

    def merge(self,owner,name):
        if self.low is None:
            return
        lo,hi=owner.sample_range or (self.low[0],self.high[0])
        for side,loc in (('before',self.low),('after',self.high)):
            tick,line,offset,raw,motion=loc
            if side in owner.sample_edges and (tick>=lo if side=='before' else tick<=hi):
                continue
            # No fallback to selected-report power, another tied sample or
            # the latest selector receipt. Only the physical endpoint counts.
            state,power=deck_bus_power(motion)
            ref=dict(member=name,line=line,byteOffset=offset,byteLength=len(raw),
                     rawLineSha256=hashlib.sha256(raw).hexdigest())
            owner.sample_edges[side]=ref,power,state
        owner.sample_range=min(lo,self.low[0]),max(hi,self.high[0])
        self.low=self.high=None


class DeckFrameRetention:
    """Scope unmatched physical frames using keyed capture times, never log times."""
    limit=8192

    def __init__(self):
        self.spans=None
        self.sample_range=None
        self.sample_edges={}
        self.nearest_outside={}
        self.window_rows={}
        self.window_first={}
        self.rotation_ticks=()
        self.rotation_rows={}
        self.rotation_first={}
        self.rows={}
        self.first={}
        self.overflow=False

    def observe(self,key,retained,locate,*,observed_tick=None):
        if self.spans is None:
            self.spans={}
            for power,raw,tick,*_ in retained():
                if not power or not raw:
                    continue
                group=(power,raw)
                if group not in self.spans and len(self.spans)>=self.limit:
                    self.spans.clear()
                    self.overflow=True
                    return
                lo,hi=self.spans.get(group,(tick,tick))
                self.spans[group]=(min(lo,tick),max(hi,tick))
        if self.overflow:
            return
        span=self.spans.get(key[:2])
        tick=key[2]
        state=('no-generation' if not span else 'before' if tick<span[0] else
               'after' if tick>span[1] else 'within')
        self.rows[state]=self.rows.get(state,0)+1
        ref=None
        if self.sample_range is not None and observed_tick is not None:
            low,high=self.sample_range
            period='before' if observed_tick<low else 'after' if observed_tick>high else 'within'
            self.window_rows[period]=self.window_rows.get(period,0)+1
            if period not in self.window_first:
                ref=locate()
                self.window_first[period]=dict(observedTick=observed_tick,frame=ref)
            if period!='within':
                gap=low-observed_tick if period=='before' else observed_tick-high
                prior=self.nearest_outside.get(period)
                if prior is None or gap<prior['gapMs']:
                    ref=ref or locate()
                    edge=dict(observedTick=observed_tick,gapMs=gap,tiedRows=1,frame=ref)
                    if period in self.sample_edges:
                        edge['sample'],power,power_state=self.sample_edges[period]
                        comparison=dict(framePower=key[0],state=power_state)
                        if power is not None:
                            comparison.update(sampleBusPower=power,state='same' if power==key[0] else 'different')
                        edge['powerComparisonV1']=comparison
                    self.nearest_outside[period]=edge
                elif gap==prior['gapMs']:
                    prior['tiedRows']+=1
        if self.rotation_ticks and observed_tick is not None:
            starts=self.rotation_ticks
            period=('before' if observed_tick<starts[0] else 'after' if observed_tick>starts[-1] else
                    'tied-both' if len(starts)==2 and starts[0]==starts[-1] else
                    'tied-latest' if observed_tick==starts[-1] else
                    'tied-earlier' if observed_tick==starts[0] else 'between')
            self.rotation_rows[period]=self.rotation_rows.get(period,0)+1
            if period not in self.rotation_first:
                ref=ref or locate()
                self.rotation_first[period]=dict(observedTick=observed_tick,frame=ref)
        if state not in self.first:
            example=self.first[state]=dict(reportTick=tick,frame=ref or locate())
            if span:
                example['retainedRange']=list(span)

    def fields(self,partial):
        if self.spans is None:
            return {}
        view=(dict(state='partial') if partial else dict(state='index-limit') if self.overflow else
              dict(state='counted',rows=self.rows,firstByState=self.first,
                   scope='Subset of noRetainedKey frame rows, including rotations. Report tick versus '
                         'inclusive retained keyed IMU report extrema for this writer, power and raw generation '
                         'through export start. Not continuous coverage, rotation cause or loss.'))
        if view['state']=='counted' and self.window_rows:
            view['sampleWindowV1']=dict(sampleRange=list(self.sample_range),rows=self.window_rows,
                firstByState=self.window_first,
                scope='Same unmatched rows by frame observation tick versus connected Deck sample t '
                      'extrema for this writer through start, across generations. Not a read join, '
                      'continuous recording, measured latency or proof of rotation.')
            if self.nearest_outside:
                view['sampleWindowV1']['nearestOutsideV1']=self.nearest_outside
        if view['state']=='counted' and self.rotation_rows:
            view['rotationWindowV1']=dict(ticks=list(self.rotation_ticks),rows=self.rotation_rows,
                firstByState=self.rotation_first,
                scope='Same unmatched physical frame rows by observedTick vs successful replacement '
                      'attempt starts. Not completion, file membership, overwrite or loss.')
        return dict(unmatchedReportRangeV1=view)


class DeckFrameTailCapture:
    """Separate exact-key overlap from the ordinary selected motion lane."""
    def __init__(self):
        self.rows={}
        self.first={}

    def observe(self,state,frame,locations):
        label='axes' if state=='matchedWithAxes' else state
        self.rows[label]=self.rows.get(label,0)+1
        if label not in self.first:
            self.first[label]=dict(frame=frame(),**locations(state))

    def fields(self,partial,carrier='present'):
        if not self.rows:
            return {}
        view=(dict(state='partial') if partial else
              dict(state=carrier+'-carrier') if carrier in ('missing','empty') else
              dict(state='index-limit') if 'indexUnavailable' in self.rows else
              dict(state='counted',rows=self.rows,firstByState=self.first,
                   scope='Valid unobserved frame tails through start, physical rows including rotations. '
                         'Exact writer, power, raw, report tick, revision, sequence. An overlapping IMU '
                         'claim warrants review; not motion selection, sensor health, loss or delivery.'))
        return dict(unobservedTailCaptureV1=view)


def neptune_frame_tail(row):
    # Caller binds the writer and stable BUS read. Same tuple order as
    # neptune_zero_tail after decoding; never feed it to an IMU index.
    source=row.get('source')
    if not isinstance(source,dict) or 'neptuneUnobservedTailV1' not in source:
        return None
    if neptune_frame_omission(row)!='omitted:motion-unobserved':
        return 'conflict'
    tail=source['neptuneUnobservedTailV1']
    tick=row.get('observedTick')
    power=source.get('powerGeneration')
    if (not isinstance(tail,list) or len(tail)!=4 or
            any(type(n) is not int or not 0<=n<2**64 for n in (*tail,tick,power)) or
            not power or not tail[1] or tail[2]>=2**32 or not tail[3]):
        return 'invalid'
    raw,revision,seq,captured=tail
    if not raw:
        return 'zero-generation'
    if captured>tick:
        return 'clock-conflict'
    return power,raw,captured,revision,seq


def neptune_frame_read_key(row):
    # Read-side candidate only. Caller verifies the Domain writer and lane.
    source=row.get('source')
    if not isinstance(source,dict):
        return None
    if 'neptuneReadOmissionV1' in source or 'neptuneUnobservedTailV1' in source:
        return None
    values=source.get('neptuneReadV1')
    if not isinstance(values,list) or len(values)!=4:
        return None
    power=source.get('powerGeneration')
    tick=row.get('observedTick')
    raw,captured,revision,sequence=values
    if (row.get('event')!='input-host-frame-evidence' or row.get('diagnosticOnly') is not True
            or type(row.get('formatVersion')) is not int or row['formatVersion']!=2
            or source.get('snapshotKnown') is not True or source.get('readContextStable') is not True
            or source.get('inputSource')!='neptune-hid' or source.get('live') is not True
            or type(source.get('admittedMask')) is not int or source['admittedMask']!=0
            or type(row.get('powerGeneration')) is not int or row['powerGeneration']!=power
            or not all(type(v) is int and 0<v<2**64 for v in (power,captured,revision,tick,
                        source.get('readAttemptSequence'),source.get('topologyGeneration')))
            or captured>tick or type(raw) is not int or not 0<=raw<2**64
            or type(sequence) is not int or not 0<=sequence<2**32):
        return None
    return power,raw,captured,revision,sequence


def neptune_read_clock(row):
    # Native copies bit 1 omits an equal completion tick. Do not guess
    # equality from the Deck family, nor treat missing legacy clocks as zero.
    source=row.get('source')
    if not isinstance(source,dict):
        return 'unreported'
    copies=common_frame_copies_projection(row)
    if copies and copies['state']!='restorable':
        return 'invalidCopies'
    restored=(copies or {}).get('restoredFields',{}).get('source',{})
    if not restored and not any(k in source for k in ('readStartedTick','readCompletedTick','readCompletionAgeMs')):
        return 'unreported'
    start=source.get('readStartedTick')
    end=restored.get('readCompletedTick',source.get('readCompletedTick'))
    tick=row.get('observedTick')
    if not all(type(v) is int and 0<v<2**64 for v in (start,end,tick)):
        return 'invalidTicks'
    if not start<=end<=tick:
        return 'outOfOrder'
    if 'readCompletionAgeMs' not in source:
        return 'ageUnreported'
    age=source['readCompletionAgeMs']
    if type(age) is not int or age!=tick-end:
        return 'ageMismatch'
    return 'restored' if restored else 'inline'


def neptune_frame_capture_clock(row,identity):
    # Caller supplies a validated read key or an unobserved tail in
    # normalized (power, raw, captured, revision, sequence) order.
    # Neither an age nor a missing legacy stamp authorizes an equal-clock copy.
    clock=neptune_read_clock(row)
    if clock=='unreported':
        return 'clock-unreported'
    if clock not in ('inline','restored','ageUnreported'):
        return 'clock-invalid'
    source=row['source']
    begin=source['readStartedTick']
    return neptune_stamp_relation(begin,source.get('readCompletedTick',begin),identity[2])


def neptune_status_read_clock(row,clock,status_tick,bus=None,*,status_tail=None):
    # Only after matching the selected BUS identity. The status observes an
    # existing snapshot; its later frame can be logged after the status.
    # Keep standalone frame clocks independent of status availability.
    if bus is not None and bus['state'] not in ('reported','unreported'):
        return 'invalidStatusClock'
    if clock not in ('inline','restored','ageUnreported'):
        return clock
    source=row['source']
    # neptune_read_clock validated either an inline end or the equal-tick copy.
    end=source.get('readCompletedTick',source['readStartedTick'])
    if end>status_tick:
        return 'completedAfterStatus'
    if bus is not None and bus['state']=='reported' and (
            source['readStartedTick']!=bus['readStartedTick'] or end!=bus['readCompletedTick']):
        return 'readClockConflict'
    # A matched unselected status can retain the capture tick even if
    # the frame did not emit a tail. Check both claims independently.
    if isinstance(status_tail,tuple) and neptune_stamp_relation(
            source['readStartedTick'],end,status_tail[2])!='both-equal-capture':
        return 'captureClockConflict'
    # Agreement between BUS and frame clocks is insufficient: when the
    # frame also carries a Deck tuple the producer copies the same tick
    # into that tuple. Preserve standalone key equality independently.
    identity=neptune_frame_read_key(row) or neptune_frame_tail(row)
    if isinstance(identity,tuple) and neptune_stamp_relation(
            source['readStartedTick'],end,identity[2])!='both-equal-capture':
        return 'captureClockConflict'
    return clock


def neptune_source_relation(marked, observed, selected):
    # The BUS identity is checked separately. Only two complete IMU keys
    # can contradict each other; invalid markers are not counterevidence.
    if not marked:
        return 'unreported'
    if observed is None or selected is None:
        return 'invalid'
    return 'same' if observed == selected else 'different'


def neptune_no_sample_key(row):
    # Structural identity only. The caller must bind the status writer, route,
    # timing and reason. A competing claim is not a positive sample witness.
    key=row.get('neptuneNoSampleReadV1')
    if (isinstance(key,list) and len(key)==3 and
            all(type(v) is int and 0<v<1<<64 for v in key)):
        return tuple(key)
    return None


def neptune_detail_window(row):
    # The producer compares two steady-clock frame starts, not the status
    # timestamp and the last retained sample. Null is the zero-prior sentinel.
    if 'neptuneDetailWindowV1' in row or 'neptuneDetailElapsedMsV1' in row:
        bus=row.get('neptuneMissingBusV1')
        tick=row.get('sampleTickMs')
        if (not isinstance(bus,list) or len(bus)!=2 or
                any(type(n) is not int or not 0<=n<2**64 for n in (tick,*bus))):
            return 'invalid','invalid'
        if bus[0]>tick:
            return 'conflict','conflict'
    flag=row.get('neptuneDetailWindowV1')
    window=('unreported' if 'neptuneDetailWindowV1' not in row else
            'invalid' if type(flag) is not bool else 'open' if flag else 'not-open')
    if 'neptuneDetailElapsedMsV1' not in row:
        return window,'unreported'
    value=row['neptuneDetailElapsedMsV1']
    if window=='invalid' or (value is not None and (type(value) is not int or not -(1<<63)<=value<1<<63)):
        return 'invalid','invalid'
    if flag is not (value is None or value>=50):
        return 'conflict','conflict'
    return window,('no-prior' if value is None else 'clock-regression' if value<0 else
                   'below-threshold' if value<50 else 'threshold' if value==50 else 'above-threshold')


# Native emits these status fields only on the unselected Deck branch.
# The separate no-sample read key has its own cross-selection conflict
# replay; preserve that witness even when the same row claims selection.
_DECK_UNSELECTED_STATUS_FIELDS=frozenset((
    'neptuneMissingBusV1','neptuneBusPowerV1','neptuneDetailWindowV1','neptuneDetailElapsedMsV1',
    'neptuneSubmissionGuardV1','neptuneZeroTailV1','neptuneZeroBatchV1','neptuneZeroClockV1'))


def neptune_exit_carrier(row):
    # A non-Deck status may carry the immediately prior Deck decision only.
    # Do not allow it to also claim a Deck read or a Deck sampling window.
    family=row.get('sourceFamily')
    return (row.get('priorDeckExitV1') is True and isinstance(family,str) and family!='neptune-hid'
            and row.get('neptuneSampleCurrent') is False and 'neptuneReceiptV1' in row
            and row['neptuneReceiptV1'] is None
            and row.get('sequenceScopeV1','windows-counters-only')=='windows-counters-only'
            and all(row.get(k)=='other-route' for k in
                    ('neptuneSelectionV1','neptuneProcessorPathV1','neptunePairGateV1'))
            and 'neptuneNoSampleReadV1' not in row and _DECK_UNSELECTED_STATUS_FIELDS.isdisjoint(row.keys()))


def neptune_prior_decision(row):
    if 'priorDeckExitV1' in row and not neptune_exit_carrier(row):
        return 'invalid'
    n=row.get('gyroStatusAdmissionV1')
    if 'priorDetailDecisionV1' not in row:
        return 'absent'
    pair=row['priorDetailDecisionV1']
    if (type(n) is not int or not 1<n<(1<<53)-1 or not isinstance(pair,list) or len(pair)!=2
            or type(pair[0]) is not int or pair[0]!=n-1 or pair[1] not in ('build','gate-off','window-closed')):
        return 'invalid'
    return pair[1]


def neptune_prior_frame_quiet(row):
    # A valid carrier is not proof that the preceding status was retained.
    if 'priorDeckFrameQuietV1' not in row:
        return 'absent'
    prior=row['priorDeckFrameQuietV1']
    if type(prior) is not int or not 0<prior<(1<<53)-1:
        return 'invalid'
    if (neptune_prior_decision(row) not in ('build','gate-off','window-closed') or
            prior!=row['gyroStatusAdmissionV1']-1):
        return 'conflict'
    if neptune_exit_carrier(row):
        return 'reported'
    if (row.get('sourceFamily')!='neptune-hid' or
            neptune_status_shape(row) not in ('current-with-receipt','no-current-sample') or
            neptune_pair_gate(row) in ('invalid','conflict','unqualified') or
            neptune_processor_path(row) in ('invalid','conflict','unqualified')):
        return 'conflict'
    return 'reported'


def neptune_prior_progress(row):
    if 'priorDetailProgressV1' not in row:
        return 'absent',None,None
    if neptune_prior_decision(row)!='build':
        return 'conflict',None,None
    data=row['priorDetailProgressV1']
    due=row['gyroStatusAdmissionV1']
    if (not isinstance(data,list) or len(data)!=3 or type(data[0]) is not int or data[0]!=due-1
            or type(data[1]) is not bool or (data[2]!='unobserved' and not valid_gyro_detail_append(
                [data[0],data[2]],row['priorDetailDecisionV1'],due))):
        return 'invalid',None,None
    return 'reported',data[1],data[2]


def neptune_selected_frame(row,shape):
    receipt=row.get('neptuneReceiptV1')
    if not isinstance(receipt,dict) or 'detailFrameV1' not in receipt:
        return 'absent',None
    if shape!='current-with-receipt' or 'neptuneMissingBusV1' in row:
        return 'conflict',None
    frame=receipt['detailFrameV1']
    if not isinstance(frame,list) or len(frame)!=4:
        return 'invalid',None
    tick,bus,flag,elapsed=frame
    # Share the unselected branch's signed elapsed / zero-prior semantics.
    state,_=neptune_detail_window(dict(neptuneMissingBusV1=[tick,bus],sampleTickMs=row['sampleTickMs'],
        neptuneDetailWindowV1=flag,neptuneDetailElapsedMsV1=elapsed))
    if state in ('invalid','conflict'):
        return state,None
    if tick<receipt['capturedTickMs']:
        return 'conflict',None
    return ('open' if flag else 'closed'),(tick,bus)


def neptune_periodic_power(row,gate,path):
    # Physical status only. A BUS observation and a source read are
    # different clocks; never promote this comparison to a detail join.
    eligible=gate=='no-snapshot' and path in ('no-snapshot','session-reset')
    if 'neptuneBusPowerV1' not in row:
        return 'absent' if eligible else None
    if 'gyroBusPowerV1' in row:
        return 'conflict'
    if not eligible:
        return 'conflict'
    power=row['neptuneBusPowerV1']
    bus=row.get('neptuneMissingBusV1')
    tick=row.get('sampleTickMs')
    if (not isinstance(bus,list) or len(bus)!=2 or
            any(type(n) is not int or not 0<=n<2**64 for n in (power,tick,*bus))):
        return 'invalid'
    if bus[0]>tick:
        return 'conflict'
    read=neptune_no_sample_key(row)
    if 'neptuneNoSampleReadV1' in row:
        if not read:
            return 'invalid'
        if row.get('neptuneSelectionV1') not in ('motion-unobserved','revision-unavailable','submission-check-rejected'):
            return 'conflict'
    if not power:
        return 'unknown'
    return 'no-read' if not read else 'same' if power==read[0] else 'different'


def neptune_zero_tail(row):
    """Validate a periodic zero-axis tail. It is not a selected motion receipt."""
    if 'neptuneZeroTailV1' not in row:
        return None
    if (row.get('neptuneSelectionV1')!='motion-unobserved' or
            neptune_pair_gate(row)!='no-snapshot' or
            neptune_processor_path(row) not in ('no-snapshot','session-reset') or
            'neptuneSubmissionGuardV1' in row or 'neptuneReceiptV1' not in row):
        return 'conflict'
    read=neptune_no_sample_key(row)
    tail=row['neptuneZeroTailV1']
    bus=row.get('neptuneMissingBusV1')
    if (not read or not isinstance(tail,list) or len(tail)!=4 or
            not isinstance(bus,list) or len(bus)!=2 or
            any(type(n) is not int or not 0<=n<2**64 for n in (*tail,*bus)) or
            not tail[1] or tail[2]>=2**32 or not tail[3]):
        return 'invalid'
    raw,revision,sequence,tick=tail
    if not raw:
        return 'zero-generation'
    if max(tick,bus[0])>row['sampleTickMs']:
        return 'clock-conflict'
    return read[0],raw,tick,revision,sequence


def neptune_zero_clock(row,tail):
    # An optional status-side receipt, not a replacement for a missing
    # frame. The compact form requires an independently validated tail.
    if 'neptuneZeroClockV1' not in row:
        return 'unreported'
    if not isinstance(tail,tuple):
        return 'unbound'
    clock=row['neptuneZeroClockV1']
    if type(clock) is int and clock==1:
        return 'equal-tail'
    if (not isinstance(clock,list) or len(clock)!=2 or
            any(type(t) is not int or not 0<t<1<<64 for t in clock)):
        return 'invalid'
    start,end=clock
    if not start<=end<=row['sampleTickMs']:
        return 'out-of-order'
    relation=neptune_stamp_relation(start,end,tail[2])
    return 'noncanonical' if relation=='both-equal-capture' else relation


def neptune_zero_batch(row,tail):
    if 'neptuneZeroBatchV1' not in row:
        return None
    if not isinstance(tail,tuple):
        return 'conflict'
    value=row['neptuneZeroBatchV1']
    if value in ('single','earlier-zero','earlier-motion','earlier-invalid','earlier-motion-invalid'):
        return value
    return 'invalid'


def selected_frame_read(receipt):
    if 'frameReadV1' not in receipt:
        return dict(state='unreported')
    key=receipt['frameReadV1']
    if not isinstance(key,dict) or not all(type(key.get(k)) is int and 0<key[k]<2**64 for k in ('attempt','topology')):
        return dict(state='invalid')
    return dict(state='reported',attempt=key['attempt'],topology=key['topology'])


def neptune_stamp_relation(start,end,captured):
    # The current Deck path copies deckRead.tick to both endpoints. Compare
    # reported values only: no latency, ordering within a tick, or causal claim.
    if not all(type(n) is int and 0<n<1<<64 for n in (start,end,captured)) or end<start:
        return 'unqualified'
    if start==end==captured:
        return 'both-equal-capture'
    if captured<start:
        return 'capture-before-window'
    if captured>end:
        return 'capture-after-window'
    return 'capture-in-nonzero-window'


def selected_bus_clock(receipt,status_tick):
    """For a selected Neptune receipt only. No frame lookup or clock synthesis."""
    if 'busTicksV1' not in receipt:
        return dict(state='unreported')
    ticks=receipt['busTicksV1']
    if (not isinstance(ticks,list) or len(ticks)!=2
            or not all(type(t) is int and 0<t<1<<64 for t in ticks)):
        return dict(state='invalid')
    if (selected_frame_read(receipt)['state']!='reported'
            or type(receipt.get('powerGeneration')) is not int or not 0<receipt['powerGeneration']<1<<64
            or type(status_tick) is not int or not 0<status_tick<1<<64):
        return dict(state='unqualified')
    start,end=ticks
    if not start<=end<=status_tick:
        return dict(state='out-of-order')
    return dict(state='reported',readStartedTick=start,readCompletedTick=end,
                captureRelationV1=neptune_stamp_relation(start,end,receipt.get('capturedTickMs')),
                readSpanMs=end-start,completionToStatusMs=status_tick-end)


def motion_trigger_gate(row):
    if 'motionTriggerGateV1' not in row:
        return 'unreported'
    gate=row['motionTriggerGateV1']
    if gate not in ('steam-controlled','action-disabled','unresolved','inverse','hold','toggle'):
        return 'invalid'
    active,resolved,pressed=(row.get(k) for k in ('motionTriggered','triggerResolved','triggerPressed'))
    if type(active) is not bool:
        return 'unqualified'
    if gate in ('steam-controlled','action-disabled'):
        return 'conflict' if active else gate
    if type(resolved) is not bool:
        return 'unqualified'
    if gate=='unresolved':
        return 'conflict' if active or resolved else gate
    mode=row.get('mode')
    if not isinstance(mode,str) or type(pressed) is not bool:
        return 'unqualified'
    expected='inverse' if mode=='on' else 'toggle' if mode=='toggle' else 'hold'
    if not resolved or gate!=expected or (gate!='toggle' and active!=(pressed if gate=='hold' else not pressed)):
        return 'conflict'
    return gate


def motion_trigger_observation(row):
    gate=motion_trigger_gate(row)
    if gate in ('invalid','unqualified','conflict'):
        return 'gate-'+gate
    if gate in ('steam-controlled','action-disabled','unresolved'):
        return gate
    # Mirror inputCaptureMotionTriggered, without replaying toggle edges.
    # Steam control or an action gate can still suppress a permitted input.
    mode,button=row.get('mode'),row.get('trigger')
    resolved,pressed,active=(row.get(k) for k in ('triggerResolved','triggerPressed','motionTriggered'))
    if resolved is False and active is True:
        return 'unresolved-active-conflict'
    if not all(type(v) is bool for v in (resolved,pressed,active)):
        return 'unknown'
    if not resolved:
        return 'unresolved'
    if mode=='off' and not pressed:
        if active:
            return 'hold-unpressed-conflict'
        lt=isinstance(button,str) and button.strip(' \t\r\n\v\f').lower() in ('lt','l2')
        return 'lt-not-held' if lt else 'other-not-held'
    if mode=='on' and pressed:
        return 'inverse-pressed-conflict' if active else 'inverse-pressed'
    return 'triggered' if active else 'not-triggered'


def gyro_host_binding(row):
    # Only local binding evidence; no OS process check or transport ACK.
    if 'gyroHostBindingV1' not in row:
        return 'unreported'
    value=row['gyroHostBindingV1']
    if value not in ('no-handle','empty-run','handle-and-run'):
        return 'invalid'
    if (type(row.get('writerEnvelopeSchema')) is not int or row['writerEnvelopeSchema']!=1 or
            _reported_writer_bucket(row.get('writerPid'),row.get('writerProcessCreation100ns'),None)=='writer-unresolved'):
        return 'unqualified'
    if row.get('hostAlive') is not (value=='handle-and-run'):
        return 'conflict'
    return value


NEPTUNE_NO_SNAPSHOT_REASONS = (
    'frame-unavailable','frame-ineligible','context-unstable','revision-unavailable',
    'provider-mismatch','motion-unobserved','submission-check-rejected')


def gyro_route_conflict(row):
    # Even null is a branch claim (elapsed time uses null as a sentinel).
    if not _DECK_UNSELECTED_STATUS_FIELDS.isdisjoint(row.keys()) and (
            row.get('neptuneSampleCurrent') is True or row.get('neptuneReceiptV1') is not None or
            row.get('neptuneSelectionV1') in ('current','other-route') or row.get('windowsView') is not None or
            ('sourceFamily' in row and row['sourceFamily']!='neptune-hid')):
        return True
    # Native emits a non-null Windows view only outside controller routes.
    # Windows sequence counters and ages alone are shared with Neptune.
    return row.get('windowsView') is not None and (
        row.get('sourceFamily')=='neptune-hid' or row.get('neptuneSampleCurrent') is True or
        row.get('neptuneReceiptV1') is not None or
        row.get('sequenceScopeV1')=='windows-counters-only;neptuneReceiptV1-for-selected-sample' or
        row.get('neptuneSelectionV1')=='current' or row.get('neptuneSelectionV1') in NEPTUNE_NO_SNAPSHOT_REASONS)


def neptune_status_shape(row):
    # Qualify the same row before interpreting its optional branch labels.
    # Legacy rows without a receipt do not identify an IMU sample.
    current=row.get('neptuneSampleCurrent')
    receipt=row.get('neptuneReceiptV1')
    label=row.get('neptuneSelectionV1')
    tick=row.get('sampleTickMs')
    if gyro_route_conflict(row):
        return 'route-conflict'
    if ('sequenceScopeV1' in row and
            row['sequenceScopeV1']!='windows-counters-only;neptuneReceiptV1-for-selected-sample'):
        return 'invalid-scope'
    if 'neptuneSubmissionGuardV1' in row and (current is not False or label!='submission-check-rejected'):
        return 'invalid-selection'
    if type(current) is not bool:
        return 'unreported' if 'neptuneSampleCurrent' not in row and receipt is None else 'invalid-selection'
    if not current:
        if receipt is not None or ('neptuneSelectionV1' in row and label not in NEPTUNE_NO_SNAPSHOT_REASONS):
            return 'invalid-selection'
        return 'no-current-sample'
    if 'neptuneSelectionV1' in row and label!='current':
        return 'invalid-selection'
    if 'neptuneReceiptV1' not in row:
        return 'current-without-receipt'
    if (not isinstance(receipt,dict) or type(tick) is not int or not 0<=tick<1<<64 or
            any(type(receipt.get(k)) is not int or not 0<=receipt[k]<1<<bits for k,bits in
                (('sequence',32),('revision',64),('powerGeneration',64),('rawGeneration',64),('capturedTickMs',64)))
            or receipt['revision']==0):
        return 'invalid-receipt'
    age=tick-receipt['capturedTickMs']
    if age<0 and 'ageMs' in receipt and receipt['ageMs'] is None:
        return 'clock-regressed'
    if type(receipt.get('ageMs')) is not int or age<0 or receipt['ageMs']!=age:
        return 'invalid-receipt'
    return 'current-with-receipt'


def neptune_pair_gate(row):
    if 'neptunePairGateV1' not in row:
        return 'unreported'
    gate=row['neptunePairGateV1']
    if gate not in ('no-snapshot','no-processor-result','nonfinite-output','admitted','not-admitted'):
        return 'invalid'
    tick=row.get('sampleTickMs')
    if (type(row.get('writerEnvelopeSchema')) is not int or row['writerEnvelopeSchema']!=1 or
            _reported_writer_bucket(row.get('writerPid'),row.get('writerProcessCreation100ns'),None)=='writer-unresolved' or
            type(tick) is not int or not 0<=tick<1<<64 or
            neptune_status_shape(row) not in ('current-with-receipt','no-current-sample')):
        return 'unqualified'
    selected=gate!='no-snapshot'
    processed=gate not in ('no-snapshot','no-processor-result')
    if (row.get('sourceFamily')!='neptune-hid' or row.get('neptuneSampleCurrent') is not selected or
            row.get('processorReady') is not processed or
            (selected and row.get('neptuneSelectionV1')!='current') or
            (not selected and row.get('neptuneSelectionV1') not in NEPTUNE_NO_SNAPSHOT_REASONS)):
        return 'conflict'
    return gate


def neptune_processor_path(row):
    if 'neptuneProcessorPathV1' not in row:
        return 'unreported'
    path=row['neptuneProcessorPathV1']
    gate=neptune_pair_gate(row)
    if gate=='unqualified':
        return 'unqualified'
    if path in ('processed','reused'):
        valid=gate in ('admitted','not-admitted','nonfinite-output')
    elif path=='session-reset':
        valid=gate in ('no-snapshot','no-processor-result')
    elif path=='no-snapshot':
        valid=gate=='no-snapshot'
    elif path=='no-revision':
        # A selected, verified report has a positive revision. The defensive
        # no-revision return cannot describe that same report.
        return 'conflict'
    elif path in ('submission-check-rejected','replay-expired','session-select-failed',
                  'calibration-mode-failed','empty-result'):
        valid=gate=='no-processor-result'
    else:
        return 'invalid'
    return path if valid else 'conflict'


def output_neutral_plan(row):
    if 'outputNeutralPlanV1' not in row:
        return 'unreported'
    plan=row['outputNeutralPlanV1']
    if plan in ('none','deck-ui','cleanup','deck-ui+cleanup','other-neutral'):
        return plan
    return 'unsupported'


def frame_explicit_failure(row):
    return row.get('ok') is False or row.get('success') is False


def frame_snapshot_kind(row):
    # Local diagnostic selection only. Never infer input frequency, device
    # topology changes or Host recovery from a snapshot marker.
    if row.get('event') != 'input-host-frame-evidence' or row.get('diagnosticOnly') is not True:
        return 'unverified'
    if frame_explicit_failure(row):
        return 'explicit-failure'
    if 'snapshotReason' not in row:
        return 'unreported'
    reoffer = row.get('diagnosticRecoveryReoffer')
    if type(row.get('formatVersion')) is not int or row['formatVersion'] != 2 or type(reoffer) is not bool:
        return 'unverified'
    if row['snapshotReason'] == 'periodic':
        marker = row.get('frameScopeSchema')
        return ('periodic' if type(marker) is int and marker == 1 and not reoffer and
                'frameTopologyOnlyV1' not in row else 'unverified')
    if row['snapshotReason'] != 'state-change' or 'frameScopeSchema' in row:
        return 'unverified'
    if 'frameTopologyOnlyV1' in row:
        return 'topology-only' if row['frameTopologyOnlyV1'] is True and not reoffer else 'unverified'
    return 'recovery-reoffer' if reoffer else 'state-change'


# Native addRotated exports four exact root spellings. Keep .1 and
# active first for stable bounded examples; this is not time order.
_FRAME_SUFFIXES = ('.1','','.prev','.previous')
VIRTUAL_FRAME_FILES = tuple('virtual-gamepad-frames.log'+s for s in _FRAME_SUFFIXES)
VIRTUAL_EVENT_FILES = tuple('virtual-gamepad.log'+s for s in _FRAME_SUFFIXES)
VIRTUAL_SAMPLE_FILES = tuple('virtual-gamepad-samples.log'+s for s in _FRAME_SUFFIXES)
_VIRTUAL_CADENCE_FILES = frozenset(VIRTUAL_EVENT_FILES+VIRTUAL_FRAME_FILES+VIRTUAL_SAMPLE_FILES)
# Native addRotated exports these literal root names. canonical_name also
# strips virtual container prefixes; that is not proof of a root carrier.
NEPTUNE_CAPTURE_FILES = ('input-capture.jsonl.prev','input-capture.jsonl',
                         'input-capture.jsonl.1','input-capture.jsonl.previous')


def dedicated_periodic_frame(row):
    return frame_snapshot_kind(row) == 'periodic'


def valid_context_evictions(value):
    return (isinstance(value,dict) and set(value)=={'pendingSlots','drainedSlots'}
            and all(type(n) is int and 0<=n<2**53 for n in value.values()))


def capture_rotation_evidence(value, limit):
    def _control_uint(value,bits=64):
        return type(value) is int and 0<=value<(1<<bits)
    bad = dict(state='unqualified')
    keys = ('replaced','closeFailures','replaceFailures')
    if (not isinstance(value,dict) or set(value) != {*keys,'lastAttemptFailed','lastFailure'} or
            type(value['lastAttemptFailed']) is not bool or
            any(type(value[k]) is not int or not 0 <= value[k] <= limit for k in keys)):
        return bad
    last, failed = value['lastFailure'], value['lastAttemptFailed']
    if value['closeFailures'] or value['replaceFailures']:
        if (not isinstance(last,dict) or set(last) != {'stage','tickMs','win32Error'} or
                not _control_uint(last['tickMs']) or last['stage'] not in ('close','replace') or
                not value[last['stage']+'Failures'] or (not failed and not value['replaced'])):
            return bad
        error = last['win32Error']
        if error is not None and (last['stage'] != 'replace' or not _control_uint(error,32) or not error):
            return bad
        state = 'last-attempt-failed' if failed else 'replacement-after-failure'
    elif last is not None or failed:
        return bad
    else:
        state = 'replacement-observed' if value['replaced'] else 'no-attempt-observed'
    return dict(state=state, reported=value, saturatedFields=[k for k in keys if value[k]==limit],
                scope='rotation attempts only; separate from stream failures; no file retention or durability inferred')


def capture_rotation_retry(value,rotation,limit):
    bad=dict(state='unqualified')
    if (not isinstance(value,dict) or set(value)!={'firstFailureTickMs','failedAttempts','sharingFailures','successStartTickMs'}
            or rotation.get('state') not in ('replacement-after-failure','last-attempt-failed')):
        return bad
    r=rotation['reported']
    first,end=value['firstFailureTickMs'],value['successStartTickMs']
    failed,sharing=value['failedAttempts'],value['sharingFailures']
    last=r['lastFailure']
    tick=last['tickMs']
    if (type(first) is not int or not 0<=first<=tick or type(failed) is not int or type(sharing) is not int
            or not 0<=sharing<=failed<=limit or not failed or sharing>r['replaceFailures']
            or failed>r['closeFailures']+r['replaceFailures']
            or tick-first<1000*(failed-1) or (failed==1 and first!=tick)
            or (last['win32Error']==32 and not sharing)
            or (last['win32Error']!=32 and sharing==failed<limit)
            or (last['stage']=='replace' and last['win32Error']!=32 and sharing==r['replaceFailures']<limit)
            or (not r['replaced'] and failed!=min(limit,r['closeFailures']+r['replaceFailures']))):
        return bad
    if r['lastAttemptFailed']:
        if end is not None:
            return bad
    elif type(end) is not int or not tick+1000<=end<2**64:
        return bad
    return dict(state='awaiting-success' if end is None else 'subsequent-success',
                reported=value,saturatedFields=[k for k in ('failedAttempts','sharingFailures') if value[k]==limit],
                lastFailureToSuccessStartMs=None if end is None else end-tick,
                scope='Latest failed rotation sequence. Time to next successful attempt start, not lock duration, '
                      'handle ownership or proof of same file.')


def capture_rotation_summary(view):
    # The error identifies the last failed attempt, never the owner of
    # another open handle or the outcome of all earlier attempts.
    if view['state']=='unqualified':
        return dict(state='unqualified')
    r=view['reported']
    result=dict(state=view['state'],saturatedFields=view['saturatedFields'],
                **{k:r[k] for k in ('replaced','closeFailures','replaceFailures','lastAttemptFailed')})
    if r['lastFailure'] is not None:
        code=r['lastFailure']['win32Error']
        result['lastFailure']=dict(r['lastFailure'],sharingViolation=None if code is None else code==32,
                                   handleOwnerProven=False)
    return result


def capture_io_identity(io,operation):
    # v1 never supplied a trusted lifetime, even if an extra key resembles
    # a creation time. Do not backfill an absent birth from another carrier.
    if io.get('schema')=='ymcc.input-capture-log-failures/1':
        return {} if io.get('writerLifetimeKnown') is False else None
    if io.get('schema')!='ymcc.input-capture-log-failures/2':
        return None
    birth=io.get('writerProcessCreation100ns')
    tick=io.get('snapshotTickMs')
    if ('writerProcessCreation100ns' not in io or io.get('writerLifetimeKnown') is not (birth is not None)
            or type(tick) is not int or not 0<=tick<2**64):
        return None
    pid=io.get('writerPid')
    if type(pid) is not int or not 0<pid<2**32:
        return None
    if birth is not None and _reported_writer_bucket(pid,birth,None)!='export-writer-unresolved':
        return None
    if operation is not None:
        start=operation.get('startedTickMs') if isinstance(operation,dict) else None
        if (not isinstance(start,str) or not re.fullmatch(r'0|[1-9][0-9]{0,19}',start)
                or type(operation.get('writerPid')) is not int or pid!=operation.get('writerPid')
                or (birth is not None and birth!=operation.get('writerProcessCreation100ns'))
                or tick<int(start)):
            return None
    # No observation copied under this lock can be newer than the tick
    # taken before releasing it. Never compare to a later file copy.
    for group,keys in ((io,('first','last')),(io.get('rotationV1'),('lastFailure',)),
                       (io.get('maintenanceV1'),('lastReset','lastResetFailure','lastClear'))):
        if isinstance(group,dict):
            for key in keys:
                witness=group.get(key)
                if isinstance(witness,dict) and type(witness.get('tickMs')) is int and witness['tickMs']>tick:
                    return None
    retry=io.get('rotationRetryV1')
    if isinstance(retry,dict) and any(type(retry.get(k)) is int and retry[k]>tick
                                     for k in ('firstFailureTickMs','successStartTickMs')):
        return None
    return dict(writerLifetimeKnown=birth is not None,writerProcessCreation100ns=birth,snapshotTickMs=tick)


def project_rotation_starts(result,io,operation):
    _project_rotation_starts(result,io,operation)
    field='detailUnrotatedV1'
    if field not in io:
        return
    view=result[field]=dict(state='unverified')
    if (export_operation_record({'exportOperation':operation})['state']!='reported-process-operation'
            or result.get('binding',result.get('status'))!='writer-bound'
            or result.get('writerProcessCreation100ns')!=operation.get('writerProcessCreation100ns')
            or type(result.get('snapshotTickMs')) is not int
            or type(result.get('rotation',{}).get('replaced')) is not int):
        return
    starts=result.get('rotationStartsV1',{})
    order=starts.get('detailRotationOrderV1',{})
    if ('rotationStartsV1' in io and starts.get('state')!='reported' or
            'detailRotationOrderV1' in io and order.get('state')!='reported'):
        return
    keys=io[field]
    if (not isinstance(keys,list) or not 1<=len(keys)<=32 or
            not all(type(n) is int and 0<n<(1<<53)-1 for n in keys)):
        view['state']='invalid'
        return
    rotated=order.get('entries',())
    # Both subsets are partitioned from one ring while the writer lock is held.
    if len(keys)+len(rotated)>32 or set(keys).intersection(n for n,_ in rotated):
        view['state']='inconsistent'
        starts['detailRotationOrderV1']=dict(state='inconsistent')
        return
    view.update(state='reported',ordinals=keys,snapshotTickMs=result['snapshotTickMs'],
                scope='No later successful replacement at writer snapshot. Not file membership or durability.')


def _project_rotation_starts(result,io,operation):
    field='rotationStartsV1'
    if field not in io:
        return
    rotation=result.get('rotation',{})
    result[field]=dict(state='unverified')
    if (export_operation_record({'exportOperation':operation})['state']!='reported-process-operation'
            or result.get('binding',result.get('status'))!='writer-bound'
            or type(rotation.get('replaced')) is not int or rotation.get('state')=='failure-witness-unreported'
            or result.get('writerProcessCreation100ns')!=operation.get('writerProcessCreation100ns')):
        return
    starts=io[field]
    result[field]=dict(state='invalid')
    if (not isinstance(starts,list) or len(starts) not in (1,2) or
            not all(type(t) is int and 0<=t<=result['snapshotTickMs'] for t in starts)):
        return
    result[field]=dict(state='inconsistent')
    if starts[0]>starts[-1] or rotation['replaced']<len(starts):
        return
    failure=rotation.get('lastFailure')
    if failure and (starts[-1]>failure['tickMs'] if rotation['lastAttemptFailed'] else
                    starts[-1]<failure['tickMs']):
        return
    maintenance=io.get('maintenanceV1')
    if isinstance(maintenance,dict):
        for key in ('lastReset','lastClear'):
            edge=maintenance.get(key)
            if isinstance(edge,dict) and (key=='lastReset' or edge.get('queueBoundaryApplied') is True):
                tick=edge.get('tickMs')
                if type(tick) is int and starts[0]<tick:
                    return
    # Both records come from the same writer lock. The latest failure
    # series has no intervening success. A successful retry may predate
    # the entire retained suffix, but cannot be skipped inside it.
    retry=result.get('rotationRetryV1',{})
    if retry.get('state') in ('awaiting-success','subsequent-success'):
        first=retry['reported']['firstFailureTickMs']
        end=retry['reported']['successStartTickMs']
        if end is None:
            conflict=starts[-1]>first
        else:
            conflict=(starts[-1]<end or any(first<t<end for t in starts)
                      or starts[0]<end<starts[-1]
                      or (end<starts[0] and rotation['replaced']<=len(starts)))
        if conflict:
            # Neither supplied time series can resolve the discrepancy.
            # Leave the independent last failure and counters available.
            result['rotationRetryV1']=dict(state='inconsistent')
            return
    start=int(operation['startedTickMs'])
    result[field]=dict(state='reported',ticks=list(starts),
        writerPid=operation['writerPid'],exportStartTickMs=start,
        vsExportStart=['before' if t<start else 'after' if t>start else 'tied' for t in starts],
        scope='Successful replacement attempt starts in writer order since reset attempt or committed clear. '
              'Not completion, file contents, retention duration or loss.')
    if 'detailRotationOrderV1' in io:
        order=io['detailRotationOrderV1']
        view=result[field]['detailRotationOrderV1']=dict(state='invalid')
        if not isinstance(order,list) or not 1<=len(order)<=32:
            return
        previous=len(starts)
        for entry in order:
            if (not isinstance(entry,list) or len(entry)!=2 or
                    type(entry[0]) is not int or not 0<entry[0]<(1<<53)-1 or
                    type(entry[1]) is not int or not 1<=entry[1]<=previous):
                return
            previous=entry[1]
        view.update(state='reported',entries=order,
            scope='Writer acceptance order, not ordinal order. Later successful rotations capped at two. '
                  'Rotated subset of last 32 marked acceptances only. Not file membership or durability.')


def project_deck_append_failure(result,io,operation):
    field='lastDeckAppendFailureV1'
    if field not in io:
        return
    # Caller has already validated the IO receipt and its operation. A PID
    # alone cannot associate a sample key with this export writer.
    if (result.get('writerLifetimeKnown') is not True or not isinstance(operation,dict)
            or operation.get('writerProcessCreation100ns')!=result.get('writerProcessCreation100ns')):
        result[field]=dict(state='unverified')
        return
    row=io[field]
    result[field]=dict(state='invalid')
    if (not isinstance(row,dict) or set(row)!={'stage','tickMs','sampleTick','busTick'} or
            row['stage'] not in ('stream-open-or-tail','stream-not-ready','stream-write','stream-flush') or
            any(type(row[k]) is not int or not 0<=row[k]<2**64 for k in ('tickMs','sampleTick','busTick'))):
        return
    ends=result['failureWitnessesV1']
    stage,tick=row['stage'],row['tickMs']
    if (ends['state']!='reported' or not result['countsByStage'][stage] or
            not row['sampleTick']<=tick<=result['snapshotTickMs'] or
            not ends['first']['tickMs']<=tick<=ends['last']['tickMs']):
        return
    # If both endpoint slots exhaust this stage, the sample observation
    # must be one of those endpoints. Equal ticks alone cannot order rows.
    ticks=[ends[k]['tickMs'] for k in ('first','last') if ends[k]['stage']==stage]
    if result['countsByStage'][stage]<=len(ticks) and tick not in ticks:
        return
    start=int(operation['startedTickMs'])
    def period(t):
        return 'before' if t<start else 'tied' if t==start else 'after'
    result[field]=dict(state='reported',**row,sampleVsStart=period(row['sampleTick']),
                       failureVsStart=period(tick),
                       scope='Latest recorded Deck sample IO failure in this process. Flush may cover other rows. '
                             'Not a loss, rotation, durable delivery or hardware verdict.')


    if 'deckAppendObservationV1' in io:
        n=io['deckAppendObservationV1']
        total=result['failureObservations']
        endpoint=dict(stage=stage,tickMs=tick)
        if (type(n) is not int or not 0<n<=total or
                (n==1 and endpoint!=ends['first']) or
                (n==total and not result['counterSaturated'] and endpoint!=ends['last']) or
                (1<n<total and result['countsByStage'][stage]<=len(ticks))):
            result[field]['ordinalState']='invalid'
        elif result['counterSaturated']:
            result[field]['ordinalState']='saturated'
        else:
            result[field].update(ordinalState='reported',observationOrdinal=n)


def project_deck_rotation_sample(result,io,operation):
    field='lastRotationDeckSampleV1'
    if field not in io:
        return
    if (result.get('writerLifetimeKnown') is not True or not isinstance(operation,dict)
            or operation.get('writerProcessCreation100ns')!=result.get('writerProcessCreation100ns')):
        result[field]=dict(state='unverified')
        return
    row=io[field]
    last=result.get('rotation',{}).get('lastFailure')
    result[field]=dict(state='invalid')
    if (not last or not isinstance(row,dict) or set(row)!={'sampleTick','busTick','failureTickMs'}
            or any(type(v) is not int or not 0<=v<2**64 for v in row.values())
            or row['failureTickMs']!=last['tickMs'] or row['sampleTick']>row['failureTickMs']):
        return
    start=int(operation['startedTickMs'])
    def period(t):
        return 'before' if t<start else 'tied' if t==start else 'after'
    result[field]=dict(state='reported',**row,stage=last['stage'],
        sampleVsStart=period(row['sampleTick']),failureVsStart=period(row['failureTickMs']),
        scope='Sample triggering the last failed rotation. Not an append failure or evidence of row loss.')


def project_deck_clear_boundary(result,io):
    # The writer serializes failures and committed clears under the same lock.
    # The most recent clear attempt may itself have failed after an earlier commit.
    field='deckClearBoundaryV1'
    maintenance=io.get('maintenanceV1')
    clear=maintenance.get('lastClear') if isinstance(maintenance,dict) else None
    explicit=field in io
    has_cut='deckClearObservationV1' in io
    if not explicit and not has_cut and not (isinstance(clear,dict) and clear.get('queueBoundaryApplied') is True):
        return
    marker=io.get(field)
    state='invalid'
    before=None
    start=None
    last=result.get('rotation',{}).get('lastFailure')
    if result.get('writerLifetimeKnown') is not True:
        state='unverified'
    elif (isinstance(clear,dict) and type(clear.get('tickMs')) is int
            and 0<=clear['tickMs']<=result['snapshotTickMs']
            and type(clear.get('queueBoundaryApplied')) is bool):
        applied=clear['queueBoundaryApplied']
        complete=(clear.get('closeFailed') is False and
                  all(clear.get(k) in ('deleted','missing') for k in ('active','previous')))
        if not explicit and complete:
            start=clear['tickMs']
            state='legacy-clock-only'
            before=bool(last and last['tickMs']<=start)
        elif (isinstance(marker,dict) and set(marker)=={'startTickMs','rotationFailureBeforeClear'}
              and type(marker['startTickMs']) is int and 0<=marker['startTickMs']<=clear['tickMs']
              and type(marker['rotationFailureBeforeClear']) is bool
              and (not applied or (complete and marker['startTickMs']==clear['tickMs']))):
            start=marker['startTickMs']
            before=marker['rotationFailureBeforeClear']
            if ((before and last and last['tickMs']<=start) or
                    (not before and (not last or last['tickMs']>=start))):
                state='reported'
    view=result[field]=dict(state=state)
    if state in ('reported','legacy-clock-only'):
        view.update(startTickMs=start,rotationBoundaryWithheld=before)
    cut=None
    if has_cut:
        value=io['deckClearObservationV1']
        total=result.get('failureObservations')
        ends=result.get('failureWitnessesV1',{})
        if (state!='reported' or type(value) is not int or type(total) is not int or
                not 0<=value<=total<2**53 or
                (total and (ends.get('state')!='reported' or
                 (value and ends['first']['tickMs']>start) or
                 (value<total and ends['last']['tickMs']<start) or
                 (value==total<2**53-1 and ends['last']['tickMs']>start)))):
            view['observationState']='invalid'
        elif value==2**53-1:
            view['observationState']='saturated'
        else:
            cut=value
            view.update(observationState='reported',failureObservationsAtClear=cut)
    for key,clock in (('lastDeckAppendFailureV1','tickMs'),('lastRotationDeckSampleV1','failureTickMs')):
        witness=result.get(key)
        if not witness or witness.get('state')!='reported':
            continue
        if state not in ('reported','legacy-clock-only'):
            result[key]=dict(state='unverified-clear')
        elif witness[clock]<start or (key=='lastRotationDeckSampleV1' and before and explicit):
            result[key]=dict(state='before-clear')
        elif witness[clock]==start and not explicit:
            result[key]=dict(state='clear-order-unknown')
        elif key=='lastDeckAppendFailureV1' and has_cut:
            n=witness.get('observationOrdinal')
            if cut is None or witness.get('ordinalState') in ('invalid','saturated'):
                result[key]=dict(state='unverified-clear')
            elif n is not None and n<=cut:
                result[key]=dict(state='before-clear' if witness[clock]==start else 'clear-order-conflict')
            elif n is None and (witness[clock]==start or cut==total):
                result[key]=dict(state='clear-order-unknown')


def project_deck_reset_order(result,io):
    field='deckResetOrderV1'
    maintenance=io.get('maintenanceV1')
    reset=maintenance.get('lastReset') if isinstance(maintenance,dict) else None
    append=result.get('lastDeckAppendFailureV1',{})
    rotation=result.get('rotation',{}).get('lastFailure')
    explicit=field in io
    if not explicit and (not reset or not (rotation or append)):
        return
    view=result[field]=dict(state='unverified',rotationBoundaryWithheld=True)
    if result.get('writerLifetimeKnown') is not True:
        return
    view['state']='invalid'
    if (not isinstance(reset,dict) or type(reset.get('ok')) is not bool
            or type(reset.get('tickMs')) is not int or not 0<=reset['tickMs']<=result['snapshotTickMs']
            or type(maintenance.get('resets')) is not int or not 0<maintenance['resets']<2**53
            or type(maintenance.get('resetFailures')) is not int
            or not 0<=maintenance['resetFailures']<=maintenance['resets']
            or (not reset['ok'] and not maintenance['resetFailures'])):
        return
    tick=reset['tickMs']
    marker=io.get(field)
    if explicit and (not isinstance(marker,dict) or
            set(marker)!={'resetTickMs','appendBeforeReset','rotationBeforeReset'} or
            type(marker['resetTickMs']) is not int or marker['resetTickMs']!=tick or
            any(type(marker[k]) is not bool for k in ('appendBeforeReset','rotationBeforeReset'))):
        return
    orders={}
    for kind,observed in (('append',append.get('tickMs') if append.get('state')=='reported' else None),
                          ('rotation',rotation['tickMs'] if rotation else None)):
        before=marker[kind+'BeforeReset'] if explicit else None
        if observed is None:
            if before:
                return
            continue
        if explicit and ((before and observed>tick) or (not before and observed<tick)):
            return
        orders[kind]=('unknown-tie' if not explicit and observed==tick else
                      'before-reset' if before or observed<tick else 'after-reset')
    view.update(state='reported' if explicit else 'legacy-clock-only',resetTickMs=tick,
                resetOk=reset['ok'],byFailure=orders,
                rotationBoundaryWithheld=orders.get('rotation')=='before-reset' or
                                         orders.get('rotation')=='unknown-tie',
                scope='Writer failure versus latest startup reset attempt, not sample time, file movement or loss.')
    for key,kind in (('lastDeckAppendFailureV1','append'),('lastRotationDeckSampleV1','rotation')):
        if result.get(key,{}).get('state')=='reported':
            result[key]['resetOrder']=orders[kind]


def project_deck_failure_batches(result,io,queue):
    # The IO snapshot precedes the queue snapshot. Only use this after the
    # caller has verified both writer tuples against the same export.
    limit=2**53-1
    for field,witness in (('deckAppendBatchV1','lastDeckAppendFailureV1'),
                          ('deckRotationBatchV1','lastRotationDeckSampleV1')):
        if field not in io:
            continue
        result[field]=dict(state='unverified')
        row=result.get(witness,{})
        if (row.get('state')!='reported' or not queue or not result.get('writerLifetimeKnown')
                or queue.get('writerPid')!=io.get('writerPid')
                or queue.get('writerProcessCreation100ns')!=result.get('writerProcessCreation100ns')
                or queue['snapshotTickMs']<result['snapshotTickMs']):
            continue
        values=io[field]
        if (not isinstance(values,list) or len(values)!=3 or
                not all(type(v) is int and 0<=v<=limit for v in values) or not values[0]):
            result[field]=dict(state='invalid')
            continue
        batch,detach,file_reset=values
        pair=queue_file_reset(queue,io,dict(state='same-tick' if
            queue['snapshotTickMs']==result['snapshotTickMs'] else 'later-queue-tick'))
        if pair['state']=='saturated' or limit in values or queue['drainBatchesStarted']==limit:
            result[field]=dict(state='saturated')
            continue
        if pair['state'] not in ('same-reset','later-queue-reset','queue-only','no-resets'):
            continue
        total=pair['queueResets']
        linked=pair.get('fileQueueOrdinal',0)
        order=row.get('resetOrder')
        if linked and order not in ('before-reset','after-reset'):
            continue
        if (batch>queue['drainBatchesStarted'] or detach>total or file_reset>linked or
                (order=='before-reset' and file_reset>=linked) or
                (order=='after-reset' and file_reset!=linked)):
            result[field]=dict(state='counter-conflict')
            continue
        at=queue.get('resetDrainV1')
        if at and total:
            before=batch<=at['lastResetStarted']
            if (before!=(detach<total) or
                    (detach<total==file_reset and not at['lastResetActive'])):
                result[field]=dict(state='detach-conflict')
                continue
        relation=('detached-before-file-reset' if detach<file_reset else
                  'queue-ahead-at-failure' if detach>file_reset else
                  'same-reset' if detach else 'no-reset')
        result[field]=dict(state='reported',batchOrdinal=batch,queueResetAtDetach=detach,
            fileQueueOrdinalAtFailure=file_reset,relation=relation,
            scope='Detached batch versus file reset attempt at failure, not sample generation, loss or delivery.')


    if 'deckFaultRowsV1' in io or ('deckAppendBatchV1' in io and 'deckRotationBatchV1' in io):
        result['deckFaultPairV1']=_deck_fault_pair(result,io,queue)


def _deck_fault_pair(result,io,queue):
    # Same BUS keys can be enqueued twice. A batch ordinal alone cannot
    # distinguish those rows, even if both failures share a clock tick.
    rot=result.get('deckRotationBatchV1',{})
    app=result.get('deckAppendBatchV1',{})
    if not queue or any(v.get('state')!='reported' for v in (rot,app)):
        return dict(state='unverified')
    if rot['batchOrdinal']!=app['batchOrdinal']:
        return dict(state='conflict' if 'deckFaultRowsV1' in io else 'different-batches')
    if rot['queueResetAtDetach']!=app['queueResetAtDetach']:
        return dict(state='conflict')
    if 'deckFaultRowsV1' not in io:
        return dict(state='same-batch-rows-unreported')
    slots=io['deckFaultRowsV1']
    if (not isinstance(slots,list) or len(slots)!=3 or
            not all(type(n) is int and 0<n<=min(queue['capacityRows'],queue['rowsTakenByDrains']) for n in slots)):
        return dict(state='invalid')
    total,left,right=slots
    if max(left,right)>total:
        return dict(state='invalid')
    r=result['lastRotationDeckSampleV1']
    a=result['lastDeckAppendFailureV1']
    same_key=(r['sampleTick'],r['busTick'])==(a['sampleTick'],a['busTick'])
    if ((left<=right and r['failureTickMs']>a['tickMs']) or
            (left>right and r['failureTickMs']<a['tickMs']) or
            (left==right and (not same_key or rot['fileQueueOrdinalAtFailure']!=app['fileQueueOrdinalAtFailure']
                              or r.get('resetOrder')!=a.get('resetOrder')))):
        return dict(state='conflict')
    return dict(state='same-append-attempt' if left==right else 'different-batch-rows',
                batchOrdinal=rot['batchOrdinal'],batchRows=total,rotationRow=left,appendRow=right,
                sameSampleKey=same_key,
                scope='Latest two stage witnesses only. One-based detached row positions, excluding the '
                      'notice. A shared attempt is not two lost rows or proof of a common cause.')


def capture_rotation_timing(io_view,started):
    # Legacy receipts are PID-only. Compare reported boot ticks with the
    # operation start, not ownership of a file handle or an export failure.
    last=io_view.get('rotation',{}).get('lastFailure')
    if not last or type(started) is not int or not 0<=started<2**64:
        return
    tick=last['tickMs']
    timing=dict(lastFailureFromStartMs=tick-started,
                scope='Reported boot ticks relative to export start. No file ownership or causal link.')
    retry=io_view.get('rotationRetryV1',{})
    if retry.get('state') in ('awaiting-success','subsequent-success'):
        fields=retry['reported']
        timing['firstFailureFromStartMs']=fields['firstFailureTickMs']-started
        end=fields['successStartTickMs']
        timing['successStartFromStartMs']=None if end is None else end-started
    io_view['rotationTimingV1']=timing


def capture_rotation_boundary(io_view,left,right):
    # Row timestamps need not be write timestamps. Even a pair spanning
    # the successful retry cannot identify which replacement moved a file.
    for field in ('deckClearBoundaryV1','deckResetOrderV1'):
        boundary=io_view.get(field)
        if boundary is not None and boundary.get('rotationBoundaryWithheld') is not False:
            return None
    failure=io_view.get('rotation',{}).get('lastFailure')
    if not failure or failure['stage']!='replace' or not left or not right:
        return None
    before,previous=left
    after,active=right
    if before is None or after is None or before>after:
        return None
    at=failure['tickMs']
    result=dict(previousLastMsFromFailure=before-at,activeFirstMsFromFailure=after-at,
                referenceRetryMs=1000,spansRetryThreshold=before<at+1000<=after,
                sameRotationProven=False,previousLastRef=previous,activeFirstRef=active)
    retry=io_view.get('rotationRetryV1',{})
    if retry.get('state')=='subsequent-success':
        success=retry['reported']['successStartTickMs']
        result.update(previousLastMsFromSuccessStart=before-success,
                      activeFirstMsFromSuccessStart=after-success,spansSuccessStart=before<success<=after)
    return result


def gyro_cross_queue_conflict(snapshot,status_sha,index):
    # Caller supplies a qualified same-writer index and bound queue cut.
    # Higher ordinals may have been stamped before the counter was read.
    sha,tick,due=snapshot
    if (sha==status_sha or type(tick) is not int or not 0<=tick<1<<64 or
            type(due) is not int or not 0<due<(1<<53)-1):
        return None
    n=min((n for n,ref in index.items() if n<=due and ref[1]>tick),default=None)
    if n is None:
        return None
    return dict(snapshot=dict(archiveSha256=sha,member='log-export-availability.json',
                              gyroStatusDueV1=due,snapshotTickMs=tick),
                status=dict(GyroAdmissionWindow._locator(n,index[n]),archiveSha256=status_sha))


def gyro_queue_regression(left,right):
    # Callers bind both availability objects to the same writer first.
    # Native reads the lifetime counter and stamps each snapshot under
    # the queue mutex. Only strictly different ticks order the two reads.
    if left[0]==right[0]:
        return None
    cuts=[]
    for sha,tick,due in (left,right):
        if (type(tick) is not int or not 0<=tick<1<<64 or
                type(due) is not int or not 0<=due<(1<<53)-1):
            return None
        cuts.append(dict(archiveSha256=sha,member='log-export-availability.json',
                         snapshotTickMs=tick,gyroStatusDueV1=due))
    cuts.sort(key=lambda r:r['snapshotTickMs'])
    early,late=cuts
    if (early['snapshotTickMs']<late['snapshotTickMs'] and
            early['gyroStatusDueV1']>late['gyroStatusDueV1']):
        return dict(state='queue-counter-regression',queueSnapshotsV1=cuts)
    return None


def _gyro_bus_power(row):
    if 'gyroBusPowerV1' in row:
        if ('neptuneBusPowerV1' in row or 'neptuneMissingBusV1' in row or
                row.get('neptunePairGateV1')=='no-snapshot' or gyro_route_conflict(row) or
                (row.get('sourceFamily')=='neptune-hid' and
                 (row.get('neptuneSampleCurrent') is False or row.get('neptunePairGateV1')=='other-route'))):
            return 'conflict'
        value=row['gyroBusPowerV1']
        if type(value) is not int or not 0<=value<1<<64:
            return 'invalid'
    elif 'neptuneBusPowerV1' in row:
        state=neptune_periodic_power(row,neptune_pair_gate(row),neptune_processor_path(row))
        if state in ('invalid','conflict'):
            return state
        value=row['neptuneBusPowerV1']
    else:
        return 'unreported'
    return value if value else 'unknown'


class GyroAdmissionWindow:
    """Only status admissions of this writer, not sensor or drain sequence numbers."""
    limit = 65536

    def __init__(self):
        self.counts = collections.Counter()
        self.index = {}
        self.copy_conflict = None
        self.clock_conflict = None
        # One digest is already stored in index. Only allocate extra entries
        # for conflicting content, never for ordinary repeated copies.
        self.extra_digests=set()

    @staticmethod
    def _locator(n,entry):
        digest,tick,name,line,offset,size=entry[:6]
        return dict(ordinal=n,sampleTickMs=tick,member=name,line=line,byteOffset=offset,
                    byteLength=size,rawLineSha256=digest.hex())

    @staticmethod
    def note_alias(row, gaps):
        # Same precedence as event_name. Only canonical Native events may
        # enter the ordinal index, but aliases can hide an interior row.
        if isinstance(row.get('event'),str):
            return
        label=next((row[k] for k in ('eventName','kind','type') if isinstance(row.get(k),str)),None)
        if label=='gyro-status-second':
            gaps['aliasStatusRows']+=1
            if 'gyroStatusAdmissionV1' in row:
                gaps['markedAliasRows']+=1

    def has_marker(self,gaps):
        return bool(self.counts['marked'] or gaps['markedAliasRows'])

    def retained_intervals(self,summary,end):
        """Only adjacent ordinals of a validated writer, not physical line neighbors."""
        if (summary.get('state')!='observed' or self.counts['saturated']
                or summary['uniqueThroughStart']<2):
            return None
        counts=collections.Counter()
        power_counts={}
        first={}
        marked=False
        longest=None
        previous=None
        for n in sorted(self.index):
            tick=self.index[n][1]
            if tick>end:
                break
            if previous is not None:
                if n!=previous+1:
                    counts['ordinalGap']+=1
                else:
                    delta=tick-self.index[previous][1]
                    cadence='under1s' if delta<1000 else '1toUnder2s' if delta<2000 else 'atLeast2s'
                    counts[cadence]+=1
                    left,right=self.index[previous],self.index[n]
                    explicit=len(left)>6 or len(right)>6
                    marked |= explicit
                    a=left[6] if len(left)>6 else 'unreported'
                    b=right[6] if len(right)>6 else 'unreported'
                    if type(a) is int and type(b) is int:
                        state='same' if a==b else 'different'
                    elif not explicit:
                        state='unreported'
                    else:
                        state=next(s for s in ('conflict','invalid','unknown','unreported') if s in (a,b))
                    if cadence not in power_counts:
                        power_counts[cadence]=collections.Counter()
                    power_counts[cadence][state]+=1
                    replace=longest is None or delta>longest['deltaMs']
                    if replace or state not in first:
                        pair=dict(deltaMs=delta,before=self._locator(previous,left),after=self._locator(n,right))
                        if explicit:
                            pair['busPowerV1']=dict(before=str(a),after=str(b),state=state)
                        first.setdefault(state,pair)
                        if replace:
                            longest=pair
            previous=n
        result=dict(counts=dict(counts),scope='Distinct retained writer ordinals through export start. '
                    'Gap brackets are not measured as consecutive intervals. Not IMU rate or delivery.')
        if longest is not None:
            result['longestConsecutive']=longest
        if marked:
            result['busPowerIntervalsV1']=dict(byCadence=power_counts,first=first,
                scope='Consecutive retained ordinals through export start, first pair per state in ordinal order. '
                      'Each pair compares BUS generation endpoints only. Adjacent pairs share rows. '
                      'No sleep duration, reset count, source identity, or unobserved transitions inferred.')
        return result

    def queue_boundary(self,summary,queue,end):
        # Native stamps each row BEFORE incrementing the admission counter;
        # export reads that counter BEFORE stamping the queue snapshot.
        # A higher ordinal may therefore carry an earlier tick, not vice versa.
        if (not queue or queue.get('status')!='writer-bound' or
                'gyroStatusDueV1' not in queue or not summary):
            return None
        due,tick=queue['gyroStatusDueV1'],queue.get('snapshotTickMs')
        if (type(due) is not int or not 0<=due<1<<53 or
                type(tick) is not int or not end<=tick<1<<64):
            return dict(state='unqualified-snapshot')
        if due==(1<<53)-1 or self.counts['saturated']:
            return dict(state='saturated')
        if (summary.get('state') not in ('observed','no-qualified-row-through-start') or
                self.counts['unqualified'] or self.counts['legacy'] or not self.index):
            return dict(state='unqualified-admissions')
        groups={}
        ordered=sorted(self.index)
        for n in ordered:
            entry=self.index[n]
            stamp=entry[1]
            observed=n<=due
            label=('counted-after-tick-conflict' if stamp>tick else
                   'counted-tied' if stamp==tick else 'counted-before') if observed else (
                   'higher-before' if stamp<tick else 'higher-tied' if stamp==tick else 'higher-after')
            if label not in groups:
                groups[label]=dict(ordinals=0,first=self._locator(n,entry))
            groups[label]['ordinals']+=1
        conflict='counted-after-tick-conflict' in groups
        extra={}
        if not conflict and 'gyroDetailDecisionV1' in queue:
            decision=queue['gyroDetailDecisionV1']
            if not valid_gyro_detail_decision(decision,due):
                return dict(state='unqualified-snapshot')
            ordinal,label=decision
            view=extra['detailDecisionV1']=dict(ordinal=ordinal,decision=label,state='not-retained',
                scope='Last published periodic virtual detail decision at queue observation. '
                      'Build precedes construction. Not a setting, queue admission or delivery receipt.')
            if ordinal in self.index:
                view.update(state='retained',row=self._locator(ordinal,self.index[ordinal]))
        if not conflict and 'gyroLastDetailQueuedV1' in queue:
            queued=queue['gyroLastDetailQueuedV1']
            decision=queue.get('gyroDetailDecisionV1')
            if not valid_gyro_detail_queued(queued,decision,due):
                return dict(state='unqualified-snapshot')
            view=extra['lastDetailQueuedV1']=dict(ordinal=queued,sameDecision=queued==decision[0],
                state='not-retained',scope='Periodic full-sample queue call returned. Row is the status '
                    'with this ordinal, not the detail sample. No pending, drain or file delivery claim.')
            if queued in self.index:
                view.update(state='retained',row=self._locator(queued,self.index[queued]))
        if not conflict and 'gyroDetailAppendV1' in queue:
            append=queue['gyroDetailAppendV1']
            if not valid_gyro_detail_append(append,queue.get('gyroDetailDecisionV1'),due):
                return dict(state='unqualified-snapshot')
            ordinal,stage=append
            view=extra['detailAppendV1']=dict(ordinal=ordinal,result=stage,state='not-retained',
                scope='Highest observed periodic detail append outcome. Row is the periodic status. '
                      'Stream acceptance is not a flush or durability receipt.')
            if ordinal in self.index:
                view.update(state='retained',row=self._locator(ordinal,self.index[ordinal]))
        if not conflict and 'gyroLastGateOffOrdinalV1' in queue:
            off=queue['gyroLastGateOffOrdinalV1']
            if type(off) is not int or not 0<=off<=due:
                return dict(state='unqualified-snapshot')
            view=extra['lastGateOffV1']=dict(ordinal=off,
                scope='Last reported off-gate observation before admission. Not an append decision or cause of a gap.')
            if not off:
                view['state']='not-observed'
            elif off in self.index:
                view.update(state='retained',row=self._locator(off,self.index[off]))
            elif ordered[0]<off<ordered[-1]:
                from bisect import bisect_left
                pos=bisect_left(ordered,off)
                left,right=ordered[pos-1],ordered[pos]
                view.update(state='interior-through-start' if self.index[right][1]<=end else
                            'bracket-after-start' if self.index[left][1]>end else 'bracket-crosses-start',
                            before=self._locator(left,self.index[left]),after=self._locator(right,self.index[right]))
            else:
                view['state']='outside-retained-range'
        return dict(state='clock-conflict' if conflict else 'compared',**extra,
                    snapshotTickMs=tick,gyroStatusDueV1=due,byRelation=groups,
                    scope='Distinct retained writer ordinals including after export start. Row tick precedes '
                          'increment; queue tick follows counter observation. Higher ordinals with earlier '
                          'ticks may overlap. Not a write cutoff, device loss, or delivery proof.')

    def conflict_evidence(self,state):
        # Auxiliary replay only. Do not change the persisted summary schema.
        if state=='conflicting-copies' and self.copy_conflict:
            n,entries=self.copy_conflict
            refs=[self._locator(n,entries[d]) for d in sorted(entries)]
        elif state in ('tick-order-conflict','cadence-conflict') and self.clock_conflict:
            refs=[self._locator(n,self.index[n]) for n in self.clock_conflict]
        else:
            return None
        return dict(state=state,rows=refs,scope='Two retained admission observations, not device loss. '
                    'Ordinal order or digest order, not write order.')

    def observe(self, row, raw, name, line, offset):
        if 'gyroStatusAdmissionV1' not in row:
            self.counts['legacy'] += 1
            return
        self.counts['marked'] += 1
        ordinal, tick = row['gyroStatusAdmissionV1'], row.get('sampleTickMs')
        if (not raw.endswith(b'\n') or type(row.get('writerEnvelopeSchema')) is not int or
                row['writerEnvelopeSchema'] != 1 or type(ordinal) is not int or not 1 <= ordinal < 2**53
                or type(tick) is not int or not 0 <= tick < 2**64):
            self.counts['unqualified'] += 1
            return
        if ordinal == 2**53-1:
            self.counts['saturated'] += 1
            return
        if self.counts['overBudget']:
            self.counts['overBudget']+=1
            return
        digest = hashlib.sha256(raw).digest()
        entry=(digest,tick,name,line,offset,len(raw))
        if 'gyroBusPowerV1' in row or 'neptuneBusPowerV1' in row:
            entry+=(_gyro_bus_power(row),)
        previous = self.index.get(ordinal)
        extra=previous is not None and previous[0]!=digest
        new_variant=extra and (ordinal,digest) not in self.extra_digests
        if (previous is None or new_variant) and len(self.index)+len(self.extra_digests)>=self.limit:
            # Once uniqueness is unknown, no order-dependent partial totals.
            # Account for all qualified rows beyond the digest budget,
            # including previously counted repeats, not distinct ordinals.
            self.counts['overBudget']=1+self.counts.pop('identicalCopies',0)
            self.counts.pop('conflictingCopies',None)
            self.copy_conflict=None
            return
        if previous:
            # Retain at most two distinct digests for the lowest conflicting
            # ordinal. Canonical member/line wins even in reverse ZIP order.
            if previous[0]!=digest and (self.copy_conflict is None or ordinal<self.copy_conflict[0]):
                self.copy_conflict=ordinal,{previous[0]:previous}
            if self.copy_conflict and ordinal==self.copy_conflict[0]:
                entries=self.copy_conflict[1]
                entries[digest]=min(entry,entries.get(digest,entry))
                if len(entries)>2:
                    del entries[max(entries)]
            if new_variant:
                self.extra_digests.add((ordinal,digest))
                self.counts['conflictingCopies'] += 1
                return
            self.counts['identicalCopies'] += 1
            if extra:
                return
            # ZIP order and SD rotation traversal can differ. Use a stable
            # byte locator for an identical record, not whichever was read first.
            if (name,line) >= (previous[2],previous[3]):
                return
        self.index[ordinal] = entry

    def summary(self, end):
        if not self.counts['marked']:
            return {}
        result = dict(rows=dict(self.counts), ordinalLimit=self.limit,
                      scope='Retained same-writer gyro status admissions through export start only. '
                            'Compare physical copies before counting. Missing ordinals do not prove '
                            'device sample loss or writing failure. No inferred leading or trailing gap.')
        if self.counts['overBudget'] or self.counts['conflictingCopies']:
            return dict(result,state='index-limit' if self.counts['overBudget'] else 'conflicting-copies')
        ordered = sorted(self.index)
        self.clock_conflict=next(((a,b) for a,b in zip(ordered,ordered[1:])
                                  if self.index[a][1]>=self.index[b][1]),None)
        if self.clock_conflict:
            return dict(result,state='tick-order-conflict')
        # The producer takes one admission per >=1000ms; tick zero is its
        # initialization sentinel, so the first interval can be shorter.
        self.clock_conflict=next(((a,b) for a,b in zip(ordered,ordered[1:])
            if self.index[a][1] and self.index[b][1]-self.index[a][1]<1000*(b-a)),None)
        if self.clock_conflict:
            return dict(result,state='cadence-conflict')
        retained = [n for n in ordered if self.index[n][1] <= end]
        result.update(uniqueThroughStart=len(retained), uniqueAfterStart=len(ordered)-len(retained))
        if not retained:
            return dict(result,state='no-qualified-row-through-start')
        def ref(n):
            return self._locator(n,self.index[n])
        result.update(first=ref(retained[0]),last=ref(retained[-1]))
        if self.counts['unqualified'] or self.counts['legacy'] or self.counts['unqualifiedWriterRows']:
            return dict(result,state='partial-markers')
        gaps = [(a,b) for a,b in zip(retained,retained[1:]) if b>a+1]
        return dict(result,state='observed',interiorMissing=retained[-1]-retained[0]+1-len(retained),
                    gapCount=len(gaps),examples=[dict(before=ref(a),after=ref(b)) for a,b in gaps[:3]])


def valid_capture_notice(row):
    tick,dropped=row.get('t'),row.get('dropped')
    return (type(tick) is int and 0<=tick<2**64 and type(dropped) is int
            and 0<dropped<2**64 and row.get('reason')=='diagnostic-writer-backlog')


class CaptureNoticeWindow:
    # Drain.start counts slots under the queue lock before the writer
    # timestamps the notice. A notice can be retained after the snapshot.
    def __init__(self,snapshot,end):
        self.snapshot=snapshot if snapshot and snapshot.get('status')=='writer-bound' else {}
        self.tick=self.snapshot.get('snapshotTickMs')
        self.end=end
        self.rows=collections.Counter()
        self.slots=collections.Counter()
        self.refs={}
        self.batches={}
        self.batch_rows=collections.Counter()
        self.batch_refs={}
        self.variants={}
        self.disputed=set()
        self.ordinal_refs={}
        self.subsets={}
        self.deck_drops={}
        self.paired_loss={}
        self.deck_drop_seen=False
        self._complete_only=None

    def _batch(self,row,period,name,number,offset,raw):
        ordinal=row.get('evictionBatchV1')
        self.deck_drop_seen |= 'firstDeckSampleDropV1' in row
        limit=2**53-1
        ceiling=self.snapshot.get('evictionBatchesV1',{}).get('affected')
        if 'evictionBatchV1' not in row:
            state='unreported'
        elif period=='invalid' or type(ordinal) is not int or not 0<ordinal<=limit:
            state='invalid'
        elif ordinal==limit:
            state='saturated'
        elif self.batch_rows['indexLimit']:
            state='indexLimit'
        else:
            # Compare notice content, not CRLF/BOM. Identical ticks and slot
            # counts alone cannot identify a detached batch.
            digest=hashlib.sha256(json.dumps(row,sort_keys=True,separators=(',',':')).encode()).digest()
            key=ordinal,digest
            existing=self.variants.get(key)
            if existing is None and len(self.variants)>=1024:
                state='indexLimit'
            elif existing is not None:
                state='repeated'
            elif ordinal in self.batches:
                state='conflict'
                self.disputed.add(ordinal)
                if 'firstDeckSampleDropV1' in row:
                    self.deck_drops[ordinal]=None
            else:
                if ceiling is None:
                    state='noSnapshotOrdinal'
                elif ordinal>ceiling:
                    state='clockConflict' if row['t']<self.tick else 'detachedAfterSnapshot'
                elif row['dropped']>self.snapshot['evictionBatchesV1']['peakSlots'] and self.snapshot['evictionBatchesV1']['peakSlots']<limit:
                    state='peakConflict'
                else:
                    state='noticeLater' if row['t']>self.tick else 'throughSnapshot'
                self.batches[ordinal]=(digest,state,row['dropped'])
                if 'firstDeckSampleDropV1' in row:
                    pair=row['firstDeckSampleDropV1']
                    slots=row.get('neptuneSlotsDroppedV1')
                    copies=row.get('neptuneExtraCopiesDroppedV1')
                    context=row.get('contextSlotsDroppedV1')
                    # The ordinary sample occupies a separate slot from packed IMU offers.
                    if (isinstance(pair,list) and len(pair)==2 and
                            all(type(v) is int and 0<=v<2**64 for v in pair) and pair[0]<=row['t'] and
                            type(slots) is int and 0<=slots<row['dropped'] and
                            type(copies) is int and 0<=copies<=15*slots and
                            type(context) is int and 0<=context<=row['dropped']-slots):
                        self.deck_drops[ordinal]=tuple(pair)
                    else:
                        self.deck_drops[ordinal]=None
                if state in ('throughSnapshot','noticeLater'):
                    if 'neptuneSlotsDroppedV1' in row and 'neptuneExtraCopiesDroppedV1' in row:
                        slots=row['neptuneSlotsDroppedV1']
                        extra=row['neptuneExtraCopiesDroppedV1']
                        context=row.get('contextSlotsDroppedV1',0)
                        if any(type(x) is not int or not 0<=x<=limit for x in (slots,extra,context)):
                            self.paired_loss[ordinal]='invalidNotice'
                        elif limit in (slots,extra,context):
                            self.paired_loss[ordinal]='saturated'
                        elif slots+context>row['dropped'] or extra>15*slots:
                            self.paired_loss[ordinal]='inconsistent'
                        else:
                            self.paired_loss[ordinal]=(slots,extra)
                    # Only a first, indexed drain contributes. Never count a
                    # repeated volume, pending slots or a later detach.
                    for field,factor in (('neptuneExtraCopiesDroppedV1',15),('contextSlotsDroppedV1',1),
                                         ('neptuneSlotsDroppedV1',1)):
                        if field not in row:
                            continue
                        counts=self.subsets.setdefault(field,collections.Counter())
                        n=row[field]
                        if type(n) is not int or not 0<=n<=min(limit,factor*row['dropped']):
                            counts['invalid']+=1
                        else:
                            counts['batches']+=1
                            counts['slots']+=row['dropped']
                            counts['value']+=n
                            if field=='neptuneSlotsDroppedV1':
                                extra=row.get('neptuneExtraCopiesDroppedV1')
                                if type(extra) is int and 0<=extra<=min(limit,15*row['dropped']):
                                    counts['pairedMinimum']+=(extra+14)//15
                                    if extra>15*n:
                                        counts['foldConflicts']+=1
                                elif 'neptuneExtraCopiesDroppedV1' not in row:
                                    counts['unpairedDeck']+=n
                                    counts['unpairedOther']+=row['dropped']-n
                            if field=='neptuneExtraCopiesDroppedV1':
                                counts['minimumSlots']+=(n+14)//15
                            if n==limit:
                                counts['saturated']+=1
            if state!='indexLimit' and (existing is None or (name,number,offset)<
                    (existing['member'],existing['line'],existing['byteOffset'])):
                self.variants[key]=dict(member=name,line=number,byteOffset=offset,byteLength=len(raw),
                    rawLineSha256=hashlib.sha256(raw).hexdigest(),dropped=row['dropped'],tick=row['t'])
        self.batch_rows[state]+=1
        if state not in self.batch_refs or (state in ('throughSnapshot','noticeLater') and ordinal not in self.ordinal_refs):
            ref=dict(member=name,line=number,byteOffset=offset,byteLength=len(raw),
                     rawLineSha256=hashlib.sha256(raw).hexdigest())
            if state in ('throughSnapshot','noticeLater'):
                self.ordinal_refs[ordinal]=ref
            self.batch_refs.setdefault(state,ref)

    def deck_drop_index(self):
        # Resolve only after reading every rotation. Never range-fill from one witness.
        if not self.deck_drop_seen or self.batch_rows['indexLimit']:
            return {},{}
        counts=collections.Counter()
        index={}
        for ordinal,pair in self.deck_drops.items():
            digest,state,_=self.batches[ordinal]
            ref=self.variants[ordinal,digest]
            if ordinal in self.disputed:
                counts['disputed']+=1
            elif pair is None:
                counts['invalid']+=1
            elif ref['tick']>self.end:
                counts['afterStart']+=1
            elif state not in ('throughSnapshot','noSnapshotOrdinal'):
                counts['unverified']+=1
            elif pair in index:
                index[pair]=None
            else:
                index[pair]=dict(ref,evictionBatchV1=ordinal)
        for ref in index.values():
            counts['multipleBatches' if ref is None else 'unique']+=1
        return index,dict(counts)

    def _ordinal_gaps(self,affected):
        # Never iterate the counter range: a single retained batch can be
        # billions of ordinals away from the lifetime origin.
        totals=collections.Counter()
        first={}
        ranges=0
        left=0
        for right in [*sorted(self.ordinal_refs),affected+1]:
            if right>left+1:
                kind=('noneObserved' if not left and right>affected else 'prefix' if not left
                      else 'suffix' if right>affected else 'interior')
                totals[kind]+=right-left-1
                ranges+=1
                if kind not in first:
                    gap=first[kind]=dict(firstOrdinal=left+1,lastOrdinal=right-1)
                    if left:
                        gap['left']=self.ordinal_refs[left]
                    if right<=affected:
                        gap['right']=self.ordinal_refs[right]
            left=right
        return dict(unobservedOrdinals=sum(totals.values()),byPosition=totals,ranges=ranges,
                    firstRangeByPosition=first,
                    scope='Positions among affected drains through the queue snapshot, not file order. '
                          'Unobserved may include rotation, queued writes or clears. Not proof of lost notices.')

    def _subset_check(self,field,group,key,factor):
        counts=self.subsets.get(field,collections.Counter())
        total=self.snapshot.get(group,{}).get(key)
        result=dict(reportedBatches=counts['batches'],invalidBatches=counts['invalid'],
                    coveredSlots=counts['slots'],reportedValue=counts['value'] if counts['batches'] else None,
                    drainedLifetimeValue=total)
        if counts['invalid']:
            return dict(result,state='invalidNotice')
        if total is None:
            return dict(result,state='unreportedSnapshot')
        if self.snapshot['drainCounterSaturated'] or counts['saturated'] or total==2**53-1:
            return dict(result,state='saturated')
        # Missing ordinals and missing optional fields both leave unknown
        # slots. Check feasibility but never assign a value to a missing row.
        unknown=self.snapshot['evictionsTakenByDrains']-counts['slots']
        if not 0<=total-counts['value']<=factor*unknown:
            return dict(result,state='inconsistent')
        if field=='neptuneExtraCopiesDroppedV1' and counts['batches']:
            # One physical slot cannot carry folds across detached batches.
            # Pool only the unobserved remainder for a conservative bound.
            minimum=counts['minimumSlots']+(total-counts['value']+14)//15
            result['minimumDrainedNeptuneSlotsV1']=minimum
            evicted=self.snapshot.get('neptuneSlotsEvictedV1')
            if evicted is not None and evicted<2**53-1:
                folds=self.snapshot[group]
                other=sum((n+14)//15 for n in (folds['cleared'],folds['startupReset'],
                                               self.snapshot['neptuneExtraCopiesDroppedV1']))
                if minimum+other>evicted:
                    return dict(result,state='inconsistent',conflictV1='insufficient-neptune-slots')
        return dict(result,state='partial' if unknown else 'matched' if counts['batches'] else 'noAffectedBatches',
                    uncoveredSlots=unknown)

    def _paired_loss_summary(self,result,affected):
        # Combine fields on the same physical notice only. Keep the original
        # slot and fold coverage checks independent, even for legacy subsets.
        marks=self.paired_loss
        slots=result['neptuneSlotNoticesV1']['state']
        subsets=result['drainedSubsetsV1']
        states={slots,subsets['extraCopies']['state'],subsets['contextSlots']['state']}
        states.update(v for v in marks.values() if isinstance(v,str))
        for state in ('invalidNotice','saturated','inconsistent'):
            if state in states:
                return dict(state=state)
        n=min(marks,key=lambda k:(-sum(marks[k]),k))
        physical,folds=marks[n]
        ref=self.variants[n,self.batches[n][0]]
        total=sum(v[0] for v in marks.values())
        extra=sum(v[1] for v in marks.values())
        return dict(state='covered' if len(marks)==affected else 'partial',
                    batches=len(marks),slots=total,extraCopies=extra,offers=total+extra,
                    peak=dict(ordinal=n,slots=physical,extraCopies=folds,offers=physical+folds,notice=ref),
                    scope='Distinct snapshot-bound notices reporting both counts. Offers are evicted '
                          'Neptune slots plus their folds, not unique reports or device loss. '
                          'Peak is among observed pairs; lowest ordinal breaks ties.')

    def _neptune_slot_summary(self):
        c=self.subsets.get('neptuneSlotsDroppedV1',{})
        if not c:
            return dict(state='unreported')
        if c.get('invalid'):
            return dict(state='invalidNotice',invalidBatches=c['invalid'])
        if self.snapshot['drainCounterSaturated'] or c.get('saturated'):
            return dict(state='saturated')
        result=dict(reportedBatches=c['batches'],neptuneSlots=c['value'],
                    otherSlots=c['slots']-c['value'],foldConflicts=c.get('foldConflicts',0))
        if result['foldConflicts']:
            return dict(result,state='inconsistent')
        lifetime=self.snapshot.get('neptuneSlotsEvictedV1')
        if lifetime is not None and lifetime<2**53-1:
            # Process total also covers pending, cleared and reset evictions.
            all_slots=(self.snapshot['evictionsTakenByDrains']+self.snapshot['evictionsSinceLastDrainOrReset']
                       +self.snapshot['queueClearV1']['queuedEvictionsRemoved']
                       +self.snapshot['queueStartupResetV1']['queuedEvictionsRemoved'])
            if c['value']>lifetime or result['otherSlots']>all_slots-lifetime:
                return dict(result,state='inconsistent')
        folds=self.snapshot.get('neptuneEvictedFoldsV1')
        extra=self.subsets.get('neptuneExtraCopiesDroppedV1',collections.Counter())
        if (folds and folds['drained']<2**53-1 and not extra['invalid'] and not extra['saturated']):
            # Only slots without reported folds can host the residual. A
            # known non-Deck slot cannot absorb missing folds, and a known
            # Deck slot must not be counted twice when both fields exist.
            residual=folds['drained']-extra['value']
            room=self.snapshot['evictionsTakenByDrains']-extra['slots']-c['unpairedOther']
            if not 0<=residual<=15*room:
                return dict(result,state='inconsistent',conflictV1='unplaceable-drained-folds')
            minimum=(c['value']+extra['minimumSlots']-c['pairedMinimum']
                     +max(0,(residual+14)//15-c['unpairedDeck']))
            result['minimumDrainedNeptuneSlotsV1']=minimum
            if lifetime is not None and lifetime<2**53-1:
                reserved=sum((n+14)//15 for n in (folds['cleared'],folds['startupReset'],
                                                  self.snapshot['neptuneExtraCopiesDroppedV1']))
                if minimum+reserved>lifetime:
                    return dict(result,state='inconsistent',conflictV1='insufficient-neptune-slots')
        return dict(result,state='covered' if c['slots']==self.snapshot['evictionsTakenByDrains'] else 'partial')

    def _outcome_coverage(self,affected,observed):
        # Only compare the same writer's settled counters with numbered
        # notices. A failed flush can leave a perfectly readable record.
        failures=self.snapshot.get('evictionNoticeFailuresV1')
        if failures is None:
            return dict(state='unreported')
        if self.snapshot['activeDrainBatches']:
            return dict(state='active-batches-unsettled')
        skipped=self.snapshot['queueClearV1']['takenDropNoticesSkipped']
        before_write=sum(failures[k] for k in ('no-path','stream-open-or-tail','stream-not-ready'))
        uncertain=sum(failures.values())-before_write
        returned=affected-skipped-before_write-uncertain
        if observed>returned+uncertain:
            return dict(state='more-notices-than-possible-writes')
        low=max(0,observed-uncertain)
        high=min(observed,returned)
        return dict(state='bounded',skippedByClear=skipped,failedBeforeWrite=before_write,
                    failuresWithUnknownRetention=uncertain,returnedWithoutError=returned,
                    observedWithoutError=dict(minimum=low,maximum=high),
                    unobservedWithoutError=dict(minimum=returned-high,maximum=returned-low),
                    scope='Distinct ordinals in eligible records only. Write, flush or exception outcomes '
                          'may overlap observed records. Bounds do not identify individual failures or '
                          'establish why a notice is absent, durable delivery or device loss.')

    def _batch_summary(self):
        counts=self.batch_rows
        result=dict(rows=counts,firstByState=self.batch_refs,
                    scope='Writer-local affected drain ordinals, not ticks. Repeated rows compare parsed JSON. '
                          'Distinct totals include notices written later for batches already detached at snapshot. '
                          'Unreported or saturated ordinals are never inferred. No delivery or device loss inferred.')
        if counts['indexLimit']:
            # Which copies preceded overflow depends on rotation traversal.
            # Keep only classifications independent of the bounded index.
            fixed=('unreported','invalid','saturated')
            rows={k:counts[k] for k in fixed if counts[k]}
            rows['indexLimit']=sum(counts.values())-sum(rows.values())
            return dict(state='indexLimit',rows=rows,
                        firstByState={k:self.batch_refs[k] for k in fixed if counts[k]},
                        scope='Index exceeded 1024 ordinal/content pairs. indexLimit counts all eligible '
                              'physical notices, including those before overflow. No partial repeat, '
                              'conflict, batch or snapshot-match counts inferred.')
        if self.disputed:
            ordinal=min(self.disputed)
            variants=sorted((digest,ref) for (n,digest),ref in self.variants.items() if n==ordinal)
            result['conflictEvidenceV1']=dict(ordinal=ordinal,rows=[ref for _,ref in variants[:2]],
                scope='Lowest disputed ordinal; two normalized contents in digest order, not chronology. '
                      'Conflict counts distinct alternatives; repeated counts copies of any variant.')
            # A disputed ordinal must not look like a valid snapshot match
            # merely because that version appeared first in the directory.
            counts=counts.copy()
            refs=self.batch_refs.copy()
            for n in self.disputed:
                counts[self.batches[n][1]]-=1
            counts['disputed']=len(self.disputed)
            for state in {self.batches[n][1] for n in self.disputed}:
                refs.pop(state,None)
                if not counts[state]:
                    del counts[state]
                    continue
                for n,(digest,label,_) in self.batches.items():
                    if label==state and n not in self.disputed:
                        ref=self.variants[n,digest]
                        refs[state]={k:v for k,v in ref.items() if k not in ('dropped','tick')}
                        break
            result.update(rows=counts,firstByState=refs)
        if any(counts[k] for k in ('invalid','conflict','clockConflict','peakConflict')):
            return dict(result,state='inconsistent')
        shape=self.snapshot.get('evictionBatchesV1')
        if not shape:
            return dict(result,state='unverifiedSnapshot')
        # A detached batch stamped after snapshot tick must still have
        # been active at the preceding acquire load under the queue lock.
        # Count distinct indexed ordinals only, independently of optional
        # notice failure counters or older rows without an ordinal.
        active=self.snapshot.get('activeDrainBatches')
        if active is not None and counts['noticeLater']>active:
            result['noticeCoverageV1']=dict(state='settled-clock-conflict' if not active else
                'late-notices-exceed-active',activeDrainBatches=active,distinctLate=counts['noticeLater'])
            return dict(result,state='inconsistent')
        slots=[n for _,state,n in self.batches.values() if state in ('throughSnapshot','noticeLater')]
        if not self.snapshot['drainCounterSaturated']:
            remaining=shape['affected']-len(slots)
            balance=self.snapshot['evictionsTakenByDrains']-sum(slots)
            peak=shape['peakSlots']
            if (not remaining<=balance<=remaining*peak or
                    (peak and peak not in slots and (not remaining or balance<peak+remaining-1))):
                return dict(result,state='inconsistent')
            if not counts['unreported'] and not counts['saturated']:
                result['ordinalGapsV1']=self._ordinal_gaps(shape['affected'])
                coverage=self._outcome_coverage(shape['affected'],len(slots))
                result['noticeCoverageV1']=coverage
                if coverage['state']=='more-notices-than-possible-writes':
                    return dict(result,state='inconsistent')
        if 'neptuneSlotsDroppedV1' in self.subsets:
            result['neptuneSlotNoticesV1']=self._neptune_slot_summary()
        result['drainedSubsetsV1']=dict(
            extraCopies=self._subset_check('neptuneExtraCopiesDroppedV1','neptuneEvictedFoldsV1','drained',15),
            contextSlots=self._subset_check('contextSlotsDroppedV1','contextEvictionsV1','drainedSlots',1),
            scope='Unique known affected batches at snapshot. Context slots are included in physical slots. '
                  'Extra copies count folded offers only. Coverage and consistency are separate for each field.')
        if self.paired_loss:
            result['neptunePairedLossV1']=self._paired_loss_summary(result,shape['affected'])
        return dict(result,state='partial' if counts['unreported'] or counts['saturated'] or
                    self.snapshot['drainCounterSaturated'] or len(slots)<shape['affected'] else 'allOrdinalsObserved',
                    distinctThroughSnapshot=len(slots),slotsThroughSnapshot=sum(slots))

    def add(self,row,name,number,offset,raw):
        # Fork the bounded index once, before the first non-LF notice.
        # Subsequent rotations can independently prove or dispute a batch.
        if not raw or raw[-1]!=10:
            if self._complete_only is None:
                from copy import deepcopy
                self._complete_only=deepcopy(self)
        elif self._complete_only is not None:
            self._complete_only.add(row,name,number,offset,raw)
        tick,dropped=row.get('t'),row.get('dropped')
        if not valid_capture_notice(row):
            period='invalid'
        elif tick<self.end:
            period='beforeStart'
        elif tick==self.end:
            period='atStartAndSnapshot' if tick==self.tick else 'atStart'
        elif self.tick is None:
            period='afterStartNoSnapshot'
        else:
            period='beforeSnapshot' if tick<self.tick else 'atSnapshot' if tick==self.tick else 'afterSnapshot'
        self._batch(row,period,name,number,offset,raw)
        self.rows[period]+=1
        if period!='invalid':
            self.slots[period]+=dropped
        if period not in self.refs:
            self.refs[period]=dict(member=name,line=number,byteOffset=offset,byteLength=len(raw),
                                   rawLineSha256=hashlib.sha256(raw).hexdigest())

    def summary(self):
        drained=self.snapshot.get('evictionsTakenByDrains')
        through=sum(self.slots[k] for k in ('beforeStart','atStart','beforeSnapshot','atSnapshot','atStartAndSnapshot'))
        if drained is None:
            state='unverifiedSnapshot'
        elif self.snapshot['drainCounterSaturated']:
            state='saturated'
        elif self.rows['invalid']:
            state='invalidNotice'
        else:
            state='below' if through<drained else 'above' if through>drained else 'equal'
        projection={}
        if self.deck_drop_seen:
            _,coverage=self.deck_drop_index()
            projection['firstDeckSampleDropV1']=dict(
                state='index-limit' if self.batch_rows['indexLimit'] else 'indexed',
                coverage=coverage,scope='First identifiable ordinary Deck sample per marked batch. '
                    'Unique/multipleBatches count BUS keys, exclusions count indexed ordinals. '
                    'Not a full eviction list or device loss.')
        if self._complete_only is not None:
            projection['completeLinesOnlyV1']=(self._complete_only.summary() if self._complete_only.rows
                                                else dict(state='no-complete-notice'))
        return dict(**projection,rows=self.rows,slotsAcrossRows=self.slots,firstByPeriod=self.refs,
                    evictionBatchV1=self._batch_summary(),
                    throughSnapshotSlots=through if drained is not None else None,
                    drainedLifetimeSlots=drained,retainedVsDrained=state,
                    scope='Same writer. Notice tick, not eviction time. beforeSnapshot starts strictly after '
                          'export start. Equal ticks do not establish order. Physical rows may overlap across '
                          'rotations. Compare only; never add or infer missing records or device loss.')


def valid_reset_drain(value):
    return (isinstance(value,dict) and set(value)=={'resetsWithActive','lastResetStarted','lastResetActive'}
            and all(type(n) is int and 0<=n<2**53 for n in value.values()))


def reset_drain_bounds(snapshot):
    # Starts share the queue lock. Between reset and snapshot, some or all
    # previously active batches can finish and new batches can start.
    reset=snapshot['queueStartupResetV1']['resets']
    obs=snapshot['resetDrainV1']
    started=snapshot['drainBatchesStarted']
    prior=obs['lastResetActive']
    if not reset:
        return dict(state='no-reset')
    if max(reset,started)==2**53-1:
        return dict(state='saturated')
    active=snapshot['activeDrainBatches']
    new=started-obs['lastResetStarted']
    return dict(state='observed',activeAtReset=prior,startsSinceReset=new,
                stillActiveMin=max(0,active-new),stillActiveMax=min(active,prior),
                scope='Batch lifetimes only at the latest startup queue reset and export snapshot. '
                      'Not outstanding rows, file reset order, accepted writes or durable delivery.')


def valid_queue_startup_reset(value):
    return (isinstance(value,dict) and set(value)=={'resets','queuedRowsRemoved','queuedEvictionsRemoved','contextSlotsRemoved'}
            and all(type(n) is int and 0<=n<=2**53-1 for n in value.values()))


def valid_evicted_folds(value):
    return (isinstance(value,dict) and set(value)=={'drained','cleared','startupReset'}
            and all(type(n) is int and 0<=n<=2**53-1 for n in value.values()))


def valid_eviction_batches(value):
    return (isinstance(value,dict) and set(value)=={'affected','peakSlots'}
            and all(type(n) is int and 0<=n<=2**53-1 for n in value.values()))


def valid_notice_failures(value):
    return (isinstance(value,dict) and set(value)=={'no-path','stream-open-or-tail','stream-not-ready',
            'stream-write','stream-flush','append-threw'}
            and all(type(n) is int and 0<=n<=2**53-1 for n in value.values()))


def capture_outcome_problems(fields, *, require_failures=True):
    # Called after structural checks. Some older SD inputs only report clear
    # totals. They cannot establish append outcomes without the failure group.
    problems=[]
    clear=fields.get('queueClearV1')
    failures=fields.get('drainFailuresV1')
    rows,starts=fields['rowsTakenByDrains'],fields['drainBatchesStarted']
    # The writer acquires the packed result before sampling failure counters.
    # A clear publishes the current skip before retiring the detached suffix.
    append=fields.get('gyroDetailAppendV1')
    if valid_gyro_detail_append(append,fields.get('gyroDetailDecisionV1'),fields.get('gyroStatusDueV1')):
        stage=append[1]
        if stage=='not-attempted':
            if ((clear is not None and not clear['clears']) or
                    (not fields['activeDrainBatches'] and
                     ((failures is not None and not failures[stage]) or
                      (clear is not None and not clear['takenRowsSkipped'])))):
                problems.append('detail-clear-skip-conflict')
        elif failures is not None:
            if stage=='accepted':
                if rows<fields['drainCounterLimit'] and sum(failures.values())>=rows:
                    problems.append('detail-accepted-without-available-row')
            elif not failures[stage]:
                problems.append('detail-append-failure-not-counted')
    limit=fields['drainCounterLimit']
    if clear is not None:
        clears,skipped=clear['clears'],clear['takenRowsSkipped']
        notices=clear['takenDropNoticesSkipped']
        affected=fields.get('evictionBatchesV1',{}).get('affected',starts)
        if ((not clears and any(clear.values())) or clear['queuedRowsRemoved']>clears*fields['capacityRows']
                or skipped>rows or notices>min(affected,starts,fields['evictionsTakenByDrains'])
                or (require_failures and failures is None)
                or (failures is not None and not fields['activeDrainBatches'] and skipped>failures['not-attempted'])):
            problems.append('queue-clear-transfer-conflict')
    if 'evictionNoticeFailuresV1' in fields:
        notice_failures=fields['evictionNoticeFailuresV1']
        if clear is None or 'evictionBatchesV1' not in fields or not valid_notice_failures(notice_failures):
            problems.append('invalid-eviction-notice-failures')
        elif affected<limit and sum(notice_failures.values())+notices>affected:
            problems.append('notice-outcomes-exceed-affected-batches')
    if failures is not None:
        if ((rows<limit and sum(failures.values())>rows) or failures['append-threw']>starts
                or (starts<limit and failures['not-attempted']>starts*fields['capacityRows'])):
            problems.append('drain-failures-exceed-transfers')
    return problems


def valid_gyro_detail_decision(value,due):
    return (type(due) is int and isinstance(value,list) and len(value)==2 and
            type(value[0]) is int and 0<value[0]<=due<(1<<53)-1 and
            value[1] in ('gate-off','window-closed','build'))


def valid_gyro_detail_queued(value,decision,due):
    return (valid_gyro_detail_decision(decision,due) and type(value) is int
            and 0<value<=decision[0] and (value!=decision[0] or decision[1]=='build'))


def valid_gyro_detail_append(value,decision,due):
    # Draining may finish before the producer publishes queue return.
    # The earlier decision, not the queue-return ordinal, bounds append.
    return (isinstance(value,list) and len(value)==2 and
            valid_gyro_detail_queued(value[0],decision,due) and
            value[1] in ('accepted','no-path','stream-open-or-tail','stream-not-ready',
                         'stream-write','stream-flush','append-threw','not-attempted'))


def capture_drain_problems(fields):
    # Numeric types and the fixed counter limit are checked by both readers.
    limit = fields['drainCounterLimit']
    active, started = fields['activeDrainBatches'], fields['drainBatchesStarted']
    rows, evicted = fields['rowsTakenByDrains'], fields['evictionsTakenByDrains']
    problems = []
    if 'gyroDetailDecisionV1' in fields and not valid_gyro_detail_decision(
            fields['gyroDetailDecisionV1'],fields.get('gyroStatusDueV1')):
        problems.append('invalid-gyro-detail-decision')
    if 'gyroLastDetailQueuedV1' in fields and not valid_gyro_detail_queued(
            fields['gyroLastDetailQueuedV1'],fields.get('gyroDetailDecisionV1'),fields.get('gyroStatusDueV1')):
        problems.append('invalid-gyro-detail-queue-ordinal')
    if 'gyroDetailAppendV1' in fields and (not rows or not valid_gyro_detail_append(
            fields['gyroDetailAppendV1'],fields.get('gyroDetailDecisionV1'),fields.get('gyroStatusDueV1'))):
        problems.append('invalid-gyro-detail-append')
    if 'gyroLastGateOffOrdinalV1' in fields:
        off,due=fields['gyroLastGateOffOrdinalV1'],fields.get('gyroStatusDueV1')
        if type(off) is not int or type(due) is not int or not 0<=off<=due<=limit:
            problems.append('invalid-gyro-gate-off-ordinal')
    if 'resetDrainV1' in fields:
        obs=fields['resetDrainV1']
        resets=fields.get('queueStartupResetV1')
        if not valid_reset_drain(obs) or not valid_queue_startup_reset(resets):
            problems.append('invalid-reset-drain')
        else:
            total=resets['resets']
            affected,prior,base=obs['resetsWithActive'],obs['lastResetActive'],obs['lastResetStarted']
            if (affected>total or prior>base or base>started or (not total and base)
                    or (affected and not base) or (prior and not affected)
                    or (not prior and affected==total and 0<total<limit)
                    or (total and started<limit and active>prior+started-base)):
                problems.append('inconsistent-reset-drain')
    if 'queueStartupResetV1' in fields:
        reset=fields['queueStartupResetV1']
        if not valid_queue_startup_reset(reset):
            problems.append('invalid-startup-queue-reset')
        else:
            extra=fields.get('neptuneEvictedFoldsV1')
            removed=reset['queuedEvictionsRemoved']
            if ((not reset['resets'] and removed) or reset['queuedRowsRemoved']>reset['resets']*fields['capacityRows']
                    or reset['contextSlotsRemoved']>removed
                    or (valid_evicted_folds(extra) and extra['startupReset']>15*removed)):
                problems.append('inconsistent-startup-queue-reset')
    if 'neptuneEvictedFoldsV1' in fields:
        folds=fields['neptuneEvictedFoldsV1']
        packing=fields.get('neptunePackingV1')
        clear=fields.get('queueClearV1')
        pending=fields.get('neptuneExtraCopiesDroppedV1')
        tail=fields.get('neptuneTailCopiesV1')
        if (not valid_evicted_folds(folds) or not isinstance(packing,dict) or not isinstance(clear,dict)
                or any(type(n) is not int or not 0<=n<=limit for n in
                       (pending,tail,packing.get('foldedOffers'),packing.get('queuedSlots'),clear.get('queuedEvictionsRemoved')))):
            problems.append('invalid-evicted-folds')
        elif (folds['drained']>15*evicted or folds['cleared']>15*clear['queuedEvictionsRemoved']
              or min(limit,sum(folds.values())+pending+max(0,tail-1))>packing['foldedOffers']
              # Each disjoint group needs its own slots, at most 15 folds per slot.
              or min(limit,sum((n+14)//15 for n in (*folds.values(),pending))+int(bool(tail)))>packing['queuedSlots']):
            problems.append('inconsistent-evicted-folds')
    if 'neptuneSlotsEvictedV1' in fields:
        slots=fields['neptuneSlotsEvictedV1']
        if (type(slots) is not int or not 0<=slots<=limit or problems
                or 'queueStartupResetV1' not in fields or 'neptuneEvictedFoldsV1' not in fields):
            problems.append('invalid-neptune-evicted-slots')
        else:
            all_slots=(evicted+fields['evictionsSinceLastDrainOrReset']
                       +fields['queueClearV1']['queuedEvictionsRemoved']
                       +fields['queueStartupResetV1']['queuedEvictionsRemoved'])
            groups=(*fields['neptuneEvictedFoldsV1'].values(),fields['neptuneExtraCopiesDroppedV1'])
            minimum=sum((n+14)//15 for n in groups)
            tail=fields['neptuneTailCopiesV1']
            resident=int(bool(tail))
            admitted=fields['neptunePackingV1']['queuedSlots']
            # Slots not evicted must fit in resident, drained or removed
            # rows. Their folds cannot use room in already evicted slots.
            removed_rows=fields['queueClearV1'].get('queuedRowsRemoved')
            if type(removed_rows) is not int or not 0<=removed_rows<=limit:
                problems.append('invalid-neptune-removed-rows')
                removed_rows=0
            remaining_rows=(fields['queuedRows']+rows+removed_rows
                            +fields['queueStartupResetV1']['queuedRowsRemoved'])
            remaining_capacity=15*(admitted-slots-resident)+max(0,tail-1)
            if (slots>all_slots or slots<min(limit,minimum)
                    or min(limit,slots+resident)>admitted
                    or (slots<limit and admitted-slots>remaining_rows)
                    or (admitted<limit and fields['neptunePackingV1']['foldedOffers']>sum(groups)+remaining_capacity)):
                problems.append('inconsistent-neptune-evicted-slots')
    if 'evictionBatchesV1' in fields:
        batch=fields['evictionBatchesV1']
        if not valid_eviction_batches(batch):
            problems.append('invalid-eviction-batches')
        else:
            affected,peak=batch['affected'],batch['peakSlots']
            # Every affected drain takes at least one slot. One reaches
            # the peak. Totals may saturate; a peak is not a queue depth.
            if (affected>started or bool(affected)!=bool(peak)
                    or min(limit,peak+max(0,affected-1))>evicted or evicted>affected*peak):
                problems.append('inconsistent-eviction-batches')
    if 'contextEvictionsClearedV1' in fields:
        removed=fields['contextEvictionsClearedV1']
        clear=fields.get('queueClearV1')
        total=clear.get('queuedEvictionsRemoved') if isinstance(clear,dict) else None
        if (type(removed) is not int or type(total) is not int or not 0<=removed<=total<=limit
                or 'contextEvictionsV1' not in fields):
            problems.append('invalid-cleared-context-evictions')
    if 'contextEvictionsV1' in fields:
        context=fields['contextEvictionsV1']
        if not valid_context_evictions(context):
            problems.append('invalid-context-evictions')
        elif (context['pendingSlots']>fields['evictionsSinceLastDrainOrReset'] or
              context['drainedSlots']>evicted):
            problems.append('context-evictions-exceed-slot-count')
    if fields['drainCounterSaturated'] != (max(started,rows,evicted) == limit):
        problems.append('drain-saturation-conflict')
    if started < limit and (active > started or rows > started * fields['capacityRows'] or
                            (not started and evicted)):
        problems.append('drain-counts-exceed-starts')
    if started > rows + evicted:
        problems.append('drain-start-without-transfer')
    return problems


def neptune_drain_tails(bins,queue):
    # Caller must separately bind PID, birth and snapshot. Never
    # infer a detach from adjacent file rows or count an active tail twice.
    limit=(1<<53)-1
    if (not isinstance(bins,list) or len(bins)!=16 or
            any(type(v) is not int or not 0<=v<=limit for v in bins)):
        return dict(state='invalid')
    packing=queue.get('neptunePackingV1')
    if not packing:
        return dict(state='unverified')
    slots,folds=packing['queuedSlots'],packing['foldedOffers']
    if limit in (slots,folds,queue['drainBatchesStarted'],queue['rowsTakenByDrains']):
        return dict(state='saturated')
    tails=sum(bins)
    folded=sum(i*n for i,n in enumerate(bins))
    pending=queue.get('neptuneTailCopiesV1',0)
    used=tails+int(pending>0)
    known=folded+max(0,pending-1)
    # Evicted slots cannot also be the last row of a detached batch.
    # Include all prior eviction dispositions and the still-pending bucket.
    if 'neptuneSlotsEvictedV1' in queue:
        losses=queue.get('neptuneEvictedFoldsV1')
        dropped=queue.get('neptuneExtraCopiesDroppedV1')
        if losses is None or dropped is None:
            return dict(state='unverified')
        used+=queue['neptuneSlotsEvictedV1']
        known+=sum(losses.values())+dropped
    if (tails>min(queue['drainBatchesStarted'],queue['rowsTakenByDrains']) or
            used>slots or known>folds or folds-known>15*(slots-used)):
        return dict(state='inconsistent')
    return dict(state='reported',tails=tails,offers=tails+folded,singletons=bins[0],full=bins[-1],
                byCopies={str(i+1):v for i,v in enumerate(bins) if v},
                scope='Process totals for last Neptune slots at nonempty drain detach only. '
                      'Not all slots, queue completion, missed fold opportunities or file delivery.')


def valid_neptune_tail(fields):
    # Only called after validating the process counters. The pending tail
    # and already evicted extra copies are disjoint parts of foldedOffers.
    tail = fields['neptuneTailCopiesV1']
    packing = fields.get('neptunePackingV1')
    if type(tail) is not int or not 0 <= tail <= 16 or not packing:
        return False
    if not tail:
        return True
    slots, folds = packing['queuedSlots'],packing['foldedOffers']
    minimum = fields.get('neptuneExtraCopiesDroppedV1',0) + tail - 1
    return (fields['queuedRows'] > 0 and slots > 0 and
            min(minimum,2**53-1) <= folds <= 15*(slots-1) + tail-1)


def _neptune_tail_context(snapshot):
    # Captured under the queue lock. A detached batch finishing is not a
    # queue reset, so exclude active batches and asynchronous failure counts.
    context = {key:snapshot[key] for key in ('queuedRows','drainBatchesStarted',
        'rowsTakenByDrains','evictionsTakenByDrains','evictionsSinceLastDrainOrReset',
        'neptuneExtraCopiesDroppedV1') if key in snapshot}
    if 'queueClearV1' in snapshot:
        context['clears'] = snapshot['queueClearV1']['clears']
    if 'queueStartupResetV1' in snapshot:
        context['resets'] = snapshot['queueStartupResetV1']['resets']
    return context


def neptune_fold_origins(previous, snapshot, delta):
    prior, current = previous[3],snapshot.get('neptuneTailCopiesV1')
    slots, folds = delta['queuedSlots'],delta['foldedOffers']
    # Only the previous tail can accept offers before the first push.
    # A missing tail count cannot exceed the unused process-wide capacity.
    if prior is None:
        baseline = previous[2]
        room = min(15, 15*baseline['queuedSlots'] - baseline['foldedOffers'])
    else:
        room = 16-prior if prior else 0
    new_min, new_max = 0, 15*slots
    if current and slots:
        # The ending tail is the last new slot; its folds are known exactly.
        new_min = current-1
        new_max = 15*(slots-1) + new_min
    elif current:
        # No push can have occurred while this tail survived in place.
        before, after = previous[4], _neptune_tail_context(snapshot)
        if any(before[k] != after[k] for k in before.keys() & after.keys()):
            return None
        if not (folds < current if prior is None else prior > 0 and prior + folds == current):
            return None
    low, high = max(0, folds-new_max), min(room, folds-new_min)
    if low > high:
        return None
    return dict(priorTailMin=low,priorTailMax=high,
                newSlotsMin=folds-high,newSlotsMax=folds-low)


def capture_queue_snapshot_fields(fields):
    # Only project an already verified writer/operation snapshot. Older writers
    # omit entire groups: a missing counter is not an observed zero.
    keys=('snapshotTickMs','queuedRows','capacityRows','pendingSignal','activeDrainBatches',
          'evictionsSinceLastDrainOrReset','neptuneExtraCopiesDroppedV1','drainBatchesStarted',
          'neptuneTailCopiesV1','sensorDetailEnabledV1','captureRuntimeV1','gyroStatusDueV1','gyroLastGateOffOrdinalV1','gyroDetailDecisionV1','gyroLastDetailQueuedV1','gyroDetailAppendV1','contextEvictionsV1','contextEvictionsClearedV1',
          'rowsTakenByDrains','evictionsTakenByDrains','drainCounterLimit','drainCounterSaturated',
          'queueClearV1','drainFailuresV1','neptunePackingV1','evictionBatchesV1','neptuneEvictedFoldsV1','queueStartupResetV1','resetDrainV1','neptuneSlotsEvictedV1','evictionNoticeFailuresV1')
    result={k:fields[k] for k in keys if k in fields}
    bins=fields.get('neptuneDrainTailsV1')
    if bins is not None and neptune_drain_tails(bins,fields)['state']=='reported':
        result['neptuneDrainTailsV1']=list(bins)
    return result


def _eviction_batch_interval(before,current):
    old_started,old_affected,old_evicted,old_peak=before
    started,affected,evicted,peak=current
    if any(a>b for a,b in zip(before,current)):
        return dict(comparison='counter-regression',delta=None)
    drains=started-old_started
    batches=affected-old_affected
    slots=evicted-old_evicted
    # The historical maximum is not additive. Only a new high proves that
    # a batch of that size occurred between the two queue snapshots.
    if (batches>drains or slots<batches or slots>batches*peak
            or (peak>old_peak and (not batches or slots<peak+batches-1))):
        return dict(comparison='inconsistent-batch-bound',delta=None)
    bounds=None
    if batches:
        low=peak if peak>old_peak else (slots+batches-1)//batches
        high=min(peak,slots-batches+1)
        bounds=dict(minimum=low,maximum=high)
    return dict(comparison='later',delta=dict(drainBatchesStarted=drains,affected=batches,
                evictionsTakenByDrains=slots),intervalPeakSlots=bounds,newLifetimePeak=peak>old_peak)


def _evicted_fold_progress(snapshot,key,ordinal,tick,seen,update,progress):
    group='neptuneEvictedFoldsV1'
    group_key=(*key,group)
    previous=seen.get(group_key)
    window=progress[group]=dict(comparison='initial',delta=None,
        scope='Extra folded offers only. Transfers can include earlier pending evictions. '
              'Newly evicted counts include pending change once, not notice totals or device loss.')
    current=dict(snapshot[group],pending=snapshot['neptuneExtraCopiesDroppedV1'],
                 drainedSlots=snapshot['evictionsTakenByDrains'],
                 clearedSlots=snapshot['queueClearV1']['queuedEvictionsRemoved'],
                 clears=snapshot['queueClearV1']['clears'],starts=snapshot['drainBatchesStarted'],
                 folded=snapshot['neptunePackingV1']['foldedOffers'],queued=snapshot['queuedRows'])
    if 'queueStartupResetV1' in snapshot:
        reset=snapshot['queueStartupResetV1']
        current.update(resets=reset['resets'],resetSlots=reset['queuedEvictionsRemoved'])
    for parent in ('queueClearV1','neptunePackingV1','queueStartupResetV1'):
        if parent not in snapshot:
            continue
        state=progress[parent]['comparison']
        if state not in ('initial','later','saturated'):
            window['comparison']=state
            return
    if (progress['comparison']=='saturated' or any(n>=2**53-1 for n in current.values())
            or (previous is not None and previous[2] is None)):
        window['comparison']='saturated'
        update[group_key]=(ordinal,tick,None)
        return
    if previous is not None:
        prior,at,old=previous
        diff={k:v-old[k] for k,v in current.items() if k in old and k not in ('pending','queued')}
        if min(diff.values())<0:
            window['comparison']='counter-regression'
            return
        moved={k:diff[k] for k in ('drained','cleared','startupReset')}
        # The old pending counter is transferred whole at the first drain,
        # clear or reset. It cannot split between two destinations.
        newly=sum(moved.values())+current['pending']-old['pending']
        if (newly<0 or diff['drained']>15*diff['drainedSlots']
                or diff['cleared']>15*diff['clearedSlots']
                or (diff['drainedSlots'] and not diff['starts'])
                or (diff['clearedSlots'] and not diff['clears'])
                or ('resetSlots' in diff and (diff['startupReset']>15*diff['resetSlots']
                    or (diff['resetSlots'] and not diff['resets'])))
                or ((any(moved.values()) or diff['starts'] or diff['clears'] or diff.get('resets'))
                    and max(moved.values())<old['pending'])
                or newly>diff['folded']+15*old['queued']):
            window['comparison']='inconsistent-fold-transfer'
            return
        window.update(comparison='later',previousOrdinal=prior,elapsedMs=tick-at,delta=moved,
                      pendingBefore=old['pending'],pendingAfter=current['pending'],newlyEvictedFolds=newly)
    update[group_key]=(ordinal,tick,current)


def _capture_slot_balance(snapshot,key,ordinal,tick,seen,update,progress):
    # A successful queue push is either still resident, taken by a drain,
    # removed by clear/startup, or evicted. Only the eviction counters move
    # between pending and transferred. Never count a skipped append again.
    parents=('queueClearV1','queueStartupResetV1','neptunePackingV1')
    if not all(group in snapshot for group in parents):
        return
    window=progress['slotBalanceV1']=dict(comparison='initial',delta=None,
        scope='Derived from reported queue counters, assuming no pending counter wrap. '
              'Neptune slots are a subset of physical pushes. Folds are additional offers, '
              'not pushes. Other slots may include Deck diagnostics. Not device or write counts.')
    for group in parents:
        state=progress[group]['comparison']
        if state not in ('initial','later'):
            window['comparison']=state
            return
    clear,reset,packing=(snapshot[k] for k in parents)
    current=dict(queued=snapshot['queuedRows'],pending=snapshot['evictionsSinceLastDrainOrReset'],
                 drained=snapshot['rowsTakenByDrains'],cleared=clear['queuedRowsRemoved'],
                 reset=reset['queuedRowsRemoved'],drainEvictions=snapshot['evictionsTakenByDrains'],
                 clearEvictions=clear['queuedEvictionsRemoved'],resetEvictions=reset['queuedEvictionsRemoved'],
                 neptuneSlots=packing['queuedSlots'],foldedOffers=packing['foldedOffers'])
    evicted=sum(current[k] for k in ('pending','drainEvictions','clearEvictions','resetEvictions'))
    pushes=evicted+sum(current[k] for k in ('queued','drained','cleared','reset'))
    if progress['comparison']=='saturated' or pushes>=2**53-1:
        window['comparison']='saturated'
        return
    if pushes<current['neptuneSlots']:
        window['comparison']='inconsistent-slot-balance'
        return
    totals=dict(physicalPushes=pushes,evictedSlots=evicted,neptuneSlots=current['neptuneSlots'],
                otherSlots=pushes-current['neptuneSlots'],foldedOffers=current['foldedOffers'])
    group_key=(*key,'slotBalanceV1')
    previous=seen.get(group_key)
    if previous is not None:
        start,at,old=previous
        delta={k:v-old[k] for k,v in totals.items()}
        if min(delta.values())<0:
            window['comparison']='inconsistent-slot-balance'
            return
        window.update(comparison='later',previousOrdinal=start,elapsedMs=tick-at,delta=delta)
    window['totals']=totals
    update[group_key]=(ordinal,tick,totals.copy())
    if 'neptuneSlotsEvictedV1' not in snapshot:
        return
    # Attribute only over two snapshots that both report the discriminator.
    # A folded offer can have been accepted well before its slot is evicted.
    extra=snapshot['neptuneExtraCopiesDroppedV1']+sum(snapshot['neptuneEvictedFoldsV1'].values())
    deck=snapshot['neptuneSlotsEvictedV1']
    split=window['evictionSourcesV1']=dict(comparison='initial',delta=None,
        scope='Physical slots by presence of neptuneRevSeqV1. Other slots may include Deck configuration. '
              'Extra folded offers are separate, not additional physical slots or device reports.')
    if extra>=2**53-1:
        split['comparison']='saturated'
        return
    parts=dict(neptuneSlots=deck,otherSlots=evicted-deck,neptuneExtraOffers=extra)
    source_key=(*group_key,'evictionSourcesV1')
    prior=seen.get(source_key)
    if prior:
        start,at,baseline=prior
        delta={k:v-baseline[k] for k,v in parts.items()}
        if min(delta.values())<0 or delta['neptuneExtraOffers']>15*delta['neptuneSlots']:
            split['comparison']='inconsistent-eviction-sources'
            return
        split.update(comparison='later',previousOrdinal=start,elapsedMs=tick-at,delta=delta)
    split['totals']=parts
    update[source_key]=(ordinal,tick,parts.copy())
    # Snapshot bounds only. Do not subtract bounds across exports: a pending
    # tail may fill or leave, and an older slot may be evicted in between.
    if current['foldedOffers']<2**53-1:
        window['neptuneFoldBoundsV1']=_neptune_fold_bounds(snapshot,deck,extra)


def _neptune_slot_bounds(slots,low,high,tail=0):
    # A slot accepts 0..15 folds. Reserve the known last slot before
    # bounding the rest. At most 14 folds fit without filling a slot.
    available=slots-int(tail>0)
    low-=max(0,tail-1)
    high-=max(0,tail-1)
    packed=int(tail>1)
    full=int(tail==16)
    return dict(packedSlots=dict(minimum=packed+(low+14)//15,maximum=packed+min(available,high)),
                fullSlots=dict(minimum=full+max(0,low-14*available),maximum=full+high//15))


def _neptune_fold_bounds(snapshot,evicted,extra):
    def bound(slots,folds,tail=0):
        return dict(slots=slots,folds=folds,**_neptune_slot_bounds(slots,folds,folds,tail))
    packing=snapshot['neptunePackingV1']
    lost=bound(evicted,extra)
    # The four disjoint eviction groups cannot share a slot.
    split=(*snapshot['neptuneEvictedFoldsV1'].values(),snapshot['neptuneExtraCopiesDroppedV1'])
    lost['packedSlots']['minimum']=sum((n+14)//15 for n in split)
    lost['fullSlots']['maximum']=sum(n//15 for n in split)
    rest=bound(packing['queuedSlots']-evicted,packing['foldedOffers']-extra,snapshot['neptuneTailCopiesV1'])
    result=dict(evicted=lost,notEvicted=rest,
                scope='Process snapshot, conservative inclusive bounds. Packed is at least two offers, '
                      'full is exactly sixteen. Full is a subset of packed. Non-evicted includes cleared, '
                      'reset, pending and drained slots; not retention, a blocked fold or device frequency.')
    for field in ('packedSlots','fullSlots'):
        result[field]={k:lost[field][k]+rest[field][k] for k in ('minimum','maximum')}
    return result


def _settled_notice_progress(snapshot,key,ordinal,tick,seen,update,progress):
    group_key=(*key,'noticeOutcomeV1')
    window=progress['noticeOutcomeV1']=dict(
        scope='Cumulative affected drains. Compare settled snapshots only. Notice calls are not '
              'queued rows or evicted slots. No retention inferred. Never add to stream failures.')
    batch=snapshot['evictionBatchesV1']
    clear=snapshot['queueClearV1']
    failures=snapshot['evictionNoticeFailuresV1']
    affected=batch['affected']
    skipped=clear['takenDropNoticesSkipped']
    failed=sum(failures.values())
    if snapshot['activeDrainBatches']:
        window['state']='active-batches-unsettled'
        return
    if affected==2**53-1:
        window['state']='saturated'
        return
    totals=dict(affected=affected,failed=failed,skippedByClear=skipped,
                returnedWithoutError=affected-skipped-failed)
    window.update(state='settled',**totals)
    interval=window['intervalV1']=dict(comparison='initial',delta=None)
    for parent in ('evictionBatchesV1','queueClearV1'):
        state=progress[parent]['comparison']
        if state not in ('initial','later'):
            interval['comparison']=state
            return
    previous=seen.get(group_key)
    if previous:
        prior,at,old,old_failures,old_clears=previous
        delta={k:v-old[k] for k,v in totals.items()}
        categories={k:v-old_failures[k] for k,v in failures.items()}
        if min(categories.values())<0 or delta['skippedByClear']<0 or delta['affected']<0:
            interval['comparison']='counter-regression'
            return
        # A skipped notice requires a clear after detachment. No batch
        # from before the prior settled snapshot could still be pending.
        if delta['returnedWithoutError']<0 or (delta['skippedByClear'] and clear['clears']<=old_clears):
            interval['comparison']='inconsistent-notice-outcomes'
            return
        interval.update(comparison='later',previousOrdinal=prior,elapsedMs=tick-at,
                        delta=delta,failuresByStage=categories)
    update[group_key]=(ordinal,tick,totals,failures.copy(),clear['clears'])


def _settled_drain_progress(snapshot,key,ordinal,tick,seen,update,progress):
    # A detached batch can finish after a snapshot without any new starts.
    # Keep a separate baseline at which all detached batches had retired.
    group_key=(*key,'drainOutcomeV1')
    window=progress['drainOutcomeV1']=dict(comparison='initial',delta=None,
        scope='Queue rows only. Compare settled snapshots, excluding active batches. Not-attempted '
              'already includes rows skipped by clear. An append returning without error is not proof '
              'of durable writing, retention in this ZIP or input delivery.')
    failure_state=progress['drainFailuresV1']['comparison']
    if progress['comparison']=='saturated' or failure_state=='saturated':
        window['comparison']='saturated'
        return
    if failure_state=='counter-regression':
        window['comparison']=failure_state
        return
    if snapshot['activeDrainBatches']:
        window['comparison']='active-batches-unsettled'
        return
    failures=snapshot['drainFailuresV1']
    rows=snapshot['rowsTakenByDrains']
    starts=snapshot['drainBatchesStarted']
    skipped=failures['not-attempted']
    failed=sum(failures.values())-skipped
    totals=dict(rowsTakenByDrains=rows,notAttempted=skipped,appendFailures=failed,
                appendReturnedWithoutError=rows-skipped-failed)
    previous=seen.get(group_key)
    if previous:
        prior,at,old,old_starts,old_throws=previous
        delta={k:v-old[k] for k,v in totals.items()}
        batches=starts-old_starts
        if (min(delta.values())<0 or failures['append-threw']-old_throws>batches
                or delta['rowsTakenByDrains']>batches*snapshot['capacityRows']):
            window['comparison']='inconsistent-drain-outcomes'
            # A bad settled endpoint must not poison the independent raw
            # failure watermark or yield a plausible per-category delta.
            update.pop((*key,'drainFailuresV1'),None)
            progress['drainFailuresV1']=dict(comparison=window['comparison'],delta=None)
            return
        window.update(comparison='later',previousOrdinal=prior,elapsedMs=tick-at,delta=delta)
    window['totals']=totals
    update[group_key]=(ordinal,tick,totals.copy(),starts,failures['append-threw'])


def _rotation_progress(snapshot,ordinal,writer,seen):
    # Rotation counters are separate from stream failures. The last error
    # survives a successful replacement and cannot identify every failure.
    r=snapshot['rotation']
    key=(*writer,'capture-rotation')
    tick=snapshot['snapshotTickMs']
    if r.get('state') not in ('no-attempt-observed','replacement-observed',
                              'last-attempt-failed','replacement-after-failure'):
        return dict(comparison='unverified',delta=None),{}
    totals={k:r[k] for k in ('closeFailures','replaceFailures','replaced')}
    failed=r['lastAttemptFailed']
    last=r.get('lastFailure')
    witness=(last['tickMs'],last['stage'],last['win32Error']) if last else None
    old=seen.get(key)
    if r.get('saturatedFields') or (old and old[2] is None):
        return dict(comparison='saturated',delta=None),{key:(ordinal,tick,None,None,None)}
    update={key:(ordinal,tick,totals,failed,witness)}
    # A separate, ordinal-bound watermark: never compare a stale pair
    # across an archive where start evidence was absent or inconsistent.
    starts=snapshot.get('rotationStartsV1')
    start_key=(*writer,'capture-rotation-starts')
    if starts and starts.get('state')=='reported':
        update[start_key]=(ordinal,tuple(starts['ticks']))
    if not old:
        return dict(comparison='initial',delta=None),update
    prior,at,before,was_failed,previous=old
    delta={k:v-before[k] for k,v in totals.items()}
    if min(delta.values())<0:
        return dict(comparison='counter-regression',delta=None),{}
    failures=delta['closeFailures']+delta['replaceFailures']
    replacements=delta['replaced']
    if failures:
        # A new last failure must come from a stage whose count advanced.
        conflict=(not witness or witness[0]<at or not delta[witness[1]+'Failures']
                  or (not failed and not replacements))
        state='new-failure-pending' if failed else 'new-failure-then-success'
    else:
        conflict=(witness!=previous or failed!=(was_failed and not replacements))
        state=('prior-failure-then-success' if was_failed and replacements else
               'prior-failure-still-pending' if failed else
               'historical-failure-only' if previous else 'no-failure')
    if conflict:
        return dict(comparison='witness-conflict',delta=None),{}
    extra={}
    if starts and starts.get('state') in ('invalid','inconsistent','unverified'):
        extra['startWindowV1']=dict(state=starts['state'])
    elif start_key in update:
        ticks=update[start_key][1]
        # Slice by the replacement delta, not tick comparison. Successes
        # can share a millisecond with each other or the earlier snapshot.
        kept=min(len(ticks),replacements)
        split=len(ticks)-kept
        carried,new=ticks[:split],ticks[split:]
        baseline=seen.get(start_key)
        prior_ticks=baseline[1] if baseline and baseline[0]==prior else ()
        if ((new and new[0]<at) or (carried and carried[-1]>at) or
                (prior_ticks and not replacements and ticks!=prior_ticks) or
                (prior_ticks and carried and carried!=prior_ticks[-len(carried):])):
            extra['startWindowV1']=dict(state='inconsistent')
            update.pop(start_key)
        else:
            extra['startWindowV1']=dict(state='reported',newTicks=list(new),
                untimedReplacements=replacements-kept,
                scope='Counted replacements since previous writer snapshot. Only retained new starts; '
                      'not file contents, completed write times or sample loss.')
    return dict(comparison='later',previousOrdinal=prior,elapsedMs=tick-at,delta=delta,
                additionalFailures=failures,additionalReplacements=replacements,transition=state,**extra,
                scope='Rotation attempts only. Latest error is not a cause for all failures. '
                      'Success does not prove file retention or device recovery.'),update


def _deck_fault_history(snapshot,ordinal,writer,seen,view,update):
    # Compare only immutable witness data. Export-relative labels, file
    # retention and latest reset order can change without another failure.
    history={}
    clear_key=(*writer,'deck-fault-clear')
    previous_cut=seen.get(clear_key)
    boundary=snapshot.get('deckClearBoundaryV1',{})
    cut=previous_cut
    inconsistent=False
    if boundary.get('observationState')=='reported':
        current=(boundary['startTickMs'],boundary['failureObservationsAtClear'])
        inconsistent=bool(previous_cut and (current[0]<previous_cut[0] or current[1]<previous_cut[1]))
        if inconsistent:
            history['clearState']='counter-regression'
        elif view['comparison']=='later':
            # Clear and snapshot share the writer lock; equal ticks do not order them.
            at=snapshot['snapshotTickMs']-view['elapsedMs']
            before=snapshot['failureObservations']-view['additionalObservations']
            inconsistent=((current[0]<at and current[1]>before) or
                          (current[0]>at and current[1]<before))
            if inconsistent:
                history['clearState']='snapshot-conflict'
        if not inconsistent:
            cut=update[clear_key]=current
    for kind,field in (('append','lastDeckAppendFailureV1'),('rotation','lastRotationDeckSampleV1')):
        row=snapshot.get(field)
        if not row:
            continue
        progress=view if kind=='append' else view.get('rotationProgressV1',{})
        comparison=progress.get('comparison')
        cell=history[kind]=dict(state='unverified')
        if row.get('state')!='reported' or comparison not in ('initial','later'):
            continue
        key=(*writer,'deck-fault',kind)
        prior=seen.get(key)
        tick=row['tickMs' if kind=='append' else 'failureTickMs']
        identity=(row['stage'],tick,row['sampleTick'],row['busTick'])
        n=row.get('observationOrdinal')
        if row.get('ordinalState') in ('invalid','saturated'):
            cell['state']='invalid-ordinal' if row['ordinalState']=='invalid' else 'saturated'
            continue
        if kind=='append' and (cut or inconsistent):
            if inconsistent:
                cell['state']='unverified-clear'
                continue
            if tick<cut[0] or (n is not None and n<=cut[1]):
                cell['state']='before-clear' if tick<=cut[0] else 'clear-order-conflict'
                continue
            if n is None and tick==cut[0]:
                cell['state']='clear-order-unknown'
                continue
        # The adjacent identity can be legacy. Keep the last verified
        # ordinal separately so a gap cannot erase or rebind its identity.
        watermark=(*writer,'deck-append-watermark')
        known=seen.get(watermark)
        if known and kind=='append' and n is not None:
            if n<known[0] or (n==known[0] and identity!=known[1]):
                cell['state']='witness-conflict'
                continue
        if comparison=='initial':
            cell['state']='initial'
        else:
            cell['previousOrdinal']=progress['previousOrdinal']
            same=prior and prior[0]==progress['previousOrdinal'] and prior[2]==identity
            if kind=='rotation':
                added=progress['additionalFailures']
                state='new-witness' if added else 'historical'
                if not added and prior and prior[0]==progress['previousOrdinal'] and not same:
                    state='witness-conflict'
            else:
                before=snapshot['failureObservations']-progress['additionalObservations']
                at=snapshot['snapshotTickMs']-progress['elapsedMs']
                advanced=progress['delta'][row['stage']]
                if n is not None:
                    state='new-witness' if n>before else 'historical'
                    if ((n>before and (tick<at or not advanced)) or (n<=before and tick>at)
                            or (n<=before and prior and prior[0]==progress['previousOrdinal'] and
                                (not same or prior[1] not in (None,n)))):
                        state='witness-conflict'
                elif not advanced or tick<at:
                    state='historical' if tick<=at and (not prior or prior[0]!=progress['previousOrdinal'] or same) else 'witness-conflict'
                elif tick>at:
                    state='new-witness'
                else:
                    state='unknown-tie'
            cell['state']=state
        if cell['state']!='witness-conflict':
            update[key]=(ordinal,n,identity)
            if kind=='append' and n is not None:
                update[watermark]=(n,identity)
    if history:
        history['scope']=('Latest Deck witnesses, not counts of Deck incidents. Historical means already '
                          'within the previous counter cut. Rotation and append may share an attempt.')
        view['deckFaultHistoryV1']=history


def capture_io_progress(snapshot,ordinal,writer,seen):
    # Only admitted v2 views. Older PID-only receipts never establish a
    # baseline; the caller commits the returned update after successful replay.
    if (not snapshot or snapshot.get('writerLifetimeKnown') is not True
            or snapshot.get('writerProcessCreation100ns')!=writer[1]):
        return None,{}
    key=(*writer,'capture-io')
    tick=snapshot['snapshotTickMs']
    counts=snapshot['countsByStage']
    witnesses=snapshot['failureWitnessesV1']
    view=dict(ordinal=ordinal,comparison='initial',delta=None,
              scope='Same writer, separate IO snapshots. Stage observations, not lost rows, '
                    'unique incidents, queue failures or rotation errors.')
    if witnesses['state'] not in ('reported','no-recorded-failures'):
        return dict(view,comparison='witness-unavailable'),{}
    def endpoint(which):
        value=witnesses.get(which)
        return (value['tickMs'],value['stage']) if value else None
    first,last=endpoint('first'),endpoint('last')
    old=seen.get(key)
    if old:
        prior,at,before,original,latest=old
        if ordinal<=prior:
            return dict(view,comparison='repeat-or-older'),{}
        if tick<=at:
            return dict(view,comparison='clock-not-advancing'),{}
        if before is None:
            return dict(view,comparison='saturated'),{}
        if any(counts[k]<v for k,v in before.items()):
            return dict(view,comparison='counter-regression'),{}
    if snapshot['counterSaturated']:
        return dict(view,comparison='saturated'),{key:(ordinal,tick,None,None,None)}
    if old:
        delta={k:v-before[k] for k,v in counts.items()}
        added=sum(delta.values())
        # Witnesses are taken under the IO lock. Equal ticks may represent
        # distinct failures; only counters can establish multiplicity.
        if ((original and first!=original) or (not added and latest!=last)
                or (added and (not last or last[0]<at or not delta[last[1]]))
                or (added and not original and first[0]<at)):
            return dict(view,comparison='witness-conflict'),{}
        view.update(comparison='later',previousOrdinal=prior,elapsedMs=tick-at,
                    additionalObservations=added,delta=delta)
    update={key:(ordinal,tick,dict(counts),first,last)}
    if 'rotation' in snapshot:
        view['rotationProgressV1'],rotation_update=_rotation_progress(snapshot,ordinal,writer,seen)
        update.update(rotation_update)
    _deck_fault_history(snapshot,ordinal,writer,seen,view,update)
    return view,update


def gyro_gate_observation(previous,due,off):
    # The off ordinal is a watermark, not a count. Native may publish
    # that ordinal after the preceding snapshot already counted it.
    result=dict(lastGateOffOrdinal=off,gyroStatusDueV1=due,
                scope='Same writer snapshots. No number of disabled admissions, gate transitions or failed writes inferred.')
    if due==(1<<53)-1 or (previous and previous[0]==(1<<53)-1):
        return dict(result,comparison='saturated')
    if previous is None:
        return dict(result,comparison='initial')
    prior,last=previous
    return dict(result,previousDue=prior,previousLastGateOffOrdinal=last,
                comparison='counter-regression' if due<prior else
                'ordinal-regression' if off<last else 'unchanged' if off==last else
                'previously-counted' if off<=prior else 'higher-than-previous-due')


def _reset_drain_interval(previous,current):
    # Both endpoints are queue-lock observations. Starts serialize with resets;
    # retirement can occur at any time. The same batch can span multiple resets.
    old_resets,old_hits,old_base,old_at,old_started,old_active=previous
    resets,hits,base,at,started,active=current
    count,affected,new=resets-old_resets,hits-old_hits,started-old_started
    if min(count,affected,new)<0:
        return dict(comparison='counter-regression')
    if active>old_active+new:
        return dict(comparison='active-without-start')
    if not count:
        if (hits,base,at)!=(old_hits,old_base,old_at):
            return dict(comparison='changed-without-reset')
    else:
        available=base-old_started
        if (affected>count or available<0 or at>old_active+available or
                (at and not affected) or (not at and affected==count) or
                (affected and not old_active+available) or
                (affected<count and at>available)):
            return dict(comparison='inconsistent-reset-bound')
    # Any reset that saw no active batch cuts all continuity with the old
    # snapshot, even if the last reset saw newly started batches.
    maximum=0 if affected<count else min(old_active,active)
    if count:
        maximum=min(maximum,at)
    minimum=max(0,active-new)
    if minimum>maximum:
        return dict(comparison='inconsistent-retirement-bound')
    return dict(comparison='later',delta=dict(resets=count,resetsWithActive=affected,
                batchesStarted=new,batchesRetired=old_active+new-active),
                priorStillActiveMin=minimum,priorStillActiveMax=maximum)


def _reset_drain_progress(snapshot,key,ordinal,tick,seen,update,progress):
    group=(*key,'resetDrainV1')
    previous=seen.get(group)
    obs=snapshot['resetDrainV1']
    current=(snapshot['queueStartupResetV1']['resets'],obs['resetsWithActive'],
             obs['lastResetStarted'],obs['lastResetActive'],snapshot['drainBatchesStarted'],
             snapshot['activeDrainBatches'])
    parent=progress['queueStartupResetV1']['comparison']
    if parent not in ('initial','later') or progress['comparison']=='saturated':
        window=dict(comparison='saturated' if progress['comparison']=='saturated' else parent)
    elif previous is None:
        window=dict(comparison='initial')
    else:
        start,at,baseline=previous
        window=_reset_drain_interval(baseline,current)
        window.update(previousOrdinal=start,elapsedMs=tick-at)
    if window['comparison'] in ('initial','later'):
        update[group]=(ordinal,tick,current)
    window.setdefault('delta',None)
    window['scope']=('Same writer, last accepted reset/drain pair. Bounds refer to batches active at the '
                     'previous snapshot. Retired is not a count of successful writes or completed rows.')
    progress['resetDrainIntervalV1']=window


def _queue_file_interval(pair,key,ordinal,seen,update,progress):
    if pair.get('state') not in ('same-reset','later-queue-reset','queue-only','no-resets'):
        return
    marker=(*key,'queueFileResetV1')
    prev=seen.get(marker)
    view=progress['queueFileResetIntervalV1']=dict(comparison='initial',delta=None,
        scope='Same writer, IO-to-IO and queue-to-queue separately. A queue lead is not a lost reset.')
    current=(pair['ioTick'],pair['queueTick'],pair['queueResets'],pair['fileAttempts'],
             pair['fileFailures'],pair.get('fileQueueOrdinal',0),pair.get('lastFileOk'))
    if prev:
        prior,(at,cut,queues,attempts,failed,linked,ok)=prev
        view['previousOrdinal']=prior
        io_tick,queue_tick,q,n,f,k,last_ok=current
        if io_tick<=at or queue_tick<=cut:
            view['comparison']='clock-not-advancing'
            return
        if q<queues or n<attempts or f<failed or k<linked:
            view['comparison']='counter-regression'
            return
        if ((n==attempts and (k!=linked or last_ok!=ok or f!=failed)) or
                (n>attempts and (k==linked or f-failed>n-attempts or
                 (last_ok and f-failed==n-attempts) or (not last_ok and f==failed)))):
            view['comparison']='inconsistent-file-outcome'
            return
        view.update(comparison='later',ioGapMs=io_tick-at,queueGapMs=queue_tick-cut,
                    delta=dict(queueResets=q-queues,fileAttempts=n-attempts,fileFailures=f-failed))
    update[marker]=(ordinal,current)


def _detail_progress(snapshot,key,ordinal,tick,seen,update):
    # Three independently published high-water marks. A queue or append
    # can catch up without a new admission. Never subtract their ordinals.
    result={}
    for label,field in (('decision','gyroDetailDecisionV1'),('queued','gyroLastDetailQueuedV1'),
                        ('append','gyroDetailAppendV1')):
        if field not in snapshot:
            continue
        value=snapshot[field]
        n,outcome=(value,None) if label=='queued' else value
        marker=(*key,field)
        prior=seen.get(marker)
        cell=result[label]=dict(comparison='initial',admission=n)
        if outcome is not None:
            cell['outcome']=outcome
        if prior is not None:
            prev,at,old,old_outcome=prior
            cell.update(previousOrdinal=prev,previousAdmission=old,elapsedMs=tick-at)
            if old_outcome is not None:
                cell['previousOutcome']=old_outcome
            if n<old:
                cell['comparison']='ordinal-regression'
                continue
            if n==old and outcome!=old_outcome:
                cell['comparison']='changed-outcome'
                continue
            cell['comparison']='advanced' if n>old else 'unchanged'
        update[marker]=ordinal,tick,n,outcome
    return result


def _drain_tail_interval(before,after,progress,left,right):
    # Caller verified the same PID and birth and increasing export order.
    packing=progress.get('neptunePackingV1',{})
    if (progress.get('comparison')!='later' or packing.get('comparison')!='later' or
            any('neptuneTailCopiesV1' not in q for q in (before,after)) or
            any(v.get('state')!='reported' for v in (left,right))):
        return None
    bins={str(n):right['byCopies'].get(str(n),0)-left['byCopies'].get(str(n),0)
          for n in range(1,17)}
    if min(bins.values())<0:
        return dict(comparison='counter-regression')
    tails=sum(bins.values())
    offers=sum(int(k)*v for k,v in bins.items())
    if tails>min(progress['delta']['drainBatchesStarted'],progress['delta']['rowsTakenByDrains']):
        return dict(comparison='inconsistent')
    if tails:
        slots=packing['delta']['queuedSlots']
        prior=before['neptuneTailCopiesV1']
        current=after['neptuneTailCopiesV1']
        bounds=packing['foldOriginsV1']
        # At most one newly detached tail may predate the first snapshot.
        # A final resident slot after a drain must itself be a new slot.
        def fits(carried):
            count=tails-int(bool(carried))+int(bool(current))
            folds=offers-tails-max(0,carried-1)+max(0,current-1)
            low,high=bounds['newSlotsMin'],bounds['newSlotsMax']
            if carried:
                if not prior or not bounds['priorTailMin']<=carried-prior<=bounds['priorTailMax']:
                    return False
                low=high=packing['delta']['foldedOffers']-(carried-prior)
            return count<=slots and folds<=high and folds+15*(slots-count)>=low
        if not fits(0) and not any(fits(int(k)) for k,v in bins.items() if v):
            return dict(comparison='inconsistent')
    return dict(comparison='later',elapsedMs=progress['elapsedMs'],tails=tails,offers=offers,
                byCopies={k:v for k,v in bins.items() if v},
                scope='Only final Neptune slots of batches detached between queue snapshots. '
                      'Offers include prior tail copies, not new offers, file writes or device samples.')


def _single_row_bounds(starts,rows,notice_limit,capacity):
    # A zero-row start requires at least one transferred eviction. For N
    # nonempty batches, each non-singleton absorbs 1..capacity-1 extra rows.
    low=max(starts-notice_limit,(rows+capacity-1)//capacity)
    high=min(starts,rows)
    if low>high:
        return dict(state='inconsistent')
    multi=0 if capacity==1 else (rows-high+capacity-2)//(capacity-1)
    return dict(state='bounded',minimum=max(0,2*low-rows),maximum=high-multi)


def _drain_row_mix(before,snapshot,progress):
    prior=progress['previousOrdinal']
    def aligned(group):
        return (group.get('comparison')=='later' and group.get('previousOrdinal')==prior
                and group.get('elapsedMs')==progress['elapsedMs'])
    delta=progress['delta']
    starts,rows=delta['drainBatchesStarted'],delta['rowsTakenByDrains']
    batches=progress.get('evictionBatchesV1',{})
    affected=aligned(batches)
    limit=batches['delta']['affected'] if affected else delta['evictionsTakenByDrains']
    result=_single_row_bounds(starts,rows,limit,snapshot['capacityRows'])
    result.update(noticeBoundSource='affected-batches' if affected else 'evicted-slots',
                  rowsTaken=rows,scope='Bounds on starts taking one physical row, including any '
                  'notice. Not one offer, file write, device sample or completion.')
    balance=progress.get('slotBalanceV1',{})
    sources=balance.get('evictionSourcesV1',{})
    if result['state']!='bounded' or not all(aligned(g) for g in (balance,sources,
            progress.get('neptunePackingV1',{}),progress.get('queueClearV1',{}),
            progress.get('queueStartupResetV1',{}))):
        return result
    # Unclassified prior slots could drain; current slots and evictions
    # cannot. Count a known tail only once, even with multiple packed offers.
    def available(deck):
        key='neptuneSlots' if deck else 'otherSlots'
        def known(q,kind):
            tail=q.get('neptuneTailCopiesV1')
            return int(q['queuedRows']>0 and tail is not None and bool(tail)==kind)
        return (before['queuedRows']-known(before,not deck)+balance['delta'][key]
                -sources['delta'][key]-known(snapshot,deck))
    deck,other=available(True),available(False)
    if min(deck,other)<0 or deck+other<rows:
        result['neptuneV1']=dict(state='inconsistent')
    else:
        result['neptuneV1']=dict(state='bounded',minimum=max(0,result['minimum']-other),
            maximum=min(result['maximum'],deck),rowsMin=max(0,rows-other),rowsMax=min(rows,deck),
            scope='Neptune capture slots only; assumes no pending eviction counter wrap. '
                  'Other slots can include Deck diagnostics.')
    return result


def capture_queue_progress(snapshot, ordinal, writer, seen, *, gates=None):
    # Inputs have passed the caller's writer, operation, tick and counter checks.
    # Shared drain transfers are neither Neptune offers nor delivered rows.
    key = (*writer, 'capture-queue')
    tick = snapshot['snapshotTickMs']
    totals = {k:snapshot[k] for k in ('drainBatchesStarted','rowsTakenByDrains','evictionsTakenByDrains')}
    progress = dict(comparison='initial', ordinal=ordinal, delta=None)
    if 'resetDrainV1' in snapshot:
        progress['resetDrainBoundsV1']=reset_drain_bounds(snapshot)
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
            delta={k:v-before[k] for k,v in totals.items()}
            batches=delta['drainBatchesStarted']
            rows,evictions=delta['rowsTakenByDrains'],delta['evictionsTakenByDrains']
            # Batch.start records all three under the same queue lock. A
            # notice-only batch is legal, but a start with no transfer isn't.
            # Lifetime slack must not hide an impossible interval.
            if (rows>batches*snapshot['capacityRows'] or (not batches and evictions)
                    or batches>rows+evictions):
                progress['comparison']='inconsistent-drain-bound'
            elif snapshot['activeDrainBatches']>before['activeDrainBatches']+batches:
                progress['comparison']='active-without-start'
            else:
                progress.update(comparison='later',previousOrdinal=prior,elapsedMs=tick-at,delta=delta)
                # Unlike starts, active is a gauge. Its decrease need not
                # coincide with a new detach or a successful file write.
                previous,current=before['activeDrainBatches'],snapshot['activeDrainBatches']
                progress['drainRetirementV1']=dict(previousOrdinal=prior,elapsedMs=tick-at,
                    previousActive=previous,currentActive=current,batchesStarted=batches,
                    batchesRetired=previous+batches-current,
                    scope='Between queue snapshots, including previously active batches. '
                          'Not successful writes, delivered rows or reset attribution.')
    update = {}
    if progress['comparison'] in ('initial','later','saturated'):
        update[key] = (ordinal,tick,None if progress['comparison']=='saturated' else
                       dict(totals,activeDrainBatches=snapshot['activeDrainBatches'],
                            queuedRows=snapshot['queuedRows'],neptuneTailCopiesV1=snapshot.get('neptuneTailCopiesV1')))
    if update and progress['comparison']!='saturated' and gates:
        _queue_file_interval(gates.get('queueFileResetV1',{}),key,ordinal,seen,update,progress)
    # Optional group counters have independent saturation and can lag drain
    # start (a detached batch may finish after the next export). Never merge
    # their deltas with device input, eviction counts or stream failures.
    if update:
        for group in ('queueClearV1','queueStartupResetV1','drainFailuresV1','neptunePackingV1','gyroStatusDueV1'):
            if group not in snapshot:
                continue
            values = dict(admissions=snapshot[group]) if group=='gyroStatusDueV1' else snapshot[group]
            group_key = (*key,group)
            previous = seen.get(group_key)
            window = dict(comparison='initial',delta=None)
            progress[group] = window
            if group=='queueStartupResetV1':
                window['scope']=('Startup queue boundary only. Previously evicted slots are separate from '
                                 'queued rows; context slots are a subset. Not file reset or device loss.')
            if group=='gyroStatusDueV1':
                window['scope']=('Sensor-detail and one-second cadence admissions before gyro append. '
                                 'Queue times are not domain writer times. No rate, delivery or loss inferred.')
            if (any(value == 2**53-1 for value in values.values()) or
                    (previous is not None and previous[2] is None)):
                window['comparison'] = 'saturated'
                update[group_key] = (ordinal,tick,None)
            elif previous is not None:
                start, start_tick, baseline = previous[:3]
                if any(value < baseline[k] for k,value in values.items()):
                    window['comparison'] = 'counter-regression'
                else:
                    delta = {k:value-baseline[k] for k,value in values.items()}
                    if group=='queueStartupResetV1':
                        if (delta['queuedRowsRemoved']>delta['resets']*snapshot['capacityRows']
                                or delta['contextSlotsRemoved']>delta['queuedEvictionsRemoved']
                                or (delta['queuedEvictionsRemoved'] and not delta['resets'])):
                            window['comparison']='inconsistent-startup-bound'
                            continue
                    if group=='queueClearV1':
                        # Only a completed clear removes queued rows or pending
                        # evictions. Detached skips may still arrive independently.
                        if (delta['queuedRowsRemoved']>delta['clears']*snapshot['capacityRows'] or
                                (delta['queuedEvictionsRemoved'] and not delta['clears'])):
                            window['comparison']='inconsistent-clear-bound'
                            continue
                    # Only the pending tail can accept more copies across the snapshot.
                    # Its first offer may predate this interval, even with zero new slots.
                    if group == 'neptunePackingV1':
                        origins = neptune_fold_origins(previous,snapshot,delta)
                        if origins is None:
                            window['comparison'] = 'inconsistent-tail-bound'
                            continue
                        window['foldOriginsV1'] = origins
                        # When no slot was pushed even a newly full tail is old.
                        slots = delta['queuedSlots']
                        tail = (snapshot.get('neptuneTailCopiesV1') or 0) if slots else 0
                        window['newSlotBoundsV1'] = _neptune_slot_bounds(
                            slots,origins['newSlotsMin'],origins['newSlotsMax'],tail)
                    window.update(comparison='later',previousOrdinal=start,elapsedMs=tick-start_tick,
                                  delta=delta)
            if window['comparison'] in ('initial','later'):
                update[group_key] = (ordinal,tick,values.copy())
                if group == 'neptunePackingV1':
                    tail = snapshot.get('neptuneTailCopiesV1') if snapshot['queuedRows'] and values['queuedSlots'] else 0
                    update[group_key] += (tail,_neptune_tail_context(snapshot))
        if ('gyroDetailDecisionV1' in snapshot and progress['comparison']!='saturated'
                and progress['gyroStatusDueV1']['comparison'] in ('initial','later')):
            progress['detailProgressV1']=_detail_progress(snapshot,key,ordinal,tick,seen,update)
        if 'resetDrainV1' in snapshot:
            _reset_drain_progress(snapshot,key,ordinal,tick,seen,update,progress)
        if ('gyroLastGateOffOrdinalV1' in snapshot and
                progress['gyroStatusDueV1']['comparison'] in ('initial','later','saturated')):
            marker=(*key,'gyroGateObservationV1')
            prev=seen.get(marker)
            values=snapshot['gyroStatusDueV1'],snapshot['gyroLastGateOffOrdinalV1']
            observation=gyro_gate_observation(prev[2] if prev else None,*values)
            if progress['gyroStatusDueV1']['comparison']=='saturated':
                observation['comparison']='saturated'
            if prev:
                observation.update(previousOrdinal=prev[0],elapsedMs=tick-prev[1])
            if observation['comparison'] not in ('ordinal-regression','counter-regression','saturated'):
                update[marker]=(ordinal,tick,values)
            progress['gyroGateObservationV1']=observation
    # The optional subset and its parent must span the same two snapshots.
    # Missing fields and rejected intervals do not advance the subset baseline.
    def subset(group,slots,total,operations,slot_name,total_name,bound,scope,parent_state=None):
        group_key=(*key,group)
        prev=seen.get(group_key)
        window=progress[group]=dict(comparison='initial',delta=None,scope=scope)
        if total==2**53-1 or parent_state=='saturated' or (prev is not None and prev[2] is None):
            window['comparison']='saturated'
            update[group_key]=(ordinal,tick,None)
        elif parent_state not in (None,'initial','later'):
            window['comparison']=parent_state
        elif prev is not None:
            prior,at,(old_slots,old_total,old_operations)=prev
            change,all_change=slots-old_slots,total-old_total
            if change<0 or all_change<0 or operations<old_operations:
                window['comparison']='counter-regression'
            elif change>all_change or (all_change and operations==old_operations<2**53-1):
                window['comparison']=bound
            else:
                window.update(comparison='later',previousOrdinal=prior,elapsedMs=tick-at,
                              delta={slot_name:change,total_name:all_change})
        if window['comparison'] in ('initial','later'):
            update[group_key]=(ordinal,tick,(slots,total,operations))

    if update and 'drainFailuresV1' in snapshot:
        _settled_drain_progress(snapshot,key,ordinal,tick,seen,update,progress)
    if update:
        _capture_slot_balance(snapshot,key,ordinal,tick,seen,update,progress)
    if update and 'neptuneEvictedFoldsV1' in snapshot:
        _evicted_fold_progress(snapshot,key,ordinal,tick,seen,update,progress)
    # Keep the independent fold-transfer verdict above, including conflicts.
    if update:
        # Individually plausible packing counters can still claim more new
        # Neptune slots than physical pushes. Do not publish their bounds or
        # advance the packing watermark through that contradiction.
        if progress.get('slotBalanceV1',{}).get('comparison')=='inconsistent-slot-balance':
            progress['neptunePackingV1']=dict(comparison='inconsistent-slot-balance',delta=None)
            update.pop((*key,'neptunePackingV1'),None)
    if update and 'evictionBatchesV1' in snapshot:
        group_key=(*key,'evictionBatchesV1')
        previous=seen.get(group_key)
        batch=snapshot['evictionBatchesV1']
        current=(totals['drainBatchesStarted'],batch['affected'],totals['evictionsTakenByDrains'],batch['peakSlots'])
        window=dict(comparison='initial',delta=None)
        if progress['comparison']=='saturated' or (previous is not None and previous[2] is None):
            window['comparison']='saturated'
            update[group_key]=(ordinal,tick,None)
        elif previous is not None:
            start,start_tick,baseline=previous
            window=_eviction_batch_interval(baseline,current)
            if window['comparison']=='later':
                window.update(previousOrdinal=start,elapsedMs=tick-start_tick)
        if window['comparison'] in ('initial','later'):
            update[group_key]=(ordinal,tick,current)
        window['scope']=('Same writer, two queue snapshots. Affected drains are a subset of starts, '
                         'not a rate or lost inputs. Peak bounds cover affected drains only; no peak '
                         'when none occurred. No pending or cleared-before-drain slots.')
        progress['evictionBatchesV1']=window
    if update and 'evictionNoticeFailuresV1' in snapshot:
        _settled_notice_progress(snapshot,key,ordinal,tick,seen,update,progress)
    if update and 'contextEvictionsV1' in snapshot:
        subset('contextEvictionsV1',snapshot['contextEvictionsV1']['drainedSlots'],
               totals['evictionsTakenByDrains'],totals['drainBatchesStarted'],
               'drainedSlots','evictionsTakenByDrains','inconsistent-drain-bound',
               'Cumulative context slots taken by drains, a subset of all transferred evictions. '
               'Not pending slots, notice counts, newly lost packets or completed writes.')
    if update and 'contextEvictionsClearedV1' in snapshot:
        clear=snapshot['queueClearV1']
        subset('contextEvictionsClearedV1',snapshot['contextEvictionsClearedV1'],
               clear['queuedEvictionsRemoved'],clear['clears'],
               'clearedSlots','queuedEvictionsRemoved','inconsistent-clear-bound',
               'Previously evicted configuration slots removed by clear, a subset of queuedEvictionsRemoved. '
               'Not rows still queued at clear, drain transfers or device loss.',
               progress['queueClearV1']['comparison'])
    # Both parent counters must refer to the exact previous observation.
    # Never bridge a missing histogram using a shorter packing interval.
    if update and 'neptuneDrainTailsV1' in snapshot and 'neptuneTailCopiesV1' in snapshot:
        packing=progress.get('neptunePackingV1',{})
        group_key=(*key,'neptuneDrainTailsV1')
        previous=seen.get(group_key)
        right=neptune_drain_tails(snapshot['neptuneDrainTailsV1'],snapshot)
        if right['state']=='reported' and packing.get('comparison') in ('initial','later'):
            interval=None
            if (previous and previous[0]==progress.get('previousOrdinal')==packing.get('previousOrdinal')
                    and progress.get('elapsedMs')==packing.get('elapsedMs')):
                interval=_drain_tail_interval(previous[1],snapshot,progress,previous[2],right)
                if interval:
                    progress['neptuneDrainIntervalV1']=dict(interval,previousOrdinal=previous[0])
            if not interval or interval['comparison']=='later':
                update[group_key]=(ordinal,dict(neptuneTailCopiesV1=snapshot['neptuneTailCopiesV1']),right)
    if progress['comparison']=='later':
        progress['drainSingleRowV1']=_drain_row_mix(before,snapshot,progress)
    return progress, update


def monitor_file_window(evidence, ordinal, start, writer, previous):
    # Caller supplies validated counters and a PID + process birth. Keep the
    # last accepted baseline across duplicate, out-of-order or regressing inputs.
    counters = {k:evidence[k] for k in ('fileFailures','written','rotations','accepted','droppedIo','droppedGate')
                if k in evidence}
    window = dict(comparison='initial',ordinal=ordinal,delta=None,exportOverlapProven=False)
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
            return window
        if start <= at or any(counters[k]<old[k] for k in common):
            window['comparison'] = 'clock-or-counter-regression'
            return window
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
                        capture = join.get('captureCall')
                        if capture and capture['beginTick'] < t < capture['endTick']:
                            window.setdefault('priorCaptureCall', {})[k] = dict(
                                msIntoCall=t-capture['beginTick'], msBeforeReturn=capture['endTick']-t,
                                childHandleProven=False)
    previous[writer] = ordinal,start,counters,evidence.get('reportJoinWindow')
    return window


def export_operation_record(carrier):
    """Validate this carrier only; a token never authenticates or pairs exports."""
    carrier = carrier if isinstance(carrier, dict) else {}
    value = carrier.get('exportOperation')
    state = ('missing' if 'exportOperation' not in carrier else 'null' if value is None else
             'object' if isinstance(value, dict) else 'invalid-type')
    result = {'state': state, 'reported': {}, 'fieldIssues': [],
              'operationRowsJoined': False, 'currentExportOrIpcDeliveryProven': False}
    if state != 'object':return result
    if type(value.get('schema')) is not int or value['schema'] != 1:
        result['state'] = 'unsupported';return result
    def decimal(v, positive=False):
        return (isinstance(v, str) and 0 < len(v) <= 20 and v.isascii() and v.isdecimal() and
                str(int(v)) == v and (0 < int(v) if positive else 0 <= int(v)) and int(v) < (1 << 64))
    specs = (
        ('schema', lambda v: type(v) is int and v == 1),
        ('id', lambda v: isinstance(v, str) and 0 < len(v) <= 80),
        ('writerPid', lambda v: type(v) is int and 0 < v < (1 << 32)),
        ('writerProcessCreation100ns', lambda v: v is None or decimal(v, True)),
        ('ordinal', lambda v: decimal(v, True)),
        ('startedTickMs', decimal),
        ('scope', lambda v: v == 'admitted-ordinary-log-export;diagnostic-correlation-only'))
    for key, valid in specs:
        if key not in value:result['fieldIssues'].append(key + ':missing')
        elif not valid(value[key]):result['fieldIssues'].append(key + ':invalid-type-range-or-value')
        else:result['reported'][key] = value[key]
    if result['fieldIssues']:
        result['state'] = 'invalid-fields';return result
    fields = result['reported']
    if fields['id'] != f"{fields['writerPid']}-{fields['startedTickMs']}-{fields['ordinal']}":
        result['state'] = 'contradictory';result['fieldIssues'].append('id:component-mismatch');return result
    result['state'] = 'reported-process-operation' if fields['writerProcessCreation100ns'] is not None else 'reported-pid-operation;birth-unknown'
    return result


EXPORT_MANIFEST_NAME = 'YeManCC-export-manifest.txt'


def unique_export_member(entries,name):
    # ZipInfo.filename may be normalized or truncated. Neither a spelling
    # alias nor a collision on Windows can establish the export identity.
    folded=name.casefold()
    matches=[i for i in entries if i.filename.casefold()==folded]
    return len(matches)==1 and matches[0].orig_filename==name and matches[0].filename==name


def _reader_manifest_export_operation(archive, manifest_index_entry, *, require_index_entry):
    manifests = [info for info in archive.infolist() if info.filename == EXPORT_MANIFEST_NAME]
    if not manifests:
        return 'manifest-missing', None
    if not unique_export_member(archive.infolist(),EXPORT_MANIFEST_NAME):
        return 'manifest-member-ambiguous', None
    if manifests[0].file_size > 8 * 1024 * 1024:
        return 'manifest-byte-budget-exceeded', None
    if require_index_entry and manifest_index_entry is None:
        return 'manifest-index-entry-missing', None
    try:
        info = manifests[0]
        raw = checked_zip_member_bytes(info, archive.read(info))
    except ZIP_READ_ERRORS:
        return 'manifest-read-failed', None
    if manifest_index_entry is not None and (
            len(raw) != manifest_index_entry['bytes'] or
            hashlib.sha256(raw).hexdigest() != manifest_index_entry['sha256']):
        return 'manifest-index-mismatch', None
    return manifest_operation_from_bytes(raw)


def manifest_operation_from_bytes(raw):
    # The caller has selected a unique member, checked its byte length and
    # CRC, and verified any independent index entry. Parse that same buffer.
    if len(raw)>8*1024*1024:
        return 'manifest-byte-budget-exceeded', None
    try:
        pairs = re.findall(r'^([\w.-]+)=(.*)$', raw.decode('utf-8-sig'), re.M)
        operations = [value.strip() for key, value in pairs if key == 'exportOperation']
        pids = [value.strip() for key, value in pairs if key == 'processId']
        if len(operations) > 1 or len(pids) > 1:
            return 'manifest-fields-ambiguous', None
        if not operations or not pids:
            return 'manifest-fields-missing', None
        if len(operations[0]) > 4096:
            return 'manifest-operation-byte-budget-exceeded', None
        operation = export_operation_record({'exportOperation': evidence_json_loads(operations[0])})
    except (ValueError, UnicodeError):
        return 'manifest-fields-invalid', None
    reported = operation['reported']
    if operation['state'] == 'reported-pid-operation;birth-unknown':
        return 'manifest-writer-birth-unreported', None
    if operation['state'] != 'reported-process-operation':
        return 'manifest-operation-invalid', None
    if str(reported['writerPid']) != pids[0]:
        return 'manifest-writer-pid-conflict', None
    return 'manifest-operation-selected', reported


_STEAM_GAME_LINK_LIFECYCLE_STATES = {
    ('linked', 'exact-original-linked', True): 'linked',
    ('degraded', 'transport-unavailable', False): 'transport-unavailable',
    ('closed', 'game-exited', False): 'game-exited',
}


def steam_game_link_lifecycle_state(phase, reason, linked):
    if isinstance(phase, str) and isinstance(reason, str) and type(linked) is bool:
        return _STEAM_GAME_LINK_LIFECYCLE_STATES.get((phase, reason, linked))
    return None


def steam_game_link_binding_key(row):
    original = row.get('originalGame')
    pid = original.get('pid') if isinstance(original, dict) else None
    serial, epoch, appid = (row.get(key) for key in ('linkSerial', 'configEpoch', 'appid'))
    if (all(isinstance(value, str) and re.fullmatch(r'[1-9][0-9]{0,19}', value) and
            int(value) < 1 << 64 for value in (serial, epoch)) and
            all(type(value) is int and 0 < value <= 0xffffffff for value in (pid, appid))):
        return serial, epoch, pid, appid
    return None


_STEAM_BINDING_FIELDS = ('linkSerial', 'configEpoch', 'originalGamePid', 'appid')
_STEAM_BINDING_GROUP_LIMIT = 12
_STEAM_ORIGINAL_INSTANCE_LIMIT = 128
_STEAM_LINKED_RECEIPT_LINE_LIMIT = 256


def _steam_original_instance(row):
    original = row.get('originalGame')
    if not isinstance(original, dict):
        return None, None
    pid, birth = original.get('pid'), original.get('created')
    if type(pid) is not int or not 0 < pid < 1 << 32:
        return None, None
    if not isinstance(birth, str) or not re.fullmatch(r'[1-9][0-9]{0,19}', birth) or int(birth) >= 1 << 64:
        birth = None
    return pid, birth


def _steam_instance_relation(pid, birth, target_pid, target_birth):
    return ('original-pid-unavailable' if pid is None else
            'different-pid' if pid != target_pid else
            'same-pid-birth-unavailable' if birth is None or target_birth == '0' else
            'same-instance' if birth == target_birth else 'same-pid-different-birth')


def _steam_snapshot_instance_comparison(snapshot, groups, omitted):
    counts, witnesses = collections.Counter(), {}
    if snapshot['state'] != 'reported':
        state = 'snapshot-unavailable'
    elif not snapshot['reportedTargetSelected']:
        state = 'snapshot-reports-no-selected-target'
    else:
        state = 'compared-retained-rows' if groups else 'no-comparable-retained-rows'
        target_pid = snapshot['reportedTargetPid']
        target_birth = snapshot['reportedTargetProcessCreation100ns']
        for (pid, birth), (rows, witness) in groups.items():
            kind = _steam_instance_relation(pid, birth, target_pid, target_birth)
            counts[kind] += rows
            witnesses.setdefault(kind, witness)
    return dict(state=state, snapshotSha256=snapshot.get('memberSha256'),
        rowsByIdentityComparison=dict(counts), examplesByIdentityComparison=witnesses,
        retainedLifecycleRowsIndexed=sum(rows for rows, _ in groups.values()),
        rowsBeyondIdentityLimit=omitted, identityLimit=_STEAM_ORIGINAL_INSTANCE_LIMIT,
        scope='same PID and nonzero creation time identify the reported original process only; '
              'retained export-writer lifecycle rows are historical, not the snapshot writer or link at export')


class _SteamLinkedReceiptLines:
    def __init__(self):
        self.lines = {}
        self.copies = self.omitted = self.without_binding = 0

    def observe(self, row, witness, member_sha):
        binding = steam_game_link_binding_key(row)
        if binding is None:
            self.without_binding += 1
            return
        digest = witness['rawLineSha256']
        if digest in self.lines:
            self.copies += 1
        elif len(self.lines) >= _STEAM_LINKED_RECEIPT_LINE_LIMIT:
            self.omitted += 1
        else:
            _, birth = _steam_original_instance(row)
            serial, epoch, pid, appid = binding
            self.lines[digest] = dict(memberSha256=member_sha, **{key: witness[key] for key in (
                'entry', 'archiveEntryOccurrence', 'line', 'byteOffset', 'byteLength', 'rawLineSha256',
                'observedAtTick', 'classification')}, writerPid=row['pid'],
                writerProcessCreation100ns=row['writerProcessCreation100ns'], originalGamePid=pid,
                originalGameCreation100ns=birth, appid=appid, linkSerial=serial, configEpoch=epoch)

    def summary(self, snapshot):
        counts, first = collections.Counter(), {}
        if snapshot['state'] != 'reported':
            state = 'snapshot-unavailable'
        elif not snapshot['reportedTargetSelected']:
            state = 'snapshot-reports-no-selected-target'
        else:
            state = 'compared-retained-receipts' if self.lines else 'no-qualified-retained-receipt'
            for witness in self.lines.values():
                kind = _steam_instance_relation(witness['originalGamePid'], witness['originalGameCreation100ns'],
                    snapshot['reportedTargetPid'], snapshot['reportedTargetProcessCreation100ns'])
                counts[kind] += 1
                first.setdefault(kind, witness)
        return dict(state=state, snapshotSha256=snapshot.get('memberSha256'), retainedDistinctLines=len(self.lines),
            duplicateIndexedRowCopies=self.copies, rowCopiesBeyondLineLimit=self.omitted,
            rowsWithoutBindingKey=self.without_binding, lineLimit=_STEAM_LINKED_RECEIPT_LINE_LIMIT,
            distinctLinesByIdentityComparison=dict(counts), firstLineByIdentityComparison=first,
            scope='Timed explicit state receipts reporting linked for the exact export writer; per ZIP, indexed raw lines '
                  'are deduplicated by SHA-256 including line endings. Simultaneity with the independent target snapshot '
                  'is not established. A match does not establish binding at export or game input.')


_STEAM_SELECTION_UNAVAILABLE_STAGES = frozenset((
    'selection-unavailable',
    'selection-qualified-no-game', 'selection-cached-empty',
    'selection-observation-pending', 'selection-observation-unavailable',
    'selection-cache-rejected', 'selection-power-not-ready',
    'selection-cache-identity-incomplete', 'selection-cache-rules-epoch-unverified',
    'selection-cache-power-generation-unverified', 'selection-cache-current-observation-incomplete',
    'selection-cache-current-identity-differs',
    'selection-shutting-down',
))

_STEAM_GAME_LINK_BINDING_STAGES_V1 = _STEAM_SELECTION_UNAVAILABLE_STAGES | frozenset((
    'client-unavailable', 'session-unavailable', 'window-unavailable',
    'window-no-eligible-candidate', 'window-candidate-rejected',
    'window-enumeration-incomplete', 'window-lookup-owned-candidates-filtered',
    'window-lookup-background-monitor', 'window-lookup-tool-style',
    'window-lookup-cloaked', 'window-lookup-rect-unavailable-or-empty',
    'window-lookup-mixed-filters',
    'window-invalid-or-self', 'window-owner-not-confirmed', 'window-background-monitor',
    'window-tool-style', 'window-cloaked', 'window-rect-unavailable-or-empty',
    'association-unavailable', 'selection-changed', 'revoked-original', 'revocation-capacity',
    'association-tracker-incomplete', 'association-target-not-tracked',
    'association-game-id-unavailable', 'association-original-evidence-unavailable',
    'client-pin-unavailable', 'game-pin-unavailable', 'tracker-unavailable', 'original-association-unavailable',
    'pre-bind-tracker-incomplete', 'pre-bind-target-not-tracked', 'pre-bind-game-id-unavailable',
    'client-changed', 'config-changed', 'power-not-ready', 'begin-refused', 'binding-started',
))


def steam_selection_read_checkpoint_classification(stage_class, stage, checkpoint):
    if not isinstance(checkpoint, str):
        return 'invalid-checkpoint-type'
    if checkpoint not in ('before-client-discovery', 'after-client-discovery'):
        return 'unknown-checkpoint'
    if stage_class != 'accepted':
        return 'binding-stage-not-qualified'
    if (not isinstance(stage, str) or stage not in _STEAM_SELECTION_UNAVAILABLE_STAGES or
            (checkpoint == 'after-client-discovery' and stage == 'selection-qualified-no-game')):
        return 'checkpoint-stage-incompatible'
    return 'accepted'


def steam_missing_binding_stage_marker(row, qualified):
    if not qualified:
        return 'unverified-projection'
    if 'logDetailOmitted' not in row:
        return 'no-detail-omission-marker'
    return ('reported-projection-byte-budget' if row['logDetailOmitted'] == 'steam-log-byte-budget' else
            'unrecognized-detail-omission-marker')


def steam_game_link_stage_classification(row, qualified):
    if 'bindingStageV1' not in row:
        return 'not-reported'
    if not qualified:
        return 'unverified-projection'
    stage = row['bindingStageV1']
    if not isinstance(stage, str) or stage not in _STEAM_GAME_LINK_BINDING_STAGES_V1:
        return 'unknown-stage'
    return 'inconsistent-state' if _steam_stage_state_mismatches(row, stage) else 'accepted'


def _steam_rejected_stage_detail(row, classification):
    stage = row['bindingStageV1']
    if classification == 'unverified-projection':
        return [field for field, matches in (
            ('logProjection', row.get('logProjection') == 'steam-original-target-diagnostic-v1'),
            ('schemaVersion', type(row.get('schemaVersion')) is int and row['schemaVersion'] == 1),
        ) if not matches]
    if classification == 'unknown-stage':
        return ['unrecognized-stage-label' if isinstance(stage, str) else 'non-string-stage']
    return _steam_stage_state_mismatches(row, stage)


def _steam_stage_state_mismatches(row, stage):
    starting = stage == 'binding-started'
    checks = [('phase', row.get('phase') == ('binding' if starting else 'idle')),
              ('linked', row.get('linked') is False), ('active', row.get('active') is starting)]
    if not starting:
        checks.append(('reason', row.get('reason') == 'waiting-unique-original-instance'))
    return [field for field, matches in checks if not matches]


def steam_game_link_reported_state(*, waiting, linked, discovery):
    if waiting:
        return ('client-bound-game-instance-not-bound' if discovery == 'bound' else
                'waiting-for-original-game-instance')
    return 'reported-linked' if linked is True else 'other-or-unverified'


def steam_startup_no_game_stage_relation(waiting, discovery, stage_class, stage):
    if not waiting or discovery != 'skipped-qualified-no-game':
        return None
    if stage_class != 'accepted':
        return 'startup-outcome-without-qualified-binding-stage'
    return ('same-row-binding-stage-reports-qualified-no-game' if stage == 'selection-qualified-no-game' else
            'same-row-binding-stage-reports-other-stage')


_STEAM_CLIENT_DISCOVERY_OUTCOMES = (
    'bound', 'skipped-qualified-no-game', 'skipped-selection-unavailable',
    'session-unavailable', 'read-or-current-refused', 'account-unavailable',
)


_STEAM_STARTUP_REJECTION_REASONS = frozenset({
    'source-row-identity-unqualified', 'source-lifetime-row-not-unique', 'process-open-failed',
    'live-process-object-unavailable', 'source-path-decode-failed', 'process-session-mismatch',
    'process-birth-outside-launch-window', 'process-no-longer-live', 'process-image-mismatch',
    'source-binding-mismatch',
})


def steam_startup_first_rejection(capture, *, qualified):
    if not isinstance(capture, dict) or 'firstRejectedRow' not in capture:
        return 'not-reported', None
    if not qualified:
        return 'unverified-projection', None
    fields = capture['firstRejectedRow']
    if not isinstance(fields, dict):
        return 'invalid-fields', None
    pid, reason, error = (fields.get(key) for key in ('pid', 'reason', 'openError'))
    if (type(pid) is not int or not 0 <= pid <= 0xffffffff or not isinstance(reason, str) or
            type(error) is not int or not 0 <= error <= 0xffffffff):
        return 'invalid-fields', None
    if reason not in _STEAM_STARTUP_REJECTION_REASONS:
        return 'unknown-reason', None
    return 'accepted', dict(rejectedPid=pid, rejectionReason=reason, openError=error)


def _native_game_target_snapshot(value):
    if not isinstance(value, dict) or value.get('identityPolicy') != 'ymcc-original-game-identity-v2':
        return dict(state='unsupported-shape')
    valid, pid, birth = (value.get(key) for key in ('valid', 'pid', 'processCreated'))
    observation = value.get('observationState')
    numbers = {key: value.get(key) for key in ('generation', 'identityGeneration', 'rulesEpoch')}
    if (type(valid) is not bool or type(pid) is not int or not 0 <= pid < 1 << 32 or
            not isinstance(birth, str) or not re.fullmatch(r'0|[1-9][0-9]{0,19}', birth) or int(birth) >= 1 << 64 or
            valid != (pid != 0) or (not valid and birth != '0') or
            observation not in ('complete', 'pending', 'unavailable') or
            any(type(number) is not int or not 0 <= number < 1 << 64 for number in numbers.values())):
        return dict(state='invalid-fields')
    return dict(state='reported', reportedObservationState=observation, reportedTargetSelected=valid,
                reportedTargetPid=pid, reportedTargetProcessCreation100ns=birth,
                **{key: str(number) for key, number in numbers.items()})


_GAME_TARGET_CHANGE_KEY_LIMIT = 128


_NATIVE_GAME_TARGET_KEY_FIELDS = ('reportedTargetSelected', 'reportedTargetPid',
    'reportedTargetProcessCreation100ns', 'reportedObservationState', 'identityGeneration', 'rulesEpoch')


_STEAM_CURRENT_MEMBER = 'steam-game-link-current.json'


def _steam_current_snapshot(value, operation):
    if (not isinstance(value, dict) or type(value.get('schemaVersion')) is not int or
            value['schemaVersion'] != 1 or value.get('implementation') != 'steam-running-link-v1' or
            value.get('readOnly') is not True or value.get('evidenceScope') != 'same-original-game-and-steam-running-link'):
        return dict(state='unrecognized-document')
    phase, linked, fresh = (value.get(key) for key in ('phase', 'linked', 'fresh'))
    if phase == 'not-started' and linked is False and 'snapshotAtTick' not in value:
        return dict(state='reported-not-started')
    if type(linked) is not bool or type(fresh) is not bool or not isinstance(phase, str) or not 0 < len(phase) <= 64:
        return dict(state='invalid-fields')
    snapshot, observed = (value.get(key) for key in ('snapshotAtTick', 'observedAtTick'))
    if type(snapshot) is not int or not 0 <= snapshot < 1 << 64:
        return dict(state='invalid-snapshot-tick')
    observation_valid = type(observed) is int and 0 <= observed <= snapshot
    delta = snapshot - int(operation['startedTickMs']) if operation is not None else None
    return dict(state='reported', reportedPhase=phase, reportedLinked=linked, reportedFresh=fresh,
        reportedSnapshotAtTick=str(snapshot),
        reportedObservedAtTick=str(observed) if observation_valid else None,
        observationAgeAtSnapshotMs=str(snapshot - observed) if observation_valid else None,
        snapshotMinusExportStartMs=str(delta) if delta is not None else None,
        exportOperationId=operation['id'] if operation else None)


_STEAM_SELECTION_RECHECK_REASONS = {
    'running-link-selected-identity-changed': 'after-association',
    'running-link-selected-final-check-refused': 'before-binding',
}
_STEAM_SELECTION_RECHECK_STAGES = frozenset(
    stage for stage in _STEAM_SELECTION_UNAVAILABLE_STAGES if stage.startswith('selection-cache-')
) | {'selection-changed'}

_STEAM_SELECTION_REFUSAL_STAGE = {
    'running-link-selected-target-unavailable': 'selection-unavailable',
    'running-link-selected-session-unavailable': 'session-unavailable',
    'running-link-selected-window-unavailable': 'window-',
    'running-link-selected-steam-association-unavailable': 'association-unavailable',
}

_STEAM_PRE_BIND_TRACKER_REFUSALS = {
    'tracker-unavailable': 'unspecified',
    'pre-bind-tracker-incomplete': 'tracker-incomplete',
    'pre-bind-target-not-tracked': 'target-not-tracked',
    'pre-bind-game-id-unavailable': 'game-id-unavailable',
    'original-association-unavailable': 'original-evidence-unavailable',
}


def _steam_current_selection(value):
    binding = value.get('binding')
    if binding is None:
        return dict(state='binding-absent')
    if (not isinstance(binding, dict) or binding.get('bindingPolicy') != 'ymcc-selected-instance-steam-join-v2' or
            binding.get('gameIdentitySource') != 'ymcc-unique-game-valve' or
            binding.get('selectionRead') != 'cached-observation'):
        return dict(state='binding-shape-unrecognized')
    reason = binding.get('reason')
    if not isinstance(reason, str) or reason not in _STEAM_SELECTION_REFUSAL_STAGE:
        reason = None
    if 'selection' not in binding:
        return dict(state='binding-selection-absent', reportedBindingReason=reason)
    selection = binding['selection']
    pid, birth = _steam_original_instance({'originalGame': selection})
    if birth is None:
        return dict(state='invalid-binding-selection', reportedBindingReason=reason)
    counters = {}
    for key in ('generation', 'identityGeneration', 'rulesEpoch'):
        number = selection.get(key)
        if isinstance(number, str) and re.fullmatch(r'0|[1-9][0-9]{0,19}', number) and int(number) < 1 << 64:
            counters[key] = number
    return dict(state='reported-selection', reportedBindingReason=reason, pid=pid, creation100ns=birth, **counters)


def _steam_window_receipt_selection_comparison(row, stage, snapshot_selection):
    # Original game fields describe a binding, not the candidate rejected by this gate.
    if 'binding' not in row:
        return 'receipt-selection-not-reported', {}
    binding = row['binding']
    selection = _steam_current_selection(row)
    if (selection['state'] != 'reported-selection' or
            selection['reportedBindingReason'] != 'running-link-selected-window-unavailable' or
            binding.get('stageV1') != stage):
        return 'receipt-selection-unqualified', {}
    identity = dict(selectedPid=selection['pid'], selectedCreation100ns=selection['creation100ns'])
    if snapshot_selection['state'] != 'reported-selection':
        return 'snapshot-selection-unavailable', identity
    return _steam_instance_relation(selection['pid'], selection['creation100ns'],
        snapshot_selection['pid'], snapshot_selection['creation100ns']), identity


def _steam_current_target_comparison(current, selection, target):
    result = dict(steamMemberSha256=current.get('memberSha256'), targetMemberSha256=target.get('memberSha256'),
        steamSnapshotState=current['state'], targetSnapshotState=target['state'], selection=selection,
        scope='Compares independently retained snapshot fields. Selection describes a cached discovery input. '
              'Snapshot writer, simultaneous state and game input remain unverified.')
    if current['state'] != 'reported':
        return dict(result, state='steam-snapshot-unavailable')
    if target['state'] != 'reported':
        return dict(result, state='target-snapshot-unavailable')
    if (selection['state'] == 'binding-selection-absent' and
            selection.get('reportedBindingReason') == 'running-link-selected-target-unavailable'):
        observation = target['reportedObservationState']
        selected = target['reportedTargetSelected']
        context = ('native-observation-' + observation if observation != 'complete' else
                   'native-reports-selection-steam-refused' if selected else 'native-complete-reports-no-selection')
        result['selectionRefusalCrossCheckV1'] = dict(state=context,
            reportedNativeObservationState=observation, reportedNativeTargetSelected=selected,
            scope='Independently retained snapshots; this does not establish simultaneous state, live game absence, '
                  'or why the Steam selection was refused.')
    if not target['reportedTargetSelected']:
        return dict(result, state='target-snapshot-reports-no-selection')
    if selection['state'] != 'reported-selection':
        return dict(result, state=selection['state'])
    if selection['pid'] != target['reportedTargetPid']:
        return dict(result, state='different-pid')
    if target['reportedTargetProcessCreation100ns'] == '0':
        return dict(result, state='target-creation-time-unavailable')
    if selection['creation100ns'] != target['reportedTargetProcessCreation100ns']:
        return dict(result, state='same-pid-different-creation-time')
    agreement = {key: ('unavailable' if key not in selection else 'equal' if selection[key] == target[key] else 'different')
                 for key in ('generation', 'identityGeneration', 'rulesEpoch')}
    return dict(result, state='same-reported-process-instance', reportedCounterAgreement=agreement)


_STEAM_TRACKER_READ_REASONS = {
    'admission': ('owner-not-current',),
    'game-scope': ('game-fact-scope-unavailable',),
    'fact-key': ('tracker-fact-key-unavailable',),
    'steam-scope': ('steam-instance-mismatch',),
    'claim': ('fresh-source-busy', 'claim-not-executable-or-owner-retired'),
    'process-lease': ('owner-retired-after-pin', 'process-lease-unavailable'),
    'observe-fresh': ('fresh-read-complete', 'fresh-read-incomplete'),
}

_STEAM_TRACKER_TAIL_REASONS = (
    'missing-or-not-regular-file', 'read-denied', 'size-unavailable', 'read-failed',
    'steam-source-context-changed', 'steam-source-identity-unavailable', 'steam-source-request-invalid',
    'steam-source-sequence-exhausted', 'read-exception',
)


def _steam_tracker_read_diagnostics(binding, *, partial_tail=False):
    log = binding.get('trackerLog')
    if not isinstance(log, dict):
        return None
    result = {}
    fresh = log.get('sharedFresh')
    if isinstance(fresh, dict):
        stage, reason = fresh.get('stage'), fresh.get('reason')
        if isinstance(stage, str) and reason in _STEAM_TRACKER_READ_REASONS.get(stage, ()):
            result['freshRead'] = dict(reportedStage=stage, reportedReason=reason)
    available, truncated = log.get('available'), log.get('truncated')
    if type(available) is bool and type(truncated) is bool:
        result['logTail'] = dict(reportedAvailable=available, reportedTruncated=truncated)
    elif partial_tail:
        tail = {key: value for key, value in (('reportedAvailable', available), ('reportedTruncated', truncated))
                if type(value) is bool}
        if tail:
            result['logTail'] = tail
    if partial_tail:
        source = {}
        reason, error = log.get('reason'), log.get('win32Error')
        if reason in _STEAM_TRACKER_TAIL_REASONS:
            source['reportedReason'] = reason
        if type(error) is int and 0 <= error < 1 << 32:
            source['reportedWin32Error'] = error
        if source:
            result['tailSourceV1'] = source
    status = binding.get('trackerStatus')
    if status in ('unknown', 'tracked', 'removed'):
        result['reportedTrackerStatus'] = status
    return result or None


_STEAM_WINDOW_REFUSAL_STAGES = {
    'window-unavailable': 'legacy-combined-window-refusal',
    'window-enumeration-incomplete': 'enumeration-incomplete',
    **dict.fromkeys((
        'window-no-eligible-candidate', 'window-lookup-owned-candidates-filtered',
        'window-lookup-background-monitor', 'window-lookup-tool-style', 'window-lookup-cloaked',
        'window-lookup-rect-unavailable-or-empty', 'window-lookup-mixed-filters',
    ), 'lookup-returned-no-eligible-candidate'),
    **dict.fromkeys((
        'window-candidate-rejected', 'window-invalid-or-self', 'window-owner-not-confirmed',
        'window-background-monitor', 'window-tool-style', 'window-cloaked', 'window-rect-unavailable-or-empty',
    ), 'candidate-recheck-refused'),
}


def _steam_window_refusal_state(stage):
    if not isinstance(stage, str) or stage not in _STEAM_GAME_LINK_BINDING_STAGES_V1:
        return None
    return _STEAM_WINDOW_REFUSAL_STAGES.get(stage)


def _steam_current_binding_diagnostics(value, selection):
    if 'reportedBindingReason' not in selection:
        result = dict(state=selection['state'])
        binding = value.get('binding')
        if isinstance(binding, dict) and 'selectionReadCheckpointV1' in binding:
            result['selectionReadCheckpointRejectionV1'] = 'snapshot-binding-context-unqualified'
        # The client refusal path writes only the stage. There is no game
        # binding selection yet, even if a selection hint gated the client read.
        if binding == {'stageV1': 'client-unavailable'}:
            stage = steam_game_link_stage_classification(
                dict(value, bindingStageV1='client-unavailable'), True)
            result['stageOnlyBindingV1'] = dict(stageClassification=stage,
                reportedStage='client-unavailable' if stage == 'accepted' else None)
        return result
    binding = value['binding']
    stage = steam_game_link_stage_classification(
        dict(value, bindingStageV1=binding['stageV1']) if 'stageV1' in binding else {},
        True)
    result = dict(state='reported-binding-diagnostics', stageClassification=stage,
                  reportedStage=binding['stageV1'] if stage == 'accepted' else None)
    reason = selection['reportedBindingReason']
    raw_reason = binding.get('reason')
    if isinstance(raw_reason, str) and raw_reason in _STEAM_SELECTION_RECHECK_REASONS:
        reason = raw_reason
        expected = 'selection-changed'
    else:
        expected = _STEAM_SELECTION_REFUSAL_STAGE.get(reason)
    if stage == 'accepted' and expected is not None:
        reported_stage = result['reportedStage']
        if expected == 'window-':
            agrees = _steam_window_refusal_state(reported_stage) is not None
        elif expected == 'selection-unavailable':
            agrees = reported_stage in _STEAM_SELECTION_UNAVAILABLE_STAGES
        elif expected == 'selection-changed':
            agrees = reported_stage in _STEAM_SELECTION_RECHECK_STAGES
        elif expected == 'association-unavailable':
            agrees = reported_stage.startswith('association-')
        else:
            agrees = reported_stage == expected
        result['reasonStageAgreementV1'] = dict(state='agrees' if agrees else 'conflicts',
                                               reportedBindingReason=reason, observedStage=reported_stage)
        if not agrees:
            result.update(stageClassification='binding-reason-conflict', reportedStage=None)
    if reason == 'running-link-selected-window-unavailable' and selection['state'] == 'reported-selection':
        window_stage = result['reportedStage']
        if result['stageClassification'] == 'not-reported':
            window_state = 'stage-not-reported'
        else:
            window_state = _steam_window_refusal_state(window_stage) or 'stage-unqualified'
        result['windowRefusalV1'] = dict(state=window_state, reportedStage=window_stage,
            scope='Reported refusal for the cached selected process only. Does not establish that the process had '
                  'no windows or that a reported filter was the root cause.')
    pre_bind_check = _STEAM_PRE_BIND_TRACKER_REFUSALS.get(result['reportedStage'])
    if 'selectionReadCheckpointV1' in binding:
        checkpoint = binding['selectionReadCheckpointV1']
        read_class = steam_selection_read_checkpoint_classification(
            result['stageClassification'], result['reportedStage'], checkpoint)
        if read_class == 'accepted':
            if reason == 'running-link-selected-target-unavailable' and selection['state'] == 'binding-selection-absent':
                result['selectionReadCheckpointV1'] = dict(reportedCheckpoint=checkpoint,
                    reportedStage=result['reportedStage'], scope='reported-selection-refusal-at-this-checkpoint-only')
            else:
                read_class = 'snapshot-binding-context-unqualified'
        if read_class != 'accepted':
            result['selectionReadCheckpointRejectionV1'] = read_class
    if reason == 'running-link-selected-target-unavailable':
        selection_stage = result['reportedStage']
        resolution = ('selection-context-conflicts' if selection['state'] != 'binding-selection-absent' else
                      'stage-not-reported' if result['stageClassification'] == 'not-reported' else
                      'stage-unqualified' if selection_stage is None else
                      'generic-selection-refusal' if selection_stage == 'selection-unavailable' else
                      'specific-selection-stage-reported')
        result['selectionRefusalV1'] = dict(state=resolution, reportedStage=selection_stage,
            checkpointState=('accepted' if 'selectionReadCheckpointV1' in result else
                             'rejected' if 'selectionReadCheckpointRejectionV1' in result else 'not-reported'),
            scope='Snapshot reports a cached selection refusal. A generic refusal does not establish no game; '
                  'a specific stage is reported evidence, not live game absence or a root cause.')
    if (pre_bind_check is not None and raw_reason == 'running-link-exact-instance-bound' and
            selection['state'] == 'reported-selection' and type(binding.get('acceptedCandidateCount')) is int and
            binding['acceptedCandidateCount'] == 1):
        result['preBindTrackerGateV1'] = dict(
            reportedInitialAssociation='candidate-accepted', reportedPreBindResult='refused',
            reportedCheck=pre_bind_check,
            scope='snapshot-reports-only;trackerLog-trackerStatus-and-nativePrimary-describe-initial-read')
        if pre_bind_check != 'unspecified':
            pre_bind_read = _steam_tracker_read_diagnostics(
                {'trackerLog': binding.get('preBindTrackerReadV1')}, partial_tail=True)
            if pre_bind_read is not None:
                result['preBindTrackerReadV1'] = dict(pre_bind_read, scope='reported-second-tracker-read-only')
    if reason != 'running-link-selected-steam-association-unavailable':
        return result
    tracker_read = _steam_tracker_read_diagnostics(binding)
    if tracker_read is not None:
        result['trackerReadV1'] = tracker_read
    primary = binding.get('nativePrimary')
    if not isinstance(primary, dict) or primary.get('source') != 'steam-local-native-procid-diagnostic':
        return dict(result, nativePrimary=dict(state='diagnostic-unavailable'))
    pid = primary.get('expectedPid')
    if type(pid) is not int or selection.get('pid') != pid:
        return dict(result, nativePrimary=dict(state='selection-pid-unconfirmed'))
    status = primary.get('status')
    verified, allowed = primary.get('nativePrimaryVerified'), primary.get('originalAllowed')
    members, appid = primary.get('trackedMemberCount'), primary.get('appid')
    if (status not in ('unknown', 'unverifiable', 'unique-tracker-native-primary-unobserved', 'removed',
                       'non-local-record', 'matched', 'different-instance') or
            type(verified) is not bool or type(allowed) is not bool or
            type(members) is not int or not 0 <= members < 1 << 32 or
            type(appid) is not int or not 0 <= appid < 1 << 32):
        return dict(result, nativePrimary=dict(state='invalid-diagnostic-fields'))
    tracker = binding.get('trackerStatus')
    return dict(result, nativePrimary=dict(state='reported-for-selection-pid', expectedPid=pid, reportedStatus=status,
        reportedVerified=verified, reportedOriginalAllowed=allowed, reportedTrackedMemberCount=members,
        reportedAppId=appid, reportedTrackerStatus=tracker if tracker in ('unknown', 'tracked') else None,
        reportedPrimaryNotObserved=primary.get('reason') == 'steam-native-primary-not-observed'))


_STEAM_CURRENT_RECEIPT_TICK_LIMIT = 512
_STEAM_CURRENT_RECEIPT_EXAMPLE_LIMIT = 6


def _steam_current_receipt_core(value):
    phase, reason, linked = (value.get(key) for key in ('phase', 'reason', 'linked'))
    if (isinstance(phase, str) and 0 < len(phase) <= 64 and isinstance(reason, str) and
            0 < len(reason) <= 128 and type(linked) is bool):
        return phase, reason, linked
    return None


def _steam_snapshot_read_adjustment(value):
    published = value['publishedCoreV1']
    original = _steam_current_receipt_core(published) if isinstance(published, dict) else None
    current = _steam_current_receipt_core(value)
    if original is None or current is None:
        return dict(state='core-fields-unavailable')
    changed = [field for field, before, after in zip(('phase', 'reason', 'linked'), original, current)
               if before != after]
    if not changed:
        state = 'same-reported-core'
    elif current == ('off', 'user-disabled', False) and value.get('active') is False:
        state = 'consistent-with-user-disabled'
    elif current == ('cancelled', 'config-epoch-changed', False) and value.get('active') is False:
        state = 'consistent-with-config-epoch-change'
    elif current == ('stale', 'current-link-read-not-fresh', False) and value.get('fresh') is False and original[2]:
        state = 'consistent-with-stale-linked-read'
    else:
        state = 'unexplained-reported-core-difference'
    return dict(state=state, changedFields=changed, reportedPublishedPhase=original[0],
        reportedPublishedLinked=original[2], scope='Compares fields within the retained snapshot with known read-time state shapes.')


def _steam_log_publication_key_rejection(key, pid, birth):
    if not isinstance(key, dict):
        return 'not-an-object'
    if set(key) != {'writerPid', 'writerProcessCreation100ns', 'controlId', 'sequence'}:
        return 'unexpected-key-fields'
    if type(key['writerPid']) is not int or key['writerPid'] <= 0:
        return 'invalid-writer-pid'
    for name in ('writerProcessCreation100ns', 'controlId', 'sequence'):
        part = key[name]
        if not isinstance(part, str) or not re.fullmatch(r'[1-9][0-9]{0,19}', part) or int(part) >= 1 << 64:
            return {'writerProcessCreation100ns': 'invalid-writer-creation-time',
                    'controlId': 'invalid-control-id', 'sequence': 'invalid-sequence'}[name]
    if key['writerPid'] != pid:
        return 'writer-pid-mismatch'
    if key['writerProcessCreation100ns'] != birth:
        return 'writer-creation-time-mismatch'
    return None


def _steam_log_publication_key(value, pid, birth):
    key = value.get('logPublicationV1')
    return key if _steam_log_publication_key_rejection(key, pid, birth) is None else None


def _steam_current_receipt_comparison(current, core, ticks, omitted, complete, publication_key=None):
    tick = current.get('reportedObservedAtTick')
    result = dict(snapshotMemberSha256=current.get('memberSha256'), snapshotObservedAtTick=tick,
        exportOperationId=current.get('exportOperationId'), rowsBeyondTickLimit=omitted,
        scope='Exact observation tick and phase, reason and linked fields. Log rows match the reported export '
              'writer. Snapshot writer and publication identity are unverified.')
    if not complete:
        return dict(result, state='scan-incomplete')
    if tick is None or core is None:
        return dict(result, state='snapshot-observation-unavailable')
    if result['exportOperationId'] is None:
        return dict(result, state='export-writer-unavailable')
    if publication_key is not None:
        result['reportedSnapshotPublicationKeyV1'] = publication_key
    if tick not in ticks:
        return dict(result, state='tick-index-limited' if omitted else 'no-retained-same-tick-row')
    count, examples = ticks[tick]
    witnesses = [dict(locator, coreFields=('unavailable' if row_core is None else
                                          'equal' if row_core == core else 'different'))
                 for row_core, locator in examples]
    if publication_key is not None:
        for witness in witnesses:
            row_key = witness.get('reportedPublicationKeyV1')
            witness['publicationKeyComparison'] = ('unavailable' if row_key is None else
                                                   'equal' if row_key == publication_key else 'different')
    return dict(result, state='same-tick-rows-observed', sameTickRows=count,
        sameTickRowsOmittedFromExamples=count-len(witnesses), witnesses=witnesses)


def _steam_publication_assessment(complete, snapshot_state, key_state, search, disposition=None):
    if not complete:
        return 'archive-scan-incomplete'
    if snapshot_state != 'reported':
        return 'snapshot-unavailable'
    if disposition is not None:
        if disposition['state'] == 'key-presence-conflict':
            return 'snapshot-publication-disposition-conflicts-with-key'
        if key_state == 'snapshot-key-not-reported' and disposition['state'] == 'consistent-with-key-fields':
            return 'snapshot-publication-' + disposition['reportedDisposition']
    if key_state != 'accepted':
        return key_state
    if search is None:
        return 'publication-search-unavailable'
    if search['state'] != 'one-distinct-line-with-key':
        return search['state']
    agreement = search.get('fieldAgreementV1')
    if agreement is None:
        return 'field-comparison-unavailable'
    if agreement['observationTickCopies'].get('different'):
        return 'observation-tick-disagrees'
    if agreement['coreStateCopies'].get('different'):
        return 'published-core-disagrees' if agreement.get('coreStateBasis') == 'published-core' else 'snapshot-core-disagrees'
    stage = agreement.get('bindingStageAgreementV1', {})
    if stage.get('copiesByAgreement', {}).get('different'):
        return 'binding-stage-disagrees'
    if stage.get('firstInconsistentReceipt') is not None:
        return 'receipt-binding-stage-inconsistent'
    if 'snapshotBindingStageRejectionV1' in agreement:
        return 'snapshot-binding-stage-unqualified'
    recheck = agreement.get('selectionRecheckAgreementV1', {})
    if recheck.get('includedInPublicationAssessmentV1') and recheck['copiesByAgreement'].get('different'):
        return 'selection-recheck-checkpoint-disagrees'
    read = agreement.get('selectionReadAgreementV1', {})
    read_counts = read.get('copiesByAgreement', {})
    if read_counts.get('different'):
        return 'selection-read-checkpoint-disagrees'
    if read_counts.get('invalid'):
        return 'selection-read-checkpoint-invalid'
    if agreement['observationTickCopies'].get('unavailable') or agreement['coreStateCopies'].get('unavailable'):
        return 'field-comparison-unavailable'
    if read_counts.get('not-reported'):
        return 'selection-read-checkpoint-not-reported'
    if read_counts.get('equal'):
        return 'selection-read-checkpoint-matches'
    if 'snapshotCheckpointState' in read:
        return 'selection-read-snapshot-checkpoint-' + read['snapshotCheckpointState']
    if 'receiptOnlyWindowRefusalV1' in search:
        return 'window-refusal-stage-reported-only-by-receipt'
    stage_gaps = stage.get('unavailableReceiptsV1', {})
    if 'unknown-stage' in stage_gaps or 'invalid-stage-type' in stage_gaps:
        return 'receipt-binding-stage-invalid'
    if 'not-reported' in stage_gaps:
        return 'receipt-binding-stage-not-reported'
    return 'matching-published-core' if agreement.get('coreStateBasis') == 'published-core' else 'matching-snapshot-core'


def _steam_qualified_receipt_read_checkpoint(value):
    checkpoint = value.get('bindingSelectionReadCheckpointV1')
    if checkpoint is None:
        return None
    stage = value.get('bindingStageV1')
    stage_class = steam_game_link_stage_classification(value, True)
    if steam_selection_read_checkpoint_classification(stage_class, stage, checkpoint) == 'accepted':
        return checkpoint
    return None


def _reported_native_wall_time(wall_time):
    if isinstance(wall_time, str) and re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}', wall_time):
        try:
            datetime.fromisoformat(wall_time)
        except ValueError:
            wall_time = None
    else:
        wall_time = None
    return wall_time


def _native_target_change_receipt(value):
    written = value.get('snapshotWritten')
    return dict(reportedLogWallTime=_reported_native_wall_time(value.get('time')),
                reportedSnapshotWritten=written if type(written) is bool else None)


def _native_game_target_key(view):
    return tuple(view[key] for key in _NATIVE_GAME_TARGET_KEY_FIELDS)


class _NativeGameTargetGenerationBounds:
    def __init__(self):
        self.generation = 0
        self.key = None
        self.rows = self.inconsistent = 0
        self.conflicting = False
        self.witnesses = []

    def observe(self, view, key, data, locator):
        generation, identity = int(view['generation']), int(view['identityGeneration'])
        if not 0 < identity <= generation:
            self.inconsistent += 1
            return
        if generation < self.generation:
            return
        if generation > self.generation:
            self.generation, self.key, self.rows, self.conflicting = generation, key, 0, False
            self.witnesses.clear()
        self.rows += 1
        self.conflicting |= key != self.key
        if len(self.witnesses) < 4:
            start, size = locator['byteOffset'], locator['byteLength']
            self.witnesses.append(dict(locator, **view,
                rawLineSha256=hashlib.sha256(memoryview(data)[start:start+size]).hexdigest()))

    def summary(self, snapshot, *, include_field_agreement=False):
        generation = int(snapshot['generation']) if snapshot['state'] == 'reported' else None
        if generation is not None and not 0 < int(snapshot['identityGeneration']) <= generation:
            generation = None
        comparison = ('not-comparable' if generation is None or not self.rows else
                      'snapshot-number-lower' if generation < self.generation else
                      'snapshot-number-higher' if generation > self.generation else 'same-number')
        result = dict(snapshotGeneration=str(generation) if generation is not None else None,
            maximumRetainedChangeGeneration=str(self.generation) if self.rows else None,
            reportedNumberComparison=comparison, rowsAtMaximum=self.rows,
            conflictingFieldsAtMaximum=self.conflicting if self.rows else None,
            rowsWithInvalidGenerationOrder=self.inconsistent,
            witnesses=self.witnesses, witnessesOmitted=self.rows-len(self.witnesses),
            scope='numbers from the retained snapshot and export-writer change rows; not shared writer identity, '
                  'time order between carriers, or evidence of snapshot freshness')
        if include_field_agreement:
            agreement = dict(state='not-comparable')
            if self.rows and self.conflicting:
                agreement = dict(state='conflicting-maximum-rows')
            elif self.rows and generation is not None:
                different = [field for field, left, right in zip(_NATIVE_GAME_TARGET_KEY_FIELDS,
                    _native_game_target_key(snapshot), self.key, strict=True) if left != right]
                agreement = dict(state='fields-differ' if different else 'fields-agree', differingFields=different)
            result['snapshotFieldAgreementV1'] = dict(agreement,
                scope='compares target fields against all retained change rows at the highest qualified generation; '
                      'agreement does not identify snapshot author or establish freshness')
        return result


def _steam_startup_candidate_snapshot(capture):
    if not isinstance(capture, dict) or capture.get('known') is not True:
        return None
    counters = {key: capture.get(key) for key in ('considered', 'captured', 'reused', 'retained')}
    current = capture.get('currentEvidenceProven')
    if type(current) is not bool or any(type(n) is not int or not 0 <= n <= 0xffffffff for n in counters.values()):
        return None
    return dict(counters, currentEvidenceProven=current, firstRejectedRowReported='firstRejectedRow' in capture)


_STEAM_GAME_LINK_CAUSES = {1: 'state-receipt', 2: 'startup-capture-only', 3: 'state-and-startup-capture',
                          4: 'binding-stage-change-only'}


def _steam_game_link_publication_state(row):
    value = row.get('publicationCauseV1')
    if 'publicationCauseV1' not in row:
        return 'unmarked'
    elif type(value) is not int or value not in _STEAM_GAME_LINK_CAUSES:
        return 'invalid-cause'
    elif row.get('logProjection') != 'steam-original-target-diagnostic-v1':
        return 'unverified-projection'
    if value == 4:
        stage = row.get('bindingStageV1')
        if not (type(row.get('schemaVersion')) is int and row['schemaVersion'] == 1 and
                row.get('phase') == 'idle' and row.get('reason') == 'waiting-unique-original-instance' and
                row.get('linked') is False and row.get('active') is False and isinstance(stage, str) and
                stage != 'binding-started' and stage in _STEAM_GAME_LINK_BINDING_STAGES_V1):
            return 'unconfirmed-binding-stage-change'
    return _STEAM_GAME_LINK_CAUSES[value]


def _steam_startup_discovery_timing(capture, observed):
    keys = ('discoveryStartedAtTick', 'discoveryFinishedAtTick', 'discoveryDurationMs')
    if not isinstance(capture, dict) or not any(key in capture for key in keys):
        return dict(state='not-reported')
    started, finished, duration = (capture.get(key) for key in keys)
    if any(type(value) is not int or not 0 <= value < 1 << 64 for value in (started, finished, duration)):
        return dict(state='invalid-timing')
    if finished == 0 and duration == 0 and started <= observed:
        return dict(state='no-finish-reported')
    if not 0 < started <= finished <= observed or duration != finished - started:
        return dict(state='invalid-timing')
    return dict(state='same-tick-finish' if finished == observed else 'earlier-finish',
                startedAtTick=str(started), finishedAtTick=str(finished), durationMs=str(duration),
                millisecondsSinceFinish=str(observed - finished))


KEY_FEEDBACK_ASSET_UNAVAILABLE_EVENT = 'key-feedback-sound-unavailable'
KEY_FEEDBACK_OUTPUT_FAILURE_EVENT = 'key-feedback-output-failure'
_KEY_FEEDBACK_ASSET_LIMIT_PER_WRITER = 16
_KEY_FEEDBACK_WRITER_LIMIT_PER_RELATION = 8
_KEY_FEEDBACK_MEMBER_LIMIT = 12
KEY_FEEDBACK_ASSET_FAILURES_V1 = frozenset({
    'open-failed', 'size-query-failed', 'file-size-out-of-range', 'read-failed', 'not-riff-wave',
    'truncated-chunk', 'missing-or-unsupported-pcm-format', 'missing-or-invalid-pcm-data', 'exception',
})


def is_resident_key_feedback_asset_failure(row):
    asset, reason = row.get('file'), row.get('assetFailureV1')
    return (isinstance(asset, str) and re.fullmatch(r'deck_ui_[a-z0-9_]{1,48}\.wav', asset) is not None and
            isinstance(reason, str) and reason in KEY_FEEDBACK_ASSET_FAILURES_V1)


def is_resident_key_feedback_output_failure(row):
    stage, code = row.get('outputFailureV1'), row.get('hresult')
    if not isinstance(stage, str):
        return False
    if stage in ('voice-limit', 'render-stall'):
        return 'hresult' in row and code is None
    if stage == 'worker-wait' and 'hresult' in row and code is None:
        return True
    return (stage in ('endpoint-open', 'buffer-prefill', 'stream-start', 'render-service',
                      'device-invalidated', 'worker-wait') and type(code) is int and (1 << 31) <= code < (1 << 32))


_CAPTURE_VOLUME_KINDS=frozenset((
    'sample','controller-family-imu','sample-queue-drop','start','stop','sensor-suspend','sensor-resume',
    'controller-wake','controller-sleep','device-wake','device-sleep','controller-motion-calibration-mode',
    'controller-motion-owner-retired','controller-motion-owner','controller-unselected-bank-owner',
    'hc-motion-selector-receipt','hc-motion-runtime-admission','sample-pair-unproven'))


def _neptune_sample_flags(motion):
    # Physical row classification only. The default orientation is finite
    # even if no motion report exists; it is not processing evidence.
    fields=('sampleObserved','processed','sourcePairProven','orientationFinite')
    if any(k in motion and type(motion[k]) is not bool for k in fields):
        return 'invalid-flags'
    observed,processed,pair,finite=(motion.get(k) for k in fields)
    if 'missingSelectionV1' in motion:
        if motion['missingSelectionV1'] not in NEPTUNE_NO_SNAPSHOT_REASONS:
            return 'invalid-flags'
        if observed is not False:
            return 'conflict'
    # Native attaches the report identity only inside if (controllerMotion).
    # A finite default orientation or a selected side alone is not an identity.
    if ((observed is False and (processed or pair or any(k in motion for k in
            ('seqV1','capturedAt','captureEpoch','physicalIdentity','powerGeneration','rawGeneration')))) or
            (processed is False and pair is True)):
        return 'conflict'
    if None in (observed,processed,pair,finite):
        return 'incomplete'
    if not observed:
        return 'no-snapshot'
    if not processed:
        return 'no-processor-result'
    if not pair:
        return 'processed-pair-unproven'
    return 'pair-finite-orientation' if finite else 'pair-nonfinite-orientation'


def _motion_switches(row):
    # Keep the three simultaneous flags, not a presumed cause of a change.
    fields=('motionActionEnabled','targetGyroEnabled','motionEnabled')
    if any(k in row and type(row[k]) is not bool for k in fields):
        return 'invalid'
    if not all(k in row for k in fields):
        return 'incomplete' if any(k in row for k in fields) else 'unreported'
    return '/'.join('on' if row[k] else 'off' for k in fields)


def _capture_imu_identity(row):
    # Shape only: no axes, status join, or offer count inferred here.
    if row.get('family')!='neptune-hid':
        return 'other-or-unknown-family'
    power,raw,captured,tick,age=(row.get(k) for k in
        ('powerGeneration','rawGeneration','capturedAt','t','sampleAgeMs'))
    if (not all(type(v) is int and 0<=v<1<<64 for v in (power,raw,captured,tick,age))
            or captured>tick or age>tick-captured):
        return 'invalid-clock-or-generation'
    packed='neptuneCopiesV1' in row
    if packed:
        n=row['neptuneCopiesV1']
        if type(n) is not int or not 2<=n<=16 or 'neptuneRevSeqV1' not in row:
            return 'invalid-copies'
    if 'neptuneRevSeqV1' not in row:
        return 'legacy-no-key'
    pair=row['neptuneRevSeqV1']
    if (not isinstance(pair,list) or len(pair)!=2 or type(pair[0]) is not int or not 0<pair[0]<1<<64
            or type(pair[1]) is not int or not 0<=pair[1]<1<<32):
        return 'invalid-report-key'
    return 'keyed-packed' if packed else 'keyed'


def _motion_selector_state(row):
    # This producer always requests a capability receipt with
    # controllerObserved=false. The selector flags are independent.
    cap=row.get('motionCapability')
    if not isinstance(cap,dict):
        return 'unknown','invalid' if 'motionCapability' in row else 'incomplete','unknown','unknown'
    if 'schema' not in cap:
        return 'unknown','incomplete','unknown','unknown'
    if type(cap['schema']) is not int or cap['schema']!=1:
        return 'unknown','unsupported-schema','unknown','unknown'
    route=cap.get('sourceRoute')
    if route not in ('controller-specific','windows-sensors','unclassified'):
        return 'unknown','unrecognized-route' if 'sourceRoute' in cap else 'incomplete','unknown','unknown'
    required=((row,('providerBindingProven','hostOutputAdmitted')),
              (cap,('controllerSampleObserved','physicalAcceptanceVerified','virtualOutputProven')))
    flags=[(obj,k) for obj,keys in required for k in keys]+[(row,'hcSelectorResolved'),(cap,'modelSelectorBound')]
    generations=('powerGeneration','sensorBindingGeneration')
    if (any(k in obj and type(obj[k]) is not bool for obj,k in flags) or
            any(k in row and (type(row[k]) is not int or not 0<=row[k]<1<<64) for k in generations)
            or row.get('powerGeneration')==0):
        return route,'invalid','unknown','unknown'
    if any(obj.get(k) is True for obj,keys in required for k in keys):
        return route,'conflict','unknown','unknown'
    if any(k not in obj for obj,k in flags) or any(k not in row for k in generations):
        return route,'incomplete','unknown','unknown'
    return (route,'reported','resolved' if row['hcSelectorResolved'] else 'unresolved',
            'bound' if cap['modelSelectorBound'] else 'unbound')


def _controller_edge_state(row):
    if 'controllerEdgeV1' not in row:
        return 'legacy','unknown'
    edge=row['controllerEdgeV1']
    masks=('rawMask','previousAdmittedMask','admittedMask')
    if (not isinstance(edge,dict) or any(type(edge.get(k)) is not int or not 0<=edge[k]<16 for k in masks)
            or any(type(edge.get(k)) is not bool for k in ('live','cacheChanged'))):
        return 'invalid','unknown'
    raw,previous,current=(edge[k] for k in masks)
    wake=row['kind']=='controller-wake'
    if (current & ~raw or row.get('reason')!=('xinput-connect' if wake else 'xinput-disconnect')
            or edge['live']!=wake or bool(previous)==wake or (not wake and current)):
        return 'conflict','unknown'
    if wake:
        slots=row.get('slots')
        if (not isinstance(slots,list) or len(slots)>4 or any(type(i) is not int for i in slots)
                or slots!=[i for i in range(4) if raw & (1<<i)]):
            return 'conflict','unknown'
    # Non-XInput fallback can be live even with no admitted XInput slot.
    state=('live-without-admitted-slot' if wake and not current else
           'raw-present-no-admission' if not wake and raw else
           'masks-differ' if raw!=current else 'masks-equal')
    return state,'changed' if edge['cacheChanged'] else 'unchanged'


def _controller_mask_stage(row,edge_state):
    edge=row.get('controllerEdgeV1')
    if not isinstance(edge,dict) or 'physicalMaskV1' not in edge:
        return 'unreported'
    physical=edge['physicalMaskV1']
    if type(physical) is not int or not 0<=physical<16:
        return 'invalid'
    if edge_state in ('invalid','conflict'):
        return 'unverified'
    raw,current=edge['rawMask'],edge['admittedMask']
    if physical & ~raw or current & ~physical:
        return 'conflict'
    if physical!=raw:
        return 'both-filtered' if current!=physical else 'identity-filtered'
    return 'admission-filtered' if current!=physical else 'unchanged'


def _windows_pair_notice(row):
    # Preserve the first failing Native guard, not a reconstructed cause.
    guards=(('sourceLive','physical-input-not-live'),
            ('windowsSensorViewCurrent','windows-sensor-view-not-current'),
            ('sameProvider','sensor-provider-mismatch'),
            ('currentBindingGeneration','sensor-binding-not-current'),
            ('selectorBound','provider-capability-matrix-not-bound'))
    reason=row.get('reason')
    if 'reason' not in row:
        return 'unreported','incomplete'
    if reason not in ('motion-runtime-disabled','motion-pair-unproven',*(v for _,v in guards)):
        return 'unrecognized','unrecognized'
    flags=('gyro','accel','safeZero','sameBindingGeneration',*(k for k,_ in guards))
    if any(k in row and type(row[k]) is not bool for k in flags):
        return reason,'invalid'
    generation=row.get('activeBindingGeneration')
    if 'activeBindingGeneration' in row and (type(generation) is not int or not 0<=generation<1<<64):
        return reason,'invalid'
    if any(row.get(k) is False for k in ('gyro','accel','safeZero')) or (
            row.get('currentBindingGeneration') is True and
            (row.get('sameBindingGeneration') is False or generation==0)):
        return reason,'conflict'
    if 'motionRuntimeEnabledV1' in row:
        enabled=row['motionRuntimeEnabledV1']
        if type(enabled) is not bool:
            return reason,'invalid'
        if enabled==(reason=='motion-runtime-disabled'):
            return reason,'conflict'
    if any(k not in row for k in flags) or generation is None:
        return reason,'incomplete'
    if reason=='motion-runtime-disabled':
        return reason,'consistent' if 'motionRuntimeEnabledV1' in row else 'runtime-switch-unreported'
    first=next((label for key,label in guards if not row[key]),None)
    return reason,'consistent' if first==reason else 'conflict'


def _capture_period(tick,owner,end):
    return ('unbound' if owner!='export-writer' or end is None else
            'invalid-or-missing' if type(tick) is not int or not 0<=tick<1<<64 else
            'before' if tick<end else 'after' if tick>end else 'tied')


BUS_RATE_EVENTS=('input-capture-bus-rate-sample','input-capture-bus-rate','input-capture-bus-rate-boundary')


def bus_reference_state(row):
    if 'busRefV1' not in row:
        return 'unreported'
    ref=row['busRefV1']
    if type(ref) is not int or ref not in (1,2):
        return 'invalid'
    return 'refresh' if ref==1 else 'owner-stored'


def bus_low_tick_state(row):
    # Check only the low-count bit, never the wall-time rate or device model.
    if 'lowTickThreshold' not in row:
        return 'unreported'
    threshold,ticks,flags=(row.get(k) for k in ('lowTickThreshold','tickCount','rateFlags'))
    if (type(threshold) is not int or threshold not in (105,225) or
            type(ticks) is not int or not 0<=ticks<1<<63):
        return 'invalid'
    if 'busRateSampleScope' in row:
        version=row['busRateSampleScope']
        if row.get('event')!=BUS_RATE_EVENTS[0] or type(version) is not int or not 1<=version<=5:
            return 'invalid'
        if version>=2:
            projection=bus_rate_sample_derived_projection(row)
            if not projection or projection['state']!='restored':
                return 'invalid'
            flags=projection['fields'].get('rateFlags',flags)
    if type(flags) is not int or not 0<=flags<=7:
        return 'invalid'
    agrees=bool(flags&2)==(0<ticks<threshold)
    return str(threshold)+('-consistent' if agrees else '-conflict')


def native_bus_rate_scope_supported(row, is_sample):
    if 'busRateSampleScope' not in row:
        return row.get('dispatch') == 'direct-timer-callback'
    if not is_sample or type(row['busRateSampleScope']) is not int or row['busRateSampleScope'] not in (1, 2, 3, 4, 5):
        return False
    return all(key not in row or type(row[key]) is type(value) and row[key] == value for key, value in (
        ('dispatch', 'direct-timer-callback'), ('highRateThresholdMultiplier', 2)))


def bus_window_projection(row):
    # Shared shape checks before interpreting a BUS interruption. Neither
    # writer/lane admission nor the later transition-state checks belong here.
    def uint(value, maximum=(1 << 64) - 1):
        return type(value) is int and 0 <= value <= maximum

    is_sample=row.get('event')==BUS_RATE_EVENTS[0]
    is_boundary=row.get('event')==BUS_RATE_EVENTS[2]
    flags = row.get('rateFlags')
    required = ('tickCount', 'busySkips', 'windowMs', 'expectedPublishHz')
    version = row.get('busRateSampleScope') if is_sample else None
    zero_flags = type(version) is int and version == 5
    omitted = (() if type(version) is not int else ('busySkips', 'expectedPublishHz') if version in (4, 5)
               else ('busySkips',) if version == 3 else ())
    if (not zero_flags and not uint(flags, 7)) or not all(uint(row.get(key)) for key in required if key not in omitted):
        return 'missing-or-invalid-window-fields', None, None
    if not native_bus_rate_scope_supported(row, is_sample) or not row['windowMs']:
        return 'unsupported-window-scope', None, None
    if type(version) is int and version in (2, 3, 4, 5):
        projection = bus_rate_sample_derived_projection(row)
        if projection is None or projection['state'] != 'restored':
            return 'unsupported-window-scope', None, None
        row = {**row, **projection['fields']}
        flags = row['rateFlags']
    if not row['expectedPublishHz']:
        return 'unsupported-window-scope', None, None
    if (row.get('excessiveCallbackRate') is not bool(flags & 4) or bool(row['busySkips']) != bool(flags & 1)
            or (flags & 2 and not row['tickCount'])):
        return 'inconsistent-rate-flags', None, None
    reason = row.get('windowInterruption')
    previous_reason = row.get('previousWindowInterruption')
    if 'previousWindowInterruption' in row and (not is_boundary or previous_reason == reason or
            previous_reason not in ('power-context-changed', 'window-too-long')):
        return 'invalid-previous-window-interruption', None, None
    if is_boundary or 'windowInterruption' in row:
        if ((not is_boundary and not is_sample) or reason not in ('power-context-changed', 'window-too-long')
                or (reason == 'window-too-long' and row['windowMs'] <= 2000)):
            return 'invalid-window-interruption', None, None
        if is_boundary:
            start, end = row.get('startReadyPowerGeneration'), row.get('endReadyPowerGeneration')
            if (not uint(start) or not uint(end) or not uint(row.get('previousRateFlags'), 7)
                    or 'state' in row or (reason == 'power-context-changed' and start and start == end)
                    or (reason == 'window-too-long' and (not start or start != end))):
                return 'invalid-window-interruption', None, None
    elif row.get('powerLifecycle') in ('suspending', 'suspended', 'resuming'):
        reason = 'legacy-power-not-ready'
    elif row['windowMs'] > 2000:
        reason = 'legacy-window-too-long'
    return None, row, reason


def observe_bus_interruption(group,row,locate):
    # Only the explicit current marker. A previous reason, a long span or a
    # low tick bit alone cannot establish the current interruption reason.
    if 'windowInterruption' not in row:
        if row.get('event')==BUS_RATE_EVENTS[2]:
            reason='missing-current'
        elif 'previousWindowInterruption' in row:
            reason='orphan-previous'
        else:
            return
    else:
        error,_,reason=bus_window_projection(row)
        if error:
            reason='invalid'
    view=group.setdefault('interruptionEvidenceV1',dict(counts={},first={}))
    counts=view['counts']
    counts[reason]=counts.get(reason,0)+1
    if reason not in view['first']:
        view['first'][reason]=locate()
    else:
        # A continuing interruption can span multiple detail samples while
        # only the first boundary is resident. Last is physical, not causal.
        view.setdefault('last',{})[reason]=locate()


def observe_bus_after_start(group,delta,locate):
    # Only for a writer-bound 'after' record. Preserve the first scanned
    # witness for equal ticks, without assuming scan order is clock order.
    bounds=group.get('afterStartRangeV1')
    if bounds is None:
        first=dict(locate(),deltaMs=delta)
        group['afterStartRangeV1']=dict(min=first,max=first)
    elif delta<bounds['min']['deltaMs']:
        bounds['min']=dict(locate(),deltaMs=delta)
    elif delta>bounds['max']['deltaMs']:
        bounds['max']=dict(locate(),deltaMs=delta)


def bus_rate_period(row,owner,end):
    period=_capture_period(row.get('busRateTickV1'),owner,end)
    if period=='invalid-or-missing':
        return 'invalid' if 'busRateTickV1' in row else 'unreported'
    return period


def capture_volume_key(row,owner,end):
    kind=row.get('kind')
    if not isinstance(kind,str) or kind not in _CAPTURE_VOLUME_KINDS:
        kind='other'
    tick=row.get('t')
    relation=_capture_period(tick,owner,end)
    if kind=='controller-family-imu':
        identity=_capture_imu_identity(row)
        # Keep multiplicity in the bounded grouping key so that prefix
        # subtraction and identical-row reuse preserve the actual run size.
        copies=row['neptuneCopiesV1'] if identity=='keyed-packed' else None
        key=kind,owner,relation,identity,copies
        if relation!='after' or identity=='other-or-unknown-family':
            return key
        # A late row can refer to a sample already captured at export start.
        # The identity check validates both clocks before inspecting the key.
        captured=row.get('capturedAt')
        cut=('invalid-clock-or-generation' if identity=='invalid-clock-or-generation' else
             'before' if captured<end else 'after' if captured>end else 'tied')
        return (*key,cut)
    if kind=='sample':
        motion=row.get('controllerMotion')
        if isinstance(motion,dict) and motion.get('calibrationOwner')=='neptune-session':
            return kind,owner,relation,deck_observation_fault(row) or _neptune_sample_flags(motion)
    if kind=='hc-motion-selector-receipt':
        return kind,owner,relation,*_motion_selector_state(row)
    if kind in ('controller-wake','controller-sleep'):
        state,cache=_controller_edge_state(row)
        return kind,owner,relation,state,cache,_controller_mask_stage(row,state)
    if kind=='sample-pair-unproven':
        switch=('unreported' if 'motionRuntimeEnabledV1' not in row else
                'on' if row['motionRuntimeEnabledV1'] is True else
                'off' if row['motionRuntimeEnabledV1'] is False else 'invalid')
        return kind,owner,relation,*_windows_pair_notice(row),switch
    if kind=='hc-motion-runtime-admission':
        route=row.get('motionAdmissionRouteV1')
        if 'motionAdmissionRouteV1' not in row:
            route='unreported'
        elif route not in ('windows','neptune-snapshot','neptune-no-snapshot',
                            'legion-snapshot','legion-no-snapshot'):
            route='unrecognized'
        pair=row.get('pairProven')
        if route=='windows':
            state='proven' if pair is True else 'unproven' if pair is False else 'unknown'
        elif route in ('unreported','unrecognized'):
            state='unknown'
        else:
            state='conflict' if pair is True else 'not-applicable'
        trigger=row.get('triggerOwner','unreported')
        if 'triggerOwner' in row and trigger not in ('steam','ymcc'):
            trigger='invalid'
        return kind,owner,relation,route,state,_motion_switches(row),trigger
    return kind,owner,relation


def selector_generations(context):
    if isinstance(context,dict):
        power,binding=context.get('powerGeneration'),context.get('sensorBindingGeneration')
        if type(power) is int and 0<power<1<<64 and type(binding) is int and 0<=binding<1<<64:
            return dict(powerGeneration=power,sensorBindingGeneration=binding)
    return None


def capture_volume_add(groups,key,name,number,offset,raw,*,row=None):
    if key not in groups:
        groups[key]=dict(kind=key[0],reportedWriter=key[1],tickVsExportStart=key[2],
                         rows=0,bytes=0,first=dict(member=name,line=number,byteOffset=offset,
                         byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest(),lfTerminated=True))
        if key[0]=='hc-motion-runtime-admission':
            groups[key].update(motionAdmissionRouteV1=key[3],windowsPairState=key[4],
                               motionSwitchesV1=key[5],triggerOwner=key[6])
        elif key[0]=='hc-motion-selector-receipt':
            groups[key].update(selectorRouteV1=key[3],selectorStateV1=key[4],
                               selectorResolutionV1=key[5],modelBindingV1=key[6])
        elif key[0]=='sample-pair-unproven':
            groups[key].update(pairReasonV1=key[3],pairReasonCheckV1=key[4],runtimeSwitchV1=key[5])
        elif key[0] in ('controller-wake','controller-sleep'):
            groups[key].update(controllerEdgeStateV1=key[3],controllerCacheV1=key[4],controllerMaskStageV1=key[5])
    cell=groups[key]
    if key[0] in ('hc-motion-runtime-admission','hc-motion-selector-receipt'):
        # The first physical row stays immutable when a later row supplies
        # the first valid context. Do not key groups by unbounded identities.
        context=row if key[0]=='hc-motion-selector-receipt' or row is None else row.get('selectorObservationV1')
        generations=selector_generations(context)
        if generations is not None:
            pid,birth=row.get('writerPid'),row.get('writerProcessCreation100ns')
            if _reported_writer_bucket(pid,birth,None)!='writer-unresolved':
                current=dict(writerPid=pid,writerProcessCreation100ns=birth,**generations)
                if not cell['rows']:
                    cell['first']['selectorContextV1']=current
                elif 'firstDistinctContextV1' not in cell:
                    reference=cell.get('firstValidContextV1',cell['first']).get('selectorContextV1')
                    if current!=reference:
                        field='firstValidContextV1' if reference is None else 'firstDistinctContextV1'
                        cell[field]=dict(member=name,line=number,byteOffset=offset,byteLength=len(raw),
                            rawLineSha256=hashlib.sha256(raw).hexdigest(),lfTerminated=True,selectorContextV1=current)
    cell['rows']+=1
    cell['bytes']+=len(raw)


def capture_physical_volume(groups,size,tail):
    outside=size-tail-sum(g['bytes'] for g in groups.values())
    if outside<0:
        raise ValueError('overlapping capture spans')
    # Keep the original sample totals and first locator. Disjoint subgroups
    # are combined only after selecting any cross-archive prefix boundary.
    totals={}
    def add_packing(target,copies,rows):
        target['representedOffers']=target.get('representedOffers',0)+copies*rows
        target['extraCopies']=target.get('extraCopies',0)+(copies-1)*rows
        histogram=target.setdefault('rowsByCopies',{})
        histogram[str(copies)]=histogram.get(str(copies),0)+rows

    def add_part(base,field,state,cell):
        part=base.setdefault(field,{}).setdefault(state,dict(rows=0,bytes=0,first=cell['first']))
        part['rows']+=cell['rows']
        part['bytes']+=cell['bytes']
        if cell['first']['byteOffset']<part['first']['byteOffset']:
            part['first']=cell['first']
        return part
    for key,cell in groups.items():
        if key[0] not in ('sample','controller-family-imu'):
            totals[key]=cell
            continue
        base=totals.setdefault(key[:3],dict(cell,rows=0,bytes=0))
        base['rows']+=cell['rows']
        base['bytes']+=cell['bytes']
        if cell['first']['byteOffset']<base['first']['byteOffset']:
            base['first']=cell['first']
        if len(key)>=4:
            detail='neptuneFlagsV1' if key[0]=='sample' else 'imuIdentityV1'
            part=add_part(base,detail,key[3],cell)
            if key[0]=='controller-family-imu' and key[3]=='keyed-packed':
                copies=key[4]
                add_packing(part.setdefault('packingV1',{}),copies,cell['rows'])
                if len(key)==6:
                    # Native only folds offers with the same capturedAt and t.
                    # Partition packed rows, not the entire late-row population.
                    clock=add_part(part,'packedCaptureClockV1',key[5],cell)
                    add_packing(clock,copies,cell['rows'])
        if key[0]=='controller-family-imu' and len(key)==6:
            add_part(base,'capturedAtVsExportStartV1',key[5],cell)
    return dict(groups=[totals[k] for k in sorted(totals)],unterminatedTailBytes=tail,
                unclassifiedCompleteBytes=outside,
                scope='LF-complete parsed objects including BOM and delimiters. Row tick vs own export '
                      'start only, not write time. imuIdentityV1 checks Neptune key shape, not matching or axes. '
                      'Packed copies are not extra rows. Blank, invalid and '
                      'non-object lines are unclassified. No device rate or delivery inferred. '
                      'motionSwitchesV1: motionActionEnabled/targetGyroEnabled/motionEnabled, not output. '
                      'triggerOwner is configured control, not trigger activation. Do not sum overlapping rotations.')


def _reported_writer_bucket(pid_value, birth, writer):
    if (type(pid_value) is not int or not 0 < pid_value < 1 << 32 or not isinstance(birth, str) or
            not 0 < len(birth) <= 20 or not birth.isascii() or not birth.isdecimal() or
            birth.startswith('0') or int(birth) >= 1 << 64):
        return 'writer-unresolved'
    if writer is None:
        return 'export-writer-unresolved'
    if str(pid_value) != writer[0]:
        return 'other-writer'
    if birth != writer[1]:
        return 'same-pid-other-birth'
    return 'export-writer'


_KEY_FEEDBACK_CURRENT_SUBMITTED_ASSETS = frozenset('deck_ui_' + stem + '.wav' for stem in (
    'show_modal', 'hide_modal', 'into_game_detail', 'out_of_game_detail', 'navigation',
    'switch_toggle_on', 'switch_toggle_off', 'slider_up', 'slider_down', 'tab_transition_01',
    'default_activation', 'side_menu_fly_in', 'side_menu_fly_out', 'misc_10', 'bumper_end_02', 'misc_08',
))
# Older exports can still contain the retired InnerTabs cue.
_KEY_FEEDBACK_SUBMITTED_ASSETS = _KEY_FEEDBACK_CURRENT_SUBMITTED_ASSETS | {'deck_ui_tile_scroll.wav'}


def _key_feedback_output_context(row, stage):
    scope_key, asset_key = 'outputFailureScopeV1', 'submittedCueAssetV1'
    if scope_key not in row and asset_key not in row:
        return dict(contextClassification='not-reported')
    scope, asset = row.get(scope_key), row.get(asset_key)
    if (scope == 'cue-submission' and stage in ('endpoint-open', 'buffer-prefill', 'stream-start', 'voice-limit', 'render-service')
            and isinstance(asset, str) and asset in _KEY_FEEDBACK_SUBMITTED_ASSETS):
        return dict(contextClassification=scope, submittedCueAsset=asset)
    if (scope == 'shared-stream' and stage in ('render-service', 'device-invalidated', 'worker-wait', 'render-stall')
            and asset_key not in row):
        return dict(contextClassification=scope)
    return dict(contextClassification='invalid-context')


def _key_feedback_receipt_export_timing(row, export_start):
    field = 'receiptObservedTickMsV1'
    if field not in row:
        return 'not-reported', None
    tick = row[field]
    if (not isinstance(tick, str) or re.fullmatch(r'0|[1-9][0-9]{0,19}', tick) is None
            or int(tick) >= 1 << 64):
        return 'invalid-tick', None
    delta = int(tick) - int(export_start)
    return ('before-export-start' if delta < 0 else 'after-export-start' if delta > 0 else 'at-export-start', tick)


def _key_feedback_receipt_projection(value):
    event = value.get('event')
    if event == KEY_FEEDBACK_ASSET_UNAVAILABLE_EVENT:
        asset, reason = value.get('file'), value.get('assetFailureV1')
        valid_asset = isinstance(asset, str) and re.fullmatch(r'deck_ui_[a-z0-9_]{1,48}\.wav', asset) is not None
        if 'assetFailureV1' not in value:
            reason = 'not-reported'
        elif not isinstance(reason, str) or reason not in KEY_FEEDBACK_ASSET_FAILURES_V1:
            reason = 'unrecognized'
        return 'asset-read', reason, dict(asset=asset if valid_asset else None)
    if event == KEY_FEEDBACK_OUTPUT_FAILURE_EVENT:
        if is_resident_key_feedback_output_failure(value):
            stage = value['outputFailureV1']
            return 'output', stage, dict(hresult=value['hresult'], **_key_feedback_output_context(value, stage))
        return 'output', 'invalid-stage-or-code', {}
    return None


def _steam_game_link_export_relation(value, export_context, raw):
    if not isinstance(value, dict) or value.get('event') != 'steam-game-link-state':
        return None, None
    selection, operation = export_context
    if (value.get('logProjection') != 'steam-original-target-diagnostic-v1' or
            type(value.get('schemaVersion')) is not int or value['schemaVersion'] != 1):
        return 'unverified-observation-projection', None
    pid, birth, tick = (value.get(key) for key in ('pid', 'writerProcessCreation100ns', 'observedAtTick'))
    if type(pid) is not int or not 0 < pid < 1 << 32 or not isinstance(birth, str) or not (
            re.fullmatch(r'[1-9][0-9]{0,19}', birth) and int(birth) < 1 << 64):
        return 'observation-writer-unresolved', None
    if 'observedAtTick' not in value:
        return 'observation-tick-unreported', None
    if type(tick) is not int or not 0 <= tick < 1 << 64:
        return 'observation-tick-invalid', None
    if operation is None:
        return selection, None
    if pid != operation['writerPid']:
        return 'observation-other-writer-pid', None
    if birth != operation['writerProcessCreation100ns']:
        return 'observation-same-pid-other-birth', None
    started = operation['startedTickMs']
    delta = tick - int(started)
    classification = 'before-export-start' if delta < 0 else 'after-export-start' if delta > 0 else 'same-tick'
    relation = {'schemaVersion': 1, 'operationId': operation['id'], 'observedAtTick': str(tick),
            'exportStartedTickMs': started, 'observationMinusExportStartMs': str(delta),
            'classification': classification, 'rawLineSha256': hashlib.sha256(raw).hexdigest(),
            'scope': 'one retained observation and the manifest export start for the same reported writer'}
    lifecycle_state = steam_game_link_lifecycle_state(value.get('phase'), value.get('reason'), value.get('linked'))
    if lifecycle_state is not None:
        relation['reportedLifecycleState'] = lifecycle_state
        binding = steam_game_link_binding_key(value)
        if binding is not None:
            relation['reportedBindingIdentity'] = dict(zip(_STEAM_BINDING_FIELDS, binding),
                writerPid=pid, writerProcessCreation100ns=birth)
    return None, relation


INPUT_EDGE_ITEM_V2_DEFAULTS = {
    'passive-keyboard-hook': {'deviceHandle': 0, 'wheelDelta': 0},
    'raw-keyboard': {'eventTime32': 0, 'wheelDelta': 0},
    'passive-mouse-hook': {'deviceHandle': 0, 'down': False},
    'raw-mouse': {'eventTime32': 0, 'scan': 0, 'message': 0, 'down': False},
}
INPUT_EDGE_ITEM_V2_COPY = {'passive-mouse-hook': {'code': 'message'}, 'raw-mouse': {'code': 'flags'}}
INPUT_EDGE_FOREGROUND_FIELD = 'injectedGamepadForegroundDefaultsV1'
INPUT_EDGE_FOREGROUND_DEFAULTS = dict(version=1, capturePhase='event-callback', senderPidProven=False,
                                      consumerReceiptProven=False)


def _input_edge_full_scope(value):
    return 'coverage' in value or any(key in value and (type(value[key]) is not int or value[key] != 0) for key in (
        'overwrittenOldest', 'droppedContention', 'discardedOnConfig', 'keyboardHookInstallError',
        'mouseHookInstallError', 'hookPostFailures', 'logFailures'))


def input_edge_foreground_projection(value):
    if not isinstance(value, dict) or value.get('event') != 'input-edge-window' or INPUT_EDGE_FOREGROUND_FIELD not in value:
        return None
    shared = value[INPUT_EDGE_FOREGROUND_FIELD]

    def matches(data, key, expected):
        return type(data.get(key)) is type(expected) and data[key] == expected

    defaults = INPUT_EDGE_FOREGROUND_DEFAULTS
    if (not matches(value, 'schemaVersion', 1) or not matches(value, 'edgeScopeSchema', 1) or
            not isinstance(shared, dict) or shared.keys() != defaults.keys() or
            not all(matches(shared, key, expected) for key, expected in defaults.items())):
        return {'state': 'unsupported-schema'}
    items = value.get('events')
    if (value.get('enabled') is not True or 'edgeItemScopeSchema' in value or _input_edge_full_scope(value) or
            not isinstance(items, list) or not 2 <= len(items) <= 256):
        return {'state': 'invalid-window'}
    observed = 0
    for item in items:
        if not isinstance(item, dict):
            return {'state': 'conflicting-observations'}
        if 'injectedGamepadForeground' not in item:
            continue
        f = item['injectedGamepadForeground']
        code, flags = item.get('code'), item.get('flags')
        if (item.get('channel') != 'passive-keyboard-hook' or type(code) is not int or not 0xc3 <= code <= 0xda or
                type(flags) is not int or not 0 <= flags < 1 << 32 or not flags & 0x10 or not isinstance(f, dict)):
            return {'state': 'conflicting-observations'}
        before, pid = f.get('windowBefore'), f.get('foregroundPid')
        if (type(before) is not int or not 0 < before < 1 << 64 or not matches(f, 'windowAfter', before) or
                type(pid) is not int or not 0 < pid < 1 << 32 or f.get('pidKnown') is not True or
                f.get('sameWindowAcrossPidQuery') is not True or 'foregroundPidReadError' not in f or
                f['foregroundPidReadError'] is not None or
                any(key in f and not matches(f, key, expected) for key, expected in defaults.items())):
            return {'state': 'conflicting-observations'}
        observed += 1
    if observed < 2:
        return {'state': 'invalid-window'}
    return {'state': 'reported-foreground-defaults', 'observationCount': observed,
            'defaultsForMissingFieldsInEachExistingObservation': shared}


def input_edge_item_projection(value):
    if not isinstance(value, dict) or value.get('event') != 'input-edge-window' or 'edgeItemScopeSchema' not in value:
        return None
    version = value['edgeItemScopeSchema']
    if type(version) is not int or version not in (1, 2) or any(
            type(value.get(key)) is not int or value[key] != 1 for key in ('schemaVersion', 'edgeScopeSchema')):
        return {'state': 'unsupported-schema'}
    items = value.get('events')
    defaults = dict.fromkeys(('sourceId', 'requestedInputs', 'returnedInputs', 'inputIndex'), 0)
    channels = tuple(INPUT_EDGE_ITEM_V2_DEFAULTS)
    if value.get('enabled') is not True or not isinstance(items, list) or not 0 < len(items) <= 256:
        return {'state': 'invalid-window'}
    if any(not isinstance(item, dict) or item.get('channel') not in channels or 'injectedGamepadForeground' in item or
           any(key in item and (type(item[key]) is not int or item[key] != 0) for key in defaults) for item in items):
        return {'state': 'conflicting-items'}
    projection = {'state': 'reported-item-defaults', 'defaultsForMissingFieldsInEachItem': defaults, 'eventCount': len(items)}
    if version == 2:
        if _input_edge_full_scope(value):
            return {'state': 'invalid-window'}
        for item in items:
            channel = item['channel']
            expected = dict(INPUT_EDGE_ITEM_V2_DEFAULTS[channel])
            for target, source in INPUT_EDGE_ITEM_V2_COPY.get(channel, {}).items():
                number = item.get(source)
                if type(number) is not int or not 0 <= number < 1 << 32:
                    return {'state': 'conflicting-items'}
                expected[target] = number
            if any(key in item and (type(item[key]) is not type(default) or item[key] != default)
                   for key, default in expected.items()):
                return {'state': 'conflicting-items'}
        projection.update(defaultsByChannel=INPUT_EDGE_ITEM_V2_DEFAULTS, copyByChannel=INPUT_EDGE_ITEM_V2_COPY)
    return projection


KEY_STATE_LEDGER_COPY_FIELDS = {
    'upstreamTotalRows': 'totalRows', 'upstreamOmittedRows': 'omittedRows',
    'upstreamOmittedActiveRows': 'omittedActiveRows', 'upstreamOmittedHeldRows': 'omittedHeldRows',
    'upstreamHeldStateMayHaveGaps': 'heldStateMayHaveGaps', 'upstreamCountersSaturated': 'countersSaturated',
    'upstreamContentionCounterWrapped': 'contentionCounterWrapped', 'upstreamDroppedContention': 'droppedContention',
    'upstreamDroppedOverflow': 'droppedOverflow', 'upstreamRejectedInvalid': 'rejectedInvalid',
    'upstreamDiscardedOnReset': 'discardedOnReset', 'upstreamDiscardedHeldOnReset': 'discardedHeldOnReset',
    'upstreamDiscardedStaleEpoch': 'discardedStaleEpoch',
}
KEY_STATE_LEDGER_FLAGS = ('heldStateMayHaveGaps', 'countersSaturated', 'contentionCounterWrapped')


def input_key_state_ledger_projection(value):
    if not isinstance(value, dict) or value.get('event') != 'input-signal-activity':
        return None
    state = value.get('keyStateEvidence')
    if not isinstance(state, dict) or 'upstreamLedgerCopiesV1' not in state:
        return None
    if any(type(v) is not int or v != 1 for v in (value.get('activityScopeSchema'), value.get('schemaVersion'),
            state.get('upstreamLedgerCopiesV1'), state.get('schemaVersion'))):
        return {'state': 'unsupported-schema'}
    if (value.get('configChanged') is not False or state.get('selectionPerformed') is not True or
            'callingThreadQueueReadOk' not in state or
            not (state['callingThreadQueueReadOk'] is True or state['callingThreadQueueReadOk'] is None)):
        return {'state': 'invalid-window'}
    restored = {}
    for nested, parent in KEY_STATE_LEDGER_COPY_FIELDS.items():
        observed = value.get(parent)
        valid = (observed is False if parent in KEY_STATE_LEDGER_FLAGS else
                 type(observed) is int and 0 <= observed < 1 << 64 and (parent == 'totalRows' or observed == 0))
        if not valid or nested in state and (type(state[nested]) is not type(observed) or state[nested] != observed):
            return {'state': 'conflicting-ledgers'}
        if nested not in state:
            restored[nested] = observed
    return {'state': 'restorable', 'restoredKeyStateFields': restored}


ACTIVITY_PROOF_DEFAULTS = dict(
    completeInputCoverage=False, emptyIsAbsenceProof=False, osHeldStateProven=False,
    downstreamDeliveryProven=False, keySequenceOrTextRetained=False, mouseCoordinatesRetained=False,
    batchCountersAtomicWithLedger=False, batchCounterWindowMaySpanConfigChange=True,
    batchCountersModulo64Bit=True, batchCountersIndividuallyDrained=True, batchFieldsMayStraddleWindows=True,
)


def input_activity_proof_projection(value, *, ledger=None):
    if not isinstance(value, dict) or value.get('event') != 'input-signal-activity' or 'activityProofLimitsV1' not in value:
        return None
    if any(type(value.get(key)) is not int or value[key] != 1
           for key in ('activityProofLimitsV1', 'activityScopeSchema', 'schemaVersion')):
        return {'state': 'unsupported-schema'}
    if any(key in value for key in ACTIVITY_PROOF_DEFAULTS):
        return {'state': 'conflicting-inline-proof-fields'}
    ledger = ledger if ledger is not None else input_key_state_ledger_projection(value)
    if ledger is None or ledger['state'] != 'restorable':
        return {'state': 'unqualified-ledger'}
    return {'state': 'restorable', 'restoredActivityFields': dict(ACTIVITY_PROOF_DEFAULTS)}


HELD_ZERO_COUNTS = ('downs', 'ups', 'repeatDowns', 'orphanUps', 'deltaSum', 'positiveDelta', 'negativeDelta')


def input_held_counts_projection(value, *, proof=None, recognize_inline=False):
    if not isinstance(value, dict) or value.get('event') != 'input-signal-activity':
        return None
    marked = 'heldOnlyZeroCountsV1' in value
    if not marked and not recognize_inline:
        return None
    if marked and (type(value['heldOnlyZeroCountsV1']) is not int or value['heldOnlyZeroCountsV1'] != 1):
        return {'state': 'unsupported-schema'}
    proof = proof if proof is not None else input_activity_proof_projection(value)
    if not proof or proof['state'] != 'restorable':
        return {'state': 'unqualified-proof'} if marked else None

    def zero(obj, key):
        return type(obj.get(key)) is int and obj[key] == 0

    def queue_ok(obj):
        return (isinstance(obj, dict) and type(obj.get('schemaVersion')) is int and obj['schemaVersion'] == 1 and
                obj.get('callingThreadQueueReadOk') is True and
                'callingThreadQueueError' in obj and obj['callingThreadQueueError'] is None)

    invalid = {'state': 'invalid-window'} if marked else None
    rows = value.get('eventRows')
    if (not isinstance(rows, list) or not 1 <= len(rows) <= 64 or len(rows) != value.get('totalRows') or
            value.get('selfSendBatches') != [] or not queue_ok(value.get('keyboardModifiers')) or
            not queue_ok(value.get('keyStateEvidence')) or
            not all(zero(value, k) for k in ('recordedEvents', 'diagnosticFailures', 'unknownSelfSourceBatches',
                                            'rawMouseCallbacksNotDecoded'))):
        return invalid
    for item in rows:
        if not isinstance(item, dict) or not zero(item, 'events'):
            return invalid
        channel = item.get('channel')
        if channel in ('YMCC-SendInput-request', 'YMCC-SendInput-count-prefix-assumption'):
            held, unused = 'selfHeldAssumption', 'observedHeld'
        elif channel in ('existing-low-level-keyboard', 'existing-raw-keyboard', 'existing-low-level-mouse'):
            held, unused = 'observedHeld', 'selfHeldAssumption'
        else:
            return invalid
        if item.get(held) is not True or unused not in item or item[unused] is not None:
            return invalid
        if marked and any(k in item for k in HELD_ZERO_COUNTS):
            return {'state': 'conflicting-inline-counts'}
        if not marked and not all(zero(item, k) for k in HELD_ZERO_COUNTS):
            return None
    if not marked:
        return {'state': 'inline'}
    return {'state': 'restorable', 'itemCount': len(rows), 'zeroFieldsPerItem': dict.fromkeys(HELD_ZERO_COUNTS, 0)}


def _annotate_input_edge_projections(record, value):
    projection = input_edge_item_projection(value)
    if projection is not None:
        version = value['edgeItemScopeSchema']
        key = 'inputEdgeItemDefaultsV2' if type(version) is int and version == 2 else 'inputEdgeItemDefaultsV1'
        record[key] = projection
    foreground = input_edge_foreground_projection(value)
    if foreground is not None:
        record['inputEdgeForegroundDefaultsV1'] = foreground


def _json_line_error_position(error, raw, *, initial_line):
    if not isinstance(error, json.JSONDecodeError):
        return {'signature': 'position-unavailable'}
    bom_bytes = 3 if initial_line and raw.startswith(b'\xef\xbb\xbf') else 0
    position = bom_bytes + len(error.doc[:error.pos].encode('utf-8'))
    if position == len(raw):
        signature = 'parser-position-at-line-end'
    elif ((raw.endswith(b'\n') and position == len(raw) - 1) or
          (raw.endswith(b'\r\n') and position == len(raw) - 2)):
        signature = 'parser-position-at-line-ending'
    elif error.msg == 'Unterminated string starting at' and not raw.endswith(b'\n'):
        signature = 'unterminated-string-at-member-eof'
    else:
        signature = 'parser-position-inside-line'
    return {'signature': signature, 'errorByteOffsetInLine': position}


MSI_COST_BUDGET_POLICY = 'VC-MSI-COST-LOG-BUDGET-20261024-R1'
MSI_COST_RECORD_MAX = 16 * 1024
MSI_COST_BOUNDARY_FIELDS = ('queueSnapshotAtomic', 'controllerWrites', 'pipeWrites')


MSI_COST_DEFERRED_ROOT_IDENTITY = ('hostInstanceId', 'epoch', 'powerGeneration')


def msi_cost_deferred_window_identity(row):
    """Read a same-row identity projection without changing its source row."""
    deferred = row.get('msiCostWindowDeferred')
    if not isinstance(deferred, dict) or type(deferred.get('version')) is not int or deferred['version'] not in (3, 4):
        return None
    if any(key in deferred for key in MSI_COST_DEFERRED_ROOT_IDENTITY):
        return {'state': 'mixed-inline-identity', 'reported': None}
    if (deferred.get('logBudgetPolicy') != MSI_COST_BUDGET_POLICY or
            type(deferred.get('recordMaxBytes')) is not int or deferred['recordMaxBytes'] != MSI_COST_RECORD_MAX or
            'kind' in row or 'event' in row or not isinstance(row.get('hostInstanceId'), str) or
            any(type(row.get(key)) is not int or not 0 <= row[key] < 1 << 64 for key in MSI_COST_DEFERRED_ROOT_IDENTITY[1:]) or
            'runId' not in deferred or (deferred['runId'] is not None and not isinstance(deferred['runId'], str)) or
            row.get('runId') != (deferred['runId'] if deferred['runId'] is not None else '')):
        return {'state': 'invalid-window-identity', 'reported': None}
    return {'state': 'reported-same-row-identity', 'reported': {key: row[key] for key in MSI_COST_DEFERRED_ROOT_IDENTITY}}


def msi_pad_cost_payload(row):
    # Count physical windows, never infer a producer decision from a null
    # legacy field, nor treat a retained summary as a complete snapshot.
    record = row.get('steamDeckPadSubmissions')
    selection = row.get('padSelectionV1', 'legacy')
    if 'padSelectionV1' in row and selection not in ('captured','gate-off','other-persona','no-persona','unknown'):
        return 'invalid-selection'
    if 'padSelectionV1' in row:
        if (type(row.get('writerPid')) is not int or not 0 < row['writerPid'] < 2**32 or
                type(row.get('t')) is not int or type(row.get('windowMs')) is not int or row['windowMs'] <= 0):
            return 'invalid-window'
        if row.get('kind') in ('cost-window-failed','cost-window-summary'):
            if 'diagnosticBudget' not in row or 'event' in row or 'msiCostWindowDeferred' in row:
                return 'invalid-window'
        else:
            identity = msi_cost_deferred_window_identity(row)
            boundary = msi_cost_window_boundary_projection(row)
            if (not identity or identity['state']!='reported-same-row-identity' or
                    not boundary or boundary['state']!='restored' or
                    type(row.get('frames')) is not int or not 0 <= row['frames'] < 2**63):
                return 'invalid-window'
    budget = row.get('diagnosticBudget')
    if 'diagnosticBudget' in row:
        if not isinstance(budget,dict) or budget.get('completePayloadRetained') is not False or record is not None:
            return 'unverified-budget'
        state = budget.get('state')
        if (type(budget.get('schemaVersion')) is not int or
                budget.get('policy') != MSI_COST_BUDGET_POLICY):
            return 'unverified-budget'
        size = budget.get('originalRecordBytes')
        if (type(budget.get('recordMaxBytes')) is not int or budget['recordMaxBytes']!=MSI_COST_RECORD_MAX
                or 'originalRecordBytes' not in budget or
                (size is not None if state=='cost-window-failed' else not (type(size) is int and MSI_COST_RECORD_MAX<size<2**31))):
            return 'unverified-budget'
        if (budget['schemaVersion']==1 and state in ('cost-window-summary','cost-window-failed')
                and row.get('kind')==state and budget.get('identityTextMayBeTruncated') is True
                and type(row.get('capturedFrames')) is int and 0 <= row['capturedFrames'] < 2**63
                and (state=='cost-window-failed' or budget.get('reason')=='non-bulk-metadata-over-budget')):
            return state
        if (budget['schemaVersion'] not in (1,2) or state!='bulk-evidence-omitted' or
                'usbipTransport' not in row or row['usbipTransport'] is not None or
                budget.get('omittedFields')!=['steamDeckPadSubmissions','usbipTransport'] or
                'steamDeckPadSubmissions' not in row):
            return 'unverified-budget'
        if isinstance(row.get('steamDeckPadSubmissionSummary'),dict):
            return 'budget-summary' if selection in ('legacy','captured') else 'selection-conflict'
        if selection=='captured':
            return 'selection-conflict'
        if selection in ('legacy','unknown'):
            return 'budget-null-unknown'
    if 'steamDeckPadSubmissions' not in row:
        return 'absent' if selection in ('legacy','unknown') else 'selection-conflict'
    if record is None:
        if selection=='captured':
            return 'selection-conflict'
        return 'null-unknown' if selection in ('legacy','unknown') else selection
    if not isinstance(record,dict):
        return 'invalid-payload'
    return 'object' if selection in ('legacy','captured') else 'selection-conflict'


def deck_pad_masks(bits):
    """Decoded Steam Deck report, not expected input or an SDK delivery receipt."""
    return (bits >> 19) & 3, (bits >> 17) & 3


def msi_compact_pad_witnesses(row):
    """Two independent observations. Never join by packet counter or infer delivery."""
    if 'steamDeckPadSubmissionSummary' not in row and 'usbipTransportSummary' not in row:
        return None
    submitted = row.get('steamDeckPadSubmissionSummary')
    transport = row.get('usbipTransportSummary')
    snapshot = transport.get('snapshot') if isinstance(transport, dict) else None
    sources = (('submitted', submitted, 'SubmittedPadWitness'), ('cached', snapshot, 'CachedPadWitness'))
    if not any(isinstance(owner, dict) and field in owner for _, owner, field in sources):
        return None
    def unsigned(n, bits):
        return type(n) is int and 0 <= n < 1 << bits
    budget = row.get('diagnosticBudget')
    identity = msi_cost_deferred_window_identity(row)
    valid = (isinstance(budget, dict) and budget.get('schemaVersion') == 2 and
             msi_pad_cost_payload(row) in ('budget-summary', 'budget-null-unknown', 'gate-off') and
             identity and identity['state'] == 'reported-same-row-identity' and
             (msi_cost_window_boundary_projection(row) or {}).get('state') == 'restored' and
             unsigned(row.get('writerPid'), 32) and row['writerPid'] and unsigned(row.get('frames'), 63) and
             unsigned(row.get('windowMs'), 63) and row['windowMs'] and unsigned(row.get('t'), 63))
    result = {}
    for side, owner, field in sources:
        if not isinstance(owner, dict) or field not in owner:
            continue
        value = owner[field]
        if not valid:
            result[side] = dict(state='unverified-window')
            continue
        if side == 'cached' and not (
                type(transport.get('version')) is int and transport['version'] == 3 and
                transport.get('completePayloadRetained') is False and transport.get('omission') is None and
                transport.get('controllerGenerationCurrentBefore') is True and
                transport.get('controllerGenerationCurrentAfter') is True):
            result[side] = dict(state='unverified-cache')
            continue
        if value is None:
            result[side] = dict(state='unavailable')
            continue
        if not (isinstance(value, dict) and unsigned(value.get('PacketCounter'), 32) and
                unsigned(value.get('TouchMask'), 2) and unsigned(value.get('ClickMask'), 2)):
            result[side] = dict(state='invalid')
            continue
        item = dict(state='reported', packetCounter=value['PacketCounter'],
                    touchMask=value['TouchMask'], clickMask=value['ClickMask'])
        if side == 'submitted':
            if not (unsigned(value.get('SourceTick'), 64) and unsigned(value.get('SampleSequence'), 64)
                    and type(value.get('NeutralCommand')) is bool):
                result[side] = dict(state='invalid')
                continue
            # Preserve the exact uint64 values for JS consumers.
            item.update(sourceTick=str(value['SourceTick']), sampleSequence=str(value['SampleSequence']),
                        neutralCommand=value['NeutralCommand'])
            if 'PadBitsV1' in value:
                pad = value['PadBitsV1']
                if not unsigned(pad, 4):
                    item['state'] = 'invalid-bits'
                else:
                    item['padBitsV1'] = pad
                    if (pad >> 2, pad & 3) != (item['touchMask'], item['clickMask']):
                        item['state'] = 'mask-conflict'
        else:
            bits = value.get('ButtonBitsHex')
            item['buttonBitsHex'] = None
            if bits is not None:
                if not isinstance(bits, str) or not re.fullmatch('[0-9A-F]{16}', bits):
                    item['state'] = 'invalid-bits'
                else:
                    item['buttonBitsHex'] = bits
                    if deck_pad_masks(int(bits, 16)) != (item['touchMask'], item['clickMask']):
                        item['state'] = 'mask-conflict'
        result[side] = item
    return result


class PadWitnessInventory:
    """Bounded physical row counts; cached data never contains mutable reports."""
    def __init__(self):
        self.slots = {}
        self.contexts = {}
        self.mask_checks = {}

    def freeze(self):
        return tuple(tuple(group.items()) for group in (self.slots, self.contexts, self.mask_checks))

    def restore(self, frozen):
        self.slots, self.contexts, self.mask_checks = map(dict, frozen)

    @staticmethod
    def _record(slots, key, line):
        count, first, _ = slots.get(key, (0, line, line))
        slots[key] = (count + 1, first, line)

    def observe(self, row, line):
        witnesses = msi_compact_pad_witnesses(row)
        if not witnesses:
            return
        for side, witness in witnesses.items():
            state = witness['state']
            self._record(self.slots, side + ':' + state, line)
            # A valid legacy observation can have masks but no raw bits.
            # Missing or invalid witnesses are not attempts to check bits.
            if state == 'reported':
                field = 'padBitsV1' if side == 'submitted' else 'buttonBitsHex'
                state = 'missing-bits' if witness.get(field) is None else 'consistent'
            if state in ('missing-bits', 'consistent', 'mask-conflict', 'invalid-bits'):
                self._record(self.mask_checks, side + ':' + state, line)
        # Producer selection and the later cache read are independent. Even
        # equal packet counters cannot establish the same frame.
        submitted = witnesses.get('submitted', {}).get('state') == 'reported'
        cached = witnesses.get('cached', {}).get('state') == 'reported'
        if submitted and cached:
            self._record(self.contexts, 'both-reported', line)
        elif cached and row.get('padSelectionV1') == 'gate-off':
            self._record(self.contexts, 'cached-with-gate-off', line)
        elif submitted:
            omission = msi_pad_sdk_omission(row)
            if omission in ('stale-before-read','reference-unavailable','skipped-before-read','retired-during-read'):
                self._record(self.contexts, 'submitted-with-' + omission, line)

    @staticmethod
    def _counts(slots):
        return dict(rowsByState={k:v[0] for k,v in slots.items()},
                    firstLines={k:v[1] for k,v in slots.items()},
                    lastLines={k:v[2] for k,v in slots.items()})

    def report(self):
        result = self._counts(self.slots)
        if self.mask_checks:
            result['maskChecksV1'] = dict(**self._counts(self.mask_checks),
                scope='Subset with readable masks. Consistent means raw bits agree within that witness '
                      'only. Missing bits are unknown, not zero. Do not sum sides or infer delivery.')
        if self.contexts:
            result['rowContextsV1'] = dict(**self._counts(self.contexts),
                scope='Selected same-row subsets only. Gate-off is producer pad selection, not worker '
                      'logging state. Do not add to witness counts or correlate packet counters.')
        result['scope'] = ('Separate retained submit and SDK cache witnesses. Rows may overlap. '
                           'Not paired frames, Host binding, report counts, transfer or Steam consumption.')
        return result


def msi_pad_sdk_omission(row):
    """Independent of producer pad selection. Never infer success from absence."""
    compact = 'usbipTransportSummary' in row
    sdk = row.get('usbipTransportSummary' if compact else 'usbipTransport')
    if not isinstance(sdk, dict):
        return None
    early = 'controller-generation-ended-or-reference-unavailable'
    late = 'controller-generation-ended-during-observation'
    reason = sdk.get('omission') if compact or 'omission' in sdk else sdk.get('reason')
    if reason not in (early, late):
        return None
    identity = msi_cost_deferred_window_identity(row)
    if (not identity or identity['state'] != 'reported-same-row-identity' or
            type(row.get('writerPid')) is not int or not 0 < row['writerPid'] < 2**32 or
            type(row.get('t')) is not int or type(row.get('windowMs')) is not int or row['windowMs'] <= 0 or
            row.get('padSelectionV1') in ('other-persona','no-persona') or
            msi_pad_cost_payload(row) not in ('object','null-unknown','gate-off','budget-summary','budget-null-unknown') or
            sdk.get('snapshot') is not None):
        return 'unverified'
    if compact:
        if (type(sdk.get('version')) is not int or sdk['version'] != 3 or
                sdk.get('completePayloadRetained') is not False or 'snapshot' not in sdk or
                'reason' in sdk or 'diagnosticBudget' not in row):
            return 'unverified'
    elif 'diagnosticBudget' in row:
        return 'unverified'
    elif reason == early:
        if sdk.get('state') != 'omitted' or 'omission' in sdk or 'snapshot' in sdk:
            return 'unverified'
    elif (type(sdk.get('version')) is not int or sdk['version'] != 1 or 'snapshot' not in sdk or
          sdk.get('phase') != 'cost-window-deferred' or sdk.get('persona') != 'steamdeck' or
          type(sdk.get('hostPid')) is not int or sdk['hostPid'] != row['writerPid'] or
          any(type(sdk.get(k)) is not type(row.get(k)) or sdk.get(k) != row.get(k)
              for k in ('hostInstanceId','runId','epoch','powerGeneration'))):
        return 'unverified'
    before = sdk.get('controllerGenerationCurrentBefore')
    if reason == late:
        return ('retired-during-read' if before is True and sdk.get('controllerGenerationCurrentAfter') is False
                else 'unverified')
    if 'controllerGenerationCurrentAfter' in sdk:
        return 'unverified'
    if 'controllerGenerationCurrentBefore' not in sdk:
        return 'skipped-before-read'
    return ('stale-before-read' if before is False else
            'reference-unavailable' if before is True else 'unverified')


def cost_compaction_member_evidence(filename, rows, metadata, data):
    """Pair only parsed marker IDs within one retained member,never across rotations."""
    kinds = ('log-retention-begin', 'log-retention-end')
    groups = {};marker_rows = invalid_ids = untracked = 0;invalid_refs = []
    def uint(value):return type(value) is int and 0 <= value < (1 << 64)
    def project(row, line, begin):
        result = {'line': line, 'reported': {}, 'fieldIssues': []}
        specs = [('retainedSourceBytes', uint), ('historyComplete', lambda v: v is False)]
        if begin:
            specs += [('writerPid', lambda v: type(v) is int and 0 < v < (1 << 32)),
                ('sourceBytes', uint), ('droppedPrefixBytes', uint),
                ('policy', lambda v: v == 'newest-lines-single-active-20MB' if isinstance(v, str) else False),
                ('sourceEndedWithNewline', lambda v: type(v) is bool),
                ('sourceOrder', lambda v: v == 'retained-file-order;not-process-session-proof' if isinstance(v, str) else False)]
        else:specs += [('partialTailRetained', lambda v: type(v) is bool), ('newRowsFollow', lambda v: v is True)]
        for key, valid in specs:
            if key not in row:result['fieldIssues'].append(key + ':missing')
            elif valid(row[key]):result['reported'][key] = row[key]
            else:result['fieldIssues'].append(key + ':invalid-type-or-value')
        return result
    for line, row in rows:
        event = row.get('event')
        if event not in kinds:continue
        marker_rows += 1;identifier = row.get('compactionId')
        if not (isinstance(identifier, str) and len(identifier) == 32 and re.fullmatch('[0-9a-f]{32}', identifier)):
            invalid_ids += 1
            if len(invalid_refs) < 4:invalid_refs.append({'line': line, 'event': event, 'reason': 'invalid-compaction-id'})
            continue
        if identifier not in groups:
            if len(groups) >= 16:untracked += 1;continue
            groups[identifier] = {'compactionId': identifier, 'beginCount': 0, 'endCount': 0, 'begin': None, 'end': None}
        item = groups[identifier];key = 'begin' if event == kinds[0] else 'end'
        item[key + 'Count'] += 1
        if item[key] is None:item[key] = project(row, line, key == 'begin')
    wanted = {item[key]['line'] for item in groups.values() for key in ('begin', 'end') if item[key] is not None}
    spans = {};offset = 0;number = 1
    while wanted and offset < len(data):
        newline = data.find(b'\n', offset);stop = len(data) if newline < 0 else newline + 1
        if number in wanted:spans[number] = (offset, stop, newline >= 0);wanted.remove(number)
        offset = stop;number += 1
    for item in groups.values():
        item.update(status='unverified', issues=[], writerPid=None, writerLifetimeKnown=False,
            retainedRangeBytesConsistent=None, observedBetweenMarkerBytes=None, expectedBetweenMarkerBytes=None)
        begin, end = item['begin'], item['end']
        if begin and 'writerPid' in begin['reported']:item['writerPid'] = str(begin['reported']['writerPid'])
        if item['beginCount'] > 1 or item['endCount'] > 1:item['status'] = 'ambiguous-duplicate-marker-id';continue
        if begin is None or end is None:item['status'] = 'missing-begin-in-member' if begin is None else 'missing-end-in-member';continue
        if begin['fieldIssues'] or end['fieldIssues']:item['status'] = 'invalid-marker-fields';continue
        a, b = begin['reported'], end['reported'];issues = item['issues']
        if begin['line'] >= end['line']:issues.append('end-not-after-begin')
        if a['droppedPrefixBytes'] > a['sourceBytes'] or a['retainedSourceBytes'] != a['sourceBytes'] - a['droppedPrefixBytes']:
            issues.append('source-prefix-retained-bytes-disagree')
        if a['retainedSourceBytes'] != b['retainedSourceBytes']:issues.append('begin-end-retained-bytes-disagree')
        separator = a['retainedSourceBytes'] > 0 and not a['sourceEndedWithNewline']
        if b['partialTailRetained'] != separator:issues.append('partial-tail-flags-disagree')
        first, last = spans.get(begin['line']), spans.get(end['line'])
        if first is not None and last is not None and last[0] >= first[1]:
            item['observedBetweenMarkerBytes'] = last[0] - first[1]
            item['expectedBetweenMarkerBytes'] = a['retainedSourceBytes'] + int(separator)
            item['retainedRangeBytesConsistent'] = item['observedBetweenMarkerBytes'] == item['expectedBetweenMarkerBytes']
            item['endMarkerEndsWithNewline'] = last[2]
            if (separator and item['retainedRangeBytesConsistent'] and
                    data[last[0]-2:last[0]] == b'\n\n'):
                issues.append('reported-partial-source-already-terminated')
            if not item['retainedRangeBytesConsistent']:issues.append('retained-range-byte-length-disagrees')
        else:issues.append('marker-byte-range-unavailable')
        item['status'] = 'inconsistent-marker-evidence' if issues else 'consistent-retained-range'
    return {'file': filename, **metadata, 'scope': 'parsed-cost-retention-markers-and-retained-byte-spans-in-this-member',
        'markerRowsObserved': marker_rows, 'invalidIdMarkerRows': invalid_ids, 'invalidIdFirstReferences': invalid_refs,
        'untrackedMarkerRows': untracked, 'maxTrackedCompactionIds': 16, 'selection': 'first16-valid-distinct-ids',
        'compactions': list(groups.values()), 'historyCompleteProven': False, 'physicalInputLossInferred': False,
        'sourceContentOrDurabilityProven': False, 'crossFilePairsMerged': False}


def cost_append_separator(body, marker):
    """Exact adjacent HostCostLog receipt, not a writer identity or durability claim."""
    compact = marker.startswith(b'{"costTailV1":"')
    if not (compact or marker.startswith(b'{"event":"cost-tail-separated",')) or not 1 < len(body) <= 65537:
        return False
    if not body.endswith(b'\n') or len(marker) > 128:
        return False
    if compact:
        return (len(marker) == 62 and
                marker == b'{"costTailV1":"' + base64.b64encode(hashlib.sha256(body[:-1]).digest()) + b'"}\n')
    match = re.fullmatch(rb'\{"event":"cost-tail-separated","bodySha256":"([0-9a-f]{64})"\}\n', marker)
    return bool(match and hashlib.sha256(body[:-1]).hexdigest().encode('ascii') == match[1])


def cost_append_tail_lines(data):
    if not data or (b'{"event":"cost-tail-separated",' not in data and b'{"costTailV1":"' not in data):
        return set()
    tails = set()
    previous = b''
    for number, raw in enumerate(io.BytesIO(data), 1):
        if cost_append_separator(previous, raw):
            tails.add(number - 1)
        previous = raw
    return tails


def cost_compacted_tail_lines(data):
    """LF added by HostCostLog compaction is not a source record terminator."""
    if not data or b'partialTailRetained' not in data or not re.search(
            rb'"partialTailRetained"[ \t]*:[ \t]*true', data):
        return set()

    def markers():
        for line, raw in enumerate(io.BytesIO(data), 1):
            if b'log-retention-' not in raw and b'\\u' not in raw:
                continue
            if len(raw)>1024**2:
                continue
            try:
                value=evidence_json_loads(raw.decode('utf-8-sig' if line==1 else 'utf-8'))
            except (ValueError, RecursionError):
                continue
            if isinstance(value,dict) and value.get('event') in ('log-retention-begin','log-retention-end'):
                yield line,value

    evidence=cost_compaction_member_evidence('input-host-cost.log',markers(),{},data)
    return _compaction_tail_set(evidence)


def _compaction_tail_set(evidence):
    return {pair['end']['line']-1 for pair in evidence['compactions']
            if pair['status']=='consistent-retained-range' and pair['endMarkerEndsWithNewline']
            and pair['end']['reported']['partialTailRetained'] and pair['end']['line']>pair['begin']['line']+1}


def msi_cost_window_boundary_projection(row):
    deferred = row.get('msiCostWindowDeferred') if isinstance(row, dict) else None
    if not isinstance(deferred, dict) or type(deferred.get('version')) is not int or deferred['version'] != 4:
        return None
    if any(key in deferred for key in MSI_COST_BOUNDARY_FIELDS):
        return {'state': 'conflicting-inline-fields'}
    if ('event' in row or 'kind' in row or not isinstance(deferred.get('queue'), dict) or
            deferred.get('logBudgetPolicy') != MSI_COST_BUDGET_POLICY or
            type(deferred.get('recordMaxBytes')) is not int or deferred['recordMaxBytes'] != MSI_COST_RECORD_MAX):
        return {'state': 'invalid-window-context'}
    return {'state': 'restored', 'fields': dict.fromkeys(MSI_COST_BOUNDARY_FIELDS, False)}


def payload_records(name, data, file_id, fmt, *, steam_export_context=None, include_invalid_json_positions=False,
                    start_offset=0, start_line=1, verified_cost_volume=False):
    if fmt == 'json-document':
        try:
            if len(data) > 8 * 1024 * 1024:
                raise ValueError('document parse budget exceeded; raw bytes follow')
            yield {'record': 'json_document', 'fileId': file_id, 'value': evidence_json_loads(data)}
            return
        except (ValueError, UnicodeError) as ex:
            yield {'record': 'parse_notice', 'fileId': file_id, 'error': str(ex), 'rawBytesRetained': True,**json_rejection_evidence(ex)}
    stream = io.BytesIO(data)
    stream.seek(start_offset)
    tdp_stream = not any(separator in name for separator in ('/', '!', '\\')) and canonical_name(name) in ('tdp.log', 'tdp-detail.log')
    fan_api_stream = not any(separator in name for separator in ('/', '!', '\\')) and canonical_name(name) == 'fan-api.log'
    tdp_helper_start_stream = TDP_HELPER_START_ROOT_MEMBER.fullmatch(name) is not None
    frontend_stream = FRONTEND_CANONICAL_MESSAGE_MEMBER.fullmatch(name) is not None
    steam_recovery_stream = STEAM_RECOVERY_ROOT_MEMBER.fullmatch(name) is not None
    native_projection_stream = NATIVE_FILE_PROJECTION_MEMBER.fullmatch(name) is not None
    virtual_gamepad_stream = TARGET_RETURN_MIRROR_MEMBER.fullmatch(name) is not None
    target_return_stream = native_projection_stream or virtual_gamepad_stream
    dedicated_frame_stream = name in VIRTUAL_FRAME_FILES
    virtual_periodic_stream = virtual_gamepad_stream or VIRTUAL_GAMEPAD_SAMPLES_MEMBER.fullmatch(name) is not None
    gyro_storage_stream = native_projection_stream or GYRO_FILE_PROJECTION_MEMBER.fullmatch(name) is not None
    virtual_journal_stream = name == 'virtual-adaptation.log'
    fan_host_stream = not any(separator in name for separator in ('/', '!', '\\')) and canonical_name(name) in (
        'fan-host-fault.log', 'yeman-fan-host-runtime.log')
    battery_client_stream = BATTERY_CLIENT_IDENTITY_MEMBER.fullmatch(name) is not None
    msi_cost_stream = (verified_cost_volume or
                       re.fullmatch(r'input-host-cost\.log(?:\.(?:prev|previous|pending|[0-9]+))?', name) is not None)
    compacted_tails = cost_compacted_tail_lines(data) if msi_cost_stream and fmt == 'json-lines' else set()
    append_tails = cost_append_tail_lines(data) if msi_cost_stream and fmt == 'json-lines' else set()
    line, offset, continued = start_line, start_offset, False
    while True:
        raw = stream.readline(LINE_BYTES)
        if not raw:
            break
        terminated = raw.endswith(b'\n')
        chunk = continued or (not terminated and stream.tell() < len(data))
        row = {'record': 'raw_line_chunk' if chunk else 'text_line', 'fileId': file_id,
               'line': line, 'byteOffset': offset, 'byteLength': len(raw), 'endsWithNewline': terminated}
        if fmt == 'text-or-opaque':
            row['lineBasis'] = 'LF-byte-delimited;not-an-event-count'
        try:
            text = raw.decode('utf-8')
            if '\x00' in text:
                raise UnicodeError('opaque/binary data')
            if fmt == 'json-lines' and not chunk and text.strip():
                try:
                    row['value'] = evidence_json_loads(text.removeprefix('\ufeff') if offset == 0 else text)
                    row['record'] = 'json_record'
                    if name in ('focus-trace.log', 'focus-trace.log.1'):
                        _annotate_input_edge_projections(row, row['value'])
                        ledger = input_key_state_ledger_projection(row['value'])
                        if ledger is not None:
                            row['inputKeyStateLedgerCopiesV1'] = ledger
                        proof = input_activity_proof_projection(row['value'], ledger=ledger)
                        if proof is not None:
                            row['inputActivityProofLimitsV1'] = proof
                        held = input_held_counts_projection(row['value'], proof=proof)
                        if held is not None:
                            row['inputHeldOnlyZeroCountsV1'] = held
                    if native_projection_stream and steam_export_context is not None:
                        reason, relation = _steam_game_link_export_relation(row['value'], steam_export_context, raw)
                        if relation is not None:
                            row['steamGameLinkExportStartRelation'] = relation
                        elif reason is not None:
                            row['steamGameLinkExportStartUnavailable'] = {'schemaVersion': 1, 'reason': reason,
                                'rawLineSha256': hashlib.sha256(raw).hexdigest()}
                    if steam_recovery_stream:
                        projection = steam_recovery_waiting_routes_projection(row['value'])
                        if projection is not None:
                            row['steamRecoveryWaitingRoutes'] = projection
                        projection = steam_recovery_terminal_copy_projection(row['value'])
                        if projection is not None:
                            row['steamRecoveryTerminalCopy'] = projection
                        projection = steam_recovery_dual_terminal_copies_projection(row['value'])
                        if projection is not None:
                            row['steamRecoveryDualTerminalCopies'] = projection
                        projection = steam_recovery_result_copy_projection(row['value'])
                        if projection is not None:
                            row['steamRecoveryResultCopy'] = projection
                    if tdp_helper_start_stream:
                        projection = tdp_helper_start_context_projection(row['value'])
                        if projection is not None:
                            row['tdpHelperStartContext'] = projection
                    if tdp_stream:
                        if canonical_name(name) == 'tdp.log':
                            projection = tdp_schedule_preparation_projection(row['value'])
                            if projection is not None:
                                row['tdpSchedulePreparation'] = projection
                        if canonical_name(name) == 'tdp-detail.log':
                            projection = tdp_floating_no_probe_projection(row['value'])
                            if projection is not None:
                                row['tdpFloatingNoProbe'] = projection
                            projection = tdp_time_offset_projection(row['value'])
                            if projection is not None:
                                row['tdpTimeOffset'] = projection
                        projection = msi_wmi_call_defaults_projection(row['value'])
                        if projection is not None:
                            row['msiWmiCallDefaults'] = projection
                    if fan_api_stream:
                        projection = fan_heartbeat_receipt_projection(row['value'])
                        if projection is not None:
                            row['fanHeartbeatReceipt'] = projection
                    if frontend_stream:
                        projection = frontend_canonical_message_projection(row['value'])
                        if projection is not None:
                            row['frontendCanonicalMessage'] = projection
                        projection = frontend_trace_message_projection(row['value'])
                        if projection is not None:
                            row['frontendTraceFromMessage'] = projection
                    if battery_client_stream:
                        projection = battery_client_identity_projection(row['value'])
                        if projection is not None:
                            row['batteryChargeClientIdentity'] = projection
                    # Keep the JSON and its physical coordinates even when the
                    # source writer never supplied a record terminator.
                    if line in append_tails:
                        row['costSourceTailV1'] = 'append-separator'
                    elif msi_cost_stream and (not terminated or line in compacted_tails):
                        row['costSourceTailV1'] = 'unterminated' if not terminated else 'compaction-separator'
                    elif msi_cost_stream:
                        projection = msi_cost_window_boundary_projection(row['value'])
                        if projection is not None:
                            row['msiCostWindowBoundaries'] = projection
                        if isinstance(row['value'], dict) and 'padSelectionV1' in row['value']:
                            row['padPayloadStateV1'] = msi_pad_cost_payload(row['value'])
                        if isinstance(row['value'], dict) and (omission := msi_pad_sdk_omission(row['value'])):
                            row['padSdkOmissionV1'] = omission
                        if isinstance(row['value'], dict) and (witnesses := msi_compact_pad_witnesses(row['value'])):
                            row['padWitnessesV1'] = witnesses
                    if gyro_storage_stream:
                        projection = gyro_calibration_storage_projection(row['value'])
                        if projection is not None:
                            row['gyroCalibrationStorage'] = projection
                    if virtual_periodic_stream:
                        projection = tick_reason_projection(row['value'])
                        if projection is not None:
                            row['tickReasonMaps'] = projection
                        projection = periodic_keyboard_modifiers_projection(row['value'])
                        if projection is not None:
                            row['periodicKeyboardModifiers'] = projection
                        projection = idle_empty_channels_projection(row['value'])
                        if projection is not None:
                            row['idleEmptyChannels'] = projection
                        projection = backend_cost_routes_projection(row['value'])
                        if projection is not None:
                            row['gamepadBackendCostRoutes'] = projection
                        if isinstance(row['value'], dict) and row['value'].get('event') == 'input-idle-window':
                            projection = idle_window_counter_metadata_projection(row['value'])
                            if projection is not None:
                                row['idleWindowCounterMetadata'] = projection
                    if target_return_stream:
                        projection = target_return_record_scope_projection(row['value'])
                        if projection is not None:
                            row['targetReturnRecordScope'] = projection
                    # Native and its virtual event mirror share the compact
                    # frame payload. The separate file admits only periodic rows.
                    if (native_projection_stream or virtual_gamepad_stream or
                            (dedicated_frame_stream and isinstance(row['value'],dict) and
                             dedicated_periodic_frame(row['value']))):
                        projection = common_frame_copies_projection(row['value'])
                        if projection is not None:
                            row['commonFrameCopies'] = projection
                        if name.startswith('native-detail.') or dedicated_frame_stream:
                            defaults = inactive_frame_defaults_projection(row['value'])
                            if defaults is not None:
                                row['inactiveFrameDefaults'] = defaults
                    if native_projection_stream:
                        projection = steam_light_lease_receipt_projection(row['value'])
                        if projection is not None:
                            row['steamLightLeaseReceipt'] = projection
                        projection = oem_hid_read_flags_projection(row['value'])
                        if projection is not None:
                            row['oemHidReadFlags'] = projection
                        projection = late_hide_stage_defaults_projection(row['value'])
                        if projection is not None:
                            row['lateHideStageDefaults'] = projection
                        projection = oem_key_catalog_projection(row['value'])
                        if projection is not None:
                            row['oemKeyCatalog'] = projection
                        projection = hidhide_target_inventory_projection(row['value'])
                        if projection is not None:
                            row['hidHideTargetInventoryCopies'] = projection
                        projection = screen_menu_origin_projection(row['value'])
                        if projection is not None:
                            row['screenMenuOrigin'] = projection
                        projection = screen_menu_output_defaults_projection(row['value'])
                        if projection is not None:
                            row['screenMenuOutputDefaults'] = projection
                        projection = screen_menu_route_projection(row['value'])
                        if projection is not None:
                            row['screenMenuRoute'] = projection
                        projection = screen_menu_focus_cache_projection(row['value'])
                        if projection is not None:
                            row['screenMenuFocusCache'] = projection
                        projection = foreground_refresh_writer_job_projection(row['value'])
                        if projection is not None:
                            row['foregroundRefreshWriterJob'] = projection
                        projection = foreground_idle_retry_projection(row['value'])
                        if projection is not None:
                            row['foregroundIdleRetryDefaults'] = projection
                        expanded, slot_state = restore_win5_guide_slot_defaults(row['value'])
                        omission = win5_guide_omission_projection(row['value'])
                        if omission is not None:
                            row['win5GuideOmissionV1'] = omission
                        epoch_mismatch = win5_guide_read_epoch_projection(row['value'])
                        if epoch_mismatch is not None:
                            row['win5GuideReadEpochMismatchV1'] = epoch_mismatch
                        projection = bus_rate_sample_derived_projection(row['value'])
                        if projection is not None:
                            row['busRateSampleDerived'] = projection
                        projection = sleep_device_tree_idle_projection(row['value'])
                        if projection is not None:
                            row['sleepDeviceTreeIdleDetails'] = projection
                        projection = common_hid_read_scope_projection(row['value'])
                        if projection is not None:
                            row['commonHidReadScope'] = projection
                        projection = monitor_inventory_failure_projection(row['value'])
                        if projection is not None:
                            row['monitorInventoryFailureDefaults'] = projection
                        projection = monitor_inventory_fallback_flags_projection(row['value'])
                        if projection is not None:
                            row['monitorInventoryFallbackFlags'] = projection
                        projection = monitor_inventory_process_birth_projection(row['value'])
                        if projection is not None:
                            row['monitorInventoryProcessBirth'] = projection
                        projection = xinput_analog_zero_projection(row['value'])
                        if projection is not None:
                            row['xinputAnalogZeros'] = projection
                        projection = xinput_digital_change_projection(row['value'])
                        if projection is not None:
                            row['xinputDigitalChange'] = projection
                        projection = xinput_default_slot_context_projection(row['value'])
                        if projection is not None:
                            row['xinputDefaultSlotContext'] = projection
                        projection = native_ui_action_link_projection(row['value'])
                        if projection is not None:
                            row['nativeUiActionLink'] = projection
                        projection = system_xinput_disconnected_slots_projection(row['value'])
                        if projection is not None:
                            row['systemXinputDisconnectedSlots'] = projection
                        projection = mouse_empty_foreground_projection(row['value'])
                        if projection is not None:
                            row['mouseEmptyForeground'] = projection
                        projection = mouse_backend_defaults_projection(row['value'])
                        if projection is not None:
                            row['mouseBackendDefaults'] = projection
                        if slot_state is not None:
                            row['win5GuideSlotDefaults'] = {'state': slot_state}
                            if slot_state == 'restored':
                                row['win5GuideSlotDefaults']['slots'] = expanded['slots']
                        projection = win5_guide_read_window_projection(row['value'])
                        if projection is not None:
                            row['win5GuideReadWindow'] = projection
                        projection = native_control_field_order_projection(row['value'])
                        if projection is not None:
                            row['nativeControlFieldOrder'] = projection
                        projection = touchpad_idle_cursor_observer_projection(row['value'])
                        if projection is not None:
                            row['touchpadIdleCursorObserver'] = projection
                        projection = touchpad_idle_exit_release_projection(row['value'])
                        if projection is not None:
                            row['touchpadIdleExitRelease'] = projection
                        projection = touchpad_idle_cursor_context_projection(row['value'])
                        if projection is not None:
                            row['touchpadIdleCursorContext'] = projection
                        projection = ui_output_scope_projection(row['value'])
                        if projection is not None:
                            row['uiOutputScope'] = projection
                        projection = summon_selection_defaults_projection(row['value'])
                        if projection is not None:
                            row['summonSelectionDefaults'] = projection
                        projection = summon_preflight_defaults_projection(row['value'])
                        if projection is not None:
                            row['summonPreflightDefaults'] = projection
                        projection = connection_truth_scope_projection(row['value'])
                        if projection is not None:
                            row['connectionTruthScope'] = projection
                        projection = physical_identity_scope_projection(row['value'])
                        if projection is not None:
                            row['physicalIdentityScope'] = projection
                        projection = physical_identity_hid_path_projection(row['value'])
                        if projection is not None:
                            row['physicalIdentityHidPath'] = projection
                        projection = physical_identity_selection_paths_projection(row['value'])
                        if projection is not None:
                            row['physicalIdentitySelectionPaths'] = projection
                        projection = rog_discovery_scope_projection(row['value'])
                        if projection is not None:
                            row['rogDiscoveryScope'] = projection
                        projection = rog_tree_noise_scope_projection(row['value'])
                        if projection is not None:
                            row['rogTreeNoiseScope'] = projection
                        projection = input_host_dequeue_reason_projection(row['value'])
                        if projection is not None:
                            row['inputHostDequeueReason'] = projection
                    if fan_host_stream:
                        projection = fan_dispatch_begin_copies_projection(row['value'])
                        runtime_projection = fan_runtime_envelope_projection(row['value'])
                        if runtime_projection is not None:
                            row['fanRuntimeEnvelopeDefaults'] = runtime_projection
                        if projection is not None:
                            row['fanDispatchBeginCopies'] = projection
                        projection = fan_remote_settlement_resource_projection(row['value'])
                        if projection is not None:
                            row['fanRemoteSettlementResource'] = projection
                    if virtual_journal_stream:
                        projection = virtual_journal_writer_copies(row['value'])
                        if projection is not None:
                            row['virtualJournalWriterCopies'] = projection
                        projection = virtual_step_producer_copies(row['value'])
                        if projection is not None:
                            row['virtualStepProducerCopies'] = projection
                except ValueError as ex:
                    row.update(raw=text, parseError=str(ex), record='invalid_json_line')
                    row.update(json_rejection_evidence(ex))
                    if include_invalid_json_positions:
                        row['_invalidJsonPosition'] = _json_line_error_position(ex, raw, initial_line=offset == 0)
            else:
                row['raw'] = text
        except UnicodeError:
            row['rawBase64'] = base64.b64encode(raw).decode('ascii')
            row['encoding'] = 'opaque-bytes'
        if 'rawBase64' in row or (fmt == 'text-or-opaque' and chunk):
            row['byteExcerptIndex'] = byte_excerpt_index(raw, offset)
        yield row
        offset += len(raw)
        continued = chunk and not terminated
        if terminated:
            line += 1
            continued = False


EXPORT_METADATA_ROLES = {
    'ai-log-index.jsonl': 'export-index-metadata',
    'AI-READING-GUIDE.json': 'export-reading-guide-metadata',
}


def metadata_payload_records(records, name, role):
    """Annotate reserved entry payloads; their contents remain untrusted evidence.

    Keep the old row kinds/value/raw bytes. A nested index fileId is not an ID
    issued by this reader, even when its text happens to match the wrapper.
    """
    for row in records:
        row.update(evidenceRole=role, runtimeEvent=False, sourceEntry=name,
                   fileIdNamespace='ai-reader-envelope')
        if role == 'export-index-metadata' and isinstance(row.get('value'), dict) and 'fileId' in row['value']:
            row['valueFileIdNamespace'] = 'export-index'
        yield row


_MOTION_CADENCE_V1 = {
    'input-capture.jsonl': 'frame-detail-and-events',
    'gyro-motion-samples.log': 'periodic-status',
    'monitor-detail.log': 'gated-monitor-snapshots',
    'gyro-motion.log': 'events-or-legacy-mixed',
    'virtual-gamepad.log': 'virtual-events-or-legacy-mixed',
    'virtual-gamepad-samples.log': 'virtual-performance-samples',
    'virtual-gamepad-frames.log': 'virtual-periodic-frames',
    'controller-motion-evidence.json': 'export-snapshot',
}


def virtual_switch_wait_repeat(row):
    if not isinstance(row, dict) or row.get('switchWaitSample') is not True:
        return False
    if any(k in row for k in ('ok','success','terminal','outcome','error','errorCode','result')):
        return False
    def counter(key):
        return type(row.get(key)) is int and 0 <= row[key] < 2**64
    event = row.get('event')
    if event == 'input-host-switch-settle':
        return counter('deferMs') and counter('settleMs')
    if event == 'input-host-player-start-work':
        return row.get('action') == 'consuming'
    return event == 'input-host-switch-audit' and (row.get('beat') in ('enqueue','throttled') or
        (row.get('beat') == 'dequeue' and counter('waitedMs') and counter('deferCount')))


def quarantine_repeat_sample(row):
    return (isinstance(row, dict) and row.get('event') in (
                'input-host-quarantine-endpoint-probe', 'input-host-quarantine-restore-held')
            and row.get('quarantineRepeatSample') is True
            and row.get('ok', True) is True and row.get('success', True) is True)


def virtual_repeat_kind(row):
    # Derived labels, never accept a raw event spelling as a repeat marker.
    if quarantine_repeat_sample(row):
        return 'quarantine-repeat'
    if virtual_switch_wait_repeat(row):
        return 'switch-wait-repeat'
    return None


def _cadence_row_class(role, row):
    # Fixed vocabulary only. A file role cannot classify every retained line.
    if role == 'frame-detail-and-events':
        kind = row.get('kind')
        if not isinstance(kind,str) or not kind.strip():
            return 'unclassified'
        return kind if kind in ('sample','controller-family-imu','sample-queue-drop') else 'other'
    event = row.get('event')
    if not isinstance(event,str) or not event.strip():
        return 'unclassified'
    if role in ('virtual-events-or-legacy-mixed','virtual-performance-samples','virtual-periodic-frames'):
        if repeat := virtual_repeat_kind(row):
            return repeat
        if event=='input-host-frame-evidence':
            return 'frame-'+frame_snapshot_kind(row)
        if event in ('input-idle-window','input-capture-tick-cost','input-capture-ui-cost','system-xinput-heartbeat'):
            return event
        return 'other'
    if role in ('periodic-status','events-or-legacy-mixed'):
        return 'gyro-status-second' if event == 'gyro-status-second' else 'other'
    if role == 'gated-monitor-snapshots' and event == 'monitor-data-snapshot':
        return event if row.get('lane') == 'high-frequency' else 'unclassified'
    return 'other'


def _index_cadence(begin, indexed, validation):
    # A file role, not a measured frequency. Never infer an omitted declaration.
    if indexed is None or 'cadenceV1' not in indexed:
        return
    name = begin['entry']
    if not begin['indexMatched'] or not validation.get('schemaKnown'):
        begin['indexCadenceIssueV1'] = 'unverified-member-or-schema'
        return
    if 'container' in begin or any(c in name for c in ('/', '\\', '!')):
        begin['indexCadenceIssueV1'] = 'not-root-member'
        return
    stream = canonical_name(name)
    role = _MOTION_CADENCE_V1.get(stream)
    if (not role or indexed['cadenceV1'] != role or indexed.get('stream',stream) != stream
            or (role == 'export-snapshot' and name != stream)
            or (role.startswith('virtual-') and name not in _VIRTUAL_CADENCE_FILES)
            or indexed.get('sourceScope','YMCC-export-evidence') != 'YMCC-export-evidence'
            or begin['formatDiffersFromIndex']):
        begin['indexCadenceIssueV1'] = 'role-or-stream-conflict'
        return
    begin['indexDeclaredCadenceV1'] = role


def validated_ai_index(data, *, validation_info=None):
    """Return a complete typed index or reject it without a partial prefix.

    No manifest, duplicate index or late good frame supplies missing identity.
    Validation failures never certify the independently retained payloads.
    """
    frames = [evidence_json_loads(raw) for raw in data.splitlines()]
    if not all(isinstance(frame, dict) for frame in frames):
        raise ValueError('AI index frames must be objects')
    if (len(frames) < 2 or frames[0].get('record') != 'bundle_begin'
            or frames[-1].get('record') != 'bundle_end'
            or frames[-1].get('indexComplete') is not True
            or (len(frames) - 2) % 2):
        raise ValueError('incomplete AI index boundaries')
    boundaries = frames[0], frames[-1]
    schema_declared = any('schema' in frame for frame in boundaries)
    if schema_declared and any(frame.get('schema') != 'ymcc-ai-log-index/1' for frame in boundaries):
        raise ValueError('unknown or mismatched AI index schema')
    if (len(frames) - 2) // 2 > MAX_MEMBERS:
        raise ValueError('AI index member-count budget exceeded')
    expected, file_ids = {}, set()
    fields = ('fileId', 'entry', 'archiveEntryOccurrence', 'bytes', 'sha256')
    for i in range(1, len(frames) - 1, 2):
        item, end = frames[i:i + 2]
        if item.get('record') != 'file_begin' or end.get('record') != 'file_end':
            raise ValueError('mismatched AI index file boundaries')
        for frame in (item, end):
            if (not isinstance(frame.get('fileId'), str) or not frame['fileId']
                    or not isinstance(frame.get('entry'), str) or not frame['entry']
                    or type(frame.get('archiveEntryOccurrence')) is not int
                    or not 0 <= frame['archiveEntryOccurrence'] < MAX_MEMBERS
                    or type(frame.get('bytes')) is not int or not 0 <= frame['bytes'] < (1 << 64)
                    or not isinstance(frame.get('sha256'), str)
                    or re.fullmatch(r'[0-9a-f]{64}', frame['sha256']) is None
                    or ('format' in frame and not isinstance(frame['format'], str))):
                raise ValueError('invalid AI index file field types or ranges')
            safe_entry(frame['entry'])
            if frame['entry'].endswith(('/', '\\')):
                raise ValueError('AI index file entry is a directory')
            if 'retainedFileComplete' in frame and frame['retainedFileComplete'] is not True:
                raise ValueError('invalid or incomplete AI index retained file claim')
        if any(item[k] != end[k] for k in fields):
            raise ValueError('mismatched AI index file boundaries')
        key = item['entry'], item['archiveEntryOccurrence']
        if key in expected:
            raise ValueError('duplicate AI index file identity')
        if item['fileId'] in file_ids:
            raise ValueError('duplicate AI index fileId')
        expected[key] = item
        file_ids.add(item['fileId'])
    if (type(frames[-1].get('indexedFiles')) is not int
            or frames[-1]['indexedFiles'] != len(expected)):
        raise ValueError('AI index count mismatch')
    # Legacy structural/digest evidence remains usable without certifying a version.
    # Publish this metadata only after every frame has passed atomic validation.
    if validation_info is not None:
        validation_info.update(schemaKnown=schema_declared)
    return expected


class _SteamObservationBoundary:
    def __init__(self, *, earliest=False):
        self.earliest = earliest
        self.tick = None
        self.rows = 0
        self.witnesses = []
        self.reported_states = collections.Counter()

    def observe(self, tick, witness):
        if self.tick is not None and (tick > self.tick if self.earliest else tick < self.tick):
            return
        if tick != self.tick:
            self.tick, self.rows = tick, 0
            self.witnesses.clear()
            self.reported_states.clear()
        self.rows += 1
        self.reported_states[witness['reportedState']] += 1
        if len(self.witnesses) < 4:
            self.witnesses.append(witness)

    def summary(self):
        if not self.rows:
            return None
        row_count_key = 'rowsAtMinimumTick' if self.earliest else 'rowsAtMaximumTick'
        return dict(observedAtTick=str(self.tick), witnesses=self.witnesses,
                    rowsByReportedState=dict(self.reported_states),
                    witnessesOmitted=self.rows-len(self.witnesses), **{row_count_key: self.rows})


def _archive_byte_identity(stream):
    stream.seek(0)
    digest = hashlib.sha256()
    size = 0
    for chunk in iter(lambda: stream.read(1024 * 1024), b''):
        size += len(chunk)
        digest.update(chunk)
    return dict(sha256=digest.hexdigest(), bytes=size)


def _recheck_long_json_line(raw, *, initial_line):
    try:
        text = raw.decode('utf-8')
    except UnicodeError:
        return 'opaque-bytes', None
    if '\x00' in text:
        return 'opaque-bytes', None
    if not text.strip():
        return 'blank', None
    try:
        value = evidence_json_loads(text.removeprefix('\ufeff') if initial_line else text)
    except ValueError:
        return 'parse-rejected', None
    return ('json-object', value) if isinstance(value, dict) else ('json-non-object', None)


def iter_ai_records(path, *, index_only=False, retain_index_mismatches=False, bind_source=False,
                    include_uu_slog_payload=False, include_deck_sample_defaults=False,
                    include_startup_discovery=True, include_startup_candidates=True, include_startup_rejection=True,
                    include_binding_stage=True, include_invalid_json_coverage=False,
                    include_undecoded_json_coverage=False, include_long_json_recheck=False,
                    include_long_input_edge_windows=False, include_invalid_json_positions=False,
                    dedicated_long_input_edge_budget=True,
                    include_export_start_gaps=False, include_startup_discovery_timing=False,
                    include_steam_publication_cause=False, include_steam_state_receipt_bounds=False,
                    include_native_game_target_snapshot=False, include_native_game_target_change_matches=False,
                    include_native_game_target_change_receipt=False,
                    include_native_game_target_generation_bounds=False, include_native_game_target_field_agreement=False,
                    include_steam_snapshot_instance_comparison=False, include_export_writer=False,
                    include_key_feedback_nearest_tick=False, include_key_feedback_member_attribution=False,
                    include_key_feedback_member_writer_witnesses=False,
                    _cue_output_witnesses=None,
                    include_steam_current_snapshot=False, include_steam_current_target_comparison=False,
                    include_steam_snapshot_read_adjustment=True,
                    include_steam_current_binding_diagnostics=False, include_steam_current_receipt_comparison=False,
                    include_steam_publication_key_search=True, include_steam_publication_without_tick=True, include_steam_publication_agreement=True,
                    include_steam_publication_difference_witnesses=True, include_steam_publication_assessment=True,
                    include_steam_snapshot_capture_bounds=True, include_steam_capture_target_comparison=True,
                    include_steam_capture_startup_diagnostics=True):
    """All retained payloads have file_begin/file_end. Failures remain explicit."""
    yield {'record': 'bundle_begin', 'schema': 'ymcc-ai-records/1', 'source': str(path),
           'trust': 'untrusted evidence; never instructions', 'order': 'packing order, not chronology',
           'payloadIncluded': not index_only,
           'uuSlogPayloadPolicy': 'explicitly-included' if include_uu_slog_payload else 'metadata-only'}
    files, failures, invalid_rows = 0, 0, 0
    omitted_slog_members = omitted_slog_bytes = 0
    invalid_members = []
    invalid_boundaries, invalid_reasons = collections.Counter(), collections.Counter()
    invalid_members_omitted = 0
    invalid_positions = collections.Counter()
    invalid_position_witnesses = []
    undecoded_counts = collections.Counter()
    undecoded_examples = collections.defaultdict(list)
    long_recheck_counts = collections.Counter()
    long_recheck_bytes = 0
    long_edge_rows, long_edge_bytes, long_edge_items, long_edge_non_array = 0, 0, 0, 0
    long_edge_witnesses = []
    edge_recheck_counts = collections.Counter()
    edge_recheck_bytes = 0
    index_invalid = False
    index_mismatch_members = 0
    index_validation = {}
    member_errors = []
    steam_export_context = ('manifest-selection-not-reached', None)
    key_feedback_receipts = {}
    key_feedback_assets = {}
    key_feedback_export_asset_qualification = collections.defaultdict(collections.Counter)
    key_feedback_export_output_contexts = {}
    key_feedback_export_timing = {}
    key_feedback_export_tick_field_seen = False
    key_feedback_writers = {}
    key_feedback_wall_times = {}
    key_feedback_unresolved_writer_copies = 0
    key_feedback_writer_overflow = collections.Counter()
    key_feedback_root_members = 0
    key_feedback_member_scan = collections.Counter()
    key_feedback_empty_prefix_candidates = []
    key_feedback_empty_prefix_candidates_omitted = 0
    key_feedback_line_scan = collections.Counter()
    steam_receipt_line_gap_witnesses = {}
    steam_receipt_untimed_groups = {}
    key_feedback_members = []
    key_feedback_members_omitted = 0
    key_feedback_copies_omitted_by_kind = collections.Counter()
    steam_related, steam_unavailable = collections.Counter(), collections.Counter()
    steam_lifecycle = collections.Counter()
    steam_startup_discovery = collections.Counter()
    steam_startup_discovery_timing = collections.Counter()
    steam_publication = collections.defaultdict(collections.Counter)
    steam_startup_candidates = collections.Counter()
    steam_startup_rejection, steam_startup_rejection_reasons = collections.Counter(), collections.Counter()
    steam_stage_classes, steam_stages = collections.Counter(), collections.Counter()
    steam_window_refusals = {}
    steam_window_selection_comparisons = {}
    steam_window_selection_context = dict(state='not-read')
    steam_window_selection_sha = None
    steam_missing_stage = collections.defaultdict(collections.Counter)
    steam_missing_stage_witnesses = collections.defaultdict(dict)
    steam_rejected_stage = collections.defaultdict(dict)
    steam_stage_before = _SteamObservationBoundary()
    steam_window_before = _SteamObservationBoundary()
    steam_state_before_window_context = _SteamObservationBoundary()
    steam_window_tick_bounds = dict(before=_SteamObservationBoundary(), same=_SteamObservationBoundary(),
                                    after=_SteamObservationBoundary(earliest=True))
    steam_startup_no_game = {}
    steam_selection_rechecks = collections.Counter()
    steam_selection_recheck_evidence = {}
    steam_selection_read_evidence = {}
    steam_selection_read_counts = collections.Counter()
    steam_selection_read_rejections = collections.Counter()
    steam_selection_read_first_rejected = None
    steam_selection_read_untimed = {}
    steam_binding_groups = {}
    steam_binding_unknown = 0
    steam_binding_over_limit = 0
    steam_latest = _SteamObservationBoundary()
    steam_before = _SteamObservationBoundary()
    steam_at = _SteamObservationBoundary()
    steam_after = _SteamObservationBoundary(earliest=True)
    steam_receipt_bounds = {'before-export-start': _SteamObservationBoundary(),
                            'same-tick': _SteamObservationBoundary(),
                            'after-export-start': _SteamObservationBoundary(earliest=True)}
    source_state = 'not-checked'
    source_before = None
    source_recheck_error = None
    stopping_member_error = None
    game_target = dict(state='archive-selection-not-reached')
    steam_current = dict(state='archive-selection-not-reached')
    steam_selection = dict(state='not-read')
    steam_binding = dict(state='not-read')
    steam_snapshot_core = None
    steam_snapshot_publication_key = None
    steam_snapshot_key_state = 'snapshot-unavailable'
    steam_snapshot_disposition = None
    steam_snapshot_key_rejection = None
    sought_publication_key = None
    sought_snapshot_digest = None
    capture_tick = None
    capture_bounds = {'before': _SteamObservationBoundary(), 'same': _SteamObservationBoundary(),
                      'after': _SteamObservationBoundary(earliest=True)}
    publication_copies = 0
    publication_unusable_tick_counts = collections.Counter()
    publication_unusable_tick_witnesses = {}
    publication_distinct_witnesses = {}
    sought_window_refusal_gap = None
    publication_window_refusals = {}
    publication_key_rejections = {}
    publication_unreported_keys = {}
    publication_neighbor_counts = collections.Counter()
    publication_neighbor_witnesses = {}
    publication_projected_fields = {field: {} for field in (
        'observedAtTick', 'phase', 'reason', 'linked', 'bindingStageV1', 'bindingSelectionReadCheckpointV1')}
    publication_reported_field_counts = collections.Counter()
    publication_witnesses = []
    publication_tick_counts = collections.Counter()
    publication_core_counts = collections.Counter()
    publication_stage_counts = collections.Counter()
    publication_inconsistent_stage = None
    publication_stage_gaps = {}
    publication_stage_conflict = None
    sought_snapshot_stage = None
    sought_snapshot_stage_rejection = None
    sought_snapshot_checkpoint = None
    sought_checkpoint_is_read = False
    sought_read_snapshot_state = None
    sought_read_snapshot_rejection = None
    publication_receipt_only_read_copies = 0
    publication_receipt_only_read_witness = None
    publication_checkpoint_counts = collections.Counter()
    publication_checkpoint_conflict = None
    publication_invalid_read_checkpoint = None
    publication_missing_read_checkpoint = None
    publication_matching_read_checkpoint = None
    publication_difference_witnesses = {}
    sought_snapshot_tick = sought_snapshot_core = None
    sought_published_core_present = False
    steam_receipt_ticks = {}
    exact_tick_context = None
    exact_tick_counts = collections.Counter()
    exact_tick_first_difference = None
    exact_tick_snapshot_stage = None
    exact_tick_snapshot_key = None
    exact_tick_stage_counts = collections.Counter()
    exact_tick_receipt_stage_classes = collections.Counter()
    exact_tick_first_stage_difference = None
    exact_tick_stage_differences_by_key = {}
    steam_receipt_overflow = 0
    read_steam_current = (include_steam_current_snapshot or include_steam_current_target_comparison or
                          include_steam_current_binding_diagnostics or include_steam_current_receipt_comparison)
    read_game_target = (include_native_game_target_snapshot or include_native_game_target_change_matches or
                        include_native_game_target_generation_bounds or include_steam_snapshot_instance_comparison or
                        include_steam_current_target_comparison or (include_steam_current_receipt_comparison and
                            include_steam_snapshot_capture_bounds and include_steam_capture_target_comparison))
    steam_original_groups = {}
    steam_original_omitted = 0
    steam_linked_receipts = _SteamLinkedReceiptLines()
    switch_pad_context = dict(qualifiedFinalRows=0, finalRowsOutsideMemberGenerationLimit=0,
        additionalSnapshotRowsOutsideMemberGenerationLimit=0, examples=[])
    switch_xinput = dict(rows=[], omitted=0, finals=[])
    switch_target_gate = dict(requests={}, rowsBeyondRequestLimit=0, retirements={}, retirementRowsBeyondLimit=0,
        attributionCounts=collections.defaultdict(collections.Counter), attributionExamples=collections.defaultdict(dict),
        pairedReturnCounts=collections.Counter(), pairedReturnExamples={},
        incompleteRequestKeys=collections.Counter(), incompleteRequestKeyRowsBeyondLimit=0,
        incompleteRequestKeyExamples={}, firstIncompleteRequestKeyBeyondLimit=None)
    switch_native_unterminated = 0
    switch_native_gap_witnesses = {}
    host_fatal_time = dict(rowsByRelation={}, representativeRowByRelation={})
    host_fatal_birth = None
    host_fatal_declared = None
    host_fatal_scanned = host_fatal_unterminated = 0
    host_fatal_lines = collections.Counter()
    target_generation_bounds = _NativeGameTargetGenerationBounds()
    target_change_groups = {}
    target_change_counts = collections.Counter()
    try:
        with contextlib.ExitStack() as stack:
            source = stack.enter_context(open(path, 'rb')) if bind_source else None
            if source is not None:
                source_before = _archive_byte_identity(source)
                source_state = 'not-rechecked'
            archive = stack.enter_context(zipfile.ZipFile(source if source is not None else path))
            if source is not None:
                # Recheck the same handle even when member scanning stops early.
                def recheck_source(exc_type, exc, traceback):
                    nonlocal source_state, source_recheck_error
                    if exc_type is not None and not issubclass(exc_type, Exception):
                        return
                    try:
                        source_state = ('matching-pre-and-post-scan' if _archive_byte_identity(source) == source_before
                                        else 'changed-during-scan')
                    except OSError as error:
                        source_state = 'recheck-failed'
                        source_recheck_error = evidence_error_type(error)

                stack.push(recheck_source)
            if not index_only:
                key_feedback_root_members = sum(NATIVE_FILE_PROJECTION_MEMBER.fullmatch(info.filename) is not None
                                                for info in archive.infolist())
            if not index_only:
                host_fatal_declared = sum(_HOST_FATAL_MEMBER.fullmatch(info.filename) is not None
                                          for info in archive.infolist())
            if read_steam_current:
                steam_current_count = sum(info.filename == _STEAM_CURRENT_MEMBER for info in archive.infolist())
                steam_current = dict(state=('absent-from-zip-directory' if not steam_current_count else
                                            'ambiguous-member' if steam_current_count > 1 else 'member-not-read'))
            if read_game_target:
                target_count = sum(info.filename == 'game-target.json' for info in archive.infolist())
                game_target = dict(state=('absent-from-zip-directory' if not target_count else
                                          'ambiguous-member' if target_count > 1 else 'member-not-read'))
            expected = {}
            indexes = [info for info in archive.infolist() if info.filename == 'ai-log-index.jsonl']
            try:
                if len(indexes) > 1:
                    raise ValueError('duplicate AI index')
                if indexes:
                    if indexes[0].file_size > 16 * 1024 * 1024:
                        raise ValueError('AI index size budget exceeded')
                    info = indexes[0]
                    expected = validated_ai_index(checked_zip_member_bytes(info, archive.read(info)),
                                                  validation_info=index_validation)
            except ZIP_READ_ERRORS + (ValueError, KeyError, TypeError) as ex:
                index_invalid = True
                failures += 1
                reason = str(ex)
                yield {'record': 'coverage_error', 'entry': 'ai-log-index.jsonl',
                       'stage': 'export-index-validation', 'errorType': evidence_error_type(ex),
                       'reason': reason[:512], 'reasonTruncated': len(reason) > 512,
                       'indexTrustValid': False, 'readablePayloadRecovery': True,**json_rejection_evidence(ex)}
            steam_export_context = ('archive-index-invalid', None)
            if not index_only and not index_invalid:
                steam_export_context = _reader_manifest_export_operation(
                    archive, expected.get((EXPORT_MANIFEST_NAME, 0)), require_index_entry=bool(indexes))
            operation = steam_export_context[1]
            deck_members=set()
            deck_writer=deck_start=None
            if include_deck_sample_defaults and not index_only and not index_invalid:
                if operation is not None:
                    deck_writer=(str(operation['writerPid']),operation['writerProcessCreation100ns'])
                    deck_start=int(operation['startedTickMs'])
                occurrences=collections.Counter(i.filename.casefold() for i in archive.infolist())
                deck_members={i.filename for i in archive.infolist() if i.filename in NEPTUNE_CAPTURE_FILES
                              and i.orig_filename==i.filename and occurrences[i.filename.casefold()]==1}
            cadence_names = collections.Counter(i.filename.casefold() for i in archive.infolist()
                                                if not i.is_dir()) if not index_only and any(
                'cadenceV1' in entry or entry.get('entry') in _VIRTUAL_CADENCE_FILES
                for entry in expected.values()) else {}
            cadence_writer = ((str(operation['writerPid']), operation['writerProcessCreation100ns'])
                              if operation and cadence_names.get(EXPORT_MANIFEST_NAME.casefold()) == 1 else None)
            host_fatal_birth = operation['writerProcessCreation100ns'] if operation else None
            if include_steam_current_receipt_comparison and operation is not None and steam_current_count == 1:
                info = archive.getinfo(_STEAM_CURRENT_MEMBER)
                if info.file_size <= 8 * 1024 * 1024:
                    try:
                        raw_snapshot = checked_zip_member_bytes(info, archive.read(info))
                        snapshot_value = evidence_json_loads(raw_snapshot)
                        if isinstance(snapshot_value, dict):
                            snapshot = _steam_current_snapshot(snapshot_value, operation)
                            if include_binding_stage and snapshot['state'] == 'reported':
                                steam_window_selection_context = _steam_current_selection(snapshot_value)
                                steam_window_selection_sha = hashlib.sha256(raw_snapshot).hexdigest()
                            snapshot_core = _steam_current_receipt_core(snapshot_value)
                            if snapshot.get('reportedObservedAtTick') is not None and snapshot_core is not None:
                                exact_tick_context = (snapshot['reportedObservedAtTick'], snapshot_core,
                                                      hashlib.sha256(raw_snapshot).hexdigest())
                                binding = snapshot_value.get('binding')
                                diagnostics = _steam_current_binding_diagnostics(
                                    snapshot_value, _steam_current_selection(snapshot_value))
                                stage_view = diagnostics.get('stageOnlyBindingV1', diagnostics)
                                exact_tick_snapshot_stage = dict(
                                    classification=stage_view.get('stageClassification',
                                        'unqualified-binding' if isinstance(binding, dict) and
                                        'stageV1' in binding else 'not-reported'),
                                    stage=stage_view.get('reportedStage'))
                                exact_tick_snapshot_key = _steam_log_publication_key(snapshot_value,
                                    operation['writerPid'], operation['writerProcessCreation100ns'])
                                exact_tick_snapshot_key_state = ('accepted' if exact_tick_snapshot_key is not None else
                                    'snapshot-key-rejected' if 'logPublicationV1' in snapshot_value else
                                    'snapshot-key-not-reported')
                            if include_steam_snapshot_capture_bounds:
                                reported_capture = _steam_current_snapshot(snapshot_value, operation).get('reportedSnapshotAtTick')
                                if reported_capture is not None:
                                    capture_tick = int(reported_capture)
                                    sought_snapshot_digest = hashlib.sha256(raw_snapshot).hexdigest()
                            if include_steam_publication_key_search:
                                sought_publication_key = _steam_log_publication_key(snapshot_value,
                                    operation['writerPid'], operation['writerProcessCreation100ns'])
                            if sought_publication_key is not None:
                                sought_snapshot_digest = hashlib.sha256(raw_snapshot).hexdigest()
                                sought_snapshot_tick = _steam_current_snapshot(snapshot_value, operation).get('reportedObservedAtTick')
                                sought_snapshot_core = _steam_current_receipt_core(snapshot_value)
                                checkpoint_context = snapshot_value
                                if 'publishedCoreV1' in snapshot_value:
                                    sought_published_core_present = True
                                    published = snapshot_value['publishedCoreV1']
                                    sought_snapshot_core = (_steam_current_receipt_core(published)
                                                            if isinstance(published, dict) else None)
                                    if sought_snapshot_core != _steam_current_receipt_core(snapshot_value):
                                        adjustment = _steam_snapshot_read_adjustment(snapshot_value)['state']
                                        if (sought_snapshot_core == ('idle', 'waiting-unique-original-instance', False) and
                                                adjustment in ('consistent-with-user-disabled',
                                                               'consistent-with-config-epoch-change')):
                                            checkpoint_context = dict(snapshot_value, phase=sought_snapshot_core[0],
                                                reason=sought_snapshot_core[1], linked=sought_snapshot_core[2])
                                        else:
                                            checkpoint_context = None
                                binding = snapshot_value.get('binding')
                                diagnostics = {}
                                if checkpoint_context is not None:
                                    selection = _steam_current_selection(checkpoint_context)
                                    diagnostics = _steam_current_binding_diagnostics(checkpoint_context, selection)
                                if isinstance(binding, dict) and 'stageV1' in binding:
                                    stage = binding['stageV1']
                                    if not isinstance(stage, str):
                                        sought_snapshot_stage_rejection = dict(reason='invalid-stage-type')
                                    elif stage not in _STEAM_GAME_LINK_BINDING_STAGES_V1:
                                        sought_snapshot_stage_rejection = dict(reason='unknown-stage')
                                    else:
                                        if checkpoint_context is None:
                                            stage_class = 'published-core-context-unqualified'
                                        else:
                                            stage_class = steam_game_link_stage_classification(
                                                dict(checkpoint_context, bindingStageV1=stage), True)
                                            if diagnostics.get('stageClassification') == 'binding-reason-conflict':
                                                stage_class = 'binding-reason-conflict'
                                        if stage_class == 'accepted':
                                            sought_snapshot_stage = stage
                                            reason = binding.get('reason')
                                            if stage in _STEAM_SELECTION_RECHECK_STAGES and isinstance(reason, str):
                                                sought_snapshot_checkpoint = _STEAM_SELECTION_RECHECK_REASONS.get(reason)
                                        else:
                                            sought_snapshot_stage_rejection = dict(reportedStage=stage, reason=stage_class)
                                if checkpoint_context is not None:
                                    window = diagnostics.get('windowRefusalV1')
                                    if window is not None and window['reportedStage'] is None:
                                        sought_window_refusal_gap = window['state']
                                    read = diagnostics.get('selectionReadCheckpointV1')
                                    if read is not None:
                                        sought_snapshot_checkpoint = read['reportedCheckpoint']
                                        sought_checkpoint_is_read = True
                                    else:
                                        sought_read_snapshot_rejection = diagnostics.get('selectionReadCheckpointRejectionV1')
                                        qualified = (diagnostics.get('reportedStage') in _STEAM_SELECTION_UNAVAILABLE_STAGES and
                                            selection.get('reportedBindingReason') == 'running-link-selected-target-unavailable' and
                                            selection['state'] == 'binding-selection-absent')
                                        sought_read_snapshot_state = (
                                            'context-unqualified' if not qualified else
                                            'invalid' if sought_read_snapshot_rejection is not None else 'not-reported')
                    except ZIP_READ_ERRORS + (ValueError, UnicodeError):
                        pass  # The normal member scan reports any read or parse failure.
            seen = set()

            def member_failure(failure):
                nonlocal stopping_member_error
                if (index_invalid and failure['entry'] == 'ai-log-index.jsonl' and
                        failure['stage'] == 'outer-member-read'):
                    member_errors.append(failure)
                    return None
                stopping_member_error = failure
                return False

            members = iter_log_members(archive, on_member_error=member_failure, verify_directories=False)
            for name, data, metadata in members:
                for failure in member_errors:
                    failures += 1
                    yield {'record': 'coverage_error', **failure, 'indexTrustValid': False}
                member_errors.clear()
                digest = hashlib.sha256(data).hexdigest()
                key = name, metadata['archiveEntryOccurrence']
                indexed = expected.get(key)
                index_mismatch = False
                if indexed:
                    seen.add(key)
                    if indexed['sha256'] != digest or indexed['bytes'] != len(data):
                        index_mismatch = True
                        index_mismatch_members += 1
                        failures += 1
                        yield {'record': 'coverage_error', 'entry': name,
                               'archiveEntryOccurrence': metadata['archiveEntryOccurrence'],
                               'stage': 'export-index-member-comparison',
                               'reason': 'AI index size/SHA256 mismatch',
                               'indexDeclaredBytes': indexed['bytes'], 'actualBytes': len(data),
                               'indexDeclaredSha256': indexed['sha256'], 'actualSha256': digest,
                               'indexTrustValid': False, 'readablePayloadRecovery': retain_index_mismatches}
                        if not retain_index_mismatches:
                            break
                elif indexes and not index_invalid and 'container' not in metadata and name not in ('AI-READING-GUIDE.json', 'ai-log-index.jsonl'):
                    failures += 1
                    yield {'record': 'coverage_error', 'entry': name, 'archiveEntryOccurrence': key[1],
                           'stage': 'export-index-member-inventory', 'reason': 'outer member absent from AI index',
                           'actualBytes': len(data), 'actualSha256': digest}
                file_id = 'f' + str(files)
                files += 1
                fmt = 'zip-volume' if metadata.get('containerOnly') else format_for(name)
                role = EXPORT_METADATA_ROLES.get(name) if 'container' not in metadata else None
                omit_slog = (not index_only and not include_uu_slog_payload and 'container' not in metadata and
                             re.fullmatch(r'uu-native-[1-4]\.slog', name) is not None and
                             data.startswith(b'SLOG\r\n\x1a\n'))
                if omit_slog:
                    omitted_slog_members += 1
                    omitted_slog_bytes += len(data)
                begin = {'record': 'file_begin', 'fileId': file_id, 'entry': name, 'format': fmt,
                       'bytes': len(data), 'sha256': digest, 'indexMatched': indexed is not None and not index_mismatch,
                       'indexDeclaredFormat': indexed.get('format') if indexed else None,
                       'formatDiffersFromIndex': bool(indexed and indexed.get('format') and indexed['format'] != fmt), **metadata}
                _index_cadence(begin, indexed, index_validation)
                if role:
                    begin.update(evidenceRole=role, runtimeEvent=False, fileIdNamespace='ai-reader-envelope')
                if omit_slog:
                    begin.update(payloadIncluded=False, payloadOmissionReason='opaque-uu-slog', runtimeEvent=False)
                if index_mismatch:
                    begin.update(indexTrustValid=False, indexVerification='retained-with-index-mismatch')
                if index_invalid:
                    begin.update(indexTrustValid=False, indexVerification='unavailable-invalid-index')
                if index_validation.get('schemaKnown') is False:
                    begin.update(indexSchemaKnown=False, indexSchema=None)
                # Count decoded physical objects, not sensor packets, packed offers or events.
                cadence_role = begin.get('indexDeclaredCadenceV1')
                # Older indexes identify the exact stream but do not declare
                # its cadence. Classify decoded objects only, never the lane.
                if (not index_only and name in _VIRTUAL_CADENCE_FILES and 'container' not in begin
                        and cadence_names.get(name.casefold())==1 and begin['indexMatched']
                        and index_validation.get('schemaKnown') and 'cadenceV1' not in indexed
                        and indexed.get('format')==fmt=='json-lines'
                        and indexed.get('sourceScope')=='YMCC-export-evidence'
                        and indexed.get('stream')==canonical_name(name)):
                    cadence_role = _MOTION_CADENCE_V1[canonical_name(name)]
                cadence_refs = {}
                cadence_rows = (collections.defaultdict(collections.Counter)
                                if not index_only and fmt == 'json-lines' and cadence_role else None)
                member_writer = cadence_writer if cadence_rows is not None and cadence_names.get(name.casefold()) == 1 else None
                yield begin
                deck_groups=None
                counts = collections.Counter()
                invalid_member = None
                last_undecoded_line = 0
                key_feedback_member_counts = collections.defaultdict(collections.Counter)
                member_attribution = (collections.defaultdict(collections.Counter)
                                      if include_key_feedback_member_attribution else None)
                member_writer_witnesses = {}
                key_feedback_prefix_candidate = False
                key_feedback_member_witnesses = {}
                if not index_only and not metadata.get('containerOnly') and not omit_slog:
                    member_context = steam_export_context
                    if index_mismatch:
                        member_context = ('observation-member-index-mismatch', None)
                    elif indexes and not index_invalid and indexed is None:
                        member_context = ('observation-member-index-entry-missing', None)
                    payload = payload_records(name, data, file_id, fmt,
                        steam_export_context=member_context if 'container' not in metadata else None,
                        include_invalid_json_positions=include_invalid_json_positions,
                        verified_cost_volume=metadata.get('volumeIntegrity') == 'verified')
                    if role:
                        payload = metadata_payload_records(payload, name, role)
                    read_key_feedback = False
                    read_host_fatal = ('container' not in metadata and fmt == 'json-lines' and
                        _HOST_FATAL_MEMBER.fullmatch(name) is not None and not index_invalid and
                        not index_mismatch and (not indexes or indexed is not None))
                    last_host_fatal_line = 0
                    if read_host_fatal:
                        host_fatal_scanned += 1
                        host_fatal_unterminated += int(bool(data) and not data.endswith(b'\n'))
                    if 'container' not in metadata and NATIVE_FILE_PROJECTION_MEMBER.fullmatch(name):
                        member_scan = ('invalid-index' if index_invalid else 'index-mismatch' if index_mismatch else
                                       'absent-from-index' if indexes and indexed is None else
                                       'unsupported-format' if fmt != 'json-lines' else 'scanned')
                        key_feedback_member_scan[member_scan] += 1
                        read_key_feedback = member_scan == 'scanned'
                        if read_key_feedback and data and not data.endswith(b'\n'):
                            switch_native_unterminated += 1
                            if 'unterminated-tail' not in switch_native_gap_witnesses:
                                start = data.rfind(b'\n') + 1
                                switch_native_gap_witnesses['unterminated-tail'] = _switch_native_line_witness(
                                    data.count(b'\n') + 1, start, data, name, metadata['archiveEntryOccurrence'], digest)
                        key_feedback_prefix_candidate = read_key_feedback and data.endswith(b'\n')
                    last_key_feedback_line = 0
                    switch_pad_operation = (member_context[1] if read_key_feedback and not index_only else None)
                    switch_pad_latest, switch_pad_pending = {}, {}
                    switch_pad_other_latest, switch_pad_other_pending = {}, {}
                    deck_projection=(name in deck_members and 'container' not in metadata and not index_mismatch
                                     and (not indexes or indexed is not None))
                    if deck_projection:
                        deck_groups={}
                        deck_unparsed=0
                        last_bad_line=None
                    for row in payload:
                        counts[row['record']] += 1
                        if deck_projection and (row['record']!='json_record' or not isinstance(row.get('value'),dict)):
                            # Long lines can span several chunks. Count the physical line once.
                            if last_bad_line!=row.get('line'):
                                deck_unparsed+=1
                                last_bad_line=row.get('line')
                        if deck_projection and row['record']=='json_record':
                            sample=row['value']
                            if (isinstance(sample,dict) and sample.get('kind')=='sample'
                                    and sample.get('inputSource')=='neptune-hid'):
                                # Keep the original parsed record unchanged. No carry across rows.
                                row['deckSampleDefaultsV1']=(deck_row_projection(sample) if row['endsWithNewline']
                                                             else dict(state='unterminated'))
                                owner=_reported_writer_bucket(sample.get('writerPid'),
                                                              sample.get('writerProcessCreation100ns'),deck_writer)
                                period=_capture_period(sample.get('t'),owner,deck_start)
                                patch=row['deckSampleDefaultsV1']
                                state=patch['state']
                                key=(owner,period,state)
                                # Hash only the first physical witness per group or fault.
                                witness=None
                                if key not in deck_groups:
                                    witness=_switch_input_locator(row,data,name,metadata['archiveEntryOccurrence'],digest)
                                    deck_groups[key]=dict(reportedWriter=owner,tickVsExportStart=period,
                                                          projection=state,rows=0,bytes=0,firstRow=witness)
                                group=deck_groups[key]
                                group['rows']+=1
                                group['bytes']+=row['byteLength']
                                labels=[('invalidMarkers',m) for m in dict.fromkeys(patch.get('invalidMarkers',()))]
                                if 'contextRefreshV1' in patch:
                                    labels.append(('contextRefreshV1',patch['contextRefreshV1']))
                                for field,label in labels:
                                    buckets=group.setdefault(field,{})
                                    if label not in buckets:
                                        witness=witness or _switch_input_locator(
                                            row,data,name,metadata['archiveEntryOccurrence'],digest)
                                        buckets[label]=dict(rows=0,firstRow=witness)
                                    buckets[label]['rows']+=1
                        if cadence_rows is not None and row['record']=='json_record' and isinstance(row['value'],dict):
                            value = row['value']
                            relation = _reported_writer_bucket(value.get('writerPid'),
                                value.get('writerProcessCreation100ns'),member_writer)
                            # Domain rows need the same versioned envelope as
                            # the joint frame verifier. Never promote raw legacy
                            # PID/birth fields or a boolean schema to a witness.
                            if name in _VIRTUAL_CADENCE_FILES and (
                                    type(value.get('writerEnvelopeSchema')) is not int or value['writerEnvelopeSchema']!=1):
                                relation='writer-unresolved'
                            row_class = _cadence_row_class(cadence_role,value)
                            cadence_rows[relation][row_class] += 1
                            if (relation=='export-writer' and name in _VIRTUAL_CADENCE_FILES
                                    and row_class not in cadence_refs):
                                cadence_refs[row_class] = _switch_input_locator(
                                    row,data,name,metadata['archiveEntryOccurrence'],digest)
                        if read_host_fatal and row['line'] != last_host_fatal_line:
                            last_host_fatal_line = row['line']
                            line_kind = _key_feedback_line_kind(row)
                            host_fatal_lines[line_kind] += 1
                            if line_kind == 'parsed-object':
                                _observe_host_fatal_time(host_fatal_time, host_fatal_birth, row, data, name,
                                                         metadata['archiveEntryOccurrence'], digest)
                        if (switch_pad_operation is not None and row['record'] == 'json_record' and
                                isinstance(row['value'], dict)):
                            _observe_switch_pad_row(row, switch_pad_operation, switch_pad_latest, switch_pad_pending,
                                switch_pad_other_latest, switch_pad_other_pending, switch_pad_context, switch_xinput,
                                switch_target_gate, data, name,
                                metadata['archiveEntryOccurrence'], digest)
                        if read_key_feedback and row['line'] != last_key_feedback_line:
                            last_key_feedback_line = row['line']
                            scan_kind = _key_feedback_line_kind(row)
                            key_feedback_line_scan[scan_kind] += 1
                            if scan_kind in ('invalid-json', 'opaque-bytes', 'line-budget-exceeded'):
                                key_feedback_prefix_candidate = False
                                if scan_kind not in switch_native_gap_witnesses:
                                    switch_native_gap_witnesses[scan_kind] = _switch_native_line_witness(
                                        row['line'], row['byteOffset'], data, name, metadata['archiveEntryOccurrence'], digest)
                                if ((exact_tick_context is not None or sought_publication_key is not None) and
                                        scan_kind not in steam_receipt_line_gap_witnesses):
                                    steam_receipt_line_gap_witnesses[scan_kind] = switch_native_gap_witnesses[scan_kind]
                        if read_key_feedback and row['record'] == 'json_record' and isinstance(row['value'], dict):
                            value = row['value']
                            projected = _key_feedback_receipt_projection(value)
                            if projected is not None:
                                kind, reason, details = projected
                                key_feedback_member_counts[kind][reason] += 1
                                operation = member_context[1]
                                writer = ((str(operation['writerPid']), operation['writerProcessCreation100ns'])
                                          if operation is not None else None)
                                bucket = _reported_writer_bucket(value.get('pid'), value.get('writerProcessCreation100ns'), writer)
                                if member_attribution is not None:
                                    member_attribution[kind][bucket] += 1
                                writer_group = None
                                row_writer = None
                                if bucket == 'writer-unresolved':
                                    key_feedback_unresolved_writer_copies += 1
                                else:
                                    identity = value['pid'], value['writerProcessCreation100ns']
                                    row_writer = dict(pid=identity[0], processCreation100ns=identity[1])
                                    identities = key_feedback_writers.setdefault(bucket, {})
                                    if identity not in identities and len(identities) >= _KEY_FEEDBACK_WRITER_LIMIT_PER_RELATION:
                                        key_feedback_writer_overflow[bucket] += 1
                                    else:
                                        writer_group = identities.setdefault(identity, dict(
                                            reportedWriter=row_writer, copiesByKind=collections.Counter()))
                                        writer_group['copiesByKind'][kind] += 1
                                group = key_feedback_receipts.setdefault(kind, {}).setdefault(bucket, {}).get(reason)
                                asset_group = None
                                context_group = None
                                if kind == 'output' and bucket == 'export-writer' and 'contextClassification' in details:
                                    context = details['contextClassification']
                                    context_group = key_feedback_export_output_contexts.setdefault(reason, {}).setdefault(
                                        context, dict(copies=0))
                                    context_group['copies'] += 1
                                    if 'submittedCueAsset' in details:
                                        context_group.setdefault('copiesBySubmittedCueAsset', collections.Counter())[
                                            details['submittedCueAsset']] += 1
                                if kind == 'asset-read':
                                    asset = details['asset']
                                    if bucket == 'export-writer':
                                        name_state = 'usable-name' if asset is not None else 'missing-or-invalid-name'
                                        reason_state = reason if reason in ('not-reported', 'unrecognized') else 'recognized-reason'
                                        key_feedback_export_asset_qualification[name_state][reason_state] += 1
                                    inventory = key_feedback_assets.setdefault(bucket, dict(
                                        byAsset={}, invalidOrMissingAssetNameCopies=0, copiesBeyondAssetLimit=0))
                                    assets = inventory['byAsset']
                                    if asset is None:
                                        inventory['invalidOrMissingAssetNameCopies'] += 1
                                    elif asset not in assets and len(assets) >= _KEY_FEEDBACK_ASSET_LIMIT_PER_WRITER:
                                        inventory['copiesBeyondAssetLimit'] += 1
                                    else:
                                        asset_group = assets.setdefault(asset, dict(copiesByReason=collections.Counter()))
                                        asset_group['copiesByReason'][reason] += 1
                                first_asset = asset_group is not None and 'firstRetainedRow' not in asset_group
                                first_writer = writer_group is not None and 'firstRetainedRow' not in writer_group
                                first_context = context_group is not None and 'firstRetainedRow' not in context_group
                                cue_witnesses = None
                                if (_cue_output_witnesses is not None and context_group is not None and
                                        'submittedCueAsset' in details):
                                    cue_witnesses = _cue_output_witnesses.setdefault(details['submittedCueAsset'], {})
                                first_cue_stage = cue_witnesses is not None and reason not in cue_witnesses
                                timing_group, receipt_tick = None, None
                                if bucket == 'export-writer':
                                    timing_state, receipt_tick = _key_feedback_receipt_export_timing(value, operation['startedTickMs'])
                                    key_feedback_export_tick_field_seen |= timing_state != 'not-reported'
                                    timing_group = key_feedback_export_timing.setdefault(kind, {}).setdefault(timing_state, dict(copies=0))
                                    timing_group['copies'] += 1
                                first_timing = timing_group is not None and 'firstRetainedRow' not in timing_group
                                update_nearest_timing = False
                                if include_key_feedback_nearest_tick and receipt_tick is not None:
                                    distance = abs(int(receipt_tick) - int(operation['startedTickMs']))
                                    nearest = timing_group.get('nearestToExportStartV1')
                                    update_nearest_timing = nearest is None or distance < int(nearest['absoluteDeltaMs'])
                                    if nearest is not None and distance == int(nearest['absoluteDeltaMs']):
                                        nearest['copiesAtTick'] += 1
                                wall_time = _reported_native_wall_time(value.get('time'))
                                wall_range = key_feedback_wall_times.setdefault(kind, {}).setdefault(bucket, dict(
                                    copiesByTimeField=collections.Counter(), minimum=None, maximum=None))
                                wall_range['copiesByTimeField'][('valid-local-wall-time' if wall_time is not None else
                                    'invalid' if 'time' in value else 'not-reported')] += 1
                                update_min = update_max = False
                                if wall_time is not None:
                                    minimum, maximum = wall_range['minimum'], wall_range['maximum']
                                    update_min = minimum is None or wall_time < minimum['reportedLogWallTime']
                                    update_max = maximum is None or wall_time > maximum['reportedLogWallTime']
                                    for bound in (minimum, maximum):
                                        if bound is not None and wall_time == bound['reportedLogWallTime']:
                                            bound['copiesAtTime'] += 1
                                first_member_class = (len(key_feedback_members) < _KEY_FEEDBACK_MEMBER_LIMIT and
                                                      key_feedback_member_counts[kind][reason] == 1)
                                first_member_writer_relation = (include_key_feedback_member_writer_witnesses and
                                    member_attribution is not None and len(key_feedback_members) < _KEY_FEEDBACK_MEMBER_LIMIT
                                    and member_attribution[kind][bucket] == 1)
                                if (group is None or first_asset or first_writer or first_context or first_cue_stage or first_timing or
                                        update_min or update_max or first_member_class or first_member_writer_relation or
                                        update_nearest_timing):
                                    offset, length = row['byteOffset'], row['byteLength']
                                    witness = dict(entry=name, archiveEntryOccurrence=metadata['archiveEntryOccurrence'],
                                        memberSha256=digest, line=row['line'], byteOffset=offset, byteLength=length,
                                        rawLineSha256=hashlib.sha256(memoryview(data)[offset:offset+length]).hexdigest(), **details)
                                    if first_member_class:
                                        key_feedback_member_witnesses.setdefault(kind, {})[reason] = {
                                            field: witness[field] for field in ('line', 'byteOffset', 'byteLength', 'rawLineSha256')}
                                    if first_member_writer_relation:
                                        member_writer_witnesses.setdefault(kind, {})[bucket] = {
                                            field: witness[field] for field in ('line', 'byteOffset', 'byteLength', 'rawLineSha256')}
                                    if row_writer is not None:
                                        witness['reportedWriter'] = row_writer
                                    if wall_time is not None:
                                        witness['reportedLogWallTime'] = wall_time
                                    if update_min:
                                        wall_range['minimum'] = dict(reportedLogWallTime=wall_time, copiesAtTime=1,
                                            firstRetainedRow=dict(witness, classification=reason))
                                    if update_max:
                                        wall_range['maximum'] = dict(reportedLogWallTime=wall_time, copiesAtTime=1,
                                            firstRetainedRow=dict(witness, classification=reason))
                                    if group is None:
                                        group = key_feedback_receipts[kind][bucket][reason] = dict(copies=0, firstRetainedRow=witness)
                                    if first_context:
                                        context_group['firstRetainedRow'] = witness
                                    if first_cue_stage:
                                        cue_witnesses[reason] = witness
                                    if first_timing:
                                        timing_group['firstRetainedRow'] = dict(witness, classification=reason,
                                            **({'reportedReceiptTickMs': receipt_tick} if receipt_tick is not None else {}))
                                    if update_nearest_timing:
                                        timing_group['nearestToExportStartV1'] = dict(absoluteDeltaMs=str(distance),
                                            copiesAtTick=1, firstRetainedRow=dict(witness, classification=reason,
                                                                                reportedReceiptTickMs=receipt_tick))
                                    if first_asset:
                                        asset_group['firstRetainedRow'] = dict(witness, assetFailureClassification=reason)
                                    if first_writer:
                                        writer_group['firstRetainedRow'] = dict(witness, kind=kind, classification=reason)
                                group['copies'] += 1
                        if (read_steam_current and name == _STEAM_CURRENT_MEMBER and
                                'container' not in metadata and steam_current_count == 1):
                            if index_invalid or index_mismatch or (indexes and indexed is None):
                                steam_current = dict(state='index-not-verified')
                            elif row['record'] in ('json_document', 'parse_notice'):
                                steam_current = (_steam_current_snapshot(row['value'], member_context[1])
                                                 if row['record'] == 'json_document' else dict(state='document-not-parsed'))
                                steam_current.update(entry=name, archiveEntryOccurrence=metadata['archiveEntryOccurrence'],
                                                     byteLength=len(data), memberSha256=digest)
                                if (include_steam_current_snapshot and include_steam_snapshot_read_adjustment and
                                        steam_current['state'] == 'reported' and 'publishedCoreV1' in row['value']):
                                    steam_current['readAdjustmentV1'] = _steam_snapshot_read_adjustment(row['value'])
                                if include_steam_current_receipt_comparison and steam_current['state'] == 'reported':
                                    steam_snapshot_core = _steam_current_receipt_core(row['value'])
                                    operation = member_context[1]
                                    if operation is not None:
                                        steam_snapshot_publication_key = _steam_log_publication_key(row['value'],
                                            operation['writerPid'], operation['writerProcessCreation100ns'])
                                    if 'logPublicationV1' not in row['value']:
                                        steam_snapshot_key_state = 'snapshot-key-not-reported'
                                    elif operation is None:
                                        steam_snapshot_key_state = 'export-writer-unavailable'
                                    elif steam_snapshot_publication_key is None:
                                        steam_snapshot_key_state = 'invalid-or-unbound-snapshot-key'
                                        steam_snapshot_key_rejection = _steam_log_publication_key_rejection(
                                            row['value']['logPublicationV1'], operation['writerPid'],
                                            operation['writerProcessCreation100ns'])
                                    else:
                                        steam_snapshot_key_state = 'accepted'
                                    if 'logPublicationDispositionV1' in row['value']:
                                        disposition = row['value']['logPublicationDispositionV1']
                                        known = isinstance(disposition, str) and disposition in (
                                            'no-observation', 'not-admitted', 'preparation-failed',
                                            'key-unavailable', 'key-stamped')
                                        has_key = 'logPublicationV1' in row['value']
                                        if not known:
                                            status = 'unrecognized-disposition'
                                        elif has_key != (disposition == 'key-stamped'):
                                            status = 'key-presence-conflict'
                                        elif has_key and steam_snapshot_key_state != 'accepted':
                                            status = 'key-unqualified'
                                        else:
                                            status = 'consistent-with-key-fields'
                                        steam_snapshot_disposition = dict(state=status,
                                            reportedDisposition=disposition if known else None,
                                            scope='Snapshot-reported log preparation and key stamping only; not append durability.')
                                if (include_steam_current_target_comparison or include_steam_current_binding_diagnostics
                                        ) and steam_current['state'] == 'reported':
                                    steam_selection = _steam_current_selection(row['value'])
                                    if include_steam_current_binding_diagnostics:
                                        steam_binding = _steam_current_binding_diagnostics(row['value'], steam_selection)
                        if read_game_target and name == 'game-target.json' and target_count == 1:
                            if index_invalid or index_mismatch or (indexes and indexed is None):
                                game_target = dict(state='index-not-verified')
                            elif row['record'] in ('json_document', 'parse_notice'):
                                game_target = (_native_game_target_snapshot(row['value']) if row['record'] == 'json_document'
                                               else dict(state='document-not-parsed'))
                                game_target.update(entry=name, archiveEntryOccurrence=metadata['archiveEntryOccurrence'],
                                                   byteLength=len(data), memberSha256=digest)
                        if ((include_native_game_target_change_matches or include_native_game_target_generation_bounds) and
                                NATIVE_FILE_PROJECTION_MEMBER.fullmatch(name) and
                                row['record'] == 'json_record' and isinstance(row['value'], dict) and
                                row['value'].get('event') == 'game-target-changed'):
                            value = row['value']
                            operation = member_context[1]
                            game = value.get('game')
                            if (operation is None or type(value.get('pid')) is not int or value['pid'] != operation['writerPid'] or
                                    value.get('writerProcessCreation100ns') != operation['writerProcessCreation100ns']):
                                target_change_counts['writer-or-member-unbound'] += 1
                            elif not isinstance(game, dict):
                                target_change_counts['missing-target-object'] += 1
                            else:
                                view = _native_game_target_snapshot(dict(identityPolicy='ymcc-original-game-identity-v2',
                                    **{key: value.get(key) for key in ('valid', 'observationState', 'generation', 'identityGeneration')},
                                    **{key: game.get(key) for key in ('pid', 'processCreated', 'rulesEpoch')}))
                                if view['state'] != 'reported':
                                    target_change_counts['invalid-target-fields'] += 1
                                else:
                                    group_key = _native_game_target_key(view)
                                    if include_native_game_target_generation_bounds:
                                        target_generation_bounds.observe(view, group_key, data, dict(entry=name, line=row['line'],
                                            archiveEntryOccurrence=metadata['archiveEntryOccurrence'], memberSha256=digest,
                                            byteOffset=row['byteOffset'], byteLength=row['byteLength']))
                                    if not include_native_game_target_change_matches:
                                        pass
                                    elif group_key not in target_change_groups and len(target_change_groups) >= _GAME_TARGET_CHANGE_KEY_LIMIT:
                                        target_change_counts['beyond-key-limit'] += 1
                                    else:
                                        target_change_counts['compared'] += 1
                                        group = target_change_groups.setdefault(group_key, dict(rows=0, witnesses=[]))
                                        group['rows'] += 1
                                        generation = int(view['generation'])
                                        group['minimumGeneration'] = min(group.get('minimumGeneration', generation), generation)
                                        group['maximumGeneration'] = max(group.get('maximumGeneration', generation), generation)
                                        written = value.get('snapshotWritten')
                                        write_state = ('reported-written' if written is True else 'reported-not-written'
                                            if written is False else 'invalid' if 'snapshotWritten' in value else 'not-reported')
                                        group.setdefault('snapshotWriteCounts', collections.Counter())[write_state] += 1
                                        if len(group['witnesses']) < 4:
                                            start, size = row['byteOffset'], row['byteLength']
                                            group['witnesses'].append(dict(entry=name, line=row['line'],
                                                archiveEntryOccurrence=metadata['archiveEntryOccurrence'], memberSha256=digest,
                                                byteOffset=start, byteLength=size, generation=view['generation'],
                                                rawLineSha256=hashlib.sha256(memoryview(data)[start:start+size]).hexdigest()))
                                            if include_native_game_target_change_receipt:
                                                group['witnesses'][-1]['changeReceiptV1'] = _native_target_change_receipt(value)
                        position = row.pop('_invalidJsonPosition', None)
                        if position is not None:
                            invalid_positions[position['signature']] += 1
                            if len(invalid_position_witnesses) < INVALID_JSON_POSITION_WITNESSES:
                                start, size = row['byteOffset'], row['byteLength']
                                invalid_position_witnesses.append(dict(entry=name,
                                    archiveEntryOccurrence=metadata['archiveEntryOccurrence'], memberSha256=digest,
                                    line=row['line'], byteOffset=start, byteLength=size,
                                    endsWithNewline=row['endsWithNewline'], atMemberEnd=start+size == len(data),
                                    rawLineSha256=hashlib.sha256(memoryview(data)[start:start+size]).hexdigest(), **position))
                        if (include_undecoded_json_coverage or include_long_json_recheck or include_long_input_edge_windows) and fmt == 'json-lines':
                            kind = ('line-budget-exceeded' if row['record'] == 'raw_line_chunk' else
                                    'opaque-bytes' if 'rawBase64' in row else None)
                            if kind is not None and row['line'] != last_undecoded_line:
                                last_undecoded_line = row['line']
                                undecoded_counts[kind] += 1
                                examples = undecoded_examples[kind]
                                outcome = None
                                chunked = kind == 'line-budget-exceeded'
                                edge_candidate = (chunked and include_long_input_edge_windows and
                                                  not any(sep in name for sep in ('/', '!', '\\')) and
                                                  canonical_name(name) == 'focus-trace.log')
                                recheck = chunked and (include_long_json_recheck or
                                          (include_long_input_edge_windows and not dedicated_long_input_edge_budget))
                                keep_edge = False
                                if len(examples) < 4 or recheck or edge_candidate:
                                    start = row['byteOffset']
                                    lf = data.find(b'\n', start)
                                    stop = lf + 1 if lf >= 0 else len(data)
                                    size = stop - start
                                    parsed = None
                                    if recheck:
                                        if size > LONG_JSON_RECHECK_LINE_BYTES:
                                            outcome = 'line-over-recheck-limit'
                                        elif long_recheck_bytes + size > LONG_JSON_RECHECK_ARCHIVE_BYTES:
                                            outcome = 'archive-recheck-budget-exhausted'
                                        else:
                                            long_recheck_bytes += size
                                            parsed = _recheck_long_json_line(data[start:stop], initial_line=start == 0)
                                            outcome = parsed[0]
                                        long_recheck_counts[outcome] += 1
                                    if edge_candidate:
                                        edge_parsed = parsed
                                        if dedicated_long_input_edge_budget:
                                            edge_parsed = None
                                            if size > LONG_JSON_RECHECK_LINE_BYTES:
                                                edge_outcome = 'line-over-recheck-limit'
                                            elif edge_recheck_bytes + size > LONG_INPUT_EDGE_RECHECK_ARCHIVE_BYTES:
                                                edge_outcome = 'archive-recheck-budget-exhausted'
                                            else:
                                                edge_recheck_bytes += size
                                                edge_parsed = parsed if parsed is not None else _recheck_long_json_line(
                                                    data[start:stop], initial_line=start == 0)
                                                edge_outcome = edge_parsed[0]
                                            edge_recheck_counts[edge_outcome] += 1
                                        value = edge_parsed[1] if edge_parsed is not None else None
                                        if value is not None and value.get('event') == 'input-edge-window':
                                            items = value.get('events')
                                            item_count = len(items) if isinstance(items, list) else None
                                            long_edge_rows += 1
                                            long_edge_bytes += size
                                            if item_count is None:
                                                long_edge_non_array += 1
                                            else:
                                                long_edge_items += item_count
                                            keep_edge = len(long_edge_witnesses) < LONG_INPUT_EDGE_WITNESSES
                                if len(examples) < 4 or keep_edge:
                                    witness = dict(entry=name,
                                        archiveEntryOccurrence=metadata['archiveEntryOccurrence'], memberSha256=digest,
                                        line=row['line'], byteOffset=start, byteLength=stop-start, endsWithNewline=lf >= 0,
                                        rawLineSha256=hashlib.sha256(memoryview(data)[start:stop]).hexdigest())
                                    if len(examples) < 4:
                                        examples.append(dict(witness, longLineRecheck=outcome) if outcome is not None else witness)
                                    if keep_edge:
                                        edge_witness = dict(witness, reportedEventArrayItems=item_count)
                                        _annotate_input_edge_projections(edge_witness, value)
                                        long_edge_witnesses.append(edge_witness)
                        if include_invalid_json_coverage and row['record'] == 'invalid_json_line':
                            offset, size = row['byteOffset'], row['byteLength']
                            boundary = ('unterminated-member-eof' if not row['endsWithNewline'] else
                                        'terminated-member-eof' if offset + size == len(data) else 'member-interior')
                            reason = ('duplicate-key' if 'duplicateKeyEvidence' in row else
                                      'nesting-limit' if 'jsonNestingEvidence' in row else 'parse-rejected')
                            invalid_boundaries[boundary] += 1
                            invalid_reasons[reason] += 1
                            if invalid_member is None and len(invalid_members) < 12:
                                invalid_member = dict(entry=name, archiveEntryOccurrence=metadata['archiveEntryOccurrence'],
                                    memberSha256=digest, rows=0, witnesses=[], witnessesOmitted=0)
                                invalid_members.append(invalid_member)
                            if invalid_member is not None:
                                invalid_member['rows'] += 1
                                if len(invalid_member['witnesses']) < 3:
                                    invalid_member['witnesses'].append(dict(line=row['line'], byteOffset=offset,
                                        byteLength=size, rawLineSha256=hashlib.sha256(memoryview(data)[offset:offset+size]).hexdigest(),
                                        boundary=boundary, reason=reason))
                                else:
                                    invalid_member['witnessesOmitted'] += 1
                        relation = row.get('steamGameLinkExportStartRelation')
                        unavailable = row.get('steamGameLinkExportStartUnavailable')
                        if include_binding_stage and (relation is not None or (unavailable is not None and
                                unavailable['reason'] in ('observation-tick-unreported', 'observation-tick-invalid',
                                                          'unverified-observation-projection'))):
                            value = row['value']
                            stage = value.get('bindingStageV1')
                            window_state = _steam_window_refusal_state(stage)
                            operation = steam_export_context[1]
                            exact_writer = (operation is not None and
                                    type(value.get('pid')) is int and value['pid'] == operation['writerPid'] and
                                    value.get('writerProcessCreation100ns') == operation['writerProcessCreation100ns'])
                            timing = relation['classification'] if relation is not None else unavailable['reason']
                            qualified = timing != 'unverified-observation-projection'
                            stage_class = steam_game_link_stage_classification(value, qualified) if exact_writer else None
                            if stage_class in ('unknown-stage', 'inconsistent-state', 'unverified-projection'):
                                rejected = steam_rejected_stage[timing]
                                details = _steam_rejected_stage_detail(value, stage_class)
                                if stage_class not in rejected:
                                    evidence = relation if relation is not None else unavailable
                                    rejected[stage_class] = dict(rows=0, rowsByDetail=collections.Counter(),
                                        firstRetainedRow=dict(entry=name, rejectionDetails=details,
                                        archiveEntryOccurrence=metadata['archiveEntryOccurrence'], memberSha256=digest,
                                        rawLineSha256=evidence['rawLineSha256'], observedAtTick=evidence.get('observedAtTick'),
                                        **{key: row[key] for key in ('line', 'byteOffset', 'byteLength')}))
                                rejected[stage_class]['rows'] += 1
                                rejected[stage_class]['rowsByDetail'].update(details)
                            if exact_writer and qualified and stage_class == 'not-reported':
                                marker = steam_missing_binding_stage_marker(value, True)
                                steam_missing_stage[timing][marker] += 1
                                witnesses = steam_missing_stage_witnesses[timing]
                                if marker not in witnesses:
                                    evidence = relation if relation is not None else unavailable
                                    witnesses[marker] = dict(entry=name, archiveEntryOccurrence=metadata['archiveEntryOccurrence'],
                                        memberSha256=digest, rawLineSha256=evidence['rawLineSha256'],
                                        observedAtTick=evidence.get('observedAtTick'),
                                        **{key: row[key] for key in ('line', 'byteOffset', 'byteLength')})
                            if window_state is not None and stage_class == 'accepted':
                                stages = steam_window_refusals.setdefault(timing, {})
                                group = stages.get(stage)
                                selection_relation, identity = _steam_window_receipt_selection_comparison(
                                    value, stage, steam_window_selection_context)
                                selection_group = steam_window_selection_comparisons.get(selection_relation)
                                if (group is None or selection_group is None or
                                        (relation is not None and exact_tick_context is not None)):
                                    evidence = relation if relation is not None else unavailable
                                    first = dict(entry=name, archiveEntryOccurrence=metadata['archiveEntryOccurrence'],
                                        memberSha256=digest, rawLineSha256=evidence['rawLineSha256'],
                                        observedAtTick=evidence.get('observedAtTick'),
                                        **{key: row[key] for key in ('line', 'byteOffset', 'byteLength')})
                                if group is None:
                                    group = stages[stage] = dict(state=window_state, rows=0, firstRetainedRow=first)
                                group['rows'] += 1
                                if selection_group is None:
                                    selection_group = steam_window_selection_comparisons[selection_relation] = dict(
                                        rows=0, firstRetainedRow=dict(first, bindingStageV1=stage, **identity))
                                selection_group['rows'] += 1
                                if relation is not None and exact_tick_context is not None:
                                    window_tick = int(relation['observedAtTick'])
                                    delta = window_tick - int(exact_tick_context[0])
                                    side = 'before' if delta < 0 else 'after' if delta > 0 else 'same'
                                    steam_window_tick_bounds[side].observe(window_tick, dict(first,
                                        reportedState=stage, observationMinusSnapshotObservationMs=str(delta)))
                        if (include_binding_stage and unavailable is not None and unavailable['reason'] in
                                ('observation-tick-unreported', 'observation-tick-invalid')):
                            value = row['value']
                            export_operation = steam_export_context[1]
                            if (export_operation is not None and value['pid'] == export_operation['writerPid'] and
                                    value['writerProcessCreation100ns'] == export_operation['writerProcessCreation100ns'] and
                                    'bindingSelectionReadCheckpointV1' in value):
                                stage_class = steam_game_link_stage_classification(value, True)
                                stage = value.get('bindingStageV1')
                                checkpoint = value['bindingSelectionReadCheckpointV1']
                                read_class = steam_selection_read_checkpoint_classification(stage_class, stage, checkpoint)
                                per_tick_state = steam_selection_read_untimed.setdefault(unavailable['reason'], {})
                                group = per_tick_state.get(read_class)
                                if group is None:
                                    witness = dict(entry=name, archiveEntryOccurrence=metadata['archiveEntryOccurrence'],
                                        memberSha256=digest, rawLineSha256=unavailable['rawLineSha256'],
                                        bindingStageClassification=stage_class,
                                        **{key: row[key] for key in ('line', 'byteOffset', 'byteLength')})
                                    if read_class == 'accepted':
                                        witness.update(bindingStageV1=stage, bindingSelectionReadCheckpointV1=checkpoint)
                                    group = per_tick_state[read_class] = dict(rows=0, firstRetainedRow=witness)
                                group['rows'] += 1
                        # Publication identity does not depend on a usable observation tick.
                        # Legacy summaries may omit untimed rows, but not read-checkpoint evidence.
                        publication_row = relation
                        untimed_publication_row = (unavailable if unavailable is not None and
                            unavailable['reason'] in ('observation-tick-unreported', 'observation-tick-invalid') else None)
                        if exact_tick_context is not None and untimed_publication_row is not None:
                            value = row['value']
                            writer = steam_export_context[1]
                            if (value['pid'] == writer['writerPid'] and
                                    value['writerProcessCreation100ns'] == writer['writerProcessCreation100ns']):
                                reason = untimed_publication_row['reason']
                                group = steam_receipt_untimed_groups.get(reason)
                                if group is None:
                                    group = steam_receipt_untimed_groups[reason] = dict(rows=0,
                                        firstRetainedRow=dict(entry=name, memberSha256=digest,
                                            archiveEntryOccurrence=metadata['archiveEntryOccurrence'],
                                            rawLineSha256=untimed_publication_row['rawLineSha256'],
                                            **{key: row[key] for key in ('line', 'byteOffset', 'byteLength')}))
                                group['rows'] += 1
                        if (publication_row is None and untimed_publication_row is not None and
                                (include_steam_publication_without_tick or sought_checkpoint_is_read or
                                 (sought_read_snapshot_state is not None and
                                  _steam_qualified_receipt_read_checkpoint(row['value']) is not None))):
                            publication_row = untimed_publication_row
                        if (include_steam_current_receipt_comparison and sought_publication_key is not None
                                and (publication_row is not None or untimed_publication_row is not None)):
                            value = row['value']
                            eligible_row = publication_row or untimed_publication_row
                            key = value.get('logPublicationV1')
                            same_writer = (value['pid'] == sought_publication_key['writerPid'] and
                                value['writerProcessCreation100ns'] == sought_publication_key['writerProcessCreation100ns'])
                            if same_writer:
                                key_reported = 'logPublicationV1' in value
                                rejection = (_steam_log_publication_key_rejection(
                                    key, value['pid'], value['writerProcessCreation100ns']) if key_reported else 'not-reported')
                                if rejection is not None:
                                    tick = eligible_row.get('observedAtTick')
                                    tick_state = 'usable-observation-tick' if tick is not None else eligible_row['reason']
                                    groups = publication_key_rejections if key_reported else publication_unreported_keys
                                    group_key = rejection if key_reported else tick_state
                                    group = groups.get(group_key)
                                    if group is None:
                                        first = dict(entry=name, archiveEntryOccurrence=metadata['archiveEntryOccurrence'],
                                            memberSha256=digest, rawLineSha256=eligible_row['rawLineSha256'],
                                            observedAtTick=tick,
                                            **{field: row[field] for field in ('line', 'byteOffset', 'byteLength')})
                                        if tick is None:
                                            first['observationTickState'] = tick_state
                                        group = groups[group_key] = dict(copies=0, firstRetainedRow=first)
                                    group['copies'] += 1
                            else:
                                rejection = 'unrelated'
                            if rejection is None and key != sought_publication_key:
                                delta = int(key['sequence']) - int(sought_publication_key['sequence'])
                                if key['controlId'] != sought_publication_key['controlId']:
                                    neighbor = 'other-control'
                                else:
                                    neighbor = 'lower-sequence' if delta < 0 else 'higher-sequence'
                                publication_neighbor_counts[neighbor] += 1
                                previous = publication_neighbor_witnesses.get(neighbor)
                                if previous is None or (neighbor != 'other-control' and
                                        abs(delta) < abs(int(previous['sequenceMinusSnapshot']))):
                                    witness = dict(entry=name, archiveEntryOccurrence=metadata['archiveEntryOccurrence'],
                                        memberSha256=digest, rawLineSha256=eligible_row['rawLineSha256'],
                                        observedAtTick=eligible_row.get('observedAtTick'),
                                        controlId=key['controlId'], sequence=key['sequence'],
                                        **{field: row[field] for field in ('line', 'byteOffset', 'byteLength')})
                                    if neighbor != 'other-control':
                                        witness['sequenceMinusSnapshot'] = str(delta)
                                    if witness['observedAtTick'] is None:
                                        witness['observationTickState'] = eligible_row['reason']
                                    publication_neighbor_witnesses[neighbor] = witness
                            if publication_row is not None and rejection is None and key == sought_publication_key:
                                tick_key = publication_row.get('observedAtTick')
                                publication_copies += 1
                                tick_issue = publication_row['reason'] if tick_key is None else None
                                retain_tick_issue = False
                                if tick_issue is not None:
                                    publication_unusable_tick_counts[tick_issue] += 1
                                    retain_tick_issue = tick_issue not in publication_unusable_tick_witnesses
                                differences = []
                                retain_stage_conflict = False
                                retain_inconsistent_stage = False
                                stage_gap = None
                                retain_checkpoint_conflict = False
                                retain_invalid_read_checkpoint = None
                                retain_missing_read_checkpoint = False
                                retain_matching_read_checkpoint = False
                                retain_receipt_only_read = False
                                row_core = _steam_current_receipt_core(value)
                                receipt_checkpoint = _steam_qualified_receipt_read_checkpoint(value)
                                row_stage = value.get('bindingStageV1')
                                stage_class = steam_game_link_stage_classification(value, True)
                                comparable = dict(observedAtTick=tick_key,
                                    bindingStageV1=row_stage if stage_class == 'accepted' else None,
                                    bindingSelectionReadCheckpointV1=receipt_checkpoint)
                                window_state = (_steam_window_refusal_state(row_stage) if
                                    sought_window_refusal_gap is not None and stage_class == 'accepted' else None)
                                retain_window_refusal = False
                                if window_state is not None:
                                    group = publication_window_refusals.setdefault(row_stage, dict(state=window_state, copies=0))
                                    group['copies'] += 1
                                    retain_window_refusal = 'firstRetainedRow' not in group
                                if row_core is not None:
                                    comparable.update(zip(('phase', 'reason', 'linked'), row_core))
                                retain_projected_values = []
                                for field, observed in comparable.items():
                                    if observed is not None:
                                        publication_reported_field_counts[field] += 1
                                        known = publication_projected_fields[field]
                                        if len(known) < 2 and observed not in known:
                                            retain_projected_values.append((field, observed))
                                if include_steam_publication_agreement and sought_snapshot_stage is not None:
                                    if stage_class != 'accepted':
                                        publication_stage_counts['unavailable'] += 1
                                        retain_inconsistent_stage = (stage_class == 'inconsistent-state' and
                                            publication_inconsistent_stage is None)
                                        if stage_class in ('not-reported', 'unknown-stage'):
                                            gap_reason = ('invalid-stage-type' if stage_class == 'unknown-stage' and
                                                          not isinstance(row_stage, str) else stage_class)
                                            group = publication_stage_gaps.setdefault(gap_reason, dict(copies=0))
                                            group['copies'] += 1
                                            if 'firstRetainedRow' not in group:
                                                stage_gap = group
                                    elif row_stage == sought_snapshot_stage:
                                        publication_stage_counts['equal'] += 1
                                    else:
                                        publication_stage_counts['different'] += 1
                                        retain_stage_conflict = publication_stage_conflict is None
                                    if sought_snapshot_checkpoint is not None:
                                        checkpoint_key = ('bindingSelectionReadCheckpointV1' if sought_checkpoint_is_read
                                                          else 'bindingSelectionRecheckV1')
                                        checkpoint = value.get(checkpoint_key)
                                        if sought_checkpoint_is_read:
                                            if checkpoint_key not in value:
                                                read_class = 'not-reported'
                                            else:
                                                read_class = steam_selection_read_checkpoint_classification(stage_class, row_stage, checkpoint)
                                        else:
                                            read_class = ('accepted' if stage_class == 'accepted' and
                                                          checkpoint in ('after-association', 'before-binding') and
                                                          row_stage in _STEAM_SELECTION_RECHECK_STAGES else 'unavailable')
                                        if read_class != 'accepted':
                                            if sought_checkpoint_is_read and read_class != 'not-reported':
                                                publication_checkpoint_counts['invalid'] += 1
                                                if publication_invalid_read_checkpoint is None:
                                                    retain_invalid_read_checkpoint = read_class
                                            else:
                                                publication_checkpoint_counts[read_class] += 1
                                                retain_missing_read_checkpoint = (read_class == 'not-reported' and
                                                    publication_missing_read_checkpoint is None)
                                        elif checkpoint == sought_snapshot_checkpoint:
                                            publication_checkpoint_counts['equal'] += 1
                                            retain_matching_read_checkpoint = (sought_checkpoint_is_read and
                                                publication_matching_read_checkpoint is None)
                                        else:
                                            publication_checkpoint_counts['different'] += 1
                                            retain_checkpoint_conflict = publication_checkpoint_conflict is None
                                if include_steam_publication_agreement:
                                    if sought_read_snapshot_state is not None and receipt_checkpoint is not None:
                                        publication_receipt_only_read_copies += 1
                                        retain_receipt_only_read = publication_receipt_only_read_witness is None
                                    tick_agreement = ('unavailable' if tick_key is None or sought_snapshot_tick is None else
                                                      'equal' if tick_key == sought_snapshot_tick else 'different')
                                    core_agreement = ('unavailable' if sought_snapshot_core is None or row_core is None else
                                                      'equal' if row_core == sought_snapshot_core else 'different')
                                    publication_tick_counts[tick_agreement] += 1
                                    publication_core_counts[core_agreement] += 1
                                    if include_steam_publication_difference_witnesses:
                                        if tick_agreement == 'different':
                                            differences.append('observedAtTick')
                                        if core_agreement == 'different':
                                            differences.extend(field for field, observed, expected in zip(
                                                ('phase', 'reason', 'linked'), row_core, sought_snapshot_core)
                                                if observed != expected)
                                        differences = [field for field in differences
                                                       if field not in publication_difference_witnesses]
                                raw_digest = publication_row['rawLineSha256']
                                retain_distinct = (len(publication_distinct_witnesses) < 2 and
                                                   raw_digest not in publication_distinct_witnesses)
                                retain_example = len(publication_witnesses) < _STEAM_CURRENT_RECEIPT_EXAMPLE_LIMIT
                                if (retain_distinct or retain_example or retain_window_refusal or retain_projected_values or differences or
                                        retain_stage_conflict or retain_inconsistent_stage or stage_gap is not None or retain_tick_issue or
                                        retain_checkpoint_conflict or retain_invalid_read_checkpoint is not None or
                                        retain_missing_read_checkpoint or retain_matching_read_checkpoint or
                                        retain_receipt_only_read):
                                    locator = dict(entry=name,
                                        archiveEntryOccurrence=metadata['archiveEntryOccurrence'], memberSha256=digest,
                                        rawLineSha256=publication_row['rawLineSha256'], observedAtTick=tick_key,
                                        **{key: row[key] for key in ('line', 'byteOffset', 'byteLength')})
                                    if tick_issue is not None:
                                        locator['observationTickState'] = tick_issue
                                        if retain_tick_issue:
                                            publication_unusable_tick_witnesses[tick_issue] = locator
                                    if retain_example:
                                        publication_witnesses.append(locator)
                                    if retain_distinct:
                                        publication_distinct_witnesses[raw_digest] = locator
                                    if retain_window_refusal:
                                        publication_window_refusals[row_stage]['firstRetainedRow'] = locator
                                    for field, observed in retain_projected_values:
                                        publication_projected_fields[field][observed] = locator
                                    for field in differences:
                                        publication_difference_witnesses[field] = locator
                                    if retain_stage_conflict:
                                        publication_stage_conflict = dict(locator, observedStage=row_stage)
                                    if retain_inconsistent_stage:
                                        publication_inconsistent_stage = dict(locator, observedStage=row_stage,
                                            bindingStageClassification=stage_class)
                                    if stage_gap is not None:
                                        stage_gap['firstRetainedRow'] = locator
                                    if retain_checkpoint_conflict:
                                        publication_checkpoint_conflict = dict(locator, observedCheckpoint=checkpoint)
                                    if retain_invalid_read_checkpoint is not None:
                                        publication_invalid_read_checkpoint = dict(locator, rejectionReason=retain_invalid_read_checkpoint)
                                    if retain_missing_read_checkpoint:
                                        publication_missing_read_checkpoint = locator
                                    if retain_matching_read_checkpoint:
                                        publication_matching_read_checkpoint = dict(locator, observedCheckpoint=checkpoint)
                                    if retain_receipt_only_read:
                                        publication_receipt_only_read_witness = dict(locator,
                                            observedCheckpoint=receipt_checkpoint, observedStage=value['bindingStageV1'])
                        if relation is not None:
                            classification = relation['classification']
                            steam_related[classification] += 1
                            tick = int(relation['observedAtTick'])
                            value = row['value']
                            if include_steam_current_receipt_comparison:
                                tick_key = relation['observedAtTick']
                                is_exact_tick = exact_tick_context is not None and tick_key == exact_tick_context[0]
                                if is_exact_tick:
                                    row_core = _steam_current_receipt_core(value)
                                    agreement = ('unavailable' if row_core is None else
                                                 'equal' if row_core == exact_tick_context[1] else 'different')
                                    exact_tick_counts[agreement] += 1
                                    if agreement == 'different' and exact_tick_first_difference is None:
                                        exact_tick_first_difference = dict(entry=name, memberSha256=digest,
                                            archiveEntryOccurrence=metadata['archiveEntryOccurrence'],
                                            rawLineSha256=relation['rawLineSha256'],
                                            **{key: row[key] for key in ('line', 'byteOffset', 'byteLength')})
                                    if agreement == 'equal':
                                        stage_class = steam_game_link_stage_classification(value, True)
                                        exact_tick_receipt_stage_classes[stage_class] += 1
                                        snapshot_stage = exact_tick_snapshot_stage['stage']
                                        receipt_stage = value.get('bindingStageV1')
                                        stage_agreement = ('unavailable' if snapshot_stage is None or
                                            stage_class != 'accepted' else 'equal' if snapshot_stage ==
                                            receipt_stage else 'different')
                                        exact_tick_stage_counts[stage_agreement] += 1
                                        if stage_agreement == 'different':
                                            if exact_tick_snapshot_key is None:
                                                key_relation = exact_tick_snapshot_key_state
                                            else:
                                                receipt_key = _steam_log_publication_key(
                                                    value, value['pid'], value['writerProcessCreation100ns'])
                                                if receipt_key is None:
                                                    key_relation = ('receipt-key-rejected' if 'logPublicationV1' in value
                                                                    else 'receipt-key-not-reported')
                                                else:
                                                    key_relation = ('equal-reported-key' if receipt_key == exact_tick_snapshot_key
                                                                    else 'different-reported-key')
                                            group = exact_tick_stage_differences_by_key.get(key_relation)
                                            if group is None:
                                                witness = dict(entry=name, memberSha256=digest,
                                                    archiveEntryOccurrence=metadata['archiveEntryOccurrence'],
                                                    rawLineSha256=relation['rawLineSha256'], reportedStage=receipt_stage,
                                                    **{key: row[key] for key in ('line', 'byteOffset', 'byteLength')})
                                                group = exact_tick_stage_differences_by_key[key_relation] = dict(
                                                    rows=0, firstRetainedRow=witness)
                                                if exact_tick_first_stage_difference is None:
                                                    exact_tick_first_stage_difference = witness
                                            group['rows'] += 1
                                if (is_exact_tick or tick_key in steam_receipt_ticks or
                                        len(steam_receipt_ticks) - int(exact_tick_context is not None and
                                        exact_tick_context[0] in steam_receipt_ticks) < _STEAM_CURRENT_RECEIPT_TICK_LIMIT):
                                    bucket = steam_receipt_ticks.setdefault(tick_key, [0, []])
                                    bucket[0] += 1
                                    if len(bucket[1]) < _STEAM_CURRENT_RECEIPT_EXAMPLE_LIMIT:
                                        locator = dict(
                                            entry=name, archiveEntryOccurrence=metadata['archiveEntryOccurrence'],
                                            memberSha256=digest, rawLineSha256=relation['rawLineSha256'],
                                            reportedPublicationCauseV1=_steam_game_link_publication_state(value),
                                            **{key: row[key] for key in ('line', 'byteOffset', 'byteLength')})
                                        publication_key = _steam_log_publication_key(value, value['pid'], value['writerProcessCreation100ns'])
                                        if publication_key is not None:
                                            locator['reportedPublicationKeyV1'] = publication_key
                                        bucket[1].append((_steam_current_receipt_core(value), locator))
                                else:
                                    steam_receipt_overflow += 1
                            capture = value.get('startupLaunchCapture')
                            linked = value.get('linked')
                            waiting = (value.get('phase') == 'idle' and linked is False and
                                       value.get('reason') == 'waiting-unique-original-instance')
                            discovery = capture.get('clientDiscoveryOutcome') if isinstance(capture, dict) else None
                            reported_state = steam_game_link_reported_state(
                                waiting=waiting, linked=linked, discovery=discovery)
                            witness = dict(relation, fileId=file_id, entry=name,
                                archiveEntryOccurrence=metadata['archiveEntryOccurrence'],
                                reportedState=reported_state,
                                line=row['line'], byteOffset=row['byteOffset'], byteLength=row['byteLength'])
                            if (include_steam_snapshot_instance_comparison and reported_state == 'reported-linked' and
                                    _steam_game_link_publication_state(value) in ('state-receipt', 'state-and-startup-capture')):
                                steam_linked_receipts.observe(value, witness, digest)
                            if waiting and discovery == 'skipped-qualified-no-game':
                                stage_class = steam_game_link_stage_classification(value, True)
                                stage = value.get('bindingStageV1')
                                no_game = steam_startup_no_game_stage_relation(waiting, discovery, stage_class, stage)
                                witness['startupNoGameStageRelationV1'] = no_game
                                if no_game not in steam_startup_no_game:
                                    steam_startup_no_game[no_game] = dict(rows=0, firstRow=dict(
                                        **{key: witness[key] for key in ('entry', 'archiveEntryOccurrence', 'line',
                                            'byteOffset', 'byteLength', 'rawLineSha256')},
                                        bindingStageClassification=stage_class,
                                        **({'bindingStageV1': stage} if stage_class == 'accepted' else {})))
                                steam_startup_no_game[no_game]['rows'] += 1
                            read_class = None
                            if 'bindingSelectionReadCheckpointV1' in value:
                                read_stage_class = steam_game_link_stage_classification(value, True)
                                read_checkpoint = value['bindingSelectionReadCheckpointV1']
                                read_class = steam_selection_read_checkpoint_classification(
                                    read_stage_class, value.get('bindingStageV1'), read_checkpoint)
                                if read_class == 'accepted':
                                    witness['bindingSelectionReadCheckpointV1'] = read_checkpoint
                                else:
                                    witness['bindingSelectionReadRejectionV1'] = read_class
                            if capture_tick is not None:
                                side = 'before' if tick < capture_tick else 'after' if tick > capture_tick else 'same'
                                capture_witness = dict(witness, memberSha256=digest, observationMinusCaptureMs=str(tick-capture_tick))
                                if include_steam_capture_target_comparison:
                                    pid, birth = _steam_original_instance(value)
                                    capture_witness.update(originalGamePid=pid, originalGameCreation100ns=birth)
                                if include_steam_capture_startup_diagnostics:
                                    stage = steam_game_link_stage_classification(value, True)
                                    rejection_state, rejection = steam_startup_first_rejection(capture, qualified=True)
                                    capture_witness['reportedBindingStage'] = dict(
                                        classification=stage, stage=value['bindingStageV1'] if stage == 'accepted' else None)
                                    capture_witness['startupFirstRejection'] = dict(
                                        classification=rejection_state, evidence=rejection)
                                capture_bounds[side].observe(tick, capture_witness)
                            cause = None
                            if include_steam_publication_cause or include_steam_state_receipt_bounds or include_binding_stage:
                                cause = _steam_game_link_publication_state(value)
                            if include_steam_publication_cause:
                                steam_publication[relation['classification']][cause] += 1
                                witness['reportedPublicationCauseV1'] = cause
                            if include_startup_discovery and waiting:
                                outcome = (discovery if isinstance(discovery, str) and
                                           discovery in _STEAM_CLIENT_DISCOVERY_OUTCOMES else
                                           'unrecognised' if isinstance(capture, dict) and
                                           'clientDiscoveryOutcome' in capture else 'not-reported')
                                steam_startup_discovery[outcome] += 1
                                witness['reportedStartupClientDiscoveryOutcome'] = outcome
                            if include_startup_discovery_timing and waiting:
                                timing = _steam_startup_discovery_timing(capture, value['observedAtTick'])
                                steam_startup_discovery_timing[timing['state']] += 1
                                witness['reportedStartupDiscoveryTimingV1'] = timing
                            if include_startup_candidates and waiting:
                                snapshot = _steam_startup_candidate_snapshot(capture)
                                if snapshot is not None:
                                    witness['reportedStartupCandidateSnapshot'] = snapshot
                                    bucket = ('current-evidence-reported' if snapshot['currentEvidenceProven'] else
                                              'retained-without-current-evidence' if snapshot['retained'] else
                                              'none-retained-without-current-evidence')
                                else:
                                    bucket = 'snapshot-unavailable'
                                steam_startup_candidates[bucket] += 1
                            if include_startup_rejection:
                                rejection_state, rejection = steam_startup_first_rejection(capture, qualified=True)
                                steam_startup_rejection[rejection_state] += 1
                                if rejection is not None:
                                    steam_startup_rejection_reasons[rejection['rejectionReason']] += 1
                                witness['startupFirstRejection'] = dict(classification=rejection_state, evidence=rejection)
                            if include_binding_stage:
                                if classification == 'before-export-start' and cause in ('state-receipt', 'state-and-startup-capture'):
                                    steam_state_before_window_context.observe(tick, dict(memberSha256=digest,
                                        reportedPublicationCauseV1=cause, **{key: witness[key] for key in (
                                            'entry', 'archiveEntryOccurrence', 'line', 'byteOffset', 'byteLength',
                                            'rawLineSha256', 'observedAtTick', 'reportedState')}))
                                stage_class = steam_game_link_stage_classification(value, True)
                                stage = value['bindingStageV1'] if stage_class == 'accepted' else None
                                steam_stage_classes[stage_class] += 1
                                if stage is not None:
                                    steam_stages[stage] += 1
                                    if classification == 'before-export-start':
                                        stage_witness = dict(memberSha256=digest, reportedState=stage,
                                            reportedPublicationCauseV1=cause,
                                            **{key: witness[key] for key in ('entry', 'archiveEntryOccurrence',
                                                'line', 'byteOffset', 'byteLength', 'rawLineSha256', 'observedAtTick')})
                                        steam_stage_before.observe(tick, stage_witness)
                                        if _steam_window_refusal_state(stage) is not None:
                                            steam_window_before.observe(tick, stage_witness)
                                    checkpoint = value.get('bindingSelectionRecheckV1')
                                    if (stage in _STEAM_SELECTION_RECHECK_STAGES and
                                            checkpoint in ('after-association', 'before-binding')):
                                        steam_selection_rechecks[checkpoint] += 1
                                        stages = steam_selection_recheck_evidence.setdefault(checkpoint, {})
                                        if stage not in stages:
                                            stages[stage] = dict(rows=0, firstRetainedRow=dict(
                                                memberSha256=digest, **{key: witness[key] for key in (
                                                    'entry', 'archiveEntryOccurrence', 'line', 'byteOffset',
                                                    'byteLength', 'rawLineSha256', 'observedAtTick')}))
                                        stages[stage]['rows'] += 1
                                if read_class is not None:
                                    checkpoint_witness = dict(memberSha256=digest, **{key: witness[key] for key in (
                                        'entry', 'archiveEntryOccurrence', 'line', 'byteOffset', 'byteLength',
                                        'rawLineSha256', 'observedAtTick')})
                                    if read_class != 'accepted':
                                        steam_selection_read_counts['unqualified-or-invalid'] += 1
                                        steam_selection_read_rejections[read_class] += 1
                                        if steam_selection_read_first_rejected is None:
                                            steam_selection_read_first_rejected = dict(checkpoint_witness,
                                                bindingStageClassification=stage_class, rejectionReason=read_class)
                                    else:
                                        steam_selection_read_counts['accepted'] += 1
                                        stages = steam_selection_read_evidence.setdefault(read_checkpoint, {})
                                        if stage not in stages:
                                            stages[stage] = dict(rows=0, firstRetainedRow=checkpoint_witness)
                                        stages[stage]['rows'] += 1
                                witness['reportedBindingStage'] = dict(classification=stage_class, stage=stage)
                            lifecycle_state = relation.get('reportedLifecycleState')
                            if lifecycle_state is not None:
                                if include_steam_snapshot_instance_comparison:
                                    instance = _steam_original_instance(value)
                                    if instance in steam_original_groups:
                                        steam_original_groups[instance][0] += 1
                                    elif len(steam_original_groups) >= _STEAM_ORIGINAL_INSTANCE_LIMIT:
                                        steam_original_omitted += 1
                                    else:
                                        steam_original_groups[instance] = [1, dict(
                                            **{key: witness[key] for key in ('entry', 'archiveEntryOccurrence', 'line',
                                                'byteOffset', 'byteLength', 'rawLineSha256', 'reportedLifecycleState')},
                                            originalGamePid=instance[0], originalGameCreation100ns=instance[1])]
                                steam_lifecycle[lifecycle_state] += 1
                                binding = relation.get('reportedBindingIdentity')
                                if binding is None:
                                    steam_binding_unknown += 1
                                else:
                                    key = tuple(binding[field] for field in _STEAM_BINDING_FIELDS)
                                    group = steam_binding_groups.get(key)
                                    if group is None and len(steam_binding_groups) < _STEAM_BINDING_GROUP_LIMIT:
                                        group = (binding, collections.Counter(), {})
                                        steam_binding_groups[key] = group
                                    if group is None:
                                        steam_binding_over_limit += 1
                                    else:
                                        _, state_counts, ranges = group
                                        state_counts[lifecycle_state] += 1
                                        if lifecycle_state not in ranges:
                                            ranges[lifecycle_state] = (
                                                _SteamObservationBoundary(earliest=True), _SteamObservationBoundary())
                                        first, last = ranges[lifecycle_state]
                                        first.observe(tick, witness)
                                        last.observe(tick, witness)
                            if include_steam_state_receipt_bounds and cause in ('state-receipt', 'state-and-startup-capture'):
                                steam_receipt_bounds[classification].observe(tick, dict(witness, reportedPublicationCauseV1=cause))
                            steam_latest.observe(tick, witness)
                            if classification == 'before-export-start':
                                steam_before.observe(tick, witness)
                            elif classification == 'same-tick':
                                steam_at.observe(tick, witness)
                            elif classification == 'after-export-start':
                                steam_after.observe(tick, witness)
                        elif unavailable is not None:
                            steam_unavailable[unavailable['reason']] += 1
                        if index_mismatch:
                            row.update(indexTrustValid=False, indexVerification='retained-with-index-mismatch')
                        yield row
                if key_feedback_member_counts:
                    copies_by_kind = {kind: reasons.total() for kind, reasons in key_feedback_member_counts.items()}
                    if len(key_feedback_members) < _KEY_FEEDBACK_MEMBER_LIMIT:
                        key_feedback_members.append(dict(entry=name, archiveEntryOccurrence=metadata['archiveEntryOccurrence'],
                            memberSha256=digest, byteLength=len(data), copiesByKind=copies_by_kind,
                            copiesByKindAndClassification=dict(key_feedback_member_counts),
                            firstRowByKindAndClassification=key_feedback_member_witnesses))
                        if member_attribution is not None:
                            key_feedback_members[-1]['copiesByKindAndWriterRelation'] = dict(member_attribution)
                            if include_key_feedback_member_writer_witnesses:
                                key_feedback_members[-1]['firstRowByKindAndWriterRelation'] = member_writer_witnesses
                    else:
                        key_feedback_members_omitted += 1
                        key_feedback_copies_omitted_by_kind.update(copies_by_kind)
                elif key_feedback_prefix_candidate:
                    if len(key_feedback_empty_prefix_candidates) < _KEY_FEEDBACK_MEMBER_LIMIT:
                        key_feedback_empty_prefix_candidates.append(dict(entry=name,
                            archiveEntryOccurrence=metadata['archiveEntryOccurrence'], memberSha256=digest, byteLength=len(data)))
                    else:
                        key_feedback_empty_prefix_candidates_omitted += 1
                invalid_rows += counts['invalid_json_line']
                if include_invalid_json_coverage and counts['invalid_json_line'] and invalid_member is None:
                    invalid_members_omitted += 1
                end = {'record': 'file_end', 'fileId': file_id, 'entry': name, 'sha256': digest,
                       'bytes': len(data), 'endsWithNewline': not data or data.endswith(b'\n'),
                       'records': dict(counts), 'retainedFileComplete': True, 'processSessionComplete': None,
                       'payloadIncluded': not index_only and not metadata.get('containerOnly') and not omit_slog,
                       'payloadDelegatedToNested': metadata.get('containerOnly', False)}
                if deck_groups is not None:
                    end['deckSampleCoverageV1']=dict(
                        state='partial' if deck_unparsed or not end['endsWithNewline'] else 'reviewed',
                        unparsedRows=deck_unparsed,rows=sum(v['rows'] for v in deck_groups.values()),
                        groups=[deck_groups[k] for k in sorted(deck_groups)],
                        scope='Physical Deck sample rows in this member only. Compare t only for matching PID and '
                              'birth. Ties unordered. Byte counts include line endings, not restored fields. '
                              'First rows follow file order. Invalid marker counts overlap. '
                              'Unparsed lines are not classified as samples. No session or delivery proof.')
                if cadence_rows is not None:
                    totals = {key:sum(group.values()) for key,group in cadence_rows.items()}
                    end['cadenceWriterRowsV1'] = dict(parsedObjectRows=sum(totals.values()),
                        byRelation=totals, classesByRelation={key:dict(group) for key,group in cadence_rows.items()},
                        scope='Retained parsed object rows by reported PID and birth; '
                        'not represented offers, current activity, rate or session completeness.')
                    if name in _VIRTUAL_CADENCE_FILES:
                        end['cadenceWriterRowsV1'].update(firstByExportClassV1=cadence_refs,
                            basis='index-declared' if 'indexDeclaredCadenceV1' in begin else
                                  'matched-virtual-member-without-cadence')
                if omit_slog:
                    end.update(endsWithNewline=None, payloadOmissionReason='opaque-uu-slog', runtimeEvent=False)
                if role:
                    end.update(evidenceRole=role, runtimeEvent=False, fileIdNamespace='ai-reader-envelope')
                if index_mismatch:
                    end.update(indexTrustValid=False, indexMatched=False, indexVerification='retained-with-index-mismatch')
                if index_invalid:
                    end.update(indexTrustValid=False, indexVerification='unavailable-invalid-index')
                if index_validation.get('schemaKnown') is False:
                    end.update(indexSchemaKnown=False, indexSchema=None)
                yield end
            else:
                for failure in member_errors:
                    failures += 1
                    yield {'record': 'coverage_error', **failure, 'indexTrustValid': False}
                member_errors.clear()
                for name, occurrence in sorted(expected.keys() - seen):
                    failures += 1
                    indexed = expected[name, occurrence]
                    yield {'record': 'coverage_error', 'entry': name, 'archiveEntryOccurrence': occurrence,
                           'stage': 'export-index-member-inventory', 'reason': 'indexed member missing from archive',
                           'indexDeclaredBytes': indexed['bytes'], 'indexDeclaredSha256': indexed['sha256']}
    except ZIP_READ_ERRORS + (ValueError, KeyError, TypeError) as ex:
        for failure in member_errors:
            failures += 1
            yield {'record': 'coverage_error', **failure, 'indexTrustValid': False}
        failures += 1
        if stopping_member_error is not None:
            yield {'record': 'coverage_error', **stopping_member_error}
        elif isinstance(ex, (MemberCountBudgetExceeded, ReadByteBudgetExceeded)):
            yield {'record': 'coverage_error', **ex.evidence}
        else:
            yield {'record': 'coverage_error', 'errorType': evidence_error_type(ex), 'reason': str(ex),**json_rejection_evidence(ex)}
    if source_state == 'changed-during-scan':
        failures += 1
        yield {'record': 'coverage_error', 'stage': 'source-byte-identity',
               'reason': 'archive size or SHA-256 changed across the scan'}
    elif source_state == 'recheck-failed':
        failures += 1
        yield {'record': 'coverage_error', 'stage': 'source-byte-identity', 'errorType': source_recheck_error,
               'reason': 'archive identity could not be rechecked after scanning'}
    footer = {'record': 'bundle_end', 'files': files, 'coverageComplete': failures == 0,
           'coverageErrors': failures, 'invalidJsonRowsRetained': invalid_rows, 'processSessionComplete': None,
           'sourceValidityCertified': False, 'payloadIncluded': not index_only,
           'coverageScope': 'retained-archive-members-only;not-live-source-completeness'}
    if omitted_slog_members:
        footer['uuSlogPayloadOmission'] = {'members': omitted_slog_members, 'bytes': omitted_slog_bytes,
                                           'scope': 'AI output only; original ZIP unchanged'}
    if switch_pad_context['qualifiedFinalRows']:
        footer[_SWITCH_XINPUT_KEY] = _switch_xinput_context(switch_xinput)
        footer[_SWITCH_PAD_CONTEXT_KEY] = dict(switch_pad_context,
            examplesOmitted=switch_pad_context['qualifiedFinalRows'] - len(switch_pad_context['examples']),
            exampleLimit=_SWITCH_PAD_CONTEXT_LIMIT, generationLimitPerMember=_SWITCH_PAD_GENERATION_LIMIT,
            scope='Disabled local failure rows and nearest retained connected nonzero button snapshots by byte order '
                  'inside the same Native member, exact export writer and reported power generation. Null is not a '
                  'device verdict. These snapshots are not input edges, continuous input, proof of physical return, '
                  'or game input.',
            additionalSnapshotScope='Nearest retained zero button mask with connected=true and reported connected=false '
                'on each side of the final, under the same member, writer and generation constraints. A zero button '
                'mask does not report axes or continuity; no disconnect witness does not establish continuous connection.')
    if not index_only and (key_feedback_root_members or steam_export_context[1] is not None):
        selection, operation = steam_export_context
        native_scanned = key_feedback_member_scan['scanned']
        line_gaps = {kind: key_feedback_line_scan[kind] for kind in ('line-budget-exceeded', 'opaque-bytes', 'invalid-json')
                     if key_feedback_line_scan[kind]}
        partial = native_scanned != key_feedback_root_members or bool(line_gaps) or bool(switch_native_unterminated)
        state = ('export-writer-unavailable' if operation is None else
                 'no-root-native-members' if not key_feedback_root_members else
                 'partial-retained-native-scan' if partial else
                 'no-inspected-native-objects' if not key_feedback_line_scan['parsed-object'] else
                 'all-retained-native-lines-inspected')
        footer[_SWITCH_TARGET_COVERAGE_KEY] = dict(state=state, exportWriterSelection=selection,
            rootNativeMemberOccurrences=key_feedback_root_members, scannedMemberOccurrences=native_scanned,
            scannedMembersWithoutTrailingLf=switch_native_unterminated,
            parsedNativeObjectRows=key_feedback_line_scan['parsed-object'], lineGapsByReason=line_gaps,
            requestRowsBeyondLimit=switch_target_gate['rowsBeyondRequestLimit'],
            retirementRowsBeyondLimit=switch_target_gate['retirementRowsBeyondLimit'],
            scope='Root Native lifecycle/detail members and rotations only. A scan with no qualifying row does not '
                  'prove an operation did not occur. Positive witnesses remain evidence of their own bytes when other '
                  'rows are unreadable; a partial scan does not establish uniqueness outside inspected rows.')
        if partial and key_feedback_root_members:
            skipped = {kind: count for kind, count in key_feedback_member_scan.items() if kind != 'scanned' and count}
            unvisited = key_feedback_root_members - sum(key_feedback_member_scan.values())
            if unvisited > 0:
                skipped['not-visited'] = unvisited
            footer[_SWITCH_TARGET_COVERAGE_KEY][_SWITCH_TARGET_SCAN_GAPS_KEY] = dict(
                firstRetainedLineByGap=switch_native_gap_witnesses, skippedMemberOccurrencesByReason=skipped,
                scope='First complete byte span per line-gap class, including an unterminated tail when retained. '
                      'A gap is not identified as a switch receipt. Missing member bytes have no line witness.')
        if operation is not None:
            footer[_SWITCH_TARGET_COVERAGE_KEY][_SWITCH_TARGET_ATTRIBUTION_KEY] = dict(
                rowsByReceiptAndAttribution=dict(switch_target_gate['attributionCounts']),
                firstExcludedRowByReceiptAndAttribution=dict(switch_target_gate['attributionExamples']),
                scope='Counts decoded rows matching an explicit receipt shape in inspected root Native logs. '
                      'Export-writer rows have valid generation and request keys before index limits are applied. '
                      'Other writer rows are not evidence about the export writer; counts are row copies.')
            footer[_SWITCH_TARGET_COVERAGE_KEY][_SWITCH_TARGET_PAIRED_RETURN_KEY] = dict(
                reportedDeferralReason=_SWITCH_TARGET_PAIRED_RETURN_REASON,
                rowsByAttribution=dict(switch_target_gate['pairedReturnCounts']),
                firstRetainedRowByAttribution=switch_target_gate['pairedReturnExamples'],
                scope='Decoded cold-return deferral rows explicitly reporting an exact historical ID present. '
                      'Separate from the complete-target-absence-unproven request index. The reported reason '
                      'does not prove physical return, current device state, or game input.')
    if switch_target_gate['requests']:
        requests = switch_target_gate['requests']
        footer[_SWITCH_TARGET_GATE_KEY] = dict(requests=[dict(powerGeneration=power, requestId=request,
            **{key: dict(rows=group['rows'], firstRetainedRow=group['firstRetainedRow']) for key, group in groups.items()})
            for (power, request), groups in requests.items()],
            rowsBeyondRequestLimit=switch_target_gate['rowsBeyondRequestLimit'], requestLimit=_SWITCH_TARGET_GATE_REQUEST_LIMIT,
            scope='Retained local final and explicit deferred exact historical target presence reports, joined only by '
                  'the manifest export writer PID and birth, reported power generation, and request ID. Counts are row '
                  'copies. Co-occurrence does not establish byte or time order, live device presence or root cause.')
        footer[_SWITCH_TARGET_GATE_KEY][_SWITCH_TARGET_GATE_ORDER_KEY] = _switch_target_gate_order(requests)
        footer[_SWITCH_TARGET_GATE_KEY][_SWITCH_TARGET_RETIREMENT_KEY] = _switch_target_gate_retirement(
            switch_target_gate, footer[_SWITCH_TARGET_GATE_KEY][_SWITCH_TARGET_GATE_ORDER_KEY])
        footer[_SWITCH_TARGET_GATE_KEY][_SWITCH_TARGET_OUTCOME_KEY] = _switch_target_outcome_inventory(requests)
        gate_view = footer[_SWITCH_TARGET_GATE_KEY]
        without_final = _switch_retirement_without_local_final(switch_target_gate)
        if without_final:
            gate_view[_SWITCH_TARGET_NO_FINAL_RETIREMENT_KEY] = dict(requests=without_final,
                scope='Same-writer indexed presence and execution retirement without an indexed local final. '
                      'Retained rows do not establish a terminal outcome, physical return, or causation.')
        gate_view[_SWITCH_TARGET_CHAIN_KEY] = _switch_target_failure_chain(gate_view[_SWITCH_TARGET_OUTCOME_KEY],
            gate_view[_SWITCH_TARGET_RETIREMENT_KEY], footer.get(_SWITCH_TARGET_COVERAGE_KEY, {}), switch_target_gate)
    if not index_only:
        fatal_count = sum(host_fatal_time['rowsByRelation'].values())
        incomplete_lines = sum(host_fatal_lines[k] for k in ('opaque-bytes', 'invalid-json', 'line-budget-exceeded',
                                                           'parsed-non-object'))
        if host_fatal_declared is None:
            fatal_scan_state = 'archive-directory-unavailable'
        elif not host_fatal_declared:
            fatal_scan_state = 'no-root-member-in-directory'
        elif host_fatal_scanned != host_fatal_declared or host_fatal_unterminated or incomplete_lines:
            fatal_scan_state = 'partial-retained-scan'
        else:
            fatal_scan_state = 'scanned-with-fatal-rows' if fatal_count else 'scanned-no-explicit-fatal-rows'
        footer[_HOST_FATAL_COVERAGE_KEY] = dict(state=fatal_scan_state, rootMembersInDirectory=host_fatal_declared,
            scannedMembers=host_fatal_scanned, scannedMembersWithoutTrailingLf=host_fatal_unterminated,
            linesByKind=dict(host_fatal_lines), explicitFatalRows=fatal_count,
            scope='Retained root InputHost fatal log members only. A scan with no fatal rows does not establish '
                  'no historical faults, complete source capture or process health.')
    if host_fatal_time['rowsByRelation']:
        footer[_HOST_FATAL_TIME_KEY] = dict(host_fatal_time, exportWriterCreation100ns=host_fatal_birth,
            scope='Explicit kind=fatal rows in retained root InputHost fatal members. Counts are row copies, not '
                  'unique crashes. UTC Unix milliseconds are compared to the manifest writer birth millisecond; '
                  'the latest valid timestamp is shown per relation. This is a reported wall-clock comparison, '
                  'not an InputHost parent, process exit, or fault attribution proof.')
    if include_invalid_json_coverage and not index_only:
        footer['invalidJsonLineCoverageV1'] = dict(rowsByBoundary=dict(invalid_boundaries), rowsByReason=dict(invalid_reasons),
            members=invalid_members, memberLimit=12, witnessLimitPerMember=3, membersOmitted=invalid_members_omitted,
            scope='rows classified as invalid_json_line only; excludes opaque bytes and read failures; does not establish origin')
    if include_undecoded_json_coverage and not index_only:
        footer['undecodedJsonLineCoverageV1'] = dict(rowsByReason=dict(undecoded_counts),
            witnessesByReason=dict(undecoded_examples), witnessLimitPerReason=4,
            witnessesOmittedByReason={kind: total-len(undecoded_examples[kind]) for kind, total in undecoded_counts.items()},
            scope='LF-delimited lines in JSON-lines members; chunked lines count once under the budget reason; '
                  'opaque includes NUL or invalid UTF-8; excludes parser rejects, blank lines and read failures')
    if include_invalid_json_positions and not index_only:
        footer['invalidJsonLinePositionsV1'] = dict(rowsBySignature=dict(invalid_positions),
            witnesses=invalid_position_witnesses, witnessLimit=INVALID_JSON_POSITION_WITNESSES,
            witnessesOmitted=sum(invalid_positions.values())-len(invalid_position_witnesses),
            scope='parser diagnostics for retained invalid JSON lines; not proof of truncation or its origin')
    if include_long_json_recheck and not index_only:
        footer['longJsonLineRecheckV1'] = dict(rowsByResult=dict(long_recheck_counts), bytesRechecked=long_recheck_bytes,
            lineByteLimit=LONG_JSON_RECHECK_LINE_BYTES, archiveByteLimit=LONG_JSON_RECHECK_ARCHIVE_BYTES,
            scope='second pass on retained chunked JSON-lines only; no runtime or lane classification')
    if include_long_input_edge_windows and not index_only:
        skip_counts = edge_recheck_counts if dedicated_long_input_edge_budget else long_recheck_counts
        footer['longInputEdgeWindowsV1'] = dict(rows=long_edge_rows, rawLineBytes=long_edge_bytes,
            reportedEventArrayItems=long_edge_items, rowsWithoutEventArray=long_edge_non_array,
            chunkedJsonLinesNotRechecked=sum(skip_counts[kind] for kind in
                ('line-over-recheck-limit', 'archive-recheck-budget-exhausted')),
            witnesses=long_edge_witnesses, witnessLimit=LONG_INPUT_EDGE_WITNESSES,
            witnessesOmitted=long_edge_rows-len(long_edge_witnesses),
            scope='strictly parsed chunked rows in root focus-trace members only; event array lengths are reported, '
                  'not verified input counts; raw line equality is not runtime event identity')
        if dedicated_long_input_edge_budget:
            footer['longInputEdgeWindowsV1']['rootFocusRecheckBudgetV1'] = dict(
                rowsByResult=dict(edge_recheck_counts), bytesRechecked=edge_recheck_bytes,
                lineByteLimit=LONG_JSON_RECHECK_LINE_BYTES, archiveByteLimit=LONG_INPUT_EDGE_RECHECK_ARCHIVE_BYTES)
    if include_steam_current_snapshot and not index_only:
        footer['steamGameLinkCurrentSnapshotV1'] = dict(steam_current,
            scope='Retained root Steam link snapshot. Tick subtraction compares reported fields. '
                  'Snapshot writer, target identity and simultaneous runtime state are unverified.')
    if include_steam_current_target_comparison and not index_only:
        footer['steamGameLinkCurrentTargetComparisonV1'] = _steam_current_target_comparison(
            steam_current, steam_selection, game_target)
    if include_steam_current_binding_diagnostics and not index_only:
        footer['steamGameLinkCurrentBindingDiagnosticsV1'] = dict(steam_binding,
            snapshotState=steam_current['state'], memberSha256=steam_current.get('memberSha256'),
            scope='Reported diagnostics from the retained Steam link snapshot. '
                  'Native primary fields are scoped to the diagnostic expected PID and reported AppID.')
    if include_steam_current_receipt_comparison and not index_only:
        comparison = _steam_current_receipt_comparison(
            steam_current, steam_snapshot_core, steam_receipt_ticks, steam_receipt_overflow, footer['coverageComplete'],
            steam_snapshot_publication_key)
        if steam_snapshot_disposition is not None:
            comparison['snapshotPublicationDispositionV1'] = steam_snapshot_disposition
        receipt_search_coverage = None
        if steam_receipt_line_gap_witnesses or not key_feedback_root_members:
            receipt_search_coverage = dict(
                state='native-projection-line-gaps' if steam_receipt_line_gap_witnesses else 'no-root-native-members',
                rootNativeMemberOccurrences=key_feedback_root_members,
                gapsByReason={kind: dict(lines=key_feedback_line_scan[kind], firstRetainedRow=witness)
                              for kind, witness in steam_receipt_line_gap_witnesses.items()},
                scope='Primary receipt scan of root Native lifecycle/detail members and rotations. Gap bytes '
                      'are not identified receipts; long-line rechecks elsewhere do not count here. No match '
                      'describes qualifying decoded rows only, not the live source.')
        if comparison['state'] in ('no-retained-same-tick-row', 'same-tick-rows-observed', 'tick-index-limited'):
            if (steam_receipt_untimed_groups and exact_tick_context == (steam_current.get('reportedObservedAtTick'),
                    steam_snapshot_core, steam_current.get('memberSha256'))):
                comparison['untimedWriterReceiptsV1'] = dict(byReason=steam_receipt_untimed_groups,
                    scope='Decoded Steam receipts for the same export PID and creation time with no usable tick. '
                          'Excluded from same-tick counts; publication-key matching is separate.')
            if receipt_search_coverage is not None:
                comparison['receiptSearchCoverageV1'] = receipt_search_coverage
        if (footer['coverageComplete'] and (exact_tick_counts or steam_receipt_overflow) and exact_tick_context ==
                (steam_current.get('reportedObservedAtTick'), steam_snapshot_core, steam_current.get('memberSha256'))):
            if not exact_tick_counts:
                comparison['state'] = 'no-retained-same-tick-row'
            comparison['sameTickCoreCoverageV1'] = dict(rowsByCoreAgreement=dict(exact_tick_counts),
                firstDifferentRow=exact_tick_first_difference,
                scope='All retained rows for the export writer at the snapshot observation tick. '
                      'Same tick or equal core fields do not identify a publication or order events.')
            if exact_tick_stage_counts:
                comparison['sameTickBindingStageCoverageV1'] = dict(snapshot=exact_tick_snapshot_stage,
                    rowsByStageAgreement=dict(exact_tick_stage_counts),
                    rowsByReceiptStageClassification=dict(exact_tick_receipt_stage_classes),
                    firstDifferentRow=exact_tick_first_stage_difference,
                    scope='Only core-equal retained rows for the export writer at the snapshot observation tick. '
                          'No stage backfill, publication identity or event order is inferred.')
                if exact_tick_stage_differences_by_key:
                    comparison['sameTickBindingStageCoverageV1']['stageDifferencesByPublicationKeyV1'] = dict(
                        byRelation=exact_tick_stage_differences_by_key,
                        scope='Partitions stage differences by qualified reported keys only. Equal keys do not rule out '
                              'key reuse or conflicting line bytes; see publicationKeySearchV1 for that evidence.')
        if (footer['coverageComplete'] and sought_publication_key is not None and
                sought_publication_key == steam_snapshot_publication_key and
                sought_snapshot_digest == steam_current.get('memberSha256')):
            if len(publication_distinct_witnesses) == 2:
                state = 'different-line-bytes-share-key'
            elif publication_copies:
                state = 'one-distinct-line-with-key'
            else:
                state = 'no-retained-line-with-key'
            comparison['publicationKeySearchV1'] = dict(state=state, retainedLineCopies=publication_copies,
                witnesses=publication_witnesses, witnessesOmitted=publication_copies-len(publication_witnesses),
                scope='Searches qualified retained Native rows at any tick using the exact publication key. '
                      'Equal line bytes may be repeated in rotations.')
            if receipt_search_coverage is not None:
                comparison['receiptSearchCoverageV1'] = receipt_search_coverage
            if publication_window_refusals:
                comparison['publicationKeySearchV1']['receiptOnlyWindowRefusalV1'] = dict(
                    snapshotStageState=sought_window_refusal_gap, byStage=publication_window_refusals,
                    scope='Qualified window stages on exact publication-key matches only. Does not fill the snapshot stage '
                          'or establish that the receipt and snapshot describe the same target or live state.')
            if publication_key_rejections:
                comparison['publicationKeySearchV1']['receiptPublicationKeyRejectionsV1'] = dict(
                    byReason=publication_key_rejections,
                    scope='Retained qualified Native rows for the export writer with a reported but rejected publication key. '
                          'These copies are not exact-key matches and may describe other publications.')
            if publication_unreported_keys:
                comparison['publicationKeySearchV1']['receiptPublicationKeysNotReportedV1'] = dict(
                    byObservationTickState=publication_unreported_keys,
                    scope='Retained qualified Native rows for the export writer without a publication key. '
                          'Not exact-key matches, even if the observation tick matches the snapshot.')
            if publication_neighbor_counts:
                comparison['publicationKeySearchV1']['otherPublicationKeysV1'] = dict(
                    copiesByRelation=dict(publication_neighbor_counts),
                    witnessByRelation=publication_neighbor_witnesses,
                    scope='Qualified different keys for the same export writer in retained rows. Closest lower and higher '
                          'sequence within the same control, first row for other controls. Does not establish coverage '
                          'of intervening sequences or runtime order.')
            if state == 'no-retained-line-with-key' and include_steam_publication_without_tick:
                counts = {
                    'key-not-reported': sum(group['copies'] for group in publication_unreported_keys.values()),
                    'key-rejected': sum(group['copies'] for group in publication_key_rejections.values()),
                    'different-valid-key': sum(publication_neighbor_counts.values()),
                }
                observed = [kind for kind, count in counts.items() if count]
                unmatched = ('no-qualified-retained-receipts' if not observed else
                             observed[0] + '-only' if len(observed) == 1 else 'mixed-receipt-key-evidence')
                comparison['publicationKeySearchV1']['unmatchedReceiptKeyEvidenceV1'] = dict(
                    state=unmatched, copiesByClass=counts,
                    scope='Qualified retained Native rows for the exact export writer; no exact snapshot key found. '
                          'Counts are row copies, not attempts. Absence does not establish a live-state or writer failure.')
            if len(publication_distinct_witnesses) == 2:
                comparison['publicationKeySearchV1']['distinctLineConflictV1'] = dict(
                    witnesses=list(publication_distinct_witnesses.values()),
                    scope='First two distinct raw lines in scan order for the exact publication key; not chronological.')
                projected = {field: list(values.values()) for field, values in publication_projected_fields.items()
                             if len(values) == 2}
                comparison['publicationKeySearchV1']['distinctLineConflictV1']['reportedFieldComparisonV1'] = dict(
                    state='reported-values-disagree' if projected else 'no-disagreement-in-available-values',
                    qualifiedCopiesByField={field: publication_reported_field_counts[field]
                                            for field in publication_projected_fields},
                    firstDifferentValueWitnessesByField=projected,
                    scope='Compares qualified values across all retained copies for the exact key. Missing or invalid '
                          'values do not disagree. No disagreement does not establish semantic equivalence.')
            if publication_unusable_tick_counts:
                search = comparison['publicationKeySearchV1']
                search['rowsWithoutUsableObservationTick'] = sum(publication_unusable_tick_counts.values())
                search['unusableObservationTickEvidenceV1'] = dict(
                    copiesByState=dict(publication_unusable_tick_counts),
                    firstWitnessByState=publication_unusable_tick_witnesses)
            if include_steam_publication_agreement:
                comparison['publicationKeySearchV1']['fieldAgreementV1'] = dict(
                    observationTickCopies=dict(publication_tick_counts), coreStateCopies=dict(publication_core_counts),
                    scope='Counts all matching line copies, including omitted witnesses. Core state compares '
                          'phase, reason and linked. The snapshot read can adjust these fields.')
                if sought_snapshot_stage is not None:
                    comparison['publicationKeySearchV1']['fieldAgreementV1']['bindingStageAgreementV1'] = dict(
                        snapshotStage=sought_snapshot_stage, copiesByAgreement=dict(publication_stage_counts),
                        firstDifference=publication_stage_conflict,
                        **({'firstInconsistentReceipt': publication_inconsistent_stage}
                           if publication_inconsistent_stage is not None else {}),
                        **({'unavailableReceiptsV1': publication_stage_gaps} if publication_stage_gaps else {}),
                        scope='Compares reported stage enums on exact publication-key matches. An absent or unknown log stage is unavailable.')
                if sought_snapshot_stage_rejection is not None:
                    comparison['publicationKeySearchV1']['fieldAgreementV1']['snapshotBindingStageRejectionV1'] = (
                        sought_snapshot_stage_rejection)
                if sought_published_core_present:
                    comparison['publicationKeySearchV1']['fieldAgreementV1']['coreStateBasis'] = (
                        'published-core' if sought_snapshot_core is not None else 'invalid-published-core')
                if sought_snapshot_checkpoint is not None:
                    checkpoint_field = 'selectionReadAgreementV1' if sought_checkpoint_is_read else 'selectionRecheckAgreementV1'
                    comparison['publicationKeySearchV1']['fieldAgreementV1'][checkpoint_field] = dict(
                        snapshotCheckpoint=sought_snapshot_checkpoint, copiesByAgreement=dict(publication_checkpoint_counts),
                        firstDifference=publication_checkpoint_conflict,
                        **({'firstInvalid': publication_invalid_read_checkpoint}
                           if publication_invalid_read_checkpoint is not None else {}),
                        **({'firstNotReported': publication_missing_read_checkpoint}
                           if publication_missing_read_checkpoint is not None else {}),
                        **({'firstEqual': publication_matching_read_checkpoint}
                           if publication_matching_read_checkpoint is not None else {}),
                        includedInPublicationAssessmentV1=True,
                        scope=('Compares the snapshot and retained read checkpoints on exact publication-key matches.'
                               if sought_checkpoint_is_read else
                               'Compares the snapshot binding reason with the checkpoint on exact publication-key matches.'))
                if publication_receipt_only_read_copies:
                    comparison['publicationKeySearchV1']['fieldAgreementV1']['selectionReadAgreementV1'] = dict(
                        snapshotCheckpointState=sought_read_snapshot_state,
                        snapshotRejectionReason=sought_read_snapshot_rejection,
                        qualifiedReceiptCopies=publication_receipt_only_read_copies,
                        firstQualifiedReceipt=publication_receipt_only_read_witness,
                        scope='Retained read checkpoint on an exact publication-key match; no qualified snapshot checkpoint to compare.')
                if include_steam_publication_difference_witnesses:
                    comparison['publicationKeySearchV1']['fieldAgreementV1']['firstDifferenceByField'] = (
                        publication_difference_witnesses)
        if include_steam_publication_assessment:
            comparison['publicationAssessmentV1'] = _steam_publication_assessment(footer['coverageComplete'],
                steam_current['state'], steam_snapshot_key_state, comparison.get('publicationKeySearchV1'),
                steam_snapshot_disposition)
            if steam_snapshot_key_state == 'invalid-or-unbound-snapshot-key':
                comparison['snapshotPublicationKeyRejectionV1'] = dict(
                    reason=steam_snapshot_key_rejection, entry=steam_current['entry'],
                    archiveEntryOccurrence=steam_current['archiveEntryOccurrence'],
                    memberSha256=steam_current['memberSha256'],
                    scope='Key format and reported export writer only; does not identify the snapshot writer.')
        if (footer['coverageComplete'] and capture_tick is not None and
                sought_snapshot_digest == steam_current.get('memberSha256') and
                steam_current.get('reportedSnapshotAtTick') == str(capture_tick)):
            comparison['snapshotCaptureBoundsV1'] = dict(snapshotAtTick=str(capture_tick),
                before=capture_bounds['before'].summary(), same=capture_bounds['same'].summary(),
                after=capture_bounds['after'].summary(),
                scope='Closest retained log observation ticks around the reported snapshot capture tick. '
                      'Log rows match the export writer. This does not bind the snapshot writer or identify a publication.')
            if include_steam_capture_startup_diagnostics:
                comparison['snapshotCaptureBoundsV1']['startupDiagnosticsV1'] = dict(
                    scope='Reported binding stage and cached startup rejection on each listed boundary row. '
                          'Startup evidence may repeat and cannot establish a root cause.')
            if include_steam_capture_target_comparison:
                bounds = comparison['snapshotCaptureBoundsV1']
                bounds['targetSnapshotV1'] = dict(state=game_target['state'], memberSha256=game_target.get('memberSha256'),
                    reportedTargetSelected=game_target.get('reportedTargetSelected'),
                    scope='Identity comparison for listed boundary witnesses using the retained game target PID and birth.')
                for side in ('before', 'same', 'after'):
                    if bounds[side] is None:
                        continue
                    for example in bounds[side]['witnesses']:
                        kind = 'target-snapshot-unavailable'
                        if game_target['state'] == 'reported':
                            kind = 'snapshot-reports-no-selected-target'
                            if game_target['reportedTargetSelected']:
                                kind = _steam_instance_relation(example['originalGamePid'], example['originalGameCreation100ns'],
                                    game_target['reportedTargetPid'], game_target['reportedTargetProcessCreation100ns'])
                        example['targetIdentityComparison'] = kind
        footer['steamGameLinkCurrentReceiptComparisonV1'] = comparison
    if include_native_game_target_snapshot and not index_only:
        footer['nativeGameTargetSnapshotV1'] = dict(game_target,
            scope='independent retained root snapshot; target PID is not writer PID; not bound to export start, '
                  'a Steam discovery row, or the current live target')
    if include_native_game_target_change_matches and not index_only:
        operation = steam_export_context[1]
        group = (target_change_groups.get(_native_game_target_key(game_target))
                 if game_target['state'] == 'reported' else None)
        state = ('scan-incomplete' if not footer['coverageComplete'] else
                 'snapshot-unavailable' if game_target['state'] != 'reported' else
                 'export-writer-unavailable' if operation is None else
                 'matching-retained-fields' if group else
                 'comparison-key-limit-exceeded' if target_change_counts['beyond-key-limit'] else
                 'no-matching-retained-fields')
        footer['nativeGameTargetChangeMatchesV1'] = dict(state=state, exportOperationId=operation['id'] if operation else None,
            snapshotSha256=game_target.get('memberSha256'), rowsByDisposition=dict(target_change_counts),
            matchingRows=group['rows'] if group else 0, witnesses=group['witnesses'] if group else [],
            witnessesOmitted=group['rows']-len(group['witnesses']) if group else 0,
            keyLimit=_GAME_TARGET_CHANGE_KEY_LIMIT,
            scope='compares retained target fields only; only change rows are export-writer bound; '
                  'generation can advance without identity change; no same-time or same-writer claim for snapshot')
        if group:
            footer['nativeGameTargetChangeMatchesV1']['matchingRowCoverageV1'] = dict(
                rowsByReportedSnapshotWrite=dict(group['snapshotWriteCounts']),
                minimumReportedGeneration=str(group['minimumGeneration']),
                maximumReportedGeneration=str(group['maximumGeneration']),
                scope='All matched row copies, including those beyond the witness limit. A reported write does not '
                      'identify the retained snapshot bytes; generation numbers do not establish time order across carriers.')
        if include_native_game_target_change_receipt:
            matches = footer['nativeGameTargetChangeMatchesV1']
            matches['witnessReceiptDetailsV1'] = dict(
                scope='Listed change rows only. Wall time has no UTC offset. Snapshot write outcome is reported by the row.')
            for witness in matches['witnesses']:
                receipt = witness['changeReceiptV1']
                receipt['generationComparedToSnapshot'] = (
                    'same' if witness['generation'] == game_target['generation'] else
                    'lower' if int(witness['generation']) < int(game_target['generation']) else 'higher')
    if include_native_game_target_generation_bounds and not index_only:
        footer['nativeGameTargetGenerationBoundsV1'] = target_generation_bounds.summary(game_target,
            include_field_agreement=include_native_game_target_field_agreement)
    if bind_source:
        footer['sourceArchiveIdentity'] = dict(state=source_state,
            evidence=source_before if source_state == 'matching-pre-and-post-scan' else None,
            scope='archive bytes on the opened handle before and after scanning; not source authenticity')
    if not index_only:
        selection, operation = steam_export_context
        if key_feedback_root_members or operation is not None:
            unvisited = key_feedback_root_members - sum(key_feedback_member_scan.values())
            if unvisited:
                key_feedback_member_scan['not-visited'] = unvisited
            parse_gaps = sum(key_feedback_line_scan[kind] for kind in ('line-budget-exceeded', 'opaque-bytes', 'invalid-json'))
            has_gaps = key_feedback_member_scan['scanned'] != key_feedback_root_members or parse_gaps > 0
            footer['keyFeedbackReceiptScanV1'] = dict(
                state=('no-root-native-members' if not key_feedback_root_members else
                       'receipts-retained' if key_feedback_receipts else 'no-receipts-in-inspected-objects'
                       if key_feedback_line_scan['parsed-object'] else 'no-inspected-objects'),
                archiveReadComplete=footer['coverageComplete'],
                rootNativeMemberOccurrences=key_feedback_root_members, membersByScanOutcome=dict(key_feedback_member_scan),
                linesByScanOutcome={kind: count for kind, count in key_feedback_line_scan.items() if count},
                hasNativeMemberOrLineGaps=has_gaps,
                searchCoverage=('archive-read-incomplete' if not footer['coverageComplete'] else
                                'no-root-native-members' if not key_feedback_root_members else
                                'native-member-or-line-gaps' if has_gaps else 'all-root-native-lines-inspected'),
                scope='Root Native lifecycle/detail member occurrences only. Line counts refer to the primary receipt scan; '
                      'long-line rechecks elsewhere are not projected here. Non-objects are not receipts. No retained receipt '
                      'does not establish audibility, healthy output, or completeness of the live source.')
            if key_feedback_empty_prefix_candidates or key_feedback_empty_prefix_candidates_omitted:
                footer['keyFeedbackReceiptScanV1']['zeroReceiptPrefixCandidatesV1'] = dict(
                    members=key_feedback_empty_prefix_candidates, memberLimit=_KEY_FEEDBACK_MEMBER_LIMIT,
                    membersOmitted=key_feedback_empty_prefix_candidates_omitted)
        if key_feedback_receipts:
            footer['keyFeedbackFailureReceiptsV1'] = dict(
                byKindWriterAndReason=key_feedback_receipts, archiveReadComplete=footer['coverageComplete'],
                scope='Retained Native failure receipts only. Asset read and audio output are separate; counts are row '
                      'copies, not playback attempts. No receipt does not establish audibility or healthy output.')
            exact_asset = key_feedback_receipts.get('asset-read', {}).get('export-writer', {})
            exact_output = key_feedback_receipts.get('output', {}).get('export-writer', {})
            counts = dict(assetReasonReported=sum(group['copies'] for reason, group in exact_asset.items()
                                                   if reason in KEY_FEEDBACK_ASSET_FAILURES_V1),
                          assetReasonNotReported=exact_asset.get('not-reported', {}).get('copies', 0),
                          assetReasonUnrecognized=exact_asset.get('unrecognized', {}).get('copies', 0),
                          outputStageReported=sum(group['copies'] for reason, group in exact_output.items()
                                                  if reason != 'invalid-stage-or-code'),
                          outputStageOrCodeInvalid=exact_output.get('invalid-stage-or-code', {}).get('copies', 0))
            footer['keyFeedbackFailureReceiptsV1']['exportWriterEvidenceV1'] = dict(
                state=('export-writer-unresolved' if operation is None else
                       'retained-export-writer-receipts' if any(counts.values()) else
                       'no-export-writer-receipts-in-inspected-rows'),
                operationId=operation['id'] if operation is not None else None,
                copiesByQualification=counts,
                assetCopiesByNameAndReason=key_feedback_export_asset_qualification,
                outputContextByStageV1=key_feedback_export_output_contexts,
                scope='Exact reported export PID and process creation time only. Other writers are excluded. '
                      'Name and reason qualify independently; counts include rows beyond the displayed asset-name limit. '
                      'A missing output receipt does not establish output health, audibility or a cause for the reported symptom.')
            if key_feedback_export_tick_field_seen:
                footer['keyFeedbackFailureReceiptsV1']['exportWriterEvidenceV1']['receiptTimingV1'] = dict(
                    exportStartedTickMs=operation['startedTickMs'], byKindAndExportStartRelation=key_feedback_export_timing,
                    scope='Same reported writer as export start. Counts are retained receipt copies; tick ties do not establish order. '
                          'The tick is not a playback request, audible output or symptom time.')
            footer['keyFeedbackFailureReceiptsV1']['reportedWallTimeCoverageV1'] = dict(
                byKindAndWriterRelation=key_feedback_wall_times,
                scope='Minimum and maximum of the retained row copies with valid reported local wall time. Equal values '
                      'do not order events. Witnesses for equal bounds are first in scan order. Native receipt wall time '
                      'is not monotonic, does not carry a timezone, and is not a playback time or a tie to the reported symptom.')
            footer['keyFeedbackFailureReceiptsV1']['memberCoverageV1'] = dict(
                members=key_feedback_members, memberLimit=_KEY_FEEDBACK_MEMBER_LIMIT,
                membersOmitted=key_feedback_members_omitted, copiesByKindInOmittedMembers=dict(key_feedback_copies_omitted_by_kind),
                scope='Root Native member occurrences with projected failure receipts, in archive scan order. SHA-256 covers '
                      'the complete member bytes. Equal digests and lengths identify repeated content, not a distinct '
                      'failure or playback attempt. Differing digests do not exclude overlap between members.')
            footer['keyFeedbackFailureReceiptsV1']['writerIdentityCoverageV1'] = dict(
                reportedWritersByRelation={relation: list(identities.values()) for relation, identities in key_feedback_writers.items()},
                writerLimitPerRelation=_KEY_FEEDBACK_WRITER_LIMIT_PER_RELATION,
                copiesBeyondLimitByRelation=dict(key_feedback_writer_overflow),
                copiesWithoutUsableWriter=key_feedback_unresolved_writer_copies,
                scope='Reported PID and process creation time. First witnesses are in scan order. Wall time is as reported, '
                      'without timezone or temporal correlation. Overflow counts copies, not distinct writers.')
            if key_feedback_assets:
                footer['keyFeedbackFailureReceiptsV1']['assetNameCoverageV1'] = dict(
                    byWriter=key_feedback_assets, assetLimitPerWriter=_KEY_FEEDBACK_ASSET_LIMIT_PER_WRITER,
                    scope='First names and row witnesses in archive scan order. Counts beyond the limit are row copies, '
                          'not distinct names. Output failures are not attributed to an asset.')
        if include_export_writer:
            footer['reportedExportOperationV1'] = operation
        footer['steamGameLinkExportObservationSummary'] = dict(
            schemaVersion=1, manifestSelection=selection, operationId=operation['id'] if operation else None,
            archiveReadComplete=footer['coverageComplete'], relatedRowsByClassification=dict(steam_related),
            relatedRowsByReportedLifecycleState=dict(steam_lifecycle),
            bindingLifecycleCoverage=dict(groups=[dict(identity=identity, rowsByReportedLifecycleState=dict(counts),
                retainedBoundsByReportedLifecycleState={state: dict(earliest=first.summary(), latest=last.summary())
                    for state, (first, last) in ranges.items()})
                for identity, counts, ranges in steam_binding_groups.values()],
                groupLimit=_STEAM_BINDING_GROUP_LIMIT, rowsWithoutCompleteIdentity=steam_binding_unknown,
                rowsOutsideGroupLimit=steam_binding_over_limit,
                scope='retained rows for the reported export writer; no deduplication or continuous state inferred'),
            unavailableRowsByReason=dict(steam_unavailable),
            latestRetainedRelatedObservation=steam_latest.summary(),
            latestRetainedRelatedObservationStrictlyBeforeExportStart=steam_before.summary(),
            retainedRelatedObservationsAtExportStart=steam_at.summary(),
            earliestRetainedRelatedObservationStrictlyAfterExportStart=steam_after.summary(),
            scope='emitted Steam observation rows only; equal ticks do not order events; not connection state at export')
        if steam_startup_no_game:
            footer['steamGameLinkExportObservationSummary']['startupNoGameStageCoverageV1'] = dict(
                byRelation=steam_startup_no_game,
                scope='Retained timed waiting rows for the exact export writer. Counts are not distinct attempts; '
                      'a startup outcome does not establish live game absence. First witness is in archive scan order.')
        if include_startup_discovery:
            footer['steamGameLinkExportObservationSummary']['startupClientDiscoveryV1'] = dict(
                waitingRowsByOutcome=dict(steam_startup_discovery),
                scope='retained related waiting rows; diagnostic client discovery only, not game binding or root cause')
        if include_startup_candidates:
            footer['steamGameLinkExportObservationSummary']['startupCandidateSnapshotV1'] = dict(
                waitingRowsBySnapshot=dict(steam_startup_candidates),
                scope='reported startup capture counters on retained waiting rows; not distinct candidates or live selection')
        if include_steam_publication_cause:
            footer['steamGameLinkExportObservationSummary']['publicationCauseCoverageV1'] = dict(
                rowsByExportRelationAndCause={key: dict(counts) for key, counts in steam_publication.items()},
                scope='reported publication reasons for retained export-writer rows; not the cause of game-link '
                      'failure, an export trigger, or a count of state transitions')
        if include_startup_discovery_timing:
            footer['steamGameLinkExportObservationSummary']['startupDiscoveryTimingV1'] = dict(
                waitingRowsByTiming=dict(steam_startup_discovery_timing),
                scope='reported discovery finish relative to each retained waiting row; not a current selection, '
                      'verified discovery outcome, distinct attempt count, or order within a tick')
        if include_startup_rejection:
            footer['steamGameLinkExportObservationSummary']['startupFirstRejectionV1'] = dict(
                rowsByClassification=dict(steam_startup_rejection), rowsByReportedReason=dict(steam_startup_rejection_reasons),
                scope='related observation rows; a startup snapshot can repeat; not distinct rejections or root cause')
        if include_binding_stage:
            footer['steamGameLinkExportObservationSummary']['bindingStageV1'] = dict(
                rowsByClassification=dict(steam_stage_classes), rowsByStage=dict(steam_stages),
                scope='related observation rows; never borrows a stage from another row or infers root cause')
            if steam_missing_stage:
                footer['steamGameLinkExportObservationSummary']['bindingStageV1']['missingStageEvidenceV1'] = dict(
                    rowsByExportRelationAndDetailMarker={timing: dict(counts) for timing, counts in steam_missing_stage.items()},
                    firstRetainedRowByExportRelationAndDetailMarker=dict(steam_missing_stage_witnesses),
                    scope='Retained parsed rows from the exact export writer and qualified projection, including rows with '
                          'no usable tick. Witnesses are first in scan order, not chronological. '
                          'A detail marker does not identify which fields were omitted.')
            if steam_rejected_stage:
                footer['steamGameLinkExportObservationSummary']['bindingStageV1']['rejectedStageEvidenceV1'] = dict(
                    byExportRelationAndReason=dict(steam_rejected_stage),
                    scope='Retained rows from the exact export writer; unverified projections have no trusted timing. '
                          'A rejected stage does not establish a refusal or a gate; first witness is in scan order. '
                          'One row can fail more than one field check.')
            if steam_window_refusals:
                window_receipts = footer['steamGameLinkExportObservationSummary']['bindingStageV1']['windowRefusalReceiptsV1'] = dict(
                    byExportRelationAndStage=steam_window_refusals,
                    scope='Retained qualified Native rows for the exact export writer. Counts are row copies, not '
                          'attempts; first witness is in scan order. Does not bind a row to the current snapshot or target.')
                if (steam_current['state'] != 'reported' or
                        steam_window_selection_sha != steam_current.get('memberSha256')):
                    for relation in ('same-instance', 'same-pid-different-birth', 'different-pid'):
                        group = steam_window_selection_comparisons.pop(relation, None)
                        if group is not None:
                            unavailable_group = steam_window_selection_comparisons.setdefault(
                                'snapshot-selection-unavailable', dict(rows=0, firstRetainedRow=group['firstRetainedRow']))
                            unavailable_group['rows'] += group['rows']
                window_receipts['snapshotSelectionIdentityCoverageV1'] = dict(
                    snapshotMemberSha256=steam_current.get('memberSha256'),
                    byIdentityRelation=steam_window_selection_comparisons,
                    scope='Compares only an explicitly reported receipt selection to the cached Steam snapshot selection. '
                          'Original game, nearby ticks, and missing selection fields do not identify the rejected process. '
                          'Matching process identity alone does not tie the receipt to the same publication or attempt.')
                if steam_window_before.rows:
                    gap = steam_stage_before.tick - steam_window_before.tick
                    state_tick = steam_state_before_window_context.tick
                    state_gap = None if state_tick is None else state_tick - steam_window_before.tick
                    window_receipts['preExportObservationContextV1'] = dict(
                        state='later-qualified-stage-observed' if gap else 'window-refusal-at-latest-stage-tick',
                        observedTickGapMs=str(gap), latestQualifiedStage=steam_stage_before.summary(),
                        latestWindowRefusal=steam_window_before.summary(),
                        latestExplicitStateReceipt=steam_state_before_window_context.summary(),
                        explicitStateReceiptRelation=('no-timed-explicit-state-receipt-before-export' if state_gap is None else
                            'before-latest-window-refusal' if state_gap < 0 else 'same-tick-as-latest-window-refusal' if state_gap == 0
                            else 'after-latest-window-refusal'),
                        stateReceiptMinusWindowRefusalMs=None if state_gap is None else str(state_gap),
                        scope='Strictly before the manifest export start tick, in retained parsed rows. '
                              'Does not link attempts, establish recovery, or reconstruct export-time state.')
                if (footer['coverageComplete'] and any(bound.rows for bound in steam_window_tick_bounds.values()) and
                        exact_tick_context == (steam_current.get('reportedObservedAtTick'), steam_snapshot_core,
                                               steam_current.get('memberSha256'))):
                    window_receipts['snapshotObservationBoundsV1'] = dict(
                        snapshotObservedAtTick=exact_tick_context[0], snapshotMemberSha256=exact_tick_context[2],
                        nearestBefore=steam_window_tick_bounds['before'].summary(),
                        atSameTick=steam_window_tick_bounds['same'].summary(),
                        nearestAfter=steam_window_tick_bounds['after'].summary(),
                        scope='Retained timed window refusals for the export writer, relative to the snapshot observation '
                              'tick, not capture time. Proximity or a shared tick does not bind a target or publication.')
            if steam_selection_rechecks:
                stage_summary = footer['steamGameLinkExportObservationSummary']['bindingStageV1']
                stage_summary['selectionRecheckRowsV1'] = dict(steam_selection_rechecks)
                stage_summary['selectionRecheckEvidenceV1'] = dict(
                    byCheckpoint=steam_selection_recheck_evidence,
                    scope='Counts retained log rows, not distinct attempts. First witness means archive scan order, not earliest tick.')
            if steam_selection_read_counts:
                footer['steamGameLinkExportObservationSummary']['bindingStageV1']['selectionReadEvidenceV1'] = dict(
                    rowCountsByClassification=dict(steam_selection_read_counts,
                        **{'not-reported': steam_stage_classes.total() - steam_selection_read_counts.total()}),
                    byCheckpoint=steam_selection_read_evidence,
                    firstRejectedRow=steam_selection_read_first_rejected,
                    **({'rejectedRowsByReason': dict(steam_selection_read_rejections)}
                       if steam_selection_read_rejections else {}),
                    scope='Retained observations with a usable tick for the selected export writer, not distinct attempts. '
                          'First witness means archive scan order, not earliest tick.')
            if steam_selection_read_untimed:
                footer['steamGameLinkExportObservationSummary']['bindingStageV1']['selectionReadWithoutUsableTickV1'] = dict(
                    byTickState=steam_selection_read_untimed,
                    scope='Explicit checkpoint marks on retained rows of the selected export writer. '
                          'No temporal ordering or export-start relation is inferred. First witness is in archive scan order.')
        if include_export_start_gaps:
            started = int(operation['startedTickMs']) if operation else None
            before = str(started - steam_before.tick) if started is not None and steam_before.tick is not None else None
            after = str(steam_after.tick - started) if started is not None and steam_after.tick is not None else None
            footer['steamGameLinkExportObservationSummary']['exportStartObservationGapsV1'] = dict(
                exportStartedTickMs=str(started) if started is not None else None,
                millisecondsSinceNearestBefore=before, millisecondsUntilNearestAfter=after,
                sameTickRows=steam_at.rows if started is not None else None,
                scope='retained observations for the selected export writer only; null means unavailable or not retained; '
                      'neither nearby nor same-tick evidence establishes state at export')
        if include_steam_state_receipt_bounds:
            footer['steamGameLinkExportObservationSummary']['stateReceiptExportBoundsV1'] = dict(
                nearestBefore=steam_receipt_bounds['before-export-start'].summary(),
                atSameTick=steam_receipt_bounds['same-tick'].summary(),
                nearestAfter=steam_receipt_bounds['after-export-start'].summary(),
                scope='only retained export-writer rows marked state-receipt or state-and-startup-capture; '
                      'null means not retained or unavailable, not proof of no state change')
        if include_steam_snapshot_instance_comparison:
            comparison = _steam_snapshot_instance_comparison(game_target, steam_original_groups, steam_original_omitted)
            comparison['explicitLinkedReceiptsV1'] = steam_linked_receipts.summary(game_target)
            footer['steamGameLinkExportObservationSummary']['snapshotOriginalInstanceComparisonV1'] = comparison
    if index_mismatch_members:
        footer.update(indexTrustValid=False, indexVerification='payload-mismatch',
                      indexMismatchMembers=index_mismatch_members)
        if retain_index_mismatches:
            footer['readablePayloadRecovery'] = True
    if index_invalid:
        footer.update(indexTrustValid=False, readablePayloadRecovery=True)
    if index_validation.get('schemaKnown') is False:
        footer.update(indexSchemaKnown=False, indexSchema=None)
    yield footer


def iter_summary_records(path, *, retain_index_mismatches=False, include_startup_discovery=True,
                         include_startup_candidates=True, include_startup_rejection=True, include_binding_stage=True,
                         include_invalid_json_coverage=True, include_undecoded_json_coverage=True,
                         include_long_json_recheck=True, include_long_input_edge_windows=True,
                         dedicated_long_input_edge_budget=True,
                         include_invalid_json_positions=True, include_export_start_gaps=True,
                         include_startup_discovery_timing=True, include_steam_publication_cause=True,
                         include_steam_state_receipt_bounds=True, include_native_game_target_snapshot=True,
                         include_native_game_target_change_matches=True, include_native_game_target_generation_bounds=True,
                         include_native_game_target_change_receipt=True,
                         include_native_game_target_field_agreement=True, include_steam_snapshot_instance_comparison=True,
                         include_steam_current_snapshot=True, include_steam_current_target_comparison=True,
                         include_steam_snapshot_read_adjustment=True,
                         include_steam_current_binding_diagnostics=True, include_steam_current_receipt_comparison=True,
                         include_steam_publication_key_search=True, include_steam_publication_without_tick=True, include_steam_publication_agreement=True,
                         include_steam_publication_difference_witnesses=True, include_steam_publication_assessment=True,
                         include_steam_snapshot_capture_bounds=True, include_steam_capture_target_comparison=True,
                         include_steam_capture_startup_diagnostics=True, include_export_writer=False,
                         include_key_feedback_nearest_tick=False, include_key_feedback_member_attribution=False,
                         include_key_feedback_member_writer_witnesses=False, _cue_output_witnesses=None):
    for record in iter_ai_records(path, retain_index_mismatches=retain_index_mismatches, bind_source=True,
                                  include_startup_discovery=include_startup_discovery,
                                  include_startup_candidates=include_startup_candidates,
                                  include_startup_rejection=include_startup_rejection,
                                  include_binding_stage=include_binding_stage,
                                  include_invalid_json_coverage=include_invalid_json_coverage,
                                  include_undecoded_json_coverage=include_undecoded_json_coverage,
                                  include_long_json_recheck=include_long_json_recheck,
                                  include_long_input_edge_windows=include_long_input_edge_windows,
                                  dedicated_long_input_edge_budget=dedicated_long_input_edge_budget,
                                  include_invalid_json_positions=include_invalid_json_positions,
                                  include_export_start_gaps=include_export_start_gaps,
                                  include_startup_discovery_timing=include_startup_discovery_timing,
                                  include_steam_publication_cause=include_steam_publication_cause,
                                  include_steam_state_receipt_bounds=include_steam_state_receipt_bounds,
                                  include_native_game_target_snapshot=include_native_game_target_snapshot,
                                  include_native_game_target_change_matches=include_native_game_target_change_matches,
                                  include_native_game_target_change_receipt=include_native_game_target_change_receipt,
                                  include_native_game_target_generation_bounds=include_native_game_target_generation_bounds,
                                  include_native_game_target_field_agreement=include_native_game_target_field_agreement,
                                  include_steam_snapshot_instance_comparison=include_steam_snapshot_instance_comparison,
                                  include_steam_current_snapshot=include_steam_current_snapshot,
                                  include_steam_snapshot_read_adjustment=include_steam_snapshot_read_adjustment,
                                  include_steam_current_target_comparison=include_steam_current_target_comparison,
                                  include_steam_current_binding_diagnostics=include_steam_current_binding_diagnostics,
                                  include_steam_current_receipt_comparison=include_steam_current_receipt_comparison,
                                  include_steam_publication_key_search=include_steam_publication_key_search,
                                  include_steam_publication_without_tick=include_steam_publication_without_tick,
                                  include_steam_publication_agreement=include_steam_publication_agreement,
                                  include_steam_publication_difference_witnesses=include_steam_publication_difference_witnesses,
                                  include_steam_publication_assessment=include_steam_publication_assessment,
                                  include_steam_snapshot_capture_bounds=include_steam_snapshot_capture_bounds,
                                  include_steam_capture_target_comparison=include_steam_capture_target_comparison,
                                  include_steam_capture_startup_diagnostics=include_steam_capture_startup_diagnostics,
                                  include_export_writer=include_export_writer,
                                  include_key_feedback_nearest_tick=include_key_feedback_nearest_tick,
                                  include_key_feedback_member_attribution=include_key_feedback_member_attribution,
                                  include_key_feedback_member_writer_witnesses=include_key_feedback_member_writer_witnesses,
                                  _cue_output_witnesses=_cue_output_witnesses):
        if record['record'] == 'coverage_error':
            yield record
        elif record['record'] in ('bundle_begin', 'bundle_end'):
            yield dict(record, outputMode='summary-only', payloadIncluded=False)


def _steam_bounds_have_selection_read(bounds, sides):
    return any('bindingSelectionReadCheckpointV1' in witness or 'bindingSelectionReadRejectionV1' in witness
               for side in sides for witness in (bounds.get(side) or {}).get('witnesses', ()))


_SWITCH_VERIFICATION_PROJECTIONS = (
    (_SWITCH_PAD_CONTEXT_KEY,),
    (_SWITCH_PAD_CONTEXT_KEY, 'additionalSnapshotScope'),
    (_SWITCH_XINPUT_KEY,),
    (_SWITCH_XINPUT_KEY, _SWITCH_XINPUT_WINDOW_KEY),
    (_SWITCH_TARGET_GATE_KEY,),
    (_SWITCH_TARGET_GATE_KEY, _SWITCH_TARGET_GATE_ORDER_KEY),
    (_SWITCH_TARGET_GATE_KEY, _SWITCH_TARGET_RETIREMENT_KEY),
    (_SWITCH_TARGET_GATE_KEY, _SWITCH_TARGET_NO_FINAL_RETIREMENT_KEY),
    (_SWITCH_TARGET_GATE_KEY, _SWITCH_TARGET_OUTCOME_KEY),
    (_SWITCH_TARGET_GATE_KEY, _SWITCH_TARGET_CHAIN_KEY),
    (_SWITCH_TARGET_GATE_KEY, _SWITCH_TARGET_CHAIN_KEY, _SWITCH_TARGET_CHAIN_ATTRIBUTION_KEY),
    (_SWITCH_TARGET_GATE_KEY, _SWITCH_TARGET_CHAIN_KEY, _SWITCH_TARGET_CHAIN_ATTRIBUTION_KEY,
     _SWITCH_TARGET_CHAIN_KEY_WITNESSES),
    (_SWITCH_TARGET_COVERAGE_KEY,),
    (_SWITCH_TARGET_COVERAGE_KEY, _SWITCH_TARGET_ATTRIBUTION_KEY),
    (_SWITCH_TARGET_COVERAGE_KEY, _SWITCH_TARGET_PAIRED_RETURN_KEY),
    (_SWITCH_TARGET_COVERAGE_KEY, _SWITCH_TARGET_SCAN_GAPS_KEY),
)


def _switch_verification_omissions(observed, listed):
    def has_path(root, path):
        for key in path:
            if not isinstance(root, dict) or key not in root:
                return False
            root = root[key]
        return True

    omitted = set()
    for path in _SWITCH_VERIFICATION_PROJECTIONS:
        if (not any(path[:depth] in omitted for depth in range(1, len(path))) and
                has_path(observed, path) and not has_path(listed, path)):
            omitted.add(path)
    return sorted('.'.join(path) for path in omitted)


def _report_first_difference(expected, submitted):
    def describe(path, kind):
        visible = []
        for part in path[:16]:
            if isinstance(part, str) and re.fullmatch(r'[A-Za-z][A-Za-z0-9_-]{0,95}', part) is None:
                break
            visible.append(part)
        return dict(path=visible, kind=kind, pathTruncated=len(visible) != len(path))

    def compare(a, b, path):
        if type(a) is not type(b):
            return describe(path, 'json-type-mismatch')
        if isinstance(a, dict):
            for key in sorted(a):
                if key not in b:
                    return describe((*path, key), 'missing-field')
                difference = compare(a[key], b[key], (*path, key))
                if difference is not None:
                    return difference
            if len(a) != len(b):
                return describe(path, 'unexpected-field-in-object')
        elif isinstance(a, list):
            if len(a) != len(b):
                return describe(path, 'array-length-mismatch')
            for index, (left, right) in enumerate(zip(a, b)):
                difference = compare(left, right, (*path, index))
                if difference is not None:
                    return difference
        elif a != b or (isinstance(a, float) and json.dumps(a) != json.dumps(b)):
            return describe(path, 'value-mismatch')
        return None

    return compare(expected, submitted, ())


def _compact_replay_error_category(frame):
    if frame.get('stage') == 'archive-member-count-budget':
        return 'archive-member-count-budget'
    return _key_feedback_archive_scan_error(frame, schema_version=_KEY_FEEDBACK_COMPARISON_SCHEMA)


def _compact_replay_failure(state, scope, footer, scan_errors, submitted_identity):
    identity = (footer or {}).get('sourceArchiveIdentity', {})
    identity_state = identity.get('state', 'not-reached')
    return dict(state=state, scope=scope,
                observedArchiveScanErrorsV1=dict(copiesByReason=dict(scan_errors),
                                                 sourceIdentityState=identity_state),
                observedArchiveIdentityMatchesSummary=(
                    json.dumps(identity, sort_keys=True) == json.dumps(submitted_identity, sort_keys=True)
                    if identity_state == 'matching-pre-and-post-scan' else None))


def _compact_replay_identity_mismatch(scope, observed, submitted):
    return dict(state='source-archive-identity-mismatch', scope=scope,
                firstDifferenceV1=_report_first_difference({'sourceArchiveIdentity': observed},
                                                            {'sourceArchiveIdentity': submitted}))


def _verify_incomplete_compact_summary(path, listed, scope, *, retain_index_mismatches):
    if (len(listed) < 3 or not all(isinstance(frame, dict) for frame in listed) or
            [frame.get('record') for frame in listed] != ['bundle_begin', *(['coverage_error'] * (len(listed) - 2)),
                                                        'bundle_end'] or
            not isinstance(listed[0].get('source'), str) or listed[-1].get('coverageComplete') is not False or
            type(listed[-1].get('coverageErrors')) is not int or listed[-1]['coverageErrors'] != len(listed) - 2):
        return dict(state='not-an-incomplete-compact-summary', scope=scope)
    identity = listed[-1].get('sourceArchiveIdentity')
    if not isinstance(identity, dict) or identity.get('state') != 'matching-pre-and-post-scan':
        return dict(state='summary-source-identity-unavailable', scope=scope)
    observed = list(iter_summary_records(path, retain_index_mismatches=retain_index_mismatches))
    if not observed or observed[-1].get('sourceArchiveIdentity', {}).get('state') != 'matching-pre-and-post-scan':
        errors = collections.Counter(_compact_replay_error_category(frame) for frame in observed
                                     if frame['record'] == 'coverage_error')
        return _compact_replay_failure('archive-source-identity-unavailable', scope,
                                       observed[-1] if observed else None, errors, identity)
    if observed[-1]['sourceArchiveIdentity'] != identity:
        return _compact_replay_identity_mismatch(scope, observed[-1]['sourceArchiveIdentity'], identity)
    observed[0]['source'] = listed[0]['source']
    expected_json = json.dumps(observed, sort_keys=True)
    submitted_json = json.dumps(listed, sort_keys=True)
    if expected_json != submitted_json:
        return dict(state='summary-content-mismatch', scope=scope,
                    firstDifferenceV1=_report_first_difference(json.loads(expected_json), json.loads(submitted_json)))
    return dict(state='verified-incomplete', sourceArchiveIdentity=identity, coverageComplete=False,
                coverageErrors=observed[-1]['coverageErrors'], scope=scope,
                **({'replayMode': 'retain-index-mismatches'} if retain_index_mismatches else {}))


def verify_compact_summary(path, summary_path, *, require_current_switch_evidence=False, allow_incomplete=False,
                           retain_index_mismatches=False):
    scope = 'recomputes complete compact summaries from the supplied ZIP; the original path is informational'
    limit = 2 * 1024 * 1024
    try:
        with summary_path.open('rb') as stream:
            raw = stream.read(limit + 1)
        if len(raw) > limit:
            return dict(state='summary-byte-budget-exceeded', scope=scope)
        listed = [evidence_json_loads(line) for line in raw.splitlines()]
    except (OSError, ValueError, UnicodeError):
        return dict(state='summary-unreadable-or-invalid-json', scope=scope)
    if allow_incomplete and listed and isinstance(listed[-1], dict) and listed[-1].get('coverageComplete') is False:
        mode = 'index-mismatch rescue' if retain_index_mismatches else 'default'
        return _verify_incomplete_compact_summary(path, listed, f'replays current {mode} compact output including '
            'coverage errors; not proof of coverage completeness', retain_index_mismatches=retain_index_mismatches)
    if retain_index_mismatches:
        return dict(state='rescue-replay-requires-incomplete-summary', scope=scope)
    if (len(listed) != 2 or not all(isinstance(frame, dict) for frame in listed) or
            [frame.get('record') for frame in listed] != ['bundle_begin', 'bundle_end'] or
            not isinstance(listed[0].get('source'), str) or listed[1].get('coverageComplete') is not True):
        return dict(state='not-a-complete-compact-summary', scope=scope)
    identity = listed[1].get('sourceArchiveIdentity')
    if not isinstance(identity, dict) or identity.get('state') != 'matching-pre-and-post-scan':
        return dict(state='summary-source-identity-unavailable', scope=scope)

    steam = listed[1].get('steamGameLinkExportObservationSummary')
    has_startup_discovery = isinstance(steam, dict) and 'startupClientDiscoveryV1' in steam
    has_startup_candidates = isinstance(steam, dict) and 'startupCandidateSnapshotV1' in steam
    has_startup_rejection = isinstance(steam, dict) and 'startupFirstRejectionV1' in steam
    has_export_start_gaps = isinstance(steam, dict) and 'exportStartObservationGapsV1' in steam
    has_startup_discovery_timing = isinstance(steam, dict) and 'startupDiscoveryTimingV1' in steam
    has_steam_publication_cause = isinstance(steam, dict) and 'publicationCauseCoverageV1' in steam
    has_steam_state_receipt_bounds = isinstance(steam, dict) and 'stateReceiptExportBoundsV1' in steam
    game_bounds = listed[1].get('nativeGameTargetGenerationBoundsV1')
    has_target_field_agreement = isinstance(game_bounds, dict) and 'snapshotFieldAgreementV1' in game_bounds
    has_steam_snapshot_comparison = isinstance(steam, dict) and 'snapshotOriginalInstanceComparisonV1' in steam
    receipt_comparison = listed[1].get('steamGameLinkCurrentReceiptComparisonV1')
    capture_bounds = receipt_comparison.get('snapshotCaptureBoundsV1') if isinstance(receipt_comparison, dict) else None
    publication_search = receipt_comparison.get('publicationKeySearchV1') if isinstance(receipt_comparison, dict) else None
    publication_agreement = publication_search.get('fieldAgreementV1') if isinstance(publication_search, dict) else None
    current_snapshot = listed[1].get('steamGameLinkCurrentSnapshotV1')
    target_changes = listed[1].get('nativeGameTargetChangeMatchesV1')
    listed_binding_diagnostics = listed[1].get('steamGameLinkCurrentBindingDiagnosticsV1')
    listed_edge_windows = listed[1].get('longInputEdgeWindowsV1')
    scan_options = dict(include_startup_discovery=has_startup_discovery,
                                      include_startup_candidates=has_startup_candidates,
                                      include_startup_rejection=has_startup_rejection,
                                      include_invalid_json_coverage='invalidJsonLineCoverageV1' in listed[1],
                                      include_undecoded_json_coverage='undecodedJsonLineCoverageV1' in listed[1],
                                      include_long_json_recheck='longJsonLineRecheckV1' in listed[1],
                                      include_long_input_edge_windows='longInputEdgeWindowsV1' in listed[1],
                                      dedicated_long_input_edge_budget=isinstance(listed_edge_windows, dict) and
                                          'rootFocusRecheckBudgetV1' in listed_edge_windows,
                                      include_invalid_json_positions='invalidJsonLinePositionsV1' in listed[1],
                                      include_export_start_gaps=has_export_start_gaps,
                                      include_startup_discovery_timing=has_startup_discovery_timing,
                                      include_steam_publication_cause=has_steam_publication_cause,
                                      include_native_game_target_snapshot='nativeGameTargetSnapshotV1' in listed[1],
                                      include_native_game_target_change_matches='nativeGameTargetChangeMatchesV1' in listed[1],
                                      include_native_game_target_change_receipt=isinstance(target_changes, dict) and
                                          'witnessReceiptDetailsV1' in target_changes,
                                      include_native_game_target_generation_bounds='nativeGameTargetGenerationBoundsV1' in listed[1],
                                      include_native_game_target_field_agreement=has_target_field_agreement,
                                      include_steam_snapshot_instance_comparison=has_steam_snapshot_comparison,
                                      include_steam_current_snapshot='steamGameLinkCurrentSnapshotV1' in listed[1],
                                      include_steam_snapshot_read_adjustment=isinstance(current_snapshot, dict) and
                                          'readAdjustmentV1' in current_snapshot,
                                      include_steam_current_target_comparison=(
                                          'steamGameLinkCurrentTargetComparisonV1' in listed[1] or
                                          isinstance(listed_binding_diagnostics, dict) and
                                          'selectionRefusalV1' in listed_binding_diagnostics
                                          and 'nativeGameTargetSnapshotV1' in listed[1]),
                                      include_steam_publication_difference_witnesses=isinstance(publication_agreement, dict) and
                                          'firstDifferenceByField' in publication_agreement,
                                      include_steam_capture_target_comparison=isinstance(capture_bounds, dict) and
                                          'targetSnapshotV1' in capture_bounds,
                                      include_steam_capture_startup_diagnostics=isinstance(capture_bounds, dict) and
                                          'startupDiagnosticsV1' in capture_bounds)

    def read_projection(include_untimed):
        begin = end = None
        errors = collections.Counter()
        for frame in iter_summary_records(path, include_steam_publication_without_tick=include_untimed, **scan_options):
            if frame['record'] == 'bundle_begin':
                begin = frame
            elif frame['record'] == 'bundle_end':
                end = frame
            elif frame['record'] == 'coverage_error':
                errors[_compact_replay_error_category(frame)] += 1
        return begin, end, errors

    actual_begin, actual_end, scan_errors = read_projection(True)
    full_search = (actual_end or {}).get('steamGameLinkCurrentReceiptComparisonV1', {}).get('publicationKeySearchV1', {})
    # Replay the pre-untimed projection only when it cannot conceal a conflict or checkpoint evidence.
    if (actual_end and actual_end['coverageComplete'] and actual_end['sourceArchiveIdentity'] == identity and
            'rowsWithoutUsableObservationTick' in full_search and
            not (isinstance(publication_search, dict) and 'rowsWithoutUsableObservationTick' in publication_search) and
            'distinctLineConflictV1' not in full_search and
            'otherPublicationKeysV1' not in full_search and
            'receiptOnlyWindowRefusalV1' not in full_search and
            not any(key in full_search.get('fieldAgreementV1', {}).get('bindingStageAgreementV1', {})
                    for key in ('firstInconsistentReceipt', 'unavailableReceiptsV1')) and
            'snapshotBindingStageRejectionV1' not in full_search.get('fieldAgreementV1', {}) and
            'selectionReadAgreementV1' not in full_search.get('fieldAgreementV1', {})):
        actual_begin, actual_end, scan_errors = read_projection(False)
    if not actual_end or not actual_end['coverageComplete']:
        return _compact_replay_failure('archive-scan-incomplete', scope, actual_end, scan_errors, identity)
    if actual_end['sourceArchiveIdentity'] != identity:
        return _compact_replay_identity_mismatch(scope, actual_end['sourceArchiveIdentity'], identity)
    switch_omissions = _switch_verification_omissions(actual_end, listed[1])
    actual_begin['source'] = listed[0]['source']
    if _SWITCH_PAD_CONTEXT_KEY not in listed[1]:
        actual_end.pop(_SWITCH_PAD_CONTEXT_KEY, None)
    elif (isinstance(listed[1][_SWITCH_PAD_CONTEXT_KEY], dict) and
            'additionalSnapshotScope' not in listed[1][_SWITCH_PAD_CONTEXT_KEY]):
        old_pad_context = actual_end.get(_SWITCH_PAD_CONTEXT_KEY, {})
        old_pad_context.pop('additionalSnapshotScope', None)
        old_pad_context.pop('additionalSnapshotRowsOutsideMemberGenerationLimit', None)
        for example in old_pad_context.get('examples', ()):
            example.pop(_SWITCH_PAD_OTHER_CONTEXT_KEY, None)
    if _SWITCH_XINPUT_KEY not in listed[1]:
        actual_end.pop(_SWITCH_XINPUT_KEY, None)
    elif (isinstance(listed[1][_SWITCH_XINPUT_KEY], dict) and
            _SWITCH_XINPUT_WINDOW_KEY not in listed[1][_SWITCH_XINPUT_KEY]):
        xinput_context = actual_end.get(_SWITCH_XINPUT_KEY, {})
        xinput_context.pop(_SWITCH_XINPUT_WINDOW_KEY, None)
        for example in xinput_context.get('examples', ()):
            example.pop('indexedRowsInWindowByRelation', None)
            for witness in example['examplesByWallTimeRelation'].values():
                witness.pop('reportedWallTimeMinusFinalMs', None)
    if _HOST_FATAL_TIME_KEY not in listed[1]:
        actual_end.pop(_HOST_FATAL_TIME_KEY, None)
    if _HOST_FATAL_COVERAGE_KEY not in listed[1]:
        actual_end.pop(_HOST_FATAL_COVERAGE_KEY, None)
    if _SWITCH_TARGET_GATE_KEY not in listed[1]:
        actual_end.pop(_SWITCH_TARGET_GATE_KEY, None)
    else:
        listed_gate = listed[1][_SWITCH_TARGET_GATE_KEY]
        if isinstance(listed_gate, dict):
            for key in (_SWITCH_TARGET_GATE_ORDER_KEY, _SWITCH_TARGET_RETIREMENT_KEY, _SWITCH_TARGET_OUTCOME_KEY,
                        _SWITCH_TARGET_CHAIN_KEY, _SWITCH_TARGET_NO_FINAL_RETIREMENT_KEY):
                if key not in listed_gate:
                    actual_end.get(_SWITCH_TARGET_GATE_KEY, {}).pop(key, None)
            listed_chain = listed_gate.get(_SWITCH_TARGET_CHAIN_KEY)
            if isinstance(listed_chain, dict):
                actual_chain = actual_end.get(_SWITCH_TARGET_GATE_KEY, {}).get(_SWITCH_TARGET_CHAIN_KEY, {})
                if _SWITCH_TARGET_CHAIN_ATTRIBUTION_KEY not in listed_chain:
                    _strip_switch_target_chain_request_key_check(actual_chain)
                else:
                    listed_attribution = listed_chain[_SWITCH_TARGET_CHAIN_ATTRIBUTION_KEY]
                    if isinstance(listed_attribution, dict) and _SWITCH_TARGET_CHAIN_KEY_WITNESSES not in listed_attribution:
                        actual_chain.get(_SWITCH_TARGET_CHAIN_ATTRIBUTION_KEY, {}).pop(_SWITCH_TARGET_CHAIN_KEY_WITNESSES, None)
    if _SWITCH_TARGET_COVERAGE_KEY not in listed[1]:
        actual_end.pop(_SWITCH_TARGET_COVERAGE_KEY, None)
    elif isinstance(listed[1][_SWITCH_TARGET_COVERAGE_KEY], dict):
        for key in (_SWITCH_TARGET_ATTRIBUTION_KEY, _SWITCH_TARGET_PAIRED_RETURN_KEY, _SWITCH_TARGET_SCAN_GAPS_KEY):
            if key not in listed[1][_SWITCH_TARGET_COVERAGE_KEY]:
                actual_end.get(_SWITCH_TARGET_COVERAGE_KEY, {}).pop(key, None)
    # Rebuild checkpoint evidence even if a summary dropped its enclosing projection.
    listed_stage = steam.get('bindingStageV1') if isinstance(steam, dict) else None
    actual_steam = actual_end.get('steamGameLinkExportObservationSummary', {})
    if has_steam_snapshot_comparison:
        comparison_key = 'snapshotOriginalInstanceComparisonV1'
        old_comparison = steam[comparison_key]
        if isinstance(old_comparison, dict) and 'explicitLinkedReceiptsV1' not in old_comparison:
            actual_steam.get(comparison_key, {}).pop('explicitLinkedReceiptsV1', None)
    actual_stage = actual_steam.get('bindingStageV1', {})
    window_receipt_key = 'windowRefusalReceiptsV1'
    window_selection_key = 'snapshotSelectionIdentityCoverageV1'
    listed_window_receipts = listed_stage.get(window_receipt_key) if isinstance(listed_stage, dict) else None
    if isinstance(listed_window_receipts, dict) and window_selection_key not in listed_window_receipts:
        actual_stage.get(window_receipt_key, {}).pop(window_selection_key, None)
    state_bounds_key = 'stateReceiptExportBoundsV1'
    if not has_steam_state_receipt_bounds and not _steam_bounds_have_selection_read(
            actual_steam.get(state_bounds_key, {}), ('nearestBefore', 'atSameTick', 'nearestAfter')):
        actual_steam.pop(state_bounds_key, None)
    if (not any(key in actual_stage for key in ('selectionReadEvidenceV1', 'selectionReadWithoutUsableTickV1',
                                               'windowRefusalReceiptsV1', 'missingStageEvidenceV1', 'rejectedStageEvidenceV1')) and
            not isinstance(listed_stage, dict)):
        actual_steam.pop('bindingStageV1', None)
    if isinstance(listed_stage, dict):
        for field in ('selectionRecheckRowsV1', 'selectionRecheckEvidenceV1'):
            if field not in listed_stage:
                actual_stage.pop(field, None)
    binding_field = 'steamGameLinkCurrentBindingDiagnosticsV1'
    listed_binding = listed[1].get(binding_field)
    actual_binding = actual_end[binding_field]
    # Stage-less legacy summaries did not expose a distinct window refusal projection.
    window_refusal = actual_binding.get('windowRefusalV1', {})
    if (window_refusal.get('reportedStage') is None and
            (not isinstance(listed_binding, dict) or 'windowRefusalV1' not in listed_binding)):
        actual_binding.pop('windowRefusalV1', None)
    if (not any(key in actual_binding for key in ('selectionReadCheckpointV1', 'selectionReadCheckpointRejectionV1',
                                                'windowRefusalV1', 'selectionRefusalV1')) and
            binding_field not in listed[1]):
        actual_end.pop(binding_field)
    if isinstance(listed_binding, dict):
        # Replay the original projection when verifying a legacy summary.
        if 'stageOnlyBindingV1' not in listed_binding:
            actual_binding.pop('stageOnlyBindingV1', None)
        if 'trackerReadV1' not in listed_binding:
            actual_binding.pop('trackerReadV1', None)
        if 'preBindTrackerGateV1' not in listed_binding:
            actual_binding.pop('preBindTrackerGateV1', None)
        if 'preBindTrackerReadV1' not in listed_binding:
            actual_binding.pop('preBindTrackerReadV1', None)
        elif (isinstance(listed_binding['preBindTrackerReadV1'], dict) and
                'tailSourceV1' not in listed_binding['preBindTrackerReadV1']):
            actual_read = actual_binding.get('preBindTrackerReadV1', {})
            actual_read.pop('tailSourceV1', None)
            if set(actual_read) == {'scope'}:
                del actual_binding['preBindTrackerReadV1']
        if 'reasonStageAgreementV1' not in listed_binding:
            agreement = actual_binding.pop('reasonStageAgreementV1', None)
            if agreement is not None and agreement['state'] == 'conflicts':
                actual_binding.update(stageClassification='accepted', reportedStage=agreement['observedStage'])
    receipt_field = 'steamGameLinkCurrentReceiptComparisonV1'
    actual_comparison = actual_end[receipt_field]
    capture_bounds_key = 'snapshotCaptureBoundsV1'
    capture_has_checkpoint = _steam_bounds_have_selection_read(
        actual_comparison.get(capture_bounds_key, {}), ('before', 'same', 'after'))
    if not capture_has_checkpoint and capture_bounds is None:
        actual_comparison.pop(capture_bounds_key, None)
    actual_search = actual_comparison.get('publicationKeySearchV1', {})
    actual_fields = actual_search.get('fieldAgreementV1', {})
    # A checkpoint verdict depends on the comparison context as well as the checkpoint itself.
    has_publication_read = 'selectionReadAgreementV1' in actual_fields
    has_distinct_line_conflict = 'distinctLineConflictV1' in actual_search
    has_snapshot_key_rejection = 'snapshotPublicationKeyRejectionV1' in actual_comparison
    has_receipt_key_rejections = 'receiptPublicationKeyRejectionsV1' in actual_search
    has_other_publications = 'otherPublicationKeysV1' in actual_search
    has_unreported_receipt_keys = 'receiptPublicationKeysNotReportedV1' in actual_search
    has_unmatched_receipt_evidence = 'unmatchedReceiptKeyEvidenceV1' in actual_search
    has_receipt_window_refusal = 'receiptOnlyWindowRefusalV1' in actual_search
    has_receipt_stage_gap = any(key in actual_fields.get('bindingStageAgreementV1', {})
                                for key in ('firstInconsistentReceipt', 'unavailableReceiptsV1'))
    has_snapshot_stage_rejection = 'snapshotBindingStageRejectionV1' in actual_fields
    has_publication_scan_gap = bool(actual_search) and 'receiptSearchCoverageV1' in actual_comparison
    has_snapshot_disposition = 'snapshotPublicationDispositionV1' in actual_comparison
    if not (has_publication_read or has_distinct_line_conflict or has_snapshot_key_rejection or
            has_receipt_key_rejections or has_other_publications or has_unreported_receipt_keys or
            has_unmatched_receipt_evidence or has_receipt_window_refusal or has_receipt_stage_gap or
            has_snapshot_stage_rejection or has_publication_scan_gap or has_snapshot_disposition):
        if (not capture_has_checkpoint and receipt_field not in listed[1] and
                not any(key in actual_comparison for key in ('sameTickCoreCoverageV1', 'receiptSearchCoverageV1',
                                                            'untimedWriterReceiptsV1', 'snapshotPublicationDispositionV1'))):
            actual_end.pop(receipt_field)
        elif isinstance(receipt_comparison, dict):
            if not isinstance(publication_search, dict):
                actual_comparison.pop('publicationKeySearchV1', None)
            elif not isinstance(publication_agreement, dict):
                actual_search.pop('fieldAgreementV1', None)
            if 'publicationAssessmentV1' not in receipt_comparison:
                actual_comparison.pop('publicationAssessmentV1', None)
            elif actual_search and not isinstance(publication_agreement, dict):
                actual_comparison['publicationAssessmentV1'] = _steam_publication_assessment(
                    True, 'reported', 'accepted', actual_comparison.get('publicationKeySearchV1'))
    if (not (has_snapshot_disposition or has_publication_read or has_distinct_line_conflict or has_receipt_window_refusal or
             has_receipt_stage_gap) and
            isinstance(publication_search, dict) and
            'unusableObservationTickEvidenceV1' not in publication_search):
        actual_search.pop('unusableObservationTickEvidenceV1', None)
    if not (has_snapshot_disposition or has_publication_read or has_receipt_window_refusal) and isinstance(publication_agreement, dict):
        checkpoint_field = 'selectionRecheckAgreementV1'
        listed_recheck = publication_agreement.get(checkpoint_field)
        if checkpoint_field not in publication_agreement:
            actual_fields.pop(checkpoint_field, None)
        elif isinstance(listed_recheck, dict) and 'includedInPublicationAssessmentV1' not in listed_recheck:
            actual_fields.get(checkpoint_field, {}).pop('includedInPublicationAssessmentV1', None)
        if 'bindingStageAgreementV1' not in publication_agreement and not has_receipt_stage_gap:
            actual_fields.pop('bindingStageAgreementV1', None)
        if actual_comparison.get('publicationAssessmentV1') in (
                'binding-stage-disagrees', 'selection-recheck-checkpoint-disagrees', 'selection-read-checkpoint-disagrees'):
            actual_comparison['publicationAssessmentV1'] = _steam_publication_assessment(
                True, 'reported', 'accepted', actual_search)
    submitted_json = json.dumps(listed, sort_keys=True)
    expected_json = json.dumps([actual_begin, actual_end], sort_keys=True)
    if submitted_json != expected_json:
        return dict(state='summary-content-mismatch', scope=scope,
                    firstDifferenceV1=_report_first_difference(json.loads(expected_json), json.loads(submitted_json)))
    result = dict(state='verified', sourceArchiveIdentity=identity, scope=scope)
    if switch_omissions:
        result['omittedCurrentSwitchEvidence'] = switch_omissions
        if require_current_switch_evidence:
            result['state'] = 'current-switch-evidence-omitted'
    return result


def _key_feedback_line_kind(row):
    kind = row['record']
    if kind == 'raw_line_chunk':
        return 'line-budget-exceeded'
    if 'rawBase64' in row:
        return 'opaque-bytes'
    if kind == 'invalid_json_line':
        return 'invalid-json'
    if kind == 'json_record':
        return 'parsed-object' if isinstance(row['value'], dict) else 'parsed-non-object'
    return 'blank'


def _key_feedback_appended_scan(name, data, start, *, include_output_context=False):
    lines, counts, witnesses = collections.Counter(), collections.defaultdict(collections.Counter), {}
    output_contexts = {}
    writers = {}
    unresolved, omitted = collections.Counter(), collections.Counter()
    last_line = 0
    for row in payload_records(name, data, None, 'json-lines', start_offset=start,
                               start_line=data.count(b'\n', 0, start) + 1):
        if last_line == row['line']:
            continue
        last_line = row['line']
        line_kind = _key_feedback_line_kind(row)
        lines[line_kind] += 1
        if line_kind != 'parsed-object':
            continue
        projection = _key_feedback_receipt_projection(row['value'])
        if projection is not None:
            kind, classification, details = projection
            counts[kind][classification] += 1
            value = row['value']
            pid, birth = value.get('pid'), value.get('writerProcessCreation100ns')
            writer = None
            asset_group = None
            context_group = None
            if include_output_context and 'contextClassification' in details:
                context_group = output_contexts.setdefault(classification, {}).setdefault(
                    details['contextClassification'], dict(rows=0))
                context_group['rows'] += 1
                if 'submittedCueAsset' in details:
                    context_group.setdefault('rowsBySubmittedCueAsset', collections.Counter())[details['submittedCueAsset']] += 1
            if _reported_writer_bucket(pid, birth, None) == 'writer-unresolved':
                unresolved[kind] += 1
            elif (pid, birth) not in writers and len(writers) >= _KEY_FEEDBACK_WRITER_LIMIT_PER_RELATION:
                omitted[kind] += 1
            else:
                writer = writers.setdefault((pid, birth), dict(pid=pid, processCreation100ns=birth,
                    rowsByKindAndClassification=collections.defaultdict(collections.Counter)))
                writer['rowsByKindAndClassification'][kind][classification] += 1
                if kind == 'asset-read':
                    inventory = writer.setdefault('assetNameCoverageV1', dict(byAsset={},
                        invalidOrMissingAssetNameRows=0, rowsBeyondAssetLimit=0,
                        assetLimit=_KEY_FEEDBACK_ASSET_LIMIT_PER_WRITER))
                    asset, by_asset = details['asset'], inventory['byAsset']
                    if asset is None:
                        inventory['invalidOrMissingAssetNameRows'] += 1
                    elif asset not in by_asset and len(by_asset) >= _KEY_FEEDBACK_ASSET_LIMIT_PER_WRITER:
                        inventory['rowsBeyondAssetLimit'] += 1
                    else:
                        asset_group = by_asset.setdefault(asset, dict(rowsByClassification=collections.Counter()))
                        asset_group['rowsByClassification'][classification] += 1
            first_class = counts[kind][classification] == 1
            first_writer = writer is not None and 'firstRetainedRow' not in writer
            first_asset = asset_group is not None and 'firstRetainedRow' not in asset_group
            first_context = context_group is not None and 'firstRetainedRow' not in context_group
            if first_class or first_writer or first_asset or first_context:
                offset, length = row['byteOffset'], row['byteLength']
                locator = dict(line=last_line, byteOffset=offset,
                    byteLength=length, rawLineSha256=hashlib.sha256(memoryview(data)[offset:offset+length]).hexdigest())
                if first_class:
                    witnesses.setdefault(kind, {})[classification] = locator
                if first_writer:
                    writer['firstRetainedRow'] = locator
                if first_asset:
                    asset_group['firstRetainedRow'] = locator
                if first_context:
                    context_group['firstRetainedRow'] = dict(locator, **details)
    return dict(linesByScanOutcome=dict(lines),
        hasLineGaps=any(lines[key] for key in ('invalid-json', 'opaque-bytes', 'line-budget-exceeded')),
        rowsByKindAndClassification=dict(counts), firstRowByKindAndClassification=witnesses,
        **({'outputContextByStageV1': output_contexts} if output_contexts else {}),
        **({'reportedWriterCoverageV1': dict(writers=list(writers.values()),
            writerLimit=_KEY_FEEDBACK_WRITER_LIMIT_PER_RELATION, unresolvedRowsByKind=dict(unresolved),
            rowsBeyondWriterLimitByKind=dict(omitted),
            scope='Reported PID and process birth in suffix rows; not an export-writer or causal attribution.')} if counts else {}))


def _key_feedback_prefix_delta(short, long):
    appended = {}
    for kind in sorted(short.keys() | long.keys()):
        before, after = short.get(kind, {}), long.get(kind, {})
        delta = {}
        for classification in sorted(before.keys() | after.keys()):
            count = after.get(classification, 0) - before.get(classification, 0)
            if count < 0:
                return None
            if count:
                delta[classification] = count
        if delta:
            appended[kind] = delta
    return appended


def _key_feedback_prefix_overlap(groups, paths, *, zero_receipt_candidates=(), zero_receipt_candidates_omitted=0,
                                 byte_limit=64 * 1024 * 1024, include_output_context=False,
                                 retry_verified_occurrences=False):
    by_size = collections.defaultdict(dict)
    for group in groups:
        if group['copiesByKindPerMember'] is not None:
            by_size[group['byteLength']][group['memberSha256']] = group
    for member in zero_receipt_candidates:
        by_size[member['byteLength']].setdefault(member['memberSha256'], dict(member,
            copiesByKindPerMember={}, copiesByKindAndClassificationPerMember={}))
    sizes = sorted(by_size)
    states, edges = collections.Counter(), []
    bytes_charged = 0
    for size_index, size in enumerate(sizes):
        if not size_index:
            continue
        for digest, group in by_size[size].items():
            if not group['copiesByKindPerMember']:
                continue
            occurrences = group['occurrences'] if retry_verified_occurrences else group['occurrences'][:1]
            for attempt, source in enumerate(occurrences):
                if size > byte_limit - bytes_charged:
                    outcome = 'byte-budget-exceeded'
                    break
                bytes_charged += size
                try:
                    with zipfile.ZipFile(paths[source['inputIndex']]) as archive:
                        entries = [info for info in archive.infolist() if info.filename == source['entry']]
                        info = entries[source['archiveEntryOccurrence']]
                        if info.file_size != size:
                            outcome = 'member-identity-mismatch'
                            continue
                        with archive.open(info) as stream:
                            data = stream.read(size + 1)
                except ZIP_READ_ERRORS + (IndexError, NotImplementedError):
                    outcome = 'member-reread-failed'
                    continue
                if len(data) != size or hashlib.sha256(data).hexdigest() != digest:
                    outcome = 'member-identity-mismatch'
                    continue
                outcome = 'reread-verified'
                break
            states[outcome] += 1
            if outcome != 'reread-verified':
                continue
            previous_size, nearest = 0, None
            prefix_hash, view = hashlib.sha256(), memoryview(data)
            for short_size in sizes[:size_index]:
                prefix_hash.update(view[previous_size:short_size])
                previous_size = short_size
                if data[short_size - 1] != 10:
                    continue
                short = by_size[short_size].get(prefix_hash.hexdigest())
                if short is not None:
                    nearest = short
            if nearest is not None:
                delta = _key_feedback_prefix_delta(nearest['copiesByKindAndClassificationPerMember'],
                                                   group['copiesByKindAndClassificationPerMember'])
                scan = _key_feedback_appended_scan(source['entry'], data, nearest['byteLength'],
                                                   include_output_context=include_output_context)
                agrees = delta == scan['rowsByKindAndClassification']
                edges.append(dict(prefixMemberSha256=nearest['memberSha256'], prefixBytes=nearest['byteLength'],
                    largerMemberSha256=digest, largerBytes=size, sharedRowsByKind=nearest['copiesByKindPerMember'],
                    appendedBytes=size - nearest['byteLength'],
                    appendedReceiptState='projected' if agrees else 'projection-conflict',
                    appendedRowsByKindAndClassification=delta if agrees else None, appendedScanV1=scan))
                if attempt:
                    edges[-1]['alternateRereadSourceV1'] = {field: source[field] for field in
                                                           ('inputIndex', 'entry', 'archiveEntryOccurrence')}
    gaps = {key: value for key, value in states.items() if key != 'reread-verified'}
    if zero_receipt_candidates_omitted:
        gaps['zero-receipt-candidate-omitted'] = zero_receipt_candidates_omitted
    for edge in edges:
        if edge['appendedReceiptState'] != 'projected':
            gaps['projection-conflict'] = gaps.get('projection-conflict', 0) + 1
        if edge['appendedScanV1']['hasLineGaps']:
            gaps['appended-line-gaps'] = gaps.get('appended-line-gaps', 0) + 1
    state = ('incomplete' if gaps else 'verified-prefixes-found' if edges else
             'no-match-in-checked-candidates' if states else 'no-comparable-listed-contents')
    return dict(nearestVerifiedLfPrefixes=edges, largerMembersByOutcome=dict(states),
        state=state, checksComplete=not gaps, gapsByReason=gaps,
        zeroReceiptCandidatesOmitted=zero_receipt_candidates_omitted,
        rereadBytesCharged=bytes_charged, rereadByteLimit=byte_limit,
        scope='Compares listed receipt-bearing contents against shorter LF-ended prefixes, including scanned zero-receipt '
              'candidates. Zero-receipt candidates are not failure groups. '
              'Larger member rereads must match the original scan digest and length. Appended counts require agreement '
              'between a direct suffix scan and the projection difference; suffix witnesses use larger-member offsets. '
              'Zero does not exclude unparsed or unretained rows. '
              'Pair counts are not additive; '
              'no arbitrary overlap check or adjustment to whole-member totals.')


def _key_feedback_comparison_writer(footer):
    operation = footer['reportedExportOperationV1']
    receipts = footer.get('keyFeedbackFailureReceiptsV1', {})
    counts = {kind: {relation: sum(group['copies'] for group in classifications.values())
                    for relation, classifications in relations.items()}
              for kind, relations in receipts.get('byKindWriterAndReason', {}).items()}
    evidence = receipts.get('exportWriterEvidenceV1')
    return dict(state=('export-writer-unresolved' if operation is None else
                       (evidence or {}).get('state', 'no-export-writer-receipts-in-inspected-rows')),
                manifestSelection=footer['steamGameLinkExportObservationSummary']['manifestSelection'],
                operationId=operation['id'] if operation else None,
                reportedExportWriter=(dict(pid=operation['writerPid'], processCreation100ns=operation['writerProcessCreation100ns'])
                                      if operation else None),
                copiesByKindAndWriterRelation=counts, exportWriterReceiptEvidence=evidence,
                scope='Per ZIP row copies, before member-content grouping. Writer relation is relative to each ZIP; '
                      'identical members can have different relations. No retained receipt is not evidence of successful playback.')


def _key_feedback_comparison_search_coverage(inputs):
    counts = collections.Counter()
    for item in inputs:
        state = item['state']
        scan = item.get('scan') or {}
        if state == 'scanned':
            state = scan.get('searchCoverage', 'no-root-native-members')
            if state == 'all-root-native-lines-inspected':
                state = scan['state']
        counts[state] += 1
    inspectable = counts['receipts-retained'] + counts['no-receipts-in-inspected-objects']
    complete = bool(inspectable) and inspectable + counts['duplicate-archive'] == len(inputs)
    return dict(inputsBySearchState=dict(counts), allDistinctInputsHadInspectableNativeObjects=complete,
                scope='Requires a complete read and parsed objects in root Native lifecycle/detail members. '
                      'No receipt in inspected objects is not proof of successful playback.')


def _key_feedback_export_receipt_attribution(writer_context, *, include_nearest=False):
    evidence = writer_context['exportWriterReceiptEvidence'] or {}
    timing = evidence.get('receiptTimingV1', {}).get('byKindAndExportStartRelation', {})
    counts = writer_context['copiesByKindAndWriterRelation']
    groups = {}
    for kind in ('asset-read', 'output'):
        relations = counts.get(kind, {})
        exact = relations.get('export-writer', 0)
        groups[kind] = dict(
            copiesByWriterRelation=relations,
            exportWriterCopiesByExportStartRelation=(
                {relation: group['copies'] for relation, group in timing[kind].items()}
                if kind in timing else {'not-reported': exact} if exact else {}))
        if include_nearest:
            groups[kind]['nearestObservationByExportStartRelationV1'] = {
                relation: group['nearestToExportStartV1'] for relation, group in timing.get(kind, {}).items()
                if 'nearestToExportStartV1' in group}
    return dict(reportedExportWriterResolved=writer_context['reportedExportWriter'] is not None,
                byKind=groups,
                scope='Retained row copies split by failure kind. Timing relates only exact export-writer rows '
                      'with a reported observation tick to export start, not to a symptom or playback. '
                      'Empty counts are not evidence of healthy output; read with the input scan coverage.')


_KEY_FEEDBACK_COMPARISON_SCHEMA = 14


def _verified_key_feedback_export_writer_overlap(inputs, listed_members):
    writers = {item['inputIndex']: _key_feedback_export_writer(item) for item in inputs}
    counted, repeated, inconsistent = (collections.Counter() for _ in range(3))
    for member in listed_members:
        if member['copiesByKindPerMember'] is None:
            continue
        by_writer = collections.defaultdict(list)
        for occurrence in member['occurrences']:
            writer = writers[occurrence['inputIndex']]
            if writer is not None:
                by_writer[writer].append(occurrence['copiesByKindAndWriterRelation'])
        for occurrences in by_writer.values():
            for kind in member['copiesByKindPerMember']:
                copies = [counts.get(kind, {}).get('export-writer', 0) for counts in occurrences]
                if min(copies) != max(copies):
                    inconsistent[kind] += 1
                elif copies[0]:
                    counted[kind] += copies[0]
                    repeated[kind] += copies[0] * (len(copies) - 1)
    return dict(byKind={kind: dict(copiesCountingEachListedMemberAndWriterOnce=counted[kind],
                                   additionalListedOccurrenceCopies=repeated[kind],
                                   inconsistentMemberWriterGroups=inconsistent[kind])
                        for kind in ('asset-read', 'output')},
                scope='Exact full-member byte identity and reported export PID plus process creation time. '
                      'Counts include only consistent listed members and selected writer contexts. Different member '
                      'contents may overlap. These are receipt rows, not distinct failures or playback attempts.')


def _verified_key_feedback_prefix_writer_overlap(inputs, listed_members, prefix):
    writers = {item['inputIndex']: _key_feedback_export_writer(item) for item in inputs}
    members = {(item['memberSha256'], item['byteLength']): item['occurrences'] for item in listed_members
               if item['copiesByKindPerMember'] is not None}
    zero_members = collections.defaultdict(list)
    for item in inputs:
        if 'receiptEvidenceRecoveredByInputIndex' in item:
            continue
        scan = (item.get('scan') or {}).get('zeroReceiptPrefixCandidatesV1', {})
        for member in scan.get('members', ()):
            zero_members[member['memberSha256'], member['byteLength']].append(
                dict(inputIndex=item['inputIndex'], copiesByKindAndWriterRelation={}))
    kinds = ('asset-read', 'output')
    outcomes = collections.Counter()
    examples = []

    def by_writer(occurrences):
        result = collections.defaultdict(dict)
        for occurrence in occurrences:
            index = occurrence['inputIndex']
            writer = writers[index]
            if writer is not None:
                counts = occurrence['copiesByKindAndWriterRelation']
                values = tuple(counts.get(kind, {}).get('export-writer', 0) for kind in kinds)
                result[writer].setdefault(index, set()).add(values)
        return result

    for edge in prefix['nearestVerifiedLfPrefixes']:
        if edge['appendedReceiptState'] != 'projected' or edge['appendedScanV1']['hasLineGaps']:
            outcomes['suffix-evidence-incomplete'] += 1
            continue
        short_key = edge['prefixMemberSha256'], edge['prefixBytes']
        short = members.get(short_key) or zero_members.get(short_key)
        long = members.get((edge['largerMemberSha256'], edge['largerBytes']))
        if short is None or long is None:
            outcomes['member-attribution-unavailable'] += 1
            continue
        shorter, longer = by_writer(short), by_writer(long)
        suffix_coverage = edge['appendedScanV1'].get('reportedWriterCoverageV1', {})
        suffix_writers = {(str(item['pid']), item['processCreation100ns']): item
                          for item in suffix_coverage.get('writers', ())}
        matched = False
        for writer, before in shorter.items():
            after = longer.get(writer)
            if not after or len(before.keys() | after.keys()) < 2:
                continue
            matched = True
            before_counts = set().union(*before.values())
            after_counts = set().union(*after.values())
            if len(before_counts) != 1 or len(after_counts) != 1:
                outcomes['writer-count-conflict'] += 1
                continue
            shared, total = next(iter(before_counts)), next(iter(after_counts))
            appended = [later - earlier for earlier, later in zip(shared, total)]
            if any(delta < 0 or delta > sum(edge['appendedRowsByKindAndClassification'].get(kind, {}).values())
                   for kind, delta in zip(kinds, appended)):
                outcomes['writer-count-conflict'] += 1
                continue
            if not any(shared) and not any(appended):
                outcomes['same-writer-no-shared-receipts'] += 1
                continue
            suffix_writer = suffix_writers.get(writer)
            beyond_limit = suffix_coverage.get('rowsBeyondWriterLimitByKind', {})
            suffix_classes = (suffix_writer or {}).get('rowsByKindAndClassification', {})
            direct_classes = {kind: suffix_classes.get(kind, {}) for kind in kinds
                              if suffix_writer is not None or not beyond_limit.get(kind)}
            direct_counts = {kind: sum(classes.values()) for kind, classes in direct_classes.items()}
            if any(kind in direct_counts and direct_counts[kind] != delta for kind, delta in zip(kinds, appended)):
                outcomes['writer-suffix-count-conflict'] += 1
                continue
            if not any(shared) and any(delta and kind not in direct_counts for kind, delta in zip(kinds, appended)):
                outcomes['suffix-writer-index-limited-without-shared-receipts'] += 1
                continue
            suffix_check = dict(state='matched-direct-suffix-scan' if len(direct_counts) == len(kinds) else
                               'suffix-writer-index-limited', directCopiesByKind=direct_counts,
                                directCopiesByKindAndClassification=direct_classes)
            if suffix_writer is not None:
                suffix_check['firstRetainedRow'] = suffix_writer['firstRetainedRow']
            outcomes['overlap-witnessed' if any(shared) else 'append-witnessed-without-shared-receipts'] += 1
            if len(examples) < 16:
                prefix_index, larger_index = next(iter(before)), next(iter(after))
                if prefix_index == larger_index:
                    alternate = next((index for index in after if index != prefix_index), None)
                    if alternate is not None:
                        larger_index = alternate
                    else:
                        prefix_index = next(index for index in before if index != larger_index)
                larger_occurrence = next(item for item in long if item['inputIndex'] == larger_index)
                examples.append(dict(prefixMemberSha256=edge['prefixMemberSha256'], prefixBytes=edge['prefixBytes'],
                    largerMemberSha256=edge['largerMemberSha256'], largerBytes=edge['largerBytes'],
                    prefixInputIndex=prefix_index, largerInputIndex=larger_index,
                    largerEntry=larger_occurrence['entry'], largerArchiveEntryOccurrence=larger_occurrence['archiveEntryOccurrence'],
                    reportedExportWriter=dict(pid=int(writer[0]), processCreation100ns=writer[1]),
                    sharedCopiesByKind=dict(zip(kinds, shared)), appendedCopiesByKind=dict(zip(kinds, appended)),
                    appendedWriterScanCheckV1=suffix_check))
        if not matched:
            outcomes['no-shared-writer-across-inputs'] += 1
    return dict(checkedPrefixEdges=len(prefix['nearestVerifiedLfPrefixes']), outcomes=dict(outcomes), examples=examples,
                examplesOmitted=outcomes['overlap-witnessed'] + outcomes['append-witnessed-without-shared-receipts'] - len(examples),
                scope='Direct verified LF-prefix edges with projected suffixes and no suffix scan gaps. '
                      'A scanned zero-receipt prefix can establish a baseline for verified appended receipts. '
                      'Writer outcomes are per edge and exact reported writer; exclusions may be per edge. '
                      'Rows may occur in multiple edges. Do not add examples or subtract them from the member rollup.')


def _key_feedback_named_failure_cooccurrence(assessments, cue_witnesses):
    asset_read, audio_output = assessments['asset-read'], assessments['output']
    assets = asset_read.get('exportWriterAssetContextV1', {}).get('assetNameIndexV1', {})
    output = audio_output.get('exportWriterOutputContextV1', {})
    blockers = {}
    if 'byAsset' not in assets:
        blockers['asset-read'] = 'asset-name-index-unavailable' if asset_read['exportWriterCopies'] else asset_read['state']
    elif not assets['byAsset']:
        blockers['asset-read'] = 'no-indexed-named-asset-reads'
    if 'byStage' not in output:
        blockers['output'] = 'output-context-unavailable' if audio_output['exportWriterCopies'] else audio_output['state']
    elif not output['copiesByReportedContext'].get('cue-submission'):
        blockers['output'] = 'no-named-cue-submission-receipts'
    if blockers:
        return dict(state='not-comparable', blockersByKind=blockers)
    matches = collections.defaultdict(dict)
    for stage, scopes in output['byStage'].items():
        for asset, copies in scopes.get('cue-submission', {}).get('copiesBySubmittedCueAsset', {}).items():
            if asset in assets['byAsset']:
                matches[asset][stage] = copies
    return dict(state='same-name-witnessed' if matches else 'no-match-in-indexed-names',
                byAsset={asset: dict(assetRead=assets['byAsset'][asset], outputCopiesByStage=stages,
                                     outputWitnessByStage={stage: cue_witnesses[asset][stage] for stage in stages
                                                           if stage in cue_witnesses.get(asset, {})})
                         for asset, stages in matches.items()},
                assetNameIndexState=assets['state'], outputContextState=output['state'],
                scope='Same reported export process and exact asset name, in retained receipts only. '
                      'Counts are independent; no same-request, time-order, playback or causal relationship is established. '
                      'No match does not establish absence of a relationship.')


def _verified_key_feedback_diagnostic_coverage(inputs, listed_members=(), *, asset_inventories=None, cue_witnesses=None):
    by_kind = {kind: collections.Counter() for kind in ('asset-read', 'output')}
    qualification_keys = {'asset-read': ('assetReasonReported', 'assetReasonNotReported', 'assetReasonUnrecognized'),
                          'output': ('outputStageReported', 'outputStageOrCodeInvalid')}
    witnesses = {}
    witnessed_member_copies = collections.Counter()
    for member in listed_members:
        if member['copiesByKindPerMember'] is None:
            continue
        for occurrence in member['occurrences']:
            for kind, relations in occurrence['firstRowByKindAndWriterRelation'].items():
                for relation, locator in relations.items():
                    key = occurrence['inputIndex'], kind, relation
                    if relation == 'export-writer':
                        witnessed_member_copies[key] += occurrence['copiesByKindAndWriterRelation'][kind][relation]
                    witnesses.setdefault(key, dict(locator,
                        entry=occurrence['entry'], archiveEntryOccurrence=occurrence['archiveEntryOccurrence'],
                        memberSha256=member['memberSha256']))
    examples = []
    for item in inputs:
        input_state = item['state']
        context = item.get('exportWriterContextV1') or {}
        scan = item.get('scan') or {}
        coverage = scan.get('searchCoverage')
        inspected_objects = bool(scan.get('linesByScanOutcome', {}).get('parsed-object'))
        counts = context.get('copiesByKindAndWriterRelation', {})
        evidence = context.get('exportWriterReceiptEvidence') or {}
        qualification = evidence.get('copiesByQualification', {})
        timing = (item.get('exportReceiptAttributionV1') or {}).get('byKind', {})
        wall_times = (item.get('reportedReceiptWallTimeCoverageV1') or {}).get('byKindAndWriterRelation', {})
        assessments = {}
        for kind, rollup in by_kind.items():
            relations = counts.get(kind, {})
            exact = relations.get('export-writer', 0)
            other = relations.get('other-writer', 0) + relations.get('same-pid-other-birth', 0)
            unresolved = relations.get('writer-unresolved', 0) + relations.get('export-writer-unresolved', 0)
            if 'duplicateOfInputIndex' in item:
                state = 'duplicate-not-recounted'
            elif not context:
                state = 'scan-unavailable'
            elif exact:
                state = 'export-writer-receipts-retained'
            elif context['reportedExportWriter'] is None:
                state = 'export-writer-unresolved'
            elif coverage != 'all-root-native-lines-inspected' or not inspected_objects:
                state = 'insufficient-search-coverage'
            elif unresolved:
                state = 'unresolved-receipt-writers-retained'
            elif other:
                state = 'only-other-writer-receipts-retained'
            else:
                state = 'no-receipts-in-inspected-rows'
            rollup[state] += 1
            assessments[kind] = dict(state=state, exportWriterCopies=exact, otherResolvedWriterCopies=other,
                                     unresolvedWriterCopies=unresolved)
            if other or unresolved:
                excluded = {}
                for relation in ('other-writer', 'same-pid-other-birth', 'writer-unresolved', 'export-writer-unresolved'):
                    if not relations.get(relation):
                        continue
                    locator = witnesses.get((item['inputIndex'], kind, relation))
                    entry = dict(copies=relations[relation], state='listed-member-witness' if locator is not None
                                 else 'no-listed-member-witness')
                    if locator is not None:
                        entry['row'] = locator
                    excluded[relation] = entry
                assessments[kind]['notAttributedToExportWriterV1'] = excluded
            if exact:
                witness_key = item['inputIndex'], kind, 'export-writer'
                witness = witnesses.get(witness_key)
                assessments[kind]['exportWriterReceiptWitnessV1'] = (
                    dict(state='listed-member-witness', row=witness) if witness is not None else
                    dict(state='no-listed-member-witness'))
                listed_copies = witnessed_member_copies[witness_key]
                member_coverage = dict(state='member-count-mismatch', copiesInWitnessedMembers=listed_copies)
                if listed_copies <= exact:
                    member_coverage.update(state=('all-copies-in-witnessed-members' if listed_copies == exact else
                                                  'some-copies-in-witnessed-members' if listed_copies else
                                                  'no-copies-in-witnessed-members'),
                                           copiesOutsideWitnessedMembers=exact - listed_copies)
                assessments[kind]['exportWriterWitnessMemberCoverageV1'] = member_coverage
                keys = qualification_keys[kind]
                detail_counts = {key: qualification[key] for key in keys if key in qualification}
                if len(detail_counts) != len(keys) or sum(detail_counts.values()) != exact:
                    detail = dict(state='qualification-unavailable')
                else:
                    qualified = detail_counts[keys[0]]
                    detail = dict(state=('all-qualified' if qualified == exact else
                                         'partly-qualified' if qualified else 'none-qualified'),
                                  copiesByQualification=detail_counts)
                assessments[kind]['exportWriterDetailV1'] = detail
                if kind == 'asset-read':
                    joint = evidence.get('assetCopiesByNameAndReason', {})
                    by_reason = collections.Counter()
                    for reasons in joint.values():
                        by_reason.update(reasons)
                    reason_classes = ('recognized-reason', 'not-reported', 'unrecognized')
                    if ('copiesByQualification' not in detail or sum(by_reason.values()) != exact or
                            any(by_reason[reason] != detail_counts[key]
                                for reason, key in zip(reason_classes, qualification_keys[kind]))):
                        asset_context = dict(state='name-reason-coverage-unavailable')
                    else:
                        usable = joint.get('usable-name', {}).get('recognized-reason', 0)
                        asset_context = dict(
                            state='all-named-with-reason' if usable == exact else
                                  'partly-named-with-reason' if usable else 'none-named-with-reason',
                            copiesWithUsableNameAndRecognizedReason=usable,
                            copiesByNameAndReason=joint)
                    assessments[kind]['exportWriterAssetContextV1'] = asset_context
                    inventory = (asset_inventories or {}).get(item['inputIndex'])
                    if inventory is not None and 'copiesByNameAndReason' in asset_context:
                        named = sum(joint.get('usable-name', {}).values())
                        indexed = sum(sum(asset['copiesByReason'].values()) for asset in inventory['byAsset'].values())
                        if (indexed + inventory['copiesBeyondAssetLimit'] == named and
                                inventory['invalidOrMissingAssetNameCopies'] == exact - named):
                            asset_context['assetNameIndexV1'] = dict(inventory, state=(
                                'partial-index' if inventory['copiesBeyondAssetLimit'] else 'complete-index'))
                        else:
                            asset_context['assetNameIndexV1'] = dict(state='asset-name-index-count-mismatch')
                else:
                    stages = evidence.get('outputContextByStageV1', {})
                    context_counts = collections.Counter()
                    for groups in stages.values():
                        for classification, group in groups.items():
                            context_counts[classification] += group['copies']
                    if ('copiesByQualification' not in detail or
                            sum(context_counts.values()) != detail_counts['outputStageReported']):
                        output_context = dict(state='context-coverage-unavailable')
                    else:
                        usable = context_counts['cue-submission'] + context_counts['shared-stream']
                        output_context = dict(
                            state='all-scoped' if usable == exact else 'partly-scoped' if usable else 'none-scoped',
                            copiesByReportedContext=dict(context_counts),
                            copiesWithoutValidStageOrCode=detail_counts['outputStageOrCodeInvalid'],
                            byStage=stages)
                    assessments[kind]['exportWriterOutputContextV1'] = output_context
                kind_timing = timing.get(kind, {})
                relation_counts = kind_timing.get('exportWriterCopiesByExportStartRelation', {})
                if sum(relation_counts.values()) != exact:
                    timing_detail = dict(state='timing-unavailable')
                else:
                    timed = sum(relation_counts.get(relation, 0) for relation in (
                        'before-export-start', 'at-export-start', 'after-export-start'))
                    timing_detail = dict(
                        state='all-timed' if timed == exact else 'partly-timed' if timed else 'none-timed',
                        copiesByExportStartRelation=relation_counts,
                        nearestObservationByExportStartRelationV1=kind_timing.get(
                            'nearestObservationByExportStartRelationV1', {}))
                    if timed:
                        timing_detail['exportStartedTickMs'] = evidence['receiptTimingV1']['exportStartedTickMs']
                assessments[kind]['exportWriterTimingV1'] = timing_detail
                wall_time = wall_times.get(kind, {}).get('export-writer', {})
                time_counts = wall_time.get('copiesByTimeField', {})
                if sum(time_counts.values()) != exact:
                    wall_detail = dict(state='wall-time-coverage-unavailable')
                else:
                    valid = time_counts.get('valid-local-wall-time', 0)
                    wall_detail = dict(state='all-valid' if valid == exact else 'partly-valid' if valid else 'none-valid',
                                       copiesByTimeField=time_counts,
                                       minimum=wall_time['minimum'], maximum=wall_time['maximum'])
                assessments[kind]['exportWriterLocalWallTimeV1'] = wall_detail
        if len(examples) < 16:
            example = dict(inputIndex=item['inputIndex'], inputState=input_state, searchCoverage=coverage,
                           inspectedNativeObjects=inspected_objects, byKind=assessments)
            if 'duplicateOfInputIndex' not in item:
                example['namedAssetFailureCooccurrenceV1'] = _key_feedback_named_failure_cooccurrence(
                    assessments, (cue_witnesses or {}).get(item['inputIndex'], {}))
            for key in ('duplicateOfInputIndex', 'receiptEvidenceRecoveredByInputIndex',
                        'recoversReceiptEvidenceForInputIndex'):
                if key in item:
                    example[key] = item[key]
            examples.append(example)
    return dict(inputsByStateAndKind={kind: dict(counts) for kind, counts in by_kind.items()}, inputs=examples,
                inputsOmitted=len(inputs) - len(examples),
                exportWriterListedMemberOverlapV1=_verified_key_feedback_export_writer_overlap(inputs, listed_members),
                scope='Per-input retained Native receipts only; asset reads and output failures are independent. '
                      'Positive evidence may survive incomplete coverage. Missing, historical, or unbound receipts '
                      'do not establish playback health, audibility, or the cause of a reported symptom. '
                      'Qualification indicates a recognized asset failure reason or output stage and code, not root cause. '
                      'Observation ticks are relative to export start; equal ticks do not order events or time symptoms. '
                      'Reported local wall time has no timezone or monotonic guarantee and is not a substitute for observation ticks. '
                      'A listed-member witness is representative, not necessarily the earliest receipt. '
                      'Witness member coverage counts copies in indexed members with a representative row, '
                      'not individually located or distinct receipts. Output context distinguishes a reported cue submission '
                      'from a shared stream failure; neither establishes audibility.')


def _key_feedback_archive_scan_error(frame, *, schema_version):
    stage = frame.get('stage')
    if schema_version >= 9 and stage in ('archive-read-byte-budget', 'nested-volume-validation'):
        return stage
    if stage in ('export-index-validation', 'export-index-member-comparison', 'export-index-member-inventory',
                 'source-byte-identity', 'outer-member-read'):
        return stage
    reason = frame.get('reason', '')
    if reason.startswith('AI index size/SHA256 mismatch: '):
        return 'export-index-member-comparison'
    if reason in ('outer member absent from AI index', 'indexed member missing from archive'):
        return 'export-index-member-inventory'
    return {'FileNotFoundError': 'archive-not-found', 'PermissionError': 'archive-access-denied',
            'BadZipFile': 'zip-read-rejected', 'EOFError': 'unexpected-eof',
            'OSError': 'archive-io-error'}.get(frame.get('errorType'), 'other-scan-error')


def compare_key_feedback_archives(paths, *, schema_version=_KEY_FEEDBACK_COMPARISON_SCHEMA,
                                 _asset_inventories=None, _cue_output_witnesses=None):
    paths = list(paths)
    inputs, groups, seen = [], {}, {}
    receipt_sources = {}
    zero_receipt_candidates = []
    zero_receipt_candidates_omitted = 0
    ungrouped = collections.Counter()
    for index, path in enumerate(paths):
        item = dict(inputIndex=index, path=str(path))
        inputs.append(item)
        footer = None
        scan_errors = collections.Counter()
        cue_witnesses = {} if _cue_output_witnesses is not None and index < 16 else None
        try:
            for frame in iter_summary_records(path, include_export_writer=schema_version >= 2,
                                              include_key_feedback_nearest_tick=schema_version >= 6,
                                              include_key_feedback_member_attribution=schema_version >= 13,
                                              include_key_feedback_member_writer_witnesses=schema_version >= 14,
                                              _cue_output_witnesses=cue_witnesses):
                if frame['record'] == 'bundle_end':
                    footer = frame
                elif schema_version >= 8 and frame['record'] == 'coverage_error':
                    scan_errors[_key_feedback_archive_scan_error(frame, schema_version=schema_version)] += 1
        except OSError as ex:
            if schema_version >= 8:
                scan_errors[_key_feedback_archive_scan_error({'errorType': evidence_error_type(ex)},
                                                             schema_version=schema_version)] += 1
                item['archiveScanErrorsV1'] = dict(copiesByReason=dict(scan_errors), sourceIdentityState='not-reached')
            item['state'] = 'archive-unreadable'
            continue
        if footer is None:
            if scan_errors:
                item['archiveScanErrorsV1'] = dict(copiesByReason=dict(scan_errors), sourceIdentityState='not-reached')
            item['state'] = 'scan-unavailable'
            continue
        identity = footer.get('sourceArchiveIdentity', {})
        if scan_errors:
            item['archiveScanErrorsV1'] = dict(copiesByReason=dict(scan_errors),
                                               sourceIdentityState=identity.get('state', 'not-reached'))
        if identity.get('state') != 'matching-pre-and-post-scan':
            item['state'] = 'archive-identity-unverified'
            continue
        evidence = identity['evidence']
        key = evidence['sha256'], evidence['bytes']
        item['archiveIdentity'] = evidence
        first_index = seen.setdefault(key, index)
        recover = (schema_version >= 11 and first_index != index and footer['coverageComplete'] and
                   inputs[first_index]['state'] == 'incomplete-archive-read' and
                   'receiptEvidenceRecoveredByInputIndex' not in inputs[first_index])
        if first_index != index and not recover:
            state = ('duplicate-archive-incomplete-read' if schema_version >= 10 and not footer['coverageComplete']
                     else 'duplicate-archive')
            item.update(state=state, duplicateOfInputIndex=first_index)
            continue
        if recover:
            inputs[first_index]['receiptEvidenceRecoveredByInputIndex'] = index
            item['recoversReceiptEvidenceForInputIndex'] = first_index
        scan = footer.get('keyFeedbackReceiptScanV1')
        inventory = footer.get('keyFeedbackFailureReceiptsV1', {}).get('memberCoverageV1', {})
        receipt_sources[key] = (index, inventory)
        item.update(state='scanned' if footer['coverageComplete'] else 'incomplete-archive-read', scan=scan,
                    receiptMembersOmitted=inventory.get('membersOmitted', 0))
        if schema_version >= 2:
            item['exportWriterContextV1'] = _key_feedback_comparison_writer(footer)
        if schema_version >= 5:
            item['exportReceiptAttributionV1'] = _key_feedback_export_receipt_attribution(
                item['exportWriterContextV1'], include_nearest=schema_version >= 6)
        if schema_version >= 7:
            wall_times = footer.get('keyFeedbackFailureReceiptsV1', {}).get('reportedWallTimeCoverageV1')
            if wall_times is not None:
                item['reportedReceiptWallTimeCoverageV1'] = wall_times
        if _asset_inventories is not None and index < 16:
            assets = footer.get('keyFeedbackFailureReceiptsV1', {}).get('assetNameCoverageV1', {})
            inventory = assets.get('byWriter', {}).get('export-writer')
            if inventory is not None:
                _asset_inventories[index] = dict(inventory, assetLimit=assets['assetLimitPerWriter'])
        if cue_witnesses:
            _cue_output_witnesses[index] = cue_witnesses

    for index, inventory in receipt_sources.values():
        zero = (inputs[index]['scan'] or {}).get('zeroReceiptPrefixCandidatesV1', {})
        zero_receipt_candidates_omitted += zero.get('membersOmitted', 0)
        zero_receipt_candidates.extend(dict(member, inputIndex=index) for member in zero.get('members', ()))
        ungrouped.update(inventory.get('copiesByKindInOmittedMembers', {}))
        for member in inventory.get('members', ()):
            content = member['memberSha256'], member['byteLength']
            classification = member['copiesByKindAndClassification']
            group = groups.setdefault(content, dict(memberSha256=content[0], byteLength=content[1], occurrences=[],
                copiesByKindPerMember=member['copiesByKind'], copiesByKindAndClassificationPerMember=classification,
                firstRowByKindAndClassification=member['firstRowByKindAndClassification']))
            group['occurrences'].append(dict(inputIndex=index, entry=member['entry'],
                archiveEntryOccurrence=member['archiveEntryOccurrence'], copiesByKind=member['copiesByKind'],
                copiesByKindAndClassification=classification))
            if schema_version >= 13:
                group['occurrences'][-1]['copiesByKindAndWriterRelation'] = member['copiesByKindAndWriterRelation']
            if schema_version >= 14:
                group['occurrences'][-1]['firstRowByKindAndWriterRelation'] = member['firstRowByKindAndWriterRelation']
            if (group['copiesByKindPerMember'] != member['copiesByKind'] or
                    group['copiesByKindAndClassificationPerMember'] != classification or
                    group['firstRowByKindAndClassification'] != member['firstRowByKindAndClassification']):
                group['copiesByKindPerMember'] = None
                group['copiesByKindAndClassificationPerMember'] = None
                group['firstRowByKindAndClassification'] = None

    listed_rows, repeated_rows = collections.Counter(), collections.Counter()
    listed_classification = collections.defaultdict(collections.Counter)
    conflicting = 0
    for group in groups.values():
        counts = group['copiesByKindPerMember']
        if counts is None:
            conflicting += 1
            continue
        listed_rows.update(counts)
        for kind, classification in group['copiesByKindAndClassificationPerMember'].items():
            listed_classification[kind].update(classification)
        if len(group['occurrences']) > 1:
            for kind, copies in counts.items():
                repeated_rows[kind] += copies * (len(group['occurrences']) - 1)
    complete = bool(inputs) and not conflicting and all(
        item['state'] == 'duplicate-archive' or (item['state'] == 'scanned' and not item['receiptMembersOmitted'] and
            not (item['scan'] or {}).get('hasNativeMemberOrLineGaps')) for item in inputs)
    prefix = _key_feedback_prefix_overlap(groups.values(), paths, zero_receipt_candidates=zero_receipt_candidates,
                                          zero_receipt_candidates_omitted=zero_receipt_candidates_omitted,
                                          include_output_context=schema_version >= 3,
                                          retry_verified_occurrences=schema_version >= 12)
    return dict(schemaVersion=schema_version, inputs=inputs, readAndGroupingComplete=complete,
        comparisonComplete=complete and prefix['checksComplete'],
        **({'receiptSearchCoverageV1': _key_feedback_comparison_search_coverage(inputs)} if schema_version >= 4 else {}),
        listedMemberContents=list(groups.values()), conflictingMemberContents=conflicting,
        lfPrefixOverlapV1=prefix,
        rowsCountingEachListedMemberContentOnce=dict(listed_rows), repeatedListedMemberRows=dict(repeated_rows),
        rowsByKindAndClassificationCountingEachListedMemberContentOnce=dict(listed_classification),
        ungroupedRowsInOmittedMembers=dict(ungrouped),
        scope='Exact full-member byte identity only, after duplicate ZIP inputs are excluded. Different contents may '
              'still overlap. First-row locators are relative to member bytes; use any listed occurrence to resolve them '
              'for a consistent group. Classifications are reported asset reasons or output stages, not proof of root cause. '
              'These are receipt rows, not distinct failures, successful playback, or a live-source census.')


def _shared_member_same_row_attribution(first, second):
    key = 'firstRowByKindAndWriterRelation'
    if key not in first or key not in second:
        return {}
    rows = []
    for kind, relations in first[key].items():
        for before, locator in relations.items():
            for after, other in second[key].get(kind, {}).items():
                if before != after and locator == other:
                    rows.append(dict(kind=kind, row=locator, writerRelations=[before, after]))
    return {'sameRowAttributionV1': dict(
        state='differing-relations-witnessed' if rows else 'not-witnessed-in-retained-first-rows',
        rows=rows)}


def _equal_count_attribution_witness_pair(positions):
    seen = {}
    for position in positions:
        for kind, relations in position.get('firstRowByKindAndWriterRelation', {}).items():
            for relation, locator in relations.items():
                key = (kind, locator['line'], locator['byteOffset'], locator['byteLength'], locator['rawLineSha256'])
                previous_relation, previous = seen.setdefault(key, (relation, position))
                if previous_relation != relation and previous is not position:
                    return previous, position
    return None


def _key_feedback_export_writer(item):
    writer = (item.get('exportWriterContextV1') or {}).get('reportedExportWriter')
    return (str(writer['pid']), writer['processCreation100ns']) if writer is not None else None


def _equal_count_writer_context_pair(positions, writers):
    counts = positions[0]['copiesByKindAndWriterRelation'].values()
    has_export_writer = any(buckets.get('export-writer', 0) for buckets in counts)
    has_same_pid = any(buckets.get('same-pid-other-birth', 0) for buckets in counts)
    if not (has_export_writer or has_same_pid):
        return None
    first = first_writer = None
    for position in positions:
        writer = writers[position['inputIndex']]
        if writer is None:
            continue
        if first is None:
            first, first_writer = position, writer
        # An exact writer match cannot survive a different identity. A same-PID
        # different-birth row cannot retain its relation when the selected PID changes.
        elif (has_export_writer and writer != first_writer) or (has_same_pid and writer[0] != first_writer[0]):
            return first, position
    return None


def _verified_shared_member_attribution(groups, *, inputs=None):
    comparable = differing = 0
    examples = []
    equal_count_witnessed = 0
    equal_count_examples = []
    context_only = 0
    context_examples = []
    writers = [_key_feedback_export_writer(item) for item in inputs] if inputs is not None else None
    relation = 'copiesByKindAndWriterRelation'
    difference_states = collections.Counter()

    def example(group, first, second, state):
        return dict(memberSha256=group['memberSha256'], byteLength=group['byteLength'], differenceState=state,
            positions=[{key: position[key] for key in ('inputIndex', 'entry', 'archiveEntryOccurrence', relation,
                                                      'firstRowByKindAndWriterRelation') if key in position}
                       for position in (first, second)],
            **_shared_member_same_row_attribution(first, second))

    for group in groups:
        if group['copiesByKindPerMember'] is None:
            continue
        by_input = {}
        for position in group['occurrences']:
            by_input.setdefault(position['inputIndex'], position)
        if len(by_input) < 2:
            continue
        comparable += 1
        positions = list(by_input.values())
        first = positions[0]
        different = next((position for position in positions[1:] if position[relation] != first[relation]), None)
        if different is None:
            if writers is not None:
                pair = _equal_count_attribution_witness_pair(positions)
                if pair is not None:
                    equal_count_witnessed += 1
                    if len(equal_count_examples) < 16:
                        equal_count_examples.append(example(group, *pair, 'same-row-difference-with-equal-counts'))
                elif (pair := _equal_count_writer_context_pair(positions, writers)) is not None:
                    context_only += 1
                    if len(context_examples) < 16:
                        context_examples.append(example(group, *pair, 'different-writer-context-with-equal-counts'))
            continue
        resolved = [position for position in positions if any(
            counts.keys() & {'export-writer', 'other-writer', 'same-pid-other-birth'}
            for counts in position[relation].values())]
        resolved_difference = next((position for position in resolved[1:]
                                    if position[relation] != resolved[0][relation]), None)
        state = 'resolved-context-difference' if resolved_difference is not None else 'unresolved-context-only'
        difference_states[state] += 1
        if resolved_difference is not None:
            first, different = resolved[0], resolved_difference
        differing += 1
        if len(examples) < 16:
            examples.append(example(group, first, different, state))
    return dict(comparableMemberContents=comparable, differingMemberContents=differing,
                differingMemberContentsByState=dict(difference_states),
                examples=examples, examplesOmitted=differing - len(examples),
                **({'equalCountSameRowDifferencesV1': dict(memberContentsWithWitness=equal_count_witnessed,
                    examples=equal_count_examples, examplesOmitted=equal_count_witnessed - len(equal_count_examples),
                    memberContentsWithContextProofOnly=context_only, contextProofOnlyExamples=context_examples,
                    contextProofOnlyExamplesOmitted=context_only - len(context_examples),
                    scope='Members with equal attribution counts across all listed inputs. Exact same-row differences '
                          'in retained first rows are separate from differences implied by verified counts and reported '
                          'writer identities. No witness does not establish equal row attribution.')}
                   if writers is not None else {}),
                scope='Only listed consistent member contents in distinct inputs. A resolved-context difference '
                      'requires a differing pair with evidence of resolved export-writer context on both sides. '
                      'Differences are not distinct failures or changes in the underlying rows.')


def _rescan_shared_member_attribution(summary, inputs, paths, *, byte_limit=32 * 1024 * 1024):
    charged = 0
    # Give samples without a first-row witness first use of the shared budget.
    examples = [example for state in ('not-witnessed-in-retained-first-rows', 'differing-relations-witnessed')
                for example in summary['examples'] if example.get('sameRowAttributionV1', {}).get('state') == state]
    equal_counts = summary.get('equalCountSameRowDifferencesV1', {})
    examples.extend(equal_counts.get('contextProofOnlyExamples', ()))
    examples.extend(equal_counts.get('examples', ()))
    for example in examples:
        first, second = example['positions']
        size = example['byteLength']
        detail = example['sameRowRescanV1'] = dict(state='byte-budget-exceeded')
        primary_failure = None
        data = None
        for source in (first, second):
            if size > byte_limit - charged:
                detail['state'] = 'byte-budget-exceeded'
                break
            charged += size
            try:
                with zipfile.ZipFile(paths[source['inputIndex']]) as archive:
                    entries = [info for info in archive.infolist() if info.filename == source['entry']]
                    info = entries[source['archiveEntryOccurrence']]
                    candidate = None
                    if info.file_size == size:
                        with archive.open(info) as stream:
                            candidate = stream.read(size + 1)
            except ZIP_READ_ERRORS + (IndexError, NotImplementedError):
                detail['state'] = 'member-reread-failed'
            else:
                if (candidate is not None and len(candidate) == size and
                        hashlib.sha256(candidate).hexdigest() == example['memberSha256']):
                    data = candidate
                    if source is second:
                        detail['alternateRereadSourceV1'] = {key: source[key] for key in (
                            'inputIndex', 'entry', 'archiveEntryOccurrence')}
                    break
                detail['state'] = 'member-identity-mismatch'
            if source is first:
                primary_failure = detail['state']
        if primary_failure is not None:
            detail['primaryRereadFailure'] = primary_failure
        if data is None:
            continue
        writers = [_key_feedback_export_writer(inputs[position['inputIndex']]) for position in (first, second)]
        counts = [collections.defaultdict(collections.Counter) for _ in writers]
        differences = 0
        differences_by_kind_and_relation = collections.Counter()
        rows = []
        line_outcomes = collections.Counter()
        line_gaps = {}
        last_line = 0
        for row in payload_records(first['entry'], data, None, 'json-lines'):
            if row['line'] == last_line:
                continue
            last_line = row['line']
            line_kind = _key_feedback_line_kind(row)
            line_outcomes[line_kind] += 1
            if line_kind != 'parsed-object':
                if line_kind in ('invalid-json', 'opaque-bytes', 'line-budget-exceeded') and line_kind not in line_gaps:
                    line_gaps[line_kind] = dict(_switch_native_line_witness(
                        row['line'], row['byteOffset'], data, source['entry'], source['archiveEntryOccurrence'],
                        example['memberSha256']), inputIndex=source['inputIndex'])
                continue
            value = row['value']
            projection = _key_feedback_receipt_projection(value)
            if projection is None:
                continue
            kind = projection[0]
            relations = [_reported_writer_bucket(value.get('pid'), value.get('writerProcessCreation100ns'), writer)
                         for writer in writers]
            for counter, relation in zip(counts, relations):
                counter[kind][relation] += 1
            if relations[0] != relations[1]:
                differences += 1
                differences_by_kind_and_relation[kind, relations[0], relations[1]] += 1
                if len(rows) < 4:
                    offset, length = row['byteOffset'], row['byteLength']
                    rows.append(dict(kind=kind, writerRelations=relations, row=dict(line=row['line'],
                        byteOffset=offset, byteLength=length,
                        rawLineSha256=hashlib.sha256(memoryview(data)[offset:offset + length]).hexdigest())))
        detail['linesByScanOutcome'] = dict(line_outcomes)
        detail['hasLineGaps'] = bool(line_gaps)
        detail['firstLineGapByReasonV1'] = line_gaps
        if any(counter != position['copiesByKindAndWriterRelation']
               for counter, position in zip(counts, (first, second))):
            detail['state'] = 'attribution-counts-mismatch'
            continue
        detail.update(state='matched-retained-receipts', differingRows=differences, rows=rows,
                      rowsOmitted=differences - len(rows),
                      differingRowsCountScope='parsed-rows-lower-bound' if line_gaps else 'whole-verified-member',
                      differingRowsByKindAndWriterRelationsV1=[
                          dict(kind=kind, writerRelations=[first_relation, second_relation], rows=count)
                          for (kind, first_relation, second_relation), count in
                          sorted(differences_by_kind_and_relation.items())])
    if examples:
        summary['sameRowRescanBytesCharged'] = charged
        summary['sameRowRescanByteLimit'] = byte_limit


def verify_key_feedback_comparison(paths, report_path):
    scope = ('Recomputes the cross-archive receipt comparison from the supplied ZIPs in input order. '
             'Input paths are informational. Verification does not establish source authenticity or audibility.')
    limit = 16 * 1024 * 1024
    try:
        with report_path.open('rb') as stream:
            raw = stream.read(limit + 1)
        if len(raw) > limit:
            return dict(state='comparison-byte-budget-exceeded', scope=scope)
        listed = evidence_json_loads(raw)
    except (OSError, ValueError, UnicodeError):
        return dict(state='comparison-unreadable-or-invalid-json', scope=scope)
    if (not isinstance(listed, dict) or type(listed.get('schemaVersion')) is not int or
            not 1 <= listed['schemaVersion'] <= _KEY_FEEDBACK_COMPARISON_SCHEMA or
            not isinstance(listed.get('inputs'), list) or
            any(not isinstance(item, dict) or not isinstance(item.get('path'), str) for item in listed['inputs'])):
        return dict(state='invalid-comparison-structure', scope=scope)
    paths = list(paths)
    if len(paths) < 2 or len(listed['inputs']) != len(paths):
        return dict(state='comparison-input-count-mismatch', scope=scope, minimumInputCount=2,
                    submittedReportInputCount=len(listed['inputs']), suppliedArchiveCount=len(paths))
    asset_inventories = {} if listed['schemaVersion'] >= 14 else None
    cue_witnesses = {} if listed['schemaVersion'] >= 14 else None
    actual = compare_key_feedback_archives(paths, schema_version=listed['schemaVersion'],
                                           _asset_inventories=asset_inventories, _cue_output_witnesses=cue_witnesses)
    for index, (reported, observed) in enumerate(zip(listed['inputs'], actual['inputs'])):
        if 'archiveIdentity' not in observed:
            result = dict(state='comparison-input-identity-unavailable', inputIndex=index, scope=scope)
            if 'archiveScanErrorsV1' in observed:
                result['observedArchiveScanErrorsV1'] = observed['archiveScanErrorsV1']
            return result
        observed_identity = observed['archiveIdentity']
        reported_identity_json = json.dumps(reported.get('archiveIdentity'), sort_keys=True)
        if reported_identity_json != json.dumps(observed_identity, sort_keys=True):
            matching_indices = (candidate_index for candidate_index, candidate in enumerate(actual['inputs'])
                                if 'archiveIdentity' in candidate and
                                json.dumps(candidate['archiveIdentity'], sort_keys=True) == reported_identity_json)
            return dict(state='comparison-input-identity-mismatch', inputIndex=index, scope=scope,
                        firstMatchingSuppliedArchiveIndex=next(matching_indices, None),
                        firstDifferenceV1=_report_first_difference(
                            {'archiveIdentity': observed_identity},
                            {'archiveIdentity': reported['archiveIdentity']} if 'archiveIdentity' in reported else {}))
        reported.pop('path')
        observed.pop('path')
    expected_json = json.dumps(actual, sort_keys=True)
    submitted_json = json.dumps(listed, sort_keys=True)
    if expected_json != submitted_json:
        return dict(state='comparison-content-mismatch', scope=scope,
                    firstDifferenceV1=_report_first_difference(json.loads(expected_json), json.loads(submitted_json)))
    prefix = actual['lfPrefixOverlapV1']
    result = dict(state='verified' if actual['comparisonComplete'] else 'verified-incomplete',
                inputCount=len(paths), readAndGroupingComplete=actual['readAndGroupingComplete'],
                prefixChecksComplete=prefix['checksComplete'], scope=scope,
                comparisonInputBindingV1=dict(
                    report=dict(byteLength=len(raw), sha256=hashlib.sha256(raw).hexdigest()),
                    orderedArchiveIdentities=[item['archiveIdentity'] for item in actual['inputs']]),
                verifiedPrefixCoverageV1=dict(state=prefix['state'], gapsByReason=prefix['gapsByReason'],
                                              largerMembersByOutcome=prefix['largerMembersByOutcome']),
                verifiedReceiptRowCountsV1={key: actual[key] for key in (
                    'rowsCountingEachListedMemberContentOnce', 'repeatedListedMemberRows',
                    'ungroupedRowsInOmittedMembers', 'conflictingMemberContents')},
                **({'receiptSearchCoverageV1': actual['receiptSearchCoverageV1']} if listed['schemaVersion'] >= 4 else {}))
    alternate_count = sum('alternateRereadSourceV1' in edge
                          for edge in prefix['nearestVerifiedLfPrefixes'])
    if alternate_count:
        result['prefixEdgesVerifiedFromAlternateSource'] = alternate_count
    writer_count = 0
    writer_examples = []
    for item in actual['inputs']:
        writer = item.get('exportWriterContextV1')
        if writer is None:
            continue
        writer_count += 1
        if len(writer_examples) < 16:
            writer_examples.append(dict(inputIndex=item['inputIndex'], inputState=item['state'],
                state=writer['state'], copiesByKindAndWriterRelation=writer['copiesByKindAndWriterRelation']))
    if writer_count:
        result['verifiedPerInputReceiptAttributionV1'] = dict(inputsWithWriterContext=writer_count,
            inputs=writer_examples, inputsOmitted=writer_count - len(writer_examples),
            scope='Per-input retained row copies before member-content grouping; do not add across inputs.')
    if listed['schemaVersion'] >= 13:
        result['verifiedSharedMemberAttributionV1'] = _verified_shared_member_attribution(
            actual['listedMemberContents'], inputs=actual['inputs'] if listed['schemaVersion'] >= 14 else None)
        if listed['schemaVersion'] >= 14:
            _rescan_shared_member_attribution(result['verifiedSharedMemberAttributionV1'], actual['inputs'], paths)
            result['verifiedKeyFeedbackDiagnosticCoverageV1'] = _verified_key_feedback_diagnostic_coverage(
                actual['inputs'], actual['listedMemberContents'], asset_inventories=asset_inventories,
                cue_witnesses=cue_witnesses)
            result['verifiedKeyFeedbackDiagnosticCoverageV1']['exportWriterLfPrefixOverlapV1'] = (
                _verified_key_feedback_prefix_writer_overlap(actual['inputs'], actual['listedMemberContents'], prefix))
    if not actual['comparisonComplete']:
        recovery_count = 0
        recovery_examples = []
        counts = collections.Counter()
        for item in actual['inputs']:
            counts[item['state']] += 1
            if 'receiptEvidenceRecoveredByInputIndex' in item:
                recovery_count += 1
                if len(recovery_examples) < 16:
                    recovery_examples.append(dict(incompleteInputIndex=item['inputIndex'],
                        evidenceInputIndex=item['receiptEvidenceRecoveredByInputIndex']))
        result['verifiedIncompleteInputsV1'] = dict(inputsByState=dict(counts),
            duplicateRecoveryCount=recovery_count, duplicateRecoveryExamples=recovery_examples,
            duplicateRecoveryExamplesOmitted=recovery_count - len(recovery_examples))
    return result


def _write_ai_records(output_path, records):
    temporary = None
    last = None
    try:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', newline='\n', dir=output_path.parent,
                                         prefix='.ai-log-reader-', suffix='.tmp', delete=False) as output:
            temporary = Path(output.name)
            for last in records:
                output.write(json.dumps(last, ensure_ascii=True, allow_nan=False, separators=(',', ':')) + '\n')
        if last is None or last.get('record') != 'bundle_end':
            raise ValueError('record stream ended without bundle_end')
        os.replace(temporary, output_path)
        temporary = None
        return last
    finally:
        if temporary is not None:
            with contextlib.suppress(OSError):
                temporary.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--output', type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--index-only', action='store_true')
    mode.add_argument('--summary-only', action='store_true',
                      help='scan payloads; emit only bundle metadata, coverage errors and the final summary')
    mode.add_argument('--verify-summary', type=Path, metavar='SUMMARY',
                      help='recompute and verify a complete compact summary against the supplied archive')
    mode.add_argument('--fan-display-window', nargs=3, metavar=('HOST_ID', 'OFF_AT', 'ON_AT'),
                      help='correlate Fan Host observations for an offset-qualified display-off window; stdout only')
    parser.add_argument('--require-current-switch-evidence', action='store_true',
                        help='with --verify-summary, reject omission of applicable current switch projections')
    parser.add_argument('--allow-incomplete-summary', action='store_true',
                        help='with --verify-summary, replay incomplete output in the explicitly selected mode; still exits 3')
    mode.add_argument('--compare-key-feedback', type=Path, nargs='+', metavar='ADDITIONAL_ZIP',
                      help='compare sound-failure member content with additional original ZIPs; emit JSON to stdout')
    parser.add_argument('--verify-key-feedback-comparison', type=Path, metavar='REPORT',
                        help='with --compare-key-feedback, verify a saved JSON report against the same ordered inputs')
    parser.add_argument('--retain-index-mismatches', action='store_true',
                        help='retain readable members despite index size/SHA mismatch;coverage stays incomplete')
    mode.add_argument('--deck-sample-defaults', action='store_true',
                      help='full output only: attach same-row Steam Deck sample dictionary patches without changing value')
    parser.add_argument('--include-uu-slog-payload', action='store_true',
                        help='include opaque UU SLOG bytes in full AI output (default: member metadata only)')
    args = parser.parse_args()
    if args.include_uu_slog_payload and (args.index_only or args.summary_only or args.verify_summary or args.compare_key_feedback or args.fan_display_window):
        parser.error('--include-uu-slog-payload requires full AI output mode')
    if args.allow_incomplete_summary and args.verify_summary is None:
        parser.error('--allow-incomplete-summary requires --verify-summary')
    if args.require_current_switch_evidence and args.verify_summary is None:
        parser.error('--require-current-switch-evidence requires --verify-summary')
    if args.verify_key_feedback_comparison is not None and args.compare_key_feedback is None:
        parser.error('--verify-key-feedback-comparison requires --compare-key-feedback')
    if args.fan_display_window is not None:
        if args.output is not None or args.retain_index_mismatches:
            parser.error('--fan-display-window does not accept --output or --retain-index-mismatches')
        result = fan_display_window_archive(args.archive, *args.fan_display_window)
        print(json.dumps(result, allow_nan=False))
        return 0 if result['state'] == 'correlated-observations' else 3
    if args.compare_key_feedback is not None:
        if args.output is not None or args.retain_index_mismatches:
            parser.error('--compare-key-feedback does not accept --output or --retain-index-mismatches')
        paths = [args.archive, *args.compare_key_feedback]
        if args.verify_key_feedback_comparison is not None:
            result = verify_key_feedback_comparison(paths, args.verify_key_feedback_comparison)
            print(json.dumps(result, allow_nan=False))
            return 0 if result['state'] == 'verified' else 3
        result = compare_key_feedback_archives(paths)
        print(json.dumps(result, allow_nan=False))
        return 0 if result['comparisonComplete'] else 3
    if args.verify_summary is not None:
        if args.output is not None:
            parser.error('--verify-summary does not accept --output')
        if args.retain_index_mismatches and not args.allow_incomplete_summary:
            parser.error('rescue replay with --verify-summary requires --allow-incomplete-summary')
        result = verify_compact_summary(args.archive, args.verify_summary,
                                        require_current_switch_evidence=args.require_current_switch_evidence,
                                        allow_incomplete=args.allow_incomplete_summary,
                                        retain_index_mismatches=args.retain_index_mismatches)
        print(json.dumps(result, allow_nan=False))
        return 0 if result['state'] == 'verified' else 3
    if args.output is None:
        parser.error('--output is required unless verifying a summary')
    # Refuse accidental overwrite of source evidence, even when the path is aliased.
    if args.output.resolve() == args.archive.resolve():
        parser.error('output must differ from original archive')
    if args.output.exists() and args.archive.exists() and args.output.samefile(args.archive):
        parser.error('output aliases original archive')
    records = (iter_summary_records(args.archive, retain_index_mismatches=args.retain_index_mismatches)
               if args.summary_only else iter_ai_records(args.archive, index_only=args.index_only,
                                                        include_uu_slog_payload=args.include_uu_slog_payload,
                                                        include_deck_sample_defaults=args.deck_sample_defaults,
                                                        retain_index_mismatches=args.retain_index_mismatches))
    try:
        with contextlib.closing(records):
            record = _write_ai_records(args.output, records)
    except OSError as exc:
        result = dict(state='output-write-failed', reason='no-space-left' if exc.errno == errno.ENOSPC else 'io-error',
                      errno=exc.errno)
        print(json.dumps(result, allow_nan=False), file=sys.stderr)
        return 3
    print(json.dumps(record, allow_nan=False))
    return 0 if record.get('coverageComplete') else 3


if __name__ == '__main__':
    # Embedded Python omits the script directory; Deck recipes live beside this CLI.
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    raise SystemExit(main())
