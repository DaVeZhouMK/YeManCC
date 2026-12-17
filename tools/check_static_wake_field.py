"""Read static-wake receipts from ordinary YMCC export logs, without extraction."""
import argparse
from collections import Counter
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
import sys
from zipfile import BadZipFile, ZipFile

if __name__ == '__main__':
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).absolute().parent))

from sleep_field_retry_audit import (EXPORT_OPERATION_SCOPE, MAX_LINE_BYTES, MAX_ZIP_BYTES,
                                     NATIVE_IDENTITY_FIELDS, archive_source, bounded_hash,
                                     bind_candidate_receipt, build_comparison, candidate_native, load_json, member,
                                     collection_read_pacing, read_running_receipt, running_comparison, static_wake_work_timing, u64,
                                     verify_archive_unchanged)

EVENTS = frozenset(('static-wake-delay-armed', 'static-wake-delay-canceled',
                    'static-wake-auto-skipped', 'static-wake-auto-restore-start', 'static-wake-scan-start',
                    'static-wake-scan-result', 'static-wake-restore-result'))
STAGE_COUNTS = ('observeRead', 'prewriteRead', 'write', 'readback', 'readbackMismatch',
                'softwareSkippedAfterSnapshotFailure')
STOPS = ('none', 'journal-unavailable', 'journal-update-stopped', 'canceled-or-deadline')
MAX_LOCATORS = 128
MAX_WARNING_SAMPLES_PER_MEMBER = 4
SLEEP_FACT_MEMBERS = ('sleep-facts.log.previous', 'sleep-facts.log.prev',
                      'sleep-facts.log.1', 'sleep-facts.log')
CANCEL_REASONS = ('arm-delivery-unavailable', 'superseded-before-message', 'admission-retired',
                  'timer-unavailable', 'sleep-setting-off-or-exit', 'coordinator-gate-closed',
                  'kernel-power-506', 'setting-off', 'manual-operation')
ARM_TRIGGERS = ('startup', 'restore-completed', 'confirmed-wake-or-enable')
SCAN_TRIGGERS = ('manual', 'delayed-boot-or-confirmed-wake')
EVENT_TRIGGERS = {
    'static-wake-delay-armed': ARM_TRIGGERS,
    'static-wake-scan-start': SCAN_TRIGGERS,
    'static-wake-auto-restore-start': ('scan-prerequisite',),
    'static-wake-restore-result': ('automatic-scan-prerequisite',),
}
BLOCKED_BY_RESTORE = 'restore-pending: retry OFF before new scan'
JOURNAL_MEMBER = 'journal-v1.json'
JOURNAL_KINDS = ('software', 'devices', 'timers')
JOURNAL_STAGES = ('observed', 'applied', 'prepared', 'restore-prepared', 'retry-pending', 'restored',
                  'preexisting', 'external-change')
STATUS_ERROR_TAGS = {
    **{prefix + reason: reason
       for prefix in ('', 'read: ', 'prewrite-read: ', 'readback: ',
                      'restore-read: ', 'restore-prewrite-read: ', 'restore-readback: ')
       for reason in ('wake-armed-unrecognized-output', 'wake-armed-empty-output-unproven',
                      'wake-armed-embedded-nul', 'wake-armed-invalid-label-format', 'wake-armed-invalid-utf8',
                      'wake-armed-label-conversion-failed', 'wake-armed-label-not-in-inventory',
                      'wake-armed-numbered-label-base-known')},
    'power-admission-retired': 'power-admission-retired',
    'static-wake-operation-busy': 'operation-busy',
    'machine-journal-owner-lock-unavailable': 'machine-owner-lock-unavailable',
    'operation-deadline-180s': 'operation-deadline',
    'operation-canceled-or-deadline': 'operation-canceled-or-deadline',
    'restore-canceled-or-deadline': 'restore-canceled-or-deadline',
    'restore-read: device-name-or-instance-identity-changed': 'restore-device-identity-unconfirmed',
    'restore-prewrite-read: device-name-or-instance-identity-changed': 'restore-device-identity-unconfirmed',
    'restore-write: device-identity-ambiguous': 'restore-device-identity-unconfirmed',
    'restore-readback: device-name-or-instance-identity-changed': 'restore-device-identity-unconfirmed',
    **{f'{stage}: {reason}': f'restore-{reason}'
       for stage in ('restore-read', 'restore-prewrite-read', 'restore-write', 'restore-readback')
       for reason in ('device-label-not-found', 'device-label-not-unique', 'device-instance-id-mismatch',
                      'device-instance-present-original-label-missing')},
}
JOURNAL_SECURITY = re.compile(
    r'journal-(load|persist): journal-(directory|file)-'
    r'(?:security-read:([1-9][0-9]{0,9})|(security-rejected|owner-or-ACL-untrusted))'
)
JOURNAL_COMMIT = re.compile(r'journal-persist: journal-(commit|write|short-write|flush|replace)(?::([1-9][0-9]{0,9}))?')


