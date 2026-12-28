"""Bind field log exports to a local test package before reading retained evidence."""
import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import zipfile

if __name__ == '__main__':
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from ai_log_reader import (EXPORT_MANIFEST_NAME, ZIP_READ_ERRORS, manifest_operation_from_bytes, checked_zip_member_bytes,
                           evidence_json_loads, export_operation_record)
from compare_display_field_snapshots import capture_time, compare as compare_display_snapshots, read_snapshot
from log_lane_audit import (NATIVE_DETAIL_ROOT_MEMBER, NATIVE_LOW_ROOT_MEMBER, NATIVE_BUILD_MARKER,
                            RUNNING_NATIVE_SCOPE, running_native_record)
from measure_log_zip_delta import (FIELD_NATIVE_EVENTS, DECKY_FIELD_MEMBERS, GYRO_FIELD_MEMBERS, FOREGROUND_EVENTS, HOST_COST_EVENTS, STEAM_SLEEP_FACT_MEMBERS,
                                   TDP_RESUME_MEMBERS,
                                   VIRTUAL_LOCAL_STAMP, VIRTUAL_PERIODIC_EVENTS, VerifiedZipChanged,
                                   fan_instance_identity_evidence, measure, measure_snapshot, retained_active_delete_delta, retained_open_comparison,
                                   verified_zip_stream, writer_health_snapshot, writer_health_change)

SHA256 = re.compile(r'[0-9a-fA-F]{64}')
MANIFEST_LIMIT = 8 * 1024 * 1024
VIRTUAL_DETAIL_FIELDS = {'detailedLogging': {'off': 'off', 'on': 'on'},
                         'domainLogsVirtual': {'0': 'off', '1': 'on'}}
GATE_START = '--- domain log gate timeline (this process) ---'
GATE_END = '--- end domain log gate timeline ---'
GATE_FOOTER = ('note: authoritative gate = domainLogs.virtual; every transition is also',
               '      appended to native-lifecycle.log as event=domain-log-gate.')
GATE_ROW = re.compile(r'([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}) '
                      r'(on|off) ([a-zA-Z0-9.-]+) pid=([1-9][0-9]{0,9})')
FIELD_LANE_MEMBERS = ('native-lifecycle.log', 'native-lifecycle.log.1', 'virtual-gamepad.log',
                      'virtual-gamepad.log.1', 'virtual-gamepad-samples.log', 'virtual-gamepad-samples.log.1',
                      'fan-host-fault.log', 'recovery-service.log')
FIELD_LIFECYCLE_MEMBERS = ('native-lifecycle.log', 'native-lifecycle.log.1',
                           'native-lifecycle.log.prev', 'native-lifecycle.log.previous')
FIELD_DETAIL_MEMBERS = tuple('native-detail.log' + suffix for suffix in ('', '.1', '.prev', '.previous'))
EXTRA_NATIVE_RECEIPT_MEMBER_LIMIT = 4
FIELD_RECOVERY_MEMBERS = tuple('recovery-service.log' + suffix for suffix in ('', '.1', '.prev', '.previous'))
TOPOLOGY_REQUEST_MODES = ('internal', 'external', 'clone', 'extend')
FIELD_LEGACY_ROTATIONS = FIELD_LIFECYCLE_MEMBERS[2:] + tuple(
    base + suffix for base in ('virtual-gamepad.log', 'virtual-gamepad-samples.log')
    for suffix in ('.prev', '.previous'))
FIELD_RUNTIME_MEMBERS = ('yeman-fan-host-runtime.log', 'input-host-cost.log', 'input-host-fatal.log') + FIELD_DETAIL_MEMBERS[:2]
FIELD_FAN_LIFECYCLE_MEMBERS = ('fan-lifecycle.log', 'fan-lifecycle.log.1',
                               'fan-lifecycle.log.prev', 'fan-lifecycle.log.previous')
FIELD_DELTA_MEMBERS = ('virtual-gamepad.log', 'virtual-gamepad-samples.log', 'fan-host-fault.log',
                       'yeman-fan-host-runtime.log', 'input-host-cost.log', 'native-lifecycle.log',
                       'input-host-fatal.log', 'native-detail.log')
MODEL_MEMBER = 'monitor-export-state.json'
MODEL_FIELDS = ('manufacturer', 'board', 'systemProduct', 'deviceClass')
FAN_PAYLOAD_IDENTITY = (
    ('hostDll', 'fanHostSha256', 'YeManFanHost.dll'),
    ('fanBackendDll', 'fanBackendSha256', 'YeManFanBackend.dll'),
    ('hostPayloadManifest', 'fanPayloadManifestSha256', 'YeManFanHost.payload.json'),
)


def export_model_observation(archive):
    members = [entry for entry in archive.infolist() if entry.filename == MODEL_MEMBER]
    if len(members) != 1:
        return dict(state='not-reported' if not members else 'ambiguous-member')
    entry = members[0]
    if not 0 < entry.file_size <= 32768:
        return dict(state='invalid-member-size')
    try:
        raw = archive.read(entry)
        value = evidence_json_loads(raw.decode('utf-8'))
    except (ValueError, UnicodeError, NotImplementedError, *ZIP_READ_ERRORS):
        return dict(state='unreadable-member')
    binding = dict(member=MODEL_MEMBER, bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())
    if (not isinstance(value, dict) or type(value.get('schemaVersion')) is not int or value['schemaVersion'] != 2 or
            value.get('machineIdentitySource') != 'existing-native-startup-cache'):
        return dict(state='unqualified-schema', **binding)
    machine = value.get('machine')
    if not isinstance(machine, dict) or machine.get('resolved') is not True:
        return dict(state='model-unresolved', **binding)
    model = {field: machine.get(field) for field in MODEL_FIELDS}
    if any(not isinstance(v, str) or not 0 < len(v.strip()) <= len(v) <= 256 or not v.isprintable()
           for v in model.values()):
        return dict(state='incomplete-model', **binding)
    return dict(state='reported-model', fields={key: value.strip() for key, value in model.items()}, **binding)


def compare_reported_models(off, on):
    states = [row.get('exportModelV1', {}) for row in (off, on)]
    scope = 'Reported cached model only; matching fields do not establish the same physical unit or scenario.'
    if any(row.get('state') != 'reported-model' for row in states):
        return dict(state='not-comparable', differingFields=[], scope=scope)
    a, b = (row['fields'] for row in states)
    differences = [field for field in MODEL_FIELDS if a[field].casefold() != b[field].casefold()]
    return dict(state='reported-model-conflict' if differences else 'reported-model-agrees',
                differingFields=differences, scope=scope)


def retained_lane_evidence(path, expected_sha256, *, include_cold_return_identity=False, cost_capture_window=None,
                           fan_receipt_window=None, virtual_local_window=None, topology_local_window=None,
                           rtss_local_window=None, include_tdp_resume=False, tdp_local_window=None,
                           foreground_local_window=None, recovery_local_window=None):
    volumes = []
    rotation_selection = inventory_sources = None
    frame_files = ('virtual-gamepad-frames.log', 'virtual-gamepad-frames.log.1')
    # Keep the ledger and runtime rotations in one scan for mirror matching.
    # Swap a single unrelated member to keep both reads within eight entries.
    ledger, fatal = 'fan-host-fault.log', 'input-host-fatal.log'
    first = tuple(fatal if name == ledger else name for name in FIELD_LANE_MEMBERS)
    runtime = tuple(ledger if name == fatal else name for name in FIELD_RUNTIME_MEMBERS)
    selections = [(first, False), (runtime, True),
                  (FIELD_LEGACY_ROTATIONS + frame_files, False),
                  (FIELD_FAN_LIFECYCLE_MEMBERS + STEAM_SLEEP_FACT_MEMBERS, False)]
    if include_cold_return_identity:
        selections.append((('virtual-adaptation.log',) + FIELD_RECOVERY_MEMBERS[1:], False))
    if include_tdp_resume:
        selections.append((TDP_RESUME_MEMBERS, False))
    if any(window is not None for window in (foreground_local_window, topology_local_window, rtss_local_window)):
        selections.append((FIELD_DETAIL_MEMBERS[2:], False))
    native_receipt_inventory = None
    recovery_receipt_inventory = None
    receipt_windows = topology_local_window is not None or rtss_local_window is not None
    for index, (selection, with_rotations) in enumerate(selections):
        snapshot = measure_snapshot(path, selection, include_fan_runtime_rotations=with_rotations,
                                    include_native_receipt_inventory=receipt_windows and index == 0,
                                    include_recovery_receipt_inventory=recovery_local_window is not None and index == 0,
                                    include_field_inventory=True, cost_capture_window=cost_capture_window,
                                    fan_receipt_window=fan_receipt_window, virtual_local_window=virtual_local_window,
                                    topology_local_window=topology_local_window, rtss_local_window=rtss_local_window,
                                    tdp_local_window=tdp_local_window, foreground_local_window=foreground_local_window,
                                    recovery_local_window=recovery_local_window)
        if snapshot['archiveSha256'] != expected_sha256:
            raise ValueError('field ZIP changed between identity and retained lane reads')
        volumes.extend(snapshot['members'])
        if inventory_sources is not None and inventory_sources != snapshot['exportMemberInventorySourcesV1']:
            raise ValueError('inconsistent inventory sources for the same field ZIP')
        inventory_sources = snapshot['exportMemberInventorySourcesV1']
        if index==0 and inventory_sources.get('gyroDirectoryCandidateV1'):
            selections.append((GYRO_FIELD_MEMBERS,False))
        if index==0 and inventory_sources.get('deckyDirectoryCandidateV1'):
            selections.append((DECKY_FIELD_MEMBERS,False))
        if 'nativeReceiptMemberNamesV1' in snapshot:
            extras = [name for name in snapshot['nativeReceiptMemberNamesV1']
                      if name not in FIELD_LIFECYCLE_MEMBERS and name not in FIELD_DETAIL_MEMBERS]
            selected = [name for name in extras if len(name) <= 120][:EXTRA_NATIVE_RECEIPT_MEMBER_LIMIT]
            native_receipt_inventory = dict(selectedExtraMembers=selected, omittedExtraMemberCount=len(extras)-len(selected))
            if selected:
                selections.append((tuple(selected), False))
        if 'recoveryReceiptMemberNamesV1' in snapshot:
            extras = [name for name in snapshot['recoveryReceiptMemberNamesV1'] if name not in FIELD_RECOVERY_MEMBERS]
            selected = [name for name in extras if len(name) <= 120][:EXTRA_NATIVE_RECEIPT_MEMBER_LIMIT]
            recovery_receipt_inventory = dict(selectedExtraMembers=selected, omittedExtraMemberCount=len(extras)-len(selected))
            if selected:
                selections.append((tuple(selected), False))
        if with_rotations:
            rotation_selection = snapshot['fanRuntimeRotationSelectionV1']
            mirror = snapshot['fanMirrorV1']
            # Restore the public order before identity examples are selected.
            order = {name: i for i, name in enumerate(FIELD_LANE_MEMBERS + FIELD_RUNTIME_MEMBERS)}
            volumes.sort(key=lambda item: order.get(item['member'], len(order)))
    members = []
    for volume in volumes:
        member = {key: volume[key] for key in ('member', 'state', 'memberBytes', 'compressedBytes',
                    'memberSha256', 'completeLines',
                    'unterminatedTailBytes', 'rowsByParseState', 'virtualGamepadFrequencyV1', 'gyroFrequencyV1', 'deckyModeReadVolumeV1',
                    'virtualWriterEnvelopeRowsByStateV1', 'virtualSampleWrongLaneV1', 'virtualCliWriterV1',
                    'recoveryTargetVolumeV1', 'recoveryLocalWindowV1', 'fanFaultEnvelopeVolumeV1', 'fanPowerBoundaryVolumeV1',
                    'fanPowerBoundaryScopeV1',
                    'foregroundRefreshAttemptVolumeV1', 'foregroundLocalWindowV1', 'exportMemberPresenceV1', 'fanHeartbeatVolumeV1',
                    'fanTimeoutEvidenceVolumeV1', 'gpdMouseReturnReceiptVolumeV1', 'msiCostBudgetEvidence',
                    'inputHostCostCaptureWindowV1', 'inputHostCaptureBirthV1', 'fanHostReceiptWindowV1', 'virtualPeriodicLocalWindowV1',
                    'virtualLaneLocalWindowV1',
                    'displayTopologyLocalWindowV1', 'rtssStopLocalWindowV1',
                    'fanWakeCurveReceiptEvidence', 'fanNativeWakeReadyVolumeV1',
                    'steamSleepReceiptVolumeV1', 'tdpResumeReceiptVolumeV1', 'tdpResumeLocalWindowV1') if key in volume}
        if (volume['member'] in FIELD_FAN_LIFECYCLE_MEMBERS + STEAM_SLEEP_FACT_MEMBERS + TDP_RESUME_MEMBERS or
                (foreground_local_window is not None and volume['member'].startswith(('native-lifecycle.log', 'native-detail.log')))):
            member['coverageWarnings'] = receipt_member_coverage(member)['coverageWarnings']
        if volume['member'].startswith('native-lifecycle.log') and 'eventWriterVolumeV1' in volume:
            member['selectedNativeReceipts'] = [row for row in volume['eventWriterVolumeV1']
                                                if row['event'] in FIELD_NATIVE_EVENTS]
        if volume['member'].startswith('native-detail.log') and 'eventWriterVolumeV1' in volume:
            member['selectedNativeReceipts'] = [row for row in volume['eventWriterVolumeV1']
                                                if row['event'] in FOREGROUND_EVENTS]
        if volume['member'] in ('virtual-gamepad.log', 'virtual-gamepad.log.1', 'virtual-gamepad.log.prev',
                                'virtual-gamepad.log.previous') and 'eventWriterVolumeV1' in volume:
            member['retainedPeriodicInEventLaneV1'] = [row for row in volume['eventWriterVolumeV1']
                                                        if (row['event'] in VIRTUAL_PERIODIC_EVENTS or row['event']=='input-host-frame-evidence') and
                                                        row['stage'] == 'periodic-sample']
        if volume['member'] == 'fan-host-fault.log' and 'events' in volume:
            member['largestRetainedFaultLedgerEvents'] = volume['events'][:5]
        if volume['member'] == 'input-host-cost.log' and 'eventWriterVolumeV1' in volume:
            groups = volume['eventWriterVolumeV1']
            member['inputHostCostEventsV1'] = [row for row in groups if row['event'] in HOST_COST_EVENTS]
            unclassified = [row for row in groups if row['event'] not in HOST_COST_EVENTS]
            member['otherInputHostCostRowsV1'] = dict(rows=sum(row['rows'] for row in unclassified),
                                                      bytes=sum(row['bytes'] for row in unclassified))
        if volume['member'] == 'input-host-fatal.log' and 'eventWriterVolumeV1' in volume:
            member['inputHostExitReceiptVolumeV1'] = volume['eventWriterVolumeV1']
        if include_cold_return_identity and 'coldReturnProcessIdentityEvidenceV1' in volume:
            member['coldReturnProcessIdentityEvidenceV1'] = volume['coldReturnProcessIdentityEvidenceV1']
        if include_cold_return_identity and 'coldReturnRequestVolumeV1' in volume:
            member['coldReturnRequestVolumeV1'] = volume['coldReturnRequestVolumeV1']
        if include_cold_return_identity and 'adaptationColdReturnVolumeV1' in volume:
            member['adaptationColdReturnVolumeV1'] = volume['adaptationColdReturnVolumeV1']
        members.append(member)
    fan_identity = fan_instance_identity_evidence(volumes)
    identity_by_instance = {(group['processId'], group['hostInstanceId']): group for group in fan_identity['groups']}
    for member in members:
        for instance in member.get('fanHostReceiptWindowV1', {}).get('inWindowByInstance', []):
            evidence = identity_by_instance.get((instance['processId'], instance['hostInstanceId']))
            instance['identityState'] = evidence['identityState'] if evidence else 'instance-not-in-identity-view'
            instance['reportedMvidGuidBytesHex'] = evidence['reportedMvidGuidBytesHex'] if evidence else None
    return dict(zipSha256=expected_sha256, members=members,
                fanHostInstanceIdentityV1=fan_identity, fanMirrorV1=mirror,
                fanRuntimeRotationSelectionV1=rotation_selection, exportMemberInventorySourcesV1=inventory_sources,
                **({'nativeReceiptMemberCoverageV1': native_receipt_inventory} if receipt_windows else {}),
                **({'recoveryReceiptMemberCoverageV1': recovery_receipt_inventory} if recovery_receipt_inventory is not None else {}))


def annotate_fan_startup_package_reference(lanes, receipt):
    """Advisory comparison to a delivery receipt, not an admission condition."""
    key = 'expectedFanHostMvidGuidBytesHexV1'
    if key not in receipt:
        return
    expected, pinned_dll = receipt[key], receipt.get('fanHostSha256')
    qualified = (isinstance(expected, str) and re.fullmatch(r'[0-9a-fA-F]{32}', expected) is not None and
                 expected != '0' * 32 and isinstance(pinned_dll, str) and SHA256.fullmatch(pinned_dll) is not None)
    identity = lanes['fanHostInstanceIdentityV1']
    identity['packageReceiptReferenceV1'] = dict(
        state='receipt-reference' if qualified else 'unqualified-receipt-reference',
        expectedMvidGuidBytesHex=expected.lower() if qualified else None,
        hostDllSha256=pinned_dll.lower() if qualified else None,
        scope='Compares the self-reported startup MVID to the delivery receipt for the pinned package Host DLL. '
              'Not a loaded-file digest, Backend identification, gate observation or field acceptance.')
    by_instance = {}
    for group in identity['groups']:
        observed = group['reportedMvidGuidBytesHex']
        state = ('unqualified-receipt-reference' if not qualified else
                 'startup-identity-not-comparable' if group['identityState'] != 'same-instance-reported-mvid' else
                 'matches-receipt-reference' if observed.casefold() == expected.casefold() else
                 'differs-from-receipt-reference')
        group['packageReceiptMvidCheck'] = state
        # The detailed identity can confirm the tuple without showing that the
        # always-on fault ledger preserved the new startup marker.
        low_startup = [row for member in group['members']
                       if re.fullmatch(r'fan-host-fault\.log(?:\.(?:[0-9]+|prev|previous))?', member['member'])
                       for row in member['identityExamples'] if row['event'] == 'host.instance-started']
        mvids = {row['reportedMvidGuidBytesHex'] for row in low_startup}
        valid = mvids - {None}
        low_state = ('not-observed-in-selected-fault-ledger' if not low_startup else
                     'conflicting-low-frequency-startup-mvids' if len(valid) > 1 else
                     'low-frequency-startup-marker-unqualified' if None in mvids else
                     'unqualified-receipt-reference' if not qualified else
                     'matches-receipt-reference' if next(iter(valid)).casefold() == expected.casefold() else
                     'differs-from-receipt-reference')
        group['lowFrequencyStartupMvidV1'] = dict(
            state=low_state, examples=low_startup,
            scope='host.instance-started in selected fault-ledger volumes for this exact reported Host instance. '
                  'No detail-lane substitution, action-window occurrence, or field acceptance proof.')
        by_instance[(group['processId'], group['hostInstanceId'])] = (state, low_state)
    for member in lanes['members']:
        for instance in member.get('fanHostReceiptWindowV1', {}).get('inWindowByInstance', []):
            state, low_state = by_instance.get((instance['processId'], instance['hostInstanceId']),
                                               ('startup-identity-not-comparable', 'instance-not-in-identity-view'))
            instance['packageReceiptMvidCheck'] = state
            instance['lowFrequencyStartupMvidCheckV1'] = low_state


