"""Bind one original Win5 field ZIP to its local delivery and a device-local action window."""
import argparse
from collections import Counter
from datetime import datetime, time, timedelta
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
                            RTSS_CONFIG_EXPORT, _renderer_delivery_decision_evidence, audit_zip, canonical_log_name,
                            lane_audit_decision_summary, source_policy)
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


def reported_clock_precision_us(label):
    return 10 ** (6 - len(label[:-6].partition('.')[2]))


def reported_clock_order(a, a_precision, b, b_precision):
    if a < b:
        return 'before' if (b - a) >= timedelta(microseconds=a_precision) else 'overlap'
    if b < a:
        return 'after' if (a - b) >= timedelta(microseconds=b_precision) else 'overlap'
    return 'overlap'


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
    if 'overlayDisappeared' in note:
        visual = note['overlayDisappeared']
        observation = dict(state='not-reported', scope='operator visual observation only; no Native release or input consumption inferred')
        if visual is not None:
            gone, gone_offset = parse_device_time(visual)
            observation['reportedTime'] = visual
            visual_precision = observation['reportedPrecisionUs'] = reported_clock_precision_us(visual)
            close, press = (parsed[OPERATOR_TIMES.index(key)] for key in ('overlayClose', 'returnPress'))
            export = parsed[-1]
            # A press before visual disappearance is useful negative timing evidence, not invalid input.
            if (offset is not None and offset != gone_offset or
                    any(item is not None and item[1] != gone_offset for item in (close, press, export))):
                observation['state'] = 'offset-mismatch'
            elif ((close is not None and reported_clock_order(gone, visual_precision, close[0],
                       reported_clock_precision_us(note['times']['overlayClose'])) == 'before') or
                  (export is not None and reported_clock_order(gone, visual_precision, export[0],
                       reported_clock_precision_us(note['times']['exportRequested'])) == 'after')):
                observation['state'] = 'outside-reported-close-to-export'
            elif close is None or press is None:
                observation['state'] = 'missing-close-or-first-press'
            else:
                order = reported_clock_order(press[0], reported_clock_precision_us(note['times']['returnPress']),
                                             gone, visual_precision)
                observation['state'] = ('first-press-shares-visual-label' if order == 'overlap' else
                                        f'first-press-{order}-visual-disappearance')
                observation['reportedCloseToVisualMs'] = round((gone - close[0]).total_seconds() * 1000, 3)
                observation['reportedVisualToFirstPressMs'] = round((press[0] - gone).total_seconds() * 1000, 3)
        else:
            conversion = note.get('conversionV1')
            labels = conversion.get('unjoinedClockLabels') if isinstance(conversion, dict) else None
            label = labels.get('浮层实际消失时间') if isinstance(labels, dict) else None
            if isinstance(label, dict) and label.get('reason') in ('minute-precision-only', 'missing-device-date-or-offset'):
                observation['state'] = label['reason']
        context['reportedOverlayDisappearanceV1'] = observation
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
    return tuple((key, times[key], reported_clock_precision_us(reported_times[key]))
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
                             inWindowRows=in_window, undatedRows=undated, possibleOverlapWindows=possible,
                             detailPresenceWitnessesV1=[
                                 dict(witness, possibleOverlapWindows=[target for target in windows
                                      if could_overlap(witness['operatorClockRelation'], target)])
                                 for witness in member.get('detailPresenceWitnessesV1', ())]))
    return retained


FRONTEND_SUCCESS_TRACE_ACTIONS = ('page-prev', 'page-next')


def ui_native_only_trace_coverage(window):
    by_action = window.get('indexedKeysByAction', {})
    index_limited = bool(window.get('rowsBeyondKeyLimit') or window.get('undatedRowsBeyondKeyLimit'))
    buckets = dict(traceableInReviewedSource=0, notTraceableInReviewedSource=0)
    for action, states in by_action.items():
        bucket = 'traceableInReviewedSource' if action in FRONTEND_SUCCESS_TRACE_ACTIONS else 'notTraceableInReviewedSource'
        buckets[bucket] += states.get('native-only', 0)
    if not index_limited and not any(buckets.values()):
        return None
    return dict(indexedNativeOnlyKeys=buckets,
                keyIndexLimited=index_limited,
                scope='Retained exact keys in the diagnostic window; compared with current frontend source, '
                      'not the running bundle or a specific press. Native before-send is not delivery.')


def frontend_low_retention_gap(coverage):
    if coverage.get('duplicateRootMembers'):
        return 'duplicate-root-members'
    if coverage.get('state') in ('no-root-frontend-low-member', 'root-members-uninspected',
                                 'uninterpreted-physical-lines'):
        return coverage['state']
    return None


def native_export_copy_gaps(retention, *, low_only=False):
    if retention.get('snapshotOperationMatched') is not True:
        return {}, None
    copy_gaps = {}
    incomplete_low_copy = None
    for member, lane in retention.get('lanes', {}).items():
        if low_only and member != 'native-lifecycle.log':
            continue
        boundary = lane.get('matchedSnapshotCopyBoundary', {})
        counts = boundary.get('countsByState', {})
        gaps = {key: counts[key] for key in ('source-open-failed', 'source-size-failed', 'flush-failed',
                                            'invalid-value', 'inconsistent') if counts.get(key)}
        if gaps:
            copy_gaps[member] = gaps
        if member == 'native-lifecycle.log':
            incomplete_low_copy = boundary.get('incompleteCopyStagesV1')
    return copy_gaps, incomplete_low_copy


def native_low_staged_parse_conflicts(retention):
    if retention.get('snapshotOperationMatched') is not True:
        return {}
    active = 'native-lifecycle.log'
    low = retention.get('lanes', {}).get(active, {})
    reports = dict(low.get('matchedSnapshotRotatedStagedParseComparisons', {}))
    reports[active] = low.get('matchedSnapshotStagedParseComparison', {})
    return {member: report for member, report in reports.items() if report.get('state') == 'counts-differ'}


def native_low_snapshot_gaps(retention):
    if retention.get('snapshotOperationMatched') is not True:
        return {}
    copy_gaps, incomplete = native_export_copy_gaps(retention, low_only=True)
    rotations = {member: gap for member, gap in retention.get('matchedNativeRotationGapsV1', {}).items()
                 if NATIVE_LOW_ROOT_MEMBER.fullmatch(member)}
    return {key: value for key, value in (
        ('matchedNativeExportCopyGapsV1', copy_gaps), ('matchedNativeLowIncompleteCopyV1', incomplete),
        ('matchedNativeRotationGapsV1', rotations),
        ('matchedNativeLowStagedParseConflictsV1', native_low_staged_parse_conflicts(retention))) if value}


def may_overlap_overlay(label):
    return (label in ('between-overlayOpen-and-overlayPress', 'between-overlayPress-and-overlayClose',
                      'unqualified-local-time') or
            (label.startswith('same-local-label-as-') and
             bool({'overlayOpen', 'overlayPress', 'overlayClose'}.intersection(
                 label.removeprefix('same-local-label-as-').split('-and-')))))


def frontend_low_groups_near_overlay(drop_window, key):
    return [group for group in drop_window.get(key, ())
            if group['memberLane'] == 'frontend-trace.log' and (
                group['windowRelation'] == 'unqualified-time' or
                (group['windowRelation'] == 'in-window' and (
                    not drop_window.get('operatorClockCompared') or
                    may_overlap_overlay(group.get('operatorClockRelation') or 'unqualified-local-time'))))]


def overlay_ui_refusal_context(refusal):
    if refusal.get('operatorClockCompared') is True:
        rows = {phase: counts for phase, counts in refusal['residentRowsByOperatorClockV1'].items()
                if may_overlap_overlay(phase)}
        scope, sample_key = 'compared-operator-labels', 'operatorClockRelation'
    else:
        rows = {relation: counts for relation, counts in refusal.get('rowsByLaneAndWindow', {}).get('resident', {}).items()
                if relation in ('in-window', 'unqualified-time')}
        scope, sample_key = 'diagnostic-window-only', 'windowRelation'
    if rows:
        unqualified = {'lane-mismatch', 'unqualified-receipt'}
        qualified = sum(n for counts in rows.values() for state, n in counts.items() if state not in unqualified)
        return dict(retainedResidentRows=rows, timingScope=scope, qualifiedRefusalRows=qualified,
            samples=[sample for sample in refusal['residentSamples'] if sample.get(sample_key) in rows],
            provesPressOrDelivery=False, nextCheck=('review-existing-native-ui-admission-before-recapture' if qualified
                else 'review-unqualified-native-ui-admission-before-recapture'))


def ordinary_capture_gate_preflight(identity):
    """Translate the manifest reading into the next ordinary capture setup check."""
    observed = identity.get('exportVirtualDetail', {}).get('state', 'unreported')
    if observed == 'on':
        setup = 'turn-detail-off-before-ordinary-capture'
    elif observed == 'off':
        setup = 'keep-detail-off-during-ordinary-capture'
    else:
        setup = 'verify-detail-off-before-ordinary-capture'
    return dict(exportTimeSetting=observed, setup=setup, continuousGateProven=False)


