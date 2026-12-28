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

from ai_log_reader import (NEPTUNE_CAPTURE_FILES, NEPTUNE_NO_SNAPSHOT_REASONS, gyro_route_conflict, capture_volume_key, capture_volume_add, capture_physical_volume,
                           mouse_backend_defaults_projection, mouse_empty_foreground_projection, mouse_isolation_snapshot, mouse_observer_identity,
                           native_frame_activity as _native_frame_activity, virtual_repeat_kind, VIRTUAL_FRAME_FILES, VIRTUAL_EVENT_FILES, dedicated_periodic_frame, frame_snapshot_kind, FAN_POWER_ENVELOPE_EVENTS, FAN_RUNTIME_ENVELOPE_DEFAULTS, MAX_MEMBERS, ZIP_READ_ERRORS,
                           _reader_manifest_export_operation, _reported_writer_bucket, canonical_name, BUS_RATE_EVENTS, bus_rate_period, observe_bus_after_start, observe_bus_interruption, bus_low_tick_state, bus_reference_state,
                           neptune_pair_gate, neptune_processor_path, neptune_status_shape, gyro_host_binding, motion_trigger_gate, motion_trigger_observation,
                           common_hid_read_encoding_state, evidence_json_loads, fan_runtime_envelope_projection,
                           export_operation_record, virtual_journal_writer_copies, virtual_step_producer_copies)
