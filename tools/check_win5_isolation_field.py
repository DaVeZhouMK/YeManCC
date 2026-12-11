"""Bind one original Win5 field ZIP to its local delivery and a device-local action window."""
import argparse
from datetime import datetime, time
import json
from pathlib import Path
import re
import sys

if __name__ == '__main__':
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from ai_log_reader import evidence_json_loads
from check_log_field_inputs import (NATIVE_BUILD_MARKER, SHA256, ZIP_READ_ERRORS, export_local_window_check, log_identity,
                                    package_identity, virtual_gate_window_evidence)
from log_lane_audit import (FRONTEND_TRACE_ROOT_MEMBER, NATIVE_DETAIL_ROOT_MEMBER, NATIVE_LOW_ROOT_MEMBER,
                            _renderer_delivery_decision_evidence, audit_zip, canonical_log_name, source_policy)
from native_foreground_admission_evidence import LOCAL_STAMP, admission_local_window, local_stamp, receipt_wall_relation


def parse_device_time(value):
    pattern = re.compile(r'(' + LOCAL_STAMP.pattern + r')([+-][0-9]{2}:[0-9]{2})')
    m = pattern.fullmatch(value) if isinstance(value, str) else None
    if not m or m[2] == '-00:00':
        raise ValueError('supply device wall times with a known UTC offset, e.g. +08:00')
    offset = m[2]
    if int(offset[1:3]) > 23 or int(offset[4:]) > 59:
        raise ValueError('invalid UTC offset')
    local = local_stamp(m[1])
    if local is None:
        raise ValueError('invalid device wall time')
    return local, offset


def action_window(start, end):
    (a, ao), (b, bo) = map(parse_device_time, (start, end))
    if ao != bo or a >= b:
        raise ValueError('action window requires one UTC offset and a nonempty half-open interval')
    return a, b, ao


OPERATOR_TIMES = ('baselinePress', 'overlayOpen', 'overlayPress', 'overlayClose', 'returnPress', 'exportRequested')
OPERATOR_RESPONSES = ('baselineGame', 'overlayYmcc', 'overlayGame', 'returnGame')
OPERATOR_SETTINGS = ('ordinaryIsolation', 'virtualController', 'highFrequencyLogs')
OPERATOR_VIRTUAL_TYPES = ('disabled', 'steamdeck', 'dualsense-edge', 'elite')
OPERATOR_TEMPLATE_CLOCK_LABELS = dict(zip(
    ('打开前按键时间', '发出打开动作时间', '浮层打开时按键时间', '发出关闭动作时间', '关闭后按键时间', '按下导出时间'),
    OPERATOR_TIMES, strict=True))


def operator_unjoined_clock_context(note):
    conversion = note.get('conversionV1')
    raw = conversion.get('unjoinedClockLabels') if isinstance(conversion, dict) else None
    if not isinstance(raw, dict):
        return {}
    patterns = {'minute-precision-only': r'[0-9]{2}:[0-9]{2}',
                'missing-device-date-or-offset': r'[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?'}
    kept = {}
    for label, key in OPERATOR_TEMPLATE_CLOCK_LABELS.items():
        item = raw.get(label)
        if note['times'][key] is not None or not isinstance(item, dict):
            continue
        value, reason = item.get('rawLabel'), item.get('reason')
        pattern = patterns.get(reason) if isinstance(reason, str) else None
        if not pattern or not isinstance(value, str) or re.fullmatch(pattern, value) is None:
            continue
        try:
            time.fromisoformat(value)
        except ValueError:
            continue
        kept[key] = dict(rawLabel=value, reason=reason)
    return kept


def load_operator_cycle(path, start, end, offset):
    with path.open('rb') as file:
        raw = file.read(16_385)
    if len(raw) > 16_384:
        raise ValueError('operator cycle note exceeds 16 KiB')

    return validate_operator_cycle(evidence_json_loads(raw), start, end, offset)


def validate_operator_cycle(note, start=None, end=None, offset=None):
    if not isinstance(note, dict) or type(note.get('schemaVersion')) is not int or note['schemaVersion'] != 1:
        raise ValueError('operator cycle note requires schemaVersion=1')
    sha = note.get('fieldZipSha256')
    if not isinstance(sha, str) or not SHA256.fullmatch(sha):
        raise ValueError('operator cycle note requires original fieldZipSha256')
    context = {}
    for key in ('game', 'displayMode'):
        value = note.get(key)
        if not isinstance(value, str) or not 0 < len(value.strip()) <= 160 or not value.isprintable():
            raise ValueError(f'operator cycle requires {key}')
        context[key] = value.strip()
    if 'deviceModel' in note:
        value = note['deviceModel']
        if not isinstance(value, str) or not 0 < len(value.strip()) <= 160 or not value.isprintable():
            raise ValueError('operator deviceModel must be printable text (at most 160 characters)')
        context['reportedDeviceModelV1'] = value.strip()
    button = note.get('testButton')
    if button is not None:
        if not isinstance(button, str) or not 0 < len(button.strip()) <= 160 or not button.isprintable():
            raise ValueError('operator testButton must be printable text (at most 160 characters) or null')
        context['reportedTestButtonV1'] = button.strip()
    other = note.get('otherObservationV1')
    if isinstance(other, dict):
        text, state = other.get('text'), other.get('state')
        if (state in ('retained', 'truncated') and isinstance(text, str) and text.isprintable() and
                text.strip() and len(text) <= 512):
            context['reportedOtherObservationV1'] = dict(state=state, text=text)
    same_game = note.get('sameGameInstance')
    if 'sameGameInstance' not in note or (same_game is not None and type(same_game) is not bool):
        raise ValueError('operator cycle requires boolean or null sameGameInstance')
    groups = dict(times=OPERATOR_TIMES, responses=OPERATOR_RESPONSES, settings=OPERATOR_SETTINGS)
    for name, keys in groups.items():
        if not isinstance(note.get(name), dict) or set(note[name]) != set(keys):
            raise ValueError(f'operator cycle {name} requires exactly: {", ".join(keys)}')
    parsed = [None if note['times'][k] is None else parse_device_time(note['times'][k]) for k in OPERATOR_TIMES]
    times = [value[0] if value is not None else None for value in parsed]
    known = [t for t in times if t is not None]
    if offset is not None and (any(value is not None and value[1] != offset for value in parsed) or
                               any(a > b for a, b in zip(known, known[1:]))):
        raise ValueError('operator cycle local labels must not go backwards and must use the action-window offset')
    if start is not None and (any(t is not None and not start <= t < end for t in times[:-1]) or
                              (times[-1] is not None and times[-1] < end)):
        raise ValueError('action window must contain all reported input actions but exclude the reported export request')
    if any(x not in ('responded', 'no-response', 'unknown') for x in note['responses'].values()):
        raise ValueError('operator responses must be responded, no-response, or unknown')
    if any(x not in ('on', 'off', 'unknown') for x in note['settings'].values()):
        raise ValueError('operator settings must be on, off, or unknown')
    if 'virtualControllerType' in note:
        persona = note['virtualControllerType']
        if persona not in OPERATOR_VIRTUAL_TYPES:
            raise ValueError('operator virtualControllerType must be a current virtual controller type')
        expected_switch = 'off' if persona == 'disabled' else 'on'
        if note['settings']['virtualController'] not in ('unknown', expected_switch):
            raise ValueError('operator virtualControllerType contradicts the reported switch')
        context['reportedVirtualControllerTypeV1'] = persona
    unjoined = operator_unjoined_clock_context(note)
    if unjoined:
        context['reportedUnjoinedClockLabelsV1'] = unjoined
    clock_ties = [[k for k, t in zip(OPERATOR_TIMES, times) if t == stamp]
                  for stamp in dict.fromkeys(known) if known.count(stamp) > 1]
    return dict(fieldZipSha256=sha.lower(), reportedTimes=note['times'], reportedResponses=note['responses'],
                reportedClockTiesV1=clock_ties,
                missingOperatorClockFieldsV1=[key for key, time in zip(OPERATOR_TIMES, times) if time is None],
                reportedSettings=note['settings'], reportedSameGameInstance=same_game,
                scope='operator-reported, not verified hardware or game-input telemetry', **context), dict(zip(OPERATOR_TIMES, times))