def next_isolation_evidence(report):
    """Recommend a collection boundary; never infer a hardware verdict or change a gate."""
    result = dict(highFrequency='keep-off', changesIsolationPolicy=False, physicalOutcomeProven=False,
                  scope='Decision aid using exact retained receipts and independent operator reports. '
                        'No continuous state or physical verification. A short detail window is optional, not automatic.')
    identity = report['fieldIdentity']
    result['ordinaryCaptureGatePreflightV1'] = ordinary_capture_gate_preflight(identity)
    running_state = identity.get('runningNativeBuildV1', {}).get('state')
    if running_state != 'matching-same-writer-executing-marker':
        identity_state = identity.get('state')
        disk_mismatch = identity.get('diskMismatchRunningContextV1', {})
        if (identity_state == 'native-digest-mismatch' and
                disk_mismatch.get('observation', {}).get('state') == 'matching-same-writer-executing-marker'):
            return dict(result, state='reconcile-export-disk-and-running-build', identityIssue=identity_state)
        if identity_state in ('unreadable', 'archive-changed-during-identity', 'manifest-missing',
                              'manifest-ambiguous', 'manifest-over-budget', 'native-digest-invalid-or-ambiguous'):
            byte_evidence = identity.get('archiveByteEvidenceV1', {})
            if identity_state == 'unreadable' and byte_evidence.get('state') in ('empty-file', 'nonempty-all-zero-file'):
                return dict(result, state='return-readable-original-export', identityIssue=identity_state,
                            archiveByteEvidenceV1=byte_evidence)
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
    if 'game-did-not-respond-after-close' in symptoms:
        visual = cycle.get('reportedOverlayDisappearanceV1', {})
        visual_state = visual.get('state')
        if visual_state in ('first-press-before-visual-disappearance', 'first-press-shares-visual-label'):
            result['followUpFirstPressV1'] = dict(state='collect-clearly-after-visual-disappearance',
                observedPressRelation=visual_state, highFrequencyRequired=False,
                scope='Collect the test press after the reported disappearance, with distinct clock intervals.')
        elif visual_state is not None and visual_state != 'first-press-after-visual-disappearance':
            result['followUpFirstPressV1'] = dict(state='collect-comparable-visual-disappearance-and-first-press',
                observedPressRelation=visual_state, highFrequencyRequired=False,
                scope='Record disappearance and first press on the device clock with comparable precision and offset.')
        timing = report.get('win5ReturnGapOperatorClockContextV1', {})
        return_labels = {'between-overlayClose-and-returnPress', 'between-returnPress-and-exportRequested'}
        boundary_labels = {'overlaps-local-label-of-' + name
                           for name in ('overlayClose', 'returnPress', 'exportRequested')}
        continuation_clock_fields = ('previousTerminalClockRelation', 'queueClockRelation',
                                     'workEntryClockRelation', 'nextWaitClockRelation')
        boundary_examples = []
        comparison_sets = [
            {key: row[key] for key in continuation_clock_fields if key in row}
            for row in timing.get('observations', ())
        ]
        comparison_sets.extend(row['operatorClockRelations']
                               for row in timing.get('adjacentRotationContinuationClockV1', ()))
        for relations in comparison_sets:
            labels = set(relations.values())
            if labels & boundary_labels and labels <= return_labels | boundary_labels:
                boundary_examples.append(relations)
        if boundary_examples:
            result['returnContinuationBoundaryReviewV1'] = dict(
                examples=boundary_examples[:8], examplesOmitted=max(0, len(boundary_examples) - 8),
                nextOrdinaryCheck='reconcile-return-continuation-clock-boundary')
        next_checks = {
            'queue-receipt-unobserved': 'locate-terminal-to-queue-receipt',
            'queue-refused': 'review-queue-refusal',
            'work-entry-unobserved': 'locate-queue-to-work-entry-receipt',
            'queue-refused-later-work-and-next-wait-observed': 'identify-later-work-trigger-after-queue-refusal',
            'queue-refused-later-work-observed-next-wait-unobserved': 'identify-later-work-trigger-after-queue-refusal',
            'next-wait-unobserved': 'locate-work-entry-to-next-wait-receipt',
            'queue-work-entry-and-next-wait-observed': 'compare-next-wait-with-observed-game-response',
        }
        stages = [dict(member=row['member'], archiveEntryOccurrence=row['archiveEntryOccurrence'],
                       leaseEdge=row['leaseEdge'], powerGeneration=row['powerGeneration'],
                       isolationHandoffObserved=row.get('isolationHandoffObserved'),
                       **row['retainedContinuationStageV1'],
                       **({'observedIntervalsV1': row['gap']['observedIntervalsV1']}
                          if 'observedIntervalsV1' in row.get('gap', {}) else {}),
                       **({'maintenanceSuccessWithoutQueueReceiptV1': True}
                          if row['retainedContinuationStageV1']['state'] == 'queue-receipt-unobserved'
                          and row.get('gap', {}).get('previousTerminalPollPathV1') == 'maintenance'
                          and row.get('gap', {}).get('previousTerminalOutcomeV1') == 'reported-zero-exit'
                          else {}),
                       **({'visualDisappearanceRelationsV1': row['visualDisappearanceRelationsV1']}
                          if 'visualDisappearanceRelationsV1' in row else {}))
                  for row in timing.get('observations', ())
                  if row['previousTerminalClockRelation'] in return_labels and
                  all(row[key] in return_labels for key in ('queueClockRelation', 'workEntryClockRelation',
                                                            'nextWaitClockRelation') if key in row)]
        unmatched = [row for row in timing.get('unmatchedContinuationClockV1', {}).get('witnesses', ())
                     if row['operatorClockRelation'] in return_labels]
        adjacent = []
        for row in timing.get('adjacentRotationContinuationClockV1', ()):
            relations = row['operatorClockRelations']
            compared = ('terminal', 'queue', *(stage for stage in ('workEntry', 'nextWait') if stage in row))
            if all(relations.get(stage) in return_labels for stage in compared):
                stage = row['retainedContinuationStageV1']['state']
                check = next_checks[stage]
                if row.get('reportedLeaseCloseClockRelation') in return_labels:
                    check = 'review-reported-lease-close-before-next-wait'
                adjacent.append(dict(row, nextOrdinaryCheck=check))
        if adjacent:
            checks = {row['nextOrdinaryCheck'] for row in adjacent}
            priority = ('review-reported-lease-close-before-next-wait',
                        'identify-later-work-trigger-after-queue-refusal', 'review-queue-refusal',
                        'locate-queue-to-work-entry-receipt', 'locate-work-entry-to-next-wait-receipt',
                        'compare-next-wait-with-observed-game-response')
            next_check = next(check for check in priority if check in checks)
            result['adjacentRotationContinuationReviewV1'] = dict(
                observations=adjacent, nextOrdinaryCheck=next_check,
                sameQueuedItemProven=False, operatorOverlayJoinProven=False, gameConsumptionProven=False)
        if unmatched:
            result['unmatchedReturnContinuationReviewV1'] = dict(
                observations=unmatched, nextOrdinaryCheck='review-adjacent-retained-lifecycle-members',
                crossMemberPairingPerformed=False, operatorOverlayJoinProven=False, gameConsumptionProven=False)
        if stages:
            for stage in stages:
                stage['nextOrdinaryCheck'] = next_checks[stage['state']]
            result['returnContinuationReviewV1'] = dict(
                observations=stages, operatorOverlayJoinProven=False, gameConsumptionProven=False,
                scope='Retained receipt stages whose compared local labels fall inside the reported return interval.')
    if 'ymcc-did-not-respond-in-overlay' in symptoms:
        if refusal := overlay_ui_refusal_context(report.get('gamepadUiRefusalWindowV1', {})):
            result['overlayNativeUiRefusalReviewV1'] = refusal
        dedup = frontend_low_groups_near_overlay(report.get('frontendDropWindowV1', {}), 'lowDedupGroupsV1')
        if dedup:
            result['overlayLowDedupReviewV1'] = dict(groups=dedup, provesPriorDispatch=False,
                scope='Retained same-writer dedup observations; no attribution to an operator press or prior dispatch.')
        ipc = report.get('gamepadIpcFailureContextV1', {})
        if ipc.get('state') == 'targeted-retained-rows-reviewed':
            low = ipc.get('retainedRowsByLane', {}).get('low', {})
            in_window, unqualified = (low.get(k, 0) for k in ('in-window', 'unqualified-time'))
            compared = ipc.get('operatorClockCompared') is True
            phases = {label: counts for label, counts in ipc.get('lowRowsByOperatorClockV1', {}).items()
                      if may_overlap_overlay(label)}
            relevant_failure = bool(phases) if compared else bool(in_window or unqualified)
            if relevant_failure:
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
                if compared:
                    witnesses = [w for w in ipc.get('lowOperatorClockWitnessesV1', ())
                                 if w['operatorClockRelation'] in phases]
                    result['overlayLowIpcFailureReviewV1'].update(rowsByOperatorClockV1=phases, witnesses=witnesses,
                        lowMainTargetUnavailableWitnessesV1=[w for w in witnesses if
                            w['event'] == 'ipc-response-gamepad-main-target-unavailable'])
            rejected = ipc.get('rejectedRowsByLaneAndWindowV1', {}).get('low', {})
            relevant = {relation: rejected[relation] for relation in ('in-window', 'unqualified-time')
                        if rejected.get(relation)}
            rejected_phases = {phase: counts for phase, counts in ipc.get('lowRejectedRowsByOperatorClockV1', {}).items()
                               if may_overlap_overlay(phase)}
            relevant_rejection = bool(rejected_phases) if compared else bool(relevant)
            if relevant_rejection:
                result['overlayLowIpcRejectedReviewV1'] = dict(
                    nextCheck='review-low-frequency-gamepad-ipc-row-format',
                    rowsByWindowRelation=relevant, rawRowSamplesV1=ipc.get('lowRejectedRowSamplesV1', []),
                    provesTargetFailure=False,
                    scope='Same export writer and reported event name. Rejected shapes are not failure '
                          'witnesses. Unqualified time may be outside the window.')
                if compared:
                    result['overlayLowIpcRejectedReviewV1'].update(rowsByOperatorClockV1=rejected_phases,
                        rawRowSamplesV1=[w for w in ipc.get('lowRejectedOperatorClockSamplesV1', ())
                                         if w['operatorClockRelation'] in rejected_phases])
    low_retention_gap = frontend_low_retention_gap(report.get('frontendLowParseCoverageV1', {}))
    if not joined and 'ymcc-did-not-respond-in-overlay' in symptoms:
        drop_window = report.get('frontendDropWindowV1', {})
        groups = {key: frontend_low_groups_near_overlay(drop_window, key)
                  for key in ('groups', 'unlinkedGroupsV1')}
        if any(groups.values()) or report.get('frontendLowParseWarningsV1') or low_retention_gap:
            result['unjoinedFrontendLowDropReviewV1'] = dict(
                retainedRowsByLinkState={
                    'valid-link': sum(group['rows'] for group in groups['groups']),
                    'no-qualified-link': sum(group['rows'] for group in groups['unlinkedGroupsV1'])},
                lowParseWarningsPresent=bool(report.get('frontendLowParseWarningsV1')),
                nextCheck='review-existing-frontend-low-receipts-and-parse-coverage',
                scope='Same export writer; diagnostic window, narrowed by comparable overlay labels when present. '
                      'Unqualified time may be outside the window. '
                      'No operator press, overlay cycle, or isolation generation attribution.')
            if low_retention_gap:
                result['unjoinedFrontendLowDropReviewV1']['lowRetentionGapV1'] = low_retention_gap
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
        rejected_source = window.get('unjoinedNativeSourceStagesV1', {})
        source_groups = [group for group in rejected_source.get('groups', ())
                         if group['windowRelation'] in relations]
        unlinked_source = [group for group in window.get('unlinkedLeaseReceiptsV1', {}).get('groups', ())
                           if group['windowRelation'] in relations and group.get('nativeSourceBlockersV1')]
        if source_groups or unlinked_source:
            result['unjoinedNativeSourceReviewV1'] = dict(rejectedOverlayGroups=source_groups,
                missingOverlayGroups=unlinked_source,
                scope='Retained low-frequency source blockers only; no operator or physical attribution.')
        stage_coverage = window.get('leaseStageCoverage', {})
        incomplete_stages = stage_coverage.get('rowsOverLimit') or stage_coverage.get('rowsWithoutByteLocator')
        if incomplete_stages:
            result['leaseStageCoverage'] = stage_coverage
        if ui_rows:
            return dict(result, state='review-unlinked-low-frequency-ui-request-before-recapture',
                        retainedWindowState=window.get('state'), operatorJoinState=join,
                        unlinkedUiRowsByRelationV1=ui_rows,
                        unlinkedWorkerRowsByRelationV1=workers, unlinkedLeaseGroupsV1=leases)
        if workers or leases or inventory_groups or source_groups:
            return dict(result, state='review-unlinked-low-frequency-downstream-before-recapture',
                        retainedWindowState=window.get('state'), operatorJoinState=join,
                        unlinkedWorkerRowsByRelationV1=workers, unlinkedLeaseGroupsV1=leases)
        if incomplete_stages:
            return dict(result, state='resolve-low-frequency-lease-stage-index-before-recapture',
                        retainedWindowState=window.get('state'), operatorJoinState=join)
        if report.get('nativeLowParseWarningsV1'):
            return dict(result, state='review-native-low-parse-warnings-before-recapture',
                        retainedWindowState=window.get('state'), operatorJoinState=join)
        frontend_review = result.get('unjoinedFrontendLowDropReviewV1', {})
        if (any(frontend_review.get('retainedRowsByLinkState', {}).values()) or
                frontend_review.get('lowParseWarningsPresent')):
            return dict(result, state='review-existing-frontend-low-evidence-before-recapture',
                        retainedWindowState=window.get('state'), operatorJoinState=join)
        if missing is not None:
            return dict(result, state='resolve-operator-observation-prerequisite',
                        retainedWindowState=window.get('state'), operatorJoinState=join)
        if 'overlayLowIpcFailureReviewV1' in result:
            return dict(result, state='review-existing-low-gamepad-ipc-before-recapture',
                        retainedWindowState=window.get('state'), operatorJoinState=join)
        native_refusal = result.get('overlayNativeUiRefusalReviewV1', {})
        if native_refusal.get('qualifiedRefusalRows'):
            return dict(result, state=native_refusal['nextCheck'],
                        retainedWindowState=window.get('state'), operatorJoinState=join)
        if 'overlayLowIpcRejectedReviewV1' in result:
            return dict(result, state='review-unqualified-low-gamepad-ipc-before-recapture',
                        retainedWindowState=window.get('state'), operatorJoinState=join)
        if 'overlayLowDedupReviewV1' in result:
            return dict(result, state='review-existing-low-gamepad-dedup-before-recapture',
                        retainedWindowState=window.get('state'), operatorJoinState=join)
        if native_refusal:
            return dict(result, state=native_refusal['nextCheck'],
                        retainedWindowState=window.get('state'), operatorJoinState=join)
        if frontend_review.get('lowRetentionGapV1'):
            return dict(result, state='verify-frontend-low-retention-before-recapture',
                        retainedWindowState=window.get('state'), operatorJoinState=join)
        if window.get('state') in ('no-edge-in-window', 'no-new-admission-receipts-retained',
                                   'no-retained-admission-evidence'):
            presence = report.get('isolationWindowLanePresenceV1', {})
            main_window = [dict(member=row['member'], archiveEntryOccurrence=row['archiveEntryOccurrence'],
                                **row['mainWindowSelectionContextV1'])
                           for row in presence.get('members', ()) if row.get('lane') == 'native-low' and
                           row.get('mainWindowSelectionContextV1', {}).get('rows')]
            if presence.get('exportWriterKnown') is True and main_window:
                return dict(result, state='verify-game-overlay-entry-before-recapture',
                            retainedWindowState=window['state'], operatorJoinState=join,
                            mainWindowSelectionReviewV1=dict(members=main_window,
                                nextCheck='confirm-game-overlay-rather-than-main-window',
                                provesOverlayAbsent=False))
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
    if symptoms & {'game-responded-in-overlay', 'ymcc-did-not-respond-in-overlay'}:
        def may_touch_open(label):
            return (label in (*during_open, 'unqualified-local-time') or
                    shares_boundary(label, 'overlayOpen', 'overlayPress', 'overlayClose'))

        source_groups = [group for group in leases if group.get('nativeSourceBlockersV1') and
                         may_touch_open(group['operatorClockRelation'])]
        if source_groups:
            return dict(result, state='review-same-edge-low-frequency-native-source-blockers',
                        linkedNativeSourceReviewV1=dict(groups=source_groups,
                            scope='Same-edge retained source filtering receipts. Tied or unqualified clock labels '
                                  'do not order the receipts relative to a press. No physical absence, terminal '
                                  'failure, or attribution to an operator press is established.'))
        cold_gate = [group for group in workers if group['reason'] == 'native-visibility-cold-return-not-ready' and
                     may_touch_open(group['operatorClockRelation'])]
        if cold_gate:
            return dict(result, state='review-same-edge-low-frequency-cold-return-gate',
                        linkedColdReturnGateReviewV1=dict(groups=cold_gate,
                            scope='Same-edge worker did not continue toward hide on that evaluation. '
                                  'Does not identify the cold-return substage, prove order at the press, '
                                  'or establish physical input or the result of a later evaluation.'))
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
            frontendSuccessTraceActionsInReviewedSource=list(FRONTEND_SUCCESS_TRACE_ACTIONS),
            provesActionDelivery=False,
            scope='Reviewed frontend source only, not a claim about the running bundle. '
                  'Existing detail does not add frontend success rows for unsupported actions. '
                  'Game input leak or return detail windows are separate.')
        action_window = report.get('uiActionLinkWindowV1', {})
        if coverage := ui_native_only_trace_coverage(action_window):
            result['ymccOverlayInputReviewV1']['nativeOnlyTraceCoverageV1'] = coverage
        if pairs := action_window.get('residentFrontendPageNavigationPairsByActionV1'):
            result['ymccOverlayInputReviewV1'].update(
                nextCheck='review-retained-page-navigation-and-reported-test-action',
                residentPageNavigationContextV1=dict(
                    pairsByAction=pairs,
                    keyIndexLimited=bool(action_window.get('rowsBeyondKeyLimit') or
                                         action_window.get('undatedRowsBeyondKeyLimit')),
                    operatorPressJoinProven=False,
                    scope='Same-writer retained frontend start and completion pairs in the diagnostic window.'))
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
        if low_retention_gap:
            result['ymccOverlayInputReviewV1'].update(
                nextCheck='verify-frontend-low-retention-before-interpreting-drop-counts',
                lowRetentionGapV1=low_retention_gap)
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
        restore_failures = [group for group in same_power
                            if group['phase'] in ('display-child-restore-incomplete', 'surface-return-exception') and
                            (group['operatorClockRelation'] == after_close or
                             shares_boundary(group['operatorClockRelation'], 'overlayClose', 'returnPress'))]
        if restore_failures:
            return dict(result, state='review-low-frequency-surface-restore-failure-at-return-press',
                        surfaceRestoreFailureGroupsV1=restore_failures)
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
    if (returned and 'game-did-not-respond-after-close' in symptoms and
            'followUpFirstPressV1' not in result):
        progress_coverage = report.get('win5IsolationReturnHandoffArchiveContextV1', {}).get(
            'isolationReturnProgressCoverageV1', {})
        ordinary_continuation = result.get('returnContinuationReviewV1', {}).get('observations', ())
        unfinished_stages = ('queue-refused-later-work-observed-next-wait-unobserved',
                             'queue-refused-later-work-and-next-wait-observed', 'queue-refused',
                             'work-entry-unobserved', 'next-wait-unobserved')
        unfinished = next((row for stage in unfinished_stages for row in ordinary_continuation
                           if row['state'] == stage), None)
        # A successful maintenance terminal narrows where to review. The
        # producer also checks live lease state before emitting a queue receipt.
        if unfinished is None and 'referenceReturnContinuationMarkersV1' in report:
            unfinished = next((row for row in ordinary_continuation
                               if row.get('maintenanceSuccessWithoutQueueReceiptV1') is True), None)
        if (progress_coverage.get('state') == 'index-coverage-incomplete' or
                any(progress_coverage.get(key) for key in ('edgesOmitted', 'returnRowsBeyondEdgeLimit',
                                                           'continuationRowsBeyondReceiptLimit'))):
            result['postCloseDetailDeferredV1'] = dict(window='post-close-input-return',
                nextStep='resolve-low-frequency-return-continuation-index', coverage=progress_coverage)
            if not windows:
                return dict(result, state='resolve-low-frequency-return-continuation-index-before-sampling')
        elif unfinished:
            result['postCloseDetailDeferredV1'] = dict(window='post-close-input-return',
                nextStep=unfinished['nextOrdinaryCheck'])
            if not windows:
                return dict(result, state='review-retained-return-continuation-before-sampling')
        elif 'adjacentRotationContinuationReviewV1' in result:
            result['postCloseDetailDeferredV1'] = dict(window='post-close-input-return',
                nextStep=result['adjacentRotationContinuationReviewV1']['nextOrdinaryCheck'])
            if not windows:
                return dict(result, state='review-adjacent-return-continuation-before-sampling')
        elif 'returnContinuationBoundaryReviewV1' in result:
            result['postCloseDetailDeferredV1'] = dict(window='post-close-input-return',
                nextStep=result['returnContinuationBoundaryReviewV1']['nextOrdinaryCheck'])
            if not windows:
                return dict(result, state='review-return-continuation-clock-boundary-before-sampling')
        elif 'unmatchedReturnContinuationReviewV1' in result:
            result['postCloseDetailDeferredV1'] = dict(window='post-close-input-return',
                nextStep='review-adjacent-retained-lifecycle-members')
            if not windows:
                return dict(result, state='review-unmatched-return-continuation-before-sampling')
        else:
            windows.append('post-close-input-return')
    if windows:
        # A receipt earlier than a press is still not a stable-state witness.
        # A competing transition in the same interval (or with unresolved
        # timing) makes the existing low lane the next source to review.
        return_phases = {'before-return', 'restore-wait', 'config-returned', 'restored', 'restored-config',
                         'restored-old-config', 'handoff-config-returned'}
        enter_phases = {'before-hide', 'hide-wait', 'config-cycle-accepted'}
        transitions = set()
        witnesses = []
        for group in leases:
            phase, label = group['phase'], group['operatorClockRelation']
            target = None
            if ('overlay-input-leak' in windows and phase in return_phases and
                    (label in (before_press, 'unqualified-local-time') or
                     shares_boundary(label, 'overlayOpen', 'overlayPress'))):
                target = 'overlay-input-leak'
            if ('post-close-input-return' in windows and phase in enter_phases and
                    (label in (after_close, 'unqualified-local-time') or
                     shares_boundary(label, 'overlayClose', 'returnPress'))):
                target = 'post-close-input-return'
            if target is not None:
                transitions.add((target, phase, label))
                if group.get('examples'):
                    witnesses.append(dict(window=target, **group))
        if transitions:
            return dict(result,state='review-competing-low-frequency-transition',
                        prePressTransitions=[dict(window=target,phase=phase,clockRelation=label)
                                             for target,phase,label in sorted(transitions)],
                        prePressTransitionWitnessesV1=witnesses)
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
        copy_gaps, incomplete_low_copy = native_export_copy_gaps(retention)
        if copy_gaps or incomplete_low_copy:
            if incomplete_low_copy:
                result['matchedNativeLowIncompleteCopyV1'] = incomplete_low_copy
            return dict(result, state='review-matched-native-export-copy-boundary-before-sampling',
                        matchedNativeExportCopyGapsV1=copy_gaps, candidateDetailWindowsV1=windows)
        if retention.get('snapshotOperationMatched') is True and retention.get('matchedNativeRotationGapsV1'):
            return dict(result, state='review-matched-native-rotation-gap-before-sampling',
                        matchedNativeRotationGapsV1=retention['matchedNativeRotationGapsV1'],
                        candidateDetailWindowsV1=windows)
        if parse_conflicts := native_low_staged_parse_conflicts(retention):
            return dict(result, state='review-matched-native-low-staged-parse-before-sampling',
                        matchedNativeLowStagedParseConflictsV1=parse_conflicts, candidateDetailWindowsV1=windows)
        gate = report.get('detailGateContextV1', {})
        operator_gate_conflict = gate.get('windowReconciliationRequired') is True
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
                gateSource=gate.get('gateSource', 'domainLogs.virtual'),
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
        if symptoms == {'game-did-not-respond-after-close'} and 'followUpFirstPressV1' in result:
            state = result['followUpFirstPressV1']['state']
        if (symptoms == {'ymcc-did-not-respond-in-overlay'} and
                not report.get('nativeLowParseWarningsV1') and not report.get('frontendLowParseWarningsV1')):
            native_refusal = result.get('overlayNativeUiRefusalReviewV1', {})
            if 'overlayLowIpcFailureReviewV1' in result:
                state = 'review-existing-low-gamepad-ipc-before-recapture'
            elif native_refusal.get('qualifiedRefusalRows'):
                state = native_refusal['nextCheck']
            elif 'overlayLowIpcRejectedReviewV1' in result:
                state = 'review-unqualified-low-gamepad-ipc-before-recapture'
            elif native_refusal:
                state = native_refusal['nextCheck']
        return dict(result,state=state,
                    workerReasons=worker_reasons, symptoms=sorted(symptoms))
    if unobserved:
        return dict(result, state='collect-missing-operator-press-observations')
    if observations:
        if index_gaps:
            return dict(result, state='resolve-low-frequency-index-despite-normal-observations',
                        incompleteLowFrequencyIndexesV1=index_gaps)
        if snapshot_gaps := native_low_snapshot_gaps(report.get('isolationRetentionContextV1', {})):
            return dict(result, state='review-matched-native-low-retention-despite-normal-observations',
                        **snapshot_gaps)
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
        if report.get('detailGateContextV1', {}).get('windowReconciliationRequired') is True:
            return dict(result, state='reconcile-operator-detail-gate-before-qualifying-ordinary-window')
    return dict(result,state='no-linked-disagreement-demonstrated')


