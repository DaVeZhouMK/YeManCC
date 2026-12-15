"""Correlate the ordinary export's reported focus drain without exposing input rows."""

import argparse
from collections import Counter
import hashlib
import io
import json
from pathlib import Path
from zipfile import ZipFile

from ai_log_reader import (LONG_JSON_RECHECK_LINE_BYTES, MAX_MEMBERS, ZIP_READ_ERRORS,
                           _reader_manifest_export_operation, evidence_json_loads, export_operation_record,
                           input_activity_proof_projection, input_edge_foreground_projection,
                           input_edge_item_projection, input_held_counts_projection, input_key_state_ledger_projection)


FOCUS_FILES = ('focus-trace.log', 'focus-trace.log.1')
NATIVE_FILES = ('native-lifecycle.log', 'native-lifecycle.log.1')
ACTIVITY_FILES = FOCUS_FILES + ('virtual-gamepad.log', 'virtual-gamepad.log.1') + NATIVE_FILES
SIDECAR = 'remote-input-environment.json'


def uint(value, limit=1 << 64):
    return type(value) is int and 0 <= value < limit


def audit(path, *, include_activity_lanes=False):
    with path.open('rb') as source:
        digest = hashlib.file_digest(source, 'sha256').hexdigest()
        source.seek(0)
        try:
            with ZipFile(source) as bundle:
                view = correlate(bundle)
                if include_activity_lanes:
                    view['activityLanesV1'] = activity_lanes(bundle)
        except ZIP_READ_ERRORS:
            view = dict(state='archive-or-member-read-failed')
        source.seek(0)
        if hashlib.file_digest(source, 'sha256').hexdigest() != digest:
            raise ValueError('input ZIP changed while reading')
    return dict(archiveSha256=digest, durableWriteProven=False, inputAbsenceProven=False, **view)


SUBMIT_LABELS = {
    'publication-suppressed': 'skipped', 'publication-skipped-source-absent': 'skipped',
    'publication-skipped-msi-source-unconfirmed': 'failed', 'not-running': 'failed',
    'frame-skipped-context-retired': 'failed', 'not-admitted-or-failed': 'rejected',
    None: 'missing', 'empty': 'missing', 'other': 'failed',
}
SUBMIT_REASONS = {
    'publicationReason': ('focus-isolation-host-unavailable', 'shortcut-recording', 'backend-fault-hold',
                          'opening-fresh-neutral', 'physical-source-absent', 'msi-dinput-confirmation-pending',
                          'windows-motion-publication-not-committed', 'windows-motion-source-retired'),
    'sourceContextReason': ('requested-persona-not-bound', 'virtual-target-disabled', 'current-frame',
                            'power-or-target-unavailable', 'host-epoch-changed', 'power-generation-changed',
                            'target-intent-changing-or-changed', 'canonical-source-unavailable',
                            'canonical-read-context-retired', 'windows-source-publication-not-committed'),
}
SUBMIT_FLAGS = ('hostActive', 'deviceWriteAttempted', 'focusIsolationSemanticNeutral')


def submit_evidence_class(row):
    detail = row['submitEvidenceV1']
    if (not isinstance(detail, dict) or
            detail.keys() != {'submitPadCalled', 'hostSubmission', *SUBMIT_REASONS, *SUBMIT_FLAGS} or
            type(detail['submitPadCalled']) is not bool or
            any(detail[k] is not None and type(detail[k]) is not bool for k in SUBMIT_FLAGS)):
        return 'invalid-shape'
    label = detail['hostSubmission']
    if ((label is not None and not isinstance(label, str)) or label not in SUBMIT_LABELS or
            any(detail[k] not in (*allowed, None, 'empty', 'other', 'invalid') for k, allowed in SUBMIT_REASONS.items())):
        return 'unsupported-label'
    if SUBMIT_LABELS[label] != row['outcome']:
        return 'outcome-conflict'
    before = detail['publicationReason'] == 'focus-isolation-host-unavailable'
    if before == detail['submitPadCalled'] or (before and (
            label != 'publication-suppressed' or detail['hostActive'] is not False or
            any(detail[k] is not None for k in ('deviceWriteAttempted', 'focusIsolationSemanticNeutral', 'sourceContextReason')))):
        return 'path-conflict'
    if before:
        return 'pre-submit-host-unavailable'
    return 'submit-return:' + ':'.join(detail[k] or 'absent' for k in ('hostSubmission', *SUBMIT_REASONS))


