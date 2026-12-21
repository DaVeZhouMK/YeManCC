"""Measure retained root log bytes in one export or growth between same-writer exports."""
import argparse
from collections import Counter
from contextlib import ExitStack, contextmanager
from datetime import datetime, timezone
import hashlib
import io
import json
import os
from pathlib import Path
import re
from zipfile import ZipFile

from ai_log_reader import (FAN_POWER_ENVELOPE_EVENTS, FAN_RUNTIME_ENVELOPE_DEFAULTS, MAX_MEMBERS, ZIP_READ_ERRORS,
                           _reader_manifest_export_operation, _reported_writer_bucket, canonical_name,
                           common_hid_read_encoding_state, evidence_json_loads, fan_runtime_envelope_projection,
                           export_operation_record, virtual_journal_writer_copies, virtual_step_producer_copies)
from log_lane_audit import (COLD_RETURN_COPY_STAGES, FAN_WAKE_CURVE_RECEIPT, FAN_WAKE_CURVE_ROOT_MEMBER,
                            NATIVE_DETAIL_ROOT_MEMBER, NATIVE_LOW_ROOT_MEMBER,
                            SNAPSHOT_WRITER_BOUNDARIES,
                            ForegroundRefreshAttemptVolume, archive_attempt_context_record, buffered_native_sink_evidence,
                            SYSTEM_XINPUT_READBACK, VIRTUAL_PERIODIC_EVENTS, copy_observation_evidence, cost_compaction_member_evidence,
                            domain_writer_envelope_record, fan_background_submitted_mode, fan_wake_curve_receipt_evidence, frontend_detail_export_members,
                            input_host_exit_record, msi_cost_budget_evidence, msi_cost_deferred_window_identity, native_foreground_lane_state,
                            system_xinput_readback_selection, virtual_sampling_wrong_lane,
                            _selected_physical_row_locations)

MEMBER_LIMIT = 64 * 1024**2
MEMBER_READ_ERRORS = (*ZIP_READ_ERRORS, NotImplementedError)
COST_BUDGET_MEMBER = re.compile(r'input-host-cost\.log(?:\.(?:prev|previous|[0-9]+))?')
FAN_RUNTIME_ROTATION = re.compile(r'yeman-fan-host-runtime\.([1-9][0-9]{0,9})\.log')
FAN_RUNTIME_ROTATION_LIMIT = 3
STEAM_SLEEP_FACT_MEMBERS = tuple('sleep-facts.log' + suffix for suffix in ('', '.1', '.prev', '.previous'))
TDP_RESUME_MEMBERS = tuple(base + suffix for base in ('tdp.log', 'tdp-detail.log')
                           for suffix in ('', '.1', '.prev', '.previous'))
TDP_RESUME_EVENTS = frozenset(('tdp.request', 'tdp.helper-start', 'tdp.helper-result', 'tdp.completed',
                               'tdp.failed', 'tdp.skipped', 'tdp.unverified', 'tdp.lifecycle'))
TDP_RESUME_STEPS = frozenset(('power-write-gate', 'config-saved', 'daemon-write-receipt', 'completion-currentness'))
STEAM_SLEEP_RECEIPTS = {'sleep-steam-input-resume-result': 'requestDispatched',
                        'sleep-recovery-automatic-result': 'feedbackSaved'}
EVENT = re.compile(r'[A-Za-z0-9_.:-]{1,100}')
FAN_GUID_N = re.compile(r'[0-9a-f]{32}')
FAN_INSTANCE_LIMIT = 128
FAN_IDENTITY_SCOPE = 'assemblyMvid=load-time; assemblyFileSha256/payload*=startup-disk'
FAN_UTC_STAMP = re.compile(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,7})?(?:Z|\+00:00)')
FAN_WINDOW_EVENTS = frozenset(('hc-operation.timeout', 'hc.timeout-returned-retired', 'power.fault-locked',
    'oem.power-boundary', 'oem.power-boundary-summary', 'oem.power-boundary-sample', 'oem.power-hook-unavailable',
    'power.remote-resource-settlement', 'power.suspend-preclose-release-decision', 'api.request-failure',
    'host.instance-started', 'host.exit-forced', 'host.identity', 'hc-operation.begin', 'hc-operation.return',
    'api.request-success', 'host.runtime-sample'))
FAN_STATE_EVENTS = frozenset(('api.response', 'api.request-failure', 'api.transport-failure'))
FAN_STATE_SOURCES = {
    'page-telemetry': 'page-poll',
    'background-recovery': 'boundary-poll',
    'close-cleanup-poll': 'boundary-poll',
    'close-safety-poll': 'boundary-poll',
    'on-demand': 'explicit-read',
    'session-resync': 'explicit-read',
    'recovery-admission': 'explicit-read',
    'startup-readback': 'explicit-read',
    'release-readback': 'explicit-read',
    'reattach-readback': 'explicit-read',
    'resume-readback': 'explicit-read',
    'close-readback': 'explicit-read',
}
VIRTUAL_TRANSITIONS = frozenset(('input-signal-activity', 'focus-shortcut-input', 'hidhide-cli-writer',
                                 'input-host-late-hide-decision', 'hidhide.unplugged-unhide'))
VIRTUAL_WINDOW_EVIDENCE_EVENT_LIMIT = 64
COMMON_HID_EVENT = 'gamepad-common-hid-observation'
# Discovery, confirmation and consequential outcomes only; not periodic probes.
RECOVERY_TARGET_EVENTS = frozenset((
    'service-started', 'target-exited', 'confirmation-start', 'confirmation-passed',
    'confirmation-deferred-sleep', 'unresponsive-confirmed', 'recovery-observation',
    'restart-skipped-intentional-exit', 'recovery-blocked-state-unavailable',
    'recovery-cancelled-lifecycle-settled', 'restart-attempt', 'restart-result',
    'recovery-termination-deferred', 'recovery-restart-blocked-owner',
    'recovery-restart-blocked-process-alive', 'recovery-restart-owner-timeout',
    'recovery-restart-allowed', 'recovery-restart-started', 'recovery-ui-stall-confirmed',
))
HOST_COST_EVENTS = frozenset(('host-cost-window', 'usbip-transport-lifecycle', 'cost-window-summary',
                              'cost-window-failed', 'cost-record-omitted', 'log-retention-begin', 'log-retention-end'))
USBIP_LIFECYCLE_PHASES = ('target-created', 'release-before-neutral', 'controller-dispose-finished')
FOREGROUND_EVENTS = frozenset(('native-foreground-isolation', 'msi-native-foreground-isolation'))
GPD_MOUSE_RETURN_PHASES = frozenset(('config-cycle-accepted', 'config-returned', 'restore-refresh-unverified'))
GPD_MOUSE_RETURN_BLOCKERS = frozenset(('return-inventory-incomplete', 'return-no-admitted-target',
                                     'return-no-admitted-xusb', 'return-target-limit-exceeded'))
FIELD_NATIVE_EVENTS = FOREGROUND_EVENTS | frozenset(('domain-log-gate', 'input-host-cold-return',
    'input-host-switch-execution', 'input-host-switch-verification', 'input-host-command-result',
    'input-host-late-hide-decision', 'hidhide-cli-writer', 'hidhide.unplugged-unhide',
    'display-topology-request-result', 'rtss-stop-request-result'))
DISPLAY_TOPOLOGY_STAGES = frozenset(('invalid-request', 'power-refused-before-submit',
    'receipt-retired-after-submit', 'os-rejected', 'os-accepted-no-readback'))
RTSS_STOP_OK = frozenset(('stopped', 'already-stopped'))
SNAPSHOT_PRIORITY_EVENTS = VIRTUAL_PERIODIC_EVENTS | VIRTUAL_TRANSITIONS | HOST_COST_EVENTS | frozenset((
    'domain-log-gate', 'input-host-cold-return', 'input-host-switch-execution', 'input-host-switch-verification',
    'input-host-command-result', 'oem.power-boundary', 'power.remote-resource-settlement',
    'power.suspend-preclose-release-decision', 'power.resume-placeholder-lease-created',
    'power.resume-placeholder-lease-revoked'))
COMMON_HID_REASONS = ('unobserved', 'original-source-not-applicable', 'physical-context-unavailable',
                      'session-inactive', 'awaiting-qualified-current-hid', 'original-source-retained', 'selected')


def _common_hid_group(row, writer_bucket):
    state = common_hid_read_encoding_state(row)
    kind = (row['observationKind'] if state in ('restored', 'restored-with-registration-v1',
            'restored-with-eligibility-v1', 'restored-with-eligibility-v1-and-registration-v1') else
            'unsupported-encoding' if state else
            'unmarked-kind' if 'observationKind' in row else 'legacy-kind-unreported')
    reason = row.get('reason')
    return kind, reason if reason in COMMON_HID_REASONS else 'reason-unreported-or-unrecognized', writer_bucket


def _fan_state_group(row, event, writer_bucket):
    if event not in FAN_STATE_EVENTS:
        return None
    details = row.get('details')
    if not isinstance(details, dict) or (details.get('method'), details.get('path')) != ('GET', '/api/state'):
        return None
    source = details.get('diagnosticSource')
    if 'diagnosticSource' not in details:
        source = 'source-not-reported'
    elif not isinstance(source, str) or source not in FAN_STATE_SOURCES:
        source = 'source-unrecognized'
    return event, source, writer_bucket


def _recovery_target_group(row, writer, *, include_window_context=False):
    event = row.get('event')
    if not isinstance(event, str) or (event not in RECOVERY_TARGET_EVENTS and not (
            include_window_context and (event in ('exit-intent-probe','service-exited') or
                                        (event == 'recovery-deferred-lifecycle' and
                                         row.get('beat') in ('start','window-exceeded'))))):
        return None
    fields = ('targetPid', 'targetProcessCreation100ns')
    pid, birth = (row.get(field) for field in fields)
    if not any(field in row for field in fields):
        state = 'target-not-reported'
    elif not all(field in row for field in fields) or type(pid) is not int or not 0 < pid < 1 << 32:
        state = 'target-identity-invalid'
    elif birth is None:
        state = 'target-birth-unavailable'
    else:
        state = {'writer-unresolved': 'target-identity-invalid', 'export-writer-unresolved': 'export-writer-unresolved',
                 'export-writer': 'target-is-export-writer', 'other-writer': 'target-other-pid',
                 'same-pid-other-birth': 'target-same-pid-other-birth'}[_reported_writer_bucket(pid, birth, writer)]
    return event, state


def _fan_fault_envelope_group(row):
    event = row.get('eventName')
    if not isinstance(event, str) or event not in FAN_POWER_ENVELOPE_EVENTS:
        return None
    projection = fan_runtime_envelope_projection(row)
    if projection is not None:
        state = projection['state']
    elif (type(row.get('schemaVersion')) is not int or row['schemaVersion'] != 2 or
          type(row.get('diagnosticSchemaVersion')) is not int or row['diagnosticSchemaVersion'] != 1):
        state = 'legacy-schema-unqualified'
    else:
        detail = row.get('details')
        state = ('legacy-exact-defaults' if isinstance(detail, dict) and
                 all(row.get(key) == 'not-observed' and detail.get(key, 'not-observed') == 'not-observed'
                     for key in FAN_RUNTIME_ENVELOPE_DEFAULTS) else 'legacy-kept-inline')
    return event, state


def _fan_instance_key(row):
    if not isinstance(row, dict):
        return None
    pid, instance = row.get('processId'), row.get('hostInstanceId')
    if (type(pid) is int and 0 < pid < 1 << 32 and isinstance(instance, str) and
            FAN_GUID_N.fullmatch(instance) and instance != '0' * 32 and
            row.get('runId') == f'fan-host:{pid}:{instance}'):
        return pid, instance
    return None


def _fan_reported_mvid(row):
    detail = row.get('details')
    if not isinstance(detail, dict):
        return None
    if row['eventName'] == 'host.instance-started':
        mvid = detail.get('loadedHostMvidGuidBytesHexV1')
    else:
        mvid = detail.get('assemblyMvid') if detail.get('evidenceScope') == FAN_IDENTITY_SCOPE else None
    return (mvid if isinstance(mvid, str) and FAN_GUID_N.fullmatch(mvid) and mvid != '0' * 32
            else None)


def _fan_reported_epoch_ms(row):
    stamp = row.get('timestampUtc')
    if (not isinstance(stamp, str) or not FAN_UTC_STAMP.fullmatch(stamp) or
            row.get('atUtc') != stamp or _fan_instance_key(row) is None):
        return None
    try:
        elapsed = datetime.fromisoformat(stamp) - datetime(1970, 1, 1, tzinfo=timezone.utc)
    except ValueError:
        return None
    t = (elapsed.days * 86400 + elapsed.seconds) * 1000 + elapsed.microseconds // 1000
    return t if t > 0 else None


def _time_window_group(t, window):
    lower, upper = window
    return ('before-window' if t < lower else 'in-window' if t < upper else 'at-or-after-window')