def journal_commit(error):
    match = JOURNAL_COMMIT.fullmatch(error)
    if not match:
        return None
    stage, code = match.groups()
    if (code is not None and (int(code) > 0xffffffff or stage == 'short-write')
            or stage == 'commit' and code is None):
        return None
    result = dict(state='legacy-undifferentiated' if stage == 'commit' else stage)
    if code is not None:
        result['windowsError'] = int(code)
    return result


def journal_security(error):
    match = JOURNAL_SECURITY.fullmatch(error)
    if not match:
        return None
    operation, target, code, kind = match.groups()
    if code is not None and int(code) > 0xffffffff:
        return None
    state = ('read-failed' if code is not None else
             'rejected' if kind == 'security-rejected' else 'legacy-undifferentiated')
    result = dict(operation=operation, target=target, state=state)
    if code is not None:
        result['windowsError'] = int(code)
    return result


def exporter(manifest):
    fields = {}
    disputed = set()
    for line in manifest.decode('utf-8-sig').splitlines():
        key, sep, value = line.partition('=')
        if sep and key in ('processId', 'exportOperation'):
            if key in fields:
                raise ValueError('duplicated exporter identity field')
            fields[key] = value
        elif sep and key in NATIVE_IDENTITY_FIELDS:
            if key in fields:
                disputed.add(key)
            else:
                fields[key] = value
    operation = load_json(fields.get('exportOperation', '{}'))
    if not isinstance(operation, dict):
        raise ValueError('invalid export operation')
    pid = u64(operation.get('writerPid'))
    birth = u64(operation.get('writerProcessCreation100ns'), string=True)
    started = u64(operation.get('startedTickMs'), string=True)
    if (not pid or not birth or started is None or u64(fields.get('processId'), string=True) != pid
            or u64(operation.get('schema')) != 1 or operation.get('scope') != EXPORT_OPERATION_SCOPE):
        raise ValueError('export writer or start tick not qualified')
    return pid, birth, started, operation, fields, disputed


def stages(details):
    if 'restoreFailureStages' not in details:
        return dict(state='not-retained')
    row = details['restoreFailureStages']
    if (not isinstance(row, dict) or set(row) != {*STAGE_COUNTS, 'stop'} or
            any(u64(row[key]) is None for key in STAGE_COUNTS) or row['stop'] not in STOPS):
        return dict(state='invalid-or-unsupported')
    return dict(state='reported', values=row)


def operation_metrics(details, action):
    raw = details.get('operationEvidence')
    if not isinstance(raw, dict) or raw.get('action') != action:
        return None
    out = {}
    elapsed = u64(raw.get('elapsedMs'))
    if elapsed is not None and raw.get('elapsedScope') == 'operation-uptime;may-include-suspension;not-CPU-time':
        out['elapsedUptimeMs'] = elapsed
    timing = static_wake_work_timing(raw)
    if timing is not None:
        out['workTimingV1'] = timing
    snapshot = raw.get('softwareSnapshot')
    if isinstance(snapshot, dict) and snapshot.get('attemptScope') == (
            'loader-invocations-including-caller-validation;not-powercfg-process-count'):
        attempts = u64(snapshot.get('loadAttempts'))
        stopped = snapshot.get('stoppedOnGlobalFailure')
        if attempts is not None and type(stopped) is bool:
            out['softwareSnapshot'] = dict(loaderInvocations=attempts, stoppedOnGlobalFailure=stopped)
            if stopped:
                failure = snapshot.get('firstFailure')
                out['softwareSnapshot']['firstFailureTag'] = (
                    STATUS_ERROR_TAGS.get(failure, 'other-unclassified') if isinstance(failure, str)
                    else 'unqualified')
            elif attempts and 'firstFailure' not in snapshot:
                stop = snapshot.get('operationStop')
                if stop in ('operation-canceled', 'operation-deadline-180s'):
                    out['softwareSnapshot']['operationStop'] = stop
    pacing = collection_read_pacing(raw.get('collectionReadPacing'))
    if pacing is not None:
        out['collectionReadPacing'] = pacing
    return out or None