def operator_observation(note, times, identity):
    """Keep the operator's observations independent of retained worker evidence."""
    result = dict(state='field-zip-sha-mismatch', scope='operator-reported only; not game-input proof')
    if identity.get('zipSha256') != note['fieldZipSha256']:
        return result
    if identity.get('runningNativeBuildV1', {}).get('state') != 'matching-same-writer-executing-marker':
        return dict(result, state='field-build-unqualified')
    if note['reportedSameGameInstance'] is None:
        return dict(result, state='operator-game-instance-unconfirmed')
    if not note['reportedSameGameInstance']:
        return dict(result, state='operator-reports-game-instance-changed')
    clock = identity.get('exportLocalClockV1', {})
    exported = times['exportRequested']
    if (clock.get('state') == 'reported' and exported is not None and exported.replace(microsecond=0) >
            datetime.fromisoformat(clock['timeLocal'])):
        return dict(result, state='operator-export-request-after-manifest-stamp')
    if note['reportedSettings']['ordinaryIsolation'] != 'on':
        return dict(result, state='ordinary-isolation-not-confirmed-on-by-operator')
    outcome = note['reportedResponses']
    if outcome['baselineGame'] != 'responded':
        return dict(result, state='no-positive-operator-baseline')
    # Unknown in one phase must not erase a different phase's observation.
    # Keep these entries separate from the legacy complete-cycle summary.
    fields = (
        ('overlayYmcc', 'overlayPress', 'no-response', 'ymcc-did-not-respond-in-overlay'),
        ('overlayGame', 'overlayPress', 'responded', 'game-responded-in-overlay'),
        ('returnGame', 'returnPress', 'no-response', 'game-did-not-respond-after-close'),
    )
    rows = [dict(responseField=key, pressField=press, reportedPressLocal=note['reportedTimes'][press],
                 response=outcome[key], symptom=symptom if outcome[key] == expected else None)
            for key, press, expected, symptom in fields]
    result['phaseObservationsV1'] = dict(
        scope='Independent operator observations with a positive reported baseline; unknown is not a negative. '
              'No physical proof or complete-cycle verdict.', rows=rows)
    if 'unknown' in outcome.values():
        return dict(result, state='operator-observation-incomplete')
    return dict(result, state='complete-operator-observations',
                reportedSymptoms=[row['symptom'] for row in rows if row['symptom'] is not None])


def operator_retained_join(times, window):
    """Qualify action anchors separately; absent worker rows do not invalidate them."""
    states = {'linked-retained-edge-in-window': 'anchors-and-worker-retained',
              'worker-decision-not-retained': 'anchors-retained-worker-unobserved'}
    if any(times[key] is None for key in OPERATOR_TIMES):
        return 'operator-clock-incomplete-no-retained-cycle-join'
    state = None if window is None else states.get(window.get('state'))
    if state is None:
        return 'awaiting-qualified-retained-edge'
    if times['overlayOpen'] == times['overlayClose']:
        return 'operator-overlay-clock-interval-collapsed'
    candidate = window['candidate']
    anchors = [local_stamp(candidate[k]) for k in ('anchorTimeLocal', 'overlayTimeLocal')]
    if not all(t is not None and times['overlayOpen'] <= t < times['overlayClose'] for t in anchors):
        return 'retained-anchors-outside-operator-overlay-interval'
    return state


def operator_clock_with_precision(times, reported_times):
    return tuple((key, times[key], 10 ** (6 - len(reported_times[key][:-6].partition('.')[2])))
                 for key in OPERATOR_TIMES)


def operator_receipt_clock(times, window, clock=()):
    """Separate before/after the press inside one qualified overlay cycle."""
    clock = clock or tuple((key, times[key]) for key in OPERATOR_TIMES)

    def compare(value):
        return receipt_wall_relation(local_stamp(value), clock)

    candidate = window['candidate']
    groups = (('workers', 'workerExamplesOmitted'), ('leaseObservations', 'leaseExamplesOmitted'),
              ('leaseStageObservations', 'leaseStageExamplesOmitted'),
              ('returnDiagnosticObservationsV1', 'returnDiagnosticExamplesOmittedV1'))
    return dict(scope='Reported local wall-clock labels only; labels overlapping at reported precision do not establish order. '
                      'Retained examples only, not a continuous state at a press or physical proof.',
                anchors={key: compare(candidate[key]) for key in ('anchorTimeLocal', 'overlayTimeLocal')},
                groups={name: dict(examplesOmitted=candidate.get(cap, 0), examples=[
                    dict(locator=row['locator'], relation=compare(row['reportedTimeLocal']))
                    for row in candidate.get(name, ())]) for name, cap in groups},
                returnDiagnosticCoverageV1=window.get('returnDiagnosticCoverageV1'),
                leaseStageCoverage=window['leaseStageCoverage'])


def virtual_off_reproduction_context(note, counts=None):
    """Separate operator settings from point observations of worker intent."""
    setting = note['reportedSettings']['virtualController']
    counts = counts or {}
    state = ('operator-reported-virtual-on' if setting == 'on' else
             'operator-virtual-setting-unknown' if setting != 'off' else
             'operator-off-but-worker-reported-enabled' if counts.get('enabled') else
             'operator-off-worker-enabled-timing-unresolved' if counts.get('enabledUnordered') else
             'operator-off-and-worker-observed-disabled' if counts.get('disabled') else
             'operator-off-worker-disabled-timing-unresolved' if counts.get('disabledUnordered') else
             'operator-off-worker-setting-unobserved')
    return dict(state=state, operatorReportedSetting=setting,
                retainedWorkerFactsWithinOverlay={key: counts[key] for key in ('enabled', 'disabled') if key in counts},
                retainedWorkerFactsUnorderedAgainstOverlayV1={key: counts[key + 'Unordered']
                    for key in ('enabled', 'disabled') if key + 'Unordered' in counts},
                scope='Worker facts are isolated low-frequency intent evaluations, not actual virtual target state '
                      'or continuous settings coverage.')


def operator_cycle_state(note, times, identity, window):
    observation = operator_observation(note, times, identity)
    if observation['state'] != 'complete-operator-observations':
        return observation['state']
    join = operator_retained_join(times, window)
    return {'anchors-and-worker-retained': 'retained-edge-and-complete-operator-observations',
            'anchors-retained-worker-unobserved': 'retained-anchors-and-complete-operator-observations-worker-unobserved'
            }.get(join, join)


def frontend_drop_power_context(groups, binding_power):
    if type(binding_power) is not int or not 0 < binding_power < 1 << 64:
        return None
    counts = dict(sameReportedPower=0, differentReportedPower=0, unqualifiedPower=0, unindexedPower=0)
    for group in groups:
        powers = group['rowsByReportedPowerGeneration']
        same = powers.get(str(binding_power), 0)
        counts['sameReportedPower'] += same
        counts['differentReportedPower'] += sum(powers.values()) - same
        counts['unqualifiedPower'] += group['rowsWithoutQualifiedPower']
        counts['unindexedPower'] += group['rowsBeyondPowerGroupLimit']
    return dict(isolationPower=str(binding_power), **counts,
                powerFieldScope='reported-frontend-log-envelope-not-action-origin', actionJoinProven=False)


def retained_detail_overlap(presence, windows):
    if presence.get('exportWriterKnown') is not True:
        return []
    open_label, close_label = 'overlayOpen', 'overlayClose'
    order = {key: i for i, key in enumerate(OPERATOR_TIMES)}
    intervals = {'overlay-input-leak': (open_label, close_label),
                 'post-close-input-return': (close_label, 'exportRequested')}

    def could_overlap(label, target):
        start, end = (order[key] for key in intervals[target])
        if label.startswith('same-local-label-as-'):
            keys = label.removeprefix('same-local-label-as-').split('-and-')
            return any(key not in order or start <= order[key] <= end for key in keys)
        if label.startswith('between-'):
            keys = label.removeprefix('between-').split('-and-')
            if len(keys) == 2 and all(key in order for key in keys):
                left, right = map(order.get, keys)
                if left < right:
                    return left < end and start < right
        # Unrecognized labels cannot justify recommending another capture.
        return label not in ('before-' + OPERATOR_TIMES[0], 'after-' + OPERATOR_TIMES[-1])

    retained = []
    for member in presence.get('members', ()):
        if member['lane'] != 'native-detail':
            continue
        counts = member['exportWriterRowsByLocalWindow']
        in_window, undated = counts.get('in-window', 0), counts.get('unqualified-time', 0)
        if not in_window and not undated:
            continue
        phases = member.get('exportWriterInWindowRowsByOperatorClockV1')
        possible = list(windows)
        if not undated and phases is not None and sum(phases.values()) == in_window:
            possible = [target for target in windows if any(n and could_overlap(label, target)
                                                           for label, n in phases.items())]
        retained.append(dict(member=member['member'], archiveEntryOccurrence=member['archiveEntryOccurrence'],
                             inWindowRows=in_window, undatedRows=undated, possibleOverlapWindows=possible))
    return retained