def fan_instance_identity_evidence(volumes):
    """Join already measured volumes from one verified archive, never sum volume rows."""
    instances = {}
    members = []
    for volume in volumes:
        member = volume.get('fanHostInstanceVolumeV1')
        if member is None:
            continue
        members.append(dict(member=volume['member'], rowsWithoutQualifiedInstance=member['rowsWithoutQualifiedInstance'],
                            rowsBeyondInstanceLimit=member['rowsBeyondInstanceLimit']))
        for group in member['groups']:
            key = group['processId'], group['hostInstanceId']
            instances.setdefault(key, []).append(dict(member=volume['member'], rows=group['rows'],
                                                      bytes=group['bytes'], identityExamples=group['identityExamples']))
    groups = []
    for (pid, instance), observations in sorted(instances.items()):
        mvids = {row['reportedMvidGuidBytesHex'] for member in observations for row in member['identityExamples']}
        valid = mvids - {None}
        state = ('conflicting-startup-mvids' if len(valid) > 1 else
                 'startup-identity-unqualified' if None in mvids else
                 'same-instance-reported-mvid' if valid else 'startup-identity-not-retained-in-selected-volumes')
        groups.append(dict(processId=pid, hostInstanceId=instance, identityState=state, members=observations,
                           reportedMvidGuidBytesHex=next(iter(valid)) if state == 'same-instance-reported-mvid' else None))
    return dict(scope='Complete lines of selected members in this ZIP only; exact self-reported PID, instance and run ID. '
                      'MVID is not a file SHA, package match, gate observation or proof of complete history. '
                      'Missing, unscanned or capped volumes can hide receipts; no cross-member totals.',
                members=members, groups=groups)


FAN_BOUNDARY_EVENTS = frozenset(('oem.power-boundary', 'oem.power-boundary-sample',
                                 'oem.power-boundary-summary', 'oem.power-hook-unavailable'))


def _fan_started_timeout_qualified(details):
    seconds, phase = details.get('timeoutSeconds'), details.get('phase')
    return (type(seconds) is int and seconds == 15 and
            (phase is None or isinstance(phase, str) and bool(phase)))


def _fan_timeout_group(row):
    event = row.get('eventName')
    details = row.get('details')
    details = details if isinstance(details, dict) else {}
    if event == 'hc.timeout-returned-retired':
        return event, 'reported-retired-return', ''
    if event == 'api.request-failure' and details.get('code') == 'HC_OPERATION_TIMEOUT':
        return event, 'api-error-not-start-evidence', ''
    if event == 'hc-operation.timeout':
        state = ('started-call-budget-exceeded' if _fan_started_timeout_qualified(details)
                 else 'unqualified-timeout')
    elif event == 'hc-operation.return' and details.get('timedOut') is True:
        state = 'return-reports-timeout'
    else:
        return None
    operation = details.get('operation')
    if (not isinstance(operation, str) or not EVENT.fullmatch(operation) or
            ('operation' in row and row['operation'] != operation)):
        return event, 'unqualified-operation', ''
    return event, state, operation


def _fan_heartbeat_group(row):
    event = row.get('eventName')
    if event not in ('hc-operation.begin', 'hc-operation.return', 'hc-operation.timeout'):
        return None
    details = row.get('details')
    details = details if isinstance(details, dict) else {}
    operation = 'heartbeat-session-verify'
    if operation not in (details.get('operation'), row.get('operation')):
        return None
    marker = 'runtimeEnvelopeDefaultsV1' in row
    restored = marker and (fan_runtime_envelope_projection(row) or {}).get('state') == 'restored'
    encoding = 'restored' if restored else 'unqualified-marker' if marker else 'unmarked'
    if (details.get('operation') != operation or
            ('operation' in row and row['operation'] != operation)):
        return event, 'unqualified-operation', encoding
    if event == 'hc-operation.begin':
        return event, 'begin', encoding
    if event == 'hc-operation.timeout':
        return event, ('started-call-budget-exceeded' if _fan_started_timeout_qualified(details)
                       else 'unqualified-timeout'), encoding
    timed_out, error = details.get('timedOut'), details.get('error')
    if timed_out is True:
        outcome = 'reported-timeout'
    elif isinstance(error, str) and error:
        outcome = 'reported-error'
    elif timed_out is False and error is None:
        outcome = 'no-timeout-no-error-reported'
    else:
        outcome = 'unqualified-return'
    return event, outcome, encoding


def _fan_boundary_group(row, fault_lane):
    event = row.get('eventName')
    if not isinstance(event, str) or event not in FAN_BOUNDARY_EVENTS:
        return None
    details = row.get('details')
    details = details if isinstance(details, dict) else {}
    if event == 'oem.power-boundary-summary':
        count = details.get('repeatCount')
        phase = ('reported-32-boundary-summary' if type(count) is int and 32 <= count < 1 << 31 and count % 32 == 0 and
                 details.get('evidenceScope') == 'repeated-Host-boundaries-only-not-WMI-or-physical-success'
                 else 'unqualified-summary')
    elif event == 'oem.power-hook-unavailable':
        phase = 'hook-status'
    else:
        state = details.get('state')
        phase = state if state in ('entered', 'scope-ended') else 'unrecognized-phase'
    route = ('sample-in-fault-ledger' if fault_lane and event == 'oem.power-boundary-sample' else
             'gated-sample' if event == 'oem.power-boundary-sample' else
             'gate-free-ledger' if fault_lane else 'runtime-copy-or-unpaired')
    return event, route, phase


def _check_members(members):
    if not 1 <= len(members) <= 8 or len(set(members)) != len(members) or any(
            not re.fullmatch(r'[A-Za-z0-9_.-]{1,120}', name) or name in ('.', '..') for name in members):
        raise ValueError('specify 1 to 8 distinct exact root member names')


def _field_inventory_document(archive, name, scope, operation):
    entries = [i for i in archive.infolist() if i.filename == name]
    if len(entries) != 1:
        return None, dict(state='missing' if not entries else 'ambiguous')
    if entries[0].is_dir() or not 0 < entries[0].file_size <= 8 * 1024**2:
        return None, dict(state='invalid-member-size')
    try:
        data = archive.read(entries[0])
        document = evidence_json_loads(data)
    except (ValueError, UnicodeError, RecursionError, NotImplementedError, *ZIP_READ_ERRORS):
        return None, dict(state='unreadable')
    binding = dict(sha256=hashlib.sha256(data).hexdigest(), bytes=len(data))
    if (not isinstance(document, dict) or type(document.get('schemaVersion')) is not int or
            document['schemaVersion'] != 1 or document.get('evidenceScope') != scope or
            not isinstance(document.get('files'), list) or len(document['files']) > 4096):
        return None, dict(state='unqualified-schema', **binding)
    if name == 'log-export-availability.json':
        reported = export_operation_record(document)
        if (operation is None or reported['state'] != 'reported-process-operation' or
                reported['reported'] != operation):
            return None, dict(state='operation-unqualified-or-differs', **binding)
    elif name == 'log-export-snapshot.json':
        context = archive_attempt_context_record(document)
        if context['state'] == 'missing':
            return document, dict(state='selected', operationBinding='not-reported', **binding)
        reported = context['exportOperation']
        if (context['state'] != 'reported-staging-attempt' or operation is None or
                reported['state'] != 'reported-process-operation' or reported['reported'] != operation):
            return None, dict(state='operation-unqualified-or-differs', contextState=context['state'], **binding)
        return document, dict(state='selected', operationBinding='same-reported-operation', **binding)
    return document, dict(state='selected', **binding)


def _field_snapshot_copies(staged, members):
    root, steam = 'log-export-snapshot.json', 'steam/steam-log-export.json'
    by_name = {name: [] for name in members}
    for index, row in enumerate((staged or {}).get('files', ())):
        name = row.get('entry') if isinstance(row, dict) else None
        if isinstance(name, str) and name in by_name:
            by_name[name].append((index, row))
    selected = [rows[0] for rows in by_name.values() if len(rows) == 1]
    if not selected:
        return {}
    selection = {root: dict(status='selected', selectedOccurrence=0),
                 steam: dict(status='missing', selectedOccurrence=None)}
    audit = copy_observation_evidence({root: dict(files=[row for _, row in selected])}, selection)
    results = {}
    for item in audit['rows']:
        index, row = selected[item['fileRowIndex']]
        reported = item['reported']
        results[row['entry']] = dict(state=item['state'], fileRowIndex=index,
                                    fieldIssues=item['fieldIssues'],
                                    **{key: reported[key] for key in ('stage', 'sourceBytesAtOpen',
                                       'successfulReadBytes', 'successfulWriteBytes') if key in reported})
        boundaries = {key: item[key] for key, _ in SNAPSHOT_WRITER_BOUNDARIES if key in item}
        if boundaries:
            results[row['entry']]['writerBoundaries'] = boundaries
    return results


def _field_virtual_buffer_evidence(discovery, source, operation):
    status = source['state']
    evidence = buffered_native_sink_evidence(discovery, dict(status=status,
        selectedOccurrence=0 if status == 'selected' else None), operation['writerPid'] if operation else None)
    matched = evidence['currentPidMatch'] is True
    clock = dict(state='not-reported')
    if matched and evidence['wrapperState'] == 'recognized':
        wrapper = discovery['bufferedNativeLogEvidence']
        if 'domainSnapshotTickMs' in wrapper:
            tick = wrapper['domainSnapshotTickMs']
            valid = (isinstance(tick, str) and re.fullmatch(r'(?:0|[1-9][0-9]{0,19})', tick)
                     and int(tick) < (1 << 64))
            if not valid:
                clock = dict(state='invalid')
            elif int(tick) < int(operation['startedTickMs']):
                clock = dict(state='before-export-start', tickMs=tick)
            else:
                clock = dict(state='reported', tickMs=tick)
    return dict(receiptMember='log-export-availability.json', receiptSha256=source.get('sha256'),
        receiptState=status, wrapperState=evidence['wrapperState'], fieldIssues=evidence['fieldIssues'],
        writerPid=evidence['writerPid'], exportPidMatch=evidence['currentPidMatch'], domainSnapshotClockV1=clock,
        slots=[{key: value for key, value in slot.items() if key != 'tailSeparatorEvidence'}
               for slot in evidence['sinks'] if matched and slot['file'] in
               ('virtual-gamepad.log', 'virtual-gamepad-samples.log')],
        scope='Process-local buffer observations at export; the slot itself reports PID only. Pending rows and '
              'failure observations are not written bytes, lost rows, or window-aligned counts. No file delivery proof.')


class VerifiedZipChanged(ValueError):
    def __init__(self):
        super().__init__('ZIP changed during inspection')


def _zip_identity_sha(stream, expected_size):
    stream.seek(0)
    remaining = expected_size
    digest = hashlib.sha256()
    while remaining:
        block = stream.read(min(1024 * 1024, remaining))
        if not block:
            raise VerifiedZipChanged()
        digest.update(block)
        remaining -= len(block)
    if stream.read(1):
        raise VerifiedZipChanged()
    return digest.hexdigest()


@contextmanager
def verified_zip_stream(path):
    def same(a, b):
        return os.path.samestat(a, b) and (a.st_size, a.st_mtime_ns) == (b.st_size, b.st_mtime_ns)

    before = path.stat()
    # Rehash from the descriptor, not stale bytes in a buffered reader's cache.
    with path.open('rb', buffering=0) as stream:
        opened = os.fstat(stream.fileno())
        if not same(before, opened):
            raise VerifiedZipChanged()
        sha = _zip_identity_sha(stream, opened.st_size)
        stream.seek(0)
        try:
            yield stream, sha
        finally:
            try:
                after_sha = _zip_identity_sha(stream, opened.st_size)
                finished = os.fstat(stream.fileno())
                current = path.stat()
            except OSError as error:
                raise VerifiedZipChanged() from error
            # The Windows path and descriptor APIs can differ in ctime.
            # Compare it only between observations from the same API.
            if (after_sha != sha or not same(opened, finished) or not same(before, current) or
                    opened.st_ctime_ns != finished.st_ctime_ns or before.st_ctime_ns != current.st_ctime_ns):
                raise VerifiedZipChanged()


