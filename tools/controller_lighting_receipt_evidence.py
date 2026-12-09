"""Read exported low-frequency controller lighting receipts without inferring lamp state."""
from bisect import insort
from collections import Counter
import re

from ai_log_reader import _reported_writer_bucket
from native_foreground_admission_evidence import local_stamp

EVENT = 'gamepad-setLed'
LOW = re.compile(r'native-lifecycle\.log(?:\.[1-9][0-9]*)?')
HIGH = re.compile(r'native-detail\.log(?:\.[1-9][0-9]*)?')
TOKEN = re.compile(r'[a-zA-Z0-9_.-]{1,128}')
MAX_EXAMPLES = 32


def _token(value):
    return value if isinstance(value, str) and TOKEN.fullmatch(value) else None


def window_relation(row, window):
    stamp = local_stamp(row.get('time'))
    if stamp is None:
        return 'unqualified-time'
    return 'before' if stamp < window[0] else 'at-or-after' if stamp >= window[1] else 'in-window'


def requested_color(value):
    return value.lower() if isinstance(value, str) and re.fullmatch(r'#[0-9a-fA-F]{6}', value) else None


def receipt_position(name, line, occurrence):
    # Presentation order, not cross-file chronology: active before rotations,
    # newest raw line first in each member. Compare suffix digits without int().
    suffix = name[len('native-lifecycle.log') + 1:]
    return len(suffix), suffix, -line, occurrence or 0


def classify(row):
    if type(row.get('schema')) is not int or row['schema'] != 2:
        return 'schema-unsupported', None
    if (row.get('proofScope') != 'request-and-backend-receipt' or
            row.get('physicalEffectVerified') is not False or row.get('ownershipReadbackAvailable') is not False or
            type(row.get('ok')) is not bool or type(row.get('enabled')) is not bool):
        return 'receipt-proof-scope-unqualified', None
    helper = row.get('helperReceipt')
    if not isinstance(helper, dict) or ('physicalEffectVerified' in helper and helper['physicalEffectVerified'] is not False):
        return 'helper-receipt-unqualified', None
    capability = _token(row.get('capabilityId'))
    if helper.get('capabilityId') is not None and (not capability or helper['capabilityId'] != capability):
        return 'helper-capability-conflict', None
    if ('capabilityCatalogSha256' in helper and helper['capabilityCatalogSha256'] != row.get('capabilityCatalogSha256')):
        return 'helper-catalog-conflict', None
    managed, completed, tasks, failures = (helper.get(k) for k in (
        'queuedWriteManaged','queuedWritesCompleted','queuedWriteTasks','queuedWriteFailures'))
    if managed is False:
        # Includes the HC path with no managed queue and no queue measurements.
        queue = 'managed-queue-not-observed'
        if completed is True and type(tasks) is int and tasks > 0 and type(failures) is int and 0 <= failures <= tasks:
            queue = 'unmanaged-write-inventory-reported'
    elif managed is True and type(completed) is bool and type(tasks) is int and type(failures) is int and 0 <= failures <= tasks:
        queue = 'managed-queue-failure-reported' if failures else 'managed-queue-completed-reported' if completed else 'managed-queue-incomplete-reported'
    else:
        queue = 'not-reported-or-unqualified'
    components = {k: helper[k] for k in ('reportedHcFileSha256', 'reportedDeviceCoreFileSha256')
                  if isinstance(helper.get(k), str) and re.fullmatch(r'[0-9a-f]{64}',helper[k])}
    power = row.get('powerGeneration')
    brightness = row.get('brightness')
    speed = row.get('speed')
    return 'backend-ok' if row['ok'] else 'backend-not-ok', dict(
        reportedTimeLocal=row.get('time') if isinstance(row.get('time'),str) and len(row['time']) <= 40 else None,
        powerGeneration=power if type(power) is int and 0 < power < 1 << 64 else None,
        enabled=row['enabled'], mode=_token(row.get('mode')), backend=_token(row.get('backend')),
        requestedBrightnessPercent=brightness if type(brightness) is int and 0 <= brightness <= 100 else None,
        requestedSpeedPercent=speed if type(speed) is int and 0 <= speed <= 100 else None,
        requestedColor=requested_color(row.get('requestedColor')), requestedColor2=requested_color(row.get('requestedColor2')),
        reason=_token(row.get('reason')), capabilityId=capability, helperOperation=_token(helper.get('capabilityOperation')),
        **({'helperReportedComponentFileDigestsV1': components} if components else {}),
        queueEvidence=queue, effectAppliedReported=row.get('effectApplied') is True,
        brightnessAppliedReported=row.get('brightnessApplied') is True)