def export_virtual_detail(lines):
    fields = {key: [] for key in VIRTUAL_DETAIL_FIELDS}
    for number, line in enumerate(lines, 1):
        key, separator, value = line.partition('=')
        if key in fields:
            fields[key].append(dict(line=number, value=VIRTUAL_DETAIL_FIELDS[key].get(value) if separator else None))
    if any(len(rows) > 1 for rows in fields.values()):
        state = 'ambiguous'
    elif any(row['value'] is None for rows in fields.values() for row in rows):
        state = 'invalid'
    elif not all(fields.values()):
        state = 'incomplete'
    else:
        left, right = (rows[0]['value'] for rows in fields.values())
        state = left if left == right else 'conflicting'
    return dict(state=state, fields=fields)


def export_gate_timeline(lines, detail_state):
    starts = [i for i, line in enumerate(lines) if line == GATE_START]
    ends = [i for i, line in enumerate(lines) if line == GATE_END]
    if not starts and not ends:
        return dict(state='not-reported')
    if len(starts) != 1 or len(ends) != 1 or ends[0] <= starts[0]:
        return dict(state='invalid-section')
    start, end = starts[0], ends[0]
    bounds = dict(startLine=start + 1, endLine=end + 1)
    body = lines[start + 1:end]
    if tuple(body[-2:]) != GATE_FOOTER:
        return dict(state='invalid-footer', **bounds)
    body = body[:-2]
    if body == ['(no transition observed in this process)']:
        return dict(state='no-observation', **bounds)
    if not 1 <= len(body) <= 64:
        return dict(state='invalid-row-count', **bounds)
    if '(gate observation unavailable)' in body:
        return dict(state='observation-gap', **bounds)
    pids = [line.partition('=')[2] for line in lines if line.startswith('processId=')]
    if len(pids) != 1 or re.fullmatch(r'[1-9][0-9]{0,9}', pids[0]) is None:
        return dict(state='process-id-unqualified', **bounds)
    rows = []
    for number, line in enumerate(body, start + 2):
        match = GATE_ROW.fullmatch(line)
        if match is None:
            return dict(state='invalid-row', invalidLine=number, **bounds)
        time, value, source, pid = match.groups()
        try:
            datetime.fromisoformat(time)
        except ValueError:
            return dict(state='invalid-row-time', invalidLine=number, **bounds)
        if pid != pids[0]:
            return dict(state='process-id-mismatch', invalidLine=number, **bounds)
        if rows and rows[-1]['value'] == value:
            return dict(state='repeated-state', invalidLine=number, **bounds)
        rows.append(dict(line=number, timeLocal=time, value=value, source=source))
    last = rows[-1]['value']
    comparison = 'unverified' if detail_state not in ('on', 'off') else ('agrees' if detail_state == last else 'disagrees')
    return dict(state='reported', processId=int(pids[0]), observations=rows,
                historyAtLimit=len(rows) == 64, exportSettingsComparison=comparison, **bounds)


def virtual_gate_clock(lines, timeline, operation, *, include_ticks=False):
    # One bounded positional sidecar immediately after the legacy section.
    fields=[(i,line.partition('=')[2]) for i,line in enumerate(lines)
            if line.partition('=')[0]=='virtualGateTicksV1']
    if not fields:
        return dict(state='not-reported')
    if (len(fields)!=1 or fields[0][0]!=timeline['endLine'] or
            timeline['processId']!=operation['writerPid']):
        return dict(state='unbound')
    rows=timeline['observations']
    parts=fields[0][1].split(',',67)
    if len(parts)!=len(rows)+2 or any(not re.fullmatch(r'0|[1-9][0-9]{0,19}',p) for p in parts):
        return dict(state='invalid')
    trimmed,snapshot,*ticks=map(int,parts)
    start=int(operation['startedTickMs'])
    if (trimmed+len(rows)>=2**64 or (trimmed and len(rows)!=64) or snapshot>=2**64
            or snapshot<start or ticks[-1]>snapshot or ticks!=sorted(ticks)):
        return dict(state='inconsistent')
    before=sum(t<start for t in ticks)
    tied=ticks.count(start)
    result=dict(state='reported',trimmedObservations=trimmed,beforeStart=before,
                sameTickAsStart=tied,afterStart=len(rows)-before-tied,
                lastStrictlyBefore=rows[before-1]['value'] if before else 'not-retained',
                scope='Retained observations only. Equal ticks do not order an observation against export start.')
    if include_ticks:
        result.update(snapshotTickMs=snapshot, observationTicksMs=ticks)
    return result


def export_fan_diagnostic(lines, virtual_state):
    rows = []
    for number, line in enumerate(lines, 1):
        key, separator, value = line.partition('=')
        if key == 'fanDiagnosticEnabled':
            rows.append(dict(line=number, value={'0': 'off', '1': 'on'}.get(value) if separator else None))
    state = ('not-reported' if not rows else 'ambiguous' if len(rows) != 1 else
             rows[0]['value'] or 'invalid')
    comparison = ('unverified' if state not in ('off', 'on') or virtual_state not in ('off', 'on') else
                  'agrees' if state == virtual_state else 'disagrees')
    return dict(state=state, observations=rows, virtualExportComparison=comparison)


def export_fan_host_flag(lines, native_state):
    known = frozenset(('missing', 'empty', 'unreadable', 'unsupported-file', 'over-limit',
                       'legacy-one', 'enabled-token', 'unrecognized'))
    rows = []
    for number, line in enumerate(lines, 1):
        key, separator, value = line.partition('=')
        if key == 'fanHostLoggingFlagV1':
            rows.append(dict(line=number, value=value if separator and value in known else None))
    state = ('not-reported' if not rows else 'ambiguous' if len(rows) != 1 else
             rows[0]['value'] or 'invalid')
    flag_state = {'missing': 'off', 'empty': 'off', 'legacy-one': 'on', 'enabled-token': 'on'}.get(state)
    comparison = ('unverified' if flag_state is None or native_state not in ('on', 'off') else
                  'agrees' if flag_state == native_state else 'disagrees')
    return dict(state=state, observations=rows, nativeExportComparison=comparison,
                scope='Bounded flag file observation; not the Fan Host gate read or interval-wide evidence.')


def export_fan_payload_identity(lines):
    fields = {stem + suffix: [] for stem, _, _ in FAN_PAYLOAD_IDENTITY for suffix in ('Present', 'Sha256')}
    for number, line in enumerate(lines, 1):
        key, separator, value = line.partition('=')
        if key in fields:
            fields[key].append((number, value if separator else None))
    result = {}
    for stem, _, _ in FAN_PAYLOAD_IDENTITY:
        presence, digests = (fields[stem + suffix] for suffix in ('Present', 'Sha256'))
        observation = dict(presenceLines=[line for line, _ in presence], digestLines=[line for line, _ in digests])
        state = 'not-reported'
        if len(presence) > 1 or len(digests) > 1:
            state = 'ambiguous'
        elif presence or digests:
            if not presence or not digests:
                state = 'incomplete'
            elif presence[0][1] == '0' and digests[0][1] == 'missing':
                state = 'reported-missing'
            elif presence[0][1] == '1' and isinstance(digests[0][1], str) and SHA256.fullmatch(digests[0][1]):
                state = 'reported-digest'
                observation['sha256'] = digests[0][1].lower()
            else:
                state = 'invalid-or-conflicting'
        result[stem] = dict(state=state, **observation)
    return result


def compare_fan_payload_identity(export, receipt):
    reported = export.get('exportFanPayloadDiskV1', {})
    comparisons = {}
    for stem, receipt_key, filename in FAN_PAYLOAD_IDENTITY:
        observed = reported.get(stem, dict(state='manifest-unavailable'))
        expected = receipt.get(receipt_key)
        if expected is None:
            state = 'package-pin-not-provided'
        elif observed['state'] == 'reported-missing':
            state = 'reported-missing'
        elif observed['state'] == 'reported-digest':
            state = 'matches' if observed['sha256'] == expected.lower() else 'mismatch'
        else:
            state = 'unverified'
        comparisons[filename] = dict(state=state, expectedSha256=expected, observed=observed)
    return comparisons


def native_digest_and_markers(exe, markers):
    if not markers:
        return hashlib.file_digest(exe, 'sha256').hexdigest()
    pending = {name: name.encode('ascii') + b'\0' for name in markers}
    overlap = max(map(len, pending.values())) - 1
    digest, tail = hashlib.sha256(), b''
    while block := exe.read(1024**2):
        digest.update(block)
        if pending:
            span = tail + block
            for name in tuple(pending):
                if pending[name] in span:
                    markers[name] = True
                    del pending[name]
            tail = span[-overlap:]
    return digest.hexdigest()


def _recheck_readback_shape(data):
    # Compact SettingsView byte signature only. A generic readback literal
    # also appears in unrelated recovery code. Never execute packaged JS.
    names=set(re.findall(rb'(?<![\w$])([a-zA-Z_$][\w$]{0,63})=\{direction:[^,{}]{1,96},'
                         rb'reason:[^,{}]{1,64}\?"read-opposes-reply":"split",'
                         rb'reply:[^,{}]{1,160}"confirmed":"opposite",readback:"skipped"\}',data))
    return bool(names) and any(m[1] in names for m in re.finditer(
        rb'(?<![\w$-])rendererGateRecheckV1:\{\.\.\.([a-zA-Z_$][\w$]{0,63})\}',data))


def _renderer_gate_assets(archive):
    # Fixed paths and byte probes only. Do not execute scripts or follow imports.
    view={'scope':'packaged JS literals only; not loaded renderer, behavior or Native evidence'}
    for role,stem,markers in (
            ('settings','SettingsView',(b'diagnostic-log-entry',b'diagnostic-log-no-permit',b'diagnostic-log-manual-read',
                                        b'diagnostic-log-retry-retired',b'manual-ready-pending',b'manual-ready-deadline',b'manual-ready-mismatch',b'manual-ready-retired',b'retired-timeout',b'retired-error',b'blocked-rejected-proof',b'pair-incomplete',b'manualRefreshV1',
                                        b'logs.domainSetEnabled',b'gateRefusalV1',b'gateAdmissionV1',b'gateRetirementV1',b'hostFlagIssueV1',b'appliedOrdinalV1',b'rendererGateAppliedOrdinalV1',b'powerRejected',b'retried',b'replyUnknown',
                                        b'settings-save-unconfirmed',b'runtimeApplied',b'rendererFanGateV1',
                                        b'rendererFanGateReadV1',b'rendererFanWritesV1',b'rendererGateDisplayV1',b'rendererGateDisplayWriteV1',
                                        b'rendererGateRecheckV1',b'read-opposes-reply',
                                        b'initialInvocation',b'confirmation-deadline',b'confirmation-mismatch',
                                        b'rendererGateReadV1',b'lastRead',b'needsPair',b'logs.domainGetEnabled',
                                        b'invalid-reply',b'post-failed',b'invoke-error',b'revision-not-newer',b'rejected-again')),
            ('diagnostics','main',(b'rendererGateStagesV1',b'powerRejected',b'noPermit',b'retried',b'replyUnknown',
                                   b'rendererGateRecoveryV1',b'invocation',b'initialInvocation',b'readback',b'rendererGatePowerV1',
                                   b'rendererGateRefusalV1',b'rendererGateAdmissionV1',b'rendererGateRetirementV1',b'retryInvocation',b'rendererGateRuntimeOnlyV1'))):
        pattern=re.compile(r'YeManCC/assets/'+stem+r'-[A-Za-z0-9_-]+[.]js',re.ASCII|re.I)
        entries=[m for m in archive.infolist() if pattern.fullmatch(m.filename.replace(chr(92),'/'))]
        if len(entries)!=1:
            view[role]=dict(state='missing' if not entries else 'ambiguous')
            continue
        item=entries[0]
        # Quick exports use Windows separators. ZipInfo normalizes them on
        # Windows only. Still reject truncated names and case variants.
        canonical=item.filename.replace(chr(92),'/')
        if (item.orig_filename.replace(chr(92),'/')!=canonical or
                not re.fullmatch(r'YeManCC/assets/'+stem+r'-[A-Za-z0-9_-]+[.]js',canonical,re.ASCII)):
            view[role]=dict(state='noncanonical')
            continue
        if not 0<item.file_size<=8*1024**2:
            view[role]=dict(state='size-unqualified')
            continue
        data=archive.read(item)
        view[role]=dict(state='inspected',sha256=hashlib.sha256(data).hexdigest(),
                        present={k.decode('ascii'):bool(re.search(
                            rb'(?<![A-Za-z0-9_$-])'+re.escape(k)+rb'(?![A-Za-z0-9_$-])',data))
                            if k in (b'rendererGateRecheckV1',b'read-opposes-reply',b'initialInvocation',b'confirmation-deadline',b'confirmation-mismatch',
                                     b'diagnostic-log-retry-retired',b'manual-ready-pending',b'manual-ready-deadline',b'manual-ready-mismatch',b'manual-ready-retired',b'retired-timeout',b'retired-error',b'blocked-rejected-proof',b'pair-incomplete',b'manualRefreshV1')
                            else k in data for k in markers})
        if role=='settings':
            view[role]['recheckReadbackShapeV1']=_recheck_readback_shape(data)
    return view


def _input_host_cost_asset(archive):
    name='PowerControl/feature-assets/virtual-gamepad/YeManInputHost.dll'
    entries=[m for m in archive.infolist() if m.filename.replace('\\','/').casefold()==name.casefold()]
    if len(entries)!=1:
        return dict(state='ambiguous' if entries else 'missing')
    member=entries[0]
    if member.orig_filename.replace('\\','/')!=name:
        return dict(state='noncanonical')
    if not 0<member.file_size<=16*1024**2:
        return dict(state='size-unqualified')
    raw=archive.read(member)
    fields=('msiCostWindowDeferred','runtimeDeltaKnown','signalLogWriter','padSelectionV1','costRejectV1')
    return dict(state='inspected',sha256=hashlib.sha256(raw).hexdigest(),
                getters={k:b'get_'+k.encode('ascii')+b'\0' in raw for k in fields},
                costMarkersV1={'PadBitsV1':b',"PadBitsV1":' in raw,
                               'costTailV1':'{"costTailV1":"'.encode('utf-16le') in raw,
                               'cost-tail-separated':'{"event":"cost-tail-separated","bodySha256":"'.encode('utf-16le') in raw},
                scope='Packaged InputHost DLL getters and literal fragments only. Not loaded code, emitted rows or field support.')


def package_identity(package, receipt, *, require_recovery=False, native_markers=None, renderer_gate=None,
                     input_host_cost=None):
    expected_zip, expected_exe = receipt.get('zipSha256'), receipt.get('nativeSha256')
    if any(not isinstance(value, str) or not SHA256.fullmatch(value) for value in (expected_zip, expected_exe)):
        raise ValueError('invalid package receipt digest')
    observed_markers = dict.fromkeys(native_markers or (), False)
    with verified_zip_stream(package) as (stream, digest):
        if digest != expected_zip.lower():
            raise ValueError('package ZIP does not match receipt')
        with zipfile.ZipFile(stream) as archive:
            members = [m for m in archive.infolist() if m.filename.replace('\\', '/').casefold() == 'yemancc/yemancc.exe']
            if len(members) != 1 or members[0].is_dir():
                raise ValueError('package EXE missing or ambiguous')
            with archive.open(members[0]) as exe:
                native = native_digest_and_markers(exe, observed_markers)
            for _, receipt_key, filename in FAN_PAYLOAD_IDENTITY:
                if receipt_key not in receipt:
                    continue
                expected = receipt[receipt_key]
                if not isinstance(expected, str) or not SHA256.fullmatch(expected):
                    raise ValueError(f'invalid package Fan digest: {filename}')
                name = 'powercontrol/fan-host-v2/' + filename.casefold()
                entries = [m for m in archive.infolist() if m.filename.replace('\\', '/').casefold() == name]
                if len(entries) != 1 or entries[0].is_dir() or not 0 < entries[0].file_size <= 16 * 1024**2:
                    raise ValueError(f'package Fan member missing, ambiguous or over budget: {filename}')
                with archive.open(entries[0]) as member:
                    if hashlib.file_digest(member, 'sha256').hexdigest() != expected.lower():
                        raise ValueError(f'package Fan member does not match receipt: {filename}')
            if require_recovery:
                packaged = receipt.get('packageMembers')
                recovery = packaged.get('YeManRecoveryService.exe') if isinstance(packaged, dict) else None
                expected_recovery = recovery.get('sha256') if isinstance(recovery, dict) else None
                if not isinstance(expected_recovery, str) or not SHA256.fullmatch(expected_recovery):
                    raise ValueError('Recovery EXE digest missing or invalid in receipt')
                members = [m for m in archive.infolist()
                           if m.filename.replace('\\', '/').casefold() == 'yemancc/yemanrecoveryservice.exe']
                if len(members) != 1 or members[0].is_dir() or not 0 < members[0].file_size <= 16 * 1024**2:
                    raise ValueError('Recovery EXE missing, ambiguous or over budget')
                payload = archive.read(members[0])
                if hashlib.sha256(payload).hexdigest() != expected_recovery.lower():
                    raise ValueError('package Recovery EXE does not match receipt')
                if b'targetProcessCreation100ns' not in payload:
                    raise ValueError('package Recovery EXE lacks target identity field marker')
            if renderer_gate is not None:
                assets=_renderer_gate_assets(archive)
            if input_host_cost is not None:
                cost_asset=_input_host_cost_asset(archive)
        if native != expected_exe.lower():
            raise ValueError('package EXE does not match receipt')
    if native_markers is not None:
        native_markers.update(observed_markers)
    if renderer_gate is not None:
        renderer_gate.clear()
        renderer_gate.update(assets)
    if input_host_cost is not None:
        input_host_cost.clear()
        input_host_cost.update(cost_asset)
    return digest, native