def detail_gate_context(identity, start, end, note=None):
    """Keep observed gate history distinct from a setting claimed by the operator or export."""
    exported = identity.get('exportVirtualDetail', {}).get('state', 'unreported')
    result = dict(gateSource='domainLogs.virtual', exportTimeSetting=exported,
                  operatorSetting='unreported', timelineReference='none', continuousGateProven=False,
                  relevantSampleCoverageProven=False, receiptAdmissionDependsOnGate=False,
                  scope='The operator reports the unified detail switch; both export fields observe the same '
                        'Native gate. This does not establish actual consumer capture, delivery or retention, '
                        'and does not affect low-lane receipt eligibility.')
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
        timeline = virtual_gate_window_evidence(identity, (start, end), expected, admitted=True)
        result['timeline'] = timeline
        if result['timelineReference'] == 'operator-reported-setting':
            # An observation exactly at the inclusive start supersedes the pre-window baseline.
            corrected_at_start = any(datetime.fromisoformat(row['timeLocal']) == start and row['value'] == expected
                                     for row in timeline['observationsInWindow'])
            baseline = timeline['lastObservationBeforeWindow']
            result['windowReconciliationRequired'] = timeline['orderedWriterHistoryQualified'] and (
                any(row['value'] != expected for row in timeline['observationsInWindow']) or
                (baseline is not None and baseline['value'] != expected and not corrected_at_start))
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
    if result['snapshotOperationMatched']:
        low = result['lanes']['native-lifecycle.log']
        if comparison := common.get('nativeLifecycleStagedParseComparisonV1'):
            low['matchedSnapshotStagedParseComparison'] = comparison
        if rotated := common.get('nativeLifecycleRotatedStagedParseComparisonsV1'):
            low['matchedSnapshotRotatedStagedParseComparisons'] = rotated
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


