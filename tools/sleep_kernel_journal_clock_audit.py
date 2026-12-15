"""Read retained low-frequency Kernel-Power journal clocks without inferring Windows latency."""
import argparse
from collections import Counter
from datetime import datetime, timedelta
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
import sys
from zipfile import BadZipFile, ZipFile

# The bundled isolated Python does not put the script directory on sys.path.
# Keep the standalone archive reader read-only even when invoked without -B.
if __name__ == '__main__':
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).absolute().parent))

from ai_log_reader import EXPORT_MANIFEST_NAME, _reader_manifest_export_operation
from sleep_field_retry_audit import (MAX_LINE_BYTES, MAX_ZIP_BYTES, bounded_hash, load_json, member, u64)


CLOCK_SCOPE = ('timestampUtc/utcEpochMs=record-creation-wall-clock;observedTickMs=Windows-boot-monotonic;'
               'time=legacy-local-label;details-time-is-original-event-evidence')
OBSERVATION_SCOPE = 'journal-record-creation;not-kernel-event-time-or-action-completion'
ROOT_MEMBERS = ('sleep-facts.log.previous', 'sleep-facts.log')
KERNEL_IDS = {506, 507, 107}
RECEIPT_IDS = {'kernel-power-506': 506, 'kernel-power-107': 107}
STAMP_LOCAL = r'[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}'
STAMP_OFFSET = r'[+-][0-9]{2}:[0-9]{2}'
MAX_EXAMPLES = 64
MAX_BROADCAST_EXAMPLES = 16
EPOCH = datetime(1970, 1, 1)


def event_id(row):
    event, detail = row.get('event'), row.get('details')
    if not isinstance(event, str) or not isinstance(detail, dict):
        return None
    if event == 'kernel-power':
        n = detail.get('eventId')
        return n if type(n) is int and n in KERNEL_IDS else None
    n = RECEIPT_IDS.get(event)
    if n and ('eventId' not in detail or type(detail['eventId']) is int and detail['eventId'] == n):
        return n
    return None


def supported_clock_contract(row):
    return (type(row.get('factSchemaVersion')) is int and row['factSchemaVersion'] == 2 and
            row.get('clockScope') == CLOCK_SCOPE and row.get('observationScope') == OBSERVATION_SCOPE)


def observe_original_event(row):
    """Exact time attested by the journal writer, not a new receipt or latency."""
    if not supported_clock_contract(row):
        return dict(state='unsupported-clock-contract')
    detail = row['details']
    if 'originalFileTime100ns' not in detail:
        return dict(state='legacy-no-original-filetime')
    value = detail['originalFileTime100ns']
    if value is None:
        return dict(state='original-filetime-not-admitted-at-ingress')
    if not isinstance(value, str) or not re.fullmatch(r'[1-9][0-9]{0,19}', value) or not u64(value, string=True):
        return dict(state='malformed-original-filetime')
    result = dict(state='reported-original-filetime', fileTime100ns=value)
    if event_id(row) == 506:
        for key in ('bootId', 'scenarioInstanceIdV2'):
            number = u64(detail.get(key))
            if number is not None:
                result[key] = str(number)
        admission = detail.get('entryAdmission')
        if admission in ('display-only', 'cancellation-veto-only', 'control-suspend', 'not-original-entry'):
            result['entryAdmission'] = admission
    return result


def observe_journal_power(row):
    if not supported_clock_contract(row):
        return dict(state='unsupported-clock-contract')
    detail = row['details']
    if 'sharedPowerAtJournalRead' not in detail:
        return dict(state='unreported')
    raw = detail['sharedPowerAtJournalRead']
    if raw == {'known': False} and raw['known'] is False:
        return dict(state='unavailable-at-read')
    counters = ('generation', 'publicationRevision', 'observedNotificationSequence', 'suspendSerial')
    flags = ('hardwareWritesAllowed', 'notificationPending')
    if (not isinstance(raw, dict) or raw.get('known') is not True or
            any(u64(raw.get(key)) is None for key in counters) or not raw['generation'] or
            type(raw.get('phase')) is not int or raw['phase'] not in range(4) or
            any(type(raw.get(key)) is not bool for key in flags)):
        return dict(state='malformed')
    return dict(state='reported-at-journal-read', phase=raw['phase'],
                **{key: raw[key] for key in counters + flags})