def measure_snapshot(path, members, *, include_fan_runtime_rotations=False, include_field_inventory=False,
                     include_native_receipt_inventory=False, include_recovery_receipt_inventory=False,
                     cost_capture_window=None, fan_receipt_window=None, virtual_local_window=None,
                     topology_local_window=None, rtss_local_window=None, tdp_local_window=None,
                     foreground_local_window=None, recovery_local_window=None):
    _check_members(members)
    if include_fan_runtime_rotations and len(members) > 8 - FAN_RUNTIME_ROTATION_LIMIT:
        raise ValueError('reserve member budget for Fan Host runtime rotations')
    results = []
    rotations = None
    native_receipt_names = None
    recovery_receipt_names = None
    with verified_zip_stream(path) as (source, digest):
        with ZipFile(source) as archive:
            if len(archive.infolist()) > MAX_MEMBERS:
                raise ValueError('ZIP member count exceeds budget')
            if include_native_receipt_inventory:
                native_receipt_names = sorted({entry.filename for entry in archive.infolist()
                    if NATIVE_LOW_ROOT_MEMBER.fullmatch(entry.filename) or
                       NATIVE_DETAIL_ROOT_MEMBER.fullmatch(entry.filename)})
            if include_recovery_receipt_inventory:
                recovery_receipt_names = sorted({entry.filename for entry in archive.infolist()
                    if re.fullmatch(r'recovery-service(?:\.log(?:\.(?:[0-9]+|prev|previous))?|\.(?:[0-9]+|prev|previous)\.log)',
                                    entry.filename)})
            if include_fan_runtime_rotations:
                if any(FAN_RUNTIME_ROTATION.fullmatch(name) for name in members):
                    raise ValueError('do not mix automatic and explicit Fan Host runtime rotations')
                rotated = {entry.filename: int(m[1]) for entry in archive.infolist()
                           if (m := FAN_RUNTIME_ROTATION.fullmatch(entry.filename)) is not None}
                selected = sorted(rotated, key=rotated.get, reverse=True)[:FAN_RUNTIME_ROTATION_LIMIT]
                rotations = dict(discoveredNames=len(rotated), selectedNames=selected,
                                 omittedNames=len(rotated) - len(selected))
                members = (*members, *selected)
            state, operation = _reader_manifest_export_operation(archive, None, require_index_entry=False)
            writer = (str(operation['writerPid']), operation['writerProcessCreation100ns']) if operation else None
            for name in members:
                infos = [item for item in archive.infolist() if item.filename == name]
                label = dict(member=name)
                if len(infos) > 1:
                    results.append(dict(label, state='ambiguous-member'))
                elif not infos or infos[0].is_dir():
                    results.append(dict(label, state='missing-member'))
                elif infos[0].file_size > MEMBER_LIMIT:
                    results.append(dict(label, state='member-over-budget'))
                else:
                    try:
                        data = archive.read(infos[0])
                    except MEMBER_READ_ERRORS:
                        results.append(dict(label, state='unreadable-member'))
                        continue
                    complete_end = data.rfind(b'\n') + 1
                    view = _segment(data, 0, 0, digest, name, name, writer, snapshot_end=complete_end,
                                    cost_capture_window=cost_capture_window, fan_receipt_window=fan_receipt_window,
                                    virtual_local_window=virtual_local_window, topology_local_window=topology_local_window,
                                    rtss_local_window=rtss_local_window, tdp_local_window=tdp_local_window,
                                    foreground_local_window=foreground_local_window,
                                    recovery_local_window=recovery_local_window)
                    if COST_BUDGET_MEMBER.fullmatch(name):
                        budget = _retained_cost_budget(data, complete_end, name, digest)
                        if budget is not None:
                            view['msiCostBudgetEvidence'] = budget
                    if FAN_WAKE_CURVE_ROOT_MEMBER.fullmatch(name):
                        view.update(_retained_fan_wake_evidence(data, complete_end, digest, name, writer))
                    results.append(dict(label, state='measured-retained-member', memberBytes=len(data),
                                        compressedBytes=infos[0].compress_size,
                                        memberSha256=hashlib.sha256(data).hexdigest(),
                                        completeLineBytes=view.pop('deltaBytes'), completeLines=view.pop('deltaLines'),
                                        unterminatedTailBytes=len(data) - complete_end, **view))
            if include_field_inventory:
                discovery, discovery_state = _field_inventory_document(archive, 'log-export-availability.json',
                    'discovery-before-snapshot-not-packed-byte-proof', operation)
                staged, staged_state = _field_inventory_document(archive, 'log-export-snapshot.json',
                    'actual-staged-files', operation)
                packed = [dict(file=m['member'], bytes=m['memberBytes'], containerOnly=False)
                          for m in results if m['state'] == 'measured-retained-member']
                view = frontend_detail_export_members(archive.namelist(), packed, discovery, staged,
                                                      candidate_names=members)
                copies = _field_snapshot_copies(staged, members)
                for member in results:
                    name = member['member']
                    member['exportMemberPresenceV1'] = view['candidates'][name]
                    if name in copies:
                        copy = copies[name]
                        if copy['state'] == 'reported-complete' and member['state'] == 'measured-retained-member':
                            copy['packedSizeComparison'] = ('same-size' if member['memberBytes'] == copy['successfulWriteBytes']
                                                            else 'different-size')
                        member['exportMemberPresenceV1']['copyObservationV1'] = copy
    result = dict(schema=1, mode='retained-snapshot', archiveSha256=digest, exportOperationState=state,
                reportedExport=operation, members=results,
                scope='Retained member bytes only, not live rates, operation counts or log gate state. Separately '
                      'listed volumes may overlap. Writer buckets use reported identity, not filename PID; '
                      'Fan Host instance identity does not identify the Native export writer.')
    if rotations is not None:
        result['fanRuntimeRotationSelectionV1'] = rotations
    if native_receipt_names is not None:
        result['nativeReceiptMemberNamesV1'] = native_receipt_names
    if recovery_receipt_names is not None:
        result['recoveryReceiptMemberNamesV1'] = recovery_receipt_names
    if include_field_inventory:
        result['exportMemberInventorySourcesV1'] = dict(discovery=discovery_state, staged=staged_state,
            virtualBufferSlotsV1=_field_virtual_buffer_evidence(discovery, discovery_state, operation),
            scope='Same ZIP; discovery receipt bound to reported export operation, staged size is independent. '
                  'A reported writer lock covers the source boundary only. Presence does not establish '
                  'gate state, source stability, or complete retained history.')
    return result


def measure(earlier, later, members, *, recover_first_rotation=False):
    _check_members(members)
    with ExitStack() as stack:
        inputs = []
        for path in (earlier, later):
            source, digest = stack.enter_context(verified_zip_stream(path))
            archive = stack.enter_context(ZipFile(source))
            if len(archive.infolist()) > MAX_MEMBERS:
                raise ValueError('ZIP member count exceeds budget')
            state, operation = _reader_manifest_export_operation(archive, None, require_index_entry=False)
            if operation is None:
                raise ValueError(state)
            inputs.append((archive, digest, operation))
        (a, a_sha, a_op), (b, b_sha, b_op) = inputs
        writer = (str(b_op['writerPid']), b_op['writerProcessCreation100ns'])
        if writer != (str(a_op['writerPid']), a_op['writerProcessCreation100ns']):
            raise ValueError('reported export writers differ')
        delta = int(b_op['startedTickMs']) - int(a_op['startedTickMs'])
        if a_sha == b_sha or delta <= 0 or int(b_op['ordinal']) <= int(a_op['ordinal']):
            raise ValueError('exports are not distinct and in increasing operation order')
        if recover_first_rotation and any(re.search(r'\.[0-9]+$', name) or FAN_RUNTIME_ROTATION.fullmatch(name)
                                          for name in members):
            raise ValueError('first rotation recovery requires active member names, not numbered volumes')
        results = [_member(a, b, b_sha, name, writer, recover_first_rotation) for name in members]
    return dict(schema=1, scope='retained byte deltas only; not a live write rate or proof of logging gate state',
                earlier=dict(sha256=a_sha, reportedExport=a_op), later=dict(sha256=b_sha, reportedExport=b_op),
                reportedExportStartDeltaMs=delta, members=results)


def _member(a, b, b_sha, name, writer, recover_first_rotation):
    result = dict(member=name)
    infos = [[item for item in z.infolist() if item.filename == name] for z in (a, b)]
    if any(len(items) > 1 for items in infos):
        return dict(result, state='ambiguous-member')
    later_missing = (recover_first_rotation and name != 'yeman-fan-host-runtime.log' and
                     bool(infos[0]) and not infos[0][0].is_dir() and not infos[1])
    if any(not items or items[0].is_dir() for items in infos):
        if not later_missing:
            return dict(result, state='missing-member')
    if any(items and items[0].file_size > MEMBER_LIMIT for items in infos):
        return dict(result, state='member-over-budget')
    volumes = []
    for label, archive, items in zip(('earlier', 'later'), (a, b), infos):
        if not items:
            break
        try:
            volumes.append(archive.read(items[0]))
        except MEMBER_READ_ERRORS:
            return dict(result, state='unreadable-member', unreadableExport=label)
    if later_missing:
        x, = volumes
        result.update(earlierBytes=len(x), earlierSha256=hashlib.sha256(x).hexdigest())
        return _first_rotation(a, b, b_sha, name, writer, x, None, result)
    x, y = volumes
    result.update(earlierBytes=len(x), laterBytes=len(y), earlierSha256=hashlib.sha256(x).hexdigest(),
                  laterSha256=hashlib.sha256(y).hexdigest())
    if x == y:
        if x.endswith(b'\n'):
            result.update(_sample_prefix_overlap(x, name, name, writer))
        return dict(result, state='identical', deltaBytes=0, deltaLines=0)
    if not x or not y.startswith(x):
        if name == 'input-host-cost.log':
            compaction = _cost_compaction_suffix(x, y, b_sha, name, writer)
            if compaction is not None:
                return dict(result, state='not-an-established-prefix', costCompactionWitnessV1=compaction)
        if recover_first_rotation:
            if name == 'yeman-fan-host-runtime.log':
                return _fan_numbered_rotation(a, b, b_sha, name, writer, x, y, result)
            return _first_rotation(a, b, b_sha, name, writer, x, y, result)
        return dict(result, state='not-an-established-prefix')
    if not x.endswith(b'\n') or not y.endswith(b'\n'):
        return dict(result, state='not-lf-bounded')
    result.update(_sample_prefix_overlap(x, name, name, writer))
    return dict(result, state='exact-lf-prefix-delta', **_segment(y, len(x), x.count(b'\n'), b_sha, name, name, writer))


def _cost_compaction_suffix(earlier, later, digest, name, writer):
    if not earlier.endswith(b'\n') or not later.endswith(b'\n'):
        return None
    begin_end = later.find(b'\n', 0, 8192) + 1
    if not begin_end or b'log-retention-begin' not in later[:begin_end]:
        return None

    def markers():
        for line, raw in enumerate(io.BytesIO(later), 1):
            if len(raw) > 1024**2 or (b'log-retention-' not in raw and b'\\' not in raw):
                continue
            try:
                row = evidence_json_loads(raw)
            except (ValueError, UnicodeError, RecursionError):
                continue
            if isinstance(row, dict):
                yield line, row

    evidence = cost_compaction_member_evidence(name, markers(), {}, later)
    for pair in evidence['compactions']:
        if pair['status'] != 'consistent-retained-range' or pair['begin']['line'] != 1:
            continue
        begin = pair['begin']['reported']
        dropped, kept = begin['droppedPrefixBytes'], begin['retainedSourceBytes']
        if (not begin['sourceEndedWithNewline'] or begin['sourceBytes'] != len(earlier) or not dropped or not kept or
                earlier[dropped - 1] != 10 or later[begin_end:begin_end + kept] != earlier[dropped:]):
            continue
        suffix_start = later.find(b'\n', begin_end + kept) + 1
        if not suffix_start or suffix_start == len(later):
            return None
        suffix = _segment(later, suffix_start, pair['end']['line'], digest, name, name, writer)
        suffix.update(startByteOffset=suffix_start, retainedBytes=suffix.pop('deltaBytes'),
                      retainedLines=suffix.pop('deltaLines'))
        return dict(state='earlier-lf-suffix-matches-marker-range', compactionId=pair['compactionId'],
                    matchedSourceBytes=kept, earlierStartByteOffset=dropped, laterStartByteOffset=begin_end,
                    scope='Byte witness after a matched compaction boundary; not a full delta, live rate, '
                          'or proof of complete history or writer identity.', postMarkerRetained=suffix)
    return None


def _fan_numbered_rotation(a, b, digest, name, writer, earlier, active, result):
    def numbered(archive):
        bank = {}
        for entry in archive.infolist():
            if match := FAN_RUNTIME_ROTATION.fullmatch(entry.filename):
                bank.setdefault(int(match[1]), []).append(entry)
        return bank

    old, new = numbered(a), numbered(b)
    candidates = sorted(number for number in new if number > max(old, default=0))
    unavailable = dict(result, state='not-an-established-prefix', numberedCandidates=candidates[:FAN_RUNTIME_ROTATION_LIMIT],
                       numberedCandidateCount=len(candidates))
    if not candidates:
        return dict(unavailable, rotationRecovery='no-new-fan-runtime-numbered-volume')
    if len(candidates) > FAN_RUNTIME_ROTATION_LIMIT:
        return dict(unavailable, rotationRecovery='fan-runtime-numbered-volume-budget-exceeded')
    if any(len(new[number]) != 1 for number in candidates):
        return dict(unavailable, rotationRecovery='ambiguous-member')
    entries = [new[number][0] for number in candidates]
    if any(entry.is_dir() or entry.file_size > MEMBER_LIMIT for entry in entries):
        return dict(unavailable, rotationRecovery='numbered-volume-unusable')
    try:
        volumes = [(entry.filename, b.read(entry)) for entry in entries]
    except MEMBER_READ_ERRORS:
        return dict(unavailable, rotationRecovery='numbered-volume-unreadable')
    matches = [(filename, raw) for filename, raw in volumes if earlier and raw.startswith(earlier)]
    if len(matches) != 1:
        return dict(unavailable, rotationRecovery='no-exact-rotated-prefix' if not matches else 'ambiguous-rotated-prefix')
    filename, raw = matches[0]
    if not earlier.endswith(b'\n') or not raw.endswith(b'\n'):
        return dict(unavailable, rotationRecovery='rotated-prefix-not-lf-bounded')
    overlap = bool(active and any(active.startswith(payload) or payload.startswith(active)
                                  for _, payload in volumes if payload))
    return dict(result, state='exact-prefix-in-fan-runtime-numbered-volume', numberedCandidates=candidates,
                rotationScope='Unique matching prefix among bounded higher-numbered volumes. Later active is separate; '
                              'no combined delta, complete history, or proof of Fan Host writer identity.',
                rotatedSuffix=dict(member=filename, memberBytes=len(raw), memberSha256=hashlib.sha256(raw).hexdigest(),
                    startByteOffset=len(earlier), **_segment(raw, len(earlier), earlier.count(b'\n'), digest,
                                                           filename, name, writer)),
                laterActive=_later_active_segment(active, name, writer, digest, overlap))