def _identity_report(delivery, field, *, require_return_continuation=False, package_reference=None):
    if package_reference is None:
        package, receipt_path = delivery / 'YeManCC.zip', delivery / 'DELIVERY-VERIFIED.json'
    else:
        package, receipt_path = package_reference
    receipt = json.loads(receipt_path.read_bytes())
    required = ('native-foreground-admission', 'overlay-edge', 'worker-decision')
    if require_return_continuation:
        required += ('helperTerminalPollPathV1', 'return-continuation-queue', 'return-continuation-work-entry',
                     'previousHelperAttemptId', 'returnContinuationObservedTick', 'queueSubmission')
    report = _package_field_identity(package, receipt, field, required)
    if require_return_continuation:
        report['referenceReturnContinuationMarkersV1'] = dict(verified=list(required[3:]), fieldReceiptsProven=False)
    return report


def _package_field_identity(package, receipt, field, required_markers):
    build = receipt.get('nativeBuildId') if isinstance(receipt, dict) else None
    if not isinstance(build, str) or not SHA256.fullmatch(build):
        raise ValueError('expected a delivery receipt with nativeBuildId')
    marker = NATIVE_BUILD_MARKER + build.lower()
    markers = dict.fromkeys((marker, *required_markers), False)
    package_sha, native = package_identity(package, receipt, native_markers=markers)
    missing = [name for name, found in markers.items() if not found]
    if missing:
        raise ValueError('delivery EXE lacks required markers: ' + ', '.join(missing))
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


def check_field_identity(delivery, field, *, operator_note=None, require_return_continuation=False,
                         package_reference=None):
    # Bind the note before reading identity so a swapped ZIP cannot inherit it.
    cycle = None
    note_rejected = False
    if operator_note is not None:
        try:
            cycle = load_operator_template(field, operator_note)
        except (ValueError, OSError, *ZIP_READ_ERRORS):
            note_rejected = True
    identity_options = {'require_return_continuation': True} if require_return_continuation else {}
    if package_reference is not None:
        identity_options['package_reference'] = package_reference
    return _identity_only_result(_identity_report(delivery, field, **identity_options), cycle, note_rejected)


def _identity_only_result(report, cycle, note_rejected=False):
    report.update(scope='Build identity preflight only; no action window or retained receipt review.')
    if note_rejected:
        report['operatorNoteWithoutWindowV1'] = dict(
            state='note-unreadable-or-unqualified', retainedOverlayJoinV1='not-evaluated')
    elif cycle is not None:
        note, times = cycle
        identity = report['fieldIdentity']
        bound = identity.get('zipSha256') == note['fieldZipSha256']
        report['operatorNoteWithoutWindowV1'] = dict(
            note if bound else {}, state='retained-without-window' if bound else 'field-zip-sha-mismatch',
            retainedOverlayJoinV1='not-evaluated')
        if bound:
            report['operatorNoteWithoutWindowV1']['operatorObservationV1'] = operator_observation(note, times, identity)
    if report['fieldIdentity'].get('runningNativeBuildV1', {}).get('state') != 'matching-same-writer-executing-marker':
        return dict(report, nextEvidenceDecisionV1=next_isolation_evidence(report))
    return dict(report, state='field-build-qualified-window-unreviewed', nextEvidenceDecisionV1=dict(
        state='collect-or-verify-device-local-action-window', highFrequency='keep-off',
        ordinaryCaptureGatePreflightV1=ordinary_capture_gate_preflight(report['fieldIdentity']),
        changesIsolationPolicy=False, physicalOutcomeProven=False))


def adjacent_return_continuation_candidates(audit, progress_by_member):
    coverage = audit.get('commonEvidence', {}).get('nativeLowParseCoverage', {})
    if (audit['memberReadCoverageComplete'] is not True or coverage.get('state') != 'retained-members-parsed' or
            coverage.get('duplicateRootMembers')):
        return []
    older = progress_by_member.get(('native-lifecycle.log.1', 0), {})
    active = progress_by_member.get(('native-lifecycle.log', 0), {})
    receipts = active.get('continuationWithoutIndexedReturnV1', {})
    waits = active.get('waitsWithoutIndexedReturnV1', {})
    closes = active.get('closesWithoutIndexedReturnV1', {})
    if (not receipts or receipts['rowsOmitted'] or any(
            member.get(key) for member in (older, active) for key in
            ('edgesOmitted', 'returnRowsBeyondEdgeLimit', 'continuationRowsBeyondReceiptLimit'))):
        return []
    candidates = []
    for row in older.get('rows', ()):
        series = row.get('portRefreshSeriesEvidence', {})
        attempts = series.get('attempts', ())
        if (row['state'] != 'port-wait-observed-no-restore-close' or not attempts or
                series['state'] != 'incomplete-target-evidence' or any(series.get(key) for key in
                ('attemptsOmitted', 'attemptLimitReached', 'unverifiedWaitObserved', 'unpairedTerminalObserved',
                 'returnContinuationWithoutNextWaitV1'))):
            continue
        attempt = attempts[-1]
        clock = attempt.get('terminalObservationClockV1', {})
        tick = clock.get('waitCaptureToTerminalObservationV1', {}).get('terminalObservationTick')
        stamp = local_stamp(attempt.get('terminalTimeLocal'))
        if (attempt['outcome'] != 'reported-zero-exit' or clock.get('reportedPollPathV1') != 'maintenance' or
                tick is None or stamp is None or 'refreshAttemptEdge' not in attempt or
                attempt['targetIndex'] >= attempt['reportedTargetCount'] or
                any(prior['targetIndex'] >= attempt['targetIndex'] for prior in attempts[:-1])):
            continue
        same_attempt = [receipt for receipt in receipts['witnesses']
                        if receipt['previousHelperAttemptId'] == attempt['helperAttempt'][0]]
        matches = [receipt for receipt in same_attempt if
                   (receipt['powerGeneration'], receipt['edge'], receipt['sourceRoot'],
                    receipt['previousHelperAttemptId'], receipt['refreshAttemptEdge'],
                    receipt['refreshTargetIndex'], receipt['refreshTargetCount']) ==
                   (row['powerGeneration'], row['edge'], row['sourceRoot'], attempt['helperAttempt'][0],
                    attempt['refreshAttemptEdge'], attempt['targetIndex'], attempt['reportedTargetCount'])]
        phases = [receipt['phase'] for receipt in matches]
        if len(matches) != len(same_attempt) or phases not in (
                ['return-continuation-queue'], ['return-continuation-queue', 'return-continuation-work-entry']):
            continue
        queue = matches[0]
        queue_time = local_stamp(queue.get('reportedTimeLocal'))
        queue_tick = queue['returnContinuationObservedTick']
        if queue_time is None or queue_time < stamp or queue_tick < tick:
            continue
        candidate = dict(state='matching-reported-attempt-across-rotation',
            terminal=dict(member='native-lifecycle.log.1', archiveEntryOccurrence=0, receipt=attempt['terminal'],
                          reportedTimeLocal=attempt['terminalTimeLocal'], observedTick=tick),
            queue=dict(queue, member='native-lifecycle.log', archiveEntryOccurrence=0),
            observedIntervalsV1=[dict(fromStage='previousTerminal', toStage='queueReceipt', elapsedMs=queue_tick-tick)],
            sameQueuedItemProven=False, gameConsumptionProven=False)
        if len(matches) == 2:
            work = matches[1]
            work_time = local_stamp(work.get('reportedTimeLocal'))
            if work_time is None or work_time < queue_time or work['returnContinuationObservedTick'] < queue_tick:
                continue
            candidate['workEntry'] = dict(work, member='native-lifecycle.log', archiveEntryOccurrence=0)
            candidate['observedIntervalsV1'].append(dict(fromStage='queueReceipt', toStage='workEntry',
                elapsedMs=work['returnContinuationObservedTick'] - queue_tick))
            if waits and not waits['rowsOmitted'] and not closes.get('rowsOmitted'):
                lease = (row['powerGeneration'], row['edge'], row['sourceRoot'])
                def for_lease(witness):
                    return (witness['powerGeneration'], witness['edge'], witness['sourceRoot']) == lease

                same_lease_waits = [wait for wait in waits['witnesses'] if for_lease(wait)]
                if len(same_lease_waits) == 1:
                    wait = same_lease_waits[0]
                    preceding_close = next((close for close in closes.get('witnesses', ()) if for_lease(close)
                                            and close['receipt']['line'] < wait['receipt']['line']), None)
                    if preceding_close is not None:
                        candidate['reportedLeaseCloseBeforeNextWaitV1'] = dict(
                            preceding_close, member='native-lifecycle.log', archiveEntryOccurrence=0)
                    if (preceding_close is None and wait.get('targetIndex') == attempt['targetIndex'] + 1 and
                            wait['targetCount'] == attempt['reportedTargetCount'] and
                            wait['attemptId'] != attempt['helperAttempt'][0] and
                            wait['refreshAttemptEdge'] >= attempt['refreshAttemptEdge'] and
                            wait['captureBeginTick'] >= work['returnContinuationObservedTick'] and
                            local_stamp(wait['reportedTimeLocal']) >= work_time and
                            wait['receipt']['line'] > work['receipt']['line']):
                        candidate['nextWait'] = dict(wait, member='native-lifecycle.log', archiveEntryOccurrence=0)
                        candidate['observedIntervalsV1'].append(dict(fromStage='workEntry', toStage='nextWaitCaptureEnd',
                            elapsedMs=wait['captureEndTick'] - work['returnContinuationObservedTick']))
        candidates.append(candidate)
    return candidates