def packaged_marker_reference(package, receipt, verified_identity):
    """Legacy receipt fallback, only for the exact registered ZIP and its embedded EXE."""
    name = 'yemancc/native-build-identity.json'
    try:
        with verified_zip_stream(package) as (stream, digest):
            if digest != verified_identity[0]:
                return dict(state='packaged-marker-zip-changed')
            with zipfile.ZipFile(stream) as z:
                entries = [i for i in z.infolist() if i.filename.replace('\\', '/').casefold() == name]
                if not entries:
                    return dict(state='packaged-marker-sidecar-missing')
                if len(entries) != 1 or entries[0].is_dir() or not 0 < entries[0].file_size <= 16_384:
                    return dict(state='packaged-marker-sidecar-ambiguous-or-over-budget')
                member = entries[0]
                raw = z.read(member)
        row = evidence_json_loads(raw.decode('utf-8-sig'))
    except VerifiedZipChanged:
        return dict(state='packaged-marker-zip-changed')
    except (ValueError, RecursionError, NotImplementedError, *ZIP_READ_ERRORS):
        return dict(state='packaged-marker-sidecar-unreadable')
    source = dict(member=member.filename, bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())
    if not isinstance(row, dict) or row.get('schema') != 'ymcc.native-build-identity.v1':
        return dict(state='packaged-marker-sidecar-schema-invalid', source=source)
    build, native = row.get('nativeBuildId'), row.get('nativeSha256')
    if (not isinstance(build, str) or not SHA256.fullmatch(build) or
            not isinstance(native, str) or not SHA256.fullmatch(native) or native.lower() != verified_identity[1]):
        return dict(state='packaged-marker-sidecar-identity-unqualified', source=source)
    marker = NATIVE_BUILD_MARKER + build.lower()
    hits = {marker: False}
    if package_identity(package, receipt, native_markers=hits) != verified_identity or not hits[marker]:
        return dict(state='packaged-marker-not-verified-in-exe', source=source)
    return dict(state='verified-package-sidecar-and-embedded-exe', source=source, marker=marker)


def checked_high_frequency_package(package, receipt, require_running_build, *, extra_markers=None, require_recovery=False):
    """The package's running reference is independent of the high-frequency arm label."""
    markers = dict(extra_markers or {})
    reference = None
    if require_running_build and 'nativeBuildId' in receipt:
        build = receipt['nativeBuildId']
        if not isinstance(build, str) or not SHA256.fullmatch(build):
            raise ValueError('invalid declared Native build marker')
        marker = NATIVE_BUILD_MARKER + build.lower()
        markers[marker] = False
    else:
        marker = None
    package_sha, native = package_identity(package, receipt, native_markers=markers, require_recovery=require_recovery)
    if marker is not None:
        if not markers[marker]:
            raise ValueError('declared Native build marker is not present in the package EXE')
        reference = dict(state='verified-receipt-and-embedded-exe', marker=marker)
    elif require_running_build:
        reference = packaged_marker_reference(package, receipt, (package_sha, native))
        marker = reference.get('marker')
        if marker is None:
            raise ValueError('no verifiable running marker for the registered package: ' + reference['state'])
    return package_sha, native, marker, reference, {name: markers[name] for name in (extra_markers or {})}


def running_marker_gate(export):
    return export.get('runningNativeBuildV1', {}).get('state') == 'matching-same-writer-executing-marker'


def export_local_clock(lines):
    values = [line.partition('=')[2] for line in lines if line.startswith('exportedAtLocal=')]
    if len(values) != 1:
        return dict(state='ambiguous' if values else 'not-reported')
    value = values[0]
    if re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}', value):
        try:
            datetime.fromisoformat(value)
        except ValueError:
            pass
        else:
            return dict(state='reported', timeLocal=value)
    return dict(state='invalid')


def export_local_window_check(export, window):
    clock = export.get('exportLocalClockV1', dict(state='not-reported'))
    start = window[0].isoformat(timespec='seconds')
    state = ('export-time-' + clock['state'] if clock['state'] != 'reported' else
             'window-start-after-export-stamp' if start > clock['timeLocal'] else 'no-late-start-warning')
    end_state = ('export-time-' + clock['state'] if clock['state'] != 'reported' else
                 'window-end-beyond-export-stamp-second'
                 if window[1] - datetime.fromisoformat(clock['timeLocal']) > timedelta(seconds=1)
                 else 'no-late-end-warning')
    def stamp(value):
        return value.isoformat(timespec='microseconds' if value.microsecond % 1000 else 'milliseconds')
    return dict(state=state, exportClock=clock, startLocal=stamp(window[0]),
                endLocalExclusive=stamp(window[1]), endState=end_state,
                scope='Device-local manifest stamp, seconds precision. Advisory only; not ZIP completion or coverage.')


def read_native_digest(lines):
    fields = [line.partition('=')[2] for line in lines if line.startswith('nativeSha256=')]
    if not fields:
        return dict(state='native-digest-unreported')
    if len(fields) != 1 or not SHA256.fullmatch(fields[0]):
        return dict(state='native-digest-invalid-or-ambiguous')
    from ai_log_reader import native_disk_scope
    scope = native_disk_scope(lines)
    if scope == 'invalid-or-ambiguous':
        return dict(state='native-digest-scope-invalid-or-ambiguous')
    return dict(state='native-digest-reported', reportedNativeSha256=fields[0].lower(),
                nativeDiskScopeV1=scope)


RUNNING_NATIVE_AVAILABILITY = 'log-export-availability.json'


def running_native_observation(archive, operation, expected_marker, *, availability_out=None):
    """Match the producer's executing-marker claim, never OS image or input behavior."""
    result = dict(state='availability-missing', wholeLoadedImageProven=False, fieldBehaviorProven=False)
    entries = [m for m in archive.infolist() if m.filename.casefold() == RUNNING_NATIVE_AVAILABILITY]
    if not entries:
        return result
    if len(entries) != 1 or entries[0].orig_filename != RUNNING_NATIVE_AVAILABILITY:
        return dict(result, state='availability-member-ambiguous-or-noncanonical')
    member = entries[0]
    if not 0 < member.file_size <= MANIFEST_LIMIT:
        return dict(result, state='availability-byte-budget-or-empty')
    try:
        raw = checked_zip_member_bytes(member,archive.read(member))
        data = evidence_json_loads(raw.decode('utf-8-sig'))
    except (ValueError, RecursionError, NotImplementedError, *ZIP_READ_ERRORS):
        return dict(result, state='availability-unreadable')
    result['source'] = dict(member=member.filename, bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())
    if availability_out is not None and isinstance(data,dict):
        availability_out.update(data)
    return dict(result, **running_native_record(data, operation, expected_marker))


def unreadable_archive_byte_evidence(stream):
    """Inspect an unopenable archive inside an existing verified stream."""
    size = os.fstat(stream.fileno()).st_size
    if size > 1024 * 1024:
        return None
    stream.seek(0)
    raw = stream.read(size + 1)
    if len(raw) != size or raw.count(0) != size:
        return None
    return dict(state='empty-file' if not raw else 'nonempty-all-zero-file', bytes=size,
                nextCheck='return-readable-original-export', highFrequency='keep-off',
                provesExportFailureCause=False)


def log_identity(path, expected, *, expected_running_marker=None, inspect_disk_mismatch=False):
    result = dict(state='unreadable')
    try:
        with verified_zip_stream(path) as (stream, sha):
            result['zipSha256'] = sha
            try:
                opened = zipfile.ZipFile(stream)
            except zipfile.BadZipFile:
                evidence = unreadable_archive_byte_evidence(stream)
                if evidence is not None:
                    result['archiveByteEvidenceV1'] = evidence
                return result
            with opened as archive:
                members = [m for m in archive.infolist() if m.filename == EXPORT_MANIFEST_NAME]
                if len(members) != 1:
                    return dict(result, state='manifest-missing' if not members else 'manifest-ambiguous')
                if (members[0].orig_filename!=EXPORT_MANIFEST_NAME or
                        sum(m.filename.casefold()==EXPORT_MANIFEST_NAME.casefold() for m in archive.infolist()) != 1):
                    return dict(result,state='manifest-ambiguous')
                if members[0].file_size > MANIFEST_LIMIT:
                    return dict(result, state='manifest-over-budget')
                raw = checked_zip_member_bytes(members[0],archive.read(members[0]))
                result.update(manifestSha256=hashlib.sha256(raw).hexdigest(), manifestBytes=len(raw))
                lines = [line.removesuffix('\r') for line in raw.decode('utf-8-sig').split('\n')]
                result['exportLocalClockV1'] = export_local_clock(lines)
                from ai_log_reader import gate_manifest_read
                gate_read, lines = gate_manifest_read(lines)
                if gate_read:
                    result['domainGateReadV1'] = gate_read
                result['exportVirtualDetail'] = export_virtual_detail(lines)
                result['exportGateTimelineV1'] = export_gate_timeline(lines, result['exportVirtualDetail']['state'])
                result['exportFanDiagnosticV1'] = export_fan_diagnostic(lines, result['exportVirtualDetail']['state'])
                result['exportFanHostFlagV1'] = export_fan_host_flag(lines, result['exportFanDiagnosticV1']['state'])
                result['exportFanPayloadDiskV1'] = export_fan_payload_identity(lines)
                result['exportModelV1'] = export_model_observation(archive)
                native = read_native_digest(lines)
                if native['state'] != 'native-digest-reported':
                    return dict(result, **native)
                result['reportedNativeSha256'] = native['reportedNativeSha256']
                result['nativeDiskScopeV1'] = native['nativeDiskScopeV1']
                if result['reportedNativeSha256'] != expected:
                    if inspect_disk_mismatch and expected_running_marker is not None:
                        state, operation = manifest_operation_from_bytes(raw)
                        running = (running_native_observation(archive, operation, expected_running_marker)
                                   if operation is not None else dict(state='writer-unqualified'))
                        result['diskMismatchRunningContextV1'] = dict(writerState=state, observation=running,
                            qualifyingBuildProven=False)
                    return dict(result, state='native-digest-mismatch')
                state, operation = manifest_operation_from_bytes(raw)
                result['writerState'] = state
                if operation is None:
                    return dict(result, state='matching-digest-writer-unqualified')
                timeline = result['exportGateTimelineV1']
                if timeline['state'] == 'reported':
                    clock = virtual_gate_clock(lines, timeline, operation, include_ticks=True)
                    if clock['state'] != 'not-reported':
                        timeline['observationClockV1'] = clock
                if expected_running_marker is not None:
                    result['runningNativeBuildV1'] = running_native_observation(
                        archive, operation, expected_running_marker)
                return dict(result, state='matching-export-time-disk-exe',
                            writerPid=operation['writerPid'],
                            writerProcessCreation100ns=operation['writerProcessCreation100ns'],
                            exportOperationId=operation['id'], exportOrdinal=operation['ordinal'],
                            exportStartedTickMs=operation['startedTickMs'])
    except VerifiedZipChanged:
        return dict(state='archive-changed-during-identity', zipSha256=None,
                    initialZipSha256=result.get('zipSha256'))
    except (UnicodeError, NotImplementedError) + ZIP_READ_ERRORS:
        result.pop('runningNativeBuildV1', None)
        result.pop('diskMismatchRunningContextV1', None)
        return result


def retained_gate_timeline_delta(earlier, later):
    a, b = (side.get('exportGateTimelineV1', {}) for side in (earlier, later))
    scope = ('Manifest observation order only; initial observation is not a switch. No interval-wide gate, '
             'component flag, or per-row gate attribution; exports are non-atomic.')
    if any(view.get('state') not in ('reported', 'no-observation') for view in (a, b)):
        return dict(state='timeline-unqualified', scope=scope)
    before, after = (view.get('observations', []) for view in (a, b))

    def identity(row):
        return row['timeLocal'], row['value'], row['source']

    # Full buffers can repeat identical wall times and states. Align by the
    # process-local eviction count and require every shared row and tick.
    ca, cb = (view.get('observationClockV1') for view in (a, b))
    if ca or cb:
        if (not all(clock and clock.get('state') == 'reported' for clock in (ca, cb)) or
                any(not earlier.get(k) or earlier[k] != later.get(k)
                    for k in ('writerPid', 'writerProcessCreation100ns'))):
            return dict(state='timeline-clock-unqualified', scope=scope)
        shift = cb['trimmedObservations'] - ca['trimmedObservations']
        shared = len(before) - shift
        if (shift < 0 or shared > len(after) or ca['snapshotTickMs'] > cb['snapshotTickMs']):
            return dict(state='timeline-snapshot-order-conflict', scope=scope)
        if shared <= 0:
            return dict(state='timeline-no-retained-overlap', scope=scope)
        if (ca['observationTicksMs'][shift:] != cb['observationTicksMs'][:shared] or
                [identity(r) for r in before[shift:]] != [identity(r) for r in after[:shared]]):
            return dict(state='timeline-overlap-conflict', scope=scope)
        new_ticks = cb['observationTicksMs'][shared:]
        if new_ticks and new_ticks[0] < ca['snapshotTickMs']:
            return dict(state='timeline-snapshot-order-conflict', scope=scope)
        appended = [dict(row, observationKind='recorded-switch', observedTickMs=tick)
                    for row, tick in zip(after[shared:], new_ticks)]
        return dict(state='appended-observations' if appended else 'same-retained-observations',
                    earlierObservationCount=len(before), laterObservationCount=len(after),
                    retiredObservations=shift, sharedObservations=shared,
                    appendedObservations=appended, scope=scope)
    if any(view.get('historyAtLimit') for view in (a, b)):
        return dict(state='timeline-at-retention-limit', scope=scope)

    if [identity(row) for row in before] != [identity(row) for row in after[:len(before)]]:
        return dict(state='timeline-not-an-established-prefix', scope=scope)
    appended = [dict(row, observationKind='initial-observation' if index == 0 else 'recorded-switch')
                for index, row in enumerate(after[len(before):], len(before))]
    return dict(state='appended-observations' if appended else 'same-retained-observations',
                earlierObservationCount=len(before), laterObservationCount=len(after),
                appendedObservations=appended, scope=scope)


def retained_pair_delta(high_off, high_on, off, on, *, include_frames=False, gyro_members=(), include_decky=False):
    if any(off[key] != on[key] for key in ('writerPid', 'writerProcessCreation100ns')):
        return dict(state='different-reported-writers')
    observations = [(label, path, side) for side, label, path in ((off, 'off', high_off), (on, 'on', high_on))]
    (earlier_label, earlier_path, earlier), (later_label, later_path, later) = sorted(
        observations, key=lambda observation: int(observation[2]['exportStartedTickMs']))
    if any(int(earlier[key]) >= int(later[key]) for key in ('exportStartedTickMs', 'exportOrdinal')):
        return dict(state='reported-export-order-unqualified')
    delta = measure(earlier_path, later_path, FIELD_DELTA_MEMBERS, recover_first_rotation=True)
    if (delta['earlier']['sha256'], delta['later']['sha256']) != (earlier['zipSha256'], later['zipSha256']):
        raise ValueError('field ZIP changed between identity and retained delta reads')
    extra=(('virtual-gamepad-frames.log',) if include_frames else ())+tuple(gyro_members)
    if include_decky:
        extra+=('decky-sidebar.log',)
    if extra:
        # Keep the eight-member limit per read and verify both inputs again.
        periodic = measure(earlier_path, later_path, extra, recover_first_rotation=True)
        if any(periodic[k] != delta[k] for k in ('earlier','later','reportedExportStartDeltaMs')):
            raise ValueError('field ZIP changed between event and periodic delta reads')
        delta['members'].extend(periodic['members'])
    return dict(state='measured-selected-members', earlierLabel=earlier_label, laterLabel=later_label,
                gateTimelineDeltaV1=retained_gate_timeline_delta(earlier, later), **delta)