def _later_active_segment(raw, name, writer, digest, overlaps):
    if overlaps:
        return dict(state='active-member-overlap')
    if raw and not raw.endswith(b'\n'):
        return dict(state='active-member-not-lf-bounded')
    active = _segment(raw, 0, 0, digest, name, name, writer)
    active.update(state='separate-later-active-member', retainedBytes=active.pop('deltaBytes'),
                  retainedLines=active.pop('deltaLines'))
    return active


def _sample_prefix_overlap(prefix, name, later_member, writer):
    """Only an already established, LF-bounded byte prefix qualifies."""
    if name not in ('gyro-motion-samples.log','virtual-gamepad-samples.log'):
        return {}
    if prefix.count(b'\n') > 65536:
        return dict(samplePrefixOverlapV1=dict(laterMember=later_member,sharedBytes=len(prefix),
                                               state='row-budget-exceeded'))
    counts = Counter()
    for raw in io.BytesIO(prefix):
        try:
            row = _log_json_object(raw,'utf-8-sig')
        except (ValueError, RecursionError):
            row = None
        envelope = domain_writer_envelope_record(row)
        if not envelope['reportedWriterTupleComplete']:
            counts['unresolved'] += 1
        elif (envelope['writerPid'],envelope['writerProcessCreation100ns']) == writer:
            counts['exportWriter'] += 1
        else:
            counts['otherWriter'] += 1
    return dict(samplePrefixOverlapV1=dict(
        laterMember=later_member, sharedBytes=len(prefix), sharedRows=sum(counts.values()),
        exportWriterRows=counts['exportWriter'], otherWriterRows=counts['otherWriter'],
        unresolvedRows=counts['unresolved'],
        scope='Exact earlier active prefix only. Other overlap and intervening writes unknown.'))


def _first_rotation(a, b, b_sha, name, writer, x, y, result):
    rotated = name + '.1'
    prior, current = ([i for i in z.infolist() if i.filename == rotated] for z in (a, b))
    unavailable = dict(result, state='missing-member' if y is None else 'not-an-established-prefix')
    if y is None:
        unavailable['laterActive'] = dict(state='active-member-missing')
    if len(prior) > 1 or len(current) > 1:
        return dict(unavailable, rotationRecovery='ambiguous-member')
    if not current:
        return dict(unavailable, rotationRecovery='numbered-volume-missing')
    if any(i.is_dir() or i.file_size > MEMBER_LIMIT for i in prior + current):
        return dict(unavailable, rotationRecovery='numbered-volume-unusable')
    try:
        z = b.read(current[0])
    except MEMBER_READ_ERRORS:
        return dict(unavailable, rotationRecovery='numbered-volume-unreadable')
    if not x or not z.startswith(x):
        return dict(unavailable, rotationRecovery='no-exact-rotated-prefix')
    if not x.endswith(b'\n') or not z.endswith(b'\n'):
        return dict(unavailable, rotationRecovery='rotated-prefix-not-lf-bounded')
    if prior:
        try:
            old_rotation = a.read(prior[0])
        except MEMBER_READ_ERRORS:
            return dict(unavailable, rotationRecovery='earlier-numbered-volume-unreadable')
        if old_rotation and (old_rotation.startswith(x) or z.startswith(old_rotation)):
            return dict(unavailable, rotationRecovery='earlier-numbered-overlap-ambiguous')
    same_retained_content = bool(y and (y.startswith(z) or z.startswith(y) or (prior and y == old_rotation)))
    active = (_later_active_segment(y, name, writer, b_sha, same_retained_content) if y is not None
              else unavailable['laterActive'])
    return dict(result, state='exact-prefix-in-first-rotation',
                **_sample_prefix_overlap(x, name, rotated, writer),
                rotationScope='Exact prior-active prefix in later .1; later active is reported separately, '
                              'not claimed new or contiguous. No combined delta or complete history claim.',
                rotatedSuffix=dict(member=rotated, memberBytes=len(z), memberSha256=hashlib.sha256(z).hexdigest(),
                                   startByteOffset=len(x), **_segment(z, len(x), x.count(b'\n'), b_sha, rotated, name, writer)),
                laterActive=active)


def _adaptation_cold_key(row):
    if row.get('event') != 'virtual-adaptation-witness' or row.get('category') != 'virtual-step-witness':
        return None
    key, sample = row.get('uniqueKey'), row.get('firstSample')
    identity = key.get('identity') if isinstance(key, dict) else None
    if not isinstance(identity, dict) or identity.get('event') != 'input-host-switch-execution':
        return None
    if (row.get('schema') != 'ymcc.model-adaptation/1' or type(key.get('schema')) is not int or
            key['schema'] != 1 or key.get('category') != 'virtual-step-witness' or
            not isinstance(sample, dict) or sample.get('observedFrom') != identity['event'] or
            not isinstance(sample.get('producer'), dict)):
        return ()
    pid, birth = row.get('writerPid'), row.get('writerProcessCreation100ns')
    if _reported_writer_bucket(pid, birth, None) == 'writer-unresolved':
        return ()
    envelope = virtual_journal_writer_copies(row)
    if 'journalWriterCopiesV1' in row and (envelope or {}).get('state') != 'restorable':
        return ()
    if 'writerInstanceId' in row and row['writerInstanceId'] != f'native:{pid}:{birth}':
        return ()
    producer = sample['producer']
    if 'producerIdentityCopiesV1' in row:
        copies = virtual_step_producer_copies(row)
        if copies is None:
            return ()
        producer = {**producer, **copies}
    if producer.get('coldHistoricalReturn') is not True or producer.get('resultScope') != 'execution-only':
        return None
    request, power, stage = (identity.get(k) for k in ('requestId', 'powerGeneration', 'stage'))
    if (any(type(v) is not int or not 0 < v < 1 << 64 for v in (request, power)) or
            not isinstance(stage, str) or not EVENT.fullmatch(stage) or
            any(type(producer.get(k)) is not type(identity[k]) or producer[k] != identity[k]
                for k in ('requestId', 'powerGeneration', 'stage') if k in producer)):
        return ()

    def flag(name):
        value = producer.get(name)
        return 'reported-true' if value is True else 'reported-false' if value is False else 'unqualified'

    return pid, birth, request, power, stage, flag('pending'), flag('returned'), flag('gameInputVerified')


def _log_json_object(raw, encoding):
    return evidence_json_loads(raw.decode(encoding)) if len(raw) <= 1024**2 else None


def _retained_fan_wake_evidence(data, complete_end, archive_sha, member, writer):
    ready_events = ('fan-physical-wake-ready', 'fan-public-wake-ready')
    examples = []
    counts = Counter()

    def curve_rows():
        offset = 0
        for line, raw in enumerate(io.BytesIO(data), 1):
            if offset >= complete_end:
                break
            start = offset
            offset += len(raw)
            try:
                row = _log_json_object(raw, 'utf-8-sig' if line == 1 else 'utf-8')
            except (ValueError, UnicodeError, RecursionError):
                continue
            if not isinstance(row, dict):
                continue
            event = row.get('event')
            if event == FAN_WAKE_CURVE_RECEIPT:
                yield line, row
            if event not in ready_events:
                continue
            pid, birth = row.get('pid'), row.get('writerProcessCreation100ns')
            bucket = _reported_writer_bucket(pid, birth, writer)
            counts[event, bucket] += 1
            if counts[event, bucket] > 8:
                continue
            fields = {key: row[key] for key in ('generation', 'sharedGeneration')
                      if type(row.get(key)) is int and 0 < row[key] < 1 << 64}
            for key in ('time', 'source', 'scope', 'globalLifecycle'):
                if isinstance(row.get(key), str) and len(row[key]) <= 96:
                    fields[key] = row[key]
            if type(row.get('sharedPowerCommitted')) is bool:
                fields['sharedPowerCommitted'] = row['sharedPowerCommitted']
            if type(pid) is int and 0 < pid < 1 << 32:
                fields['pid'] = pid
            if _reported_writer_bucket(pid, birth, None) != 'writer-unresolved':
                fields['writerProcessCreation100ns'] = birth
            examples.append(dict(event=event, reportedWriter=bucket, reported=fields,
                                 location=dict(archiveSha256=archive_sha, member=member, archiveEntryOccurrence=0,
                                               line=line, byteOffset=start, byteLength=len(raw),
                                               rawLineSha256=hashlib.sha256(raw).hexdigest())))

    curve_evidence = fan_wake_curve_receipt_evidence(curve_rows())
    return dict(fanWakeCurveReceiptEvidence=curve_evidence,
                fanNativeWakeReadyVolumeV1=dict(
                    counts=[dict(event=event, reportedWriter=bucket, rows=rows)
                            for (event, bucket), rows in sorted(counts.items())],
                    examples=examples, omittedExamples=sum(counts.values()) - len(examples),
                    scope='Complete retained Native publication markers in this volume; report claims only, '
                          'not IPC delivery, renderer consumption, control write or hardware observation.'))


def _retained_cost_budget(data, complete_end, member, archive_sha):
    def complete_rows():
        stream = io.BytesIO(data)
        for line, raw in enumerate(stream, 1):
            if stream.tell() > complete_end:
                break
            try:
                row = _log_json_object(raw, 'utf-8-sig' if line == 1 else 'utf-8')
            except (ValueError, UnicodeError, RecursionError):
                continue
            if isinstance(row, dict):
                yield line, row

    view = msi_cost_budget_evidence(member, complete_rows(), data=data)
    if view is not None:
        lines = set(view['firstReceiptLines'].values())
        lines.update(record['line'] for record in view['largestReportedOriginalRecords'].values())
        view['receiptLocations'] = _selected_physical_row_locations(
            data, [{'line': line} for line in lines], member, 0, archive_sha)
        view['scope'] += '; only complete LF-terminated lines are classified'
    return view


VIRTUAL_LOCAL_STAMP = re.compile(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}')


def _virtual_sample_time_state(stamp, writer_bucket, window):
    if writer_bucket != 'export-writer':
        return 'writer-not-bound-to-export'
    return _local_time_state(stamp, window)


def _local_time_state(stamp, window):
    if not isinstance(stamp, str) or not VIRTUAL_LOCAL_STAMP.fullmatch(stamp):
        return 'local-time-unqualified'
    try:
        dt = datetime.fromisoformat(stamp)
    except ValueError:
        return 'local-time-unqualified'
    return _time_window_group(dt, window)


def _receipt_local_time_state(stamp, writer_bucket, window):
    if writer_bucket == 'writer-unresolved' and _virtual_sample_time_state(
            stamp, 'export-writer', window) in ('in-window', 'local-time-unqualified'):
        return 'unresolved-writer-possible-window'
    return _virtual_sample_time_state(stamp, writer_bucket, window)


def _record_virtual_periodic_order(entry, previous, current, locator):
    order = entry.setdefault('retainedStampOrderV1', dict(adjacentPairs=0, forwardPairs=0,
                            sameStampPairs=0, backwardPairs=0))
    if previous is None:
        return
    elapsed = datetime.fromisoformat(current[0]) - datetime.fromisoformat(previous[0])
    milliseconds = (elapsed.days * 86400 + elapsed.seconds) * 1000 + elapsed.microseconds // 1000
    order['adjacentPairs'] += 1
    if not milliseconds:
        order['sameStampPairs'] += 1
        return
    if milliseconds > 0:
        order['forwardPairs'] += 1
        key = 'largestForwardStep'
        if milliseconds <= order.get(key, {}).get('wallDeltaMs', 0):
            return
    else:
        order['backwardPairs'] += 1
        key = 'firstBackwardStep'
        if key in order:
            return
    order[key] = dict(wallDeltaMs=milliseconds, previous=locator(previous), current=locator(current))


def _record_uncertain_receipt(locations, state, archive_sha, member, line, offset, raw):
    if state not in ('local-time-unqualified', 'unresolved-writer-possible-window') or len(locations) >= 64:
        return
    locations.append(dict(state=state, location=dict(archiveSha256=archive_sha, member=member,
        archiveEntryOccurrence=0, line=line, byteOffset=offset, byteLength=len(raw),
        rawLineSha256=hashlib.sha256(raw).hexdigest())))


def _receipt_window_view(counts, located, uncertain):
    return dict(rowsByState=dict(counts), inWindowRows=located,
        inWindowRowsBeyondLimit=counts['in-window-qualified'] + counts['in-window-unqualified'] - len(located),
        uncertainWindowRows=uncertain, uncertainWindowRowsBeyondLimit=counts['local-time-unqualified'] +
        counts['unresolved-writer-possible-window'] - len(uncertain))


def _display_topology_stage(row):
    stage = row.get('stage')
    submitted, result = row.get('osSubmitted'), row.get('osResult')
    if (isinstance(stage, str) and stage in DISPLAY_TOPOLOGY_STAGES and
            type(row.get('schemaVersion')) is int and row['schemaVersion'] == 1 and
            row.get('topologyReadbackVerified') is False):
        expect_submit = stage not in ('invalid-request', 'power-refused-before-submit')
        if (submitted is expect_submit and
                (type(result) is int and -(1 << 31) <= result < 1 << 31 if expect_submit else
                 'osResult' in row and result is None) and
                (stage != 'os-accepted-no-readback' or result == 0) and
                (stage != 'os-rejected' or result != 0)):
            return stage
    return 'unrecognized-stage'