def isolation_return_handoff_archive_context(audit, operation, *, expand_return_edges=False):
    """Project bounded same-member witnesses; not an operator-window decision."""
    if audit.get('crcFirstBadEntry') is not None or not operation:
        return None
    writer = {key: operation[key] for key in ('writerPid', 'writerProcessCreation100ns')}
    observations, omitted = [], 0
    return_only, return_only_omitted = [], 0
    unanchored_members = []
    unanchored_members_omitted = unanchored_witnesses_omitted = 0
    progress_by_member = {}
    handoff_limit = 1024 if expand_return_edges else 8
    edges_omitted, rows_beyond_edge_limit, continuation_rows_beyond_limit = 0, 0, 0
    unanchored_wait_rows_omitted = unanchored_close_rows_omitted = 0
    for entry in audit['files']:
        member = entry['file']
        occurrence = entry.get('archiveEntryOccurrence')
        if (entry.get('containerOnly') or 'container' in entry or not NATIVE_LOW_ROOT_MEMBER.fullmatch(member) or
                type(occurrence) is not int or occurrence < 0):
            continue
        progress = entry.get('nativeForegroundConfigurationReturnProgress', {}).get('native-foreground-isolation', {})
        if progress.get('reportedExportWriter') != writer:
            continue
        progress_by_member[member, occurrence] = progress
        edges_omitted += progress.get('edgesOmitted', 0)
        rows_beyond_edge_limit += progress.get('returnRowsBeyondEdgeLimit', 0)
        continuation_rows_beyond_limit += progress.get('continuationRowsBeyondReceiptLimit', 0)
        unanchored_wait_rows_omitted += progress.get('waitsWithoutIndexedReturnV1', {}).get('rowsOmitted', 0)
        unanchored_close_rows_omitted += progress.get('closesWithoutIndexedReturnV1', {}).get('rowsOmitted', 0)
        if unanchored := progress.get('continuationWithoutIndexedReturnV1'):
            if len(unanchored_members) < 8:
                unanchored_members.append(dict(member=member, archiveEntryOccurrence=occurrence, **unanchored))
                unanchored_witnesses_omitted += unanchored.get('rowsOmitted', 0)
            else:
                unanchored_members_omitted += 1
        for row in progress['rows']:
            handoff = row.get('isolationToReturnHandoffV1')
            series = row.get('portRefreshSeriesEvidence', {})
            if handoff:
                if len(observations) >= handoff_limit:
                    omitted += 1
                    continue
                observation = dict(handoff, isolationHandoffObserved=True)
                observations.append(observation)
            else:
                # Return targets can advance even when no distinct isolation helper was pending.
                if not (series.get('interTargetReceiptGapsV1', {}).get('gaps') or
                        series.get('returnDisableFailuresV1', {}).get('qualifiedAttempts') or
                        series.get('returnContinuationWithoutNextWaitV1')):
                    continue
                if len(return_only) >= handoff_limit:
                    return_only_omitted += 1
                    continue
                observation = dict(isolationHandoffObserved=False, configurationReturn=row['configurationReturn'])
                return_only.append(observation)
            observation.update(member=member, archiveEntryOccurrence=occurrence,
                               leaseEdge=row['edge'], powerGeneration=row['powerGeneration'])
            if series:
                observation['returnRefreshSeriesV1'] = series
            if 'reportedClose' in row:
                observation['reportedLeaseCloseV1'] = dict(state=row['state'], locator=row['reportedClose'])
    read_complete = audit['memberReadCoverageComplete']
    omitted_counts = dict(continuationRowsBeyondReceiptLimit=continuation_rows_beyond_limit,
                          returnSeriesWithoutHandoffOmitted=return_only_omitted,
                          listedHandoffsOmitted=omitted, unanchoredMembersOmitted=unanchored_members_omitted,
                          unanchoredWitnessesOmitted=unanchored_witnesses_omitted,
                          unanchoredWaitRowsOmitted=unanchored_wait_rows_omitted,
                          unanchoredCloseRowsOmitted=unanchored_close_rows_omitted)
    index_incomplete = bool(edges_omitted or rows_beyond_edge_limit or any(omitted_counts.values()) or not read_complete)
    if observations or return_only or unanchored_members or index_incomplete:
        rotation_candidates = adjacent_return_continuation_candidates(audit, progress_by_member)
        return dict(archiveSha256=audit['zipSha256'], memberReadCoverageComplete=audit['memberReadCoverageComplete'],
                    **({'adjacentRotationContinuationCandidatesV1': rotation_candidates} if rotation_candidates else {}),
                    reportedExportWriter=writer, operatorWindowApplied=False, physicalReturnProven=False,
                    gameConsumptionProven=False, observations=observations, listedHandoffsOmitted=omitted,
                    **({'returnSeriesWithoutHandoffV1': return_only} if return_only else {}),
                    **({'continuationWithoutIndexedReturnV1': dict(members=unanchored_members,
                         membersOmitted=unanchored_members_omitted)} if unanchored_members else {}),
                    isolationReturnProgressCoverageV1=dict(edgesOmitted=edges_omitted,
                        returnRowsBeyondEdgeLimit=rows_beyond_edge_limit,
                        **{key: count for key, count in omitted_counts.items() if count},
                        state='index-coverage-incomplete' if index_incomplete else 'no-index-limit-reported'),
                    scope='Retained handoffs, independent return series and adjacent rotation candidates. Operator window not applied.')
    return None