def activity_row_class(row, *, focus_member):
    if not isinstance(row, dict):
        return None
    event = row.get('event')
    if event == 'input-signal-activity':
        if 'heldOnlyZeroCountsV1' in row and not focus_member:
            return 'activity-window', 'held-counts-unexpected-lane'
        ledger = input_key_state_ledger_projection(row)
        if 'activityProofLimitsV1' in row or 'heldOnlyZeroCountsV1' in row:
            if not focus_member:
                return 'activity-window', 'proof-limits-unexpected-lane'
            proof = input_activity_proof_projection(row, ledger=ledger)
            held = input_held_counts_projection(row, proof=proof, recognize_inline=True)
            if held is not None:
                return 'activity-window', 'held-counts-' + held['state']
            return 'activity-window', 'proof-limits-' + proof['state']
        return 'activity-window', 'ledger-' + ledger['state'] if ledger else 'unmarked'
    if event == 'input-edge-window':
        item = input_edge_item_projection(row)
        foreground = input_edge_foreground_projection(row)
        if item is not None and foreground is not None:
            return 'edge-window', 'overlapping-projections'
        if item is not None:
            if item['state'] == 'reported-item-defaults':
                return 'edge-window', f"item-v{row['edgeItemScopeSchema']}-restorable"
            return 'edge-window', 'item-' + item['state']
        if foreground is not None:
            if foreground['state'] == 'reported-foreground-defaults':
                return 'edge-window', 'foreground-v1-restorable'
            return 'edge-window', 'foreground-' + foreground['state']
        if uint(row.get('schemaVersion')) and row['schemaVersion'] == 1:
            if uint(row.get('edgeScopeSchema')) and row['edgeScopeSchema'] == 1:
                return 'edge-window', 'steady-scope'
            if 'edgeScopeSchema' not in row and isinstance(row.get('coverage'), str):
                return 'edge-window', 'full-scope'
        return 'edge-window', 'scope-unknown'
    if event == 'focus-shortcut-input':
        return 'shortcut-boundary', 'physical-row-only'
    if focus_member and event == 'focus-isolation-submit-failed':
        outcome, cleanup = row.get('outcome'), row.get('neutralCleanup')
        if outcome not in ('skipped', 'rejected', 'missing', 'failed') or type(cleanup) is not bool:
            return 'isolation-submit', 'unclassified'
        category = outcome + ('-neutral-cleanup' if cleanup else '-non-cleanup')
        if 'submitEvidenceV1' in row:
            category += ':' + submit_evidence_class(row)
        return 'isolation-submit', category
    if focus_member and event in ('focus-foreground-changed', 'keyboard-modifier-events'):
        return event, 'physical-row-only'
    return None


def submit_writer_relation(row, operation, *, native):
    if not operation or (not native and (not uint(row.get('writerEnvelopeSchema')) or row['writerEnvelopeSchema'] != 1)):
        return 'unknown'
    pid = row.get('pid' if native else 'writerPid')
    birth = row.get('writerProcessCreation100ns')
    if (not uint(pid, 1 << 32) or not pid or not isinstance(birth, str) or not 1 <= len(birth) <= 20 or
            not birth.isascii() or not birth.isdecimal() or birth.startswith('0') or int(birth) >= 1 << 64):
        return 'unknown'
    return ('export-writer' if (pid, birth) == (operation['writerPid'], operation['writerProcessCreation100ns'])
            else 'other-writer')


SUBMIT_PAIR_LIMIT = 4096
SUBMIT_COUNTERS = ('powerGeneration', 'epoch', 'hostGen', 'neutralFrames', 'cleanupFrames',
                   'failures', 'skipped', 'rejected')