def _tdp_resume_receipt(row, writer):
    pid = row.get('pid')
    valid_pid = type(pid) is int and 0 < pid < 1 << 32
    event, step = row.get('event'), row.get('lifecycleStep')
    event = event if isinstance(event, str) and event in TDP_RESUME_EVENTS else 'other-resume-event'
    step = (step if isinstance(step, str) and step in TDP_RESUME_STEPS else 'unqualified'
            ) if event == 'tdp.lifecycle' else 'not-applicable'
    run, operation = row.get('runId'), row.get('operationId')
    return dict(event=event, lifecycleStep=step, reportedPid=pid if valid_pid else None,
                pidState=('export-pid-only' if str(pid) == writer[0] else 'different-reported-pid')
                if valid_pid and writer else 'pid-comparison-unavailable',
                runId=run if valid_pid and isinstance(run, str) and
                re.fullmatch(rf'ymcc:{pid}:[0-9]{{1,20}}', run) else None,
                operationId=operation if isinstance(operation, str) and
                re.fullmatch(r'tdp:[0-9]{1,20}:[0-9]{1,20}', operation) else None,
                **{key: row[key] for key in ('hardwareCommandReturned', 'readbackMatched',
                                             'hardwareWritesAllowed', 'stale', 'ignored')
                   if key in row and (type(row[key]) is bool or (isinstance(row[key], str) and row[key] in
                        ('not-observed', 'see-linked-native-result')))})


def _steam_sleep_receipt(row, writer):
    details = row.get('details')
    details = details if isinstance(details, dict) else {}
    status_field = STEAM_SLEEP_RECEIPTS[row['event']]
    status = details.get(status_field)
    state = ('true' if status is True else 'false' if status is False else 'missing' if status_field not in details
             else 'null' if status is None else 'invalid')
    pid, birth = row.get('writerPid'), row.get('writerProcessCreation100ns')
    writer_state = _reported_writer_bucket(pid, birth, writer)
    result = dict(event=row['event'], reportedWriter=writer_state, receiptField=status_field, receiptState=state)
    if writer_state != 'writer-unresolved':
        result.update(writerPid=pid, writerProcessCreation100ns=birth)
    for key in ('generation', 'configEpoch'):
        value = details.get(key)
        if type(value) is int and 0 < value < 1 << 64:
            result[key] = value
    reason = details.get('reason')
    if isinstance(reason, str) and EVENT.fullmatch(reason):
        result['reportedReason'] = reason
    if status_field == 'feedbackSaved':
        phase = details.get('phase')
        if isinstance(phase, str) and EVENT.fullmatch(phase):
            result['reportedPhase'] = phase
        attempts = details.get('attempts')
        budget = attempts.get('inputDispatches') if isinstance(attempts, dict) else None
        if type(budget) is int and 0 <= budget < 1 << 64:
            result['budgetedInputDispatches'] = budget
    else:
        target_pid, target_birth = details.get('pid'), details.get('created')
        if type(target_pid) is int and 0 < target_pid < 1 << 32 and _decimal_u64(target_birth, allow_zero=False):
            result['reportedGameTarget'] = dict(pid=target_pid, processCreated=target_birth)
        flags = {key: details[key] for key in ('accepted', 'windowReturnObserved', 'nativePreDispatchCancelled',
                                               'preflightDeferred', 'gameInputVerified')
                 if type(details.get(key)) is bool}
        if flags:
            result['reportedInputFlags'] = flags
    return result


def _decimal_u64(value, *, allow_zero):
    pattern = r'(?:0|[1-9][0-9]{0,19})' if allow_zero else r'[1-9][0-9]{0,19}'
    return isinstance(value, str) and re.fullmatch(pattern, value) is not None and int(value) < 1 << 64


def _display_topology_power(row, stage):
    fields = ('capturedPowerGeneration', 'capturedPowerPublicationRevision')
    if not any(name in row for name in fields):
        return dict(state='not-reported')
    if not all(name in row for name in fields):
        return dict(state='unqualified')
    values = tuple(row[name] for name in fields)
    if values == (None, None) and stage in ('invalid-request', 'power-refused-before-submit'):
        return dict(state='not-captured')
    if stage not in ('invalid-request', 'unrecognized-stage') and all(
            _decimal_u64(value, allow_zero=True) for value in values):
        return dict(state='reported', **dict(zip(fields, values)))
    return dict(state='unqualified')


def _rtss_stop_ingress(row):
    fields = ('ingressPowerBound', 'requestedPowerPublicationRevision', 'ingressNoGamePowerGeneration')
    if not any(name in row for name in fields):
        return dict(state='not-reported')
    if not all(name in row for name in fields):
        return dict(state='unqualified')
    bound, revision, generation = (row[name] for name in fields)

    if (type(bound) is not bool or
            revision is not None and not _decimal_u64(revision, allow_zero=True) or
            generation is not None and not _decimal_u64(generation, allow_zero=False) or
            bound and revision is None or not bound and generation is not None or
            row.get('ok') is True and generation is None):
        return dict(state='unqualified')
    return dict(state='reported', **{name: row[name] for name in fields})


def _rtss_stop_stage(row):
    def uint(value):
        return type(value) is int and 0 <= value < 1 << 32

    counts = [row.get(k) for k in ('attempted', 'stopped', 'pending', 'returnedTargets', 'omittedTargets', 'error')]
    targets, ok, reason = row.get('targets'), row.get('ok'), row.get('reason')
    if (type(row.get('schemaVersion')) is not int or row['schemaVersion'] != 1 or
            not all(map(uint, counts)) or not isinstance(targets, list) or len(targets) > 16 or
            type(ok) is not bool or not isinstance(reason, str) or not EVENT.fullmatch(reason)):
        return 'unqualified-receipt'
    attempted, stopped, pending, total, omitted, error = counts
    if (total != stopped + pending or attempted > total or len(targets) != min(total, 16) or
            total != len(targets) + omitted or ok != (reason in RTSS_STOP_OK) or
            ok and (error or pending or (reason == 'stopped') != bool(attempted))):
        return 'unqualified-receipt'
    identities = set()
    for target in targets:
        if (not isinstance(target, dict) or not uint(target.get('pid')) or not target['pid'] or
                not isinstance(target.get('processCreated'), str) or
                not re.fullmatch(r'[1-9][0-9]{0,19}', target['processCreated']) or
                int(target['processCreated']) >= 1 << 64 or
                any(type(target.get(k)) is not bool for k in ('attempted', 'requested', 'exited')) or
                target['requested'] and not target['attempted'] or
                'error' in target and not uint(target['error']) or
                'reason' in target and (not isinstance(target['reason'], str) or not EVENT.fullmatch(target['reason']))):
            return 'unqualified-receipt'
        identity = (target['pid'], target['processCreated'])
        if identity in identities:
            return 'unqualified-receipt'
        identities.add(identity)
    for flag, count in (('attempted', attempted), ('exited', stopped)):
        if not sum(t[flag] for t in targets) <= count <= sum(t[flag] for t in targets) + omitted:
            return 'unqualified-receipt'
    if ok:
        return 'handler-confirmed-' + reason
    return 'handler-not-confirmed-with-targets' if total else 'handler-not-confirmed-no-target-receipt'