def next_isolation_evidence(report):
    """Recommend a collection boundary; never infer a hardware verdict or change a gate."""
    result = dict(highFrequency='keep-off', changesIsolationPolicy=False, physicalOutcomeProven=False,
                  scope='Decision aid using exact retained receipts and independent operator reports. '
                        'No continuous state or physical verification. A short detail window is optional, not automatic.')
    identity = report['fieldIdentity']
    running_state = identity.get('runningNativeBuildV1', {}).get('state')
    if running_state != 'matching-same-writer-executing-marker':
        identity_state = identity.get('state')
        disk_mismatch = identity.get('diskMismatchRunningContextV1', {})
        if (identity_state == 'native-digest-mismatch' and
                disk_mismatch.get('observation', {}).get('state') == 'matching-same-writer-executing-marker'):
            return dict(result, state='reconcile-export-disk-and-running-build', identityIssue=identity_state)
        if identity_state in ('unreadable', 'archive-changed-during-identity', 'manifest-missing',
                              'manifest-ambiguous', 'manifest-over-budget', 'native-digest-invalid-or-ambiguous'):
            return dict(result, state='verify-original-archive-before-build-decision', identityIssue=identity_state)
        if identity_state == 'matching-digest-writer-unqualified' or running_state in (
                'availability-missing', 'availability-member-ambiguous-or-noncanonical', 'availability-byte-budget-or-empty',
                'availability-unreadable', 'availability-export-operation-unqualified-or-conflict', 'running-build-writer-conflict'):
            return dict(result, state='verify-export-writer-before-build-decision',
                        identityIssue=running_state or identity.get('writerState') or identity_state)
        return dict(result, state='collect-qualified-running-build')
    if report.get('state') == 'archive-or-writer-drift-between-reads':
        return dict(result, state='verify-original-archive-and-writer-before-recapture')
    export_clock = report.get('operatorWindowExportClockV1', {})
    if export_clock.get('state') == 'window-start-after-export-stamp':
        return dict(result, state='reconcile-isolation-window-with-export-clock',
                    clockConflict='window-start-after-export-stamp')
    window = report.get('admissionWindowV1', {})
    if 'indexCoverageV1' in window:
        return dict(result, state='resolve-low-frequency-admission-index-before-recapture',
                    retainedWindowState=window['state'], indexCoverageV1=window['indexCoverageV1'])
    if report.get('archiveReadCoverageComplete') is not True:
        return dict(result, state='resolve-export-window-or-read-coverage')
    if export_clock.get('endState') == 'window-end-beyond-export-stamp-second':
        return dict(result, state='reconcile-isolation-window-with-export-clock',
                    clockConflict='window-end-beyond-export-stamp-second', retainedWindowState=window.get('state'))
    cycle = report.get('operatorCycleV1', {})
    join = cycle.get('retainedOverlayJoinV1')
    joined = join in ('anchors-and-worker-retained', 'anchors-retained-worker-unobserved')
    observations = cycle.get('operatorObservationV1', {}).get('phaseObservationsV1', {}).get('rows', ())
    symptoms = {row['symptom'] for row in observations if row['symptom'] is not None}
    if 'ymcc-did-not-respond-in-overlay' in symptoms:
        dedup = [group for group in report.get('frontendDropWindowV1', {}).get('lowDedupGroupsV1', ())
                 if group['memberLane'] == 'frontend-trace.log' and
                 group['windowRelation'] in ('in-window', 'unqualified-time')]
        if dedup:
            result['overlayLowDedupReviewV1'] = dict(groups=dedup, provesPriorDispatch=False,
                scope='Retained same-writer dedup observations; no attribution to an operator press or prior dispatch.')
        ipc = report.get('gamepadIpcFailureContextV1', {})
        if ipc.get('state') == 'targeted-retained-rows-reviewed':
            low = ipc.get('retainedRowsByLane', {}).get('low', {})
            in_window, unqualified = (low.get(k, 0) for k in ('in-window', 'unqualified-time'))
            if in_window or unqualified:
                missing_main = ipc.get('mainTargetUnavailableRowsByLane', {}).get('low')
                result['overlayLowIpcFailureReviewV1'] = dict(
                    nextCheck='review-existing-low-frequency-gamepad-ipc-failures',
                    retainedInWindowRows=in_window, retainedRowsWithUnqualifiedTime=unqualified,
                    mainTargetUnavailableLowRowsV1=None if missing_main is None else dict(
                        inWindow=missing_main.get('in-window', 0),
                        unqualifiedTime=missing_main.get('unqualified-time', 0)),
                    witnesses=[w for w in ipc.get('witnesses', ()) if w['lane'] == 'low' and
                               w['windowRelation'] in ('in-window', 'unqualified-time')],
                    lowMainTargetUnavailableWitnessesV1=ipc.get('lowMainTargetUnavailableWitnessesV1', []),
                    provesOperatorPressOrTargetFailure=False,
                    scope='Same export writer; retained low-lane rows only. Unqualified time may be outside the window. '
                          'No operator press, overlay-cycle or all-target attribution.')
            rejected = ipc.get('rejectedRowsByLaneAndWindowV1', {}).get('low', {})
            relevant = {relation: rejected[relation] for relation in ('in-window', 'unqualified-time')
                        if rejected.get(relation)}
            if relevant:
                result['overlayLowIpcRejectedReviewV1'] = dict(
                    nextCheck='review-low-frequency-gamepad-ipc-row-format',
                    rowsByWindowRelation=relevant, rawRowSamplesV1=ipc.get('lowRejectedRowSamplesV1', []),
                    provesTargetFailure=False,
                    scope='Same export writer and reported event name. Rejected shapes are not failure '
                          'witnesses. Unqualified time may be outside the window.')
    if not joined and 'ymcc-did-not-respond-in-overlay' in symptoms:
        drop_window = report.get('frontendDropWindowV1', {})
        groups = {key: [group for group in drop_window.get(key, ())
                        if group['memberLane'] == 'frontend-trace.log' and
                        group['windowRelation'] in ('in-window', 'unqualified-time')]
                  for key in ('groups', 'unlinkedGroupsV1')}
        if any(groups.values()) or report.get('frontendLowParseWarningsV1'):
            result['unjoinedFrontendLowDropReviewV1'] = dict(
                retainedRowsByLinkState={
                    'valid-link': sum(group['rows'] for group in groups['groups']),
                    'no-qualified-link': sum(group['rows'] for group in groups['unlinkedGroupsV1'])},
                lowParseWarningsPresent=bool(report.get('frontendLowParseWarningsV1')),
                nextCheck='review-existing-frontend-low-receipts-and-parse-coverage',
                scope='Same export writer; local diagnostic window or unqualified time only. '
                      'No operator press, overlay cycle, or isolation generation attribution.')
    observation_state = cycle.get('operatorObservationV1', {}).get('state')
    observation_gaps = {
        'field-zip-sha-mismatch': 'bind-note-to-original-zip',
        'operator-game-instance-unconfirmed': 'confirm-same-game-instance',
        'operator-reports-game-instance-changed': 'observe-one-game-instance',
        'operator-export-request-after-manifest-stamp': 'reconcile-note-and-export-clock',
        'ordinary-isolation-not-confirmed-on-by-operator': 'confirm-ordinary-isolation-setting',
        'no-positive-operator-baseline': 'observe-game-response-before-opening-overlay',
    }
    missing = observation_gaps.get(observation_state)
    if missing is not None:
        result['operatorObservationPrerequisiteV1'] = dict(state=observation_state, nextCheck=missing)
    if join == 'operator-clock-incomplete-no-retained-cycle-join':
        return dict(result, state='review-retained-receipts-with-unjoined-operator-clock',
                    retainedWindowState=window.get('state'), operatorJoinState=join,
                    missingOperatorClockFieldsV1=cycle['missingOperatorClockFieldsV1'],
                    reportedUnjoinedClockLabelsV1=cycle.get('reportedUnjoinedClockLabelsV1', {}))
    if join == 'operator-overlay-clock-interval-collapsed':
        return dict(result, state='review-retained-receipts-with-collapsed-overlay-clock',
                    retainedWindowState=window.get('state'), operatorJoinState=join,
                    reportedClockTiesV1=cycle['reportedClockTiesV1'])
    relations = ('in-window', 'unqualified-time')
    ui_counts = window.get('unlinkedUiRequestsV1', {}).get('rowsByRelation', {})
    ui_rows = {key: ui_counts[key] for key in relations if ui_counts.get(key, 0) > 0}
    if not joined:
        worker_counts = window.get('indexedUnlinkedWorkerWindowV1', {}).get('rowsByRelation', {})
        workers = {key: worker_counts[key] for key in relations if worker_counts.get(key, 0) > 0}
        leases = [{key: group[key] for key in ('kind', 'windowRelation', 'rows', 'rowsByPhase')}
                  for group in window.get('unlinkedLeaseReceiptsV1', {}).get('groups', ())
                  if group['windowRelation'] in relations and group['rows'] > 0]
        rejected_inventory = window.get('unjoinedHidInventoryStagesV1', {})
        inventory_groups = [group for group in rejected_inventory.get('groups', ())
                            if group['windowRelation'] in relations]
        if inventory_groups:
            result['unjoinedHidInventoryReviewV1'] = dict(groups=inventory_groups, scope=rejected_inventory['scope'])
        if ui_rows:
            return dict(result, state='review-unlinked-low-frequency-ui-request-before-recapture',
                        retainedWindowState=window.get('state'), operatorJoinState=join,
                        unlinkedUiRowsByRelationV1=ui_rows,
                        unlinkedWorkerRowsByRelationV1=workers, unlinkedLeaseGroupsV1=leases)
        if workers or leases or inventory_groups:
            return dict(result, state='review-unlinked-low-frequency-downstream-before-recapture',
                        retainedWindowState=window.get('state'), operatorJoinState=join,
                        unlinkedWorkerRowsByRelationV1=workers, unlinkedLeaseGroupsV1=leases)
        if report.get('nativeLowParseWarningsV1'):
            return dict(result, state='review-native-low-parse-warnings-before-recapture',
                        retainedWindowState=window.get('state'), operatorJoinState=join)
        if 'unjoinedFrontendLowDropReviewV1' in result:
            return dict(result, state='review-existing-frontend-low-evidence-before-recapture',
                        retainedWindowState=window.get('state'), operatorJoinState=join)
        if missing is not None:
            return dict(result, state='resolve-operator-observation-prerequisite',
                        retainedWindowState=window.get('state'), operatorJoinState=join)
        if 'overlayLowIpcFailureReviewV1' in result:
            return dict(result, state='review-existing-low-gamepad-ipc-before-recapture',
                        retainedWindowState=window.get('state'), operatorJoinState=join)
        if 'overlayLowIpcRejectedReviewV1' in result:
            return dict(result, state='review-unqualified-low-gamepad-ipc-before-recapture',
                        retainedWindowState=window.get('state'), operatorJoinState=join)
        if 'overlayLowDedupReviewV1' in result:
            return dict(result, state='review-existing-low-gamepad-dedup-before-recapture',
                        retainedWindowState=window.get('state'), operatorJoinState=join)
        return dict(result, state='collect-single-timed-cycle-or-resolve-edge-link',
                    retainedWindowState=window.get('state'), operatorJoinState=join)
    surface = window.get('candidate', {}).get('surfaceSessionV1', {})
    if surface.get('retainedTargetIdentityV1', {}).get('state') == 'target-identity-conflict':
        return dict(result,state='review-conflicting-low-frequency-surface-target-identity')
    virtual_state = cycle.get('nativeVirtualOffReproductionV1', {}).get('state', 'unobserved')
    virtual_off_observed = virtual_state == 'operator-off-and-worker-observed-disabled'
    if not virtual_off_observed:
        result['virtualIntentStateV1'] = virtual_state
    clock = cycle.get('retainedReceiptClockV1', {})
    workers = clock.get('indexedWorkerClockGroupsV1', ())
    leases = clock.get('indexedLeaseClockGroupsV1', ())
    before_press = 'between-overlayOpen-and-overlayPress'
    after_close = 'between-overlayClose-and-returnPress'
    during_open = ('same-local-label-as-overlayOpen',before_press,'same-local-label-as-overlayPress',
                   'between-overlayPress-and-overlayClose')
    worker_reasons = sorted({group['reason'] for group in workers if group['operatorClockRelation'] in during_open})
    # Strictly before the relevant press; equal/collapsed/unknown labels cannot support this decision.
    entered = any(group['phase']=='config-cycle-accepted' and group['operatorClockRelation']==before_press for group in leases)
    returned = any(group['phase']=='restored' and group['operatorClockRelation']==after_close for group in leases)
    # Unordered failure labels can justify reviewing existing same-edge receipts,
    # but they never establish that the failure happened before a press.
    def shares_boundary(label, *keys):
        return (label.startswith('same-local-label-as-') and
                any(key in label.removeprefix('same-local-label-as-').split('-and-') for key in keys))

    def may_touch_cycle(label):
        return (label in (*during_open, after_close, 'unqualified-local-time') or
                shares_boundary(label, 'overlayOpen', 'overlayPress', 'overlayClose', 'returnPress'))

    failure_phases = {'refresh-failed', 'restore-failed', 'exit-unverified',
                      'configuration-return-retry-exhausted', 'restore-refresh-unverified'}
    late_faults = [group for group in leases if
                   group['operatorClockRelation'] == 'between-returnPress-and-exportRequested' and
                   (group['phase'] in failure_phases or group.get('rollbackCausesV1'))]
    if late_faults:
        result['postReturnPressLowFrequencyFaultsV1'] = dict(
            phases=sorted({group['phase'] for group in late_faults}),
            rollbackCauses=sorted({cause for group in late_faults for cause in group.get('rollbackCausesV1', {})}),
            scope='Same-edge receipts labeled after the return press and before the export request. '
                  'Review separately; not evidence of state at either press.')

    # Like lease failures, exact-edge worker obligations with tied or unknown
    # labels merit low-lane review, not a claim of order or ongoing obligation.
    pending = [group for group in workers if group['reason'] in (
        'cold-target-return-pending','native-visibility-return-pending') and
        may_touch_cycle(group['operatorClockRelation'])]
    if pending:
        return dict(result,state='review-same-edge-pending-return-obligations',
                    workerReasons=sorted(set(worker_reasons) | {group['reason'] for group in pending}),
                    pendingObligationClockRelationsV1=sorted({group['operatorClockRelation'] for group in pending}))

    failures = [group for group in leases if group['phase'] in failure_phases and
                may_touch_cycle(group['operatorClockRelation'])]
    if failures:
        return dict(result,state='review-existing-low-frequency-failure-receipts',
                    failurePhases=sorted({group['phase'] for group in failures}),
                    failureClockRelations=sorted({group['operatorClockRelation'] for group in failures}))
    rollback_groups = [group for group in leases if group.get('rollbackCausesV1') and
                       may_touch_cycle(group['operatorClockRelation'])]
    if rollback_groups:
        return dict(result,state='review-existing-low-frequency-rollback-cause',
                    rollbackCauses=sorted({cause for group in rollback_groups for cause in group['rollbackCausesV1']}),
                    rollbackClockRelations=sorted({group['operatorClockRelation'] for group in rollback_groups}))
    if not virtual_off_observed:
        return dict(result, state=('review-same-edge-worker-and-low-frequency-downstream' if
                                  join == 'anchors-retained-worker-unobserved' else
                                  'resolve-native-virtual-intent-before-sampling'))
    unobserved = sorted(row['responseField'] for row in observations if row['response'] == 'unknown')
    result['unobservedResponseFieldsV1'] = unobserved
    if 'ymcc-did-not-respond-in-overlay' in symptoms:
        drop_window = report.get('frontendDropWindowV1', {})
        retained_low_drops = [g for g in drop_window.get('groups', ())
                              if g['memberLane'] == 'frontend-trace.log' and g['windowRelation'] == 'in-window']
        overlay_labels = {'between-overlayOpen-and-overlayPress', 'same-local-label-as-overlayPress',
                          'between-overlayPress-and-overlayClose'}
        overlay_drops = ([g for g in retained_low_drops if g.get('operatorClockRelation') in overlay_labels]
                         if drop_window.get('operatorClockCompared') else None)
        overlay_drop_rows = sum(g['rows'] for g in overlay_drops) if overlay_drops is not None else None
        unordered_drops = None
        if overlay_drops is not None:
            unordered_drops = dict(
                tiedToOpenOrCloseLabel=sum(g['rows'] for g in retained_low_drops
                    if shares_boundary(g.get('operatorClockRelation', ''), 'overlayOpen', 'overlayClose')),
                unqualifiedLocalTime=sum(g['rows'] for g in drop_window.get('groups', ())
                    if g['memberLane'] == 'frontend-trace.log' and g['windowRelation'] == 'unqualified-time'))
        result['ymccOverlayInputReviewV1'] = dict(
            nextCheck='review-reported-test-action-and-low-frequency-ui-boundary',
            retainedInWindowLowDropRows=sum(g['rows'] for g in retained_low_drops),
            retainedLowDropsStrictlyBetweenOpenAndCloseLabelsV1=overlay_drop_rows,
            retainedLowDropsUnorderedAgainstOverlayV1=unordered_drops,
            frontendSuccessTraceActionsInReviewedSource=['page-prev', 'page-next'],
            provesActionDelivery=False,
            scope='Reviewed frontend source only, not a claim about the running bundle. '
                  'Existing detail does not add frontend success rows for unsupported actions. '
                  'Game input leak or return detail windows are separate.')
        if report.get('frontendLowParseWarningsV1'):
            result['ymccOverlayInputReviewV1'].update(
                nextCheck='review-frontend-low-parse-warnings-and-reported-test-action',
                lowDropCountsScope='parseable-retained-rows-only')
        if overlay_drops is not None:
            result['ymccOverlayInputReviewV1']['overlayLowDropPowerContextV1'] = frontend_drop_power_context(
                overlay_drops, window.get('candidate', {}).get('isolationPower'))
        unlinked = [g for g in drop_window.get('unlinkedGroupsV1', ())
                    if g['memberLane'] == 'frontend-trace.log' and (
                        not drop_window.get('operatorClockCompared') or
                        g['windowRelation'] == 'unqualified-time' or
                        g.get('operatorClockRelation') in overlay_labels or
                        shares_boundary(g.get('operatorClockRelation', ''), 'overlayOpen', 'overlayClose'))]
        if unlinked:
            ui = result['ymccOverlayInputReviewV1']
            ui['unlinkedLowDropContextV1'] = dict(rows=sum(g['rows'] for g in unlinked), groups=unlinked,
                scope='Exact export writer only; no attribution to the reported press or isolation power.')
            if not report.get('frontendLowParseWarningsV1'):
                ui['nextCheck'] = 'review-unlinked-frontend-low-drops-and-reported-test-action'
        if 'reportedTestButtonV1' in cycle:
            result['ymccOverlayInputReviewV1']['reportedTestButtonV1'] = cycle['reportedTestButtonV1']
    # Check actual logged surface stages separately from the worker lease.
    # A late presentation is a retained-label discrepancy, not a display verdict.
    surface_groups = (clock.get('indexedSurfaceClockV1') or {}).get('groups', ())
    same_power = [group for group in surface_groups if group['observedPowerRelation'] == 'same-binding-power']

    def unresolved_surface_power(intervals, *boundaries):
        return [group for group in surface_groups if group['observedPowerRelation'] == 'unreported' and
                group['phase'] in ('presented', 'hidden') and
                (group['operatorClockRelation'] in (*intervals, 'unqualified-local-time') or
                 shares_boundary(group['operatorClockRelation'], *boundaries))]

    def unordered_surface(groups, press):
        return [group for group in groups if group['operatorClockRelation'] == 'unqualified-local-time' or
                shares_boundary(group['operatorClockRelation'], press)]

    if symptoms & {'game-responded-in-overlay', 'ymcc-did-not-respond-in-overlay'}:
        presented = [group for group in same_power if group['phase'] == 'presented']
        early_hides = [group for group in same_power if group['phase'] == 'hidden' and
                       group['operatorClockRelation'] == before_press]
        timing = {}
        if presented and all(group['operatorClockRelation'] == 'between-overlayPress-and-overlayClose'
                             for group in presented):
            timing['only-late-presentation-retained'] = presented
        if early_hides:
            timing['hide-retained-before-press'] = early_hides
        unordered = unordered_surface([g for g in same_power if g['phase'] in ('presented','hidden')], 'overlayPress')
        if unordered:
            timing['presentation-or-hide-order-unresolved'] = unordered
        unresolved = unresolved_surface_power((before_press, 'between-overlayPress-and-overlayClose'),
                                              'overlayOpen', 'overlayPress', 'overlayClose')
        if unresolved:
            timing['surface-power-unreported-near-overlay-press'] = unresolved
        if timing:
            return dict(result,state='review-low-frequency-surface-timing-at-overlay-press',
                        surfaceTimingReasonsV1=sorted(timing),surfaceTimingGroupsV1=timing)
    if 'game-did-not-respond-after-close' in symptoms:
        hidden = [group for group in same_power if group['phase'] == 'hidden']
        presented = [group for group in same_power if group['phase'] == 'presented']
        timing = {}
        if hidden and all(group['operatorClockRelation'] == 'between-returnPress-and-exportRequested'
                          for group in hidden):
            timing['only-post-return-press-hide-retained'] = hidden
        unordered = unordered_surface(hidden, 'returnPress')
        if unordered:
            timing['hide-order-unresolved'] = unordered
        presented_after_close = [group for group in presented if group['operatorClockRelation'] == after_close]
        if presented_after_close:
            timing['presentation-retained-between-close-and-return-press'] = presented_after_close
        unordered = [group for group in presented if group['operatorClockRelation'] == 'unqualified-local-time' or
                     shares_boundary(group['operatorClockRelation'], 'overlayClose', 'returnPress')]
        if unordered:
            timing['presentation-order-unresolved'] = unordered
        unresolved = unresolved_surface_power((after_close,), 'overlayClose', 'returnPress')
        if unresolved:
            timing['surface-power-unreported-near-return-press'] = unresolved
        if timing:
            return dict(result,state='review-low-frequency-surface-timing-at-return-press',
                        surfaceTimingReasonsV1=sorted(timing),surfaceTimingGroupsV1=timing)

    index_gaps = {}
    for key in ('returnDiagnosticCoverageV1', 'leaseStageCoverage'):
        coverage = clock.get(key) or {}
        if coverage.get('rowsOverLimit') or coverage.get('rowsWithoutByteLocator'):
            index_gaps[key] = coverage
    windows = []
    if entered and 'game-responded-in-overlay' in symptoms:
        windows.append('overlay-input-leak')
    if returned and 'game-did-not-respond-after-close' in symptoms:
        windows.append('post-close-input-return')
    if windows:
        # A receipt earlier than a press is still not a stable-state witness.
        # A competing transition in the same interval (or with unresolved
        # timing) makes the existing low lane the next source to review.
        return_phases = {'config-returned', 'restored', 'restored-config',
                         'restored-old-config', 'handoff-config-returned'}
        enter_phases = {'before-hide', 'hide-wait', 'config-cycle-accepted'}
        transitions = set()
        for group in leases:
            phase, label = group['phase'], group['operatorClockRelation']
            if ('overlay-input-leak' in windows and phase in return_phases and
                    (label in (before_press, 'unqualified-local-time') or
                     shares_boundary(label, 'overlayOpen', 'overlayPress'))):
                transitions.add(('overlay-input-leak', phase, label))
            if ('post-close-input-return' in windows and phase in enter_phases and
                    (label in (after_close, 'unqualified-local-time') or
                     shares_boundary(label, 'overlayClose', 'returnPress'))):
                transitions.add(('post-close-input-return', phase, label))
        if transitions:
            return dict(result,state='review-competing-low-frequency-transition',
                        prePressTransitions=[dict(window=target,phase=phase,clockRelation=label)
                                             for target,phase,label in sorted(transitions)])
        if 'returnDiagnosticCoverageV1' in index_gaps:
            return dict(result,state='resolve-return-diagnostic-index-before-sampling',
                        returnDiagnosticCoverageV1=index_gaps['returnDiagnosticCoverageV1'])
        if 'leaseStageCoverage' in index_gaps:
            return dict(result, state='resolve-low-frequency-lease-stage-index-before-sampling',
                        leaseStageCoverage=index_gaps['leaseStageCoverage'])
        if surface.get('state') in ('surface-index-budget-exceeded', 'surface-byte-location-unresolved',
                                    'ambiguous-surface-summon', 'ambiguous-surface-session'):
            return dict(result, state='resolve-low-frequency-surface-index-before-sampling',
                        surfaceBindingState=surface['state'], candidateDetailWindowsV1=windows)
        if report.get('nativeLowParseWarningsV1'):
            return dict(result, state='review-native-low-parse-warnings-before-sampling',
                        candidateDetailWindowsV1=windows)
        retention = report.get('isolationRetentionContextV1', {})
        copy_gaps = {}
        if retention.get('snapshotOperationMatched') is True:
            for member, lane in retention.get('lanes', {}).items():
                counts = lane.get('matchedSnapshotCopyBoundary', {}).get('countsByState', {})
                gaps = {key: counts[key] for key in ('source-open-failed', 'source-size-failed', 'flush-failed',
                                                    'invalid-value', 'inconsistent') if counts.get(key)}
                if gaps:
                    copy_gaps[member] = gaps
        if copy_gaps:
            return dict(result, state='review-matched-native-export-copy-boundary-before-sampling',
                        matchedNativeExportCopyGapsV1=copy_gaps, candidateDetailWindowsV1=windows)
        if retention.get('snapshotOperationMatched') is True and retention.get('matchedNativeRotationGapsV1'):
            return dict(result, state='review-matched-native-rotation-gap-before-sampling',
                        matchedNativeRotationGapsV1=retention['matchedNativeRotationGapsV1'],
                        candidateDetailWindowsV1=windows)
        gate = report.get('detailGateContextV1', {})
        gate_timeline = gate.get('timeline', {})
        operator_gate_conflict = (gate.get('timelineReference') == 'operator-reported-setting' and
                                  gate_timeline.get('state') == 'opposite-state-reported-in-window')
        presence = report.get('isolationWindowLanePresenceV1', {})
        retained = retained_detail_overlap(presence, windows)
        review = [target for target in windows if any(target in row['possibleOverlapWindows'] for row in retained)]
        detail_warnings = bool(report.get('nativeDetailParseWarningsV1'))
        if ui_rows:
            result['unlinkedUiRowsByRelationV1'] = ui_rows
        result['detailWindowPlanV1'] = [
            dict(window=target, nextStep=('review-retained-detail-first' if target in review else
                 'review-native-detail-parse-warnings-before-recapture' if detail_warnings else
                 'review-unlinked-low-frequency-ui-request-before-recapture' if ui_rows else
                 'reconcile-operator-detail-gate-before-recapture' if operator_gate_conflict else
                 'consider-targeted-recapture-only-after-low-frequency-review'))
            for target in windows]
        if retained:
            result['retainedDetailWindowContextV1'] = dict(
                members=retained, relevantSampleCoverageProven=False, reviewRetainedFirstWindows=review,
                operatorReportedSetting=gate.get('operatorSetting', 'unreported'),
                exportTimeSetting=gate.get('exportTimeSetting', 'unreported'),
                scope='Exact-writer local labels, not relevant-event coverage. Undated or unclassified detail '
                      'may overlap. No per-row gate state inferred.')
            if review:
                return dict(result,state='review-already-retained-detail-before-recapture',detailWindows=windows)
        if detail_warnings:
            return dict(result, state='review-native-detail-parse-warnings-before-recapture',
                        candidateDetailWindowsV1=windows)
        if ui_rows:
            return dict(result, state='review-unlinked-low-frequency-ui-request-before-recapture',
                        candidateDetailWindowsV1=windows)
        if operator_gate_conflict:
            return dict(result, state='reconcile-operator-detail-gate-before-recapture',
                        candidateDetailWindowsV1=windows)
        return dict(result,state='review-receipt-and-observation-disagreement',
                    highFrequency='optional-targeted-short-window-after-low-frequency-review', detailWindows=windows)
    if symptoms:
        state = 'review-low-frequency-boundary-before-adding-detail'
        if (symptoms == {'ymcc-did-not-respond-in-overlay'} and
                not report.get('nativeLowParseWarningsV1') and not report.get('frontendLowParseWarningsV1')):
            if 'overlayLowIpcFailureReviewV1' in result:
                state = 'review-existing-low-gamepad-ipc-before-recapture'
            elif 'overlayLowIpcRejectedReviewV1' in result:
                state = 'review-unqualified-low-gamepad-ipc-before-recapture'
        return dict(result,state=state,
                    workerReasons=worker_reasons, symptoms=sorted(symptoms))
    if unobserved:
        return dict(result, state='collect-missing-operator-press-observations')
    if observations:
        if index_gaps:
            return dict(result, state='resolve-low-frequency-index-despite-normal-observations',
                        incompleteLowFrequencyIndexesV1=index_gaps)
        retained_phases = {group['phase'] for group in leases}
        missing = [phase for phase in ('config-cycle-accepted', 'restored') if phase not in retained_phases]
        if missing:
            return dict(result, state='review-missing-low-frequency-lease-receipts-despite-normal-observations',
                        unobservedLeaseReceiptPhasesV1=missing)
        timing = {phase: sorted({group['operatorClockRelation'] for group in leases if group['phase'] == phase})
                  for phase, before_relevant_press in (('config-cycle-accepted', entered), ('restored', returned))
                  if not before_relevant_press}
        if timing:
            return dict(result, state='review-low-frequency-lease-timing-despite-normal-observations',
                        leaseReceiptClockRelationsNeedingReviewV1=timing)
        if report.get('nativeLowParseWarningsV1'):
            return dict(result, state='review-native-low-parse-warnings-despite-normal-observations')
    return dict(result,state='no-linked-disagreement-demonstrated')