def same_writer_receipt(row, export_writer):
    return (row.get('event') == EVENT and
            _reported_writer_bucket(row.get('pid'), row.get('writerProcessCreation100ns'), export_writer) == 'export-writer')


def summarize(members, export_writer, *, action_window=None):
    buckets=Counter(); states=Counter(); examples=[]; low_names=Counter(); total=0
    window_rows, detail_window_rows, examples_eligible = Counter(), Counter(), 0
    for name, rows, meta in members:
        if meta.get('containerOnly') or 'container' in meta:
            continue
        low = LOW.fullmatch(name)
        if not low and not HIGH.fullmatch(name):
            continue
        if low:
            low_names[name] += 1
        for line,row in rows:
            if row.get('event') != EVENT:
                continue
            total += 1
            relation = _reported_writer_bucket(row.get('pid'),row.get('writerProcessCreation100ns'),export_writer)
            buckets[('low' if low else 'detail',relation)] += 1
            if not low and relation == 'export-writer' and action_window is not None:
                detail_window_rows[window_relation(row, action_window)] += 1
            if not low or relation != 'export-writer':
                continue
            state, facts = classify(row)
            states[state] += 1
            if action_window is not None:
                relation_to_window = window_relation(row, action_window)
                window_rows[relation_to_window] += 1
                if relation_to_window != 'in-window':
                    continue
            examples_eligible += 1
            occurrence = meta.get('archiveEntryOccurrence')
            position = receipt_position(name, line, occurrence)
            if len(examples) < MAX_EXAMPLES or position < examples[-1][0]:
                example = dict(file=name,line=line,archiveEntryOccurrence=occurrence,state=state,reported=facts,
                               locator=meta.get('lightingRawLocations', {}).get(line))
                insort(examples, (position, example), key=lambda item: item[0])
                del examples[MAX_EXAMPLES:]
    if not total:
        return None
    ambiguous = any(n>1 for n in low_names.values())
    result = dict(schemaVersion=1,state='ambiguous-low-member' if ambiguous else 'export-writer-unresolved' if not export_writer else 'inspected',
        scope='schema-v2 retained request/backend receipts; no verified physical effect, component build binding or action-window proof',
        observationsByLaneAndWriter=[dict(lane=k,writerRelation=w,rows=n) for (k,w),n in sorted(buckets.items())],
        lowFrequencyReceiptMisrouteRows=sum(n for (k,_),n in buckets.items() if k=='detail'),
        exportWriterReceiptStates={} if ambiguous else dict(states),
        exampleOrder='active-member-then-rotation-number;descending-raw-line-within-member',
        examples=[] if ambiguous else [example for _, example in examples],
        examplesOmitted=None if ambiguous else examples_eligible-len(examples),
        physicalEffectProven=False, oemOwnershipProven=False)
    if action_window is not None:
        result['deviceLocalWindowV1'] = dict(startLocal=action_window[0].isoformat(),
            endLocalExclusive=action_window[1].isoformat(), retainedRowsByRelation=None if ambiguous else dict(window_rows),
            sameWriterDetailRowsByRelation=dict(detail_window_rows),
            scope='Filter by retained local receipt labels only; no operator action, ordering across members, or physical effect proof.')
    return result