def isolation_return_gap_clock_context(handoffs, operator_clock, visual=None):
    if not operator_clock or not handoffs.get('memberReadCoverageComplete'):
        return None
    observations = []

    visual_clock = ()
    if visual and visual['state'] in ('first-press-before-visual-disappearance', 'first-press-shares-visual-label',
                                     'first-press-after-visual-disappearance'):
        visual_stamp, _ = parse_device_time(visual['reportedTime'])
        visual_clock = (('overlayDisappeared', visual_stamp, visual['reportedPrecisionUs']),)

    def receipt_relation(label, clock):
        stamp = local_stamp(label)
        if stamp is None:
            return 'unqualified-local-time'
        precision = 10 ** (6 - len(label.partition('.')[2]))
        for key, boundary, *_ in clock:
            if stamp < boundary and boundary - stamp < timedelta(microseconds=precision):
                return 'overlaps-local-label-of-' + key
        return receipt_wall_relation(stamp, clock)

    def visual_relations(**stages):
        if not visual_clock:
            return {}
        relations = {key: receipt_relation(label, visual_clock) for key, label in stages.items()
                     if local_stamp(label) is not None}
        return dict(visualDisappearanceRelationsV1=relations)

    def continuation_visual_relations(start_label, continuation, end_label=None):
        return visual_relations(previousTerminal=start_label, queue=continuation.get('queueTimeLocal'),
                                workEntry=continuation.get('workEntryTimeLocal'), nextWait=end_label)

    def retained_stage(continuation, next_wait):
        if 'queueSubmission' not in continuation:
            return dict(state='queue-receipt-unobserved')
        submission = continuation['queueSubmission']
        if 'workEntry' not in continuation:
            state = 'queue-refused' if submission == 'refused' else 'work-entry-unobserved'
        elif submission == 'refused':
            state = ('queue-refused-later-work-and-next-wait-observed' if next_wait else
                     'queue-refused-later-work-observed-next-wait-unobserved')
        elif not next_wait:
            state = 'next-wait-unobserved'
        else:
            state = 'queue-work-entry-and-next-wait-observed'
        return dict(state=state, queueSubmission=submission, sameQueuedItemProven=False)

    def continuation_relations(continuation, start, end=None):
        relations = {}
        previous_stamp = start
        for label, witness in (('queue', 'queueReceipt'), ('workEntry', 'workEntry')):
            if witness not in continuation:
                continue
            relation_key = label + 'ClockRelation'
            stamp = local_stamp(continuation.get(label + 'TimeLocal'))
            if stamp is None:
                relations[relation_key] = 'unqualified-local-time'
                continue
            if stamp < previous_stamp or (end is not None and stamp > end):
                return dict.fromkeys((*relations, relation_key), 'inconsistent-local-order')
            relations[relation_key] = receipt_relation(continuation.get(label + 'TimeLocal'), operator_clock)
            previous_stamp = stamp
        return relations

    for record in (*handoffs['observations'], *handoffs.get('returnSeriesWithoutHandoffV1', ())):
        series = record.get('returnRefreshSeriesV1', {})
        identity = dict(member=record['member'], archiveEntryOccurrence=record['archiveEntryOccurrence'],
                        leaseEdge=record['leaseEdge'], powerGeneration=record['powerGeneration'],
                        isolationHandoffObserved=record.get('isolationHandoffObserved', True))
        for gap in series.get('interTargetReceiptGapsV1', {}).get('gaps', ()):
            start = local_stamp(gap.get('previousTerminalTimeLocal'))
            end = local_stamp(gap.get('nextWaitTimeLocal'))
            if start is None or end is None or start > end:
                continue
            continuation = gap.get('returnContinuationV1', {})
            observations.append(dict(identity, gap=gap,
                retainedContinuationStageV1=retained_stage(continuation, True),
                previousTerminalClockRelation=receipt_relation(gap.get('previousTerminalTimeLocal'), operator_clock),
                nextWaitClockRelation=receipt_relation(gap.get('nextWaitTimeLocal'), operator_clock),
                **continuation_relations(continuation, start, end),
                **continuation_visual_relations(gap.get('previousTerminalTimeLocal'), continuation,
                                                gap.get('nextWaitTimeLocal'))))
        early = series.get('returnContinuationWithoutNextWaitV1')
        if early and (start := local_stamp(early.get('previousTerminalTimeLocal'))) is not None:
            observations.append(dict(identity,
                continuationWithoutNextWait=early,
                previousTerminalClockRelation=receipt_relation(early.get('previousTerminalTimeLocal'), operator_clock),
                retainedContinuationStageV1=retained_stage(early, False),
                **continuation_relations(early, start),
                **continuation_visual_relations(early.get('previousTerminalTimeLocal'), early)))
    unanchored = handoffs.get('continuationWithoutIndexedReturnV1', {})
    unmatched = []
    for member in unanchored.get('members', ()):
        for row in member['witnesses']:
            unmatched.append(dict(row, member=member['member'], archiveEntryOccurrence=member['archiveEntryOccurrence'],
                operatorClockRelation=receipt_relation(row.get('reportedTimeLocal'), operator_clock)))
    adjacent = []
    for candidate in handoffs.get('adjacentRotationContinuationCandidatesV1', ()):
        labels = {stage: candidate[stage].get('reportedTimeLocal')
                  for stage in ('terminal', 'queue', 'workEntry', 'nextWait') if stage in candidate}
        relations = {stage: receipt_relation(label, operator_clock) for stage, label in labels.items()}
        continuation = dict(queueSubmission=candidate['queue']['queueSubmission'])
        if 'workEntry' in candidate:
            continuation['workEntry'] = candidate['workEntry']
        close_clock = {}
        if close := candidate.get('reportedLeaseCloseBeforeNextWaitV1'):
            close_clock['reportedLeaseCloseClockRelation'] = receipt_relation(close.get('reportedTimeLocal'), operator_clock)
        adjacent.append(dict(candidate, operatorClockRelations=relations, **close_clock,
                             retainedContinuationStageV1=retained_stage(continuation, 'nextWait' in candidate),
                             **visual_relations(previousTerminal=labels['terminal'], queue=labels['queue'],
                                                workEntry=labels.get('workEntry'), nextWait=labels.get('nextWait'))))
    if observations or unmatched or adjacent:
        return dict(archiveSha256=handoffs['archiveSha256'], observations=observations,
                    **({'adjacentRotationContinuationClockV1': adjacent} if adjacent else {}),
                    **({'unmatchedContinuationClockV1': dict(witnesses=unmatched,
                        membersOmitted=unanchored['membersOmitted'], crossMemberPairingPerformed=False)} if unmatched else {}),
                    operatorOverlayJoinProven=False, gameConsumptionProven=False,
                    scope='Reported local time labels for matched attempts and independent continuation receipts.')
    return None


def cold_return_deferred_archive_context(audit, operation):
    if audit.get('crcFirstBadEntry') is not None or not operation:
        return None
    writer = {key: operation[key] for key in ('writerPid', 'writerProcessCreation100ns')}
    members, omitted = [], 0
    for entry in audit['files']:
        member, occurrence = entry['file'], entry.get('archiveEntryOccurrence')
        if (entry.get('containerOnly') is not False or not NATIVE_LOW_ROOT_MEMBER.fullmatch(member) or
                type(occurrence) is not int or occurrence < 0):
            continue
        view = entry.get('nativeColdReturnDeferredEvidenceV1', {})
        if view.get('reportedExportWriter') != writer:
            continue
        bucket = view['byReportedWriter'].get('export-writer')
        if not bucket:
            continue
        if len(members) == 8:
            omitted += 1
        else:
            members.append(dict(member=member, archiveEntryOccurrence=occurrence, **bucket))
    if not members:
        return None
    return dict(archiveSha256=audit['zipSha256'], memberReadCoverageComplete=audit['memberReadCoverageComplete'],
                reportedExportWriter=writer, operatorWindowApplied=False, overlayJoinProven=False,
                physicalReturnProven=False, members=members, membersOmitted=omitted,
                scope='Retained configuration-only receipts per member; not an isolation cycle, wrapper result, or sampling decision.')


def _audit_identity_drift(audit, identity):
    op = audit['manifestExportOperation'] or {}
    fields = dict(writerPid='writerPid', writerProcessCreation100ns='writerProcessCreation100ns',
                  id='exportOperationId', ordinal='exportOrdinal', startedTickMs='exportStartedTickMs')
    drift = []
    if audit['zipSha256'] != identity['zipSha256']:
        drift.append('zipSha256')
    if audit['zipSizeBytes'] is None:
        drift.append('zipSizeBytes-unavailable')
    drift.extend(v for k, v in fields.items() if op.get(k) != identity[v])
    return drift


def check_source_discovery(package, receipt_path, field, source):
    receipt = json.loads(receipt_path.read_bytes())
    report = _package_field_identity(package, receipt, field, ('nativeSourceDiscoveryCompleteV1',))
    report.update(scope='Retained source discovery receipts only; no action window or physical verification.',
                  highFrequency='keep-off')
    identity = report['fieldIdentity']
    if identity.get('runningNativeBuildV1', {}).get('state') != 'matching-same-writer-executing-marker':
        return report
    audit = audit_zip(field, source_policy(source.read_text(encoding='utf-8-sig')))
    if drift := _audit_identity_drift(audit, identity):
        return dict(report, state='archive-or-writer-drift-between-reads', archiveReadDriftFieldsV1=drift)
    common = audit.get('commonEvidence', {})
    admission = common.get('nativeForegroundAdmission') or {}
    discovery = admission.get('nativeSourceDiscoveryIntakeV1')
    coverage = common.get('nativeLowParseCoverage', {})
    incomplete = (not audit['memberReadCoverageComplete'] or audit['crcFirstBadEntry'] is not None or
                  coverage.get('state') != 'retained-members-parsed' or coverage.get('duplicateRootMembers') or
                  admission.get('state') in ('export-writer-unresolved', 'ambiguous-native-low-members',
                                              'join-budget-exceeded', 'byte-location-unresolved') or
                  admission.get('leaseStageRowsOverLimit') or admission.get('leaseStageRowsWithoutByteLocator'))
    observed = Counter()
    for counts in (discovery or {}).get('rowsByBlockerAndState', {}).values():
        observed.update(counts)
    boolean_rows = observed['reported-complete'] + observed['reported-incomplete']
    field_status = ('coverage-incomplete' if incomplete else
                    'boolean-with-missing-or-unverified-rows' if boolean_rows and boolean_rows != sum(observed.values()) else
                    'boolean-observed' if boolean_rows else 'no-boolean-on-retained-refusals' if observed else 'no-retained-refusals')
    return dict(report, state=('source-discovery-coverage-incomplete' if incomplete else
                               'source-discovery-refusals-retained' if discovery else 'source-discovery-not-observed'),
                archiveReadCoverageComplete=audit['memberReadCoverageComplete'], nativeLowParseCoverageV1=coverage,
                nativeAdmissionIndexState=admission.get('state'), nativeSourceDiscoveryIntakeV1=discovery,
                nativeSourceDiscoveryFieldCoverageV1=dict(state=field_status, rowsByFieldState=dict(observed),
                    scope='Retained byte-located refusal rows only; a Boolean is a reported scan outcome, not device presence.'))


def check_rtss_frame_limit(package, receipt_path, field, source):
    receipt = json.loads(receipt_path.read_bytes())
    report = _package_field_identity(package, receipt, field, ('frameLimitReplyCacheV1', 'latestFrameLimitReply'))
    report.update(scope='One export snapshot; no same-action, live RTSS state, or measured FPS attribution.',
                  highFrequency='keep-off', effectiveLimit='not-verified')
    identity = report['fieldIdentity']
    if identity.get('runningNativeBuildV1', {}).get('state') != 'matching-same-writer-executing-marker':
        return report
    audit = audit_zip(field, source_policy(source.read_text(encoding='utf-8-sig')))
    if drift := _audit_identity_drift(audit, identity):
        return dict(report, state='archive-or-writer-drift-between-reads', archiveReadDriftFieldsV1=drift)
    if not audit['memberReadCoverageComplete'] or audit['crcFirstBadEntry'] is not None:
        return dict(report, state='rtss-archive-read-incomplete')
    document = next(doc for doc in audit['metadataSelectionEvidence']['documents'] if doc['file'] == RTSS_CONFIG_EXPORT)
    selection = document['status']
    save_state = audit.get('availabilityReceipt', {}).get('rtssSnapshotSaveStateV1', 'not-reported')
    report.update(rtssSnapshotSelectionState=selection, rtssSnapshotSaveStateV1=save_state)
    if save_state != 'reported-saved':
        state = ('rtss-snapshot-save-claim-conflict' if document['archiveEntries'] else 'rtss-snapshot-not-saved'
                 ) if save_state == 'reported-not-saved' else 'rtss-snapshot-save-unverified'
        return dict(report, state=state)
    decision = lane_audit_decision_summary([audit], {})['inputs'][0]
    evidence = decision.get('rtssFrameLimitEvidence')
    if fps := decision.get('monitorFpsExportEvidenceV1'):
        report['rtssMonitorFpsContextV1'] = dict(fps, frameLimitActionBinding='unestablished')
    slot = evidence.get('frameLimitReplySlotV1', {}) if evidence else {}
    state = ('rtss-snapshot-unavailable' if not evidence else 'rtss-snapshot-unverified'
             if evidence['exportState'] == 'unverified-envelope' else 'rtss-reply-cache-inconsistent'
             if slot.get('consistency') else 'rtss-reply-cache-unverified'
             if slot.get('state') == 'present-unverified' or slot.get('stageValidation') == 'unverified'
             else 'rtss-snapshot-reviewed')
    if state in ('rtss-reply-cache-inconsistent', 'rtss-reply-cache-unverified'):
        report['nextCheck'] = 'review-original-rtss-reply-cache-before-recapture'
    elif state == 'rtss-snapshot-reviewed':
        dispatch = evidence['dedicatedDispatch']
        if dispatch == 'reported-completed':
            report['nextCheck'] = 'collect-same-scene-frame-limit-observation'
            report['requiredObservations'] = ['game-process-identity', 'device-local-change-time',
                'actual-power-source', 'requested-frame-limit-fps', 'fps-before-and-after']
        elif dispatch == 'reported-not-completed':
            report['nextCheck'] = 'review-dedicated-dispatch-failure'
        else:
            report['nextCheck'] = 'collect-ordinary-export-after-explicit-frame-limit-change'
    return dict(report, state=state, rtssFrameLimitEvidence=evidence)


