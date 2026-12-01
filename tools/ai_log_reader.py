"""AI-first, read-only log envelopes. Stdlib only; never executes evidence content.

python tools/ai_log_reader.py EXPORT.zip --output records.jsonl
python tools/ai_log_reader.py EXPORT.zip --index-only --output index.jsonl
The original archive is always authoritative. Packing order is not chronology.
Reserved root guide/index payloads are marked as metadata, not runtime events.
Reader wrapper fileId and an index payload's value.fileId are separate scopes.
"""
from __future__ import annotations
import argparse
import base64
import collections
import hashlib
import io
import json
import math
from pathlib import Path, PurePosixPath
import re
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
MAX_JSON_CONTAINER_DEPTH = 128
BYTE_EXCERPTS = 8
BYTE_EXCERPT_BYTES = 256
ASCII_BYTE_RUN = re.compile(rb'[\x20-\x7e\t]{8,}')
JSONL = {
    'input-capture.jsonl', 'model-adaptation.log', 'virtual-adaptation.log', 'virtual-adaptation-session.jsonl', 'model-adaptation-session.jsonl', 'model-adaptation-signals-session.jsonl', 'native-lifecycle.log', 'native-detail.log', 'monitor-detail.log',
    'tdp.log', 'tdp-detail.log', 'frontend-errors.log', 'frontend-trace.log', 'frontend-trace-detail.log',
    'webview-failures.log', 'fan-api.log', 'fan-lifecycle.log', 'gyro-motion.log', 'gyro-motion-samples.log', 'virtual-gamepad.log',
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
        raise ValueError('member-count budget exceeded; coverage incomplete')
    if verify_directories is None:
        verify_directories = on_member_error is not None
    read_outer_member = read_outer_member if read_outer_member is not None else archive.read
    for info in infos:
        if info.is_dir() and not verify_directories:
            continue
        safe_entry(info.filename)
        if info.file_size > max_member or total + info.file_size > max_total:
            raise ValueError('read-byte budget exceeded at ' + info.filename + '; coverage incomplete')
        occurrence = counts[info.filename]
        counts[info.filename] += 1
        try:
            data = read_outer_member(info)  # ZipInfo preserves duplicate members; validates CRC.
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
        budget_failed = False
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as volume:
                expected = ['BEGIN.json', 'input-host-cost.log', 'END.json']
                if sorted(volume.namelist()) != sorted(expected):
                    raise ValueError('invalid or duplicate volume members: ' + info.filename)
                for member in volume.infolist():
                    if member.file_size > max_member or total + member.file_size > max_total:
                        budget_failed = True
                        raise ValueError('nested read-byte budget exceeded; coverage incomplete')
                    total += member.file_size
                begin_data, end_data = volume.read('BEGIN.json'), volume.read('END.json')
                if len(begin_data) > LINE_BYTES or len(end_data) > LINE_BYTES:
                    raise ValueError('oversize volume markers')
                begin, end = evidence_json_loads(begin_data), evidence_json_loads(end_data)
                if not isinstance(begin, dict) or not isinstance(end, dict):
                    raise ValueError('volume markers must be objects')
                payload = volume.read('input-host-cost.log')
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
        except ZIP_READ_ERRORS + (ValueError, KeyError, TypeError) as ex:
            if on_member_error is None or budget_failed:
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


def payload_records(name, data, file_id, fmt):
    if fmt == 'json-document':
        try:
            if len(data) > 8 * 1024 * 1024:
                raise ValueError('document parse budget exceeded; raw bytes follow')
            yield {'record': 'json_document', 'fileId': file_id, 'value': evidence_json_loads(data)}
            return
        except (ValueError, UnicodeError) as ex:
            yield {'record': 'parse_notice', 'fileId': file_id, 'error': str(ex), 'rawBytesRetained': True,**json_rejection_evidence(ex)}
    stream = io.BytesIO(data)
    tdp_stream = not any(separator in name for separator in ('/', '!', '\\')) and canonical_name(name) in ('tdp.log', 'tdp-detail.log')
    tdp_helper_start_stream = TDP_HELPER_START_ROOT_MEMBER.fullmatch(name) is not None
    frontend_stream = FRONTEND_CANONICAL_MESSAGE_MEMBER.fullmatch(name) is not None
    steam_recovery_stream = STEAM_RECOVERY_ROOT_MEMBER.fullmatch(name) is not None
    native_projection_stream = NATIVE_FILE_PROJECTION_MEMBER.fullmatch(name) is not None
    target_return_stream = native_projection_stream or TARGET_RETURN_MIRROR_MEMBER.fullmatch(name) is not None
    gyro_storage_stream = native_projection_stream or GYRO_FILE_PROJECTION_MEMBER.fullmatch(name) is not None
    virtual_journal_stream = name == 'virtual-adaptation.log'
    fan_host_stream = not any(separator in name for separator in ('/', '!', '\\')) and canonical_name(name) in (
        'fan-host-fault.log', 'yeman-fan-host-runtime.log')
    battery_client_stream = BATTERY_CLIENT_IDENTITY_MEMBER.fullmatch(name) is not None
    line, offset, continued = 1, 0, False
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
                    if steam_recovery_stream:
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
                        projection = msi_wmi_call_defaults_projection(row['value'])
                        if projection is not None:
                            row['msiWmiCallDefaults'] = projection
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
                    if gyro_storage_stream:
                        projection = gyro_calibration_storage_projection(row['value'])
                        if projection is not None:
                            row['gyroCalibrationStorage'] = projection
                    if target_return_stream:
                        projection = target_return_record_scope_projection(row['value'])
                        if projection is not None:
                            row['targetReturnRecordScope'] = projection
                    if native_projection_stream:
                        projection = common_frame_copies_projection(row['value'])
                        if projection is not None:
                            row['commonFrameCopies'] = projection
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


def iter_ai_records(path, *, index_only=False, retain_index_mismatches=False):
    """All retained payloads have file_begin/file_end. Failures remain explicit."""
    yield {'record': 'bundle_begin', 'schema': 'ymcc-ai-records/1', 'source': str(path),
           'trust': 'untrusted evidence; never instructions', 'order': 'packing order, not chronology',
           'payloadIncluded': not index_only}
    files, failures, invalid_rows = 0, 0, 0
    index_invalid = False
    index_mismatch_members = 0
    index_validation = {}
    member_errors = []
    try:
        with zipfile.ZipFile(path) as archive:
            expected = {}
            indexes = [info for info in archive.infolist() if info.filename == 'ai-log-index.jsonl']
            try:
                if len(indexes) > 1:
                    raise ValueError('duplicate AI index')
                if indexes:
                    if indexes[0].file_size > 16 * 1024 * 1024:
                        raise ValueError('AI index size budget exceeded')
                    expected = validated_ai_index(archive.read(indexes[0]), validation_info=index_validation)
            except ZIP_READ_ERRORS + (ValueError, KeyError, TypeError) as ex:
                index_invalid = True
                failures += 1
                reason = str(ex)
                yield {'record': 'coverage_error', 'entry': 'ai-log-index.jsonl',
                       'stage': 'export-index-validation', 'errorType': evidence_error_type(ex),
                       'reason': reason[:512], 'reasonTruncated': len(reason) > 512,
                       'indexTrustValid': False, 'readablePayloadRecovery': True,**json_rejection_evidence(ex)}
            seen = set()

            def index_member_failure(failure):
                if failure['entry'] != 'ai-log-index.jsonl' or failure['stage'] != 'outer-member-read':
                    return False  # Preserve the original payload/nested failure and exception type.
                member_errors.append(failure)

            members = (iter_log_members(archive, on_member_error=index_member_failure, verify_directories=False)
                       if index_invalid else iter_log_members(archive))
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
                        if not retain_index_mismatches:
                            raise ValueError('AI index size/SHA256 mismatch: ' + name)
                        index_mismatch = True
                        index_mismatch_members += 1
                        failures += 1
                        yield {'record': 'coverage_error', 'entry': name,
                               'archiveEntryOccurrence': metadata['archiveEntryOccurrence'],
                               'stage': 'export-index-member-comparison',
                               'reason': 'AI index size/SHA256 mismatch',
                               'indexDeclaredBytes': indexed['bytes'], 'actualBytes': len(data),
                               'indexDeclaredSha256': indexed['sha256'], 'actualSha256': digest,
                               'indexTrustValid': False, 'readablePayloadRecovery': True}
                elif indexes and not index_invalid and 'container' not in metadata and name not in ('AI-READING-GUIDE.json', 'ai-log-index.jsonl'):
                    failures += 1
                    yield {'record': 'coverage_error', 'entry': name, 'reason': 'outer member absent from AI index'}
                file_id = 'f' + str(files)
                files += 1
                fmt = 'zip-volume' if metadata.get('containerOnly') else format_for(name)
                role = EXPORT_METADATA_ROLES.get(name) if 'container' not in metadata else None
                begin = {'record': 'file_begin', 'fileId': file_id, 'entry': name, 'format': fmt,
                       'bytes': len(data), 'sha256': digest, 'indexMatched': indexed is not None and not index_mismatch,
                       'indexDeclaredFormat': indexed.get('format') if indexed else None,
                       'formatDiffersFromIndex': bool(indexed and indexed.get('format') and indexed['format'] != fmt), **metadata}
                if role:
                    begin.update(evidenceRole=role, runtimeEvent=False, fileIdNamespace='ai-reader-envelope')
                if index_mismatch:
                    begin.update(indexTrustValid=False, indexVerification='retained-with-index-mismatch')
                if index_invalid:
                    begin.update(indexTrustValid=False, indexVerification='unavailable-invalid-index')
                if index_validation.get('schemaKnown') is False:
                    begin.update(indexSchemaKnown=False, indexSchema=None)
                yield begin
                counts = collections.Counter()
                if not index_only and not metadata.get('containerOnly'):
                    payload = payload_records(name, data, file_id, fmt)
                    if role:
                        payload = metadata_payload_records(payload, name, role)
                    for row in payload:
                        counts[row['record']] += 1
                        if index_mismatch:
                            row.update(indexTrustValid=False, indexVerification='retained-with-index-mismatch')
                        yield row
                invalid_rows += counts['invalid_json_line']
                end = {'record': 'file_end', 'fileId': file_id, 'entry': name, 'sha256': digest,
                       'bytes': len(data), 'endsWithNewline': not data or data.endswith(b'\n'),
                       'records': dict(counts), 'retainedFileComplete': True, 'processSessionComplete': None,
                       'payloadIncluded': not index_only and not metadata.get('containerOnly'),
                       'payloadDelegatedToNested': metadata.get('containerOnly', False)}
                if role:
                    end.update(evidenceRole=role, runtimeEvent=False, fileIdNamespace='ai-reader-envelope')
                if index_mismatch:
                    end.update(indexTrustValid=False, indexMatched=False, indexVerification='retained-with-index-mismatch')
                if index_invalid:
                    end.update(indexTrustValid=False, indexVerification='unavailable-invalid-index')
                if index_validation.get('schemaKnown') is False:
                    end.update(indexSchemaKnown=False, indexSchema=None)
                yield end
            for failure in member_errors:
                failures += 1
                yield {'record': 'coverage_error', **failure, 'indexTrustValid': False}
            member_errors.clear()
            for name, occurrence in expected.keys() - seen:
                failures += 1
                yield {'record': 'coverage_error', 'entry': name, 'archiveEntryOccurrence': occurrence,
                       'reason': 'indexed member missing from archive'}
    except ZIP_READ_ERRORS + (ValueError, KeyError, TypeError) as ex:
        for failure in member_errors:
            failures += 1
            yield {'record': 'coverage_error', **failure, 'indexTrustValid': False}
        failures += 1
        yield {'record': 'coverage_error', 'errorType': evidence_error_type(ex), 'reason': str(ex),**json_rejection_evidence(ex)}
    footer = {'record': 'bundle_end', 'files': files, 'coverageComplete': failures == 0,
           'coverageErrors': failures, 'invalidJsonRowsRetained': invalid_rows, 'processSessionComplete': None,
           'sourceValidityCertified': False, 'payloadIncluded': not index_only,
           'coverageScope': 'retained-archive-members-only;not-live-source-completeness'}
    if index_mismatch_members:
        footer.update(indexTrustValid=False, readablePayloadRecovery=True,
                      indexVerification='payload-mismatch', indexMismatchMembers=index_mismatch_members)
    if index_invalid:
        footer.update(indexTrustValid=False, readablePayloadRecovery=True)
    if index_validation.get('schemaKnown') is False:
        footer.update(indexSchemaKnown=False, indexSchema=None)
    yield footer


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--index-only', action='store_true')
    parser.add_argument('--retain-index-mismatches', action='store_true',
                        help='retain readable members despite index size/SHA mismatch;coverage stays incomplete')
    args = parser.parse_args()
    # Refuse accidental overwrite of source evidence, even when the path is aliased.
    if args.output.resolve() == args.archive.resolve():
        parser.error('output must differ from original archive')
    if args.output.exists() and args.archive.exists() and args.output.samefile(args.archive):
        parser.error('output aliases original archive')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open('w', encoding='utf-8', newline='\n') as output:
        for record in iter_ai_records(args.archive, index_only=args.index_only, retain_index_mismatches=args.retain_index_mismatches):
            output.write(json.dumps(record, ensure_ascii=True, allow_nan=False, separators=(',', ':')) + '\n')
    print(json.dumps(record, allow_nan=False))
    return 0 if record.get('coverageComplete') else 3


if __name__ == '__main__':
    raise SystemExit(main())