def journal_summary(archive, available):
    scope = ('persisted export member; not tied to a log operation or proof of current device state; '
             'not a restore operation delta or causal link')
    if JOURNAL_MEMBER not in available:
        return dict(state='not-retained', scope=scope)
    try:
        raw = member(archive, JOURNAL_MEMBER)
        doc = load_json(raw.decode('utf-8-sig'))
    except (ValueError, BadZipFile, RecursionError, RuntimeError, NotImplementedError):
        return dict(state='unqualified-member', scope=scope)
    result = dict(member=JOURNAL_MEMBER, bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest(), scope=scope)
    if (not isinstance(doc, dict) or u64(doc.get('schema')) != 1 or doc.get('owner') != 'ymcc.static-wake.v1'
            or type(doc.get('enabled')) is not bool or type(doc.get('scanInProgress')) is not bool
            or not isinstance(doc.get('entries'), list) or not isinstance(doc.get('scanErrors'), list)):
        return dict(result, state='unqualified-journal')
    owned_by_kind, owned_by_stage, unowned_restored_by_kind = Counter(), Counter(), Counter()
    pending = entry_errors = 0
    keys = set()
    for row in doc['entries']:
        if (not isinstance(row, dict) or not isinstance(row.get('key'), str) or not row['key']
                or row['key'] in keys or row.get('kind') not in JOURNAL_KINDS
                or row.get('stage') not in JOURNAL_STAGES or type(row.get('owned')) is not bool
                or not isinstance(row.get('error'), str)):
            return dict(result, state='unqualified-entry')
        keys.add(row['key'])
        entry_errors += bool(row['error'])
        if row['owned']:
            owned_by_kind[row['kind']] += 1
            owned_by_stage[row['stage']] += 1
            pending += not doc['enabled'] or row['stage'] != 'applied'
        elif row['stage'] == 'restored':
            unowned_restored_by_kind[row['kind']] += 1
    return dict(result, state='retained-summary', enabled=doc['enabled'], scanInProgress=doc['scanInProgress'],
                lastScanEpoch=u64(doc.get('lastScanEpoch')), totalEntries=len(keys), ownedByKind=dict(owned_by_kind),
                ownedByStage=dict(owned_by_stage), restorePendingByJournalRule=pending,
                unownedRestoredByKindV1=dict(unowned_restored_by_kind),
                entriesWithRetainedError=entry_errors, retainedScanErrorRecords=len(doc['scanErrors']))


def row_locator(digest, name, index, offset, raw):
    return dict(archiveSha256=digest, member=name, archiveEntryOccurrence=0, line=index + 1,
                byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest(),
                spanIncludesLf=raw.endswith(b'\n'))