def retained_rotation_snapshot_comparison(delta, lanes):
    scope = ('Per-slot differences between retained counter snapshots, ordered by reported export start and ordinal. '
             'Health compares availability snapshots. Pending rows are not failures. Rotation callbacks and '
             'failure observations may overlap; never sum them. '
             'Active deletes cover successful local deleteCurrent or domainClear of this active file only. '
             'Accepted lines are writer counts, not deleted or durable rows. Not action-window counts, '
             'rename outcomes, lost rows or retention pressure proof.')
    if delta['state'] != 'measured-selected-members':
        return dict(state=delta['state'], scope=scope)
    labels = (delta['earlierLabel'], delta['laterLabel'])
    buffers = [lanes[label]['exportMemberInventorySourcesV1']['virtualBufferSlotsV1'] for label in labels]
    clocks = [buffer['domainSnapshotClockV1'] for buffer in buffers]
    if any(clock['state'] in ('invalid', 'before-export-start') for clock in clocks):
        clock_state = 'unqualified-clock'
    elif any(clock['state'] != 'reported' for clock in clocks):
        clock_state = 'clock-not-reported-on-both-sides'
    else:
        clock_state = ('reported-increasing' if int(clocks[1]['tickMs']) > int(clocks[0]['tickMs']) else
                       'reported-not-increasing')
    slots = [{slot['file']: slot for slot in buffer['slots']} for buffer in buffers]
    retained = [{m['member']: m for m in lanes[label]['members']} for label in labels]
    suffixes = {m['member']: m for m in delta.get('members', [])}
    health={}
    if clock_state=='reported-increasing':
        for name in ('virtual-gamepad.log','virtual-gamepad-samples.log','virtual-gamepad-frames.log','gyro-motion-samples.log'):
            snapshots=[]
            for label,lookup,clock in zip(labels,slots,clocks):
                slot=(lanes[label]['exportMemberInventorySourcesV1'].get('gyroSampleBufferSlotV1')
                      if name=='gyro-motion-samples.log' else lookup.get(name))
                snapshots.append(writer_health_snapshot(slot,int(clock['tickMs'])))
            if all(snapshots):
                health[name]=writer_health_change(*snapshots)
    keys = ('attempts', 'reopenedBelowLimit', 'reopenedAtOrAboveLimit', 'unknownOutcomeAttempts')
    members = []
    for member in ('virtual-gamepad.log', 'virtual-gamepad-samples.log', 'virtual-gamepad-frames.log'):
        if member == 'virtual-gamepad-frames.log' and not any(member in side for side in slots):
            continue
        left, right = (side.get(member, {}) for side in slots)
        a, b = (slot.get('rotationObservationsV1') for slot in (left, right))
        row = dict(member=member, earlier=a, later=b)
        row['sourceOpenComparisonV1'] = retained_open_comparison(
            suffixes.get(member), [side.get(member) for side in retained])
        row['activeDeleteDeltaV1'] = retained_active_delete_delta(
            left.get('appendActivityV1'), right.get('appendActivityV1'), clock_state)
        if a is None or b is None:
            state = 'counter-evidence-missing'
        elif a['state'] != 'reported' or b['state'] != 'reported':
            state = 'counter-evidence-invalid'
        elif a['counterSaturated'] or b['counterSaturated']:
            state = 'counter-saturated'
        elif clock_state in ('unqualified-clock', 'reported-not-increasing'):
            state = 'snapshot-clock-unqualified'
        elif any(b[k] < a[k] for k in keys):
            state = 'counter-regressed'
        else:
            state = 'snapshot-difference-observed'
            row['difference'] = {k: b[k] - a[k] for k in keys}
        members.append(dict(row, state=state))
    gyro = [lanes[label]['exportMemberInventorySourcesV1'].get('gyroSampleBufferSlotV1') for label in labels]
    return dict(state='reviewed-ordered-snapshots', earlierLabel=labels[0], laterLabel=labels[1],
                **(dict(gyroSampleSourceOpenV1=retained_open_comparison(
                    suffixes['gyro-motion-samples.log'],[side.get('gyro-motion-samples.log') for side in retained]))
                    if 'gyro-motion-samples.log' in suffixes else {}),
                **(dict(healthByMemberV1=health) if health else {}),
                gyroSampleActiveDeleteDeltaV1=retained_active_delete_delta(
                    (gyro[0] or {}).get('appendActivityV1'), (gyro[1] or {}).get('appendActivityV1'), clock_state),
                captureClockV1=dict(state=clock_state, byLabel=dict(zip(labels, clocks))),
                receiptSha256ByLabel={label: buffer['receiptSha256'] for label, buffer in zip(labels, buffers)},
                members=members, scope=scope)


def retained_pair_member_comparison(off, on):
    left, right = ({m['member']: m for m in side['members']} for side in (off, on))
    members = []
    for name in sorted(left.keys() | right.keys()):
        a, b = (side.get(name, dict(state='not-selected')) for side in (left, right))
        observed = tuple({key: row[key] for key in ('state', 'memberBytes', 'compressedBytes', 'memberSha256') if key in row}
                         for row in (a, b))
        if any(row['state'] != 'measured-retained-member' for row in observed):
            state = 'not-comparable'
        elif (a['memberBytes'], a['memberSha256']) != (b['memberBytes'], b['memberSha256']):
            state = 'different-retained-content'
        else:
            state = 'same-retained-content' if a['memberBytes'] else 'both-empty'
        members.append(dict(member=name, state=state, off=observed[0], on=observed[1]))
    same_content = []
    by_content = {}
    for label, volumes in (('off', left), ('on', right)):
        for name, volume in volumes.items():
            family = re.fullmatch(r'(native-lifecycle\.log|virtual-gamepad(?:-samples|-frames)?\.log|gyro-motion(?:-samples)?\.log)(?:\.(?:1|prev|previous))?', name)
            if not family or volume['state'] != 'measured-retained-member' or not volume['memberBytes']:
                continue
            key = (family[1], volume['memberBytes'], volume['memberSha256'])
            by_content.setdefault(key, dict(off=[], on=[]))[label].append(name)
    for (family, size, digest), names in sorted(by_content.items()):
        if any(a != b for a in names['off'] for b in names['on']):
            same_content.append(dict(logFamily=family, memberBytes=size, memberSha256=digest,
                                     offMembers=sorted(names['off']), onMembers=sorted(names['on'])))
    return dict(offArchiveSha256=off['zipSha256'], onArchiveSha256=on['zipSha256'], members=members,
                sameContentAcrossMemberNames=same_content,
                scope='Exact member lengths and SHA-256 regardless of reported export writer. Cross-name matches are '
                      'limited to the same lifecycle, virtual or gyro log family and do not establish rotation. '
                      'Compressed bytes are member payload sizes from the ZIP directory, excluding container overhead. '
                      'Repeated content is not independent evidence; different content can overlap. '
                      'No ordering, interval delta, live rate or gate inference.')


def qualify_win5_arm(export, label):
    reported = export.get('exportVirtualDetail', {}).get('state')
    label_check = ('matches-label' if reported == label else 'opposes-label' if reported in ('off', 'on')
                   else 'unverified')
    export['exportVirtualDetailLabelCheck'] = label_check
    timeline = export.get('exportGateTimelineV1', {})
    return (timeline.get('state') in ('not-reported', 'no-observation', 'reported') and
            timeline.get('exportSettingsComparison') != 'disagrees')


def parse_cost_capture_window(start, end):
    def epoch_ms(value):
        if not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}'
                            r'(?:\.[0-9]{1,3})?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])', value):
            raise ValueError('field time boundary must include seconds and an explicit timezone offset')
        elapsed = datetime.fromisoformat(value) - datetime(1970, 1, 1, tzinfo=timezone.utc)
        return (elapsed.days * 86400 + elapsed.seconds) * 1000 + elapsed.microseconds // 1000

    lower, upper = epoch_ms(start), epoch_ms(end)
    if not 0 < lower < upper <= 253402300799999:
        raise ValueError('field time window must have positive, increasing epoch millisecond bounds')
    return lower, upper


def parse_device_local_window(start, end):
    if not all(VIRTUAL_LOCAL_STAMP.fullmatch(bound) for bound in (start, end)):
        raise ValueError('local bounds require YYYY-MM-DDTHH:MM:SS.mmm device wall time without offset')
    lower, upper = datetime.fromisoformat(start), datetime.fromisoformat(end)
    if lower >= upper:
        raise ValueError('local bounds must increase')
    return lower, upper


def action_window_comparison(off, on):
    durations = dict(off=off[1] - off[0], on=on[1] - on[0])
    overlap = max(0, min(off[1], on[1]) - max(off[0], on[0]))
    warnings = []
    if overlap:
        warnings.append('overlapping-operator-utc-windows')
    if durations['off'] != durations['on']:
        warnings.append('different-operator-utc-durations')
    return dict(state='review-required' if warnings else 'no-overlap-or-duration-warning',
                durationMs=durations, overlapMs=overlap, warnings=warnings)


def virtual_gate_window_evidence(export, window, label, admitted):
    timeline = export.get('exportGateTimelineV1', {})
    start, end = window
    lower, upper = (bound.isoformat(timespec='microseconds' if bound.microsecond % 1000 else 'milliseconds')
                    for bound in window)
    rows = timeline.get('observations', [])
    stamped = [(datetime.fromisoformat(row['timeLocal']), row) for row in rows]
    ordered = all(a[0] < b[0] for a, b in zip(stamped, stamped[1:]))
    baseline = next((row for stamp, row in reversed(stamped) if stamp < start), None) if ordered else None
    inside = [row for stamp, row in stamped if start <= stamp < end]
    clock = export.get('exportLocalClockV1', {})
    after_stamp = [row for row in rows if row['timeLocal'][:19] > clock['timeLocal']
                   ] if clock.get('state') == 'reported' else []
    writer = export.get('writerPid')
    writer_matched = (timeline.get('state') == 'reported' and type(writer) is int and
                      writer > 0 and timeline.get('processId') == writer)
    if not admitted:
        state = 'diagnostic-only-not-admitted'
    elif not writer_matched:
        state = 'timeline-unqualified'
    elif not ordered:
        state = 'local-time-order-unqualified'
    elif any(row['value'] != label for row in inside):
        state = 'opposite-state-reported-in-window'
    elif timeline['historyAtLimit']:
        state = 'history-at-limit'
    elif baseline is None:
        state = 'no-observation-before-window'
    elif baseline['value'] != label:
        state = 'opposite-state-reported-before-window'
    elif after_stamp:
        state = 'timeline-crosses-export-stamp'
    else:
        state = 'consistent-retained-timeline'
    return dict(state=state, zipSha256=export.get('zipSha256'), manifestSha256=export.get('manifestSha256'),
                startLocal=lower, endLocalExclusive=upper, expectedGate=label,
                lastObservationBeforeWindow=baseline, observationsInWindow=inside,
                orderedWriterHistoryQualified=admitted and writer_matched and ordered,
                observationsAfterExportStampSecond=after_stamp,
                scope='Retained Native manifest observations only. A consistent timeline is not proof of continuous '
                      'gate state, coverage through the end of the window, wall-clock accuracy or per-row attribution. '
                      'The export stamp and gate history are non-atomic; later observations do not imply clock error.')


def receipt_member_coverage(member):
    presence = member.get('exportMemberPresenceV1', {})
    gaps = []
    if member['state'] not in ('missing-member', 'measured-retained-member'):
        gaps.append(member['state'])
    if member.get('unterminatedTailBytes'):
        gaps.append('unterminated-tail')
    if any(state != 'object' and count for state, count in member.get('rowsByParseState', {}).items()):
        gaps.append('unparsed-complete-rows')
    snapshot = presence.get('snapshot')
    if snapshot in ('reported-rotation-disappeared', 'reported-retained-volume-changed', 'ambiguous'):
        gaps.append('snapshot-' + snapshot)
    comparison = presence.get('stagedZipSizeComparison')
    if comparison in ('different-size', 'zip-member-absent', 'zip-member-unreadable', 'duplicate-zip-members'):
        gaps.append('staged-zip-' + comparison)
    copy = presence.get('copyObservationV1', {})
    if copy.get('state') == 'contradictory':
        gaps.append('snapshot-copy-contradictory')
    elif snapshot == 'reported-bytes-retained' and copy.get('state') in ('not-started', 'reported-incomplete',
                                                                        'invalid-fields', 'invalid-type', 'null'):
        gaps.append('snapshot-copy-' + copy['state'])
    if copy.get('packedSizeComparison') == 'different-size' and comparison != 'different-size':
        gaps.append('snapshot-copy-packed-size-mismatch')
    for key in ('nativeLifecycleWriterBoundary', 'nativeDetailWriterBoundary'):
        state = copy.get('writerBoundaries', {}).get(key, {}).get('state')
        if state not in (None, 'not-recorded', 'captured-under-writer-lock'):
            gaps.append(f'snapshot-{key}-{state}')
    if member['state'] == 'missing-member' and presence.get('discovery') == 'reported-present':
        gaps.append('discovered-but-missing')
    if member['state'] == 'missing-member' and presence.get('missingReason') == 'file-status-error':
        gaps.append('discovery-file-status-error')
    if presence.get('discovery') in ('ambiguous', 'unverified'):
        gaps.append('discovery-' + presence['discovery'])
    if snapshot == 'unverified':
        gaps.append('snapshot-unverified')
    if (snapshot == 'reported-bytes-retained' and member['state'] == 'missing-member' and
            comparison is None):
        gaps.append('staged-claimed-retained-but-missing')
    return dict(member=member['member'], state=member['state'], coverageWarnings=gaps)


def inventory_coverage_warnings(inventory):
    return [stage + '-receipt-' + inventory[stage]['state'] for stage in ('discovery', 'staged')
            if inventory[stage]['state'] not in ('missing', 'selected')]


def receipt_window_evidence(lanes, archive_sha, window, admitted, view_key, scope, *, export_clock_check=None):
    members = [m for m in lanes['members'] if NATIVE_LOW_ROOT_MEMBER.fullmatch(m['member'])]
    coverage = [dict(**receipt_member_coverage(m), receiptRowsByState=m.get(view_key, {}).get('rowsByState', {}))
                for m in members]
    detail = [dict(**receipt_member_coverage(m), receiptRowsByState=m.get(view_key, {}).get('rowsByState', {}))
              for m in lanes['members'] if NATIVE_DETAIL_ROOT_MEMBER.fullmatch(m['member'])]
    possible_detail_states = ('in-window-qualified', 'in-window-unqualified', 'local-time-unqualified',
                              'unresolved-writer-possible-window')
    candidates = sum(m['receiptRowsByState'].get('in-window-qualified', 0) for m in coverage)
    uncertain = [dict(member=m['member'], reasons={reason: m['receiptRowsByState'][reason]
                      for reason in ('in-window-unqualified', 'local-time-unqualified',
                                     'unresolved-writer-possible-window') if m['receiptRowsByState'].get(reason)})
                 for m in coverage]
    uncertain = [m for m in uncertain if m['reasons']]
    active_read = any(m['member'] == 'native-lifecycle.log' and m['state'] == 'measured-retained-member'
                      for m in members)
    inventory = lanes['exportMemberInventorySourcesV1']
    inventory_warnings = inventory_coverage_warnings(inventory)
    blockers = []
    extra = lanes.get('nativeReceiptMemberCoverageV1') or {}
    if extra.get('omittedExtraMemberCount'):
        blockers.append(dict(kind='native-receipt-member-budget-exceeded', members=extra['omittedExtraMemberCount']))
    if not admitted:
        blockers.append(dict(kind='field-export-not-admitted'))
    if export_clock_check is not None:
        reasons = [export_clock_check[key] for key, conflict in (
            ('state', 'window-start-after-export-stamp'), ('endState', 'window-end-beyond-export-stamp-second'))
            if export_clock_check[key] == conflict]
        if reasons:
            blockers.append(dict(kind='action-window-conflicts-with-export-stamp', reasons=reasons))
    if candidates > 1:
        blockers.append(dict(kind='multiple-qualified-retained-rows', rows=candidates))
    if not active_read:
        blockers.append(dict(kind='active-lifecycle-member-not-readable', member='native-lifecycle.log'))
    blockers.extend(dict(kind='uncertain-receipt-rows', **m) for m in uncertain)
    for member in detail:
        reasons = {key: member['receiptRowsByState'][key] for key in possible_detail_states
                   if member['receiptRowsByState'].get(key)}
        if reasons:
            blockers.append(dict(kind='possible-window-receipt-in-detail', member=member['member'], reasons=reasons))
        if member['coverageWarnings']:
            blockers.append(dict(kind='detail-member-coverage-warning', member=member['member'],
                                 reasons=member['coverageWarnings']))
    blockers.extend(dict(kind='member-coverage-warning', member=m['member'], reasons=m['coverageWarnings'])
                    for m in coverage if m['coverageWarnings'])
    if inventory_warnings:
        blockers.append(dict(kind='inventory-receipt-warning', reasons=inventory_warnings))
    selected = None
    if not admitted:
        state = 'diagnostic-only-not-admitted'
    elif candidates > 1:
        state = 'multiple-retained-candidates'
    elif blockers:
        state = 'inconclusive-retained-evidence'
    elif candidates:
        rows = [row for member in members for row in member.get(view_key, {}).get('inWindowRows', ())
                if row['state'] == 'in-window-qualified']
        if len(rows) == 1:
            selected = rows[0]
        else:
            blockers.append(dict(kind='qualified-receipt-location-unavailable'))
        state = 'one-retained-candidate' if selected else 'inconclusive-retained-evidence'
    else:
        state = 'no-retained-candidate'
    return dict(state=state, zipSha256=archive_sha, startLocal=window[0].isoformat(timespec='milliseconds'),
                endLocalExclusive=window[1].isoformat(timespec='milliseconds'),
                selectedMembers=coverage, detailPlacementMembersV1=detail,
                stagedReceipt=inventory['staged'], discoveryReceipt=inventory['discovery'],
                inventoryWarnings=inventory_warnings,
                selectionBlockersV1=blockers,
                qualifiedRetainedRows=candidates, selectedRetainedReceipt=selected,
                scope='Complete retained rows only, exact reported export PID and birth, device local receipt time. '
                      'Only lifecycle members supply candidates; possible-window detail receipts and known detail '
                      'coverage gaps block selection. An unreported optional volume is not a known gap. '
                      + scope)


def topology_window_evidence(lanes, archive_sha, window, admitted, expected_mode=None, *, export_clock_check=None):
    result = receipt_window_evidence(
        lanes, archive_sha, window, admitted, 'displayTopologyLocalWindowV1',
        'Not a UTC conversion, a unique request proof, a physical display readback or proof of absence.',
        export_clock_check=export_clock_check)
    if expected_mode is None:
        return result
    comparison = dict(state='not-comparable', operatorRequestedTopology=expected_mode,
                      scope='Operator mode compared to one qualified retained row; not request identity, '
                            'page confirmation or screen readback.')
    result['operatorModeComparisonV1'] = comparison
    row = result['selectedRetainedReceipt']
    if row is not None:
        mode = row['requestedTopology']
        comparison.update(state='receipt-mode-unreported' if mode is None else
                          'matches-operator-mode' if mode == expected_mode else 'receipt-mode-conflict',
                          receiptRequestedTopology=mode, location=row['location'])
    return result