def assess_reported_note_window(note):
    labels = note['reportedTimes']
    missing = [key for key in OPERATOR_TIMES if labels.get(key) is None]
    if missing:
        unjoined = note.get('reportedUnjoinedClockLabelsV1', {})
        return None, dict(state='missing-comparable-clock-labels', fields={
            key: unjoined.get(key, {}).get('reason', 'not-reported') for key in missing})
    first, last = labels['baselinePress'], labels['exportRequested']
    parsed = [parse_device_time(labels[key]) for key in OPERATOR_TIMES]
    if len({offset for _, offset in parsed}) != 1:
        return None, dict(state='mixed-utc-offsets')
    for index, (prior, next_) in enumerate(zip(parsed, parsed[1:])):
        if prior[0] >= next_[0]:
            return None, dict(state='tied-clock-labels' if prior[0] == next_[0] else 'clock-labels-out-of-order',
                              fields=list(OPERATOR_TIMES[index:index+2]))
    # Even a fractional export label cannot separate same-second actions for this intake mode.
    if parsed[-2][0].replace(microsecond=0) == parsed[-1][0].replace(microsecond=0):
        return None, dict(state='return-and-export-share-local-second', fields=['returnPress', 'exportRequested'])
    return (first, last), None


def frontend_visibility_relative_to_presentation(surface, members):
    if surface.get('state') != 'binding-receipts-retained' or surface.get('rowsByPhase', {}).get('presented') != 1:
        return None
    presents = surface.get('receiptExamplesByPhase', {}).get('presented', ())
    if len(presents) != 1:
        return None
    present = presents[0]
    stamp = local_stamp(present.get('reportedTimeLocal'))
    power = surface.get('bindingPower')
    if stamp is None or power is None or present.get('observedPowerGeneration') != power:
        return None
    witnesses = []
    for member in members:
        for state, witness in member['lastByState'].items():
            if witness.get('reportedPowerGeneration') != power or 'rawLineLocationV1' not in witness:
                continue
            frontend_stamp = local_stamp(witness.get('timeLocal'))
            if frontend_stamp is None:
                continue
            relation = ('before-presentation-label' if frontend_stamp < stamp else
                        'after-presentation-label' if frontend_stamp > stamp else 'same-local-label')
            witnesses.append(dict(witness, visibility=state, localLabelRelation=relation))
    if witnesses:
        return dict(presentationTimeLocal=present['reportedTimeLocal'], presentationLocator=present['locator'],
                    reportedPowerGeneration=power, frontendWitnesses=witnesses, overlaySessionJoinProven=False,
                    scope='Last retained record of each visibility state per member, by file order.')
    return None


def isolation_unwindowed_receipts(audit, operation, *, expand_return_edges=False):
    common = audit.get('commonEvidence', {})
    context = {'isolationRetentionContextV1': isolation_retention_context(common)}
    if (audit['memberReadCoverageComplete'] is True and audit['crcFirstBadEntry'] is None and
            (target := audit.get('reportedGameTargetV1'))):
        context['win5ExportGameTargetContextV1'] = dict(target, archiveSha256=audit['zipSha256'],
            scope='Retained export-time game target. Operator cycle association is unverified.')
    if operation and operation == audit['manifestExportOperation']:
        if audit['memberReadCoverageComplete'] is True and audit['crcFirstBadEntry'] is None:
            writer = {k:operation.get(k) for k in ('writerPid','writerProcessCreation100ns')}
            if veto := common.get('controllerVetoContextV1'):
                if veto.get('reportedExportWriter', writer) == writer:
                    context['win5ControllerVetoArchiveContextV1'] = dict(veto, archiveSha256=audit['zipSha256'],
                                                                       operatorWindowApplied=False)
            close_slots = [dict(member=f['file'], archiveEntryOccurrence=f['archiveEntryOccurrence'], **view)
                           for f in audit.get('files', ()) if not f.get('containerOnly') and 'container' not in f
                           and NATIVE_LOW_ROOT_MEMBER.fullmatch(f['file'])
                           and (view := f.get('foregroundCloseSlotContextV1')) and view['reportedExportWriter'] == writer]
            if close_slots:
                context['win5ReturnCloseSlotArchiveContextV1'] = dict(archiveSha256=audit['zipSha256'],
                    members=close_slots, operatorWindowApplied=False, gameConsumptionProven=False)
            decision = lane_audit_decision_summary([audit], {})['inputs'][0]
            topic_sources = {
                'mousePendingRequestEvidenceV1': 'native-resident-log',
                'fanHeartbeatFailureWindowEvidenceV1': 'fan-resident-log',
                'steamShortcutQamRefusalEvidenceV1': 'native-resident-log',
                'rtssFrameLimitEvidence': 'export-metadata',
                'monitorFpsExportEvidenceV1': 'export-metadata',
                'desktopHudReceiptsV1': 'native-resident-and-detail-log-review',
                'inputRecoveryCommitEvidenceV1': 'native-resident-log',
            }
            related = {key: decision[key] for key in topic_sources if key in decision}
            if 'retainedDetailLinkV1' in related.get('monitorFpsExportEvidenceV1', {}):
                topic_sources['monitorFpsExportEvidenceV1'] = 'export-metadata-with-detail-log-review'
            documents = {doc['file']: doc['status'] for doc in
                         audit.get('metadataSelectionEvidence', {}).get('documents', ())}
            resident_lane = common.get('nativeLowParseCoverage', {})
            resident_state = resident_lane.get('state', 'parse-coverage-unreported')
            if resident_lane.get('duplicateRootMembers'):
                resident_state = 'duplicate-root-members'
            elif resident_state == 'retained-members-parsed':
                resident_state = 'no-matching-retained-rows'
            unavailable = {
                'mousePendingRequestEvidenceV1': resident_state,
                'inputRecoveryCommitEvidenceV1': resident_state,
                'steamShortcutQamRefusalEvidenceV1': resident_state,
                'fanHeartbeatFailureWindowEvidenceV1': 'parse-coverage-unreported',
                'rtssFrameLimitEvidence': documents.get(RTSS_CONFIG_EXPORT, 'metadata-selection-unreported'),
                'monitorFpsExportEvidenceV1': documents.get('monitor-export-state.json', 'metadata-selection-unreported'),
                'desktopHudReceiptsV1': dict(resident=resident_state,
                    detail=common.get('nativeDetailParseCoverage', {}).get('state', 'parse-coverage-unreported')),
            }
            context['relatedExportEvidenceV1'] = dict(archiveSha256=audit['zipSha256'],
                operatorWindowApplied=False,
                sourcesByTopicV1={key: topic_sources[key] for key in related},
                topicsWithoutProjectionV1={key: state for key, state in unavailable.items() if key not in related},
                **related)
        field = 'inputCaptureSampleWriterEvidenceV1'
        members = [dict(member=row['file'], archiveEntryOccurrence=row['archiveEntryOccurrence'], **row[field])
                   for row in audit.get('files', ()) if field in row]
        if members:
            counts = Counter()
            for member in members:
                counts.update(member['completeSampleRowsByWriterRelation'])
            read_complete = audit['memberReadCoverageComplete'] is True and audit['crcFirstBadEntry'] is None
            parsed_complete = all(
                member['parseCoverage']['memberTailState'] in ('lf-delimited', 'empty') and
                not member['parseCoverage']['uninterpretedPhysicalLines'] and
                not member['parseCoverage']['utf8ReplacementCharacters'] for member in members)
            if counts['export-writer']:
                state = 'export-writer-samples-observed'
            elif not read_complete or not parsed_complete or counts['writer-unresolved']:
                state = 'export-writer-sample-coverage-incomplete'
            elif counts:
                state = 'only-other-writer-samples-observed'
            else:
                state = 'no-complete-samples-observed'
            context['win5InputCaptureArchiveContextV1'] = dict(
                state=state, completeSampleRowsByWriterRelation=dict(counts),
                archiveSha256=audit['zipSha256'], members=members,
                memberReadCoverageComplete=audit['memberReadCoverageComplete'],
                operatorWindowApplied=False, physicalOutcomeProven=False)
    if (operation and operation == audit['manifestExportOperation'] and
            (short_capture := common.get('nativeDetailShortCaptureV1'))):
        context['nativeDetailShortCaptureV1'] = short_capture
    if operation and operation == audit['manifestExportOperation']:
        members = [dict(member=row['file'], archiveEntryOccurrence=row['archiveEntryOccurrence'],
                        **row['frontendExportWriterVisibilityEvidenceV1'])
                   for row in audit.get('files', ()) if 'frontendExportWriterVisibilityEvidenceV1' in row]
        if members:
            context['win5FrontendVisibilityArchiveContextV1'] = dict(
                archiveSha256=audit['zipSha256'], members=members,
                memberReadCoverageComplete=audit['memberReadCoverageComplete'], operatorWindowApplied=False)
    handoff = isolation_return_handoff_archive_context(audit, operation, expand_return_edges=expand_return_edges)
    if handoff is not None:
        context['win5IsolationReturnHandoffArchiveContextV1'] = handoff
    if (cold := cold_return_deferred_archive_context(audit, operation)) is not None:
        context['win5ColdReturnDeferredArchiveContextV1'] = cold
    admission = common.get('nativeForegroundAdmission') or {}
    if (audit['memberReadCoverageComplete'] is True and audit['crcFirstBadEntry'] is None and
            operation and operation == audit['manifestExportOperation'] and admission.get('state') == 'inspected'):
        examples = []
        frontend_members = context.get('win5FrontendVisibilityArchiveContextV1', {}).get('members', ())
        for row in admission['examples']:
            if 'surfaceSessionV1' not in row:
                continue
            relation = frontend_visibility_relative_to_presentation(row['surfaceSessionV1'], frontend_members)
            examples.append(dict(row, frontendVisibilityRelativeToPresentationV1=relation) if relation else row)
        if examples:
            context['win5RetainedOverlayEdgesV1'] = dict(
                archiveSha256=audit['zipSha256'], operatorWindowApplied=False,
                physicalOutcomeProven=False, linksByState=admission['linksByState'],
                admissionExamplesOmitted=admission['examplesOmitted'],
                examples=examples)
    if (audit['crcFirstBadEntry'] is None and
            (discovery := admission.get('nativeSourceDiscoveryIntakeV1'))):
        context['win5NativeSourceDiscoveryArchiveContextV1'] = dict(discovery,
            archiveSha256=audit['zipSha256'], memberReadCoverageComplete=audit['memberReadCoverageComplete'],
            operatorWindowApplied=False, overlayJoinProven=False, physicalOutcomeProven=False)
    return context