def detail_gate_context(identity, start, end, note=None):
    """Keep observed gate history distinct from a setting claimed by the operator or export."""
    exported = identity.get('exportVirtualDetail', {}).get('state', 'unreported')
    result = dict(exportTimeSetting=exported, operatorSetting='unreported', timelineReference='none',
                  continuousGateProven=False, receiptAdmissionDependsOnGate=False,
                  scope='Optional detailed-log context only; not low-lane receipt eligibility or per-row coverage.')
    expected = None
    if note is not None:
        if note['fieldZipSha256'] != identity.get('zipSha256'):
            result['operatorSetting'] = 'note-bound-to-different-archive'
        else:
            result['operatorSetting'] = note['reportedSettings']['highFrequencyLogs']
            if result['operatorSetting'] in ('on', 'off'):
                expected = result['operatorSetting']
                result['timelineReference'] = 'operator-reported-setting'
    if expected is None and exported in ('on', 'off'):
        expected = exported
        result['timelineReference'] = 'export-time-setting-only'
    if expected is not None:
        result['timeline'] = virtual_gate_window_evidence(identity, (start, end), expected, admitted=True)
    return result


def isolation_retention_context(common):
    """Do not confuse a retained-low receipt gap with a proven producer gap."""
    snapshot = common.get('ordinaryExportSnapshotBoundary', {})
    copy_evidence = common.get('copyObservationEvidence', {})
    copies = copy_evidence.get('ordinaryNativeActiveWriterBoundariesV1', {})
    buffers = common.get('bufferedNativeSinkEvidence', {})
    carriers = {'native-lifecycle.log': 'nativeLifecycleWriterBoundary',
                'native-detail.log': 'nativeDetailWriterBoundary'}
    result = dict(scope='Staged active-file boundaries and separate buffer-slot context; '
                  'not action-window coverage or proof a missing event was never written.',
                  snapshotState=snapshot.get('state', 'not-observed'),
                  snapshotOperationMatched=snapshot.get('snapshotOperationMatched') is True,
                  bufferWrapperState=buffers.get('wrapperState', 'not-observed'),
                  bufferWriterPid=buffers.get('writerPid'),
                  bufferWriterLifetimeKnown=buffers.get('writerLifetimeKnown') is True,
                  continuousCoverageProven=False, lanes={})
    if result['snapshotOperationMatched'] and copy_evidence.get('ordinaryNativeRotationGapsV1'):
        result['matchedNativeRotationGapsV1'] = copy_evidence['ordinaryNativeRotationGapsV1']
    for member, key in carriers.items():
        lane = result['lanes'][member] = {}
        if result['snapshotOperationMatched'] and copies.get(key, {}).get('countsByState'):
            lane['matchedSnapshotCopyBoundary'] = copies[key]
        selected = [row for row in buffers.get('sinks', ()) if row.get('file') == member]
        if len(selected) == 1:
            lane['independentBufferSlot'] = selected[0]
    return result