def parse_rtss_target(pid, birth):
    if (not isinstance(pid, str) or not re.fullmatch(r'[1-9][0-9]{0,9}', pid) or int(pid) >= 1 << 32 or
            not isinstance(birth, str) or not re.fullmatch(r'[1-9][0-9]{0,19}', birth) or int(birth) >= 1 << 64):
        raise ValueError('RTSS observed target requires a nonzero decimal uint32 PID and uint64 process creation FILETIME')
    return int(pid), birth


def rtss_snapshot_observation(file, phase):
    reference = {}
    try:
        row, times, reference = read_snapshot(file, phase)
        state, targets = row.get('state'), row.get('targets')
        if (state not in ('observed-by-name', 'not-observed', 'enumeration-failed') or
                not isinstance(targets, list) or bool(targets) != (state == 'observed-by-name')):
            raise ValueError(f'{phase}: invalid RTSS snapshot state or targets')
        checked = []
        for target in targets:
            if not isinstance(target, dict):
                raise ValueError(f'{phase}: invalid RTSS snapshot target')
            pid, birth, session, identity = (target.get(key) for key in
                ('pid', 'processCreated', 'sessionId', 'identityState'))
            if (type(pid) is not int or not 0 < pid < 2**32 or type(session) is not int or not 0 <= session < 2**32 or
                    identity not in ('reported', 'creation-time-unavailable') or
                    (identity == 'creation-time-unavailable') != (birth is None)):
                raise ValueError(f'{phase}: invalid RTSS snapshot identity')
            if birth is not None:
                parse_rtss_target(str(pid), birth)
            checked.append(dict(pid=pid, processCreated=birth, sessionId=session, identityState=identity))
    except (ValueError, OSError, RecursionError) as exc:
        return dict(**reference, state='snapshot-input-unusable', error=str(exc)), None
    return dict(**reference, state=state, targets=checked), times


def rtss_snapshot_evidence(files, window, action_window=None):
    evidence, endpoints, warnings = {}, [], []
    action_offset = None
    if action_window is not None:
        action = [capture_time(value, f'RTSS action {label}')
                  for value, label in zip(action_window, ('start', 'end'), strict=True)]
        evidence['operatorActionWindowWithOffset'] = action_window
        if tuple(stamp.replace(tzinfo=None) for stamp, _ in action) != window or any(tick for _, tick in action):
            warnings.append('action-wall-bounds-do-not-match-native-window')
        action_offsets = {stamp.utcoffset() for stamp, _ in action}
        if len(action_offsets) != 1:
            warnings.append('action-offset-changed')
        else:
            action_offset = action_offsets.pop()
    for file, phase in zip(files, ('before', 'after'), strict=True):
        evidence[phase], times = rtss_snapshot_observation(file, phase)
        if times is None:
            warnings.append(f'{phase}-snapshot-input-unusable')
        endpoints.append(times)
    scope = 'Operator must confirm same device and session. Name-based observations, not exit or restart proof.'
    if any(times is None for times in endpoints):
        return dict(evidence, warnings=warnings, selectedBefore=False, selectedAfter=False, scope=scope), None, None
    before, after = (evidence[phase]['targets'] for phase in ('before', 'after'))
    offsets = {dt.utcoffset() for times in endpoints for dt, _ in times}
    left, right = endpoints[0][1], endpoints[1][0]
    if len(offsets) != 1:
        warnings.append('snapshot-utc-offsets-differ')
    if action_offset is not None and offsets != {action_offset}:
        warnings.append('snapshot-offset-does-not-match-action-window')
    if left > right or (left[0].replace(tzinfo=None), left[1]) > (window[0], 0) or (
            right[0].replace(tzinfo=None), right[1]) < (window[1], 0):
        warnings.append('snapshots-do-not-bracket-window')
    first = last = None
    selection = 'before-or-timing-unqualified'
    if not warnings and len(before) == 1 and before[0]['identityState'] == 'reported':
        chosen = before[0]
        first = (chosen['pid'], chosen['processCreated'])
        exact = sum(row == chosen for row in after)
        same_pid = [row for row in after if row['pid'] == chosen['pid']]
        if exact > 1:
            selection = 'duplicate-before-identity-rows'
        elif len(same_pid) > 1:
            selection = 'conflicting-before-pid-rows'
        elif exact == 1:
            # Other named processes do not invalidate a positive match of the original.
            last = first
            selection = 'same-before-identity-observed'
        elif any(row['identityState'] == 'creation-time-unavailable' for row in same_pid):
            selection = 'same-pid-birth-unavailable'
        elif len(after) == 1 and after[0]['identityState'] == 'reported' and after[0]['sessionId'] == chosen['sessionId']:
            last = (after[0]['pid'], after[0]['processCreated'])
            selection = 'single-other-reported-identity'
        else:
            selection = 'no-comparable-after-identity'
    evidence.update(warnings=warnings, selectedBefore=first is not None, selectedAfter=last is not None,
                    afterIdentitySelectionV1=selection, scope=scope)
    return evidence, first, last


def rtss_window_evidence(lanes, archive_sha, window, admitted, observed_target=None, observed_after=None, *,
                         export_clock_check=None):
    result = receipt_window_evidence(lanes, archive_sha, window, admitted, 'rtssStopLocalWindowV1',
                                     'Page outcome and later process state require independent observation.',
                                     export_clock_check=export_clock_check)
    if observed_target is None:
        return result
    pid, birth = observed_target
    if observed_after is not None:
        after_pid, after_birth = observed_after
        result['operatorBeforeAfterIdentityV1'] = dict(
            state='same-process-identity-reported' if observed_after == observed_target else
                  'same-pid-different-birth-reported' if pid == after_pid else 'different-pid-reported',
            before=dict(pid=pid, processCreated=birth), after=dict(pid=after_pid, processCreated=after_birth),
            scope='Independent operator observations only; a different identity does not prove exit of the '
                  'original instance, restart, causation or a matched Native receipt.')
    comparison = dict(state='not-comparable', operatorObservedTarget=dict(pid=pid, processCreated=birth),
                      scope='Identity comparison to the bounded targets in one retained handler receipt; '
                            'not a unique request proof, page confirmation, or subsequent process observation.')
    result['operatorTargetComparisonV1'] = comparison
    row = result['selectedRetainedReceipt']
    if row is None:
        return result
    targets = [target for target in row['targets'] if target['pid'] == pid]
    match = next((target for target in targets if target['processCreated'] == birth), None)
    comparison.update(location=row['location'], omittedTargets=row['omittedTargets'],
                      samePidOtherBirths=[target['processCreated'] for target in targets if target != match])
    if match is not None:
        comparison.update(state='matches-retained-target', matchedTarget=match)
        if observed_after == observed_target and match['exited'] is True:
            result['operatorExitConsistencyV1'] = dict(
                state='reported-exit-conflicts-with-same-after-identity',
                target=dict(pid=pid, processCreated=birth), location=row['location'],
                scope='Potential conflict between the Native target receipt and independent after observation. '
                      'Confirm device, session and timing; neither observation is invalidated here.')
    elif row['omittedTargets']:
        comparison['state'] = 'no-match-in-truncated-targets'
    elif targets:
        comparison['state'] = 'same-pid-other-birth-only'
    else:
        comparison['state'] = 'not-in-returned-targets'
    return result


def rtss_collection_decision(view, snapshots=None):
    """Choose the missing low-frequency evidence, not an exit/restart verdict."""
    result = dict(highFrequency='keep-off', processExitProven=False, restartProven=False, pageOutcomeProven=False,
                  scope='Retained handler receipt and independent target observations are separate; no repeat action is requested.')
    selected = view['selectedRetainedReceipt']
    match = view.get('operatorTargetComparisonV1', {}).get('state', 'operator-target-unreported')
    observed = view.get('operatorBeforeAfterIdentityV1', {}).get('state', 'after-identity-unqualified-or-unreported')
    if selected is None:
        state = ('collect-qualified-rtss-build' if view['state'] == 'diagnostic-only-not-admitted'
                 else 'review-low-frequency-receipt-selection')
    else:
        stage = selected['stage']
        result.update(receiptStage=stage, receiptLocation=selected['location'],
                      operatorTargetComparisonState=match, operatorAfterIdentityState=observed)
        if view.get('operatorExitConsistencyV1'):
            state = 'review-same-instance-conflict-before-any-repeat'
        elif stage.startswith('handler-not-confirmed-'):
            state = 'review-existing-low-frequency-handler-failure-and-page-result'
        elif stage == 'handler-confirmed-already-stopped':
            state = 'review-already-stopped-and-independent-page-result'
        elif match == 'no-match-in-truncated-targets':
            state = 'review-truncated-target-receipt-without-excluding-original'
        elif match != 'matches-retained-target':
            state = 'resolve-receipt-target-identity-without-detail'
        elif observed in ('same-pid-different-birth-reported','different-pid-reported'):
            state = 'review-different-observed-identity-without-assuming-restart'
        else:
            state = 'collect-independent-after-process-and-page-observation'
    if snapshots is not None:
        result['snapshotAfterSelectionV1'] = snapshots.get('afterIdentitySelectionV1', 'not-qualified')
    return dict(result, state=state)


def virtual_low_frequency_placement(members):
    groups, limits = {}, []
    for member in members:
        view = member.get('inWindowEvidenceEventsV1') or {}
        if view.get('omitted', {}).get('rows'):
            limits.append(dict(member=member['member'], **view['omitted']))
        for row in view.get('groups', ()):
            key = (row['kind'], row['event'] or '')
            groups.setdefault(key, []).append(dict(member=member['member'], lane=member['lane'],
                                                   rows=row['rows'], bytes=row['bytes'], example=row['example']))
    events = []
    for (kind, event), occurrences in sorted(groups.items()):
        lanes = {item['lane'] for item in occurrences}
        state = ('observed-in-both-lanes' if len(lanes) == 2 else
                 'observed-only-in-periodic-lane' if 'periodic' in lanes else 'observed-only-in-event-lane')
        events.append(dict(kind=kind, event=event or None, placement=state, members=occurrences))
    return dict(events=events, memberGroupLimitOmissions=limits,
                scope='Visible event groups only; a null event is an unqualified label. See member and inventory warnings. '
                      'Only describes retained placement, not absence in the other lane, duplicate emission, '
                      'always-on behavior, or unique operation counts. Do not sum members.')


def virtual_periodic_observations(**arms):
    result = dict(scope='Exact export-writer complete retained rows in each supplied local window. '
                        'Member counts and raw bytes are not additive across volumes. Missing or unqualified '
                        'rows do not prove absence. Writer boundary warnings describe export-time copy '
                        'conditions or receipt quality, not proven row loss in the window. '
                        'No continuous gate, coverage, write-rate or savings proof.')
    warnings = []
    for label, lanes in arms.items():
        members = []
        for m in lanes['members']:
            if not re.fullmatch(r'virtual-gamepad(?:-samples|-frames)?\.log(?:\.(?:1|prev|previous))?', m['member']):
                continue
            groups = m.get('virtualPeriodicLocalWindowV1', {}).get('groups', [])
            bound = [g for g in groups if g['timeState'] == 'in-window' and g['reportedWriter'] == 'export-writer']
            footprint = None
            if m['state'] == 'measured-retained-member':
                ranked = sorted(bound, key=lambda g: (-g['bytes'], g['event']))
                excluded = [g for g in groups if g['timeState'] == 'local-time-unqualified' or
                            g['reportedWriter'] == 'writer-unresolved']
                possible = [g['unplacedPossibleWindowV1'] for g in excluded if 'unplacedPossibleWindowV1' in g]
                footprint = dict(wholeMemberRawBytes=m['memberBytes'], wholeMemberCompressedBytes=m['compressedBytes'],
                                 boundPeriodicEventsByRawBytes=[g['event'] for g in ranked],
                                 unplacedPeriodicRows=sum(g['rows'] for g in excluded),
                                 unplacedPeriodicRawBytes=sum(g['bytes'] for g in excluded),
                                 possibleWindowUnplacedPeriodicRows=sum(p['rows'] for p in possible),
                                 possibleWindowUnplacedPeriodicRawBytes=sum(p['bytes'] for p in possible),
                                 scope='Per member only. Ranking uses bound retained rows; unplaced rows need not be in the '
                                       'window. ZIP compressed bytes describe the whole member, not the window or savings.')
            coverage = receipt_member_coverage(m)
            gaps = coverage['coverageWarnings']
            member_read_gaps = list(gaps)
            if any(g['timeState'] == 'local-time-unqualified' for g in groups):
                gaps.append('periodic-local-time-unqualified')
            if any(g['reportedWriter'] == 'writer-unresolved' and 'unplacedPossibleWindowV1' in g for g in groups):
                gaps.append('periodic-writer-unresolved')
            lane = 'periodic' if m['member'].startswith(('virtual-gamepad-samples.log','virtual-gamepad-frames.log')) else 'event'
            lane_window = m.get('virtualLaneLocalWindowV1', {})
            preserved = [g for g in lane_window.get('groups', ())
                         if g['kind'] in ('explicit-failure', 'event-or-transition-evidence') and
                         g['timeState'] == 'in-window' and g['reportedWriter'] == 'export-writer']
            unclassified = [g for g in lane_window.get('unclassifiedWrongLaneGroups', ())
                            if g['timeState'] == 'in-window' and g['reportedWriter'] == 'export-writer']
            lane_warnings = ['failure-or-transition-in-periodic-lane'] if lane == 'periodic' and preserved else []
            if unclassified:
                lane_warnings.append('unclassified-event-in-periodic-lane')
            if any(g.get('retainedStampOrderV1', {}).get('backwardPairs') for g in bound):
                lane_warnings.append('periodic-wall-stamp-backward-in-file-order')
            presence = m.get('exportMemberPresenceV1', {})
            boundaries = presence.get('copyObservationV1', {}).get('writerBoundaries', {})
            boundary_warnings = [dict(field=field, state=evidence['state'])
                                 for field, evidence in boundaries.items()
                                 if evidence['state'] not in ('not-recorded', 'captured-under-writer-lock')]
            members.append(dict(**coverage, lane=lane, exportMemberPresenceV1=presence,
                                memberReadWarnings=member_read_gaps,
                                writerBoundaryWarnings=boundary_warnings,
                                observedInWindowEvents=[g['event'] for g in bound],
                                observedInWindowRows=sum(g['rows'] for g in bound),
                                observedInWindowRawBytes=sum(g['bytes'] for g in bound),
                                periodicGroups=bound,
                                periodicFootprintV1=footprint,
                                failureAndTransitionGroups=preserved,
                                uncertainLowFrequencyGroupsV1=lane_window.get('uncertainLowFrequencyGroupsV1', []),
                                inWindowEvidenceEventsV1=lane_window.get('inWindowEvidenceEventsV1'),
                                unclassifiedWrongLaneGroups=unclassified,
                                laneWarnings=lane_warnings))
        observed = any(m['observedInWindowEvents'] for m in members)
        inventory = lanes['exportMemberInventorySourcesV1']
        staged = inventory['staged']
        buffers = inventory['virtualBufferSlotsV1']
        buffer_warnings = []
        rotation_limit_witnesses = []
        rotation_observations = []
        rotation_calls = []
        for slot in buffers['slots']:
            if 'rotationCallsV1' in slot:
                rotation_calls.append(dict(member=slot['file'], sourceRowIndex=slot['sourceRowIndex'],
                                           **slot['rotationCallsV1']))
            if 'rotationObservationsV1' in slot:
                rotation_observations.append(dict(member=slot['file'], sourceRowIndex=slot['sourceRowIndex'],
                                                  **slot['rotationObservationsV1']))
            if slot['state'] == 'reported-failures-observed':
                buffer_warnings.append(dict(member=slot['file'], kind='reported-buffer-failure-observations'))
                boundaries = {key: slot[key]['reported'] for key in ('first', 'last')
                              if slot[key]['reported']['stage'] == 'rotation-size-still-at-limit'}
                if boundaries:
                    rotation_limit_witnesses.append(dict(member=slot['file'], sourceRowIndex=slot['sourceRowIndex'],
                                                         reportedEndpoints=boundaries))
            if slot['state'] in ('reported-failures-observed', 'reported-no-failures-observed-in-slot') and (
                    slot['reported']['pendingRows'] > 0):
                buffer_warnings.append(dict(member=slot['file'], kind='reported-pending-buffer-rows'))
        inventory_warnings = inventory_coverage_warnings(inventory)
        known_gap = inventory_warnings or any(m['coverageWarnings'] for m in members)
        low_uncertain = any(m['uncertainLowFrequencyGroupsV1'] for m in members)
        low_observed = any(m['failureAndTransitionGroups'] for m in members)
        low_read_gap = inventory_warnings or any(m['memberReadWarnings'] for m in members)
        readable = any(m['state'] == 'measured-retained-member' for m in members)
        coverage_state = ('retained-evidence-gap-indicated' if known_gap else
                          'selected-volumes-readable-history-unproven' if readable else
                          'no-selected-retained-volumes-readable')
        result[label] = dict(zipSha256=lanes['zipSha256'], members=members,
                             retainedCoverageState=coverage_state,
                             lowFrequencyWindowReviewV1=dict(
                                 state='review-required' if low_uncertain or low_read_gap else
                                       'no-selected-retained-volumes-readable' if not readable else
                                       'bound-rows-observed' if low_observed else 'no-bound-rows-observed',
                                 boundFailureOrTransitionObserved=low_observed,
                                 uncertainOriginalRowsReported=low_uncertain,
                                 placementV1=virtual_low_frequency_placement(members),
                                 scope='Virtual volumes only. Uncertain groups are not counted as bound '
                                       'failures or transitions; missing observations do not establish absence.'),
                             discoveryReceipt=inventory['discovery'], stagedReceipt=staged,
                             inventoryWarnings=inventory_warnings,
                             bufferReview=dict(receiptSha256=buffers['receiptSha256'],
                                               receiptState=buffers['receiptState'],
                                               wrapperState=buffers['wrapperState'],
                                               exportPidMatch=buffers['exportPidMatch'], warnings=buffer_warnings,
                                               rotationLimitWitnessesV1=rotation_limit_witnesses,
                                               rotationObservationsV1=rotation_observations,
                                               **({'rotationCallsV1': rotation_calls} if rotation_calls else {}),
                                               scope='At export; failure endpoints are bounded and rotation counters are '
                                                     'slot-lifetime observations. A reopened size is not proof of rename, '
                                                     'window attribution, lost rows or file delivery.'),
                             observationState='bound-rows-observed' if observed else
                             'inconclusive-retained-evidence' if known_gap else 'no-bound-rows-observed')
        if label == 'off' and observed:
            warnings.append('off:retained-periodic-rows-in-window')
        elif label == 'on' and not observed:
            warnings.append('on:no-bound-retained-periodic-rows-in-window')
        # Pre-split frames were legitimately mirrored into the event file.
        # Keep their observed counts without treating them as a sample-lane regression.
        if label == 'on' and any(m['lane'] == 'event' and
                                 any(e in VIRTUAL_PERIODIC_EVENTS for e in m['observedInWindowEvents'])
                                 for m in members):
            warnings.append('on:retained-periodic-rows-in-event-lane')
    result['warnings'] = warnings
    return result