def submit_mirror_summary(records, views, operation):
    result = dict(scope='Export writer only; physical mirror matches, not independent attempts or delivery.',
                  paired=0, attemptsProven=False)
    if not operation:
        return dict(result, state='manifest-writer-unavailable')
    if len(records) > SUBMIT_PAIR_LIMIT:
        return dict(result, state='record-limit-exceeded')
    if any(m['state'] != 'retained-parsed' for m in views if m['lane'] in ('native', 'focus')):
        return dict(result, state='scan-incomplete')
    by_id = {}
    counts = Counter()
    for seq, lane, signature, ref in records:
        if not uint(seq) or not seq:
            counts['unsequencedRows'] += 1
            continue
        by_id.setdefault(seq, []).append((lane, signature, ref))
    for seq, rows in by_id.items():
        if len(rows) != len({lane for lane, _, _ in rows}):
            counts['duplicateIds'] += 1
        elif any(signature is None for _, signature, _ in rows):
            counts['unqualifiedIds'] += 1
        elif len(rows) == 1:
            counts[rows[0][0] + 'OnlyIds'] += 1
            if rows[0][0] == 'native':
                gate = rows[0][1][-1]
                counts['nativeOnlyProducerGate' + ('Unknown' if gate is None else 'On' if gate else 'Off')] += 1
        elif rows[0][1] != rows[1][1]:
            counts['conflictingIds'] += 1
        else:
            result['paired'] += 1
            if 'firstPair' not in result:
                result['firstPair'] = dict(submitObservationV1=seq, **{lane: ref for lane, _, ref in rows})
    return dict(result, state='retained-scan', **counts)


def activity_lanes(bundle):
    """Retained physical rows, not distinct events, rates or evidence of absence."""
    scope = ('Root focus, legacy virtual and native-lifecycle (isolation submit only), active and .1. '
             'Counts are retained physical rows, not distinct attempts. Never sum native and focus mirrors. '
             'held-counts groups describe encodings, not OS holds or releases. Isolation submit labels are '
             'reported outcome changes, not counts of failed attempts. Legacy mirrors may overlap '
             'and no writer, input or delivery is inferred across members.')
    infos = bundle.infolist()
    if len(infos) > MAX_MEMBERS:
        return dict(state='member-count-over-budget', scope=scope, members=[])
    _, operation = _reader_manifest_export_operation(bundle, None, require_index_entry=False)
    records = []
    views = []
    for member in ACTIVITY_FILES:
        matches = [i for i in infos if i.filename == member]
        if not matches:
            continue
        native = member in NATIVE_FILES
        view = dict(member=member, lane='native' if native else 'focus' if member in FOCUS_FILES else 'legacy-virtual')
        views.append(view)
        if len(matches) != 1:
            view.update(state='ambiguous-member', occurrences=len(matches))
            continue
        if matches[0].file_size > 16 * 1024**2:
            view.update(state='member-over-budget')
            continue
        try:
            data = bundle.read(matches[0])
        except ZIP_READ_ERRORS:
            view.update(state='member-read-failed')
            continue
        counts, physical_bytes, witnesses = Counter(), Counter(), {}
        offset = rejected = 0
        for number, raw in enumerate(io.BytesIO(data), 1):
            start, offset = offset, offset + len(raw)
            if len(raw) <= LONG_JSON_RECHECK_LINE_BYTES and not raw.strip():
                continue
            try:
                if len(raw) > LONG_JSON_RECHECK_LINE_BYTES or not raw.endswith(b'\n'):
                    raise ValueError('row outside parse limits')
                row = evidence_json_loads(raw.decode('utf-8-sig' if not start else 'utf-8'))
                if native and (not isinstance(row, dict) or row.get('event') != 'focus-isolation-submit-failed'):
                    continue
                shape = activity_row_class(row, focus_member=native or member in FOCUS_FILES)
            except (ValueError, UnicodeError, RecursionError):
                rejected += 1
                continue
            if shape is None:
                continue
            if shape[0] == 'isolation-submit':
                shape += (submit_writer_relation(row, operation, native=native),)
                if shape[2] != 'other-writer' and len(records) <= SUBMIT_PAIR_LIMIT:
                    seq = row.get('submitObservationV1')
                    signature = None
                    gate = row.get('submitFocusGateAtLogV1')
                    if (shape[2] == 'export-writer' and all(uint(row.get(k)) for k in SUBMIT_COUNTERS) and
                            ('submitFocusGateAtLogV1' not in row or type(gate) is bool and (native or gate)) and
                            (':submit-return:' in shape[1] or shape[1].endswith(':pre-submit-host-unavailable'))):
                        signature = (shape[1], tuple(row[k] for k in SUBMIT_COUNTERS),
                                     tuple(row['submitEvidenceV1'][k] for k in SUBMIT_FLAGS), gate)
                    if shape[2] == 'export-writer' or (uint(seq) and seq):
                        records.append((seq, view['lane'], signature, dict(member=member, archiveEntryOccurrence=0,
                            line=number, byteOffset=start, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest())))
            counts[shape] += 1
            physical_bytes[shape] += len(raw)
            if shape not in witnesses:
                witnesses[shape] = dict(member=member, archiveEntryOccurrence=0, line=number, byteOffset=start,
                                        byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest())
        groups = []
        for key in sorted(counts):
            group = dict(kind=key[0], encoding=key[1], rows=counts[key], physicalBytes=physical_bytes[key],
                         firstRetainedRow=witnesses[key])
            if key[0] == 'isolation-submit':
                group['writerRelation'] = key[2]
            groups.append(group)
        view.update(state='retained-with-parse-gaps' if rejected else 'retained-parsed', rowsNotParsed=rejected,
                    groups=groups)
    state = 'no-selected-members' if not views else (
        'retained-scan-with-gaps' if any(v['state'] != 'retained-parsed' for v in views) else 'retained-scan')
    return dict(state=state, scope=scope, members=views,
                exportWriterSubmitMirrorsV1=submit_mirror_summary(records, views, operation))