from log_lane_audit import (cost_append_tail_lines, cost_compacted_tail_lines, _stream_time_bounds, _valid_utc_filetime, COLD_RETURN_COPY_STAGES, FAN_WAKE_CURVE_RECEIPT, FAN_WAKE_CURVE_ROOT_MEMBER,
                            SENSOR_RETIREMENT_EVENTS, native_sensor_retirement_record,
                            gyro_power_observation_record, native_finite_outcome_record,
                            mouse_mode_context_freshness, mouse_mode_context_projection, mouse_pending_request_projection,
                            mouse_exit_release_outcome,
                            mouse_shortcut_submit_projection, mouse_shortcut_cancel_projection,
                            mouse_mode_cycle_projection, mouse_shortcut_receipt_state,
                            mouse_legacy_hold_reset_projection, mouse_legacy_route_blocked_projection,
                            NATIVE_DETAIL_ROOT_MEMBER, NATIVE_LOW_ROOT_MEMBER,
                            SNAPSHOT_WRITER_BOUNDARIES,
                            ForegroundRefreshAttemptVolume, archive_attempt_context_record, buffered_native_sink_evidence,
                            SYSTEM_XINPUT_READBACK, hidhide_writer_lane_state, QUARANTINE_OBSERVATIONS, VIRTUAL_PERIODIC_EVENTS, copy_observation_evidence, cost_compaction_member_evidence,
                            fan_host_power_boundary_lane_state, FAN_POWER_BOUNDARY_REPEAT_STATES,
                            domain_writer_envelope_record, event_name, periodic_result_shape, fan_background_submitted_mode, fan_wake_curve_receipt_evidence, frontend_detail_export_members,
                            input_host_exit_record, msi_cost_budget_evidence, msi_cost_deferred_window_identity, native_foreground_lane_state,
                            system_xinput_readback_selection, virtual_sampling_wrong_lane, virtual_frame_wrong_lane,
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
VIRTUAL_TRANSITIONS = frozenset(('input-signal-activity', 'focus-shortcut-input',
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
FIELD_NATIVE_EVENTS = FOREGROUND_EVENTS | frozenset(('domain-log-gate', 'input-host-cold-return','oem-shortcut-edge-delivery','shortcut-frontend-button',
    'input-host-switch-execution', 'input-host-switch-verification', 'input-host-command-result',
    'input-host-late-hide-decision', 'hidhide-cli-writer', 'hidhide.unplugged-unhide',
    'display-topology-request-result', 'rtss-stop-request-result'))
DISPLAY_TOPOLOGY_STAGES = frozenset(('invalid-request', 'power-refused-before-submit',
    'receipt-retired-after-submit', 'os-rejected', 'os-accepted-no-readback'))
RTSS_STOP_OK = frozenset(('stopped', 'already-stopped'))
SNAPSHOT_PRIORITY_EVENTS = VIRTUAL_PERIODIC_EVENTS | VIRTUAL_TRANSITIONS | HOST_COST_EVENTS | frozenset((
    'hidhide-cli-writer', 'domain-log-gate', 'input-host-cold-return', 'input-host-switch-execution', 'input-host-switch-verification',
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


class _FanPageAnchors:
    # Only compact receipts and digests. A later duplicate can invalidate
    # an earlier apparent match, so defer classification until segment end.
    limit=8192
    fields=('state','powerState','resumePhase','powerOperationGeneration','powerOperationAttempt',
            'controlAccepting','leaseGeneration','unknownState','hcCloseCleanupPending','hardwareWritesEnabled',
            'hardwareWritesObserved','oemRestoreConfirmed','recoveryReadbackRequired','lastTemperatureC','currentDutyPercent')

    def __init__(self):
        self.full={}
        self.references=[]
        self.writers={}
        self.partial=self.overflow=False

    def observe(self,row,writer,position):
        if self.overflow or self.partial:
            return
        if not isinstance(row,dict):
            self.partial=True
            return
        v=row.get('details')
        if (row.get('event')!='api.response' or not isinstance(v,dict) or
                v.get('diagnosticSource')!='page-telemetry' or 'stateSnapshot' not in v):
            return
        if len(self.full)+len(self.references)>=self.limit:
            self.overflow=True
            return
        snap=v['stateSnapshot']
        full=isinstance(snap,dict) and snap.get('kind')=='full'
        key=v.get('requestId')
        generation=v.get('generation')
        valid_id=lambda s:isinstance(s,str) and re.fullmatch('[0-9a-f]{32}',s)
        qualified=(writer!='writer-unresolved' and type(generation) is int and 0<=generation<2**53 and valid_id(key))
        context=(row.get('writerPid'),row.get('writerProcessCreation100ns'),generation)
        response,receipt=v.get('response'),v.get('receipt')
        digest=None
        if (qualified and type(v.get('observationSchemaVersion')) is int and v['observationSchemaVersion']==2
                and v.get('method')=='GET' and v.get('path')=='/api/state' and type(v.get('status')) is int
                and v['status']==200 and all(v.get(k) is True for k in ('ok','bodyComplete','bodyCompleteObserved','receiptValid'))
                and isinstance(receipt,dict) and receipt.get('ok') is True and isinstance(response,dict)
                and response.get('state')=='Ready' and response.get('controlAccepting') is True
                and response.get('hardwareWritesEnabled') is True and response.get('unknownState') is False
                and response.get('hcCloseCleanupPending') is False and response.get('oemRestoreConfirmed') is False):
            projected={k:response[k] for k in self.fields if k in response}
            if full or len(projected)==len(response):
                try:
                    digest=hashlib.sha256(json.dumps([projected,receipt],sort_keys=True,allow_nan=False).encode()).digest()
                except (ValueError,RecursionError):
                    pass
        if not full and (not isinstance(snap,dict) or snap.get('kind')!='unchanged'):
            return
        if writer not in self.writers:
            self.writers[writer]=dict(fullRows=0,fullBytes=0,referenceBytes=0,counts=Counter(),first={})
        bucket=self.writers[writer]
        if full:
            bucket['fullRows']+=1
            bucket['fullBytes']+=position[2]
            if qualified:
                identity=context+(key,)
                self.full[identity]=None if identity in self.full else (position,digest if len(snap)==1 else None)
            return
        bucket['referenceBytes']+=position[2]
        base=snap.get('baselineRequestId')
        identity=context+(base,) if digest and len(snap)==2 and valid_id(base) and base!=key else None
        self.references.append((identity,position,digest,writer))

    @staticmethod
    def relation(full,key,position,digest):
        entry=full.get(key)
        return ('invalid-reference' if key is None else 'not-in-segment' if key not in full else
                'duplicate-baseline' if entry is None else 'not-earlier' if entry[0][0]>=position[0] else
                'invalid-baseline' if not entry[1] else 'projection-conflict' if entry[1]!=digest else 'consistent')

    def prefix_context(self,data,start,preceding_lines,writer,locate):
        # Never add prefix rows to the measured suffix. Scan only the same
        # member, including all prefix duplicates, once for all references.
        if start>8*1024**2 or preceding_lines>65536:
            return dict(state='prefix-over-budget')
        if data[start-1]!=10 or data.count(b'\n',0,start)!=preceding_lines:
            return dict(state='unbound-prefix')
        prefix=_FanPageAnchors()
        stream=io.BytesIO(data)
        for number in range(1,preceding_lines+1):
            offset=stream.tell()
            raw=stream.readline()
            try:
                row=_log_json_object(raw,'utf-8-sig' if offset==0 else 'utf-8')
            except (ValueError,UnicodeError,RecursionError):
                return dict(state='partial')
            if not isinstance(row,dict):
                return dict(state='partial')
            schema=row.get('writerEnvelopeSchema')
            bucket=(_reported_writer_bucket(row.get('writerPid'),row.get('writerProcessCreation100ns'),writer)
                    if type(schema) is int and schema==1 else 'writer-unresolved')
            prefix.observe(row,bucket,(number,offset,len(raw)))
            if prefix.overflow:
                return dict(state='index-limit')
        counts,first,by_writer=Counter(),{},{}
        for key,position,digest,bucket in self.references:
            prior=key in prefix.full
            full=prefix.full if prior else self.full
            state=('duplicate-baseline' if prior and key in self.full else self.relation(full,key,position,digest))
            if state=='consistent':
                state='prefix-consistent' if prior else 'segment-consistent'
            elif state=='not-in-segment':
                state='not-in-member'
            counts[state]+=1
            by_writer.setdefault(bucket,Counter())[state]+=1
            if state not in first:
                pair=first[state]=dict(reference=locate(*position))
                if full.get(key) and state!='duplicate-baseline':
                    pair['baseline']=locate(*full[key][0])
        return dict(state='reviewed',counts=counts,first=first,byWriterV1=by_writer,
                    scope='Same suffix references with earlier bytes of this member inspected. '
                          'Not additional rows, a cross-volume join or proof of delivery.')

    def summary(self,locate):
        if self.overflow or self.partial:
            return dict(state='index-limit' if self.overflow else 'partial')
        counts,first=Counter(),{}
        for key,position,digest,writer in self.references:
            entry=self.full.get(key)
            state=self.relation(self.full,key,position,digest)
            counts[state]+=1
            group=self.writers[writer]
            group['counts'][state]+=1
            if state not in group['first']:
                example=group['first'][state]=dict(reference=locate(*position))
                if entry:
                    example['baseline']=locate(*entry[0])
                first.setdefault(state,example)
        return dict(state='reviewed',counts=counts,first=first,byWriterV1=self.writers,
                    scope='Physical references within this segment only. Full rows count claims, not valid anchors. '
                          'Writer buckets partition physical bytes vs export PID/birth, not time or activity. '
                          'Same writer PID/birth, generation, '
                          'unique earlier full ID, retained fields and receipt. No reconstruction, '
                          'cross-rotation search, delivery or loss inference.')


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
    if row.get('atUtc') != stamp or _fan_instance_key(row) is None:
        return None
    return _reported_utc_ms(stamp)


def _reported_utc_ms(stamp):
    if not isinstance(stamp, str) or not FAN_UTC_STAMP.fullmatch(stamp):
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
    # File lane and event name alone do not identify a repeated boundary.
    # Use the same schema, scope and repeat checks as the full lane audit.
    cadence=fan_host_power_boundary_lane_state(row) or 'hook-status'
    return event, route, phase, cadence


def _check_members(members):
    if not 1 <= len(members) <= 8 or len(set(members)) != len(members) or any(
            not re.fullmatch(r'[A-Za-z0-9_.-]{1,120}', name) or name in ('.', '..') for name in members):
        raise ValueError('specify 1 to 8 distinct exact root member names')


def field_inventory_schema_valid(document, scope):
    return (isinstance(document,dict) and type(document.get('schemaVersion')) is int and
            document['schemaVersion']==1 and document.get('evidenceScope')==scope and
            isinstance(document.get('files'),list) and len(document['files'])<=4096)


def _field_inventory_document(archive, name, scope, operation, *, native_out=None):
    entries = [i for i in archive.infolist() if i.filename.casefold() == name]
    if len(entries) != 1 or entries[0].orig_filename != name:
        return None, dict(state='missing' if not entries else 'ambiguous')
    if entries[0].is_dir() or not 0 < entries[0].file_size <= 8 * 1024**2:
        return None, dict(state='invalid-member-size')
    try:
        from ai_log_reader import checked_zip_member_bytes
        data = checked_zip_member_bytes(entries[0],archive.read(entries[0]))
        document = evidence_json_loads(data)
    except (ValueError, UnicodeError, RecursionError, NotImplementedError, *ZIP_READ_ERRORS):
        return None, dict(state='unreadable')
    binding = dict(sha256=hashlib.sha256(data).hexdigest(), bytes=len(data))
    # A valid operation-bound build claim does not require a full file
    # inventory. Never extend that narrower qualification to open counters.
    if native_out is not None and name=='log-export-availability.json' and operation:
        from log_lane_audit import running_native_record
        native_out.update(running_native_record(document,operation))
    if not field_inventory_schema_valid(document, scope):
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


def _cost_tuple(value):
    host,run=value.get('hostInstanceId'),value.get('runId')
    if (not isinstance(host,str) or not FAN_GUID_N.fullmatch(host) or host=='0'*32
            or not isinstance(run,str) or not re.fullmatch(r'[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}',run)
            or run.replace('-','')=='0'*32
            or any(type(value.get(k)) is not int or not 0<value[k]<1<<64 for k in ('epoch','powerGeneration'))):
        return None
    return host,run,value['epoch'],value['powerGeneration']


def _cost_rejection_state(row,qualified):
    meta=row.get('msiCostWindowDeferred')
    if not isinstance(meta,dict) or 'costRejectV1' not in meta:
        return 'unreported'
    values=meta['costRejectV1']
    queue=meta.get('queue')
    total=queue.get('Dropped') if isinstance(queue,dict) else None
    if (not qualified or meta.get('version')!=4 or not isinstance(values,list) or len(values)!=2
            or any(type(n) is not int or not 0<=n<1<<63 for n in (*values,total))):
        return 'invalid'
    # Each cost rejection increments the shared counter first. Only the
    # later deferred queue snapshot bounds this pair, not signalLogWriter.
    before,post=values
    if before+post>total:
        return 'inconsistent'
    return ('both' if before and post else 'precheck' if before else 'post' if post else 'none-observed')


class _CostRequestSpacing:
    """Decompose a measured worker/frame difference on the Host monotonic clock."""
    def __init__(self):
        self.previous=None
        self.groups=Counter()
        self.excluded=Counter()
        self.peak=None
        self.stages=Counter()
        self.examples={}

    @staticmethod
    def _parts(meta,start,tick,delay):
        # runtime.Tick is captured inside _readRuntime, before it returns.
        flag,runtime=meta.get('flagReadMs'),meta.get('runtimeReadMs')
        if any(type(v) is not int or not 0<=v<1<<63 for v in (flag,runtime)):
            return None
        prefix=tick-start-flag
        if not 0<=prefix<=runtime or start+flag+runtime>=1<<63:
            return None
        return delay,flag,prefix

    def observe(self,row,stage,line,offset,size):
        old,self.previous=self.previous,None
        identity=_cost_tuple(row)
        if not identity or stage not in ('baseline','measured-zero','measured-positive'):
            self.excluded['unqualified-context']+=1
            return
        meta=row['msiCostWindowDeferred']
        request,start,delay=(meta.get(k) for k in ('requestedTick','workerStartedTick','queueDelayMs'))
        tick=meta['runtimeObservationTick']
        if (meta['runtimeControllerGenerationCurrent'] is not True
                or any(type(v) is not int or not 0<=v<1<<63 for v in (request,start,delay))
                or not request<=start<=tick or start-request!=delay):
            self.excluded['unverified-clock']+=1
            return
        key=(row['writerPid'],row['writerBirthFileTime'],identity,meta['controllerGeneration'])
        current=(line,offset,size)
        parts=self._parts(meta,start,tick,delay)
        self.previous=(key,request,tick,parts,current)
        if stage=='baseline' or old is None or old[-1][0]!=line-1:
            self.excluded['baseline-or-no-neighbor']+=1
            return
        prior,req0,tick0,parts0,previous=old
        if key!=prior:
            self.excluded['different-context']+=1
            return
        if request<=req0 or start<tick0 or tick-tick0!=meta['runtimeWindowMs']:
            self.excluded['interval-unverified']+=1
            return
        gap=request-req0
        shift=(tick-request)-(tick0-req0)
        excess=gap-row['windowMs']
        self.groups['both' if excess and shift else 'request-only' if excess else
                    'offset-only' if shift else 'neither']+=1
        if parts and parts0:
            delta=[y-x for x,y in zip(parts0,parts)]
            changed=[k for k,v in zip(('request-to-start','flag','runtime-prefix'),delta) if v]
            label=('mixed' if len(changed)>1 else changed[0] if changed else 'unchanged')
            self.stages[label]+=1
            if changed and label not in self.examples:
                self.examples[label]=dict(previous=previous,current=current,deltaMs=delta,offsetChangeMs=shift)
        difference=excess+shift
        if difference and (not self.peak or abs(difference)>abs(self.peak['workerMinusFrameMs'])):
            self.peak=dict(previous=previous,current=current,requestGapMs=gap,frameMs=row['windowMs'],
                workerMs=tick-tick0,requestMinusFrameMs=excess,offsetChangeMs=shift,workerMinusFrameMs=difference)

    def result(self,data,digest,member):
        out=dict(compared=sum(self.groups.values()),groups=dict(self.groups),excluded=dict(self.excluded),
            scope='Adjacent matching Host rows only. Worker minus frame = request gap minus frame + '
                  'change in observation minus request offset. Both terms may cancel. Not queue latency, '
                  'rejection, lost frames or alignment with Native clocks.')
        def locate(pair):
            result=pair.copy()
            for role in ('previous','current'):
                line,offset,size=pair[role]
                result[role]=dict(archiveSha256=digest,member=member,archiveEntryOccurrence=0,
                    line=line,byteOffset=offset,byteLength=size,
                    rawLineSha256=hashlib.sha256(data[offset:offset+size]).hexdigest())
            return result
        out['offsetStagesV1']=dict(groups=dict(self.stages),excluded=out['compared']-sum(self.stages.values()),
            examples={k:locate(v) for k,v in self.examples.items()},
            scope='Current minus previous [request to worker start, flag read, flag return to runtime tick] '
                  'in coarse Host ms. Components can cancel. Not pure queue wait, full runtime cost or CPU.')
        if self.peak:
            out['largestAbsoluteDifferenceV1']=locate(self.peak)
        return out


class _CostRejectIntervals:
    """One predecessor only. Shared drops and cost rejections are not sampled atomically."""
    def __init__(self):
        self.previous=None
        self.groups={}
        self.compared=0
        self.excluded=Counter()

    def observe(self,row,rejection,span,line,offset,size):
        old,self.previous=self.previous,None
        if rejection in ('unreported','invalid','inconsistent'):
            return
        meta=row['msiCostWindowDeferred']
        identity=_cost_tuple(row)
        if (not identity or span in ('unqualified','unreported','read-unavailable')
                or meta['runtimeControllerGenerationCurrent'] is not True):
            self.excluded['unqualified-context']+=1
            return
        key=(row['writerPid'],row['writerBirthFileTime'],identity,meta['controllerGeneration'])
        tick=meta['runtimeObservationTick']
        before,post=meta['costRejectV1']
        dropped=meta['queue']['Dropped']
        current=(line,offset,size)
        self.previous=(key,tick,before,post,dropped,current)
        if old is None or old[-1][0]!=line-1:
            self.excluded['no-adjacent-baseline']+=1
            return
        prior_key,at,a,b,shared,previous=old
        if key!=prior_key:
            self.excluded['different-context']+=1
            return
        if (span not in ('equal-duration','worker-shorter','worker-longer')
                or tick-at!=meta['runtimeWindowMs']):
            self.excluded['interval-unverified']+=1
            return
        if before<a or post<b or dropped<shared:
            self.previous=None
            self.excluded['counter-regression']+=1
            return
        state=('both' if before>a and post>b else 'precheck' if before>a else 'post' if post>b else 'unchanged')
        group=self.groups.setdefault(state,dict(pairs=0,first=dict(previous=previous,current=current,
            span=span,delta=[before-a,post-b])))
        group['pairs']+=1
        self.compared+=1

    def result(self,data,digest,member):
        for group in self.groups.values():
            for role in ('previous','current'):
                line,offset,size=group['first'][role]
                group['first'][role]=dict(archiveSha256=digest,member=member,archiveEntryOccurrence=0,
                    line=line,byteOffset=offset,byteLength=size,
                    rawLineSha256=hashlib.sha256(data[offset:offset+size]).hexdigest())
        return dict(compared=self.compared,groups=self.groups,excluded=dict(self.excluded),
            scope='Adjacent retained rows with matching writer, tuple, controller generation and worker gap. '
                  'Delta [precheck, post] between non-atomic counter reads, not frame loss or cause of span mismatch.')


# Reference from MsiCostWindowDiagnostics.MaximumContinuousRuntimeGapMs.
_COST_CONTINUITY_LIMIT_MS = 3000


def _cost_process_observation(row):
    # HostCpuCostWindow is a worker-side process counter, not per-frame
    # cost. A continuous worker interval may still need a new CPU baseline.
    if 'cpuObservation' not in row:
        return 'unreported'
    cpu=row['cpuObservation']
    meta=row.get('msiCostWindowDeferred')
    if (not isinstance(cpu,dict) or type(cpu.get('version')) is not int or cpu['version']!=1
            or not isinstance(meta,dict) or meta.get('version')!=4 or 'procCpuMsPerSec' not in row):
        return 'unqualified'
    def integer(v):
        return type(v) is int and 0<=v<1<<63
    tick=cpu.get('observationTick')
    gap=cpu.get('previousObservationGapMs')
    generation=meta.get('controllerGeneration')
    if (not all(integer(v) for v in (tick,gap,generation,meta.get('runtimeObservationTick'),
            meta.get('runtimeWindowMs'),meta.get('runtimeControllerGenerationBefore'),
            meta.get('runtimeControllerGenerationAfter'),cpu.get('maximumContinuousGapMs')))
            or tick!=meta['runtimeObservationTick'] or gap!=meta['runtimeWindowMs']
            or cpu['maximumContinuousGapMs']!=_COST_CONTINUITY_LIMIT_MS or gap>tick):
        return 'unqualified'
    current=generation==meta['runtimeControllerGenerationBefore']==meta['runtimeControllerGenerationAfter']
    continuity=cpu.get('continuityState')
    continuous=continuity=='continuous'
    if (meta.get('runtimeControllerGenerationCurrent') is not current
            or meta.get('runtimeDeltaKnown') is not continuous
            or (not current)!=(continuity=='controller-generation-ended')
            or continuity not in ('continuous','baseline','controller-generation-ended','scope-changed',
                                  'invalid-window','observation-gap')
            or (continuous and not 0<gap<=_COST_CONTINUITY_LIMIT_MS)
            or (continuity=='observation-gap' and gap<=_COST_CONTINUITY_LIMIT_MS)
            or (continuity in ('baseline','invalid-window') and gap!=0)):
        return 'unqualified'
    stage=cpu.get('state')
    rate=row['procCpuMsPerSec']
    if stage in ('baseline','read-unavailable'):
        return stage if rate is None and 'runtimeWindowMs' in cpu and cpu['runtimeWindowMs'] is None else 'unqualified'
    if not continuous or not integer(cpu.get('runtimeWindowMs')) or cpu['runtimeWindowMs']!=gap:
        return 'unqualified'
    if stage in ('counter-regressed','invalid-rate') and rate is None:
        return stage
    if stage!='measured' or not integer(rate):
        return 'unqualified'
    return 'measured-positive' if rate else 'measured-zero'


def _cost_binding_context(value,operation):
    # Only the operation-bound Native memory observation. Never use the
    # export gate, cost writer PID, or a feedback counter as a liveness test.
    invalid=dict(state='unqualified')
    if (not isinstance(value,dict) or type(value.get('schemaVersion')) is not int
            or value['schemaVersion']!=1):
        return invalid
    if value.get('captureKnown') is False and value.get('reason')=='host-transaction-busy':
        return dict(state='busy') if len(value)==3 else invalid
    dispatch=value.get('motorDispatch')
    receipt=value.get('motorReceipt')
    tick=value.get('observedTick')
    if (value.get('captureKnown') is not True or not isinstance(dispatch,dict)
            or not isinstance(receipt,dict) or type(receipt.get('bound')) is not bool
            or value.get('scope')!='native-memory-snapshot;no-host-request-or-device-io'
            or type(tick) is not int or not int(operation['startedTickMs'])<=tick<1<<64
            or value.get('sameBindingAcrossSnapshots') is not True or dispatch.get('targetStampStable') is not True):
        return invalid
    for key,other in (('epoch','epochAtQuery'),('powerGeneration','powerAtQuery'),
                      ('bindingGeneration','bindingAtQuery')):
        if (type(value.get(key)) is not int or not 0<=value[key]<1<<64 or
                type(dispatch.get(other)) is not int or dispatch[other]!=value[key]):
            return invalid
    if (value.get('profileIdentity') in ('xbox-elite-v2','dualsense-edge','steam-deck-composite')
            and value['bindingGeneration'] and _cost_tuple(value) and receipt['bound']
            and all(type(receipt.get(k)) is int and receipt[k]==value[k]
                    for k in ('epoch','powerGeneration','bindingGeneration'))):
        return dict(state='bound-stamp',observedTick=tick,powerGeneration=value['powerGeneration'],
                    scope='Matching Native motor binding stamps at export only. Not Host liveness or frame delivery.')
    if (value.get('profileIdentity')!='disabled' or value.get('hostInstanceId')!=''
            or value.get('runId')!='' or value['epoch'] or value['bindingGeneration'] or receipt['bound']):
        return dict(state='disabled-unbound-not-established')
    return dict(state='disabled-unbound',observedTick=tick,powerGeneration=value['powerGeneration'],
                scope='Native virtual profile disabled, empty Host identity and unbound motor receipt at export. '
                      'Not the logging switch, Host process absence, prior session history or cause of missing cost rows.')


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


# Fixed source labels, not arbitrary substrings from legacy logs. A match
# identifies the event family, not the existence of another retained copy.
NON_GYRO_EVENT_FAMILIES = {
    'input-host-xinput-plane': 'xinput-plane',
    'browser-rtss-exclusion-repair': 'browser-rtss-repair',
    'fxsound-auto-repair': 'fxsound-repair',
    'fxsound-auto-repair-start-failed': 'fxsound-repair',
    'fxsound-auto-repair-power-unavailable': 'fxsound-repair',
    'settings-upgrade-repaired': 'settings-upgrade',
    'hidhide.msi-auxiliary-repair': 'hidhide-repair',
    'network-acceleration-pair-maintenance': 'network-maintenance',
}


DECKY_FIELD_MEMBERS = tuple('decky-sidebar.log'+suffix for suffix in ('','.1','.prev','.previous'))
DECKY_SIDEBAR_ROOT = re.compile(r'decky-sidebar\.log(?:\.(?:prev|previous|[0-9]+))?')
DECKY_MODE_PATHS = ('pre-live','budget-cache','budget-paused','live-path')
GYRO_FIELD_MEMBERS = tuple(base+suffix for base in ('gyro-motion-samples.log','gyro-motion.log')
                           for suffix in ('','.1','.prev','.previous'))


OPEN_COUNTER_MEMBERS = ('focus-trace.log', 'virtual-gamepad.log', 'virtual-gamepad-frames.log',
                        'virtual-gamepad-samples.log', 'gyro-motion-samples.log')


def writer_source_cuts(entries,doc,operation):
    from log_lane_audit import WRITER_SIZE_CLOCKS, writer_size_clocks
    if not field_inventory_schema_valid(doc,'actual-staged-files'):
        return dict(state='invalid-schema')
    context=archive_attempt_context_record(doc)
    if (context['state']!='reported-staging-attempt' or context['exportOperation']['state']!='reported-process-operation'
            or context['exportOperation']['reported']!=operation):
        return dict(state='operation-unqualified')
    selected={name:[] for name in WRITER_SIZE_CLOCKS}
    for row in doc['files']:
        name=row.get('entry') if isinstance(row,dict) else None
        if isinstance(name,str) and name.casefold() in selected:
            bucket=selected[name.casefold()]
            if len(bucket)<2:
                bucket.append(row)
    root='log-export-snapshot.json'
    selections={root:dict(status='selected',selectedOccurrence=0),
                'steam/steam-log-export.json':dict(status='missing',selectedOccurrence=None)}
    # At most six projected rows. Do not expose their temporary row numbers.
    bounded=[row for bucket in selected.values() for row in bucket]
    checked=copy_observation_evidence({root:dict(files=bounded)},selections)
    items={name:[] for name in selected}
    for item in checked['rows']:
        if isinstance(item['entry'],str) and item['entry'].casefold() in items:
            items[item['entry'].casefold()].append(item)
    sizes={name:[] for name in selected}
    for entry in entries:
        if entry.filename in sizes and entry.orig_filename==entry.filename:
            sizes[entry.filename].append(entry.file_size)
    clocks=writer_size_clocks(items,doc,operation,sizes,[i.filename for i in entries])
    if clocks['state']!='reviewed':
        return dict(state=clocks['state'])
    states={name:row['state'] for name,row in clocks['byMember'].items()}
    view=dict(state='reviewed',attempt=context['reported']['attempt'],byMember=states,
              copySequenceV1=clocks['copySequenceV1'],
              scope='Active locked size captures only. not-reported means eligible copy without a clock. '
                    'Signed tick difference is virtual minus Native detail; not event timing or delivery.')
    delta=clocks.get('virtualMinusDetail')
    if delta:
        view['virtualMinusDetail']=dict(tickMs=delta['tickMs'],order=delta['order'])
    return view


def qualify_writer_opens(result, entries, doc, cuts, *, copies=None):
    # Both routing paths use the same checked staging rows. Only replace
    # rejected openings; independent availability counters remain usable.
    names=[name for name,row in result.items() if row.get('sourceOpenV1',{}).get('state')=='reported']
    boundaries={name:key for key,name in SNAPSHOT_WRITER_BOUNDARIES}
    if copies is None:
        copies=_field_snapshot_copies(doc,names) if names and cuts.get('state')=='reviewed' else {}
    sequence=cuts.get('copySequenceV1',{}).get('state')
    observations=[]
    for name in names:
        row=result[name]
        opening=row['sourceOpenV1']
        matches=[i for i in entries if i.filename.casefold()==name]
        copy=copies.get(name,{})
        locks=copy.get('writerBoundaries',{})
        if (len(matches)!=1 or matches[0].orig_filename!=name
                or copy.get('state')!='reported-complete' or copy.get('fieldIssues') or set(locks)!={boundaries[name]}
                or locks[boundaries[name]]['state']!='captured-under-writer-lock'
                or copy['successfulWriteBytes']!=matches[0].file_size
                or not 0<=doc['files'][copy['fileRowIndex']]['listIndex']<len(doc['files'])):
            row['sourceOpenV1']=dict(state='copy-unqualified')
        elif name=='virtual-gamepad.log' and (sequence not in ('reported','one-index')
                or cuts['byMember'].get(name) not in ('reported','not-reported')):
            row['sourceOpenV1']=dict(state='clock-or-sequence-unqualified')
        else:
            observations.append((doc['files'][copy['fileRowIndex']]['listIndex'],name,opening['elapsedMs']))

    # The Native staging loop captures one source at a time in listIndex
    # order. All elapsed values use the same availability clock. Equal ticks
    # are legal. With an inversion neither endpoint is a reliable boundary.
    observations.sort()
    conflicts=set()
    for i,(_,name,tick) in enumerate(observations):
        for _,later,other in observations[i+1:]:
            if tick>other:
                conflicts.update((name,later))
    for name in conflicts:
        result[name]['sourceOpenV1']=dict(state='open-order-conflict')
    ordered=[name for _,name,_ in observations]
    timing=dict(state='open-order-conflict' if conflicts else 'compared' if len(ordered)>1 else
                'one-open' if ordered else 'unreported',order=ordered)
    if len(ordered)>1 and not conflicts:
        timing['firstToLastMs']=observations[-1][2]-observations[0][2]
    return timing


def _checked_openings(entries,members,buffers,discovery,staged,staging,operation):
    # Validate all available opening clocks even when the caller requests only one file.
    # No sibling payload reads. Missing deletion history affects count
    # comparison only, never the validity of a same-lock observation tick.
    members=tuple(members)
    if (not any(name in OPEN_COUNTER_MEMBERS for name in members)
            or staging.get('operationBinding')!='same-reported-operation'):
        return _field_snapshot_copies(staged,members),{}
    return checked_writer_openings(entries,members,buffers,discovery,staged,operation)


def checked_writer_openings(entries,members,buffers,discovery,staged,operation):
    # Reuse parsed receipts from both the field reader and joint replay.
    cuts=writer_source_cuts(entries,staged,operation)
    if cuts['state']!='reviewed':
        return {},{}
    copies=_field_snapshot_copies(staged,dict.fromkeys(tuple(members)+OPEN_COUNTER_MEMBERS))
    results={}
    for name in OPEN_COUNTER_MEMBERS:
        if name in copies:
            results[name]=dict(sourceOpenV1=_source_open_delta(name,buffers,discovery,staged,operation))
    qualify_writer_opens(results,entries,staged,cuts,copies=copies)
    return copies,{name:row['sourceOpenV1'] for name,row in results.items()}


def _attach_open_counter(copy, name, size, buffers, openings):
    if copy['state'] != 'reported-complete':
        return
    copy['packedSizeComparison'] = 'same-size' if size == copy['successfulWriteBytes'] else 'different-size'
    if (name in OPEN_COUNTER_MEMBERS and copy['packedSizeComparison'] == 'same-size'
            and not copy['fieldIssues'] and name in openings):
        copy['sourceOpenCounterV1'] = _source_open_counter(name,buffers,openings[name])


def _pair_open_receipts(archive, operation, side, results, availability):
    # Reuse the open, hash-checked ZIP. No second pass over high-frequency data.
    discovery, source = availability
    staged, staging = _field_inventory_document(archive, 'log-export-snapshot.json', 'actual-staged-files', operation)
    buffers = field_virtual_buffer_evidence(discovery, source, operation, include_gyro=True, include_focus=True)
    copies,openings=_checked_openings(archive.infolist(),[m['member'] for m in results],
                                      buffers,discovery,staged,staging,operation)
    members = {}
    for row in results:
        name = row['member']
        if name not in copies or not all(k+'Sha256' in row for k in ('earlier','later')):
            continue
        copy = copies[name]
        _attach_open_counter(copy, name, row[side+'Bytes'], buffers, openings)
        members[name] = dict(member=name, memberSha256=row[side+'Sha256'],
                             exportMemberPresenceV1=dict(copyObservationV1=copy))
    return members


def _rotation_callback_windows(a,b,between):
    """Compare callback counters, never infer them from reopen sizes."""
    from log_lane_audit import rotation_call_interval
    previous=a.get('rotationCallbackTotalsV1',{})
    current=b.get('rotationCallbackTotalsV1',{})
    later=b['rotationIntervalV1'].get('callbackDeltaV1')
    if not previous and not current and later is None:
        return None
    first=a['rotationAtOpenV1']['attempts']
    last=b['rotationAtAvailabilityV1']['attempts']
    if first==last==0:
        gap=dict(state='no-attempts')
    elif (first and 'atOpen' not in previous) or (last and 'atAvailability' not in current):
        gap=dict(state='incomplete')
    else:
        gap=rotation_call_interval(dict(rotationCallsV1=previous['atOpen']) if first else {},
            dict(rotationCallsAtOpenV1=current['atAvailability'],rotationAtOpenV1=b['rotationAtAvailabilityV1'],
                 tickMs=b['availabilityTickMs']),between)
    return dict(beforeLaterAvailability=gap,duringLaterExport=later or dict(state='not-reported'),
                scope='Callback counts by disjoint interval. Do not sum with reopen observations. '
                      'Error ticks belong to initiating appends, not failure or receipt times.')


def retained_open_comparison(delta, members):
    """Keep locked counter evidence independent of active-file byte continuity."""
    exact=bool(delta and delta['state']=='exact-lf-prefix-delta')
    fallback=dict(state='no-exact-lf-suffix')
    if not delta or any(side+'Sha256' not in delta for side in ('earlier','later')):
        return fallback
    if exact and delta.get('rowsByReportedWriter') != {'export-writer': delta['deltaLines']}:
        exact=False
        fallback=dict(state='suffix-writer-unqualified')
    openings=[]
    for side,member in zip(('earlier','later'),members):
        if (not member or member['member']!=delta['member'] or
                member.get('memberSha256')!=delta[side+'Sha256']):
            return dict(state='member-unbound') if exact else fallback
        copy=member.get('exportMemberPresenceV1',{}).get('copyObservationV1',{})
        opening=copy.get('sourceOpenCounterV1',{})
        if opening.get('state')!='reported':
            return dict(state='source-open-unqualified',side=side,reason=opening.get('state','missing')) if exact else fallback
        openings.append(opening)
    a,b=openings
    if int(a['openTickMs'])>=int(b['availabilityTickMs']):
        return dict(state='windows-overlap-or-touch') if exact else fallback
    result=_compare_open_lines(delta,a,b) if exact else fallback
    if 'rotationIntervalV1' not in a and 'rotationIntervalV1' not in b:
        return result
    left,right=(v.get('rotationIntervalV1',{}).get('state','not-reported') for v in openings)
    if left!='reported' or right!='reported':
        rotation=dict(state='incomplete',earlier=left,later=right)
        if right=='reported':
            # Even when the earlier build lacks this field, the later export's
            # interval is fully nested between the two qualified opens.
            rotation['duringLaterExport']=b['rotationIntervalV1']['additionalAttempts']
    else:
        from log_lane_audit import rotation_counter_interval
        between=rotation_counter_interval(a['rotationAtOpenV1'],a['callsAtOpen'],
                                          b['rotationAtAvailabilityV1'],b['callsAtAvailability'])
        if between['state']!='reported':
            rotation=dict(state='counter-conflict')
        else:
            later=b['rotationIntervalV1']
            rotation=dict(state='reported',beforeLaterAvailability=between['additionalAttempts'],
                          duringLaterExport=later['additionalAttempts'],
                          **{k:between[k]+later[k] for k in ('additionalAttempts','reopenedBelowLimit',
                                                            'reopenedAtOrAboveLimit','unknownReopenSize')})
            callbacks=_rotation_callback_windows(a,b,between)
            if callbacks:
                rotation['callbackWindowsV1']=callbacks
    rotation['scope']='Between source opens only. Attempts and reopen sizes do not prove replacement or loss.'
    if result['state'] in ('counts-agree','counts-differ') and (
            rotation['state']=='counter-conflict' or rotation.get('additionalAttempts',0)>0 or
            rotation.get('duringLaterExport',0)>0):
        result=dict(state='rotation-counter-conflict' if rotation['state']=='counter-conflict'
                    else 'rotation-attempt-between-opens',retainedSuffixLines=delta['deltaLines'])
    return dict(result,rotationBetweenOpensV1=rotation)


def _compare_open_lines(delta,a,b):
    if (a['deletesAtOpen'] > b['deletesAtAvailability'] or
            (a['deletesAtOpen'] == b['deletesAtAvailability'] and
             a['acceptedAtLastDeleteOpen'] != b['acceptedAtLastDeleteBefore']) or
            (a['deletesAtOpen'] < b['deletesAtAvailability'] and
             b['acceptedAtLastDeleteBefore'] < a['acceptedAtOpen'])):
        return dict(state='counter-conflict')
    if a['deletesAtOpen'] != b['deletesAtOpen']:
        return dict(state='active-file-delete-between-opens')
    if not 0 <= b['acceptedAtAvailability'] - a['acceptedAtOpen'] <= b['callsAtAvailability'] - a['callsAtOpen']:
        return dict(state='counter-conflict')
    accepted = b['acceptedAtOpen'] - a['acceptedAtOpen']
    return dict(state='counts-agree' if accepted == delta['deltaLines'] else 'counts-differ',
                acceptedBetweenAvailability=b['acceptedAtAvailability'] - a['acceptedAtAvailability'],
                earlierExportAdditional=a['acceptedAtOpen'] - a['acceptedAtAvailability'],
                laterExportAdditional=b['acceptedAtOpen'] - b['acceptedAtAvailability'],
                acceptedBetweenOpens=accepted, retainedSuffixLines=delta['deltaLines'],
                scope='Numeric comparison only. Not event identity, durability, lost rows or a live rate.')


def _source_open_delta(name, buffers, discovery, staged, operation):
    from log_lane_audit import focus_trace_open_delta, frame_open_delta, sample_open_delta, virtual_event_open_delta
    slot = next((s for s in buffers['slots'] if s['file'] == name), None)
    if (not slot or slot['selectionStatus'] != 'selected' or slot['fieldIssues']
            or buffers['domainSnapshotClockV1']['state'] != 'reported'):
        return dict(state='writer-unqualified')
    activity = slot.get('appendActivityV1')
    if (not activity or activity['state'] != 'reported' or activity['counterSaturated']
            or slot['reported']['counterSaturated']):
        return dict(state='activity-unqualified')
    args = staged, operation, discovery, dict(state='reported', appendActivity=activity)
    if name == 'focus-trace.log':
        opening = focus_trace_open_delta(*args)
    elif name == 'virtual-gamepad.log':
        opening = virtual_event_open_delta(*args)
    elif name == 'virtual-gamepad-frames.log':
        opening = frame_open_delta(*args)
    else:
        opening = sample_open_delta(*args, gyro=name == 'gyro-motion-samples.log')
    return opening


def _source_open_counter(name,buffers,opening):
    if opening['state'] != 'reported':
        return opening
    slot=next(s for s in buffers['slots'] if s['file']==name)
    activity=slot['appendActivityV1']
    deletion = opening.get('deleteIntervalV1', {})
    before = activity.get('activeFileDeletesV1', {})
    if deletion.get('state') != 'reported' or before.get('state') != 'reported':
        return dict(state='delete-boundary-unqualified')
    tick = int(buffers['domainSnapshotClockV1']['tickMs'])
    rotations={}
    if 'rotationIntervalV1' in opening:
        interval=rotations['rotationIntervalV1']=opening['rotationIntervalV1']
        if interval['state']=='reported':
            counts=slot['rotationObservationsV1']
            baseline=rotations['rotationAtAvailabilityV1']={k:counts[k] for k in
                ('attempts','reopenedBelowLimit','reopenedAtOrAboveLimit')}
            rotations['rotationAtOpenV1']={k:v+interval['additionalAttempts' if k=='attempts' else k]
                                           for k,v in baseline.items()}
            # Only reconstruct from validated totals; never carry raw
            # unclassified fields or treat a missing nonzero baseline as zero.
            previous=slot.get('rotationCallsV1',{})
            change=interval.get('callbackDeltaV1',{})
            totals={}
            if previous.get('state')=='reported' and not previous['counterSaturated']:
                totals['atAvailability']=previous['reported']
            if change.get('state')=='reported':
                start=totals.get('atAvailability',{})
                totals['atOpen']={k:start.get(k,0)+change[k] for k in
                                  ('replaced','belowLimit','sizeErrors','replaceErrors')}
                totals['atOpen']['lastError']=change.get('lastError',start.get('lastError'))
            if totals:
                rotations['rotationCallbackTotalsV1']=totals
    return dict(**rotations,state='reported', availabilityTickMs=str(tick), openTickMs=str(tick + opening['elapsedMs']),
                callsAtAvailability=activity['calls'], callsAtOpen=activity['calls'] + opening['additionalCalls'],
                acceptedAtAvailability=activity['streamAcceptedLines'],
                acceptedAtOpen=activity['streamAcceptedLines'] + opening['additionalStreamAcceptedLines'],
                deletesAtAvailability=before['count'], deletesAtOpen=before['count'] + deletion['additionalActiveDeletes'],
                acceptedAtLastDeleteBefore=before['acceptedAtLast'],
                acceptedAtLastDeleteOpen=(None if deletion['acceptedSinceLastDeleteAtOpen'] is None else
                    activity['streamAcceptedLines'] + opening['additionalStreamAcceptedLines']
                    - deletion['acceptedSinceLastDeleteAtOpen']))


def writer_health_snapshot(slot,tick):
    """Normalize one validated availability slot, independently of copy and deletion evidence."""
    if (not slot or slot.get('selectionStatus')!='selected' or slot.get('fieldIssues')
            or slot.get('state') not in ('reported-no-failures-observed-in-slot','reported-failures-observed')):
        return None
    reported=slot['reported']
    if reported['counterSaturated']:
        return None
    result=dict(tick=tick,failures=reported['failureObservations'],pending=reported['pendingRows'],
                first=slot['first']['reported'],last=slot['last']['reported'])
    if any(w.get('tickKnown') and w['tick']>tick for w in (result['first'],result['last'])):
        return None
    counts=slot.get('rotationObservationsV1',{})
    calls=slot.get('rotationCallsV1',{})
    activity=slot.get('appendActivityV1',{})
    if (counts.get('state')=='reported' and not counts['counterSaturated']
            and activity.get('state')=='reported' and not activity['counterSaturated']
            and counts['attempts']<=activity['calls']):
        result.update(rotation=counts,calls=activity['calls'])
        if calls.get('state')=='reported':
            error=calls['reported']['lastError']
            if not error or error['attemptTickMs']<=tick:
                result['callbacks']=calls['reported']
    return result


def writer_health_change(earlier,later):
    """Same writer and slot, availability to availability. Never sum callback and failure totals."""
    if not earlier or not later:
        return dict(state='unqualified-slot')
    if earlier['tick']>=later['tick']:
        return dict(state='snapshot-clock-unqualified')
    added=later['failures']-earlier['failures']
    if (added<0 or (earlier['failures'] and earlier['first']!=later['first'])
            or (not added and earlier['last']!=later['last'])):
        return dict(state='failure-history-conflict')
    view=dict(state='reported',additionalFailureObservations=added,
              pendingBefore=earlier['pending'],pendingAfter=later['pending'])
    if added:
        view['lastNewFailureStage']=later['last']['stage']
    elif later['failures']:
        view['unchangedFailureHistory']=True
    if 'rotation' in earlier and 'rotation' in later:
        from log_lane_audit import rotation_counter_interval,rotation_call_interval
        interval=rotation_counter_interval(earlier['rotation'],earlier['calls'],later['rotation'],later['calls'])
        if interval['state']=='reported' and 'callbacks' in later:
            slot=dict(rotationCallsV1=earlier['callbacks']) if 'callbacks' in earlier else {}
            record=dict(rotationAtOpenV1=later['rotation'],rotationCallsAtOpenV1=later['callbacks'],
                        tickMs=str(later['tick']))
            interval['callbackDeltaV1']=rotation_call_interval(slot,record,interval)
        view['rotationIntervalV1']=interval
    return view


def writer_health_progress(current_slots,op,writer,seen):
    # Caller commits only after the complete archive has qualified.
    ordinal,start=int(op['ordinal']),int(op['startedTickMs'])
    updates,health={},{}
    for name,current in current_slots.items():
        key=(*writer,'domain-health',name)
        previous=seen.get(key)
        row=health[name]=dict(state='initial',failureObservations=current['failures'],pendingRows=current['pending'])
        if previous is not None:
            old_ordinal,old_start,baseline=previous
            row['baselineOrdinal']=old_ordinal
            if ordinal<=old_ordinal or start<=old_start:
                row['state']='repeat-or-older'
                continue
            row.update(writer_health_change(baseline,current))
            if row['state']!='reported':
                continue
            rotation=row.get('rotationIntervalV1',{})
            if (rotation and (rotation['state']!='reported' or
                    rotation.get('callbackDeltaV1',{}).get('state','reported')!='reported')):
                # A counter reset cannot become a new baseline and make
                # a restored historical error appear to be new next time.
                current={k:v for k,v in current.items() if k not in ('rotation','calls','callbacks')}
        updates[key]=ordinal,start,current
    return health,updates


def active_delete_snapshot_issue(activity):
    if activity is None:
        return 'activity-unreported'
    if activity['state'] != 'reported':
        return 'activity-invalid'
    deletion = activity.get('activeFileDeletesV1')
    if deletion is None:
        return 'deletes-unreported'
    if deletion['state'] != 'reported':
        return 'deletes-invalid'
    if activity['counterSaturated'] or deletion['counterSaturated']:
        return 'counter-saturated'
    return None


def retained_active_delete_delta(first, last, clock_state):
    # These are normalized writer counters, not file byte observations.
    if clock_state != 'reported-increasing':
        return dict(state='snapshot-clock-unqualified')
    issue = active_delete_snapshot_issue(first) or active_delete_snapshot_issue(last)
    if issue:
        return dict(state=issue)
    a, b = first['activeFileDeletesV1'], last['activeFileDeletesV1']
    accepted = last['streamAcceptedLines'] - first['streamAcceptedLines']
    calls = last['calls'] - first['calls']
    deleted = b['count'] - a['count']
    if (not 0 <= accepted <= calls or deleted < 0 or
            (not deleted and a['acceptedAtLast'] != b['acceptedAtLast']) or
            (deleted and b['acceptedAtLast'] < first['streamAcceptedLines'])):
        return dict(state='inconsistent-snapshots')
    result = dict(state='reported', additionalActiveDeletes=deleted,
                  additionalAppendCalls=calls, additionalAcceptedLines=accepted)
    if deleted:
        result.update(acceptedThroughLastDelete=b['acceptedAtLast'] - first['streamAcceptedLines'],
                      acceptedAfterLastDelete=last['streamAcceptedLines'] - b['acceptedAtLast'])
    return result


def field_virtual_buffer_evidence(discovery, source, operation, *, include_gyro=False, include_focus=False):
    names = ('virtual-gamepad.log', 'virtual-gamepad-samples.log', 'virtual-gamepad-frames.log')
    if include_gyro:
        names += ('gyro-motion-samples.log',)
    if include_focus:
        names += ('focus-trace.log',)
    status = source['state']
    evidence = buffered_native_sink_evidence(discovery, dict(status=status,
        selectedOccurrence=0 if status == 'selected' else None), operation['writerPid'] if operation else None)
    matched = evidence['currentPidMatch'] is True
    clock = dict(state='not-reported')
    if matched and evidence['wrapperState'] == 'recognized':
        from ai_log_reader import domain_snapshot_clock
        wrapper = discovery['bufferedNativeLogEvidence']
        clock = domain_snapshot_clock(wrapper,operation)
        # Case variants cannot identify separate active files on the target.
        aliases = Counter(s['file'].casefold() for s in wrapper['sinks']
                          if isinstance(s, dict) and isinstance(s.get('file'), str))
        for slot in evidence['sinks']:
            if slot['file'] in names and aliases[slot['file']] > 1:
                slot.update(selectionStatus='ambiguous-slot', matchingSourceRows=aliases[slot['file']],
                            state='unknown', sourceRowIndex=None, reported={}, first=None, last=None)
                for key in ('appendActivityV1', 'rotationObservationsV1', 'rotationCallsV1'):
                    slot.pop(key, None)
    return dict(receiptMember='log-export-availability.json', receiptSha256=source.get('sha256'),
        receiptState=status, wrapperState=evidence['wrapperState'], fieldIssues=evidence['fieldIssues'],
        writerPid=evidence['writerPid'], exportPidMatch=evidence['currentPidMatch'], domainSnapshotClockV1=clock,
        slots=[{key: value for key, value in slot.items() if key != 'tailSeparatorEvidence'}
               for slot in evidence['sinks'] if matched and slot['file'] in names],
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


def _frame_name_conflict(archive, name):
    # A case alias is not a second independent Windows rotation. Never use
    # the canonical spelling to select one member from a conflicting pair.
    return ((DECKY_SIDEBAR_ROOT.fullmatch(name) or NATIVE_LOW_ROOT_MEMBER.fullmatch(name) or
             NATIVE_DETAIL_ROOT_MEMBER.fullmatch(name) or FAN_RUNTIME_ROTATION.fullmatch(name) or
             name in ('fan-host-fault.log','yeman-fan-host-runtime.log') or COST_BUDGET_MEMBER.fullmatch(name) or
             name in VIRTUAL_FRAME_FILES + VIRTUAL_EVENT_FILES + NEPTUNE_CAPTURE_FILES or
             canonical_name(name) in ('virtual-gamepad-samples.log', 'gyro-motion-samples.log', 'gyro-motion.log'))
            and any(i.filename.casefold() == name and i.orig_filename != name for i in archive.infolist()))


class _FanMirror:
    # The host can append the same serialized line to both files. Keep only
    # bounded digests, multiplicities and first locators, never the payload.
    limit=32768
    ledger='fan-host-fault.log'

    def __init__(self,names,entries,window):
        self.window=window
        self.names={n for n in names if n in (self.ledger,'yeman-fan-host-runtime.log')
                    or FAN_RUNTIME_ROTATION.fullmatch(n)}
        # Estimate the smaller lane by uncompressed bytes, not archive order.
        # The opposite lane only probes these keys, including all rotations.
        sizes=[0,0]
        for item in entries:
            if item.filename in self.names:
                sizes[int(item.filename!=self.ledger)]+=item.file_size
        self.build_side=int(sizes[1]<sizes[0])
        self.rows=[0,0]
        self.index={}

    def probe_last(self,name):
        return name in self.names and int(name!=self.ledger)!=self.build_side

    def observe(self,member,line,offset,raw,time_state):
        if self.index is None or member not in self.names:
            return
        body=raw.removeprefix(b'\xef\xbb\xbf') if offset==0 else raw
        key=hashlib.sha256(body).digest(),len(body)
        side=int(member!=self.ledger)
        self.rows[side]+=1
        if key not in self.index:
            if side!=self.build_side:
                return
            if len(self.index)>=self.limit:
                self.index=None
                return
            self.index[key]=[0,0,None,None,time_state]
        cell=self.index[key]
        if not cell[side]:
            cell[side+2]=(member,line,offset,len(raw),hashlib.sha256(raw).hexdigest())
        cell[side]+=1

    def result(self,results,digest):
        for item in results:
            if item['member'] in self.names and (item['state']!='measured-retained-member'
                    or item['unterminatedTailBytes'] or item['rowsByParseState'].get('object',0)!=item['completeLines']):
                return dict(state='partial')
        if self.index is None:
            return dict(state='index-limit')
        def locator(ref):
            member,line,offset,size,sha=ref
            return dict(archiveSha256=digest,member=member,archiveEntryOccurrence=0,line=line,
                        byteOffset=offset,byteLength=size,rawLineSha256=sha)
        view=dict(state='reviewed',ledgerRows=self.rows[0],runtimeRows=self.rows[1],matchedRows=0,matchedBytes=0,
                  scope='Selected ledger vs runtime members only. Minimum multiplicity by line SHA256 and length '
                        'including LF, excluding member BOM. Not distinct faults, delivery, gate state or a rate.')
        groups={}
        for (_,size),(left,right,a,b,state) in self.index.items():
            count=min(left,right)
            view['matchedRows']+=count
            view['matchedBytes']+=count*size
            if count and 'example' not in view:
                view['example']=dict(ledger=locator(a),runtime=locator(b))
            if count and self.window is not None:
                if state not in groups:
                    groups[state]=dict(timeState=state,matchedRows=0,matchedBytes=0,
                                       example=dict(ledger=locator(a),runtime=locator(b)))
                groups[state]['matchedRows']+=count
                groups[state]['matchedBytes']+=count*size
        if self.window is not None:
            view['receiptWindowV1']=dict(startUtcEpochMs=self.window[0],endUtcEpochMsExclusive=self.window[1],
                groups=[groups[k] for k in sorted(groups)],
                scope='Partition of matched lines only, not additional volume. Reported Fan Host UTC receipt '
                      'time, not operation time. No inference about missing or unmatched events.')
        return view


def measure_snapshot(path, members, *, include_fan_runtime_rotations=False, include_field_inventory=False,
                     neptune_prefix_bytes=None, previous_bus_start=None, gyro_admission_queue=None, previous_gyro_cut=None, processor_inputs=None, edge_index=None, oem_index=None,
                     include_native_receipt_inventory=False, include_recovery_receipt_inventory=False, mouse_stops=None,
                     mouse_requests=None, bus_cost_pairs=None, update_index=None, gate_index=None,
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
            if include_field_inventory:
                # Fixed names only. A case alias must trigger inspection, not
                # silently disappear from the optional gyro lane selection.
                gyro_present=any(i.filename.casefold() in GYRO_FIELD_MEMBERS for i in archive.infolist())
                decky_present=any(i.filename.casefold() in DECKY_FIELD_MEMBERS for i in archive.infolist())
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
            mirror=_FanMirror(members,archive.infolist(),fan_receipt_window) if _FanMirror.ledger in members else None
            if mirror and len(mirror.names)<2:
                mirror=None
            admissions=None
            if gyro_admission_queue is not None and writer:
                from log_lane_audit import GyroAdmissionAudit
                admissions=GyroAdmissionAudit(archive.infolist(),writer,operation)
            cost_context=cost_tuple=None
            if include_field_inventory:
                discovery, discovery_state = _field_inventory_document(archive, 'log-export-availability.json',
                    'discovery-before-snapshot-not-packed-byte-proof', operation)
                if discovery is not None and 'virtualGameFeedback' in discovery:
                    feedback=discovery['virtualGameFeedback']
                    cost_context=_cost_binding_context(feedback,operation)
                    cost_context['availabilitySha256']=discovery_state['sha256']
                    if cost_context['state']=='bound-stamp':
                        cost_tuple=_cost_tuple(feedback)
            ordered=sorted(members,key=mirror.probe_last) if mirror else members
            for name in ordered:
                infos = [item for item in archive.infolist() if item.filename == name]
                label = dict(member=name)
                if len(infos) > 1 or _frame_name_conflict(archive,name):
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
                    cut=(neptune_prefix_bytes or {}).get(name,0)
                    if (type(cut) is not int or not 0<=cut<=len(data) or
                            (0<cut<len(data) and data[cut-1]!=10)):
                        raise ValueError('invalid Neptune prefix boundary')
                    view = _segment(data, 0, 0, digest, name, name, writer, snapshot_end=complete_end,fan_mirror=mirror,cost_tuple=cost_tuple,
                                    neptune_prefix=cut,previous_bus_start=previous_bus_start,gyro_admissions=admissions,processor_inputs=processor_inputs,edge_index=edge_index,oem_index=oem_index,mouse_stops=mouse_stops,
                                    mouse_requests=mouse_requests, bus_cost_pairs=bus_cost_pairs, update_index=update_index, gate_index=gate_index,
                                    export_start=int(operation["startedTickMs"]) if operation else None,
                                    cost_capture_window=cost_capture_window, fan_receipt_window=fan_receipt_window,
                                    virtual_local_window=virtual_local_window, topology_local_window=topology_local_window,
                                    rtss_local_window=rtss_local_window, tdp_local_window=tdp_local_window,
                                    foreground_local_window=foreground_local_window,
                                    recovery_local_window=recovery_local_window)
                    if admissions and name in admissions.expected:
                        admissions.visited.add(name)
                        if complete_end!=len(data) or any(n for k,n in view['rowsByParseState'].items() if k!='object'):
                            admissions.gaps['damagedMembers']+=1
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
            if mirror:
                positions={name:i for i,name in enumerate(members)}
                results.sort(key=lambda item: positions[item['member']])
            if include_field_inventory:
                staged, staged_state = _field_inventory_document(archive, 'log-export-snapshot.json',
                    'actual-staged-files', operation)
                buffers = field_virtual_buffer_evidence(discovery, discovery_state, operation, include_gyro=True, include_focus=True)
                packed = [dict(file=m['member'], bytes=m['memberBytes'], containerOnly=False)
                          for m in results if m['state'] == 'measured-retained-member']
                view = frontend_detail_export_members(archive.namelist(), packed, discovery, staged,
                                                      candidate_names=members)
                copies,openings=_checked_openings(archive.infolist(),members,buffers,discovery,
                                                  staged,staged_state,operation)
                for member in results:
                    name = member['member']
                    if cost_context and COST_BUDGET_MEMBER.fullmatch(name):
                        if 'inputHostCaptureBirthV1' in member:
                            member['inputHostCaptureBirthV1']['bindingAtExportV1']=cost_context
                        elif name=='input-host-cost.log' and member['state']=='missing-member':
                            member['inputHostCaptureBirthV1']=dict(state='missing-member',bindingAtExportV1=cost_context)
                    member['exportMemberPresenceV1'] = view['candidates'][name]
                    if name in copies:
                        copy = copies[name]
                        if member['state'] == 'measured-retained-member':
                            _attach_open_counter(copy, name, member['memberBytes'], buffers, openings)
                        member['exportMemberPresenceV1']['copyObservationV1'] = copy
    result = dict(schema=1, mode='retained-snapshot', archiveSha256=digest, exportOperationState=state,
                reportedExport=operation, members=results,
                scope='Retained member bytes only, not live rates, operation counts or log gate state. Separately '
                      'listed volumes may overlap. Writer buckets use reported identity, not filename PID; '
                      'Fan Host instance identity does not identify the Native export writer.')
    if mirror:
        result['fanMirrorV1']=mirror.result(results,digest)
    if admissions and (summary:=admissions.evidence()):
        result['gyroStatusAdmissionsV1']=summary
        if conflict:=admissions.window.conflict_evidence(summary['state']):
            result['gyroAdmissionConflictV1']=conflict
        boundary=admissions.window.queue_boundary(summary,gyro_admission_queue,admissions.end)
        # Reuse the bounded ordinal index for carried decisions even when
        # detail rows were not requested. Never rescan the status members.
        if (processor_inputs is not None and (processor_inputs.collect_axes or processor_inputs.prior_decisions
                or processor_inputs.late_decision is not None) and
                summary['state'] in ('observed','no-qualified-row-through-start') and
                not any(summary['rows'].get(k) for k in ('legacy','unqualified','saturated')) and
                (not boundary or boundary['state']=='compared')):
            processor_inputs.admission_window=admissions.window
        if boundary:
            result['gyroAdmissionQueueV1']=boundary
        if (previous_gyro_cut and summary['state'] in ('observed','no-qualified-row-through-start')
                and not any(summary['rows'].get(k) for k in ('legacy','unqualified','saturated'))
                and (not boundary or boundary['state']=='compared')):
            from ai_log_reader import gyro_cross_queue_conflict
            if conflict:=gyro_cross_queue_conflict(previous_gyro_cut,digest,admissions.window.index):
                result['gyroPreviousQueueConflictV1']=conflict
        if (not boundary or boundary['state']=='compared') and 'gyroPreviousQueueConflictV1' not in result:
            if intervals:=admissions.window.retained_intervals(summary,admissions.end):
                result['gyroAdmissionIntervalsV1']=intervals
                if processor_inputs is not None and intervals['counts'].get('atLeast2s'):
                    processor_inputs.power_window=admissions.window
    if rotations is not None:
        result['fanRuntimeRotationSelectionV1'] = rotations
    if native_receipt_names is not None:
        result['nativeReceiptMemberNamesV1'] = native_receipt_names
    if recovery_receipt_names is not None:
        result['recoveryReceiptMemberNamesV1'] = recovery_receipt_names
    if include_field_inventory:
        # Preserve the virtual-only warning/rotation scope while reusing the same receipt.
        gyro = next((s for s in buffers['slots'] if s['file'] == 'gyro-motion-samples.log'), None)
        buffers['slots'] = [s for s in buffers['slots'] if s is not gyro and s['file']!='focus-trace.log']
        result['exportMemberInventorySourcesV1'] = dict(discovery=discovery_state, staged=staged_state,
            virtualBufferSlotsV1=buffers, gyroSampleBufferSlotV1=gyro,
            gyroDirectoryCandidateV1=gyro_present,deckyDirectoryCandidateV1=decky_present,
            scope='Same ZIP; discovery receipt bound to reported export operation, staged size is independent. '
                  'A reported writer lock covers the source boundary only. Presence does not establish '
                  'gate state, source stability, or complete retained history.')
    return result


def measure(earlier, later, members, *, recover_first_rotation=False, compare_source_open=False):
    _check_members(members)
    if compare_source_open and any(name not in OPEN_COUNTER_MEMBERS for name in members):
        raise ValueError('source-open comparison requires active virtual event, frame, sample, gyro sample or focus members')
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
                                          or (name in NEPTUNE_CAPTURE_FILES and name!='input-capture.jsonl')
                                          for name in members):
            raise ValueError('first rotation recovery requires active member names, not numbered volumes')
        inventories=[]
        builds=[]
        for archive,op in ((a,a_op),(b,b_op)):
            build={}
            inventory=_field_inventory_document(archive,'log-export-availability.json',
                'discovery-before-snapshot-not-packed-byte-proof',op,native_out=build)
            if compare_source_open:
                inventories.append(inventory)
            builds.append(build or dict(state=inventory[1]['state']))
        old,new=(v.get('reportedCompiledMarker') for v in builds)
        if old and new and old!=new:
            raise ValueError('running-marker-conflict: reported export writer has different running markers')
        comparison=dict(state='same-reported-marker' if old and new else 'unverified',
                        earlier=builds[0],later=builds[1],wholeLoadedImageProven=False)
        results = [_member(a,b,b_sha,name,writer,recover_first_rotation,
                           int(b_op['startedTickMs']) if name in NEPTUNE_CAPTURE_FILES else None) for name in members]
        if compare_source_open:
            left = _pair_open_receipts(a, a_op, 'earlier', results, inventories[0])
            right = _pair_open_receipts(b, b_op, 'later', results, inventories[1])
            for row in results:
                name = row['member']
                row['sourceOpenComparisonV1'] = retained_open_comparison(row, [left.get(name), right.get(name)])
    return dict(schema=1, scope='retained byte deltas only; not a live write rate or proof of logging gate state',
                earlier=dict(sha256=a_sha, reportedExport=a_op), later=dict(sha256=b_sha, reportedExport=b_op),
                reportedExportStartDeltaMs=delta, runningMarkerComparisonV1=comparison, members=results)


def _capture_family_overlap(earlier,prior_size,current):
    """Look for longer LF prefixes, never infer which rotation happened first."""
    matches=[]
    unavailable=[]
    for name in NEPTUNE_CAPTURE_FILES:
        if name=='input-capture.jsonl':
            continue
        entries=[i for i in earlier.infolist() if i.filename.casefold()==name]
        if not entries:
            continue
        if len(entries)!=1 or entries[0].orig_filename!=name:
            unavailable.append(name)
            continue
        entry=entries[0]
        size=entry.file_size
        if not prior_size<size<=len(current) or current[size-1]!=10:
            continue
        try:
            with earlier.open(entry) as stream:
                offset=0
                while block:=stream.read(256*1024):
                    if not current.startswith(block,offset):
                        break
                    offset+=len(block)
                else:
                    if offset==size:
                        matches.append((size,name))
                    else:
                        unavailable.append(name)
        except MEMBER_READ_ERRORS:
            unavailable.append(name)
    if not matches and not unavailable:
        return None
    view=dict(state='partial' if unavailable else 'matched',
              scope='Subset of the same-name byte delta. Longest verified prior rotation prefix, not event novelty.')
    if unavailable:
        view['unverifiedMembers']=unavailable
    if matches:
        cut=max(n for n,_ in matches)
        view.update(previousMembers=sorted(name for n,name in matches if n==cut),
                    startByteOffset=cut,alreadyRetainedDeltaBytes=cut-prior_size,
                    remainingBytes=len(current)-cut,remainingLines=current.count(b'\n',cut))
    return view


def _member(a, b, b_sha, name, writer, recover_first_rotation, export_start=None):
    result = dict(member=name)
    infos = [[item for item in z.infolist() if item.filename == name] for z in (a, b)]
    if any(len(items) > 1 for items in infos) or any(_frame_name_conflict(z,name) for z in (a,b)):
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
        return _first_rotation(a, b, b_sha, name, writer, x, None, result,export_start)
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
            return _first_rotation(a, b, b_sha, name, writer, x, y, result,export_start)
        return dict(result, state='not-an-established-prefix')
    if not x.endswith(b'\n') or not y.endswith(b'\n'):
        return dict(result, state='not-lf-bounded')
    result.update(_sample_prefix_overlap(x, name, name, writer))
    overlap=(_capture_family_overlap(a,len(x),y) if recover_first_rotation and name=='input-capture.jsonl' else None)
    return dict(result, state='exact-lf-prefix-delta', **_segment(y,len(x),x.count(b'\n'),b_sha,name,name,
                writer,export_start=export_start,capture_overlap=overlap))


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


def _later_active_segment(raw, name, writer, digest, overlaps,export_start=None):
    if overlaps:
        return dict(state='active-member-overlap')
    if raw and not raw.endswith(b'\n'):
        return dict(state='active-member-not-lf-bounded')
    active = _segment(raw, 0, 0, digest, name, name, writer,export_start=export_start)
    active.update(state='separate-later-active-member', retainedBytes=active.pop('deltaBytes'),
                  retainedLines=active.pop('deltaLines'))
    return active


def _sample_prefix_overlap(prefix, name, later_member, writer):
    """Only an already established, LF-bounded byte prefix qualifies."""
    if name not in ('gyro-motion-samples.log','virtual-gamepad-samples.log','virtual-gamepad-frames.log'):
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


def _first_rotation(a, b, b_sha, name, writer, x, y, result,export_start=None):
    rotated = name + '.1'
    unavailable = dict(result, state='missing-member' if y is None else 'not-an-established-prefix')
    if y is None:
        unavailable['laterActive'] = dict(state='active-member-missing')
    if name=='input-capture.jsonl':
        # Native uses .prev. Never choose between competing histories by
        # whichever suffix happens to match the requested prefix.
        candidates={i.filename.casefold() for z in (a,b) for i in z.infolist()
                    if i.filename.casefold() in NEPTUNE_CAPTURE_FILES and i.filename.casefold()!=name}
        if len(candidates)>1:
            return dict(unavailable,rotationRecovery='ambiguous-member')
        rotated=next(iter(candidates),name+'.prev')
    prior, current = ([i for i in z.infolist() if i.filename == rotated] for z in (a, b))
    if len(prior) > 1 or len(current) > 1 or any(_frame_name_conflict(z,rotated) for z in (a,b)):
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
    active = (_later_active_segment(y, name, writer, b_sha, same_retained_content,export_start) if y is not None
              else unavailable['laterActive'])
    return dict(result, state='exact-prefix-in-first-rotation',
                **_sample_prefix_overlap(x, name, rotated, writer),
                rotationScope=f'Exact prior-active prefix in later {rotated[len(name):]}; later active is reported separately, '
                              'not claimed new or contiguous. No combined delta or complete history claim.',
                rotatedSuffix=dict(member=rotated, memberBytes=len(z), memberSha256=hashlib.sha256(z).hexdigest(),
                                   startByteOffset=len(x), **_segment(z, len(x), x.count(b'\n'), b_sha, rotated, name, writer,export_start=export_start)),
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
        lines.update(view.get('compactionTailLinesV1', ()))
        if 'appendTailV1' in view:
            for edge in ('firstLine','lastLine'):
                number = view['appendTailV1'][edge]
                lines.update((number, number+1))
        lines.update(view.get('padPayloadV1', {}).get('firstLines', {}).values())
        lines.update(view.get('padSdkOmissionV1', {}).get('firstLines', {}).values())
        witnesses = view.get('padWitnessesV1', {})
        for group in (witnesses, witnesses.get('rowContextsV1', {}), witnesses.get('maskChecksV1', {})):
            for edge in ('firstLines', 'lastLines'):
                lines.update(group.get(edge, {}).values())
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


def _virtual_cli_writer_shape(row):
    """A query settlement is not a controller transition or a periodic tick."""
    state = hidhide_writer_lane_state(row)
    if state == 'invalid-read-settlement-marker' and (
            row.get('ok', True) is not True or row.get('success', True) is not True):
        return 'read-result-conflict', '', 'unclassified'
    if state == 'reported-read-settlement':
        return state, row['writerReadSettlementV1'], 'read-settlement'
    if state == 'reported-resident-receipt':
        route = row.get('writerResidentSettlementV1', row['phase'])
        return state, route, ('explicit-failure' if route in ('normal-nonzero-exit', 'launch-rejected')
                              else 'event-or-transition-evidence')
    return state, '', 'unclassified'


def _decky_read_outcome(row,branch):
    """Project only producer-defined mode read labels, never free-form reasons."""
    if branch=='schema-unverified':
        return 'schema-unverified',{}
    reason=row.get('reason')
    if 'reason' not in row:
        return 'reason-unreported',{}
    if reason=='':
        return 'empty-reason',{}
    if reason in ('steam-session-changed','live-context-unavailable','live-debug-unavailable'):
        return reason,{}
    if reason=='live-ui-read-timeout':
        stage=row.get('modeTransportTimeoutStage')
        if branch=='live-path' and stage in ('before-dispatch','after-dispatch'):
            return 'timeout-'+stage,{}
        return 'timeout-stage-unverified',{}
    if reason=='shared-mode-read-cancelled':
        check=row.get('modeReadCancelCheck')
        generation=row.get('modeReadStartPowerGeneration')
        serial=row.get('modeReadStartSuspendSerial')
        if (check in ('observer-fence','owner-exit','power-scope','identity-epoch','check-error')
                and type(generation) is int and 0<generation<1<<64 and type(serial) is int and 0<=serial<1<<64):
            return 'cancelled-'+check,dict(startPowerGeneration=generation,startSuspendSerial=serial)
        return 'cancelled-check-unverified',{}
    if reason!='live-busy':
        return 'other-reason',{}
    kind=row.get('modeReadBusyKind')
    if kind not in ('native-read-lock','shared-live-channel','native-transport-lock','steam-renderer-busy','unknown'):
        return 'busy-kind-unverified',{}
    detail={}
    wait=row.get('modeTransportWaitMs')
    if (kind=='native-transport-lock' and branch=='live-path' and row.get('modeTransportWaitResult')=='busy'
            and type(wait) is int and 0<=wait<=60000):
        detail['waitMs']=wait
        holder=row.get('modeTransportHolderAtBusy')
        if holder in ('mode-read','menu','sleep','decky','other-read','other-action','documents-native','documents-worker'):
            detail['observedHolder']=holder
            age=row.get('modeTransportObservedHeldMs')
            tick=row.get('modeTransportHolderSampleTick')
            if type(age) is int and 0<=age<=60000:
                detail['observedHeldMs']=age
                if type(tick) is int and 0<tick<1<<56 and tick>=age:
                    detail['holderSampleTick']=tick
            op=row.get('modeTransportSleepOperationAtBusy')
            if holder=='sleep' and op in ('sleep.session.inspect','sleep.inspect','sleep.reconcile','sleep.input-resume'):
                detail['sleepOperation']=op
    return 'busy-'+kind,detail


def _observe_decky_wait(cell,row,branch,details,locator,export_start):
    # Transport contention is a separate axis from the eventual mode
    # outcome. Extra slices extend one wait; they are not new reads.
    keys=('modeTransportWaitResult','modeTransportWaitMs','modeTransportSleepInspectExtraSlices')
    if 'modeTransportWindowV1' not in row and not any(k in row for k in keys):
        return
    view=cell.setdefault('transportWaitV1',dict(invalidRows=0,byResult={}))
    result,ms,slices=(row.get(k) for k in keys)
    if (branch!='live-path' or result not in ('acquired','busy','cancelled')
            or type(ms) is not int or not 0<=ms<=60000):
        view['invalidRows']+=1
        return
    group=view['byResult'].setdefault(result,dict(rows=0,zeroMsRows=0,atCapRows=0,
        extraSlicesUnreported=0,invalidExtraSlices=0,byExtraSlices={}))
    group['rows']+=1
    group['zeroMsRows']+=int(ms==0)
    group['atCapRows']+=int(ms==60000)
    valid=type(slices) is int and slices in (1,2)
    if 'modeTransportWindowV1' in row:
        window=row['modeTransportWindowV1']
        elapsed=row.get('elapsedMs')
        clocks=group.setdefault('windowCoverageV1',{})
        if not clocks and group['rows']>1:
            clocks['unreported']=group['rows']-1
        if (not isinstance(window,list) or len(window)!=2 or
                not all(type(t) is int and 0<=t<1<<53 for t in window)
                or window[0]>window[1] or min(window[1]-window[0],60000)!=ms):
            state='invalid'
        elif 'holderSampleTick' in details and not window[0]<=details['holderSampleTick']<=window[1]:
            state='holder-clock-conflict'
        elif type(elapsed) is int and 0<=elapsed<1<<64 and window[1]-window[0]>elapsed:
            # Native times the entire synchronous read around this lock wait.
            state='elapsed-clock-conflict'
        else:
            state='reported'
        details['waitWindowState']=state
        clocks[state]=clocks.get(state,0)+1
        if state=='reported':
            details=dict(details,waitStartTick=window[0],waitEndTick=window[1])
            if export_start is not None:
                # Equal ticks cannot order events. Export start is not a file cut.
                relation=('before' if window[1]<export_start else
                          'after' if window[0]>export_start else
                          'tied' if export_start in window else 'crosses')
                details['relativeToExportStart']=relation
                timing=group.setdefault('exportStartV1',dict(startedTickMs=str(export_start),byRelation={}))
                bins=timing['byRelation']
                if relation not in bins:
                    bins[relation]=dict(rows=0,first=dict(locator(),waitStartTick=window[0],waitEndTick=window[1]))
                bins[relation]['rows']+=1
            # WaitMs saturates. Keep the original first maximum separately.
            duration=window[1]-window[0]
            if duration>group.get('longestQualifiedWindowV1',{}).get('durationMs',-1):
                longest=dict(locator(),**details)
                longest.update(durationMs=duration,waitMs=ms)
                if valid:
                    longest['sleepInspectExtraSlices']=slices
                group['longestQualifiedWindowV1']=longest
        elif 'firstRejectedWindowV1' not in group:
            group['firstRejectedWindowV1']=dict(locator(),state=state)
    elif 'windowCoverageV1' in group:
        clocks=group['windowCoverageV1']
        clocks['unreported']=clocks.get('unreported',0)+1
    if keys[2] not in row:
        group['extraSlicesUnreported']+=1
    elif not valid:
        group['invalidExtraSlices']+=1
    else:
        label='one' if slices==1 else 'two'
        windows=group['byExtraSlices']
        if label not in windows:
            windows[label]=dict(rows=0,first=dict(locator(),**details))
            windows[label]['first']['waitMs']=ms
        windows[label]['rows']+=1
    if 'maxObserved' not in group or ms>group['maxObserved']['waitMs']:
        witness=group['maxObserved']=dict(locator(),**details)
        witness['waitMs']=ms
        if valid:
            witness['sleepInspectExtraSlices']=slices


def _observe_superseded(bins,row,bucket,current,b_sha,member,line,offset,raw):
    # A separate observer callback, not another transport read. The timeout
    # was calculated before publication; it cannot prove a later attempt.
    cause=row.get('hintCause')
    if not current:
        cause='schema-unverified'
    elif 'hintCause' not in row:
        cause='unreported'
    elif cause not in ('mode-refresh','window-refresh','connection-refresh'):
        cause='unrecognized'
    delay=row.get('nextReadMs')
    if not current:
        plan='schema-unverified'
    elif 'retryParked' in row:
        plan='parked' if row['retryParked'] is True and 'nextReadMs' not in row else 'invalid'
    elif 'nextReadMs' not in row:
        plan='unreported'
    elif type(delay) is int and 0<=delay<0xffffffff:
        plan='immediate' if delay==0 else 'delayed'
    else:
        plan='invalid'
    key=bucket,cause,plan
    if key not in bins:
        first=dict(archiveSha256=b_sha,member=member,archiveEntryOccurrence=0,line=line,
                   byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
        if current:
            for field,minimum,bits in (('hintCount',1,64),('hintOriginLine',1,32),('readStartedTick',0,64)):
                value=row.get(field)
                if type(value) is int and minimum<=value<1<<bits:
                    first[field]=value
            if plan in ('immediate','delayed'):
                first['nextReadMs']=delay
        bins[key]=dict(rows=0,bytes=0,first=first)
    group=bins[key]
    group['rows']+=1
    group['bytes']+=len(raw)
    if 'hintCountsV1' in row:
        split=group.setdefault('hintSplitV1',dict(reportedRows=0,invalidRows=0,
            retainedHints=dict(mode=0,window=0,connection=0)))
        counts=row['hintCountsV1']
        n=row.get('hintCount')
        labels=('mode-refresh','window-refresh','connection-refresh')
        if (cause in labels and type(n) is int and 1<n<1<<64 and
                isinstance(counts,list) and len(counts)==3 and
                all(type(v) is int and 0<=v<=n for v in counts) and
                sum(counts)==n and counts[labels.index(cause)]>0):
            split['reportedRows']+=1
            for label,value in zip(('mode','window','connection'),counts):
                split['retainedHints'][label]+=value
            if 'first' not in split:
                split['first']=dict(archiveSha256=b_sha,member=member,archiveEntryOccurrence=0,line=line,
                    byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest(),
                    hintCount=n,hintCountsV1=counts)
        else:
            split['invalidRows']+=1
    if plan=='delayed':
        # Bound storage even for arbitrary delay values. Keep both extremes
        # so an older retained plan cannot mask a shorter later one.
        if group['rows']==1:
            group['shortestPlan']=group['longestPlan']=group['first']
        elif delay<group['shortestPlan']['nextReadMs'] or delay>group['longestPlan']['nextReadMs']:
            label='shortestPlan' if delay<group['shortestPlan']['nextReadMs'] else 'longestPlan'
            group[label]=dict(archiveSha256=b_sha,member=member,archiveEntryOccurrence=0,line=line,
                              byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest(),
                              nextReadMs=delay)


def _decky_menu_check(groups,row,bucket,current,sha,member,line,offset,raw):
    scope=row.get('scope')
    if scope not in ('steam-menu-completion','qam-open'):
        return
    allowed=('ymcc-quick-access','ymcc-steam-button') if scope=='steam-menu-completion' else ('open-or-legacy','probe-result')
    source=row.get('source')
    if not current or source not in allowed:
        source='unqualified'
    key=bucket,scope,source
    if key not in groups:
        groups[key]=dict(rows=0,bytes=0,outcomes=Counter(),first=dict(archiveSha256=sha,member=member,
            archiveEntryOccurrence=0,line=line,byteOffset=offset,byteLength=len(raw),
            rawLineSha256=hashlib.sha256(raw).hexdigest()))
    group=groups[key]
    group['rows']+=1
    group['bytes']+=len(raw)
    requested=row.get('connectionRequested')
    attempted=row.get('attempted')
    # Native can set the opening hint even when the runtime has not
    # confirmed the menu. Healthy read reuse is a confirmed-close path.
    hint=row.get('manualOpen')
    label='not-applicable'
    if scope=='steam-menu-completion' or 'manualOpen' in row:
        hints=group.setdefault('manualOpenHintV1',dict(states=Counter(),firstByState={}))
        if 'manualOpen' not in row:
            label='unreported'
        elif scope!='steam-menu-completion' or source=='unqualified' or type(hint) is not bool:
            label='invalid'
        elif attempted is not True or (hint and row.get('readReusedHealthy') is True):
            label='conflict'
        else:
            label='reported-true' if hint else 'reported-false'
        hints['states'][label]+=1
        if label not in hints['firstByState']:
            hints['firstByState'][label]=dict(archiveSha256=sha,member=member,archiveEntryOccurrence=0,
                line=line,byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
    if source=='unqualified' or type(attempted) is not bool or type(requested) is not bool:
        outcome='unqualified'
    elif not attempted:
        outcome=('not-attempted' if scope=='qam-open' and not requested and 'readReusedHealthy' not in row
                 else 'conflicting-attempt')
    elif 'readReusedHealthy' in row:
        wait=row.get('readSlotWaitMs')
        # The observer returns {0, false, false, true} for this path.
        outcome=('reported-healthy-reuse' if scope=='steam-menu-completion' and
                 ('manualOpen' not in row or hint is False) and
                 row['readReusedHealthy'] is True and not requested and type(wait) is int and wait==0
                 and row.get('readCoalesced') is False and row.get('readInFlight') is False
                 else 'conflicting-reuse')
    else:
        outcome='requested' if requested else 'not-requested'
    group['outcomes'][outcome]+=1
    # Other-writer buckets may combine processes with unrelated generations.
    if bucket=='export-writer':
        span=group.setdefault('powerGenerationRangeV1',dict(states=Counter(),byGenerationV1={},otherGenerationRows=0))
        generation=row.get('nativePowerGeneration')
        status=('unreported' if 'nativePowerGeneration' not in row else
                'reported' if type(generation) is int and 0<generation<1<<64 else 'invalid')
        span['states'][status]+=1
        if status=='reported':
            bins=span['byGenerationV1']
            key=str(generation)
            if key not in bins and len(bins)<8:
                bins[key]=dict(rows=0,openingHints=Counter(),first=dict(archiveSha256=sha,member=member,
                    archiveEntryOccurrence=0,line=line,byteOffset=offset,byteLength=len(raw),
                    rawLineSha256=hashlib.sha256(raw).hexdigest()))
            if key in bins:
                bins[key]['rows']+=1
                bins[key]['openingHints'][label]+=1
            else:
                span['otherGenerationRows']+=1
            if 'min' not in span or generation<int(span['min']):
                span['min']=str(generation)
            if 'max' not in span or generation>int(span['max']):
                span.update(max=str(generation),maximum=dict(archiveSha256=sha,member=member,
                    archiveEntryOccurrence=0,line=line,byteOffset=offset,byteLength=len(raw),
                    rawLineSha256=hashlib.sha256(raw).hexdigest()))
    # The observer reports window_.timeout(now), not elapsed time. Its
    # healthy-reuse path supplies a sentinel zero with both flags false.
    slots=group.setdefault('slotEligibilityV1',dict(states=Counter(),byFlags={}))
    wait=row.get('readSlotWaitMs')
    joined=row.get('readCoalesced')
    active=row.get('readInFlight')
    fields=('readSlotWaitMs','readCoalesced','readInFlight')
    if outcome=='reported-healthy-reuse':
        state='healthy-reuse'
    elif outcome=='not-attempted' and any(k in row for k in fields):
        state='conflicting-attempt'
    elif outcome not in ('requested','not-requested'):
        state=outcome
    elif not any(k in row for k in fields):
        state='unreported'
    elif type(wait) is not int or not 0<=wait<=60000 or type(joined) is not bool or type(active) is not bool:
        state='invalid'
    else:
        state='reported'
        flags=('coalesced' if joined else 'not-coalesced')+('-in-flight' if active else '-idle')
        sample=slots['byFlags'].setdefault(flags,dict(rows=0))
        sample['rows']+=1
        if wait>sample.get('maxMs',-1):
            sample.update(maxMs=wait,maximum=dict(archiveSha256=sha,member=member,
                archiveEntryOccurrence=0,line=line,byteOffset=offset,byteLength=len(raw),
                rawLineSha256=hashlib.sha256(raw).hexdigest()))
    slots['states'][state]+=1


def observe_decky_mode(mode_reads,row,writer,b_sha,member,line,offset,raw,*,export_start=None,superseded=None,retention=None,menu_checks=None):
    # Native overwrites processPid on emission. pid, writerPid
    # and steamPid can all describe a payload subject instead.
    schema=row.get('diagnosticSchema')
    current=type(schema) is int and schema==2
    writer_bucket=(_reported_writer_bucket(row.get('processPid'),row.get('writerProcessCreation100ns'),writer)
                   if current else 'writer-unresolved')
    if menu_checks is not None and row.get('event')=='connection-check':
        _decky_menu_check(menu_checks,row,writer_bucket,current,b_sha,member,line,offset,raw)
    if retention is not None and 'loaderRetentionV1' in row:
        status=row['loaderRetentionV1']
        stage=row.get('bootstrapStage')
        if (not current or row.get('event')!='bootstrap-watch' or
                type(row.get('pid')) is not int or not 0<row['pid']<1<<32 or
                (row.get('scope'),stage) not in (('loader-stop','loader-stop-started'),
                    ('loader-stop','loader-stop-finished'),('loader-exit','loader-exited')) or
                status not in ('flushed','size-failed','rotation-failed','over-budget',
                               'append-failed','append-exception','preparation-exception')):
            status=stage='invalid'
        key=writer_bucket,stage,status
        if key not in retention:
            retention[key]=dict(rows=0,first=dict(archiveSha256=b_sha,member=member,
                archiveEntryOccurrence=0,line=line,byteOffset=offset,byteLength=len(raw),
                rawLineSha256=hashlib.sha256(raw).hexdigest()))
        retention[key]['rows']+=1
    if row.get('event')=='steam-mode-read-superseded' and superseded is not None:
        _observe_superseded(superseded,row,writer_bucket,current,b_sha,member,line,offset,raw)
    if row.get('event')=='steam-mode-read':
        path=row.get('modeReadPath')
        branch=('schema-unverified' if not current else 'unreported' if 'modeReadPath' not in row else
                path if path in DECKY_MODE_PATHS else 'unrecognized')
        key=writer_bucket,branch
        if key not in mode_reads:
            mode_reads[key]=dict(rows=0,bytes=0,zeroElapsedRows=0,positiveElapsedRows=0,unknownElapsedRows=0,
                example=dict(archiveSha256=b_sha,member=member,archiveEntryOccurrence=0,line=line,
                             byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest()))
        cell=mode_reads[key]
        cell['rows']+=1
        cell['bytes']+=len(raw)
        ms=row.get('elapsedMs')
        field=('unknownElapsedRows' if type(ms) is not int or not 0<=ms<1<<64 else
               'zeroElapsedRows' if ms==0 else 'positiveElapsedRows')
        cell[field]+=1
        outcome,details=_decky_read_outcome(row,branch)
        outcomes=cell.setdefault('outcomesV1',{})
        ref=cell['example'] if cell['rows']==1 else None
        def locator():
            nonlocal ref
            if ref is None:
                ref=dict(archiveSha256=b_sha,member=member,archiveEntryOccurrence=0,line=line,
                         byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
            return ref
        _observe_decky_wait(cell,row,branch,details,locator,
                            export_start if writer_bucket=='export-writer' else None)
        if outcome not in outcomes:
            outcomes[outcome]=dict(rows=0,bytes=0,first=dict(locator(),**details))
        outcomes[outcome]['rows']+=1
        outcomes[outcome]['bytes']+=len(raw)
    return writer_bucket


def decky_mode_volume(mode_reads,superseded=None,retention=None,menu_checks=None):
    result=dict(groups=[dict(reportedWriter=k[0],modeReadPath=k[1],**v)
        for k,v in sorted(mode_reads.items())],
        scope='Retained steam-mode-read records only. Zero elapsed is not a cache hit. Live path is not '
              'transport success. Outcomes partition each group. Empty reason is not success. Holder observations '
              'are same-row context, not a cause; held age and wait time are not additive. Wait results '
              'are not read outcomes. Extra slices extend one wait, not retries. Missing is unknown; '
              '60000 ms is capped. Maxima are per result within each group. Not all calls are '
              'logged; no rate, CPU, session or recovery inference.')
    if menu_checks:
        result['menuConnectionChecksV1']=dict(groups=[dict(reportedWriter=k[0],checkScope=k[1],source=k[2],**v)
            for k,v in sorted(menu_checks.items())],
            scope='Menu-related connection checks, not mode reads, button dispatches or menu visibility. '
                  'Power generation extrema are retained export-writer emission samples, not a continuous '
                  'interval, request generation or last event. Only the first eight distinct reported generations '
                  'per group have bins; otherGenerationRows counts remaining valid rows. '
                  'manualOpen is an opening hint, not proof of recovery or a user-visible result. '
                  'Slot milliseconds describe eligibility, not elapsed wait or latency. Idle means no read '
                  'reported in flight. No request join by timestamp. Missing reuse flag is not proof of a fresh read.')
    if retention:
        result['loaderRetentionV1']=dict(groups=[dict(reportedWriter=k[0],stage=k[1],status=k[2],**v)
            for k,v in sorted(retention.items())],
            scope='Ordinary sidebar acknowledgments of separate loader sink attempts, not additional '
                  'loader events. Flushed is stream status, not durable storage or ZIP inclusion.')
    if superseded:
        result['supersededV1']=dict(groups=[dict(reportedWriter=k[0],hintCause=k[1],retryPlan=k[2],**v)
            for k,v in sorted(superseded.items())],
            scope='Retained supersession notices only. First hint and planned timeout, not new reads, '
                  'executed retries or unique incidents. Do not sum across archives.')
    return result


_SHORTCUT_SUMMARIES=('post-or-fifo-full-original-input-retained','post-failed-live-sampling-retained',
                     'message-receipt-capacity-refused-live-sampling-retained')
_SHORTCUT_REFUSALS=('queued-power-generation-retired','queued-power-scope-retired',
    'queued-configuration-revision-retired','queued-wmi-authority-replaced-keyboard-fallback',
    'queued-source-or-rule-cancel','queued-controller-owner-or-return','queued-radial-owner-or-return',
    'current-rule-source-not-primary','unknown-or-retired-message-receipt','power-range-retired',
    'source-rule-recording-or-exit-cancel','keyboard-release-failed')


def _steam_shortcut(groups,row,bucket,sha,member,line,offset,raw):
    # FrontendButton and screen StandaloneAction have different numeric IDs.
    button=row.get('button')
    if type(button) is not int or button not in (1,5):
        return
    quick=button==5
    key=bucket,'quick-access' if quick else 'main'
    group=groups.setdefault(key,dict(rows=0,bytes=0,outcomes=Counter(),firstByOutcome={},
                                     reportedTransition=Counter()))
    group['rows']+=1
    group['bytes']+=len(raw)
    reason=row.get('reason')
    pending='steam-qam-delivered-unconfirmed' if quick else 'steam-main-delivered-unconfirmed'
    outcome='unqualified'
    if 'phase' not in row and row.get('persistent') is False:
        if row.get('signal')=='steam-native-button':
            if row.get('ok') is True and row.get('keyDelivered') is True:
                if reason=='steam-native-button-sent' and row.get('runtimeAccepted') is True:
                    outcome='reported-runtime-accepted'
                elif reason==pending and ('runtimeAccepted' not in row or row['runtimeAccepted'] is False):
                    outcome='delivered-unconfirmed'
            elif row.get('ok') is False:
                if reason=='steam-menu-result-uncertain' and row.get('mutated') is True:
                    outcome='result-uncertain'
                elif reason=='steam-menu-unavailable' and row.get('mutated',False) is False:
                    outcome='unavailable'
        elif (row.get('ok') is False and reason in ('input-power-gate','action-queue-unavailable')
              and not any(k in row for k in ('signal','keyDelivered','runtimeAccepted','menuStateChanged','mutated'))):
            outcome=reason
    group['outcomes'][outcome]+=1
    if outcome not in group['firstByOutcome']:
        group['firstByOutcome'][outcome]=dict(archiveSha256=sha,member=member,archiveEntryOccurrence=0,
            line=line,byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
    if outcome=='reported-runtime-accepted':
        before,after=row.get('menuBefore'),row.get('menuAfter')
        target=2 if quick else 1
        transition='unqualified'
        if (row.get('menuStateChanged') is True and type(before) is int and type(after) is int
                and before in (0,1,2) and after in (0,1,2) and before!=after):
            if after==target:
                transition='to-target'
            elif before==target and after==0:
                transition='from-target-to-closed'
        group['reportedTransition'][transition]+=1


class _WindowsReceiptRun:
    """Bounded file-order witnesses, not a claim of uninterrupted hardware state."""
    def __init__(self):
        self.previous=None
        self.longest={}
        self.progress={}

    @staticmethod
    def _step(previous,current,previous_tick,current_tick):
        if current<previous or current_tick<previous_tick:
            return 'regression'
        if current==previous:
            return 'repeated' if current_tick==previous_tick else 'same-sequence-new-tick'
        return 'advanced' if current_tick>previous_tick else 'advanced-tied-tick'

    def observe(self,row,view,member,line,offset,raw,tick,region,relation,family):
        ordinal=row.get('gyroStatusAdmissionV1')
        fields=(view.get('bindingGeneration'),view.get('choiceGeneration'),row.get('gyroSeq'),row.get('accelSeq'))
        if (type(ordinal) is not int or not 0<ordinal<2**53-1 or
                type(row.get('writerEnvelopeSchema')) is not int or row['writerEnvelopeSchema']!=1 or
                any(type(v) is not int or not 0<v<1<<64 for v in fields)):
            return
        receipts=(tick-row['gyroReceiptAgeMs'],tick-row['accelReceiptAgeMs'])
        key=(region,relation,view['route'],family,fields,receipts)
        ref=dict(member=member,line=line,byteOffset=offset,byteLength=len(raw),sampleTickMs=tick,
                 admission=ordinal,rawLineSha256=hashlib.sha256(raw).hexdigest())
        first=ref
        if self.previous:
            prior,last,start=self.previous
            adjacent=(line==last['line']+1 and ordinal==last['admission']+1 and tick-last['sampleTickMs']>=1000
                      and key[:4]==prior[:4] and fields[:2]==prior[4][:2])
            if adjacent:
                old,old_ticks=prior[4:]
                steps=tuple(self._step(old[i+2],fields[i+2],old_ticks[i],receipts[i]) for i in (0,1))
                group_key=key[:4]+steps
                if group_key not in self.progress:
                    self.progress[group_key]=dict(region=region,tickVsExportStart=relation,
                        route=view['route'],sourceFamily=family,gyro=steps[0],accel=steps[1],pairs=0,
                        first=dict(bindingGeneration=fields[0],choiceGeneration=fields[1],
                            previous=dict(last,gyroSeq=old[2],accelSeq=old[3],
                                          gyroReceiptTick=old_ticks[0],accelReceiptTick=old_ticks[1]),
                            current=dict(ref,gyroSeq=fields[2],accelSeq=fields[3],
                                         gyroReceiptTick=receipts[0],accelReceiptTick=receipts[1])))
                self.progress[group_key]['pairs']+=1
            if adjacent and key==prior:
                first=start
                span=tick-first['sampleTickMs']
                bucket=key[:4]
                if span>self.longest.get(bucket,{}).get('spanMs',0):
                    self.longest[bucket]=dict(region=region,tickVsExportStart=relation,route=view['route'],sourceFamily=family,
                        bindingGeneration=fields[0],choiceGeneration=fields[1],gyroSeq=fields[2],accelSeq=fields[3],
                        gyroReceiptTick=receipts[0],accelReceiptTick=receipts[1],first=first,last=ref,
                        rows=line-first['line']+1,spanMs=span)
        self.previous=key,ref,first


_GYRO_POWER_PHASES={
    'gyro-power-start-current':'start','gyro-power-start-deferred':'start-deferred',
    'gyro-power-command-queued':'queue','gyro-power-command-completed':'completion',
    'gyro-power-command-rejected':'refusal','gyro-power-early-pause-completed':'early-pause',
    'gyro-power-resume-deferred':'deferred'}


_MOUSE_COMMANDS={
    'mouse-mode-shortcut-submit':mouse_shortcut_submit_projection,
    'mouse-mode-shortcut-cancel':mouse_shortcut_cancel_projection,
    'mouse-mode-cycle-result':mouse_mode_cycle_projection,
    'mouse-mode-legacy-hold-reset':mouse_legacy_hold_reset_projection,
    'mouse-mode-legacy-route-blocked':mouse_legacy_route_blocked_projection}


def _mouse_command_volume(groups,row,writer,digest,member,line,offset,raw,cut):
    event=row['event']
    value=_MOUSE_COMMANDS[event](row)
    ref=dict(archiveSha256=digest,member=member,archiveEntryOccurrence=0,line=line,
             byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
    outcome='unqualified'
    if event=='mouse-mode-legacy-hold-reset':
        outcome,state,times=value
        if times:
            ref.update(times)
    elif event=='mouse-mode-legacy-route-blocked':
        state='valid-required-fields' if value else 'invalid-required-fields'
        if value:
            outcome=value['reason']
            ref['observedTickMs']=value['observedTickMs']
    else:
        state=mouse_shortcut_receipt_state(event,row,value)
        if value is not None:
            if event=='mouse-mode-shortcut-submit':
                attempt,tick,accepted,route=value
                outcome='queue-accepted' if accepted else 'queue-refused'
                ref.update(shortcutAttempt=attempt,submitTickMs=tick,route=route)
            elif event=='mouse-mode-shortcut-cancel':
                attempt,tick,outcome=value
                ref.update(shortcutAttempt=attempt,cancelTickMs=tick)
            else:
                outcome='cycle-admitted' if value['admitted'] else 'cycle-not-admitted'
                for k in ('source','modeBefore','requestedMode','returnedMode','returnedSequence','ok','pending','superseded'):
                    if k in value:
                        ref[k]=value[k]
                if state=='shortcut-attempt-key-usable':
                    ref['shortcutAttempt']=value['shortcutAttempt']
                if value['revisionEvidence']:
                    ref['revisionEvidence']=value['revisionEvidence']
    key=writer,'matched-prefix' if offset<cut else 'outside-prefix',event,state,outcome
    cell=groups.setdefault(key,dict(rows=0,bytes=0,first=ref))
    cell['rows']+=1
    cell['bytes']+=len(raw)
    if cell['rows']>1:
        cell['last']=ref


def _mouse_lifecycle_volume(groups,row,writer,digest,member,line,offset,raw,cut,mouse_stops):
    event=row['event']
    region='matched-prefix' if offset<cut else 'outside-prefix'
    ref=dict(archiveSha256=digest,member=member,archiveEntryOccurrence=0,line=line,
             byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
    if event=='mouse-mode-exit-release':
        outcome=mouse_exit_release_outcome(row)
    else:
        action,owner,replayed=row.get('action'),row.get('owner'),row.get('replayed')
        # VirtualTakeover::View::owner retains Owned and clears Stopped.
        if (type(owner) is not int or not 0<owner<1<<64 or owner&3!=1
                or row.get('busBlocking') is not False):
            outcome='unqualified-handoff'
        elif action=='virtual-work-deferred' and 'replayed' not in row:
            outcome='virtual-work-deferred'
            ref['owner']=owner
        elif action=='backends-stopped' and type(replayed) is int and 0<=replayed<1<<64:
            outcome='stopped-work-requeued' if replayed else 'stopped-no-requeue'
            ref.update(owner=owner,replayed=replayed)
        else:
            outcome='unqualified-handoff'
        if (mouse_stops is not None and writer=='export-writer' and action=='backends-stopped'
                and (NATIVE_DETAIL_ROOT_MEMBER.fullmatch(member) or member.startswith('virtual-gamepad.log'))):
            mouse_stops.observe(row,ref,region,outcome)
    cell=groups.setdefault((writer,region,event,outcome),dict(rows=0,bytes=0,first=ref))
    cell['rows']+=1
    cell['bytes']+=len(raw)
    if cell['rows']>1:
        cell['last']=ref


def _mouse_encoding_volume(cell,row,freshness,member,ref):
    # The sink's cache routing predicate is weaker than the producer's
    # eligibility check. Report both without rewriting the physical lane.
    defaults=mouse_backend_defaults_projection(row)
    empty=mouse_empty_foreground_projection(row)
    marked='cachedWindowSample' in row
    if not marked:
        cache='unmarked'
    elif freshness!='reported-cached-window-sample':
        cache='invalid-marker-or-context'
    elif (defaults or empty or ('pending' in row and row['pending'] is not False)
          or ('superseded' in row and row['superseded'] is not False)):
        cache='producer-conflict'
    elif 'pending' not in row:
        cache='pending-unreported'
    else:
        cache='eligible-shape'
    detail=bool(NATIVE_DETAIL_ROOT_MEMBER.fullmatch(member))
    lane=('cached-in-resident' if not detail and freshness=='reported-cached-window-sample' else
          'fresh-in-detail' if detail and freshness=='reported-fresh-readback' else
          'cache-in-detail' if detail and freshness=='reported-cached-window-sample' else
          'fresh-in-resident' if not detail and freshness=='reported-fresh-readback' else 'undetermined')
    encoding=cell.setdefault('encodingV1',dict(laneObservation=lane))
    for axis,state in (('cacheShape',cache),('backendDefaults',defaults['state'] if defaults else 'unmarked'),
                       ('emptyForeground',empty['state'] if empty else 'unmarked')):
        group=encoding.setdefault(axis,{}).setdefault(state,dict(rows=0,bytes=0,first=ref))
        group['rows']+=1
        group['bytes']+=ref['byteLength']


def _mouse_wall_observation(clock,row,region,freshness,ref):
    # Both values come from system_clock. Ties can occur on fresh rows;
    # neither stamp shares a clock with the isolation or export ticks.
    backend,observed=ref.get('backendObservedAt'),ref.get('observedAt')
    state=('invalid' if any(k in row and k not in ref for k in ('backendObservedAt','observedAt'))
           else 'missing' if backend is None or observed is None else
           'tied' if backend==observed else 'backend-earlier' if backend<observed else 'backend-later')
    group=clock['rows'].setdefault((region,freshness,state),dict(rows=0,first=ref))
    group['rows']+=1
    prior=clock.pop('previous',None)
    power=row.get('powerGeneration')
    if (freshness!='reported-fresh-readback' or state in ('invalid','missing','backend-later')
            or 'sequence' not in ref or type(power) is not int or not 0<power<1<<64):
        return
    clock['previous']=(region,power,ref)
    if not prior or prior[:2]!=(region,power):
        return
    before=prior[2]
    if before['line']+1!=ref['line'] or before['sequence']+1!=ref['sequence']:
        return
    relation=('tied' if backend==before['backendObservedAt'] else
              'advanced' if backend>before['backendObservedAt'] else 'regressed')
    pair=clock['pairs'].setdefault((region,relation),dict(pairs=0,
        first=dict(powerGeneration=power,previous=before,current=ref)))
    pair['pairs']+=1


# Finite projections of native/mouse_mode_policy.h::decide. Never export raw
# reason text or infer backend activation from a requested policy.
_MOUSE_POLICY_RECEIPTS={
    'desktop_exclusive_input_lost': ('unknown', False),
    'desktop_foreground': ('desktop', True),
    'desktop_input_owner_unconfirmed': ('unknown', False),
    'desktop_surface_required': ('non-desktop', False),
    'desktop_virtual_controller_active': ('virtual-controller', False),
    'emulator_foreground': ('emulator', False),
    'foreground_classification_unconfirmed': ('unknown', False),
    'foreground_process_starting': ('unknown', False),
    'foreground_unconfirmed': ('unknown', False),
    'game_classification_unconfirmed': ('unknown', False),
    'game_foreground': ('game', False),
    'game_library_foreground': ('game-library', False),
    'manual_off': ('off', False),
    'manual_on': ('manual', True),
    'mouse_blacklist_foreground': ('blacklist', False),
    'mouse_rules_unavailable': ('unknown', False),
    'mouse_whitelist_foreground': ('desktop', True),
    'non_game_foreground': ('desktop', True),
    'physical_steamdeck': ('steam', False),
    'power_not_ready': ('unknown', False),
    'steamdeck_managed': ('steam', False),
    'xbox_fse_active': ('game', False),
    'ymcc_foreground_paused': ('ymcc', False),
}


def _mouse_policy_receipt(cell,row,sample,ref):
    reason=sample['policyReason']
    rule=_MOUSE_POLICY_RECEIPTS.get(reason)
    mode=sample['mode']
    if (rule is None or 'eventName' in row or 'kind' in row or
            rule[0]!=sample['scene'] or rule[1] is not sample['requestedOn'] or
            mode not in ('auto','off','on') or
            (reason=='manual_off' and mode!='off') or (reason=='manual_on' and mode!='on') or
            (mode=='off' and reason not in ('manual_off','steamdeck_managed')) or
            (mode=='on' and reason not in ('manual_on','steamdeck_managed','desktop_virtual_controller_active',
                'ymcc_foreground_paused','physical_steamdeck','power_not_ready','desktop_exclusive_input_lost',
                'desktop_input_owner_unconfirmed','game_library_foreground','mouse_blacklist_foreground'))):
        return
    items=cell.setdefault('policyReceiptsV1',{})
    if reason not in items:
        items[reason]=dict(rows=0,backendAgrees=0,byMode={},first=ref)
    entry=items[reason]
    entry['rows']+=1
    modes=entry['byMode']
    modes[mode]=modes.get(mode,0)+1
    if (sample['readback'] in ('fresh-on','fresh-off') and sample['verification']=='backend-state' and
            row.get('backend')=='ymcc' and row.get('ymccOn') is rule[1] and row.get('pending') is False):
        entry['backendAgrees']+=1
        entry.setdefault('firstAgreement',ref)


def _mouse_context_volume(groups,clock,row,writer,digest,member,line,offset,raw,cut,requests):
    freshness=mouse_mode_context_freshness(row)
    sample=mouse_mode_context_projection(row,freshness)
    # Never propagate free-form foreground, policy or provider strings.
    region='matched-prefix' if offset<cut else 'outside-prefix'
    key=writer,region,freshness,sample['readback'],sample['disposition']
    cell=groups.setdefault(key,dict(rows=0,bytes=0))
    cell['rows']+=1
    cell['bytes']+=len(raw)
    ref=dict(archiveSha256=digest,member=member,archiveEntryOccurrence=0,line=line,
             byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
    for field in ('sequence','observedAt','backendObservedAt','requestedOn','reportedOn'):
        if sample[field] is not None:
            ref[field]=sample[field]
    _mouse_encoding_volume(cell,row,freshness,member,ref)
    if writer=='export-writer':
        _mouse_wall_observation(clock,row,region,freshness,ref)
    isolation=mouse_isolation_snapshot(row)
    obs=cell.setdefault('isolationInputsV1',{}).setdefault(isolation,dict(rows=0,bytes=0))
    obs['rows']+=1
    obs['bytes']+=len(raw)
    snapshot=dict(ref)
    if isolation in ('yielding','stopping','retired','waiting','fresh','output-claimed'):
        for name in ('RequestPower','RequestStartedTick','RefreshTick','RootReturnedTick','ResumeTick','ReconnectFlags'):
            value=row.get('desktopIsolation'+name)
            if type(value) is int and 0<=value<1<<(32 if name=='ReconnectFlags' else 64):
                snapshot[name]=value
        for name in ('VisibilityStarted','ExternalLoan','StartupRetrySpent'):
            value=row.get('desktopIsolation'+name)
            if type(value) is bool:
                snapshot[name]=value
    obs.setdefault('first',snapshot)
    if obs['rows']>1:
        obs['last']=snapshot
    # Only ordinary lifecycle rows carry request evidence. Do not borrow
    # the separately sampled isolation request or a nearby readback.
    relation='not-applicable'
    if NATIVE_LOW_ROOT_MEMBER.fullmatch(member):
        if writer=='export-writer':
            _mouse_policy_receipt(cell,row,sample,ref)
        pending=mouse_pending_request_projection(row,writer)
        if pending is None and requests is not None and writer=='export-writer':
            requests.observe(row,ref,region,'not-pending')
        if pending is not None:
            state,stamp=pending
            detail=cell.setdefault('pendingRequestV1',{}).setdefault(state,{})
            reason=stamp.get('noRequestStage','not-applicable')
            bucket=detail.setdefault(reason,dict(rows=0,bytes=0))
            bucket['rows']+=1
            bucket['bytes']+=len(raw)
            witness=dict(ref,**stamp)
            relation=mouse_observer_identity(row,stamp,isolation)
            if relation!='not-applicable':
                comparison=bucket.setdefault('observerComparisonV1',{}).setdefault(relation,dict(rows=0))
                comparison['rows']+=1
                witness.update(observerRelation=relation,isolationInput=isolation)
                if relation in ('same-key','different-power','different-sequence'):
                    witness.update(observerSequence=row['desktopIsolationSequenceV1'],
                                   observerPower=row['desktopIsolationRequestPower'])
                comparison.setdefault('first',witness)
            if requests is not None and writer=='export-writer':
                requests.observe(row,witness,region,state)
            bucket.setdefault('first',witness)
            if bucket['rows']>1:
                bucket['last']=witness
    if relation=='not-applicable' and 'desktopIsolationSequenceV1' in row:
        relation='unexpected-field'
    if relation!='not-applicable':
        coverage=cell.setdefault('observerCoverageV1',{})
        if relation not in coverage:
            coverage[relation]=dict(rows=0,first=ref)
        coverage[relation]['rows']+=1
    cell.setdefault('first',ref)
    if cell['rows']>1:
        cell['last']=ref


def _sensor_resume_gate(row,phase,state,request,outcome):
    if 'resumeGateV1' not in row:
        return 'unreported' if phase=='completion' else 'not-applicable'
    if phase!='completion':
        return 'conflict'
    value=row['resumeGateV1']
    if value not in ('scope-not-current','owner-changed','stop-requested','retry-superseded',
                     'public-power-retired','repair-power-retired','owner-changed-after-call',
                     'suspended-after-call','standard-exception','unknown-exception',
                     'checks-passed','not-resume','not-evaluated'):
        return 'invalid'
    if state!='reported-consumer-stage' or value=='not-evaluated':
        return 'unqualified'
    if request=='suspend':
        return value if value=='not-resume' else 'conflict'
    if value=='not-resume' or (value=='checks-passed')!=(outcome=='command-succeeded'):
        return 'conflict'
    return value


def _gyro_ticket_evidence(tickets):
    if tickets.get('overflow'):
        return dict(state='index-limit',limit=512)
    groups={}
    for record in tickets.get('index',{}).values():
        q,c=record.get('queue'),record.get('completion')
        writer=(q or c)['reportedWriter']
        if 'duplicate' in record:
            relation='duplicate-stage'
        elif any(r['state']!='reported-consumer-stage' for r in (q,c) if r):
            relation='invalid-stage'
        elif any(r['resumeGateV1'] in ('conflict','invalid','unqualified') for r in (q,c) if r):
            relation='unverified-resume-gate'
        elif not q or not c:
            relation='queue-only' if q else 'completion-only'
        elif q['request']!=c['request']:
            relation='request-conflict'
        elif 'powerGeneration' not in q or 'powerGeneration' not in c:
            relation='power-unverified'
        elif q['powerGeneration']!=c['powerGeneration']:
            relation='different-power-observations'
        else:
            relation='same-key'
        key=(writer,relation,q['request'] if q else 'unknown',q['outcome'] if q else 'unknown',
             c['outcome'] if c else 'unknown')
        group=groups.setdefault(key,dict(keys=0,examples=[]))
        group['keys']+=1
        if len(group['examples'])<(8 if key[-1]=='command-failed' else 1):
            group['examples'].append(record)
    return dict(state='reviewed' if groups else 'no-keyed-stages',
                unkeyedRows=tickets.get('unkeyed',0),
                groups=[dict(reportedWriter=w,relation=r,queuedRequest=kind,wake=signal,completion=result,**g)
                        for (w,r,kind,signal,result),g in sorted(groups.items())])


def _gyro_power_stage(groups,tickets,phase,row,writer,region,digest,member,line,offset,raw):
    # Physical observations only. The STA can log before the poster and
    # separate writer lifetimes reuse ticket numbers.
    request='unknown'
    outcome='unknown'
    power_scope='not-applicable'
    if phase=='start':
        request='start'
        detail=native_finite_outcome_record(row)
        state,fields=detail['state'],detail['reported']
        power_scope='unqualified'
        if state=='reported-fields':
            # Native replaces powerGeneration with the envelope observation.
            # Only producerPowerGeneration identifies the submitted scope.
            producer=fields.get('producerPowerGeneration')
            observed=fields.get('observedPowerGeneration')
            if observed is not None and observed!=fields['powerGeneration']:
                power_scope='envelope-conflict'
            elif producer==0 and (fields['publicPowerCurrent'] or fields['notificationSequence'] or fields['suspendSerial']):
                power_scope='producer-conflict'
            elif producer is None or observed is None:
                power_scope='unreported'
            elif not producer:
                power_scope='no-submitted-scope'
            else:
                power_scope='same-generation' if producer==observed else 'different-generation'
            outcome='start-completed' if fields['commandCompleted'] else 'start-not-completed'
            state='reported-consumer-stage'
    elif phase=='start-deferred':
        fields={}
        reason=row.get('reason')
        if reason=='previous-reader-resources-not-retired':
            state='reported-consumer-stage'
            outcome=reason
        else:
            state='unqualified-deferral'
    elif phase=='refusal':
        reason=row.get('reason')
        if row.get('request') in ('suspend','resume'):
            request=row['request']
        valid=(request!='unknown' and row.get('phase')=='admission'
               and row.get('submissionAccepted') is False and row.get('commandCompleted') is False
               and reason in ('sta-owner-or-wake-unavailable','resume-scope-not-current',
                              'mailbox-admission-refused','unspecified'))
        state='reported-consumer-stage' if valid else 'unqualified-refusal'
        if valid:
            outcome=reason
        fields={}
    else:
        detail=gyro_power_observation_record(row)
        state,fields=detail['state'],detail['reported']
        if phase in ('queue','completion'):
            request={3:'suspend',4:'resume'}.get(fields.get('request'),'unknown')
            if state=='reported-consumer-stage' and (request=='unknown' or not fields['ticket']):
                state='invalid-fields'
        if state=='reported-consumer-stage':
            if phase=='queue':
                outcome='wake-signalled' if fields['wakeSignalled'] else 'wake-not-signalled'
            elif phase=='completion':
                outcome='command-succeeded' if fields['commandSucceeded'] else 'command-failed'
            elif phase=='early-pause':
                outcome='subscriptions-stopped' if fields['subscriptionsStopped'] else 'subscriptions-not-stopped'
            else:
                outcome='resume-deferred'
    gate=_sensor_resume_gate(row,phase,state,request,outcome)
    key=writer,region,phase,state,request,outcome,power_scope,gate,fields.get('publicPowerCurrent'),fields.get('suspendRequested')
    cell=groups.setdefault(key,dict(rows=0,bytes=0))
    cell['rows']+=1
    cell['bytes']+=len(raw)
    ref=dict(archiveSha256=digest,member=member,archiveEntryOccurrence=0,line=line,
             byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
    if writer!='writer-unresolved' and domain_writer_envelope_record(row)['reportedWriterTupleComplete']:
        ref.update(writerPid=row['writerPid'],writerProcessCreation100ns=row['writerProcessCreation100ns'])
    if state=='reported-consumer-stage':
        for k in ('ticket','generation','subscriptionsStopped','powerAllowsSensors','suspendRequested','sessionDisplayState',
                  'publicPowerCurrent','producerPowerGeneration','observedPowerGeneration','notificationSequence','suspendSerial'):
            if k in fields:
                ref[k]=fields[k]
    if type(row.get('powerGeneration')) is int and 0<row['powerGeneration']<1<<64:
        ref['powerGeneration']=row['powerGeneration']
    if row.get('powerLifecycle') in ('ready','suspending','suspended','resuming'):
        ref['powerLifecycle']=row['powerLifecycle']
    if phase in ('queue','completion') and not tickets.get('overflow'):
        ticket=row.get('ticket')
        if 'writerPid' not in ref or type(ticket) is not int or not 0<ticket<1<<64:
            tickets['unkeyed']=tickets.get('unkeyed',0)+1
        else:
            index=tickets.setdefault('index',{})
            identity=ref['writerPid'],ref['writerProcessCreation100ns'],ticket
            if identity not in index and len(index)>=512:
                tickets['overflow']=True
                index.clear()
            else:
                record=index.setdefault(identity,{})
                role='duplicate' if phase in record else phase
                record.setdefault(role,dict(ref,reportedWriter=writer,region=region,phase=phase,resumeGateV1=gate,
                                            request=request,state=state,outcome=outcome))
    cell.setdefault('first',ref)
    if cell['rows']>1:
        cell['last']=ref


_DEVICE_HINT_IGNORES=(
    'model-not-admitted-for-windows-source-rediscovery','capture-binding-not-current',
    'existing-wake-recovery-active','explicit-source-owner-active','existing-source-preserved',
    'previous-source-owner-active','hint-power-retired','previous-source-not-retired',
    'scope-or-owner-changed-before-discovery','scope-or-owner-changed-before-start')


def _windows_device_hint(groups,links,row,writer,region,digest,member,line,offset,raw):
    # Hint::note merges notifications. A returned discovery is not readiness.
    def positive(v):
        return type(v) is int and 0<v<1<<64
    phase=row.get('phase')
    reason='none'
    signal='unknown'
    state='reported'
    if phase not in ('hint-queued','ignored','discover-missing','discovery-returned','discovery-exception'):
        phase='unknown'
        state='invalid'
    elif phase=='hint-queued':
        if row.get('completed') is not False or type(row.get('wakeSignalled')) is not bool:
            state='invalid'
        else:
            signal='yes' if row['wakeSignalled'] else 'no'
    elif row.get('hardwareReady') is not False:
        state='invalid'
    elif phase=='ignored':
        if row.get('reason') in _DEVICE_HINT_IGNORES:
            reason=row['reason']
        elif row.get('reason')=='model-not-onex-windows-source':
            # Seen in 0.0.39.0 exports retained in later rotations. This
            # spelling alone proves neither version nor current admission.
            reason=row['reason']
            state='legacy-reason'
        else:
            state='invalid'
    elif phase=='discovery-returned':
        if (not positive(row.get('bindingGenerationBefore')) or
                any(type(row.get(k)) is not bool for k in ('winrtGyroObject','winrtAccelObject','providerRunning'))):
            state='invalid'
    if phase not in ('unknown','discovery-exception'):
        binding=row.get('bindingGeneration')
        cleared=phase=='discovery-returned' and type(binding) is int and binding==0
        if (not positive(row.get('powerGeneration')) or not (positive(binding) or cleared)
                or (phase!='hint-queued' and not positive(row.get('hint')))):
            state='invalid'
    if any(k in row and row[k] is not False for k in ('hardwareReady','completed')):
        state='invalid'
    serial_state='not-applicable'
    if phase=='hint-queued':
        serial_state='reported' if 'queuedHintV1' in row else 'legacy'
        if 'hint' in row:
            state='invalid'
    if 'queuedHintV1' in row and (phase!='hint-queued' or not positive(row['queuedHintV1'])):
        serial_state=state='invalid'
    key=writer,region,phase,state,reason,signal,serial_state
    cell=groups.setdefault(key,dict(rows=0,bytes=0))
    cell['rows']+=1
    cell['bytes']+=len(raw)
    ref=dict(archiveSha256=digest,member=member,archiveEntryOccurrence=0,line=line,
             byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
    if state in ('reported','legacy-reason') and phase!='discovery-exception':
        ref.update(powerGeneration=row['powerGeneration'],bindingGeneration=row['bindingGeneration'])
        if phase!='hint-queued':
            ref['hint']=row['hint']
        elif serial_state=='reported':
            ref['queuedHintV1']=row['queuedHintV1']
        if phase=='discovery-returned':
            for k in ('bindingGenerationBefore','winrtGyroObject','winrtAccelObject','providerRunning'):
                ref[k]=row[k]
    if writer=='export-writer' and not links.get('overflow'):
        # Even an invalid row may contradict a retained queue or terminal
        # for the same serial. Never discard it to manufacture a clean pair.
        serials={row[k] for k in ('queuedHintV1','hint') if positive(row.get(k))}
        index=links.setdefault('index',{})
        for serial in sorted(serials):
            if serial not in index and len(index)>=512:
                links['overflow']=True
                index.clear()
                break
            record=index.setdefault(serial,{})
            if state=='legacy-reason':
                record.setdefault('legacy',dict(ref,region=region,phase=phase))
                continue
            if state!='reported' or phase=='discovery-exception':
                record.setdefault('invalid',dict(ref,region=region,phase=phase))
                continue
            role='queue' if phase=='hint-queued' else 'start' if phase=='discover-missing' else 'end'
            if role in record:
                record['duplicate']=True
            else:
                record[role]=dict(ref,region=region,phase=phase)
    cell.setdefault('first',ref)
    if cell['rows']>1:
        cell['last']=ref


def _hint_links(links):
    if links.get('overflow'):
        return dict(state='index-limit',limit=512)
    counts=Counter()
    examples={}
    for record in links.get('index',{}).values():
        q,start,end=(record.get(k) for k in ('queue','start','end'))
        scopes={(r['powerGeneration'],r.get('bindingGenerationBefore',r['bindingGeneration']))
                for r in (q,start,end) if r}
        if 'invalid' in record:
            state='invalid-keyed-row'
        elif 'legacy' in record:
            state='legacy-keyed-row'
        elif record.get('duplicate'):
            state='duplicate-role'
        elif len(scopes)>1:
            state='scope-conflict'
        elif not q:
            state='no-keyed-queue-in-member'
        elif end:
            state=end['phase']
        else:
            state='start-only' if start else 'queue-only'
        counts[state]+=1
        examples.setdefault(state,record)
    return dict(state='reviewed' if counts else 'no-keyed-rows',counts=counts,firstByState=examples)


def _sensor_initialization(groups,row,writer,region,digest,member,line,offset,raw):
    # One Native event name covers a probe, a mock handshake, and two
    # first-reading paths. The probe is not itself a sensor sample.
    evidence=row.get('initializationEvidence')
    generation=row.get('generation')
    gyro,accel,mock=(row.get(k) for k in ('gyro','accel','mockHandshake'))
    family,other=row.get('sensorFamily'),row.get('accelSensorFamily')
    valid_generation=type(generation) is int and 0<generation<1<<64
    phase='invalid'
    if 'initializationEvidence' not in row:
        phase='legacy'
    elif valid_generation and all(type(v) is bool for v in (gyro,accel,mock)):
        if evidence=='winrt-probe-complete-before-legacy-start':
            if mock:
                phase='mock-handshake' if gyro and accel and family=='mock' and other=='' else 'conflict'
            elif family==('winrt' if gyro else '') and other==('winrt' if accel else ''):
                phase='winrt-probe'
            else:
                phase='conflict'
        elif evidence in ('first-real-timestamped-reading','first-real-timestamped-sdk-reading'):
            if (mock or not (gyro or accel) or
                    (not gyro and family!='') or (not accel and other!='') or
                    (gyro and family not in ('sensorapi','winrt')) or
                    (accel and other not in ('sensorapi','winrt')) or
                    not ((gyro and family=='sensorapi') or (accel and other=='sensorapi'))):
                phase='conflict'
            elif evidence=='first-real-timestamped-reading':
                phase='msi-first-reading' if 'sourceRoute' not in row else 'conflict'
            elif (row.get('sourceRoute')=='hc-windows-sensorapi' and
                  row.get('completePairObserved') is (gyro and accel)):
                phase='hc-first-reading'
            else:
                phase='conflict'
    def flag(v):
        return 'yes' if v is True else 'no' if v is False else 'unknown'
    key=(writer,region,phase,flag(gyro),flag(accel))
    cell=groups.setdefault(key,dict(rows=0,bytes=0))
    cell['rows']+=1
    cell['bytes']+=len(raw)
    ref=dict(archiveSha256=digest,member=member,archiveEntryOccurrence=0,line=line,
             byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
    if valid_generation:
        ref['generation']=generation
    if phase in ('winrt-probe','mock-handshake'):
        ref['msiPending']=flag(row.get('sensorApiFallbackPending'))
        ref['hcPending']=flag(row.get('hcWindowsSensorApiFallbackPending'))
    cell.setdefault('first',ref)
    if cell['rows']>1:
        cell['last']=ref


def _winrt_probe(groups,row,writer,region,digest,member,line,offset,raw):
    # No pairing with adjacent sensor-initialised or controller status rows.
    probe=row.get('winrtProbeV1')
    pending=row.get('sensorApiFallbackPending')
    state='invalid'
    caught='unreported'
    accel=hc=None
    generation=None
    if row.get('family')=='winrt' and row.get('reason')=='no-default-gyrometer':
        if 'winrtProbeV1' not in row:
            state='legacy'
        elif (isinstance(probe,dict) and type(probe.get('generation')) is int and
              0<probe['generation']<1<<64 and type(probe.get('accelPresent')) is bool and
              type(probe.get('hcFallbackPending')) is bool and type(pending) is bool and
              probe.get('caught') in ('none','winrt-hresult','unknown-exception')):
            state='reported'
            generation=probe['generation']
            caught=probe['caught']
            accel=probe['accelPresent']
            hc=probe['hcFallbackPending']
    def flag(v):
        return 'yes' if v is True else 'no' if v is False else 'unknown'
    key=writer,region,state,caught,flag(accel),flag(pending),flag(hc)
    if key not in groups:
        ref=dict(archiveSha256=digest,member=member,archiveEntryOccurrence=0,line=line,
                 byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
        if generation is not None:
            ref['generation']=generation
        groups[key]=dict(rows=0,bytes=0,first=ref)
    groups[key]['rows']+=1
    groups[key]['bytes']+=len(raw)


def _gyro_retirement(groups,operation,row,writer,region,digest,member,line,offset,raw):
    # These named exception events need not carry ok/success. They are
    # already included in lane bytes; never add them to the total again.
    detail=native_sensor_retirement_record(row)
    sensor=detail['sensor'] or 'unclassified'
    kind=detail['reportedKind'] or 'unclassified'
    key=(writer,region,operation,sensor,detail['state'],kind)
    cell=groups.setdefault(key,dict(rows=0,bytes=0))
    cell['rows']+=1
    cell['bytes']+=len(raw)
    code=detail['reported'].get('code') if kind=='winrt-hresult' else None
    if cell['rows']==1:
        field='first'
    elif (code is not None and writer=='export-writer' and sensor!='unclassified'
          and code!=cell['first']['hresult'] and 'firstDifferentCodeV1' not in cell):
        field='firstDifferentCodeV1'
    else:
        return
    ref=dict(archiveSha256=digest,member=member,archiveEntryOccurrence=0,line=line,
             byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
    if code is not None:
        ref['hresult']=code
    cell[field]=ref


def _gyro_field_coverage(fields,values,row,digest,member,line,offset,raw):
    witness=None
    for field,value in values:
        state=('absent' if field not in row else value if value in
               ('invalid','conflict','unqualified','saturated') or
               (field in ('neptuneBusPowerV1','gyroBusPowerV1') and value=='unknown') else 'reported')
        cell=fields.setdefault(field,dict(counts=Counter()))
        cell['counts'][state]+=1
        if state!='absent' and state not in cell.setdefault('firstByState',{}):
            if witness is None:
                witness=dict(archiveSha256=digest,member=member,archiveEntryOccurrence=0,line=line,
                    byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
            cell['firstByState'][state]=witness


def _windows_receipt_ages(groups,row,member,line,offset,raw,cut,end,runs):
    view=row.get('windowsView')
    if (not isinstance(view,dict) or type(view.get('schema')) is not int or view['schema']!=1
            or view.get('route') not in ('default','private') or row.get('sourceFamily')=='neptune-hid'):
        return
    tick=row.get('sampleTickMs')
    valid=type(tick) is int and 0<tick<1<<64
    relation=('unknown' if not valid or end is None else 'before' if tick<end else 'after' if tick>end else 'tied')
    def age(name):
        if name not in row or row[name] is None:
            return 'unknown'
        value=row[name]
        if not valid or type(value) is not int or not 0<=value<tick:
            return 'invalid'
        return 'over' if value>1500 else 'within'
    gyro,accel=age('gyroReceiptAgeMs'),age('accelReceiptAgeMs')
    ready='ready' if row.get('processorReady') is True else 'not-ready' if row.get('processorReady') is False else 'unknown'
    gate=view.get('windowsAgeGateV1')
    checked=gate.get('checkedAt') if isinstance(gate,dict) else None
    at_check={}
    if 'windowsAgeGateV1' not in view:
        decision='unreported'
    elif gate is None:
        decision='not-checked-conflict' if ready=='ready' else 'not-checked'
    elif (not valid or type(checked) is not int or not 0<=checked<=tick or
          type(gate.get('accepted')) is not bool):
        decision='invalid'
    else:
        decision='accepted' if gate['accepted'] else 'rejected'
        for field,state in [('gyroReceiptAgeMs',gyro),('accelReceiptAgeMs',accel)]:
            if state in ('within','over') and row[field]>=tick-checked:
                at_check[field]=row[field]-(tick-checked)
        if not gate['accepted'] and (ready=='ready' or view['route']=='private' or
                (len(at_check)==2 and max(at_check.values())<=1500)):
            decision='conflict'
    check_age=('over' if any(v>1500 for v in at_check.values()) else
               'within' if len(at_check)==2 else 'unknown')
    region='prefix' if offset<cut else 'outside-prefix'
    family=row.get('sourceFamily')
    if family not in ('winrt','sensorapi'):
        family='unreported' if family in (None,'') else 'other'
    if family in ('winrt','sensorapi') and gyro in ('within','over') and accel in ('within','over'):
        runs.observe(row,view,member,line,offset,raw,tick,region,relation,family)
    key=(view['route'],gyro,accel,ready,relation,region,decision,check_age,family)
    cell=groups.setdefault(key,dict(rows=0,bytes=0))
    cell['rows']+=1
    cell['bytes']+=len(raw)
    ages=[row[k] for k,state in [('gyroReceiptAgeMs',gyro),('accelReceiptAgeMs',accel)] if state in ('within','over')]
    peak=max(ages,default=-1)
    if cell['rows']==1 or peak>cell.get('maxReportedAgeMs',-1):
        ref=dict(member=member,line=line,byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
        if valid:
            ref['sampleTickMs']=tick
        if gyro in ('within','over'):
            ref['gyroReceiptAgeMs']=row['gyroReceiptAgeMs']
        if accel in ('within','over'):
            ref['accelReceiptAgeMs']=row['accelReceiptAgeMs']
        if decision in ('accepted','rejected','conflict'):
            ref['atCheckV1']=dict(checkedAt=checked,accepted=gate['accepted'],**at_check)
        cell.setdefault('first',ref)
        if ages:
            cell.update(maxReportedAgeMs=peak,peak=ref)


def deck_cancel_gate(row,state):
    receipt=state in ('power-range-retired','source-rule-recording-or-exit-cancel')
    if 'oemCancelGateV1' not in row:
        return 'unreported' if receipt else 'not-applicable'
    value=row['oemCancelGateV1']
    if value not in ('power-range-retired','source-not-current','rule-epoch-changed','exit-requested','recording-active'):
        return 'invalid'
    if not receipt or (value=='power-range-retired')!=(state=='power-range-retired'):
        return 'conflict'
    generation,epoch,tick=row.get('sourceGeneration'),row.get('ruleEpoch'),row.get('capturedAt')
    if (type(generation) is not int or not 0<generation<1<<64 or type(epoch) is not int or not 0<=epoch<1<<32
            or type(tick) is not int or not 0<=tick<1<<64):
        return 'invalid-context'
    return value


def _deck_cancellation(groups,row,bucket,digest,member,line,offset,raw,prefix):
    if row.get('source')!='neptune-hid' or row.get('status')!='cancelled':
        return
    def positive(v):
        return type(v) is int and 0<v<1<<64
    reason=row.get('reason')
    count=row.get('cancelledReceipts')
    generation=row.get('sourceGeneration')
    sequence=row.get('sequence')
    if reason=='source-withdrawn':
        # oemProducerCancel compacts the 256-slot FIFO. The marker is
        # emitted even when no matching queued receipt was removed.
        if not positive(generation) or 'sequence' in row:
            state='invalid-withdrawal'
        elif 'cancelledReceipts' not in row:
            state='withdrawal-count-unknown'
        elif type(count) is not int or not 0<=count<=256:
            state='invalid-withdrawal'
        else:
            state='withdrawal-positive' if count else 'withdrawal-zero'
    elif reason in ('power-range-retired','source-rule-recording-or-exit-cancel'):
        state=reason if (positive(sequence) and 'cancelledReceipts' not in row and
            (positive(generation) or (reason=='power-range-retired' and 'sourceGeneration' not in row))) else 'invalid-receipt'
    else:
        state='other-cancellation'
    gate=deck_cancel_gate(row,state)
    region='prefix' if offset<prefix else 'outside-prefix'
    cell=groups.setdefault((bucket,state,region,gate),dict(rows=0,bytes=0))
    cell['rows']+=1
    cell['bytes']+=len(raw)
    ref=dict(archiveSha256=digest,member=member,archiveEntryOccurrence=0,line=line,byteOffset=offset,
             byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
    if bucket!='writer-unresolved':
        ref.update(pid=row['pid'],writerProcessCreation100ns=row['writerProcessCreation100ns'])
    if positive(generation):
        ref['sourceGeneration']=generation
    if state in ('power-range-retired','source-rule-recording-or-exit-cancel'):
        ref['sequence']=sequence
        if gate not in ('invalid','conflict','invalid-context','unreported'):
            ref.update(ruleEpoch=row['ruleEpoch'],capturedAt=row['capturedAt'])
    if state in ('withdrawal-zero','withdrawal-positive'):
        ref['cancelledReceipts']=count
        if count>cell.get('largest',{}).get('cancelledReceipts',-1):
            cell['largest']=ref
    cell.setdefault('first',ref)
    cell['last']=ref


def _deck_source_read(groups,row,bucket,digest,member,line,offset,raw,prefix):
    if row.get('sourceKind')!='neptune-hid':
        return
    def uint(v,bits=64,minimum=0):
        return type(v) is int and minimum<=v<1<<bits
    read=row.get('neptuneSourceReadV1')
    sequence=read.get('motionSequence') if isinstance(read,dict) else None
    if (row.get('policy')!='deck-physical-hid-no-xinput' or not uint(row.get('generation'),minimum=1)
            or type(row.get('sourceMask')) is not int or row['sourceMask']!=0
            or type(row.get('sourceSlot')) is not int or row['sourceSlot']!=-1):
        state='invalid-envelope'
    elif 'neptuneSourceReadV1' not in row:
        state='legacy'
    elif (not isinstance(read,dict) or not all(uint(read.get(k),minimum=1) for k in
            ('readSequence','sourceTick','powerGeneration')) or not uint(read.get('rawGeneration'))
            or not all(uint(read.get(k),32) for k in ('topology','identity'))
            or type(read.get('motionObserved')) is not bool or 'motionSequence' not in read
            or (not uint(sequence,32) if read['motionObserved'] else sequence is not None)):
        state='invalid-read'
    else:
        state='motion-observed' if read['motionObserved'] else 'no-motion-observed'
    ref=dict(archiveSha256=digest,member=member,archiveEntryOccurrence=0,line=line,byteOffset=offset,
             byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
    if state!='invalid-envelope':
        ref['revision']=row['generation']
    if state in ('motion-observed','no-motion-observed'):
        ref['read']={k:read[k] for k in ('readSequence','sourceTick','powerGeneration','rawGeneration',
                                        'topology','identity','motionObserved','motionSequence')}
    if bucket!='writer-unresolved':
        ref.update(pid=row['pid'],writerProcessCreation100ns=row['writerProcessCreation100ns'])
    region='prefix' if offset<prefix else 'outside-prefix'
    group=groups.setdefault((bucket,state,region),dict(rows=0,bytes=0,first=ref))
    group['rows']+=1
    group['bytes']+=len(raw)
    group['last']=ref


def _shortcut_edge(groups,row,writer_bucket,digest,member,line,offset,raw):
    # The FIFO summary also uses explicit-keyboard-function. Classify
    # the message shape before counting any individual hook decisions.
    source=row.get('source')
    reason=row.get('reason')
    if row.get('scope')=='keyboard-action-admission':
        source='keyboard-action-admission' if type(row.get('schema')) is int and row['schema']==2 else 'other'
    elif reason in _SHORTCUT_SUMMARIES:
        source='delivery-summary'
    elif reason in _SHORTCUT_REFUSALS:
        source='delivery-refusal'
    elif 'reason' in row or 'count' in row:
        source='other'
    elif source not in ('recorded-keyboard-chord','recorded-mouse-edge','explicit-keyboard-function'):
        source='other'
    group=groups.setdefault((writer_bucket,source),dict(rows=0,bytes=0))
    group['rows']+=1
    group['bytes']+=len(raw)
    ref=dict(archiveSha256=digest,member=member,archiveEntryOccurrence=0,line=line,byteOffset=offset,
             byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
    group.setdefault('first',ref)
    group['last']=ref
    def flag(key,yes='true',no='false'):
        value=row.get(key)
        return yes if value is True else no if value is False else 'unknown'
    if source=='delivery-summary':
        count=row.get('count')
        if type(count) is int and 0<count<2**32:
            group.setdefault('reportedCounts',Counter())[reason]+=count
        else:
            group['invalidCountRows']=group.get('invalidCountRows',0)+1
    elif source=='delivery-refusal':
        group.setdefault('reasons',Counter())[reason]+=1
    elif source=='keyboard-action-admission':
        stage=row.get('stage')
        if stage not in ('serial-queue-submit','keyboard-worker-context','keyboard-worker-submit'):
            stage='unknown'
        accepted=flag('accepted')
        group.setdefault('accepted',Counter())[accepted]+=1
        group.setdefault('byStage',{}).setdefault(stage,Counter())[accepted]+=1
    elif source!='other':
        for key in ('current','consumed'):
            group.setdefault(key,Counter())[flag(key)]+=1
        group.setdefault('direction',Counter())[flag('keyUp','up','down')]+=1
        decision=row.get('hookDecision')
        if row.get('hookDecisionKnown') is not True or decision not in ('forwarded','prefix-buffered','suppressed'):
            decision='unknown'
        group.setdefault('hookDecision',Counter())[decision]+=1


def _selected_receipt_timing(group,row,region,position,end,digest,member,line,offset,raw):
    """Only after neptune_status_shape validated the same-row age equation."""
    from ai_log_reader import selected_frame_read,selected_bus_clock
    receipt=row['neptuneReceiptV1']
    age,captured=receipt['ageMs'],receipt['capturedTickMs']
    relation=('unknown' if end is None else 'before' if captured<end else 'after' if captured>end else 'tied')
    read=selected_frame_read(receipt)
    periods=group.setdefault('selectedReceiptTimingV1',{}).setdefault(region,{})
    if position not in periods:
        periods[position]=dict(rows=0,minAgeMs=age,maxAgeMs=age,captureVsExportStart=Counter(),frameReadStates=Counter())
    cell=periods[position]
    cell['rows']+=1
    cell['captureVsExportStart'][relation]+=1
    cell['frameReadStates'][read['state']]+=1
    clock=selected_bus_clock(receipt,row['sampleTickMs'])
    cell.setdefault('busClockStatesV1',Counter())[clock['state']]+=1
    if clock['state']=='reported':
        cell.setdefault('busCaptureRelationV1',Counter())[clock['captureRelationV1']]+=1
        for field in ('readSpanMs','completionToStatusMs'):
            value=clock[field]
            bounds=cell.setdefault('busClockRangesV1',{}).setdefault(field,dict(min=value,max=value))
            bounds['min']=min(bounds['min'],value)
            bounds['max']=max(bounds['max'],value)
    cell['minAgeMs']=min(age,cell['minAgeMs'])
    if age>cell['maxAgeMs'] or 'maxAgeWitness' not in cell:
        cell['maxAgeMs']=age
        cell['maxAgeWitness']=dict(archiveSha256=digest,member=member,archiveEntryOccurrence=0,
            line=line,byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest(),
            sampleTickMs=row['sampleTickMs'],capturedTickMs=captured,frameReadV1=read,busClockV1=clock,
            powerGeneration=receipt['powerGeneration'],rawGeneration=receipt['rawGeneration'],
            revision=receipt['revision'],sequence=receipt['sequence'])
    return clock['state']


def _gyro_neutral_plan(row):
    from ai_log_reader import output_neutral_plan
    value=output_neutral_plan(row)
    if value=='unsupported':
        return 'invalid'
    if value=='unreported':
        return value
    tick=row.get('sampleTickMs')
    if (type(row.get('writerEnvelopeSchema')) is not int or row['writerEnvelopeSchema']!=1
            or type(tick) is not int or not 0<=tick<1<<64):
        return 'unqualified'
    return value


def _gyro_interval_route(row,shape):
    # An empty family alone does not identify the non-Deck branch.
    selection=row.get('neptuneSelectionV1')
    if shape=='outside-neptune':
        if (isinstance(row.get('sourceFamily'),str) and selection=='other-route'
                and row.get('sequenceScopeV1')=='windows-counters-only'
                and row.get('neptuneSampleCurrent') is False and 'neptuneReceiptV1' in row
                and row['neptuneReceiptV1'] is None and all(row.get(k,'other-route')=='other-route'
                    for k in ('neptunePairGateV1','neptuneProcessorPathV1'))):
            return 'other'
        return 'unqualified'
    if (row.get('sequenceScopeV1')!='windows-counters-only;neptuneReceiptV1-for-selected-sample'
            or any(v in ('invalid','unqualified','conflict') for v in (neptune_pair_gate(row),neptune_processor_path(row)))):
        return 'unqualified'
    if shape=='current-with-receipt' and selection=='current':
        return 'current'
    if (shape=='no-current-sample' and selection in NEPTUNE_NO_SNAPSHOT_REASONS
            and 'neptuneReceiptV1' in row and row.get('processorReady',False) is False):
        return 'no-snapshot'
    return 'unqualified'


def _gyro_tick_endpoint(row):
    shape=neptune_status_shape(row) if row.get('sourceFamily')=='neptune-hid' else 'outside-neptune'
    result=dict(neptuneShape=shape,selectionRoute=_gyro_interval_route(row,shape),neutralPlan=_gyro_neutral_plan(row))
    for key in ('motionEnabled','processorReady'):
        if type(row.get(key)) is bool:
            result[key]=row[key]
    if shape=='current-with-receipt':
        receipt=row['neptuneReceiptV1']
        if receipt['powerGeneration'] and receipt['rawGeneration']:
            result.update(powerGeneration=receipt['powerGeneration'],rawGeneration=receipt['rawGeneration'])
    return result


def _gyro_tick_neighbor(view,previous,row,line,offset,raw,cut,end):
    tick=row.get('sampleTickMs')
    schema=row.get('writerEnvelopeSchema')
    if (type(schema) is not int or schema!=1 or type(tick) is not int
            or end is None or not 0<=tick<=end or tick>=1<<64):
        return None
    current=(line,offset,tick,raw,row)
    if previous is None or previous[0]+1!=line:
        return current
    region='matched-prefix' if offset<cut else 'cross-prefix' if previous[1]<cut else 'outside-prefix'
    delta=tick-previous[2]
    bucket=('reversed' if delta<0 else 'tied' if not delta else 'under1s' if delta<1000 else
            '1toUnder2s' if delta<2000 else 'atLeast2s')
    view.setdefault('counts',{}).setdefault(region,Counter())[bucket]+=1
    longest=delta>view.get('longestByRegionV1',{}).get(region,{}).get('deltaMs',0)
    if longest or delta>=2000:
        left,right=_gyro_tick_endpoint(previous[4]),_gyro_tick_endpoint(row)
        relation=('unqualified' if 'powerGeneration' not in left or 'powerGeneration' not in right else
                  'power-changed' if left['powerGeneration']!=right['powerGeneration'] else
                  'raw-changed' if left['rawGeneration']!=right['rawGeneration'] else 'same-generations')
        group=None
        if delta>=2000:
            view.setdefault('longIntervalsV1',{}).setdefault(region,Counter())[relation]+=1
            routes=left['selectionRoute'],right['selectionRoute']
            label='unqualified' if 'unqualified' in routes else '-to-'.join(routes)
            group=view.setdefault('longRoutePairsV1',{}).setdefault(region,{}).setdefault(label,dict(pairs=0))
            group['pairs']+=1
        if longest or (group is not None and 'first' not in group):
            def ref(item,context):
                number,pos,stamp,data,_=item
                return dict(line=number,byteOffset=pos,sampleTickMs=stamp,byteLength=len(data),
                            rawLineSha256=hashlib.sha256(data).hexdigest(),**context)
            pair=dict(region=region,deltaMs=delta,generationRelation=relation,
                      before=ref(previous,left),after=ref(current,right))
            if group is not None:
                group.setdefault('first',pair)
            if longest:
                view.setdefault('longestByRegionV1',{})[region]=pair
                if delta>view.get('longestPositive',{}).get('deltaMs',0):
                    view['longestPositive']=pair
    return current


def _idle_export_intervals(row, start):
    """Partition two independent tick intervals, never apportion CPU by elapsed overlap."""
    from ai_log_reader import idle_counter_metadata_projection

    def interval(source, keys, limit=None):
        if not all(k in source for k in keys):
            return 'missing', None
        a, b, ms = (source[k] for k in keys)
        if (not all(type(v) is int and 0 <= v < 1 << 64 for v in (a, b, ms))
                or not ms or b-a != ms or (limit is not None and ms > limit)):
            return 'invalid', None
        relation = ('before' if b < start else 'ends-at' if b == start else
                    'after' if a > start else 'starts-at' if a == start else 'crosses')
        return relation, (a, b)

    idle, span = interval(row, ('windowStartTick', 'windowEndTick', 'windowMs'))
    cost = row.get('nativeProcessCost')
    if 'nativeProcessCost' not in row:
        return idle, 'missing', 'unknown'
    if (not isinstance(cost, dict) or type(cost.get('schemaVersion')) is not int or cost['schemaVersion'] != 1
            or type(cost.get('pid')) is not int or cost['pid'] != row['writerPid']
            or type(cost.get('processCreation100ns')) is not int
            or cost['processCreation100ns'] != int(row['writerProcessCreation100ns'])
            or cost.get('cpuStatus') != 'observed' or cost.get('cpuRateAvailable') is not True
            or cost.get('cpuCounterAvailable') is not True):
        return idle, 'unverified', 'unknown'
    metadata = idle_counter_metadata_projection(row, cost, native=True)
    if metadata is not None and metadata['state'] != 'restored':
        return idle, 'unverified', 'unknown'
    source = metadata['fields'] if metadata else cost
    if source.get('cpuCounterSource') != 'GetProcessTimes' or source.get('cpuCounterUnit') != '100ns':
        return idle, 'unverified', 'unknown'
    native, measured = interval(cost, ('intervalBeginTick', 'sampleTick', 'intervalMs'), 3000)
    alignment = ('unknown' if span is None or measured is None else 'same' if span == measured else 'different')
    return idle, native, alignment


def _periodic_export_clock(name, row, start):
    # Admit only the clock defined by this event on this carrier. A frame
    # observation and an idle window endpoint are not domain encode times.
    event = row.get('event')
    if not isinstance(event, str) or 'eventName' in row or 'kind' in row:
        return 'other', 'none', 'unclassified'
    if name == 'virtual-gamepad-samples.log' and event in VIRTUAL_PERIODIC_EVENTS:
        field = 'windowEndTick' if event == 'input-idle-window' else 'domainEncodeTickV1'
    elif name == 'gyro-motion-samples.log' and event == 'gyro-status-second':
        field = 'sampleTickMs'
    elif name == 'virtual-gamepad-frames.log' and dedicated_periodic_frame(row):
        field = 'observedTick'
    else:
        return 'other', 'none', 'unclassified'
    if field not in row:
        return event, field, 'missing'
    tick = row[field]
    if type(tick) is not int or not 0 <= tick < 1 << 64:
        return event, field, 'invalid'
    return event, field, 'before' if tick < start else 'after' if tick > start else 'tied'


def _deck_resident_point(row,region,selection,activity):
    from ai_log_reader import neptune_read_clock,neptune_frame_omission,neptune_frame_read_key,neptune_frame_tail,neptune_frame_capture_clock
    source=row.get('source')
    if (selection!='state-change' or not isinstance(source,dict) or
            row.get('powerLifecycle')!='ready' or row.get('hostActive') is not False or
            row.get('hostSubmission')!='publication-suppressed' or row.get('frameProof')!={} or
            row.get('publicationReason')!='virtual-target-disabled' or
            source.get('snapshotKnown') is not True or source.get('readContextStable') is not True or
            type(source.get('admittedMask')) is not int or source['admittedMask']!=0 or
            any(k in source for k in ('hidReport','physicalReader','inactiveTopologySample')) or
            'inactiveFrameDefaultsV1' in row or neptune_read_clock(row) not in ('inline','restored')):
        return None
    power,topology,attempt=(source.get(k) for k in ('powerGeneration','topologyGeneration','readAttemptSequence'))
    if (any(type(v) is not int or not 0<v<1<<64 for v in
            (power,topology,attempt,row.get('powerGeneration'),row.get('identityObservedTopology'))) or
            power!=row['powerGeneration'] or topology!=row['identityObservedTopology']):
        return None
    if activity=='inactive-without-source':
        if any(k in source for k in ('neptuneReadV1','neptuneReadOmissionV1','neptuneUnobservedTailV1')):
            return None
        label='none'
    elif (source.get('inactiveWithoutSource') is False and source.get('live') is True and
          source.get('inputSource')=='neptune-hid'):
        label=neptune_frame_omission(row)
        tail=neptune_frame_tail(row)
        if label=='invalid' or (tail is not None and not isinstance(tail,tuple)):
            return None
        if label is None:
            tail=neptune_frame_read_key(row)
            if tail is None:
                return None
            label='read-candidate'
        if tail is not None and neptune_frame_capture_clock(row,tail)!='both-equal-capture':
            return None
    else:
        return None
    return (region,power,topology),label,attempt,row['observedTick']


def _segment(data, start, preceding_lines, b_sha, member, name, writer, *, snapshot_end=None, export_start=None,
             neptune_prefix=0, previous_bus_start=None, gyro_admissions=None, processor_inputs=None, edge_index=None, oem_index=None, mouse_stops=None,
             mouse_requests=None, bus_cost_pairs=None, update_index=None, gate_index=None,
             cost_capture_window=None, fan_receipt_window=None, virtual_local_window=None,
             topology_local_window=None, rtss_local_window=None, tdp_local_window=None,
             foreground_local_window=None, recovery_local_window=None,capture_overlap=None,fan_mirror=None,cost_tuple=None):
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
    shortcut_edges={}
    deck_source_reads={}
    refocus_writers=Counter()
    refocus_statuses={}
    deck_cancellations={}
    steam_shortcuts={}
    screen_groups={}
    screen_rows=0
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
    mouse_contexts = {}
    native_frames = {}
    guide_reads = {}
    bus_rates = {}
    deck_edges = {}
    prior_frame = None
    mouse_clock = dict(rows={},pairs={})
    mouse_lifecycle = {}
    mouse_commands = {}
    if snapshot_end is not None:
        name = canonical_name(name)
    canonical = canonical_name(name)
    fan_anchors=_FanPageAnchors() if name=='fan-api.log' else None
    host_cost = canonical == 'input-host-cost.log'
    compacted_tails = cost_compacted_tail_lines(data) if host_cost else None
    append_tails = cost_append_tail_lines(data) if host_cost else None
    birth_groups = {} if host_cost and snapshot_end is not None else None
    exporter_birth = int(writer[1]) if birth_groups is not None and writer and _valid_utc_filetime(writer[1]) else None
    latest_capture = None
    long_frames = {} if birth_groups is not None else None
    span_groups = {} if birth_groups is not None else None
    span_peak = None
    rejection_groups = {} if birth_groups is not None else None
    request_spacing = _CostRequestSpacing() if birth_groups is not None else None
    rejection_intervals = _CostRejectIntervals() if birth_groups is not None else None
    tuple_groups = {} if birth_groups is not None and cost_tuple else None
    capture_groups = {} if host_cost and cost_capture_window is not None else None
    clock_pairs = {} if capture_groups is not None else None
    clock_peak = None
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
    physical_capture={} if member in NEPTUNE_CAPTURE_FILES else None
    capture_cut=(capture_overlap or {}).get('startByteOffset')
    remaining_capture={}
    virtual_samples = canonical == 'virtual-gamepad-samples.log'
    virtual_frames = canonical == 'virtual-gamepad-frames.log'
    virtual = virtual_samples or virtual_frames or canonical == 'virtual-gamepad.log'
    gyro = canonical in ('gyro-motion.log', 'gyro-motion-samples.log')
    decky = DECKY_SIDEBAR_ROOT.fullmatch(member) is not None
    mode_reads = {}
    menu_checks = {}
    superseded = {}
    retention = {}
    gyro_groups = {}
    gyro_tick_neighbors = {}
    previous_gyro_tick = None
    gyro_retirement = {}
    winrt_probes = {}
    sensor_init = {}
    device_hints = {}
    gyro_power = {}
    power_tickets = {}
    hint_links = {}
    neptune_groups = {}
    windows_ages={}
    route_conflicts={}
    windows_runs=_WindowsReceiptRun() if gyro else None
    neptune_fields = {}
    other_status_fields = {}
    cli_groups = {}
    virtual_window_groups = {} if virtual and virtual_local_window is not None else None
    virtual_window_lanes = {} if virtual_window_groups is not None else None
    virtual_window_uncertain_low = {}
    virtual_window_unclassified_wrong_lane = {}
    virtual_window_evidence_events = {}
    virtual_window_evidence_omitted = dict(rows=0, bytes=0)
    previous_virtual_periodic = {}
    periodic_spans = {} if snapshot_end is not None and (
        virtual_samples or virtual_frames or canonical == 'gyro-motion-samples.log') else None
    periodic_clocks = {}
    idle_intervals = {}
    def periodic_locator(row_number, begin, size):
        return dict(archiveSha256=b_sha, member=member, archiveEntryOccurrence=0,
                    line=row_number, byteOffset=begin, byteLength=size,
                    rawLineSha256=hashlib.sha256(memoryview(data)[begin:begin + size]).hexdigest())

    def virtual_periodic_locator(witness):
        stamp, row_number, begin, size = witness
        return dict(timeLocal=stamp, **periodic_locator(row_number, begin, size))

    offset = start
    stream = io.BytesIO(data)
    stream.seek(start)
    for line, raw in enumerate(stream, preceding_lines + 1):
        if snapshot_end is not None and offset >= snapshot_end:
            break
        try:
            encoding = ('utf-8-sig' if offset == 0 and
                        (native_low or physical_capture is not None or decky or gyro or virtual_frames or virtual_samples or fan_host or host_exit or host_cost or steam_sleep_counts is not None or
                         tdp_resume_groups is not None or
                         FAN_WAKE_CURVE_ROOT_MEMBER.fullmatch(member))
                        else 'utf-8')
            row = _log_json_object(raw, encoding)
            parse_state = ('row-over-parse-budget' if len(raw) > 1024**2 else
                           'object' if isinstance(row, dict) else 'non-object')
        except (ValueError, UnicodeError, RecursionError):
            row = None
            parse_state = 'parse-rejected'
        if native_low and (not isinstance(row,dict) or not isinstance(row.get('event'),str)):
            prior_frame=None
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
            if physical_capture is not None:
                owner=_reported_writer_bucket(row.get('writerPid'),row.get('writerProcessCreation100ns'),writer)
                volume_key=capture_volume_key(row,owner,export_start)
                capture_volume_add(physical_capture,volume_key,member,line,offset,raw,row=row)
                if capture_cut is not None and offset>=capture_cut:
                    capture_volume_add(remaining_capture,volume_key,member,line,offset,raw,row=row)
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
            if physical_capture is not None:
                writer_bucket=owner
            elif name == 'fan-api.log':
                schema = row.get('writerEnvelopeSchema')
                writer_bucket = (_reported_writer_bucket(row.get('writerPid'), row.get('writerProcessCreation100ns'), writer)
                                 if type(schema) is int and schema == 1 else 'writer-unresolved')
            elif decky:
                writer_bucket=observe_decky_mode(mode_reads,row,writer,b_sha,member,line,offset,raw,
                                                  export_start=export_start,superseded=superseded,retention=retention,menu_checks=menu_checks)
            elif host_exit:
                writer_bucket = 'writer-unresolved'
            elif native:
                writer_bucket = _reported_writer_bucket(row.get('pid'), row.get('writerProcessCreation100ns'), writer)
                if row.get('event') in BUS_RATE_EVENTS:
                    region='prefix' if offset<neptune_prefix else 'outside-prefix'
                    period=bus_rate_period(row,writer_bucket,export_start)
                    key=row['event'],writer_bucket,region,period
                    if key not in bus_rates:
                        bus_rates[key]=dict(rows=0,bytes=0,first=periodic_locator(line,offset,len(raw)),
                                            lowTickCheckV1=Counter())
                    if ('windowInterruption' in row or 'previousWindowInterruption' in row or
                            row['event']==BUS_RATE_EVENTS[2]):
                        observe_bus_interruption(bus_rates[key],row,
                            lambda: periodic_locator(line,offset,len(raw)))
                    low=bus_low_tick_state(row)
                    bus_rates[key]['lowTickCheckV1'][low]+=1
                    refs=bus_rates[key].setdefault('referenceByLowTickV1',{})
                    source=bus_reference_state(row)
                    refs.setdefault(source,Counter())[low]+=1
                    if source=='invalid' or low=='invalid' or low.endswith('-conflict'):
                        witnesses=bus_rates[key].setdefault('busReferenceFirstIssueV1',{}).setdefault(source,{})
                        if low not in witnesses:
                            witnesses[low]=periodic_locator(line,offset,len(raw))
                    if low=='invalid' or low.endswith('-conflict'):
                        issues=bus_rates[key].setdefault('lowTickFirstIssueV1',{})
                        if low not in issues:
                            issues[low]=periodic_locator(line,offset,len(raw))
                    if period=='after':
                        observe_bus_after_start(bus_rates[key],row['busRateTickV1']-export_start,
                                                lambda: periodic_locator(line,offset,len(raw)))
                    if (period=='before' and type(previous_bus_start) is int
                            and 0<=previous_bus_start<export_start):
                        tick=row['busRateTickV1']
                        position='before' if tick<previous_bus_start else 'previous-tied' if tick==previous_bus_start else 'between'
                        bus_rates[key].setdefault('beforeCurrentStartV1',Counter())[position]+=1
                    bus_rates[key]['rows']+=1
                    bus_rates[key]['bytes']+=len(raw)
                if row.get('event')=='win5-menu-guide-read':
                    from ai_log_reader import _capture_period,win5_guide_read_epoch_projection,win5_guide_omission_projection
                    region='prefix' if offset<neptune_prefix else 'outside-prefix'
                    period=_capture_period(row.get('observedTick'),writer_bucket,export_start)
                    kind=row.get('observationKind')
                    if (type(row.get('schema')) is not int or row['schema']!=1 or
                            kind not in ('first-or-changed','periodic-sample','omission-catchup')):
                        kind='invalid'
                    ui='yes' if row.get('uiRead') is True else 'no' if row.get('uiRead') is False else 'unknown'
                    mismatch=win5_guide_read_epoch_projection(row)
                    epoch=(mismatch['state'] if mismatch else
                           'stable' if row.get('readEpochsStable') is True else 'unknown')
                    if epoch=='reported-first-mismatch':
                        epoch+=':'+mismatch['firstFailedCheck']
                    omission=win5_guide_omission_projection(row)
                    omitted=omission['state'] if omission else 'unknown'
                    if omitted=='reported-count-only' and not omission['omittedRows']:
                        omitted='reported-zero'
                    key=writer_bucket,region,period,kind,ui,epoch,omitted
                    if key not in guide_reads:
                        guide_reads[key]=dict(rows=0,bytes=0,first=periodic_locator(line,offset,len(raw)))
                    guide_reads[key]['rows']+=1
                    guide_reads[key]['bytes']+=len(raw)
                if row.get('event')=='input-host-frame-evidence':
                    selection=frame_snapshot_kind(row)
                    activity=_native_frame_activity(row)
                    encoding='inline-or-legacy'
                    if 'inactiveFrameDefaultsV1' in row:
                        encoding=('wrong-lane' if native_low else 'restorable' if activity=='inactive-without-source'
                                  else 'unqualified')
                    region='prefix' if offset<neptune_prefix else 'outside-prefix'
                    key=writer_bucket,selection,activity,encoding,region
                    if key not in native_frames:
                        native_frames[key]=dict(rows=0,bytes=0,first=periodic_locator(line,offset,len(raw)))
                    native_frames[key]['rows']+=1
                    native_frames[key]['bytes']+=len(raw)
                    if native_low:
                        point=(_deck_resident_point(row,region,selection,activity)
                               if writer_bucket=='export-writer' else None)
                        if prior_frame and point:
                            (scope,prior_label,attempt,tick),location=prior_frame
                            if (scope==point[0] and point[2]>attempt and point[3]>=tick and
                                    (prior_label=='none')!=(point[1]=='none')):
                                direction='to-deck' if prior_label=='none' else 'to-none'
                                label=point[1] if prior_label=='none' else prior_label
                                delta=point[3]-tick
                                group=deck_edges.setdefault((region,direction,label),dict(pairs=0,tiedTicks=0))
                                group['pairs']+=1
                                group['tiedTicks']+=int(delta==0)
                                if 'longest' not in group or delta>group['longest']['tickDeltaMs']:
                                    group['longest']=dict(tickDeltaMs=delta,attemptDelta=point[2]-attempt,
                                        left=periodic_locator(*location),right=periodic_locator(line,offset,len(raw)))
                        prior_frame=(point,(line,offset,len(raw))) if point else None
                if row.get('event')=='mouse-mode-context':
                    _mouse_context_volume(mouse_contexts,mouse_clock,row,writer_bucket,b_sha,member,line,offset,raw,neptune_prefix,mouse_requests)
                elif isinstance(row.get('event'),str) and row['event'] in _MOUSE_COMMANDS:
                    _mouse_command_volume(mouse_commands,row,writer_bucket,b_sha,member,line,offset,raw,neptune_prefix)
                if (gate_index is not None and native_low and writer_bucket=='export-writer' and
                        row.get('event')=='oem-input-runtime'):
                    gate_index.observe_runtime(row,periodic_locator,(line,offset,len(raw)))
                if update_index is not None and native_low:
                    if row.get('event')=='update-transfer':
                        update_index.observe(row,writer_bucket,member,line,offset,raw)
                    elif row.get('event') in ('update-manifest-start','update-manifest'):
                        update_index.manifests.observe(row,writer_bucket,member,line,offset,raw)
                if native_low and row.get('event')=='monitor-fps-refocus':
                    refocus_writers[writer_bucket]+=1
                    if writer_bucket=='export-writer':
                        status=row.get('status')
                        if not isinstance(status,str) or not status or 'kind' in row or 'eventName' in row:
                            status='invalid'
                        elif row.get('ok') is False or row.get('success') is False:
                            status='explicit-failure'
                        elif status not in ('foreground-unconfirmed','no-matching-row','sample-outside-game',
                                            'foreground-changed','sample-expired','recovered','retry-tracked-map'):
                            status='other'
                        ref=periodic_locator(line,offset,len(raw))
                        if status not in refocus_statuses:
                            refocus_statuses[status]=dict(rows=0,first=ref)
                        refocus_statuses[status]['rows']+=1
                        refocus_statuses[status]['last']=ref
                if native_low and row.get('event')=='oem-shortcut-edge-delivery':
                    _shortcut_edge(shortcut_edges,row,writer_bucket,b_sha,member,line,offset,raw)
                if native_low and row.get('event')=='gamepad-physical-source-admission':
                    _deck_source_read(deck_source_reads,row,writer_bucket,b_sha,member,line,offset,raw,neptune_prefix)
                if native_low and row.get('event')=='oem-producer-edge':
                    _deck_cancellation(deck_cancellations,row,writer_bucket,b_sha,member,line,offset,raw,neptune_prefix)
                if (oem_index is not None and writer_bucket=='export-writer' and
                        row.get('event')=='oem-producer-edge' and row.get('source')=='neptune-hid'):
                    oem_index.observe(row,member,line,offset,raw,neptune_prefix)
                if (edge_index is not None and native_low and writer_bucket=='export-writer' and
                        row.get('event') in ('gamepad-controller-wake','gamepad-controller-sleep')):
                    edge_index.observe('resident',row.get('controllerReadAttemptV1'),row['event'][8:],
                        member,line,offset,raw,neptune_prefix,'controllerReadAttemptV1' in row,row)
                if native_low and row.get('event')=='shortcut-frontend-button':
                    _steam_shortcut(steam_shortcuts,row,writer_bucket,b_sha,member,line,offset,raw)
                if native_low and row.get('event')=='screen-standalone-special':
                    from log_lane_audit import screen_standalone_lane_state
                    screen_rows+=1
                    if screen_rows<=8192:
                        state=screen_standalone_lane_state(row)
                        counters,records=screen_groups.setdefault(writer_bucket,(Counter(),[]))
                        counters[state]+=1
                        if state!='unverified-receipt':
                            # Keep only bounded fields used by the existing pair checker.
                            fields=('pid','writerProcessCreation100ns','generation','requestId','action',
                                    'phase','queueAccepted','status','liveStage','liveReason')
                            compact={k:row[k] if type(row[k]) in (int,bool) or
                                     (isinstance(row[k],str) and len(row[k])<=128) else None
                                     for k in fields if k in row}
                            records.append((line,compact,state))
                    elif screen_rows==8193:
                        screen_groups.clear()
            elif virtual or gyro:
                # A business PID is not an envelope, even if it matches the export.
                envelope = domain_writer_envelope_record(row)
                if virtual:
                    virtual_identity_states[envelope['state']] += 1
                writer_bucket = (_reported_writer_bucket(int(envelope['writerPid']), envelope['writerProcessCreation100ns'], writer)
                                 if envelope['state'] == 'reported-pid-and-birth' else 'writer-unresolved')
            elif host_cost and line in append_tails:
                event = 'append-partial-tail'
                writer_bucket = 'writer-unresolved'
            elif host_cost and line in compacted_tails:
                event = 'retained-partial-tail'
                writer_bucket = 'writer-unresolved'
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
        if periodic_spans is not None:
            # Hash writer endpoints at EOF; each clock group keeps only its first witness.
            point = (line, offset, len(raw))
            if writer_bucket not in periodic_spans:
                periodic_spans[writer_bucket] = dict(first=point, last=point, bytes=0, runs=1)
            span = periodic_spans[writer_bucket]
            if span['last'][0] + 1 < line:
                span['runs'] += 1
            span['last'] = point
            span['bytes'] += len(raw)
            if offset < neptune_prefix:
                prefix=span.setdefault('matchedPrefixV1',dict(rows=0,bytes=0))
                prefix['rows']+=1
                prefix['bytes']+=len(raw)
            if writer_bucket == 'export-writer' and export_start is not None:
                if virtual_samples and bus_cost_pairs is not None:
                    bus_cost_pairs.observe(row, periodic_locator, point)
                clock_key = _periodic_export_clock(canonical, row, export_start)
                if clock_key not in periodic_clocks:
                    periodic_clocks[clock_key] = dict(rows=0, bytes=0, first=periodic_locator(*point))
                clock_group = periodic_clocks[clock_key]
                clock_group['rows'] += 1
                clock_group['bytes'] += len(raw)
                if clock_key[0] == 'input-idle-window':
                    key = _idle_export_intervals(row, export_start)
                    if key not in idle_intervals:
                        idle_intervals[key] = dict(rows=0, bytes=0, first=periodic_locator(*point))
                    idle_intervals[key]['rows'] += 1
                    idle_intervals[key]['bytes'] += len(raw)
        if ((native or canonical=='virtual-gamepad.log') and
                event in ('mouse-mode-exit-release','desktop-mouse-virtual-handoff') and row.get('event')==event):
            _mouse_lifecycle_volume(mouse_lifecycle,row,writer_bucket,b_sha,member,line,offset,raw,neptune_prefix,mouse_stops)
        if (birth_groups is not None or capture_groups is not None) and event == 'host-cost-window':
            identity = msi_cost_deferred_window_identity(row)
            t = row.get('t')
            bounds = (_stream_time_bounds('input-host-cost',row) if identity is not None and
                      identity['state']=='reported-same-row-identity' and 'eventName' not in row and
                      writer_bucket!='writer-unresolved' and _valid_utc_filetime(row.get('writerBirthFileTime')) else None)
            if birth_groups is not None and not any(k in row for k in ('kind','event','eventName')):
                relation = ('unqualified' if not bounds else 'birth-unavailable' if exporter_birth is None else
                            'before-birth' if bounds[1]<=exporter_birth else
                            'at-or-after-birth' if bounds[0]>=exporter_birth else 'overlaps-birth')
                latest = bounds is not None and (latest_capture is None or t>latest_capture['captureMs'])
                if latest:
                    latest_capture=dict(captureMs=t,relation=relation,example=dict(archiveSha256=b_sha,
                        member=member,archiveEntryOccurrence=0,line=line,byteOffset=offset,byteLength=len(raw)))
                if relation not in birth_groups:
                    ref = dict(archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                               byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest())
                    birth_groups[relation]=dict(rows=0,bytes=0,example=ref)
                birth_groups[relation]['rows']+=1
                birth_groups[relation]['bytes']+=len(raw)
                # Frame accounting and deferred process sampling have different
                # intervals even when both are nominally one second.
                rejection=_cost_rejection_state(row,bounds is not None)
                if rejection not in rejection_groups:
                    rejection_groups[rejection]=dict(rows=0,example=dict(archiveSha256=b_sha,member=member,
                        archiveEntryOccurrence=0,line=line,byteOffset=offset,byteLength=len(raw),
                        rawLineSha256=hashlib.sha256(raw).hexdigest()))
                rejection_groups[rejection]['rows']+=1
                stage_cpu=_cost_process_observation(row) if bounds else 'unqualified'
                # A long producer window can be the very first row. Such
                # windows disappear from comparisons restricted to CPU rates.
                if bounds and row['windowMs']>_COST_CONTINUITY_LIMIT_MS:
                    known=stage_cpu not in ('unqualified','unreported')
                    reason=row['cpuObservation']['continuityState'] if known else stage_cpu
                    group=long_frames.setdefault(reason,dict(rows=0))
                    group['rows']+=1
                    if group['rows']==1 or row['windowMs']>group['longest']['windowMs']:
                        longest=group['longest']=dict(windowMs=row['windowMs'],frames=row['frames'],
                            cpuState=stage_cpu,example=dict(archiveSha256=b_sha,member=member,
                                archiveEntryOccurrence=0,line=line,byteOffset=offset,byteLength=len(raw),
                                rawLineSha256=hashlib.sha256(raw).hexdigest()))
                        if known:
                            longest['workerGapMs']=row['cpuObservation']['previousObservationGapMs']
                request_spacing.observe(row,stage_cpu,line,offset,len(raw))
                span=stage_cpu
                if stage_cpu in ('measured-zero','measured-positive'):
                    worker_ms=row['cpuObservation']['runtimeWindowMs']
                    frame_ms=row['windowMs']
                    gap_ms=worker_ms-frame_ms
                    span=('worker-shorter' if gap_ms<0 else 'worker-longer' if gap_ms else 'equal-duration')
                    if gap_ms and (span_peak is None or abs(gap_ms)>span_peak['absoluteDifferenceMs']):
                        span_peak=dict(workerMs=worker_ms,frameMs=frame_ms,absoluteDifferenceMs=abs(gap_ms),
                            example=dict(archiveSha256=b_sha,member=member,archiveEntryOccurrence=0,line=line,
                                         byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest()))
                if rejection!='unreported':
                    rejection_intervals.observe(row,rejection,span,line,offset,len(raw))
                if span not in span_groups:
                    span_groups[span]=dict(rows=0,bytes=0,example=dict(archiveSha256=b_sha,member=member,
                        archiveEntryOccurrence=0,line=line,byteOffset=offset,byteLength=len(raw),
                        rawLineSha256=hashlib.sha256(raw).hexdigest()))
                span_groups[span]['rows']+=1
                span_groups[span]['bytes']+=len(raw)
                if tuple_groups is not None:
                    observed=_cost_tuple(row) if bounds else None
                    match=('unqualified' if observed is None else
                           'same-fields' if observed==cost_tuple else 'different-fields')
                    if match not in tuple_groups:
                        tuple_groups[match]=dict(rows=0,bytes=0,example=dict(archiveSha256=b_sha,member=member,
                            archiveEntryOccurrence=0,line=line,byteOffset=offset,byteLength=len(raw),
                            rawLineSha256=hashlib.sha256(raw).hexdigest()))
                    tuple_groups[match]['rows']+=1
                    tuple_groups[match]['bytes']+=len(raw)
                    if observed is not None:
                        statuses=tuple_groups[match].setdefault('cpuObservationV1',{})
                        if stage_cpu not in statuses:
                            statuses[stage_cpu]=dict(rows=0,bytes=0,example=dict(archiveSha256=b_sha,
                                member=member,archiveEntryOccurrence=0,line=line,byteOffset=offset,
                                byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest()))
                        statuses[stage_cpu]['rows']+=1
                        statuses[stage_cpu]['bytes']+=len(raw)
        if capture_groups is not None and event == 'host-cost-window':
            state = _time_window_group(t, cost_capture_window) if bounds else 'capture-point-unqualified'
            # The worker stamps the serialized row separately from the capture.
            # Keep reversals visible; a wall-clock difference is not queue latency.
            emitted = (None if state == 'capture-point-unqualified' else
                       _reported_utc_ms(row['msiCostWindowDeferred'].get('emittedAtUtc')))
            difference = emitted-t if emitted is not None else None
            emission = 'unqualified' if emitted is None else _time_window_group(emitted, cost_capture_window)
            order = ('unknown' if difference is None else 'reversed' if difference<0 else
                     'same-ms' if difference==0 else 'later')
            pair = state, emission, order
            peak = difference is not None and difference>=0 and (
                clock_peak is None or difference>clock_peak['differenceMs'])
            if state not in capture_groups or pair not in clock_pairs or peak:
                witness = dict(archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                    byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest())
                if peak:
                    clock_peak = dict(differenceMs=difference, captureMs=t, emissionMs=emitted, example=witness)
                if state not in capture_groups:
                    capture_groups[state] = dict(rows=0, bytes=0, example=witness)
                if pair not in clock_pairs:
                    clock_pairs[pair] = dict(rows=0, bytes=0, example=witness)
            for group in (capture_groups[state],clock_pairs[pair]):
                group['rows'] += 1
                group['bytes'] += len(raw)
        mirror_time='invalid-event'
        if fan_window_groups is not None and isinstance(row, dict):
            reported_event = row.get('eventName')
            if isinstance(reported_event, str) and EVENT.fullmatch(reported_event):
                t = _fan_reported_epoch_ms(row)
                state = 'receipt-time-unqualified' if t is None else _time_window_group(t, fan_receipt_window)
                mirror_time=state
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
        if fan_host and fan_mirror and parse_state=='object':
            fan_mirror.observe(member,line,offset,raw,mirror_time)
        if gyro:
            # Legacy status rows may live in the event file. Failure rows take
            # precedence over periodic status; no frequency inferred from the name.
            label = event_name(row) if isinstance(row, dict) else '<unnamed>'
            status = label == 'gyro-status-second'
            shape = periodic_result_shape(row) if isinstance(row, dict) else None
            kind = ('unclassified' if not isinstance(row, dict) else
                    shape if status or shape != 'periodic-sample' else
                    'other-event' if EVENT.fullmatch(label) else 'unclassified')
            family = NON_GYRO_EVENT_FAMILIES.get(label, '')
            key = (kind, status, family, writer_bucket)
            if key not in gyro_groups:
                gyro_groups[key] = dict(rows=0, bytes=0, example=dict(
                    archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                    byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest()))
            gyro_groups[key]['rows'] += 1
            gyro_groups[key]['bytes'] += len(raw)
            if label in _GYRO_POWER_PHASES and row.get('event')==label:
                _gyro_power_stage(gyro_power,power_tickets,_GYRO_POWER_PHASES[label],row,writer_bucket,
                                  'matched-prefix' if offset<neptune_prefix else 'outside-prefix',
                                  b_sha,member,line,offset,raw)
            if label=='windows-sensor-device-change' and row.get('event')==label:
                _windows_device_hint(device_hints,hint_links,row,writer_bucket,'matched-prefix' if offset<neptune_prefix
                                     else 'outside-prefix',b_sha,member,line,offset,raw)
            if label=='sensor-initialised' and row.get('event')==label:
                _sensor_initialization(sensor_init,row,writer_bucket,'matched-prefix' if offset<neptune_prefix
                                       else 'outside-prefix',b_sha,member,line,offset,raw)
            if label=='gyro-unavailable' and row.get('event')==label:
                _winrt_probe(winrt_probes,row,writer_bucket,'matched-prefix' if offset<neptune_prefix
                             else 'outside-prefix',b_sha,member,line,offset,raw)
            if label in SENSOR_RETIREMENT_EVENTS and row.get('event')==label:
                _gyro_retirement(gyro_retirement,SENSOR_RETIREMENT_EVENTS[label],row,writer_bucket,
                    'matched-prefix' if offset<neptune_prefix else 'outside-prefix',b_sha,member,line,offset,raw)
            if neptune_prefix and offset>=neptune_prefix:
                # Keep the whole-member groups stable. A same-kind suffix
                # needs its own locator, not the first row of the old prefix.
                group=gyro_groups[key]
                if 'outsidePrefixV1' not in group:
                    ref=group['example']
                    if ref['byteOffset']!=offset:
                        ref=dict(archiveSha256=b_sha,member=member,archiveEntryOccurrence=0,line=line,
                                 byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
                    group['outsidePrefixV1']=dict(rows=0,bytes=0,example=ref)
                suffix=group['outsidePrefixV1']
                suffix['rows']+=1
                suffix['bytes']+=len(raw)
                if status and row.get('event')!='gyro-status-second':
                    suffix['aliasRows']=suffix.get('aliasRows',0)+1
                    suffix['aliasBytes']=suffix.get('aliasBytes',0)+len(raw)
            if status:
                if gyro_admissions is not None:
                    gyro_admissions.observe_row(member,line,offset,row,raw)
                # Legacy aliases count towards physical volume and admission
                # gaps, never as evidence from the canonical Native producer.
                if row.get('event')!='gyro-status-second':
                    if 'aliasStatusV1' not in gyro_groups[key]:
                        gyro_groups[key]['aliasStatusV1']=dict(rows=0,bytes=0,first=dict(
                            archiveSha256=b_sha,member=member,archiveEntryOccurrence=0,line=line,
                            byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest()))
                    alias=gyro_groups[key]['aliasStatusV1']
                    alias['rows']+=1
                    alias['bytes']+=len(raw)
                    status=False
            if status:
                binding=gyro_host_binding(row)
                gyro_groups[key].setdefault('hostBindingV1',Counter())[binding]+=1
                position='unknown'
                if writer_bucket=='export-writer':
                    previous_gyro_tick=_gyro_tick_neighbor(gyro_tick_neighbors,previous_gyro_tick,row,
                        line,offset,raw,neptune_prefix,export_start)
                    # These Native status fields are emitted before route-specific
                    # fields. Preserve the Neptune subset, including on mixed files.
                    ordinal=row.get('gyroStatusAdmissionV1')
                    stamp=row.get('sampleTickMs')
                    if export_start is not None and type(stamp) is int and 0<=stamp<1<<64:
                        position='before' if stamp<export_start else 'after' if stamp>export_start else 'tied'
                    admission=('invalid' if type(ordinal) is not int or not 1<=ordinal<1<<53 or
                               type(stamp) is not int or not 0<=stamp<1<<64 else
                               'saturated' if ordinal==(1<<53)-1 else 'reported')
                    fields=neptune_fields if row.get('sourceFamily')=='neptune-hid' else other_status_fields
                    if position in ('before','tied'):
                        from ai_log_reader import _gyro_bus_power,neptune_prior_frame_quiet
                        if ('priorDeckFrameQuietV1' in row or
                                (fields is neptune_fields or 'priorDeckExitV1' in row) and
                                admission=='reported' and ordinal>1):
                            _gyro_field_coverage(fields,[('priorDeckFrameQuietV1',neptune_prior_frame_quiet(row))],
                                row,b_sha,member,line,offset,raw)
                        if 'priorDeckExitV1' in row:
                            from ai_log_reader import neptune_exit_carrier,neptune_prior_decision,neptune_prior_progress
                            decision=neptune_prior_decision(row)
                            marker=('invalid' if row['priorDeckExitV1'] is not True else
                                    'conflict' if not neptune_exit_carrier(row) or decision in ('invalid','absent')
                                    else 'reported')
                            claims=[('priorDeckExitV1',marker)]
                            if fields is other_status_fields and marker=='reported':
                                claims.append(('priorDetailDecisionV1',decision))
                                if decision=='build' or 'priorDetailProgressV1' in row:
                                    claims.append(('priorDetailProgressV1',neptune_prior_progress(row)[0]))
                            _gyro_field_coverage(fields,claims,row,b_sha,member,line,offset,raw)
                        # Only selected Deck rows and non-Deck routes use the general
                        # BUS marker. The missing-snapshot route uses a distinct field.
                        selected=(neptune_status_shape(row)=='current-with-receipt' if fields is neptune_fields
                                  else row.get('neptuneSampleCurrent') is False and
                                  row.get('neptunePairGateV1')=='other-route' and not gyro_route_conflict(row))
                        if selected or 'gyroBusPowerV1' in row:
                            value=_gyro_bus_power(row)
                            if not selected and value not in ('invalid','conflict'):
                                value='unqualified'
                            _gyro_field_coverage(fields,(('gyroBusPowerV1',value),),
                                                 row,b_sha,member,line,offset,raw)
                    neutral_plan=_gyro_neutral_plan(row)
                    trigger_gate=motion_trigger_gate(row)
                    if trigger_gate not in ('invalid','unreported') and (type(stamp) is not int or not 0<=stamp<1<<64):
                        trigger_gate='unqualified'
                    _gyro_field_coverage(fields,(('gyroStatusAdmissionV1',admission),
                        ('outputNeutralPlanV1',neutral_plan),
                        ('gyroHostBindingV1',binding),('motionTriggerGateV1',trigger_gate)),
                        row,b_sha,member,line,offset,raw)
                    region='matched-prefix' if offset<neptune_prefix else 'outside-prefix'
                    plans=fields['outputNeutralPlanV1'].setdefault('plansByRegionV1',{})
                    plans.setdefault(region,Counter())[neutral_plan]+=1
                    timed=fields['outputNeutralPlanV1'].setdefault('plansByTickV1',{}).setdefault(region,{})
                    timed.setdefault(position,Counter())[neutral_plan]+=1
                    if gyro_route_conflict(row):
                        if not route_conflicts:
                            route_conflicts=dict(rows=0,bytes=0,first=dict(archiveSha256=b_sha,member=member,
                                archiveEntryOccurrence=0,line=line,byteOffset=offset,byteLength=len(raw),
                                rawLineSha256=hashlib.sha256(raw).hexdigest()))
                        route_conflicts['rows']+=1
                        route_conflicts['bytes']+=len(raw)
                    else:
                        _windows_receipt_ages(windows_ages,row,member,line,offset,raw,neptune_prefix,export_start,windows_runs)
            if (status and processor_inputs is not None and writer_bucket=='export-writer'
                    and position in ('before','tied','after') and row.get('priorDeckExitV1') is True):
                processor_inputs.deck_exit_status(row,late=position=='after')
            if status and row.get('sourceFamily')=='neptune-hid':
                shape=neptune_status_shape(row)
                ready=row.get('processorReady')
                readiness='ready' if ready is True else 'not-ready' if ready is False else 'unknown'
                key=writer_bucket,shape,readiness
                if key not in neptune_groups:
                    neptune_groups[key]=dict(rows=0,bytes=0,pairGates=Counter(),processorPaths=Counter())
                group=neptune_groups[key]
                gate=path='unqualified'
                if shape in ('current-with-receipt','no-current-sample'):
                    gate=neptune_pair_gate(row)
                    path=neptune_processor_path(row)
                if processor_inputs is not None and writer_bucket=='export-writer' and position=='after':
                    processor_inputs.observe_late_decision(row,shape,gate,path)
                if writer_bucket=='export-writer' and position in ('before','tied'):
                    from ai_log_reader import neptune_selected_frame,neptune_prior_decision
                    ordinal=row.get('gyroStatusAdmissionV1')
                    if 'priorDetailDecisionV1' in row or type(ordinal) is int and 1<ordinal<(1<<53)-1:
                        _gyro_field_coverage(neptune_fields,[('priorDetailDecisionV1',neptune_prior_decision(row))],
                            row,b_sha,member,line,offset,raw)
                    if 'priorDetailProgressV1' in row or neptune_prior_decision(row)=='build':
                        from ai_log_reader import neptune_prior_progress
                        _gyro_field_coverage(neptune_fields,[('priorDetailProgressV1',neptune_prior_progress(row)[0])],
                            row,b_sha,member,line,offset,raw)
                    frame_state,_=neptune_selected_frame(row,shape)
                    if shape=='current-with-receipt' or frame_state!='absent':
                        _gyro_field_coverage(neptune_fields,[('detailFrameV1',frame_state)],
                            row['neptuneReceiptV1'],b_sha,member,line,offset,raw)
                if (processor_inputs is not None and writer_bucket=='export-writer'
                        and position in ('before','tied')):
                    processor_inputs.no_sample.status(row,shape,gate,path,member,line,offset,raw)
                    processor_inputs.deck_status(row,shape,gate,path,member,line,offset,raw)
                # Preserve physical firsts even when the producer's own
                # branch decisions contradict readiness on that exact row.
                eligible=(gyro_admissions is not None and writer_bucket=='export-writer'
                      and shape=='current-with-receipt' and ready is False
                      and offset>=neptune_prefix
                      and gate in ('unreported','no-processor-result')
                      and path not in ('invalid','unqualified','conflict'))
                cite=eligible and 'processorWitnessV1' not in group
                if (eligible and processor_inputs is not None and processor_inputs.collect_axes
                        and row['sampleTickMs']<=export_start
                        and 'notReadyAxesV1' in row['neptuneReceiptV1']):
                    processor_inputs.add(row['neptuneReceiptV1'],member,line,offset,raw)
                outside=neptune_prefix and offset>=neptune_prefix and 'firstOutsidePrefixV1' not in group
                # Only qualified no-snapshot rows have a bounded reason domain.
                # Keep overlap separate from clock position, including unknown clocks.
                reason_bucket=None
                if shape=='no-current-sample':
                    reason=row.get('neptuneSelectionV1','unreported')
                    region='matchedPrefix' if offset<neptune_prefix else 'outsidePrefix'
                    reasons=group.setdefault('selectionReasonsV1',{}).setdefault(reason,{})
                    if region not in reasons:
                        reasons[region]=dict(rows=0,bytes=0,tickVsExportStart=Counter(),
                                             branchStatesV1=Counter(),firstByBranchStateV1={})
                    reason_bucket=reasons[region]
                tick=row.get('sampleTickMs')
                if writer_bucket=='export-writer':
                    # The Native action gate is not motionEnabled, nor an output ACK.
                    # Use the sampled decision, never reconstruct toggle state.
                    decision=trigger_gate
                    if decision in ('inverse','hold','toggle'):
                        decision+='-on' if row['motionTriggered'] else '-off'
                    area='matched-prefix' if offset<neptune_prefix else 'outside-prefix'
                    bus_state=None
                    if shape=='current-with-receipt':
                        bus_state=_selected_receipt_timing(group,row,area,position,export_start,b_sha,member,line,offset,raw)
                    elif isinstance(row.get('neptuneReceiptV1'),dict) and 'busTicksV1' in row['neptuneReceiptV1']:
                        bus_state='unqualified'
                    if bus_state is not None:
                        coverage=neptune_fields.setdefault('busTicksV1',dict(counts=Counter(),firstByState={}))
                        state='absent' if bus_state=='unreported' else bus_state
                        coverage['counts'][state]+=1
                        if state!='absent' and state not in coverage['firstByState']:
                            coverage['firstByState'][state]=dict(archiveSha256=b_sha,member=member,
                                archiveEntryOccurrence=0,line=line,byteOffset=offset,byteLength=len(raw),
                                rawLineSha256=hashlib.sha256(raw).hexdigest())
                    decisions=group.setdefault('triggerDecisionsV1',{}).setdefault(area,{})
                    decisions.setdefault(position,Counter())[decision]+=1
                    if reason_bucket is not None:
                        reason_bucket.setdefault('triggerDecisionsV1',{}).setdefault(position,Counter())[decision]+=1
                first_reason=False
                if reason_bucket is not None:
                    # A physical label can coexist with contradictory decisions.
                    # Do not borrow a valid path from another row of the group.
                    if ready is True or gate=='conflict':
                        branch='conflict'
                    elif 'invalid' in (gate,path):
                        branch='invalid'
                    elif 'unqualified' in (gate,path):
                        branch='unqualified'
                    elif gate=='unreported' and row.get('neptuneProcessorPathV1') in ('no-snapshot','session-reset'):
                        branch='incomplete'
                    elif path=='conflict':
                        branch='conflict'
                    elif gate=='no-snapshot' and path in ('no-snapshot','session-reset'):
                        branch=path
                    else:
                        branch='incomplete'
                    reason_bucket['branchStatesV1'][branch]+=1
                    first_reason=branch not in reason_bucket['firstByBranchStateV1']
                    reason_bucket['rows']+=1
                    reason_bucket['bytes']+=len(raw)
                    reason_bucket['tickVsExportStart'][position]+=1
                if not group['rows'] or outside or cite or first_reason:
                    ref=dict(archiveSha256=b_sha,member=member,archiveEntryOccurrence=0,line=line,
                             byteOffset=offset,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
                    if position!='unknown':
                        ref['sampleTickMs']=tick
                        ref['tickVsExportStart']=position
                    if first_reason:
                        reason_bucket.setdefault('first',ref)
                        reason_bucket['firstByBranchStateV1'][branch]=ref
                    if not group['rows']:
                        group['first']=ref
                    if outside:
                        group['firstOutsidePrefixV1']=ref
                    if cite:
                        group['processorWitnessV1']=ref
                        from ai_log_reader import neptune_not_ready_axes
                        receipt=row['neptuneReceiptV1']
                        if 'notReadyAxesV1' in receipt:
                            group['processorInputV1']=neptune_not_ready_axes(receipt)
                        group['processorReportKeyV1']=[receipt[k] for k in
                            ('powerGeneration','rawGeneration','capturedTickMs','revision','sequence')]
                        # Same physical row only. Never infer a disabled gate
                        # from a missing flag or an OS exit from hostAlive.
                        context={k:('on' if row.get(k) is True else 'off' if row.get(k) is False else 'unknown')
                                 for k in ('motionEnabled','motionTriggered','hostAlive')}
                        group['processorContextV1']=dict(context,hostBinding=gyro_host_binding(row),neutralPlan=neutral_plan,
                                                         triggerGate=trigger_gate,
                                                         triggerObservation=motion_trigger_observation(row),
                                                         pairGate=gate,processorPath=path)
                group['rows']+=1
                group['bytes']+=len(raw)
                group['pairGates'][gate]+=1
                group['processorPaths'][path]+=1
                from ai_log_reader import neptune_periodic_power,neptune_detail_window
                eligible_missing=gate=='no-snapshot' and path in ('no-snapshot','session-reset')
                marked_window='neptuneDetailWindowV1' in row or 'neptuneDetailElapsedMsV1' in row
                if eligible_missing or marked_window:
                    window,elapsed=neptune_detail_window(row) if eligible_missing else ('conflict','conflict')
                    if 'neptuneDetailWindowV1' in row:
                        group.setdefault('neptuneDetailWindowV1',Counter())[window]+=1
                    if 'neptuneDetailElapsedMsV1' in row:
                        group.setdefault('neptuneDetailElapsedMsV1',Counter())[elapsed]+=1
                periodic_power=neptune_periodic_power(row,gate,path)
                if periodic_power not in (None,'absent'):
                    observations=group.setdefault('neptuneBusPowerV1',{})
                    if periodic_power not in observations:
                        observations[periodic_power]=dict(rows=0,first=dict(archiveSha256=b_sha,member=member,
                            archiveEntryOccurrence=0,line=line,byteOffset=offset,byteLength=len(raw),
                            rawLineSha256=hashlib.sha256(raw).hexdigest()))
                    observations[periodic_power]['rows']+=1
                tail_key=batch_state=zero_clock=guard=None
                if any(k in row for k in ('neptuneZeroTailV1','neptuneZeroBatchV1','neptuneZeroClockV1')):
                    from ai_log_reader import neptune_zero_tail,neptune_zero_batch,neptune_zero_clock
                    tail_key=neptune_zero_tail(row)
                    tail_state='reported' if isinstance(tail_key,tuple) else tail_key
                    batch_state=neptune_zero_batch(row,tail_key)
                    if 'neptuneZeroClockV1' in row:
                        zero_clock=neptune_zero_clock(row,tail_key)
                    for field,label in (('neptuneZeroTailV1',tail_state),('neptuneZeroBatchV1',batch_state),
                                        ('neptuneZeroClockV1',zero_clock)):
                        if label is None:
                            continue
                        observations=group.setdefault(field,{})
                        if label not in observations:
                            observations[label]=dict(rows=0,first=dict(archiveSha256=b_sha,member=member,
                                archiveEntryOccurrence=0,line=line,byteOffset=offset,byteLength=len(raw),
                                rawLineSha256=hashlib.sha256(raw).hexdigest()))
                        observations[label]['rows']+=1
                if 'neptuneSubmissionGuardV1' in row:
                    from ai_log_reader import deck_submission_guard
                    reason_guard=(row.get('neptuneSelectionV1') if gate=='no-snapshot' and
                                  path in ('no-snapshot','session-reset') else None)
                    guard=deck_submission_guard(row,reason_guard,status=True)
                    group.setdefault('neptuneSubmissionGuardV1',Counter())[guard]+=1
                if writer_bucket=='export-writer':
                    # Only the writer's qualified through-start branch can
                    # establish absence. A misplaced field remains a conflict.
                    if position in ('before','tied'):
                        choice=row.get('neptuneSelectionV1')
                        conditional=[]
                        if eligible_missing or marked_window:
                            conditional.extend((('neptuneDetailWindowV1',window),('neptuneDetailElapsedMsV1',elapsed)))
                        if periodic_power is not None:
                            conditional.append(('neptuneBusPowerV1',periodic_power))
                        if guard is not None or (eligible_missing and choice=='submission-check-rejected'):
                            conditional.append(('neptuneSubmissionGuardV1',guard))
                        if tail_key is not None or (eligible_missing and choice=='motion-unobserved'):
                            tail_coverage=('reported' if isinstance(tail_key,tuple) else
                                   'conflict' if tail_key in ('conflict','clock-conflict') else 'invalid')
                            conditional.append(('neptuneZeroTailV1',tail_coverage))
                        if isinstance(tail_key,tuple) or 'neptuneZeroBatchV1' in row:
                            conditional.append(('neptuneZeroBatchV1',batch_state))
                        if isinstance(tail_key,tuple) or zero_clock is not None:
                            # Only a valid zero tail can establish a missing optional clock.
                            quality=('reported' if zero_clock=='equal-tail' else
                                     'invalid' if zero_clock in ('invalid','noncanonical') else 'conflict')
                            conditional.append(('neptuneZeroClockV1',quality))
                        if conditional:
                            _gyro_field_coverage(neptune_fields,conditional,row,b_sha,member,line,offset,raw)
                    # The nested axes are conditional, unlike ordinary
                    # status fields. Ready/no-snapshot rows are not misses.
                    receipt=row.get('neptuneReceiptV1')
                    present=isinstance(receipt,dict) and 'notReadyAxesV1' in receipt
                    eligible=row.get('neptuneSampleCurrent') is True and ready is False
                    if present or eligible:
                        from ai_log_reader import neptune_not_ready_axes
                        if not eligible or gate=='conflict' or path=='conflict':
                            axis_state='conflict'
                        elif (shape!='current-with-receipt' or gate not in ('unreported','no-processor-result')
                              or path in ('invalid','unqualified')):
                            axis_state='unqualified'
                        elif not present:
                            axis_state='absent'
                        else:
                            axis_state='reported' if neptune_not_ready_axes(receipt)['state']=='finite' else 'invalid'
                        coverage=neptune_fields.setdefault('processorInputCoverageV1',dict(counts=Counter(),firstByState={}))
                        coverage['counts'][axis_state]+=1
                        if axis_state not in coverage['firstByState']:
                            coverage['firstByState'][axis_state]=dict(archiveSha256=b_sha,member=member,
                                archiveEntryOccurrence=0,line=line,byteOffset=offset,byteLength=len(raw),
                                rawLineSha256=hashlib.sha256(raw).hexdigest())
                    # Label coverage is independent of pair/processor coverage.
                    # A recognized label alone cannot validate a missing receipt.
                    label=row.get('neptuneSelectionV1')
                    if label!='current' and label not in NEPTUNE_NO_SNAPSHOT_REASONS:
                        selection='invalid'
                    elif shape in ('invalid-selection','route-conflict'):
                        selection='conflict'
                    elif (shape not in ('no-current-sample','current-with-receipt') or
                            type(stamp) is not int or not 0<=stamp<1<<64):
                        selection='unqualified'
                    else:
                        selection='reported'
                    _gyro_field_coverage(neptune_fields,(('neptuneSelectionV1',selection),
                        ('neptunePairGateV1',gate),('neptuneProcessorPathV1',path)),
                        row,b_sha,member,line,offset,raw)
        wrong_sample_lane = False
        if virtual:
            frame = (not virtual_samples and isinstance(row,dict) and
                     row.get('event') == 'input-host-frame-evidence')
            periodic_frame = frame and dedicated_periodic_frame(row)
            wrong_sample_lane = ((virtual_samples and isinstance(row,dict) and virtual_sampling_wrong_lane(row)) or
                                 (virtual_frames and isinstance(row,dict) and virtual_frame_wrong_lane(row)))
            explicit_failure = (isinstance(row, dict) and (row.get('ok') is False or row.get('success') is False))
            cli = isinstance(row, dict) and row.get('event') == 'hidhide-cli-writer'
            if cli:
                receipt_state, route, cli_kind = _virtual_cli_writer_shape(row)
                key = (receipt_state, route, writer_bucket)
                if key not in cli_groups:
                    cli_groups[key] = dict(rows=0, bytes=0, example=dict(
                        archiveSha256=b_sha, member=member, archiveEntryOccurrence=0, line=line,
                        byteOffset=offset, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest()))
                cli_groups[key]['rows'] += 1
                cli_groups[key]['bytes'] += len(raw)
            repeat_kind = None if virtual_frames else virtual_repeat_kind(row)
            kind = ('explicit-failure' if explicit_failure else
                    cli_kind if cli else
                    repeat_kind if repeat_kind else
                    'event-or-transition-evidence' if isinstance(row,dict) and row.get('event') in QUARANTINE_OBSERVATIONS
                        and row.get('quarantineRepeatSample') is False else
                    'periodic-sample' if periodic_frame or (not virtual_frames and isinstance(row,dict) and
                        isinstance(row.get('event'),str) and row['event'] in VIRTUAL_PERIODIC_EVENTS) else
                    'event-or-transition-evidence' if frame and frame_snapshot_kind(row) in
                        ('state-change','topology-only','recovery-reoffer') else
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
        if fan_anchors is not None:
            fan_anchors.observe(row,writer_bucket,(line,offset,len(raw)))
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
                # A legacy virtual-only receipt cannot verify the unified gate.
                if (type(enabled) is not bool or type(virtual_gate) is not bool or
                        ('gyro' in row and type(row['gyro']) is not bool) or
                        'eventName' in row or 'kind' in row or row.get('event') != event):
                    stage = 'gate-fields-unqualified'
                elif enabled != virtual_gate or ('gyro' in row and enabled != row['gyro']):
                    stage = 'gate-fields-disagree'
                elif 'gyro' not in row:
                    stage = 'gate-on-gyro-unreported' if enabled else 'gate-off-gyro-unreported'
                else:
                    stage = 'gate-on' if enabled else 'gate-off'
                if gate_index is not None and native_low and writer_bucket=='export-writer':
                    gate_index.observe(row,stage,periodic_locator,(line,offset,len(raw)))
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
            elif virtual and (event in VIRTUAL_PERIODIC_EVENTS or event in QUARANTINE_OBSERVATIONS or frame or cli or kind == 'switch-wait-repeat'):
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
    if periodic_spans is not None:
        for group in periodic_spans.values():
            if group['first'] == group['last']:
                del group['last']
            else:
                group['last'] = periodic_locator(*group['last'])
            group['first'] = periodic_locator(*group['first'])
        if periodic_clocks:
            periodic_spans['export-writer']['exportBoundaryV1'] = dict(
                startedTickMs=str(export_start),
                groups=[dict(event=e, clock=c, relation=r, **cell)
                        for (e,c,r),cell in sorted(periodic_clocks.items())],
                scope='Reported event clocks versus export start, not append, flush or file copy time. '
                      'Tied ticks have no order. Subset of exporter bytes, not additional samples.')
        if idle_intervals:
            periodic_spans['export-writer']['idleIntervalsV1'] = dict(
                startedTickMs=str(export_start),
                groups=[dict(idle=a, native=b, alignment=c, **cell)
                        for (a,b,c),cell in sorted(idle_intervals.items())],
                scope='Subset of idle rows. Activity window and same-writer Native process interval vs '
                      'export start. Same means equal tick pairs only. No CPU validation, cost attribution '
                      'or distribution of activity within a spanning interval.')
        result['periodicWriterSpansV1'] = periodic_spans
    if bus_rates:
        result['nativeBusRateVolumeV1']=[
            dict(event=event,reportedWriter=w,region=r,tickVsExportStart=p,
                 expectedLane=native_low==(event!='input-capture-bus-rate-sample'),**v)
            for (event,w,r,p),v in sorted(bus_rates.items())]
    if guide_reads:
        result['win5GuideReadVolumeV1']=[
            dict(lane='resident' if native_low else 'detail',reportedWriter=w,region=r,period=p,
                 kind=k,uiRead=u,epoch=e,omission=o,**v)
            for (w,r,p,k,u,e,o),v in sorted(guide_reads.items())]
    if native_frames:
        result['nativeFrameVolumeV1']=dict(lane='resident' if native_low else 'detail',
            groups=[dict(reportedWriter=w,selection=k,activity=a,defaults=e,region=r,**v)
                    for (w,k,a,e,r),v in sorted(native_frames.items())],
            scope='Retained physical Native frame rows only. Inactive is a same-row diagnostic marker, '
                  'not a gate setting, device absence or idle proof. Do not add Virtual mirror rows.')
    if deck_edges:
        result['nativeFrameVolumeV1']['deckSourceEdgesV1']=dict(
            groups=[dict(region=r,direction=k,deckRead=v,**entry) for (r,k,v),entry in sorted(deck_edges.items())],
            scope='Consecutive retained resident frame observations in one prefix region and writer, '
                  'matching power/topology, disabled target. Other events may intervene. Tick gaps '
                  'are not outage durations; attempt differences are not lost inputs or device rates.')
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
    if birth_groups is not None:
        if latest_capture is not None:
            # Ordered streams advance the maximum almost every line. Hash only the final witness.
            ref=latest_capture['example']
            begin=ref['byteOffset']
            ref['rawLineSha256']=hashlib.sha256(data[begin:begin+ref['byteLength']]).hexdigest()
        result['inputHostCaptureBirthV1']=dict(groups=birth_groups,
            longFrameWindowV1=dict(groups=long_frames,rows=sum(g['rows'] for g in long_frames.values()),
                aboveMs=_COST_CONTINUITY_LIMIT_MS,
                scope='Qualified retained frame windows above the worker continuity reference grouped by '
                      'reported worker continuity. Includes baselines; zero baseline gap is not an elapsed '
                      'measurement. Not a frame deadline, stall, sleep, dropped input or active duration.'),
            workerSpanV1=dict(groups=span_groups,
                requestSpacingV1=request_spacing.result(data,b_sha,member),
                **({'largestAbsoluteDifferenceV1':span_peak} if span_peak else {}),
                scope='Same retained rows across all bindings. Compare measured process runtimeWindowMs with '
                      'frame windowMs. Equal duration does not imply aligned endpoints. No per-frame CPU, '
                      'lost samples or continuous coverage inferred.'),
            **({'latestQualified':latest_capture} if latest_capture is not None else {}),
            scope='Retained LF-complete window-shaped rows only. Deferred capture t as a one-ms interval vs '
                  'Native exporter creation FILETIME. Maximum qualified t, not file order, emission, session '
                  'membership, clock calibration or live CPU evidence.')
    if rejection_groups and set(rejection_groups)!={'unreported'}:
        result['inputHostCaptureBirthV1']['costRejectionV1']=dict(groups=rejection_groups,
            intervalsV1=rejection_intervals.result(data,b_sha,member),
            scope='Rows by lifetime cost rejection counters [before snapshot, failed post]. Not rejection '
                  'counts, reason, file failures or lost input. Never subtract shared queue and signal counters.')
    if tuple_groups is not None:
        result['inputHostCaptureBirthV1']['bindingTupleV1']=dict(groups=tuple_groups,
            scope='Same retained rows. Exact Host instance, run, epoch and power fields against Native export '
                  'snapshot. CPU states subdivide identified rows; zero is a rounded process rate, not inactivity. '
                  'No comparison of Host requestedTick with Native ticks. Not delivery or freshness.')
    if capture_groups is not None:
        result['inputHostCostCaptureWindowV1'] = dict(
            startUtcEpochMs=cost_capture_window[0], endUtcEpochMsExclusive=cost_capture_window[1],
            deferredClockV1=dict(groups=[dict(capture=c,emission=e,order=o,**cell)
                                           for (c,e,o),cell in sorted(clock_pairs.items())],
                **({'largestNonnegativeV1':clock_peak} if clock_peak is not None else {}),
                scope='Same retained rows, not additional samples. Root t vs emittedAtUtc at millisecond precision. '
                      'Peak across selected member, not just in-window. Not queue delay, write completion or clock calibration.'),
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
        anchors=result['fanPageAnchorsV1']=fan_anchors.summary(periodic_locator)
        if start and anchors['state']=='reviewed' and fan_anchors.references:
            anchors['prefixContextV1']=fan_anchors.prefix_context(data,start,preceding_lines,writer,periodic_locator)
        result['fanStateReadSourcesV1'] = [
            dict(event=event, diagnosticSource=source, reportedWriter=reported_writer,
                 callerClass=FAN_STATE_SOURCES.get(source, 'unattributed'), **data)
            for (event, source, reported_writer), data in sorted(fan_state_groups.items())]
    if cli_groups:
        result['virtualCliWriterV1'] = dict(
            groups=[dict(receiptState=state, route=route or None, reportedWriter=bucket, **entry)
                    for (state, route, bucket), entry in sorted(cli_groups.items())],
            scope='Virtual file rows only. Do not add Native copies. A settled read does not establish '
                  'usable output, request success, physical return or a state transition.')
    if decky:
        result['deckyModeReadVolumeV1']=decky_mode_volume(mode_reads,superseded,retention,menu_checks)
    if gyro:
        result['gyroFrequencyV1'] = dict(
            fileRole='periodic-status' if canonical == 'gyro-motion-samples.log' else 'events-or-legacy-mixed',
            groups=[dict(kind=kind, statusEvent=status, browserRtssRepair=family == 'browser-rtss-repair',
                         nonGyroEventFamily=family or None, reportedWriter=bucket, **entry)
                    for (kind, status, family, bucket), entry in sorted(gyro_groups.items())],
            scope='Complete physical lines of this segment only. Status shape is not a device sample rate; '
                  'other events need not be low frequency. No cross-volume deduplication.')
        if gyro_tick_neighbors:
            result['gyroFrequencyV1']['statusTickNeighborsV1']=dict(**gyro_tick_neighbors,
                scope='Adjacent physical status lines of the export writer through start, within one member. '
                      'Not admission adjacency, sensor frequency or a loss duration.')
        if gyro_power:
            result['gyroFrequencyV1']['sensorPowerStagesV1']=dict(
                groups=[dict(reportedWriter=w,region=r,phase=p,state=s,request=q,outcome=o,
                             startPowerScopeV1=scope,resumeGateV1=gate,publicPowerCurrent=current,suspendRequested=suspend,**cell)
                        for (w,r,p,s,q,o,scope,gate,current,suspend),cell in sorted(gyro_power.items(),
                            key=lambda item:item[0][:8]+tuple(str(v) for v in item[0][8:]))],
                ticketEvidenceV1=_gyro_ticket_evidence(power_tickets),
                scope='Subset of lane volume. Same-member reported ticket keys only. Wake signalling is not command completion; '
                      'consumer outcomes are not physical sleep, sensor freshness or game delivery.')
        if device_hints:
            result['gyroFrequencyV1']['windowsDeviceChangeV1']=dict(
                groups=[dict(reportedWriter=w,region=r,phase=p,state=s,reason=reason,wakeSignalled=signal,
                             queuedSerialState=serial,**cell)
                        for (w,r,p,s,reason,signal,serial),cell in sorted(device_hints.items())],
                exportWriterLinksV1=_hint_links(hint_links),
                scope='Subset of lane volume, not OS event counts. Same-member reported keys only. No lost hint '
                      'count, hardware readiness, recovery or controller IMU state inferred.')
        if sensor_init:
            result['gyroFrequencyV1']['sensorInitializationV1']=dict(
                groups=[dict(reportedWriter=w,region=r,phase=p,gyroFlag=g,accelFlag=a,**cell)
                        for (w,r,p,g,a),cell in sorted(sensor_init.items())],
                scope='Subset of lane volume. Flags on the same row only. First/last in file order, '
                      'not a generation span. Neither a WinRT probe nor mock flags prove samples, '
                      'controller IMU loss, or delivery.')
        if winrt_probes:
            result['gyroFrequencyV1']['winrtProbeV1']=dict(
                groups=[dict(reportedWriter=w,region=r,state=s,caught=c,accelPresent=a,
                             sensorApiFallbackPending=p,hcFallbackPending=h,**cell)
                        for (w,r,s,c,a,p,h),cell in sorted(winrt_probes.items())],
                scope='Subset of lane volume. WinRT gyro unavailable before fallback startup. '
                      'Not proof of controller IMU availability, fallback outcome or hardware failure.')
        if gyro_retirement:
            result['gyroFrequencyV1']['sensorRetirementV1']=dict(
                groups=[dict(reportedWriter=w,region=r,operation=o,sensor=s,receiptState=state,
                             exceptionKind=k,**cell)
                        for (w,r,o,s,state,k),cell in sorted(gyro_retirement.items())],
                scope='Subset of lane volume. Reported exceptions only; no API call rate, power generation '
                      'continuity, resource return, sensor failure or recovery inferred.')
        if other_status_fields:
            result['gyroFrequencyV1']['otherExportWriterFieldsV1']=other_status_fields
        if route_conflicts:
            result['gyroFrequencyV1']['exportWriterRouteConflictsV1']=route_conflicts
        if windows_ages:
            result['gyroFrequencyV1']['windowsReceiptAgesV1']=dict(thresholdMs=1500,
                groups=[dict(route=route,gyro=gyro_age,accel=accel_age,processor=ready,tickVsExportStart=relation,
                             region=region,ageGateV1=decision,ageAtCheckV1=check_age,sourceFamily=family,**cell)
                        for (route,gyro_age,accel_age,ready,relation,region,decision,check_age,family),cell in sorted(windows_ages.items())],
                scope='Export-writer Windows status ages at sampleTickMs, not earlier processing time, policy applicability or delivery.')
            if windows_runs.longest:
                result['gyroFrequencyV1']['windowsReceiptAgesV1']['longestRepeatedPairV1']=[
                    windows_runs.longest[k] for k in sorted(windows_runs.longest)]
            if windows_runs.progress:
                result['gyroFrequencyV1']['windowsReceiptAgesV1']['adjacentProgressV1']=[
                    windows_runs.progress[k] for k in sorted(windows_runs.progress)]
        if neptune_groups:
            result['gyroFrequencyV1']['neptuneStatusV1']=dict(
                exportWriterFieldsV1=neptune_fields,
                groups=[dict(reportedWriter=w,selectionState=s,processorReadiness=r,**g)
                        for (w,s,r),g in sorted(neptune_groups.items())],
                scope='Subset of complete gyro status lines. Receipt shape is not a retained IMU match. '
                      'No-snapshot reasons describe status rows, not sensor loss or processor failures. '
                      'Outside prefix does not prove freshness. No submission or delivery inferred.')
    if virtual:
        result['virtualGamepadFrequencyV1'] = [dict(kind=kind, reportedWriter=bucket, **entry)
                                               for (kind, bucket), entry in sorted(frequency.items())]
        result['virtualWriterEnvelopeRowsByStateV1'] = dict(virtual_identity_states)
    if virtual_samples or virtual_frames:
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
        result['fanPowerBoundaryVolumeV1'] = [dict(event=event, route=route, phase=phase,
            cadenceV1=cadence,repeatInFaultLedger=fan_fault and cadence in FAN_POWER_BOUNDARY_REPEAT_STATES,
            **entry) for (event, route, phase, cadence), entry in sorted(fan_boundary_groups.items())]
        if fan_boundary_groups:
            result['fanPowerBoundaryScopeV1']=('Physical rows per retained segment. Enter and end are separate '
                'rows, not independent operations or faults. First means repeatCount=1 for the reported state. '
                'Summary counts are not added to samples. No rate, hardware success or cross-file total inferred.')
        result['fanHeartbeatVolumeV1'] = [dict(event=event, outcome=outcome, encoding=encoding, **entry)
            for (event, outcome, encoding), entry in sorted(fan_heartbeat_groups.items())]
        result['fanTimeoutEvidenceVolumeV1'] = dict(
            memberRole='fault-ledger' if fan_fault else 'runtime', rowsBeyondGroupLimit=fan_timeout_omitted,
            scope='Selected member segment only. No cross-member totals, call joins, elapsed-time or recovery inference.',
            groups=[dict(event=event, outcome=outcome, operation=operation or None, **entry)
                    for (event, outcome, operation), entry in sorted(fan_timeout_groups.items())])
    if screen_rows>8192:
        result['screenIndexLimitV1']=dict(rows=screen_rows,limit=8192)
    elif screen_groups:
        from log_lane_audit import screen_standalone_request_coverage
        result['screenByWriterV1']={bucket:dict(states=states,**screen_standalone_request_coverage(records))
            for bucket,(states,records) in screen_groups.items()}
    if deck_cancellations:
        result['neptuneCancellationsV1']=[dict(reportedWriter=bucket,cancellationState=state,region=region,
                                             cancelGateV1=gate,**cell)
            for (bucket,state,region,gate),cell in sorted(deck_cancellations.items())]
    if deck_source_reads:
        result['neptuneSourceReadsV1']=[dict(reportedWriter=bucket,readState=state,region=region,**cell)
            for (bucket,state,region),cell in sorted(deck_source_reads.items())]
    if steam_shortcuts:
        result['steamShortcutV1']=dict(menuVisibilityProven=False,
            groups=[dict(reportedWriter=bucket,button=button,**v)
                    for (bucket,button),v in sorted(steam_shortcuts.items())],
            scope='Steam shortcut receipts only. Transitions are a subset of runtime-accepted rows. '
                  'No join to hook, screen or sidebar records. Not physical input or visible UI proof.')
    if mouse_commands:
        result['mouseCommandVolumeV1']=[dict(reportedWriter=w,region=r,event=e,state=s,outcome=o,**cell)
            for (w,r,e,s,o),cell in sorted(mouse_commands.items())]
    if mouse_lifecycle:
        result['mouseLifecycleVolumeV1']=[dict(reportedWriter=w,region=r,event=e,outcome=o,**cell)
            for (w,r,e,o),cell in sorted(mouse_lifecycle.items())]
    if mouse_clock['rows']:
        result['mouseWallClockV1']=dict(
            groups=[dict(region=r,freshness=f,wallOrder=s,**v) for (r,f,s),v in sorted(mouse_clock['rows'].items())],
            adjacentFresh=[dict(region=r,backendStamp=s,**v) for (r,s),v in sorted(mouse_clock['pairs'].items())],
            scope='Export writer wall milliseconds only. Adjacent pairs can overlap. Equal stamps are not cache, IO count or duration proof.')
    if mouse_contexts:
        result['mouseContextVolumeV1']=[dict(reportedWriter=w,region=r,freshness=f,readback=b,
                                             disposition=d,**cell)
            for (w,r,f,b,d),cell in sorted(mouse_contexts.items())]
    if shortcut_edges:
        result['shortcutEdgeVolumeV1']=dict(actionExecutionProven=False,
            groups=[dict(reportedWriter=bucket,source=source,**v)
                    for (bucket,source),v in sorted(shortcut_edges.items())],
            scope='Physical lifecycle receipts in this segment. Summary counts are reported totals per reason, '
                  'not additional rows. Independent counters and admission stages, not paired gestures. '
                  'Hook consumption or worker acceptance does not prove device origin, action or menu visibility.')
    if refocus_writers:
        result['fpsRefocusV1']=dict(rowsByWriter=dict(refocus_writers),exportWriterStatuses=refocus_statuses)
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
    if physical_capture is not None:
        tail=0 if snapshot_end is None else len(data)-snapshot_end
        result['physicalVolumeV1']=capture_physical_volume(physical_capture,len(data)-start,tail)
        if capture_overlap:
            result['captureFamilyOverlapV1']=capture_overlap
            if capture_cut is not None:
                capture_overlap['remainingVolumeV1']=capture_physical_volume(remaining_capture,len(data)-capture_cut,tail)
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
    parser.add_argument('--compare-source-open', action='store_true',
                        help='compare active domain suffix rows with same-writer locked source-open counts')
    parser.add_argument('--recover-first-rotation', action='store_true',
                        help='check the first rotation (.prev for input capture, normally .1 otherwise); report active bytes separately')
    args = parser.parse_args()
    if args.snapshot and args.compare_source_open:
        parser.error('--compare-source-open requires two ZIPs')
    if args.snapshot and (args.later is not None or args.recover_first_rotation):
        parser.error('--snapshot requires one ZIP and does not support rotation recovery')
    if not args.snapshot and args.later is None:
        parser.error('provide two ZIPs for delta mode or use --snapshot')
    try:
        result = (measure_snapshot(args.earlier, args.member) if args.snapshot else
                  measure(args.earlier, args.later, args.member, recover_first_rotation=args.recover_first_rotation,
                          compare_source_open=args.compare_source_open))
        print(json.dumps(result, ensure_ascii=True, indent=2))
    except (ValueError, *ZIP_READ_ERRORS) as exc:
        parser.error(str(exc))


if __name__ == '__main__':
    main()