def observe_clocks(row):
    if not supported_clock_contract(row):
        return dict(state='unsupported-clock-contract')
    if 'originalFileTime100ns' in row['details']:
        original_state = observe_original_event(row)['state']
        if original_state != 'reported-original-filetime':
            return dict(state=original_state)
    original = row['details'].get('fileTime')
    if not isinstance(original, str) or not re.fullmatch(STAMP_LOCAL, original):
        return dict(state='original-event-local-time-unreported-or-invalid')
    local, utc, epoch, offset = (row.get(k) for k in ('timestampLocal', 'timestampUtc', 'utcEpochMs', 'utcOffsetMinutes'))
    stamp = STAMP_LOCAL.replace(' ', 'T')
    if not (isinstance(local, str) and re.fullmatch(stamp + STAMP_OFFSET, local) and isinstance(utc, str) and
            re.fullmatch(stamp + 'Z', utc) and type(offset) is int and -1439 <= offset <= 1439 and int(local[-2:]) < 60 and
            u64(epoch) is not None):
        return dict(state='journal-wall-clock-unreported-or-invalid')
    try:
        original_wall = datetime.fromisoformat(original)
    except ValueError:
        return dict(state='original-event-local-time-unreported-or-invalid')
    try:
        record_local = datetime.fromisoformat(local)
        record_utc = datetime.fromisoformat(utc)
    except ValueError:
        return dict(state='journal-wall-clock-unreported-or-invalid')
    wall = record_local.replace(tzinfo=None)
    if (record_local != record_utc or record_local.utcoffset() != timedelta(minutes=offset) or
            (record_utc.replace(tzinfo=None) - EPOCH) // timedelta(milliseconds=1) != epoch or
            row.get('time') != wall.isoformat(sep=' ', timespec='milliseconds')):
        return dict(state='journal-wall-clock-conflicting')
    delta = (wall - original_wall) // timedelta(milliseconds=1)
    return dict(state='reported-wall-labels-compared' if delta >= 0 else 'original-wall-label-after-record-wall-label',
                originalEventLocalLabel=original, journalCreatedLocal=local, journalCreatedUtc=utc,
                journalMinusOriginalWallLabelMs=delta)


def observe_broadcast_receipt(row):
    if not supported_clock_contract(row):
        return dict(state='unsupported-clock-contract')
    detail = row.get('details')
    if not isinstance(detail, dict):
        return dict(state='receipt-fields-unreported-or-invalid')
    code, seq, tick = (u64(detail.get(k)) for k in ('code', 'receiptSequence', 'receiptTickMs'))
    observed = u64(row.get('observedTickMs'))
    source = detail.get('receiptSource')
    if code is None or not seq or tick is None or observed is None or source not in ('callback', 'window'):
        return dict(state='receipt-fields-unreported-or-invalid')
    fields = dict(code=code, receiptSequence=seq, receiptSource=source, receiptTickMs=tick, observedTickMs=observed)
    if observed < tick:
        return dict(state='journal-tick-before-receipt-tick', **fields)
    return dict(state='reported-monotonic-ticks-compared', **fields, journalMinusReceiptTickMs=observed-tick)