def correlate(bundle):
    infos = bundle.infolist()
    if len(infos) > MAX_MEMBERS:
        return dict(state='member-count-over-budget')
    manifest_state, operation = _reader_manifest_export_operation(bundle, None, require_index_entry=False)
    if operation is None:
        return dict(state=manifest_state)
    matches = [i for i in infos if i.filename == SIDECAR]
    if len(matches) != 1 or matches[0].file_size > 2 * 1024**2:
        return dict(state='sidecar-missing-ambiguous-or-over-budget', sidecarMembers=len(matches))
    raw = bundle.read(matches[0])
    try:
        sidecar = evidence_json_loads(raw.decode('utf-8-sig'))
    except (ValueError, UnicodeError, RecursionError):
        return dict(state='sidecar-invalid')
    if not isinstance(sidecar, dict) or sidecar.get('exportEntry') != 'logs.exportAll':
        return dict(state='sidecar-invalid')
    sidecar_op = export_operation_record(sidecar)
    legacy = sidecar_op['state'] == 'missing'
    view = dict(exportOperation=operation, sidecarSha256=hashlib.sha256(raw).hexdigest(),
                sidecarOperation='not-recorded' if legacy else sidecar_op['state'])
    if not legacy and (sidecar_op['state'] != 'reported-process-operation' or sidecar_op['reported'] != operation):
        return dict(view, state='sidecar-operation-mismatch')
    receipt = sidecar.get('edgeDrainAtExport')
    if not isinstance(receipt, dict):
        return dict(view, state='receipt-missing-or-invalid')
    if (receipt.get('status') != 'emission-attempted-no-sink-ack' or
            any(receipt.get(k) is not True for k in ('attempted', 'drained', 'emissionAttempted'))):
        return dict(view, state='emission-not-established')
    enabled = receipt.get('enabled')
    has_discarded = 'discardedOnConfig' in receipt
    discarded = receipt.get('discardedOnConfig')
    drain_id, event_count, last, overwritten, contention = (
        receipt.get(k) for k in ('drainId', 'events', 'lastEventSequence', 'overwritten', 'recorderContention'))
    if (not all(uint(v) for v in (drain_id, event_count, last, overwritten, contention)) or not drain_id or
            event_count > 256 or bool(event_count) != bool(last) or type(enabled) is not bool or
            (has_discarded and not uint(discarded)) or
            (not enabled and (event_count or overwritten or (has_discarded and discarded == 0)))):
        return dict(view, state='receipt-fields-invalid')
    view.update(drainId=drain_id, reportedEventArrayItems=event_count, diagnosticsEnabledAtDrain=enabled,
                receiptDiscardedOnConfig=discarded)
    candidates, unparsed = [], 0
    for member in FOCUS_FILES:
        selected = [i for i in infos if i.filename == member]
        if not selected:
            continue
        if len(selected) != 1 or selected[0].file_size > 16 * 1024**2:
            return dict(view, state='focus-member-ambiguous-or-over-budget')
        stream = io.BytesIO(bundle.read(selected[0]))
        offset = 0
        for number, raw in enumerate(stream, 1):
            start, offset = offset, offset + len(raw)
            try:
                if len(raw) > LONG_JSON_RECHECK_LINE_BYTES or not raw.endswith(b'\n'):
                    raise ValueError('row outside parse limits')
                row = evidence_json_loads(raw.decode('utf-8-sig' if not start else 'utf-8'))
            except (ValueError, UnicodeError, RecursionError):
                unparsed += 1
                continue
            if (not isinstance(row, dict) or row.get('event') != 'input-edge-window' or
                    not uint(row.get('drainId')) or row['drainId'] != drain_id or
                    not uint(row.get('writerEnvelopeSchema')) or row['writerEnvelopeSchema'] != 1 or
                    not uint(row.get('writerPid'), 1 << 32) or row['writerPid'] != operation['writerPid'] or
                    row.get('writerProcessCreation100ns') != operation['writerProcessCreation100ns']):
                continue
            if len(candidates) == 1:
                return dict(view, state='multiple-focus-rows-for-writer-drain')
            events, tick = row.get('events'), row.get('drainTick')
            tail = (events[-1].get('sequence') if isinstance(events[-1], dict) else None) if isinstance(events, list) and events else 0
            row_discarded = row.get('discardedOnConfig')
            repeat_fields = {}
            for name in ('coalescedRepeatDowns', 'coalescedRepeatDownsSinceRecorderStart'):
                value = row.get(name)
                repeat_fields[name] = (dict(state='not-recorded') if name not in row else
                                       dict(state='reported', count=value) if uint(value) else
                                       dict(state='invalid'))
            agrees = (uint(row.get('schemaVersion')) and row['schemaVersion'] == 1 and row.get('enabled') is enabled and
                      (not has_discarded or (uint(row_discarded) and row_discarded == discarded)) and
                      (enabled or (uint(row_discarded) and row_discarded > 0)) and
                      uint(tick) and tick >= int(operation['startedTickMs']) and
                      isinstance(events, list) and len(events) == event_count and uint(tail) and tail == last and
                      uint(row.get('overwrittenOldest')) and row['overwrittenOldest'] == overwritten and
                      uint(row.get('droppedContention')) and row['droppedContention'] == contention)
            candidates.append((agrees, dict(member=member, archiveEntryOccurrence=0, line=number,
                               byteOffset=start, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest()),
                               row_discarded if uint(row_discarded) else None, repeat_fields))
    view['focusRowsNotParsed'] = unparsed
    if not candidates:
        return dict(view, state='focus-row-not-found')
    agrees, locator, row_discarded, repeat_fields = candidates[0]
    state = ('focus-row-fields-disagree' if not agrees else 'legacy-candidate-only' if legacy else
             'matching-row-with-parse-gaps' if unparsed else 'matching-retained-reported-drain')
    return dict(view, state=state, focusRow=locator, focusRowDiscardedOnConfig=row_discarded,
                focusRowRepeatEvidence=repeat_fields)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--activity-lanes', action='store_true', help='also scan retained focus and legacy virtual activity rows')
    args = parser.parse_args()
    try:
        print(json.dumps(audit(args.archive, include_activity_lanes=args.activity_lanes), indent=2))
    except (ValueError, *ZIP_READ_ERRORS) as exc:
        parser.error(str(exc))


if __name__ == '__main__':
    main()