def _segment(data, start, preceding_lines, b_sha, member, name, writer, *, snapshot_end=None,
             cost_capture_window=None, fan_receipt_window=None, virtual_local_window=None,
             topology_local_window=None, rtss_local_window=None, tdp_local_window=None,
             foreground_local_window=None, recovery_local_window=None):
    counts, sizes, examples = Counter(), Counter(), {}
    writer_rows = Counter()
    fan_state_groups = {}
    frequency = {}
    readback_groups = {}
    hid_groups = {}
    snapshot_groups = {}
    sample_lane_findings = {}
    recovery_targets = {}
    recovery_window_groups = {}
    identity_groups = {}
    identity_omitted = 0
    request_groups = {}
    request_omitted = 0
    request_unqualified = 0
    adaptation_requests = {}
    adaptation_unqualified = adaptation_omitted = 0
    fan_fault_groups = {}
    fan_boundary_groups = {}
    fan_heartbeat_groups = {}
    fan_timeout_groups = {}
    fan_timeout_operations = set()
    fan_timeout_omitted = 0
    fan_instances = {}
    fan_instance_unqualified = fan_instance_omitted = 0
    parse_rows = Counter()
    virtual_identity_states = Counter()
    native_low = bool(NATIVE_LOW_ROOT_MEMBER.fullmatch(member))
    native = native_low or bool(NATIVE_DETAIL_ROOT_MEMBER.fullmatch(member))
    steam_sleep_counts = Counter() if snapshot_end is not None and member in STEAM_SLEEP_FACT_MEMBERS else None
    tdp_resume_groups = {} if snapshot_end is not None and member in TDP_RESUME_MEMBERS else None
    tdp_window_groups = {} if tdp_resume_groups is not None and tdp_local_window is not None else None
    steam_sleep_locations = []
    steam_sleep_examples_by_writer_event = Counter()
    topology_counts = Counter() if native and topology_local_window is not None else None
    topology_locations = []
    topology_uncertain_locations = []
    rtss_counts = Counter() if native and rtss_local_window is not None else None
    rtss_locations = []
    rtss_uncertain_locations = []
    foreground_attempts = ForegroundRefreshAttemptVolume() if native else None
    foreground_window_groups = {} if native and foreground_local_window is not None else None
    mouse_return_groups = {}
    if snapshot_end is not None:
        name = canonical_name(name)
    canonical = canonical_name(name)
    host_cost = canonical == 'input-host-cost.log'
    capture_groups = {} if host_cost and cost_capture_window is not None else None
    recovery = canonical == 'recovery-service.log'
    adaptation = snapshot_end is not None and name == 'virtual-adaptation.log'
    fan_fault = canonical == 'fan-host-fault.log'
    fan_host = fan_fault or canonical == 'yeman-fan-host-runtime.log'
    fan_window_groups = {} if fan_host and fan_receipt_window is not None else None
    fan_window_heartbeats = {}
    fan_window_instances = {}
    fan_window_instances_omitted = 0
    host_exit = canonical == 'input-host-fatal.log'
    detailed_volume = snapshot_end is not None or host_cost or host_exit or native
    virtual_samples = canonical == 'virtual-gamepad-samples.log'
    virtual = virtual_samples or canonical == 'virtual-gamepad.log'
    virtual_window_groups = {} if virtual and virtual_local_window is not None else None
    virtual_window_lanes = {} if virtual_window_groups is not None else None
    virtual_window_uncertain_low = {}
    virtual_window_unclassified_wrong_lane = {}
    virtual_window_evidence_events = {}
    virtual_window_evidence_omitted = dict(rows=0, bytes=0)
    previous_virtual_periodic = {}
    def virtual_periodic_locator(witness):
        stamp, row_number, start, size = witness
        return dict(timeLocal=stamp, archiveSha256=b_sha, member=member, archiveEntryOccurrence=0,
                    line=row_number, byteOffset=start, byteLength=size,
                    rawLineSha256=hashlib.sha256(data[start:start + size]).hexdigest())

    offset = start
    stream = io.BytesIO(data)
    stream.seek(start)
    for line, raw in enumerate(stream, preceding_lines + 1):
        if snapshot_end is not None and offset >= snapshot_end:
            break
        try:
            encoding = ('utf-8-sig' if offset == 0 and
                        (fan_host or host_exit or host_cost or steam_sleep_counts is not None or
                         tdp_resume_groups is not None or
                         FAN_WAKE_CURVE_ROOT_MEMBER.fullmatch(member))
                        else 'utf-8')
            row = _log_json_object(raw, encoding)
            parse_state = ('row-over-parse-budget' if len(raw) > 1024**2 else
                           'object' if isinstance(row, dict) else 'non-object')
        except (ValueError, UnicodeError, RecursionError):
            row = None
            parse_state = 'parse-rejected'
        if detailed_volume:
            parse_rows[parse_state] += 1
        if fan_host and snapshot_end is not None:
            key = _fan_instance_key(row)
            if key is None:
                fan_instance_unqualified += 1
            elif key not in fan_instances and len(fan_instances) >= FAN_INSTANCE_LIMIT:
                fan_instance_omitted += 1
            else:
                group = fan_instances.setdefault(key, dict(rows=0, bytes=0, identityExamples=[]))
                group['rows'] += 1
                group['bytes'] += len(raw)
                identity_event = row.get('eventName')
                detail = row.get('details')
                if identity_event == 'host.identity' or (identity_event == 'host.instance-started' and
                        isinstance(detail, dict) and 'loadedHostMvidGuidBytesHexV1' in detail):
                    mvid = _fan_reported_mvid(row)
                    identity_examples = group['identityExamples']
                    # Two distinct values suffice to prove conflict, but keep that
                    # budget per event: host.identity must not consume the witness
                    # needed to assess host.instance-started in the fault ledger.
                    reported = {example['reportedMvidGuidBytesHex'] for example in identity_examples
                                if example['event'] == identity_event}
                    if mvid not in reported and (mvid is None or len(reported - {None}) < 2):
                        identity_examples.append(dict(event=identity_event, reportedMvidGuidBytesHex=mvid, example=dict(
                            archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                            byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest())))
        if isinstance(row, dict):
            event = row.get('event', row.get('eventName'))
            if tdp_resume_groups is not None and row.get('source') == 'resume':
                receipt = _tdp_resume_receipt(row, writer)
                key = (receipt['event'], receipt['lifecycleStep'], receipt['pidState'])
                groups = [tdp_resume_groups.setdefault(key, dict(rows=0, bytes=0, examples=[]))]
                stamp = row.get('time')
                if tdp_window_groups is not None:
                    time_state = _local_time_state(stamp, tdp_local_window)
                    groups.append(tdp_window_groups.setdefault((*key, time_state), dict(rows=0, bytes=0, examples=[])))
                    if time_state != 'local-time-unqualified':
                        receipt['timeLocal'] = stamp
                if any(len(group['examples']) < 8 for group in groups):
                    example = dict(**receipt, location=dict(
                        archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                        byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest()))
                for group in groups:
                    group['rows'] += 1
                    group['bytes'] += len(raw)
                    if len(group['examples']) < 8:
                        group['examples'].append(example)
            if (steam_sleep_counts is not None and isinstance(row.get('event'), str) and
                    row['event'] in STEAM_SLEEP_RECEIPTS):
                receipt = _steam_sleep_receipt(row, writer)
                key = (receipt['event'], receipt['reportedWriter'])
                steam_sleep_counts[(*key, receipt['receiptState'])] += 1
                if steam_sleep_examples_by_writer_event[key] < 8:
                    steam_sleep_examples_by_writer_event[key] += 1
                    steam_sleep_locations.append(dict(**receipt, location=dict(
                        archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                        byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest())))
            host_exit_stage = None
            if host_exit:
                record = input_host_exit_record(row)
                event = record['state']
                settlement = record['settlement']
                if event == 'reported-resource-settlement':
                    host_exit_stage = (settlement['reported']['ResourceDisposition']
                                       if settlement['state'] == 'reported' else settlement['state'])
                else:
                    host_exit_stage = record['reported'].get('reason')
            if name == 'fan-api.log':
                schema = row.get('writerEnvelopeSchema')
                writer_bucket = (_reported_writer_bucket(row.get('writerPid'), row.get('writerProcessCreation100ns'), writer)
                                 if type(schema) is int and schema == 1 else 'writer-unresolved')
            elif host_exit:
                writer_bucket = 'writer-unresolved'
            elif native:
                writer_bucket = _reported_writer_bucket(row.get('pid'), row.get('writerProcessCreation100ns'), writer)
            elif virtual:
                envelope = domain_writer_envelope_record(row)
                virtual_identity_states[envelope['state']] += 1
                writer_bucket = (_reported_writer_bucket(int(envelope['writerPid']), envelope['writerProcessCreation100ns'], writer)
                                 if envelope['state'] == 'reported-pid-and-birth' else 'writer-unresolved')
            elif host_cost:
                writer_bucket = _reported_writer_bucket(row.get('writerPid'), row.get('writerBirthFileTime'), writer)
                if not any(key in row for key in ('event', 'eventName', 'kind')) and (
                        type(row.get('windowMs')) is int and 0 < row['windowMs'] < 1 << 63 and
                        type(row.get('frames')) is int and 0 <= row['frames'] < 1 << 63 and
                        type(row.get('writerPid')) is int and 0 < row['writerPid'] < 1 << 32):
                    event = 'host-cost-window'
                elif not any(key in row for key in ('event', 'eventName')):
                    kind = row.get('kind')
                    if kind in ('usbip-transport-lifecycle', 'cost-window-summary', 'cost-window-failed', 'cost-record-omitted'):
                        event = kind
            else:
                writer_bucket = _reported_writer_bucket(row.get('writerPid', row.get('pid')),
                                                         row.get('writerProcessCreation100ns'), writer)
        else:
            event = None
            writer_bucket = 'writer-unresolved'
            if virtual:
                virtual_identity_states['row-uninterpreted'] += 1
        writer_rows[writer_bucket] += 1
        if capture_groups is not None and event == 'host-cost-window':
            identity = msi_cost_deferred_window_identity(row)
            t = row.get('t')
            if (identity is None or identity['state'] != 'reported-same-row-identity' or 'eventName' in row or
                    writer_bucket == 'writer-unresolved' or type(t) is not int or not 0 < t <= 253402300799999):
                state = 'capture-point-unqualified'
            else:
                state = _time_window_group(t, cost_capture_window)
            if state not in capture_groups:
                capture_groups[state] = dict(rows=0, bytes=0, example=dict(
                    archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                    byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest()))
            capture_groups[state]['rows'] += 1
            capture_groups[state]['bytes'] += len(raw)
        if fan_window_groups is not None and isinstance(row, dict):
            reported_event = row.get('eventName')
            if isinstance(reported_event, str) and EVENT.fullmatch(reported_event):
                t = _fan_reported_epoch_ms(row)
                state = 'receipt-time-unqualified' if t is None else _time_window_group(t, fan_receipt_window)
                label = reported_event if reported_event in FAN_WINDOW_EVENTS else 'other-event'
                key = (state, label)
                if key not in fan_window_groups:
                    fan_window_groups[key] = dict(rows=0, bytes=0, example=dict(
                        archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                        byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest()))
                fan_window_groups[key]['rows'] += 1
                fan_window_groups[key]['bytes'] += len(raw)
                if state == 'in-window':
                    instance = _fan_instance_key(row)
                    if instance not in fan_window_instances and len(fan_window_instances) >= FAN_INSTANCE_LIMIT:
                        fan_window_instances_omitted += 1
                    else:
                        events = fan_window_instances.setdefault(instance, {})
                        if label not in events:
                            events[label] = dict(rows=0, bytes=0, example=dict(
                                archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                                byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest()))
                        events[label]['rows'] += 1
                        events[label]['bytes'] += len(raw)
        wrong_sample_lane = (virtual_samples and isinstance(row, dict)
                             and virtual_sampling_wrong_lane(row))
        if virtual:
            explicit_failure = (isinstance(row, dict) and (row.get('ok') is False or row.get('success') is False))
            kind = ('explicit-failure' if explicit_failure else
                    'periodic-sample' if isinstance(row, dict) and isinstance(row.get('event'), str) and
                    row['event'] in VIRTUAL_PERIODIC_EVENTS else
                    'event-or-transition-evidence' if isinstance(event, str) and event in VIRTUAL_TRANSITIONS else 'unclassified')
            entry = frequency.setdefault((kind, writer_bucket), Counter())
            entry['rows'] += 1
            entry['bytes'] += len(raw)
            if virtual_window_lanes is not None:
                stamp = row.get('time') if isinstance(row, dict) else None
                state = _virtual_sample_time_state(stamp, writer_bucket, virtual_local_window)
                group_keys = [(virtual_window_lanes, (kind, state, writer_bucket))]
                if kind in ('explicit-failure', 'event-or-transition-evidence') or (
                        kind == 'unclassified' and wrong_sample_lane):
                    low_state = _receipt_local_time_state(stamp, writer_bucket, virtual_local_window)
                    if low_state in ('local-time-unqualified', 'unresolved-writer-possible-window'):
                        low_kind = 'unclassified-event-in-periodic-lane' if kind == 'unclassified' else kind
                        group_keys.append((virtual_window_uncertain_low, (low_kind, low_state, writer_bucket)))
                if kind == 'periodic-sample':
                    group_keys.append((virtual_window_groups, (row['event'], state, writer_bucket)))
                elif kind == 'unclassified' and wrong_sample_lane:
                    group_keys.append((virtual_window_unclassified_wrong_lane, (row['event'], state, writer_bucket)))
                elif kind in ('explicit-failure', 'event-or-transition-evidence') and state == 'in-window':
                    event_label = (event if isinstance(event, str) and
                                   re.fullmatch(r'[A-Za-z0-9_.-]{1,128}', event) else '')
                    evidence_key = (kind, event_label, writer_bucket)
                    if (evidence_key in virtual_window_evidence_events or
                            len(virtual_window_evidence_events) < VIRTUAL_WINDOW_EVIDENCE_EVENT_LIMIT):
                        group_keys.append((virtual_window_evidence_events, evidence_key))
                    else:
                        virtual_window_evidence_omitted['rows'] += 1
                        virtual_window_evidence_omitted['bytes'] += len(raw)
                for groups, key in group_keys:
                    if key not in groups:
                        groups[key] = dict(rows=0, bytes=0, example=dict(
                            archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                            byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest()))
                    groups[key]['rows'] += 1
                    groups[key]['bytes'] += len(raw)
                    if groups is virtual_window_groups and (state == 'local-time-unqualified' or (
                            writer_bucket == 'writer-unresolved' and _receipt_local_time_state(
                                stamp, writer_bucket, virtual_local_window) == 'unresolved-writer-possible-window')):
                        possible = groups[key].setdefault('unplacedPossibleWindowV1', dict(rows=0, bytes=0,
                            example=dict(archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                                byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest())))
                        possible['rows'] += 1
                        possible['bytes'] += len(raw)
                    if state in ('before-window', 'in-window', 'at-or-after-window'):
                        entry = groups[key]
                        entry['earliestTimeLocal'] = min(stamp, entry.get('earliestTimeLocal', stamp))
                        entry['latestTimeLocal'] = max(stamp, entry.get('latestTimeLocal', stamp))
                if kind == 'periodic-sample' and state == 'in-window':
                    current = (stamp, line, offset, len(raw))
                    _record_virtual_periodic_order(virtual_window_groups[row['event'], state, writer_bucket],
                                                   previous_virtual_periodic.get(row['event']), current,
                                                   virtual_periodic_locator)
                    previous_virtual_periodic[row['event']] = current
        group = (_fan_state_group(row, event, writer_bucket)
                 if name == 'fan-api.log' and isinstance(event, str) else None)
        selection = (system_xinput_readback_selection(row)
                     if native and isinstance(row, dict) and row.get('event') == SYSTEM_XINPUT_READBACK else None)
        readback_key = (selection, writer_bucket) if selection is not None else None
        hid_key = (_common_hid_group(row, writer_bucket)
                   if native and isinstance(row, dict) and row.get('event') == COMMON_HID_EVENT else None)
        target_key = (_recovery_target_group(row, writer, include_window_context=recovery_local_window is not None)
                      if recovery and isinstance(row, dict) else None)
        fan_fault_key = _fan_fault_envelope_group(row) if fan_fault and isinstance(row, dict) else None
        fan_boundary_key = _fan_boundary_group(row, fan_fault) if fan_host and isinstance(row, dict) else None
        if not isinstance(event, str) or not EVENT.fullmatch(event):
            event = '(unclassified)'
        elif (event not in counts and len(counts) >= 128 and
              not ((snapshot_end is not None and event in SNAPSHOT_PRIORITY_EVENTS) or
                   (host_cost and event in HOST_COST_EVENTS) or (native_low and event in FIELD_NATIVE_EVENTS) or
                   (native and event in FOREGROUND_EVENTS))):
            event = '(other events)'
        counts[event] += 1
        sizes[event] += len(raw)
        if fan_host and isinstance(row, dict) and (heartbeat := _fan_heartbeat_group(row)) is not None:
            if heartbeat not in fan_heartbeat_groups:
                fan_heartbeat_groups[heartbeat] = dict(rows=0, bytes=0, example=dict(
                    archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                    byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest()))
            fan_heartbeat_groups[heartbeat]['rows'] += 1
            fan_heartbeat_groups[heartbeat]['bytes'] += len(raw)
            if fan_window_groups is not None:
                stamp = _fan_reported_epoch_ms(row)
                time_state = ('receipt-time-unqualified' if stamp is None else
                              _time_window_group(stamp, fan_receipt_window))
                key = (time_state, *heartbeat)
                if key not in fan_window_heartbeats:
                    fan_window_heartbeats[key] = dict(rows=0, bytes=0, example=dict(
                        archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                        byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest()))
                fan_window_heartbeats[key]['rows'] += 1
                fan_window_heartbeats[key]['bytes'] += len(raw)
        if fan_host and isinstance(row, dict) and (timeout := _fan_timeout_group(row)) is not None:
            operation = timeout[2]
            if operation and operation not in fan_timeout_operations and len(fan_timeout_operations) >= 64:
                fan_timeout_omitted += 1
            else:
                if operation:
                    fan_timeout_operations.add(operation)
                if timeout not in fan_timeout_groups:
                    fan_timeout_groups[timeout] = dict(rows=0, bytes=0, example=dict(
                        archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                        byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest()))
                fan_timeout_groups[timeout]['rows'] += 1
                fan_timeout_groups[timeout]['bytes'] += len(raw)
        if adaptation and isinstance(row, dict):
            adapt_key = _adaptation_cold_key(row)
            if adapt_key == ():
                adaptation_unqualified += 1
            elif adapt_key is not None:
                if adapt_key not in adaptation_requests and len(adaptation_requests) >= 256:
                    adaptation_omitted += 1
                else:
                    if adapt_key not in adaptation_requests:
                        adaptation_requests[adapt_key] = dict(rows=0, bytes=0, example=dict(
                            archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                            byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest()))
                    adaptation_requests[adapt_key]['rows'] += 1
                    adaptation_requests[adapt_key]['bytes'] += len(raw)
        wrong_lane_key = (event, writer_bucket) if wrong_sample_lane else None
        snapshot_key = None
        identity_key = None
        request_key = None
        if detailed_volume and (snapshot_end is not None or not native or
                                event in (FIELD_NATIVE_EVENTS if native_low else FOREGROUND_EVENTS)):
            stage = None
            if native and event == 'input-host-cold-return':
                reported_stage = row.get('stage')
                stage = (reported_stage if reported_stage in COLD_RETURN_COPY_STAGES
                         else 'unrecognized-stage')
            elif native and event == 'domain-log-gate':
                enabled, virtual_gate = row.get('enabled'), row.get('virtual')
                if type(enabled) is not bool or type(virtual_gate) is not bool:
                    stage = 'gate-fields-unqualified'
                elif enabled != virtual_gate:
                    stage = 'gate-fields-disagree'
                else:
                    stage = 'gate-on' if enabled else 'gate-off'
            elif native and event == 'display-topology-request-result':
                stage = _display_topology_stage(row)
                if topology_counts is not None:
                    time_state = _receipt_local_time_state(row.get('time'), writer_bucket, topology_local_window)
                    if time_state == 'in-window':
                        mode = row.get('requestedTopology')
                        valid_mode = ('requestedTopology' in row and mode is None if stage == 'invalid-request' else
                                      mode in ('internal', 'external', 'clone', 'extend'))
                        power = _display_topology_power(row, stage)
                        valid_result = stage != 'unrecognized-stage' and valid_mode
                        qualified = valid_result and power['state'] != 'unqualified'
                        time_state = 'in-window-qualified' if qualified else 'in-window-unqualified'
                        if len(topology_locations) < 64:
                            topology_locations.append(dict(
                                timeLocal=row['time'], state=time_state, stage=stage,
                                requestedTopology=mode if valid_mode else None, capturedPower=power,
                                **({'osSubmitted': row['osSubmitted'], 'osResult': row['osResult'],
                                    'topologyReadbackVerified': False} if valid_result else {}),
                                location=dict(archiveSha256=b_sha, member=member, archiveEntryOccurrence=0,
                                              line=line, byteOffset=offset, byteLength=len(raw),
                                              rawLineSha256=hashlib.sha256(raw).hexdigest())))
                    _record_uncertain_receipt(topology_uncertain_locations, time_state, b_sha, member, line, offset, raw)
                    topology_counts[time_state] += 1
            elif native and event == 'rtss-stop-request-result':
                stage = _rtss_stop_stage(row)
                ingress = _rtss_stop_ingress(row)
                if ingress['state'] == 'unqualified':
                    stage = 'unqualified-receipt'
                if rtss_counts is not None:
                    time_state = _receipt_local_time_state(row.get('time'), writer_bucket, rtss_local_window)
                    if time_state == 'in-window':
                        qualified = stage != 'unqualified-receipt'
                        time_state = 'in-window-qualified' if qualified else 'in-window-unqualified'
                        if len(rtss_locations) < 64:
                            fields = ('reason', 'attempted', 'stopped', 'pending', 'error',
                                      'returnedTargets', 'omittedTargets')
                            rtss_locations.append(dict(
                                timeLocal=row['time'], state=time_state, stage=stage, ingress=ingress,
                                **(dict({key: row[key] for key in fields}, targets=[
                                    {key: target[key] for key in ('pid', 'processCreated', 'attempted', 'requested',
                                                                  'exited', 'error', 'reason') if key in target}
                                    for target in row['targets']]) if qualified else {}),
                                location=dict(archiveSha256=b_sha, member=member, archiveEntryOccurrence=0,
                                              line=line, byteOffset=offset, byteLength=len(raw),
                                              rawLineSha256=hashlib.sha256(raw).hexdigest())))
                    _record_uncertain_receipt(rtss_uncertain_locations, time_state, b_sha, member, line, offset, raw)
                    rtss_counts[time_state] += 1
            elif native and event in FOREGROUND_EVENTS:
                stage, terminal = native_foreground_lane_state(event, row)
                foreground_attempts.observe(row, 'resident' if native_low else 'detail', data, offset,
                                            offset + len(raw), writer, terminal, member, 0, line)
                phase = row.get('phase')
                if (event == 'native-foreground-isolation' and row.get('family') == 'gpd' and
                        row.get('desktopMouse') is True and row.get('desktopMouseBackend') == 'ymcc' and
                        isinstance(phase, str) and phase in GPD_MOUSE_RETURN_PHASES):
                    blocker = row.get('admissionBlocker')
                    reason = ('not-applicable' if phase != 'restore-refresh-unverified' else
                              'not-reported' if 'admissionBlocker' not in row else
                              blocker if isinstance(blocker, str) and blocker in GPD_MOUSE_RETURN_BLOCKERS else
                              'unclassified')
                    mouse_key = (phase, reason, writer_bucket)
                    if mouse_key not in mouse_return_groups:
                        mouse_return_groups[mouse_key] = dict(rows=0, bytes=0, example=dict(
                            archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                            byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest()))
                    mouse_return_groups[mouse_key]['rows'] += 1
                    mouse_return_groups[mouse_key]['bytes'] += len(raw)
                if stage is None:
                    stage = ('other-with-repeat-marker' if 'foregroundWaitRepeat' in row else
                             'other-foreground-receipt')
                if foreground_window_groups is not None:
                    time_state = _receipt_local_time_state(row.get('time'), writer_bucket, foreground_local_window)
                    key = (event, stage, writer_bucket, time_state)
                    if key not in foreground_window_groups:
                        placement = ('repeat-wait-in-resident' if native_low and stage == 'reported-repeat-wait' else
                                     'reported-helper-terminal-in-detail' if not native_low and terminal else None)
                        foreground_window_groups[key] = dict(rows=0, bytes=0, lanePlacementWarning=placement, example=dict(
                            archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                            byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest()))
                    foreground_window_groups[key]['rows'] += 1
                    foreground_window_groups[key]['bytes'] += len(raw)
            elif virtual and event in VIRTUAL_PERIODIC_EVENTS:
                stage = kind
            elif host_cost and event == 'usbip-transport-lifecycle':
                evidence = row.get('usbipTransport')
                if not isinstance(evidence, dict):
                    stage = 'observation-unavailable'
                elif evidence.get('state') == 'observation-error':
                    stage = 'observation-error'
                else:
                    phase = evidence.get('phase')
                    stage = phase if phase in USBIP_LIFECYCLE_PHASES else 'phase-unrecognized'
            elif host_exit and isinstance(row, dict):
                stage = host_exit_stage
            snapshot_key = (event, writer_bucket, stage)
            if native and event == 'input-host-cold-return':
                pid, birth = row.get('pid'), row.get('writerProcessCreation100ns')
                if _reported_writer_bucket(pid, birth, None) != 'writer-unresolved':
                    identity_key = (pid, birth, stage)
                request, power = row.get('requestId'), row.get('powerGeneration')
                if (identity_key is not None and stage in COLD_RETURN_COPY_STAGES and
                        type(request) is int and 0 < request < 1 << 64 and
                        type(power) is int and 0 < power < 1 << 64):
                    game = row.get('gameInputVerified')
                    game_state = 'reported-false' if game is False else 'reported-true' if game is True else 'unqualified'
                    request_key = (pid, birth, request, power, stage, game_state)
                    if request_key not in request_groups and len(request_groups) >= 256:
                        request_omitted += 1
                        request_key = None
                else:
                    request_unqualified += 1
            elif target_key is not None:
                pid, birth = row.get('targetPid'), row.get('targetProcessCreation100ns')
                if _reported_writer_bucket(pid, birth, None) != 'writer-unresolved':
                    identity_key = (pid, birth, target_key[0])
            if identity_key is not None and identity_key not in identity_groups and len(identity_groups) >= 256:
                identity_omitted += 1
                identity_key = None
        new_event_example = event not in examples and len(raw) <= 16 * 1024**2
        if (new_event_example or (group is not None and group not in fan_state_groups) or
                (readback_key is not None and readback_key not in readback_groups) or
                (hid_key is not None and hid_key not in hid_groups) or
                (wrong_lane_key is not None and wrong_lane_key not in sample_lane_findings) or
                (target_key is not None and target_key not in recovery_targets) or
                (identity_key is not None and identity_key not in identity_groups) or
                (request_key is not None and request_key not in request_groups) or
                (fan_fault_key is not None and fan_fault_key not in fan_fault_groups) or
                (fan_boundary_key is not None and fan_boundary_key not in fan_boundary_groups) or
                (snapshot_key is not None and snapshot_key not in snapshot_groups)):
            example = dict(archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                           byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest())
            if new_event_example:
                examples[event] = example
            if group is not None and group not in fan_state_groups:
                fan_state_groups[group] = dict(rows=0, bytes=0, example=example)
            if readback_key is not None and readback_key not in readback_groups:
                readback_groups[readback_key] = dict(rows=0, bytes=0, example=example)
            if hid_key is not None and hid_key not in hid_groups:
                hid_groups[hid_key] = dict(rows=0, bytes=0, example=example)
            if snapshot_key is not None and snapshot_key not in snapshot_groups:
                snapshot_groups[snapshot_key] = dict(rows=0, bytes=0, example=example)
            if wrong_lane_key is not None and wrong_lane_key not in sample_lane_findings:
                sample_lane_findings[wrong_lane_key] = dict(rows=0, bytes=0, example=example)
            if target_key is not None and target_key not in recovery_targets:
                recovery_targets[target_key] = dict(rows=0, bytes=0, example=example)
            if identity_key is not None and identity_key not in identity_groups:
                identity_groups[identity_key] = dict(rows=0, bytes=0, example=example)
            if request_key is not None and request_key not in request_groups:
                request_groups[request_key] = dict(rows=0, bytes=0, example=example)
            if fan_fault_key is not None and fan_fault_key not in fan_fault_groups:
                fan_fault_groups[fan_fault_key] = dict(rows=0, bytes=0, example=example)
            if fan_boundary_key is not None and fan_boundary_key not in fan_boundary_groups:
                fan_boundary_groups[fan_boundary_key] = dict(rows=0, bytes=0, example=example)
        if group is not None:
            fan_state_groups[group]['rows'] += 1
            fan_state_groups[group]['bytes'] += len(raw)
        if readback_key is not None:
            readback_groups[readback_key]['rows'] += 1
            readback_groups[readback_key]['bytes'] += len(raw)
        if hid_key is not None:
            hid_groups[hid_key]['rows'] += 1
            hid_groups[hid_key]['bytes'] += len(raw)
        if snapshot_key is not None:
            snapshot_groups[snapshot_key]['rows'] += 1
            snapshot_groups[snapshot_key]['bytes'] += len(raw)
        if wrong_lane_key is not None:
            sample_lane_findings[wrong_lane_key]['rows'] += 1
            sample_lane_findings[wrong_lane_key]['bytes'] += len(raw)
        if target_key is not None:
            recovery_targets[target_key]['rows'] += 1
            recovery_targets[target_key]['bytes'] += len(raw)
            if recovery_local_window is not None:
                relation = _local_time_state(row.get('time'), recovery_local_window)
                signal = None
                if target_key[0] == 'exit-intent-probe':
                    opened, signalled = row.get('open'), row.get('signalled')
                    signal = ('signalled' if signalled is True else 'not-signalled') if (
                        opened is True and type(signalled) is bool) else (
                        'handle-not-open' if opened is False and 'signalled' not in row else 'unqualified')
                beat = row['beat'] if target_key[0] == 'recovery-deferred-lifecycle' else None
                group = recovery_window_groups.setdefault((relation, *target_key, signal, beat), dict(rows=0, examples=[]))
                group['rows'] += 1
                proof = dict(archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                             byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest())
                if len(group['examples']) < 2:
                    group['examples'].append(proof)
                else:
                    group['examples'][1] = proof
        if identity_key is not None:
            identity_groups[identity_key]['rows'] += 1
            identity_groups[identity_key]['bytes'] += len(raw)
        if request_key is not None:
            request_groups[request_key]['rows'] += 1
            request_groups[request_key]['bytes'] += len(raw)
        if fan_fault_key is not None:
            fan_fault_groups[fan_fault_key]['rows'] += 1
            fan_fault_groups[fan_fault_key]['bytes'] += len(raw)
        if fan_boundary_key is not None:
            group = fan_boundary_groups[fan_boundary_key]
            group['rows'] += 1
            group['bytes'] += len(raw)
            if fan_boundary_key[2] in ('entered', 'scope-ended'):
                mode = fan_background_submitted_mode(row)
                if mode is not None:
                    bucket = group.setdefault('backgroundSubmittedFanModes', {}).setdefault(mode, dict(rows=0, bytes=0))
                    bucket['rows'] += 1
                    bucket['bytes'] += len(raw)
        offset += len(raw)
    result = {}
    if foreground_window_groups is not None:
        result['foregroundLocalWindowV1'] = dict(
            startLocal=foreground_local_window[0].isoformat(timespec='milliseconds'),
            endLocalExclusive=foreground_local_window[1].isoformat(timespec='milliseconds'),
            lane='resident' if native_low else 'detail',
            groups=[dict(event=event, stage=stage, reportedWriter=writer_state, timeState=time_state, **group)
                    for (event, stage, writer_state, time_state), group in sorted(foreground_window_groups.items())],
            scope='Complete retained rows, partitioned per member. Only in-window export-writer rows match the '
                  'reported writer and local bounds. Placement warnings describe observed rows only, not whether '
                  'another member retained them. No live rate, helper execution count, hardware return, or game input proof.')
    if tdp_resume_groups is not None:
        result['tdpResumeReceiptVolumeV1'] = dict(
            groups=[dict(event=event, lifecycleStep=step, pidState=pid_state, **entry)
                    for (event, step, pid_state), entry in sorted(tdp_resume_groups.items())],
            scope='Complete retained source=resume rows per member. Up to eight examples per group, in file order. '
                  'PID and run tag do not bind the export process instance. No operation joining, window '
                  'attribution, hardware write, or independent readback proof.')
    if tdp_window_groups is not None:
        result['tdpResumeLocalWindowV1'] = dict(
            startLocal=tdp_local_window[0].isoformat(timespec='milliseconds'),
            endLocalExclusive=tdp_local_window[1].isoformat(timespec='milliseconds'),
            groups=[dict(event=event, lifecycleStep=step, pidState=pid_state, timeState=time_state, **entry)
                    for (event, step, pid_state, time_state), entry in sorted(tdp_window_groups.items())],
            scope='Reported Native device wall time only. PID comparison remains advisory. No clock calibration, '
                  'operation joining, completeness, hardware write, or independent readback proof.')
    if steam_sleep_counts is not None:
        result['steamSleepReceiptVolumeV1'] = dict(
            counts=[dict(event=event, reportedWriter=writer_state, receiptState=state, rows=count)
                    for (event, writer_state, state), count in sorted(steam_sleep_counts.items())],
            examples=steam_sleep_locations,
            omittedExamples=sum(steam_sleep_counts.values()) - len(steam_sleep_locations),
            scope='Complete retained rows per member. Writer identity is from the log envelope, not the game. '
                  'First eight examples per event and writer bucket, in file order. '
                  'Reported game target and input flags are not independent game observation. '
                  'No time-window attribution or cross-member merging. Dispatch, budget and report saving are '
                  'separate observations, not execution, input delivery or page consumption.')
    if topology_counts is not None:
        result['displayTopologyLocalWindowV1'] = _receipt_window_view(
            topology_counts, topology_locations, topology_uncertain_locations)
    if rtss_counts is not None:
        result['rtssStopLocalWindowV1'] = _receipt_window_view(rtss_counts, rtss_locations, rtss_uncertain_locations)
    if fan_window_groups is not None:
        result['fanHostReceiptWindowV1'] = dict(
            startUtcEpochMs=fan_receipt_window[0], endUtcEpochMsExclusive=fan_receipt_window[1],
            memberRole='fault-ledger' if fan_fault else 'runtime',
            groups=[dict(timeState=state, event=event, **entry)
                    for (state, event), entry in sorted(fan_window_groups.items())],
            heartbeatGroups=[dict(timeState=state, event=event, outcome=outcome, encoding=encoding, **entry)
                             for (state, event, outcome, encoding), entry in sorted(fan_window_heartbeats.items())],
            inWindowRowsBeyondInstanceLimit=fan_window_instances_omitted,
            inWindowByInstance=[dict(processId=pid, hostInstanceId=instance,
                                     events=[dict(event=event, **entry) for event, entry in sorted(events.items())])
                                for (pid, instance), events in sorted(fan_window_instances.items())],
            scope='Retained complete Fan Host event lines, reported UTC receipt time only. No cross-member totals, '
                  'clock calibration, operation time or field acceptance; missing evidence is not zero activity.')
    if capture_groups is not None:
        result['inputHostCostCaptureWindowV1'] = dict(
            startUtcEpochMs=cost_capture_window[0], endUtcEpochMsExclusive=cost_capture_window[1],
            groups=capture_groups, scope='Reported wall-clock capture points of retained deferred MSI cost rows; '
                'no capture duration containment, worker emission timing, clock calibration, session or gate proof.')
    if adaptation:
        result['adaptationColdReturnVolumeV1'] = dict(unqualifiedRows=adaptation_unqualified,
            rowsBeyondGroupLimit=adaptation_omitted,
            groups=[dict(pid=pid, creation100ns=birth, requestId=request, powerGeneration=power, stage=stage,
                         pending=pending, returned=returned, gameInputField=game, **entry)
                    for (pid, birth, request, power, stage, pending, returned, game), entry
                    in sorted(adaptation_requests.items())])
    if name == 'fan-api.log':
        result['fanStateReadSourcesV1'] = [
            dict(event=event, diagnosticSource=source, reportedWriter=reported_writer,
                 callerClass=FAN_STATE_SOURCES.get(source, 'unattributed'), **data)
            for (event, source, reported_writer), data in sorted(fan_state_groups.items())]
    if virtual:
        result['virtualGamepadFrequencyV1'] = [dict(kind=kind, reportedWriter=bucket, **entry)
                                               for (kind, bucket), entry in sorted(frequency.items())]
        result['virtualWriterEnvelopeRowsByStateV1'] = dict(virtual_identity_states)
    if virtual_samples:
        result['virtualSampleWrongLaneV1'] = [dict(event=event, reportedWriter=bucket, **entry)
            for (event, bucket), entry in sorted(sample_lane_findings.items())]
    if virtual_window_groups is not None:
        result['virtualLaneLocalWindowV1'] = dict(
            startLocal=virtual_local_window[0].isoformat(timespec='milliseconds'),
            endLocalExclusive=virtual_local_window[1].isoformat(timespec='milliseconds'),
            groups=[dict(kind=kind, timeState=state, reportedWriter=bucket, **entry)
                    for (kind, state, bucket), entry in sorted(virtual_window_lanes.items())],
            uncertainLowFrequencyGroupsV1=[dict(kind=kind, timeState=state, reportedWriter=bucket, **entry)
                for (kind, state, bucket), entry in sorted(virtual_window_uncertain_low.items())],
            unclassifiedWrongLaneGroups=[dict(event=event, timeState=state, reportedWriter=bucket, **entry)
                                         for (event, state, bucket), entry in
                                         sorted(virtual_window_unclassified_wrong_lane.items())],
            inWindowEvidenceEventsV1=dict(
                groupLimit=VIRTUAL_WINDOW_EVIDENCE_EVENT_LIMIT,
                omitted=virtual_window_evidence_omitted,
                groups=[dict(kind=kind, event=event or None, reportedWriter=bucket, **entry)
                        for (kind, event, bucket), entry in sorted(virtual_window_evidence_events.items())]),
            scope='Per-member complete retained rows and raw bytes. Only rows bound to the export writer with valid '
                  'local time have observed time bounds. Bounds do not show continuous coverage, cross-member '
                  'uniqueness, rate or savings.')
        result['virtualPeriodicLocalWindowV1'] = dict(
            startLocal=virtual_local_window[0].isoformat(timespec='milliseconds'),
            endLocalExclusive=virtual_local_window[1].isoformat(timespec='milliseconds'),
            groups=[dict(event=event, timeState=state, reportedWriter=bucket, **entry)
                    for (event, state, bucket), entry in sorted(virtual_window_groups.items())],
            scope='Complete retained periodic rows only. Exact reported export PID/birth required for local-time placement. '
                  'Unplaced possible-window rows are not counted as bound; valid stamps outside the supplied window '
                  'are excluded from that subset even when their writer is unknown. '
                  'Wall steps follow consecutive selected rows of one event in file order, within this member and window. '
                  'No UTC conversion, DST/clock correction, producer cadence, event rate, gate or CPU proof. '
                  'Failure rows, full retained volumes and lane violations remain in their original views.')
    if readback_groups:
        result['systemXinputReadbackSelectionsV1'] = [
            dict(selection=selection, reportedWriter=bucket, **entry)
            for (selection, bucket), entry in sorted(readback_groups.items())]
    if hid_groups:
        result['commonHidObservationSelectionsV1'] = [
            dict(selection=kind, reason=reason, reportedWriter=bucket, **entry)
            for (kind, reason, bucket), entry in sorted(hid_groups.items())]
    if recovery:
        result['recoveryTargetVolumeV1'] = [dict(event=event, targetIdentity=state, **entry)
            for (event, state), entry in sorted(recovery_targets.items())]
        if recovery_local_window is not None:
            result['recoveryLocalWindowV1'] = dict(
                startLocal=recovery_local_window[0].isoformat(timespec='milliseconds'),
                endLocalExclusive=recovery_local_window[1].isoformat(timespec='milliseconds'),
                groups=[dict(windowRelation=relation,event=event,targetIdentity=state, **entry,
                             **({'exitIntentProbeState': signal} if signal is not None else {}),
                             **({'lifecycleDeferralBoundary': beat} if beat is not None else {}))
                        for (relation,event,state,signal,beat),entry in sorted(recovery_window_groups.items())],
                scope='Retained service lifecycle/decision receipts by reported local labels and target identity. '
                      'No service-to-target inheritance, action join, continuous coverage or restart proof.')
    if fan_fault:
        result['fanFaultEnvelopeVolumeV1'] = [dict(event=event, envelopeState=state, **entry)
            for (event, state), entry in sorted(fan_fault_groups.items())]
    if fan_host:
        if snapshot_end is not None:
            result['fanHostInstanceVolumeV1'] = dict(
                rowsWithoutQualifiedInstance=fan_instance_unqualified, rowsBeyondInstanceLimit=fan_instance_omitted,
                groups=[dict(processId=pid, hostInstanceId=instance, **group)
                        for (pid, instance), group in sorted(fan_instances.items())])
        result['fanPowerBoundaryVolumeV1'] = [dict(event=event, route=route, phase=phase, **entry)
            for (event, route, phase), entry in sorted(fan_boundary_groups.items())]
        result['fanHeartbeatVolumeV1'] = [dict(event=event, outcome=outcome, encoding=encoding, **entry)
            for (event, outcome, encoding), entry in sorted(fan_heartbeat_groups.items())]
        result['fanTimeoutEvidenceVolumeV1'] = dict(
            memberRole='fault-ledger' if fan_fault else 'runtime', rowsBeyondGroupLimit=fan_timeout_omitted,
            scope='Selected member segment only. No cross-member totals, call joins, elapsed-time or recovery inference.',
            groups=[dict(event=event, outcome=outcome, operation=operation or None, **entry)
                    for (event, outcome, operation), entry in sorted(fan_timeout_groups.items())])
    if native_low or (snapshot_end is not None and native):
        result['coldReturnRequestVolumeV1'] = dict(
            rowsWithoutQualifiedRequest=request_unqualified, rowsBeyondGroupLimit=request_omitted,
            groups=[dict(pid=pid, creation100ns=birth, requestId=request, powerGeneration=power,
                         stage=stage, gameInputField=game, **entry)
                    for (pid, birth, request, power, stage, game), entry in sorted(request_groups.items())])
    if snapshot_end is not None:
        if native or recovery:
            result['coldReturnProcessIdentityEvidenceV1'] = dict(
                rowsBeyondGroupLimit=identity_omitted,
                groups=[dict(pid=pid, creation100ns=birth, observation=label, **entry)
                        for (pid, birth, label), entry in sorted(identity_groups.items())])
    if detailed_volume:
        result['rowsByParseState'] = dict(parse_rows)
        volume_key = ('selectedNativeReceipts' if native and snapshot_end is None else 'eventWriterVolumeV1')
        result[volume_key] = [dict(event=event, reportedWriter=bucket, stage=stage, **entry)
            for (event, bucket, stage), entry in sorted(snapshot_groups.items(), key=lambda item: (
                -item[1]['bytes'], item[0][0], item[0][1], item[0][2] or ''))]
    if foreground_attempts is not None:
        if native_low or mouse_return_groups:
            result['gpdMouseReturnReceiptVolumeV1'] = dict(
                scope='Selected member segment; self-reported GPD/YMCC desktop mouse receipts only. '
                      'No lease pairing, session-window attribution, physical return, game input or cursor proof.',
                groups=[dict(phase=phase, admissionBlocker=reason, reportedWriter=bucket, **entry)
                        for (phase, reason, bucket), entry in sorted(mouse_return_groups.items())])
        attempts = foreground_attempts.result(False, b_sha)
        if attempts is not None:
            attempts['scope'] = ('Selected byte segment of one Native member; per-role reported identities and raw '
                                 'line copies only. Not a cross-member count, event rate or device outcome.')
            result['foregroundRefreshAttemptVolumeV1'] = attempts
    return dict(result, deltaBytes=(len(data) if snapshot_end is None else snapshot_end) - start, deltaLines=sum(counts.values()),
                rowsByReportedWriter=dict(writer_rows), events=[dict(event=event, rows=counts[event], bytes=sizes[event],
                example=examples.get(event)) for event in sorted(counts, key=lambda event: (-sizes[event], event))])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('earlier', type=Path)
    parser.add_argument('later', type=Path, nargs='?')
    parser.add_argument('--snapshot', action='store_true', help='measure retained root members in exactly one ZIP')
    parser.add_argument('--member', action='append', required=True)
    parser.add_argument('--recover-first-rotation', action='store_true',
                        help='when the active prefix is missing, check the later .1 and report active bytes separately')
    args = parser.parse_args()
    if args.snapshot and (args.later is not None or args.recover_first_rotation):
        parser.error('--snapshot requires one ZIP and does not support rotation recovery')
    if not args.snapshot and args.later is None:
        parser.error('provide two ZIPs for delta mode or use --snapshot')
    try:
        result = (measure_snapshot(args.earlier, args.member) if args.snapshot else
                  measure(args.earlier, args.later, args.member, recover_first_rotation=args.recover_first_rotation))
        print(json.dumps(result, ensure_ascii=True, indent=2))
    except (ValueError, *ZIP_READ_ERRORS) as exc:
        parser.error(str(exc))


if __name__ == '__main__':
    main()