def topology_snapshot_evidence(files, window, action_window):
    result = dict(deviceLocalWindow=[bound.isoformat(timespec='milliseconds') for bound in window],
                  operatorActionWindowWithOffset=action_window,
                  scope='Independent operator-supplied snapshots. No binding to the Native writer or request, '
                        'no named topology or physical output proof. Confirm same device and interactive session.')
    warnings = []
    offset = None
    if action_window is not None:
        action = [capture_time(value, f'topology action {label}')
                  for value, label in zip(action_window, ('start', 'end'), strict=True)]
        if tuple(stamp.replace(tzinfo=None) for stamp, _ in action) != window or any(tick for _, tick in action):
            warnings.append('action-wall-bounds-do-not-match-native-window')
        offsets = {stamp.utcoffset() for stamp, _ in action}
        if len(offsets) != 1:
            warnings.append('action-offset-changed')
        else:
            offset = offsets.pop()
    try:
        comparison = compare_display_snapshots(*files, action_window=None if warnings else action_window)
    except (ValueError, OSError, RecursionError) as exc:
        return dict(result, state='snapshot-input-unusable', warnings=warnings, error=str(exc))
    if action_window is None:
        endpoints = [[capture_time(comparison[phase][bound], bound) for bound in ('startedLocal', 'finishedLocal')]
                     for phase in ('before', 'after')]
        offsets = {stamp.utcoffset() for times in endpoints for stamp, _ in times}
        local_warnings = []
        if len(offsets) != 1:
            local_warnings.append('snapshot-utc-offsets-differ')
        else:
            left, right = endpoints[0][1], endpoints[1][0]
            if (left[0].replace(tzinfo=None), left[1]) > (window[0], 0):
                local_warnings.append('before-snapshot-finished-after-window-start')
            if (right[0].replace(tzinfo=None), right[1]) < (window[1], 0):
                local_warnings.append('after-snapshot-started-before-window-end')
        result['deviceLocalWindowCheckV1'] = dict(
            state='review-required' if local_warnings else 'snapshots-bracket-device-local-window',
            warnings=local_warnings,
            scope='Wall-clock ordering with one reported snapshot offset; action offset is not established.')
        warnings.extend(local_warnings)
    if offset is not None and any(
            capture_time(comparison[phase][bound], bound)[0].utcoffset() != offset
            for phase in ('before', 'after') for bound in ('startedLocal', 'finishedLocal')):
        warnings.append('snapshot-offset-does-not-match-action-window')
    warnings.extend(comparison.get('actionWindowCheckV1', {}).get('warnings', ()))
    for section in ('desktop', 'activePaths'):
        if comparison[section]['state'] == 'not-comparable':
            warnings.append(f'{section}-not-comparable')
    state = ('review-required' if warnings else 'action-window-not-supplied' if action_window is None
             else 'comparable-snapshots-bracket-reported-window')
    return dict(result, state=state, warnings=warnings, comparison=comparison)


def topology_receipt_snapshot_boundary(receipt, snapshots):
    """Route review, without claiming these are the same request or a readback."""
    selected = receipt['selectedRetainedReceipt']
    comparison = snapshots.get('comparison', {})
    views = {name: comparison.get(name, {}).get('state', 'not-reported') for name in ('desktop', 'activePaths')}
    mode_state = receipt.get('operatorModeComparisonV1', {}).get('state', 'operator-mode-not-reported')
    result = dict(receiptSelectionState=receipt['state'], snapshotState=snapshots['state'],
                  operatorModeState=mode_state, independentViewStates=views, physicalTopologyProven=False,
                  sameRequestProven=False,
                  scope='Receipt and independent snapshot comparison only; no attribution or named readback.')
    if selected is None:
        return dict(result, state='review-retained-receipt-selection')
    stage = selected['stage']
    result.update(receiptStage=stage, receiptLocation=selected['location'], osResult=selected['osResult'])
    if mode_state == 'receipt-mode-conflict':
        state = 'review-operator-and-receipt-mode-conflict'
    elif stage != 'os-accepted-no-readback':
        state = {'invalid-request': 'review-invalid-request',
                 'power-refused-before-submit': 'review-power-refusal-before-os',
                 'receipt-retired-after-submit': 'review-retired-receipt-with-os-call',
                 'os-rejected': 'review-os-rejection'}[stage]
    elif snapshots['state'] != 'comparable-snapshots-bracket-reported-window':
        state = 'os-accepted-independent-snapshots-not-qualified'
    elif mode_state != 'matches-operator-mode':
        state = 'os-accepted-operator-mode-not-matched'
    elif 'changed-reported-observation' in views.values():
        state = 'os-accepted-independent-change-reported'
    else:
        state = 'os-accepted-no-independent-change-observed'
    return dict(result, state=state)


def topology_collection_decision(view, boundary):
    selected = view['selectedRetainedReceipt']
    result = dict(highFrequency='keep-off', physicalTopologyProven=False, pageOutcomeProven=False)
    if selected is None:
        state = ('collect-qualified-topology-build' if view['state'] == 'diagnostic-only-not-admitted'
                 else 'review-low-frequency-receipt-selection')
    else:
        stage = selected['stage']
        result.update(receiptStage=stage, receiptLocation=selected['location'])
        mode = view.get('operatorModeComparisonV1', {}).get('state')
        if mode == 'receipt-mode-conflict':
            state = 'review-operator-and-receipt-mode-conflict'
        elif stage != 'os-accepted-no-readback':
            state = 'review-existing-low-frequency-topology-terminal'
        elif mode != 'matches-operator-mode':
            state = 'collect-reported-requested-topology-mode'
        elif boundary and boundary['state'] in ('os-accepted-independent-change-reported',
                                                'os-accepted-no-independent-change-observed'):
            state = 'review-independent-screen-and-page-result'
        else:
            state = 'collect-independent-screen-and-page-observations'
    return dict(result, state=state)


def check_win5_single(package, receipt, field_zip, label, *, include_retained_lanes=False, cost_capture_window=None,
                      fan_receipt_window=None, virtual_local_window=None, topology_local_window=None,
                      rtss_local_window=None, topology_expected_mode=None, rtss_observed_target=None,
                      rtss_observed_after=None, rtss_snapshots=None, rtss_action_window=None, topology_snapshots=None,
                      topology_action_window=None, include_tdp_resume=False, tdp_local_window=None,
                      foreground_local_window=None, require_running_build=False):
    low_only = label is None
    if not low_only and label not in ('off', 'on'):
        raise ValueError('invalid Win5 field label')
    if low_only and (not include_retained_lanes or
                     sum(w is not None for w in (topology_local_window, rtss_local_window)) != 1 or
                     any(w is not None for w in (cost_capture_window, fan_receipt_window, virtual_local_window,
                                                 tdp_local_window, foreground_local_window)) or include_tdp_resume):
        raise ValueError('low-frequency single review requires one topology or RTSS window, and no special lanes')
    if foreground_local_window is not None and not include_retained_lanes:
        raise ValueError('--foreground-local-window requires --retained-lane-evidence')
    if include_tdp_resume and not include_retained_lanes:
        raise ValueError('--tdp-resume-evidence requires --retained-lane-evidence')
    if tdp_local_window is not None and not include_tdp_resume:
        raise ValueError('--tdp-resume-local-window requires --tdp-resume-evidence')
    if topology_local_window is not None and not include_retained_lanes:
        raise ValueError('topology local window requires retained lane evidence')
    if topology_expected_mode is not None and (topology_local_window is None or
                                               topology_expected_mode not in TOPOLOGY_REQUEST_MODES):
        raise ValueError('topology expected mode requires --topology-local-window and a known mode')
    if topology_snapshots is not None and topology_local_window is None:
        raise ValueError('--topology-snapshots requires --topology-local-window')
    if topology_action_window is not None and topology_snapshots is None:
        raise ValueError('--topology-action-window requires --topology-snapshots')
    if rtss_local_window is not None and not include_retained_lanes:
        raise ValueError('RTSS local window requires retained lane evidence')
    if rtss_observed_target is not None:
        if rtss_local_window is None:
            raise ValueError('--rtss-observed-target requires --rtss-local-window')
        rtss_observed_target = parse_rtss_target(*rtss_observed_target)
    if rtss_observed_after is not None:
        if rtss_observed_target is None:
            raise ValueError('--rtss-observed-after requires --rtss-observed-target')
        rtss_observed_after = parse_rtss_target(*rtss_observed_after)
    snapshot_review = None
    if rtss_action_window is not None and rtss_snapshots is None:
        raise ValueError('--rtss-action-window requires --rtss-snapshots')
    if rtss_snapshots is not None:
        if rtss_local_window is None or rtss_observed_target is not None:
            raise ValueError('--rtss-snapshots requires --rtss-local-window and no manual RTSS target')
        snapshot_review, rtss_observed_target, rtss_observed_after = rtss_snapshot_evidence(
            rtss_snapshots, rtss_local_window, rtss_action_window)
    receipt_markers = {name: False for name, window in (
        ('display-topology-request-result', topology_local_window), ('rtss-stop-request-result', rtss_local_window))
        if window is not None}
    expected_marker = None
    if low_only:
        build_id = receipt.get('nativeBuildId')
        if not isinstance(build_id, str) or not SHA256.fullmatch(build_id):
            raise ValueError('low-frequency single review requires a declared Native build marker')
        expected_marker = NATIVE_BUILD_MARKER + build_id.lower()
    if low_only:
        package_markers = dict(receipt_markers, **{expected_marker: False})
        package_sha, native = package_identity(package, receipt, native_markers=package_markers)
        receipt_markers = {name: package_markers[name] for name in receipt_markers}
        if not all(package_markers.values()):
            raise ValueError('low-frequency review requires the build and selected receipt markers in the package EXE')
        marker_reference = None
    else:
        package_sha, native, expected_marker, marker_reference, receipt_markers = checked_high_frequency_package(
            package, receipt, require_running_build, extra_markers=receipt_markers)
    export = log_identity(field_zip, native, expected_running_marker=expected_marker)
    if low_only:
        timeline_compatible = None
        admitted = (export['state'] == 'matching-export-time-disk-exe' and
                    running_marker_gate(export))
    else:
        timeline_compatible = qualify_win5_arm(export, label)
        admitted = (export['state'] == 'matching-export-time-disk-exe' and timeline_compatible and
                    export['exportVirtualDetailLabelCheck'] == 'matches-label' and
                    (not require_running_build or running_marker_gate(export)))
    result = dict(schemaVersion=1, state='candidate-win5-single-export' if admitted else 'not-admitted',
                  packageSha256=package_sha, expectedNativeSha256=native, labeledHigh=label,
                  fieldExport=export, timelineCompatibleWithAdmission=timeline_compatible,
                  fanPayloadDiskComparisonV1=compare_fan_payload_identity(export, receipt),
                  scope='One operator-labeled export only. Disk digests and export-time readings are not loaded-code '
                        'or interval evidence. No pair, delta, field acceptance, live frequency or savings inference.')
    if marker_reference is not None:
        result['runningBuildGateV1'] = dict(packageReference=marker_reference, sameWriterMarkerMatches=running_marker_gate(export))
    if low_only:
        result.update(state='candidate-win5-low-frequency-export' if admitted else 'not-admitted',
                      scope='Single low-frequency receipt review requires matching disk EXE and same-writer running marker; '
                            'independent of detailed logging, not physical effect or field acceptance.',
                      highFrequencyLabelRequired=False)
    if virtual_local_window is not None:
        result['virtualGateLocalWindowV1'] = virtual_gate_window_evidence(export, virtual_local_window, label, admitted)
    local_windows = dict(virtual=virtual_local_window, topology=topology_local_window, rtss=rtss_local_window,
                         tdpResume=tdp_local_window, foreground=foreground_local_window)
    if any(window is not None for window in local_windows.values()):
        result['exportLocalWindowChecksV1'] = {name: export_local_window_check(export, window)
                                              for name, window in local_windows.items() if window is not None}
    if include_retained_lanes and 'manifestSha256' in export and export['state'] != 'unreadable':
        result['retainedLaneEvidenceV1'] = retained_lane_evidence(field_zip, export['zipSha256'],
                                                                  cost_capture_window=cost_capture_window,
                                                                  fan_receipt_window=fan_receipt_window,
                                                                  virtual_local_window=virtual_local_window,
                                                                  topology_local_window=topology_local_window,
                                                                  rtss_local_window=rtss_local_window,
                                                                  include_tdp_resume=include_tdp_resume,
                                                                  tdp_local_window=tdp_local_window,
                                                                  foreground_local_window=foreground_local_window)
        annotate_fan_startup_package_reference(result['retainedLaneEvidenceV1'], receipt)
        result['retainedLaneQualification'] = ('candidate-only' if admitted else 'diagnostic-only-not-admitted')
        if virtual_local_window is not None:
            result['virtualPeriodicObservationsV1'] = virtual_periodic_observations(
                **{label: result['retainedLaneEvidenceV1']})
        if topology_local_window is not None:
            result['displayTopologyLocalWindowV1'] = topology_window_evidence(
                result['retainedLaneEvidenceV1'], export['zipSha256'], topology_local_window, admitted,
                topology_expected_mode, export_clock_check=result['exportLocalWindowChecksV1']['topology'])
        if rtss_local_window is not None:
            result['rtssStopLocalWindowV1'] = rtss_window_evidence(
                result['retainedLaneEvidenceV1'], export['zipSha256'], rtss_local_window, admitted,
                rtss_observed_target, rtss_observed_after,
                export_clock_check=result['exportLocalWindowChecksV1']['rtss'])
            view = result['rtssStopLocalWindowV1']
            view['nextEvidenceDecisionV1'] = rtss_collection_decision(view, snapshot_review)
    if receipt_markers:
        result['packageNativeReceiptMarkersV1'] = dict(
            nativeSha256=native,
            states={name: 'present' if present else 'not-found' for name, present in receipt_markers.items()},
            scope='NUL-terminated ASCII event markers in the hash-verified package EXE only. '
                  'Not a runtime emission, gate, export retention or field acceptance proof.')
    if snapshot_review is not None:
        result['rtssSnapshotEvidenceV1'] = snapshot_review
    if topology_snapshots is not None:
        result['displayTopologySnapshotEvidenceV1'] = topology_snapshot_evidence(
            topology_snapshots, topology_local_window, topology_action_window)
        if 'displayTopologyLocalWindowV1' in result:
            result['displayTopologyReceiptSnapshotBoundaryV1'] = topology_receipt_snapshot_boundary(
                result['displayTopologyLocalWindowV1'], result['displayTopologySnapshotEvidenceV1'])
    if 'displayTopologyLocalWindowV1' in result:
        view = result['displayTopologyLocalWindowV1']
        view['nextEvidenceDecisionV1'] = topology_collection_decision(
            view, result.get('displayTopologyReceiptSnapshotBoundaryV1'))
    return result


def virtual_pair_optimization_review(report):
    blockers = []
    low_frequency_comparison = None
    checks = report.get('virtualPairWindowChecksV1')
    observations = report.get('virtualPairPeriodicObservationsV1')
    if report['state'] != 'candidate-pair':
        blockers.append('package-or-export-pair-not-admitted')
    running_gate = report.get('runningBuildGateV1')
    if running_gate is None:
        blockers.append('running-build-verification-not-requested')
    else:
        for label in ('off', 'on'):
            if running_gate.get(f'{label}SameWriterMarkerMatches') is not True:
                blockers.append(f'{label}:running-build-not-verified')
    if checks is None:
        blockers.append('virtual-local-windows-not-supplied')
    else:
        blockers.extend(checks['warnings'])
    # UTC action windows feed the InputHost/Fan scans and can warn even if
    # the local virtual-wall windows look equal and non-overlapping.
    action_comparison = report.get('retainedPairActionWindowsV1', {}).get('comparison', {})
    blockers.extend(action_comparison.get('warnings', ()))
    if observations is not None:
        blockers.extend(observations['warnings'])
        event_names = {}
        for label in ('off', 'on'):
            arm = observations[label]
            if arm['retainedCoverageState'] != 'selected-volumes-readable-history-unproven':
                blockers.append(f"{label}:{arm['retainedCoverageState']}")
            low_frequency = arm['lowFrequencyWindowReviewV1']
            if not low_frequency['boundFailureOrTransitionObserved']:
                blockers.append(f'{label}:no-bound-low-frequency-rows')
            if low_frequency['uncertainOriginalRowsReported']:
                blockers.append(f'{label}:uncertain-low-frequency-rows')
            if low_frequency['placementV1']['memberGroupLimitOmissions']:
                blockers.append(f'{label}:low-frequency-event-index-incomplete')
            event_names[label] = {row['event'] for row in low_frequency['placementV1']['events']
                                  if row['event'] is not None and row['placement'] != 'observed-only-in-periodic-lane'}
            for member in arm['members']:
                blockers.extend(f"{label}:{member['member']}:{warning}" for warning in member['laneWarnings'])
                blockers.extend(f"{label}:{member['member']}:writer-boundary-{warning['state']}"
                                for warning in member['writerBoundaryWarnings'])
            blockers.extend(f"{label}:{warning['member']}:{warning['kind']}"
                            for warning in arm['bufferReview']['warnings'])
        if not any(member['lane'] == 'periodic' and member['member'].startswith('virtual-gamepad-samples.log')
                   and member['observedInWindowRows'] for member in observations['on']['members']):
            blockers.append('on:no-bound-periodic-rows-in-periodic-lane')
        off_events, on_events = event_names['off'], event_names['on']
        shared = off_events & on_events
        state = ('shared-labels-observed' if shared else 'disjoint-observed-labels' if off_events and on_events
                 else 'named-event-lane-evidence-not-available-on-both-sides')
        if state == 'disjoint-observed-labels':
            blockers.append('no-shared-named-low-frequency-event-lane-evidence')
        elif not shared and all(observations[label]['lowFrequencyWindowReviewV1']['boundFailureOrTransitionObserved']
                                for label in ('off', 'on')):
            blockers.append('named-low-frequency-event-lane-evidence-incomplete')
        low_frequency_comparison = dict(
            state=state, sharedEventLabels=sorted(shared),
            offOnlyEventLabels=sorted(off_events - on_events), onOnlyEventLabels=sorted(on_events - off_events),
            scope='Visible named low-frequency groups in the retained event lane only. Matching names are not '
                  'matching outcomes or operations, and unobserved labels do not prove absence.')
    return dict(state='resolve-evidence-gaps' if blockers else 'manual-field-review-required',
                blockers=blockers,
                lowFrequencyEventLaneComparisonV1=low_frequency_comparison,
                manualReview=['same-device-and-comparable-workload', 'independent-low-frequency-action-results',
                              'retention-pressure-and-savings-measurement'],
                scope='Virtual lanes only. Both arms require the package marker from their export writer to clear '
                      'this review; unverified pairs may still have diagnostic comparisons. '
                      'Export copy and buffer observations are not attributed to the action window. '
                      'A clear checklist does not establish complete history, '
                      'justify a sampling or encoding change, or substitute for field acceptance.')