def review(path, *, include_broadcast_receipts=False):
    with path.open('rb') as stream:
        _, digest, _ = bounded_hash(stream, MAX_ZIP_BYTES)
        stream.seek(0)
        with ZipFile(stream) as archive:
            text = member(archive, EXPORT_MANIFEST_NAME)
            state, op = _reader_manifest_export_operation(archive, dict(bytes=len(text),sha256=hashlib.sha256(text).hexdigest()),
                                                           require_index_entry=True)
            result = dict(schemaVersion=1, archiveSha256=digest, writerState=state,
                          scope='retained-low-frequency-journal-rows;wall-label-difference-not-OS-latency',
                          sourceEventOffsetProven=False, independentWindowsEventProven=False,
                          physicalSleepOrFanOutcomeProven=False, matchedOriginalEventsCounted=False)
            if include_broadcast_receipts:
                result['broadcastReceipts'] = dict(
                    scope='application-receipt-to-journal-creation;boot-monotonic-may-include-sleep',
                    osNotificationLatencyProven=False, handlerDurationProven=False, physicalOutcomeProven=False,
                    excluded=dict(conflictingSequences=0), retainedRowsByState={}, examples=[], examplesOmitted=0)
            if op is None:
                return result
            logs = [(name, member(archive, name, optional=name.endswith('.previous'))) for name in ROOT_MEMBERS]
    writer = (op['writerPid'], int(op['writerProcessCreation100ns']))
    rows, copies, conflicts = {}, Counter(), set()
    counts = Counter()
    broadcast_counts, broadcast_conflicts = Counter(), set()
    for name, data in logs:
        offset = 0
        for lineno, raw in enumerate(BytesIO(data), 1):
            loc = dict(archiveSha256=digest, member=name, archiveEntryOccurrence=0, line=lineno,
                       byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest())
            offset += len(raw)
            try:
                x = load_json(raw.decode('utf-8-sig')) if len(raw) <= MAX_LINE_BYTES else None
            except (ValueError, RecursionError):
                x = None
            if not isinstance(x, dict):
                counts['unreadableRows'] += 1
                continue
            n = event_id(x)
            broadcast = include_broadcast_receipts and x.get('event') == 'power-broadcast'
            if (u64(x.get('writerPid')), u64(x.get('writerProcessCreation100ns'), string=True)) != writer:
                if n is not None:
                    counts['otherOrUnknownWriterRows'] += 1
                if broadcast:
                    broadcast_counts['otherOrUnknownWriterRows'] += 1
                continue
            seq = u64(x.get('writerSequence'))
            if not seq or not raw.endswith(b'\n'):
                if n is not None:
                    counts['unqualifiedSequenceOrLineRows'] += 1
                if broadcast:
                    broadcast_counts['unqualifiedSequenceOrLineRows'] += 1
                continue
            old = rows.get(seq)
            if old is None:
                rows[seq] = raw, n, broadcast, x if n is not None or broadcast else None, loc
            elif old[0] != raw:
                if old[1] is not None or n is not None:
                    conflicts.add(seq)
                if old[2] or broadcast:
                    broadcast_conflicts.add(seq)
            elif n is not None or broadcast:
                copies[seq] += 1
    clock_states, exact_states, forms, witnesses = Counter(), Counter(), Counter(), []
    journal_power_states = Counter()
    broadcast_states, broadcast_examples = Counter(), []
    for seq, (_, n, broadcast, row, loc) in sorted(rows.items(), reverse=True):
        if broadcast and seq not in broadcast_conflicts:
            receipt = observe_broadcast_receipt(row)
            broadcast_states[receipt['state']] += 1
            if len(broadcast_examples) < MAX_BROADCAST_EXAMPLES:
                broadcast_examples.append(dict(writerSequence=seq, duplicatePhysicalCopies=copies[seq],
                                               receipt=receipt, locator=loc))
        if seq in conflicts or n is None:
            continue
        clocks = observe_clocks(row)
        exact = observe_original_event(row)
        journal_power = observe_journal_power(row)
        journal_power_states[journal_power['state']] += 1
        forms[(n, row['event'])] += 1
        clock_states[clocks['state']] += 1
        exact_states[exact['state']] += 1
        if len(witnesses) < MAX_EXAMPLES:
            detail = row['details']
            reason = detail.get('reason')
            witnesses.append(dict(eventId=n, receiptForm=row['event'], writerSequence=seq,
                                  writerPowerGeneration=u64(row.get('writerPowerGeneration')),
                                  reason=reason if type(reason) is int else None,
                                  duplicatePhysicalCopies=copies[seq], clock=clocks, originalEvent=exact,
                                  sharedPowerAtJournalRead=journal_power, locator=loc))
    if include_broadcast_receipts:
        result['broadcastReceipts'].update(
            excluded=dict(broadcast_counts, conflictingSequences=len(broadcast_conflicts)),
            retainedRowsByState=dict(broadcast_states), examples=broadcast_examples[::-1],
            examplesOmitted=sum(broadcast_states.values())-len(broadcast_examples))
    return dict(result, exportOperation=op, excluded=dict(counts, conflictingSequences=len(conflicts)),
                retainedClocksByState=dict(clock_states), retainedOriginalEventByState=dict(exact_states),
                retainedJournalPowerByState=dict(journal_power_states),
                retainedRowsByForm=[dict(eventId=n, receiptForm=form, rows=k)
                    for (n,form),k in sorted(forms.items())], examples=witnesses[::-1],
                examplesOmitted=sum(forms.values())-len(witnesses))


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('zip', type=Path, help='original diagnostic ZIP')
    cli.add_argument('--broadcast-receipts', action='store_true', help='also compare application receipt ticks')
    args = cli.parse_args()
    try:
        result = review(args.zip, include_broadcast_receipts=args.broadcast_receipts)
    except (ValueError, OSError, RuntimeError, BadZipFile, RecursionError) as error:
        cli.error(str(error))
    print(json.dumps(result, indent=2, ensure_ascii=True))


if __name__ == '__main__':
    main()