def frontend_export_receipt_bound(common, manifest_operation):
    selection = common.get('exportOperationEvidence', {})
    record = selection.get('record', {})
    return (bool(manifest_operation) and selection.get('receiptSelectionStatus') == 'selected' and
            record.get('state') == 'reported-process-operation' and record.get('reported') == manifest_operation)


def gamepad_ipc_failure_context(common, operation, start, end):
    target = common.get('gamepadIpcFailureWindowV1')
    if (target is not None and operation and target['reportedExportWriter'] == {
            key: operation[key] for key in ('writerPid', 'writerProcessCreation100ns')} and
            (target['startLocal'], target['endLocalExclusive']) == (start.isoformat(), end.isoformat())):
        return dict(target, state='targeted-retained-rows-reviewed', provesActionDelivery=False,
                    scope='Counts parseable retained root rows only; not capture coverage or per-action delivery.')
    evidence = common.get('nativeIpcFailureEvidence', {})
    result = dict(state='audit-writer-unverified', witnesses=[], provesActionDelivery=False,
                  scope='Selected Native IPC failure witnesses only, not an exhaustive search or a per-action join.')
    writer = evidence.get('writerLaneSelectionsV1', {}).get('reportedExportWriter')
    if not operation or writer != {key: operation[key] for key in ('writerPid', 'writerProcessCreation100ns')}:
        return result
    result.update(state='selected-witnesses-reviewed', allIpcRowsNotListed=evidence.get('rowsNotListed'))
    for row in evidence.get('observations', ()):
        name = row['file']
        if row.get('containerOnly') is not False or (
                row.get('writerPid'), row.get('writerProcessCreation100ns')) != (
                    str(writer['writerPid']), writer['writerProcessCreation100ns']):
            continue
        if NATIVE_LOW_ROOT_MEMBER.fullmatch(name):
            lane = 'low'
        elif NATIVE_DETAIL_ROOT_MEMBER.fullmatch(name):
            lane = 'detail'
        else:
            continue
        message = row['failure']['message']
        if message['state'] != 'reported-event' or message['reported'].get('eventName') != 'gamepad.ui-input':
            continue
        stamp = local_stamp(row.get('time'))
        if stamp is not None and not start <= stamp < end:
            continue
        result['witnesses'].append(dict(member=name, line=row['line'], event=row['event'], lane=lane,
            windowRelation='in-window' if stamp is not None else 'unqualified-time',
            rawLineLocationV1=row.get('rawLineLocationV1')))
    return result