def review_isolation_archive_without_window(report, field, source, *, expand_return_edges=False):
    audit = audit_zip(field, source_policy(source.read_text(encoding='utf-8-sig')),
                      expand_return_edges=expand_return_edges)
    if drift := _audit_identity_drift(audit, report['fieldIdentity']):
        report.update(state='archive-or-writer-drift-between-reads', archiveReadDriftFieldsV1=drift)
        return dict(report, nextEvidenceDecisionV1=next_isolation_evidence(report))
    complete = audit['memberReadCoverageComplete'] is True and audit['crcFirstBadEntry'] is None
    view = dict(state='reviewed-retained-archive-context' if complete else 'archive-read-coverage-incomplete',
                archiveSha256=audit['zipSha256'], operatorWindowApplied=False, overlayJoinProven=False,
                physicalOutcomeProven=False, memberReadCoverageComplete=complete,
                scope='Archive receipts only; no operator-clock or action association.')
    if complete:
        view.update(isolation_unwindowed_receipts(audit, audit['manifestExportOperation'],
                                                 expand_return_edges=expand_return_edges))
        low = audit.get('commonEvidence', {}).get('nativeLowParseCoverage', {'state': 'unreported'})
        view['nativeLowParseCoverageV1'] = low
        if low['state'] != 'retained-members-parsed' or low.get('duplicateRootMembers'):
            view['state'] = 'retained-native-low-coverage-incomplete'
            report['nextEvidenceDecisionV1']['state'] = 'review-retained-native-low-coverage-before-window-attribution'
        if snapshot_gaps := native_low_snapshot_gaps(view['isolationRetentionContextV1']):
            view['matchedNativeLowSnapshotGapsV1'] = snapshot_gaps
            if view['state'] == 'reviewed-retained-archive-context':
                view['state'] = 'retained-native-low-snapshot-gap-reported'
                report['nextEvidenceDecisionV1']['state'] = 'review-matched-native-low-snapshot-before-window-attribution'
    else:
        report['nextEvidenceDecisionV1']['state'] = 'resolve-export-window-or-read-coverage'
    report['isolationArchiveWithoutOperatorWindowV1'] = view
    report['scope'] = 'Build identity and retained archive context only; no action-window review.'
    return report


def check_field(delivery, field, source, start, end, *, operator_cycle=None, operator_note=None,
                require_return_continuation=False, package_reference=None):
    identity_options = {'require_return_continuation': True} if require_return_continuation else {}
    if package_reference is not None:
        identity_options['package_reference'] = package_reference
    if operator_cycle is not None and operator_note is not None:
        raise ValueError('provide only one operator note format')
    cycle = None
    if start is None and end is None and operator_note is not None:
        try:
            cycle = load_operator_template(field, operator_note)
        except (ValueError, OSError, *ZIP_READ_ERRORS):
            cycle = None
        bounds, gap = assess_reported_note_window(cycle[0]) if cycle is not None else (None, None)
        if bounds is None:
            result = _identity_only_result(_identity_report(delivery, field, **identity_options), cycle, cycle is None)
            if result['operatorNoteWithoutWindowV1']['state'] == 'retained-without-window':
                result['operatorWindowGapV1'] = gap
                if source is not None and result['state'] == 'field-build-qualified-window-unreviewed':
                    result = review_isolation_archive_without_window(result, field, source,
                                                                     expand_return_edges=require_return_continuation)
            return dict(result, operatorWindowSourceV1='note-window-unavailable')
        start, end = bounds
    auto_window = cycle is not None
    start, end, offset = action_window(start, end)
    try:
        if operator_note is not None and cycle is None:
            cycle = load_operator_template(field, operator_note, start, end, offset)
        elif operator_cycle is not None:
            cycle = load_operator_cycle(operator_cycle, start, end, offset)
    except (ValueError, OSError, *ZIP_READ_ERRORS):
        report = _identity_only_result(_identity_report(delivery, field, **identity_options), None, note_rejected=True)
        if report['state'] == 'field-build-qualified-window-unreviewed':
            report['nextEvidenceDecisionV1']['state'] = 'verify-operator-note-before-window-review'
        return report
    report = _identity_report(delivery, field, **identity_options)
    identity = report['fieldIdentity']
    if auto_window:
        if identity.get('zipSha256') != cycle[0]['fieldZipSha256']:
            return dict(_identity_only_result(report, cycle), operatorWindowSourceV1='note-zip-binding-mismatch')
        report['operatorWindowSourceV1'] = 'operator-reported-baseline-to-export'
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
                      admission_action_window=(start, end), admission_operator_clock=operator_clock,
                      expand_return_edges=require_return_continuation)
    op = audit['manifestExportOperation'] or {}
    if drift := _audit_identity_drift(audit, identity):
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
    report.update(isolation_unwindowed_receipts(audit, op, expand_return_edges=require_return_continuation))
    if gap_clock := isolation_return_gap_clock_context(
            report.get('win5IsolationReturnHandoffArchiveContextV1', {}), operator_clock,
            note.get('reportedOverlayDisappearanceV1') if cycle is not None else None):
        report['win5ReturnGapOperatorClockContextV1'] = gap_clock
    if low_coverage := common.get('frontendTraceParseCoverage', {}).get('frontend-low'):
        report['frontendLowParseCoverageV1'] = low_coverage
    slot_windows = [dict(member=entry['file'], archiveEntryOccurrence=entry['archiveEntryOccurrence'],
                         **entry['xinputSlotGateWindowV1'])
                    for entry in audit['files'] if 'xinputSlotGateWindowV1' in entry]
    if slot_windows:
        report['xinputSlotGateWindowV1'] = dict(archiveSha256=audit['zipSha256'], members=slot_windows,
                                              memberReadCoverageComplete=audit['memberReadCoverageComplete'],
                                              countsArePerMemberOccurrence=True)
    slot_context = common.get('win5ReturnSlotContext', {})
    if slot_context.get('observations'):
        # These retained cache ticks do not select the operator's local action window.
        # Expose context only after archive/build/readback identity checks, not as a decision gate.
        report['win5ReturnSlotArchiveContextV1'] = dict(slot_context,
            archiveSha256=audit['zipSha256'], memberReadCoverageComplete=audit['memberReadCoverageComplete'],
            operatorWindowApplied=False)
    report['gamepadIpcFailureContextV1'] = gamepad_ipc_failure_context(common, op, start, end)
    refusal = common.get('gamepadUiRefusalWindowV1')
    if refusal and op and refusal.get('reportedExportWriter') == {
            key: op[key] for key in ('writerPid', 'writerProcessCreation100ns')}:
        report['gamepadUiRefusalWindowV1'] = refusal
    if 'uiActionLinkWindowV1' in common:
        report['uiActionLinkWindowV1'] = common['uiActionLinkWindowV1']
    report['rendererEntryExportContextV1'] = renderer_entry_export_context(common, op)
    report['frontendDetailExportContextV1'] = frontend_detail_export_context(common, op)
    report['frontendDeliveryExportContextV1'] = frontend_delivery_export_context(
        common, audit.get('availabilityReceipt'), op)
    report['gamepadUiGateExportContextV1'] = gamepad_ui_gate_export_context(common, op)
    if 'frontendDropWindowV1' in common:
        report['frontendDropWindowV1'] = common['frontendDropWindowV1']
    if 'isolationWindowLanePresenceV1' in common:
        report['isolationWindowLanePresenceV1'] = common['isolationWindowLanePresenceV1']
    overlay_context = common.get('overlayRendererProbeEvidence', {}).get('exportWriterEvidenceV1', {}).get('exportStartRelationV1')
    if overlay_context is not None:
        report['overlayRendererExportStartContextV1'] = overlay_context
    admission = common.get('nativeForegroundAdmission')
    window = admission_local_window(admission, start, end)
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
    reference = parser.add_mutually_exclusive_group()
    reference.add_argument('--delivery', type=Path)
    reference.add_argument('--package-reference', nargs=2, type=Path, metavar=('PACKAGE', 'RECEIPT'),
                           help='verify an isolation reference ZIP and its receipt at separate paths')
    parser.add_argument('--zip', required=True, type=Path)
    parser.add_argument('--source', type=Path, help='native/main.cpp for advisory lane definitions')
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--action-window', nargs=2, metavar=('START', 'END_EXCLUSIVE'))
    mode.add_argument('--window-from-note', action='store_true',
                      help='use reported note bounds; for a bound, qualified partial note, review archive context without a window')
    mode.add_argument('--identity-only', action='store_true', help='check build identity without timestamps or lane review')
    mode.add_argument('--source-discovery-only', nargs=2, type=Path, metavar=('PACKAGE', 'RECEIPT'),
                      help='verify a field ZIP and review low-frequency source refusals without an action window')
    mode.add_argument('--rtss-frame-limit-only', nargs=2, type=Path, metavar=('PACKAGE', 'RECEIPT'),
                      help='verify a field ZIP and review its RTSS export snapshot without an action window')
    notes = parser.add_mutually_exclusive_group()
    notes.add_argument('--operator-cycle', type=Path, help='optional device observations JSON, bound to the original ZIP SHA-256')
    notes.add_argument('--operator-note', type=Path, help='optional UTF-8 Chinese observation template explicitly paired with the original ZIP')
    parser.add_argument('--require-return-continuation', action='store_true',
                        help='require Win5 return-continuation markers and expand the retained return-edge review')
    args = parser.parse_args()
    if args.source_discovery_only or args.rtss_frame_limit_only:
        if args.require_return_continuation:
            parser.error('--require-return-continuation applies only to Win5 isolation review')
        if args.delivery or args.package_reference or args.operator_cycle or args.operator_note or args.source is None:
            parser.error('standalone snapshot review requires --source and takes its own package and receipt')
    elif args.delivery is None and args.package_reference is None:
        parser.error('provide --delivery or --package-reference for isolation review')
    if args.identity_only and any(value is not None for value in (args.operator_cycle, args.source)):
        parser.error('--identity-only does not take --operator-cycle or --source')
    if args.window_from_note and args.operator_note is None:
        parser.error('--window-from-note requires --operator-note')
    if not args.identity_only and args.source is None:
        parser.error('retained receipt review requires --source')
    try:
        report = (check_source_discovery(*args.source_discovery_only, args.zip, args.source) if args.source_discovery_only else
                  check_rtss_frame_limit(*args.rtss_frame_limit_only, args.zip, args.source) if args.rtss_frame_limit_only else
                  check_field_identity(args.delivery, args.zip, operator_note=args.operator_note,
                                       require_return_continuation=args.require_return_continuation,
                                       package_reference=args.package_reference) if args.identity_only else
                  check_field(args.delivery, args.zip, args.source, *(args.action_window or (None, None)),
                              operator_cycle=args.operator_cycle, operator_note=args.operator_note,
                              require_return_continuation=args.require_return_continuation,
                              package_reference=args.package_reference))
    except (ValueError, OSError, *ZIP_READ_ERRORS) as error:
        parser.error(str(error))
    print(json.dumps(report, indent=2, ensure_ascii=True))


if __name__ == '__main__':
    main()