def fan_startup_pair_evidence(report):
    """Keep the Fan startup/low-lane checks separate from generic pair admission."""
    blockers, arms = [], {}
    if report['state'] != 'candidate-pair':
        blockers.append('package-or-export-pair-not-admitted')
    windows = report.get('retainedPairActionWindowsV1')
    if windows is None:
        blockers.append('fan-operator-action-windows-not-reviewed')
    else:
        blockers.extend(windows['comparison']['warnings'])
    running_gate = report.get('runningBuildGateV1') or {}
    lanes = report.get('retainedLaneEvidenceV1') or {}
    for label in ('off', 'on'):
        if running_gate.get(f'{label}SameWriterMarkerMatches') is not True:
            blockers.append(f'{label}:native-running-build-not-verified')
        native = report['fanExportReadingsV1'][label]['state']
        flag = report['fanHostFlagExportReadingsV1'][label]['state']
        # Export-time observations only: neither of these reads the Host's live gate.
        flag_label = {'missing': 'off', 'empty': 'off', 'legacy-one': 'on', 'enabled-token': 'on'}.get(flag)
        if native != label:
            blockers.append(f'{label}:native-fan-export-reading-not-matched')
        if flag_label != label:
            blockers.append(f'{label}:fan-host-flag-export-reading-not-matched')
        disk = {name: row['state'] for name, row in report['fanPayloadDiskComparisonV1'][label].items()}
        for name, state in disk.items():
            if state != 'matches':
                blockers.append(f'{label}:{name}:disk-payload-{state}')
        clock = (windows or {}).get(label, {}).get('deviceLocalExportClockV1')
        if clock is not None and (clock['state'] == 'window-start-after-export-stamp' or
                                  clock['endState'] == 'window-end-beyond-export-stamp-second'):
            blockers.append(f'{label}:fan-action-window-conflicts-with-export-stamp')
        lane = lanes.get(label, {})
        identities = lane.get('fanHostInstanceIdentityV1', {})
        if identities.get('packageReceiptReferenceV1', {}).get('state') != 'receipt-reference':
            blockers.append(f'{label}:host-startup-reference-not-qualified')
        lookup = {(x['processId'], x['hostInstanceId']): x for x in identities.get('groups', ())}
        observed = set()
        for member in lane.get('members', ()):
            view = member.get('fanHostReceiptWindowV1', {})
            observed.update((x['processId'], x['hostInstanceId']) for x in view.get('inWindowByInstance', ()))
            if view.get('inWindowRowsBeyondInstanceLimit'):
                blockers.append(f"{label}:in-window-instance-limit:{member['member']}")
        if not observed:
            blockers.append(f'{label}:no-qualified-host-instance-observed-in-window')
        summaries = []
        for pid, instance in sorted(observed):
            group = lookup.get((pid, instance), {})
            all_lanes = group.get('packageReceiptMvidCheck', 'instance-not-in-identity-view')
            low = group.get('lowFrequencyStartupMvidV1', {}).get('state', 'instance-not-in-identity-view')
            summaries.append(dict(processId=pid, hostInstanceId=instance, retainedStartupState=all_lanes,
                                  faultLedgerStartupState=low))
        if any(x['retainedStartupState'] != 'matches-receipt-reference' for x in summaries):
            blockers.append(f'{label}:observed-host-startup-identity-not-matched')
        if any(x['faultLedgerStartupState'] != 'matches-receipt-reference' for x in summaries):
            blockers.append(f'{label}:observed-host-fault-ledger-startup-not-matched')
        arms[label] = dict(nativeFanExportReading=native, flagFileExportReading=flag,
                           diskPayloadStates=disk, deviceLocalExportClockV1=clock,
                           retainedInstancesObservedInWindow=summaries)
    return dict(state='fan-startup-review-required' if blockers else 'retained-fan-startup-checklist-clear',
                blockers=blockers, arms=arms, optimizationJustified=False, continuousGateProven=False,
                scope='Separate arm checks only. The Host instance occurs in the operator window; its startup row need not. '
                      'No workload equivalence, continuous gate, complete retention, field acceptance, or cost inference.')