def renderer_entry_export_context(common, manifest_operation):
    counts = common.get('rendererOverlaySessionEntry', {})
    bound = frontend_export_receipt_bound(common, manifest_operation)
    return dict(state='bound-export-snapshot' if bound else 'unbound-export-snapshot',
                counterEvidence=counts if bound else None, windowCoverageProven=False,
                scope='Renderer module-lifetime counters at export, not this action window, '
                      'a specific press, or proof of input delivery.')


def frontend_delivery_export_context(common, availability, manifest_operation):
    bound = frontend_export_receipt_bound(common, manifest_operation)
    evidence = _renderer_delivery_decision_evidence(availability) if bound else None
    if evidence is not None:
        evidence.pop('overlaySessionEntry', None)  # Already exposed by rendererEntryExportContextV1.
    return dict(state='bound-export-snapshot' if bound else 'unbound-export-snapshot',
                counterEvidence=evidence, actionWindowCoverageProven=False, provesActionDelivery=False,
                scope='Cumulative renderer diagnostic sender counters reported at export. '
                      'The gamepad-admission channel covers multiple diagnostic stages.')


def frontend_detail_export_context(common, manifest_operation):
    evidence = common.get('frontendDetailCaptureEvidence', {})
    bound = frontend_export_receipt_bound(common, manifest_operation)
    state = evidence.get('suppressionCounterState', 'missing') if bound else 'unbound-export-snapshot'
    return dict(exportGateState=evidence.get('gateState', 'unverified'),
                retainedDetailCoverageState=evidence.get('retainedDetailCoverageState', 'unverified'),
                suppressionCounterState=state,
                suppressedRowsAtExport=evidence.get('suppressedRows') if state == 'reported' else None,
                actionWindowCoverageProven=False,
                scope='Export-time gate, retained detail parse coverage and cumulative counter are separate. '
                      'No per-stage attribution, proof of drop retention, or action-window count.')