def restore_scan_sequences(observations, *, incomplete):
    """Report ordered receipts, not a causal join (these facts have no shared operation ID)."""
    if incomplete:
        return dict(state='insufficient-log-coverage', sequences=[])
    events = ('static-wake-auto-restore-start', 'static-wake-restore-result',
              'static-wake-delay-armed', 'static-wake-scan-start', 'static-wake-scan-result')
    sequences = []
    for i in range(len(observations) - len(events) + 1):
        rows = observations[i:i + len(events)]
        if tuple(row['event'] for row in rows) != events:
            continue
        begin, restore, arm, scan, result = rows
        generation = begin.get('generation')
        ordinal_field = 'restorePrerequisiteOrdinal'
        ordinal = begin.get(ordinal_field)
        tagged = ordinal_field in begin or ordinal_field in restore
        if tagged and (not ordinal or restore.get(ordinal_field) != ordinal):
            continue
        ticks = [row['observedTickMs'] for row in rows]
        if (not generation or arm.get('generation') != generation or scan.get('generation') != generation or
                restore.get('generation', generation) != generation or result.get('generation', generation) != generation or
                None in ticks or ticks != sorted(ticks) or
                begin.get('trigger') != 'scan-prerequisite' or not begin.get('restorePendingAtStart') or
                restore.get('trigger') != 'automatic-scan-prerequisite' or restore.get('ok') is not True or
                restore.get('statusCounts', {}).get('restorePending') != 0 or
                arm.get('trigger') != 'restore-completed' or not arm.get('delayMs') or
                scan.get('trigger') != 'delayed-boot-or-confirmed-wake' or type(result.get('ok')) is not bool):
            continue
        sequences.append(dict(generation=generation, scanReportedOk=result['ok'],
                              armedDelayMs=arm['delayMs'], observedArmToScanMs=ticks[3] - ticks[2],
                              locators=[row['locator'] for row in rows],
                              **({ordinal_field: ordinal} if tagged else {})))
    return dict(state='ordered-receipts-observed' if sequences else 'not-observed', sequences=sequences)


def skipped_prerequisite_sequences(observations, *, incomplete, retired=False):
    scope = 'same-writer retained receipts; legacy ordering or matching prerequisite ordinal; not a verified restoration count'
    if incomplete:
        return dict(state='insufficient-log-coverage', scope=scope, sequences=[])
    sequences = []
    events = ('static-wake-auto-restore-start', 'static-wake-restore-result', 'static-wake-auto-skipped')
    for begin, result, skip in zip(observations, observations[1:], observations[2:]):
        rows = (begin, result, skip)
        if tuple(row['event'] for row in rows) != events:
            continue
        generation = begin.get('generation')
        ticks = [row['observedTickMs'] for row in rows]
        at_start = begin.get('restorePendingAtStart')
        at_result = result.get('statusCounts', {}).get('restorePending')
        ordinal_field = 'restorePrerequisiteOrdinal'
        ordinal = begin.get(ordinal_field)
        tagged = any(ordinal_field in row for row in rows)
        if tagged and (not ordinal or any(row.get(ordinal_field) != ordinal for row in rows)):
            continue
        reported_ok = result.get('ok')
        reason = 'restore-prerequisite-retired' if retired else 'restore-prerequisite-failed'
        if (generation is None or skip.get('generation') != generation or
                result.get('generation', generation) != generation or None in ticks or ticks != sorted(ticks) or
                begin.get('trigger') != 'scan-prerequisite' or not at_start or at_result is None or
                result.get('trigger') != 'automatic-scan-prerequisite' or
                skip.get('reason') != reason or skip.get('retry') is not False):
            continue
        if retired:
            if type(reported_ok) is not bool or skip.get('restoreReportedOk') is not reported_ok:
                continue
        elif reported_ok is not False or skip.get('restoreReportedOk', False) is not False:
            continue
        sequences.append(dict(generation=generation, reportedPendingAtStart=at_start,
                              reportedPendingAtResult=at_result,
                              observedStartToResultMs=ticks[1] - ticks[0],
                              locators=[row['locator'] for row in rows],
                              **({'restoreReportedOk': reported_ok} if retired else {}),
                              **({ordinal_field: ordinal} if tagged else {})))
    return dict(state='ordered-receipts-observed' if sequences else 'not-observed', scope=scope, sequences=sequences)