def check_pair(package, receipt, high_off, high_on, *, include_retained_lanes=False,
               off_action_window=None, on_action_window=None, off_virtual_local_window=None, on_virtual_local_window=None,
               action_windows_with_offsets=None, require_running_build=False):
    has_windows = off_action_window is not None or on_action_window is not None
    if has_windows and (not include_retained_lanes or off_action_window is None or on_action_window is None):
        raise ValueError('pair action windows require both arm windows and --retained-lane-evidence')
    if action_windows_with_offsets is not None and (
            not has_windows or tuple(parse_cost_capture_window(*bounds) for bounds in action_windows_with_offsets)
            != (off_action_window, on_action_window)):
        raise ValueError('reported action bounds must match the normalized action windows')
    if ((off_virtual_local_window is not None or on_virtual_local_window is not None) and
            (not include_retained_lanes or off_virtual_local_window is None or on_virtual_local_window is None)):
        raise ValueError('pair virtual local windows require both arm windows and --retained-lane-evidence')
    package_sha, native, marker, marker_reference, _ = checked_high_frequency_package(
        package, receipt, require_running_build)
    off, on = (log_identity(path, native, expected_running_marker=marker) for path in (high_off, high_on))
    matching = all(row['state'] == 'matching-export-time-disk-exe' for row in (off, on))
    duplicate = bool(off.get('zipSha256')) and off.get('zipSha256') == on.get('zipSha256')
    key = ('writerPid', 'writerProcessCreation100ns', 'exportOperationId')
    repeated_operation = matching and all(off[field] == on[field] for field in key)
    timeline_compatible = [qualify_win5_arm(row, label) for row, label in ((off, 'off'), (on, 'on'))]
    settings_match = all(row['exportVirtualDetailLabelCheck'] == 'matches-label' for row in (off, on))
    timeline_consistent = all(timeline_compatible)
    model_comparison = compare_reported_models(off, on)
    admitted = (matching and settings_match and timeline_consistent and not (duplicate or repeated_operation) and
                model_comparison['state'] != 'reported-model-conflict' and
                (not require_running_build or all(map(running_marker_gate, (off, on)))))
    result = dict(schemaVersion=3, state='candidate-pair' if admitted else 'not-admitted',
                packageSha256=package_sha, expectedNativeSha256=native, sameZipBytes=duplicate,
                sameReportedExportOperation=repeated_operation, timelineCompatibleWithAdmission=timeline_consistent,
                labeledHighOff=off, labeledHighOn=on, reportedModelComparisonV1=model_comparison,
                fanExportReadingsV1=dict(off=off.get('exportFanDiagnosticV1', dict(state='manifest-unavailable')),
                                         on=on.get('exportFanDiagnosticV1', dict(state='manifest-unavailable')),
                                         scope='Native export-time Fan API readings only; non-atomic, not Fan Host flag reads or interval evidence.'),
                fanHostFlagExportReadingsV1=dict(off=off.get('exportFanHostFlagV1', dict(state='manifest-unavailable')),
                                                on=on.get('exportFanHostFlagV1', dict(state='manifest-unavailable'))),
                fanPayloadDiskComparisonV1=dict(off=compare_fan_payload_identity(off, receipt),
                                                on=compare_fan_payload_identity(on, receipt),
                                                scope='Package bytes versus export-time disk observations only; no loaded-module, interval or Fan lane acceptance proof.'),
                scope='Binds reported writer, export-time disk digest and virtual-detail readings to operator labels. Timeline order is recorded order, not absolute time; readings and timeline are non-atomic, and retained history may be incomplete. No proof of loaded code, interval-wide switch state, distinct sessions, or lane acceptance.')
    if marker_reference is not None:
        result['runningBuildGateV1'] = dict(packageReference=marker_reference,
                                            offSameWriterMarkerMatches=running_marker_gate(off),
                                            onSameWriterMarkerMatches=running_marker_gate(on))
    if off_virtual_local_window is not None:
        gate = result['virtualGateLocalWindowV1'] = dict(
            off=virtual_gate_window_evidence(off, off_virtual_local_window, 'off', admitted),
            on=virtual_gate_window_evidence(on, on_virtual_local_window, 'on', admitted))
        windows = (('off', off_virtual_local_window), ('on', on_virtual_local_window))
        stamp_checks = {label: export_local_window_check(export, window)
                        for (label, window), export in zip(windows, (off, on))}
        durations = {label: (upper - lower) // timedelta(milliseconds=1)
                     for label, (lower, upper) in windows}
        same_duration = durations['off'] == durations['on']
        issues = [] if same_duration else ['different-wall-clock-durations']
        alignment = None
        if action_windows_with_offsets is not None:
            alignment = {}
            for (label, window), bounds in zip(windows, action_windows_with_offsets, strict=True):
                stamps = tuple(datetime.fromisoformat(bound) for bound in bounds)
                matches = tuple(stamp.replace(tzinfo=None) for stamp in stamps) == window
                fixed_offset = stamps[0].utcoffset() == stamps[1].utcoffset()
                alignment[label] = dict(actionBoundsWithOffsets=bounds, sameWallBounds=matches,
                                        sameOffsetWithinArm=fixed_offset)
                if not matches:
                    issues.append(f'{label}:action-and-virtual-wall-bounds-differ')
                if not fixed_offset:
                    issues.append(f'{label}:action-offset-changed-within-window')
        same_writer = matching and all(off[field] == on[field] for field in key[:2])
        local_overlap_ms = None
        if same_writer:
            overlap = min(off_virtual_local_window[1], on_virtual_local_window[1]) - max(
                off_virtual_local_window[0], on_virtual_local_window[0])
            local_overlap_ms = max(0, overlap // timedelta(milliseconds=1))
            if local_overlap_ms:
                issues.append('overlapping-local-windows-same-reported-writer')
        for label, _ in windows:
            if gate[label]['state'] != 'consistent-retained-timeline':
                issues.append(f"{label}:{gate[label]['state']}")
            if stamp_checks[label]['state'] == 'window-start-after-export-stamp':
                issues.append(f'{label}:window-start-after-export-stamp')
            elif stamp_checks[label]['endState'] == 'window-end-beyond-export-stamp-second':
                issues.append(f'{label}:window-end-beyond-export-stamp-second')
        result['virtualPairWindowChecksV1'] = dict(
            state='diagnostic-only-not-admitted' if not admitted else
                  'review-required' if issues else 'no-duration-or-timeline-warning',
            durationMs=durations, sameReportedWriterOverlapMs=local_overlap_ms, warnings=issues,
            exportLocalWindowChecksV1=stamp_checks,
            **({'actionWindowAlignmentV1': alignment} if alignment is not None else {}),
            scope='Reported local stamp, wall-clock bounds and retained gate timeline only. No comparable workload, '
                  'window coverage, event rate or sampling change inferred.')
    if include_retained_lanes and admitted:
        off_lanes = retained_lane_evidence(high_off, off['zipSha256'], cost_capture_window=off_action_window,
                                           fan_receipt_window=off_action_window, virtual_local_window=off_virtual_local_window)
        on_lanes = retained_lane_evidence(high_on, on['zipSha256'], cost_capture_window=on_action_window,
                                          fan_receipt_window=on_action_window, virtual_local_window=on_virtual_local_window)
        for lanes in (off_lanes, on_lanes):
            annotate_fan_startup_package_reference(lanes, receipt)
        result['retainedLaneEvidenceV1'] = dict(
            off=off_lanes, on=on_lanes,
            scope='Selected retained root members only; active and numbered rotations stay separate. Retained samples '
                  'may precede the export-time gate state. Missing/partial members and absent receipts do not prove '
                  'the absence of an event. No automatic field acceptance or CPU inference.')
        result['retainedPairMemberComparisonV1'] = retained_pair_member_comparison(off_lanes, on_lanes)
        frame_present = any(m['member'].startswith('virtual-gamepad-frames.log') and m['state'] != 'missing-member'
                            for arm in (off_lanes,on_lanes) for m in arm['members'])
        gyro_members=tuple(base for base in ('gyro-motion-samples.log','gyro-motion.log')
                           if any(m['member'] in (base,base+'.1') and m['state']!='missing-member'
                                  for arm in (off_lanes,on_lanes) for m in arm['members']))
        result['retainedPairDeltaV1'] = retained_pair_delta(high_off, high_on, off, on,
            include_frames=frame_present,gyro_members=gyro_members,
            include_decky=any(arm['exportMemberInventorySourcesV1'].get('deckyDirectoryCandidateV1')
                              for arm in (off_lanes,on_lanes)))
        result['retainedPairDeltaV1']['virtualRotationSnapshotsV1'] = retained_rotation_snapshot_comparison(
            result['retainedPairDeltaV1'], dict(off=off_lanes, on=on_lanes))
        if off_virtual_local_window is not None:
            result['virtualPairPeriodicObservationsV1'] = virtual_periodic_observations(off=off_lanes, on=on_lanes)
        if has_windows:
            result['retainedPairActionWindowsV1'] = dict(
                **{label: dict(zipSha256=row['zipSha256'], startUtcEpochMs=start, endUtcEpochMsExclusive=end)
                   for label, row, (start, end) in (('off', off, off_action_window), ('on', on, on_action_window))},
                comparison=action_window_comparison(off_action_window, on_action_window),
                scope='Operator-supplied per-arm bounds applied separately to InputHost capture points and Fan receipt times. '
                      'No clock calibration, matching scenario, continuous coverage, event rate or savings inferred. '
                      'Top-level member comparisons and deltas are still whole-retention views.')
            if action_windows_with_offsets is not None:
                for label, export, bounds in zip(('off','on'), (off,on), action_windows_with_offsets, strict=True):
                    stamps = tuple(datetime.fromisoformat(bound) for bound in bounds)
                    if stamps[0].utcoffset() == stamps[1].utcoffset():
                        result['retainedPairActionWindowsV1'][label]['deviceLocalExportClockV1'] = export_local_window_check(
                            export, tuple(stamp.replace(tzinfo=None) for stamp in stamps))
    if include_retained_lanes:
        result['virtualPairOptimizationReviewV1'] = virtual_pair_optimization_review(result)
        if 'expectedFanHostMvidGuidBytesHexV1' in receipt:
            result['fanStartupPairEvidenceV1'] = fan_startup_pair_evidence(result)
    return result


def cold_return_adaptation_matches(members):
    native, adaptation = {}, {}
    for member in members:
        if member['member'] in ('native-lifecycle.log', 'native-lifecycle.log.1'):
            bank, section = native, 'coldReturnRequestVolumeV1'
        elif member['member'] == 'virtual-adaptation.log':
            bank, section = adaptation, 'adaptationColdReturnVolumeV1'
        else:
            continue
        for group in member.get(section, {}).get('groups', []):
            key = tuple(group[k] for k in ('pid', 'creation100ns', 'requestId', 'powerGeneration'))
            bank.setdefault(key, []).append({k: v for k, v in group.items() if k not in (
                'pid', 'creation100ns', 'requestId', 'powerGeneration')})
    return dict(matches=[dict(pid=pid, creation100ns=birth, requestId=request, powerGeneration=power,
                              native=native[pid, birth, request, power],
                              adaptation=adaptation[pid, birth, request, power])
                         for pid, birth, request, power in sorted(native.keys() & adaptation.keys())],
                scope='Exact reported process and operation fields in selected retained members; no event ordering, '
                      'completeness, physical return, or game input proven. Recovery service is not joined to a request.')


def recovery_collection_decision(review, *, running_build_checked=True):
    """Route the retained service window without joining separate recovery episodes."""
    decisions = {'restart-skipped-intentional-exit','restart-attempt','restart-result',
                 'recovery-blocked-state-unavailable','recovery-cancelled-lifecycle-settled',
                 'recovery-termination-deferred','recovery-restart-blocked-owner',
                 'recovery-restart-blocked-process-alive','recovery-restart-owner-timeout'}
    authorization = {'recovery-ui-stall-confirmed','recovery-restart-allowed'}
    started = 'recovery-restart-started'
    deferred = 'recovery-deferred-lifecycle'
    events, probe_states, by_target = {}, {}, {}
    unresolved = 0
    members = review.get('serviceMembersV1')
    indexes = ((m['indexedReceipts'] for m in members) if members is not None else (review.get('indexedReceipts'),))
    for group in (g for index in indexes if index for g in index['groups']):
        event = group['event']
        if event not in decisions | authorization and event not in (started, deferred, 'exit-intent-probe'):
            continue
        if group['windowRelation'] == 'local-time-unqualified':
            unresolved += group['rows']
        if group['windowRelation'] != 'in-window':
            continue
        key = group.get('exitIntentProbeState', 'unreported') if event == 'exit-intent-probe' else event
        counts = probe_states if event == 'exit-intent-probe' else events
        counts[key] = counts.get(key, 0) + group['rows']
        target = group.get('targetIdentity', 'target-not-reported')
        bucket = by_target.setdefault(target, dict(decisionRows={}, exitIntentProbeRows={}))
        counts = bucket['exitIntentProbeRows' if event == 'exit-intent-probe' else 'decisionRows']
        counts[key] = counts.get(key, 0) + group['rows']
    foreign_targets = {'target-other-pid', 'target-same-pid-other-birth'}
    exact_events = by_target.get('target-is-export-writer', {}).get('decisionRows', {})
    # Use unqualified rows only as independent diagnostic leads when no exact-target decision is retained.
    relevant_events = set(exact_events) or {event for target, bucket in by_target.items() if target not in foreign_targets
                                          for event in bucket['decisionRows']}
    base = dict(highFrequency='keep-off', restartOutcomeProven=False, inWindowDecisionRowsV1=events,
                inWindowExitIntentProbeRowsV1=probe_states, decisionOrProbeRowsWithUnqualifiedTimeV1=unresolved,
                inWindowReceiptsByTargetIdentityV1=by_target,
                scope='Counts of retained rows across selected service members, including possible rotation copies; '
                      'not distinct events, a paired probe/skip/attempt/result, or a target instance verdict.')
    coverages = [m['coverage'] for m in members] if members is not None else [review['serviceCoverage']]
    clock = review['exportClock']
    if review['qualification'] != 'candidate-only' or not running_build_checked:
        state = 'collect-qualified-recovery-build'
    elif (review.get('recoveryReceiptMemberCoverageV1', {}).get('omittedExtraMemberCount') or
          not any(c['state'] == 'measured-retained-member' for c in coverages) or
          any(c['coverageWarnings'] for c in coverages) or
          clock['state'] == 'window-start-after-export-stamp' or clock['endState'] == 'window-end-beyond-export-stamp-second'):
        state = 'resolve-low-frequency-service-window-coverage'
    elif unresolved:
        state = 'resolve-low-frequency-recovery-receipt-timestamps'
    elif not relevant_events and any(by_target.get(target, {}).get('decisionRows') for target in foreign_targets):
        state = 'review-other-target-recovery-receipts-without-export-writer-decision'
    elif 'restart-skipped-intentional-exit' in relevant_events:
        state = ('review-separate-low-frequency-skip-and-restart-receipts' if
                 {'restart-attempt','restart-result',started} & relevant_events
                 else 'review-existing-low-frequency-intentional-skip')
    elif (decisions | {started}) & relevant_events:
        state = 'review-existing-low-frequency-restart-chain'
    elif authorization & relevant_events:
        state = 'review-low-frequency-recovery-authorization-without-attempt-or-start'
    elif deferred in relevant_events:
        state = 'review-low-frequency-recovery-lifecycle-deferral'
    else:
        state = 'collect-missing-low-frequency-recovery-decision-and-target'
    return dict(base, state=state)


def check_recovery_field(package, receipt, field_zip, *, include_retained_lanes=False, require_running_build=False,
                         recovery_local_window=None):
    if recovery_local_window is not None and not include_retained_lanes:
        raise ValueError('recovery local window requires retained lane evidence')
    package_sha, native, marker, reference, _ = checked_high_frequency_package(
        package, receipt, require_running_build, require_recovery=True)
    export = log_identity(field_zip, native, expected_running_marker=marker)
    eligible = (export['state'] == 'matching-export-time-disk-exe' and
                (not require_running_build or running_marker_gate(export)))
    model = export.get('exportModelV1', {})
    if model.get('state') == 'reported-model' and model['fields']['deviceClass'].casefold() != 'handheldcompanion.devices.gpdwin4':
        eligible = False
        model_check = 'reported-device-class-not-win4'
    else:
        model_check = 'reports-win4' if model.get('state') == 'reported-model' else 'device-class-unverified'
    result = dict(schemaVersion=1, state='candidate-recovery-export' if eligible else 'not-admitted',
                  packageSha256=package_sha, expectedNativeSha256=native, fieldExport=export, modelCheck=model_check,
                  scope='Package Recovery digest and field marker verified; the export reports the disk Native digest. '
                        'This does not identify the loaded service or prove request completion or physical return. '
                        'Target buckets compare to the export writer only; another target is not automatically the prior YMCC instance.')
    if require_running_build:
        result['runningNativePackageReferenceV1'] = reference
        result['runningNativeRequiredV1'] = True
        result['scope'] += ' Strict mode also requires the same export writer running Native marker.'
    if eligible or (include_retained_lanes and 'manifestSha256' in export and export['state'] != 'unreadable'):
        lanes = retained_lane_evidence(field_zip, export['zipSha256'], include_cold_return_identity=True,
                                       recovery_local_window=recovery_local_window)
        if recovery_local_window is not None:
            rotation_coverage = lanes['recoveryReceiptMemberCoverageV1']
            service_names = (*FIELD_RECOVERY_MEMBERS, *rotation_coverage['selectedExtraMembers'])
            service_members = {member['member']: member for member in lanes['members']
                               if member['member'] in service_names}
            indexed = [dict(member=name, coverage=receipt_member_coverage(service_members[name]),
                            indexedReceipts=service_members[name].get('recoveryLocalWindowV1'))
                       for name in service_names]
            result['recoveryWindowReviewV1'] = dict(
                qualification='candidate-only' if eligible else 'diagnostic-only-not-admitted',
                exportClock=export_local_window_check(export,recovery_local_window),
                serviceCoverage=indexed[0]['coverage'], indexedReceipts=indexed[0]['indexedReceipts'],
                serviceMembersV1=indexed,
                recoveryReceiptMemberCoverageV1=rotation_coverage,
                scope='Independent low-frequency boundary observations only, not linked operator actions or restart proof.')
            result['recoveryWindowReviewV1']['nextEvidenceDecisionV1'] = recovery_collection_decision(
                result['recoveryWindowReviewV1'], running_build_checked=require_running_build)
        result['retainedLaneEvidenceV1'] = lanes
        result['retainedLaneQualification'] = 'candidate-only' if eligible else 'diagnostic-only-not-admitted'
        result['reportedColdReturnAdaptationMatchesV1'] = cold_return_adaptation_matches(lanes['members'])
        native_identities, target_identities = {}, {}
        measured_service_names = (*FIELD_RECOVERY_MEMBERS,
                                  *lanes.get('recoveryReceiptMemberCoverageV1', {}).get('selectedExtraMembers', ()))
        for member in lanes['members']:
            is_service = member['member'] in measured_service_names
            if not member['member'].startswith('native-lifecycle.log') and not is_service:
                continue
            bank = target_identities if is_service else native_identities
            for group in member.get('coldReturnProcessIdentityEvidenceV1', {}).get('groups', []):
                bank.setdefault((group['pid'], group['creation100ns']), []).append(group['example'])
        result['exactRecoveryTargetToNativeWriterV1'] = dict(
            matches=[dict(pid=pid, creation100ns=birth, nativeExamples=native_identities[pid, birth],
                          recoveryExamples=target_identities[pid, birth])
                     for pid, birth in sorted(native_identities.keys() & target_identities.keys())],
            scope='Reported process identity only; no event ordering, request join, completeness or physical result proof.')
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('package', 'receipt'):
        parser.add_argument('--' + name, required=True, type=Path)
    for name in ('high-off', 'high-on', 'win4-recovery'):
        parser.add_argument('--' + name, type=Path)
    parser.add_argument('--win5-single', action='store_true', help='preflight one Win5 export without pair admission')
    parser.add_argument('--require-running-build', action='store_true',
                        help='also require the exact running Native reference on labeled Win5 and Win4 Recovery exports')
    parser.add_argument('--win5-low-frequency', type=Path, metavar='FIELD_ZIP',
                        help='one topology or RTSS receipt window, no high label, require exact running marker')
    parser.add_argument('--recovery-local-window', nargs=2, metavar=('FROM', 'TO'),
                        help='Win4 only: half-open local millisecond window for retained Recovery service decisions')
    parser.add_argument('--retained-lane-evidence', action='store_true',
                        help='project selected retained logs of an admitted pair or inspectable single export')
    parser.add_argument('--tdp-resume-evidence', action='store_true',
                        help='include retained TDP resume receipts in a Win5 single export review')
    parser.add_argument('--tdp-resume-local-window', nargs=2, metavar=('FROM', 'TO'),
                        help='device wall-clock bounds for TDP resume rows (milliseconds, no offset)')
    parser.add_argument('--foreground-local-window', nargs=2, metavar=('FROM', 'TO'),
                        help='device wall-clock bounds for retained native foreground isolation receipts')
    parser.add_argument('--cost-capture-from', help='inclusive ISO timestamp with offset for single-export InputHost review')
    parser.add_argument('--cost-capture-to', help='exclusive ISO timestamp with offset for single-export InputHost review')
    parser.add_argument('--fan-receipt-from', help='inclusive ISO timestamp with offset for single-export Fan Host review')
    parser.add_argument('--fan-receipt-to', help='exclusive ISO timestamp with offset for single-export Fan Host review')
    for arm in ('off', 'on'):
        parser.add_argument('--' + arm + '-action-window', nargs=2, metavar=('FROM', 'TO'),
                            help='ISO bounds with offsets for that pair arm, inclusive FROM and exclusive TO')
    for prefix in ('', 'off-', 'on-'):
        parser.add_argument('--' + prefix + 'virtual-local-window', nargs=2, metavar=('FROM', 'TO'),
                            help='device wall-clock bounds (milliseconds, no offset) for virtual periodic rows')
    parser.add_argument('--topology-local-window', nargs=2, metavar=('FROM', 'TO'),
                        help='single-export device wall-clock bounds for retained display topology receipts')
    parser.add_argument('--topology-expected-mode', choices=TOPOLOGY_REQUEST_MODES,
                        help='compare the operator-recorded mode to one qualified topology receipt')
    parser.add_argument('--topology-snapshots', nargs=2, type=Path, metavar=('BEFORE', 'AFTER'),
                        help='compare original display snapshot JSON files independently of the retained receipt')
    parser.add_argument('--topology-action-window', nargs=2, metavar=('FROM', 'TO'),
                        help='operator-recorded topology action bounds with UTC offsets, alongside snapshot files')
    parser.add_argument('--rtss-local-window', nargs=2, metavar=('FROM', 'TO'),
                        help='single-export device wall-clock bounds for retained RTSS stop receipts')
    parser.add_argument('--rtss-observed-target', nargs=2, metavar=('PID', 'CREATION_FILETIME'),
                        help='independently observed RTSS process identity to compare with the retained handler target list')
    parser.add_argument('--rtss-observed-after', nargs=2, metavar=('PID', 'CREATION_FILETIME'),
                        help='independently observed RTSS process identity after the action')
    parser.add_argument('--rtss-snapshots', nargs=2, type=Path, metavar=('BEFORE', 'AFTER'),
                        help='compare a pair of original RTSS field snapshot JSON files')
    parser.add_argument('--rtss-action-window', nargs=2, metavar=('FROM', 'TO'),
                        help='operator-recorded RTSS action bounds with UTC offsets, alongside snapshot files')
    args = parser.parse_args()
    arms = sum(p is not None for p in (args.high_off, args.high_on))
    low_only = args.win5_low_frequency is not None
    if args.require_running_build and low_only:
        parser.error('--win5-low-frequency already requires the running build')
    if low_only:
        if args.win4_recovery is not None or arms or args.win5_single:
            parser.error('--win5-low-frequency is separate from pair/single arms and Win4 recovery')
    elif (args.win4_recovery is not None and (arms or args.win5_single) or
          args.win4_recovery is None and arms != (1 if args.win5_single else 2)):
        parser.error('use --win4-recovery alone, both --high-off and --high-on, --win5-single with one arm, or --win5-low-frequency')
    try:
        def optional_window(start, end):
            if start is None and end is None:
                return None
            if not (args.win5_single and args.retained_lane_evidence and start and end):
                raise ValueError('both time bounds require --win5-single and --retained-lane-evidence')
            return parse_cost_capture_window(start, end)

        recovery_local_window = None
        if args.recovery_local_window is not None:
            if args.win4_recovery is None or not args.retained_lane_evidence:
                raise ValueError('--recovery-local-window requires --win4-recovery and --retained-lane-evidence')
            recovery_local_window = parse_device_local_window(*args.recovery_local_window)
        cost_capture_window = optional_window(args.cost_capture_from, args.cost_capture_to)
        fan_receipt_window = optional_window(args.fan_receipt_from, args.fan_receipt_to)
        off_action_window = on_action_window = None
        if args.off_action_window or args.on_action_window:
            if not (arms == 2 and not args.win5_single and args.retained_lane_evidence and
                    args.off_action_window and args.on_action_window):
                raise ValueError('pair action windows require both arm windows and --retained-lane-evidence')
            off_action_window = parse_cost_capture_window(*args.off_action_window)
            on_action_window = parse_cost_capture_window(*args.on_action_window)
        virtual_local_window = off_virtual_local_window = on_virtual_local_window = None
        if args.virtual_local_window:
            if not (args.win5_single and args.retained_lane_evidence):
                raise ValueError('--virtual-local-window requires --win5-single and --retained-lane-evidence')
            virtual_local_window = parse_device_local_window(*args.virtual_local_window)
        if args.off_virtual_local_window or args.on_virtual_local_window:
            if not (arms == 2 and args.retained_lane_evidence and args.off_virtual_local_window and args.on_virtual_local_window):
                raise ValueError('pair virtual local windows require both arm windows and --retained-lane-evidence')
            off_virtual_local_window = parse_device_local_window(*args.off_virtual_local_window)
            on_virtual_local_window = parse_device_local_window(*args.on_virtual_local_window)
        def optional_local_receipt_window(bounds, option):
            if bounds is None:
                return None
            if not ((args.win5_single or low_only) and args.retained_lane_evidence):
                raise ValueError(f'{option} requires a single export and --retained-lane-evidence')
            return parse_device_local_window(*bounds)

        topology_local_window = optional_local_receipt_window(args.topology_local_window, '--topology-local-window')
        if args.tdp_resume_evidence and not (args.win5_single and args.retained_lane_evidence):
            raise ValueError('--tdp-resume-evidence requires --win5-single and --retained-lane-evidence')
        tdp_local_window = optional_local_receipt_window(args.tdp_resume_local_window, '--tdp-resume-local-window')
        foreground_local_window = optional_local_receipt_window(args.foreground_local_window, '--foreground-local-window')
        if tdp_local_window is not None and not args.tdp_resume_evidence:
            raise ValueError('--tdp-resume-local-window requires --tdp-resume-evidence')
        if args.topology_expected_mode is not None and topology_local_window is None:
            raise ValueError('--topology-expected-mode requires --topology-local-window')
        if args.topology_snapshots is not None and topology_local_window is None:
            raise ValueError('--topology-snapshots requires --topology-local-window')
        if args.topology_action_window is not None and args.topology_snapshots is None:
            raise ValueError('--topology-action-window requires --topology-snapshots')
        rtss_local_window = optional_local_receipt_window(args.rtss_local_window, '--rtss-local-window')
        if args.rtss_observed_target is not None and rtss_local_window is None:
            raise ValueError('--rtss-observed-target requires --rtss-local-window')
        if args.rtss_observed_after is not None and args.rtss_observed_target is None:
            raise ValueError('--rtss-observed-after requires --rtss-observed-target')
        if args.rtss_snapshots is not None and rtss_local_window is None:
            raise ValueError('--rtss-snapshots requires --rtss-local-window')
        if args.rtss_action_window is not None and args.rtss_snapshots is None:
            raise ValueError('--rtss-action-window requires --rtss-snapshots')
        receipt = json.loads(args.receipt.read_bytes())
        if not isinstance(receipt, dict):
            raise ValueError('receipt must be an object')
        if args.win4_recovery is not None:
            report = check_recovery_field(args.package, receipt, args.win4_recovery,
                                          include_retained_lanes=args.retained_lane_evidence,
                                          require_running_build=args.require_running_build,
                                          recovery_local_window=recovery_local_window)
        elif args.win5_single or low_only:
            report = check_win5_single(args.package, receipt, args.win5_low_frequency or args.high_off or args.high_on,
                                       None if low_only else 'off' if args.high_off is not None else 'on',
                                       include_retained_lanes=args.retained_lane_evidence,
                                       cost_capture_window=cost_capture_window, fan_receipt_window=fan_receipt_window,
                                       virtual_local_window=virtual_local_window,
                                       topology_local_window=topology_local_window, rtss_local_window=rtss_local_window,
                                       topology_expected_mode=args.topology_expected_mode,
                                       topology_snapshots=args.topology_snapshots,
                                       topology_action_window=args.topology_action_window,
                                       include_tdp_resume=args.tdp_resume_evidence,
                                       tdp_local_window=tdp_local_window,
                                       foreground_local_window=foreground_local_window,
                                       rtss_observed_target=args.rtss_observed_target,
                                       rtss_observed_after=args.rtss_observed_after, rtss_snapshots=args.rtss_snapshots,
                                       rtss_action_window=args.rtss_action_window,
                                       require_running_build=args.require_running_build)
        else:
            report = check_pair(args.package, receipt, args.high_off, args.high_on,
                                include_retained_lanes=args.retained_lane_evidence,
                                off_action_window=off_action_window, on_action_window=on_action_window,
                                action_windows_with_offsets=(args.off_action_window, args.on_action_window)
                                if off_action_window is not None else None,
                                off_virtual_local_window=off_virtual_local_window, on_virtual_local_window=on_virtual_local_window,
                                require_running_build=args.require_running_build)
    except (ValueError, NotImplementedError) + ZIP_READ_ERRORS as exc:
        parser.error(str(exc))
    print(json.dumps(report, ensure_ascii=True, indent=2))
    return 1 if report['state'] == 'not-admitted' else 0


if __name__ == '__main__':
    raise SystemExit(main())
