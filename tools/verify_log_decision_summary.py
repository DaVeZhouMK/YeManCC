"""Verify a log lane decision summary against an explicitly supplied full report."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import re
import zipfile

from ai_log_reader import (ZIP_READ_ERRORS, evidence_json_loads, monitor_inventory_outcome, win5_guide_omission_projection,
                           win5_guide_read_epoch_projection, win5_guide_read_window_projection)

PREFIX_JSON_BYTE_LIMIT = 1024 * 1024
PREFIX_SOURCE_DIGESTS = {
    'native-lifecycle.log': 'nativeLowMemberSha256',
    'native-detail.log': 'nativeDetailMemberSha256',
    'frontend-trace.log': 'residentMemberSha256',
    'steam-original-recovery.jsonl': 'residentMemberSha256',
    'tdp-detail.log': 'tdpDetailMemberSha256',
}


def verify_decision_summary(summary_bytes, report_bytes, report_name):
    try:
        summary = evidence_json_loads(summary_bytes)
    except (ValueError, RecursionError):
        return 'invalid-summary-json'
    required = {'schemaVersion', 'fullReport', 'laneAuditDecisionSummary'}
    optional = 'tdpDetailDecisionSummary'
    if (not isinstance(summary, dict) or not required <= summary.keys() <= required | {optional} or
            type(summary['schemaVersion']) is not int or summary['schemaVersion'] != 1):
        return 'unsupported-summary-envelope'
    binding = summary['fullReport']
    if (not isinstance(binding, dict) or binding.keys() != {'fileName', 'schemaVersion', 'sha256', 'byteLength'} or
            type(binding['byteLength']) is not int or type(binding['schemaVersion']) is not int):
        return 'invalid-report-binding'
    if binding['fileName'] != report_name:
        return 'report-name-mismatch'
    if binding['byteLength'] != len(report_bytes) or binding['sha256'] != hashlib.sha256(report_bytes).hexdigest():
        return 'report-bytes-mismatch'
    try:
        report = evidence_json_loads(report_bytes)
    except (ValueError, RecursionError):
        return 'invalid-report-json'
    if (not isinstance(report, dict) or type(report.get('schemaVersion')) is not int or
            report['schemaVersion'] != binding['schemaVersion']):
        return 'report-schema-mismatch'
    if (optional in summary) != (optional in report):
        return 'summary-sections-mismatch'
    for key in sorted(summary.keys() - {'schemaVersion', 'fullReport'}):
        expected, actual = report.get(key), summary[key]
        # JSON comparison preserves type differences such as true versus 1.
        if (not isinstance(expected, dict) or not isinstance(actual, dict) or
                json.dumps(expected, sort_keys=True) != json.dumps(actual, sort_keys=True)):
            return 'summary-content-mismatch'
    return 'verified'


def verify_report_lane_counts(report):
    scope = ('Recounts full-report archive records and checks summary locators and declared finding line projections; '
             'also checks retained Steam link, mouse route, prefix coverage and cross-archive export summary projections. '
             'Does not rerun lane classification or prove report completeness.')
    fields = ('violations', 'coverageWarnings', 'memberReadFailures')
    groups = ('allInputs', 'distinctZipInputs', 'duplicateZipInputs', 'inputsWithoutZipIdentity')
    totals = {group: dict(archives=0, violations=0, coverageWarnings=0) for group in groups}
    counts = Counter()
    examples = {field: [] for field in fields}
    inputs, seen, incomplete = [], set(), 0
    archives = report.get('archives')
    if not isinstance(archives, list):
        return dict(state='invalid-report-structure', field='archives', scope=scope)
    for index, archive in enumerate(archives):
        invalid = dict(state='invalid-report-structure', field=f'archives[{index}]', scope=scope)
        if not isinstance(archive, dict):
            return invalid
        sha, path = archive.get('zipSha256'), archive.get('zipPath')
        complete = archive.get('memberReadCoverageComplete')
        rows = {field: archive.get(field, [] if field == 'memberReadFailures' else None) for field in fields}
        if (not isinstance(path, str) or (sha is not None and not isinstance(sha, str)) or
                (complete is not None and type(complete) is not bool) or
                any(not isinstance(items, list) or any(not isinstance(item, dict) for item in items)
                    for items in rows.values())):
            return invalid
        sizes = {field: len(items) for field, items in rows.items()}
        group = ('inputsWithoutZipIdentity' if not sha else
                 'duplicateZipInputs' if sha in seen else 'distinctZipInputs')
        if sha:
            seen.add(sha)
        for bucket in ('allInputs', group):
            totals[bucket]['archives'] += 1
            for field in ('violations', 'coverageWarnings'):
                totals[bucket][field] += sizes[field]
        incomplete += complete is not True
        if len(inputs) < 16:
            inputs.append(dict(inputIndex=index, archiveName=Path(path.replace('\\', '/')).name,
                               archiveSha256=sha, memberReadCoverageComplete=complete, **sizes))
        for field, size in sizes.items():
            counts[field] += size
            examples[field].extend(dict(inputIndex=index, itemIndex=item, archiveSha256=sha)
                                   for item in range(min(size, 8 - len(examples[field]))))

    def same(actual, expected):
        return json.dumps(actual, sort_keys=True) == json.dumps(expected, sort_keys=True)

    def rows_match(actual, expected):
        return (isinstance(actual, list) and len(actual) == len(expected) and
                all(isinstance(row, dict) and row.keys() >= want.keys() and
                    all(same(row[key], value) for key, value in want.items())
                    for row, want in zip(actual, expected)))

    mismatches = []
    if not same(report.get('auditInputCounts'), totals):
        mismatches.append('auditInputCounts')
    lane = report.get('laneAuditDecisionSummary')
    if not isinstance(lane, dict):
        return dict(state='invalid-report-structure', field='laneAuditDecisionSummary', scope=scope)
    for key, expected in (('inputCounts', totals), ('inputsOmitted', len(archives) - len(inputs)),
                          ('inputsWithoutCompleteMemberReads', incomplete)):
        if not same(lane.get(key), expected):
            mismatches.append(f'laneAuditDecisionSummary.{key}')
    prefix_version = report.get('prefixDecisionProjectionVersion')
    if type(prefix_version) is int and prefix_version in (1, 2, 3, 4, 5):
        from log_lane_audit import _prefix_check_decision_coverage, tdp_detail_decision_summary, tdp_prefix_assessments

        try:
            prefix_coverage = _prefix_check_decision_coverage(report)
            tdp_prefixes = report.get('crossArchiveTdpDetailPrefixes')
            if tdp_prefixes is not None and prefix_version >= 2:
                recomputed = tdp_prefix_assessments(archives, tdp_prefixes, include_pid_agreement=prefix_version >= 4)
                if not same(tdp_prefixes, recomputed):
                    mismatches.append('crossArchiveTdpDetailPrefixes.assessments')
                tdp_prefixes = recomputed
            tdp_decision = (tdp_detail_decision_summary(tdp_prefixes, archives, include_run_changes=prefix_version >= 3,
                                                        include_copy_boundary=prefix_version >= 5)
                            if tdp_prefixes is not None else None)
        except (AttributeError, IndexError, KeyError, TypeError, ValueError):
            return dict(state='invalid-report-structure', field='prefixDecisionProjections', scope=scope)
        if not same(lane.get('prefixCheckCoverage'), prefix_coverage):
            mismatches.append('laneAuditDecisionSummary.prefixCheckCoverage')
        if not same(report.get('tdpDetailDecisionSummary'), tdp_decision):
            mismatches.append('tdpDetailDecisionSummary')
    projection_version = report.get('tdpMalformedOverlapProjectionVersion')
    if type(projection_version) is int and projection_version == 1:
        from log_lane_audit import _tdp_malformed_overlap_decision, cross_archive_tdp_malformed_content

        field = 'crossArchiveTdpMalformedContent'
        try:
            prefixes = report.get('crossArchiveTdpDetailPrefixes')
            cohort = cross_archive_tdp_malformed_content(archives, prefixes) if len(archives) > 1 else None
            expected_overlap = _tdp_malformed_overlap_decision(cohort, prefixes) if cohort is not None else None
        except (AttributeError, IndexError, KeyError, TypeError, ValueError):
            return dict(state='invalid-report-structure', field=field, scope=scope)
        if not same(report.get(field), cohort):
            mismatches.append(field)
        if not same(lane.get('tdpMalformedPrefixOverlap'), expected_overlap):
            mismatches.append('laneAuditDecisionSummary.tdpMalformedPrefixOverlap')
    if not rows_match(lane.get('inputs'), inputs):
        mismatches.append('laneAuditDecisionSummary.inputs')
    else:
        for index, entry in enumerate(lane['inputs']):
            common = archives[index].get('commonEvidence')
            sleep = common.get('sleepFactWritersV1') if isinstance(common,dict) else None
            if ('sleepFactWritersV1' in entry) != (sleep is not None) or not same(entry.get('sleepFactWritersV1'),sleep):
                mismatches.append(f'laneAuditDecisionSummary.inputs[{index}].sleepFactWritersV1')
        build_declared = 'runningNativeBuildProjectionVersion' in report
        if build_declared and not same(report['runningNativeBuildProjectionVersion'],1):
            mismatches.append('runningNativeBuildProjectionVersion')
        for index, entry in enumerate(lane['inputs']):
            if not build_declared and 'runningNativeBuildV1' not in entry:
                continue
            common = archives[index].get('commonEvidence')
            build = common.get('runningNativeBuildV1') if isinstance(common,dict) else None
            if not isinstance(build,dict) or not same(entry.get('runningNativeBuildV1'),build):
                mismatches.append(f'laneAuditDecisionSummary.inputs[{index}].runningNativeBuildV1')
        from log_lane_audit import monitor_writer_summary, neptune_decision_summary
        monitor_declared = 'monitorWriterProjectionVersion' in report
        if monitor_declared and not same(report['monitorWriterProjectionVersion'],1):
            mismatches.append('monitorWriterProjectionVersion')
        for index, entry in enumerate(lane['inputs']):
            if not monitor_declared and 'monitorWriterV1' not in entry:
                continue
            field = f'laneAuditDecisionSummary.inputs[{index}].monitorWriterV1'
            try:
                monitor = monitor_writer_summary(archives[index])
            except (AttributeError, KeyError, TypeError, ValueError):
                return dict(state='invalid-report-structure',field=field,scope=scope)
            if ('monitorWriterV1' in entry) != (monitor is not None) or not same(entry.get('monitorWriterV1'),monitor):
                mismatches.append(field)
        motion_declared = 'neptuneMotionProjectionVersion' in report
        motion_version = report.get('neptuneMotionProjectionVersion',3)
        if type(motion_version) is not int or motion_version not in (1,2,3):
            mismatches.append('neptuneMotionProjectionVersion')
        for index, entry in enumerate(lane['inputs']):
            if not motion_declared and 'neptuneMotionV1' not in entry:
                continue
            field = f'laneAuditDecisionSummary.inputs[{index}].neptuneMotionV1'
            try:
                projected = entry.get('neptuneMotionV1')
                exclusions = (motion_version == 3 if motion_declared else
                              isinstance(projected, dict) and 'excludedStatusRowsByWriterV1' in projected)
                motion = neptune_decision_summary(archives[index], include_read_failures=motion_version != 1,
                                                  include_writer_exclusions=exclusions)
            except (AttributeError, KeyError, TypeError, ValueError):
                return dict(state='invalid-report-structure',field=field,scope=scope)
            if ('neptuneMotionV1' in entry) != (motion is not None) or not same(entry.get('neptuneMotionV1'),motion):
                mismatches.append(field)
        from log_lane_audit import periodic_sample_summary
        declared = 'periodicSampleProjectionVersion' in report
        version = report.get('periodicSampleProjectionVersion')
        if declared and (type(version) is not int or version not in (1,2,3,4)):
            mismatches.append('periodicSampleProjectionVersion')
        if declared:
            # Even absent log files have explicit slots. Check all archives,
            # including those beyond the first 16 displayed in the summary.
            required_slots = {'gyro-motion-samples.log', 'virtual-gamepad-samples.log'}
            required_fields = {'state', 'memberOccurrences', 'uniqueMembersRead', 'incompleteRead',
                               'retainedExportWriterRows', 'observedExportWriterRows', 'unresolvedWriterRows'}
            for index, archive in enumerate(archives):
                common = archive.get('commonEvidence')
                activity = common.get('sampleSinkActivityV1') if isinstance(common, dict) else None
                sinks = activity.get('sinks') if isinstance(activity, dict) else None
                if (not isinstance(sinks, dict) or sinks.keys() != required_slots or
                        any(not isinstance(slot, dict) or not required_fields <= slot.keys()
                            for slot in sinks.values())):
                    return dict(state='invalid-report-structure',
                                field=f'archives[{index}].commonEvidence.sampleSinkActivityV1.sinks', scope=scope)
                if version in (3,4) and any('appendActivity' not in slot for slot in sinks.values()):
                    return dict(state='invalid-report-structure',
                                field=f'archives[{index}].appendActivity', scope=scope)
                if version == 4 and not isinstance(sinks['gyro-motion-samples.log'].get('openDeltaV1'),dict):
                    return dict(state='invalid-report-structure',
                                field=f'archives[{index}].gyroSampleOpenDelta', scope=scope)
                if version in (2,3,4) and not isinstance(sinks['virtual-gamepad-samples.log'].get('openDeltaV1'),dict):
                    return dict(state='invalid-report-structure',
                                field=f'archives[{index}].virtualSampleOpenDelta', scope=scope)
        for index, entry in enumerate(lane['inputs']):
            if not declared and 'periodicSamplesV1' not in entry:
                continue
            field = f'laneAuditDecisionSummary.inputs[{index}].periodicSamplesV1'
            try:
                expected = periodic_sample_summary(archives[index], include_activity=version in (3,4),
                                                   include_gyro_delta=version == 4)
            except (AttributeError, KeyError, TypeError, ValueError):
                return dict(state='invalid-report-structure', field=field, scope=scope)
            if (('periodicSamplesV1' in entry) != (expected is not None)
                    or not same(entry.get('periodicSamplesV1'), expected)):
                mismatches.append(field)
        from log_lane_audit import (_cross_archive_export_receipt_index, _mouse_shortcut_decision_evidence,
                                    _ordinary_export_decision_evidence,
                                    key_feedback_asset_decision_evidence, key_feedback_output_decision_evidence,
                                    key_feedback_receipt_timing_evidence,
                                    mouse_back_and_y_assessment, mouse_legacy_route_blocked_summary,
                                    ordinary_export_decision_cohort,
                                    steam_game_link_cross_archive_observations, steam_game_link_decision_evidence,
                                    steam_game_link_lifecycle_overlap, steam_game_link_state_receipt_copies,
                                    steam_startup_no_game_line_cohort)

        try:
            cross_receipts = _cross_archive_export_receipt_index(report.get('crossArchiveOrdinaryExports'))
            version = report.get('ordinaryExportDecisionCohortVersion')
            cohort_field = 'ordinaryExportDecisionCohortV1'
            if version is not None and (type(version) is not int or version not in (1, 2, 3, 4, 5, 6)):
                mismatches.append('ordinaryExportDecisionCohortVersion')
            elif version is not None or cohort_field in lane:
                cohort = lane.get(cohort_field)
                # In-memory callers can build a summary without the full report version marker.
                provenance = version in (2, 3, 4, 5, 6) or (version is None and isinstance(cohort, dict) and
                    any('byProvenance' in pattern for pattern in cohort.get('patterns', ())))
                successors = version in (3, 4, 5, 6) or (version is None and isinstance(cohort, dict) and
                    'checkpointTerminalSuccessorCoverageV1' in cohort)
                wall = version in (4, 5, 6) or (version is None and isinstance(cohort, dict) and 'checkpointWallComparisonV1' in cohort)
                report_wall = version in (5, 6) or (version is None and isinstance(cohort, dict) and 'windowsReportWallV1' in cohort)
                capture_timing = version == 6 or (version is None and report_wall and any(
                    'currentCaptureTiming' in example
                    for examples in cohort['windowsReportWallV1'].get('examplesByState', {}).values()
                    for example in examples))
                if not same(cohort, ordinary_export_decision_cohort(archives, cross_receipts,
                            include_provenance=provenance, include_successors=successors, include_wall=wall,
                            include_report_wall=report_wall, include_capture_timing=capture_timing)):
                    mismatches.append('laneAuditDecisionSummary.' + cohort_field)
        except (AttributeError, KeyError, TypeError):
            return dict(state='invalid-report-structure', field='crossArchiveOrdinaryExports', scope=scope)

        try:
            steam_comparison = steam_game_link_cross_archive_observations(archives)
            if not same(lane.get('steamGameLinkCrossArchiveObservationsV1'), steam_comparison):
                mismatches.append('laneAuditDecisionSummary.steamGameLinkCrossArchiveObservationsV1')
            copies_key = 'steamGameLinkStateReceiptCopiesV1'
            if report.get('steamBindingLifecycleEvidenceVersion') in (4, 5, 6, 7, 8, 9) or copies_key in lane:
                if not same(lane.get(copies_key), steam_game_link_state_receipt_copies(archives)):
                    mismatches.append('laneAuditDecisionSummary.' + copies_key)
            timed_copies_key = 'steamGameLinkTimedStateReceiptCopiesV1'
            lifecycle_version = report.get('steamBindingLifecycleEvidenceVersion')
            if lifecycle_version in (7, 8, 9) or timed_copies_key in lane:
                if not same(lane.get(timed_copies_key), steam_game_link_state_receipt_copies(
                        archives, all_timed=True, include_states=lifecycle_version in (8, 9),
                        include_bindings=lifecycle_version == 9)):
                    mismatches.append('laneAuditDecisionSummary.' + timed_copies_key)
            if not same(lane.get('steamStartupNoGameLineCohortV1'), steam_startup_no_game_line_cohort(archives)):
                mismatches.append('laneAuditDecisionSummary.steamStartupNoGameLineCohortV1')
            overlap_version = report.get('steamLifecycleOverlapVersion')
            listed_overlap = lane.get('steamGameLinkLifecycleOverlapV1')
            if overlap_version in (1, 2, 3) or 'steamGameLinkLifecycleOverlapV1' in lane:
                with_coverage = overlap_version in (2, 3) or (overlap_version is None and isinstance(listed_overlap, dict)
                                                               and 'comparisonCoverage' in listed_overlap)
                with_export_start = overlap_version == 3 or (overlap_version is None and isinstance(listed_overlap, dict)
                                                               and 'exportStartRelationScope' in listed_overlap)
                overlap = steam_game_link_lifecycle_overlap(archives, include_coverage=with_coverage,
                                                           include_export_start=with_export_start)
                if not same(lane.get('steamGameLinkLifecycleOverlapV1'), overlap):
                    mismatches.append('laneAuditDecisionSummary.steamGameLinkLifecycleOverlapV1')
        except (AttributeError, KeyError, TypeError, ValueError):
            return dict(state='invalid-report-structure', field='steamGameLinkCrossArchiveObservationsV1', scope=scope)

        mouse_projection_version = report.get('mouseShortcutProjectionVersion')
        bind_mouse_projection = type(mouse_projection_version) is int and mouse_projection_version in (1, 2)
        export_projection_version = report.get('ordinaryExportProjectionVersion')
        bind_export_projection = type(export_projection_version) is int and export_projection_version in range(1, 12)
        for entry, archive in zip(lane['inputs'], archives):
            prefix = f"laneAuditDecisionSummary.inputs[{entry['inputIndex']}]"
            try:
                files = archive.get('files', ())
                lifecycle_version = report.get('steamBindingLifecycleEvidenceVersion')
                game_link = steam_game_link_decision_evidence(files, archive.get('manifestExportOperation'),
                    include_state_receipt=lifecycle_version in (3, 4, 5, 6, 7, 8, 9),
                    include_pre_export_receipt=lifecycle_version in (5, 6, 7, 8, 9),
                    include_state_receipt_timing=lifecycle_version in (6, 7, 8, 9), include_timed_receipt_index=lifecycle_version in (7, 8, 9),
                    include_timed_receipt_states=lifecycle_version in (8, 9), include_timed_receipt_bindings=lifecycle_version == 9)
                if game_link is not None and lifecycle_version not in (2, 3, 4, 5, 6, 7, 8, 9):
                    game_link.pop('bindingLifecycleAcrossMembersV1', None)
                asset_evidence = key_feedback_asset_decision_evidence(files)
                output_evidence = key_feedback_output_decision_evidence(files)
                route = mouse_legacy_route_blocked_summary(files)
                capability = archive.get('commonEvidence', {}).get('mouseModeReceiptCoverage', {}).get(
                    'legacyRouteBlockedManifestCapability')
                export = (_ordinary_export_decision_evidence(archive, cross_receipts,
                            include_timing=export_projection_version in range(6, 12),
                            compare_local_terminal=export_projection_version in range(7, 12),
                            include_deadline_wait=export_projection_version in range(8, 12),
                            include_deadline_output=export_projection_version in range(9, 12),
                            include_deadline_finalization=export_projection_version in (10, 11),
                            include_deadline_output_boundary=export_projection_version == 11)
                          if bind_export_projection or cross_receipts else None)
                if export is not None:
                    if export_projection_version not in range(2, 12):
                        export.pop('localTerminalLocationV1', None)
                    if export_projection_version not in range(3, 12):
                        export.pop('localTerminalBytesV1', None)
                    if export_projection_version not in range(4, 12):
                        export.pop('crossArchiveOutcomeWitnessV1', None)
                    if export_projection_version not in range(5, 12):
                        export.pop('crossArchiveCorroboratingCarryV1', None)
                expected_mouse = _mouse_shortcut_decision_evidence(archive) if bind_mouse_projection else None
                if expected_mouse is not None and mouse_projection_version == 1:
                    expected_mouse.pop('backAndYDiagnosticEvidenceV1', None)
            except (AttributeError, KeyError, TypeError, ValueError):
                return dict(state='invalid-report-structure', field=f"archives[{entry['inputIndex']}].diagnostics",
                            scope=scope)
            if game_link is not None and not same(entry.get('steamGameLinkEvidence'), game_link):
                mismatches.append(f'{prefix}.steamGameLinkEvidence')
            if not same(entry.get('keyFeedbackAssetEvidenceV1'), asset_evidence):
                mismatches.append(f'{prefix}.keyFeedbackAssetEvidenceV1')
            if not same(entry.get('keyFeedbackOutputEvidenceV1'), output_evidence):
                mismatches.append(f'{prefix}.keyFeedbackOutputEvidenceV1')
            if not same(entry.get('keyFeedbackReceiptScanV1'),
                        archive.get('commonEvidence', {}).get('keyFeedbackReceiptScanV1')):
                mismatches.append(f'{prefix}.keyFeedbackReceiptScanV1')
            if not same(entry.get('keyFeedbackReceiptTimingV1'), key_feedback_receipt_timing_evidence(
                    archive.get('files', ()), archive.get('manifestExportOperation'))):
                mismatches.append(f'{prefix}.keyFeedbackReceiptTimingV1')
            listed_export = entry.get('ordinaryExportEvidence')
            if ((bind_export_projection or any(isinstance(view, dict) and
                    view.get('assessmentScope') == 'same-operation-cross-archive'
                    for view in (export, listed_export))) and not same(listed_export, export)):
                mismatches.append(f'{prefix}.ordinaryExportEvidence')
            mouse = entry.get('mouseShortcutEvidence')
            if bind_mouse_projection:
                if not same(mouse, expected_mouse):
                    mismatches.append(f'{prefix}.mouseShortcutEvidence')
                continue
            mouse_projection = mouse if isinstance(mouse, dict) else {}
            if route is not None and not same(mouse_projection.get('legacyRouteBlocked'), route):
                mismatches.append(f'{prefix}.mouseShortcutEvidence.legacyRouteBlocked')
            if capability is not None and (not isinstance(capability, dict) or 'state' not in capability or
                    not same(mouse_projection.get('legacyRouteBlockedManifestCapabilityState'), capability['state'])):
                mismatches.append(f'{prefix}.mouseShortcutEvidence.legacyRouteBlockedManifestCapabilityState')
            if not isinstance(mouse, dict) or 'backAndYAssessment' not in mouse:
                continue
            try:
                expected = mouse_back_and_y_assessment(mouse)
                actual = mouse['backAndYAssessment']
                # The old label is equivalent only when the recomputed state agrees.
                if expected['state'] == 'chord-samples-without-exact-export-writer' and isinstance(actual, dict) and (
                        actual.get('state') == 'no-chord-samples-with-exact-export-writer'):
                    actual = dict(actual, state=expected['state'])
                matches = same(actual, expected)
            except (AttributeError, KeyError, TypeError):
                matches = False
            if not matches:
                mismatches.append(f'{prefix}.backAndYAssessment')
    evidence = lane.get('evidence')
    finding_location_state = 'not-declared'
    for field in fields:
        group = evidence.get(field) if isinstance(evidence, dict) else None
        listed = examples[field]
        prefix = f'laneAuditDecisionSummary.evidence.{field}'
        if not isinstance(group, dict):
            mismatches.append(prefix)
            continue
        for key, expected in (('count', counts[field]), ('examplesOmitted', counts[field] - len(listed))):
            if not same(group.get(key), expected):
                mismatches.append(f'{prefix}.{key}')
        if not rows_match(group.get('examples'), listed):
            mismatches.append(f'{prefix}.examples')
        elif field == 'violations' and ('rawLineCoverage' in group or
                any('rawLineLocations' in ref for ref in group['examples'])):
            try:
                coverage, locators_match = _check_finding_summary_locations(archives, group['examples'])
                locations_ok = locators_match and same(group.get('rawLineCoverage'), coverage)
            except (AttributeError, KeyError, TypeError):
                locations_ok = False
            finding_location_state = 'verified' if locations_ok else 'mismatch'
            if not locations_ok:
                mismatches.append(f'{prefix}.rawLineCoverageOrLocations')
    return dict(state='mismatch' if mismatches else 'verified', mismatchedFields=mismatches,
                findingLineProjectionState=finding_location_state, scope=scope)


def _check_finding_summary_locations(archives, refs):
    from log_lane_audit import lane_finding_location_summary

    counts = dict(groupsWithRows=0, groupsWithoutRows=0, rowsRetainedByAudit=0,
                  rowsNotListedByAudit=0, rowsShownInSummary=0)
    for archive in archives:
        for finding in archive['violations']:
            witness = finding.get('rawLineWitnesses', {})
            retained = len(witness.get('rows', ()))
            omitted = witness.get('rowsNotListed', 0)
            if type(omitted) is not int or omitted < 0:
                return counts, False
            counts['groupsWithRows' if retained else 'groupsWithoutRows'] += 1
            counts['rowsRetainedByAudit'] += retained
            counts['rowsNotListedByAudit'] += omitted
    for ref in refs:
        finding = archives[ref['inputIndex']]['violations'][ref['itemIndex']]
        expected = lane_finding_location_summary(finding)
        if expected is None:
            if 'rawLineLocations' in ref:
                return counts, False
            continue
        counts['rowsShownInSummary'] += len(expected['examples'])
        if json.dumps(ref.get('rawLineLocations'), sort_keys=True) != json.dumps(expected, sort_keys=True):
            return counts, False
        for field in ('file', 'kind', 'event', 'archiveEntryOccurrence'):
            value = finding.get(field)
            if isinstance(value, str):
                value = value[:160]
            if type(ref.get(field)) is not type(value) or ref.get(field) != value:
                return counts, False
    return counts, True


def verify_warning_locations(summary, report, zip_paths, *, check_unlisted=False):
    checks = defaultdict(list)
    counts = Counter()
    listed = set()
    long_names = {}
    line_fields = ('line', 'kind', 'byteOffset', 'byteLength', 'rawLineSha256', 'terminatedByLf')

    def witness_key(index, item, kind, row):
        line = json.dumps([row[key] for key in line_fields]) if kind == 'line' else None
        return index, item, kind, line

    warnings = summary['laneAuditDecisionSummary'].get('evidence', {}).get('coverageWarnings', {})
    for ref in warnings.get('examples', ()):
        witnesses = [('line', row) for row in ref.get('invalidLineLocations', {}).get('examples', ())]
        boundary = ref.get('parseBoundary')
        if boundary is not None and ref.get('containerOnly') is False:
            witnesses.append(('parse-boundary', boundary))
            if boundary.get('stagedTailDigestMatches') is True:
                witnesses.append(('staged-tail', None))
        for kind, row in witnesses:
            try:
                index, item = ref['inputIndex'], ref['itemIndex']
                if any(type(value) is not int or value < 0 for value in (index, item)):
                    raise ValueError('invalid index')
                archive = report['archives'][index]
                warning = archive['coverageWarnings'][item]
                occurrence = warning['archiveEntryOccurrence']
                name, sha = warning['file'], archive['zipSha256']
                if (not isinstance(sha, str) or not sha or sha != ref['archiveSha256'] or
                        not isinstance(name, str) or name[:160] != ref['file'] or
                        type(occurrence) is not int or occurrence < 0 or type(ref['archiveEntryOccurrence']) is not int or
                        ref['archiveEntryOccurrence'] != occurrence or ref['containerOnly'] is not warning['containerOnly']):
                    raise ValueError('inconsistent locator')
                if warning['containerOnly'] is not False:
                    counts['unsupported-container'] += 1
                else:
                    if len(name) >= 160 and kind == 'line':
                        long_names[index, item] = dict(inputIndex=index, itemIndex=item, archiveSha256=sha,
                            archiveEntryOccurrence=occurrence, file=ref['file'],
                            fullMemberNameSha256=hashlib.sha256(name.encode('utf-8')).hexdigest())
                    key = witness_key(index, item, kind, row) if check_unlisted else None
                    if kind == 'parse-boundary':
                        row = (row, warning)
                    checks[sha].append((name, occurrence, (kind, row, sha, occurrence, index, item)))
                    if check_unlisted:
                        listed.add(key)
            except (KeyError, IndexError, TypeError, ValueError):
                counts['invalid-locator'] += 1

    if check_unlisted:
        from log_lane_audit import _lane_warning_boundary_summary

        for index, archive in enumerate(report['archives']):
            for item, warning in enumerate(archive['coverageWarnings']):
                if warning.get('containerOnly') is not False:
                    continue
                observations = warning.get('invalidLineByteEvidence', {}).get('observations', ())
                witnesses = [('line', row) for row in observations]
                boundary = _lane_warning_boundary_summary(warning)
                if boundary is not None:
                    witnesses.append(('parse-boundary', (boundary, warning)))
                    if boundary.get('stagedTailDigestMatches') is True:
                        witnesses.append(('staged-tail', None))
                    elif boundary['invalidUnterminatedEofRows']:
                        witnesses.append(('staged-tail-absence', None))
                for kind, row in witnesses:
                    if witness_key(index, item, kind, row) in listed:
                        continue
                    name, occurrence, sha = warning.get('file'), warning.get('archiveEntryOccurrence'), archive.get('zipSha256')
                    if (not isinstance(name, str) or not name or type(occurrence) is not int or occurrence < 0 or
                            not isinstance(sha, str) or not sha):
                        counts['invalid-locator'] += 1
                        continue
                    checks[sha].append((name, occurrence, (kind, row, sha, occurrence, index, item)))

    # Count each verified byte location once even when the same ZIP is
    # supplied twice. Never parse the bytes after the NUL run as an event.
    nul_seen, nul_examples = set(), []
    nul_counts = Counter()

    def verify(archive, member, witness):
        kind, row, sha, occurrence, index, item = witness
        if kind == 'parse-boundary':
            return _verify_warning_parse_boundary(archive, member, *row)
        if kind == 'staged-tail':
            return _verify_warning_staged_tail(archive, member)
        if kind == 'staged-tail-absence':
            state = _verify_warning_staged_tail(archive, member)
            if state == 'verified-staged-tail-digest':
                return 'staged-tail-digest-match-omitted'
            if state == 'staged-tail-digest-claim-mismatch':
                return 'verified-no-staged-tail-digest-match'
            return state
        def observe(leading):
            key = (sha,member.filename,occurrence,row['byteOffset'])
            if key in nul_seen:
                return
            nul_seen.add(key)
            remaining = row['byteLength'] - leading
            nul_counts['mixedRows' if remaining else 'allNulRows'] += 1
            nul_counts['leadingNulBytes'] += leading
            if len(nul_examples) < 16:
                nul_examples.append(dict(inputIndex=index,itemIndex=item,line=row['line'],
                    byteOffset=row['byteOffset'],leadingBytes=leading,remainingBytes=remaining,
                    terminatedByLf=row['terminatedByLf']))
        return _verify_warning_line(archive, member, row, observe_nul=observe)

    result = _verify_zip_checks(checks, counts, zip_paths, verify, 'no-listed-warning-witnesses',
        'Rechecks root-member invalid-line byte coordinates and rejection kinds, parse boundaries and positive staged-tail digest claims. '
        + ('Includes retained full-report witnesses omitted from the summary and checks for omitted positive staged-tail '
           'digest matches on reported root EOF warnings. Does not check rows omitted by the audit. ' if check_unlisted
           else 'Limited to witnesses listed in the summary. ')
        + 'Rechecks warning triggers, reported U+FFFD and rejection category counts, and declared byte-witness retention and excerpts. '
        'U+FFFD alone does not prove UTF-8 damage. This does not discover new warning groups. '
        'A digest match binds the EOF bytes to a reported staged receipt, not to a live source or damage cause.',
        verified_states=('verified', 'verified-warning-parse-boundary', 'verified-staged-tail-digest',
                         'verified-no-staged-tail-digest-match'))
    if result['state'] == 'verified' and nul_seen:
        result['leadingNulRunsV1'] = dict(allNulRows=nul_counts['allNulRows'],mixedRows=nul_counts['mixedRows'],
            leadingNulBytes=nul_counts['leadingNulBytes'],examples=nul_examples,examplesOmitted=len(nul_seen)-len(nul_examples),
            scope='Verified warning lines only, unique by ZIP digest, member occurrence and offset. LF excluded; CR retained. Not recovered events or independent incidents.')
    if result['state'] == 'verified' and long_names:
        result['displayedLongMemberNamesV1'] = list(long_names.values())
    return result


def _scan_warning_member(stream, *, chunk_bytes=1024 * 1024, max_pending_bytes=16 * 1024 * 1024):
    from log_lane_audit import load_rows

    pending = b''
    first = True
    counts = dict(invalidNonTailRows=0, invalidUnterminatedEofRows=0, nonObjectRows=0, utf8ReplacementCharacters=0)
    while True:
        block = stream.read(chunk_bytes)
        data = pending + block
        if block:
            end = data.rfind(b'\n') + 1
            if len(pending) + block.find(b'\n') > max_pending_bytes:
                return None
            pending = data[end:]
            if len(pending) > max_pending_bytes:
                return None
            if not end:
                continue
            data = data[:end]
        if data:
            _, quality = load_rows(data, compact_quality=True, allow_initial_bom=first, retain_rows=False)
            for key in ('invalidNonTailRows', 'invalidUnterminatedEofRows'):
                counts[key] += quality['tailBoundary'][key]
            counts['nonObjectRows'] += quality.get('errorDetailRetention', {}).get('nonObjectLinesObserved', 0)
            counts['utf8ReplacementCharacters'] += quality['utf8ReplacementCharacters']
            first = False
        if not block:
            return counts


def verify_warning_group_omissions(report, zip_paths):
    from ai_log_reader import MAX_MEMBERS
    from log_lane_audit import carrier_policy

    checks, counts, examples = defaultdict(list), Counter(), []
    coverage = Counter(dict(eligibleMembers=0, alreadyReportedMembers=0, scannedMembers=0,
                            scannedBytes=0, membersWithUnreportedWarnings=0))
    pending_coverage = {}
    groups_by_zip = defaultdict(set)
    for entry in report['archives']:
        sha = entry.get('zipSha256')
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
            counts['invalid-audit-input-identity'] += 1
            continue
        reported = {(row['file'], row['archiveEntryOccurrence']) for row in entry['coverageWarnings']
                    if row.get('containerOnly') is False and 'tailBoundary' in row}
        if sha in groups_by_zip and reported != groups_by_zip[sha]:
            counts['conflicting-reported-warning-groups'] += 1
        groups_by_zip[sha] = reported
        checks[sha] = [(None, None, sha)]

    def verify(archive, _member, sha):
        stats, found = Counter(), []
        pending_coverage[sha] = stats, found
        infos = archive.infolist()
        if len(infos) > MAX_MEMBERS:
            return 'warning-scan-member-budget-exceeded'
        occurrences = Counter()
        eligible = []
        for member in infos:
            name = member.filename
            occurrence = occurrences[name]
            occurrences[name] += 1
            if (not member.is_dir() and '/' not in name and chr(92) not in name and
                    carrier_policy(name)['format'] == 'json-lines'):
                stats['eligibleMembers'] += 1
                if (name, occurrence) in groups_by_zip[sha]:
                    stats['alreadyReportedMembers'] += 1
                    continue
                eligible.append((member, occurrence))
        if sum(member.file_size for member, _ in eligible) > 256 * 1024 * 1024:
            return 'warning-scan-byte-budget-exceeded'
        for member, occurrence in eligible:
            try:
                with archive.open(member) as stream:
                    warning_counts = _scan_warning_member(stream)
            except ZIP_READ_ERRORS:
                return 'member-read-error'
            if warning_counts is None:
                return 'warning-scan-line-budget-exceeded'
            stats['scannedMembers'] += 1
            stats['scannedBytes'] += member.file_size
            if any(warning_counts.values()):
                stats['membersWithUnreportedWarnings'] += 1
                if len(found) < 8:
                    found.append(dict(archiveSha256=sha, file=member.filename[:160], archiveEntryOccurrence=occurrence,
                                      **warning_counts))
        return 'unreported-root-jsonl-warning' if stats['membersWithUnreportedWarnings'] else 'verified'

    def record_coverage(sha):
        stats, found = pending_coverage.pop(sha)
        coverage.update(stats)
        examples.extend(found[:8 - len(examples)])

    result = _verify_zip_checks(checks, counts, zip_paths, verify, 'no-audited-zip-inputs',
        'One check per distinct original ZIP. Scans eligible root JSONL members without a reported parse warning; '
        'does not check nested members, metadata, plain text, or source collection completeness.',
        on_archive_checked=record_coverage)
    result['scanCoverage'] = dict(coverage)
    result['missingWarningExamples'] = examples
    result['missingWarningExamplesOmitted'] = coverage['membersWithUnreportedWarnings'] - len(examples)
    return result


def _verify_zip_checks(checks, counts, zip_paths, verify, empty_state, scope, *, verified_states=('verified',),
                       on_archive_verified=None, on_archive_checked=None):
    for path in zip_paths:
        try:
            with path.open('rb') as stream:
                sha = hashlib.file_digest(stream, 'sha256').hexdigest()
                pending = checks.get(sha)
                if not pending:
                    continue
                stream.seek(0)
                results = Counter()
                with zipfile.ZipFile(stream) as archive:
                    members = defaultdict(list)
                    for info in archive.infolist():
                        members[info.filename].append(info)
                    for name, occurrence, row in pending:
                        if name is None:
                            results[verify(archive, None, row)] += 1
                            continue
                        matches = members[name]
                        if occurrence is None and len(matches) > 1:
                            results['ambiguous-member'] += 1
                            continue
                        index = 0 if occurrence is None else occurrence
                        if index >= len(matches):
                            results['member-not-found'] += 1
                            continue
                        results[verify(archive, matches[index], row)] += 1
                stream.seek(0)
                if hashlib.file_digest(stream, 'sha256').hexdigest() != sha:
                    raise OSError('ZIP changed while checking witnesses')
                counts.update(results)
                if on_archive_checked is not None:
                    on_archive_checked(sha)
                if on_archive_verified is not None and all(key in verified_states for key in results):
                    on_archive_verified(sha)
                del checks[sha]
        except ZIP_READ_ERRORS:
            counts['zip-read-errors'] += 1
    if checks:
        counts['matching-zip-not-provided'] += sum(map(len, checks.values()))
    checked = sum(counts[key] for key in verified_states)
    return dict(state='incomplete-or-mismatch' if any(key not in verified_states and value for key, value in counts.items())
                else 'verified' if checked else empty_state, countsByState=dict(counts), scope=scope)


def verify_prefix_locations(summary, zip_paths):
    coverage = summary['laneAuditDecisionSummary'].get('prefixCheckCoverage')
    scope = ('Listed LF-prefix deltas only. Checks longer member and prefix hashes and LF boundaries. '
             'For measured suffixes up to 1 MiB, also recounts complete-line JSON classes; excludes the '
             'unterminated tail. Does not reread shorter ZIPs or verify lane findings or producer behavior.')
    if coverage is None:
        return dict(state='coverage-not-in-summary', countsByState={}, scope=scope)
    checks, counts = defaultdict(list), Counter()
    for check in coverage['checks'].values():
        if check['state'] != 'ran':
            continue
        for row in check['nearestLfDeltaParse']:
            sha, member = row['largerArchiveSha256'], row['member']
            if not isinstance(sha, str) or not isinstance(member, str) or not sha or not member:
                counts['invalid-locator'] += 1
                continue
            checks[sha].append((member, None, row))
    return _verify_zip_checks(checks, counts, zip_paths, _verify_prefix_delta, 'no-listed-prefix-deltas', scope,
                              verified_states=('verified-byte-only', 'verified-with-json-counts'))


def verify_prefix_sources(summary, report, zip_paths):
    scope = ('Listed LF-prefix deltas only. Checks the first eligible shorter source in report order for each '
             'delta. Requires that exact ZIP, one root member, and matching size, SHA-256 and LF line count. '
             'Read together with prefixDeltaWitnesses; neither check verifies event semantics.')
    coverage = summary['laneAuditDecisionSummary'].get('prefixCheckCoverage')
    if coverage is None:
        return dict(state='coverage-not-in-summary', countsByState={}, scope=scope)
    sources = defaultdict(list)
    for archive in report['archives']:
        sha = archive.get('zipSha256')
        if not isinstance(sha, str) or not sha:
            continue
        members = defaultdict(list)
        for member in archive['files']:
            if member['file'] in PREFIX_SOURCE_DIGESTS:
                members[member['file']].append(member)
        for name, matches in members.items():
            if len(matches) != 1 or matches[0].get('containerOnly') is not False:
                continue
            member = matches[0]
            size, digest = member.get('bytes'), member.get(PREFIX_SOURCE_DIGESTS[name])
            if type(size) is int and isinstance(digest, str):
                sources[name, size, digest].append(sha)

    checks, counts = defaultdict(list), Counter()
    locators = []
    for domain, check in coverage['checks'].items():
        if check['state'] != 'ran':
            continue
        for index, row in enumerate(check['nearestLfDeltaParse']):
            name, size, digest, line = (row[key] for key in ('member', 'appendedByteOffset',
                                                           'prefixMemberSha256', 'firstAppendedMemberLine'))
            if (not isinstance(name, str) or name not in PREFIX_SOURCE_DIGESTS or not isinstance(digest, str) or
                    type(size) is not int or size < 1 or type(line) is not int or line < 2):
                counts['invalid-locator'] += 1
                continue
            candidate = next((sha for sha in sources[name, size, digest] if sha != row['largerArchiveSha256']), None)
            if candidate is None:
                counts['shorter-source-not-in-report'] += 1
            else:
                checks[candidate].append((name, None, (size, digest, line - 1)))
                locators.append(dict(domain=domain, deltaIndex=index, archiveSha256=candidate,
                    longerArchiveSha256=row['largerArchiveSha256'], longerMemberSha256=row['largerMemberSha256'],
                    member=name, archiveEntryOccurrence=0, memberBytes=size, memberSha256=digest, completeLines=line - 1))
    result = _verify_zip_checks(checks, counts, zip_paths, _verify_shorter_member, 'no-listed-prefix-deltas', scope)
    if result['state'] == 'verified':
        result['sourceLocatorsV1'] = locators
    return result


def _verify_shorter_member(archive, member, reference):
    size, digest, lines = reference
    if member.file_size != size:
        return 'shorter-size-mismatch'
    if size > 64 * 1024 * 1024:
        return 'byte-budget-exceeded'
    hashed, read, counted, last = hashlib.sha256(), 0, 0, b''
    try:
        with archive.open(member) as stream:
            while (data := stream.read(65536)):
                read += len(data)
                if read > size:
                    return 'shorter-size-mismatch'
                hashed.update(data)
                counted += data.count(b'\n')
                last = data[-1:]
    except ZIP_READ_ERRORS:
        return 'member-read-error'
    if read != size or hashed.hexdigest() != digest:
        return 'shorter-byte-witness-mismatch'
    if counted != lines or last != b'\n':
        return 'shorter-boundary-mismatch'
    return 'verified'


def _verify_suffix_json_counts(suffix, complete_lines, tail, row):
    from log_lane_audit import load_rows, native_appended_event_volume

    complete = bytes(suffix[:len(suffix) - tail]) if tail else bytes(suffix)
    has_volume = 'nativeEventVolumeV1' in row
    rows, quality = load_rows(complete, allow_initial_bom=False, retain_rows=has_volume)
    objects = quality['validObjectRows']
    rejected = Counter(item['kind'] for item in quality['invalidRows'])
    if quality['nonObjectLines']:
        rejected['non-object'] = len(quality['nonObjectLines'])
    blanks = complete_lines - objects - sum(rejected.values())
    state = ('rejected-complete-lines' if rejected else 'unterminated-tail-present' if tail else
             'blank-complete-lines' if blanks else 'all-complete-lines-are-json-objects' if complete_lines else
             'no-complete-lines')
    claimed_rejected = row.get('rejectedLinesByKind')
    if (type(row.get('validObjectRows')) is not int or row['validObjectRows'] != objects or
            type(row.get('blankLines')) is not int or row['blankLines'] != blanks or
            not isinstance(claimed_rejected, dict) or any(type(n) is not int for n in claimed_rejected.values()) or
            claimed_rejected != dict(rejected) or row.get('parseState') != state):
        return 'suffix-json-count-mismatch'
    if has_volume and (row.get('member') not in ('native-lifecycle.log', 'native-detail.log') or
            json.dumps(row['nativeEventVolumeV1'], sort_keys=True) !=
            json.dumps(native_appended_event_volume(complete, rows), sort_keys=True)):
        return 'suffix-native-event-volume-mismatch'
    return 'verified-with-json-counts'


def _verify_prefix_delta(archive, member, row):
    start, length, line = (row[key] for key in ('appendedByteOffset', 'appendedBytes', 'firstAppendedMemberLine'))
    if (any(type(value) is not int or value < 1 for value in (start, length, line)) or
            start + length != member.file_size):
        return 'invalid-byte-range'
    if member.file_size > 64 * 1024 * 1024:
        return 'byte-budget-exceeded'
    measured = row.get('measurementState') == 'measured'
    if measured and length > PREFIX_JSON_BYTE_LIMIT:
        return 'suffix-json-byte-budget-exceeded'
    if measured and 'completeLines' not in row:
        return 'suffix-line-count-mismatch'
    if not measured and (row.get('parseState') not in (None, 'not-directly-measured') or
                         any(key in row for key in ('validObjectRows', 'blankLines', 'rejectedLinesByKind', 'nativeEventVolumeV1'))):
        return 'inconsistent-suffix-measurement'
    suffix = bytearray() if measured else None
    prefix, whole = hashlib.sha256(), hashlib.sha256()
    try:
        with archive.open(member) as stream:
            remaining, prefix_lines, last = start, 0, b''
            while remaining:
                data = stream.read(min(65536, remaining))
                if not data:
                    return 'byte-witness-mismatch'
                remaining -= len(data)
                prefix.update(data)
                whole.update(data)
                prefix_lines += data.count(b'\n')
                last = data[-1:]
            if prefix.hexdigest() != row['prefixMemberSha256'] or last != b'\n' or prefix_lines + 1 != line:
                return 'prefix-boundary-mismatch'
            suffix_lines, tail, size = 0, 0, 0
            while (data := stream.read(65536)):
                whole.update(data)
                size += len(data)
                if size > length:
                    return 'byte-witness-mismatch'
                if suffix is not None:
                    suffix.extend(data)
                suffix_lines += data.count(b'\n')
                last_lf = data.rfind(b'\n')
                tail = tail + len(data) if last_lf < 0 else len(data) - last_lf - 1
            if size != length or whole.hexdigest() != row['largerMemberSha256']:
                return 'byte-witness-mismatch'
            if 'completeLines' in row and (type(row['completeLines']) is not int or
                    type(row.get('unterminatedTailBytes')) is not int or
                    (suffix_lines, tail) != (row['completeLines'], row['unterminatedTailBytes'])):
                return 'suffix-line-count-mismatch'
    except ZIP_READ_ERRORS:
        return 'member-read-error'
    if suffix is not None:
        return _verify_suffix_json_counts(suffix, suffix_lines, tail, row)
    return 'verified-byte-only'


def _verify_warning_line(archive, member, row, *, observe_nul=None):
    from log_lane_audit import load_rows

    try:
        start, length, line, lf = (row[key] for key in ('byteOffset', 'byteLength', 'line', 'terminatedByLf'))
        if (any(type(value) is not int for value in (start, length, line)) or min(start, length) < 0 or line < 1 or
                type(lf) is not bool or start + length + lf > member.file_size or (not lf and not length)):
            return 'invalid-byte-range'
        if start + length > 64 * 1024 * 1024:
            return 'byte-budget-exceeded'
        if length > 16 * 1024 * 1024:
            return 'warning-line-parse-budget-exceeded'
        with archive.open(member) as stream:
            line_count, remaining, last = 1, start, b'\n'
            while remaining:
                data = stream.read(min(65536, remaining))
                if not data:
                    return 'byte-witness-mismatch'
                remaining -= len(data)
                line_count += data.count(b'\n')
                last = data[-1:]
            if line_count != line or last != b'\n':
                return 'byte-witness-mismatch'
            digest, remaining, raw = hashlib.sha256(), length, bytearray()
            while remaining:
                data = stream.read(min(65536, remaining))
                if not data or b'\n' in data:
                    return 'byte-witness-mismatch'
                remaining -= len(data)
                digest.update(data)
                raw.extend(data)
            if (digest.hexdigest() != row['rawLineSha256'] or
                    stream.read(1) != (b'\n' if lf else b'')):
                return 'byte-witness-mismatch'
        if lf:
            raw.append(10)
        _, quality = load_rows(bytes(raw), compact_quality=True, allow_initial_bom=(start == 0), retain_rows=False)
        errors = quality['invalidRows']
        if len(errors) != 1 or errors[0]['kind'] != row.get('kind'):
            return 'warning-line-kind-mismatch'
        if observe_nul is not None and length and raw[0] == 0:
            observe_nul(re.match(rb'\x00+',raw).end())
    except (KeyError, TypeError):
        return 'invalid-locator'
    except ZIP_READ_ERRORS:
        return 'member-read-error'
    return 'verified'


def _verify_warning_parse_boundary(archive, member, boundary, warning):
    from log_lane_audit import _lane_warning_boundary_summary, load_rows

    if member.file_size > 16 * 1024 * 1024:
        return 'warning-parse-byte-budget-exceeded'
    try:
        data = archive.read(member)
    except ZIP_READ_ERRORS:
        return 'member-read-error'
    _, quality = load_rows(data, compact_quality=True, retain_rows=False)
    replacements = quality['utf8ReplacementCharacters']
    reported_replacements = warning.get('utf8ReplacementCharacters')
    if not (quality['invalidRows'] or quality['nonObjectLines'] or replacements):
        return 'unsubstantiated-warning-group'
    if reported_replacements is not None and (type(reported_replacements) is not int or reported_replacements != replacements):
        return 'warning-replacement-count-mismatch'
    actual = _lane_warning_boundary_summary(quality)
    if actual['nonObjectRows'] is None:
        actual['nonObjectRows'] = 0
    expected = {key: value for key, value in boundary.items() if key != 'stagedTailDigestMatches'}
    if expected.get('nonObjectRows') is None:
        # Older reports can lack a non-object count; do not attest one for them.
        actual['nonObjectRows'] = None
    if json.dumps(actual, sort_keys=True) != json.dumps(expected, sort_keys=True):
        return 'warning-parse-boundary-mismatch'
    reported_details = warning.get('errorDetailRetention', {})
    actual_details = quality.get('errorDetailRetention', {})
    for key in ('invalidRowsByKind', 'invalidEvidenceByReason', 'nestingLimitByBoundary'):
        if key not in reported_details:
            continue
        reported = reported_details[key]
        if (not isinstance(reported, dict) or any(type(count) is not int for count in reported.values()) or
                reported != actual_details.get(key, {})):
            return 'warning-rejection-count-mismatch'
    reported_bytes = warning.get('invalidLineByteEvidence')
    actual_bytes = quality.get('invalidLineByteEvidence')
    # Reports using compact retention must declare byte witnesses for malformed rows.
    if reported_bytes is None and actual_bytes is not None and reported_details.get('schemaVersion') == 1:
        return 'warning-byte-retention-mismatch'
    if isinstance(reported_bytes, dict) and reported_bytes.get('schemaVersion') == 1:
        if actual_bytes is None or not isinstance(reported_bytes.get('observations'), list):
            return 'warning-byte-retention-mismatch'
        for key in ('invalidRowsObserved', 'rowsNotListed', 'maxListedRows'):
            if type(reported_bytes.get(key)) is not int or reported_bytes[key] != actual_bytes[key]:
                return 'warning-byte-retention-mismatch'
        if len(reported_bytes['observations']) != len(actual_bytes['observations']):
            return 'warning-byte-retention-mismatch'
        lines = [row.get('line') if isinstance(row, dict) else None for row in reported_bytes['observations']]
        if any(type(line) is not int for line in lines) or len(set(lines)) != len(lines):
            return 'warning-byte-retention-mismatch'
        actual_by_line = {row['line']: row for row in actual_bytes['observations']}
        if set(lines) != actual_by_line.keys():
            return 'warning-byte-retention-mismatch'
        adjacent_declared = 'adjacentWriterProbeBytes' in reported_bytes
        if adjacent_declared and (type(reported_bytes['adjacentWriterProbeBytes']) is not int or
                                  reported_bytes['adjacentWriterProbeBytes'] != actual_bytes['adjacentWriterProbeBytes']):
            return 'warning-adjacent-writer-mismatch'
        syntax_declared = 'syntaxShapeProbeBytes' in reported_bytes
        if syntax_declared and (type(reported_bytes['syntaxShapeProbeBytes']) is not int or
                                reported_bytes['syntaxShapeProbeBytes'] != actual_bytes['syntaxShapeProbeBytes']):
            return 'warning-syntax-shape-mismatch'
        probe_declared = 'leadingNulProbeBytes' in reported_bytes
        if probe_declared and (type(reported_bytes['leadingNulProbeBytes']) is not int or
                               reported_bytes['leadingNulProbeBytes'] != actual_bytes['leadingNulProbeBytes']):
            return 'warning-leading-nul-mismatch'
        excerpt_fields = ('prefix', 'suffix', 'retainedExcerptBytes', 'excerptComplete', 'unterminatedEndOfFile')
        for row in reported_bytes['observations']:
            source = actual_by_line[row['line']]
            if adjacent_declared or 'adjacentWriterRelationV1' in row:
                field = 'adjacentWriterRelationV1'
                if (field in source) != (field in row) or source.get(field) != row.get(field):
                    return 'warning-adjacent-writer-mismatch'
            if syntax_declared or 'syntaxShapeV1' in row:
                if ('syntaxShapeV1' in source) != ('syntaxShapeV1' in row) or source.get('syntaxShapeV1') != row.get('syntaxShapeV1'):
                    return 'warning-syntax-shape-mismatch'
            if probe_declared and 'leadingNulV1' in source and 'leadingNulV1' not in row:
                return 'warning-leading-nul-mismatch'
            # Older reports did not count leading NULs. Check every explicit claim.
            if 'leadingNulV1' in row and ('leadingNulV1' not in source or
                    json.dumps(row['leadingNulV1'], sort_keys=True) != json.dumps(source['leadingNulV1'], sort_keys=True)):
                return 'warning-leading-nul-mismatch'
            if json.dumps([row.get(key) for key in excerpt_fields], sort_keys=True) != json.dumps(
                    [source[key] for key in excerpt_fields], sort_keys=True):
                return 'warning-byte-excerpt-mismatch'
    return 'verified-warning-parse-boundary'


def _verify_warning_staged_tail(archive, member):
    from log_lane_audit import MAX_AUDIT_RECEIPT_BYTES, link_staged_tail_witnesses, load_rows

    name = member.filename
    names = archive.namelist()
    metadata = 'log-export-snapshot.json'
    mismatch = 'staged-tail-digest-claim-mismatch'
    if '/' in name or chr(92) in name or names.count(name) != 1 or names.count(metadata) != 1:
        return mismatch
    snapshot = archive.getinfo(metadata)
    if member.file_size > 64 * 1024 * 1024 or snapshot.file_size > MAX_AUDIT_RECEIPT_BYTES:
        return 'staged-tail-byte-budget-exceeded'
    try:
        receipt = evidence_json_loads(archive.read(snapshot))
        data = archive.read(member)
    except ValueError:
        return mismatch
    except ZIP_READ_ERRORS:
        return 'member-read-error'
    start = data.rfind(b'\n') + 1
    _, quality = load_rows(data[start:], compact_quality=True, allow_initial_bom=(start == 0), retain_rows=False)
    observations = quality.get('invalidLineByteEvidence', {}).get('observations', ())
    tail = next((row for row in observations
                 if row['unterminatedEndOfFile'] and row['kind'] in ('partial-or-invalid-tail', 'invalid-utf8-row')), None)
    if tail is None:
        return mismatch
    warning = {}
    link_staged_tail_witnesses({name: (warning, len(data), tail)}, names, receipt, [])
    if warning.get('stagedTailEvidence', {}).get('stagedTailDigestState') != 'match':
        return mismatch
    return 'verified-staged-tail-digest'


def verify_lane_finding_locations(report, zip_paths):
    from log_lane_audit import (MOUSE_DETAIL_FINDING_RULES, NATIVE_DETAIL_ROOT_MEMBER, NATIVE_LOW_ROOT_MEMBER, SLEEP_FACTS_ROOT_MEMBER,
                                FAN_HOST_FAULT_ROOT_MEMBER, FAN_POWER_BOUNDARY_REPEAT_STATES,
                                FanHostOutcomeEvidence, fan_host_power_boundary_lane_state,
                                TDP_DETAIL_ROOT_MEMBER, TDP_OEM_ACCEPTANCE_EVENTS, hidhide_writer_lane_state,
                                native_detail_resident_finding_rules, native_low_detail_reason,
                                sleep_device_change_lane_state, tdp_oem_acceptance_lane_state, ui_admission_drop_lane,
                                virtual_sampling_wrong_lane, VIRTUAL_SAMPLES_ROOT_MEMBER,
                                virtual_frame_wrong_lane, VIRTUAL_FRAMES_ROOT_MEMBER,
                                win5_menu_source_lane_state, SYSTEM_XINPUT_READBACK)

    virtual_rules = {
        'virtual-event-in-periodic-samples': (VIRTUAL_SAMPLES_ROOT_MEMBER,virtual_sampling_wrong_lane,bool),
        'virtual-event-in-periodic-frames': (VIRTUAL_FRAMES_ROOT_MEMBER,virtual_frame_wrong_lane,bool),
    }
    rules = {
        'fan-host-power-boundary-repeat-in-fault': {event: (FAN_HOST_FAULT_ROOT_MEMBER,
            fan_host_power_boundary_lane_state, FAN_POWER_BOUNDARY_REPEAT_STATES.__contains__, 'eventName')
            for event in (FanHostOutcomeEvidence.POWER_BOUNDARY, FanHostOutcomeEvidence.POWER_BOUNDARY_SAMPLE)},
        'win5-menu-source-detail-in-resident': {'win5-menu-source': (NATIVE_LOW_ROOT_MEMBER,
            win5_menu_source_lane_state, lambda state: state == 'admitted-detail')},
        'win5-menu-source-rejection-in-detail': {'win5-menu-source': (NATIVE_DETAIL_ROOT_MEMBER,
            win5_menu_source_lane_state, lambda state: state in ('external-resident', 'unproven-resident'))},
        'device-tree-sample-in-sleep-low': {'device-change': (SLEEP_FACTS_ROOT_MEMBER,
            sleep_device_change_lane_state, lambda result: result[0] == 'detail-only')},
        'resident-sleep-device-change-in-native-detail': {'sleep-device-tree-sample': (NATIVE_DETAIL_ROOT_MEMBER,
            lambda row: sleep_device_change_lane_state(row, native_detail=True),
            lambda result: result[0] in ('standby-context', 'other-device-change'))},
        'hidhide-read-settlement-in-native-low': {'hidhide-cli-writer': (NATIVE_LOW_ROOT_MEMBER,
            hidhide_writer_lane_state, lambda state: state == 'reported-read-settlement')},
        'hidhide-writer-resident-in-native-detail': {'hidhide-cli-writer': (NATIVE_DETAIL_ROOT_MEMBER,
            hidhide_writer_lane_state, lambda state: state == 'reported-resident-receipt')},
        'tdp-oem-adjustment-in-detail': {event: (TDP_DETAIL_ROOT_MEMBER, tdp_oem_acceptance_lane_state,
            lambda state: state == 'reported-oem-adjustment') for event in TDP_OEM_ACCEPTANCE_EVENTS},
        'ui-admission-repeat-in-native-low': {'gamepad-ui-input-dropped': (NATIVE_LOW_ROOT_MEMBER,
            ui_admission_drop_lane, lambda state: state == 'detail')},
        'known-detail-in-native-low': {SYSTEM_XINPUT_READBACK: (NATIVE_LOW_ROOT_MEMBER,
            lambda row: native_low_detail_reason(SYSTEM_XINPUT_READBACK, row, root_native_low=True),
            lambda state: state == 'known-detail-in-native-low')},
    }
    for event, kind, project, usable in MOUSE_DETAIL_FINDING_RULES:
        rules.setdefault(kind, {})[event] = (NATIVE_DETAIL_ROOT_MEMBER, project, usable)
    for event, kind, predicate in native_detail_resident_finding_rules():
        rules.setdefault(kind, {})[event] = (NATIVE_DETAIL_ROOT_MEMBER, predicate, bool)
    checks, counts = defaultdict(list), Counter()
    groups = Counter()
    omitted = 0
    group_index = 0
    displayed_results = {}
    for input_index, archive in enumerate(report['archives']):
        require_relation = 'virtualSampleWriterRelationVersion' in archive
        version = archive.get('virtualSampleWriterRelationVersion')
        if require_relation and (type(version) is not int or version != 1):
            counts['unsupported-virtual-writer-version'] += 1
        for item_index, finding in enumerate(archive['violations']):
            displayed = group_index < 8
            group_index += 1
            kind = finding.get('kind')
            virtual_finding = isinstance(kind,str) and kind in virtual_rules
            if virtual_finding and (require_relation or kind == 'virtual-event-in-periodic-frames'):
                if 'reportedWriterRelation' not in finding:
                    counts['missing-virtual-writer-relation'] += 1
                if 'rawLineWitnesses' not in finding:
                    counts['missing-virtual-writer-witnesses'] += 1
            if 'rawLineWitnesses' not in finding:
                groups['without-byte-witnesses'] += 1
                continue
            witness = finding['rawLineWitnesses']
            name, occurrence, sha = finding.get('file'), finding.get('archiveEntryOccurrence'), archive.get('zipSha256')
            rows = witness.get('rows') if isinstance(witness, dict) else None
            if (not isinstance(rows, list) or not 1 <= len(rows) <= 8 or
                    any(not isinstance(row, dict) for row in rows) or
                    witness.get('coordinateBasis') != 'original member' or
                    type(witness.get('rowsNotListed')) is not int or witness['rowsNotListed'] < 0 or
                    not isinstance(name, str) or not isinstance(sha, str) or not sha or
                    type(occurrence) is not int or occurrence < 0):
                counts['invalid-locator'] += 1
                groups['unverifiable-byte-witnesses'] += 1
                continue
            lines = [row.get('line') for row in rows]
            if (any(type(line) is not int or line < 1 for line in lines) or lines != sorted(set(lines)) or
                    finding.get('exampleLines') != lines):
                counts['invalid-locator'] += 1
                groups['unverifiable-byte-witnesses'] += 1
                continue
            if finding.get('containerOnly') is not False:
                counts['unsupported-container'] += 1
                groups['unverifiable-byte-witnesses'] += 1
                continue
            groups['with-listed-byte-witnesses'] += 1
            omitted += witness['rowsNotListed']
            rule = rules.get(kind) if isinstance(kind, str) else None
            if virtual_finding:
                rule = {finding['event']:virtual_rules[kind]} if isinstance(finding.get('event'),str) else {}
            if kind == 'known-detail-in-native-low' and finding.get('event') != SYSTEM_XINPUT_READBACK:
                rule = None
            for row_index, row in enumerate(rows):
                locator = None
                if displayed and row_index < 2:
                    locator = dict(inputIndex=input_index, itemIndex=item_index, archiveSha256=sha,
                                   file=name[:160], archiveEntryOccurrence=occurrence,
                                   **{key: row.get(key) for key in ('line', 'byteOffset', 'byteLength', 'rawLineSha256')})
                reference = (row, rule, finding.get('event'))
                if virtual_finding and 'reportedWriterRelation' in finding:
                    reference += (finding['reportedWriterRelation'],)
                checks[sha].append((name, occurrence, (reference, locator)))

    last_archive = None
    writer = None
    def verify(archive, member, check):
        nonlocal last_archive, writer
        reference, locator = check
        if len(reference) == 4 and archive is not last_archive:
            candidate, error = _read_mouse_manifest_writer(archive)
            if error:
                return 'lane-manifest-read-failed'
            last_archive, writer = archive, candidate
        state = _verify_lane_finding_line(archive, member, reference, writer)
        if locator is not None:
            displayed_results[locator['inputIndex'], locator['itemIndex'], locator['line']] = dict(locator, state=state)
        return state

    result = _verify_zip_checks(checks, counts, zip_paths, verify,
        'no-listed-lane-finding-witnesses' if groups else 'no-reported-lane-findings',
        'Original-member rows listed in full-report violation groups. Reapplies current HidHide writer, mouse receipt '
        'supported Native resident event, UI admission repeat, XInput button trajectory, Win5 menu source, '
        'sleep device-change, virtual sampling, FanHost boundary repeat and TDP OEM adjustment rules; other kinds are byte-only. '
        'Checks reported virtual sample writer relations when present. Does not check omitted rows or completeness.',
        verified_states=('verified-rule-and-bytes', 'verified-byte-only'))
    if result['state'] == 'verified':
        result['displayedRowChecksV2'] = [row for _, row in sorted(displayed_results.items())]
    return dict(result, findingGroupsByWitnessCoverage=dict(groups), reportedRowsOmitted=omitted)


def _verify_lane_finding_line(archive, member, reference, writer=None):
    row, rule, reported_event, *relation = reference
    start, length, line, expected = (row.get(key) for key in ('byteOffset', 'byteLength', 'line', 'rawLineSha256'))
    if (type(start) is not int or type(length) is not int or start < 0 or length < 1 or
            start + length > member.file_size or not isinstance(expected, str) or
            re.fullmatch(r'[0-9a-f]{64}', expected) is None):
        return 'invalid-byte-range-or-digest'
    if start + length > 64 * 1024 * 1024:
        return 'byte-budget-exceeded'
    if rule is not None and length > 1024 * 1024:
        return 'rule-byte-budget-exceeded'
    raw = bytearray() if rule is not None else None
    try:
        with archive.open(member) as stream:
            remaining, line_count, last = start, 1, b'\n'
            while remaining:
                block = stream.read(min(65536, remaining))
                if not block:
                    return 'byte-witness-mismatch'
                remaining -= len(block)
                line_count += block.count(b'\n')
                last = block[-1:]
            if line_count != line or last != b'\n':
                return 'byte-witness-mismatch'
            remaining, digest = length, hashlib.sha256()
            while remaining:
                block = stream.read(min(65536, remaining))
                if not block:
                    return 'byte-witness-mismatch'
                remaining -= len(block)
                if b'\n' in (block if remaining else block[:-1]):
                    return 'byte-witness-mismatch'
                digest.update(block)
                if raw is not None:
                    raw.extend(block)
            if (block[-1:] != b'\n' and start + length != member.file_size) or digest.hexdigest() != expected:
                return 'byte-witness-mismatch'
    except ZIP_READ_ERRORS:
        return 'member-read-error'
    if rule is None:
        return 'verified-byte-only'
    selected = rule.get(reported_event) if isinstance(reported_event, str) else None
    if selected is None:
        return 'lane-rule-mismatch'
    pattern, project, usable, *event_key = selected
    if pattern.fullmatch(member.filename) is None:
        return 'lane-rule-mismatch'
    try:
        parsed = evidence_json_loads(raw.decode('utf-8-sig' if line == 1 else 'utf-8'))
    except (ValueError, RecursionError):
        return 'lane-rule-mismatch'
    if not isinstance(parsed, dict) or parsed.get(event_key[0] if event_key else 'event') != reported_event:
        return 'lane-rule-mismatch'
    projection = project(parsed) if project is not None else True
    if projection is None or not usable(projection):
        return 'lane-rule-mismatch'
    if relation:
        from log_lane_audit import periodic_writer_relation
        if periodic_writer_relation(parsed, writer) != relation[0]:
            return 'lane-writer-relation-mismatch'
    return 'verified-rule-and-bytes'


def verify_overlay_probe_locations(report, zip_paths):
    from log_lane_audit import _OVERLAY_PROBE_EXAMPLES, _OVERLAY_PROBE_MEMBER, overlay_probe_record_projection

    checks, counts = defaultdict(list), Counter()
    for archive in report['archives']:
        evidence = archive.get('commonEvidence', {}).get('overlayRendererProbeEvidence', {}).get('exportWriterEvidenceV1', {})
        if 'rawLineCoordinateScope' not in evidence:
            continue
        examples, sha = evidence.get('examples'), archive.get('zipSha256')
        if not isinstance(examples, list) or len(examples) > _OVERLAY_PROBE_EXAMPLES:
            counts['invalid-probe-examples'] += 1
            continue
        for pair in examples:
            if not isinstance(pair, dict):
                counts['invalid-probe-example'] += 1
                continue
            for kind, phases in (('request', ('renderer-requested',)),
                                 ('reply', ('renderer-replied', 'renderer-reply-invalid'))):
                record, count = pair.get(kind), pair.get(kind + 'Count')
                if kind in pair and record is None and type(count) is int and count == 0:
                    continue
                witness = record.get('witness') if isinstance(record, dict) else None
                if not isinstance(witness, dict) or type(count) is not int or count < 1:
                    counts['invalid-probe-locator'] += 1
                    continue
                name, occurrence = witness.get('file'), witness.get('archiveEntryOccurrence')
                if (not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None or
                        not isinstance(name, str) or _OVERLAY_PROBE_MEMBER.fullmatch(name) is None or
                        type(occurrence) is not int or occurrence < 0 or
                        type(witness.get('line')) is not int or witness['line'] < 1 or record.get('phase') not in phases):
                    counts['invalid-probe-locator'] += 1
                    continue
                expected = dict(pid=pair['writerPid'], writerProcessCreation100ns=pair['writerProcessCreation100ns'],
                                session=pair['session'], requestedTick=pair['requestedTick'], phase=record['phase'])
                projection = {key: value for key, value in record.items() if key != 'witness'}
                checks[sha].append((name, occurrence, (witness, expected, projection)))

    def verify(archive, member, reference):
        witness, expected, projection = reference
        mismatch = 'overlay-probe-key-mismatch'

        def matches(row):
            nonlocal mismatch
            if not all(type(row.get(k)) is type(v) and row.get(k) == v for k, v in expected.items()):
                return False
            tick = row['requestedTick']
            if type(tick) is not int or not 0 <= tick < 1 << 64:
                return False
            actual = overlay_probe_record_projection(row, tick)
            mismatch = 'overlay-probe-projection-mismatch'
            return json.dumps(actual, sort_keys=True) == json.dumps(projection, sort_keys=True)

        event = 'game-overlay-surface'
        state = _verify_lane_finding_line(archive, member,
            (witness, {event: (_OVERLAY_PROBE_MEMBER, matches, bool)}, event))
        return {'verified-rule-and-bytes': 'verified', 'lane-rule-mismatch': mismatch}.get(state, state)

    return _verify_zip_checks(checks, counts, zip_paths, verify, 'no-listed-overlay-probe-byte-witnesses',
        'Checks listed original outer member byte ranges, renderer probe correlation keys and projected request/reply fields. '
        'Does not recount probes, discover omitted probes, or verify screen visibility or physical input.')


def verify_virtual_switch_requests(report, zip_paths):
    from ai_log_reader import MAX_MEMBERS
    from log_lane_audit import (bind_virtual_switch_request_bytes, cold_return_attribution_copy_cohort,
                                cold_return_copy_stage_coverage, cold_return_export_writer_coverage,
                                index_cold_return_copy_rows, is_virtual_switch_source, load_rows, manifest_operation_writer,
                                new_cold_return_copy_index,
                                virtual_switch_decision_outcomes, virtual_switch_final_copy_cohort, virtual_switch_member_quality,
                                virtual_switch_request_coverage, virtual_switch_request_evidence, virtual_switch_writer_rows)

    def same_projection(left, right):
        return json.dumps(left, sort_keys=True) == json.dumps(right, sort_keys=True)

    checks, counts = defaultdict(list), Counter()
    version = report.get('virtualSwitchRequestProjectionVersion')
    declared = type(version) is int and 1 <= version <= 49
    verify_coverage = declared and version >= 2
    verify_writer_rows = declared and version >= 3
    if 'virtualSwitchRequestProjectionVersion' in report and not declared:
        counts['unsupported-virtual-switch-projection-version'] += 1
    decision = report.get('laneAuditDecisionSummary')
    verify_cohort = declared and version >= 10
    if verify_cohort and not same_projection((decision or {}).get('virtualSwitchFinalCopyCohortV1'),
            virtual_switch_final_copy_cohort(report['archives'], include_opposing_finals=version >= 11,
                                             include_reason_variants=version >= 12,
                                             include_witness_accounting=version >= 21)):
        counts['virtual-switch-final-copy-cohort-mismatch'] += 1
    if declared and version >= 34 and not same_projection((decision or {}).get('coldReturnAttributionCopyCohortV1'),
            cold_return_attribution_copy_cohort(report['archives'])):
        counts['cold-return-attribution-copy-cohort-mismatch'] += 1
    if declared and version >= 35 and not same_projection((decision or {}).get('coldReturnIndexedRowCopyCohortV1'),
            cold_return_attribution_copy_cohort(report['archives'], use_row_index=True)):
        counts['cold-return-indexed-row-copy-cohort-mismatch'] += 1
    if declared and version >= 38 and not same_projection((decision or {}).get('coldReturnCopyStageCoverageV1'),
            cold_return_copy_stage_coverage(report['archives'])):
        counts['cold-return-copy-stage-coverage-mismatch'] += 1
    if declared and version >= 39 and not same_projection((decision or {}).get('coldReturnExportWriterCoverageV1'),
            cold_return_export_writer_coverage(report['archives'])):
        counts['cold-return-export-writer-coverage-mismatch'] += 1
    for index, item in enumerate(report['archives']):
        common = item.get('commonEvidence', {})
        if not declared and 'virtualSwitchRequestsV1' not in common:
            continue
        sha = item.get('zipSha256')
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
            counts['invalid-archive-identity'] += 1
            continue
        coverage = common.get('virtualSwitchRequestCoverageV1')
        expected = common.get('virtualSwitchRequestsV1')
        if verify_coverage and decision is not None and index < 16:
            inputs = decision.get('inputs', ())
            if (index >= len(inputs) or inputs[index].get('inputIndex') != index or
                    not same_projection(inputs[index].get('virtualSwitchRequestCoverageV1'), coverage)):
                counts['virtual-switch-decision-coverage-mismatch'] += 1
            elif version >= 4 and not same_projection(inputs[index].get('virtualSwitchRequestOutcomesV1'),
                    virtual_switch_decision_outcomes(expected, include_execution=version >= 6, include_wall_time=version >= 7,
                                                     include_inspection=version >= 8, include_admission=version >= 13,
                                                     include_final_patterns=version >= 20, include_effect_reports=version >= 22,
                                                     include_cleanup_coverage=version >= 23,
                                                     include_cleanup_witnesses=version >= 24, include_cleanup_checks=version >= 25,
                                                     include_cold_return=version >= 26, include_cold_observations=version >= 27,
                                                     include_cold_coverage=version >= 30,
                                                     include_cold_pattern_examples=version >= 31,
                                                     include_cold_blocker_overlap=version >= 40,
                                                     include_cold_target_gate=version >= 43,
                                                     include_cold_blocker_target_gate=version >= 46,
                                                     include_cold_blocker_byte_order=version >= 47,
                                                     include_cold_blocker_extent_order=version >= 48)):
                counts['virtual-switch-decision-outcomes-mismatch'] += 1
        expected_writer = manifest_operation_writer(item.get('manifestExportOperation')) if verify_cohort else None
        checks[sha].append((None, None, (expected, coverage, expected_writer)))

    def verify(archive, _member, expected_pair):
        expected, expected_coverage, expected_writer = expected_pair
        writer, error = _read_mouse_manifest_writer(archive)
        if error:
            return 'virtual-switch-manifest-unreadable'
        if verify_cohort and writer != expected_writer:
            return 'virtual-switch-cohort-writer-mismatch'
        infos = archive.infolist()
        if len(infos) > MAX_MEMBERS:
            return 'virtual-switch-member-budget-exceeded'
        sources = [info for info in infos if is_virtual_switch_source(info)]
        if any(info.file_size > 64 * 1024 * 1024 for info in sources) or sum(
                info.file_size for info in sources) > 128 * 1024 * 1024:
            return 'virtual-switch-byte-budget-exceeded'

        quality = Counter()
        writer_rows = Counter() if verify_writer_rows else None
        unattributed_rows = Counter() if declared and version >= 9 else None
        rejection_receipts = {} if declared and version >= 14 else None
        candidate_receipts = {} if declared and version >= 15 else None
        unkeyed_deadlines = {} if declared and version >= 16 else None
        unkeyed_finals = {} if declared and version >= 17 else None
        cold_attribution = {} if declared and version >= 32 else None
        cold_attribution_firsts = {} if declared and version >= 33 else None
        cold_copy_index = (new_cold_return_copy_index(per_stage=version >= 36, deduplicate=version >= 37)
                           if declared and version >= 35 else None)

        def members():
            occurrences = Counter()
            for info in sources:
                name = info.filename
                occurrence = occurrences[name]
                occurrences[name] += 1
                raw = archive.read(info)
                rows, parsed = load_rows(raw, compact_quality=True, retain_rows=writer is not None or verify_writer_rows)
                if cold_copy_index is not None:
                    index_cold_return_copy_rows(cold_copy_index, raw, rows, name, occurrence)
                quality.update(virtual_switch_member_quality(parsed))
                if writer_rows is not None:
                    writer_rows.update(virtual_switch_writer_rows(rows, writer, unattributed_rows,
                        rejection_receipts=rejection_receipts, candidate_receipts=candidate_receipts,
                        unkeyed_deadlines=unkeyed_deadlines, unkeyed_finals=unkeyed_finals,
                        cold_attribution=cold_attribution, cold_attribution_firsts=cold_attribution_firsts,
                        member=(name, occurrence), include_unkeyed_final_key_gaps=version >= 19))
                yield name, rows, {'archiveEntryOccurrence': occurrence, 'containerOnly': False}

        # The request projector short-circuits without a writer; coverage still needs the source sizes and parser results.
        if writer is None and verify_coverage:
            for _ in members():
                pass
        actual = virtual_switch_request_evidence(members(), writer, include_wall_time=declared and version >= 7,
                                                 include_inspection=declared and version >= 8,
                                                 include_effect_reports=declared and version >= 22,
                                                 include_cleanup_coverage=declared and version >= 23,
                                                 include_cleanup_witnesses=declared and version >= 24,
                                                 include_cleanup_checks=declared and version >= 25,
                                                 include_cold_return=declared and version >= 26,
                                                 include_cold_observations=declared and version >= 27,
                                                 include_cleanup_history=declared and version >= 28,
                                                 include_cold_progress=declared and version >= 29,
                                                 include_cold_target_scan=declared and version >= 41,
                                                 include_cold_writer_probes=declared and version >= 42,
                                                 include_cold_target_gate=declared and version >= 43,
                                                 include_unjoined_cold_target_gate=declared and version >= 44,
                                                 include_unjoined_gate_witnesses=declared and version >= 45,
                                                 include_target_gate_extents=declared and version >= 48,
                                                 include_cold_family_match=declared and version >= 49)
        if declared and version >= 5:
            bind_virtual_switch_request_bytes(archive, actual,
                unkeyed_deadlines=unkeyed_deadlines if version >= 18 else None,
                unkeyed_finals=unkeyed_finals if version >= 18 else None,
                cold_attribution_firsts=cold_attribution_firsts)
        if not same_projection(actual, expected):
            return 'virtual-switch-projection-mismatch'
        if not verify_coverage:
            return 'verified-legacy-empty-projection-coverage-not-declared' if actual is None else 'verified'
        coverage = virtual_switch_request_coverage(writer, len(sources), quality, actual, writer_rows=writer_rows,
            unattributed_rows=unattributed_rows, rejection_receipts=rejection_receipts,
            candidate_receipts=candidate_receipts, unkeyed_deadlines=unkeyed_deadlines, unkeyed_finals=unkeyed_finals,
            cold_attribution=cold_attribution, cold_attribution_firsts=cold_attribution_firsts,
            cold_copy_index=cold_copy_index)
        if not same_projection(coverage, expected_coverage):
            return 'virtual-switch-coverage-mismatch'
        if coverage['state'] == 'coverage-insufficient':
            return 'verified-coverage-insufficient'
        if coverage['observation'] == 'unkeyed-final-observed-without-indexed-request':
            return 'verified-unkeyed-final-without-indexed-request'
        if actual is None and rejection_receipts:
            return 'verified-admission-rejections-only'
        if actual is None and candidate_receipts:
            return 'verified-verification-pending-only'
        if actual is None:
            return ('verified-no-retained-request-evidence' if verify_writer_rows
                    else 'verified-legacy-empty-projection-writer-row-coverage-not-declared')
        return 'verified'

    result = _verify_zip_checks(checks, counts, zip_paths, verify, 'no-listed-virtual-switch-projection',
        'Recomputes request groups and cached cleanup reports from original root Native lifecycle members for the '
        'manifest-selected writer. Reported local outcomes are not proof of physical return or game input.',
        verified_states=('verified', 'verified-no-retained-request-evidence', 'verified-coverage-insufficient',
                         'verified-unkeyed-final-without-indexed-request',
                         'verified-admission-rejections-only',
                         'verified-verification-pending-only',
                         'verified-legacy-empty-projection-coverage-not-declared',
                         'verified-legacy-empty-projection-writer-row-coverage-not-declared'))
    if result['state'] == 'verified' and isinstance(decision, dict) and declared and version >= 4:
        result['decisionProjectionVersion'] = version
    return result


def verify_export_receipts(summary, report, zip_paths):
    from log_lane_audit import NATIVE_DETAIL_ROOT_MEMBER, NATIVE_LOW_ROOT_MEMBER

    scope = ('Listed cross-archive reported success/failure only. Checks retained Native line witnesses or '
             'subsequent availability members and rechecks operation and reported result. Does not prove '
             'original ZIP identity, IPC delivery or outcomes not projected by the report.')
    checks, counts = defaultdict(list), Counter()
    for entry in summary['laneAuditDecisionSummary'].get('inputs', ()):
        evidence = entry.get('ordinaryExportEvidence', {})
        if (evidence.get('assessmentScope') != 'same-operation-cross-archive' or
                evidence.get('state') not in ('reported-success', 'reported-failure')):
            continue
        index = evidence['crossArchiveReceiptIndex']
        if type(index) is not int or index < 0:
            counts['invalid-export-receipt-reference'] += 1
            continue
        receipts = report['crossArchiveOrdinaryExports']['receipts']
        if index >= len(receipts):
            counts['invalid-export-receipt-reference'] += 1
            continue
        receipt = receipts[index]
        assessment = receipt['resultAssessment']
        operation = evidence['operation']
        if (receipt['receiptArchiveSha256'] != entry['archiveSha256'] or receipt['operation'] != operation or
                any(evidence[key] != assessment[key] for key in ('state', 'source', 'reportedElapsedMs')) or
                evidence['reportedOk'] is not assessment['reportedOk'] or
                evidence['reportedOk'] is not (evidence['state'] == 'reported-success')):
            counts['invalid-export-receipt-reference'] += 1
            continue
        source = evidence['source']
        if source == 'native-terminal':
            witnesses = [row for row in receipt['witnesses'] if row['sameRowWriterMatched'] is True]
        elif source == 'preceding-terminal-carry':
            witnesses = receipt['precedingCarryFromOtherArchive']['witnesses']
        else:
            counts['unsupported-export-receipt-source'] += 1
            continue
        if not witnesses:
            counts['no-listed-export-witness'] += 1
        witness_checks = [(source, row) for row in witnesses]
        if 'crossArchiveCorroboratingCarryV1' in evidence:
            corroboration = evidence['crossArchiveCorroboratingCarryV1']
            carry = receipt.get('precedingCarryFromOtherArchive') or {}
            matches = [row for row in carry.get('witnesses', ()) if
                       dict(row.get('sourceMember') or {}, archiveSha256=row.get('archiveSha256')) == corroboration]
            if (source != 'native-terminal' or carry.get('nativeTerminalProjectionComparison') != 'reported-core-fields-agree'
                    or len(matches) != 1):
                counts['invalid-export-corroboration-reference'] += 1
            else:
                witness_checks.append(('preceding-terminal-carry', matches[0]))
        for source, row in witness_checks:
            locator = row if source == 'native-terminal' else row.get('sourceMember') or {}
            name, occurrence, sha = locator.get('file'), locator.get('archiveEntryOccurrence'), row.get('archiveSha256')
            if (not isinstance(name, str) or not isinstance(sha, str) or not sha or
                    type(occurrence) is not int or occurrence < 0 or
                    (source == 'native-terminal' and not (NATIVE_LOW_ROOT_MEMBER.fullmatch(name) or
                                                         NATIVE_DETAIL_ROOT_MEMBER.fullmatch(name))) or
                    (source == 'preceding-terminal-carry' and (name != 'log-export-availability.json' or
                     locator.get('jsonPointer') != '/priorOrdinaryExportTerminal'))):
                counts['invalid-export-witness-locator'] += 1
                continue
            checks[sha].append((name, occurrence, (source, row, operation, evidence)))
    return _verify_zip_checks(checks, counts, zip_paths, _verify_export_receipt, 'no-listed-export-receipts', scope,
                              verified_states=('verified-native-terminal', 'verified-preceding-carry'))


def verify_native_export_terminal_coverage(report, zip_paths):
    from log_lane_audit import (CrossArchiveExportTerminals, MAX_AUDIT_RECEIPT_BYTES, NATIVE_DETAIL_ROOT_MEMBER,
                                NATIVE_LOW_ROOT_MEMBER, ORDINARY_EXPORT_OPERATION_FIELDS, cross_archive_windows_query_cohort,
                                export_checkpoint_only_projection, link_windows_deadline_wall,
                                export_checkpoint_wall_terminal_comparison, export_operation_record,
                                export_phase_timing_record, export_wall_query_outcome,
                                load_rows, ordinary_export_current_capture_timing, ordinary_export_current_deadline_wait,
                                ordinary_export_current_deadline_output, ordinary_export_current_deadline_finalization,
                                ordinary_export_result_assessment,
                                ordinary_export_terminal_record,
                                ordinary_export_local_terminal_bytes, ordinary_export_transaction_evidence,
                                preceding_export_carry_core,
                                preceding_export_native_comparison, prior_ordinary_export_terminal_evidence,
                                MAX_WINDOWS_POWER_RECEIPT_BYTES, WINDOWS_POWER_RECEIPT_MEMBER,
                                windows_export_query_record, windows_power_receipt_evidence, windows_report_wall_assessment)

    scope = ('Binds report operation identities to unique root availability members, then counts retained Native '
             'terminal rows, their distribution, conflicts and association, and preceding-terminal carrier evidence. '
             'Versioned export projections also check local terminal association and the Windows query outcome independently '
             'of checkpoints. Does not identify '
             'operations without usable availability evidence or establish live results.')
    targets, identities, carried_targets, conflict_targets, carry_core_targets = {}, {}, {}, {}, {}
    distribution_targets, association_targets, assessments, checkpoint_bounds = {}, {}, {}, {}
    reported_checkpoint_phases, retained_checkpoint_phases = {}, {}
    query_outcomes, cross_query_outcomes, capture_timings, deadline_waits = {}, defaultdict(list), {}, {}
    deadline_outputs, deadline_finalizations = {}, {}
    local_terminals = defaultdict(list)
    local_terminal_bytes = defaultdict(list)
    version = report.get('ordinaryExportProjectionVersion')
    require_cross_inventory = version in (10, 11) and len(report['archives']) > 1
    cross_exports = report.get('crossArchiveOrdinaryExports') or {}
    verify_windows_cohort = require_cross_inventory or 'windowsQueryCohort' in cross_exports
    retained_query_inputs = {}
    verify_query_outcome = type(version) is int and version in range(1, 12)
    cohort_version = report.get('ordinaryExportDecisionCohortVersion')
    verify_report_wall = cohort_version in (5, 6) or version in range(6, 12)
    for archive in report['archives']:
        local = archive.get('commonEvidence', {}).get('ordinaryExportTransaction') or {}
        operation = local.get('operation', {})
        sha = archive['zipSha256']
        key = None
        if operation.get('state') == 'reported-process-operation' and local.get('state') != 'operation-unsupported-fields':
            key = CrossArchiveExportTerminals.key(operation['reported'])
            if cohort_version == 6 or version in range(6, 12):
                timing = json.dumps(ordinary_export_current_capture_timing(local.get('windowsQuery')), sort_keys=True)
                if capture_timings.setdefault((sha, key), timing) != timing:
                    return dict(state='incomplete-or-mismatch',
                                countsByState={'conflicting-report-export-capture-timing': 1}, scope=scope)
            if version in range(8, 12):
                wait = json.dumps(ordinary_export_current_deadline_wait(local.get('windowsQuery')), sort_keys=True)
                if deadline_waits.setdefault((sha, key), wait) != wait:
                    return dict(state='incomplete-or-mismatch',
                                countsByState={'conflicting-report-export-deadline-wait': 1}, scope=scope)
            if version in range(9, 12):
                output = json.dumps(ordinary_export_current_deadline_output(local.get('windowsQuery'),
                    include_boundary=version == 11), sort_keys=True)
                if deadline_outputs.setdefault((sha, key), output) != output:
                    return dict(state='incomplete-or-mismatch',
                                countsByState={'conflicting-report-export-deadline-output': 1}, scope=scope)
            if version in (10, 11):
                finalization = json.dumps(ordinary_export_current_deadline_finalization(local.get('windowsQuery')), sort_keys=True)
                if deadline_finalizations.setdefault((sha, key), finalization) != finalization:
                    return dict(state='incomplete-or-mismatch',
                                countsByState={'conflicting-report-export-deadline-finalization': 1}, scope=scope)
            if verify_query_outcome:
                target = (sha, key)
                local_terminals[target].append((local['state'], local.get('terminal')))
                if version in range(3, 12):
                    local_terminal_bytes[target].append(local.get('localTerminalBytes'))
                outcome = export_wall_query_outcome(local.get('windowsQuery'))
                if query_outcomes.setdefault(target, outcome) != outcome:
                    return dict(state='incomplete-or-mismatch',
                                countsByState={'conflicting-report-export-query-outcomes': 1}, scope=scope)
            targets[(sha, key)] = None
            carried_targets[(sha, key)] = 0
            boundary = archive.get('commonEvidence', {}).get('ordinaryExportSnapshotBoundary') or {}
            bound = boundary.get('completedWallLowerBound') or {}
            if boundary.get('timingState') == 'reported-pre-tar-checkpoint' and bound.get('state') == 'reported-lower-bound':
                lower = bound['lowerBoundMs']
                if type(lower) is not int or lower < 0:
                    raise ValueError('invalid export checkpoint lower bound')
                archive_lower = bound.get('archiveThroughCheckpointMs')
                if archive_lower is not None and (type(archive_lower) is not int or not 0 <= archive_lower <= lower):
                    raise ValueError('invalid archive checkpoint lower bound')
                attempt = bound.get('attempt')
                if attempt is not None and (type(attempt) is not int or attempt not in (1, 2)):
                    raise ValueError('invalid export checkpoint attempt')
                checkpoint_bounds[(sha, key)] = bound
                phases = local.get('preSnapshotPhaseTiming')
                if phases is not None:
                    reported_checkpoint_phases[(sha, key)] = phases
        if sha in identities and identities[sha] != key:
            return dict(state='incomplete-or-mismatch', countsByState={'conflicting-report-export-operations': 1}, scope=scope)
        identities[sha] = key
    receipt_inventory = Counter()
    missing_assessments = Counter()
    for receipt in cross_exports.get('receipts', ()):
        target = (receipt['receiptArchiveSha256'], CrossArchiveExportTerminals.key(receipt['operation']))
        if require_cross_inventory:
            receipt_inventory[target] += 1
            if not isinstance(receipt.get('resultAssessment'), dict):
                missing_assessments[target] += 1
        if target in targets:
            if verify_query_outcome:
                cross_query_outcomes[target].append(receipt.get('windowsQueryOutcome'))
            rows = receipt['terminalRows']
            if rows is not None and (type(rows) is not int or rows < 0):
                raise ValueError('invalid reported terminal row count')
            targets[target] = rows
            if isinstance(receipt.get('resultAssessment'), dict):
                assessments[target] = receipt
            if rows:
                conflicts = receipt.get('writerConflictRows', 0)
                different = receipt.get('differentTerminalProjections', False)
                if type(conflicts) is not int or not 0 <= conflicts <= rows or type(different) is not bool:
                    raise ValueError('invalid reported Native terminal conflicts')
                conflict_targets[target] = (conflicts, different)
                archive_count = receipt['terminalArchives']
                repeated = receipt['repeatedWithinArchive']
                if type(archive_count) is not int or not 1 <= archive_count <= rows or type(repeated) is not bool:
                    raise ValueError('invalid reported Native terminal distribution')
                distribution_targets[target] = (archive_count, repeated)
                association_targets[target] = (receipt['state'], receipt['terminal'])
            carry = receipt.get('precedingCarryFromOtherArchive')
            if carry is not None:
                carriers = carry['carrierArchives']
                if type(carriers) is not int or carriers <= 0:
                    raise ValueError('invalid reported preceding-terminal carrier count')
                carried_targets[target] = carriers
                carry_core_targets[target] = (carry['state'], carry['core'], carry['nativeTerminalProjectionComparison'])
    keys = {key for _, key in targets}
    checks = {sha: [(None, None, sha)] for sha in identities}
    observed, carried, by_zip = Counter(), Counter(), {}
    writer_conflicts, first_projection, different_projections = Counter(), {}, set()
    native_archives, first_native_archive, repeated_inside = Counter(), {}, set()
    first_carry_core, conflicting_carries = {}, set()

    def scan(archive, _member, sha):
        availability = [info for info in archive.infolist() if info.filename == 'log-export-availability.json']
        if len(availability) > 1:
            return 'export-operation-availability-ambiguous'
        retained_key = None
        carry_source = None
        document = None
        if availability:
            info = availability[0]
            if info.file_size > MAX_AUDIT_RECEIPT_BYTES:
                return 'export-operation-availability-byte-budget-exceeded'
            raw = archive.read(info)
            if len(raw) != info.file_size:
                return 'export-operation-availability-size-mismatch'
            try:
                document = evidence_json_loads(raw)
            except (ValueError, RecursionError):
                return 'export-operation-availability-invalid-json'
            if not isinstance(document, dict):
                return 'export-operation-availability-invalid-json'
            operation = export_operation_record(document)
            if (operation['state'] == 'reported-process-operation' and
                    set(document['exportOperation']) == ORDINARY_EXPORT_OPERATION_FIELDS):
                retained_key = CrossArchiveExportTerminals.key(operation['reported'])
                target = (sha, retained_key)
                actual_query = windows_export_query_record(document) if target in query_outcomes or target in capture_timings else None
                if target in capture_timings and json.dumps(ordinary_export_current_capture_timing(actual_query),
                        sort_keys=True) != capture_timings[target]:
                    return 'export-windows-current-capture-timing-mismatch'
                if target in deadline_waits and json.dumps(ordinary_export_current_deadline_wait(actual_query),
                        sort_keys=True) != deadline_waits[target]:
                    return 'export-windows-current-deadline-wait-mismatch'
                if target in deadline_outputs and json.dumps(ordinary_export_current_deadline_output(actual_query,
                        include_boundary=version == 11),
                        sort_keys=True) != deadline_outputs[target]:
                    return 'export-windows-current-deadline-output-mismatch'
                if target in deadline_finalizations and json.dumps(ordinary_export_current_deadline_finalization(actual_query),
                        sort_keys=True) != deadline_finalizations[target]:
                    return 'export-windows-current-deadline-finalization-mismatch'
                if target in query_outcomes:
                    actual_outcome = export_wall_query_outcome(actual_query)
                    if actual_outcome != query_outcomes[target]:
                        return 'export-windows-query-outcome-mismatch'
                    if any(outcome != actual_outcome for outcome in cross_query_outcomes.get(target, ())):
                        return 'cross-archive-export-windows-query-outcome-mismatch'
                if target in checkpoint_bounds:
                    raw_phases = document.get('exportPhaseTiming')
                    actual_phases = export_phase_timing_record(raw_phases if isinstance(raw_phases, dict) else {}, 'elapsedMs')
                    retained_checkpoint_phases[target] = actual_phases['elapsedMs']
                    if (target in reported_checkpoint_phases and
                            json.dumps(reported_checkpoint_phases[target], sort_keys=True) != json.dumps(actual_phases, sort_keys=True)):
                        return 'export-pre-snapshot-phase-projection-mismatch'
                prior = prior_ordinary_export_terminal_evidence(document, operation['reported'])
                if prior['state'] == 'reported-in-memory-preceding-terminal':
                    carried_key = CrossArchiveExportTerminals.key(prior['operation'])
                    if carried_key in keys:
                        carry_source = (carried_key, preceding_export_carry_core(prior))
        if retained_key != identities[sha]:
            return ('retained-export-operation-not-projected' if identities[sha] is None else
                    'export-operation-availability-mismatch')
        if verify_windows_cohort:
            selection = dict(status='selected', selectedOccurrence=0) if document is not None else dict(status='missing')
            power_members = [info for info in archive.infolist() if WINDOWS_POWER_RECEIPT_MEMBER.fullmatch(info.filename)]
            power_member = None
            if len(power_members) == 1 and power_members[0].file_size <= MAX_WINDOWS_POWER_RECEIPT_BYTES:
                info = power_members[0]
                try:
                    power_member = (info.filename, archive.read(info))
                except ZIP_READ_ERRORS:
                    pass
            comparison = windows_power_receipt_evidence(len(power_members), power_member, document or {}, selection)
            retained_query_inputs[sha] = dict(zipSha256=sha, commonEvidence=dict(
                ordinaryExportTransaction=ordinary_export_transaction_evidence(document, selection, ()),
                windowsPowerReceiptComparison=comparison))
        if not keys:
            by_zip[sha] = Counter(), None, Counter(), {}, set()
            return 'verified'
        infos = [info for info in archive.infolist() if not info.is_dir() and len(info.filename) <= 128 and
                 (NATIVE_LOW_ROOT_MEMBER.fullmatch(info.filename) or NATIVE_DETAIL_ROOT_MEMBER.fullmatch(info.filename))]
        if (any(info.file_size > 16 * 1024 * 1024 for info in infos) or
                sum(info.file_size for info in infos) > 128 * 1024 * 1024):
            return 'export-terminal-scan-byte-budget-exceeded'
        counts, conflicts, projections, different = Counter(), Counter(), {}, set()
        local_members, occurrences = [], Counter()
        for info in infos:
            occurrence = occurrences[info.filename]
            occurrences[info.filename] += 1
            raw = archive.read(info)
            if len(raw) != info.file_size:
                return 'export-terminal-scan-size-mismatch'
            if b'log-export-result' not in raw and b'\\u' not in raw:
                continue
            rows, _ = load_rows(raw, compact_quality=True)
            if (sha, retained_key) in local_terminals:
                terminal_rows = [(line, row) for line, row in rows if row.get('event') == 'log-export-result']
                if terminal_rows:
                    local_members.append((info.filename, terminal_rows, {'archiveEntryOccurrence': occurrence}))
            for _, row in rows:
                operation = row.get('exportOperation')
                if (row.get('event') == 'log-export-result' and isinstance(operation, dict) and
                        set(operation) == ORDINARY_EXPORT_OPERATION_FIELDS and
                        export_operation_record(row)['state'] == 'reported-process-operation'):
                    key = CrossArchiveExportTerminals.key(operation)
                    if key in keys:
                        counts[key] += 1
                        if (type(row.get('pid')) is not int or row['pid'] != operation['writerPid'] or
                                row.get('writerProcessCreation100ns') != operation['writerProcessCreation100ns']):
                            conflicts[key] += 1
                        else:
                            projection = ordinary_export_terminal_record(row)
                            if projections.setdefault(key, projection) != projection:
                                different.add(key)
        if (sha, retained_key) in local_terminals:
            local = ordinary_export_transaction_evidence(document, dict(status='selected', selectedOccurrence=0), local_members)
            actual = json.dumps((local['state'], local['terminal']), sort_keys=True)
            if any(json.dumps(expected, sort_keys=True) != actual for expected in local_terminals[(sha, retained_key)]):
                return 'export-local-terminal-association-mismatch'
            if (sha, retained_key) in local_terminal_bytes:
                actual_bytes = json.dumps(ordinary_export_local_terminal_bytes(archive, local['terminal']), sort_keys=True)
                if any(json.dumps(expected, sort_keys=True) != actual_bytes
                       for expected in local_terminal_bytes[(sha, retained_key)]):
                    return 'export-local-terminal-byte-witness-mismatch'
        by_zip[sha] = counts, carry_source, conflicts, projections, different
        return 'verified'

    def accept(sha):
        counts, carry_source, conflicts, projections, different = by_zip.pop(sha)
        observed.update(counts)
        native_archives.update(counts.keys())
        for key in counts:
            first_native_archive.setdefault(key, sha)
        repeated_inside.update(key for key, count in counts.items() if count > 1)
        writer_conflicts.update(conflicts)
        different_projections.update(different)
        for key, projection in projections.items():
            if first_projection.setdefault(key, projection) != projection:
                different_projections.add(key)
        if carry_source is not None:
            carried_key, core = carry_source
            carried[carried_key] += 1
            if first_carry_core.setdefault(carried_key, core) != core:
                conflicting_carries.add(carried_key)

    result = _verify_zip_checks(checks, Counter(), zip_paths, scan, 'no-input-zips', scope, on_archive_verified=accept)
    if result['state'] != 'verified' or (not require_cross_inventory and 'crossArchiveOrdinaryExports' not in report):
        return result
    if require_cross_inventory:
        expected = Counter(targets.keys())
        categories = dict(missing=expected - receipt_inventory, unexpected=receipt_inventory - expected,
                          missingAssessment=missing_assessments)
        counts = {state: sum(items.values()) for state, items in categories.items() if items}
        if 'receipts' not in cross_exports:
            counts['receiptListNotDeclared'] = 1
        examples = [dict(state=state, receiptArchiveSha256=sha, operationId=key[0], count=count)
                    for state, items in categories.items() for (sha, key), count in items.items()]
        result['crossArchiveReceiptInventory'] = dict(state='incomplete-or-mismatch' if counts else 'verified',
            countsByState=counts, examples=examples[:8], examplesOmitted=max(0, len(examples)-8),
            scope='One receipt per distinct ZIP with a verified supported availability operation, even without a terminal.')
    if verify_windows_cohort:
        cohort = cross_archive_windows_query_cohort([retained_query_inputs[sha] for sha in identities])
        listed = cross_exports.get('windowsQueryCohort')
        declared_finalization = listed.get('deadlineFinalizationSummary') if isinstance(listed, dict) else None
        if isinstance(declared_finalization, dict) and 'jointFinalizationV1' not in declared_finalization:
            # Older decision summaries did not project the operation-level combination.
            cohort['deadlineFinalizationSummary'].pop('jointFinalizationV1', None)
        differences = (sorted(key for key in cohort.keys() | listed.keys() if key not in cohort or key not in listed or
                       json.dumps(cohort[key], sort_keys=True) != json.dumps(listed[key], sort_keys=True))
                       if isinstance(listed, dict) else ['windowsQueryCohort'])
    mismatches = [dict(receiptArchiveSha256=sha, operationId=key[0], reportedRows=expected,
                       retainedRows=observed[key]) for (sha, key), expected in targets.items()
                  if (observed[key] if expected is None else observed[key] != expected)]
    carrier_mismatches = [dict(receiptArchiveSha256=sha, operationId=key[0], reportedCarrierArchives=expected,
                               retainedCarrierArchives=carried[key]) for (sha, key), expected in carried_targets.items()
                          if carried[key] != expected]
    conflict_mismatches = [dict(receiptArchiveSha256=sha, operationId=key[0],
                                reportedWriterConflictRows=expected[0], retainedWriterConflictRows=writer_conflicts[key],
                                reportedDifferentProjections=expected[1], retainedDifferentProjections=key in different_projections)
                           for (sha, key), expected in conflict_targets.items()
                           if expected != (writer_conflicts[key], key in different_projections)]
    carry_core_mismatches = []
    distribution_mismatches = [dict(receiptArchiveSha256=sha, operationId=key[0],
                                    reportedTerminalArchives=expected[0], retainedTerminalArchives=native_archives[key],
                                    reportedRepeatedWithinArchive=expected[1], retainedRepeatedWithinArchive=key in repeated_inside)
                               for (sha, key), expected in distribution_targets.items()
                               if expected != (native_archives[key], key in repeated_inside)]
    def native_association(sha, key):
        if not observed[key]:
            limited = (report.get('crossArchiveOrdinaryExports') or {}).get('rowsBeyondOperationLimit', 0)
            return ('index-limit-or-terminal-not-observed' if limited else 'terminal-not-observed'), None
        if key in repeated_inside or writer_conflicts[key] or key in different_projections:
            return 'ambiguous-or-conflicting-terminal', None
        state = ('consistent-projection-in-multiple-archives' if native_archives[key] > 1 else
                 'terminal-in-receipt-archive' if first_native_archive[key] == sha else 'terminal-in-another-archive')
        return state, first_projection[key]

    association_mismatches = []
    for (sha, key), (reported_state, reported_terminal) in association_targets.items():
        if not observed[key]:
            continue  # The row-count check already reports missing sources.
        retained_state, retained_terminal = native_association(sha, key)
        same_terminal = json.dumps(reported_terminal, sort_keys=True) == json.dumps(retained_terminal, sort_keys=True)
        if reported_state != retained_state or not same_terminal:
            association_mismatches.append(dict(receiptArchiveSha256=sha, operationId=key[0],
                reportedState=reported_state, retainedState=retained_state, terminalMatches=same_terminal))
    source_comparison_mismatches = []
    retained_carries = {}
    for (sha, key), (reported_state, reported_core, reported_comparison) in carry_core_targets.items():
        if key not in first_carry_core:
            continue  # Missing sources are already reported by the carrier count check.
        conflicting = key in conflicting_carries
        retained_state = 'conflicting-carried-terminals' if conflicting else 'reported-preceding-carry'
        retained_core = None if conflicting else first_carry_core[key]
        same_core = json.dumps(reported_core, sort_keys=True) == json.dumps(retained_core, sort_keys=True)
        if reported_state != retained_state or not same_core:
            carry_core_mismatches.append(dict(receiptArchiveSha256=sha, operationId=key[0],
                reportedState=reported_state, retainedState=retained_state, coreMatches=same_core))
        native_state, terminal = native_association(sha, key)
        comparison = preceding_export_native_comparison(conflicting, retained_core, native_state, terminal)
        retained_carries[(sha, key)] = dict(state=retained_state, core=retained_core,
                                           nativeTerminalProjectionComparison=comparison)
        if reported_comparison != comparison:
            source_comparison_mismatches.append(dict(receiptArchiveSha256=sha, operationId=key[0],
                reportedComparison=reported_comparison, retainedComparison=comparison))
    assessment_mismatches, checkpoint_conflict_mismatches, checkpoint_only_mismatches = [], [], []
    windows_report_wall_mismatches = []
    replay_walls = []
    for (sha, key), receipt in assessments.items():
        native_state, terminal = native_association(sha, key)
        carry = retained_carries.get((sha, key))
        wall = receipt.get('completedWallLowerBoundComparison') or {}
        bound = checkpoint_bounds.get((sha, key))
        checkpoint_only = None
        pre_snapshot = retained_checkpoint_phases.get((sha, key))
        if bound is not None:
            lower, archive_lower, attempt = bound['lowerBoundMs'], bound.get('archiveThroughCheckpointMs'), bound.get('attempt')
            sources = (('native-terminal', terminal),
                       ('preceding-terminal-carry', ((carry or {}).get('core') or {}).get('terminal')))
            rules = (('exportElapsedMs', '-export-shorter-than-bound', lower),
                     ('archiveElapsedMs', '-archive-shorter-than-bound', archive_lower),
                     ('attempts', '-attempt-count', attempt))
            applicable = {}
            elapsed_by_field = {field: set() for field in ('exportElapsedMs', 'archiveElapsedMs')}
            retained_source_timings = {}
            for source, projection in sources:
                fields = projection['reported'] if projection is not None else {}
                if pre_snapshot is not None:
                    stage_times = projection['phaseTiming']['elapsedMs'] if projection is not None else {}
                    applicable[source + '-vs-pre-snapshot-phases'] = any(
                        stage_times[field] != pre_snapshot[field] for field in stage_times.keys() & pre_snapshot.keys())
                timing = {field: fields.get(field) for field in elapsed_by_field}
                if any(value is not None for value in timing.values()):
                    retained_source_timings[source] = timing
                for field, suffix, minimum in rules:
                    value = fields.get(field)
                    if minimum is not None:
                        applicable[source + suffix] = type(value) is int and value < minimum
                    if field in elapsed_by_field and type(value) is int:
                        elapsed_by_field[field].add(value)
            applicable['terminal-sources-disagree-on-export-elapsed'] = len(elapsed_by_field['exportElapsedMs']) > 1
            applicable['terminal-sources-disagree-on-archive-elapsed'] = len(elapsed_by_field['archiveElapsedMs']) > 1
            reported_conflicts = wall.get('conflicts', ())
            missing = [reason for reason, required in applicable.items() if required and reason not in reported_conflicts]
            unsupported = [reason for reason, required in applicable.items() if not required and reason in reported_conflicts]
            sources_match = json.dumps(wall.get('terminalElapsedMsBySource'), sort_keys=True) == json.dumps(
                retained_source_timings, sort_keys=True)
            expected_state = ('conflicting-report' if reported_conflicts or any(applicable.values()) else
                              'reported-timings-compatible' if retained_source_timings else 'no-comparable-terminal')
            if (expected_state == 'no-comparable-terminal' and native_state == 'terminal-not-observed' and
                    carry is None):
                checkpoint_only = export_checkpoint_only_projection(bound)
            if (type(wall.get('checkpointLowerBoundMs')) is not int or wall['checkpointLowerBoundMs'] != lower or
                    missing or unsupported or not sources_match or wall.get('state') != expected_state):
                checkpoint_conflict_mismatches.append(dict(receiptArchiveSha256=sha, operationId=key[0],
                    checkpointLowerBoundMs=lower, reportedLowerBoundMs=wall.get('checkpointLowerBoundMs'),
                    missingConflictReasons=missing, unsupportedConflictReasons=unsupported,
                    sourceTimingsMatch=sources_match, reportedState=wall.get('state'), expectedState=expected_state))
        if ('checkpointOnly' in wall) != (checkpoint_only is not None) or (checkpoint_only is not None and
                json.dumps(wall['checkpointOnly'], sort_keys=True) != json.dumps(checkpoint_only, sort_keys=True)):
            checkpoint_only_mismatches.append(dict(receiptArchiveSha256=sha, operationId=key[0],
                reportedCheckpointOnly=wall.get('checkpointOnly'), expectedCheckpointOnly=checkpoint_only))
        if verify_report_wall:
            # Full-evidence mode independently checks this checkpoint bound against the original ZIP.
            expected_wall = {}
            if bound is not None and pre_snapshot is not None and expected_state == 'reported-timings-compatible':
                expected_wall = export_checkpoint_wall_terminal_comparison(bound, pre_snapshot,
                    dict(state=native_state, terminal=terminal, archiveTiming=None,
                         precedingCarryFromOtherArchive=carry), None) or {}
            fields = ('windowsReportJoinShareOfNativeExport', 'windowsReportInlineShareOfNativeExport')
            reported_shares = {field: wall[field] for field in fields if field in wall}
            expected_shares = {field: expected_wall[field] for field in fields if field in expected_wall}
            if json.dumps(reported_shares, sort_keys=True) != json.dumps(expected_shares, sort_keys=True):
                windows_report_wall_mismatches.append(dict(receiptArchiveSha256=sha, operationId=key[0],
                    reportedShares=reported_shares, expectedShares=expected_shares))
        # The checkpoint witness check separately validates the bound against the source ZIP.
        verified_wall = {field: value for field, value in wall.items() if field != 'checkpointOnly'}
        if checkpoint_only is not None:
            verified_wall['checkpointOnly'] = checkpoint_only
        projected = ordinary_export_result_assessment(dict(state=native_state, terminal=terminal,
            precedingCarryFromOtherArchive=carry, completedWallLowerBoundComparison=verified_wall))
        reported = receipt['resultAssessment']
        if verify_windows_cohort:
            comparison = retained_query_inputs[sha]['commonEvidence']['windowsPowerReceiptComparison'] or {}
            replay_walls.append((receipt, dict(operation=receipt['operation'], resultAssessment=dict(
                windowsReportWall=windows_report_wall_assessment(dict(completedWallLowerBoundComparison=verified_wall,
                    windowsQueryReceiptCopiesConflict=comparison.get('state') == 'copies-conflict',
                    windowsQueryOutcome=query_outcomes.get((sha, key), receipt.get('windowsQueryOutcome', 'not-established'))),
                    projected)))))
        fields = ('state', 'source', 'reportedOk', 'reportedAttempts', 'reportedElapsedMs',
                  'nativeAssociation', 'carryComparison', 'originalZipIdentityOrIpcDeliveryProven')
        different = [field for field in fields if field not in reported or
                     json.dumps(reported[field], sort_keys=True) != json.dumps(projected[field], sort_keys=True)]
        if different:
            assessment_mismatches.append(dict(receiptArchiveSha256=sha, operationId=key[0], fields=different,
                reportedState=reported.get('state'), retainedState=projected['state']))
    if verify_windows_cohort:
        field = 'sameOperationCaptureDeadline'
        link_mismatches, wall_mismatches = [], []
        link_windows_deadline_wall([expected for _, expected in replay_walls], cohort)
        for receipt, expected in replay_walls:
            actual_wall = receipt['resultAssessment'].get('windowsReportWall')
            expected_wall = expected['resultAssessment']['windowsReportWall']
            identity = dict(operationId=receipt['operation']['id'], receiptArchiveSha256=receipt['receiptArchiveSha256'])
            if json.dumps({key: value for key, value in expected_wall.items() if key != field}, sort_keys=True) != json.dumps(
                    {key: value for key, value in actual_wall.items() if key != field} if isinstance(actual_wall, dict) else None,
                    sort_keys=True):
                wall_mismatches.append(identity)
            actual = {field: actual_wall[field]} if isinstance(actual_wall, dict) and field in actual_wall else {}
            linked = {field: expected_wall[field]} if field in expected_wall else {}
            if json.dumps(actual, sort_keys=True) != json.dumps(linked, sort_keys=True):
                link_mismatches.append(identity)
        result['windowsQueryCohortVerification'] = dict(
            state='incomplete-or-mismatch' if differences or link_mismatches or wall_mismatches else 'verified',
            scope='Recomputes the declared cohort from unique root availability members. Rebuilds wall assessments and deadline links for projected operations; not a determination of wait cause.',
            mismatchedFields=differences[:16], mismatchedFieldsOmitted=max(0, len(differences)-16),
            wallAssessmentMismatches=wall_mismatches[:8], wallAssessmentMismatchesOmitted=max(0, len(wall_mismatches)-8),
            deadlineLinkMismatches=link_mismatches[:8], deadlineLinkMismatchesOmitted=max(0, len(link_mismatches)-8))
        verified_cohort = result['windowsQueryCohortVerification']
        if verified_cohort['state'] == 'verified':
            for field in ('consecutiveDeadlineSummary', 'deadlineOutputSummary', 'deadlineFinalizationSummary',
                          'deadlineQueryPhaseSummary', 'excludedArchives'):
                verified_cohort[field] = cohort[field]
    result.update(state='incomplete-or-mismatch' if any((mismatches, carrier_mismatches, conflict_mismatches, distribution_mismatches,
                                                        association_mismatches, carry_core_mismatches,
                                                        source_comparison_mismatches, assessment_mismatches,
                                                        checkpoint_conflict_mismatches, checkpoint_only_mismatches,
                                                        windows_report_wall_mismatches)) or
                  any(result.get(field, {}).get('state') == 'incomplete-or-mismatch'
                      for field in ('windowsQueryCohortVerification', 'crossArchiveReceiptInventory')) else 'verified',
                  checkedTargets=len(targets), mismatches=mismatches[:8], mismatchesOmitted=max(0, len(mismatches)-8),
                  carrierMismatches=carrier_mismatches[:8], carrierMismatchesOmitted=max(0, len(carrier_mismatches)-8),
                  nativeConflictMismatches=conflict_mismatches[:8],
                  nativeConflictMismatchesOmitted=max(0, len(conflict_mismatches)-8),
                  nativeDistributionMismatches=distribution_mismatches[:8],
                  nativeDistributionMismatchesOmitted=max(0, len(distribution_mismatches)-8),
                  nativeAssociationMismatches=association_mismatches[:8],
                  nativeAssociationMismatchesOmitted=max(0, len(association_mismatches)-8),
                  carrierCoreMismatches=carry_core_mismatches[:8],
                  carrierCoreMismatchesOmitted=max(0, len(carry_core_mismatches)-8),
                  sourceComparisonMismatches=source_comparison_mismatches[:8],
                  sourceComparisonMismatchesOmitted=max(0, len(source_comparison_mismatches)-8),
                  terminalAssessmentMismatches=assessment_mismatches[:8],
                  terminalAssessmentMismatchesOmitted=max(0, len(assessment_mismatches)-8),
                  checkpointConflictMismatches=checkpoint_conflict_mismatches[:8],
                  checkpointConflictMismatchesOmitted=max(0, len(checkpoint_conflict_mismatches)-8),
                  checkpointOnlyMismatches=checkpoint_only_mismatches[:8],
                  checkpointOnlyMismatchesOmitted=max(0, len(checkpoint_only_mismatches)-8))
    if verify_report_wall:
        result.update(windowsReportWallMismatches=windows_report_wall_mismatches[:8],
                      windowsReportWallMismatchesOmitted=max(0, len(windows_report_wall_mismatches)-8))
    return result


def _verify_export_receipt(archive, member, reference):
    from log_lane_audit import (export_operation_record, ordinary_export_terminal_record,
                                prior_ordinary_export_terminal_evidence)

    source, row, operation, evidence = reference
    native = source == 'native-terminal'
    if native:
        start, size, line = (row[key] for key in ('byteOffset', 'byteLength', 'line'))
        digest = row['rawLineSha256']
    else:
        start, size, line = 0, row['sourceMember']['memberBytes'], 1
        digest = row['sourceMember']['memberSha256']
    if (any(type(value) is not int for value in (start, size, line)) or start < 0 or size < 1 or line < 1 or
            start + size > member.file_size or (not native and size != member.file_size)):
        return 'invalid-export-witness-range'
    if size > 1024 * 1024 or start + size > 64 * 1024 * 1024:
        return 'export-witness-byte-budget-exceeded'
    try:
        with archive.open(member) as stream:
            remaining, counted, last = start, 1, b'\n'
            while remaining:
                data = stream.read(min(65536, remaining))
                if not data:
                    return 'export-witness-byte-mismatch'
                remaining -= len(data)
                counted += data.count(b'\n')
                last = data[-1:]
            if counted != line or last != b'\n':
                return 'export-witness-boundary-mismatch'
            raw = stream.read(size)
            if len(raw) != size or hashlib.sha256(raw).hexdigest() != digest:
                return 'export-witness-byte-mismatch'
            if native and (b'\n' in raw[:-1] or (not raw.endswith(b'\n') and stream.read(1))):
                return 'export-witness-boundary-mismatch'
            if not native and stream.read(1):
                return 'export-witness-byte-mismatch'
    except ZIP_READ_ERRORS:
        return 'member-read-error'
    try:
        parsed = evidence_json_loads(raw.decode('utf-8-sig' if start == 0 else 'utf-8'))
        if not isinstance(parsed, dict):
            return 'export-witness-invalid-json'
        parsed_operation = export_operation_record(parsed)
        if parsed_operation['state'] != 'reported-process-operation':
            return 'export-witness-operation-mismatch'
        if native:
            if (parsed.get('event') != 'log-export-result' or parsed['exportOperation'] != operation or
                    type(parsed.get('pid')) is not int or parsed['pid'] != operation['writerPid'] or
                    parsed.get('writerProcessCreation100ns') != operation['writerProcessCreation100ns']):
                return 'export-witness-operation-mismatch'
            result = ordinary_export_terminal_record(parsed)['reported']
        else:
            if parsed['exportOperation'] != row['operation']:
                return 'export-witness-operation-mismatch'
            carry = prior_ordinary_export_terminal_evidence(parsed, parsed['exportOperation'])
            if carry['state'] != 'reported-in-memory-preceding-terminal' or carry['operation'] != operation:
                return 'export-witness-operation-mismatch'
            result = carry['terminal']['reported']
    except (ValueError, RecursionError):
        return 'export-witness-invalid-json'
    if (result.get('ok') is not evidence['reportedOk'] or (evidence['reportedElapsedMs'] is not None and
            result.get('exportElapsedMs') != evidence['reportedElapsedMs'])):
        return 'export-witness-result-mismatch'
    return 'verified-native-terminal' if native else 'verified-preceding-carry'


_UNLISTED_EXPORT_DIAGNOSTIC = object()


def verify_renderer_delivery(summary, zip_paths, *, check_unlisted=False):
    field = 'rendererDiagnosticDeliveryEvidence'
    scope = ('Recomputes renderer diagnostic counter and overlay-entry snapshots from the unique root availability member. '
             'Full evidence mode checks for omitted renderer fields. Does not infer counter increments or Native writes.')
    checks, counts = defaultdict(list), Counter()
    for entry in summary['laneAuditDecisionSummary'].get('inputs', ()):
        if field not in entry and not check_unlisted:
            continue
        sha, evidence = entry.get('archiveSha256'), entry.get(field, _UNLISTED_EXPORT_DIAGNOSTIC)
        if not isinstance(sha, str) or not sha or (
                evidence is not _UNLISTED_EXPORT_DIAGNOSTIC and not isinstance(evidence, dict)):
            counts['invalid-renderer-delivery-reference'] += 1
            continue
        # None requires a unique member, rather than trusting occurrence zero.
        name = None if evidence is _UNLISTED_EXPORT_DIAGNOSTIC else 'log-export-availability.json'
        checks[sha].append((name, None, evidence))
    return _verify_zip_checks(checks, counts, zip_paths, _verify_renderer_delivery_member,
                              'no-listed-renderer-delivery-snapshots', scope,
                              verified_states=('verified', 'verified-no-retained-renderer-delivery'))


def _verify_renderer_delivery_member(archive, member, expected):
    from log_lane_audit import MAX_AUDIT_RECEIPT_BYTES, _renderer_delivery_decision_evidence

    unlisted = expected is _UNLISTED_EXPORT_DIAGNOSTIC
    if unlisted:
        members = [item for item in archive.infolist() if item.filename == 'log-export-availability.json']
        if not members:
            return 'verified-no-retained-renderer-delivery'
        if len(members) != 1:
            return 'ambiguous-member'
        member = members[0]
    if member.file_size > MAX_AUDIT_RECEIPT_BYTES:
        return 'renderer-delivery-byte-budget-exceeded'
    try:
        with archive.open(member) as stream:
            raw = stream.read(member.file_size + 1)
        if len(raw) != member.file_size:
            return 'renderer-delivery-member-size-mismatch'
    except ZIP_READ_ERRORS:
        return 'member-read-error'
    try:
        availability = evidence_json_loads(raw)
    except (ValueError, RecursionError):
        return 'renderer-delivery-invalid-json'
    if not isinstance(availability, dict):
        return 'renderer-delivery-invalid-json'
    if unlisted:
        return ('retained-renderer-delivery-not-projected' if 'rendererDiagnosticDeliveryEvidence' in availability
                else 'verified-no-retained-renderer-delivery')
    actual = _renderer_delivery_decision_evidence(availability)
    if json.dumps(actual, sort_keys=True) != json.dumps(expected, sort_keys=True):
        return 'renderer-delivery-projection-mismatch'
    return 'verified'


def verify_fan_keepalive_lease_boundaries(report, zip_paths):
    from log_lane_audit import (FAN_ACL_REFUSAL_ROOT_MEMBER, _native_low_reported_writer,
                                _native_low_writer_bucket)

    boundaries = ('native-lease-keepalive-armed', 'native-lease-keepalive-refreshed', 'native-lease-keepalive-stopped')
    miss = 'native-lease-keepalive-miss'
    success = 'native-lease-keepalive-success'
    checks, counts, by_archive = defaultdict(list), Counter(), {}
    for item in report['archives']:
        sha = item.get('zipSha256')
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
            counts['invalid-archive-identity'] += 1
        else:
            checks[sha] = [(None, None, None)]
    pending = None

    def verify(archive, _member, _reference):
        nonlocal pending
        pending = None
        occurrences, event_counts, unresolved = Counter(), Counter(), Counter()
        groups, examples, request_scopes = {}, {}, {}
        unresolved_power = Counter()
        rows_by_writer = defaultdict(Counter)
        try:
            export_writer, _, _, _, manifest_error, _ = _read_mouse_manifest_context(archive)
        except ZIP_READ_ERRORS:
            export_writer, manifest_error = None, 'manifest-read-failed'
        scanned = invalid_rows = 0
        for member in archive.infolist():
            name = member.filename
            occurrence = occurrences[name]
            occurrences[name] += 1
            if member.is_dir() or not FAN_ACL_REFUSAL_ROOT_MEMBER.fullmatch(name):
                continue
            scanned += member.file_size
            if member.file_size > 64 * 1024**2 or scanned > 128 * 1024**2:
                return 'fan-lifecycle-byte-budget-exceeded'
            offset = 0
            with archive.open(member) as stream:
                for line, raw in enumerate(stream, 1):
                    start, offset = offset, offset + len(raw)
                    try:
                        row = evidence_json_loads(raw.decode('utf-8-sig' if line == 1 else 'utf-8'))
                    except (ValueError, RecursionError):
                        invalid_rows += bool(raw.strip())
                        continue
                    if not isinstance(row, dict):
                        invalid_rows += 1
                        continue
                    event = row.get('event')
                    if event not in (*boundaries, miss, success):
                        continue
                    event_counts[event] += 1
                    rows_by_writer[_native_low_writer_bucket(row, export_writer)][event] += 1
                    locator = dict(member=name, archiveEntryOccurrence=occurrence, line=line,
                                   byteOffset=start, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest())
                    pid, birth = row.get('pid'), row.get('writerProcessCreation100ns')
                    seq_field = 'requestLeaseSequence' if event in (miss, success) else 'leaseSequence'
                    seq = row.get(seq_field)
                    if seq_field not in row:
                        state = 'sequence-not-reported'
                    elif type(seq) is not int or not 0 < seq < 1 << 64:
                        state = 'sequence-unusable'
                    elif (type(pid) is not int or not 0 < pid < 1 << 32 or not isinstance(birth, str) or
                          re.fullmatch(r'[1-9][0-9]{0,19}', birth) is None or int(birth) >= 1 << 64):
                        state = 'writer-unresolved'
                    else:
                        key = (pid, birth, seq)
                        if key not in groups and len(groups) >= 4096:
                            return 'fan-lease-group-budget-exceeded'
                        group = groups.setdefault(key, {})
                        entry = group.setdefault(event, dict(rows=0, example=locator))
                        entry['rows'] += 1
                        if event in (miss, success):
                            power = row.get('requestFanPowerGeneration')
                            if type(power) is int and 0 < power < 1 << 64:
                                scope_key = (*key, power)
                                if scope_key not in request_scopes and len(request_scopes) >= 4096:
                                    return 'fan-request-scope-budget-exceeded'
                                scoped = request_scopes.setdefault(scope_key, {})
                                scoped_entry = scoped.setdefault(event, dict(rows=0, example=locator))
                                scoped_entry['rows'] += 1
                            else:
                                unresolved_power[event] += 1
                        continue
                    unresolved[state] += 1
                    examples.setdefault(state, dict(event=event, locator=locator))
            if offset != member.file_size:
                return 'fan-lifecycle-size-mismatch'
        if not event_counts and not invalid_rows:
            return 'verified-no-retained-fan-lease-rows'
        group_states, group_examples = Counter(), defaultdict(list)
        for (pid, birth, seq), events in sorted(groups.items()):
            start = sum(events[event]['rows'] for event in boundaries[:2] if event in events)
            stop = events.get(boundaries[2], {}).get('rows', 0)
            state = ('ambiguous-boundary' if start > 1 or stop > 1 else
                     'start-and-stop-retained' if start and stop else 'start-only' if start else
                     'stop-only' if stop else 'miss-only' if miss in events else 'success-only')
            group_states[state] += 1
            if len(group_examples[state]) < 4:
                group_examples[state].append(dict(pid=pid, writerProcessCreation100ns=birth, leaseSequence=str(seq), events=events))
        scope_counts, scope_examples = Counter(), defaultdict(list)
        for (pid, birth, seq, power), events in sorted(request_scopes.items()):
            state = ('miss-and-success-retained' if miss in events and success in events else
                     'miss-only' if miss in events else 'success-only')
            scope_counts[state] += 1
            if len(scope_examples[state]) < 4:
                scope_examples[state].append(dict(pid=pid, writerProcessCreation100ns=birth,
                    leaseSequence=str(seq), requestFanPowerGeneration=str(power), events=events))
        pending = dict(requestScopesV1=dict(groupsByState=dict(scope_counts),
                       groupExamplesByState=dict(scope_examples), rowsWithoutUsablePowerByEvent=dict(unresolved_power)),
                       retainedRowsByEvent=dict(event_counts), unparseableFanLifecycleRows=invalid_rows,
                       unresolvedRowsByState=dict(unresolved), unresolvedExamples=examples,
                       groupsByState=dict(group_states), groupExamplesByState=dict(group_examples),
                       exportWriterAttributionV1=dict(
                           state=('manifest-unreadable' if manifest_error else
                                  'reported-export-writer-unavailable' if export_writer is None else
                                  'reported-export-writer-available'),
                           reportedExportWriter=_native_low_reported_writer(export_writer),
                           retainedRowsByWriterAndEvent={key: dict(value) for key, value in rows_by_writer.items()}))
        return 'verified'

    def accept(sha):
        if pending is not None:
            by_archive[sha] = pending

    result = _verify_zip_checks(checks, counts, zip_paths, verify, 'no-fan-lease-inputs',
        'Root fan-lifecycle members only. Per archive, correlate by reported Native PID, birth, and positive lease sequence. '
        'Writer attribution compares the row PID and birth with the reported manifest export writer, not event time. '
        'Rotated copies are retained rows, not independent events. Multiple starts or stops stay ambiguous. '
        'Renewal success and miss request scopes also require the same positive Fan power generation. '
        'No chronological, remote cleanup, or hardware proof.',
        verified_states=('verified', 'verified-no-retained-fan-lease-rows'), on_archive_verified=accept)
    result['byArchiveSha256'] = by_archive
    return result


def verify_fan_acl_refusals(report, zip_paths):
    from log_lane_audit import (FAN_ACL_REFUSAL_EVENT, FAN_ACL_REFUSAL_ROOT_MEMBER, event_name,
                                fan_acl_refusal_member_evidence, load_rows)

    field = 'fanAclRefusalEvidence'
    checks, counts, by_archive = {}, Counter(), {}
    scope = ('Replays retained root fan-lifecycle receipt rows, including rotations and duplicate member occurrences. '
             'No retained receipt is not evidence that no refusal occurred. '
             'Writer relation uses reported PID and birth from the original ZIP manifest. Exposes up to eight members '
             'with matching writer witnesses per ZIP, in ZIP member order, not a timeline. '
             'A known ownerClass is the recorded object owner category, not the refused ACE principal. '
             'Not verification of ACL state, startup outcome, or root cause.')
    for item in report['archives']:
        sha = item.get('zipSha256')
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
            counts['invalid-fan-acl-archive-identity'] += 1
            continue
        declared = {}
        for row in item.get('files', ()):
            if field not in row:
                continue
            name, occurrence = row.get('file'), row.get('archiveEntryOccurrence')
            if (not isinstance(name, str) or not FAN_ACL_REFUSAL_ROOT_MEMBER.fullmatch(name) or
                    type(occurrence) is not int or occurrence < 0 or row.get('containerOnly') is not False or
                    (name, occurrence) in declared):
                counts['invalid-fan-acl-member-reference'] += 1
                continue
            declared[name, occurrence] = json.dumps(row[field], sort_keys=True)
        if sha in checks:
            if checks[sha][0][2][1] != declared:
                counts['conflicting-fan-acl-archive-projections'] += 1
            continue
        checks[sha] = [(None, None, (sha, declared))]
    pending = None

    def verify(archive, _member, reference):
        nonlocal pending
        pending = None
        sha, declared = reference
        writer, _, _, _, error, _ = _read_mouse_manifest_context(archive)
        if error:
            return 'fan-acl-manifest-context-unavailable'
        occurrences, writer_counts = Counter(), Counter()
        seen, matched_members = set(), []
        scanned = matching = 0
        for member in archive.infolist():
            name = member.filename
            if not FAN_ACL_REFUSAL_ROOT_MEMBER.fullmatch(name):
                continue
            occurrence = occurrences[name]
            occurrences[name] += 1
            scanned += member.file_size
            if member.file_size > 64 * 1024**2 or scanned > 128 * 1024**2:
                return 'fan-acl-byte-budget-exceeded'
            raw = archive.read(member)
            if len(raw) != member.file_size:
                return 'fan-acl-member-size-mismatch'
            rows, _ = load_rows(raw, compact_quality=True)
            observations = [(line, row) for line, row in rows if event_name(row) == FAN_ACL_REFUSAL_EVENT]
            if not observations:
                continue
            actual = fan_acl_refusal_member_evidence(raw, observations, writer, name, occurrence, sha)
            key = name, occurrence
            if json.dumps(actual, sort_keys=True) != declared.get(key):
                return 'fan-acl-receipt-projection-mismatch'
            seen.add(key)
            writer_counts.update(actual['writerRelations'])
            witnesses = actual['exportWriterWitnessesV1']
            if witnesses['rows']:
                if any('rawLineLocationV1' not in row for row in witnesses['rows']):
                    return 'fan-acl-witness-location-unavailable'
                matching += 1
                if len(matched_members) < 8:
                    verified_rows = {row['line']: dict(row) for row in witnesses['rows']}
                    for line, observation in observations:
                        if line in verified_rows:
                            owner_class = observation.get('ownerClass')
                            if owner_class in ('current-user', 'system', 'administrators', 'other'):
                                verified_rows[line]['ownerClass'] = owner_class
                    matched_members.append(dict(member=name, archiveEntryOccurrence=occurrence,
                                                exportWriterWitnessesV1={**witnesses, 'rows': list(verified_rows.values())}))
        if seen != declared.keys():
            return 'fan-acl-receipt-member-not-replayed'
        if not seen:
            state = ('verified-no-retained-fan-acl-receipts' if occurrences else
                     'verified-no-root-fan-lifecycle-member')
            pending = dict(carrierState='read-no-retained-receipts' if occurrences else 'not-retained',
                           rootMembersRead=sum(occurrences.values()), receiptMembers=0, writerRelations={},
                           members=[], matchingMembersOmitted=0)
            return state
        pending = dict(receiptMembers=len(seen), writerRelations=dict(writer_counts), members=matched_members,
                       carrierState='read-with-retained-receipts', rootMembersRead=sum(occurrences.values()),
                       matchingMembersOmitted=matching-len(matched_members))
        return 'verified'

    def accept(sha):
        if pending is not None:
            by_archive[sha] = pending

    result = _verify_zip_checks(checks, counts, zip_paths, verify, 'no-fan-acl-inputs', scope,
                                verified_states=('verified', 'verified-no-retained-fan-acl-receipts',
                                                 'verified-no-root-fan-lifecycle-member'),
                                on_archive_verified=accept)
    result['byArchiveSha256'] = by_archive if result['state'] == 'verified' else {}
    return result


def verify_fan_heartbeat_failure_windows(report, zip_paths):
    from log_lane_audit import (FAN_ACL_REFUSAL_ROOT_MEMBER, FAN_HEARTBEAT_FAILURE_WINDOW_EVENT,
                                _quality_unknown_lines, event_name, fan_heartbeat_failure_window_evidence,
                                fan_heartbeat_failure_window_summary, load_rows)
    field = 'fanHeartbeatFailureWindowEvidenceV1'
    version_field = 'fanHeartbeatFailureWindowReplayVersion'
    scope = ('Replays retained root Fan heartbeat window projections and raw witnesses, including rotations. '
             'Not verification of a live writer, an unretained row, or physical recovery.')
    summaries = defaultdict(list)
    for entry in report.get('laneAuditDecisionSummary', {}).get('inputs', ()):
        summaries[entry.get('archiveSha256')].append(entry)
    checks, counts = {}, Counter()
    for item in report['archives']:
        sha = item.get('zipSha256')
        projected = [entry for entry in item.get('files', ()) if field in entry]
        replay = version_field in item
        if replay and (type(item[version_field]) is not int or item[version_field] != 1):
            counts['unsupported-fan-window-replay-version'] += 1
            continue
        listed = [entry for entry in summaries[sha] if replay or field in entry]
        if not replay and not projected and not listed:
            continue
        if listed:
            expected = json.dumps(fan_heartbeat_failure_window_summary(item), sort_keys=True)
            if any(json.dumps(entry.get(field), sort_keys=True) != expected for entry in listed):
                counts['window-summary-projection-mismatch'] += 1
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
            counts['invalid-archive-identity'] += 1
            continue
        declared = {}
        for entry in projected:
            name, occurrence = entry.get('file'), entry.get('archiveEntryOccurrence')
            if (not isinstance(name, str) or not FAN_ACL_REFUSAL_ROOT_MEMBER.fullmatch(name) or
                    type(occurrence) is not int or occurrence < 0 or entry.get('containerOnly') is not False or
                    (name, occurrence) in declared):
                counts['invalid-window-member-reference'] += 1
                continue
            declared[name, occurrence] = json.dumps(entry[field], sort_keys=True)
        pending = [(None, None, (sha, declared))]
        if sha in checks and checks[sha] != pending:
            counts['conflicting-window-archive-projections'] += 1
        checks[sha] = pending

    retained_by_archive = {}
    pending_evidence = None

    def verify(archive, _member, reference):
        nonlocal pending_evidence
        pending_evidence = None
        sha, declared = reference
        writer, _, _, _, error, _ = _read_mouse_manifest_context(archive)
        if error:
            return 'manifest-context-unavailable'
        occurrences, seen, bytes_read = Counter(), set(), 0
        groups = {}
        overflow = 0
        parse_incomplete = False
        members = [member for member in archive.infolist() if not member.is_dir() and
                   FAN_ACL_REFUSAL_ROOT_MEMBER.fullmatch(member.filename)]
        duplicate_names = len({member.filename for member in members}) != len(members)

        def observe(key, action):
            nonlocal overflow
            if key not in groups:
                if len(groups) >= 256:
                    overflow += 1
                    return
                groups[key] = Counter()
            groups[key][action] += 1

        for member in members:
            name = member.filename
            occurrence = occurrences[name]
            occurrences[name] += 1
            bytes_read += member.file_size
            if member.file_size > 64 * 1024**2 or bytes_read > 128 * 1024**2:
                return 'window-member-byte-budget-exceeded'
            data = archive.read(member)
            if len(data) != member.file_size:
                return 'window-member-size-mismatch'
            rows, quality = load_rows(data, compact_quality=True)
            parse_incomplete |= bool(_quality_unknown_lines(quality))
            observations = [(line, row) for line, row in rows if event_name(row) == FAN_HEARTBEAT_FAILURE_WINDOW_EVENT]
            if not observations:
                continue
            projection = fan_heartbeat_failure_window_evidence(data, observations, writer, name, occurrence, sha,
                                                               observe=None if duplicate_names else observe)
            key = name, occurrence
            if declared.get(key) != json.dumps(projection, sort_keys=True):
                return 'window-member-projection-mismatch'
            if any('rawLineLocationV1' not in row for row in projection['witnesses']):
                return 'window-witness-location-unavailable'
            seen.add(key)
        if seen != declared.keys():
            return 'window-member-not-replayed'
        outcomes = Counter()
        terminal_actions = ('renewed', 'scope-changed', 'stopped')
        for actions in groups.values():
            terminals = [action for action in terminal_actions if actions[action]]
            terminal_count = sum(actions[action] for action in terminals)
            if actions['first'] > 1 or terminal_count > 1:
                outcome = 'ambiguous-window'
            elif not terminals:
                outcome = 'terminal-unobserved'
            elif not actions['first']:
                outcome = 'first-unobserved'
            else:
                outcome = terminals[0] + '-reported-with-first'
            outcomes[outcome] += 1
        state = 'inspected'
        if writer is None or writer[1] is None:
            state = 'writer-unresolved'
        elif duplicate_names:
            state = 'duplicate-root-members'
        elif parse_incomplete or overflow:
            state = 'partial-index'
        pending_evidence = dict(state=state, indexedWindows=len(groups),
            outcomeCounts=dict(outcomes), rowsOutsideGroupBudget=overflow,
            scope='Retained export-writer windows grouped by reported identity. Outcomes describe receipts; ordering and physical recovery are unverified.')
        if seen:
            return 'verified'
        return 'verified-no-window-rows-observed' if occurrences else 'verified-no-root-fan-lifecycle-member'

    def accept(sha):
        if pending_evidence is not None:
            retained_by_archive[sha] = pending_evidence

    result = _verify_zip_checks(checks, counts, zip_paths, verify, 'no-listed-window-inspection', scope,
                                verified_states=('verified', 'verified-no-window-rows-observed',
                                                 'verified-no-root-fan-lifecycle-member'),
                                on_archive_verified=accept)
    result['exportWriterWindowOutcomesByArchiveSha256'] = retained_by_archive
    return result


def verify_fan_keepalive_success_scope(report, zip_paths):
    from log_lane_audit import (FAN_ACL_REFUSAL_ROOT_MEMBER, fan_keepalive_success_scope_evidence,
                                fan_keepalive_success_scope_summary, load_rows, root_lane_parse_coverage)

    field = 'fanKeepaliveSuccessScopeV1'
    version = 'fanKeepaliveSuccessScopeReplayVersion'
    counts, checks, listed = Counter(), {}, defaultdict(list)
    summary = report.get('laneAuditDecisionSummary')
    for entry in (summary or {}).get('inputs', ()):
        listed[entry['inputIndex']].append(entry)
    for index, item in enumerate(report['archives']):
        if version not in item:
            continue
        if type(item[version]) is not int or item[version] != 1:
            counts['unsupported-fan-keepalive-replay-version'] += 1
            continue
        sha = item.get('zipSha256')
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
            counts['invalid-archive-identity'] += 1
            continue
        expected = fan_keepalive_success_scope_summary(item)
        entries = listed.get(index, ())
        if entries:
            if (len(entries) != 1 or entries[0].get('archiveSha256') != sha or
                    _fan_scope_projection(entries[0].get(field)) != _fan_scope_projection(expected)):
                counts['fan-keepalive-summary-projection-mismatch'] += 1
        elif summary is not None and index < 16 and expected is not None:
            counts['fan-keepalive-summary-projection-mismatch'] += 1
        if item.get('memberReadCoverageComplete') is not True or item.get('crcFirstBadEntry') is not None:
            counts['fan-keepalive-archive-read-incomplete'] += 1
            continue
        declared = {}
        for member in item.get('files', ()):
            if field not in member:
                continue
            name, occurrence = member.get('file'), member.get('archiveEntryOccurrence')
            if (not isinstance(name, str) or not FAN_ACL_REFUSAL_ROOT_MEMBER.fullmatch(name) or
                    type(occurrence) is not int or occurrence < 0 or member.get('containerOnly') is not False or
                    (name, occurrence) in declared):
                counts['invalid-fan-keepalive-member-reference'] += 1
                continue
            declared[name, occurrence] = _fan_scope_projection(member[field])
        pending = [(None, None, (sha, declared, _fan_scope_projection(expected)))]
        if sha in checks and checks[sha] != pending:
            counts['conflicting-fan-keepalive-projections'] += 1
        checks[sha] = pending

    def verify(archive, _member, reference):
        sha, declared, expected = reference
        writer, _, _, _, error, _ = _read_mouse_manifest_context(archive)
        if error:
            return 'manifest-context-unavailable'
        members = [member for member in archive.infolist() if not member.is_dir() and
                   FAN_ACL_REFUSAL_ROOT_MEMBER.fullmatch(member.filename)]
        names = [member.filename for member in members]
        if len(set(names)) != len(names):
            return 'ambiguous-fan-lifecycle-members'
        if (any(member.file_size > 64 * 1024**2 for member in members) or
                sum(member.file_size for member in members) > 128 * 1024**2):
            return 'fan-keepalive-member-byte-budget-exceeded'
        files, actual = [], {}
        for member in members:
            name = member.filename
            data = archive.read(member)
            if len(data) != member.file_size:
                return 'fan-keepalive-member-size-mismatch'
            rows, quality = load_rows(data, compact_quality=True)
            entry = dict(file=name, format='json-lines', containerOnly=False, quality=quality)
            files.append(entry)
            projection = fan_keepalive_success_scope_evidence(data, rows, writer, name, 0, sha)
            if projection is None:
                continue
            if any('rawLineLocationV1' not in row for row in projection['firstExportWriterExampleByState'].values()):
                return 'fan-keepalive-witness-location-unavailable'
            entry[field] = projection
            actual[name, 0] = _fan_scope_projection(projection)
        if declared != actual:
            return 'fan-keepalive-member-projection-mismatch'
        coverage = root_lane_parse_coverage(names, files, FAN_ACL_REFUSAL_ROOT_MEMBER.fullmatch,
                                            'no-root-fan-lifecycle-member')
        recomputed = fan_keepalive_success_scope_summary(dict(files=files, memberReadCoverageComplete=True,
            commonEvidence=dict(fanDeviceGateRefusalParseCoverageV1=coverage)))
        if _fan_scope_projection(recomputed) != expected:
            return 'fan-keepalive-summary-replay-mismatch'
        if coverage['state'] not in ('retained-members-parsed', 'no-root-fan-lifecycle-member'):
            return 'fan-keepalive-parse-coverage-incomplete'
        if members and writer is None:
            return 'verified-writer-unresolved'
        return 'verified' if actual else 'verified-no-keepalive-success-rows'

    return _verify_zip_checks(checks, counts, zip_paths, verify, 'no-listed-fan-keepalive-replay-version',
                              'Original ZIP replay of retained Native keepalive success rows and request scope.',
                              verified_states=('verified', 'verified-writer-unresolved', 'verified-no-keepalive-success-rows'))


def _fan_scope_projection(value):
    # JSON comparison keeps booleans distinct from numeric request scope values.
    return json.dumps(value, sort_keys=True)


def verify_native_source_discovery(report, zip_paths):
    from log_lane_audit import (AdmissionEvidence, NATIVE_LOW_ROOT_MEMBER, load_rows,
                                observe_admission_member)

    field = 'nativeSourceDiscoveryIntakeV1'
    version = 'nativeSourceDiscoveryReplayVersion'
    counts, checks = Counter(), {}
    summary = report.get('laneAuditDecisionSummary')
    listed = defaultdict(list)
    for entry in (summary or {}).get('inputs', ()):
        listed[entry['inputIndex']].append(entry)
    for index, item in enumerate(report['archives']):
        if version not in item:
            continue
        if type(item[version]) is not int or item[version] != 1:
            counts['unsupported-native-source-replay-version'] += 1
            continue
        sha = item.get('zipSha256')
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
            counts['invalid-archive-identity'] += 1
            continue
        admission = item.get('commonEvidence', {}).get('nativeForegroundAdmission') or {}
        discovery = admission.get(field)
        entries = listed.get(index, ())
        if entries:
            expected = None if discovery is None else dict(discovery,
                            memberReadCoverageComplete=item.get('memberReadCoverageComplete'))
            if (len(entries) != 1 or entries[0].get('archiveSha256') != sha or
                    entries[0].get(field) != expected):
                counts['native-source-summary-projection-mismatch'] += 1
        elif summary is not None and index < 16 and discovery is not None:
            counts['native-source-summary-projection-mismatch'] += 1
        if item.get('memberReadCoverageComplete') is not True or item.get('crcFirstBadEntry') is not None:
            counts['native-source-archive-read-incomplete'] += 1
            continue
        pending = [(None, None, (sha, discovery))]
        if sha in checks and checks[sha] != pending:
            counts['conflicting-native-source-projections'] += 1
        checks[sha] = pending

    def verify(archive, _member, reference):
        sha, declared = reference
        writer, _, _, _, error, _ = _read_mouse_manifest_context(archive)
        if error:
            return 'manifest-context-unavailable'
        members = [member for member in archive.infolist() if not member.is_dir() and
                   NATIVE_LOW_ROOT_MEMBER.fullmatch(member.filename)]
        names = Counter(member.filename for member in members)
        if any(count > 1 for count in names.values()):
            return 'ambiguous-native-low-members'
        if (any(member.file_size > 64 * 1024**2 for member in members) or
                sum(member.file_size for member in members) > 256 * 1024**2):
            return 'native-source-member-byte-budget-exceeded'
        index = AdmissionEvidence()
        for member in members:
            data = archive.read(member)
            if len(data) != member.file_size:
                return 'native-source-member-size-mismatch'
            rows, _ = load_rows(data, compact_quality=True)
            observe_admission_member(index, data, rows, True, writer, member.filename, 0, sha)
        evidence = index.summarize(export_writer_known=writer is not None) or {}
        actual = evidence.get(field)
        if actual != declared:
            return 'native-source-projection-mismatch'
        if evidence.get('state') == 'join-budget-exceeded' or evidence.get('leaseStageRowsOverLimit') or evidence.get('leaseStageRowsWithoutByteLocator'):
            return 'native-source-index-incomplete'
        if writer is None:
            return 'verified-writer-unresolved'
        return 'verified' if actual else 'verified-no-source-refusal-projection'

    return _verify_zip_checks(checks, counts, zip_paths, verify, 'no-listed-native-source-replay-version',
                              'Original ZIP replay of the retained Native lifecycle source refusal projection.',
                              verified_states=('verified', 'verified-no-source-refusal-projection',
                                               'verified-writer-unresolved'))


def verify_steam_shortcut_qam_refusals(report, zip_paths):
    from log_lane_audit import (NATIVE_LOW_ROOT_MEMBER, STEAM_SHORTCUT_QAM_REFUSAL_FIELDS,
                                _quality_unknown_lines, event_name, load_rows, steam_shortcut_qam_association_evidence,
                                steam_shortcut_qam_refusal_summary)

    summary_field = 'steamShortcutQamRefusalEvidenceV1'
    version_field = 'steamShortcutQamRefusalReplayVersion'
    scope = 'Replays retained root Native resident QAM refusal rows and parser witnesses from the original ZIP.'
    fields = {field for _, field in STEAM_SHORTCUT_QAM_REFUSAL_FIELDS}
    checks, counts = {}, Counter()
    listed = defaultdict(list)
    summary = report.get('laneAuditDecisionSummary')
    for entry in (summary or {}).get('inputs', ()):
        listed[entry['inputIndex']].append(entry)
    for index, item in enumerate(report['archives']):
        if version_field not in item:
            continue
        if type(item[version_field]) is not int or item[version_field] != 1:
            counts['unsupported-qam-replay-version'] += 1
            continue
        sha = item.get('zipSha256')
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
            counts['invalid-archive-identity'] += 1
            continue
        expected_summary = steam_shortcut_qam_refusal_summary(item)
        entries = listed.get(index, ())
        if entries:
            if (len(entries) != 1 or entries[0].get('archiveSha256') != sha or
                    json.dumps(entries[0].get(summary_field), sort_keys=True) !=
                    json.dumps(expected_summary, sort_keys=True)):
                counts['qam-summary-projection-mismatch'] += 1
        elif summary is not None and index < 16 and expected_summary is not None:
            counts['qam-summary-projection-mismatch'] += 1
        declared = {}
        for entry in item.get('files', ()):
            projections = {field: entry[field] for field in fields.intersection(entry)}
            if not projections:
                continue
            name, occurrence = entry.get('file'), entry.get('archiveEntryOccurrence')
            if (not isinstance(name, str) or not NATIVE_LOW_ROOT_MEMBER.fullmatch(name) or
                    type(occurrence) is not int or occurrence < 0 or entry.get('containerOnly') is not False or
                    (name, occurrence) in declared):
                counts['invalid-qam-member-reference'] += 1
                continue
            declared[name, occurrence] = json.dumps(projections, sort_keys=True)
        pending = [(None, None, (sha, declared))]
        if sha in checks and checks[sha] != pending:
            counts['conflicting-qam-archive-projections'] += 1
        checks[sha] = pending

    overlaps = {}
    pending_overlap = None

    def verify(archive, _member, reference):
        nonlocal pending_overlap
        pending_overlap = None
        sha, declared = reference
        writer, _, _, _, error, _ = _read_mouse_manifest_context(archive)
        if error:
            return 'manifest-context-unavailable'
        occurrences, seen, bytes_read = Counter(), set(), 0
        members = [member for member in archive.infolist() if not member.is_dir() and
                   NATIVE_LOW_ROOT_MEMBER.fullmatch(member.filename)]
        duplicate_members = len({member.filename for member in members}) != len(members)
        parse_incomplete = False
        stages_by_request = {}
        rows_over_limit = 0

        def observe_request(key, stage):
            nonlocal rows_over_limit
            if key not in stages_by_request:
                if len(stages_by_request) >= 4096:
                    rows_over_limit += 1
                    return
                stages_by_request[key] = set()
            stages_by_request[key].add(stage)

        for member in members:
            name = member.filename
            occurrence = occurrences[name]
            occurrences[name] += 1
            bytes_read += member.file_size
            if member.file_size > 64 * 1024**2 or bytes_read > 256 * 1024**2:
                return 'qam-member-byte-budget-exceeded'
            data = archive.read(member)
            if len(data) != member.file_size:
                return 'qam-member-size-mismatch'
            rows, quality = load_rows(data, compact_quality=True)
            parse_incomplete |= bool(_quality_unknown_lines(quality))
            observations = [(line, row) for line, row in rows if event_name(row) == 'shortcut-frontend-button']
            projections = {}
            for stage, field in STEAM_SHORTCUT_QAM_REFUSAL_FIELDS:
                view = steam_shortcut_qam_association_evidence(data, observations, writer, name, occurrence,
                                                               sha, stage=stage,
                                                               observe_request=None if duplicate_members else observe_request)
                if view is None:
                    continue
                if any('rawLineLocationV1' not in row for row in view.get('parserOutcomeWitnessesV1', {}).values()):
                    return 'qam-parser-witness-location-unavailable'
                projections[field] = view
            key = name, occurrence
            if projections:
                if declared.get(key) != json.dumps(projections, sort_keys=True):
                    return 'qam-member-projection-mismatch'
                seen.add(key)
        if seen != declared.keys():
            return 'qam-member-not-replayed'
        state = 'inspected'
        if writer is None or writer[1] is None:
            state = 'writer-unresolved'
        elif duplicate_members:
            state = 'duplicate-root-members'
        elif parse_incomplete or rows_over_limit:
            state = 'partial-index'
        key_counts = Counter(stage for stages in stages_by_request.values() for stage in stages)
        pending_overlap = dict(state=state, indexedRequestKeysByStage=dict(key_counts),
            keysObservedAtBothStages=sum(len(stages) == 2 for stages in stages_by_request.values()),
            rowsOutsideKeyBudget=rows_over_limit,
            scope='Qualified retained refusal rows with the same export writer, power generation, game PID and birth, and reported request ID. Stage order and physical presses are unverified.')
        if seen:
            return 'verified'
        return 'verified-no-qam-refusals-observed' if occurrences else 'verified-no-root-native-lifecycle-member'

    def accept(sha):
        if pending_overlap is not None:
            overlaps[sha] = pending_overlap

    result = _verify_zip_checks(checks, counts, zip_paths, verify, 'no-listed-qam-replay-version', scope,
                                verified_states=('verified', 'verified-no-qam-refusals-observed',
                                                 'verified-no-root-native-lifecycle-member'),
                                on_archive_verified=accept)
    result['requestStageOverlapByArchiveSha256'] = overlaps
    return result


def verify_input_capture_sample_writers(report, zip_paths):
    from log_lane_audit import canonical_log_name, input_capture_sample_writer_projection, load_rows

    field = 'inputCaptureSampleWriterEvidenceV1'
    checks, counts = {}, Counter()

    def is_capture(name):
        return '/' not in name and chr(92) not in name and canonical_log_name(name) == 'input-capture.jsonl'

    for item in report['archives']:
        declared = {}
        for member in item.get('files', ()):
            if field not in member:
                continue
            name, occurrence = member.get('file'), member.get('archiveEntryOccurrence')
            if (not isinstance(name, str) or not is_capture(name) or member.get('containerOnly') is not False or
                    type(occurrence) is not int or occurrence < 0 or (name, occurrence) in declared):
                counts['invalid-input-capture-member-reference'] += 1
                continue
            declared[name, occurrence] = json.dumps(member[field], sort_keys=True)
        if not declared:
            continue
        sha = item.get('zipSha256')
        if not isinstance(sha, str) or not re.fullmatch(r'[0-9a-f]{64}', sha):
            counts['invalid-archive-identity'] += 1
            continue
        pending = [(None, None, declared)]
        if sha in checks and checks[sha] != pending:
            counts['conflicting-input-capture-projections'] += 1
        checks[sha] = pending

    def verify(archive, _member, declared):
        writer, _, _, _, error, _ = _read_mouse_manifest_context(archive)
        if error:
            return 'manifest-context-unavailable'
        occurrences, actual, bytes_read = Counter(), {}, 0
        for member in archive.infolist():
            name = member.filename
            if member.is_dir() or not is_capture(name):
                continue
            occurrence = occurrences[name]
            occurrences[name] += 1
            bytes_read += member.file_size
            if member.file_size > 64 * 1024**2 or bytes_read > 128 * 1024**2:
                return 'input-capture-byte-budget-exceeded'
            data = archive.read(member)
            if len(data) != member.file_size:
                return 'input-capture-size-mismatch'
            rows, quality = load_rows(data, compact_quality=True)
            projection = input_capture_sample_writer_projection(data, rows, writer, quality)
            actual[name, occurrence] = json.dumps(projection, sort_keys=True)
        return 'verified' if actual == declared else 'input-capture-projection-mismatch'

    return _verify_zip_checks(checks, counts, zip_paths, verify, 'no-listed-input-capture-inspection',
                              'Recompute retained root input sample writer counts and parse coverage.')


def verify_mouse_pending_requests(report, zip_paths):
    from log_lane_audit import (NATIVE_LOW_ROOT_MEMBER, _selected_physical_row_locations, _quality_unknown_lines, load_rows, mouse_pending_request_evidence,
                                mouse_pending_request_summary)

    field = 'mousePendingRequestEvidenceV1'
    group_field = 'exportWriterRequestGroupsV1'
    totals_field = 'exportWriterRequestGroupTotalsV1'
    summaries = defaultdict(list)
    for entry in report.get('laneAuditDecisionSummary', {}).get('inputs', ()):
        view = entry.get(field, {})
        if totals_field in view:
            summaries[entry.get('archiveSha256')].append(view)
    checks, counts = {}, Counter()
    seen_summary_archives = set()
    for item in report['archives']:
        sha = item.get('zipSha256')
        projections = [entry for entry in item.get('files', ()) if field in entry]
        if sha not in summaries and not any(group_field in entry[field] for entry in projections):
            continue
        expected = json.dumps(mouse_pending_request_summary(item), sort_keys=True)
        if sha in summaries:
            seen_summary_archives.add(sha)
        if any(json.dumps(view, sort_keys=True) != expected for view in summaries.get(sha, ())):
            counts['request-summary-projection-mismatch'] += 1
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
            counts['invalid-archive-identity'] += 1
            continue
        declared = {}
        for entry in projections:
            name, occurrence = entry.get('file'), entry.get('archiveEntryOccurrence')
            if (not isinstance(name, str) or not NATIVE_LOW_ROOT_MEMBER.fullmatch(name) or
                    type(occurrence) is not int or occurrence < 0 or entry.get('containerOnly') is not False or
                    (name, occurrence) in declared):
                counts['invalid-request-member-reference'] += 1
                continue
            declared[name, occurrence] = json.dumps(entry[field], sort_keys=True)
        pending = [(None, None, (sha, declared))]
        if sha in checks and checks[sha] != pending:
            counts['conflicting-request-archive-projections'] += 1
        checks[sha] = pending
    if missing_summaries := summaries.keys() - seen_summary_archives:
        counts['request-summary-archive-missing'] += len(missing_summaries)

    retained_by_archive = {}
    pending_evidence = None

    def verify(archive, _member, reference):
        nonlocal pending_evidence
        pending_evidence = None
        sha, declared = reference
        writer, _, _, _, error, _ = _read_mouse_manifest_context(archive)
        if error:
            return 'manifest-context-unavailable'
        occurrences, seen, bytes_read = Counter(), set(), 0
        groups = {}
        writer_rows = Counter()
        waiting_comparisons = Counter()
        ignored_publication_fields = ('backendObservedAt', 'observedAt', 'sequence', 'time')
        overflow = 0
        root_names = Counter(member.filename for member in archive.infolist() if not member.is_dir() and
                             NATIVE_LOW_ROOT_MEMBER.fullmatch(member.filename))
        ambiguous = any(count > 1 for count in root_names.values())
        parse_incomplete = False
        for member in archive.infolist():
            name = member.filename
            if member.is_dir() or not NATIVE_LOW_ROOT_MEMBER.fullmatch(name):
                continue
            occurrence = occurrences[name]
            occurrences[name] += 1
            bytes_read += member.file_size
            if member.file_size > 64 * 1024**2 or bytes_read > 128 * 1024**2:
                return 'request-member-byte-budget-exceeded'
            data = archive.read(member)
            if len(data) != member.file_size:
                return 'request-member-size-mismatch'
            rows, quality = load_rows(data, compact_quality=True)
            parse_incomplete |= bool(_quality_unknown_lines(quality))
            witnesses = []

            previous_waiting = None

            def observe(key, stage, line, row):
                nonlocal overflow, previous_waiting
                sequence = row.get('sequence')
                if stage == 'waiting' and type(sequence) is int and 0 < sequence < 1 << 64:
                    payload = {field: value for field, value in row.items() if field not in ignored_publication_fields}
                    if previous_waiting and previous_waiting[:2] == (key, sequence - 1):
                        identical = json.dumps(payload, sort_keys=True) == json.dumps(previous_waiting[2], sort_keys=True)
                        waiting_comparisons['same' if identical else 'changed'] += 1
                    previous_waiting = (key, sequence, payload)
                else:
                    previous_waiting = None
                group = groups.get(key)
                if group is None:
                    if len(groups) >= 256:
                        overflow += 1
                        return
                    group = dict(rowsByStage=Counter(), firstByStage={}, firstMember=name, acrossRotation=False)
                    groups[key] = group
                group['acrossRotation'] |= group['firstMember'] != name
                group['rowsByStage'][stage] += 1
                if stage not in group['firstByStage']:
                    witness = dict(line=line)
                    group['firstByStage'][stage] = witness
                    witnesses.append(witness)

            projection = mouse_pending_request_evidence(data, rows, writer, name, occurrence, sha,
                                                        observe=None if ambiguous else observe)
            locations = _selected_physical_row_locations(data, witnesses, name, occurrence, sha)
            for witness in witnesses:
                if location := locations.get(witness['line']):
                    witness.update(location)
                else:
                    parse_incomplete = True
            if projection is None:
                continue
            key = name, occurrence
            if declared.get(key) != json.dumps(projection, sort_keys=True):
                return 'request-member-projection-mismatch'
            member_groups = projection[group_field]['examples']
            if (any('rawLineLocationV1' not in row for row in projection['witnesses']) or
                    any('firstRawLineLocationV1' not in group or 'lastRawLineLocationV1' not in group
                        for group in member_groups)):
                return 'request-witness-location-unavailable'
            writer_rows.update(projection['countsByWriterRelation'].get('export-writer', {}))
            seen.add(key)
        if seen != declared.keys():
            return 'request-member-not-replayed'
        across = [(key, group) for key, group in groups.items() if group['acrossRotation']]
        stages = ('submitted', 'waiting', 'topology-proof')
        identified = sum(writer_rows[stage] for stage in stages)
        detached = writer_rows['no-request-attached']
        missing = writer_rows['request-identity-unreported']
        invalid = writer_rows['invalid-request-identity']
        waiting_counts = [group['rowsByStage']['waiting'] for group in groups.values()]
        coverage_state = ('writer-unresolved' if writer is None else 'duplicate-root-members' if ambiguous else
                          'partial-index' if parse_incomplete or overflow else
                          'partial-request-identity' if identified and (missing or invalid) else
                          'request-identity-unavailable' if missing or invalid else
                          'identified-and-no-request-attached' if identified and detached else
                          'no-request-attached' if detached else
                          'identified' if identified else 'no-export-writer-pending-rows')
        pending_evidence = dict(
            state=('duplicate-root-members' if ambiguous else 'writer-unresolved' if writer is None else
                   'partial-index' if parse_incomplete or overflow else 'inspected'),
            exportWriterRequestIdentityCoverageV1=dict(state=coverage_state,
                retainedRows=None if writer is None else sum(writer_rows.values()),
                identifiedRows=None if writer is None else identified,
                **({'noRequestAttachedRows': detached} if detached else {}),
                unreportedRows=None if writer is None else missing,
                invalidRows=None if writer is None else invalid),
            indexedWaitingMultiplicityV1=dict(requestsWithWaiting=sum(count > 0 for count in waiting_counts),
                requestsWithMultipleWaitingRows=sum(count > 1 for count in waiting_counts),
                waitingRowsBeyondOnePerRequest=sum(max(0, count - 1) for count in waiting_counts)),
            sameRequestWaitingPublicationComparisonsV1=dict(
                consecutivePairs=waiting_comparisons.total(), sameOtherFieldsPairs=waiting_comparisons['same'],
                changedOtherFieldsPairs=waiting_comparisons['changed'],
                ignoredComparisonFields=ignored_publication_fields,
                scope='Consecutive publication sequences for the same identified request within one root member. Counts describe retained rows.'),
            requestsAcrossRotation=len(across), rowsOutsideGroupBudget=overflow,
            requestsWithAllThreeStages=sum(len(group['rowsByStage']) == 3 for _, group in across),
            examples=[dict(pid=key[0], writerProcessCreation100ns=key[1], requestPowerGeneration=key[2],
                           requestSequence=key[3], rowsByStage=dict(group['rowsByStage']),
                           firstObservedByStage=group['firstByStage']) for key, group in across[:8]],
            examplesOmitted=max(0, len(across) - 8),
            scope='Retained ordinary-lane stages grouped by one writer and request. Stage order and physical input remain unverified.')
        return 'verified'

    def accept(sha):
        if pending_evidence is not None:
            retained_by_archive[sha] = pending_evidence

    result = _verify_zip_checks(checks, counts, zip_paths, verify, 'no-listed-request-inspection',
                                'Recompute pending mouse request counts, groups and raw endpoints from root ZIP members.',
                                on_archive_verified=accept)
    result['crossRotationByArchiveSha256'] = retained_by_archive
    return result


def _isolation_receipt_budget(archive, folded, operation, writer):
    from ai_log_reader import checked_zip_member_bytes
    from log_lane_audit import (MAX_AUDIT_RECEIPT_BYTES, export_operation_record,
                                hidhide_failure_receipt_coverage)
    name = 'log-export-availability.json'
    if not writer or not operation:
        return dict(state='writer-unverified')
    if not folded[name]:
        return dict(state='availability-missing')
    if folded[name]!=1 or name not in archive.namelist():
        return dict(state='availability-ambiguous')
    info=archive.getinfo(name)
    if info.orig_filename!=name or info.file_size>MAX_AUDIT_RECEIPT_BYTES:
        return dict(state='availability-unqualified')
    try:
        raw=checked_zip_member_bytes(info,archive.read(info))
        receipt=evidence_json_loads(raw)
    except (ValueError,RecursionError,NotImplementedError,*ZIP_READ_ERRORS):
        return dict(state='availability-unreadable')
    if not isinstance(receipt,dict):
        return dict(state='availability-unreadable')
    binding=export_operation_record(receipt)
    if binding['state']!='reported-process-operation' or binding['reported']!=operation:
        return dict(state='operation-unverified')
    if 'hidHideFailureReceiptEvidence' not in receipt:
        return dict(state='unreported')
    parsed=hidhide_failure_receipt_coverage(receipt,dict(status='selected',selectedOccurrence=0),writer[0])
    if (parsed['writerPid'],parsed['writerProcessCreation100ns'])!=writer:
        return dict(state='receipt-writer-unverified')
    wrapper=receipt['hidHideFailureReceiptEvidence']
    stats=wrapper.get('stats')
    if (wrapper.get('snapshotAtomicWithLogFiles') is not False or
            wrapper.get('evidenceScope')!='current-Native-receipt-diagnostics;not-live-power-file-write-or-device-proof'
            or not isinstance(stats,dict) or stats.get('scope')!='entered-failed-receipt-destructors;not-all-HidHide-call-failures'):
        return dict(state='scope-unverified')
    if parsed['state']=='snapshot-unavailable' and parsed['reported'].get('reason')=='busy':
        return dict(state='busy')
    if parsed['state']!='reported-stats':
        return dict(state=parsed['state'])
    if (stats.get('windowScope')!='last-observed-power-at-receipt;not-live-export-power-or-request-start'
            or any(stats.get(k) is not False for k in ('admissionProvesFileWrite','exceptionsCoverSinkFailures',
                   'wholeCallFailureHistoryComplete','physicalReturnProven'))):
        return dict(state='scope-unverified')
    fields=parsed['reported']
    return dict(state='saturated' if fields['counterSaturated'] else 'reported',
                availabilitySha256=hashlib.sha256(raw).hexdigest(),counts=fields,
                scope='Export writer failed-receipt observations only. Saturated totals are lower bounds. '
                      'Admissions are not writes. Omitted diagnostics are not lost device events. '
                      'Never add retained rows or infer fault absence, current power or physical return.')


_MANIFEST_EVENTS = ('update-manifest','update-manifest-start')
_INSTALL_EVENTS = ('update-install-rejected','update-staging-cleanup-pending')
_DIRECT_UPDATE_EVENTS = _MANIFEST_EVENTS + ('update-transfer','update-archive','update-download-rejected') + _INSTALL_EVENTS
_UPDATE_EVENTS = _DIRECT_UPDATE_EVENTS + ('http-request-failed',)


_MANIFEST_HOLDS = ('manual-priority','power','observation','game','idle-scope')
_MANIFEST_STOPS = ('retired-cache','retired-power-or-exit','cancelled-pool','held-manual-priority','held-background')
_MANIFEST_RESULTS = ('timeout','request-failed','invalid-or-setup','invalid','conflict','stale','accepted') + _MANIFEST_STOPS


def _manifest_attempt(view,row,name,line,start,raw):
    # Sequence is process-local. Call only after validating the export PID
    # and birth. Attempt zero describes admission, not transport ordering.
    request,attempt,background=row.get('request'),row.get('attempt'),row.get('background')
    route,outcome,proxy=row.get('route'),row.get('outcome'),row.get('proxyMode')
    elapsed,code=row.get('elapsedMs'),row.get('code')
    starting=row.get('event')=='update-manifest-start'
    budget=row.get('budgetMs')
    common=(type(request) is int and 0<request<2**53 and type(background) is bool
            and type(elapsed) is int and 0<=elapsed<2**53 and type(attempt) is int)
    network=common and 1<=attempt<=3 and proxy in ('automatic','default') and route in ('api','raw')
    if starting:
        valid=(network and type(budget) is int and 0<budget<=40000-elapsed
               and not any(k in row for k in ('code','outcome','manifestCodeDomainV1','manifestPhaseV1')))
    else:
        valid=(common and type(code) is int and 0<=code<2**32 and (
               (attempt==0 and proxy=='none' and code==0 and
                ((route=='queue' and outcome=='busy') or
                 (route=='admission' and background and outcome in _MANIFEST_HOLDS))) or
               (network and outcome in _MANIFEST_RESULTS and
                (outcome not in _MANIFEST_STOPS or (code==0 and (background or not outcome.startswith('held-')))))))
    if not valid:
        view['invalidRows']+=1
        return
    typed={}
    if 'manifestCodeDomainV1' in row or 'manifestPhaseV1' in row:
        domain,phase=row.get('manifestCodeDomainV1'),row.get('manifestPhaseV1')
        if 'manifestPhaseV1' not in row or not (
                (domain=='none' and phase is None and code==0) or
                (outcome=='request-failed' and (
                    (domain=='http-status-text' and phase is None and 100<=code<=599 and code!=200) or
                    (domain=='winhttp-text' and phase in ('send','headers','body'))))):
            view['invalidRows']+=1
            return
        typed=dict(manifestCodeDomainV1=domain,manifestPhaseV1=phase)
    requests=view['requests']
    if request not in requests and len(requests)>=32:
        # Retain both ends of the process-local sequence even when an old
        # rotation is scanned first. A discarded middle ID stays in the
        # middle as new IDs arrive. Count all physical copies on eviction.
        middle=sorted((*requests,request))[8]
        if middle==request:
            view['omittedRows']+=1
            return
        removed=requests.pop(middle)
        view['omittedRows']+=sum(step['rows'] for side in ('starts','observations')
                                 for step in removed.get(side,()))
    item=requests.setdefault(request,dict(request=request,state='observed',observations=[]))
    fields=dict(attempt=attempt,background=background,route=route,proxyMode=proxy,elapsedMs=elapsed)
    if starting:
        fields.update(budgetMs=budget)
        records=item.setdefault('starts',[])
    else:
        fields.update(outcome=outcome,code=code,**typed)
        records=item['observations']
    for old in records:
        if ('manifestCodeDomainV1' in old)==bool(typed) and all(old[k]==v for k,v in fields.items()):
            old['rows']+=1
            return
        if old['attempt']==attempt or old['background']!=background:
            item['state']='conflicting'
    if len(records)>=8:
        item['state']='conflicting'
        view['omittedRows']+=1
        return
    records.append(dict(fields,rows=1,firstRow=dict(member=name,line=line,byteOffset=start,
        byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())))
    records.sort(key=lambda step:step['attempt'])


def _manifest_pairs(item,*,partial=False):
    starts=item.get('starts',[])
    results=item['observations']
    pairs=[]
    for number in range(1,4):
        left=[s for s in starts if s['attempt']==number]
        right=[s for s in results if s['attempt']==number]
        if not left and not right:
            continue
        pair=dict(attempt=number)
        if len(left)>1 or len(right)>1:
            pair['state']='conflicting'
        elif partial:
            pair['state']='incomplete'
        elif not left or not right:
            pair['state']='start-only' if left else 'outcome-only'
        else:
            a,b=left[0],right[0]
            elapsed=b['elapsedMs']-a['elapsedMs']
            if elapsed<0 or any(a[k]!=b[k] for k in ('background','route','proxyMode')):
                pair['state']='conflicting'
            else:
                pair.update(state='paired',elapsedDeltaMs=elapsed)
                if b['outcome'] in _MANIFEST_STOPS:
                    pair['guardStopV1']=b['outcome']
        if pair['state']=='conflicting':
            item['state']='conflicting'
        pairs.append(pair)
    if pairs:
        item['pairsV1']=pairs


_TRANSFER_ATTEMPTS = ('received','switch-proxy','attempt-ended')
_TRANSFER_ENDS = ('cache-miss','paused','failed','package-verified','power-interrupted')
_TRANSFER_PACKAGE_SOURCES = ('complete-cache','partial-cache','recovery-cache','attempt-loop')
_TRANSFER_CACHE_STAGES = ('cache-setup','complete-cache','partial-cache','recovery-cache')
_TRANSFER_END_STAGES = _TRANSFER_CACHE_STAGES+('resume-setup','attempt-setup','transport','local-result',
                         'attempt-result','package-hash','package-finalize','hash-mismatch','retry-wait','publish-ready')


def _transfer_run_row(index,run,item):
    # A number once evicted cannot re-enter: the lower bound only rises.
    runs=index['runs']
    if run not in runs and len(runs)==16:
        low=min(runs)
        if run<low:
            index['omittedRows']+=1
            return
        index['omittedRows']+=runs.pop(low)['rows']
    group=runs.setdefault(run,dict(transferRunV1=run,rows=0,invalidRows=0,attempts={},
                                   omittedAttemptRows=0,endRows=0))
    group['rows']+=1
    if item is None:
        group['invalidRows']+=1
        return
    if group.setdefault('background',item['background'])!=item['background']:
        group['mixedBackground']=True
    if 'attempt' not in item:
        group['endRows']+=1
        group.setdefault('firstEnd',item)
        return
    attempts=group['attempts']
    n=item['attempt']
    if n not in attempts and len(attempts)==8:
        low=min(attempts)
        if n<low:
            group['omittedAttemptRows']+=1
            return
        group['omittedAttemptRows']+=attempts.pop(low)['rows']
    entry=attempts.setdefault(n,dict(rows=0,first=item))
    entry['rows']+=1


def _transfer_attempt_coverage(group,partial):
    attempts=group['attempts']
    if partial:
        return dict(state='incomplete')
    if group['invalidRows'] or group.get('mixedBackground'):
        return dict(state='run-unverified')
    if group['endRows']!=1:
        return dict(state='ambiguous-end' if group['endRows'] else 'no-end')
    end=group['firstEnd']
    count=end.get('attemptsStartedV1')
    if count is None:
        return dict(state='unreported')
    if max(attempts,default=0)>count:
        return dict(state='count-conflict')
    if group['omittedAttemptRows']:
        return dict(state='index-limit')
    if any(v['rows']!=1 for v in attempts.values()):
        return dict(state='repeated-attempt')
    # A transport cancellation can exit before the attempt-result logging
    # point. A checksum mismatch, by contrast, follows a received result.
    # The setup guard can fire before incrementing the next attempt number.
    final=attempts.get(count)
    stage=end.get('transferStageV1')
    if not count:
        relation='no-attempt'
    elif stage=='attempt-setup':
        relation='setup-boundary-unknown'
    elif stage=='transport':
        relation='stage-conflict' if final else 'ended-before-result-log'
    elif not final:
        relation='not-observed'
    elif final['first']['resumeStageV1']=='invalid':
        relation='stage-invalid'
    elif stage=='local-result':
        disposition=final['first'].get('attemptDispositionV1','unreported')
        relation=('disposition-unreported' if disposition=='unreported' and final['first']['outcome']=='attempt-ended'
                  else 'local-result-observed' if disposition=='local-failure' else 'stage-conflict')
    elif stage=='attempt-result' and final['first'].get('attemptDispositionV1')=='local-failure':
        relation='stage-conflict'
    elif end.get('packageSourceV1')=='attempt-loop' or stage in (
            'package-hash','package-finalize','hash-mismatch','publish-ready'):
        relation='received-before-check' if final['first']['outcome']=='received' else 'stage-conflict'
    else:
        relation='observed'
    # No allocation proportional to the untrusted terminal counter.
    return dict(state='no-attempts' if not count else 'all-observed' if len(attempts)==count else 'gaps',
                started=count,observed=len(attempts),unobserved=count-len(attempts),
                finalResultObserved=count in attempts if count else None,finalResultRelationV1=relation)


def _transfer_run_summary(index,*,partial=False):
    groups=[]
    for _,group in sorted(index['runs'].items()):
        attempts=group['attempts']
        coverage=_transfer_attempt_coverage(group,partial)
        end=group.get('firstEnd',{})
        mismatch=end.get('packageMismatchV1')
        if mismatch and coverage['state'] in ('all-observed','gaps'):
            last=mismatch['lastAttempt']
            # A mismatching whole-package check can follow only a received
            # result. Missing rows are possible; never fill them from time.
            excluded=sum(n<=last and v['first']['outcome']!='received' for n,v in attempts.items())
            if not last:
                state='none-reported'
            elif (mismatch['count']>last-excluded or
                  (last in attempts and attempts[last]['first']['outcome']!='received')):
                state='result-conflict'
            elif last not in attempts:
                state='result-not-observed'
            elif attempts[last]['first']['resumeStageV1']=='invalid':
                state='stage-invalid'
            else:
                state='received-before-mismatch'
            coverage['mismatchRelationV1']=state
        for n,entry in attempts.items():
            before=entry['first']
            # Compare result rows, not transport calls. The local retry policy
            # may switch routes even for a nonretryable transport response.
            if before['outcome']=='attempt-ended':
                entry['followupBasisV1']='attempt-ended'
            elif (coverage.get('mismatchRelationV1')=='received-before-mismatch'
                  and n==mismatch['lastAttempt']):
                entry['followupBasisV1']='last-package-mismatch'
            elif before['outcome']!='switch-proxy':
                continue
            following=attempts.get(n+1)
            if partial:
                entry['nextAttempt']='incomplete'
            elif (group['invalidRows'] or group.get('mixedBackground')
                  or coverage['state'] in ('count-conflict','ambiguous-end')
                  or coverage.get('finalResultRelationV1')=='stage-conflict'
                  or coverage.get('mismatchRelationV1')=='result-conflict'):
                entry['nextAttempt']='run-unverified'
            elif entry['rows']!=1 or (following and following['rows']!=1):
                entry['nextAttempt']='ambiguous'
            elif not following:
                entry['nextAttempt']='not-observed'
                if coverage['state'] in ('all-observed','gaps'):
                    entry['nextAdmissionV1']='none' if n==coverage['started'] else 'started-without-retained-result'
            else:
                after=following['first']
                if before['resumeStageV1']=='invalid':
                    entry['nextAttempt']='stage-invalid'
                    continue
                if after.get('resumeStageV1') in ('local-verified','invalid'):
                    entry['nextAttempt']='local-only' if after['resumeStageV1']=='local-verified' else 'stage-invalid'
                    continue
                if after['resumeStageV1']=='unreported' and after['outcome']=='received' and not after['status']:
                    entry['nextAttempt']='transport-unknown'
                    continue
                if 'resumePolicyV1' in after:
                    entry['nextPolicyV1']=after['resumePolicyV1']
                entry.update(nextAttempt='observed',proxyChanged=before['proxyMode']!=after['proxyMode'],
                    routeChanged=before['route']!=after['route'],sameOffset=before['resumeBytes']==after['resumeBytes'])
                entry['offsetChangeV1']=('unchanged' if entry['sameOffset'] else
                    'to-zero' if not after['resumeBytes'] else
                    'increased' if after['resumeBytes']>before['resumeBytes'] else 'decreased')
        groups.append(dict(group,attempts=[attempts[k] for k in sorted(attempts)],
                           attemptCoverageV1=coverage))
    return dict(runs=groups,omittedRows=index['omittedRows'],
        scope='Highest 16 positive serials, highest 8 attempts per serial. Same export writer only. '
              'Adjacent unique attempt numbers, not scan order. Repeated rows are ambiguous even if identical. '
              'Terminal count covers loop admissions, not HTTP calls. Missing result rows can reflect '
              'cancellation before logging or retention gaps. Follow-up uses consecutive attempt numbers only. '
              'Policy is pre-transport intent. Offsets are proposed, not confirmed writes. '
              'No accepted resume or installation inferred.')


def _transfer_resume_stage(row):
    if 'resumeStageV1' not in row:
        return 'unreported'
    stage=row['resumeStageV1']
    offset,status,outcome=row['resumeBytes'],row['status'],row['outcome']
    if not offset:
        return 'zero-offset' if stage=='zero-offset' else 'invalid'
    if stage=='local-verified':
        return stage if outcome=='received' and not status and not row['code'] and row['attempt']>1 else 'invalid'
    if stage=='length-complete':
        return stage if outcome=='received' and status==416 and not row['code'] else 'invalid'
    if stage=='range-validated':
        return stage if status==206 and outcome=='attempt-ended' else 'invalid'
    if stage=='metadata-saved':
        return stage if status==206 else 'invalid'
    if stage=='range-unconfirmed' and outcome!='received':
        return stage
    return 'invalid'


def _transfer_observation(view,row,name,line,start,raw):
    # Only an explicit process-local run can bind attempts. The renderer
    # operation ID is neither required nor copied into diagnostics.
    outcome=row.get('outcome')
    background=row.get('background')
    if (type(background) is not bool or
            (outcome!='package-verified' and 'packageSourceV1' in row)):
        view['invalidRows']+=1
        return
    if 'resumePolicyV1' in row and (outcome not in _TRANSFER_ATTEMPTS or
            row['resumePolicyV1'] not in ('ordinary','official-prefix','strict-switch','local-only')
            or type(row.get('transferRunV1')) is not int or not 0<=row['transferRunV1']<2**53):
        view['invalidRows']+=1
        return
    if 'attemptDispositionV1' in row and (outcome!='attempt-ended' or
            row['attemptDispositionV1'] not in ('local-failure','restart-required','retryable','nonretryable')
            or type(row.get('transferRunV1')) is not int or not 0<=row['transferRunV1']<2**53):
        view['invalidRows']+=1
        return
    if 'transferStageV1' in row:
        stage=row['transferStageV1']
        if (outcome not in _TRANSFER_ENDS or outcome=='package-verified' or stage not in _TRANSFER_END_STAGES
                or (row.get('cacheOnly') is True and stage not in _TRANSFER_CACHE_STAGES)
                or (outcome=='cache-miss' and stage!='recovery-cache')):
            view['invalidRows']+=1
            return
    if outcome in ('package-verified','power-interrupted') or 'transferStageV1' in row:
        run=row.get('transferRunV1')
        if type(run) is not int or not 0<=run<2**53:
            view['invalidRows']+=1
            return
    item=dict(background=background)
    if 'attemptsStartedV1' in row:
        count=row['attemptsStartedV1']
        run=row.get('transferRunV1')
        stage=row.get('transferStageV1')
        # The setup guard may cancel before incrementing the next ordinal.
        before_loop=stage in _TRANSFER_CACHE_STAGES+('resume-setup',)
        if (outcome not in _TRANSFER_ENDS or type(count) is not int or not 0<=count<2**53
                or type(run) is not int or not 0<=run<2**53
                or (row.get('cacheOnly') is True and count)
                or (outcome=='package-verified' and bool(count)!=(row.get('packageSourceV1')=='attempt-loop'))
                or (outcome!='package-verified' and (stage not in _TRANSFER_END_STAGES
                    or (before_loop and count>0) or (not before_loop and stage!='attempt-setup' and count==0)))):
            view['invalidRows']+=1
            return
        item['attemptsStartedV1']=count
    if 'packageMismatchV1' in row:
        pair=row['packageMismatchV1']
        started=item.get('attemptsStartedV1')
        stage=row.get('transferStageV1')
        if (not started or not isinstance(pair,list) or len(pair)!=2
                or any(type(n) is not int for n in pair)
                or not 0<=pair[0]<=pair[1]<=started or bool(pair[0])!=bool(pair[1])
                or (stage=='hash-mismatch' and pair[1]!=started)
                or (pair[1]==started and stage not in ('hash-mismatch','retry-wait','attempt-setup'))):
            view['invalidRows']+=1
            return
        item['packageMismatchV1']=dict(count=pair[0],lastAttempt=pair[1])
    fields=('attempt','route','proxyMode','status','code','elapsedMs','resumeBytes')
    if outcome in _TRANSFER_ATTEMPTS:
        route,proxy=row.get('route'),row.get('proxyMode')
        if ('cacheOnly' in row or type(route) is not int or not 0<=route<=3
                or proxy not in ('default','automatic')
                or not all(type(row.get(k)) is int and 0<=row[k]<limit for k,limit in (
                    ('attempt',2**53),('status',2**32),('code',2**32),('elapsedMs',2**53),('resumeBytes',2**53)))
                or not row['attempt']
                or (outcome=='switch-proxy' and (row['status'] or row['code'] in (0,1223)))):
            view['invalidRows']+=1
            return
        if 'resumePolicyV1' in row:
            policy=row['resumePolicyV1']
            stage=_transfer_resume_stage(row)
            if (stage in ('invalid','unreported') or (policy=='local-only')!=(stage=='local-verified')
                    or (policy in ('official-prefix','strict-switch') and row['attempt']<2)
                    or (policy=='official-prefix' and (route!=0 or not row['resumeBytes']))):
                view['invalidRows']+=1
                return
            item['resumePolicyV1']=policy
            view.setdefault('resumePoliciesV1',Counter())[policy]+=1
        item.update((k,row[k]) for k in fields)
        if outcome=='attempt-ended':
            disposition=item['attemptDispositionV1']=row.get('attemptDispositionV1','unreported')
            view.setdefault('attemptDispositionsV1',Counter())[disposition]+=1
        stage=item['resumeStageV1']=_transfer_resume_stage(row)
        view.setdefault('resumeStagesV1',Counter())[stage]+=1
        view['attemptRows']+=1
        view['routeProxyRows'][str(route)+':'+proxy]+=1
        if row['resumeBytes']:
            view['nonzeroOffsetRows']+=1
    elif (outcome in _TRANSFER_ENDS and type(row.get('cacheOnly')) is bool
          and 'resumeStageV1' not in row and not any(k in row for k in fields)
          and (outcome!='cache-miss' or row['cacheOnly']) and (outcome!='paused' or background)):
        if outcome=='package-verified':
            source=row.get('packageSourceV1')
            if source not in _TRANSFER_PACKAGE_SOURCES or (source=='attempt-loop' and row['cacheOnly']):
                view['invalidRows']+=1
                return
            item['packageSourceV1']=source
            view.setdefault('packageSourcesV1',Counter())[source]+=1
        else:
            terminal_stage=item['transferStageV1']=row.get('transferStageV1','unreported')
            view.setdefault('endStagesV1',{}).setdefault(outcome,Counter())[terminal_stage]+=1
        item['cacheOnly']=row['cacheOnly']
        view['endRows']+=1
    else:
        view['invalidRows']+=1
        return
    run=row.get('transferRunV1')
    if 'transferRunV1' not in row:
        binding='legacy'
    elif type(run) is not int or not 0<=run<2**53:
        binding='invalid'
    elif not run:
        binding='unbound'
    else:
        binding='reported'
        item['transferRunV1']=run
    view['runBindingRowsV1'][binding]+=1
    item['runBindingV1']=binding
    view['outcomes'][outcome]+=1
    item['outcome']=outcome
    item['ref']=dict(member=name,line=line,byteOffset=start,byteLength=len(raw),
                     rawLineSha256=hashlib.sha256(raw).hexdigest())
    examples=view['examples']
    if len(examples)==16:
        del examples[4]
        view['omittedExamples']+=1
    examples.append(item)
    return item


def _archive_observation(row):
    # recordUpdateArchive reuses one plan clock across validation and extraction.
    # Neither a tool fallback nor an arbitrary error string is a failure code.
    stage,reader,reason,result,elapsed=(row.get(k) for k in ('stage','reader','reason','result','elapsedMs'))
    if (stage not in ('validate','extract') or type(elapsed) is not int or not 0<=elapsed<2**53
            or not ((reader=='tar' and reason=='tar') or (reader=='unicode' and reason in (
                'tool-unavailable','list-deadline','names-unavailable','ambiguous-name',
                'type-deadline','types-unavailable','extract-fallback')))):
        return None
    if result=='ok':
        state='ok'
    elif result=='Update package archive entries are unsafe' and (stage=='validate' or reader=='unicode'):
        state='unsafe'
    elif result=='UPDATE_ARCHIVE_READER_UNAVAILABLE' and stage=='validate' and reader=='unicode':
        state='reader-unavailable'
    elif result=='Failed to extract update package' and stage=='extract':
        state='extract-failed'
    else:
        return None
    return stage,reader,reason,state


def _archive_run_row(index,row,name,line,start,raw):
    run=row.get('archiveRunV1')
    binding=('legacy' if 'archiveRunV1' not in row else
             'invalid' if type(run) is not int or not 0<=run<2**53 else
             'reported' if run else 'unbound')
    index['bindings'][binding]+=1
    if binding!='reported':
        return
    runs=index['runs']
    if run not in runs and len(runs)==16:
        low=min(runs)
        if run<low:
            index['omittedRows']+=1
            return
        index['omittedRows']+=runs.pop(low)['rows']
    group=runs.setdefault(run,dict(archiveRunV1=run,rows=0,invalidRows=0))
    group['rows']+=1
    observation=_archive_observation(row)
    if not observation:
        group['invalidRows']+=1
        return
    stage,reader,reason,result=observation
    if stage not in group:
        group[stage]=dict(reader=reader,reason=reason,result=result,elapsedMs=row['elapsedMs'],rows=0,
                          ref=dict(member=name,line=line,byteOffset=start,byteLength=len(raw),
                                   rawLineSha256=hashlib.sha256(raw).hexdigest()))
    group[stage]['rows']+=1


def _archive_run_summary(index,partial):
    groups=[]
    for _,group in sorted(index['runs'].items()):
        first,last=group.get('validate'),group.get('extract')
        if partial or group['invalidRows']:
            state='incomplete'
        elif any(v and v['rows']>1 for v in (first,last)):
            state='ambiguous'
        elif not first or not last:
            state='validate-only' if first else 'extract-only'
        elif first['result']!='ok' or any(first[k]!=last[k] for k in ('reader','reason')):
            state='inconsistent'
        elif first['elapsedMs']>last['elapsedMs']:
            state='clock-regression'
        else:
            state='paired'
            group['betweenObservationsMs']=last['elapsedMs']-first['elapsedMs']
        groups.append(dict(group,state=state))
    return dict(bindingRows=index['bindings'],runs=groups,omittedRows=index['omittedRows'],
                scope='Highest 16 positive archive serials only. Paired means two retained observations, '
                      'not successful extraction. Delta includes staging and intervening work.')


def _update_writer_row(groups,row,bucket,lane,volume,name,line,start,raw):
    # No URL, error string, unbounded request IDs as grouping keys, or
    # temporal joins between generic HTTP failures and update attempts.
    from log_lane_audit import native_http_failure_record
    event=row['event']
    http=archive=None
    if event=='update-archive':
        archive=_archive_observation(row)
        label=archive[-1] if archive else 'unclassified'
    elif event=='http-request-failed':
        http=native_http_failure_record(row)
        label=http['reportedKind'] or http['state']
    elif event=='update-install-rejected':
        label=row.get('reasonV1')
        if (label not in ('operation-lock-unavailable','digest-format','version-check')
                or any(k in row for k in ('transferRunV1','archiveRunV1','cacheOnly','background'))):
            label='unclassified'
    elif event=='update-staging-cleanup-pending':
        label=('legacy-pending' if 'cleanupPendingV1' not in row else
               'pending' if row['cleanupPendingV1'] is True else 'unclassified')
    elif event=='update-download-rejected':
        label=row.get('reasonV1')
        if (label not in ('digest-format','version-check','package-url','operation-lock-unavailable')
                or any(type(row.get(k)) is not bool for k in ('background','cacheOnly'))
                or 'transferRunV1' in row):
            label='unclassified'
    elif event=='update-manifest-start':
        label='start-record'
    else:
        allowed=(('busy',)+_MANIFEST_HOLDS+_MANIFEST_RESULTS if event=='update-manifest' else
                 _TRANSFER_ATTEMPTS+_TRANSFER_ENDS)
        label=row.get('outcome')
        if label not in allowed:
            label='unclassified'
    mode=(row['background'],row['cacheOnly']) if event=='update-download-rejected' and label!='unclassified' else ()
    key=event,bucket,lane,volume,label,archive or (),mode
    if key not in groups:
        ref=dict(member=name,line=line,byteOffset=start,byteLength=len(raw),
                 rawLineSha256=hashlib.sha256(raw).hexdigest())
        if event in _INSTALL_EVENTS:
            pass  # Never project legacy operation IDs or infer a run binding.
        elif event=='update-download-rejected':
            if mode:
                ref.update(background=mode[0],cacheOnly=mode[1])
        elif event=='update-archive':
            if archive:
                ref.update(stage=archive[0],reader=archive[1],reason=archive[2],elapsedMs=row['elapsedMs'])
        elif http is not None:
            if type(row.get('deadlineExpired')) is bool:
                ref['deadlineExpired']=row['deadlineExpired']
            if http['reportedKind']:
                ref['httpFailure']=http['reported']
        else:
            if type(row.get('background')) is bool:
                ref['background']=row['background']
            for field in ('attempt','elapsedMs','code','status'):
                value=row.get(field)
                if type(value) is int and 0<=value<2**53:
                    ref[field]=value
            if event in _MANIFEST_EVENTS:
                if row.get('route') in ('api','raw','queue','admission'):
                    ref['route']=row['route']
                if type(row.get('request')) is int and 0<row['request']<2**53:
                    ref['request']=row['request']
        groups[key]=dict(event=event,reportedWriter=bucket,lane=lane,volume=volume,
                         observation=label,rows=0,firstRow=ref)
    groups[key]['rows']+=1


def verify_foreground_wait_lanes(report, zip_paths):
    from log_lane_audit import (AUDIT_MANIFEST_NAME, IPC_FAILURE_ROOT_MEMBER, _native_low_writer_bucket,
                                native_foreground_lane_state)

    events = ('native-foreground-isolation', 'msi-native-foreground-isolation')
    isolation_events = events + ('hidhide-cli-writer','hidhide.command-failed')
    watched = isolation_events + _UPDATE_EVENTS
    updates = {}
    checks, counts, by_archive = {}, Counter(), {}
    for item in report['archives']:
        sha = item.get('zipSha256')
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
            counts['invalid-archive-identity'] += 1
        else:
            checks[sha] = [(None, None, sha)]
    pending = None

    def verify(archive, _member, sha):
        nonlocal pending
        pending = None
        try:
            writer, _, _, _, manifest_error, operation = _read_mouse_manifest_context(archive)
        except ZIP_READ_ERRORS:
            writer, manifest_error, operation = None, 'manifest-read-failed', None
        occurrences, groups = Counter(), {}
        folded = Counter(m.filename.casefold() for m in archive.infolist())
        if folded[AUDIT_MANIFEST_NAME.casefold()]!=1:
            writer = None
        retained, excluded = {}, 0
        update_groups = {}
        attempts = dict(requests={},invalidRows=0,omittedRows=0)
        non_objects=0
        archive_index=dict(runs={},omittedRows=0,bindings=Counter())
        transfer_index=dict(runs={},omittedRows=0)
        transfers = dict(attemptRows=0,endRows=0,invalidRows=0,nonzeroOffsetRows=0,
                         routeProxyRows=Counter(),outcomes=Counter(),runBindingRowsV1=Counter(),examples=[],omittedExamples=0)
        scanned = members = invalid = 0
        for member in archive.infolist():
            name = member.filename
            occurrence = occurrences[name]
            occurrences[name] += 1
            if member.is_dir() or not IPC_FAILURE_ROOT_MEMBER.fullmatch(name):
                continue
            members += 1
            scanned += member.file_size
            if member.file_size > 64 * 1024**2 or scanned > 256 * 1024**2:
                return 'native-member-byte-budget-exceeded'
            lane = 'detail' if name.startswith('native-detail') else 'resident'
            volume = 'active' if name in ('native-detail.log', 'native-lifecycle.log') else 'rotation'
            ambiguous = folded[name.casefold()]!=1 or member.orig_filename!=name
            excluded += int(ambiguous)
            offset = 0
            with archive.open(member) as stream:
                for line, raw in enumerate(stream, 1):
                    start, offset = offset, offset + len(raw)
                    try:
                        row = evidence_json_loads(raw.decode('utf-8-sig' if line == 1 else 'utf-8'))
                    except (ValueError, RecursionError):
                        invalid += bool(raw.strip())
                        continue
                    if not isinstance(row,dict):
                        non_objects+=1
                        continue
                    if (event := row.get('event')) not in watched:
                        continue
                    if event in _UPDATE_EVENTS:
                        if not ambiguous:
                            relation=_native_low_writer_bucket(row,writer)
                            _update_writer_row(update_groups,row,relation,lane,volume,name,line,start,raw)
                            if event in _MANIFEST_EVENTS and relation=='export-writer':
                                _manifest_attempt(attempts,row,name,line,start,raw)
                            elif event=='update-archive' and relation=='export-writer':
                                _archive_run_row(archive_index,row,name,line,start,raw)
                            elif event=='update-transfer' and relation=='export-writer':
                                item=_transfer_observation(transfers,row,name,line,start,raw)
                                run=row.get('transferRunV1')
                                if type(run) is int and 0<run<2**53:
                                    _transfer_run_row(transfer_index,run,item)
                        continue
                    # A single retained file can span multiple PID lifetimes.
                    # Keep this inventory separate from the qualified wait subset.
                    if not ambiguous:
                        bucket = _native_low_writer_bucket(row,writer)
                        key = event,bucket,lane,volume
                        if key not in retained:
                            retained[key] = dict(event=event,reportedWriter=bucket,lane=lane,volume=volume,
                                rows=0,bytes=0,firstRow=dict(member=name,line=line,byteOffset=start,
                                    byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest()))
                        retained[key]['rows']+=1
                        retained[key]['bytes']+=len(raw)
                    if event not in events:
                        continue
                    state, terminal = native_foreground_lane_state(event, row)
                    if state is None:
                        continue
                    if state == 'reported-repeat-wait' and (row.get('refreshFailed') is not False or
                                                            row.get('helperPending') is not True):
                        state = 'unqualified-repeat-wait'
                    elif state == 'wait-without-valid-repeat-marker':
                        if 'foregroundWaitRepeat' in row:
                            state = 'unqualified-repeat-wait'
                        elif row.get('helperPending') is True and row.get('refreshFailed') is False:
                            state = 'reported-unmarked-pending-wait'
                    role = ('restore-helper-wait' if row.get('reason') == 'same-cycle-helper-still-live' else
                            'virtual-work-wait' if row.get('reason') == 'same-native-ownership-still-unresolved' else
                            'helper-terminal' if terminal or state in ('unverified-terminal', 'unverified-create-failure') else
                            'port-or-source-wait')
                    bucket = _native_low_writer_bucket(row, writer)
                    key = lane, volume, bucket, event, role, state
                    if key not in groups:
                        groups[key] = dict(lane=lane, volume=volume, reportedWriter=bucket, event=event,
                                           role=role, observation=state, retainedRows=0, retainedBytes=0,
                                           firstRow=dict(archiveSha256=sha, member=name, archiveEntryOccurrence=occurrence,
                                                         line=line, byteOffset=start, byteLength=len(raw),
                                                         rawLineSha256=hashlib.sha256(raw).hexdigest()))
                    groups[key]['retainedRows'] += 1
                    groups[key]['retainedBytes'] += len(raw)
            if offset != member.file_size:
                return 'native-member-size-mismatch'
        pending = dict(rootNativeMembers=members, unparseableNativeRows=invalid,
                       activeMemberOccurrences={name: occurrences[name] for name in
                                                ('native-lifecycle.log', 'native-detail.log')},
                       writerContext=('manifest-unreadable' if manifest_error else
                                      'reported-export-writer-unavailable' if writer is None else
                                      'reported-export-writer-available'),
                       groups=[groups[key] for key in sorted(groups)])
        if update_groups:
            # Case-only aliases without a canonical sibling are skipped by
            # the Native reader. Their contents cannot rule out duplicates.
            alias_only=sum(1 for name in folded if IPC_FAILURE_ROOT_MEMBER.fullmatch(name)
                           and not occurrences[name])
            totals=Counter()
            for group in update_groups.values():
                if group['reportedWriter']=='export-writer':
                    totals[group['event']]+=group['rows']
            direct=sum(totals[k] for k in _DIRECT_UPDATE_EVENTS)
            generic=totals['http-request-failed']
            unbound=sum(g['rows'] for g in update_groups.values()
                        if g['reportedWriter'] in ('writer-unresolved','export-writer-unresolved'))
            coverage=dict(state=('writerUnavailable' if writer is None or manifest_error else
                                 'updateRowsObserved' if direct else
                                 'genericHttpOnly' if generic else
                                 'unresolvedRows' if unbound else 'otherWritersOnly'),
                          updateRows=direct,genericHttpRows=generic,unresolvedWriterRows=unbound,
                          partialRead=bool(excluded or invalid or non_objects or alias_only),
                          nonObjectRows=non_objects,noncanonicalOnlyNames=alias_only,
                          scope='Export PID and birth, retained Native rows only. Other writers, including '
                                'prior PID lifetimes, cannot explain this writer. No attempt or cause inferred.')
            pending['_updates']=dict(groups=[update_groups[k] for k in sorted(update_groups)],
                exportWriterEvidenceV1=coverage,
                exportWriterRows=dict(totals),excludedAmbiguousMembers=excluded,unparseableNativeRows=invalid,
                writerContext=pending['writerContext'],httpAttributionProven=False,
                scope='Retained Native rows, not unique requests. HTTP failures are generic, not attributed to '
                      'updates. Missing events do not rule out an attempt. First examples in scan order only. '
                      'Partial reads retain observations but suppress pairing and retry comparisons.')
            if any(totals[k] for k in _INSTALL_EVENTS):
                pending['_updates']['installScopeV1']=(
                    'Install preflight: first logging attempt per reason and process. Cleanup pending is '
                    'a separate staging observation. Neither identifies a transfer, archive run or final install outcome.')
            if totals['update-download-rejected']:
                pending['_updates']['preflightScopeV1']=(
                    'First rejection logging attempt per reason, background and cacheOnly combination per process. '
                    'Not request counts, transfer runs, lock ownership, network failures or evidence of the latest attempt.')
            if totals['update-archive']:
                stages=defaultdict(Counter)
                for group in update_groups.values():
                    if group['event']=='update-archive' and group['reportedWriter']=='export-writer':
                        stage=group['firstRow'].get('stage','unclassified')
                        stages[stage][group['observation']]+=group['rows']
                pending['_updates']['archiveStagesV1']=dict(byStage=dict(stages),
                    runEvidenceV1=_archive_run_summary(archive_index,coverage['partialRead']),
                    scope='Export PID and birth, physical rows. elapsedMs is cumulative from archive validation, '
                          'not extraction duration. Unicode fallback reason is not the result; '
                          'do not pair by time, infer installation success or bind to a transfer run.')
            if totals['update-transfer']:
                if transfer_index['runs']:
                    transfers['runEvidenceV1']=_transfer_run_summary(transfer_index,partial=coverage['partialRead'])
                pending['_updates']['transferObservationsV1']=dict(transfers,
                    scope='Export PID and birth only. First 4 and last 12 valid rows in scan order, not time. '
                          'Physical observations, not unique downloads. Bind only positive transferRunV1 '
                          'within this writer, never to manifest requests or generic HTTP. '
                          'Route and proxy are configured values, not transport proof. elapsedMs is per attempt. '
                          'local-verified bypasses transport; length-complete is a 416 length check. '
                          'metadata-saved does not establish appended bytes. Missing stage is unknown. '
                          'resumeBytes is the starting offset, not accepted bytes. Received does not prove '
                          'verification or installation; switch-proxy does not prove a subsequent retry. '
                          'package-verified is a Native package check, not installation; attempt-loop can '
                          'use local bytes. power-interrupted identifies the catch guard, not a network cause. '
                          'transferStageV1 is the last entered block, not proof of cause or an attempt identity. '
                          'packageMismatchV1 counts only attempt-loop mismatches; zero does not prove a check ran. '
                          'Attempt dispositions are pre-policy result flags, not a retry decision or a cause.')
            if any(totals[k] for k in _MANIFEST_EVENTS):
                for request in attempts['requests'].values():
                    _manifest_pairs(request,partial=coverage['partialRead'])
                pending['_updates']['manifestAttemptsV1']=dict(attempts,
                    requests=[attempts['requests'][key] for key in sorted(attempts['requests'])],
                    scope='Export PID and birth only. Lowest 8 and highest 24 observed valid request IDs, '
                          'not wall-clock order. Up to 8 projections per side. '
                          'Start-only does not prove a stall. Paired elapsed delta is not network latency. '
                          'Attempt 0 is not a network attempt. elapsedMs is cumulative, not per attempt. '
                          'Only explicit manifestCodeDomainV1 identifies code origin from text. '
                          'Repeated projections count physical rows. No transfer, recovery or HTTP attribution inferred.')
        budget = _isolation_receipt_budget(archive,folded,operation,writer)
        if retained or excluded or budget['state'] not in ('writer-unverified','availability-missing','unreported'):
            pending['isolationReceiptBudgetV1'] = budget
        if retained or excluded:
            pending['isolationWriterRowsV1'] = dict(groups=[retained[k] for k in sorted(retained)],
                excludedAmbiguousMembers=excluded,
                scope='Unique Native members only. Reported PID and birth versus export writer. '
                      'Retained physical rows may repeat across rotations and overlap wait groups. '
                      'Not unique commands, all failures, current window activity or device state.')
        return 'verified'

    def accept(sha):
        if '_updates' in pending:
            updates[sha]=pending.pop('_updates')
        by_archive[sha] = pending

    result = _verify_zip_checks(checks, counts, zip_paths, verify, 'no-foreground-wait-inputs',
        'Root Native members only. Counts are retained rows; rotations may repeat them. Unmarked waits do not '
        'prove a heartbeat or the gate state. A reported writer match does not establish time within the test. '
        'No helper-to-device success, cadence, or field acceptance is inferred.', on_archive_verified=accept)
    result['byArchiveSha256'] = by_archive
    if updates:
        result['updateRowsByArchiveV1']=updates
    return result


def verify_native_bus_rate_windows(report, zip_paths):
    from log_lane_audit import IPC_FAILURE_ROOT_MEMBER, native_bus_rate_evidence, _native_low_writer_bucket
    from ai_log_reader import _reader_manifest_export_operation, bus_rate_period, observe_bus_after_start, observe_bus_interruption, bus_low_tick_state, bus_reference_state, BUS_RATE_EVENTS

    events = BUS_RATE_EVENTS
    checks, counts = defaultdict(list), Counter()
    for item in report['archives']:
        sha = item.get('zipSha256')
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
            counts['invalid-archive-identity'] += 1
        else:
            checks[sha] = [(None, None, None)]
    by_archive = {}
    pending = None

    def verify(archive, _member, _reference):
        nonlocal pending
        pending = None
        occurrences = Counter()
        members, locations = [], {}
        selection,operation=_reader_manifest_export_operation(archive,None,require_index_entry=False)
        writer=(str(operation['writerPid']),operation['writerProcessCreation100ns']) if operation else None
        cutoff=int(operation['startedTickMs']) if operation else None
        physical={}
        scanned = invalid = 0
        for member in archive.infolist():
            name = member.filename
            occurrence = occurrences[name]
            occurrences[name] += 1
            if member.is_dir() or not IPC_FAILURE_ROOT_MEMBER.fullmatch(name):
                continue
            scanned += member.file_size
            if member.file_size > 64 * 1024**2 or scanned > 256 * 1024**2:
                return 'native-member-byte-budget-exceeded'
            rows, offset = [], 0
            with archive.open(member) as stream:
                for line, raw in enumerate(stream, 1):
                    start = offset
                    offset += len(raw)
                    try:
                        row = evidence_json_loads(raw.decode('utf-8-sig' if line == 1 else 'utf-8'))
                    except (ValueError, RecursionError):
                        invalid += bool(raw.strip())
                        continue
                    if not isinstance(row, dict):
                        invalid += 1
                        continue
                    if row.get('event') not in events:
                        continue
                    if len(locations) >= 20000:
                        return 'bus-window-row-budget-exceeded'
                    rows.append((line, row))
                    locations[name, occurrence, line] = dict(byteOffset=start, byteLength=len(raw),
                                                              rawLineSha256=hashlib.sha256(raw).hexdigest())
                    # Physical records before semantic validation. Keep the
                    # decoded final fragment separate from LF-complete rows.
                    lane='detail' if name.startswith('native-detail.') else 'resident'
                    owner=_native_low_writer_bucket(row,writer)
                    period=bus_rate_period(row,owner,cutoff)
                    key=lane,row['event'],owner,raw.endswith(b'\n'),period
                    if key not in physical:
                        physical[key]=dict(rows=0,bytes=0,expectedLane=(lane=='detail')==(row['event']==events[0]),
                            lowTickCheckV1=Counter(),first=dict(file=name,archiveEntryOccurrence=occurrence,
                            line=line,**locations[name,occurrence,line]))
                    if ('windowInterruption' in row or 'previousWindowInterruption' in row or
                            row['event']==BUS_RATE_EVENTS[2]):
                        observe_bus_interruption(physical[key],row,
                            lambda: dict(file=name,archiveEntryOccurrence=occurrence,line=line,**locations[name,occurrence,line]))
                    low=bus_low_tick_state(row)
                    physical[key]['lowTickCheckV1'][low]+=1
                    refs=physical[key].setdefault('referenceByLowTickV1',{})
                    source=bus_reference_state(row)
                    refs.setdefault(source,Counter())[low]+=1
                    if source=='invalid' or low=='invalid' or low.endswith('-conflict'):
                        witnesses=physical[key].setdefault('busReferenceFirstIssueV1',{}).setdefault(source,{})
                        if low not in witnesses:
                            witnesses[low]=dict(file=name,archiveEntryOccurrence=occurrence,line=line,**locations[name,occurrence,line])
                    if low=='invalid' or low.endswith('-conflict'):
                        issues=physical[key].setdefault('lowTickFirstIssueV1',{})
                        if low not in issues:
                            issues[low]=dict(file=name,archiveEntryOccurrence=occurrence,
                                line=line,**locations[name,occurrence,line])
                    if period=='after':
                        observe_bus_after_start(physical[key],row['busRateTickV1']-cutoff,
                            lambda: dict(file=name,archiveEntryOccurrence=occurrence,
                                         line=line,**locations[name,occurrence,line]))
                    physical[key]['rows']+=1
                    physical[key]['bytes']+=len(raw)
            if offset != member.file_size:
                return 'native-member-size-mismatch'
            if rows:
                members.append((name, rows, {'archiveEntryOccurrence': occurrence}))
        if not members and not invalid:
            return 'verified-no-retained-bus-windows'
        pending = native_bus_rate_evidence(members)
        pending['unparseableNativeRows'] = invalid
        pending['physicalWriterVolumeV1']=dict(manifest=selection,
            groups=[dict(lane=lane,event=event,reportedWriter=owner,endsLF=lf,tickVsExportStart=period,**values)
                    for (lane,event,owner,lf,period),values in sorted(physical.items())],
            scope='Physical decoded BUS records including rejected rows and repeated rotations. '
                  'Only matching PID/birth may compare the rate evidence tick to export start. '
                  'Low tick checks compare bit 2 to the printed threshold only. First issue per class '
                  'is in archive scan order, not time order. Ties unordered. Not a window start, event-to-sample join or rate.')
        for row in pending['witnesses']:
            row.update(locations[row['file'], row['archiveEntryOccurrence'], row['line']])
        return 'verified'

    def accept(sha):
        if pending is not None:
            by_archive[sha] = pending

    result = _verify_zip_checks(checks, counts, zip_paths, verify, 'no-bus-window-inputs',
                                'Replays retained BUS samples, transitions, and interruptions from root Native members. '
                                'Rotations and overlapping ZIPs may repeat rows; no window join or time coverage is inferred.',
                                verified_states=('verified', 'verified-no-retained-bus-windows'), on_archive_verified=accept)
    result['byArchiveSha256'] = by_archive
    return result


def verify_active_native_ipc_failures(report, zip_paths):
    from log_lane_audit import IPC_FAILURE_EVENTS, _native_low_writer_bucket, native_ipc_failure_record

    names = ('native-lifecycle.log', 'native-detail.log')
    checks, counts = defaultdict(list), Counter()
    for item in report['archives']:
        sha = item.get('zipSha256')
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
            counts['invalid-archive-identity'] += 1
        else:
            checks[sha] = [(None, None, sha)]
    by_archive = {}
    pending = None

    def verify(archive, _member, sha):
        nonlocal pending
        pending = None
        writer, _, _, _, error, _ = _read_mouse_manifest_context(archive)
        if error:
            return 'manifest-unreadable'
        if writer is None:
            return 'verified-no-reported-export-writer'
        selected = []
        for name in names:
            infos = [info for info in archive.infolist() if info.filename == name]
            if not infos:
                continue
            if len(infos) != 1 or infos[0].is_dir():
                return 'ambiguous-active-member'
            if infos[0].file_size > 64 * 1024**2:
                return 'active-member-byte-budget-exceeded'
            offset, invalid, last = 0, 0, None
            with archive.open(infos[0]) as stream:
                for line, raw in enumerate(stream, 1):
                    start = offset
                    offset += len(raw)
                    if not raw.strip():
                        continue
                    try:
                        row = evidence_json_loads(raw.decode('utf-8-sig' if line == 1 else 'utf-8'))
                    except (ValueError, RecursionError):
                        invalid += 1
                        continue
                    if not isinstance(row, dict):
                        invalid += 1
                        continue
                    if row.get('event') in IPC_FAILURE_EVENTS and _native_low_writer_bucket(row, writer) == 'export-writer':
                        last = dict(event=row['event'], failure=native_ipc_failure_record(row),
                                    locator=dict(archiveSha256=sha, member=name, archiveEntryOccurrence=0,
                                                 line=line, byteOffset=start, byteLength=len(raw),
                                                 rawLineSha256=hashlib.sha256(raw).hexdigest()))
            if offset != infos[0].file_size:
                return 'active-member-size-mismatch'
            selected.append(dict(member=name, invalidRows=invalid, lastReportedFailure=last))
        pending = selected
        return 'verified'

    def accept(sha):
        if pending is not None:
            by_archive[sha] = pending

    result = _verify_zip_checks(checks, counts, zip_paths, verify, 'no-ipc-failure-inputs',
                                'Last parseable export-writer failure in physical order within each unique active '
                                'Native member; not a cross-lane ordering or count of failed operations.',
                                verified_states=('verified', 'verified-no-reported-export-writer'), on_archive_verified=accept)
    result['activeMembersByArchiveSha256'] = by_archive
    return result


def verify_gamepad_fallback_edges(report, zip_paths):
    from log_lane_audit import (_FALLBACK_EDGE_ROOT_MEMBER, _HIDHIDE_DISCONNECT_HOLD,
                                gamepad_fallback_edge_evidence)

    scope = ('Replays retained root Native fallback records and their exact same-writer connection references. '
             'Rotations and duplicate member occurrences are separate. No physical input, delivery or cadence proof.')
    version = report.get('gamepadFallbackEdgeCoverageVersion')
    if version is None:
        return dict(state='coverage-not-declared', countsByState={}, scope=scope)
    if type(version) is not int or version != 1:
        return dict(state='incomplete-or-mismatch', countsByState={'unsupported-fallback-edge-version': 1}, scope=scope)
    checks, counts, declarations = defaultdict(list), Counter(), {}
    for item in report['archives']:
        sha = item.get('zipSha256')
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
            counts['invalid-fallback-archive-identity'] += 1
            continue
        expected = item.get('commonEvidence', {}).get('gamepadFallbackEdgeEvidence')
        serialized = json.dumps(expected, sort_keys=True)
        if sha in declarations:
            if declarations[sha] != serialized:
                counts['duplicate-fallback-archive-projection-conflict'] += 1
            continue
        declarations[sha] = serialized
        checks[sha].append((None, None, serialized))
    by_archive = {}
    pending = None
    events = ('gamepad-fallback-tick', 'gamepad-controller-wake', 'gamepad-controller-sleep', _HIDHIDE_DISCONNECT_HOLD)

    def verify(archive, _member, expected):
        nonlocal pending
        pending = None
        writer, _, _, _, error, _ = _read_mouse_manifest_context(archive)
        if error:
            return 'fallback-manifest-context-unavailable'
        occurrences, members, locations = Counter(), [], {}
        total = 0
        for member in archive.infolist():
            name = member.filename
            occurrence = occurrences[name]
            occurrences[name] += 1
            if member.is_dir() or not _FALLBACK_EDGE_ROOT_MEMBER.fullmatch(name):
                continue
            total += member.file_size
            if member.file_size > 16 * 1024**2 or total > 64 * 1024**2 or len(members) >= 128:
                return 'fallback-member-budget-exceeded'
            rows, offset = [], 0
            with archive.open(member) as stream:
                for line, raw in enumerate(stream, 1):
                    start = offset
                    offset += len(raw)
                    try:
                        row = evidence_json_loads(raw.decode('utf-8-sig' if line == 1 else 'utf-8'))
                    except ValueError:
                        continue
                    if not isinstance(row, dict) or row.get('event') not in events:
                        continue
                    if len(locations) >= 20000:
                        return 'fallback-row-budget-exceeded'
                    rows.append((line, row))
                    locations[name, occurrence, line] = dict(byteOffset=start, byteLength=len(raw),
                                                              rawLineSha256=hashlib.sha256(raw).hexdigest())
            if offset != member.file_size:
                return 'fallback-member-size-mismatch'
            members.append((name, rows, dict(containerOnly=False, archiveEntryOccurrence=occurrence)))
        actual = gamepad_fallback_edge_evidence(members, writer)
        if json.dumps(actual, sort_keys=True) != expected:
            return 'fallback-projection-mismatch'
        if actual is None:
            return 'verified-no-retained-fallback-rows'
        for view in (actual, actual.get('disconnectHoldEvidence', {})):
            for witness in view.get('witnesses', ()):
                for locator in (witness, witness.get('anchor')):
                    if locator is not None:
                        locator.update(locations[locator['file'], locator['archiveEntryOccurrence'], locator['line']])
        pending = actual
        return 'verified'

    def accept(sha):
        if pending is not None:
            by_archive[sha] = pending

    result = _verify_zip_checks(checks, counts, zip_paths, verify, 'no-fallback-inputs', scope,
                                verified_states=('verified', 'verified-no-retained-fallback-rows'),
                                on_archive_verified=accept)
    return dict(result, byArchiveSha256=by_archive)


def verify_ui_action_links(report, zip_paths):
    from ai_log_reader import frontend_trace_message_projection
    from log_lane_audit import (FRONTEND_TRACE_ROOT_MEMBER, NATIVE_DETAIL_ROOT_MEMBER, NATIVE_LOW_ROOT_MEMBER,
                                UiActionLinkEvidence, load_rows)

    checks, counts = defaultdict(list), Counter()
    for item in report['archives']:
        sha = item.get('zipSha256')
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
            counts['invalid-archive-identity'] += 1
        else:
            checks[sha] = [(None, None, None)]
    by_archive = {}
    pending = None

    def verify(archive, _member, _reference):
        nonlocal pending
        pending = None
        occurrences = Counter()
        collector = UiActionLinkEvidence(balance_examples=True)
        members, total_bytes, uninterpreted, rejected_projections = [], 0, 0, 0
        for member in archive.infolist():
            name = member.filename
            occurrence = occurrences[name]
            occurrences[name] += 1
            if member.is_dir() or not any(pattern.fullmatch(name) for pattern in
                                           (NATIVE_LOW_ROOT_MEMBER, NATIVE_DETAIL_ROOT_MEMBER,
                                            FRONTEND_TRACE_ROOT_MEMBER)):
                continue
            total_bytes += member.file_size
            if member.file_size > 16 * 1024**2 or total_bytes > 64 * 1024**2 or len(members) >= 128:
                return 'ui-action-member-budget-exceeded'
            raw = archive.read(member)
            if len(raw) != member.file_size:
                return 'ui-action-member-size-mismatch'
            rows, quality = load_rows(raw, compact_quality=True)
            skipped = quality.get('errorDetailRetention', {}).get('uninterpretedPhysicalLines', 0)
            uninterpreted += skipped
            projections = Counter()
            if FRONTEND_TRACE_ROOT_MEMBER.fullmatch(name):
                for index, (line, row) in enumerate(rows):
                    if row.get('where') != 'gamepad-admission':
                        continue
                    projection = frontend_trace_message_projection(row)
                    if projection is None:
                        continue
                    state = projection['state']
                    projections[state] += 1
                    if state == 'restorable':
                        rows[index] = line, {**row, **projection['restoredFields']}
                    else:
                        rejected_projections += 1
                        rows[index] = line, {k: v for k, v in row.items() if k != 'trace'}
            previous = collector.counts.copy()
            collector.observe(name, rows, dict(containerOnly=False, archiveEntryOccurrence=occurrence), raw_member=raw)
            members.append(dict(file=name, archiveEntryOccurrence=occurrence, bytes=len(raw),
                                uninterpretedPhysicalLines=skipped, counts=dict(collector.counts - previous),
                                traceMessageProjections=dict(projections)))
        if not members:
            return 'verified-no-root-ui-action-members'
        evidence = collector.evidence()
        pending = dict(evidence, members=members, coverageState=(
            'retained-row-coverage-limited' if uninterpreted or rejected_projections or collector.counts['rowsBeyondKeyLimit'] or
            collector.counts['invalidLinkOrWriterRows'] else 'root-members-replayed'),
            uninterpretedPhysicalLines=uninterpreted, rejectedTraceMessageProjections=rejected_projections)
        return 'verified'

    def accept(sha):
        if pending is not None:
            by_archive[sha] = pending

    result = _verify_zip_checks(checks, counts, zip_paths, verify, 'no-ui-action-inputs',
        'Replays original root Native and frontend normal/detail members including rotations. Independently scoped '
        'retained-byte counts, not archive deltas, capture completeness or proof of dispatch or delivery.',
        verified_states=('verified', 'verified-no-root-ui-action-members'), on_archive_verified=accept)
    return dict(result, byArchiveSha256=by_archive)


def verify_gamepad_ui_gate_snapshots(report, zip_paths):
    from ai_log_reader import export_operation_record
    from log_lane_audit import MAX_AUDIT_RECEIPT_BYTES, gamepad_ui_gate_evidence_record

    name = 'log-export-availability.json'
    checks, counts = defaultdict(list), Counter()
    for item in report['archives']:
        sha = item.get('zipSha256')
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
            counts['invalid-archive-identity'] += 1
        else:
            checks[sha] = [(None, None, None)]
    snapshots, pending = {}, None

    def verify(archive, _member, _reference):
        nonlocal pending
        pending = None
        members = [info for info in archive.infolist() if info.filename == name]
        if not members:
            return 'verified-no-availability-member'
        if len(members) != 1 or members[0].is_dir():
            return 'ambiguous-availability-member'
        member = members[0]
        if member.file_size > MAX_AUDIT_RECEIPT_BYTES:
            return 'availability-byte-budget-exceeded'
        raw = archive.read(member)
        if len(raw) != member.file_size:
            return 'availability-member-size-mismatch'
        try:
            availability = evidence_json_loads(raw)
        except (ValueError, RecursionError):
            return 'availability-json-unreadable'
        if not isinstance(availability, dict):
            return 'availability-json-invalid'
        snapshot = gamepad_ui_gate_evidence_record(availability)
        if snapshot['state'] == 'missing':
            return 'verified-no-ui-gate-snapshot'
        writer, _, _, _, error, manifest = _read_mouse_manifest_context(archive)
        operation = export_operation_record(availability)
        tied = (not error and manifest is not None and operation['state'] == 'reported-process-operation' and
                operation['reported'] == manifest and writer ==
                (snapshot['writerPid'], snapshot['writerProcessCreation100ns']))
        pending = dict(snapshot=snapshot, operationBinding='matched' if tied else 'unestablished',
                       member=name, archiveEntryOccurrence=0, memberSha256=hashlib.sha256(raw).hexdigest(),
                       memberBytes=len(raw))
        if tied:
            pending['operation'] = manifest
        return 'verified'

    def accept(sha):
        if pending is not None:
            snapshots[sha] = pending

    result = _verify_zip_checks(checks, counts, zip_paths, verify, 'no-ui-gate-inputs',
                                'Replays the exact root availability receipt; not proof of input or delivery.',
                                verified_states=('verified', 'verified-no-availability-member',
                                                 'verified-no-ui-gate-snapshot'), on_archive_verified=accept)
    result['snapshotsByArchiveSha256'] = snapshots
    return result


def gamepad_ui_gate_delta(earlier, later):
    if any(row.get('operationBinding') != 'matched' or row['snapshot']['state'] != 'reported-counters'
           for row in (earlier, later)):
        return None
    a, b = earlier['operation'], later['operation']
    if (any(a[key] != b[key] for key in ('writerPid', 'writerProcessCreation100ns')) or
            int(b['ordinal']) != int(a['ordinal']) + 1 or int(b['startedTickMs']) <= int(a['startedTickMs'])):
        return None
    first, last = earlier['snapshot']['counters'], later['snapshot']['counters']
    delta = {gate: {key: value - first[gate][key] for key, value in row.items()} for gate, row in last.items()}
    if any(n < 0 for row in delta.values() for n in row.values()):
        return dict(state='counter-decrease-or-wrap')
    return dict(state='reported-counter-deltas', counters=delta)


def verify_export_checkpoints(summary, zip_paths, *, check_unlisted=False, report=None):
    scope = ('Recomputes same-operation pre-tar work and elapsed lower bound from the unique root availability '
             'and snapshot members. Full evidence mode checks for omitted checkpoints; not a terminal result.')
    checks, counts = defaultdict(list), Counter()
    bounds = defaultdict(list)
    if report is not None:
        for archive in report['archives']:
            boundary = archive.get('commonEvidence', {}).get('ordinaryExportSnapshotBoundary') or {}
            bounds[archive['zipSha256']].append(boundary.get('completedWallLowerBound'))
    for entry in summary['laneAuditDecisionSummary'].get('inputs', ()):
        evidence = entry.get('ordinaryExportEvidence', {})
        if not isinstance(evidence, dict):
            counts['invalid-export-checkpoint-reference'] += 1
            continue
        listed = 'stagedCheckpoint' in evidence
        if not listed and not check_unlisted:
            continue
        sha = entry.get('archiveSha256')
        if not isinstance(sha, str) or not sha or (listed and not isinstance(evidence['stagedCheckpoint'], dict)):
            counts['invalid-export-checkpoint-reference'] += 1
            continue
        checks[sha].append(('log-export-availability.json', None, (evidence, bounds[sha])) if listed else
                           (None, None, (_UNLISTED_EXPORT_DIAGNOSTIC, ())))
    def verify(archive, member, reference):
        evidence, reported_bounds = reference
        return _verify_export_checkpoint_members(archive, member, evidence, reported_bounds=reported_bounds)

    return _verify_zip_checks(checks, counts, zip_paths, verify,
                              'no-listed-export-checkpoints', scope,
                              verified_states=('verified', 'verified-no-retained-export-checkpoint'))


def _verify_export_checkpoint_members(archive, availability_member, expected, *, reported_bounds=()):
    from log_lane_audit import (MAX_AUDIT_RECEIPT_BYTES, _export_checkpoint_decision, archive_attempt_context_record,
                                archive_attempt_timing_record, export_checkpoint_wall_lower_bound,
                                export_wall_query_outcome, ordinary_export_snapshot_boundary,
                                ordinary_export_transaction_evidence, previous_archive_attempt_record)

    snapshots = [member for member in archive.infolist() if member.filename == 'log-export-snapshot.json']
    unlisted = expected is _UNLISTED_EXPORT_DIAGNOSTIC
    if unlisted:
        availability_members = [member for member in archive.infolist() if member.filename == 'log-export-availability.json']
        if not snapshots or not availability_members:
            return 'verified-no-retained-export-checkpoint'
        if len(availability_members) != 1:
            return 'ambiguous-member'
        availability_member = availability_members[0]
    if len(snapshots) != 1:
        return 'ambiguous-snapshot-member' if snapshots else 'snapshot-member-not-found'
    documents = []
    for member in (availability_member, snapshots[0]):
        if member.file_size > MAX_AUDIT_RECEIPT_BYTES:
            return 'export-checkpoint-byte-budget-exceeded'
        try:
            with archive.open(member) as stream:
                raw = stream.read(member.file_size + 1)
        except ZIP_READ_ERRORS:
            return 'member-read-error'
        if len(raw) != member.file_size:
            return 'export-checkpoint-member-size-mismatch'
        try:
            document = evidence_json_loads(raw)
        except (ValueError, RecursionError):
            return 'export-checkpoint-invalid-json'
        if not isinstance(document, dict):
            return 'export-checkpoint-invalid-json'
        documents.append(document)
    availability, snapshot = documents
    transaction = ordinary_export_transaction_evidence(availability, dict(status='selected', selectedOccurrence=0), ())
    operation = transaction['operation']
    if not unlisted and (operation['state'] != 'reported-process-operation' or
            json.dumps(operation['reported'], sort_keys=True) != json.dumps(expected['operation'], sort_keys=True)):
        return 'export-checkpoint-operation-mismatch'
    boundary = ordinary_export_snapshot_boundary(transaction, snapshot, dict(selectionStatus='selected',
        selectedOccurrence=0, archiveAttemptContext=archive_attempt_context_record(snapshot),
        previousArchiveAttempt=previous_archive_attempt_record(snapshot), archiveAttemptTiming=archive_attempt_timing_record(snapshot)))
    bound = export_checkpoint_wall_lower_bound(availability, transaction, boundary)
    actual = _export_checkpoint_decision(boundary, bound)
    if unlisted:
        return ('retained-export-checkpoint-not-projected' if actual is not None else
                'verified-no-retained-export-checkpoint')
    if json.dumps(actual, sort_keys=True) != json.dumps(expected['stagedCheckpoint'], sort_keys=True):
        return 'export-checkpoint-projection-mismatch'
    for reported in reported_bounds:
        # The audit attaches a separate local terminal comparison after computing the bound.
        if isinstance(reported, dict):
            reported = {key: value for key, value in reported.items() if key != 'terminalComparison'}
        if json.dumps(bound, sort_keys=True) != json.dumps(reported, sort_keys=True):
            return 'export-checkpoint-bound-details-mismatch'
    if export_wall_query_outcome(transaction['windowsQuery']) != expected['windowsQueryOutcome']:
        return 'export-checkpoint-query-outcome-mismatch'
    return 'verified'


_UNLISTED_MOUSE_SAMPLES = object()


def verify_mouse_samples(summary, zip_paths, *, check_unlisted=False):
    from log_lane_audit import carrier_policy

    scope = ('Recomputes declared archive-wide connected XInput and Back+Y writer counts and bounded windows from retained '
             'root input-capture members. Older summaries without aggregate counts verify listed windows only. '
             'Full evidence mode checks for unlisted sample members across all inputs. '
             'Not physical presses, continuous holds or shortcut receipts.')
    checks, counts = defaultdict(list), Counter()
    for entry in summary['laneAuditDecisionSummary'].get('inputs', ()):
        mouse = entry.get('mouseShortcutEvidence', {})
        samples = mouse.get('sampleMemberWindows', {})
        sha = entry.get('archiveSha256')
        if 'backAndYSetSampleRowsByWriter' in mouse or 'evaluatedInputCaptureMembers' in mouse:
            if not isinstance(sha, str) or not sha:
                counts['invalid-mouse-sample-locator'] += 1
                continue
            checks[sha].append((None, None, mouse))
            continue
        listed = samples.get('members', ())
        if check_unlisted and not listed:
            if not isinstance(sha, str) or not sha:
                counts['invalid-mouse-sample-locator'] += 1
                continue
            checks[sha].append((None, None, _UNLISTED_MOUSE_SAMPLES))
        for row in listed:
            name, occurrence = row.get('file'), row.get('archiveEntryOccurrence')
            if (not isinstance(sha, str) or not sha or not isinstance(name, str) or '/' in name or '\\' in name or
                    carrier_policy(name)['lane'] != 'input-detail' or type(occurrence) is not int or occurrence < 0):
                counts['invalid-mouse-sample-locator'] += 1
                continue
            checks[sha].append((name, occurrence, row))
    return _verify_zip_checks(checks, counts, zip_paths, _verify_mouse_sample_member, 'no-listed-mouse-sample-members',
                              scope, verified_states=('verified-from-samples', 'verified-writer-unresolved',
                                  'verified-archive-sample-counts', 'verified-archive-writer-unresolved',
                                  'verified-no-retained-mouse-sample-members'))


def _verify_mouse_sample_member(archive, member, expected):
    from log_lane_audit import load_rows, mouse_default_chord_samples

    if member is None:
        return _verify_mouse_sample_archive(archive, expected)
    if member.file_size > 16 * 1024 * 1024:
        return 'mouse-sample-byte-budget-exceeded'
    try:
        raw = archive.read(member)
        writer, error = _read_mouse_manifest_writer(archive)
    except ZIP_READ_ERRORS:
        return 'member-read-error'
    if error:
        return error
    if len(raw) != member.file_size:
        return 'mouse-sample-member-size-mismatch'
    rows, _ = load_rows(raw, compact_quality=True) if writer is not None else ((), None)
    evidence = mouse_default_chord_samples(raw, rows, writer)
    actual = _mouse_sample_projection(member.filename, expected['archiveEntryOccurrence'], evidence)
    if json.dumps(actual, sort_keys=True) != json.dumps(expected, sort_keys=True):
        return 'mouse-sample-projection-mismatch'
    return 'verified-writer-unresolved' if writer is None else 'verified-from-samples'


def _mouse_sample_projection(name, occurrence, evidence):
    windows = evidence.get('lastSampledWindows', ())
    return dict(file=name, archiveEntryOccurrence=occurrence,
                state=evidence['state'], sampledWindows=evidence.get('sampledWindows'),
                windowsOmittedByAudit=evidence.get('sampledWindowsOmitted'),
                windowsOmittedFromSummary=max(0, len(windows) - 8), recentWindows=list(windows[-8:]))


def _verify_mouse_sample_archive(archive, expected):
    from log_lane_audit import (carrier_policy, load_rows, mouse_default_chord_samples,
                                mouse_sample_parse_counts, mouse_sample_parse_coverage)

    infos = [info for info in archive.infolist() if not info.is_dir() and '/' not in info.filename
             and '\\' not in info.filename and carrier_policy(info.filename)['lane'] == 'input-detail']
    if expected is _UNLISTED_MOUSE_SAMPLES:
        return ('retained-mouse-sample-members-not-projected' if infos else
                'verified-no-retained-mouse-sample-members')
    if (any(info.file_size > 16 * 1024 * 1024 for info in infos) or
            sum(info.file_size for info in infos) > 128 * 1024 * 1024):
        return 'mouse-sample-byte-budget-exceeded'
    windows, counts, connected, occurrences = [], Counter(), Counter(), Counter()
    parse_counts = Counter()
    verify_parse = 'sampleParseCoverage' in expected
    try:
        writer, error = _read_mouse_manifest_writer(archive)
        if error:
            return error
        for info in infos:
            raw = archive.read(info)
            if len(raw) != info.file_size:
                return 'mouse-sample-member-size-mismatch'
            rows, quality = load_rows(raw, compact_quality=True) if writer is not None or verify_parse else ((), None)
            if verify_parse:
                parse_counts.update(mouse_sample_parse_counts(quality))
            evidence = mouse_default_chord_samples(raw, rows, writer)
            counts.update(evidence.get('backAndYSetSamplesByWriter', {}))
            connected.update(evidence.get('connectedXinputSamplesByWriter', {}))
            name = info.filename
            if len(windows) < 4:
                windows.append(_mouse_sample_projection(name, occurrences[name], evidence))
            occurrences[name] += 1
    except ZIP_READ_ERRORS:
        return 'member-read-error'
    if (type(expected.get('evaluatedInputCaptureMembers')) is not int or
            expected['evaluatedInputCaptureMembers'] != len(infos) or
            json.dumps(expected.get('backAndYSetSampleRowsByWriter'), sort_keys=True) !=
            json.dumps(dict(counts), sort_keys=True)):
        return 'mouse-sample-aggregate-mismatch'
    if ('connectedXinputSampleRowsByWriter' in expected and
            json.dumps(expected['connectedXinputSampleRowsByWriter'], sort_keys=True) !=
            json.dumps(dict(connected), sort_keys=True)):
        return 'mouse-connected-sample-aggregate-mismatch'
    if verify_parse and json.dumps(expected['sampleParseCoverage'], sort_keys=True) != json.dumps(
            mouse_sample_parse_coverage(parse_counts, len(infos), len(infos)), sort_keys=True):
        return 'mouse-sample-parse-coverage-mismatch'
    view = expected.get('sampleMemberWindows')
    if (not isinstance(view, dict) or type(view.get('membersOmitted')) is not int or
            view['membersOmitted'] != len(infos) - len(windows) or
            json.dumps(windows, sort_keys=True) != json.dumps(view.get('members'), sort_keys=True)):
        return 'mouse-sample-projection-mismatch'
    return 'verified-archive-writer-unresolved' if writer is None else 'verified-archive-sample-counts'


def _read_mouse_manifest_writer(archive):
    writer, _pid, _capability, _route_capability, error, _operation = _read_mouse_manifest_context(archive)
    return writer, error


def _read_mouse_manifest_context(archive, *, native_identity=None, selected_fields=None, gate_read=None):
    from log_lane_audit import (AUDIT_MANIFEST_FIELDS, AUDIT_MANIFEST_NAME, MAX_AUDIT_RECEIPT_BYTES,
                                manifest_export_operation, manifest_operation_writer, mouse_shortcut_manifest_capability)

    from ai_log_reader import unique_export_member
    manifests = [item for item in archive.infolist() if item.filename == AUDIT_MANIFEST_NAME]
    if not unique_export_member(archive.infolist(),AUDIT_MANIFEST_NAME):
        if native_identity is not None:
            native_identity['state'] = 'ambiguous-manifest' if manifests else 'manifest-absent'
        return None, None, 'manifest-unavailable', 'manifest-unavailable', None, None
    member = manifests[0]
    if member.file_size > MAX_AUDIT_RECEIPT_BYTES:
        return None, None, None, None, 'mouse-manifest-byte-budget-exceeded', None
    raw = archive.read(member)
    if len(raw) != member.file_size:
        return None, None, None, None, 'mouse-manifest-member-size-mismatch', None
    text = raw.decode('utf-8-sig', errors='replace')
    if gate_read is not None and 'domainGateReadV1' in text:
        from ai_log_reader import gate_manifest_read
        marker,_ = gate_manifest_read([line.removesuffix('\r') for line in text.split('\n')])
        if marker:
            gate_read['manifest']=marker
    pairs = re.findall(r'^([\w.-]+)=(.*)$', text, re.M)
    counts = Counter(key for key, _ in pairs if key in AUDIT_MANIFEST_FIELDS)
    ambiguous = {key: count for key, count in counts.items() if count > 1}
    fields = {key: value.strip() for key, value in pairs if key not in ambiguous}
    if selected_fields is not None:
        selected_fields.update(fields)
    if native_identity is not None:
        if selected_fields is not None:
            from ai_log_reader import native_disk_scope
            lines = [line.removesuffix('\r') for line in raw.decode('utf-8-sig', errors='replace').split('\n')]
            native_identity['scopeState'] = native_disk_scope(lines)
        digest = fields.get('nativeSha256')
        if 'nativeSha256' in ambiguous:
            native_identity['state'] = 'ambiguous-native-sha256'
        elif digest is None:
            native_identity['state'] = 'native-sha256-not-reported'
        elif re.fullmatch(r'[0-9a-fA-F]{64}', digest) is None:
            native_identity['state'] = 'invalid-native-sha256'
        else:
            native_identity.update(state='reported', nativeSha256=digest.lower())
        version = fields.get('appVersion')
        if version is not None and re.fullmatch(r'[0-9]+(?:[.][0-9]+){1,3}', version) and len(version) <= 32:
            native_identity['appVersion'] = version
    status = 'selected-with-ambiguous-fields' if ambiguous else 'selected'
    selection = dict(status=status, selectedOccurrence=0, ambiguousFieldOccurrences=ambiguous)
    pid = fields.get('processId')
    capability = mouse_shortcut_manifest_capability(fields, selection)['state']
    route_capability = mouse_shortcut_manifest_capability(fields, selection, 'mouseLegacyRouteBlockedEvidenceVersion')['state']
    operation = manifest_export_operation(pairs, pid, status)
    return manifest_operation_writer(operation), pid, capability, route_capability, None, operation


def _read_mouse_append_failure_context(archive, writer, pid):
    from log_lane_audit import (MAX_AUDIT_RECEIPT_BYTES, mouse_shortcut_append_failure_context,
                                native_append_failure_evidence)

    matches = [info for info in archive.infolist() if info.filename == 'log-export-availability.json']
    selection = dict(status='absent' if not matches else 'ambiguous-duplicate', selectedOccurrence=None)
    availability = {}
    from ai_log_reader import unique_export_member
    if unique_export_member(archive.infolist(),'log-export-availability.json'):
        member = matches[0]
        if member.file_size > MAX_AUDIT_RECEIPT_BYTES:
            return None, 'mouse-availability-byte-budget-exceeded'
        raw = archive.read(member)
        if len(raw) != member.file_size:
            return None, 'mouse-availability-member-size-mismatch'
        try:
            availability = evidence_json_loads(raw)
        except (ValueError, RecursionError):
            selection['status'] = 'parse-failed'
        else:
            if isinstance(availability, dict):
                selection.update(status='selected', selectedOccurrence=0)
            else:
                selection['status'] = 'parse-failed'
    failure = native_append_failure_evidence(availability, selection, pid)
    return mouse_shortcut_append_failure_context(failure, writer)['state'], None


_UNLISTED_STEAM_GAME_LINK = object()
_UNCHECKED_STEAM_MANIFEST = object()


def _full_report_diagnostic_inputs(summary, report):
    from log_lane_audit import (_cross_archive_export_receipt_index, _mouse_shortcut_decision_evidence,
                                _ordinary_export_decision_evidence,
                                _renderer_delivery_decision_evidence, key_feedback_asset_decision_evidence,
                                key_feedback_output_decision_evidence, key_feedback_receipt_timing_evidence,
                                steam_game_link_decision_evidence)

    lane = summary['laneAuditDecisionSummary']
    internal_keys = {'steamManifestOperationToVerify', 'steamLegacyWithoutExportStartPartition',
                     'checkUnlistedKeyFeedbackAssets', 'checkUnlistedKeyFeedbackOutput', 'checkSteamBindingLifecycle',
                     'checkKeyFeedbackOutputContext', 'checkKeyFeedbackReceiptScan', 'checkKeyFeedbackReceiptTiming'}
    inputs = [{key: value for key, value in entry.items() if key not in internal_keys} for entry in lane['inputs']]
    cross_receipts = _cross_archive_export_receipt_index(report.get('crossArchiveOrdinaryExports'))
    for index, archive in enumerate(report['archives'][len(inputs):], start=len(inputs)):
        entry = dict(inputIndex=index, archiveSha256=archive['zipSha256'])
        files = archive.get('files', ())
        lifecycle_version = report.get('steamBindingLifecycleEvidenceVersion')
        game_link = steam_game_link_decision_evidence(files, archive.get('manifestExportOperation'),
            include_state_receipt=lifecycle_version in (3, 4, 5, 6, 7, 8, 9), include_pre_export_receipt=lifecycle_version in (5, 6, 7, 8, 9),
            include_state_receipt_timing=lifecycle_version in (6, 7, 8, 9), include_timed_receipt_index=lifecycle_version in (7, 8, 9),
            include_timed_receipt_states=lifecycle_version in (8, 9), include_timed_receipt_bindings=lifecycle_version == 9)
        if game_link is not None:
            entry['steamGameLinkEvidence'] = game_link
        asset_evidence = key_feedback_asset_decision_evidence(files)
        if asset_evidence is not None:
            entry['keyFeedbackAssetEvidenceV1'] = asset_evidence
        output_evidence = key_feedback_output_decision_evidence(files)
        if output_evidence is not None:
            entry['keyFeedbackOutputEvidenceV1'] = output_evidence
        scan = archive.get('commonEvidence', {}).get('keyFeedbackReceiptScanV1')
        if scan is not None:
            entry['keyFeedbackReceiptScanV1'] = scan
        timing = key_feedback_receipt_timing_evidence(files, archive.get('manifestExportOperation'))
        if timing is not None:
            entry['keyFeedbackReceiptTimingV1'] = timing
        mouse = _mouse_shortcut_decision_evidence(archive)
        if mouse is not None:
            entry['mouseShortcutEvidence'] = mouse
        version = report.get('ordinaryExportProjectionVersion')
        export = _ordinary_export_decision_evidence(archive, cross_receipts,
            include_timing=version in range(6, 12), compare_local_terminal=version in range(7, 12),
            include_deadline_wait=version in range(8, 12), include_deadline_output=version in range(9, 12),
            include_deadline_finalization=version in (10, 11), include_deadline_output_boundary=version == 11)
        if export is not None:
            entry['ordinaryExportEvidence'] = export
        renderer = _renderer_delivery_decision_evidence(archive.get('availabilityReceipt'))
        if renderer is not None:
            entry['rendererDiagnosticDeliveryEvidence'] = renderer
        inputs.append(entry)
    if type(report.get('keyFeedbackAssetEvidenceVersion')) is int and report['keyFeedbackAssetEvidenceVersion'] == 1:
        for entry in inputs:
            entry['checkUnlistedKeyFeedbackAssets'] = True
    output_version = report.get('keyFeedbackOutputEvidenceVersion')
    if type(output_version) is int and output_version in (1, 2):
        for entry in inputs:
            entry['checkUnlistedKeyFeedbackOutput'] = True
            entry['checkKeyFeedbackOutputContext'] = output_version == 2
    if type(report.get('keyFeedbackReceiptScanVersion')) is int and report['keyFeedbackReceiptScanVersion'] == 1:
        for entry in inputs:
            entry['checkKeyFeedbackReceiptScan'] = True
    if type(report.get('keyFeedbackReceiptTimingVersion')) is int and report['keyFeedbackReceiptTimingVersion'] == 1:
        for entry in inputs:
            entry['checkKeyFeedbackReceiptTiming'] = True
    lifecycle_version = report.get('steamBindingLifecycleEvidenceVersion')
    if type(lifecycle_version) is int and lifecycle_version in (1, 2, 3, 4, 5, 6, 7, 8, 9):
        for entry in inputs:
            entry['checkSteamBindingLifecycle'] = lifecycle_version
    check_all_manifests = ('steamGameLinkCrossArchiveObservationsV1' in lane or
                           'steamGameLinkLifecycleOverlapV1' in lane or
                           any('manifestExportOperation' in archive for archive in report['archives']))
    if check_all_manifests:
        for entry, archive in zip(inputs, report['archives']):
            entry['steamManifestOperationToVerify'] = archive.get('manifestExportOperation')
    if type(report.get('schemaVersion')) is int and report['schemaVersion'] == 6:
        for entry, archive in zip(inputs, report['archives']):
            # Early v6 reports contain the latest tick but predate the export-start partition.
            latest = (entry.get('steamGameLinkEvidence') or {}).get('latestObservedPublicationV1') or {}
            if ('exportStartRelation' in latest and not any('exportStartPartition' in
                    (item.get('steamGameLinkWriterEvidence') or {}).get('observationTickCoverageV1', {})
                    for item in archive.get('files', ()))):
                entry['steamLegacyWithoutExportStartPartition'] = True
    return {'laneAuditDecisionSummary': dict(lane, inputs=inputs)}


def _steam_window_refusal_cohort(publications, input_coverage, unchecked_inputs):
    from log_lane_audit import _STEAM_MISSING_STAGE_INDEX_LIMIT, _STEAM_WINDOW_REFUSAL_INDEX_LIMIT

    by_class, by_stage, copies_by_line = {}, {}, {}
    stage_export_relations = defaultdict(Counter)
    stage_rows, stage_missing, zips_by_evidence = Counter(), Counter(), Counter()
    stage_rejection_details = defaultdict(Counter)
    missing_indexed, missing_zips_per_line = Counter(), Counter()
    missing_first_zip, missing_shared_examples = {}, []
    for sha, view in publications.items():
        writer, index = view.pop('_windowRefusalIndex')
        for (marker, digest), evidence in view.pop('_missingStageLineIndex').items():
            missing_indexed[marker] += evidence['copies']
            key = (writer, marker, digest)
            missing_zips_per_line[key] += 1
            if missing_zips_per_line[key] == 1 and len(missing_shared_examples) < 8:
                missing_first_zip[key] = dict(archiveSha256=sha, **evidence)
            elif missing_zips_per_line[key] == 2 and len(missing_shared_examples) < 8:
                missing_shared_examples.append(dict(detailMarker=marker, rawLineSha256=digest,
                    writerPid=int(writer[0]), writerProcessCreation100ns=writer[1],
                    examples=[missing_first_zip.pop(key), dict(archiveSha256=sha, **evidence)]))
        stage_view = view['bindingStageAvailability']
        stage_counts = stage_view['rowsByClassification']
        stage_rows.update(stage_counts)
        stage_missing.update(stage_view['missingStageRowsByDetailMarker'])
        for reason, group in stage_view['rejectedStageEvidenceByClassification'].items():
            stage_rejection_details[reason].update(group['rowsByDetail'])
        refusals = stage_view['windowRefusalsByClassification']
        for classification, group in refusals.items():
            counts = by_class.setdefault(classification, dict(retainedRows=0, indexedRows=0, rowsOmitted=0,
                distinctWriterLineDigests=0, sharedWriterLineDigests=0))
            counts['retainedRows'] += group['rows']
            for stage, detail in group['byReportedStage'].items():
                tally = by_stage.setdefault(stage, dict(classification=classification, retainedRows=0, indexedRows=0,
                    rowsOmitted=0, distinctWriterLineDigests=0, sharedWriterLineDigests=0))
                tally['retainedRows'] += detail['rows']
                stage_export_relations[stage].update({relation: part['rows']
                    for relation, part in detail['byExportStartRelation'].items()})
        if stage_view['exportWriterRows']:
            state = ('qualified-window-refusal-observed' if refusals else
                     'qualified-stage-but-no-window-refusal-observed' if stage_counts.get('accepted') else
                     'only-missing-stage-rows' if stage_counts.get('not-reported') == stage_view['exportWriterRows'] else
                     'reported-stage-but-none-qualified')
            zips_by_evidence[state] += 1
        for (classification, digest), entry in index.items():
            by_class[classification]['indexedRows'] += entry['copies']
            by_stage[entry['firstRow']['bindingStageV1']]['indexedRows'] += entry['copies']
            copies_by_line.setdefault((writer, classification, digest), []).append(dict(archiveSha256=sha, **entry))
    examples = []
    shared = 0
    for (writer, classification, digest), copies in copies_by_line.items():
        counts = by_class[classification]
        stage_counts = by_stage[copies[0]['firstRow']['bindingStageV1']]
        counts['distinctWriterLineDigests'] += 1
        stage_counts['distinctWriterLineDigests'] += 1
        if len(copies) > 1:
            counts['sharedWriterLineDigests'] += 1
            stage_counts['sharedWriterLineDigests'] += 1
            shared += 1
            if len(examples) < 8:
                examples.append(dict(classification=classification, rawLineSha256=digest, writerPid=int(writer[0]),
                    writerProcessCreation100ns=writer[1], distinctZipCount=len(copies), examples=copies[:2]))
    for groups in (by_class, by_stage):
        for counts in groups.values():
            counts['rowsOmitted'] = counts['retainedRows'] - counts['indexedRows']
    coverage_counts = Counter()
    gaps = []
    for sha, coverage in input_coverage.items():
        coverage_counts.update(coverage)
        if coverage['zipsWithoutExactExportWriter']:
            zips_by_evidence['no-exact-export-writer'] += 1
        elif not publications.get(sha, {}).get('bindingStageAvailability', {}).get('exportWriterRows'):
            zips_by_evidence['no-retained-export-writer-rows'] += 1
        if any(coverage.values()):
            gaps.append(dict(archiveSha256=sha, **coverage))
    missing_distinct = Counter(marker for _, marker, _ in missing_zips_per_line)
    missing_shared = Counter(marker for (_, marker, _), zips in missing_zips_per_line.items() if zips > 1)
    missing_line_counts = {marker: dict(retainedRows=rows, indexedRows=missing_indexed[marker],
        rowsOmitted=rows-missing_indexed[marker], distinctWriterLineDigests=missing_distinct[marker],
        sharedWriterLineDigests=missing_shared[marker]) for marker, rows in stage_missing.items()}
    return dict(byClassification=by_class, byReportedStage=by_stage,
        retainedRowsByStageAndExportStartRelation=dict(stage_export_relations),
        distinctDigestLimitPerZip=_STEAM_WINDOW_REFUSAL_INDEX_LIMIT,
        uncheckedInputs=unchecked_inputs,
        verifiedZipCoverage=dict(checkedDistinctZips=len(input_coverage), **coverage_counts,
                                 gapExamples=gaps[:8], gapExamplesOmitted=max(0, len(gaps)-8)),
        bindingStageEvidence=dict(verifiedZipsByStrongestRetainedEvidence=dict(zips_by_evidence),
            exportWriterRowsByStageClassification=dict(stage_rows),
            missingStageRowsByDetailMarker=dict(stage_missing),
            rejectedStageRowsByClassificationAndDetail=dict(stage_rejection_details),
            missingStageLineOverlapV1=dict(byDetailMarker=missing_line_counts,
                distinctDigestLimitPerZip=_STEAM_MISSING_STAGE_INDEX_LIMIT,
                sharedExamples=missing_shared_examples,
                sharedExamplesOmitted=missing_shared.total()-len(missing_shared_examples),
                countState='lower-bound' if unchecked_inputs or gaps or any(v['rowsOmitted'] for v in missing_line_counts.values())
                           else 'complete-within-retained-scope',
                scope='Original lines including LF when present, grouped by exact export writer PID and birth. '
                      'Shared means the same digest was indexed in multiple distinct ZIPs, not independent observations.'),
            scope='One evidence category per verified ZIP. Row counts include cross-ZIP copies. '
                  'A rejected row can contribute to multiple detail counters. '
                  'Missing or unqualified stages are not evidence that a window check did or did not run.'),
        countState='lower-bound' if unchecked_inputs or gaps or any(v['rowsOmitted'] for v in by_class.values()) else
                   'complete-within-retained-scope',
        sharedExamples=examples, sharedExamplesOmitted=shared-len(examples),
        scope='Accepted stages in parsed root Native rows of verified distinct ZIPs, scoped to exact export-writer PID and birth. '
              'Coverage gaps are not window-refusal findings. Digests cover the original line span including LF when present. '
              'Export start relations compare each retained copy to its own ZIP manifest start tick, not file capture or live state. '
              'Counts are not independent attempts or failures.')


def verify_steam_game_link(summary, zip_paths, *, check_unlisted=False):
    checks, counts = defaultdict(list), Counter()
    pending_publications, publications = {}, {}
    verified_input_coverage = {}
    for entry in summary['laneAuditDecisionSummary'].get('inputs', ()):
        if not check_unlisted and not any(key in entry for key in (
                'steamGameLinkEvidence', 'keyFeedbackAssetEvidenceV1', 'keyFeedbackOutputEvidenceV1',
                'keyFeedbackReceiptScanV1', 'keyFeedbackReceiptTimingV1')):
            continue
        sha = entry.get('archiveSha256')
        if not isinstance(sha, str) or not sha:
            counts['invalid-game-link-reference'] += 1
            continue
        listed_output = entry.get('keyFeedbackOutputEvidenceV1')
        expected = (entry.get('steamGameLinkEvidence', _UNLISTED_STEAM_GAME_LINK),
                    entry.get('steamManifestOperationToVerify', _UNCHECKED_STEAM_MANIFEST),
                    entry.get('steamLegacyWithoutExportStartPartition') is True,
                    entry.get('keyFeedbackAssetEvidenceV1', None if entry.get('checkUnlistedKeyFeedbackAssets') is True
                              else _UNCHECKED_STEAM_MANIFEST),
                    entry.get('keyFeedbackOutputEvidenceV1', None if entry.get('checkUnlistedKeyFeedbackOutput') is True
                              else _UNCHECKED_STEAM_MANIFEST), entry.get('checkSteamBindingLifecycle'),
                    entry.get('checkKeyFeedbackOutputContext',
                              isinstance(listed_output, dict) and 'contextByWriterAndStageV1' in listed_output),
                    entry.get('keyFeedbackReceiptScanV1', None if entry.get('checkKeyFeedbackReceiptScan') is True
                              else _UNCHECKED_STEAM_MANIFEST),
                    entry.get('keyFeedbackReceiptTimingV1', None if entry.get('checkKeyFeedbackReceiptTiming') is True
                              else _UNCHECKED_STEAM_MANIFEST))
        checks[sha].append((None, None, expected))
    def verify(archive, member, expected):
        if not check_unlisted:
            return _verify_steam_game_link_archive(archive, member, expected)
        sha, evidence = expected
        return _verify_steam_game_link_archive(archive, member, evidence,
            publication_views=pending_publications.setdefault(sha, {}))

    def record_publications(sha):
        view = pending_publications.pop(sha, {})
        verified_input_coverage[sha] = view.pop('_windowRefusalCoverage')
        if view:
            publications[sha] = view

    if check_unlisted:
        for sha, rows in checks.items():
            checks[sha] = [(name, occurrence, (sha, expected)) for name, occurrence, expected in rows]
    expected_publication_inputs = len(checks) + counts['invalid-game-link-reference']
    result = _verify_zip_checks(checks, counts, zip_paths, verify,
        'no-listed-steam-game-link-evidence',
        'Recomputes writer counts, binding transitions, startup rejection coverage, and bounded row witnesses from retained root Native members. '
        'Recomputes selection read checkpoint counts and raw line locations for the exact export writer. '
        'Recomputes the latest observation and checks report manifest operations against the original ZIP, even without a Steam row. '
        'Also checks key-feedback asset and output evidence, search coverage, and receipt timing from root Native members when required or listed. '
        'In full evidence mode, also checks inputs without a Steam link block, including inputs omitted from display. '
        'Legacy verification does not attest a projection absent from that report format. '
        'Not a proof of live game identity, input, or a failed binding gate.',
        verified_states=('verified', 'verified-no-retained-steam-game-link-rows', 'verified-legacy-without-state-census',
                         'verified-legacy-without-export-start-partition'),
        on_archive_verified=record_publications if check_unlisted else None)
    if check_unlisted:
        result['windowRefusalLineCohortV1'] = _steam_window_refusal_cohort(publications, verified_input_coverage,
            expected_publication_inputs - len(verified_input_coverage))
        build_groups, identity_counts = {}, Counter()
        for view in publications.values():
            identity = view['reportedNativeIdentity']
            identity_counts[identity['state']] += 1
            if identity['state'] != 'reported':
                continue
            digest = identity['nativeSha256']
            group = build_groups.setdefault(digest, Counter())
            group[view['bindingStageAvailability']['state']] += 1
        result['reportedNativeStageCohortsV1'] = dict(archivesByIdentityState=dict(identity_counts),
            groups=[dict(nativeSha256=digest, archivesByStageAvailability=dict(counts))
                    for digest, counts in list(build_groups.items())[:8]], groupsOmitted=max(0, len(build_groups)-8),
            scope='Distinct verified ZIPs with retained Steam evidence; grouped by a unique digest reported in the original manifest. '
                  'Not a hash of a supplied EXE, a source binding, or a count of distinct failures.')
        result['publicationViewsV1'] = dict(examples=[dict(archiveSha256=sha, **view)
            for sha, view in list(publications.items())[:8]], examplesOmitted=max(0, len(publications)-8),
            scope='Qualified retained rows from the exact export writer. State receipts require explicit cause 1 or 3. '
                  'Binding-stage witnesses stay on their own rows; they are not carried forward. '
                  'A detail omission marker does not identify which fields were omitted. '
                  'A later startup-only observation does not by itself prove a newer state transition or a live failure.')
    return result


def _steam_timed_stage_view(maximum):
    if maximum is None:
        return None
    return dict(observedAtTick=str(maximum['tick']), rowsAtMaximumTick=maximum['rows'],
                classification=('one-raw-line-at-maximum-tick' if len(maximum['witnesses']) == 1 else
                                'multiple-raw-lines-at-maximum-tick'), witnesses=maximum['witnesses'])


def _steam_pre_export_window_context(stage, refusal, operation):
    context = dict(scope='Compares retained observation ticks within one export writer lifetime. '
                         'Does not link attempts, establish recovery, or reconstruct export-time state.')
    if operation is None:
        return dict(context, state='export-start-unavailable')
    if stage is None:
        return dict(context, state='no-timed-qualified-stage-before-export')
    if refusal is None:
        return dict(context, state='no-timed-qualified-window-refusal-before-export')
    gap = int(stage['observedAtTick']) - int(refusal['observedAtTick'])
    return dict(context, state='later-qualified-stage-observed' if gap else 'window-refusal-at-latest-stage-tick',
                observedTickGapMs=str(gap),
                windowRefusalAgeAtExportStartMs=str(int(operation['startedTickMs']) - int(refusal['observedAtTick'])))


def _verify_steam_game_link_archive(archive, _member, expected, *, publication_views=None):
    from log_lane_audit import (KEY_FEEDBACK_ASSET_UNAVAILABLE_EVENT, KEY_FEEDBACK_OUTPUT_FAILURE_EVENT,
                                NATIVE_DETAIL_ROOT_MEMBER, NATIVE_LOW_ROOT_MEMBER,
                                key_feedback_asset_decision_evidence, key_feedback_asset_member_evidence, load_rows,
                                key_feedback_output_decision_evidence, key_feedback_output_member_evidence,
                                key_feedback_receipt_scan_evidence, native_parse_coverage,
                                key_feedback_receipt_timing_evidence, key_feedback_receipt_timing_member,
                                steam_game_link_decision_evidence, steam_game_link_writer_evidence)

    (expected, expected_operation, legacy_without_partition, expected_assets, expected_output,
     check_lifecycle, check_output_context, expected_scan, expected_timing) = expected
    check_scan = expected_scan is not _UNCHECKED_STEAM_MANIFEST
    check_timing = expected_timing is not _UNCHECKED_STEAM_MANIFEST
    infos = [info for info in archive.infolist() if not info.is_dir() and
             (NATIVE_LOW_ROOT_MEMBER.fullmatch(info.filename) or NATIVE_DETAIL_ROOT_MEMBER.fullmatch(info.filename))]
    if (any(info.file_size > 16 * 1024 * 1024 for info in infos) or
            sum(info.file_size for info in infos) > 128 * 1024 * 1024):
        return 'game-link-byte-budget-exceeded'
    files, scanned, state_files, occurrences = [], [], [], Counter()
    timed_stages = {} if publication_views is not None else None
    native_identity = {} if publication_views is not None else None
    try:
        writer, _pid, _capability, _route_capability, error, operation = _read_mouse_manifest_context(
            archive, native_identity=native_identity)
        if error:
            return error
        if (expected_operation is not _UNCHECKED_STEAM_MANIFEST and
                json.dumps(operation, sort_keys=True) != json.dumps(expected_operation, sort_keys=True)):
            return 'steam-manifest-export-operation-mismatch'
        window_coverage = None
        if publication_views is not None:
            window_coverage = dict(zipsWithoutExactExportWriter=int(writer is None),
                                   invalidJsonOrUtf8Rows=0, nonObjectJsonRows=0)
            publication_views['_windowRefusalCoverage'] = window_coverage
        for info in infos:
            raw = archive.read(info)
            if len(raw) != info.file_size:
                return 'game-link-member-size-mismatch'
            rows, quality = load_rows(raw, compact_quality=True)
            if window_coverage is not None:
                errors = quality.get('errorDetailRetention', {})
                window_coverage['invalidJsonOrUtf8Rows'] += errors.get('invalidRowsObserved', 0)
                window_coverage['nonObjectJsonRows'] += errors.get('nonObjectLinesObserved', 0)
            name = info.filename
            member = dict(file=name, archiveEntryOccurrence=occurrences[name])
            occurrences[name] += 1
            if check_scan:
                scanned.append(dict(member, containerOnly=False, format='json-lines', quality=quality))
            if check_timing and operation is not None:
                timing = key_feedback_receipt_timing_member(raw,
                    (item for item in rows if item[1].get('event') == KEY_FEEDBACK_ASSET_UNAVAILABLE_EVENT),
                    (item for item in rows if item[1].get('event') == KEY_FEEDBACK_OUTPUT_FAILURE_EVENT),
                    writer, operation, member)
                if timing is not None:
                    files.append(dict(keyFeedbackReceiptTimingGroupsV1=timing))
            link_rows = [item for item in rows if item[1].get('event') == 'steam-game-link-state']
            view = steam_game_link_writer_evidence(raw, link_rows, writer, member, operation, timed_stages=timed_stages)
            if view is not None:
                files.append(dict(steamGameLinkWriterEvidence=view))
            if publication_views is not None:
                state_view = steam_game_link_writer_evidence(raw, (item for item in link_rows
                    if type(item[1].get('publicationCauseV1')) is int and item[1]['publicationCauseV1'] in (1, 3)),
                    writer, member, operation)
                if state_view is not None:
                    state_files.append(dict(steamGameLinkWriterEvidence=state_view))
            if check_scan or expected_assets is not _UNCHECKED_STEAM_MANIFEST:
                assets = key_feedback_asset_member_evidence(raw, (item for item in rows
                    if item[1].get('event') == KEY_FEEDBACK_ASSET_UNAVAILABLE_EVENT), writer, member)
                if assets is not None:
                    files.append(dict(keyFeedbackAssetEvidenceV1=assets))
            if check_scan or expected_output is not _UNCHECKED_STEAM_MANIFEST:
                output = key_feedback_output_member_evidence(raw, (item for item in rows
                    if item[1].get('event') == KEY_FEEDBACK_OUTPUT_FAILURE_EVENT), writer, member)
                if output is not None:
                    files.append(dict(keyFeedbackOutputEvidenceV1=output))
    except ZIP_READ_ERRORS:
        return 'member-read-error'
    if check_timing and json.dumps(expected_timing, sort_keys=True) != json.dumps(
            key_feedback_receipt_timing_evidence(files, operation), sort_keys=True):
        return 'key-feedback-receipt-timing-mismatch'
    if check_scan:
        names = [info.filename for info in infos]
        scan = key_feedback_receipt_scan_evidence(native_parse_coverage(names, scanned),
            native_parse_coverage(names, scanned, detail=True), files)
        if json.dumps(scan, sort_keys=True) != json.dumps(expected_scan, sort_keys=True):
            return 'key-feedback-receipt-scan-mismatch'
    if (expected_assets is not _UNCHECKED_STEAM_MANIFEST and json.dumps(expected_assets, sort_keys=True) !=
            json.dumps(key_feedback_asset_decision_evidence(files), sort_keys=True)):
        return 'key-feedback-asset-projection-mismatch'
    if (expected_output is not _UNCHECKED_STEAM_MANIFEST and json.dumps(expected_output, sort_keys=True) !=
            json.dumps(key_feedback_output_decision_evidence(files, include_context=check_output_context), sort_keys=True)):
        return 'key-feedback-output-projection-mismatch'
    expected_receipt = expected.get('latestObservedStateReceiptV1') if isinstance(expected, dict) else None
    expected_index = expected_receipt.get('timedRowIndexV1') if isinstance(expected_receipt, dict) else None
    actual = steam_game_link_decision_evidence(files, operation, include_state_receipt=check_lifecycle in (3, 4, 5, 6, 7, 8, 9) or
        expected_receipt is not None, include_pre_export_receipt=check_lifecycle in (5, 6, 7, 8, 9) or
        isinstance(expected_receipt, dict) and 'latestStrictlyBeforeExport' in expected_receipt,
        include_state_receipt_timing=check_lifecycle in (6, 7, 8, 9) or
        isinstance(expected_receipt, dict) and 'timingCoverageV1' in expected_receipt,
        include_timed_receipt_index=check_lifecycle in (7, 8, 9) or
        isinstance(expected_receipt, dict) and 'timedRowIndexV1' in expected_receipt,
        include_timed_receipt_states=check_lifecycle in (8, 9) or isinstance(expected_index, dict) and
        any(isinstance(row, dict) and 'state' in row for row in expected_index.get('rows', ())),
        include_timed_receipt_bindings=check_lifecycle == 9 or isinstance(expected_index, dict) and
        any(isinstance(row, dict) and 'reportedBinding' in row for row in expected_index.get('rows', ())))
    if publication_views is not None and actual is not None:
        state_receipts = steam_game_link_decision_evidence(state_files, operation) or {}
        max_stage = timed_stages.get('maximum')
        export_rows = actual['rowsByWriter'].get('export-writer', 0)
        stage_counts = timed_stages.get('counts', {})
        stage_state = ('timed-qualified-stage-observed' if max_stage else
                       'qualified-stage-without-usable-tick' if stage_counts.get('accepted') else
                       'no-qualified-stage-reported' if any(key != 'not-reported' and value for key, value in stage_counts.items()) else
                       'stage-not-reported' if export_rows else 'no-retained-export-writer-rows')
        stage_view = dict(state=stage_state, exportWriterRows=export_rows,
            rowsByClassification=dict(stage_counts),
            missingStageRowsByDetailMarker=dict(timed_stages.get('missingStageDetailCounts', {})),
            rejectedStageEvidenceByClassification=timed_stages.get('rejectedStages', {}),
            windowRefusalsByClassification=timed_stages.get('windowRefusals', {}),
            latestQualifiedStage=_steam_timed_stage_view(max_stage),
            latestQualifiedStageBeforeExport=_steam_timed_stage_view(timed_stages.get('maximumBeforeExport')),
            latestWindowRefusalBeforeExport=_steam_timed_stage_view(timed_stages.get('maximumWindowRefusalBeforeExport')))
        stage_view['preExportWindowRefusalContext'] = _steam_pre_export_window_context(
            stage_view['latestQualifiedStageBeforeExport'], stage_view['latestWindowRefusalBeforeExport'], operation)
        publication_views.update(latestObservation=actual.get('latestObservedPublicationV1'),
                                 latestStateReceipt=state_receipts.get('latestObservedPublicationV1'),
                                 bindingStageAvailability=stage_view, reportedNativeIdentity=native_identity,
                                 _missingStageLineIndex=timed_stages.get('missingStageLineIndex', {}),
                                 _windowRefusalIndex=(writer, timed_stages.get('windowRefusalLineIndex', {})))
    if expected is _UNLISTED_STEAM_GAME_LINK:
        return ('verified-no-retained-steam-game-link-rows' if actual is None else
                'retained-steam-game-link-evidence-not-projected')
    if actual is None or not isinstance(expected, dict):
        return 'steam-game-link-projection-mismatch'
    checkpoint_key = 'selectionReadCoverageV1'
    if checkpoint_key in actual and checkpoint_key not in expected:
        return 'retained-steam-selection-read-coverage-not-projected'
    if checkpoint_key in expected and (checkpoint_key not in actual or
            json.dumps(actual[checkpoint_key], sort_keys=True) != json.dumps(expected[checkpoint_key], sort_keys=True)):
        return 'steam-selection-read-coverage-mismatch'
    state = 'verified'
    if check_lifecycle not in (2, 3, 4, 5, 6, 7, 8, 9) and 'bindingLifecycleAcrossMembersV1' not in expected:
        actual.pop('bindingLifecycleAcrossMembersV1', None)
    if not check_lifecycle and not any('bindingLifecycleCoverageV1' in member for member in expected.get('members', ())):
        for member in actual.get('members', ()):
            member.pop('bindingLifecycleCoverageV1', None)
    if 'bindingStateCensusV1' not in expected:
        actual.pop('bindingStateCensusV1', None)
        state = 'verified-legacy-without-state-census'
    if legacy_without_partition:
        relation = (actual.get('latestObservedPublicationV1') or {}).get('exportStartRelation') or {}
        partition = relation.get('retainedObservationPartition')
        before = (partition or {}).get('latestStrictlyBeforeStart') or {}
        has_checkpoint = any('bindingSelectionReadCheckpointV1' in row or 'bindingSelectionReadRejectionV1' in row
                             for row in before.get('witnesses', ()))
        if partition is not None and not has_checkpoint:
            del relation['retainedObservationPartition']
            state = 'verified-legacy-without-export-start-partition'
    return (state if json.dumps(actual, sort_keys=True) == json.dumps(expected, sort_keys=True)
            else 'steam-game-link-projection-mismatch')


def verify_mouse_stages(summary, zip_paths, *, check_unlisted_route=False, check_unlisted_stages=False):
    scope = ('Recomputes listed mouse shortcut stage coverage from retained root Native members and rotations. '
             'Also rebuilds declared manifest and append-failure context, cycle/reset receipt totals, listed attempts '
             'and same-writer Back+Y timing associations. Full evidence mode scans for omitted stage and legacy route evidence. '
             'Timing proximity does not establish physical presses, continuous holds or causation.')
    checks, counts = defaultdict(list), Counter()
    for entry in summary['laneAuditDecisionSummary'].get('inputs', ()):
        mouse = entry.get('mouseShortcutEvidence', {})
        if not isinstance(mouse, dict):
            counts['invalid-mouse-stage-reference'] += 1
            continue
        if not any(key in mouse for key in ('stageCoverage', 'desktopInputPendingV1')) and not (
                check_unlisted_route or check_unlisted_stages):
            continue
        sha = entry.get('archiveSha256')
        if (not isinstance(sha, str) or not sha or
                ('stageCoverage' in mouse and not isinstance(mouse['stageCoverage'], dict))):
            counts['invalid-mouse-stage-reference'] += 1
            continue
        checks[sha].append((None, None, mouse))
    def verify(archive, member, expected):
        return _verify_mouse_stage_archive(archive, member, expected, check_unlisted_route=check_unlisted_route,
                                           check_unlisted_stages=check_unlisted_stages)

    return _verify_zip_checks(checks, counts, zip_paths, verify, 'no-listed-mouse-stage-coverage', scope,
                              verified_states=('verified', 'verified-no-retained-mouse-route-evidence'))


def _verify_mouse_stage_archive(archive, _member, expected, *, check_unlisted_route=False,
                                check_unlisted_stages=False):
    from log_lane_audit import (MOUSE_LEGACY_HOLD_RESET_EVENT, MOUSE_LEGACY_ROUTE_BLOCKED_EVENT,
                                MouseModeReturnLinks, MouseShortcutSubmitLinks,
                                NATIVE_DETAIL_ROOT_MEMBER, NATIVE_LOW_ROOT_MEMBER,
                                _native_low_row_spans, _native_low_writer_bucket,
                                _mouse_shortcut_decision_evidence, _mouse_shortcut_stage_coverage,
                                carrier_policy, link_mouse_cycle_sample_timing, load_rows, mouse_default_chord_samples,
                                mouse_legacy_hold_reset_evidence, mouse_legacy_route_blocked_evidence,
                                mouse_legacy_route_blocked_summary, mouse_mode_context_freshness, mouse_reset_sample_timing,
                                mouse_desktop_input_pending_summary, mouse_mode_context_projection,
                                mouse_mode_context_witness, mouse_mode_cycle_evidence,
                                mouse_mode_receipt_coverage, mouse_shortcut_receipt_row_coverage,
                                native_parse_coverage)

    infos = [info for info in archive.infolist() if not info.is_dir() and
             (NATIVE_LOW_ROOT_MEMBER.fullmatch(info.filename) or NATIVE_DETAIL_ROOT_MEMBER.fullmatch(info.filename))]
    if (any(info.file_size > 16 * 1024 * 1024 for info in infos) or
            sum(info.file_size for info in infos) > 128 * 1024 * 1024):
        return 'mouse-stage-byte-budget-exceeded'
    stages = ('mouse-mode-shortcut-submit', 'mouse-mode-shortcut-cancel', 'mouse-mode-cycle-result')
    files, occurrences = [], Counter()
    links = MouseShortcutSubmitLinks() if any(key in expected for key in (
        'indexedAttempts', 'offCycleReturns', 'offCycleContext')) else None
    return_links = MouseModeReturnLinks() if 'offCycleContext' in expected else None
    check_pending = 'desktopInputPendingV1' in expected
    try:
        writer, pid, capability, route_capability, error, _operation = _read_mouse_manifest_context(archive)
        if error:
            return error
        if expected.get('manifestCapabilityState', capability) != capability:
            return 'mouse-manifest-capability-mismatch'
        if expected.get('legacyRouteBlockedManifestCapabilityState', route_capability) != route_capability:
            return 'mouse-legacy-route-manifest-capability-mismatch'
        if (check_unlisted_route and 'legacyRouteBlockedManifestCapabilityState' not in expected and
                route_capability in ('declared', 'ambiguous-field', 'unrecognized-version')):
            return 'mouse-legacy-route-manifest-capability-not-projected'
        if 'appendFailureContextState' in expected:
            failure_context, error = _read_mouse_append_failure_context(archive, writer, pid)
            if error:
                return error
            if expected['appendFailureContextState'] != failure_context:
                return 'mouse-append-failure-context-mismatch'
        for info in infos:
            raw = archive.read(info)
            if len(raw) != info.file_size:
                return 'mouse-stage-member-size-mismatch'
            rows, quality = load_rows(raw, compact_quality=True)
            events = defaultdict(list)
            for line, row in rows:
                event = row.get('event')
                if event in (*stages, MOUSE_LEGACY_HOLD_RESET_EVENT, MOUSE_LEGACY_ROUTE_BLOCKED_EVENT, 'mouse-mode-context'):
                    events[event].append((line, row))
            if check_unlisted_stages and 'stageCoverage' not in expected and any(events.get(event) for event in stages):
                return 'retained-mouse-stage-evidence-not-projected'
            name = info.filename
            member = dict(file=name, archiveEntryOccurrence=occurrences[name], containerOnly=False,
                          format='json-lines', quality=quality)
            if links is not None:
                links.observe(raw, events[stages[0]], member, writer)
                links.observe_cancellations(raw, events[stages[1]], member, writer)
                links.observe_cycles(raw, events[stages[2]], member, writer)
            if return_links is not None or check_pending:
                pending_first = pending_last = None
                pending_rows = pending_bytes = 0
                for line, row, start, end in _native_low_row_spans(raw, events['mouse-mode-context']):
                    if _native_low_writer_bucket(row, writer) != 'export-writer':
                        continue
                    sample = mouse_mode_context_projection(row, mouse_mode_context_freshness(row))
                    if return_links is not None:
                        return_links.observe(row, sample, member, raw, line, start, end)
                    if check_pending and sample['readback'] == 'fresh-policy-receipt-desktop-input-pending':
                        located = line, start, end, sample
                        if pending_first is None:
                            pending_first = located
                        pending_last = located
                        pending_rows += 1
                        pending_bytes += end - start
                if pending_first is not None:
                    member['mouseModeContextEvidence'] = dict(exportWriterDesktopInputPendingV1=dict(
                        rows=pending_rows, bytes=pending_bytes,
                        first=mouse_mode_context_witness(raw, pending_first),
                        last=mouse_mode_context_witness(raw, pending_last)))
            member['mouseShortcutReceiptRowCoverage'] = mouse_shortcut_receipt_row_coverage(raw, events, writer)
            if cycles := mouse_mode_cycle_evidence(raw, events[stages[2]], writer):
                member['mouseModeCycleEvidence'] = cycles
            if resets := mouse_legacy_hold_reset_evidence(raw, events[MOUSE_LEGACY_HOLD_RESET_EVENT], writer):
                member['mouseLegacyHoldResetEvidence'] = resets
            if blocked := mouse_legacy_route_blocked_evidence(raw, events[MOUSE_LEGACY_ROUTE_BLOCKED_EVENT], writer):
                member['mouseLegacyRouteBlockedEvidence'] = blocked
            files.append(member)
            occurrences[name] += 1
    except ZIP_READ_ERRORS:
        return 'member-read-error'
    if 'legacyRouteBlocked' in expected or check_unlisted_route:
        route = mouse_legacy_route_blocked_summary(files)
        if 'legacyRouteBlocked' in expected:
            if json.dumps(route, sort_keys=True) != json.dumps(expected['legacyRouteBlocked'], sort_keys=True):
                return 'mouse-legacy-route-blocked-mismatch'
        elif route is not None:
            return 'retained-mouse-legacy-route-evidence-not-projected'
    if check_pending and json.dumps(mouse_desktop_input_pending_summary(files), sort_keys=True) != json.dumps(
            expected['desktopInputPendingV1'], sort_keys=True):
        return 'mouse-desktop-input-pending-mismatch'
    if 'stageCoverage' not in expected:
        return ('verified' if check_pending or 'legacyRouteBlocked' in expected or 'legacyRouteBlockedManifestCapabilityState' in expected
                else 'verified-no-retained-mouse-route-evidence')
    names = [info.filename for info in infos]
    receipts = mouse_mode_receipt_coverage(files, writer, native_parse_coverage(names, files),
                                          native_parse_coverage(names, files, detail=True))
    actual = _mouse_shortcut_stage_coverage(receipts, receipts['shortcutEvidenceOverview'])
    if json.dumps(actual, sort_keys=True) != json.dumps(expected['stageCoverage'], sort_keys=True):
        return 'mouse-stage-projection-mismatch'
    projected = _mouse_shortcut_decision_evidence({'commonEvidence': {'mouseModeReceiptCoverage': receipts}})
    for key in ('receiptCoverageState', 'nativeReceiptParseCoverage', 'exportWriterExplicitReceiptRows',
                'legacyHoldReset', 'legacyHoldResetWitnesses'):
        if key in expected and json.dumps(projected.get(key), sort_keys=True) != json.dumps(expected[key], sort_keys=True):
            return 'mouse-receipt-overview-mismatch'
    attempts = links.submission_summary(writer, return_links=return_links) if links is not None else None
    timeline = attempts['recentUniqueSubmissionTimeline']['rows'] if attempts is not None else ()
    reset_timing = 'legacyHoldResetSampleTiming' in expected
    if reset_timing or any(row['exampleSubmission']['route'] == 'legacy-default-hold' for row in timeline):
        sample_infos = [info for info in archive.infolist() if not info.is_dir() and '/' not in info.filename
                        and '\\' not in info.filename and carrier_policy(info.filename)['lane'] == 'input-detail']
        if (any(info.file_size > 16 * 1024 * 1024 for info in sample_infos) or
                sum(info.file_size for info in sample_infos) > 128 * 1024 * 1024):
            return 'mouse-attempt-sample-byte-budget-exceeded'
        samples, sample_occurrences = [], Counter()
        try:
            for info in sample_infos:
                raw = archive.read(info)
                if len(raw) != info.file_size:
                    return 'mouse-sample-member-size-mismatch'
                rows, _ = load_rows(raw, compact_quality=True)
                name = info.filename
                samples.append(dict(file=name, archiveEntryOccurrence=sample_occurrences[name],
                                    mouseDefaultChordSampleEvidence=mouse_default_chord_samples(raw, rows, writer)))
                sample_occurrences[name] += 1
        except ZIP_READ_ERRORS:
            return 'member-read-error'
        if reset_timing:
            groups = projected.get('legacyHoldResetWitnesses', {}).get('groups')
            if not groups or json.dumps(mouse_reset_sample_timing(groups, samples, receipts['reportedExportWriter']),
                    sort_keys=True) != json.dumps(expected['legacyHoldResetSampleTiming'], sort_keys=True):
                return 'mouse-reset-sample-timing-mismatch'
        if attempts is not None:
            link_mouse_cycle_sample_timing(samples, attempts)
    if attempts is not None:
        projected = _mouse_shortcut_decision_evidence({'commonEvidence': {
            'mouseModeReceiptCoverage': receipts, 'mouseShortcutSubmissionCoverage': attempts}})
        if ('offCycleReturns' in expected and json.dumps(projected.get('offCycleReturns'), sort_keys=True) !=
                json.dumps(expected['offCycleReturns'], sort_keys=True)):
            return 'mouse-off-cycle-return-mismatch'
        if ('offCycleContext' in expected and json.dumps(projected.get('offCycleContext'), sort_keys=True) !=
                json.dumps(expected['offCycleContext'], sort_keys=True)):
            return 'mouse-off-cycle-context-mismatch'
        if ('indexedAttempts' in expected and json.dumps(projected['indexedAttempts'], sort_keys=True) !=
                json.dumps(expected['indexedAttempts'], sort_keys=True)):
            return 'mouse-attempt-index-mismatch'
    return 'verified'


def verify_controller_veto_copies(report, zip_paths):
    """Rebuild XML signatures even for events beyond the example budget."""
    from ai_log_reader import MAX_MEMBERS
    from log_lane_audit import (PNP_VETO_EXPORT, GAME_TARGET_EXPORT, MAX_AUDIT_RECEIPT_BYTES, controller_veto_context,
                                controller_veto_copy_cohort, veto_game_target, NATIVE_LOW_ROOT_MEMBER,
                                SLEEP_FACTS_ROOT_MEMBER, load_rows)
    version = report.get('controllerVetoProjectionVersion')
    full = type(version) is int and version in (1,2,3,4,5)
    scope = ('Retained Kernel-PnP 225 XML, writer, clock and candidate terminal projections; not event causality.'
             if full else 'Listed Kernel-PnP 225 XML signatures only; no terminal verification.')
    counts, checks = Counter(), defaultdict(list)
    if 'controllerVetoProjectionVersion' in report and not full:
        return dict(state='incomplete-or-mismatch',countsByState={'unsupported-controller-veto-version':1},scope=scope)
    cohort = report['laneAuditDecisionSummary'].get('controllerVetoCopiesV1')
    archives = report['archives']
    expected = controller_veto_copy_cohort(archives)
    if json.dumps(expected,sort_keys=True) != json.dumps(cohort,sort_keys=True):
        counts['controller-veto-copy-summary-mismatch'] += 1
    if (not full and expected is None and cohort is None and not any(
            'retainedXmlIndexV1' in a.get('commonEvidence',{}).get('controllerVetoContextV1',{}) for a in archives)):
        return dict(state='no-listed-veto-copy-cohort', countsByState={}, scope=scope)
    for item in archives:
        if item.get('memberReadCoverageComplete') is not True or item.get('crcFirstBadEntry') is not None:
            if full:
                counts['controller-veto-incomplete-archive'] += 1
            continue
        sha = item.get('zipSha256')
        if not isinstance(sha,str) or not re.fullmatch('[0-9a-f]{64}',sha):
            counts['invalid-controller-veto-archive-sha'] += 1
            continue
        context = item.get('commonEvidence',{}).get('controllerVetoContextV1')
        index = context if full else (context or {}).get('retainedXmlIndexV1')
        if checks[sha]:
            if json.dumps(index,sort_keys=True) != json.dumps(checks[sha][0][2],sort_keys=True):
                counts['controller-veto-same-archive-conflict'] += 1
        else:
            checks[sha].append((None,None,index))

    def verify(archive, _member, index):
        infos = archive.infolist()
        if len(infos) > MAX_MEMBERS:
            return 'controller-veto-member-limit'
        def metadata(name):
            entries = [m for m in infos if m.filename == name]
            if not entries:
                return None,'missing'
            if len(entries) != 1:
                return None,'ambiguous-repeated-entry'
            if entries[0].file_size > MAX_AUDIT_RECEIPT_BYTES:
                return None,'parse-byte-budget-exceeded'
            try:
                document = evidence_json_loads(archive.read(entries[0]))
            except (ValueError, RecursionError):
                return None,'parse-failed'
            return (document,'selected') if isinstance(document,dict) else (None,'parse-failed')
        document, status = metadata(PNP_VETO_EXPORT)
        actual = None
        if status != 'missing':
            fields = {}
            writer,_,_,_,error,operation = _read_mouse_manifest_context(archive,selected_fields=fields)
            if error:
                return 'controller-veto-manifest-read-failed'
            members, target, image, target_snapshot = [], None, None, None
            if full and document is not None:
                target_snapshot = metadata(GAME_TARGET_EXPORT)[0]
                target, image = veto_game_target(target_snapshot)
                occurrences = Counter()
                budget = 64 * 1024 * 1024
                for info in infos:
                    name = info.filename
                    if not (NATIVE_LOW_ROOT_MEMBER.fullmatch(name) or SLEEP_FACTS_ROOT_MEMBER.fullmatch(name)):
                        continue
                    budget -= info.file_size
                    if budget < 0:
                        return 'controller-veto-replay-byte-limit'
                    rows,_ = load_rows(archive.read(info),compact_quality=True)
                    members.append((name,rows,dict(archiveEntryOccurrence=occurrences[name])))
                    occurrences[name] += 1
            projection = controller_veto_context(document,dict(status=status),members,writer,
                                                 fields.get('timeZoneBiasMinutes'),target,image,export_operation=operation,
                                                 include_window_relation=version in (2,3,4,5),include_stop=version in (3,4,5),
                                                 include_pid_groups=version in (4,5),
                                                 target_snapshot=target_snapshot if version==5 else None)
            actual = projection if full else projection.get('retainedXmlIndexV1')
        if json.dumps(index,sort_keys=True) != json.dumps(actual,sort_keys=True):
            if full:
                return 'controller-veto-context-mismatch'
            return 'controller-veto-xml-index-mismatch'
        if actual is None or (full and 'retainedXmlIndexV1' not in actual):
            return 'no-qualified-index'
        return 'verified'

    return _verify_zip_checks(checks,counts,zip_paths,verify,'no-listed-veto-copy-cohort',scope,
                              verified_states=('verified','no-qualified-index'))


def verify_monitor_writer(report, zip_paths):
    from ai_log_reader import MAX_MEMBERS, checked_zip_member_bytes, monitor_file_window
    from log_lane_audit import (AUDIT_MANIFEST_NAME, MAX_AUDIT_RECEIPT_BYTES, export_operation_record,
                                MonitorStaging, load_rows, monitor_buffer_evidence, monitor_tail_separator_evidence, monitor_file_operations)
    scope = 'Recheck monitor file operations, buffer receipt and LF/suffix candidates in the original ZIP; not durability or writer attribution.'
    if 'monitorWriterReplayVersion' not in report:
        return dict(state='not-versioned', countsByState={}, scope=scope)
    version = report['monitorWriterReplayVersion']
    if type(version) is not int or version not in (1,2,3):
        return dict(state='incomplete-or-mismatch',countsByState={'unsupported-monitor-writer-version':1},scope=scope)
    checks, counts = {}, Counter()
    displayed = {a.get('zipSha256') for a in report['archives'][:16] if isinstance(a.get('zipSha256'),str)}
    receipts = {}
    for item in report['archives']:
        sha = item.get('zipSha256')
        if (not isinstance(sha,str) or not re.fullmatch('[0-9a-f]{64}',sha) or
                item.get('memberReadCoverageComplete') is not True or item.get('crcFirstBadEntry') is not None):
            counts['monitor-writer-unqualified-input'] += 1
            continue
        common = item['commonEvidence']
        expected = {key:common[key] for key in ('monitorBufferEvidenceV1','monitorTailSeparatorEvidence') if key in common}
        if 'monitorFileOperationsV1' in common:
            expected['monitorFileOperationsV1'] = common['monitorFileOperationsV1']
        if version >= 2 and 'monitorStagingV1' in common:
            expected['monitorStagingV1'] = common['monitorStagingV1']
        pending = [(None,None,(sha,json.dumps(expected,sort_keys=True)))]
        if sha in checks and checks[sha] != pending:
            counts['monitor-writer-same-archive-conflict'] += 1
        checks[sha] = pending

    def verify(archive, _member, payload):
        sha, expected = payload
        if len(archive.infolist()) > MAX_MEMBERS:
            return 'monitor-writer-member-limit'
        from ai_log_reader import unique_export_member
        names = archive.namelist()
        availability = {}
        name = 'log-export-availability.json'
        ambiguous=names.count(name)==1 and not unique_export_member(archive.infolist(),name)
        if names.count(name) == 1 and not ambiguous:
            info = archive.getinfo(name)
            if info.file_size <= MAX_AUDIT_RECEIPT_BYTES:
                data = checked_zip_member_bytes(info,archive.read(info))
                try:
                    doc = evidence_json_loads(data)
                except (ValueError,RecursionError):
                    doc = None
                if isinstance(doc,dict):
                    availability = doc
        detail = availability.get('monitorDetail')
        actual = {}
        if ambiguous:
            actual['monitorBufferEvidenceV1']=dict(state='export-operation-unverified',
                durableDeliveryProven=False,receiptPresence='unknown')
        writer = None
        has_buffer = isinstance(detail,dict) and 'bufferEvidenceV1' in detail
        has_files = version >= 3 and isinstance(detail,dict) and 'fileFailureEvidence' in detail
        if has_buffer or has_files:
            writer, _, _, _, error, operation = _read_mouse_manifest_context(archive)
            if error:
                return 'monitor-writer-manifest-read-failed'
            folded = Counter(n.casefold() for n in names)
            if folded[name] != 1 or folded[AUDIT_MANIFEST_NAME.casefold()] != 1:
                operation = None
        if has_files:
            actual['monitorFileOperationsV1'] = monitor_file_operations(detail,operation,export_operation_record(availability))
        if has_buffer:
            actual['monitorBufferEvidenceV1'] = monitor_buffer_evidence(
                detail['bufferEvidenceV1'],operation,export_operation_record(availability))
        staging = MonitorStaging(names,detail)
        inspect_rows = version >= 2 and staging.result(actual.get('monitorBufferEvidenceV1',{})) is not None
        has_separator = isinstance(detail,dict) and 'tailSeparatorEvidence' in detail
        if has_separator or inspect_rows:
            warnings, members = [], {}
            receipt = detail.get('tailSeparatorEvidence')
            if inspect_rows or (isinstance(receipt,dict) and receipt.get('accepted')):
                # Offset witnesses follow ZIP traversal order, not active/rotation order.
                occurrences = Counter(names)
                for info in archive.infolist():
                    candidate = info.filename
                    if candidate not in ('monitor-detail.log','monitor-detail.log.1') or occurrences[candidate] != 1:
                        continue
                    if info.file_size > 16 * 1024 * 1024:
                        return 'monitor-writer-byte-budget-exceeded'
                    data = checked_zip_member_bytes(info,archive.read(info))
                    members[candidate] = data
                    rows, quality = load_rows(data,compact_quality=True,retain_rows=inspect_rows)
                    if inspect_rows:
                        staging.observe(candidate,rows,writer)
                    if quality.get('invalidLineByteEvidence'):
                        warnings.append(dict(file=candidate,invalidLineByteEvidence=quality['invalidLineByteEvidence']))
            if inspect_rows:
                actual['monitorStagingV1'] = staging.result(actual['monitorBufferEvidenceV1'])
            if has_separator:
                actual['monitorTailSeparatorEvidence'] = monitor_tail_separator_evidence(
                    availability,names,warnings,read_member=members.__getitem__)
        if json.dumps(actual,sort_keys=True) != expected:
            return 'monitor-writer-mismatch'
        ops = actual.get('monitorFileOperationsV1',{})
        if sha in displayed and ops.get('status') == 'reported':
            receipts[sha] = operation,ops
        return 'verified'

    result = _verify_zip_checks(checks,counts,zip_paths,verify,'no-audited-zip-inputs',scope)
    if result['state'] == 'verified' and receipts:
        # Replay order follows the summary, not ZIP argument order or filenames.
        previous, indices, windows = {}, {}, []
        for index, item in enumerate(report['archives'][:16]):
            sha = item['zipSha256']
            if sha not in receipts:
                continue
            op, ops = receipts[sha]
            writer = op['writerPid'],op['writerProcessCreation100ns']
            window = monitor_file_window(ops,int(op['ordinal']),int(op['startedTickMs']),writer,previous)
            if window['comparison'] == 'later':
                window['previousInputIndex'] = indices[writer]
            if window['comparison'] in ('later','initial'):
                indices[writer] = index
            windows.append(dict(window,inputIndex=index,archiveSha256=sha))
        result['fileWindowsV1'] = windows
    return result


def _capture_rotation_endpoint(name,data,rows,quality,writer):
    from ai_log_reader import NEPTUNE_CAPTURE_FILES, _reported_writer_bucket
    if not rows:
        return None
    # load_rows omits blank and invalid lines. Never substitute the first
    # or last parseable object for a missing physical endpoint.
    previous=name==NEPTUNE_CAPTURE_FILES[0]
    number,row=rows[-1 if previous else 0]
    if number!=(quality['lineCount'] if previous else 1):
        return None
    if _reported_writer_bucket(row.get('writerPid'),row.get('writerProcessCreation100ns'),writer)!='export-writer':
        return None
    tick=row.get('t')
    if type(tick) is not int or not 0<=tick<2**64:
        return None
    start=data.rfind(b'\n',0,len(data)-int(data.endswith(b'\n')))+1 if previous else 0
    lf=data.find(b'\n',start)
    raw=memoryview(data)[start:lf+1 if lf>=0 else len(data)]
    return tick,dict(member=name,line=number,byteOffset=start,byteLength=len(raw),
                     rawLineSha256=hashlib.sha256(raw).hexdigest(),lfTerminated=lf>=0)


def _verified_gate_windows(archives,snapshots,operations,conflicts):
    from ai_log_reader import gate_counter_delta
    windows=[]
    for i in range(1,min(16,len(archives))):
        prior,sha=archives[i-1]['zipSha256'],archives[i]['zipSha256']
        if sha not in snapshots:
            continue
        op=operations[sha]
        old=operations.get(prior)
        row=dict(inputIndex=i,archiveSha256=sha,previousInputIndex=i-1,previousZipSha256=prior,
                 scope='Adjacent inputs only. Native process counters, never renderer differences or click counts.')
        windows.append(row)
        writer=(str(op['writerPid']),op['writerProcessCreation100ns'])
        if not old:
            row['state']='previous-unverified'
        elif prior==sha:
            row['state']='duplicate-archive'
        elif (old['writerPid'],old['writerProcessCreation100ns'])!=(op['writerPid'],op['writerProcessCreation100ns']):
            row['state']='different-writers'
        elif old['ordinal']==op['ordinal']:
            row['state']='same-ordinal-distinct-archives'
        elif any(int(old[k])>=int(op[k]) for k in ('ordinal','startedTickMs')):
            row['state']='operation-order-unqualified'
        elif writer in conflicts:
            row.update(state='running-marker-conflict',markerEvidenceV1=conflicts[writer])
        else:
            row.update(state='ordered-snapshots',previousOrdinal=old['ordinal'],ordinal=op['ordinal'],
                       previousStartTickMs=old['startedTickMs'],startTickMs=op['startedTickMs'])
            for field,key in (('domainGateRequestsV1','domainGateRequestDeltaV1'),
                              ('domainGateSaveV1','domainGateSaveDeltaV1')):
                row[key]=gate_counter_delta(prior,snapshots[prior][field],snapshots[sha][field])
    return windows


def _replay_neptune_receipts(archive, names, writer, pid, operation, bound_queue, gates, io_out=None,build_out=None,gate_out=None,*,manifest_read=None):
    from ai_log_reader import checked_zip_member_bytes
    from log_lane_audit import (AUDIT_MANIFEST_NAME, MAX_AUDIT_RECEIPT_BYTES, export_operation_record,
                                input_capture_queue_evidence, neptune_motion_snapshot, neptune_queue_snapshot)
    motion_name = 'controller-motion-evidence.json'
    availability_name = 'log-export-availability.json'
    members = {i.filename:i for i in archive.infolist() if not i.is_dir()}
    availability = {}
    selection = dict(status='unavailable',selectedOccurrence=None)
    from ai_log_reader import unique_export_member
    if names[AUDIT_MANIFEST_NAME.casefold()] != 1 or not unique_export_member(archive.infolist(),availability_name):
        operation = None
    info = members.get(availability_name)
    if operation and info is not None and info.file_size <= MAX_AUDIT_RECEIPT_BYTES:
        data = checked_zip_member_bytes(info,archive.read(info))
        try:
            receipt = evidence_json_loads(data)
        except (ValueError,RecursionError):
            receipt = None
        if isinstance(receipt,dict):
            availability = receipt
            selection.update(status='selected',selectedOccurrence=0)
    reported = export_operation_record(availability)
    if (gate_out is not None and writer and operation and reported['state']=='reported-process-operation'
            and reported['reported']==operation):
        from measure_log_zip_delta import field_inventory_schema_valid
        from ai_log_reader import detail_gate_receipts,gate_availability_state
        if field_inventory_schema_valid(availability,'discovery-before-snapshot-not-packed-byte-proof'):
            gate_out.update(availabilitySha256=hashlib.sha256(data).hexdigest(),
                virtual=gate_availability_state(availability,True,'detailEnabled'),
                gyro=gate_availability_state(availability,True,'gyroDetailEnabled'),
                **detail_gate_receipts(availability,True,manifest_read=manifest_read),
                scope='Same export operation. Independent renderer and Native snapshots, not a per-click '
                      'join, gate history, current device state or proof of persistence.')
    if build_out is not None and writer and operation:
        from log_lane_audit import running_native_record
        build_out.update(running_native_record(availability,operation))
    if io_out is not None and writer:
        from log_lane_audit import capture_io_handoff
        io_view=capture_io_handoff(availability,selection,pid,operation)
        if io_view:
            io_out.update(io_view)
    queue = input_capture_queue_evidence(availability,selection,pid,writer)
    queue_view = neptune_queue_snapshot(queue,reported,operation)
    if queue_view['state'] == 'observed':
        bound_queue.update(queue['reported'])
        from ai_log_reader import capture_detail_gates
        gates.update(capture_detail_gates(bound_queue,availability))
    if names[motion_name] > 1:
        return {'state':'duplicate-member'}, queue_view
    info = members.get(motion_name)
    if info is None:
        return None, queue_view
    if info.file_size > MAX_AUDIT_RECEIPT_BYTES:
        return {'state':'over-budget'}, queue_view
    own = {}
    motion = neptune_motion_snapshot(checked_zip_member_bytes(info,archive.read(info)),own)
    if own:
        if own['state'] != 'reported-process-operation':
            binding = 'snapshot-' + own['state']
        elif not operation or reported['state'] != 'reported-process-operation':
            binding = 'archive-operation-unverified'
        elif own['reported'] != operation or reported['reported'] != operation:
            binding = 'operation-mismatch'
        else:
            binding = 'reported-operation-matched'
        motion['operationBindingV1'] = binding
    return motion, queue_view


class NeptuneSelectedBytes:
    # Only called for eligible export-writer rows. Preserve physical LF/CR
    # and order without retaining raw lines or matching by timestamp alone.
    def __init__(self,data):
        self.data = data
        self.digest = hashlib.sha256()
        self.line = self.offset = self.rows = self.legacy = 0

    def observe(self,line,legacy):
        while self.line < line:
            start = self.offset
            end = self.data.find(b'\n',start)
            self.offset = len(self.data) if end < 0 else end+1
            self.line += 1
        self.digest.update(memoryview(self.data)[start:self.offset])
        self.rows += 1
        self.legacy += int(legacy)


class NeptuneMatchedCapture:
    # Called only after the writer, member and report key are admitted.
    # Bounded by NeptuneReportLinks.limit; never retain the original rows.
    def __init__(self, started_tick):
        self.started_tick = started_tick
        self.status_periods = {k:Counter() for k in ('before','atStart','after')}
        self.status, self.capture, self.axes = {}, {}, {}
        self.readiness=defaultdict(Counter)
        self.processor_paths=defaultdict(Counter)
        self.capture_partial=False
        self.capture_carrier='present'
        self.not_ready=defaultdict(list)
        self.input_variants={}
        self.input_rows=0
        self.input_limit=8192
        self.input_overflow=False
        self.crossing_keys = Counter()
        self.crossing_ref = None
        self.read_counts = defaultdict(Counter)
        self.pre_axes, self.pre_axis_tick = {}, {}
        self.pre_invalid, self.pre_conflict = set(), set()
        self.axis_refs, self.conflict_refs, self.status_refs = {}, {}, {}
        from ai_log_reader import NeptuneClockCandidates, NeptuneAxisClocks
        self.clock_candidates = NeptuneClockCandidates(65536)
        self.axis_clocks = NeptuneAxisClocks(65536)
        self.context_members, self.context_refs, self.refresh_refs = {}, {}, {}
        self.recipe_rows, self.recipe_refs = {}, {}
        self.config_rows, self.config_refs, self.config_comparisons = {}, {}, {}
        self.deck_context_seen = False
        self.samples = {}
        self.sample_counts = Counter()
        self.sample_overflow = False
        self.missing_bus_rows=Counter()
        self.missing_status={}
        self.status_ordinals={}
        self.detail_ordinals={}
        self.periodic_power={}
        self.detail_elapsed={}
        self.zero_tails={}
        self.tail_reads={}
        self.tail_hits={}
        self.tail_clock_conflicts={}
        self.tail_frame_rows=0
        from ai_log_reader import DeckFrameTailCapture,DeckFrameRetention
        self.frame_tail_capture=DeckFrameTailCapture()
        self.frame_retention=DeckFrameRetention()
        self.incomplete_axis_refs={}
        self.invalid_status_bus=0
        self.missing_status_overflow=False
        self.io_targets={}
        self.frame_sources = defaultdict(Counter)
        self.source_witnesses = defaultdict(dict)
        self.frame_sequences = defaultdict(Counter)
        self.sequence_prefixes = Counter()
        self.read_keys, self.read_frames = {}, {}
        self.quiet_disqualified=set()
        self.quiet_carriers=set()
        self.quiet_priors={}
        self.unselected_reads = {}
        self.read_examples = defaultdict(dict)
        self.read_overflow = False
        self.invalid, self.conflicting = set(), set()

    @staticmethod
    def compact_ref(location,tag):
        # Compact bounded references only; never retain the line or axis payload.
        name,line,offset,raw = location
        return name,line,offset,len(raw),hashlib.sha256(raw).digest(),tag

    @staticmethod
    def axis_view(ref):
        name,line,offset,length,digest,tick = ref
        return dict(member=name,line=line,byteOffset=offset,byteLength=length,
                    rawLineSha256=digest.hex(),captureLogTick=tick)

    def attach_incomplete_axis(self,witness,key,state):
        # Diagnostic locator only. Never represent malformed or absent axes
        # as a successful capture comparison, or reuse a stale sparse copy.
        if not self.capture_partial and state in ('invalidAxes','missingAxes','invalid-axes','key-without-axes'):
            ref=self.incomplete_axis_refs.get(key)
            if ref is not None:
                witness['incompleteAxisRowV1']=self.axis_view(ref)

    def read_example(self,period,outcome,refs,frames=()):
        if outcome in self.read_examples[period] or not all(refs):
            return
        statuses=[]
        for ref in refs:
            item=self.axis_view(ref)
            item['sampleTickMs']=item.pop('captureLogTick')
            statuses.append(item)
        views=[]
        for name,line,offset,length,digest,kind in frames:
            views.append(dict(member=name,line=line,byteOffset=offset,byteLength=length,
                              rawLineSha256=digest.hex(),snapshotKind=kind))
        self.read_examples[period][outcome]=dict(statuses=statuses,frames=views)

    def bind_io_targets(self,io):
        for field in ('lastDeckAppendFailureV1','lastRotationDeckSampleV1'):
            row=io.get(field,{})
            if row.get('state')=='reported':
                self.io_targets.setdefault((row['sampleTick'],row['busTick']),{})[field]={}

    def finish_io_targets(self,io):
        for fields in self.io_targets.values():
            for field,members in fields.items():
                state=('partial' if self.capture_partial else
                       'no-carrier' if self.capture_carrier=='missing' else
                       'empty-carrier' if self.capture_carrier=='empty' else
                       'no-retained-key' if not members else 'retained')
                result=dict(state=state,scope='Exact export writer and connected Deck sample tick/BUS. '
                    'Physical rows, including rotations and post-start samples. No file movement, '
                    'payload equality, durable write or loss inferred.')
                if state=='retained':
                    result.update(members=members,rows=sum(v['rows'] for v in members.values()))
                if 'deckResetOrderV1' in io:
                    result['resetOrder']=io[field].get('resetOrder','unverified')
                io.setdefault('deckSampleRetentionV1',{})[field]=result

    def missing_status_rows(self,name,data,samples,writer):
        from log_lane_audit import _native_low_row_spans,domain_writer_envelope_record
        from ai_log_reader import neptune_pair_gate,neptune_processor_path,neptune_no_sample_key,deck_submission_guard
        from ai_log_reader import neptune_zero_tail,neptune_zero_batch,neptune_zero_clock
        if not writer or self.started_tick is None or self.missing_status_overflow:
            return
        marked=((line,row) for line,row in samples if 'neptuneMissingBusV1' in row)
        for line,row,start,end in _native_low_row_spans(data,marked):
            if (not domain_writer_envelope_record(row)['reportedWriterTupleComplete'] or
                    (str(row['writerPid']),row['writerProcessCreation100ns'])!=writer):
                continue
            tick=row.get('sampleTickMs')
            pair=row['neptuneMissingBusV1']
            if type(tick) is int and self.started_tick<tick<2**64:
                continue
            if (not isinstance(pair,list) or len(pair)!=2 or
                    not all(type(n) is int and 0<=n<2**64 for n in pair)):
                self.invalid_status_bus+=1
                continue
            key=tuple(pair)
            if key in self.missing_status:
                prior=self.missing_status[key]
                if any(k in row for k in ('neptuneZeroTailV1','neptuneZeroBatchV1','neptuneZeroClockV1')):
                    # Repetition excludes the entire BUS group, even when
                    # only a later member contains a zero-tail claim.
                    self.zero_tails.setdefault(key,(None,None,None))
                if len(prior)==5:
                    second=self.compact_ref((name,line,start,memoryview(data)[start:end]),
                        tick if type(tick) is int and 0<=tick<2**64 else None)
                    self.missing_status[key]=(*prior,second)
                continue
            if len(self.missing_status)>=16384:
                self.missing_status.clear()
                self.status_ordinals.clear()
                self.periodic_power.clear()
                self.detail_elapsed.clear()
                self.zero_tails.clear()
                self.missing_status_overflow=True
                return
            valid=(type(tick) is int and pair[0]<=tick<=self.started_tick and
                   neptune_pair_gate(row)=='no-snapshot' and
                   neptune_processor_path(row) in ('no-snapshot','session-reset'))
            read=neptune_no_sample_key(row)
            if 'neptuneNoSampleReadV1' in row and (not read or row.get('neptuneSelectionV1') not in
                    ('motion-unobserved','revision-unavailable','submission-check-rejected')):
                valid=False
            label=row['neptuneSelectionV1'] if valid else None
            ordinal=row.get('gyroStatusAdmissionV1')
            if valid and type(ordinal) is int and 0<ordinal<(1<<53)-1:
                self.status_ordinals[key]=ordinal
            ref=self.compact_ref((name,line,start,memoryview(data)[start:end]),tick if valid else None)
            from ai_log_reader import neptune_detail_window
            window,elapsed=neptune_detail_window(row)
            if valid and elapsed!='unreported':
                self.detail_elapsed[key]=(elapsed,None if elapsed in ('invalid','conflict') else row['neptuneDetailElapsedMsV1'])
            self.missing_status[key]=(label,ref,read,window,deck_submission_guard(row,label,status=True))
            if valid and 'neptuneBusPowerV1' in row:
                power=row['neptuneBusPowerV1']
                if type(power) is not int or not 0<=power<2**64:
                    self.periodic_power[key]='invalid',None
                else:
                    self.periodic_power[key]=('reported',power) if power else ('unknown',None)

            if any(k in row for k in ('neptuneZeroTailV1','neptuneZeroBatchV1','neptuneZeroClockV1')):
                tail=neptune_zero_tail(row)
                stamp=neptune_zero_clock(row,tail)
                batch=neptune_zero_batch(row,tail)
                if isinstance(tail,tuple):
                    tail=(row['writerPid'],row['writerProcessCreation100ns'],*tail)
                self.zero_tails[key]=(tail,batch,stamp)

    def zero_tail_result(self,overflow):
        # Do not insert zero tails into the selected/capture indexes. A
        # collision is a pair of claims to review, not positive selection.
        if not self.zero_tails:
            return None
        if overflow:
            return dict(state='index-limit')
        candidates=Counter()
        keys={}
        stamps=Counter()
        for bus,(tail,batch,stamp) in self.zero_tails.items():
            status=self.missing_status[bus]
            if len(status)>5:
                candidates['repeated-status']+=1
            elif status[0]!='motion-unobserved':
                candidates['incompatible-status']+=1
            elif not isinstance(tail,tuple):
                candidates[tail or 'missing-tail']+=1
            else:
                candidates['keyed']+=1
                stamps[stamp]+=1
                if stamp not in ('unreported','equal-tail'):
                    self.tail_clock_conflicts.setdefault(tail[2:],status[1])
                keys.setdefault(tail,[]).append((bus,batch or 'unreported'))
                # Same writer already bound on both lanes. Several BUS
                # observations may repeat one report under different reads.
                self.tail_reads.setdefault(tail[2:],{}).setdefault(status[2],status[1])
        counts,batches=Counter(),Counter()
        first={}
        def status_location(ref):
            view=self.axis_view(ref)
            view['statusTick']=view.pop('captureLogTick')
            return view
        for key,rows in keys.items():
            bus,batch=rows[0]
            different=next((other for other,label in rows if label!=batch),None)
            if different is not None:
                batch='inconsistent-copies'
            batches[batch]+=1
            selected=self.status_refs.get(key)
            captured=self.capture.get(key,2**64)<=self.started_tick
            outcome=('selected-and-capture' if selected and captured else
                     'selected-only' if selected else 'capture-only' if captured else 'neither-retained')
            counts[outcome]+=1
            for label in ('overlap:'+outcome,'batch:'+batch):
                if label in first:
                    continue
                witness=dict(sampleTick=bus[0],busTick=bus[1],
                             status=status_location(self.missing_status[bus][1]))
                if different is not None:
                    witness['otherStatus']=status_location(self.missing_status[different][1])
                if selected:
                    witness['selectedStatus']=status_location(selected)
                if captured:
                    witness['axes']=self.axis_state(key,self.started_tick)
                    source=(self.incomplete_axis_refs.get(key) if key in self.pre_invalid
                            else self.axis_refs.get(key) or self.incomplete_axis_refs.get(key))
                    if source:
                        witness['capture']=self.axis_view(source)
                    if key in self.conflict_refs:
                        witness['otherCapture']=self.axis_view(self.conflict_refs[key])
                first[label]=witness
        return dict(state='counted',statusGroups=dict(candidates),distinctKeys=len(keys),
                    clockByKeyedStatusV1=dict(stamps),
                    byOverlap=dict(counts),byBatch=dict(batches),firstByState=first,
                    scope='Through export start only. Unique BUS status groups, then one per writer, power, '
                          'raw, report tick, revision and sequence. Overlap is a conflicting key claim to review, '
                          'not proof of matching device input, selection, delivery or loss.')

    def detail_decision_join(self,boundary,key,ref,window,item,ordinal_issue,outcome,location):
        # Retain the actual decision only for the exact, independently
        # qualified periodic row. No join by proximity or status reason.
        if not boundary or boundary.get('state')!='compared':
            return None
        decision=boundary.get('detailDecisionV1',{})
        status=decision.get('row')
        ordinal=self.status_ordinals.get(key)
        if (not status or not ordinal or decision.get('ordinal')!=ordinal or
                status['rawLineSha256']!=ref[4].hex()):
            return None
        action=decision['decision']
        # Virtual gate short-circuits the time check; its independent
        # observation in the earlier status can legitimately be either value.
        check=('not-tested' if action=='gate-off' else window if window in ('unreported','invalid','conflict')
               else 'consistent' if (action=='build')==(window=='open') else 'conflict')
        result=dict(ordinal=ordinal,decision=action,window=window,windowCheck=check,
                    sampleTick=key[0],busTick=key[1],status=location(ref,'statusTick'),
                    sampleCheck=outcome if not item else 'unverified',sampleOutcome=outcome,
                    scope='One periodic decision, not a new count. Same original status and exact BUS only. '
                          'No matching sample required; not current gate state or proof of storage durability.')
        if (item and 'conflict' not in item and not ordinal_issue and item.get('detailOrdinal')==ordinal):
            result.update(sample=location(item['ref'],'sampleTick'),
                          sampleCheck='retained' if action=='build' else 'decision-conflict')
        elif not item and self.detail_ordinals is not None:
            other=self.detail_ordinals.get(ordinal)
            if other:
                # A detail row with this ordinal exists, but the BUS pair
                # disagrees. Never substitute it for the requested sample.
                result['sampleCheck']='bus-conflict' if len(other)==1 else 'reused-detail-admission'
                result['otherDetails']=[dict(location(r,'sampleTick'),busTick=k[1])
                                        for k,r in sorted(other.items())]
        if boundary.get('lastDetailQueuedV1',{}).get('ordinal')==ordinal:
            result['queued']=True
        append=boundary.get('detailAppendV1',{})
        if append.get('ordinal')==ordinal:
            result['appendResult']=append['result']
            if result['sampleCheck']=='retained' and append['result'] in (
                    'no-path','stream-open-or-tail','stream-not-ready','not-attempted'):
                result['sampleCheck']='append-conflict'
        return result

    def missing_status_result(self,audit,notices,io,*,admissions,boundary,overflow=False):
        from ai_log_reader import deck_guard_witness_issue
        if not (self.missing_status or self.invalid_status_bus or self.missing_status_overflow):
            return None
        partial=self.capture_partial or audit.gaps or audit.expected!=audit.visited
        state=('partial' if partial else 'index-limit' if self.sample_overflow or self.missing_status_overflow
               else 'counted')
        view=dict(state=state,invalidKeyRows=self.invalid_status_bus,
            scope='Marked periodic statuses through start, one group per exact writer, sample t and BUS tick. '
                  'Status time may be later. Detail rows are optional; no reason backfill or loss inference.')
        if state!='counted':
            return view
        if zero:=self.zero_tail_result(overflow):
            view['zeroTailV1']=zero
        counts,refs=Counter(),{}
        windows,window_refs=defaultdict(Counter),{}
        drops=notices.deck_drop_index()[0] if notices is not None else {}
        drop_counts,drop_refs=Counter(),{}
        def location(ref,field):
            result=self.axis_view(ref)
            result[field]=result.pop('captureLogTick')
            return result
        fault=io.get('lastDeckAppendFailureV1',{})
        power_groups={}
        elapsed_groups={}
        for key,status in self.missing_status.items():
            item=self.samples.get(key)
            if len(status)>5:
                counts['repeated-status']+=1
                if 'repeated-status' not in refs:
                    refs['repeated-status']=dict(sampleTick=key[0],busTick=key[1],
                        status=location(status[1],'statusTick'),otherStatus=location(status[5],'statusTick'))
                continue
            label,ref,read,window,status_guard=status
            generations=item.get('rejectedGenerations','unreported') if item else 'unreported'
            rejected_power=generations[0] if isinstance(generations,tuple) else None
            reason=item.get('missingReason') if item else None
            sample_guard=item.get('submissionGuard') if item else None
            ordinal_issue=None
            if item and 'detailOrdinal' in item and 'conflict' not in item:
                ordinal=item['detailOrdinal']
                if ordinal is None:
                    ordinal_issue='invalid-detail-admission'
                elif self.detail_ordinals is None:
                    ordinal_issue='admission-unverified'
                elif len(self.detail_ordinals[ordinal])>1:
                    ordinal_issue='reused-detail-admission'
                elif key not in self.status_ordinals or (admissions or {}).get('state')!='observed':
                    ordinal_issue='admission-unverified'
                elif self.status_ordinals[key]!=ordinal:
                    ordinal_issue='admission-conflict'
                elif ordinal not in audit.window.index or audit.window.index[ordinal][0]!=ref[4]:
                    ordinal_issue='admission-unverified'
            if label is None:
                outcome='invalid-status'
            elif not item:
                outcome={'missing':'no-capture-carrier','empty':'empty-capture-carrier'}.get(
                    self.capture_carrier,'no-retained-sample')
            elif 'conflict' in item:
                outcome='conflicting-samples'
            elif ordinal_issue:
                outcome=ordinal_issue
            elif reason in (None,'invalid','conflict'):
                outcome='incompatible-sample'
            elif reason=='unreported':
                outcome='sample-reason-unreported'
            elif reason!=label:
                outcome='reason-conflict'
            elif rejected_power is not None and read and rejected_power!=read[0]:
                # Report tick and raw generation govern the IMU join, not
                # comparison of the same BUS iteration's read power.
                outcome='power-conflict'
            elif status_guard in ('invalid','conflict') or sample_guard in ('invalid','conflict'):
                outcome='invalid-guard'
            elif status_guard and sample_guard and status_guard!=sample_guard:
                outcome='guard-conflict'
            elif status_guard and not sample_guard and (issue:=deck_guard_witness_issue(
                    status_guard,item.get('submissionClock'),generations)):
                outcome='guard-conflict' if issue=='conflict' else 'invalid-guard'
            else:
                outcome='same-reason'
            counts[outcome]+=1
            if label is not None:
                windows[window][outcome]+=1
                if boundary and (joined:=self.detail_decision_join(
                        boundary,key,ref,window,item,ordinal_issue,outcome,location)):
                    view['detailDecisionJoinV1']=joined
                if self.detail_elapsed:
                    elapsed,ms=self.detail_elapsed.get(key,('unreported',None))
                    cell=elapsed,window,outcome
                    if cell not in elapsed_groups:
                        example=dict(sampleTick=key[0],busTick=key[1],status=location(ref,'statusTick'))
                        if elapsed not in ('invalid','conflict','unreported'):
                            example['elapsedMs']=ms
                        if item:
                            example['sample']=location(item['ref'],'sampleTick')
                            if 'conflict' in item:
                                example['otherSample']=location(item['conflict'],'sampleTick')
                        elapsed_groups[cell]=dict(state=elapsed,window=window,outcome=outcome,groups=0,first=example)
                    elapsed_groups[cell]['groups']+=1
                if self.periodic_power:
                    # Compare two different things: the earlier source read
                    # versus this BUS, and two recordings of one BUS scalar.
                    state,power=self.periodic_power.get(key,('unreported',None))
                    read_state=detail_state=state
                    sample_power=None
                    if power is not None:
                        read_state='no-read' if not read else 'same' if read[0]==power else 'different'
                        if not item:
                            detail_state=outcome
                        elif 'conflict' in item:
                            detail_state='conflicting-samples'
                        elif ordinal_issue:
                            detail_state=ordinal_issue
                        elif reason in (None,'invalid','conflict'):
                            detail_state='incompatible-sample'
                        else:
                            detail_state,sample_power=item.get('busPower',('unreported',None))
                            if sample_power is not None:
                                detail_state='same' if sample_power==power else 'different'
                    pair=read_state,detail_state
                    if pair not in power_groups:
                        hit=dict(sampleTick=key[0],busTick=key[1],status=location(ref,'statusTick'))
                        if power is not None:
                            hit['busPower']=power
                        if read:
                            hit['readPower']=read[0]
                        if sample_power is not None:
                            hit['sampleBusPower']=sample_power
                        if item:
                            hit['sample']=location(item['ref'],'sampleTick')
                            if 'conflict' in item:
                                hit['otherSample']=location(item['conflict'],'sampleTick')
                        power_groups[pair]=dict(read=read_state,detail=detail_state,groups=0,first=hit)
                    power_groups[pair]['groups']+=1
                if (fault.get('state')=='reported' and key==(fault['sampleTick'],fault['busTick'])):
                    view['appendFailureV1']=dict(status=location(ref,'statusTick'),window=window,
                        sampleOutcome=outcome,observation=fault,
                        scope='Exact writer and sample key. Failure time is separate from the sample tick. '
                              'A flush failure is not evidence that this particular line was lost.')
                if key in drops:
                    event=('multiple-batches' if drops[key] is None else 'retained-and-evicted' if item else
                           'window-conflict' if window=='not-open' else 'eviction-witness')
                    drop_counts[event]+=1
                    if event not in drop_refs:
                        hit=drop_refs[event]=dict(sampleTick=key[0],busTick=key[1],window=window,
                            status=location(ref,'statusTick'))
                        if drops[key] is not None:
                            hit['notice']=drops[key]
                        if item:
                            hit['sample']=location(item['ref'],'sampleTick')
            if outcome not in refs or (label is not None and (window,outcome) not in window_refs):
                witness=dict(sampleTick=key[0],busTick=key[1],status=location(ref,'statusTick'))
                if item:
                    witness['sample']=location(item['ref'],'sampleTick')
                    if 'conflict' in item:
                        witness['otherSample']=location(item['conflict'],'sampleTick')
                if item and 'detailOrdinal' in item and 'conflict' not in item:
                    if item['detailOrdinal'] is not None:
                        witness['detailOrdinal']=item['detailOrdinal']
                        if ordinal_issue=='reused-detail-admission':
                            entries=self.detail_ordinals[item['detailOrdinal']]
                            other=next(v for k,v in entries.items() if k!=key)
                            witness['otherDetail']=location(other,'sampleTick')
                    if key in self.status_ordinals:
                        witness['statusOrdinal']=self.status_ordinals[key]
                if status_guard:
                    witness['statusGuard']=status_guard
                    if outcome in ('guard-conflict','invalid-guard') and not sample_guard:
                        witness['sampleClock']=item.get('submissionClock','unreported')
                        witness['sampleConditions']=item.get('rejectionConditions','unreported')
                if sample_guard and 'conflict' not in item:
                    witness['sampleGuard']=sample_guard
                refs.setdefault(outcome,witness)
                if label is not None:
                    window_refs.setdefault((window,outcome),witness)
        if power_groups and any(k[0]!='unreported' for k in power_groups):
            view['busPowerV1']=dict(groups=[power_groups[k] for k in sorted(power_groups)],
                scope='Unique qualified unselected statuses only. Read power vs BUS capability power; '
                      'detail compares a second recording of the same BUS scalar. Not wake or rejection cause.')
        if drop_counts:
            view['evictionWitnessV1']=dict(byState=dict(drop_counts),firstByState=drop_refs,
                scope='Subset of qualified status groups with an exact retained sample-queue-drop key. '
                      'Notice time is not eviction time. No match cannot rule out eviction.')
        if any(k!='unreported' for k in windows):
            view['detailWindowV1']=dict(groups=[
                dict(window=w,outcome=o,groups=windows[w][o],first=ref)
                for (w,o),ref in sorted(window_refs.items())],
                scope='Unique qualified statuses only. Time predicate before the virtual gate. '
                      'Not-open cannot explain a retained same-iteration sample; review both rows. '
                      'Open alone does not imply construction, queueing, retention or a missing packet.')
            # Only an unambiguous matching reason and sample can witness
            # this discrepancy. Neither a closed time window alone nor an
            # absent detail carrier establishes an actual gate decision.
            closed=windows.get('not-open',{}).get('same-reason',0)
            if closed:
                view['detailWindowV1']['retainedWhileClosedV1']=dict(groups=closed,
                    first=window_refs['not-open','same-reason'],
                    scope='Subset of exact same-reason groups. Retained sample despite a closed time predicate. '
                          'Review both records; not proof of an enabled gate, replay or device failure.')
            if any(k[0]!='unreported' for k in elapsed_groups):
                view['detailWindowV1']['elapsedV1']=[elapsed_groups[k] for k in sorted(elapsed_groups)]
        view.update(byState=dict(counts),firstByState=refs)
        return view

    def observe_quiet_carriers(self,name,samples,window):
        from ai_log_reader import neptune_prior_frame_quiet
        # Store only candidate ordinals from the bounded writer index. Do
        # not use them until the full rotation and admission audit completes.
        for line,row in samples:
            if 'priorDeckFrameQuietV1' not in row:
                continue
            n=row.get('gyroStatusAdmissionV1')
            if (type(n) is not int or n not in window.index or window.index[n][2:4]!=(name,line) or
                    neptune_prior_frame_quiet(row)!='reported'):
                continue
            self.quiet_carriers.add(n)

    def bind_quiet_priors(self,index):
        if not index:
            return
        for n in self.quiet_carriers:
            if n in index and n-1 in index:
                prior=index[n-1]
                self.quiet_priors[prior[2:6]+(prior[0],prior[1])]=(n,index[n])

    def observe_unselected(self,row,location):
        from ai_log_reader import neptune_no_sample_key
        if self.started_tick is None or row['sampleTickMs']>self.started_tick:
            return
        key=neptune_no_sample_key(row)
        if key is None or self.read_overflow or key in self.unselected_reads:
            return
        if len(self.unselected_reads)>=65536:
            self.read_overflow=True
            return
        self.unselected_reads[key]=self.compact_ref(location,row['sampleTickMs'])

    def observe(self, key, capture, row, *, location=None):
        if not capture:
            tick = row['sampleTickMs']
            status_ref = None
            if (location is not None and self.started_tick is not None and tick<=self.started_tick
                    and tick<self.status.get(key,2**64)):
                status_ref = self.status_refs[key] = self.compact_ref(location,tick)
            self.status[key] = min(tick,self.status.get(key,tick))
            if self.started_tick is not None:
                period = 'before' if tick < self.started_tick else 'after' if tick > self.started_tick else 'atStart'
                self.status_periods[period][key] += 1
                from ai_log_reader import neptune_processor_path
                path=neptune_processor_path(row)
                self.processor_paths[period][path]+=1
                ready=row.get('processorReady')
                self.readiness[period]['ready' if ready is True else 'notReady' if ready is False else 'unknown']+=1
                sample=None
                if ready is False and 'notReadyAxesV1' in row['neptuneReceiptV1']:
                    from ai_log_reader import neptune_not_ready_axes,neptune_pair_gate
                    sample=neptune_not_ready_axes(row['neptuneReceiptV1'])
                    complete=location is not None and bool(location[3]) and location[3][-1]==10
                    if period!='after':
                        self.input_rows+=1
                        eligible=(complete and neptune_pair_gate(row) in ('unreported','no-processor-result')
                                  and path not in ('invalid','unqualified','conflict'))
                        variant=(key,sample.get('axisSha256'),eligible)
                        if not self.input_overflow:
                            if variant in self.input_variants:
                                self.input_variants[variant][0]+=1
                            elif len(self.input_variants)>=self.input_limit:
                                self.input_variants.clear()
                                self.input_overflow=True
                            else:
                                first=status_ref or (self.compact_ref(location,tick) if location is not None else None)
                                self.input_variants[variant]=[1,first,sample]
                if ready is False and location is not None and len(self.not_ready[period])<4:
                    # The first retained status for a key can have different
                    # readiness. Bind this exact occurrence, not status_refs[key].
                    from ai_log_reader import neptune_pair_gate, motion_trigger_gate
                    ref=status_ref if status_ref is not None else self.compact_ref(location,tick)
                    facts={k:row[k] for k in ('hostAlive','motionEnabled') if type(row.get(k)) is bool}
                    if 'motionTriggerGateV1' in row:
                        facts['triggerGate']=motion_trigger_gate(row)
                        if type(row.get('motionTriggered')) is bool:
                            facts['motionTriggered']=row['motionTriggered']
                    facts['pairGate']=neptune_pair_gate(row)
                    facts['processorPath']=path
                    facts['ageMs']=row['neptuneReceiptV1']['ageMs']
                    if sample is not None:
                        facts['processorInputV1']=sample
                        facts['_completeStatus']=complete
                    self.not_ready[period].append((key,ref,facts))
                from ai_log_reader import selected_frame_read, selected_bus_clock
                read = selected_frame_read(row['neptuneReceiptV1'])
                if read['state'] != 'reported' or not key[2]:
                    state = read['state'] if read['state'] != 'reported' else 'invalid'
                    self.read_counts[period][state] += 1
                elif period == 'after':
                    self.read_counts[period]['reportedAfterStart'] += 1
                elif not self.read_overflow:
                    identity = key[2], read['topology'], read['attempt']
                    # Use this status row, never the earliest row sharing only
                    # the IMU key: its BUS attempt or topology may be different.
                    if status_ref is None and location is not None:
                        status_ref = self.compact_ref(location,tick)
                    if row.get('neptuneNoSampleReadV1') is not None:
                        # A selected receipt must not also claim any unselected
                        # read, even with a malformed or different tuple.
                        if identity not in self.unselected_reads and len(self.unselected_reads)>=65536:
                            self.read_overflow=True
                            return
                        self.unselected_reads.setdefault(identity,status_ref)
                    if identity in self.read_keys:
                        old = self.read_keys[identity]
                        if old[1] is not None:
                            self.read_counts[old[0]]['repeatedStatusRead'] += 1
                            self.read_example(old[0],'repeatedStatusRead',(old[3],status_ref))
                        self.read_counts[period]['repeatedStatusRead'] += 1
                        self.read_example(period,'repeatedStatusRead',(status_ref,old[3]))
                        self.read_keys[identity] = old[0],None,None,old[3]
                    elif len(self.read_keys) < 65536:
                        bus=selected_bus_clock(row['neptuneReceiptV1'],tick)
                        self.read_keys[identity] = period,tick,key,status_ref,bus if bus['state']!='unreported' else None
                        # An inconsistent selected branch must not be promoted by a later carry.
                        from ai_log_reader import neptune_pair_gate
                        if (path in ('invalid','conflict','unqualified') or
                                neptune_pair_gate(row) in ('invalid','conflict','unqualified')):
                            self.quiet_disqualified.add(identity)
                    else:
                        self.read_overflow = True
            return
        tick = row['t']
        if self.started_tick is not None and tick<=self.started_tick:
            self.clock_candidates.observe(key[2:],row['sampleAgeMs'])
        if self.started_tick is not None and key[4]<=self.started_tick<tick:
            self.crossing_keys[key]+=1
            if self.crossing_ref is None and location is not None:
                self.crossing_ref = dict(self.axis_view(self.compact_ref(location,tick)),capturedAt=key[4])
        if self.started_tick is not None and tick<=self.started_tick and self.capture.get(key,2**64)>self.started_tick:
            self.sequence_prefixes[key[:-1]]+=1
        self.capture[key] = min(tick,self.capture.get(key,tick))
        from ai_log_reader import neptune_axis_bytes
        try:
            axes = neptune_axis_bytes(row)
        except (KeyError,ValueError,TypeError,OverflowError):
            self.invalid.add(key)
            if self.started_tick is not None and tick<=self.started_tick:
                if location is not None and key not in self.pre_invalid:
                    self.incomplete_axis_refs[key]=self.compact_ref(location,tick)
                self.pre_invalid.add(key)
            return
        if (axes is None and location is not None and self.started_tick is not None and tick<=self.started_tick
                and key not in self.incomplete_axis_refs and key not in self.axis_refs):
            self.incomplete_axis_refs[key]=self.compact_ref(location,tick)
        if axes is not None and self.started_tick is not None and tick<=self.started_tick:
            ref=self.compact_ref(location,tick) if location is not None else None
            self.axis_clocks.observe(key,row['sampleAgeMs'],tick,ref)
            if self.pre_axes.setdefault(key,axes)!=axes:
                if key not in self.pre_conflict and ref is not None:
                    self.conflict_refs[key] = ref
                self.pre_conflict.add(key)
            elif tick < self.pre_axis_tick.get(key,2**64) and ref is not None:
                self.axis_refs[key] = ref
            self.pre_axis_tick[key] = min(tick,self.pre_axis_tick.get(key,tick))
        if axes is not None and self.axes.setdefault(key,axes) != axes:
            self.conflicting.add(key)

    def sequence_context(self,key):
        from ai_log_reader import neptune_sequence_context
        return neptune_sequence_context(key,self.capture.get(key,2**64)<=self.started_tick,self.sequence_prefixes)

    def frame_source_state(self, row, read):
        if read is None or type(row.get('pid')) is not int or row['pid']!=row.get('writerPid'):
            return 'invalid'
        tick = row['observedTick']
        if tick>self.started_tick:
            return 'afterExportStart'
        key = row['writerPid'],row['writerProcessCreation100ns'],*read
        if self.capture_carrier in ('missing','empty'):
            return 'partial' if self.capture_partial else self.capture_carrier+'-carrier'
        return self.axis_state(key,tick)

    def axis_state(self,key,tick):
        if key not in self.capture:
            return 'noRetainedKey'
        if self.capture[key]>self.started_tick:
            return 'captureOnlyAfterStart'
        if key in self.pre_invalid:
            return 'invalidAxes'
        if key in self.pre_conflict:
            return 'conflictingAxes'
        if key not in self.pre_axis_tick:
            return 'missingAxes'
        return 'axesOnlyLater' if self.pre_axis_tick[key]>tick else 'matchedWithAxes'

    def controller_rows(self, name, data, rows, writer, *, quality=None, notice_window=None):
        from ai_log_reader import controller_motion_key, deck_observation_fault, deck_sample_processor, deck_missing_selection, deck_submission_clock, deck_rejected_report, deck_rejected_identity, deck_rejection_conditions, deck_submission_guard, observe_sample_context, sample_recipe_state, sample_config_state, SampleConfigComparisons
        from log_lane_audit import _native_low_row_spans, _reported_writer_bucket
        if not writer or self.started_tick is None:
            return
        from ai_log_reader import DeckSampleEdges
        sample_edges=DeckSampleEdges()
        comparisons=SampleConfigComparisons()
        candidates = ((i,r) for i,r in rows if r.get('kind') in ('sample','sample-queue-drop'))
        # load_rows(compact_quality=True) keeps an exact range index even
        # when only a few malformed lines can be listed in the report.
        unknown=getattr(quality,'unknown_lines',None)
        if unknown:
            from heapq import merge
            candidates=merge(candidates,((first,None) for first,_ in unknown.ranges()))
        for line,r,start,end in _native_low_row_spans(data,candidates):
            if r is None:
                comparisons.read_gap(line,(start,memoryview(data)[start:end]))
                continue
            pid,birth = r.get('writerPid'),r.get('writerProcessCreation100ns')
            if _reported_writer_bucket(pid,birth,writer)!='export-writer':
                continue
            if r['kind']=='sample-queue-drop':
                raw=memoryview(data)[start:end]
                if notice_window is not None:
                    notice_window.add(r,name,line,start,raw)
                comparisons.drop_notice(r,line,(start,raw))
                continue
            motion = r.get('controllerMotion')
            tick=r.get('t')
            if type(tick) is not int or not 0<=tick<2**64:
                # Cannot place this writer's sample on either side of export start.
                # Still count marked motion clock errors below.
                comparisons.read_gap(line,(start,memoryview(data)[start:end]),invalid_tick=True)
            elif tick<=self.started_tick:
                recipe=sample_recipe_state(r)
                self.recipe_rows.setdefault(name,Counter())[recipe]+=1
                config=sample_config_state(self.config_rows.setdefault(name,Counter()),r,recipe)
                state=observe_sample_context(self.context_members.setdefault(name,Counter()),r,recipe)
                comparisons.observe(r,config,line,(start,memoryview(data)[start:end]),refresh=state)
                if state or (isinstance(motion,dict) and motion.get('calibrationOwner')=='neptune-session'):
                    self.deck_context_seen=True
                # Only the validated refresh branch admits the bounded reason
                # vocabulary. Legacy refreshes do not imply a particular guard.
                reason=r.get('deckRefreshReasonV1') if state=='refreshRows' else None
                ref=None
                for key,refs in ((recipe,self.recipe_refs),(config,self.config_refs),(state,self.context_refs),
                                 (reason,self.refresh_refs)):
                    if key is None or key in refs.setdefault(name,{}):
                        continue
                    if ref is None:
                        ref=dict(line=line,byteOffset=start,byteLength=end-start,
                            rawLineSha256=hashlib.sha256(memoryview(data)[start:end]).hexdigest())
                    refs[name][key]=ref
            if r.get('connected') is not True or r.get('inputSource')!='neptune-hid':
                continue
            marked = isinstance(motion,dict) and 'seqV1' in motion
            missing=deck_missing_selection(r)
            if missing is not None and type(tick) is int and 0<=tick<=self.started_tick:
                self.deck_context_seen=True
                bus=r.get('busTick')
                self.missing_bus_rows['eligible' if type(bus) is int and 0<=bus<2**64 else 'invalidBus']+=1
            if marked:
                self.sample_counts['markedRows']+=1
            tick,bus = r.get('t'),r.get('busTick')
            if not all(type(v) is int and 0<=v<2**64 for v in (tick,bus)):
                if marked:
                    self.sample_counts['invalidClock']+=1
                continue
            if self.io_targets and (targets:=self.io_targets.get((tick,bus))):
                for members in targets.values():
                    if name not in members:
                        ref=self.compact_ref((name,line,start,memoryview(data)[start:end]),tick)
                        sample=self.axis_view(ref)
                        sample['sampleTick']=sample.pop('captureLogTick')
                        members[name]=dict(rows=0,first=sample)
                    members[name]['rows']+=1
            if tick>self.started_tick:
                if marked:
                    self.sample_counts['afterExportStart']+=1
                continue
            # Physical same-writer sample bounds do not require retaining
            # every BUS key or reconstructing an IMU generation.
            sample_edges.observe(tick,line,start,memoryview(data)[start:end],r.get('controllerMotion'))
            if self.sample_overflow:
                continue
            identity = tick,bus
            if identity not in self.samples and len(self.samples)>=16384:
                self.samples.clear()
                self.sample_overflow = True
                continue
            # Check all copies, even if another copy of this BUS identity
            # disagrees. Otherwise member order can hide reuse by a third row.
            n=r.get('detailAdmissionV1')
            if self.detail_ordinals is not None and type(n) is int and 0<n<(1<<53)-1:
                if n not in self.detail_ordinals and len(self.detail_ordinals)>=16384:
                    self.detail_ordinals=None
                else:
                    entries=self.detail_ordinals.setdefault(n,{})
                    if identity not in entries and len(entries)<2:
                        entries[identity]=self.compact_ref((name,line,start,memoryview(data)[start:end]),tick)
            # A legacy copy of the same BUS sample cannot silently supplement a
            # marked row. Compare controls, motion and admission, not ZIP order.
            fields = {k:r[k] for k in ('buttons','lx','ly','rx','ry','lt','rt',
                                       'controllerMotion','imu','matrixIdentity','detailAdmissionV1') if k in r}
            fault=deck_observation_fault(r)
            if fault:
                fields['observationFault']=fault
            signature = hashlib.sha256(json.dumps(fields,sort_keys=True,separators=(',',':')).encode()).digest()
            if identity in self.samples:
                previous = self.samples[identity]
                if missing is not None:
                    if 'missingRows' not in previous:
                        previous['firstMissing']=self.compact_ref((name,line,start,memoryview(data)[start:end]),tick)
                    previous['missingRows']=previous.get('missingRows',0)+1
                if marked:
                    previous['marked']+=1
                if previous['signature']!=signature:
                    # Keep one differing copy. If two legacy copies disagreed
                    # before the first marked row, show the marked row instead.
                    if 'conflict' not in previous or (marked and previous['marked']==1):
                        previous['conflict']=self.compact_ref((name,line,start,memoryview(data)[start:end]),tick)
                continue
            item = self.samples[identity] = dict(signature=signature,marked=int(marked),
                ref=self.compact_ref((name,line,start,memoryview(data)[start:end]),tick),first_marked=marked)
            if 'detailAdmissionV1' in r:
                n=r['detailAdmissionV1']
                item['detailOrdinal']=n if type(n) is int and 0<n<(1<<53)-1 else None
            if missing is not None:
                if isinstance(motion,dict) and 'busPowerV1' in motion:
                    from ai_log_reader import deck_bus_power
                    item['busPower']=deck_bus_power(motion)
                item.update(missingReason=missing,missingRows=1)
                clock=deck_submission_clock(r,missing)
                if clock!='not-applicable':
                    item['submissionClock']=clock
                if guard:=deck_submission_guard(motion,missing,clock=clock):
                    item['submissionGuard']=guard
                identity_fields=deck_rejected_identity(r,missing)
                if missing=='submission-check-rejected':
                    item['rejectionConditions']=deck_rejection_conditions(identity_fields,clock)
                    if identity_fields!='unreported':
                        item['rejectedGenerations']=identity_fields[:2] if isinstance(identity_fields,tuple) else identity_fields
                rejected=deck_rejected_report(r,missing,clock,identity_fields)
                if rejected!='not-applicable':
                    item['rejectedReport']=(pid,birth,*rejected) if isinstance(rejected,tuple) else rejected
            selected = controller_motion_key(r)
            if marked:
                item['processor']=deck_sample_processor(r)
            if not marked and isinstance(selected,tuple) and len(selected)==4:
                item['legacy'] = selected
            if marked:
                if isinstance(selected,tuple) and len(selected)==5:
                    item['key'] = pid,birth,*selected
                else:
                    item['reason'] = selected if isinstance(selected,str) else 'invalid'

        sample_edges.merge(self.frame_retention,name)
        comparisons.end_member(self.config_comparisons,name)

    def missing_bus_result(self,overflow=False):
        # Use the same control/motion signature as the sequenced sample join.
        # A selected copy may have arrived first. Never promote a conflicting
        # group to a particular missing-selection reason.
        result=dict(state='partial' if self.capture_partial else 'index-limit' if self.sample_overflow else 'counted',
                    physical=dict(self.missing_bus_rows),
                    scope='Retained connected Deck rows of the export writer through start. '
                          'One group per t and busTick. Conflicting copies have no assigned reason. '
                          'Unreported is not motion-unobserved. No status or adjacent-frame backfill.')
        if result['state']!='counted':
            return result
        counts=Counter()
        clock_counts,clock_refs=Counter(),{}
        report_counts,report_refs=Counter(),{}
        condition_counts,condition_refs=Counter(),{}
        guard_counts,guard_refs=Counter(),{}
        witnesses={}
        duplicates=conflicts=conflict_rows=0
        def locator(ref,bus):
            view=self.axis_view(ref)
            view['sampleTick']=view.pop('captureLogTick')
            return dict(view,busTick=bus)
        for (_,bus),item in self.samples.items():
            n=item.get('missingRows',0)
            if not n:
                continue
            if 'conflict' in item:
                conflicts+=1
                conflict_rows+=n
                if 'firstConflict' not in result:
                    other=item.get('firstMissing',item['conflict'])
                    result['firstConflict']=[locator(item['ref'],bus),locator(other,bus)]
                continue
            reason=item['missingReason']
            counts[reason]+=1
            duplicates+=n-1
            if 'submissionClock' in item:
                clock=item['submissionClock']
                clock_counts[clock]+=1
                if clock not in clock_refs:
                    clock_refs[clock]=locator(item['ref'],bus)
            if 'submissionGuard' in item:
                guard=item['submissionGuard']
                guard_counts[guard]+=1
                if guard not in guard_refs:
                    guard_refs[guard]=locator(item['ref'],bus)
            if 'rejectionConditions' in item:
                condition=item['rejectionConditions']
                condition_counts[condition]+=1
                if condition not in condition_refs:
                    condition_refs[condition]=locator(item['ref'],bus)
            if 'rejectedReport' in item:
                key=item['rejectedReport']
                keyed=isinstance(key,tuple)
                outcome=('index-limit' if overflow else self.axis_state(key,item['ref'][-1])) if keyed else key
                report_counts[outcome]+=1
                if outcome not in report_refs:
                    ref=report_refs[outcome]=locator(item['ref'],bus)
                    ref['clockState']=item.get('submissionClock','not-applicable')
                    if keyed and not overflow:
                        ref['sequenceContext']=self.sequence_context(key)
                        self.attach_incomplete_axis(ref,key,outcome)
                        if outcome in ('matchedWithAxes','axesOnlyLater','conflictingAxes'):
                            ref['imuRows']=[self.axis_view(self.axis_refs[key])]
                            if outcome=='conflictingAxes':
                                ref['imuRows'].append(self.axis_view(self.conflict_refs[key]))
            if reason not in witnesses:
                witnesses[reason]=locator(item['ref'],bus)
        if guard_counts:
            result['submissionGuardV1']=dict(byState=dict(guard_counts),firstByState=guard_refs,
                scope='First failed selection predicate only. Legacy report combines freshness and published revision.')
        if condition_counts:
            result['rejectionConditionsV1']=dict(byState=dict(condition_counts),firstByState=condition_refs,
                scope='Same rejected BUS sample: clock:generations. Nonzero is not current. '
                      'No inference of first failed check, IMU selection or delivery.')
        if report_counts:
            result['rejectedReportV1']=dict(byState=dict(report_counts),firstByState=report_refs,
                scope='Rejected candidates only. Exact writer, power, raw, report tick, revision and sequence. '
                      'An IMU match is not selection, fresh processing, a live generation or delivery.')
        if clock_counts:
            result['submissionClockV1']=dict(byState=dict(clock_counts),firstByState=clock_refs,
                scope='Same-row time condition only, not live admission or proof of the first failed check.')
        result.update(byReason=dict(counts),duplicateRows=duplicates,conflictingGroups=conflicts,
                      conflictingCandidateRows=conflict_rows,firstByReason=witnesses)
        return result

    def legacy_clock(self,overflow):
        projections=Counter((item['legacy'],tick) for (tick,_),item in self.samples.items()
                            if 'legacy' in item and not item.get('conflict'))
        if projections:
            return self.clock_candidates.summary(projections,unavailable=overflow)

    def controller_result(self,overflow):
        if not self.sample_counts:
            return None
        if overflow or self.sample_overflow:
            return dict(state='index-limit',physical=self.sample_counts)
        counts, witnesses, clocks, clock_refs = Counter(), {}, Counter(), {}
        paths = {}
        duplicates = 0
        for (tick,bus),item in self.samples.items():
            if not item['marked']:
                continue
            if item.get('conflict'):
                counts['conflictingSample']+=1
                if 'conflictingSample' not in witnesses:
                    # Neither side is an IMU match. Put a sequenced row first,
                    # regardless of archive order, and retain both raw locations.
                    pair=[self.axis_view(item['ref']),self.axis_view(item['conflict'])]
                    if not item['first_marked']:
                        pair.reverse()
                    for side in pair:
                        side['sampleTick']=side.pop('captureLogTick')
                        side['busTick']=bus
                    witnesses['conflictingSample']=dict(pair[0],otherSampleV1=pair[1])
                continue
            duplicates+=item['marked']-1
            key = item.get('key')
            outcome = self.axis_state(key,tick) if key else item['reason']
            path=item['processor']
            if path not in paths:
                sample=self.axis_view(item['ref'])
                sample['sampleTick']=sample.pop('captureLogTick')
                paths[path]=dict(rows=0,bySample=Counter(),readClocks=Counter(),first=dict(sample,busTick=bus))
            group=paths[path]
            group['rows']+=1
            group['bySample'][outcome]+=1
            if outcome in ('matchedWithAxes','axesOnlyLater'):
                relation=self.axis_clocks.classify(key,tick)
                group['readClocks'][relation]+=1
                self.axis_clocks.record_timing(group,key,tick)
                clocks[relation]+=1
                if relation not in clock_refs and relation!='indexUnavailable':
                    sample=self.axis_view(item['ref'])
                    sample['sampleTick']=sample.pop('captureLogTick')
                    same=self.axis_clocks.refs.get((key,tick))
                    source=same[1] if same else self.axis_refs[key]
                    clock_refs[relation]=dict(sample=sample,imu=self.axis_view(source))
            counts[outcome]+=1
            if outcome in witnesses:
                continue
            ref = self.axis_view(item['ref'])
            ref['sampleTick'] = ref.pop('captureLogTick')
            if key:
                ref['sequenceContext'] = self.sequence_context(key)
                self.attach_incomplete_axis(ref,key,outcome)
            if outcome in ('matchedWithAxes','axesOnlyLater','conflictingAxes'):
                ref['captureRowsV1'] = [self.axis_view(self.axis_refs[key])]
                if outcome=='conflictingAxes':
                    ref['captureRowsV1'].append(self.axis_view(self.conflict_refs[key]))
            witnesses[outcome] = ref
        return dict(state='counted',physical=self.sample_counts,duplicateRows=duplicates,
                    bySample=counts,firstByOutcomeV1=witnesses,
                    processorEvidenceV1=dict(byPath=paths,excludedConflictingSamples=counts['conflictingSample'],
                        scope='Marked samples only. Conflicting copies do not select a path. A matching '
                              'axis report or read tick does not prove fresh processing; reused is cached. '
                              'Absent path on a selected legacy row remains unreported.'),
                    readClockV1=dict(self.axis_clocks.summary(clocks),firstByRelation=clock_refs),
                    scope='Export writer only. One result per marked t/busTick through export start. '
                          'Exact IMU keys only; same tick does not prove order or delivery.')

    def frame_tail_overlap(self,state):
        if state!='counted':
            return dict(state=state)
        counts,first=Counter(),{}
        for tail,reads in self.tail_reads.items():
            hits=self.tail_hits.get(tail,{})
            label=('clock-conflict' if 'clockConflict' in hits else
                   'both' if len(hits)==2 else 'same-read' if 'sameRead' in hits else
                   'other-read' if hits else 'no-retained-tail')
            counts[label]+=1
            if label in first:
                continue
            examples=first[label]={}
            for relation,(status,frame) in (hits or {'statusOnly':(next(iter(reads.values())),None)}).items():
                example=examples[relation]=dict(status=self.axis_view(status))
                example['status']['statusTick']=example['status'].pop('captureLogTick')
                if frame:
                    example['frame']=self.axis_view(frame)
                    example['frame']['observedTick']=example['frame'].pop('captureLogTick')
        return dict(state='counted',byTail=dict(counts),matchingFrameRows=self.tail_frame_rows,
                    firstByState=first,scope='Unique status tail identities through export start. '
                    'A frame read is compared to all retained status reads for the same tail. '
                    'Matching frame rows count raw identities. A contradictory clock on either '
                    'side overrides read attribution for the tail; legacy absence is not agreement. '
                    'Physical frame rows include rotations. Not a unique BUS join, selection, delivery or loss.')

    def frame_read_window(self, archive, folded, writer, remaining):
        from ai_log_reader import VIRTUAL_EVENT_FILES, VIRTUAL_FRAME_FILES, neptune_frame_read_key, neptune_source_relation, neptune_status_read_clock, neptune_frame_omission
        clocks,clock_refs=defaultdict(Counter),defaultdict(dict)
        if self.read_overflow:
            return dict(state='status-read-limit')
        def retained():
            # The current archive has one bound export writer. Strip its
            # PID/birth only after the through-start cut on IMU log time.
            for identity,tick in self.capture.items():
                if tick<=self.started_tick:
                    yield identity[2:]
        # Bound the range map to already admitted status generations.
        ranges={k[:2]:None for k,v in self.read_keys.items() if v[1] is not None}
        early_frames={}
        misplaced={}
        def reject(name,row,kind,line,data,start,end):
            if row.get('diagnosticOnly') is not True:
                return
            identity=_deck_bus_identity(row,self.started_tick)
            if identity is None:
                return
            key,tick=identity
            status=self.read_keys.get(key)
            if status and status[1] is not None and tick>=status[1] and key not in misplaced:
                misplaced[key]=self.compact_ref((name,line,start,memoryview(data)[start:end]),kind)

        def observe(name, row, kind, line, data, start, end):
            if name not in VIRTUAL_EVENT_FILES + VIRTUAL_FRAME_FILES:
                return
            source = row.get('source')
            lane = 'dedicatedFrame' if name in VIRTUAL_FRAME_FILES else 'eventFileFrame'
            marked = isinstance(source,dict) and 'neptuneReadV1' in source
            read = neptune_frame_read_key(row) if marked else None
            if marked:
                outcome = self.frame_source_state(row,read)
                self.frame_sources[lane][outcome] += 1
                if outcome=='noRetainedKey':
                    self.frame_retention.observe(read,retained,lambda:_frame_reference(name,line,data,start,end,kind),observed_tick=row['observedTick'])
                if outcome not in self.source_witnesses[lane]:
                    witness = _frame_reference(name,line,data,start,end,kind)
                    if outcome in ('missingAxes','invalidAxes'):
                        self.attach_incomplete_axis(witness,(row['writerPid'],row['writerProcessCreation100ns'],*read),outcome)
                    if outcome in ('matchedWithAxes','axesOnlyLater','conflictingAxes'):
                        exact = row['writerPid'],row['writerProcessCreation100ns'],*read
                        refs = [self.axis_refs[exact]]
                        if outcome=='conflictingAxes':
                            refs.append(self.conflict_refs[exact])
                        witness['captureRowsV1'] = [self.axis_view(ref) for ref in refs]
                    self.source_witnesses[lane][outcome] = witness
                if outcome not in ('invalid','afterExportStart','missing-carrier','empty-carrier','partial'):
                    identity = row['writerPid'],row['writerProcessCreation100ns'],*read
                    self.frame_sequences[lane][self.sequence_context(identity)] += 1
            timing=_deck_frame_clock(row,kind,lane,self.started_tick,clocks,clock_refs,name,line,data,start,end)
            if timing is None:
                return
            key,tick,clock=timing
            generation=key[:2]
            if generation in ranges:
                span=ranges[generation]
                attempt=key[2]
                if span is None:
                    ranges[generation]=[attempt,attempt]
                elif attempt<span[0]:
                    span[0]=attempt
                elif attempt>span[1]:
                    span[1]=attempt
            if 'neptuneUnobservedTailV1' in source:
                from ai_log_reader import neptune_frame_tail,neptune_frame_capture_clock
                tail=neptune_frame_tail(row)
                if isinstance(tail,tuple):
                    imu=(row['writerPid'],row['writerProcessCreation100ns'],*tail)
                    def locations(state):
                        if state in ('invalidAxes','missingAxes') and imu in self.incomplete_axis_refs:
                            return dict(capture=self.axis_view(self.incomplete_axis_refs[imu]))
                        if state=='conflictingAxes':
                            return dict(capture=self.axis_view(self.axis_refs[imu]),
                                        conflict=self.axis_view(self.conflict_refs[imu]))
                        if state=='matchedWithAxes':
                            return dict(capture=self.axis_view(self.axis_refs[imu]))
                        return {}
                    self.frame_tail_capture.observe(self.axis_state(imu,self.started_tick),
                        lambda:_frame_reference(name,line,data,start,end,kind),locations)
                reads=self.tail_reads.get(tail)
                if reads:
                    self.tail_frame_rows+=1
                    hits=self.tail_hits.setdefault(tail,{})
                    disputed=self.tail_clock_conflicts.get(tail)
                    stamp=neptune_frame_capture_clock(row,tail)
                    if disputed is not None or stamp not in ('clock-unreported','both-equal-capture'):
                        # A later good copy cannot repair a contradictory retained clock.
                        if 'clockConflict' not in hits:
                            hits.clear()
                        relation='clockConflict'
                    elif 'clockConflict' in hits:
                        relation='clockConflict'
                    else:
                        relation='sameRead' if key in reads else 'otherRead'
                    if relation not in hits:
                        status_ref=disputed or (reads[key] if key in reads else next(iter(reads.values())))
                        hits[relation]=(status_ref,self.compact_ref((name,line,start,memoryview(data)[start:end]),tick))
            status = self.read_keys.get(key)
            if not status or status[1] is None:
                return
            if tick<status[1]:
                if key not in early_frames:
                    early_frames[key]=self.compact_ref((name,line,start,memoryview(data)[start:end]),tick)
                return
            if key in self.read_frames:
                prior = self.read_frames[key]
                if prior is not None:
                    if 'multipleFrames' not in self.read_examples[status[0]]:
                        self.read_example(status[0],'multipleFrames',(status[3],),
                                          (prior[1],self.compact_ref((name,line,start,memoryview(data)[start:end]),kind)))
                    self.read_frames[key] = None
                return
            clock=neptune_status_read_clock(row,clock,status[1],status[4])
            relation=neptune_frame_omission(row) or neptune_source_relation(marked,read,status[2][2:])
            outcome = ('invalidSourceKey' if relation=='invalid' else
                       'sourceKeyOmitted' if relation.startswith('omitted:') else
                       'sourceKeyConflict' if relation=='different' else
                       'explicitFailure' if kind=='explicit-failure' else
                       clock if clock in ('completedAfterStatus','invalidStatusClock','readClockConflict','captureClockConflict') else
                       'invalidReadClock' if clock not in ('inline','restored','ageUnreported','unreported') else lane)
            self.read_frames[key] = outcome,self.compact_ref((name,line,start,memoryview(data)[start:end]),kind),relation
        incomplete = False
        # Let the canonical parser reject unsupported rotation spellings;
        # a noncanonical-only family must not look like a clean empty read.
        if writer and any(name.startswith(('virtual-gamepad.', 'virtual-gamepad-frames.')) for name in folded):
            budget = [remaining]
            for stem in ('virtual-gamepad','virtual-gamepad-frames'):
                view = _frame_files(archive,folded,writer,budget,stem,None,observe=observe,reject=reject)
                if view and (view['incompleteRead'] or view.get('unexpectedRows')):
                    incomplete = True
        counts = {p:c.copy() for p,c in self.read_counts.items()}
        single_frame_keys = defaultdict(Counter)
        joined,examples=defaultdict(Counter),{}
        gaps,first_gap=defaultdict(Counter),defaultdict(dict)
        quiet,quiet_first=defaultdict(Counter),defaultdict(dict)
        for key,status in self.read_keys.items():
            if status[1] is None:
                continue
            if key in self.unselected_reads:
                conflict=self.unselected_reads[key]
                refs=(status[3],) if conflict==status[3] else (status[3],conflict)
                counts.setdefault(status[0],Counter())['selectionConflict']+=1
                self.read_example(status[0],'selectionConflict',refs)
                continue
            match=self.read_frames.get(key,('noObservedFrame',None,None))
            if key in misplaced:
                counts.setdefault(status[0],Counter())['misplacedFrame']+=1
                refs=(misplaced[key],)
                if match and match[1]:
                    refs+=(match[1],)
                self.read_example(status[0],'misplacedFrame',(status[3],),refs)
                continue
            outcome=match[0] if match else 'multipleFrames'
            if not incomplete and outcome=='noObservedFrame':
                period=status[0]
                span=ranges[key[:2]]
                reason=('earlierOnly' if key in early_frames else 'noSameGeneration' if span is None else
                        'belowRange' if key[2]<span[0] else 'aboveRange' if key[2]>span[1] else 'insideRange')
                gaps[period][reason]+=1
                if status[3] in self.quiet_priors and key not in self.quiet_disqualified:
                    from ai_log_reader import GyroAdmissionWindow
                    n,carrier=self.quiet_priors[status[3]]
                    quiet[period][reason]+=1
                    if reason not in quiet_first[period]:
                        ref=self.axis_view(status[3])
                        ref['sampleTickMs']=ref.pop('captureLogTick')
                        ref['ordinal']=n-1
                        quiet_first[period][reason]=dict(status=ref,carrier=GyroAdmissionWindow._locator(n,carrier))
                if reason not in first_gap[period] and status[3]:
                    ref=self.axis_view(status[3])
                    ref['sampleTickMs']=ref.pop('captureLogTick')
                    witness=first_gap[period][reason]=dict(status=ref,attempt=key[2])
                    if span is not None:
                        witness['attemptRange']=span
                    if key in early_frames:
                        frame=self.axis_view(early_frames[key])
                        frame['observedTick']=frame.pop('captureLogTick')
                        witness['frame']=frame
            counts.setdefault(status[0],Counter())[outcome] += 1
            if match:
                if match[1]:
                    single_frame_keys[status[0]][match[2]]+=1
                # Intersect on the same BUS read and the full selected IMU
                # identity. Equal status/capture and frame/capture totals
                # alone say nothing about this intersection.
                if (not incomplete and not self.capture_partial and match[2]=='same'
                        and outcome in ('dedicatedFrame','eventFileFrame')):
                    imu=status[2]
                    state=self.axis_state(imu,status[1])
                    joined[status[0]][state]+=1
                    if state not in examples and status[3]:
                        source=self.axis_view(status[3])
                        source['sampleTickMs']=source.pop('captureLogTick')
                        frame=self.axis_view(match[1])
                        frame['snapshotKind']=frame.pop('captureLogTick')
                        example=examples[state]=dict(status=source,frame=frame,period=status[0])
                        self.attach_incomplete_axis(example,imu,state)
                        if state in ('matchedWithAxes','axesOnlyLater','conflictingAxes'):
                            example['capture']=self.axis_view(self.axis_refs[imu])
                        if state=='conflictingAxes':
                            example['conflict']=self.axis_view(self.conflict_refs[imu])
                self.read_example(status[0],outcome,(status[3],),(match[1],) if match[1] else ())
        return dict(state='partial' if incomplete else 'counted',statusRows=counts,
                    **({'unmatchedReadV1':dict(byPeriod=dict(gaps),firstByPeriod=dict(first_gap),
                        **({'frameQuietV1':dict(byPeriod=dict(quiet),firstByPeriod=dict(quiet_first),
                            scope='Subset with explicit next-admission confirmation of unchanged frame log '
                                  'throttling. Not a skipped device read or evidence of delivery.')} if quiet else {}),
                        scope='Subset of noObservedFrame. Stable Deck BUS keys through export start on the same '
                              'writer, power and topology. Earlier exact frames precede the status. Numerical '
                              'attempt bounds do not imply continuity, chronology, ACK or loss.')} if gaps else {}),
                    **({'sameReadCaptureV1':dict(byPeriod=dict(joined),firstByOutcome=examples,
                        scope='Unique status read and one eligible frame with identical IMU key. '
                              'Capture log tick versus status, not frame time. No output or ACK inferred.')}
                       if joined else {}),
                    examplesByPeriodV1=dict(self.read_examples),singleFrameImuKeysV1=dict(single_frame_keys),
                    readClockV1=dict(byLane=clocks,firstByState=clock_refs,
                        scope='Stable live Deck frame rows with positive BUS identity through export start, '
                              'independent of status match. Restored completion requires frameCopiesV1. '
                              'Age is observation minus read completion, not device or game latency.'),
                    exampleScopeV1='One example per observed outcome for valid reads through export start. '
                                   'Repeated reads show two statuses; multiple frames show the first two '
                                   'in scan order. misplacedFrame shows the rejected dedicated row first; '
                                   'it takes precedence over admitted frame counts for that status only. '
                                   'Empty frames do not establish loss or absence.',
                    scope='Receipt rows by status tick. Same export writer, power, topology and attempt; '
                          'frame observed from status through export start. A reported read completion after '
                          'the selecting status contradicts the snapshot order. Equal ticks do not prove order. '
                          'Only differing valid IMU keys '
                          'indicate sourceKeyConflict. A lane alone does not establish IMU identity. '
                          'No ACK, loss or game delivery inferred.')

    def input_summary(self):
        # Delay all comparisons until every rotation is known. Bounded
        # examples alone can miss the first differing status occurrence.
        from ai_log_reader import compare_neptune_input,neptune_input_blocker
        if self.input_overflow:
            return dict(state='index-limit',rows=self.input_rows,variantLimit=self.input_limit)
        counts=Counter()
        result=dict(state='reviewed',rows=self.input_rows,comparisons=counts,
                    scope='Explicit status inputs through export start; occurrence counts, not distinct reports.')
        for (key,_,eligible),(n,ref,sample) in self.input_variants.items():
            axes=None
            if (eligible and not self.capture_partial and key in self.axis_refs
                    and key not in self.pre_invalid and key not in self.pre_conflict):
                axes=self.pre_axes[key]
            comparison=compare_neptune_input(sample,axes)
            counts[comparison]+=n
            if comparison=='not-compared':
                reason=neptune_input_blocker(sample,eligible,self.capture_partial,self.capture_carrier,
                                              self.axis_state(key,self.started_tick))
                reasons=result.setdefault('notComparedByReasonV1',{})
                if reason not in reasons:
                    detail=reasons[reason]=dict(rows=0)
                    if ref is not None:
                        status=self.axis_view(ref)
                        status['sampleTickMs']=status.pop('captureLogTick')
                        detail['first']=dict(status=status)
                        if reason in ('invalid-axes','key-without-axes') and key in self.incomplete_axis_refs:
                            detail['first']['capture']=self.axis_view(self.incomplete_axis_refs[key])
                        elif reason=='conflicting-axes' and key in self.axis_refs and key in self.conflict_refs:
                            detail['first'].update(capture=self.axis_view(self.axis_refs[key]),
                                                   conflict=self.axis_view(self.conflict_refs[key]))
                reasons[reason]['rows']+=n
            if comparison=='different' and 'firstDifferenceV1' not in result:
                status=self.axis_view(ref)
                status['sampleTickMs']=status.pop('captureLogTick')
                result['firstDifferenceV1']=dict(status=status,capture=self.axis_view(self.axis_refs[key]))
        return result

    def readiness_window(self):
        examples={}
        for period,items in self.not_ready.items():
            for key,ref,facts in items:
                status=self.axis_view(ref)
                tick=status['sampleTickMs']=status.pop('captureLogTick')
                item=dict(status=status,**facts)
                examples.setdefault(period,[]).append(item)
                if period!='after' and not self.capture_partial:
                    item['sequenceContext']=self.sequence_context(key)
                if period=='after':
                    item['captureState']='after-start-not-compared'
                elif self.capture_partial:
                    item['captureState']='partial'
                elif self.capture_carrier=='missing':
                    item['captureState']='no-capture-carrier'
                elif self.capture_carrier=='empty':
                    item['captureState']='empty-capture-carrier'
                elif key not in self.capture:
                    item['captureState']='no-retained-key'
                elif self.capture[key]>self.started_tick:
                    item['captureState']='only-after-start'
                elif key in self.pre_invalid:
                    item['captureState']='invalid-axes'
                    self.attach_incomplete_axis(item,key,item['captureState'])
                elif key not in self.axis_refs:
                    item['captureState']='key-without-axes'
                    self.attach_incomplete_axis(item,key,item['captureState'])
                elif key in self.pre_conflict:
                    item['captureState']='conflicting-axes'
                else:
                    item['captureState']='consistent-axes'
                    item['capture']=self.axis_view(self.axis_refs[key])
                    item['captureTickMinusStatusMs']=self.pre_axis_tick[key]-tick
                if 'processorInputV1' in item:
                    from ai_log_reader import compare_neptune_input
                    axes=None
                    if (item.pop('_completeStatus') and not self.capture_partial and
                            item['captureState']=='consistent-axes' and item['pairGate'] in ('unreported','no-processor-result')
                            and item['processorPath'] not in ('invalid','unqualified','conflict')):
                        axes=self.pre_axes[key]
                    sample=dict(item['processorInputV1'])
                    sample['captureComparison']=compare_neptune_input(sample,axes)
                    item['processorInputV1']=sample
        return dict(byPeriod=dict(self.readiness),notReadyExamples=examples,
                    **({'processorInputsV1':self.input_summary()} if self.input_rows else {}),
                    processorPathsV1=dict(self.processor_paths),
                    scope='Receipt-bearing selected Neptune status rows only. First four explicit false '
                          'per period in scan order, not distinct reports. Exact-key axes through export '
                          'start only. Equal ticks are unordered. Readiness and Host flags do not explain '
                          'each other or prove submission, loss or delivery.')

    def match_window(self):
        # Evaluate only after reading all rotations, regardless of ZIP order.
        from ai_log_reader import NEPTUNE_SEQUENCE_SCOPE
        rows, sequences = {}, Counter()
        for period, keys in self.status_periods.items():
            if keys:
                counts = Counter()
                for key, n in keys.items():
                    if period!='after':
                        sequences[self.sequence_context(key)]+=n
                    first = self.capture.get(key)
                    counts['noRetainedKey' if first is None else
                           'throughStart' if first <= self.started_tick else 'onlyAfterStart'] += n
                rows[period] = dict(counts)
        # Older SD exports have no frame-side sample key. Anchor a bounded
        # status-to-IMU example without inferring a frame or Host submission.
        witnesses = {}
        for key,ref in self.status_refs.items():
            if key not in self.axis_refs or key in self.pre_invalid:
                continue
            delta = self.pre_axis_tick[key]-self.status[key]
            outcome = ('conflictingAxes' if key in self.pre_conflict else
                       'before' if delta<0 else 'after' if delta>0 else 'sameTick')
            if outcome in witnesses:
                continue
            status = self.axis_view(ref)
            status['sampleTickMs'] = status.pop('captureLogTick')
            captures = [self.axis_view(self.axis_refs[key])]
            if outcome=='conflictingAxes':
                captures.append(self.axis_view(self.conflict_refs[key]))
            witnesses[outcome] = dict(status=status,captureRowsV1=captures,
                                      sequenceContext=self.sequence_context(key))
        return dict(statusRows=rows,processorReadinessV1=self.readiness_window(),
                    **({'captureCoverageV1':'partial'} if self.capture_partial else {}),
                    sequenceContextV1=dict(rows=sequences,scope=NEPTUNE_SEQUENCE_SCOPE),
                    axisWitnessesV1=dict(examples=witnesses,scope='First key per outcome in scan order. Earliest '
                        'retained six-axis tick versus earliest status for that key, both through export start. '
                        'Conflicts show two distinct axis values. No frame, ordering within a tick or delivery proof.'),
                    scope='Receipt-bearing status rows by sample tick versus export start; '
                    'earliest retained exact-key capture t, not axis validation, write order or delivery.')

    def result(self):
        timing, axes = Counter(), Counter()
        for key,tick in self.status.items():
            if key not in self.capture:
                continue
            first = self.capture[key]
            timing['before' if first < tick else 'after' if first > tick else 'sameTick'] += 1
            axes['conflicting' if key in self.conflicting else 'invalid' if key in self.invalid else
                 'consistent' if key in self.axes else 'missing'] += 1
        return dict(matchedKeys=sum(timing.values()),firstCaptureVsFirstStatus=dict(timing),
                    **({'captureCoverageV1':'partial'} if self.capture_partial else {}),
                    captureAxes=dict(axes),scope='Earliest retained producer ticks per matched key, not processing order. '
                    'Consistent counts parsed records only, including parseable tails. Partial coverage cannot '
                    'certify a status input comparison. '
                    'Status keys do not verify axis values or device delivery.')


def _capture_volume_rows(rows,data,writer,started,volume,name,prefix_marks=None):
    from ai_log_reader import capture_volume_key, capture_volume_add, capture_physical_volume
    physical={}
    complete=data.rfind(b'\n')+1
    raw=memoryview(data)
    segment=None
    from log_lane_audit import _native_low_row_spans, _reported_writer_bucket
    volume.update(memberBytes=len(data),nonObjectOrBlankBytes=len(data),byWriter={})
    for line,row,start,end in _native_low_row_spans(data,rows):
        if prefix_marks:
            segment=prefix_marks.before(start,capture=True)
        relation=_reported_writer_bucket(row.get('writerPid'),row.get('writerProcessCreation100ns'),writer)
        if end<=complete:
            key=capture_volume_key(row,relation,started)
            capture_volume_add(physical,key,name,line,start,raw[start:end],row=row)
            if segment is not None:
                capture_volume_add(segment,key,name,line,start,raw[start:end],row=row)
        kind=row.get('kind')
        if kind=='controller-family-imu':
            kind='neptune-imu' if row.get('family')=='neptune-hid' else 'other-or-unknown-imu'
        elif kind not in ('sample','sample-queue-drop'):
            kind='otherObject'
        groups=volume['byWriter'].setdefault(relation,{})
        cell=groups.setdefault(kind,dict(rows=0,physicalLineBytes=0))
        cell['rows']+=1
        cell['physicalLineBytes']+=end-start
        volume['nonObjectOrBlankBytes']-=end-start
        if relation=='export-writer' and started is not None:
            tick=row.get('t')
            period=('unknown' if type(tick) is not int or not 0<=tick<2**64 else
                    'beforeStart' if tick<started else 'atStart' if tick==started else 'afterStart')
            cell.setdefault('bytesByRowTick',Counter())[period]+=end-start
        yield line,row
    volume['physicalVolumeV1']=capture_physical_volume(physical,len(data),len(data)-complete)


def _gyro_admission_pairs(archives, windows, queues, conflicts_by_writer):
    """Compare distinct verified ZIPs; do not synthesize one continuous stream."""
    from ai_log_reader import gyro_cross_queue_conflict, gyro_queue_regression, gyro_gate_observation
    first={}
    for i,item in enumerate(archives[:16]):
        sha=item['zipSha256']
        if sha in windows:
            first.setdefault(sha,i)

    def locator(index,n):
        digest,tick,name,line,start,size=index[n]
        return dict(ordinal=n,sampleTickMs=tick,member=name,line=line,byteOffset=start,
                    byteLength=size,rawLineSha256=digest.hex())

    pairs=[]
    for sha,i in first.items():
        writer,op,left=windows[sha]
        for other,j in first.items():
            peer,second,right=windows[other]
            if i>=j or writer!=peer:
                continue
            pair=dict(inputIndex=i,archiveSha256=sha,otherInputIndex=j,otherArchiveSha256=other,
                      exportOperationId=op['id'],otherExportOperationId=second['id'])
            pairs.append(pair)
            if writer in conflicts_by_writer:
                pair.update(state='running-marker-conflict',markerEvidenceV1=conflicts_by_writer[writer])
                continue
            if left is None or right is None:
                pair.update(state='index-limit')
                continue
            shared=left.keys() & right.keys()
            conflicts=sorted(n for n in shared if left[n][0]!=right[n][0])
            if conflicts:
                n=conflicts[0]
                pair.update(state='conflicting-copies',conflictingOrdinals=len(conflicts),
                            example=dict(left=locator(left,n),right=locator(right,n)))
                continue
            # A monotone individual index need not agree with the other
            # writer-clock observations. Check the combined ordering first.
            merged=left | right
            order=sorted(merged)
            for a,b in zip(order,order[1:]):
                t,u=merged[a][1],merged[b][1]
                if u<=t or (t and u-t<1000*(b-a)):
                    def endpoint(n):
                        source=right if n in right else left
                        return dict(locator(source,n),archiveSha256=other if n in right else sha)
                    pair.update(state='clock-or-cadence-conflict',ordinals=[a,b],
                                conflictRowsV1=[endpoint(a),endpoint(b)])
                    break
            else:
                # Both own-archive checks passed. A later retained status
                # may nevertheless contradict the peer's earlier counter.
                # Only n <= due and tick > snapshot is impossible. Do not
                # impose ZIP order, or treat equal ticks as a causal order.
                for queue_sha,status_sha,index in ((sha,other,right),(other,sha,left)):
                    cut=queues.get(queue_sha)
                    if not cut or cut['state']!='compared':
                        continue
                    snapshot=(queue_sha,cut['snapshotTickMs'],cut['gyroStatusDueV1'])
                    if conflict:=gyro_cross_queue_conflict(snapshot,status_sha,index):
                        pair.update(state='cross-queue-clock-conflict',queueConflictV1=conflict)
                        break
                if 'queueConflictV1' in pair:
                    continue
                cuts=[(key,cut['snapshotTickMs'],cut['gyroStatusDueV1'])
                      for key in (sha,other) if (cut:=queues.get(key)) and cut['state']=='compared']
                if len(cuts)==2 and (regression:=gyro_queue_regression(*cuts)):
                    pair.update(regression)
                    continue
                # The optional watermark is independent of status-row overlap.
                # Only snapshot ticks (never input order) order the observations.
                if len(cuts)==2 and cuts[0][1]!=cuts[1][1]:
                    (prev,t0,d0),(curr,t1,d1)=sorted(cuts,key=lambda c:c[1])
                    before=queues[prev].get('lastGateOffV1')
                    after=queues[curr].get('lastGateOffV1')
                    if before and after:
                        gate=gyro_gate_observation((d0,before['ordinal']),d1,after['ordinal'])
                        pair['gyroGateObservationV1']=dict(gate,previousZipSha256=prev,zipSha256=curr,
                            previousSnapshotTickMs=t0,snapshotTickMs=t1)
                def interior(target,source):
                    low,high=min(target),max(target)
                    found=sorted(n for n in source.keys()-target.keys() if low<n<high)
                    return dict(count=len(found),examples=[locator(source,n) for n in found[:2]])
                pair.update(state='compared',identicalOrdinals=len(shared),
                            leftInteriorSeenInRight=interior(left,right),
                            rightInteriorSeenInLeft=interior(right,left))
    return pairs


def verify_neptune_streams(report, zip_paths):
    from ai_log_reader import MAX_MEMBER, MAX_MEMBERS, MAX_TOTAL, checked_zip_member_bytes, capture_queue_progress, capture_queue_snapshot_fields
    from log_lane_audit import (AUDIT_MANIFEST_NAME, GyroAdmissionAudit, NeptuneReportLinks, canonical_log_name,
                                canonical_gyro_samples, event_name, gyro_neptune_evidence, load_rows, neptune_capture_evidence)
    scope = 'Recompute root Neptune rows, links, queue notices and timing; not snapshots or hardware delivery.'
    # A legacy report without packing remains readable, but its version
    # cannot qualify an added process total that its replay would ignore.
    if report.get('neptuneStreamReplayVersion') != 3 and any(
            'neptuneProcessPackingV1' in item.get('commonEvidence',{}) for item in report.get('archives',())):
        return dict(state='incomplete-or-mismatch',countsByState={'packing-requires-v3':1},scope=scope)
    if 'neptuneStreamReplayVersion' not in report:
        return dict(state='not-versioned', countsByState={}, scope=scope)
    version = report['neptuneStreamReplayVersion']
    if type(version) is not int or version not in (1,2,3):
        return dict(state='incomplete-or-mismatch',countsByState={'unsupported-neptune-version':1},scope=scope)
    if version >= 2:
        scope = ('Recompute root Neptune rows, links, timing, notices, motion and queue snapshot attribution; '
                 'not copy receipts, hardware delivery or writer authentication.')
    checks, counts, receipts, matches = {}, Counter(), {}, {}
    selections, selection_times, match_windows, neutral_plans, pair_gates = {}, {}, {}, {}, {}
    missing_samples={}
    host_bindings={}
    trigger_gates={}
    frame_sources, controller_samples, crossings = {}, {}, {}
    legacy_clocks, sample_contexts, queue_notices, io_snapshots = {}, {}, {}, {}
    gate_snapshots,gate_operations = {},{}
    capture_volumes={}
    admission_views={}
    admission_conflicts={}
    admission_queues={}
    admission_windows={}
    running_markers=defaultdict(dict)
    io_operations={}
    capture_prefixes=_FramePrefixIndex(report['archives'],sample_bases=('input-capture.jsonl',))
    sequences = defaultdict(list)
    displayed = {a.get('zipSha256') for a in report['archives'][:16] if isinstance(a.get('zipSha256'),str)}
    from log_lane_audit import neptune_root_stream as root_stream
    def encode(rows, links, timing, notices, snapshot=None, packing=None):
        return json.dumps([sorted(rows),links,timing,notices,snapshot if version >= 2 else None,packing if version == 3 else None],sort_keys=True)
    for item in report['archives']:
        sha = item.get('zipSha256')
        if (not isinstance(sha,str) or not re.fullmatch('[0-9a-f]{64}',sha) or
                item.get('memberReadCoverageComplete') is not True or item.get('crcFirstBadEntry') is not None):
            counts['neptune-unqualified-input'] += 1
            continue
        common = item['commonEvidence']
        links = common.get('neptuneReportLinksV1')
        if links is not None:
            links = {k:v for k,v in links.items() if k != 'copySnapshotV1' and (version >= 2 or k != 'captureQueueSnapshotV1')}
        rows = [(m['file'],m['archiveEntryOccurrence'],key,m[key]) for m in item['files']
                if root_stream(m['file']) and not m.get('containerOnly')
                for key in ('gyroNeptuneEvidenceV1','neptuneCaptureV1') if key in m]
        expected = encode(rows,links,common.get('neptuneExportTimingV1'),common.get('inputCaptureQueueNoticesV1'),
                          common.get('neptuneMotionSnapshotV1'),common.get('neptuneProcessPackingV1'))
        fields = common.get('inputCaptureQueueEvidence',{}).get('reported') if version == 3 else None
        if 'gyroStatusAdmissionsV1' in common and (version != 3 or not isinstance(common['gyroStatusAdmissionsV1'],dict)):
            counts['invalid-gyro-status-admissions'] += 1
            continue
        admission_expected = json.dumps(common.get('gyroStatusAdmissionsV1'),sort_keys=True)
        pending = [(None,None,(sha,expected,fields,admission_expected))]
        if sha in checks and checks[sha] != pending:
            counts['neptune-same-archive-conflict'] += 1
        checks[sha] = pending

    def verify(archive, _member, payload):
        sha, expected, fields, admission_expected = payload
        if len(archive.infolist()) > MAX_MEMBERS:
            return 'neptune-member-limit'
        gate_read={}
        writer, pid, _, _, error, operation = _read_mouse_manifest_context(archive,
            gate_read=gate_read if version==3 and sha in displayed else None)
        if error:
            return 'neptune-manifest-read-failed'
        started_tick = int(operation['startedTickMs']) if operation else None
        observation = NeptuneMatchedCapture(started_tick) if version == 3 and sha in displayed else None
        links = NeptuneReportLinks(archive.namelist(),started_tick,
                                   observe_key=observation.observe if observation else None)
        if links.names[AUDIT_MANIFEST_NAME.casefold()] != 1:
            writer = None
        # Read the existing bounded receipts once, before the stream pass, so
        # notice ordinals are compared only with a writer-bound queue snapshot.
        snapshot = None
        queue, bound, gates = {}, {}, {}
        if version >= 2:
            io_view={} if observation else None
            build={} if observation else None
            gate_view={} if observation else None
            snapshot, queue = _replay_neptune_receipts(archive,links.names,writer,pid,operation,bound,gates,
                                                       io_view,build,gate_view,manifest_read=gate_read.get('manifest'))
            if gate_view:
                gate_snapshots[sha]=gate_view
                gate_operations[sha]=operation
            if build and (marker:=build.get('reportedCompiledMarker')):
                running_markers[writer][sha]=marker
            if io_view:
                io_snapshots[sha]=io_view
                io_operations[sha]=operation
                observation.bind_io_targets(io_view)
                starts=io_view.get('rotationStartsV1',{})
                if starts.get('state')=='reported':
                    observation.frame_retention.rotation_ticks=tuple(starts['ticks'])
        from ai_log_reader import NEPTUNE_CAPTURE_FILES, capture_rotation_boundary, unique_export_member
        if observation:
            # An alias-only rotation is not visited by the canonical stream
            # loop. It must still prevent certification of another member.
            from ai_log_reader import neptune_capture_carrier
            observation.capture_carrier=neptune_capture_carrier(archive.infolist())
            observation.capture_partial=any(links.names[n] and not unique_export_member(archive.infolist(),n)
                                            for n in NEPTUNE_CAPTURE_FILES)
        edges={}
        track_edges=(sha in io_snapshots and io_snapshots[sha].get('rotation',{}).get('lastFailure')
                     and [links.names[n] for n in NEPTUNE_CAPTURE_FILES]==[1,1,0,0])
        notice_window=None
        if observation and started_tick is not None and writer:
            from ai_log_reader import CaptureNoticeWindow
            notice_window=CaptureNoticeWindow(dict(bound,status='writer-bound') if bound else None,started_tick)
        admission_audit = GyroAdmissionAudit(archive.infolist(),writer,operation) if version == 3 else None
        observed, occurrences, total = [], Counter(), 0
        periods = defaultdict(lambda: defaultdict(Counter))
        from ai_log_reader import output_neutral_plan, neptune_pair_gate, neptune_processor_path
        from ai_log_reader import gyro_host_binding, motion_trigger_gate
        triggers_by_selection={}
        plans, gates_by_selection, missing, bindings_by_selection = {}, {}, {}, {}
        def timed_selection(period,condition,label,row,*,location=None):
            periods[period][condition][label] += 1
            bucket = plans.setdefault(period,{}).setdefault(condition,{}).setdefault(label,Counter())
            bucket[output_neutral_plan(row)] += 1
            pair=gates_by_selection.setdefault(period,{}).setdefault(condition,{}).setdefault(label,Counter())
            gate=neptune_pair_gate(row)
            pair[gate]+=1
            binding=gyro_host_binding(row)
            counts_by_binding=bindings_by_selection.setdefault(period,{}).setdefault(condition,{}).setdefault(label,Counter())
            counts_by_binding[binding]+=1
            triggers=triggers_by_selection.setdefault(period,{}).setdefault(condition,{}).setdefault(label,Counter())
            triggers[motion_trigger_gate(row)]+=1
            # No selected receipt exists for this branch. Do not fabricate
            # a report key or count these as processor failures.
            if row.get('neptuneSampleCurrent') is False:
                key=period,condition,label
                cell=missing.setdefault(key,dict(rows=0,processorPaths=Counter(),pairGates=Counter()))
                path=neptune_processor_path(row)
                cell['rows']+=1
                cell['processorPaths'][path]+=1
                cell['pairGates'][gate]+=1
                if location is not None and 'first' not in cell:
                    member_name,line,start,raw=location
                    ref=cell['first']=dict(member=member_name,line=line,byteOffset=start,
                        byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest(),
                        lfTerminated=bool(raw and raw[-1]==10),pairGate=gate,processorPath=path)
                    if period!='unknown':
                        ref['sampleTickMs']=row['sampleTickMs']
        for member in archive.infolist():
            name = member.filename
            if member.is_dir() or not root_stream(name):
                continue
            total += member.file_size
            if member.file_size > MAX_MEMBER or total > MAX_TOTAL:
                return 'neptune-byte-budget-exceeded'
            data = checked_zip_member_bytes(member,archive.read(member))
            rows, quality = load_rows(data,compact_quality=True)
            if canonical_log_name(name) == 'input-capture.jsonl':
                key = 'neptuneCaptureV1'
                selected = NeptuneSelectedBytes(data) if observation and links.names[name.casefold()] == 1 else None
                if observation and (not selected or member.orig_filename!=name):
                    observation.capture_partial=True
                measured=rows
                if selected and member.orig_filename==name:
                    member_volume={}
                    capture_volumes.setdefault(sha,{})[name]=member_volume
                    marks=capture_prefixes.observe(sha,'input-capture.jsonl',name,data,None,volume=member_volume)
                    measured=_capture_volume_rows(rows,data,writer,started_tick,member_volume,name,marks)
                view = neptune_capture_evidence(measured,writer,links,name,data=data,
                                                selected_line=selected.observe if selected else None)
                del measured
                if selected and member.orig_filename==name:
                    physical=member_volume['physicalVolumeV1']
                    if physical['unclassifiedCompleteBytes'] or physical['unterminatedTailBytes']:
                        observation.capture_partial=True
                if selected:
                    if track_edges and name in NEPTUNE_CAPTURE_FILES[:2]:
                        edges[name]=_capture_rotation_endpoint(name,data,rows,quality,writer)
                    observation.controller_rows(name,data,rows,writer,quality=quality,notice_window=notice_window)
                if selected and selected.rows:
                    sequences[sha].append(dict(file=name,selectedRows=selected.rows,missingRevSeq=selected.legacy,
                                               selectedSha256=selected.digest.hexdigest()))
                del selected
            else:
                key = 'gyroNeptuneEvidenceV1'
                samples = [(i,row) for i,row in rows if event_name(row)=='gyro-status-second']
                if admission_audit:
                    admission_audit.observe(name,data,quality,samples)
                samples = canonical_gyro_samples(samples)
                if observation:
                    observation.observe_quiet_carriers(name,samples,admission_audit.window)
                    observation.missing_status_rows(name,data,samples,writer)
                view = gyro_neptune_evidence(samples,writer,links,name,
                    observe_selection=timed_selection if observation else None,
                    observe_unselected=(observation.observe_unselected if observation and
                                        links.names[name.casefold()]==1 and member.orig_filename==name else None),
                    data=data if observation else None) if samples else None
                if view and links.names[name.casefold()] > 1:
                    view['ambiguousMemberV1'] = True
            if view:
                observed.append((name,occurrences[name],key,view))
            occurrences[name] += 1
        joined = links.evidence()
        if version >= 2 and joined is not None:
            joined['captureQueueSnapshotV1'] = queue
        actual = encode(observed,joined,links.timing_evidence(),
                        links.queue_notices() if links.drop_notices else None,snapshot,queue.get('neptunePackingV1'))
        if actual != expected:
            return 'neptune-stream-mismatch'
        if admission_audit:
            admissions = admission_audit.evidence()
            if json.dumps(admissions,sort_keys=True) != admission_expected:
                return 'gyro-status-admissions-mismatch'
            if admissions and sha in displayed:
                admission_views[sha] = admissions
                if conflict:=admission_audit.window.conflict_evidence(admissions['state']):
                    admission_conflicts[sha]=conflict
                boundary=admission_audit.window.queue_boundary(admissions,
                    dict(bound,status='writer-bound') if bound else None,started_tick)
                if boundary:
                    admission_queues[sha]=boundary
                if (admissions['state']=='observed' and not admissions['rows'].get('saturated')
                        and (not boundary or boundary['state']=='compared')):
                    # At most 16 x 8192 retained references; no raw payloads.
                    index=None
                    if admissions['uniqueThroughStart']<=8192:
                        index={n:ref for n,ref in admission_audit.window.index.items() if ref[1]<=started_tick}
                    admission_windows[sha]=writer,operation,index
                    if observation:
                        observation.bind_quiet_priors(index)
        if observation and observation.io_targets:
            observation.finish_io_targets(io_snapshots[sha])
        if len(edges)==2:
            boundary=capture_rotation_boundary(io_snapshots[sha],*(edges[n] for n in NEPTUNE_CAPTURE_FILES[:2]))
            if boundary:
                io_snapshots[sha]['rotationBoundary']=boundary
        if observation:
            # Join flags and selection on the same verified periodic row, not
            # by pairing the two marginal totals in the decision summary.
            by_condition = defaultdict(Counter)
            for _, _, key, group in observed:
                if key != 'gyroNeptuneEvidenceV1' or group.get('ambiguousMemberV1'):
                    continue
                own = group['byWriter'].get('export-writer',{})
                for condition, labels in own.get('selectionByConditionV1',{}).items():
                    for label, count in labels.items():
                        if label != 'invalid':
                            by_condition[condition][label] += count
            if by_condition:
                selections[sha] = {condition:dict(labels) for condition,labels in by_condition.items()}
                if periods:
                    combined = defaultdict(Counter)
                    for groups in periods.values():
                        for condition, labels in groups.items():
                            combined[condition].update(labels)
                    if combined != by_condition:
                        return 'neptune-selection-period-mismatch'
                    selection_times[sha] = {p:{c:dict(v) for c,v in groups.items()} for p,groups in periods.items()}
                    if any(set(counts) != {'unreported'} for groups in plans.values()
                           for labels in groups.values() for counts in labels.values()):
                        neutral_plans[sha] = plans
                    if any(set(counts) != {'unreported'} for groups in gates_by_selection.values()
                           for labels in groups.values() for counts in labels.values()):
                        pair_gates[sha] = gates_by_selection
                    if any(set(counts) != {'unreported'} for groups in bindings_by_selection.values()
                           for labels in groups.values() for counts in labels.values()):
                        host_bindings[sha]=bindings_by_selection
                    if any(set(counts) != {'unreported'} for groups in triggers_by_selection.values()
                           for labels in groups.values() for counts in labels.values()):
                        trigger_gates[sha]=triggers_by_selection
                    if missing:
                        missing_samples[sha]=dict(groups=[
                            dict(period=p,condition=c,selection=label,**cell)
                            for (p,c,label),cell in sorted(missing.items())],
                            scope='Writer-bound Neptune statuses explicitly reporting no current sample. '
                                  'First physical observation per group in scan order, not an outage start. '
                                  'Subset of selection timing; not processor failure, packet loss or duration.')
                        if bus_join:=observation.missing_status_result(admission_audit,notice_window,io_snapshots.get(sha,{}),admissions=admissions,
                                boundary=admission_queues.get(sha),overflow=links.overflow):
                            missing_samples[sha]['sampleBusJoinV1']=bus_join
        if observation and not links.overflow and observation.crossing_keys:
            crossed = observation.crossing_keys
            crossings[sha] = dict(state='counted',keys=len(crossed),rows=sum(crossed.values()),
                onlyAfterStartKeys=sum(observation.capture[k]>started_tick for k in crossed),
                first=observation.crossing_ref,
                scope='Exact writer IMU keys with capturedAt <= export start < t. Physical rows, not offers. '
                      'Log ticks do not establish write or delivery time.')
        if observation:
            if links.drop_notices or (notice_window is not None and bound.get('evictionBatchesV1',{}).get('affected')):
                queue_notices[sha]=dict(members=links.drop_notices,
                    scope='Observed eligible export-writer notices, including after export start. Empty members '
                          'do not establish file coverage or absence of evictions. Context slots '
                          'are a subset of reported evictions. Missing counters unknown. Not hardware loss.')
                if notice_window is not None:
                    if sum(notice_window.rows.values())!=sum(
                            m['validRows']+m['invalidRows'] for m in links.drop_notices.values()):
                        return 'queue-notice-window-mismatch'
                    queue_notices[sha]['noticeWindowV1']=notice_window.summary()
                if not observation.deck_context_seen:
                    gaps={name:view['afterDropV1'] for name,view in observation.config_comparisons.items()
                          if 'afterDropV1' in view}
                    if gaps:
                        queue_notices[sha]['afterDropByMemberV1']=gaps
            if observation.deck_context_seen:
                from ai_log_reader import SAMPLE_CONTEXT_SCOPE
                sample_contexts[sha]=dict(members=observation.context_members,
                    recipeRowsV1=observation.recipe_rows,firstRecipeByStateV1=observation.recipe_refs,
                    configRowsV1=observation.config_rows,firstConfigByStateV1=observation.config_refs,
                    configComparisonsV1=observation.config_comparisons,
                    firstRefreshByStateV1=observation.context_refs,scope=SAMPLE_CONTEXT_SCOPE)
                if observation.missing_bus_rows:
                    sample_contexts[sha]['missingSelectionBusV1']=observation.missing_bus_result(links.overflow)
                if observation.refresh_refs:
                    sample_contexts[sha]['firstRefreshByReasonV1']=observation.refresh_refs
            clock = observation.legacy_clock(links.overflow)
            if clock:
                legacy_clocks[sha] = clock
            controller = observation.controller_result(links.overflow)
            if controller:
                controller_samples[sha] = controller
        # A frame may be the only surviving Deck stream. Do not require
        # an indexed IMU or gyro status before checking its bounded carriers.
        if observation and not links.overflow and started_tick is not None and writer:
            read_window = observation.frame_read_window(archive,links.names,writer,MAX_TOTAL-total)
            if observation.tail_reads:
                from ai_log_reader import VIRTUAL_FRAME_FILES,VIRTUAL_EVENT_FILES
                state=read_window['state']
                if state=='counted' and not any(links.names[n.casefold()] for n in VIRTUAL_FRAME_FILES+VIRTUAL_EVENT_FILES):
                    state='missing-carrier'
                zero=missing_samples[sha]['sampleBusJoinV1']['zeroTailV1']
                zero['frameTailOverlapV1']=observation.frame_tail_overlap(state)
            tail_fields=observation.frame_tail_capture.fields(observation.capture_partial or read_window['state']!='counted',
                                                               observation.capture_carrier)
            tail_fields.update(observation.frame_retention.fields(observation.capture_partial or read_window['state']!='counted'))
            if observation.frame_sources or tail_fields:
                from ai_log_reader import NEPTUNE_SEQUENCE_SCOPE
                frame_sources[sha] = dict(state=read_window['state'],byLane=observation.frame_sources,
                    **tail_fields,
                    firstByOutcomeV1=observation.source_witnesses,
                    sequenceContextV1=dict(byLane=observation.frame_sequences,scope=NEPTUNE_SEQUENCE_SCOPE),
                    scope='Marked Domain frame rows of the export writer, not distinct packets or Host ACKs. '
                          'Capture references use earliest retained axis tick for consistent keys, '
                          'or two different six-axis observations for a conflict. '
                          'Compare exact IMU identity and six-axis observations through export start only; '
                          'equal ticks do not establish order. No admission, loss or delivery inferred.')
        if observation and not links.overflow and started_tick is not None and links.status:
            window = observation.match_window()
            groups = window['statusRows'].values()
            if (sum(sum(g.values()) for g in groups) != sum(links.status.values()) or
                    sum(g.get('throughStart',0)+g.get('onlyAfterStart',0) for g in groups)
                    != joined['statusRowsWithCapture']):
                return 'neptune-status-match-window-mismatch'
            if 'statusRows' in read_window and (
                    {p:sum(c.values()) for p,c in read_window['statusRows'].items()} !=
                    {p:sum(c.values()) for p,c in window['statusRows'].items()}):
                return 'neptune-frame-read-count-mismatch'
            window['frameReadCoverageV1'] = read_window
            match_windows[sha] = window
        if observation and not links.overflow and joined and joined.get('matchedKeys'):
            matches[sha] = observation.result()
            if matches[sha]['matchedKeys'] != joined['matchedKeys']:
                return 'neptune-observed-key-count-mismatch'
        if version == 3 and bound:
            if json.dumps(fields,sort_keys=True) != json.dumps(bound,sort_keys=True):
                return 'input-capture-queue-counters-mismatch'
            if sha in displayed:
                receipts[sha] = operation,bound,gates
        return 'verified'

    result = _verify_zip_checks(checks,counts,zip_paths,verify,'no-audited-zip-inputs',scope)
    # Bind only replayed, operation-qualified runtime markers, never disk
    # hashes. A third unmarked export must not bridge conflicting builds.
    conflicts_by_writer={}
    for writer,markers in running_markers.items():
        if len(set(markers.values()))>1:
            left=min(markers)
            right=min(k for k in markers if markers[k]!=markers[left])
            conflicts_by_writer[writer]=[dict(archiveSha256=k,member='log-export-availability.json',
                reportedCompiledMarker=markers[k]) for k in (left,right)]

    def blocked_progress(writer,op):
        evidence=conflicts_by_writer.get((str(writer[0]),writer[1]))
        if evidence:
            return dict(comparison='running-marker-conflict',ordinal=int(op['ordinal']),
                        delta=None,markerEvidenceV1=evidence)
    if result['state'] == 'verified' and matches:
        result['matchedCaptureEvidenceV1'] = matches
    if result['state']=='verified' and admission_views:
        result['gyroStatusAdmissionsByArchiveV1'] = admission_views
        if admission_queues:
            result['gyroAdmissionQueuesV1']=admission_queues
        if admission_conflicts:
            result['gyroAdmissionConflictsV1']=admission_conflicts
        pairs=_gyro_admission_pairs(report['archives'],admission_windows,admission_queues,conflicts_by_writer)
        if pairs:
            result['gyroAdmissionPairsV1']=dict(pairs=pairs,ordinalLimitPerArchive=8192,
                scope='Distinct verified ZIPs among first 16 inputs, same reported writer PID and birth. '
                      'Left/right follow input order, each through its own export start. Only observed, '
                      'unsaturated indexes. Interior examples point to the other ZIP. No combined loss, '
                      'delivery, operation independence or device-sample inference.')
    if result['state']=='verified' and capture_volumes:
        result['captureVolumeByArchiveV1']={sha:dict(members=members,
            scope='Uncompressed physical lines in unique capture members. Classify by reported kind and writer, '
                  'not offer count, valid measurements, device rate or delivery. Row ticks are not write times. '
                  'Repeated lines and re-exported files count in each archive.') for sha,members in capture_volumes.items()}
        capture_prefixes.attach(result['captureVolumeByArchiveV1'])
    if result['state'] == 'verified' and gate_snapshots:
        result['detailGatesByArchiveV1']=gate_snapshots
        gate_windows=_verified_gate_windows(report['archives'],gate_snapshots,gate_operations,conflicts_by_writer)
        if gate_windows:
            result['detailGateWindowsV1']=gate_windows
    if result['state'] == 'verified' and io_snapshots:
        result['captureIoByArchiveV1'] = io_snapshots
        from ai_log_reader import capture_io_progress
        windows,seen=[],{}
        for index,item in enumerate(report['archives'][:16]):
            sha=item['zipSha256']
            op=io_operations.get(sha)
            if not op:
                continue
            writer=op['writerPid'],op['writerProcessCreation100ns']
            progress,update=capture_io_progress(io_snapshots[sha],int(op['ordinal']),writer,seen)
            if progress:
                if blocked:=blocked_progress(writer,op):
                    progress,update=blocked,{}
                windows.append(dict(inputIndex=index,archiveSha256=sha,progress=progress))
                seen.update(update)
        if windows:
            result['captureIoWindowsV1']=windows
    if result['state'] == 'verified' and queue_notices:
        result['captureQueueNoticesV1'] = queue_notices
    if result['state'] == 'verified' and sample_contexts:
        result['sampleContextV1'] = sample_contexts
    if result['state'] == 'verified' and legacy_clocks:
        result['legacyClockV1'] = legacy_clocks
    if result['state'] == 'verified' and crossings:
        result['crossingKeysV1'] = crossings
    if result['state'] == 'verified' and controller_samples:
        result['controllerSamplesV1'] = controller_samples
    if result['state'] == 'verified' and frame_sources:
        result['frameMotionSourceV1'] = frame_sources
    if result['state'] == 'verified' and match_windows:
        result['statusMatchTimingV1'] = match_windows
    if result['state'] == 'verified' and selections:
        result['selectionByConditionV1'] = selections
        if selection_times:
            result['selectionTimingV1'] = selection_times
        if neutral_plans:
            result['neutralPlanBySelectionV1'] = neutral_plans
        if pair_gates:
            result['neptunePairGateBySelectionV1'] = pair_gates
        if missing_samples:
            result['neptuneNoSnapshotV1']=missing_samples
        if host_bindings:
            result['gyroHostBindingBySelectionV1']=host_bindings
        if trigger_gates:
            result['motionTriggerGateBySelectionV1']=trigger_gates
    if result['state'] == 'verified' and sequences:
        # One representative per distinct ZIP, preserving report order.
        first, copies = {}, defaultdict(list)
        for index,item in enumerate(report['archives'][:16]):
            sha = item['zipSha256']
            if sha in first or sha not in sequences:
                continue
            first[sha] = index
            for digest in {m['selectedSha256'] for m in sequences[sha]}:
                copies[digest].append(index)
        result['captureSequencesV1'] = {}
        for sha,index in first.items():
            for member in sequences[sha]:
                member['otherInputIndices'] = [i for i in copies[member['selectedSha256']] if i != index]
            result['captureSequencesV1'][sha] = dict(members=sequences[sha],
                scope='Ordered eligible export-writer IMU lines including delimiters per unique root member. '
                      'Same selected bytes across distinct displayed ZIPs do not prove whole-file equality or independent samples. '
                      'Missing revision/sequence cannot establish report identity.')
    if result['state'] == 'verified' and receipts:
        windows, seen = [], {}
        for index,item in enumerate(report['archives'][:16]):
            sha = item['zipSha256']
            if sha not in receipts:
                continue
            op, fields, gates = receipts[sha]
            writer = op['writerPid'],op['writerProcessCreation100ns']
            if blocked:=blocked_progress(writer,op):
                progress,update=blocked,{}
            else:
                progress, update = capture_queue_progress(fields,int(op['ordinal']),writer,seen,gates=gates)
            seen.update(update)
            snapshot = capture_queue_snapshot_fields(fields)
            windows.append(dict(inputIndex=index,archiveSha256=sha,snapshot=snapshot,progress=progress,detailGatesV1=gates,
                scope='Shared queue at snapshot tick. Drain transfers are not IMU counts or delivery. Compare each counter group only to its own previous ordinal.'))
        result['queueWindowsV1'] = windows
    return result


def _sample_writer_window(slot, delta, members, bound, folded, name):
    # Two cumulative counter observations. File copy and rotation are not
    # one transaction, so even exact numeric equality is not delivery proof.
    view = dict(availabilityState=slot['state'],sourceOpenState='not-replayed',lossProven=False)
    if not bound or folded['log-export-availability.json'] > 1:
        view['availabilityState'] = 'writer-or-receipt-ambiguous'
        return view
    if slot['state'] != 'reported':
        return view
    before = slot['appendActivity']
    if before['counterSaturated']:
        view['availabilityState'] = 'saturated'
        return view
    view.update(callsAtAvailability=before['calls'],acceptedAtAvailability=before['streamAcceptedLines'])
    if delta is None:
        return view
    if folded['log-export-snapshot.json'] > 1 or folded[name] > 1:
        view['sourceOpenState'] = 'member-ambiguous'
        return view
    view['sourceOpenState'] = delta['state']
    if delta['state'] != 'reported':
        return view
    view.update(elapsedMs=delta['elapsedMs'],additionalCalls=delta['additionalCalls'],
                additionalAccepted=delta['additionalStreamAcceptedLines'],
                acceptedAtSourceOpen=before['streamAcceptedLines']+delta['additionalStreamAcceptedLines'])
    if 'rotationIntervalV1' in delta:
        view['rotationIntervalV1']=delta['rotationIntervalV1']
    deletes = delta.get('deleteIntervalV1',{})
    if deletes.get('state') == 'reported':
        view['additionalActiveDeletes'] = deletes['additionalActiveDeletes']
    parts = [members[k] for k in ('active','rotated') if k in members]
    if parts and not members['incompleteRead'] and not any(p['unresolved'] for p in parts):
        view['retainedWriterRows'] = sum(p['exportWriter'] for p in parts)
    return view


class _SamplePrefixMarks:
    # Snapshot just physical object counts and bytes at candidate LF cuts.
    # The same bytes may have a different writer relation in the source ZIP.
    def __init__(self,cuts,volume):
        self.cuts=iter(cuts)
        self.next_cut=next(self.cuts,None)
        self.volume=volume
        self.marks={}
        self.capture_segments={}
        self.current_segment=None

    def __bool__(self):
        return self.next_cut is not None

    def before(self,offset,*,capture=False):
        while self.next_cut is not None and self.next_cut<=offset:
            if capture:
                # One disjoint segment per candidate LF cut. Later we only
                # combine segments following the longest verified prefix.
                self.current_segment=self.capture_segments[self.next_cut]={}
            self.marks[self.next_cut]={(writer,event):(cell['rows'],cell['physicalLineBytes'])
                for writer,group in self.volume['byWriter'].items() for event,cell in group.items()}
            self.next_cut=next(self.cuts,None)
        return self.current_segment

    def capture_suffix(self,cut,length):
        from ai_log_reader import capture_physical_volume
        groups={}
        for offset,segment in self.capture_segments.items():
            if offset<cut:
                continue
            for key,cell in segment.items():
                if key not in groups:
                    groups[key]=dict(cell)
                else:
                    groups[key]['rows']+=cell['rows']
                    groups[key]['bytes']+=cell['bytes']
        # Prefixes always end with LF, so any partial tail belongs
        # entirely to the suffix. Locators retain full member offsets.
        tail=self.volume['physicalVolumeV1']['unterminatedTailBytes']
        return capture_physical_volume(groups,length,tail)

    def suffix(self,cut):
        length=self.volume['memberBytes']-cut
        result=dict(nonObjectOrBlankBytes=length,byWriter={})
        if 'physicalVolumeV1' in self.volume:
            result['physicalVolumeV1']=self.capture_suffix(cut,length)
        # No subsequent parsed object: the entire suffix is non-object
        # bytes, even if a preceding valid row ended exactly at the cut.
        if cut not in self.marks:
            return result
        mark=self.marks[cut]
        for writer,group in self.volume['byWriter'].items():
            for event,cell in group.items():
                count,size=mark.get((writer,event),(0,0))
                if count==cell['rows']:
                    continue
                remaining=cell['physicalLineBytes']-size
                result['byWriter'].setdefault(writer,{})[event]=dict(
                    rows=cell['rows']-count,physicalLineBytes=remaining)
                result['nonObjectOrBlankBytes']-=remaining
        return result


class _FramePrefixIndex:
    # Report sizes only select hash cut points. Both sides require reread
    # bytes, LF boundaries and unique canonical root members.
    def __init__(self, archives, *, sample_bases=()):
        self.marks={}
        self.sample_names={base+suffix:base for base in sample_bases for suffix in ('','.1','.prev','.previous')}
        self.order = {}
        self.sizes = defaultdict(set)
        self.digests = {}
        self.sources = {}
        for index, ar in enumerate(archives[:16]):
            sha = ar.get('zipSha256')
            if not isinstance(sha,str) or sha in self.order:
                continue
            self.order[sha] = index
            for item in ar.get('files',()):
                name, size = item.get('file'),item.get('bytes')
                if not isinstance(name,str) or type(size) is not int or not 0<size<=16*1024*1024:
                    continue
                if self.sample_names:
                    if name in self.sample_names:
                        self.sizes[self.sample_names[name]].add(size)
                elif name in ('virtual-gamepad.log','virtual-gamepad-frames.log'):
                    self.sizes[name].add(size)

    def observe(self, sha, active, member, data, frame_rows, *, volume=None):
        if self.sample_names:
            if self.sample_names.get(member)!=active:
                return
        elif member not in (active,active+'.1') or not frame_rows:
            return
        digest, cursor = hashlib.sha256(), 0
        for size in sorted(self.sizes[active]):
            if size > len(data):
                break
            if data[size-1]!=10:
                continue
            digest.update(memoryview(data)[cursor:size])
            cursor=size
            key=(active,size,digest.hexdigest())
            self.digests.setdefault((sha,member),[]).append(key)
            if (self.sample_names or member==active) and size==len(data):
                self.sources.setdefault(key,[]).append((self.order[sha],sha,member,frame_rows))
        if volume is not None:
            cuts=[key[1] for key in self.digests.get((sha,member),()) if key[1]<len(data)]
            marks=_SamplePrefixMarks(cuts,volume)
            self.marks[sha,member]=marks
            return marks

    def attach(self, views):
        for (sha,member),keys in sorted(self.digests.items()):
            for key in reversed(keys):
                prior=[s for s in self.sources.get(key,()) if s[0]<self.order[sha]]
                if prior:
                    index,source,source_member,rows=max(prior)
                    active,size,digest=key
                    if self.sample_names:
                        length=views[sha]['members'][member]['memberBytes']
                        views[sha].setdefault('sharedSamplePrefixesV1',[]).append(dict(
                            sourceInputIndex=index,sourceArchiveSha256=source,sourceMember=source_member,
                            member=member,sharedBytes=size,prefixSha256=digest,remainingBytes=length-size,
                            remainingVolumeV1=self.marks[sha,member].suffix(size),
                            scope='Remaining volume uses target writer identity. Longest complete earlier listed '
                                  'member matching this LF-delimited prefix. '
                                  'All writers, input order only. Remaining bytes are not necessarily new events.'))
                        break
                    views[sha].setdefault('sharedFramePrefixesV1',[]).append(dict(
                        sourceInputIndex=index,sourceArchiveSha256=source,sourceMember=active,
                        member=member,sharedBytes=size,prefixSha256=digest,frameRows=rows,
                        scope='Longest earlier listed active file matching this prefix. All writers; '
                              'not chronological order, independent incidents or a write delta.'))
                    break


def _frame_reference(name,line,data,start,end,kind):
    return dict(member=name,line=line,byteOffset=start,byteLength=end-start,snapshotKind=kind,
                rawLineSha256=hashlib.sha256(memoryview(data)[start:end]).hexdigest())


def _deck_bus_identity(row,started_tick):
    source=row.get('source')
    if (not isinstance(source,dict) or source.get('live') is not True or
            source.get('inputSource')!='neptune-hid' or source.get('snapshotKnown') is not True or
            source.get('readContextStable') is not True or type(row.get('hostActive')) is not bool or
            type(row.get('pid')) is not int or row['pid']!=row.get('writerPid') or
            type(row.get('powerGeneration')) is not int or row['powerGeneration']!=source.get('powerGeneration')):
        return
    key = tuple(source.get(k) for k in ('powerGeneration','topologyGeneration','readAttemptSequence'))
    if not all(type(v) is int and 0<v<2**64 for v in key):
        return
    tick=row.get('observedTick')
    if started_tick is None or type(tick) is not int or not 0<tick<=started_tick:
        return
    return key,tick


def _deck_frame_clock(row,kind,lane,started_tick,counts,refs,name,line,data,start,end):
    # Rejected dedicated rows cannot enter the frame clock or IMU counts.
    from ai_log_reader import neptune_read_clock
    if kind not in ('periodic','state-change','topology-only','recovery-reoffer','explicit-failure'):
        return
    identity=_deck_bus_identity(row,started_tick)
    if identity is None:
        return
    key,tick=identity
    clock=neptune_read_clock(row)
    counts[lane][clock]+=1
    if clock not in refs[lane]:
        refs[lane][clock]=_frame_reference(name,line,data,start,end,kind)
    return key,tick,clock


def _virtual_frame_snapshots(archive, folded, writer, remaining, *, prefix=None, started_tick=None, repeat_volume=None):
    from ai_log_reader import VIRTUAL_FRAME_FILES, VIRTUAL_EVENT_FILES, neptune_frame_read_key, neptune_stamp_relation, neptune_frame_omission
    relations,relation_refs=defaultdict(Counter),defaultdict(dict)
    budget = [remaining]
    counts, refs = defaultdict(Counter), defaultdict(dict)
    clocks,clock_refs=defaultdict(Counter),defaultdict(dict)
    def observe(name,row,kind,line,data,start,end):
        if name not in VIRTUAL_FRAME_FILES + VIRTUAL_EVENT_FILES:
            return
        lane = 'dedicatedFrame' if name in VIRTUAL_FRAME_FILES else 'eventFileFrame'
        timing=_deck_frame_clock(row,kind,lane,started_tick,clocks,clock_refs,name,line,data,start,end)
        source = row.get('source')
        marked=isinstance(source,dict) and 'neptuneReadV1' in source
        read=neptune_frame_read_key(row) if marked else None
        if timing:
            omission=neptune_frame_omission(row)
            if omission:
                relation='capture-key-invalid' if omission=='invalid' else omission
            elif not marked:
                relation='capture-key-unreported'
            elif read is None:
                relation='capture-key-invalid'
            elif timing[2] not in ('inline','restored','ageUnreported'):
                relation='clock-unreported' if timing[2]=='unreported' else 'clock-invalid'
            else:
                # Only a validated equal-tick copy may omit completion.
                begin=source['readStartedTick']
                relation=neptune_stamp_relation(begin,source.get('readCompletedTick',begin),read[2])
            relations[lane][relation]+=1
            if relation not in relation_refs[lane]:
                relation_refs[lane][relation]=_frame_reference(name,line,data,start,end,kind)
        if not marked:
            return
        state = ('keyReported' if type(row.get('pid')) is int and row['pid']==row.get('writerPid')
                 and read is not None else 'invalid')
        counts[lane][state] += 1
        if state not in refs[lane]:
            refs[lane][state] = _frame_reference(name,line,data,start,end,kind)
    legacy = _frame_files(archive,folded,writer,budget,'virtual-gamepad',prefix,observe=observe,
                          repeat_volume=repeat_volume)
    if repeat_volume:
        repeat_volume.update(incompleteRead=bool(legacy and legacy['incompleteRead']),
            scope='Marked revisits in virtual event files, not frame counts or operations. '
                  'Per member; do not sum mirrored Native rows or re-exported rotations.')
    dedicated = _frame_files(archive,folded,writer,budget,'virtual-gamepad-frames',prefix,observe=observe)
    view = dict(legacy or {},dedicatedV1=dedicated) if dedicated else legacy
    if clocks:
        view['neptuneReadClockV1']=dict(byLane=clocks,firstByState=clock_refs,
            partial=any(v and (v['incompleteRead'] or v.get('unexpectedRows',0)>0) for v in (legacy,dedicated)),
            scope='Stable live Deck frames of the export writer through export start, regardless of status or '
                  'IMU availability. Overlaps frameReadCoverageV1.readClockV1; never add these counts. '
                  'Restored means equal completion encoded by frameCopiesV1. No status match or delivery inferred.')
    if relations:
        view['neptuneReadClockV1']['captureRelationV1']=dict(byLane=relations,firstByState=relation_refs,
            scope='One outcome per eligible frame; missing/invalid key takes precedence over clock quality. Current Deck snapshots copy '
                  'the capture tick to both endpoints. Equal stamps do not measure hardware latency.')
    if counts:
        # Independent of gyro/IMU stream admission. No capture reads here.
        captures = {}
        from ai_log_reader import NEPTUNE_CAPTURE_FILES
        for name in NEPTUNE_CAPTURE_FILES:
            entries = [m for m in archive.infolist() if m.filename.casefold()==name]
            captures[name] = ('missing' if not entries else 'ambiguous' if len(entries)!=1 or
                              entries[0].orig_filename!=name else 'listed' if entries[0].file_size else 'empty')
        view['neptuneFrameInventoryV1'] = dict(byLane=counts,firstByStateV1=refs,captureMembers=captures,
            partial=any(v and (v['incompleteRead'] or v.get('unexpectedRows',0)>0) for v in (legacy,dedicated)),
            scope='Export-writer frames only. Capture names by directory only. '
                  'First in scan order; not an IMU match, sample loss, ACK or game delivery.')
    return view


def _frame_files(archive, folded, writer, budget, stem, prefix, *, observe=None, reject=None, repeat_volume=None):
    from ai_log_reader import (checked_zip_member_bytes, frame_snapshot_kind, VIRTUAL_FRAME_FILES,
                               VIRTUAL_EVENT_FILES, virtual_repeat_kind)
    from log_lane_audit import (_ROOT_LOG_ROTATION, _quality_error_counts,
                                domain_writer_envelope_record, load_rows, _native_low_row_spans)
    pattern = re.compile(stem + _ROOT_LOG_ROTATION, re.ASCII | re.IGNORECASE)
    members = [m for m in archive.infolist() if pattern.fullmatch(m.filename)]
    if not members:
        return None
    view = dict(excludedAmbiguousOccurrences=0,incompleteRead=False,exportWriterBound=writer is not None,
                scope='Retained input-host-frame-evidence rows in root virtual-gamepad.log and rotations only. '
                      'Local diagnostic reasons, not device changes or game delivery. Do not add Native copies.')
    dedicated = stem == 'virtual-gamepad-frames'
    active = stem + '.log'
    if dedicated:
        view.update(unexpectedRows=0,scope='Dedicated diagnostic periodic frames only. Unexpected rows excluded; '
                    'do not add Native copies or infer game delivery.')
    # Prefer the active member for a bounded witness. Rotation names are
    # sorted for deterministic physical references, not chronological order.
    members.sort(key=lambda m:(m.filename.casefold()!=active,m.filename.casefold()))
    remaining = min(budget[0],16*1024*1024)
    for member in members:
        if folded[member.filename.casefold()] != 1:
            view['excludedAmbiguousOccurrences'] += 1
            view['incompleteRead'] = True
            continue
        if member.orig_filename!=member.filename or member.filename not in (VIRTUAL_FRAME_FILES if dedicated else VIRTUAL_EVENT_FILES):
            view['excludedNoncanonicalV1'] = view.get('excludedNoncanonicalV1',0)+1
            view['incompleteRead'] = True
            continue
        remaining -= member.file_size
        if remaining < 0:
            view.update(incompleteRead=True,byteLimitExceeded=True)
            continue
        budget[0] -= member.file_size
        data = checked_zip_member_bytes(member,archive.read(member))
        rows, quality = load_rows(data,compact_quality=True)
        view['incompleteRead'] |= _quality_error_counts(quality) != (0,0)
        lane = 'active' if member.filename.casefold() == active else 'rotated'
        if dedicated:
            frames = rows
        else:
            frames = ((line,row) for line,row in rows if row.get('event') == 'input-host-frame-evidence'
                      or (repeat_volume is not None and virtual_repeat_kind(row)))
        frame_rows = 0
        for line, row, start, end in _native_low_row_spans(data,frames):
            identity = domain_writer_envelope_record(row)
            bucket = 'unresolved'
            if writer and identity['reportedWriterTupleComplete']:
                pair = identity['writerPid'],identity['writerProcessCreation100ns']
                bucket = 'exportWriter' if pair == writer else 'otherWriter'
            if not dedicated and row.get('event') != 'input-host-frame-evidence':
                # Share the bounded event-file pass, never the frame accounting.
                repeat = virtual_repeat_kind(row)
                cells = repeat_volume.setdefault('members',{}).setdefault(member.filename,{}).setdefault(bucket,{})
                if repeat not in cells:
                    cells[repeat] = dict(rows=0,physicalLineBytes=0,first=dict(line=line,byteOffset=start,
                        byteLength=end-start,rawLineSha256=hashlib.sha256(memoryview(data)[start:end]).hexdigest()))
                cells[repeat]['rows'] += 1
                cells[repeat]['physicalLineBytes'] += end-start
                continue
            kind = frame_snapshot_kind(row)
            if dedicated and kind!='periodic':
                # Preserve one byte witness per writer class and finite reason,
                # but never admit these rows to frame totals or source joins.
                reason = kind if row.get('event')=='input-host-frame-evidence' else 'non-frame'
                view['unexpectedRows'] += 1
                if reject is not None and bucket=='exportWriter' and reason!='non-frame':
                    reject(member.filename,row,kind,line,data,start,end)
                view.setdefault('unexpectedByWriterV1',{}).setdefault(bucket,Counter())[reason] += 1
                refs = view.setdefault('firstUnexpectedV1',{}).setdefault(bucket,{})
                if reason not in refs:
                    refs[reason] = _frame_reference(member.filename,line,data,start,end,reason)
                continue
            frame_rows += 1
            counts = view.setdefault(lane,{}).setdefault(bucket,Counter())
            counts[kind] += 1
            volume = view.setdefault('physicalLineBytesV1',{}).setdefault(lane,{}).setdefault(bucket,Counter())
            volume[kind] += end-start
            if bucket == 'exportWriter':
                if observe is not None:
                    observe(member.filename,row,kind,line,data,start,end)
                witnesses = view.setdefault('firstExportWriterV1',{})
                if kind not in witnesses:
                    witnesses[kind] = dict(lane=lane,member=member.filename,line=line,byteOffset=start,
                        byteLength=end-start,rawLineSha256=hashlib.sha256(memoryview(data)[start:end]).hexdigest())
        if prefix is not None:
            index, sha = prefix
            index.observe(sha,active,member.filename,data,frame_rows)
        del frames, rows, quality, data
    if 'physicalLineBytesV1' in view:
        view['scope'] += (' Physical bytes include original delimiters, not ZIP sizes. First writer witness per kind '
                          'prefers active then sorted rotation names, not earliest time.')
    return view if dedicated or 'active' in view or 'rotated' in view or view['incompleteRead'] else None


def _joint_writer_health(archives,receipts):
    """Link per-slot baselines in report order, not ZIP verification order."""
    from measure_log_zip_delta import writer_health_progress
    first={}
    variants=Counter()
    for index,item in enumerate(archives[:16]):
        sha=item['zipSha256']
        if sha in first or sha not in receipts:
            continue
        op,slots=receipts[sha]
        writer=op['writerPid'],op['writerProcessCreation100ns']
        key=writer,int(op['ordinal'])
        first[sha]=index,key,op,slots
        variants[key]+=1
    seen,refs,windows={},{},[]
    for sha,(index,key,op,slots) in first.items():
        writer,ordinal=key
        if variants[key]>1:
            # Different ZIPs cannot be ordered within one operation.
            seen={k:v for k,v in seen.items() if k[:2]!=writer}
            windows.append(dict(inputIndex=index,archiveSha256=sha,state='ambiguous-operation'))
            continue
        if not slots:
            continue
        health,updates=writer_health_progress(slots,op,writer,seen)
        for name,row in health.items():
            if 'baselineOrdinal' in row:
                row['baselineInputIndex'],row['baselineArchiveSha256']=refs[writer,row['baselineOrdinal']]
        seen.update(updates)
        refs[writer,ordinal]=index,sha
        windows.append(dict(inputIndex=index,archiveSha256=sha,state='reviewed',byMember=health,
            scope='First occurrence per distinct ZIP among first 16 inputs; same reported writer PID and birth. '
                  'Availability snapshots only. Pending rows are not failures. Rotation callbacks and failure '
                  'observations can overlap. No delivery, lost row or failure rate inference.'))
    return windows


def _checked_periodic_openings(archive,operation,availability,snapshot,*,health=None):
    from ai_log_reader import unique_export_member, export_operation_record
    from measure_log_zip_delta import (checked_writer_openings, field_inventory_schema_valid,
                                       field_virtual_buffer_evidence)
    entries=archive.infolist()
    if (not operation or not unique_export_member(entries,'log-export-availability.json') or
            not field_inventory_schema_valid(availability,'discovery-before-snapshot-not-packed-byte-proof')):
        return {}
    op=export_operation_record(availability)
    if op['state']!='reported-process-operation' or op['reported']!=operation:
        return {}
    buffers=field_virtual_buffer_evidence(availability,dict(state='selected'),operation,include_gyro=True,include_focus=True)
    clock=buffers['domainSnapshotClockV1']
    if health is not None and clock['state']=='reported':
        from measure_log_zip_delta import writer_health_snapshot
        for slot in buffers['slots']:
            observed=writer_health_snapshot(slot,int(clock['tickMs']))
            if observed is not None:
                health[slot['file']]=observed
    if not unique_export_member(entries,'log-export-snapshot.json'):
        return {}
    return checked_writer_openings(entries,(),buffers,availability,snapshot,operation)[1]


def _virtual_writer_window(archive, folded, bound, buffered, operation, availability, snapshot, checked, *, dedicated=None):
    from log_lane_audit import absent_sample_evidence, frame_open_delta, virtual_event_open_delta, sample_sink_activity
    events=dedicated is None
    name='virtual-gamepad.log' if events else 'virtual-gamepad-frames.log'
    slot = sample_sink_activity(buffered,operation,availability,[(name,{}, {})])['sinks'][name]
    if slot['state']=='reported':
        wrapper = availability['bufferedNativeLogEvidence']
        if any(isinstance(r,dict) and isinstance(r.get('file'),str) and
               r['file'].casefold()==name and r['file']!=name for r in wrapper['sinks']):
            slot = dict(state='slot-alias-ambiguous')
        elif any(s['fieldIssues'] or s['reported'].get('counterSaturated') for s in buffered['sinks'] if s['file']==name):
            slot = dict(state='slot-invalid-or-saturated')
        else:
            tick = wrapper.get('domainSnapshotTickMs')
            if (not isinstance(tick,str) or not re.fullmatch(r'0|[1-9][0-9]{0,19}',tick)
                    or not int(operation['startedTickMs']) <= int(tick) < 1<<64):
                slot = dict(state='clock-unverified')
    read_delta=virtual_event_open_delta if events else frame_open_delta
    delta=read_delta(snapshot,operation,availability,slot)
    if delta['state']=='reported':
        delta=(checked.get(name,dict(state='copy-unqualified')) if archive.namelist().count(name)==1
               else dict(state='active-member-unavailable'))

    # The event carrier also contains unrelated records. Its repeat and
    # legacy-frame subsets can never stand in for a whole-file row count.
    parts={}
    if not events:
        parts['incompleteRead']=dedicated['incompleteRead'] or bool(dedicated['unexpectedRows'])
        for lane in ('active','rotated'):
            if lane in dedicated:
                parts[lane]={key:sum(dedicated[lane].get(key,{}).values()) for key in ('exportWriter','unresolved')}
    window = _sample_writer_window(slot,delta,parts,bound,folded,name)
    if window['availabilityState']=='reported':
        source = next(s for s in buffered['sinks'] if s['file']==name)
        window['pendingAtAvailability'] = source['reported']['pendingRows']
        window['failureObservations'] = source['reported']['failureObservations']
        if not events and not folded[name]:
            # Discovery can precede both a new write and the actual file copy.
            # No member is not a valid zero-row measurement.
            gate = availability.get('detailEnabled')
            qualified = (type(availability.get('schemaVersion')) is int and availability['schemaVersion']==1
                         and availability.get('evidenceScope')=='discovery-before-snapshot-not-packed-byte-proof')
            active_only = not dedicated.get('noRetainedMembers',False)
            dedicated['activeFileAbsenceV1' if active_only else 'absenceV1'] = absent_sample_evidence(
                name,slot,availability if qualified else {},gate if qualified and type(gate) is bool else None,
                active_only=active_only)
    if events:
        active=[i for i in archive.infolist() if i.filename.casefold()==name]
        window['activeMemberState']=('missing' if not active else 'ambiguous'
            if len(active)!=1 or active[0].orig_filename!=name else 'listed' if active[0].file_size else 'empty')
        window['scope']='Virtual event or legacy mixed writer only. Not periodic samples, frame counts, retained rows or delivery.'
    return window


def _periodic_volume_clock(row,event,started,terminated):
    if event=='input-idle-window':
        # Match the sleep overlap reader: only complete positive half-open
        # windows qualify. A window crossing export is not wholly pre-export.
        field='bytesByIdleWindowV1'
        if not terminated:
            return field,'unterminated'
        if 'windowStartTick' not in row and 'windowEndTick' not in row:
            return field,'unreported'
        begin,end,duration=(row.get(k) for k in ('windowStartTick','windowEndTick','windowMs'))
        if (not all(type(t) is int and 0<=t<2**64 for t in (begin,end,duration))
                or end-begin!=duration):
            return field,'invalid'
        if duration==0:
            return field,'zeroDuration'
        return field,('beforeStart' if end<=started else 'fromStart' if begin>=started else 'crossesStart')
    field,key=(('bytesBySampleTickV1','sampleTickMs') if event=='gyro-status-second'
               else ('bytesByEncodeTickV1','domainEncodeTickV1'))
    tick=row.get(key)
    return field,('unreported' if key not in row else
                  'invalid' if type(tick) is not int or not 0<=tick<2**64 else
                  'beforeStart' if tick<started else 'atStart' if tick==started else 'afterStart')


def verify_periodic_sample_counts(report, zip_paths):
    from ai_log_reader import MAX_MEMBER, MAX_MEMBERS, MAX_TOTAL, checked_zip_member_bytes, virtual_repeat_kind
    from log_lane_audit import (_ROOT_LOG_ROTATION, load_rows, canonical_log_name,
                                domain_writer_envelope_record, _quality_error_counts, buffered_native_sink_evidence,
                                sample_sink_activity, sample_open_delta, MAX_AUDIT_RECEIPT_BYTES)
    scope = 'Recount unique root sample files and separately replay append activity at receipt time; not durability.'
    if 'periodicSampleProjectionVersion' not in report:
        return dict(state='not-versioned', countsByState={}, scope=scope)
    version = report['periodicSampleProjectionVersion']
    if type(version) is not int or version not in (1,2,3,4):
        return dict(state='incomplete-or-mismatch', countsByState={'unsupported-sample-version':1}, scope=scope)
    carriers = ('gyro-motion-samples.log', 'virtual-gamepad-samples.log')
    pattern = re.compile(r'(?:gyro-motion|virtual-gamepad)-samples' + _ROOT_LOG_ROTATION)
    fields = ('memberOccurrences','uniqueMembersRead','incompleteRead','observedExportWriterRows',
              'unresolvedWriterRows','retainedExportWriterRows')
    checks, counts = defaultdict(list), Counter()
    writers, frame_views, event_views, health_receipts = {}, {}, {}, {}
    prefixes = _FramePrefixIndex(report['archives'])
    sample_prefixes = _FramePrefixIndex(report['archives'],sample_bases=carriers)
    displayed = {a.get('zipSha256') for a in report['archives'][:16] if isinstance(a.get('zipSha256'),str)}
    for item in report['archives']:
        sha = item.get('zipSha256')
        if (not isinstance(sha,str) or not re.fullmatch('[0-9a-f]{64}',sha) or
                item.get('memberReadCoverageComplete') is not True or item.get('crcFirstBadEntry') is not None):
            counts['sample-unqualified-input'] += 1
            continue
        slots = item['commonEvidence']['sampleSinkActivityV1']['sinks']
        virtual = slots['virtual-gamepad-samples.log']
        if version == 4 and 'openDeltaV1' not in slots['gyro-motion-samples.log']:
            counts['gyro-open-delta-missing'] += 1
            continue
        if version in (2,3,4) and 'openDeltaV1' not in virtual:
            counts['sample-open-delta-missing'] += 1
            continue
        expected = (json.dumps([[slots[name][key] for key in fields] for name in carriers]),
                    json.dumps([[slots[name]['state'],slots[name]['appendActivity']] for name in carriers],
                               sort_keys=True),
                    json.dumps(virtual['openDeltaV1'],sort_keys=True) if 'openDeltaV1' in virtual else None,
                    json.dumps(slots['gyro-motion-samples.log']['openDeltaV1'],sort_keys=True) if version == 4 else None,
                    json.dumps(virtual['idleWindowVsSnapshotV1'],sort_keys=True) if 'idleWindowVsSnapshotV1' in virtual else None)
        if not checks[sha]:
            checks[sha].append((None,None,(sha,expected)))
        elif checks[sha][0][2] != (sha,expected):
            counts['sample-same-archive-conflict'] += 1

    def verify(archive, _member, payload):
        sha, expected = payload
        if len(archive.infolist()) > MAX_MEMBERS:
            return 'sample-member-limit'
        writer, pid, _, _, error, operation = _read_mouse_manifest_context(archive)
        if error:
            return 'sample-manifest-read-failed'
        def receipt(name):
            from ai_log_reader import unique_export_member
            if name=='log-export-availability.json' and not unique_export_member(archive.infolist(),name):
                return None
            matches = [i for i in archive.infolist() if i.filename == name]
            if len(matches) != 1 or matches[0].file_size > MAX_AUDIT_RECEIPT_BYTES:
                return None
            info = matches[0]
            try:
                value = evidence_json_loads(checked_zip_member_bytes(info,archive.read(info)))
            except (ValueError, RecursionError):
                return None
            return value if isinstance(value,dict) else None
        availability = receipt('log-export-availability.json')
        selection = dict(status='unavailable', selectedOccurrence=None)
        if availability is not None:
            selection.update(status='selected',selectedOccurrence=0)
        else:
            availability = {}
        buffered = buffered_native_sink_evidence(availability,selection,pid)
        replay = sample_sink_activity(buffered,operation,availability,[(name,{}, {}) for name in carriers])['sinks']
        sources = {slot['file']:slot for slot in buffered['sinks']}
        if json.dumps([[replay[name]['state'],replay[name]['appendActivity']] for name in carriers],
                      sort_keys=True) != expected[1]:
            return 'sample-append-receipt-mismatch'
        infos = [info for info in archive.infolist() if pattern.fullmatch(info.filename)]
        occurrences = Counter(info.filename for info in infos)
        deltas = {}
        checked = {}
        if expected[2] is not None:
            snapshot = receipt('log-export-snapshot.json')
            health=None
            if version==4 and sha in displayed and writer and operation:
                health={}
                health_receipts[sha]=operation,health
            checked=_checked_periodic_openings(archive,operation,availability,snapshot,health=health)
            for gyro, name, wanted in ((False,carriers[1],expected[2]),(True,carriers[0],expected[3])):
                if wanted is None:
                    continue
                delta = sample_open_delta(snapshot,operation,availability,replay[name],gyro=gyro)
                if json.dumps(delta,sort_keys=True) != wanted:
                    return 'gyro-open-delta-mismatch' if gyro else 'sample-open-delta-mismatch'
                # Preserve exact replay of the raw report above. Only validated
                # copy boundaries may seed a row cutoff or a handoff window.
                deltas[name]=(checked.get(name,dict(state='copy-unqualified'))
                              if delta['state']=='reported' else delta)
                # A source-open receipt is for the active file, never its retained rotations.
                if delta['state'] == 'reported' and occurrences[name] != 1:
                    return 'sample-open-member-ambiguous' if occurrences[name] else 'sample-open-member-missing'
        remaining, actual = MAX_TOTAL, []
        folded = Counter(n.casefold() for n in archive.namelist())
        from log_lane_audit import AUDIT_MANIFEST_NAME
        bound = writer is not None and folded[AUDIT_MANIFEST_NAME.casefold()] == 1
        from log_lane_audit import _native_low_row_spans, VIRTUAL_PERIODIC_EVENTS
        volume={}
        latest_idle=None
        export_start=int(operation['startedTickMs']) if bound and operation else None
        sinks = {}
        for name in carriers:
            # SampleOpenActivity observes a tick AFTER opening the source
            # under its writer lock. Never extend that cutoff to rotations.
            cutoff=None
            if (bound and deltas.get(name,{}).get('state')=='reported' and
                    all(folded[k]==1 and archive.getinfo(k).orig_filename==k
                        for k in (name,'log-export-snapshot.json','log-export-availability.json'))):
                baseline=int(availability['bufferedNativeLogEvidence']['domainSnapshotTickMs'])
                if baseline>=export_start:
                    cutoff=baseline+deltas[name]['elapsedMs']
            total = read = matched = unknown = 0
            parts = {}
            ambiguous = 0
            incomplete = False
            for info in infos:
                if canonical_log_name(info.filename) != name:
                    continue
                total += 1
                if folded[info.filename.casefold()] != 1:
                    ambiguous += 1
                if occurrences[info.filename] != 1:
                    incomplete = True
                    continue
                remaining -= info.file_size
                if info.file_size > MAX_MEMBER or remaining < 0:
                    return 'sample-byte-limit'
                data=checked_zip_member_bytes(info,archive.read(info))
                rows, quality = load_rows(data,compact_quality=True)
                read += 1
                incomplete |= _quality_error_counts(quality) != (0,0)
                start_matched, start_unknown = matched, unknown
                measure=(sha in displayed and folded[info.filename.casefold()]==1 and info.orig_filename==info.filename)
                if measure:
                    part_bytes=volume[info.filename]=dict(memberBytes=len(data),nonObjectOrBlankBytes=len(data),byWriter={})
                    marks=sample_prefixes.observe(sha,name,info.filename,data,None,volume=part_bytes)
                    allowed=('gyro-status-second',) if name==carriers[0] else VIRTUAL_PERIODIC_EVENTS
                spans=_native_low_row_spans(data,rows) if measure else ((i,r,0,0) for i,r in rows)
                for line, row, start, end in spans:
                    identity = domain_writer_envelope_record(row)
                    bucket='unresolved'
                    if not identity['reportedWriterTupleComplete']:
                        unknown += 1
                    elif (identity['writerPid'],identity['writerProcessCreation100ns']) == writer:
                        matched += 1
                        if bound:
                            bucket='exportWriter'
                    elif bound:
                        bucket='otherWriter'
                    if (bucket=='exportWriter' and name==carriers[1] and row.get('event')=='input-idle-window'
                            and folded[info.filename.casefold()]==1 and info.orig_filename==info.filename):
                        terminated=line!=quality['lineCount'] or quality['endsWithNewline']
                        _,position=_periodic_volume_clock(row,'input-idle-window',export_start,terminated)
                        if position in ('beforeStart','fromStart','crossesStart'):
                            tick=row['windowEndTick']
                            if latest_idle is None or tick>latest_idle[0]:
                                latest_idle=tick,info.filename,line
                    if measure:
                        if marks:
                            marks.before(start)
                        event=row.get('event')
                        timed = isinstance(event,str) and event in allowed
                        if not timed:
                            repeat = virtual_repeat_kind(row) if name==carriers[1] else None
                            event = repeat or 'otherObject'
                        groups=part_bytes['byWriter'].setdefault(bucket,{})
                        cell=groups.setdefault(event,dict(rows=0,physicalLineBytes=0))
                        cell['rows']+=1
                        cell['physicalLineBytes']+=end-start
                        part_bytes['nonObjectOrBlankBytes']-=end-start
                        if bucket=='exportWriter' and timed:
                            clock,period=_periodic_volume_clock(row,event,export_start,data[end-1]==10)
                            cell.setdefault(clock,Counter())[period]+=end-start
                            if cutoff is not None and info.filename==name and period not in ('unreported','invalid','zeroDuration','unterminated'):
                                field={'bytesByEncodeTickV1':'domainEncodeTickV1','bytesBySampleTickV1':'sampleTickMs',
                                       'bytesByIdleWindowV1':'windowEndTick'}[clock]
                                stamp=row[field]
                                position=('beforeSnapshot' if stamp<baseline else
                                          'sameBoth' if stamp==baseline==cutoff else
                                          'atSnapshot' if stamp==baseline else
                                          'between' if stamp<cutoff else 'atOpenObservation' if stamp==cutoff else 'later')
                                timing=cell.setdefault('activeCopyClockV1',dict(field=field,
                                    snapshotTickMs=str(baseline),afterSourceOpenTickMs=str(cutoff),rows=Counter()))
                                timing['rows'][position]+=1
                                if position=='later' and 'firstLater' not in timing:
                                    timing['firstLater']=dict(line=line,byteOffset=start,byteLength=end-start,
                                        rawLineSha256=hashlib.sha256(memoryview(data)[start:end]).hexdigest(),
                                        laterByMs=stamp-cutoff)
                            if period=='crossesStart' and 'firstCrossingV1' not in cell:
                                cell['firstCrossingV1']=dict(line=line,byteOffset=start,byteLength=end-start,
                                    rawLineSha256=hashlib.sha256(memoryview(data)[start:end]).hexdigest(),
                                    msBeforeStart=export_start-row['windowStartTick'],
                                    msAfterStart=row['windowEndTick']-export_start)
                del data,spans
                if folded[info.filename.casefold()] == 1:
                    part = parts.setdefault('active' if info.filename == name else 'rotated',
                        dict(validRows=0,exportWriter=0,otherWriter=0,unresolved=0))
                    same, missing = matched-start_matched, unknown-start_unknown
                    part['validRows'] += len(rows)
                    part['exportWriter'] += same if bound else 0
                    part['otherWriter'] += len(rows)-same-missing if bound else 0
                    part['unresolved'] += missing if bound else len(rows)
                del rows, quality
            sinks[name] = dict(parts,memberOccurrences=total,excludedAmbiguousOccurrences=ambiguous,
                               incompleteRead=incomplete or bool(ambiguous))
            sinks[name]['writerWindowV1'] = _sample_writer_window(
                replay[name],deltas.get(name),sinks[name],bound,folded,name)
            window = sinks[name]['writerWindowV1']
            if window['availabilityState'] == 'reported':
                for key in ('rotationObservationsV1','rotationCallsV1'):
                    if key in sources[name]:
                        window[key] = sources[name][key]
            observed = matched if read and writer else None
            actual.append([total,read,incomplete,observed,unknown if read else None,
                           observed if not incomplete and not unknown else None])
        if json.dumps(actual) != expected[0]:
            return 'sample-zip-count-mismatch'
        clock_view=None
        if latest_idle and replay[carriers[1]]['state']=='reported':
            tick=availability['bufferedNativeLogEvidence'].get('domainSnapshotTickMs')
            if isinstance(tick,str) and re.fullmatch(r'0|[1-9][0-9]{0,19}',tick) and int(tick)<1<<64:
                last,member,line=latest_idle
                clock_view=dict(file=member,line=line,domainSnapshotTickMs=tick,
                    windowEndTickMs=str(last),deltaMs=last-int(tick),
                    scope='Latest retained valid export-writer idle window end, not append time or row loss.')
        if (version==4 or expected[4] is not None) and (
                json.dumps(clock_view,sort_keys=True) if clock_view else None)!=expected[4]:
            return 'sample-idle-clock-mismatch'
        if clock_view:
            sinks[carriers[1]]['idleWindowVsSnapshotV1']=clock_view
        if sha in displayed:
            repeat_volume = {}
            frames = _virtual_frame_snapshots(archive,folded,writer if bound else None,remaining,
                prefix=(prefixes,sha),started_tick=int(operation['startedTickMs']) if bound and operation else None,
                repeat_volume=repeat_volume)
            if (version==4 and 'virtual-gamepad-frames.log' in sources and
                    'dedicatedV1' not in (frames or {})):
                frames = dict(frames or {},dedicatedV1=dict(noRetainedMembers=True,
                    incompleteRead=False,unexpectedRows=0,exportWriterBound=bound,
                    scope='Writer slot only. No retained frame member; neither zero activity nor loss is implied.'))
            if frames:
                if 'dedicatedV1' in frames and version==4 and expected[2] is not None:
                    dedicated = frames['dedicatedV1']
                    dedicated['writerWindowV1'] = _virtual_writer_window(
                        archive,folded,bound,buffered,operation,availability,snapshot,checked,dedicated=dedicated)
                frame_views[sha] = frames
            if (version==4 and bound and expected[2] is not None and
                    sources.get('virtual-gamepad.log',{}).get('selectionStatus')=='selected'):
                from measure_log_zip_delta import field_inventory_schema_valid
                if field_inventory_schema_valid(availability,'discovery-before-snapshot-not-packed-byte-proof'):
                    event_views[sha]=_virtual_writer_window(
                        archive,folded,bound,buffered,operation,availability,snapshot,checked)
            writers[sha] = dict(sinks=sinks,exportWriterBound=bound,
                scope='Valid objects in unique root sample members only. Active and rotations separate. '
                      'Unresolved includes missing writer birth or unbound export. Stream acceptance at availability '
                      'and active source open is cumulative, not atomic with retained files. No hardware rate, live state or delivery inferred.')
            if repeat_volume:
                writers[sha]['eventFileRepeatsV1'] = repeat_volume
            if volume:
                writers[sha]['sampleVolumeV1']=dict(members=volume,
                    scope='Uncompressed physical bytes including BOM and line endings, per unique root member. '
                          'Marked quarantine and switch-wait repeats are separate from periodic samples; '
                          'they are not new operations or timer ticks. Encode ticks compare direct virtual costs and heartbeats to export '
                          'start, not sample or write times. Gyro uses sampleTickMs. Idle uses positive LF-terminated '
                          '[windowStartTick,windowEndTick) intervals; crossing bytes are never prorated. '
                          'Active copy clock compares the named field to two writer observations, the second '
                          'after source open. Later ticks need review, not proof of late appends or file corruption. '
                          'Invalid, non-object and blank bytes stay separate. No cross-export '
                          'deduplication, event rate, CPU cost or delivery inferred.')
        return 'verified'

    result = _verify_zip_checks(checks, counts, zip_paths, verify, 'no-audited-zip-inputs', scope)
    if result['state'] == 'verified' and writers:
        result['writersByArchiveV1'] = writers
        if event_views:
            result['virtualEventWritersByArchiveV1']=event_views
        if health_receipts:
            windows=_joint_writer_health(report['archives'],health_receipts)
            if windows:
                result['writerHealthWindowsV1']=windows
        sample_prefixes.attach({sha:w['sampleVolumeV1'] for sha,w in writers.items() if 'sampleVolumeV1' in w})
        if frame_views:
            prefixes.attach(frame_views)
            result['virtualFrameSnapshotsV1'] = frame_views
    return result


def verify_stream_birth(report, zip_paths):
    from ai_log_reader import MAX_MEMBER, MAX_MEMBERS, MAX_TOTAL, checked_zip_member_bytes
    from log_lane_audit import _BIRTH_STREAM, load_rows, stream_birth_evidence, stream_birth_summary
    scope = 'Retained root member bytes and reported clocks relative to Native writer birth only.'
    if 'streamBirthProjectionVersion' not in report:
        if (any('streamBirthV1' in entry for item in report['archives'] for entry in item.get('files',())) or
                any('streamBirthV1' in item for item in report['laneAuditDecisionSummary'].get('inputs',()))):
            return dict(state='incomplete-or-mismatch',countsByState={'missing-stream-birth-version':1},scope=scope)
        return dict(state='not-versioned',countsByState={},scope=scope)
    version = report['streamBirthProjectionVersion']
    if type(version) is not int or version not in (1, 2, 3, 4):
        return dict(state='incomplete-or-mismatch',countsByState={'unsupported-stream-birth-version':1},scope=scope)
    checks, counts = defaultdict(list), Counter()
    def encode(value):
        return json.dumps(value,sort_keys=True)

    inputs = report['laneAuditDecisionSummary']['inputs']
    for i, item in enumerate(report['archives']):
        sha = item.get('zipSha256')
        if (not isinstance(sha,str) or not re.fullmatch('[0-9a-f]{64}',sha) or
                item.get('memberReadCoverageComplete') is not True or item.get('crcFirstBadEntry') is not None):
            counts['stream-birth-unqualified-input'] += 1
            continue
        members = [{k: entry[k] for k in ('file','archiveEntryOccurrence','bytes','streamBirthV1')}
                   for entry in item['files'] if 'streamBirthV1' in entry]
        if i < 16 and (i >= len(inputs) or inputs[i].get('archiveSha256') != sha or
                       encode(inputs[i].get('streamBirthV1')) != encode(stream_birth_summary(members))):
            counts['stream-birth-summary-mismatch'] += 1
        expected = encode(members)
        if not checks[sha]:
            checks[sha].append((None,None,expected))
        elif checks[sha][0][2] != expected:
            counts['stream-birth-same-archive-conflict'] += 1

    def verify(archive, _member, expected):
        if len(archive.infolist()) > MAX_MEMBERS:
            return 'stream-birth-member-limit'
        writer, error = _read_mouse_manifest_writer(archive)
        if error:
            return 'stream-birth-manifest-read-failed'
        remaining, occurrences, actual = MAX_TOTAL, Counter(), []
        for info in archive.infolist():
            name = info.filename
            if not _BIRTH_STREAM.fullmatch(name):
                continue
            remaining -= info.file_size
            if info.file_size > MAX_MEMBER or remaining < 0:
                return 'stream-birth-byte-limit'
            data = checked_zip_member_bytes(info,archive.read(info))
            rows, quality = load_rows(data,compact_quality=True)
            view = stream_birth_evidence(name,data,rows,quality,writer,projection_version=version)
            if version == 1:
                del view['physicalLinesByTime']
            actual.append(dict(file=name,archiveEntryOccurrence=occurrences[name],bytes=len(data),
                               streamBirthV1=view))
            occurrences[name] += 1
            del rows, data
        return 'verified' if encode(actual) == expected else 'stream-birth-member-mismatch'

    return _verify_zip_checks(checks,counts,zip_paths,verify,'no-audited-zip-inputs',scope)


def _lossless_trace_role(row):
    event = row['event']
    if event == 'lossless-action-start':
        return 'start' if not any(k in row for k in ('ok','stage','completed')) else 'invalid'
    if event == 'lossless-action-timeout':
        return 'timeout' if row.get('ok') is False and 'stage' not in row and 'completed' not in row else 'invalid'
    stage = row.get('stage')
    if stage in ('failed','late') and row.get('completed') is False and row.get('ok') is False:
        return stage
    if stage in ('partial','settled') and row.get('completed') is True and row.get('ok') is (stage=='settled'):
        return stage
    return 'invalid'


def _lossless_trace_pattern(group):
    if ('invalid' in group or any(n>1 for n in group.values()) or
            sum(group[k] for k in ('failed','late','partial','settled'))>1 or
            ('on' in group and 'off' in group) or
            ('timeout' in group and any(k in group for k in ('failed','partial','settled')))):
        return 'ambiguous'
    if not group['start']:
        return 'missing-start'
    roles = [k for k in ('timeout','late','failed','partial','settled') if group[k]]
    return 'start-' + ('-'.join(roles) if roles else 'only')


def replay_decky_modes(archive, op, sha, *, copies=None):
    """Read only the mode evidence, with the joint verifier's exact row rules."""
    members={}
    _lossless_action_replay(archive,op,mode_view=members,sha=sha,mode_only=True,copies=copies)
    return members


def _lossless_action_replay(archive, op, *, mode_view=None, sha=None, mode_only=False, copies=None):
    from ai_log_reader import checked_zip_member_bytes
    from io import BytesIO
    if not op:
        return None
    allowed = ('power-entry','read','admission','power-before-owner','owner','power-after-owner')
    names = Counter(n.casefold() for n in archive.namelist())
    members, skipped = {}, {}
    traces, invalid_traces, limit_exceeded = {}, 0, False
    from measure_log_zip_delta import DECKY_FIELD_MEMBERS, observe_decky_mode, decky_mode_volume
    action_names=() if mode_only else DECKY_FIELD_MEMBERS[:2]
    export_start=int(op["startedTickMs"]) if mode_view is not None and "startedTickMs" in op else None
    for name in (DECKY_FIELD_MEMBERS if mode_view is not None else action_names):
        if not names[name]:
            continue
        issue=None
        if names[name]!=1 or name not in archive.namelist() or archive.getinfo(name).orig_filename!=name:
            issue='ambiguous-or-noncanonical'
        else:
            info=archive.getinfo(name)
            if info.file_size>4*1024*1024:
                issue='over-budget'
            else:
                try:
                    data=checked_zip_member_bytes(info,archive.read(info))
                except (ValueError,NotImplementedError,*ZIP_READ_ERRORS):
                    issue='member-unreadable'
        if issue:
            if name in action_names:
                skipped[name]=issue
            if mode_view is not None:
                mode_view[name]=dict(state=issue)
            continue
        stages, states, phases = Counter(), Counter(), defaultdict(Counter)
        examples = []
        mode_reads={}
        superseded={}
        retention={}
        menu_checks={}
        offset=invalid=oversize=0
        writer=(str(op['writerPid']),op['writerProcessCreation100ns'])
        for line,raw in enumerate(BytesIO(data),1):
            start,offset=offset,offset+len(raw)
            complete=raw.endswith(b'\n')
            if complete and len(raw)>1024**2:
                oversize+=1
            if name not in action_names and (not complete or len(raw)>1024**2):
                continue
            try:
                row = evidence_json_loads(raw.decode('utf-8-sig' if line == 1 else 'utf-8'))
            except (ValueError,RecursionError):
                invalid+=int(complete and len(raw)<=1024**2)
                continue
            if mode_view is not None and complete and len(raw)<=1024**2:
                if isinstance(row,dict):
                    if copies is not None:
                        copies.observe('sidebar',row,name,line,start,raw)
                    observe_decky_mode(mode_reads,row,writer,sha,name,line,start,raw,
                                       export_start=export_start,superseded=superseded,retention=retention,menu_checks=menu_checks)
                else:
                    invalid+=1
            if name not in action_names:
                continue
            if (not isinstance(row,dict) or type(row.get('diagnosticSchema')) is not int or row['diagnosticSchema'] != 2
                    or type(row.get('processPid')) is not int or row['processPid'] != op['writerPid']
                    or row.get('writerProcessCreation100ns') != op['writerProcessCreation100ns']):
                continue
            trace = row.get('actionTraceV1')
            tracked = False
            if ('actionTraceV1' in row and row.get('event') in
                    ('lossless-action-start','lossless-action-timeout','lossless-action-finished')):
                if not (isinstance(trace,list) and len(trace)==2 and
                        all(type(v) is int and 0<v<2**53 for v in trace)):
                    invalid_traces += 1
                elif not limit_exceeded:
                    key = tuple(trace)
                    if key not in traces and len(traces)>=1024:
                        limit_exceeded = True
                        traces.clear()
                    else:
                        tracked = True
                        group = traces.setdefault(key,Counter())
                        group[_lossless_trace_role(row)] += 1
                        if 'requestedOnV1' in row:
                            if type(row['requestedOnV1']) is bool:
                                group['on' if row['requestedOnV1'] else 'off'] = 1
                            else:
                                group['invalid'] += 1
            if row.get('ok') is not False:
                continue
            if row.get('event') == 'lossless-action-timeout' and 'stage' not in row and 'completed' not in row:
                stage = 'timeout'
            elif (row.get('event') == 'lossless-action-finished' and row.get('completed') is False
                  and row.get('stage') in ('failed','late')):
                stage = row['stage']
            else:
                continue
            stages[stage] += 1
            example = dict(line=line,stage=stage)
            if tracked:
                example['actionTraceV1'] = trace
            phase, direction = row.get('actionPhaseV1'), row.get('requestedOnV1')
            if 'actionPhaseV1' not in row and 'requestedOnV1' not in row:
                state = 'unreported'
            elif phase in allowed and type(direction) is bool:
                state = 'reported'
                phases[phase]['on' if direction else 'off'] += 1
                example.update(actionPhaseV1=phase,requestedOnV1=direction)
            else:
                state = 'invalid'
            states[state] += 1
            if len(examples) < 4:
                examples.append(dict(example,phaseState=state,rawLineSha256=hashlib.sha256(raw.removesuffix(b'\n')).hexdigest()))
        if mode_view is not None:
            tail=len(data)-data.rfind(b'\n')-1
            mode_view[name]=dict(state='partial' if invalid or oversize or tail else 'reviewed',
                invalidOrNonObjectLines=invalid,overBudgetLines=oversize,unterminatedTailBytes=tail,
                **decky_mode_volume(mode_reads,superseded,retention,menu_checks))
        if stages:
            members[name] = dict(byStage=dict(stages),phaseState=dict(states),
                byPhaseAndDirection={k:dict(v) for k,v in phases.items()},examples=examples,
                examplesOmitted=sum(stages.values())-len(examples))
    if members or skipped or traces or invalid_traces or limit_exceeded:
        result = dict(members=members,skipped=skipped,
            scope='Retained schema-2 export-writer evidence. Member counts cover failed, timeout and late rows. Not independent actions, causes or launch outcomes. Line digests exclude LF.')
        if traces or invalid_traces or limit_exceeded:
            result['traceGroupsV1'] = dict(limitExceeded=limit_exceeded,invalidRows=invalid_traces,
                byPattern=None if limit_exceeded else dict(Counter(_lossless_trace_pattern(g) for g in traces.values())),
                scope='Reported view origin and serial within one writer and archive, not delivery order or unique incident proof.')
        return result


def _native_build_replay(archive, *, lossless=None, mode_view=None, loader_view=None, sha=None):
    from ai_log_reader import checked_zip_member_bytes, MAX_MEMBERS
    from log_lane_audit import AUDIT_MANIFEST_NAME, MAX_AUDIT_RECEIPT_BYTES, running_native_record
    if len(archive.infolist()) > MAX_MEMBERS:
        raise ValueError('build member budget')
    disk, fields = {}, {}
    _, _, _, _, error, op = _read_mouse_manifest_context(archive,native_identity=disk,selected_fields=fields)
    folded = Counter(n.casefold() for n in archive.namelist())
    if error:
        disk = dict(state='manifest-unavailable')
    if disk.get('scopeState') == 'invalid-or-ambiguous':
        disk = dict(state='native-digest-scope-invalid-or-ambiguous')
    if folded[AUDIT_MANIFEST_NAME.casefold()] > 1:
        disk = dict(state='ambiguous-manifest')
        op = None
    name = 'log-export-availability.json'
    doc = None
    from ai_log_reader import unique_export_member
    if unique_export_member(archive.infolist(),name):
        info = archive.getinfo(name)
        if info.file_size <= MAX_AUDIT_RECEIPT_BYTES:
            data = checked_zip_member_bytes(info,archive.read(info))
            try:
                doc = evidence_json_loads(data)
            except (ValueError,RecursionError):
                pass
    if folded[name] > 1:
        running = dict(state='availability-member-ambiguous-or-noncanonical')
    elif not isinstance(doc,dict):
        running = dict(state='availability-unselected')
    elif op is None:
        running = dict(state='manifest-operation-unverified')
    else:
        running = running_native_record(doc,op)
    copies=None
    if loader_view is not None and op and any(folded[n] for n in
            ('decky-loader-lifecycle.log','decky-loader-lifecycle.log.1')):
        # The rare sink is independent of sidebar rotation. Never infer the
        # machine type or require a monitor/controller snapshot for this lane.
        from steamdeck_field_fixture import decky_loader_evidence, LoaderStopCopies
        copies=LoaderStopCopies()
        loader_view.update(decky_loader_evidence(archive,op,sha,copies=copies))
    if lossless is not None:
        if view := _lossless_action_replay(archive,op,mode_view=mode_view,sha=sha,copies=copies):
            lossless.update(view)
        if copies is not None and mode_view is not None:
            copies.summary(loader_view,mode_view)
    return dict(disk=disk,running=running,scope='Reported export-time disk digest and separate executing marker. '
                'No package match, whole loaded image or field behavior proven.'), fields.get('nativeSha256')


def verify_audited_zip_inputs(report, zip_paths):
    checks, counts = defaultdict(list), Counter()
    references = {}
    build_expected, builds, issues, actions, modes, loaders = {}, {}, Counter(), {}, {}, {}
    replay_build = 'runningNativeBuildProjectionVersion' in report or any(
        'runningNativeBuildV1' in item.get('commonEvidence',{}) for item in report['archives'])
    unresolved = []
    for index, entry in enumerate(report['archives']):
        sha = entry.get('zipSha256')
        path = entry.get('zipPath')
        name = re.split(r'[/\\]', path)[-1][:256] if isinstance(path, str) else None
        ref = dict(inputIndex=index, archiveName=name)
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
            counts['audit-input-without-zip-identity'] += 1
            unresolved.append(ref)
            continue
        checks[sha] = [(None, None, sha)]
        if replay_build:
            expected = json.dumps([entry.get('commonEvidence',{}).get('runningNativeBuildV1'),
                                   entry.get('manifest',{}).get('nativeSha256')],sort_keys=True)
            if build_expected.setdefault(sha,expected) != expected:
                issues['same-archive-conflict'] += 1
        if sha not in references:
            references[sha] = dict(ref, archiveSha256=sha, reportInputsWithSameIdentity=0)
        references[sha]['reportInputsWithSameIdentity'] += 1
    verified = set()
    def replay(archive, _member, sha):
        if replay_build:
            try:
                action = {} if references[sha]['inputIndex'] < 16 else None
                mode_view={} if action is not None else None
                loader_view={} if action is not None else None
                observed,digest = _native_build_replay(archive,lossless=action,mode_view=mode_view,
                                                       loader_view=loader_view,sha=sha)
                if json.dumps([observed['running'],digest],sort_keys=True) != build_expected[sha]:
                    issues['native-build-mismatch'] += 1
                elif references[sha]['inputIndex'] < 16:
                    builds[sha] = observed
                    if loader_view:
                        loaders[sha]=loader_view
                    if action:
                        actions[sha] = action
                    if mode_view:
                        modes[sha]=dict(members=mode_view,scope='Unique root active, .1, .prev and .previous only. '
                            'LF-bounded rows per member; no cross-member totals. Witness hashes include LF.')
            except (ValueError,RecursionError,NotImplementedError,*ZIP_READ_ERRORS):
                issues['native-build-unreadable'] += 1
        return 'verified'  # ZIP identity is independent of the marker claim.
    result = _verify_zip_checks(checks, counts, zip_paths, replay, 'no-audited-zip-inputs',
                                'Distinct full-report input ZIP identities only; not member CRC coverage.',
                                on_archive_verified=verified.add)
    limit = 16
    missing = [ref for sha, ref in references.items() if sha not in verified]
    result['unverifiedInputs'] = dict(examples=missing[:limit], omitted=max(0, len(missing)-limit))
    result['inputsWithoutIdentity'] = dict(examples=unresolved[:limit], omitted=max(0, len(unresolved)-limit))
    if replay_build and result['state'] == 'verified':
        result['nativeBuildReplayV1'] = (dict(state='incomplete-or-mismatch',issues=dict(issues)) if issues
            else dict(state='verified',byArchiveSha256=builds))
        if loaders and not issues:
            result['deckyLoaderReplayV1']=dict(state='verified',byArchiveSha256=loaders)
        if modes and not issues:
            result['deckyModeReadReplayV1']=dict(state='verified',byArchiveSha256=modes)
        if actions and not issues:
            result['losslessActionReplayV1'] = dict(state='verified',byArchiveSha256=actions)
    return result


def verify_tdp_malformed_overlap(summary, zip_paths):
    scope = ('Listed TDP syntax-overlap pairs only. Checks all displayed member copies and recounts listed syntax '
             'witnesses from the longer member and its LF prefix. Checks a linked suffix in its named ZIP. '
             'Not a count of distinct incidents.')
    view = summary['laneAuditDecisionSummary'].get('tdpMalformedPrefixOverlap', {})
    checks, counts = defaultdict(list), Counter()
    for pair in view.get('examples', ()):
        suffix = pair.get('nearestLfSuffixV1')
        suffix_sha = suffix.get('largerArchiveSha256') if isinstance(suffix, dict) else None
        suffix_declared = 'nearestLfSuffixV1' in pair
        suffix_valid = isinstance(suffix_sha, str) and re.fullmatch(r'[0-9a-f]{64}', suffix_sha) is not None
        suffix_scheduled = False
        if suffix_declared and not suffix_valid:
            counts['tdp-overlap-suffix-binding-mismatch'] += 1
        for side in ('prefix', 'larger'):
            source = pair[side]
            examples = source['examples']
            if not examples:
                counts['tdp-overlap-no-source-locator'] += 1
                continue
            for ref in examples:
                sha, occurrence = ref['zipSha256'], ref['archiveEntryOccurrence']
                if (not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None or
                        ref['file'] != 'tdp-detail.log' or type(occurrence) is not int or occurrence < 0):
                    counts['invalid-tdp-overlap-locator'] += 1
                    continue
                check_suffix = side == 'larger' and suffix_valid and sha == suffix_sha
                suffix_scheduled |= check_suffix
                checks[sha].append(('tdp-detail.log', occurrence, (side, pair, check_suffix)))
        if suffix_valid and not suffix_scheduled:
            # The exact suffix source may be outside the displayed copy sample.
            checks[suffix_sha].append(('tdp-detail.log', None, ('larger', pair, True)))
    return _verify_zip_checks(checks, counts, zip_paths, _verify_tdp_overlap_member,
                              'no-listed-tdp-overlap-pairs', scope,
                              verified_states=('verified-prefix-member', 'verified-larger-and-overlap'))


def _verify_tdp_overlap_member(archive, member, reference):
    from log_lane_audit import load_rows, tdp_detail_malformed_context

    side, pair, check_suffix = reference
    expected = pair[side]
    size = expected['memberBytes']
    if type(size) is not int or size != member.file_size or size < 1:
        return 'tdp-overlap-size-mismatch'
    if size > 16 * 1024 * 1024:
        return 'tdp-overlap-byte-budget-exceeded'
    try:
        raw = archive.read(member)
    except ZIP_READ_ERRORS:
        return 'member-read-error'
    if len(raw) != size or hashlib.sha256(raw).hexdigest() != expected['memberSha256']:
        return 'tdp-overlap-byte-mismatch'
    if side == 'prefix':
        return 'verified-prefix-member' if raw.endswith(b'\n') else 'tdp-overlap-prefix-mismatch'
    start = pair['prefix']['memberBytes']
    if type(start) is not int or not 0 < start < size or raw[start-1:start] != b'\n':
        return 'tdp-overlap-prefix-mismatch'
    prefix = raw[:start]
    if hashlib.sha256(prefix).hexdigest() != pair['prefix']['memberSha256']:
        return 'tdp-overlap-prefix-mismatch'

    keys = ('line', 'byteOffset', 'byteLength', 'rawLineSha256', 'lineEnding')

    def locations(data):
        rows, quality = load_rows(data, compact_quality=True)
        view = tdp_detail_malformed_context(data, rows, quality) or {}
        return [{key: row[key] for key in keys} for row in view.get('observations', ())]

    left = {tuple(row.values()) for row in locations(prefix) if row['byteOffset'] + row['byteLength'] < start}
    right = locations(raw)
    shared = [row for row in right if tuple(row.values()) in left]
    beyond = sum(row['byteOffset'] >= start for row in right)
    actual = dict(sharedListedSyntaxRows=len(shared), largerListedSyntaxRowsBeyondPrefix=beyond,
                  sharedExamples=shared[:2], sharedExamplesOmitted=max(0, len(shared)-2))
    if json.dumps(actual, sort_keys=True) != json.dumps({key: pair[key] for key in actual}, sort_keys=True):
        return 'tdp-overlap-projection-mismatch'
    if check_suffix:
        suffix = pair['nearestLfSuffixV1']
        if (not isinstance(suffix, dict) or suffix.get('member') != 'tdp-detail.log' or
                suffix.get('prefixMemberSha256') != pair['prefix']['memberSha256'] or
                suffix.get('largerMemberSha256') != expected['memberSha256'] or
                suffix.get('appendedByteOffset') != start or suffix.get('appendedBytes') != size - start or
                suffix.get('firstAppendedMemberLine') != prefix.count(b'\n') + 1 or
                'measurementState' not in suffix):
            return 'tdp-overlap-suffix-binding-mismatch'
        state = _verify_prefix_delta(archive, member, suffix)
        if state not in ('verified-with-json-counts', 'verified-byte-only'):
            return state
    return 'verified-larger-and-overlap'


def _same_guide_projection(left, right):
    # Compare JSON types as well as values (Python considers True equal to 1).
    return left.keys() == right.keys() and all(
        json.dumps(groups, sort_keys=True) == json.dumps(right[key], sort_keys=True) for key, groups in left.items())


def verify_win5_guide_slot_encoding(report, zip_paths):
    from ai_log_reader import restore_win5_guide_slot_defaults

    return _verify_native_encoding(report, zip_paths, 'win5GuideSlotEncoding', 'guide', 'win5-menu-guide-read',
                                   lambda row: restore_win5_guide_slot_defaults(row)[1],
                                   observe_guide=True)


def verify_native_control_field_order_encoding(report, zip_paths):
    from ai_log_reader import native_control_field_order_projection

    return _verify_native_encoding(report, zip_paths, 'nativeControlFieldOrderEncoding', 'control-order',
                                   'input-native-signal-window',
                                   lambda row: (native_control_field_order_projection(row) or {}).get('state'))


def verify_monitor_inventory_failure_encoding(report, zip_paths):
    from ai_log_reader import monitor_inventory_failure_projection

    return _verify_native_encoding(report, zip_paths, 'monitorInventoryFailureEncoding', 'monitor-inventory',
                                   'monitor-inventory-detail-fallback',
                                   lambda row: (monitor_inventory_failure_projection(row) or {}).get('state'),
                                   observe_monitor=True)


def verify_monitor_inventory_fallback_flags_encoding(report, zip_paths):
    from ai_log_reader import monitor_inventory_fallback_flags_projection

    return _verify_native_encoding(report, zip_paths, 'monitorInventoryFallbackFlagsEncoding', 'monitor-fallback-flags',
                                   'monitor-inventory-detail-fallback',
                                   lambda row: (monitor_inventory_fallback_flags_projection(row) or {}).get('state'),
                                   expose_verified_groups=True)


def verify_sleep_device_tree_idle_encoding(report, zip_paths):
    from ai_log_reader import sleep_device_tree_idle_projection

    return _verify_native_encoding(report, zip_paths, 'sleepDeviceTreeIdleEncoding', 'sleep-device-tree',
                                   'sleep-device-tree-sample',
                                   lambda row: (sleep_device_tree_idle_projection(row) or {}).get('state'),
                                   expose_verified_groups=True)


def verify_win5_menu_source_lane(report, zip_paths):
    from log_lane_audit import win5_menu_source_lane_state

    return _verify_native_encoding(report, zip_paths, 'win5MenuSourceLaneEvidence', 'win5-menu-source',
                                   'win5-menu-source', win5_menu_source_lane_state, expose_verified_groups=True)


def verify_common_hid_read_scope_encoding(report, zip_paths):
    from ai_log_reader import common_hid_read_encoding_state

    return _verify_native_encoding(report, zip_paths, 'commonHidReadScopeEncoding', 'common-hid',
                                   'gamepad-common-hid-observation', common_hid_read_encoding_state,
                                   expose_verified_groups=True, observe_common_hid=True)


def _common_hid_observation_class(row, encoding):
    kind = row.get('observationKind')
    if 'observationKind' not in row:
        kind = 'not-reported'
    elif kind not in ('first-or-changed', 'steady-sample', 'pipeline-update'):
        kind = 'unsupported'
    elif not encoding.startswith('restored'):
        kind = 'unverified-kind'
    reason = row.get('reason')
    if reason not in ('original-source-not-applicable', 'physical-context-unavailable', 'session-inactive',
                      'awaiting-qualified-current-hid', 'original-source-retained', 'selected', 'unobserved'):
        reason = 'unsupported' if 'reason' in row else 'not-reported'
    selected = row.get('selected')
    return kind, reason, ('reported-selected' if selected is True else 'reported-not-selected' if selected is False
                          else 'unsupported' if 'selected' in row else 'not-reported')


def _verify_native_encoding(report, zip_paths, field, label, event, encoding_state, *, observe_guide=False,
                            observe_monitor=False, expose_verified_groups=False, observe_common_hid=False):
    checks, counts, seen = defaultdict(list), Counter(), {}
    version = report.get(field + 'CoverageVersion')
    scope = (f'Recounts exact {event} JSON rows and physical bytes by writer and decoder state in root Native '
             'members, including rotations and duplicate member occurrences. Verifies first-line witnesses, '
             'not sampling rate or input delivery.')
    if version is None:
        return dict(state='coverage-not-declared', countsByState={}, scope=scope)
    if type(version) is not int or version != 1:
        return dict(state='incomplete-or-mismatch', countsByState={f'unsupported-{label}-coverage-version': 1}, scope=scope)
    for item in report['archives']:
        sha = item.get('zipSha256')
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
            counts[f'invalid-{label}-archive-identity'] += 1
            continue
        members = {}
        for member in item.get('files', ()):
            if field + 'V1' not in member:
                continue
            name, occurrence = member['file'], member['archiveEntryOccurrence']
            if (not isinstance(name, str) or type(occurrence) is not int or occurrence < 0
                    or member.get('containerOnly') is not False or (name, occurrence) in members):
                counts[f'invalid-or-duplicate-{label}-member-projection'] += 1
                continue
            members[name, occurrence] = member[field + 'V1']['groups']
        if sha in seen:
            if not _same_guide_projection(members, seen[sha]):
                counts[f'duplicate-{label}-archive-projection-conflict'] += 1
            continue
        seen[sha] = members
        checks[sha].append((None, None, members))
    pending_observations, verified_observations, common_hid_by_archive = [], {}, {}

    def verify(archive, _member, expected):
        pending_observations.clear()
        return _verify_native_encoding_archive(archive, expected, label, event, encoding_state,
                                               guide_observations=pending_observations if observe_guide else None,
                                               monitor_observations=pending_observations if observe_monitor else None,
                                               common_hid_observations=pending_observations if observe_common_hid else None)

    def accept(sha):
        if observe_common_hid:
            common_hid_by_archive[sha] = pending_observations.copy()
        if expose_verified_groups:
            verified_observations[sha] = [dict(member=name, archiveEntryOccurrence=occurrence, groups=groups)
                                          for (name, occurrence), groups in sorted(seen[sha].items())]
        else:
            verified_observations[sha] = pending_observations.copy()

    result = _verify_zip_checks(checks, counts, zip_paths, verify, f'no-{label}-archives', scope,
                                verified_states=('verified', f'verified-no-{label}-rows'),
                                on_archive_verified=accept if observe_guide or observe_monitor or expose_verified_groups else None)
    if expose_verified_groups:
        result['encodingGroupsV1'] = dict(byArchiveSha256=verified_observations, scope=scope)
    if observe_common_hid:
        result['readObservationsV1'] = dict(byArchiveSha256=common_hid_by_archive, scope=(
            'Retained Common HID read observations by archive, member occurrence, reported writer, observation '
            'kind, reason and reported selection. Legacy missing kinds are not inferred; steady-sample can include '
            'pipeline updates from older writers. No sampling rate, device fault or delivery proof.'))
    if observe_guide:
        result['observationKindsV1'] = dict(byArchiveSha256=verified_observations, scope=(
            'Retained parseable Guide rows by exact member occurrence and reported writer. '
            'Observation kind and read-epoch stability are independently reported; first mismatch is not transition cause. '
            'Omission examples are exact receipt rows, not counts deduplicated across archives. '
            'Read windows are within-row tick deltas, not time between rows, end-to-end latency, or timestamp ordering. '
            'Missing markers are not inferred. '
            'Overlapping ZIPs may retain the same rows. Counts are not sampling rate, Guide edges, or input delivery.'))
    if observe_monitor:
        result['outcomesV1'] = dict(byArchiveSha256=verified_observations, scope=(
            'Retained parseable monitor inventory fallback rows by exact member occurrence and reported writer. '
            'Inventory availability and this row’s first recorded candidate failure are independent. '
            'Overlapping ZIPs may retain the same rows; no unique scan count, CPU cost or game failure is inferred.'))
    return result


def _guide_observation_class(row):
    kind = row.get('observationKind')
    if kind == 'omission-catchup' and (win5_guide_omission_projection(row) or {}).get('state') != 'reported-omission':
        kind = 'invalid'
    if kind not in ('first-or-changed', 'periodic-sample', 'omission-catchup'):
        kind = 'invalid' if 'observationKind' in row else 'not-reported'
    stable = row.get('readEpochsStable')
    if type(stable) is bool:
        stability = 'stable' if stable else 'unstable'
    else:
        stability = 'invalid' if 'readEpochsStable' in row else 'not-reported'
    return kind, stability


def _guide_read_window(row):
    projected = win5_guide_read_window_projection(row)
    if projected is not None:
        state = projected['state']
        return ('derived-exact', projected['fields']) if state == 'restored' else (state, None)
    if 'readWindowMs' not in row and 'readStartedTick' not in row:
        return 'not-reported', None
    start, end, duration = (row.get(key) for key in ('readStartedTick', 'observedTick', 'readWindowMs'))
    verified = row.get('embeddedMenuVerified')
    if (type(row.get('schema')) is not int or row['schema'] != 1 or
            any(type(v) is not int for v in (start, end, duration)) or
            not 0 <= start <= end < 1 << 64 or not 0 <= duration < 1 << 64 or type(verified) is not bool):
        return 'invalid-inline-fields', None
    if end - start != duration:
        return 'conflicting-inline-duration', None
    return 'inline-exact', dict(readWindowMs=duration, embeddedMenuVerified=verified)


def _verify_native_encoding_archive(archive, expected, label, event, encoding_state, *,
                                    guide_observations=None, monitor_observations=None, common_hid_observations=None):
    from ai_log_reader import MAX_MEMBER, MAX_TOTAL
    from log_lane_audit import NATIVE_DETAIL_ROOT_MEMBER, NATIVE_LOW_ROOT_MEMBER, _native_low_writer_bucket

    writer, _, _, _, error, _ = _read_mouse_manifest_context(archive)
    if error:
        return f'{label}-manifest-context-unavailable'
    actual, occurrences = {}, Counter()
    total = 0
    for member in archive.infolist():
        name = member.filename
        occurrence = occurrences[name]
        occurrences[name] += 1
        if member.is_dir() or not (NATIVE_LOW_ROOT_MEMBER.fullmatch(name) or NATIVE_DETAIL_ROOT_MEMBER.fullmatch(name)):
            continue
        total += member.file_size
        if member.file_size > MAX_MEMBER or total > MAX_TOTAL:
            return f'{label}-member-byte-budget-exceeded'
        groups, observations = {}, {}
        with archive.open(member) as stream:
            offset = 0
            for number, raw in enumerate(stream, 1):
                start = offset
                offset += len(raw)
                try:
                    row = evidence_json_loads(raw.decode('utf-8-sig' if number == 1 else 'utf-8'))
                except ValueError:
                    continue
                if not isinstance(row, dict) or row.get('event') != event:
                    continue
                bucket = _native_low_writer_bucket(row, writer)
                key = bucket, encoding_state(row) or 'legacy-unmarked'
                if key not in groups:
                    groups[key] = dict(reportedWriter=bucket, encodingState=key[1], rows=0, physicalLineBytes=0,
                                       example=dict(line=number, byteOffset=start, byteLength=len(raw),
                                                    rawLineSha256=hashlib.sha256(raw).hexdigest()))
                groups[key]['rows'] += 1
                groups[key]['physicalLineBytes'] += len(raw)
                if common_hid_observations is not None:
                    kind, reason, selected = _common_hid_observation_class(row, key[1])
                    classification = bucket, kind, reason, selected
                    if classification not in observations:
                        observations[classification] = dict(
                            reportedWriter=bucket, observationKind=kind, reportedReason=reason, selection=selected,
                            rows=0, physicalLineBytes=0, example=dict(line=number, byteOffset=start, byteLength=len(raw),
                                                                     rawLineSha256=hashlib.sha256(raw).hexdigest()))
                    group = observations[classification]
                    group['rows'] += 1
                    group['physicalLineBytes'] += len(raw)
                if guide_observations is not None:
                    kind, stability = _guide_observation_class(row)
                    mismatch = win5_guide_read_epoch_projection(row) or {}
                    mismatch_state = mismatch.get('state', '')
                    check = mismatch.get('firstFailedCheck', '')
                    classification = bucket, kind, stability, mismatch_state, check
                    if classification not in observations:
                        observations[classification] = dict(
                            reportedWriter=bucket, observationKind=kind, readEpochStability=stability,
                            rows=0, physicalLineBytes=0,
                            example=dict(line=number, byteOffset=start, byteLength=len(raw),
                                         rawLineSha256=hashlib.sha256(raw).hexdigest()))
                        if mismatch_state:
                            observations[classification]['exampleReadEpochMismatchV1'] = mismatch
                    observations[classification]['rows'] += 1
                    observations[classification]['physicalLineBytes'] += len(raw)
                    timing_state, timing = _guide_read_window(row)
                    timing_states = observations[classification].setdefault('readWindowEvidenceV1', {})
                    if timing_state not in timing_states:
                        timing_states[timing_state] = dict(rows=0, locator=dict(
                            line=number, byteOffset=start, byteLength=len(raw), rawLineSha256=hashlib.sha256(raw).hexdigest()))
                        if timing is not None:
                            timing_states[timing_state]['example'] = timing
                    timing_group = timing_states[timing_state]
                    timing_group['rows'] += 1
                    if timing is not None:
                        duration = timing['readWindowMs']
                        lower = 'minMs' not in timing_group or duration < timing_group['minMs']
                        upper = 'maxMs' not in timing_group or duration > timing_group['maxMs']
                        if lower or upper:
                            locator = timing_group['locator'] if timing_group['rows'] == 1 else dict(
                                line=number, byteOffset=start, byteLength=len(raw),
                                rawLineSha256=hashlib.sha256(raw).hexdigest())
                            if lower:
                                timing_group.update(minMs=duration, minLocator=locator)
                            if upper:
                                timing_group.update(maxMs=duration, maxLocator=locator)
                    omission = win5_guide_omission_projection(row)
                    if omission is not None:
                        states = observations[classification].setdefault('omissionEvidenceV1', {})
                        state = omission['state']
                        if state not in states:
                            states[state] = dict(rows=0, example=omission,
                                                 locator=dict(line=number, byteOffset=start, byteLength=len(raw),
                                                              rawLineSha256=hashlib.sha256(raw).hexdigest()))
                        states[state]['rows'] += 1
                if monitor_observations is not None:
                    outcome = monitor_inventory_outcome(row)
                    state = outcome['firstFailureState']
                    stage = outcome.get('firstFailureStage', '')
                    classification = bucket, outcome['availability'], state, stage
                    group = observations.setdefault(classification, dict(
                        reportedWriter=bucket, availability=outcome['availability'], firstFailureState=state,
                        rows=0, physicalLineBytes=0))
                    if stage:
                        group['firstFailureStage'] = stage
                    # Every group has a first example. Keep the last failure witness too so
                    # a rotation's older row does not hide a more recent retained observation.
                    if not group['rows'] or stage:
                        example = dict(locator=dict(line=number, byteOffset=start, byteLength=len(raw),
                                                      rawLineSha256=hashlib.sha256(raw).hexdigest()))
                        if stage:
                            example['firstFailure'] = outcome['firstFailure']
                        group['example' if not group['rows'] else 'lastExample'] = example
                    group['rows'] += 1
                    group['physicalLineBytes'] += len(raw)
        if offset != member.file_size:
            return f'{label}-member-size-mismatch'
        if groups:
            actual[name, occurrence] = [groups[key] for key in sorted(groups)]
        if observations:
            target = next(v for v in (guide_observations, monitor_observations, common_hid_observations) if v is not None)
            target.append(dict(member=name, archiveEntryOccurrence=occurrence,
                               groups=[observations[key] for key in sorted(observations)]))
    if actual.keys() != expected.keys():
        return f'{label}-member-projection-missing-or-extra'
    if not _same_guide_projection(actual, expected):
        return f'{label}-count-or-witness-mismatch'
    return 'verified' if actual else f'verified-no-{label}-rows'


def verify_tdp_member_parse_counts(report, zip_paths):
    checks, counts = defaultdict(list), Counter()
    seen = {}
    version = report.get('tdpMemberParseCoverageVersion')
    check_unlisted = type(version) is int and version in (1, 2, 3)
    fields = ('bytes', 'tdpDetailMemberSha256', 'tdpDetailCompleteLineCounts', 'tdpDetailUnterminatedTailBytes')
    if check_unlisted and version >= 2:
        fields += ('tdpDetailRunChanges',)
    for item in report['archives']:
        sha = item.get('zipSha256')
        rows = [member for member in item.get('files', ())
                if member['file'] == 'tdp-detail.log' and 'tdpDetailCompleteLineCounts' in member]
        if check_unlisted or rows:
            if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
                counts['invalid-tdp-parse-archive-identity'] += 1
                continue
            projection = [{key: row[key] for key in fields if key in row} for row in rows]
            if sha in seen:
                if check_unlisted and json.dumps(projection, sort_keys=True) != json.dumps(seen[sha], sort_keys=True):
                    counts['duplicate-tdp-member-projection-conflict'] += 1
                continue
            seen[sha] = projection
            if check_unlisted:
                checks[sha].append((None, None, (rows, version)))
            else:
                checks[sha].extend(('tdp-detail.log', None, row) for row in rows)
    return _verify_zip_checks(checks, counts, zip_paths,
        _verify_tdp_member_parse_coverage if check_unlisted else _verify_tdp_member_parse_counts,
        'no-listed-tdp-member-parse-counts', 'Reparses listed active TDP members from original ZIPs, including '
        'members beyond the summary display limit. Counts LF-complete line classes and checks tail length; '
        'when declared, also checks for omitted counts of a unique active member and recomputes reported run changes. '
        'Duplicate ZIP input projections must agree when coverage is declared. '
        'Does not verify live-source history or the cause of malformed lines.',
        verified_states=('verified', 'verified-no-active-tdp-member', 'verified-ambiguous-active-tdp-member'))


def _verify_tdp_member_parse_coverage(archive, _member, expected):
    rows, version = expected
    members = [info for info in archive.infolist() if not info.is_dir() and info.filename == 'tdp-detail.log']
    if len(members) != 1:
        if rows:
            return 'tdp-parse-counts-without-unique-active-member'
        return 'verified-ambiguous-active-tdp-member' if members else 'verified-no-active-tdp-member'
    if not rows:
        if members[0].file_size > 16 * 1024 * 1024:
            return 'tdp-parse-member-byte-budget-exceeded'
        return 'retained-tdp-member-parse-counts-not-projected'
    if len(rows) != 1:
        return 'ambiguous-tdp-parse-count-projection'
    return _verify_tdp_member_parse_counts(archive, members[0], rows[0],
                                           check_run_changes=version >= 2, include_pid_agreement=version >= 3)


def _verify_tdp_member_parse_counts(archive, member, row, *, check_run_changes=False, include_pid_agreement=False):
    from log_lane_audit import _UnknownLineRanges, load_rows, tdp_detail_run_changes

    if type(row.get('bytes')) is not int or row['bytes'] != member.file_size:
        return 'tdp-parse-member-size-mismatch'
    if member.file_size > 16 * 1024 * 1024:
        return 'tdp-parse-member-byte-budget-exceeded'
    try:
        data = archive.read(member)
    except ZIP_READ_ERRORS:
        return 'member-read-error'
    if len(data) != member.file_size or hashlib.sha256(data).hexdigest() != row.get('tdpDetailMemberSha256'):
        return 'tdp-parse-member-byte-mismatch'
    counts = {}
    syntax = _UnknownLineRanges() if check_run_changes else None
    rows, quality = load_rows(data, compact_quality=True, complete_line_counts=counts, syntax_lines=syntax,
                              retain_rows=check_run_changes)
    tail = len(data) - (data.rfind(b'\n') + 1)
    if (json.dumps(counts, sort_keys=True) != json.dumps(row.get('tdpDetailCompleteLineCounts'), sort_keys=True) or
            type(row.get('tdpDetailUnterminatedTailBytes')) is not int or tail != row['tdpDetailUnterminatedTailBytes']):
        return 'tdp-member-parse-count-mismatch'
    if syntax is not None:
        syntax.finish()
        if json.dumps(tdp_detail_run_changes(rows, quality, syntax, include_pid_agreement=include_pid_agreement), sort_keys=True) != json.dumps(
                row.get('tdpDetailRunChanges'), sort_keys=True):
            return 'tdp-member-run-change-mismatch'
    return 'verified'


def verify_tdp_copy_byte_evidence(summary, zip_paths):
    coverage = summary.get('tdpDetailDecisionSummary', {}).get('activeArchiveParseCoverage', {})
    checks, counts = defaultdict(list), Counter()
    for row in coverage.get('archives', ()):
        if 'exportCopyByteEvidenceV1' not in row:
            continue
        sha = row.get('archiveSha256')
        if not isinstance(sha, str) or re.fullmatch(r'[0-9a-f]{64}', sha) is None:
            counts['invalid-tdp-copy-archive-identity'] += 1
            continue
        checks[sha].append(('tdp-detail.log', None, row))
    return _verify_zip_checks(checks, counts, zip_paths, _verify_tdp_copy_member,
        'no-listed-tdp-copy-evidence', 'Recomputes listed TDP copy-digest comparisons from retained ZIP bytes '
        'and its reported snapshot only; not verification of the original live source or damage cause.')


def _verify_tdp_copy_member(archive, member, row):
    from log_lane_audit import (_tdp_active_copy_byte_evidence, load_rows, MAX_AUDIT_RECEIPT_BYTES, tdp_invalid_line_copy_boundary,
        tdp_detail_source_digest_evidence, tdp_detail_staged_parse_comparison, tdp_detail_stage_digest_evidence)

    if type(row.get('memberBytes')) is not int or row['memberBytes'] != member.file_size:
        return 'tdp-copy-member-size-mismatch'
    if member.file_size > 16 * 1024 * 1024:
        return 'tdp-copy-member-byte-budget-exceeded'
    snapshots = [info for info in archive.infolist() if info.filename == 'log-export-snapshot.json']
    snapshot, status = None, 'unavailable'
    try:
        data = archive.read(member)
        if len(snapshots) == 1 and snapshots[0].file_size <= MAX_AUDIT_RECEIPT_BYTES:
            try:
                value = evidence_json_loads(archive.read(snapshots[0]))
            except ValueError:
                value = None
            if isinstance(value, dict):
                snapshot, status = value, 'selected'
    except ZIP_READ_ERRORS:
        return 'member-read-error'
    digest = hashlib.sha256(data).hexdigest()
    if digest != row.get('memberSha256'):
        return 'tdp-copy-member-digest-mismatch'
    counts = {} if 'invalidCompleteLineCopyBoundaryV1' in row else None
    _, quality = load_rows(data, compact_quality=True, complete_line_counts=counts, retain_rows=False)
    retained = (digest, quality['tailBoundary']) if len(snapshots) == 1 and len(data) <= 8 * 1024 * 1024 else None
    source = tdp_detail_source_digest_evidence(snapshot, [member], retained, snapshot_status=status)
    staged_parse = tdp_detail_staged_parse_comparison(snapshot, [member], quality)
    stage = tdp_detail_stage_digest_evidence(snapshot, staged_parse, retained, source)
    actual = _tdp_active_copy_byte_evidence({'commonEvidence': {
        'tdpDetailSourceReadDigest': source, 'tdpDetailStagedDigestComparison': stage}}, digest)
    if json.dumps(actual, sort_keys=True) != json.dumps(row['exportCopyByteEvidenceV1'], sort_keys=True):
        return 'tdp-copy-projection-mismatch'
    if counts is not None and tdp_invalid_line_copy_boundary(counts, actual) != row['invalidCompleteLineCopyBoundaryV1']:
        return 'tdp-invalid-line-copy-boundary-mismatch'
    return 'verified'


def verify_archive_integrity(report, zip_paths):
    from ai_log_reader import MAX_MEMBER, MAX_TOTAL

    checks, counts = defaultdict(list), Counter()
    for entry in report['archives']:
        sha = entry.get('zipSha256')
        if isinstance(sha, str) and re.fullmatch(r'[0-9a-f]{64}', sha):
            checks[sha] = [(None, None, sha)]
    problems = []
    verified_members = {}

    def verify(archive, _member, sha):
        infos = archive.infolist()
        if any(info.file_size > MAX_MEMBER for info in infos) or sum(info.file_size for info in infos) > MAX_TOTAL:
            return 'archive-integrity-byte-budget-exceeded'
        occurrences = Counter()
        for info in infos:
            name = info.filename
            occurrence = occurrences[name]
            occurrences[name] += 1
            size = 0
            state = None
            try:
                with archive.open(info) as stream:
                    while (raw := stream.read(65536)):
                        size += len(raw)
                        if size > info.file_size:
                            break
                if size != info.file_size:
                    state = 'archive-member-size-mismatch'
            except ZIP_READ_ERRORS:
                state = 'archive-member-read-or-crc-failure'
            if state is not None:
                problems.append(dict(archiveSha256=sha, file=name[:256], archiveEntryOccurrence=occurrence, state=state))
                return state
        verified_members[sha] = len(infos)
        return 'verified'

    stable = set()
    result = _verify_zip_checks(checks, counts, zip_paths, verify, 'no-audited-zip-inputs',
        'Outer ZIP members only; sequential reads check decompression, declared size and CRC. '
        'Stops at the first failure per ZIP; no nested integrity, log semantics or source completeness proof.',
        on_archive_verified=stable.add)
    result['membersInVerifiedZipInputs'] = sum(verified_members[sha] for sha in stable)
    result['firstMemberFailures'] = dict(examples=problems[:16], omitted=max(0, len(problems)-16))
    return result


_OPTIONAL_ZIP_CHECKS = (
    'prefix_deltas', 'prefix_sources', 'export_receipts', 'renderer_delivery',
    'export_checkpoints', 'mouse_samples', 'mouse_stages', 'tdp_copy_bytes',
)


def key_feedback_lane_input_alignment(lane_result, report, comparison):
    scope = 'Compares verified input ZIP SHA-256 values only; no cross-domain event or causal association.'
    if lane_result['state'] != 'verified' or lane_result.get('auditedZipInputs', {}).get('state') != 'verified':
        return dict(state='lane-inputs-not-verified', scope=scope)
    binding = comparison.get('comparisonInputBindingV1')
    if comparison['state'] not in ('verified', 'verified-incomplete') or not binding:
        return dict(state='comparison-inputs-not-verified', scope=scope)

    lane = [entry['zipSha256'] for entry in report['archives']]
    audio = [entry['sha256'] for entry in binding['orderedArchiveIdentities']]
    lane_counts, audio_counts = Counter(lane), Counter(audio)
    shared = lane_counts.keys() & audio_counts.keys()
    lane_only, audio_only = lane_counts.keys() - audio_counts.keys(), audio_counts.keys() - lane_counts.keys()
    different_counts = {sha for sha in shared if lane_counts[sha] != audio_counts[sha]}
    if lane_only or audio_only:
        state = 'different-archive-sets'
    elif different_counts:
        state = 'same-archives-different-copy-counts'
    else:
        state = 'same-ordered-inputs' if lane == audio else 'same-inputs-different-order'
    differences = sorted(lane_only | audio_only | different_counts)
    return dict(state=state, scope=scope, laneInputs=len(lane), comparisonInputs=len(audio),
                sharedArchiveIdentities=len(shared), laneOnlyArchiveIdentities=len(lane_only),
                comparisonOnlyArchiveIdentities=len(audio_only), sharedIdentitiesWithDifferentCopyCounts=len(different_counts),
                differences=[dict(sha256=sha, laneCopies=lane_counts[sha], comparisonCopies=audio_counts[sha])
                             for sha in differences[:16]], differencesOmitted=max(0, len(differences)-16))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--summary', type=Path, required=True)
    parser.add_argument('--report', type=Path, required=True)
    parser.add_argument('--zip', type=Path, action='append', default=[],
                        help='verify listed warning byte examples in explicitly supplied original ZIPs')
    parser.add_argument('--verify-prefix-deltas', action='store_true',
                        help='also check listed LF-prefix deltas and measured JSON counts against supplied longer ZIPs')
    parser.add_argument('--verify-prefix-sources', action='store_true',
                        help='also require the shorter source ZIP selected for each listed LF-prefix delta')
    parser.add_argument('--verify-export-receipts', action='store_true',
                        help='also recheck listed cross-archive export result witnesses in supplied ZIPs')
    parser.add_argument('--verify-renderer-delivery', action='store_true',
                        help='also recompute listed renderer diagnostic counter snapshots from supplied ZIPs')
    parser.add_argument('--verify-export-checkpoints', action='store_true',
                        help='also recompute listed pre-tar checkpoints from supplied ZIPs')
    parser.add_argument('--verify-mouse-samples', action='store_true',
                        help='also recompute listed Back+Y sample windows from supplied ZIPs')
    parser.add_argument('--verify-mouse-stages', action='store_true',
                        help='also recompute mouse shortcut stage coverage from supplied ZIPs')
    parser.add_argument('--verify-tdp-copy-bytes', action='store_true',
                        help='also recompute listed TDP copy-digest comparisons from supplied ZIPs')
    parser.add_argument('--verify-all-evidence', action='store_true',
                        help='require all audited ZIPs and run lane-report original-evidence checks')
    parser.add_argument('--key-feedback-comparison', type=Path, metavar='REPORT',
                        help='also verify a separate key-feedback comparison using --zip in comparison input order')
    args = parser.parse_args()
    if args.key_feedback_comparison is not None and len(args.zip) < 2:
        parser.error('--key-feedback-comparison requires at least two --zip inputs in comparison order')
    if args.verify_all_evidence:
        if not args.zip:
            parser.error('--verify-all-evidence requires --zip')
        for check in _OPTIONAL_ZIP_CHECKS:
            setattr(args, 'verify_' + check, True)
    if args.verify_mouse_stages and not args.zip:
        parser.error('--verify-mouse-stages requires --zip')
    if args.verify_tdp_copy_bytes and not args.zip:
        parser.error('--verify-tdp-copy-bytes requires --zip')
    if args.verify_mouse_samples and not args.zip:
        parser.error('--verify-mouse-samples requires --zip')
    if args.verify_export_checkpoints and not args.zip:
        parser.error('--verify-export-checkpoints requires --zip')
    if args.verify_renderer_delivery and not args.zip:
        parser.error('--verify-renderer-delivery requires --zip')
    if args.verify_export_receipts and not args.zip:
        parser.error('--verify-export-receipts requires --zip')
    if args.verify_prefix_sources and not args.verify_prefix_deltas:
        parser.error('--verify-prefix-sources requires --verify-prefix-deltas')
    if args.verify_prefix_deltas and not args.zip:
        parser.error('--verify-prefix-deltas requires --zip')
    try:
        summary_bytes, report_bytes = args.summary.read_bytes(), args.report.read_bytes()
        state = verify_decision_summary(summary_bytes, report_bytes, args.report.name)
    except OSError as exc:
        parser.error(str(exc))
    result = dict(state=state, scope='summary-to-report consistency; separate report count and optional ZIP checks',
                  laneInputBindingV1={label: dict(byteLength=len(raw), sha256=hashlib.sha256(raw).hexdigest())
                                      for label, raw in (('summary', summary_bytes), ('report', report_bytes))})
    report = None
    if state == 'verified':
        summary = evidence_json_loads(summary_bytes)
        report = evidence_json_loads(report_bytes)
        if args.verify_all_evidence or 'auditInputCounts' in report or 'inputCounts' in summary['laneAuditDecisionSummary']:
            result['reportLaneCounts'] = verify_report_lane_counts(report)
            if result['reportLaneCounts']['state'] != 'verified':
                result['state'] = 'report-lane-counts-incomplete-or-mismatch'
        else:
            result['reportLaneCounts'] = dict(state='not-declared-by-report')
    if result['state'] == 'verified' and args.zip:
        if args.verify_all_evidence:
            try:
                inputs = verify_audited_zip_inputs(report, args.zip)
            except (AttributeError, KeyError, TypeError):
                inputs = dict(state='incomplete-or-mismatch', countsByState={'invalid-audit-input-structure': 1})
            result['auditedZipInputs'] = inputs
            if inputs['state'] != 'verified':
                result['state'] = 'audited-zip-inputs-incomplete-or-mismatch'
            elif inputs.get('nativeBuildReplayV1',{}).get('state') == 'incomplete-or-mismatch':
                result['state'] = 'native-build-replay-incomplete-or-mismatch'
            if inputs['state'] == 'verified':
                integrity = verify_archive_integrity(report, args.zip)
                result['archiveIntegrity'] = integrity
                if integrity['state'] != 'verified':
                    result['state'] = 'archive-integrity-incomplete-or-mismatch'
            else:
                result['archiveIntegrity'] = dict(state='not-run-inputs-unverified')
        try:
            witness = verify_warning_locations(summary, report, args.zip, check_unlisted=args.verify_all_evidence)
        except (AttributeError, KeyError, TypeError):
            witness = dict(state='incomplete-or-mismatch', countsByState={'invalid-warning-evidence-structure': 1})
        result['warningWitnesses'] = witness
        if result['state'] == 'verified' and witness['state'] == 'incomplete-or-mismatch':
            result['state'] = 'warning-witnesses-incomplete-or-mismatch'
        if args.verify_all_evidence:
            try:
                omissions = verify_warning_group_omissions(report, args.zip)
            except (AttributeError, KeyError, TypeError):
                omissions = dict(state='incomplete-or-mismatch', countsByState={'invalid-warning-evidence-structure': 1})
            result['warningGroupOmissions'] = omissions
            if result['state'] == 'verified' and omissions['state'] != 'verified':
                result['state'] = 'warning-group-omissions-incomplete-or-mismatch'
        if args.verify_prefix_deltas:
            try:
                prefix = verify_prefix_locations(summary, args.zip)
            except (AttributeError, KeyError, TypeError):
                prefix = dict(state='incomplete-or-mismatch', countsByState={'invalid-prefix-evidence-structure': 1})
            result['prefixDeltaWitnesses'] = prefix
            if (result['state'] == 'verified' and prefix['state'] not in ('verified', 'no-listed-prefix-deltas') and
                    not (args.verify_all_evidence and prefix['state'] == 'coverage-not-in-summary')):
                result['state'] = 'prefix-delta-witnesses-incomplete-or-mismatch'
        if args.verify_prefix_sources:
            try:
                sources = verify_prefix_sources(summary, report, args.zip)
            except (AttributeError, KeyError, TypeError):
                sources = dict(state='incomplete-or-mismatch', countsByState={'invalid-prefix-source-structure': 1})
            result['prefixSourceWitnesses'] = sources
            if (result['state'] == 'verified' and sources['state'] not in ('verified', 'no-listed-prefix-deltas') and
                    not (args.verify_all_evidence and sources['state'] == 'coverage-not-in-summary')):
                result['state'] = 'prefix-source-witnesses-incomplete-or-mismatch'
        diagnostic_inputs = summary
        if args.verify_all_evidence:
            try:
                diagnostic_inputs = _full_report_diagnostic_inputs(summary, report)
            except (AttributeError, KeyError, TypeError):
                diagnostic_inputs = None
        if args.verify_export_receipts:
            try:
                exports = verify_export_receipts(diagnostic_inputs, report, args.zip)
                if args.verify_all_evidence and ('crossArchiveOrdinaryExports' in report or
                        type(report.get('ordinaryExportProjectionVersion')) is int and report['ordinaryExportProjectionVersion'] in range(1, 12)):
                    coverage = verify_native_export_terminal_coverage(report, args.zip)
                    exports['nativeTerminalCoverage'] = coverage
                    if coverage['state'] == 'incomplete-or-mismatch':
                        exports['state'] = 'incomplete-or-mismatch'
            except (AttributeError, KeyError, TypeError, ValueError):
                exports = dict(state='incomplete-or-mismatch', countsByState={'invalid-export-evidence-structure': 1})
            result['exportReceiptWitnesses'] = exports
            if result['state'] == 'verified' and exports['state'] not in ('verified', 'no-listed-export-receipts'):
                result['state'] = 'export-receipt-witnesses-incomplete-or-mismatch'
        if args.verify_renderer_delivery:
            try:
                renderer = verify_renderer_delivery(diagnostic_inputs, args.zip, check_unlisted=args.verify_all_evidence)
            except (AttributeError, KeyError, TypeError):
                renderer = dict(state='incomplete-or-mismatch', countsByState={'invalid-renderer-delivery-structure': 1})
            result['rendererDeliveryWitnesses'] = renderer
            if result['state'] == 'verified' and renderer['state'] not in ('verified', 'no-listed-renderer-delivery-snapshots'):
                result['state'] = 'renderer-delivery-witnesses-incomplete-or-mismatch'
        if args.verify_export_checkpoints:
            try:
                checkpoints = verify_export_checkpoints(diagnostic_inputs, args.zip, check_unlisted=args.verify_all_evidence,
                                                       report=report if args.verify_all_evidence else None)
            except (AttributeError, KeyError, TypeError):
                checkpoints = dict(state='incomplete-or-mismatch', countsByState={'invalid-export-checkpoint-structure': 1})
            result['exportCheckpointWitnesses'] = checkpoints
            if result['state'] == 'verified' and checkpoints['state'] not in ('verified', 'no-listed-export-checkpoints'):
                result['state'] = 'export-checkpoint-witnesses-incomplete-or-mismatch'
        if args.verify_mouse_samples:
            try:
                samples = verify_mouse_samples(diagnostic_inputs, args.zip, check_unlisted=args.verify_all_evidence)
            except (AttributeError, KeyError, TypeError):
                samples = dict(state='incomplete-or-mismatch', countsByState={'invalid-mouse-sample-structure': 1})
            result['mouseSampleWitnesses'] = samples
            if result['state'] == 'verified' and samples['state'] not in ('verified', 'no-listed-mouse-sample-members'):
                result['state'] = 'mouse-sample-witnesses-incomplete-or-mismatch'
        if args.verify_mouse_stages:
            try:
                stages = verify_mouse_stages(diagnostic_inputs, args.zip, check_unlisted_route=args.verify_all_evidence,
                                             check_unlisted_stages=args.verify_all_evidence)
            except (AttributeError, KeyError, TypeError):
                stages = dict(state='incomplete-or-mismatch', countsByState={'invalid-mouse-stage-structure': 1})
            result['mouseStageWitnesses'] = stages
            if result['state'] == 'verified' and stages['state'] not in ('verified', 'no-listed-mouse-stage-coverage'):
                result['state'] = 'mouse-stage-witnesses-incomplete-or-mismatch'
        if args.verify_tdp_copy_bytes:
            try:
                tdp_copy = verify_tdp_copy_byte_evidence(summary, args.zip)
            except (AttributeError, KeyError, TypeError):
                tdp_copy = dict(state='incomplete-or-mismatch', countsByState={'invalid-tdp-copy-structure': 1})
            result['tdpCopyByteWitnesses'] = tdp_copy
            if result['state'] == 'verified' and tdp_copy['state'] not in ('verified', 'no-listed-tdp-copy-evidence'):
                result['state'] = 'tdp-copy-witnesses-incomplete-or-mismatch'
        if args.verify_all_evidence:
            try:
                guide = verify_win5_guide_slot_encoding(report, args.zip)
            except (AttributeError, KeyError, TypeError, ValueError):
                guide = dict(state='incomplete-or-mismatch', countsByState={'invalid-guide-structure': 1})
            result['win5GuideSlotEncodingWitnesses'] = guide
            if result['state'] == 'verified' and guide['state'] == 'incomplete-or-mismatch':
                result['state'] = 'win5-guide-slot-encoding-incomplete-or-mismatch'
            try:
                control_order = verify_native_control_field_order_encoding(report, args.zip)
            except (AttributeError, KeyError, TypeError, ValueError):
                control_order = dict(state='incomplete-or-mismatch', countsByState={'invalid-control-order-structure': 1})
            result['nativeControlFieldOrderEncodingWitnesses'] = control_order
            if result['state'] == 'verified' and control_order['state'] == 'incomplete-or-mismatch':
                result['state'] = 'native-control-field-order-encoding-incomplete-or-mismatch'
            try:
                common_hid = verify_common_hid_read_scope_encoding(report, args.zip)
            except (AttributeError, KeyError, TypeError, ValueError):
                common_hid = dict(state='incomplete-or-mismatch', countsByState={'invalid-common-hid-structure': 1})
            result['commonHidReadScopeEncodingWitnesses'] = common_hid
            if result['state'] == 'verified' and common_hid['state'] == 'incomplete-or-mismatch':
                result['state'] = 'common-hid-read-scope-encoding-incomplete-or-mismatch'
            try:
                menu_source = verify_win5_menu_source_lane(report, args.zip)
            except (AttributeError, KeyError, TypeError, ValueError):
                menu_source = dict(state='incomplete-or-mismatch', countsByState={'invalid-win5-menu-source-structure': 1})
            result['win5MenuSourceLaneWitnesses'] = menu_source
            if result['state'] == 'verified' and menu_source['state'] == 'incomplete-or-mismatch':
                result['state'] = 'win5-menu-source-lane-incomplete-or-mismatch'
            try:
                monitor = verify_monitor_inventory_failure_encoding(report, args.zip)
            except (AttributeError, KeyError, TypeError, ValueError):
                monitor = dict(state='incomplete-or-mismatch', countsByState={'invalid-monitor-inventory-structure': 1})
            result['monitorInventoryFailureEncodingWitnesses'] = monitor
            try:
                monitor_flags = verify_monitor_inventory_fallback_flags_encoding(report, args.zip)
            except (AttributeError, KeyError, TypeError, ValueError):
                monitor_flags = dict(state='incomplete-or-mismatch', countsByState={'invalid-monitor-fallback-flags-structure': 1})
            result['monitorInventoryFallbackFlagsEncodingWitnesses'] = monitor_flags
            if result['state'] == 'verified' and monitor_flags['state'] == 'incomplete-or-mismatch':
                result['state'] = 'monitor-inventory-fallback-flags-incomplete-or-mismatch'
            try:
                sleep_idle = verify_sleep_device_tree_idle_encoding(report, args.zip)
            except (AttributeError, KeyError, TypeError, ValueError):
                sleep_idle = dict(state='incomplete-or-mismatch', countsByState={'invalid-sleep-device-tree-structure': 1})
            result['sleepDeviceTreeIdleEncodingWitnesses'] = sleep_idle
            if result['state'] == 'verified' and sleep_idle['state'] == 'incomplete-or-mismatch':
                result['state'] = 'sleep-device-tree-idle-encoding-incomplete-or-mismatch'
            result['gamepadUiGateSnapshotWitnesses'] = verify_gamepad_ui_gate_snapshots(report, args.zip)
            result['uiActionLinkWitnesses'] = verify_ui_action_links(report, args.zip)
            result['gamepadFallbackEdgeWitnesses'] = verify_gamepad_fallback_edges(report, args.zip)
            if result['state'] == 'verified' and result['gamepadFallbackEdgeWitnesses']['state'] == 'incomplete-or-mismatch':
                result['state'] = 'gamepad-fallback-edge-incomplete-or-mismatch'
            result['activeNativeIpcFailureWitnesses'] = verify_active_native_ipc_failures(report, args.zip)
            result['nativeBusRateWindowWitnesses'] = verify_native_bus_rate_windows(report, args.zip)
            result['foregroundWaitLaneWitnesses'] = verify_foreground_wait_lanes(report, args.zip)
            result['fanKeepaliveLeaseBoundaryWitnesses'] = verify_fan_keepalive_lease_boundaries(report, args.zip)
            try:
                fan_acl = verify_fan_acl_refusals(report, args.zip)
            except (AttributeError, KeyError, TypeError, ValueError, RecursionError):
                fan_acl = dict(state='incomplete-or-mismatch', countsByState={'invalid-fan-acl-structure': 1})
            result['fanAclRefusalWitnesses'] = fan_acl
            try:
                fan_windows = verify_fan_heartbeat_failure_windows(report, args.zip)
            except (AttributeError, KeyError, TypeError, ValueError, RecursionError):
                fan_windows = dict(state='incomplete-or-mismatch', countsByState={'invalid-fan-window-structure': 1})
            try:
                steam_qam = verify_steam_shortcut_qam_refusals(report, args.zip)
            except (AttributeError, KeyError, TypeError, ValueError, RecursionError):
                steam_qam = dict(state='incomplete-or-mismatch', countsByState={'invalid-steam-qam-structure': 1})
            if result['state'] == 'verified' and steam_qam['state'] == 'incomplete-or-mismatch':
                result['state'] = 'steam-shortcut-qam-incomplete-or-mismatch'
            result['steamShortcutQamRefusalWitnesses'] = steam_qam
            try:
                native_source = verify_native_source_discovery(report, args.zip)
            except (AttributeError, KeyError, TypeError, ValueError, RecursionError):
                native_source = dict(state='incomplete-or-mismatch', countsByState={'invalid-native-source-structure': 1})
            if result['state'] == 'verified' and native_source['state'] == 'incomplete-or-mismatch':
                result['state'] = 'native-source-discovery-incomplete-or-mismatch'
            result['nativeSourceDiscoveryWitnesses'] = native_source
            result['fanHeartbeatFailureWindowWitnesses'] = fan_windows
            try:
                fan_keepalive = verify_fan_keepalive_success_scope(report, args.zip)
            except (AttributeError, KeyError, TypeError, ValueError, RecursionError):
                fan_keepalive = dict(state='incomplete-or-mismatch', countsByState={'invalid-fan-keepalive-structure': 1})
            if result['state'] == 'verified' and fan_keepalive['state'] == 'incomplete-or-mismatch':
                result['state'] = 'fan-keepalive-success-scope-incomplete-or-mismatch'
            result['fanKeepaliveSuccessScopeWitnesses'] = fan_keepalive
            try:
                mouse_requests = verify_mouse_pending_requests(report, args.zip)
            except (AttributeError, KeyError, TypeError, ValueError, RecursionError):
                mouse_requests = dict(state='incomplete-or-mismatch', countsByState={'invalid-mouse-request-structure': 1})
            if result['state'] == 'verified' and mouse_requests['state'] == 'incomplete-or-mismatch':
                result['state'] = 'mouse-pending-request-incomplete-or-mismatch'
            result['mousePendingRequestWitnesses'] = mouse_requests
            try:
                capture_writers = verify_input_capture_sample_writers(report, args.zip)
            except (AttributeError, KeyError, TypeError, ValueError, RecursionError):
                capture_writers = dict(state='incomplete-or-mismatch', countsByState={'invalid-input-capture-structure': 1})
            if result['state'] == 'verified' and capture_writers['state'] == 'incomplete-or-mismatch':
                result['state'] = 'input-capture-writer-incomplete-or-mismatch'
            result['inputCaptureSampleWriterWitnesses'] = capture_writers
            if result['state'] == 'verified' and fan_windows['state'] == 'incomplete-or-mismatch':
                result['state'] = 'fan-heartbeat-failure-window-incomplete-or-mismatch'
            if result['state'] == 'verified' and fan_acl['state'] == 'incomplete-or-mismatch':
                result['state'] = 'fan-acl-refusal-incomplete-or-mismatch'
            if result['state'] == 'verified' and monitor['state'] == 'incomplete-or-mismatch':
                result['state'] = 'monitor-inventory-failure-encoding-incomplete-or-mismatch'
            try:
                tdp_counts = verify_tdp_member_parse_counts(report, args.zip)
            except (AttributeError, KeyError, TypeError):
                tdp_counts = dict(state='incomplete-or-mismatch', countsByState={'invalid-tdp-member-parse-structure': 1})
            prefix_version = report.get('prefixDecisionProjectionVersion')
            member_version = report.get('tdpMemberParseCoverageVersion')
            if (tdp_counts['state'] == 'verified' and result['reportLaneCounts']['state'] == 'verified'
                    and type(prefix_version) is int and prefix_version in (1, 2, 3, 4, 5)
                    and type(member_version) is int and member_version in (1, 2, 3)
                    and 'tdpDetailDecisionSummary' in summary):
                tdp_counts['activeArchiveProjectionVerified'] = True
            result['tdpMemberParseCountWitnesses'] = tdp_counts
            if result['state'] == 'verified' and tdp_counts['state'] == 'incomplete-or-mismatch':
                result['state'] = 'tdp-member-parse-count-witnesses-incomplete-or-mismatch'
            try:
                game_link = verify_steam_game_link(diagnostic_inputs, args.zip, check_unlisted=True)
            except (AttributeError, KeyError, TypeError):
                game_link = dict(state='incomplete-or-mismatch', countsByState={'invalid-game-link-structure': 1})
            result['steamGameLinkWitnesses'] = game_link
            if result['state'] == 'verified' and game_link['state'] == 'incomplete-or-mismatch':
                result['state'] = 'steam-game-link-witnesses-incomplete-or-mismatch'
            findings = verify_lane_finding_locations(report, args.zip)
            result['laneFindingWitnesses'] = findings
            if result['state'] == 'verified' and findings['state'] == 'incomplete-or-mismatch':
                result['state'] = 'lane-finding-witnesses-incomplete-or-mismatch'
            try:
                probe = verify_overlay_probe_locations(report, args.zip)
            except (AttributeError, KeyError, TypeError):
                probe = dict(state='incomplete-or-mismatch', countsByState={'invalid-overlay-probe-structure': 1})
            result['overlayProbeByteWitnesses'] = probe
            if result['state'] == 'verified' and probe['state'] == 'incomplete-or-mismatch':
                result['state'] = 'overlay-probe-byte-witnesses-incomplete-or-mismatch'
            try:
                switches = verify_virtual_switch_requests(report, args.zip)
            except (AttributeError, KeyError, TypeError):
                switches = dict(state='incomplete-or-mismatch', countsByState={'invalid-virtual-switch-structure': 1})
            result['virtualSwitchRequestWitnesses'] = switches
            if result['state'] == 'verified' and switches['state'] == 'incomplete-or-mismatch':
                result['state'] = 'virtual-switch-requests-incomplete-or-mismatch'
            try:
                veto_copies = verify_controller_veto_copies(report, args.zip)
            except (AttributeError, KeyError, TypeError, ValueError):
                veto_copies = dict(state='incomplete-or-mismatch', countsByState={'invalid-controller-veto-structure': 1})
            result['controllerVetoCopyWitnesses'] = veto_copies
            if result['state'] == 'verified' and veto_copies['state'] == 'incomplete-or-mismatch':
                result['state'] = 'controller-veto-copies-incomplete-or-mismatch'
            try:
                monitor_writer = verify_monitor_writer(report,args.zip)
            except (AttributeError, KeyError, TypeError, ValueError):
                monitor_writer = dict(state='incomplete-or-mismatch',countsByState={'invalid-monitor-writer-structure':1})
            if monitor_writer['state'] != 'not-versioned':
                if monitor_writer['state'] == 'verified':
                    monitor_writer['replayVersion'] = report['monitorWriterReplayVersion']
                result['monitorWriterWitnesses'] = monitor_writer
                if result['state'] == 'verified' and monitor_writer['state'] == 'incomplete-or-mismatch':
                    result['state'] = 'monitor-writer-incomplete-or-mismatch'
            try:
                streams = verify_neptune_streams(report,args.zip)
            except (AttributeError, KeyError, TypeError, ValueError):
                streams = dict(state='incomplete-or-mismatch',countsByState={'invalid-neptune-structure':1})
            if streams['state'] != 'not-versioned':
                if streams['state'] == 'verified':
                    streams['replayVersion'] = report['neptuneStreamReplayVersion']
                result['neptuneStreams'] = streams
                if result['state'] == 'verified' and streams['state'] == 'incomplete-or-mismatch':
                    result['state'] = 'neptune-stream-incomplete-or-mismatch'
            try:
                samples = verify_periodic_sample_counts(report,args.zip)
            except (AttributeError, KeyError, TypeError, ValueError):
                samples = dict(state='incomplete-or-mismatch',countsByState={'invalid-sample-structure':1})
            if samples['state'] != 'not-versioned':
                result['periodicSampleCounts'] = samples
                if result['state'] == 'verified' and samples['state'] == 'incomplete-or-mismatch':
                    result['state'] = 'periodic-sample-incomplete-or-mismatch'
            try:
                birth = verify_stream_birth(report,args.zip)
            except (AttributeError, KeyError, TypeError, ValueError):
                birth = dict(state='incomplete-or-mismatch',countsByState={'invalid-stream-birth-structure':1})
            if birth['state'] != 'not-versioned':
                result['streamBirthWitnesses'] = birth
                if result['state'] == 'verified' and birth['state'] == 'incomplete-or-mismatch':
                    result['state'] = 'stream-birth-incomplete-or-mismatch'
            try:
                overlap = verify_tdp_malformed_overlap(summary, args.zip)
            except (AttributeError, KeyError, TypeError):
                overlap = dict(state='incomplete-or-mismatch', countsByState={'invalid-tdp-overlap-structure': 1})
            result['tdpMalformedOverlapWitnesses'] = overlap
            if result['state'] == 'verified' and overlap['state'] not in ('verified', 'no-listed-tdp-overlap-pairs'):
                result['state'] = 'tdp-overlap-witnesses-incomplete-or-mismatch'
    if args.verify_all_evidence:
        result['originalEvidenceCheckStates'] = {key: view['state'] for key, view in result.items()
                                                if key != 'reportLaneCounts' and isinstance(view, dict) and 'state' in view}
        result['originalEvidenceScope'] = ('Supported checks of listed evidence, plus root JSONL warning, Steam link and mouse route omission scans for '
                                           'all report inputs. No-listed and coverage-not-in-summary are not evidence verification.')
    comparison_ok = True
    if args.key_feedback_comparison is not None:
        from ai_log_reader import verify_key_feedback_comparison

        comparison = verify_key_feedback_comparison(args.zip, args.key_feedback_comparison)
        result['keyFeedbackComparisonVerification'] = comparison
        result['keyFeedbackLaneInputAlignmentV1'] = key_feedback_lane_input_alignment(result, report, comparison)
        comparison_ok = comparison['state'] == 'verified'
    print(json.dumps(result))
    return 0 if result['state'] == 'verified' and comparison_ok else 1


if __name__ == '__main__':
    raise SystemExit(main())