def audit(path, *, candidate_path=None, candidate_receipt_path=None, include_journal=False):
    if candidate_receipt_path is not None and candidate_path is None:
        raise ValueError('candidate receipt requires candidate ZIP')
    candidate = candidate_native(candidate_path) if candidate_path is not None else None
    binding = bind_candidate_receipt(candidate, candidate_receipt_path) if candidate_receipt_path is not None else None
    build = None
    counts = Counter()
    event_counts = {scope: Counter() for scope in ('same-writer', 'other-writer', 'unknown-writer')}
    restore_blocked = dict.fromkeys(event_counts, 0)
    observations = []
    warnings = []
    active = SLEEP_FACT_MEMBERS[-1]
    with archive_source(path) as source:
        source.seek(0)
        size, digest, _ = bounded_hash(source, MAX_ZIP_BYTES)
        source.seek(0)
        with ZipFile(source) as archive:
            pid, birth, started, operation, fields, disputed = exporter(member(archive, 'YeManCC-export-manifest.txt'))
            if candidate is not None:
                build = build_comparison(fields, disputed, candidate)
                if binding is not None:
                    build['candidateVerification'] = binding
                running = running_comparison(read_running_receipt(archive), operation, pid, birth, candidate)
                build['runningMarker'] = running
                build['candidateBuildIdentitiesMatch'] = (build['state'] == 'EXPORT_DISK_MATCH' and
                                                          running['state'] == 'RUNNING_MARKER_MATCH')
            available = {entry.filename for entry in archive.infolist()}
            journal = journal_summary(archive, available) if include_journal else None
            for name in SLEEP_FACT_MEMBERS:
                if name not in available:
                    continue
                data = member(archive, name)
                offset = 0
                rejected = Counter()
                samples = []
                for index, raw in enumerate(BytesIO(data)):
                    ref_offset, offset = offset, offset + len(raw)
                    counts['retainedRows'] += 1
                    reason = None
                    if len(raw) > MAX_LINE_BYTES:
                        reason = 'oversized-row'
                    elif not raw.endswith(b'\n'):
                        reason = 'unterminated-row'
                    else:
                        try:
                            row = load_json(raw.decode('utf-8-sig' if index == 0 else 'utf-8'))
                            if not isinstance(row, dict) or not isinstance(row.get('event'), str):
                                reason = 'invalid-json-or-shape'
                        except UnicodeDecodeError:
                            reason = 'invalid-utf8-row'
                        except (ValueError, RecursionError):
                            reason = 'invalid-json-or-shape'
                    if reason is not None:
                        counts['unqualifiedRows'] += 1
                        rejected[reason] += 1
                        if reason != 'oversized-row' and len(samples) < MAX_WARNING_SAMPLES_PER_MEMBER:
                            samples.append(dict(reason=reason, locator=row_locator(digest, name, index, ref_offset, raw)))
                        continue
                    identity = (u64(row.get('writerPid')), u64(row.get('writerProcessCreation100ns'), string=True))
                    scope = ('unknown-writer' if not all(identity) else
                             'same-writer' if identity == (pid, birth) else 'other-writer')
                    counts[scope] += 1
                    event = row['event']
                    if event not in EVENTS:
                        continue
                    event_counts[scope][event] += 1
                    details = row.get('details')
                    status = details.get('status') if isinstance(details, dict) else None
                    blocked = (event == 'static-wake-scan-result' and isinstance(status, dict) and
                               details.get('ok') is False and status.get('lastError') == BLOCKED_BY_RESTORE)
                    if blocked:
                        restore_blocked[scope] += 1
                    if scope != 'same-writer' or len(observations) >= MAX_LOCATORS:
                        continue
                    tick = u64(row.get('observedTickMs'))
                    out = dict(event=event, observedTickMs=tick,
                               relativeToExportStartMs=None if tick is None else tick - started,
                               locator=row_locator(digest, name, index, ref_offset, raw))
                    if isinstance(details, dict):
                        if ('restorePrerequisiteOrdinal' in details and event in (
                                'static-wake-auto-restore-start', 'static-wake-restore-result', 'static-wake-auto-skipped')):
                            out['restorePrerequisiteOrdinal'] = u64(details['restorePrerequisiteOrdinal'])
                        if 'generation' in details:
                            out['generation'] = u64(details['generation'])
                        trigger = details.get('trigger')
                        if trigger in EVENT_TRIGGERS.get(event, ()):
                            out['trigger'] = trigger
                        if event == 'static-wake-auto-restore-start':
                            pending = u64(details.get('restorePending'))
                            if pending is not None:
                                out['restorePendingAtStart'] = pending
                        if event in ('static-wake-delay-canceled', 'static-wake-auto-skipped'):
                            reasons = (CANCEL_REASONS if event == 'static-wake-delay-canceled' else
                                       ('worker-unavailable', 'worker-admission-retired',
                                        'restore-prerequisite-failed', 'restore-prerequisite-retired'))
                            reason = details.get('reason')
                            out['reason'] = reason if reason in reasons else None
                        if event == 'static-wake-delay-canceled' and out['reason'] == 'admission-retired':
                            timing = details.get('timerAdmission')
                            if isinstance(timing, dict) and timing.get('clock') == 'windows-boot-tick-ms':
                                ticks = ('dueTickMs', 'checkedTickMs', 'armedGeneration',
                                         'armedSuspendSerial', 'armedNotificationSequence')
                                flags = ('scopeCurrentAtCheck', 'continuationPresent', 'revocationObserved')
                                values = {key: u64(timing.get(key)) for key in ticks}
                                if (None not in values.values() and values['dueTickMs'] > 0 and
                                        values['armedGeneration'] > 0 and
                                        tick is not None and 0 < values['checkedTickMs'] <= tick and
                                        all(type(timing.get(key)) is bool for key in flags) and
                                        (timing['continuationPresent'] or not timing['revocationObserved']) and
                                        (not timing['scopeCurrentAtCheck'] or not timing['continuationPresent'] or
                                         timing['revocationObserved'])):
                                    out['timerAdmission'] = dict(
                                        clock=timing['clock'], **values, **{key: timing[key] for key in flags},
                                        checkedMinusDueMs=values['checkedTickMs'] - values['dueTickMs'])
                        if event == 'static-wake-auto-skipped' and type(details.get('retry')) is bool:
                            out['retry'] = details['retry']
                        if (event == 'static-wake-auto-skipped' and out['reason'] == 'worker-admission-retired' and
                                details.get('stage') in ('before-status-read', 'after-status-read')):
                            out['stage'] = details['stage']
                        if (event == 'static-wake-auto-skipped' and
                                out['reason'] in ('restore-prerequisite-failed', 'restore-prerequisite-retired') and
                                type(details.get('restoreReportedOk')) is bool):
                            out['restoreReportedOk'] = details['restoreReportedOk']
                        if event == 'static-wake-delay-armed':
                            delay = u64(details.get('delayMs'))
                            out['delayMs'] = delay
                            if tick is not None and delay is not None and tick <= started:
                                out['remainingDelayAtExportStartFromObservedTickMs'] = max(0, delay - (started - tick))
                        if type(details.get('ok')) is bool:
                            out['ok'] = details['ok']
                        if event in ('static-wake-scan-result', 'static-wake-restore-result'):
                            action = 'scan' if event == 'static-wake-scan-result' else 'restore'
                            if (metrics := operation_metrics(details, action)) is not None:
                                out['reportedOperationMetricsV1'] = metrics
                        status = details.get('status')
                        if isinstance(status, dict):
                            out['statusCounts'] = {key: value for key in ('failed', 'restorePending')
                                                   if (value := u64(status.get(key))) is not None}
                            if status.get('phase') in ('idle', 'partial', 'applied', 'restore-pending'):
                                out['statusPhase'] = status['phase']
                            error = status.get('lastError')
                            if (event in ('static-wake-scan-result', 'static-wake-restore-result') and
                                    details.get('ok') is False and isinstance(error, str)):
                                tag = STATUS_ERROR_TAGS.get(error)
                                if error.startswith('static-wake-exception: '):
                                    tag = 'execution-exception'
                                if tag is not None:
                                    # A status error can outlive its original operation.
                                    out['reportedStatusErrorTag'] = tag
                                security = journal_security(error)
                                if security is not None:
                                    out['reportedJournalSecurity'] = security
                                commit = journal_commit(error)
                                if commit is not None:
                                    out['reportedJournalCommit'] = commit
                            if blocked:
                                out['reportedScanBlocker'] = 'restore-pending'
                    if event == 'static-wake-restore-result':
                        out['restoreFailureStages'] = stages(details) if isinstance(details, dict) else dict(state='details-invalid')
                    observations.append(out)
                if rejected:
                    bad_rows = sum(rejected.values())
                    warnings.append(dict(member=name, rows=bad_rows, reasons=dict(rejected),
                                         samples=samples, rowsWithoutSample=bad_rows - len(samples)))
        verify_archive_unchanged(source, size, digest, 'source')
    not_listed = sum(event_counts['same-writer'].values()) - len(observations)
    incomplete = bool(not_listed or warnings or event_counts['unknown-writer'])
    failed_prerequisite = skipped_prerequisite_sequences(observations, incomplete=incomplete)
    retired_prerequisite = skipped_prerequisite_sequences(observations, incomplete=incomplete, retired=True)
    screening = dict(state='not-established',
                     scope='retained same-writer receipts only; not final scan or shielding outcome')
    if failed_prerequisite['state'] == 'ordered-receipts-observed':
        screening['state'] = 'restore-prerequisite-skip-observed'
    elif retired_prerequisite['state'] == 'ordered-receipts-observed':
        screening['state'] = 'restore-prerequisite-retirement-observed'
    elif not incomplete and active in available and len(observations) == 1:
        only = observations[0]
        remaining = only.get('remainingDelayAtExportStartFromObservedTickMs', 0)
        if only['event'] == 'static-wake-delay-armed' and only.get('trigger') == 'startup' and remaining > 0:
            screening.update(state='export-started-during-observed-startup-delay',
                             remainingAtExportStartMs=remaining, locator=only['locator'])
    elif not incomplete and active in available and len(observations) == 3:
        arm, scan, result = observations
        generation = arm.get('generation')
        ticks = [row['observedTickMs'] for row in observations]
        delay = arm.get('delayMs')
        if (arm['event'] == 'static-wake-delay-armed' and arm.get('trigger') == 'startup' and
                scan['event'] == 'static-wake-scan-start' and scan.get('trigger') == 'delayed-boot-or-confirmed-wake' and
                result['event'] == 'static-wake-scan-result' and type(result.get('ok')) is bool and
                generation and scan.get('generation') == result.get('generation') == generation and
                None not in ticks and ticks == sorted(ticks) and delay and ticks[1] - ticks[0] >= delay):
            screening.update(state='startup-scan-result-observed', generation=generation,
                             scanReportedOk=result['ok'], observedArmToScanMs=ticks[1] - ticks[0],
                             locators=[row['locator'] for row in observations])
    return dict(schemaVersion=1, archiveSha256=digest, archiveSizeBytes=size,
                scope='ordinary retained root facts; no build, full chronology or physical outcome claim',
                writerPid=pid, writerProcessCreation100ns=str(birth), exportStartedTickMs=started,
                availableMembers=[name for name in SLEEP_FACT_MEMBERS if name in available],
                activeMemberPresent=active in available, rowCounts=dict(counts),
                eventCounts=event_counts, scanResultsBlockedByRestore=restore_blocked, sameWriterObservations=observations,
                sameWriterObservationsNotListed=not_listed,
                sameWriterRestoreScanSequencesV1=restore_scan_sequences(observations, incomplete=incomplete),
                sameWriterFailedPrerequisiteSequencesV1=failed_prerequisite,
                sameWriterRetiredPrerequisiteSequencesV1=retired_prerequisite,
                sameWriterStartupScreeningV1=screening,
                **({'lowParseWarningsV1': warnings} if warnings else {}),
                **({'buildComparisonV1': build} if build is not None else {}),
                **({'journalSnapshotV1': journal} if journal is not None else {}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--zip', type=Path, required=True)
    parser.add_argument('--candidate', type=Path, help='compare the field export with this original test package ZIP')
    parser.add_argument('--candidate-receipt', type=Path, help='require the ZIP to match this local TestExport receipt')
    parser.add_argument('--include-journal', action='store_true', help='summarize the root persisted journal without exposing targets')
    args = parser.parse_args()
    try:
        print(json.dumps(audit(args.zip, candidate_path=args.candidate,
                               candidate_receipt_path=args.candidate_receipt, include_journal=args.include_journal), indent=2))
    except (ValueError, OSError, BadZipFile, RuntimeError, NotImplementedError, RecursionError) as error:
        parser.exit(1, f'Archive unqualified: {error}\n')


if __name__ == '__main__':
    main()