def gamepad_ui_gate_export_context(common, manifest_operation):
    evidence = common.get('gamepadUiGateEvidence', {})
    state = evidence.get('state', 'missing')
    if not frontend_export_receipt_bound(common, manifest_operation):
        state = 'unbound-export-snapshot'
    elif state == 'reported-counters':
        birth = evidence.get('writerProcessCreation100ns')
        if birth is None:
            state = 'writer-birth-unreported'
        elif (evidence.get('writerPid'), birth) != (
                str(manifest_operation['writerPid']), manifest_operation['writerProcessCreation100ns']):
            state = 'writer-mismatch'
        else:
            state = 'bound-process-lifetime-snapshot'
    bound = state == 'bound-process-lifetime-snapshot'
    return dict(state=state, counters=evidence['counters'] if bound else None,
                detailedEnabledAtExport=evidence['detailedEnabledAtExport'] if bound else None,
                actionWindowCoverageProven=False, provesActionDelivery=False,
                scope='Process-lifetime gate counts accumulated only while detail was enabled. '
                      'The export-time gate is not the historical gate; counts are not atomic, '
                      'presses, action-window counts, or a complete input path.')


def _identity_report(delivery, field):
    receipt = json.loads((delivery / 'DELIVERY-VERIFIED.json').read_bytes())
    build = receipt.get('nativeBuildId') if isinstance(receipt, dict) else None
    if not isinstance(build, str) or not SHA256.fullmatch(build):
        raise ValueError('expected a delivery receipt with nativeBuildId')
    marker = NATIVE_BUILD_MARKER + build.lower()
    markers = dict.fromkeys((marker, 'native-foreground-admission', 'overlay-edge', 'worker-decision'), False)
    package_sha, native = package_identity(delivery / 'YeManCC.zip', receipt, native_markers=markers)
    if not all(markers.values()):
        raise ValueError('delivery EXE lacks the expected Native identity or admission markers')
    identity = log_identity(field, native, expected_running_marker=marker,
                            inspect_disk_mismatch=True)
    return dict(schemaVersion=1, state='field-build-unqualified', packageSha256=package_sha,
                expectedNativeSha256=native, fieldZip=str(field), fieldIdentity=identity,
                gameInputProven=False, physicalReturnProven=False)


def load_operator_template(field, operator_note, *bounds):
    from convert_win5_operator_note import load_paired_template

    raw_note = load_paired_template(field, operator_note)
    validated, times = validate_operator_cycle(raw_note, *bounds)
    validated['operatorNoteBindingV1'] = {key: raw_note['conversionV1'][key] for key in ('noteSha256', 'scope')}
    return validated, times


def check_field_identity(delivery, field, *, operator_note=None):
    # Bind the note before reading identity so a swapped ZIP cannot inherit it.
    note = load_operator_template(field, operator_note)[0] if operator_note is not None else None
    report = _identity_report(delivery, field)
    report.update(scope='Build identity preflight only; no action window or retained receipt review.')
    if note is not None:
        bound = report['fieldIdentity'].get('zipSha256') == note['fieldZipSha256']
        report['operatorNoteWithoutWindowV1'] = dict(
            note if bound else {}, state='retained-without-window' if bound else 'field-zip-sha-mismatch',
            retainedOverlayJoinV1='not-evaluated')
    if report['fieldIdentity'].get('runningNativeBuildV1', {}).get('state') != 'matching-same-writer-executing-marker':
        return dict(report, nextEvidenceDecisionV1=next_isolation_evidence(report))
    return dict(report, state='field-build-qualified-window-unreviewed', nextEvidenceDecisionV1=dict(
        state='collect-or-verify-device-local-action-window', highFrequency='keep-off',
        changesIsolationPolicy=False, physicalOutcomeProven=False))


def isolation_return_handoff_archive_context(audit, operation):
    """Project bounded same-member witnesses; not an operator-window decision."""
    if audit.get('crcFirstBadEntry') is not None or not operation:
        return None
    writer = {key: operation[key] for key in ('writerPid', 'writerProcessCreation100ns')}
    observations, omitted = [], 0
    for entry in audit['files']:
        member = entry['file']
        occurrence = entry.get('archiveEntryOccurrence')
        if (entry.get('containerOnly') or 'container' in entry or not NATIVE_LOW_ROOT_MEMBER.fullmatch(member) or
                type(occurrence) is not int or occurrence < 0):
            continue
        progress = entry.get('nativeForegroundConfigurationReturnProgress', {}).get('native-foreground-isolation', {})
        if progress.get('reportedExportWriter') != writer:
            continue
        for row in progress['rows']:
            if not (handoff := row.get('isolationToReturnHandoffV1')):
                continue
            if len(observations) < 8:
                observations.append(dict(handoff, member=member, archiveEntryOccurrence=occurrence,
                                         leaseEdge=row['edge'], powerGeneration=row['powerGeneration']))
            else:
                omitted += 1
    if observations:
        return dict(archiveSha256=audit['zipSha256'], memberReadCoverageComplete=audit['memberReadCoverageComplete'],
                    reportedExportWriter=writer, operatorWindowApplied=False, physicalReturnProven=False,
                    gameConsumptionProven=False, observations=observations, listedHandoffsOmitted=omitted,
                    scope='retained same-member handoff examples only; not an archive-wide incident count or an operator-window match')
    return None


def check_field(delivery, field, source, start, end, *, operator_cycle=None, operator_note=None):
    start, end, offset = action_window(start, end)
    if operator_cycle is not None and operator_note is not None:
        raise ValueError('provide only one operator note format')
    cycle = None
    if operator_note is not None:
        cycle = load_operator_template(field, operator_note, start, end, offset)
    elif operator_cycle is not None:
        cycle = load_operator_cycle(operator_cycle, start, end, offset)
    report = _identity_report(delivery, field)
    identity = report['fieldIdentity']
    report.update(operatorWindow=dict(startLocal=start.isoformat(), endLocalExclusive=end.isoformat(),
                                      operatorReportedUtcOffset=offset, logUtcOffsetProven=False),
                  scope='retained-log review only; operator game observation and physical isolation/return remain separate',
                  operatorWindowExportClockV1=export_local_window_check(identity, (start, end)))
    if cycle is not None:
        note, times = cycle
        observation = operator_observation(note, times, identity)
        # A foreign (or no longer identifiable) export cannot carry this note's
        # game or observations, even as unqualified display context.
        bound_note = note if identity.get('zipSha256') == note['fieldZipSha256'] else {}
        report['operatorCycleV1'] = dict(bound_note, state=operator_cycle_state(note, times, identity, None),
                                         operatorObservationV1=observation,
                                         retainedOverlayJoinV1='not-evaluated')
    if identity.get('runningNativeBuildV1', {}).get('state') != 'matching-same-writer-executing-marker':
        return dict(report, nextEvidenceDecisionV1=next_isolation_evidence(report))
    # Bounds use reported local time, not a reconstructed timezone or a nearby record's time.
    if report['operatorWindowExportClockV1']['state'] == 'window-start-after-export-stamp':
        return dict(report, state='window-start-after-reported-export', nextEvidenceDecisionV1=next_isolation_evidence(report))
    report['detailGateContextV1'] = detail_gate_context(identity, start, end, cycle[0] if cycle else None)
    operator_clock = ()
    if (cycle is not None and 'phaseObservationsV1' in observation and
            not note['missingOperatorClockFieldsV1']):
        operator_clock = operator_clock_with_precision(times, note['reportedTimes'])
    audit = audit_zip(field, source_policy(source.read_text(encoding='utf-8-sig')),
                      admission_action_window=(start, end), admission_operator_clock=operator_clock)
    op = audit['manifestExportOperation'] or {}
    fields = dict(writerPid='writerPid', writerProcessCreation100ns='writerProcessCreation100ns',
                  id='exportOperationId', ordinal='exportOrdinal', startedTickMs='exportStartedTickMs')
    drift = []
    if audit['zipSha256'] != identity['zipSha256']:
        drift.append('zipSha256')
    if audit['zipSizeBytes'] is None:
        drift.append('zipSizeBytes-unavailable')
    drift.extend(v for k, v in fields.items() if op.get(k) != identity[v])
    if drift:
        report.update(state='archive-or-writer-drift-between-reads', archiveReadDriftFieldsV1=drift)
        return dict(report, nextEvidenceDecisionV1=next_isolation_evidence(report))
    report['archiveReadCoverageComplete'] = audit['memberReadCoverageComplete']
    report['coverageWarningCount'] = len(audit['coverageWarnings'])
    low_warnings = {}
    locator_fields = ('line', 'kind', 'byteOffset', 'byteLength', 'rawLineSha256', 'terminatedByLf')
    for row in audit['coverageWarnings']:
        if row.get('containerOnly'):
            continue
        name = row['file']
        if NATIVE_LOW_ROOT_MEMBER.fullmatch(name):
            lane = 'nativeLowParseWarningsV1'
        elif NATIVE_DETAIL_ROOT_MEMBER.fullmatch(name):
            lane = 'nativeDetailParseWarningsV1'
        elif FRONTEND_TRACE_ROOT_MEMBER.fullmatch(name) and canonical_log_name(name) == 'frontend-trace.log':
            lane = 'frontendLowParseWarningsV1'
        else:
            continue
        warning = dict(member=row['file'], archiveEntryOccurrence=row['archiveEntryOccurrence'])
        if evidence := row.get('invalidLineByteEvidence'):
            warning['invalidLineLocatorsV1'] = dict(
                archiveSha256=audit['zipSha256'], rowsNotListed=evidence['rowsNotListed'],
                spanIncludesLf=False,
                examples=[{key: item[key] for key in locator_fields} for item in evidence['observations']])
        low_warnings.setdefault(lane, []).append(warning)
    report.update(low_warnings)
    report['auditedViolationCount'] = len(audit['violations'])
    common = audit.get('commonEvidence', {})
    if (handoff_context := isolation_return_handoff_archive_context(audit, op)) is not None:
        report['win5IsolationReturnHandoffArchiveContextV1'] = handoff_context
    slot_context = common.get('win5ReturnSlotContext', {})
    if slot_context.get('observations'):
        # These retained cache ticks do not select the operator's local action window.
        # Expose context only after archive/build/readback identity checks, not as a decision gate.
        report['win5ReturnSlotArchiveContextV1'] = dict(slot_context,
            archiveSha256=audit['zipSha256'], memberReadCoverageComplete=audit['memberReadCoverageComplete'],
            operatorWindowApplied=False)
    report['gamepadIpcFailureContextV1'] = gamepad_ipc_failure_context(common, op, start, end)
    if 'uiActionLinkWindowV1' in common:
        report['uiActionLinkWindowV1'] = common['uiActionLinkWindowV1']
    report['rendererEntryExportContextV1'] = renderer_entry_export_context(common, op)
    report['frontendDetailExportContextV1'] = frontend_detail_export_context(common, op)
    report['frontendDeliveryExportContextV1'] = frontend_delivery_export_context(
        common, audit.get('availabilityReceipt'), op)
    report['gamepadUiGateExportContextV1'] = gamepad_ui_gate_export_context(common, op)
    if 'frontendDropWindowV1' in common:
        report['frontendDropWindowV1'] = common['frontendDropWindowV1']
    report['isolationRetentionContextV1'] = isolation_retention_context(common)
    if 'isolationWindowLanePresenceV1' in common:
        report['isolationWindowLanePresenceV1'] = common['isolationWindowLanePresenceV1']
    overlay_context = common.get('overlayRendererProbeEvidence', {}).get('exportWriterEvidenceV1', {}).get('exportStartRelationV1')
    if overlay_context is not None:
        report['overlayRendererExportStartContextV1'] = overlay_context
    window = admission_local_window(common.get('nativeForegroundAdmission'), start, end)
    candidate = window.get('candidate', {})
    clock_groups = candidate.pop('operatorClockLeaseGroupsV1', None)
    worker_clock_groups = candidate.pop('operatorClockWorkerGroupsV1', None)
    surface_clock = candidate.get('surfaceSessionV1', {}).pop('indexedOperatorClockV1', None)
    virtual_facts = candidate.pop('operatorWindowWorkerVirtualFactsV1', None)
    report['admissionWindowV1'] = window
    if cycle is not None and audit['memberReadCoverageComplete']:
        cycle_result = report['operatorCycleV1']
        cycle_result['state'] = operator_cycle_state(note, times, identity, window)
        if 'phaseObservationsV1' in cycle_result['operatorObservationV1']:
            cycle_result['retainedOverlayJoinV1'] = operator_retained_join(times, window)
            joined = cycle_result['retainedOverlayJoinV1'] in ('anchors-and-worker-retained', 'anchors-retained-worker-unobserved')
            cycle_result['nativeVirtualOffReproductionV1'] = virtual_off_reproduction_context(note, virtual_facts if joined else None)
            if joined:
                cycle_result['retainedReceiptClockV1'] = operator_receipt_clock(times, window, operator_clock)
                if clock_groups is not None:
                    cycle_result['retainedReceiptClockV1']['indexedLeaseClockGroupsV1'] = clock_groups
                if surface_clock is not None:
                    cycle_result['retainedReceiptClockV1']['indexedSurfaceClockV1'] = surface_clock
                if worker_clock_groups is not None:
                    cycle_result['retainedReceiptClockV1']['indexedWorkerClockGroupsV1'] = worker_clock_groups
        # Preserve the prior linked-edge field for report consumers. Independent symptoms live above.
        if cycle_result['state'] == 'retained-edge-and-complete-operator-observations':
            cycle_result['reportedSymptoms'] = cycle_result['operatorObservationV1']['reportedSymptoms']
    return dict(report, state=window['state'] if audit['memberReadCoverageComplete'] else 'archive-read-incomplete',
                nextEvidenceDecisionV1=next_isolation_evidence(report))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--delivery', required=True, type=Path)
    parser.add_argument('--zip', required=True, type=Path)
    parser.add_argument('--source', type=Path, help='native/main.cpp for advisory lane definitions (window review only)')
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--action-window', nargs=2, metavar=('START', 'END_EXCLUSIVE'))
    mode.add_argument('--identity-only', action='store_true', help='check build identity without timestamps or lane review')
    notes = parser.add_mutually_exclusive_group()
    notes.add_argument('--operator-cycle', type=Path, help='optional device observations JSON, bound to the original ZIP SHA-256')
    notes.add_argument('--operator-note', type=Path, help='optional UTF-8 Chinese observation template explicitly paired with the original ZIP')
    args = parser.parse_args()
    if args.identity_only and any(value is not None for value in (args.operator_cycle, args.source)):
        parser.error('--identity-only does not take --operator-cycle or --source')
    if not args.identity_only and args.source is None:
        parser.error('--action-window requires --source')
    try:
        report = (check_field_identity(args.delivery, args.zip, operator_note=args.operator_note) if args.identity_only else
                  check_field(args.delivery, args.zip, args.source, *args.action_window,
                              operator_cycle=args.operator_cycle, operator_note=args.operator_note))
    except (ValueError, OSError, *ZIP_READ_ERRORS) as error:
        parser.error(str(error))
    print(json.dumps(report, indent=2, ensure_ascii=True))


if __name__ == '__main__':
    main()
