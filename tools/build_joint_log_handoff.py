"""Build a compact AI handoff, optionally replaying focus drains from verified ZIPs."""
import argparse
import hashlib
import json
from pathlib import Path

from ai_log_reader import evidence_json_loads
from audit_focus_export_drain import audit as audit_focus_export_drain
from verify_log_decision_summary import gamepad_ui_gate_delta


def select(row, fields):
    return {key: row[key] for key in fields if key in row}


def lf_suffix_handoff(suffix):
    delta = select(suffix, ('prefixMemberSha256', 'largerMemberSha256', 'largerArchiveSha256',
        'member', 'appendedByteOffset', 'firstAppendedMemberLine', 'appendedBytes', 'measurementState'))
    if suffix['measurementState'] == 'measured':
        delta.update(select(suffix, ('parseState', 'completeLines', 'validObjectRows', 'blankLines',
            'rejectedLinesByKind', 'unterminatedTailBytes', 'nativeEventVolumeV1')))
    else:
        delta['parseState'] = 'not-directly-measured'
    return delta


def prefix_delta_handoff(lane, verifier):
    view = {}
    for name, key in (('shorterSourceCheck', 'prefixSourceWitnesses'), ('longerDeltaCheck', 'prefixDeltaWitnesses')):
        check = verifier.get(key, {})
        view[name] = dict(state=check.get('state', 'not-run'))
        if view[name]['state'] in ('verified', 'no-listed-prefix-deltas'):
            view[name].update(select(check, ('countsByState', 'scope')))
    states = {check['state'] for check in view.values()}
    coverage = lane.get('prefixCheckCoverage')
    if coverage is None or states not in ({'verified'}, {'no-listed-prefix-deltas'}):
        return view
    view['reportedCoverageScope'] = coverage.get('scope')
    view['domains'] = {}
    for name, source in coverage['checks'].items():
        row = select(source, ('state', 'nearestLfDeltasListed', 'nearestLfDeltasOmitted'))
        if states == {'verified'} and source['state'] == 'ran':
            row['nearestLfDeltaParse'] = [lf_suffix_handoff(delta) for delta in source['nearestLfDeltaParse']]
        view['domains'][name] = row
    source_check = verifier['prefixSourceWitnesses']
    if states == {'verified'} and 'sourceLocatorsV1' in source_check:
        view['shorterSourceBindingState'] = attach_prefix_sources(view['domains'], source_check['sourceLocatorsV1'])
    return view


def attach_prefix_sources(domains, locators):
    deltas = [(domain, index, delta) for domain, row in domains.items()
              for index, delta in enumerate(row.get('nearestLfDeltaParse', ()))]
    if not isinstance(locators, list) or len(locators) != len(deltas):
        return 'mismatch'
    for (domain, index, delta), locator in zip(deltas, locators):
        if not isinstance(locator, dict):
            return 'mismatch'
        expected = dict(domain=domain, deltaIndex=index, longerArchiveSha256=delta['largerArchiveSha256'],
                        longerMemberSha256=delta['largerMemberSha256'], member=delta['member'], archiveEntryOccurrence=0,
                        memberBytes=delta['appendedByteOffset'], memberSha256=delta['prefixMemberSha256'],
                        completeLines=delta['firstAppendedMemberLine'] - 1)
        sha = locator.get('archiveSha256')
        if (json.dumps(select(locator, expected), sort_keys=True) != json.dumps(expected, sort_keys=True) or
                not isinstance(sha, str) or len(sha) != 64 or any(c not in '0123456789abcdef' for c in sha) or
                sha == expected['longerArchiveSha256']):
            return 'mismatch'
    for (_, _, delta), locator in zip(deltas, locators):
        delta['shorterSource'] = select(locator, ('archiveSha256', 'member', 'archiveEntryOccurrence',
                                                 'memberBytes', 'memberSha256', 'completeLines'))
    return 'verified'


def cold_return_blocker_handoff(overlap, version):
    view = select(overlap, ('check', 'indexedBlockingFinalRows', 'indexedRequestsByColdPatternAndFinalState',
                            'examples', 'scope'))
    gate = overlap.get('targetGateOverlapV1')
    if version >= 46 and gate is not None:
        fields = ('rowsByObservation', 'indexedRequestsByObservation',
                  'indexedRequestsWithoutJoinedTargetGateRows', 'examplesOmitted', 'scope')
        example_fields = ('powerGeneration', 'requestId', 'localFinalState', 'retainedColdPattern',
                          'firstBlockedFinal', 'retainedTargetGateByObservation')
        if version >= 47:
            fields += ('representativePairsByByteOrder', 'byteOrderScope')
            example_fields += ('representativeByteOrderByObservation',)
        if version >= 48:
            fields += ('retainedObservationExtentsByByteOrder', 'extentOrderScope')
            example_fields += ('retainedExtentByteOrderByObservation',)
        view['targetGateOverlapV1'] = select(gate, fields)
        if 'examples' in gate:
            view['targetGateOverlapV1']['examples'] = [select(row, example_fields) for row in gate['examples']]
    return view


def virtual_switch_handoff(lane, verifier):
    check = verifier.get('virtualSwitchRequestWitnesses', {})
    view = dict(verificationState=check.get('state', 'not-run'))
    if view['verificationState'] != 'verified':
        return view
    view.update(select(check, ('scope', 'countsByState', 'decisionProjectionVersion')))
    version = check.get('decisionProjectionVersion')
    if type(version) is not int or version < 4:
        return dict(view, coverageState='decision-projection-not-attested')
    view.update(coverageState='retained-evidence-only', inputsOmitted=lane['inputsOmitted'], inputs=[])
    for item in lane['inputs']:
        coverage = item.get('virtualSwitchRequestCoverageV1')
        outcomes = item.get('virtualSwitchRequestOutcomesV1')
        if coverage is None and outcomes is None:
            continue
        row = select(item, ('inputIndex', 'archiveSha256'))
        if coverage is not None:
            row['coverage'] = select(coverage, ('state', 'gaps', 'rootMembers', 'parsedMembers', 'invalidRows',
                'indexedRequestKeys', 'observation', 'verificationPending', 'unkeyedFinals', 'scope'))
        if outcomes is not None:
            row['outcomes'] = select(outcomes, ('indexedRequestsByState', 'examplesOmitted',
                'rowsWithoutCompleteRequestKey', 'rowsBeyondRequestLimit', 'scope'))
            fields = ('powerGeneration', 'requestId', 'state', 'finalRowsByStage',
                      'qualifiedLocalFinalPattern', 'qualifiedFinalEffectReports')
            if version >= 23 and 'disabledFinalCleanupCoverage' in outcomes:
                coverage_fields = ('byStage', 'scope')
                if version >= 24:
                    coverage_fields += ('examplesByStageAndState', 'exampleScope')
                row['outcomes']['disabledFinalCleanupCoverage'] = select(
                    outcomes['disabledFinalCleanupCoverage'], coverage_fields)
                fields += ('disabledFinalCleanupRows',)
            if version >= 25:
                row['outcomes'].update(select(outcomes, ('disabledFinalCleanupCheckIndexScope',)))
                fields += ('disabledFinalCleanupChecks',)
            if version >= 40 and 'coldReturnCachedBlockerOverlapV1' in outcomes:
                row['outcomes']['coldReturnCachedBlockerOverlapV1'] = cold_return_blocker_handoff(
                    outcomes['coldReturnCachedBlockerOverlapV1'], version)
            row['outcomes']['examples'] = [select(example, fields) for example in outcomes['examples']]
        view['inputs'].append(row)
    view['shownInputsWithoutProjection'] = len(lane['inputs']) - len(view['inputs'])
    # Each projection was added to ZIP replay at a different report version.
    cross_archive = {field: lane[field] for minimum, field in (
        (10, 'virtualSwitchFinalCopyCohortV1'),
        (35, 'coldReturnIndexedRowCopyCohortV1'),
        (38, 'coldReturnCopyStageCoverageV1'),
        (39, 'coldReturnExportWriterCoverageV1'),
    ) if version >= minimum and field in lane}
    if cross_archive:
        view['crossArchive'] = cross_archive
    return view


def steam_observation_tick(row):
    tick = row.get('observedAtTick')
    if isinstance(tick, str) and 0 < len(tick) <= 20 and tick.isascii() and tick.isdecimal():
        value = int(tick)
        if value < (1 << 64):
            return value
    return None


def steam_publication_receipt_timing(publication, receipt):
    if publication is None or receipt.get('state') != 'retained-timed-state-receipt':
        return None
    published, explicit = map(steam_observation_tick, (publication, receipt))
    if published is None or explicit is None or explicit > published:
        return None
    return dict(state='same-observation-tick' if published == explicit else 'publication-has-later-observation-tick',
                publicationMinusExplicitReceiptMs=str(published - explicit))


_STEAM_RECEIPT_LOCATOR = ('file', 'archiveEntryOccurrence', 'line', 'byteOffset', 'byteLength',
                          'rawLineSha256', 'observedAtTick')


def steam_lifecycle_receipt_labels(members):
    labels = {}
    for member in members:
        for group in member.get('bindingLifecycleCoverageV1', {}).get('groups', ()):
            for row in group.get('orderedRows', ()):
                ref = dict(row, file=member['file'], archiveEntryOccurrence=member['archiveEntryOccurrence'])
                if row.get('state') in ('linked', 'transport-unavailable', 'game-exited') and all(
                        key in ref and ref[key] is not None for key in _STEAM_RECEIPT_LOCATOR):
                    key = tuple(ref[field] for field in _STEAM_RECEIPT_LOCATOR)
                    labels.setdefault(key, set()).add(row['state'])
    return {key: next(iter(states)) for key, states in labels.items() if len(states) == 1}


def steam_prior_linked_receipt(receipt, members=()):
    index = receipt.get('timedRowIndexV1')
    latest = receipt.get('witnesses', ())
    tick = steam_observation_tick(receipt)
    if (index is None or tick is None or receipt.get('state') != 'retained-timed-state-receipt' or
            len(latest) != 1 or latest[0].get('state') not in (
                'waiting-for-original-game-instance', 'client-bound-game-instance-not-bound')):
        return None
    timed_rows = [(value, row) for row in index['rows'] if (value := steam_observation_tick(row)) is not None]
    candidates = [(value, row) for value, row in timed_rows if value < tick and row.get('state') == 'reported-linked']
    if not candidates:
        return None
    earlier = max(value for value, _ in candidates)
    at_tick = [row for value, row in candidates if value == earlier]
    locator = ('file', 'archiveEntryOccurrence', 'line', 'byteOffset', 'byteLength', 'rawLineSha256', 'state')
    between = [row for value, row in sorted(timed_rows, key=lambda pair: pair[0]) if earlier < value < tick]
    by_state = {}
    for row in between:
        state = row.get('state', 'not-projected')
        by_state[state] = by_state.get(state, 0) + 1
    examples = [select(row, (*locator, 'observedAtTick')) for row in between[:4]]
    if examples:
        labels = steam_lifecycle_receipt_labels(members)
        for example in examples:
            label = labels.get(tuple(example.get(key) for key in _STEAM_RECEIPT_LOCATOR))
            if label is not None:
                example['reportedLifecycleState'] = label
    intervening = dict(indexedRows=len(between), indexedRowsByState=by_state, examples=examples,
        examplesOmitted=max(0, len(between) - 4))
    return dict(state='indexed-linked-before-latest-explicit-waiting-or-not-bound',
                priorLinkedWitness=select(at_tick[0], (*locator, 'observedAtTick')),
                indexedLinkedRowsAtPriorTick=len(at_tick), latestExplicitWitness=select(latest[0], locator),
                latestExplicitObservedAtTick=receipt['observedAtTick'], observationGapMs=str(tick - earlier),
                interveningIndexedReceiptsV1=intervening,
                timedIndexCoverage=select(index, ('rowsOmitted', 'exportWriterRowsWithoutIndex')))


def steam_game_link_handoff(lane, verifier):
    check = verifier.get('steamGameLinkWitnesses', {})
    view = dict(verificationState=check.get('state', 'not-run'))
    if view['verificationState'] != 'verified':
        return view
    view.update(select(check, ('countsByState', 'scope')))
    view.update(inputsOmitted=lane['inputsOmitted'], inputs=[])
    stage_by_sha = {example['archiveSha256']: example['bindingStageAvailability']
                    for example in check.get('publicationViewsV1', {}).get('examples', ())
                    if 'bindingStageAvailability' in example}
    if 'publicationViewsV1' in check and verifier.get('reportLaneCounts', {}).get('state') == 'verified':
        for source_key, output_key in (
                ('steamGameLinkTimedStateReceiptCopiesV1', 'timedStateReceiptCopiesV1'),
                ('steamGameLinkCrossArchiveObservationsV1', 'crossArchiveObservationsV1')):
            if source_key in lane and lane[source_key] is not None:
                view[output_key] = lane[source_key]
    for item in lane['inputs']:
        source = item.get('steamGameLinkEvidence')
        if source is None:
            continue
        row = select(item, ('inputIndex', 'archiveSha256'))
        row.update(select(source, ('rowsByWriter', 'latestObservedPublicationV1', 'bindingStateCensusV1', 'scope')))
        if (stages := source.get('bindingStageCoverageV1')) is not None:
            row['bindingStageCoverageV1'] = select(stages, ('rowCountsByClassification', 'byStage', 'scope'))
        if (availability := stage_by_sha.get(row.get('archiveSha256'))) is not None:
            row['bindingStageAvailabilityV1'] = select(availability, ('state', 'exportWriterRows',
                'rowsByClassification', 'missingStageRowsByDetailMarker', 'latestQualifiedStage',
                'latestQualifiedStageBeforeExport'))
        if (receipt := source.get('latestObservedStateReceiptV1')) is not None:
            row['latestObservedStateReceiptV1'] = {key: value for key, value in receipt.items() if key != 'timedRowIndexV1'}
            timing = steam_publication_receipt_timing(source.get('latestObservedPublicationV1'), receipt)
            if timing is not None:
                row['publicationReceiptTimingV1'] = timing
            if (prior := steam_prior_linked_receipt(receipt, source.get('members', ()))) is not None:
                row['priorLinkedReceiptV1'] = prior
        if (startup := source.get('startupNoGameStageCoverageV1')) is not None:
            row['startupNoGameStageCoverageV1'] = select(startup, ('byRelation', 'scope'))
        view['inputs'].append(row)
    view['shownInputsWithoutProjection'] = len(lane['inputs']) - len(view['inputs'])
    return view


def gamepad_ui_gate_handoff(lane, verifier):
    check = verifier.get('gamepadUiGateSnapshotWitnesses', {})
    sources = check.get('snapshotsByArchiveSha256', {})
    inputs = lane['inputs']
    snapshots, comparisons = [], []
    for item in inputs:
        sha = item.get('archiveSha256')
        if sha in sources:
            snapshots.append(dict(select(item, ('inputIndex', 'archiveSha256')), **sources[sha]))
    for earlier, later in zip(inputs, inputs[1:]):
        a, b = earlier.get('archiveSha256'), later.get('archiveSha256')
        if a != b and a in sources and b in sources:
            delta = gamepad_ui_gate_delta(sources[a], sources[b])
            if delta is not None:
                comparisons.append(dict(earlierArchiveSha256=a, laterArchiveSha256=b, **delta))
    return dict(state=check.get('state', 'not-run'), snapshots=snapshots, adjacentInputComparisons=comparisons,
                scope='Only adjacent displayed inputs, with matching manifest and receipt, same reported process, '
                      'consecutive export ordinals and increasing start ticks. No precise sampling interval, press, '
                      'continuous detail-gate coverage, or input delivery is inferred.')


def archive_coverage_handoff(lane, verifier):
    identity = verifier.get('auditedZipInputs', {})
    integrity = verifier.get('archiveIntegrity', {})
    report = verifier.get('reportLaneCounts', {})
    view = dict(inputIdentity=dict(state=identity.get('state', 'not-run')),
                outerZipIntegrity=dict(state=integrity.get('state', 'not-run')),
                reportCoverage=dict(state=report.get('state', 'not-run')))
    if identity.get('state') == 'verified':
        view['inputIdentity'].update(select(identity, ('scope', 'countsByState')))
        view['outerZipIntegrity'].update(select(integrity, ('scope', 'countsByState',
            'membersInVerifiedZipInputs', 'firstMemberFailures')))
        if report.get('state') == 'verified':
            view['reportCoverage'].update(select(report, ('scope',)))
            view['reportCoverage'].update(select(lane, ('inputCounts', 'inputsWithoutCompleteMemberReads')))
    return view


def archive_lane_assessment(row):
    complete = row['memberReadCoverageComplete']
    reads = ('reported-incomplete' if row['memberReadFailures'] or complete is False else
             'reported-complete' if complete is True else 'not-declared')
    return dict(
        wrongLane='reported-findings' if row['violations'] else 'none-reported',
        coverageWarnings='reported-warnings' if row['coverageWarnings'] else 'none-reported',
        memberReads=reads,
    )


def mouse_shortcut_handoff(lane, verifier):
    from log_lane_audit import mouse_back_and_y_assessment

    view = dict(inputsOmitted=lane['inputsOmitted'], inputs=[])
    for name, key in (('sampleCheck', 'mouseSampleWitnesses'), ('stageCheck', 'mouseStageWitnesses')):
        check = verifier.get(key, {})
        view[name] = dict(state=check.get('state', 'not-run'))
        if view[name]['state'] == 'verified':
            view[name].update(select(check, ('countsByState', 'scope')))
    for item in lane['inputs']:
        evidence = item.get('mouseShortcutEvidence')
        if evidence is None:
            continue
        row = select(item, ('inputIndex', 'archiveSha256'))
        sample_fields = ('evaluatedInputCaptureMembers', 'backAndYSetSampleRowsByWriter')
        if view['sampleCheck']['state'] == 'verified' and all(key in evidence for key in sample_fields):
            row['samples'] = select(evidence, (*sample_fields, 'connectedXinputSampleRowsByWriter',
                'sampleMemberWindows', 'sampleParseCoverage'))
        if view['stageCheck']['state'] == 'verified' and 'stageCoverage' in evidence:
            row['receipts'] = select(evidence, ('stageCoverage', 'receiptCoverageState', 'nativeReceiptParseCoverage',
                'exportWriterExplicitReceiptRows', 'legacyHoldReset', 'indexedAttempts'))
        if 'samples' in row and 'receipts' in row and 'indexedAttempts' in row['receipts']:
            row['assessment'] = mouse_back_and_y_assessment(dict(row['samples'], **row['receipts']))
        if 'samples' in row or 'receipts' in row:
            view['inputs'].append(row)
    view['shownInputsWithoutProjectedEvidence'] = len(lane['inputs']) - len(view['inputs'])
    return view


def export_handoff(export, checks):
    row = select(export, ('operation', 'state', 'source', 'reportedElapsedMs', 'windowsQueryOutcome',
        'windowsTimingV1', 'windowsPowerReceiptComparison'))
    row['outcomeEvidenceState'] = 'report-projection-only'
    if (row.get('windowsPowerReceiptComparison') or {}).get('state') == 'copies-conflict':
        # Keep the separate export terminal, but do not prefer one Windows receipt in the handoff.
        row['windowsQueryOutcome'] = 'conflicting-receipt-copies'
        row.pop('windowsTimingV1', None)
    timing = row.get('windowsTimingV1') or {}
    finalization = timing.get('currentDeadlineFinalizationV1') or {}
    if ('postWaitJobAccountingV1' in finalization and
            checks.get('nativeTerminalCoverage', {}).get('state') != 'verified'):
        row['windowsTimingV1'] = dict(timing, currentDeadlineFinalizationV1={
            key: value for key, value in finalization.items() if key != 'postWaitJobAccountingV1'})
    output = timing.get('currentDeadlineOutputV1') or {}
    if 'outputBoundaryV1' in output and checks.get('nativeTerminalCoverage', {}).get('state') != 'verified':
        row['windowsTimingV1'] = dict(row['windowsTimingV1'], currentDeadlineOutputV1={
            key: value for key, value in output.items() if key != 'outputBoundaryV1'})
    if (checks['receipts']['state'] == 'verified' and export.get('assessmentScope') == 'same-operation-cross-archive'
            and export.get('state') in ('reported-success', 'reported-failure') and 'crossArchiveOutcomeWitnessV1' in export):
        row.update(select(export, ('crossArchiveOutcomeWitnessV1', 'crossArchiveCorroboratingCarryV1')))
        row['outcomeEvidenceState'] = 'verified-cross-archive-receipt'
    if checks['checkpoints']['state'] == 'verified' and 'stagedCheckpoint' in export:
        row['stagedCheckpoint'] = export['stagedCheckpoint']
    return row


def export_check_handoff(verifier):
    view = {}
    for name, key in (('receipts', 'exportReceiptWitnesses'), ('checkpoints', 'exportCheckpointWitnesses')):
        check = verifier.get(key, {})
        view[name] = dict(state=check.get('state', 'not-run'))
        if view[name]['state'] == 'verified':
            view[name].update(select(check, ('scope', 'countsByState')))
    terminal = verifier.get('exportReceiptWitnesses', {}).get('nativeTerminalCoverage', {})
    for name, check in (('nativeTerminalCoverage', terminal),
                        ('windowsQueryCohort', terminal.get('windowsQueryCohortVerification', {}))):
        view[name] = dict(state=check.get('state', 'not-run'))
        if view[name]['state'] == 'verified':
            view[name].update(select(check, ('scope', 'countsByState', 'checkedTargets')))
            if name == 'windowsQueryCohort':
                view[name].update(select(check, ('consecutiveDeadlineSummary', 'deadlineOutputSummary', 'excludedArchives',
                                                 'deadlineFinalizationSummary', 'deadlineQueryPhaseSummary')))
    return view


def renderer_delivery_handoff(lane, verifier):
    check = verifier.get('rendererDeliveryWitnesses', {})
    view = dict(verificationState=check.get('state', 'not-run'))
    if view['verificationState'] != 'verified':
        return view
    view.update(select(check, ('scope', 'countsByState')))
    view.update(inputsOmitted=lane['inputsOmitted'], snapshots=[])
    for item in lane['inputs']:
        delivery = item.get('rendererDiagnosticDeliveryEvidence')
        if delivery is None:
            continue
        view['snapshots'].append(dict(select(item, ('inputIndex', 'archiveSha256')),
            member='log-export-availability.json', **select(delivery, ('state', 'totalFailureCount',
                'knownCounterFields', 'expectedCounterFields', 'nonzeroCountersByChannel',
                'totalReconciliation', 'nativeWriteOutcome', 'scope', 'overlaySessionEntry'))))
    view['shownInputsWithoutSnapshot'] = len(lane['inputs']) - len(view['snapshots'])
    return view


def attach_finding_replay_states(examples, checks):
    group_fields = ('inputIndex', 'itemIndex', 'archiveSha256', 'file', 'archiveEntryOccurrence')
    row_fields = ('line', 'byteOffset', 'byteLength', 'rawLineSha256')

    def key(group, row):
        # JSON distinguishes booleans from integer coordinates.
        return json.dumps([*(group[field] for field in group_fields), *(row[field] for field in row_fields)])

    if not isinstance(checks, list):
        return 'mismatch'
    states = {}
    try:
        for check in checks:
            locator = key(check, check)
            if locator in states or check['state'] not in ('verified-rule-and-bytes', 'verified-byte-only'):
                return 'mismatch'
            states[locator] = check['state']
    except (KeyError, TypeError):
        return 'mismatch'
    expected = {key(ref, row) for ref in examples for row in ref['rawLineLocations']['examples']}
    if expected != states.keys():
        return 'mismatch'
    for ref in examples:
        locations = ref['rawLineLocations']
        ref['rawLineLocations'] = dict(locations, examples=[dict(row, replayState=states[key(ref, row)])
                                                           for row in locations['examples']])
    return 'verified'


def finding_handoff(source, verifier):
    view = select(source, ('count', 'examplesOmitted'))
    check = verifier.get('laneFindingWitnesses', {})
    projection = verifier.get('reportLaneCounts', {}).get('findingLineProjectionState', 'not-declared')
    replay = view['lineWitnesses'] = dict(state=check.get('state', 'not-run'),
                                         summaryProjectionState=projection)
    if replay['state'] in ('verified', 'no-reported-lane-findings', 'no-listed-lane-finding-witnesses'):
        replay.update(select(check, ('countsByState', 'findingGroupsByWitnessCoverage', 'reportedRowsOmitted', 'scope')))
    if projection == 'verified':
        replay.update(select(source, ('rawLineCoverage',)))
        if replay['state'] == 'verified':
            replay['examples'] = [select(ref, ('inputIndex', 'itemIndex', 'archiveSha256', 'file',
                'archiveEntryOccurrence', 'kind', 'event', 'rawLineLocations'))
                for ref in source.get('examples', ()) if 'rawLineLocations' in ref]
            if 'displayedRowChecksV2' in check:
                replay['rowReplayBindingState'] = attach_finding_replay_states(replay['examples'], check['displayedRowChecksV2'])
    return view


def warning_handoff(source, verifier):
    view = select(source, ('count', 'examplesOmitted'))
    witness = verifier.get('warningWitnesses', {})
    state = witness.get('state', 'not-run')
    replay = view['parseWitnesses'] = dict(state=state)
    if state == 'verified':
        replay.update(select(witness, ('countsByState', 'scope', 'leadingNulRunsV1')))
        examples = []
        locator = ('inputIndex', 'itemIndex', 'archiveSha256', 'file', 'archiveEntryOccurrence')
        name_keys = {tuple(item[key] for key in locator): item['fullMemberNameSha256']
                     for item in witness.get('displayedLongMemberNamesV1', ())}
        for ref in source.get('examples', ()):
            boundary = ref.get('parseBoundary')
            locations = ref.get('invalidLineLocations')
            if ref.get('containerOnly') is not False or (boundary is None and not (locations or {}).get('examples')):
                continue
            row = select(ref, locator)
            name_digest = name_keys.get(tuple(row.get(key) for key in locator))
            if name_digest is not None:
                row['fullMemberNameSha256'] = name_digest
            if boundary is not None:
                row['parseBoundary'] = select(boundary, ('invalidRowShape', 'memberTailState',
                    'invalidUnterminatedEofRows', 'invalidNonTailRows', 'nonObjectRows'))
                if boundary.get('stagedTailDigestMatches') is True:
                    row['parseBoundary']['stagedTailDigestMatches'] = True
            if locations is not None and locations.get('examples'):
                row['invalidLineLocations'] = dict(select(locations, ('examplesOmitted', 'rowsNotListedByAudit')),
                    examples=[select(line, ('line', 'kind', 'byteOffset', 'byteLength', 'rawLineSha256',
                        'terminatedByLf')) for line in locations['examples']])
            examples.append(row)
        replay.update(examples=examples, summaryExamplesWithoutProjectedWitnesses=len(source.get('examples', ())) - len(examples))

    scan = verifier.get('warningGroupOmissions', {})
    view['rootWarningOmissionScan'] = dict(state=scan.get('state', 'not-run'))
    if scan.get('state') == 'verified':
        view['rootWarningOmissionScan'].update(select(scan, ('scope', 'scanCoverage')))
    return view


def input_warning_projection(row, replay):
    state = replay['state']
    if state != 'verified':
        return dict(state=state)
    total = row['coverageWarnings']
    indices = []
    shapes = {}
    staged_matches = []
    for example in replay['examples']:
        if example['inputIndex'] != row['inputIndex']:
            continue
        index = example['itemIndex']
        if (example['archiveSha256'] != row['archiveSha256'] or
                type(index) is not int or not 0 <= index < total or index in indices):
            raise ValueError('invalid projected warning locator for input')
        indices.append(index)
        boundary = example.get('parseBoundary', {})
        shape = boundary.get('invalidRowShape', 'no-projected-boundary')
        shapes.setdefault(shape, []).append(index)
        if boundary.get('stagedTailDigestMatches') is True:
            staged_matches.append(index)
    return dict(state='reconciled', projectedRootParseItemIndices=indices,
                projectedItemIndicesByInvalidRowShape=shapes,
                projectedStagedTailDigestMatchItemIndices=staged_matches,
                groupsWithoutProjectedRootParseWitness=total - len(indices))


def cross_archive_warning_matches(replay):
    if replay['state'] != 'verified':
        return dict(state=replay['state'])
    buckets = {}
    compared = skipped_name = skipped_fields = 0
    fields = ('line', 'byteOffset', 'byteLength', 'rawLineSha256', 'terminatedByLf')
    for group in replay['examples']:
        name = group.get('file')
        name_digest = group.get('fullMemberNameSha256') if isinstance(name, str) and len(name) == 160 else None
        for line in group.get('invalidLineLocations', {}).get('examples', ()):
            # At the display limit, require a replay binding to the full member name.
            if not isinstance(name, str) or not name or (len(name) >= 160 and not name_digest):
                skipped_name += 1
                continue
            if not all(field in line for field in fields):
                skipped_fields += 1
                continue
            compared += 1
            key = (name, name_digest, *(line[field] for field in fields))
            ref = select(group, ('inputIndex', 'itemIndex', 'archiveSha256', 'archiveEntryOccurrence'))
            buckets.setdefault(key, []).append(ref)
    matches = []
    for (file, name_digest, *values), refs in buckets.items():
        if len({ref['archiveSha256'] for ref in refs}) < 2:
            continue
        match = dict(file=file, **dict(zip(fields, values)), references=refs)
        if name_digest:
            match['fullMemberNameSha256'] = name_digest
        matches.append(match)
    return dict(state='compared-displayed-witnesses', matches=matches,
                displayedLineCoverage=dict(comparedReferences=compared,
                    skippedUncertainMemberNameReferences=skipped_name, skippedMissingLineFieldsReferences=skipped_fields))


def tdp_active_handoff(summary, verifier):
    parse = verifier.get('tdpMemberParseCountWitnesses', {})
    copy = verifier.get('tdpCopyByteWitnesses', {})
    view = dict(memberParseCheck=dict(state=parse.get('state', 'not-run')),
                copyDigestCheck=dict(state=copy.get('state', 'not-run')))
    for name, check in (('memberParseCheck', parse), ('copyDigestCheck', copy)):
        if check.get('state') == 'verified':
            view[name].update(select(check, ('scope', 'countsByState')))
    source = summary.get('activeArchiveParseCoverage')
    if parse.get('state') != 'verified' or parse.get('activeArchiveProjectionVerified') is not True or source is None:
        return view
    coverage = view['activeArchiveParseCoverage'] = select(source, ('countsByState', 'examplesOmitted',
        'duplicateArchiveInputsOmitted', 'scope'))
    coverage['archives'] = []
    for item in source['archives']:
        row = select(item, ('archiveSha256', 'archiveName', 'state', 'memberBytes', 'memberSha256',
            'completeLineCounts', 'unterminatedTailBytes'))
        if copy.get('state') == 'verified' and 'exportCopyByteEvidenceV1' in item:
            row.update(select(item, ('exportCopyByteEvidenceV1', 'invalidCompleteLineCopyBoundaryV1')))
        coverage['archives'].append(row)
    return view


def tdp_overlap_handoff(lane, verifier):
    source = lane.get('tdpMalformedPrefixOverlap', {})
    check = verifier.get('tdpMalformedOverlapWitnesses', {}).get('state', 'not-run')
    view = dict(verificationState=check)
    if check == 'not-run':
        return dict(view, state='verification-not-run')
    if check == 'no-listed-tdp-overlap-pairs':
        return dict(view, state='prefix-check-not-run' if source.get('state') == 'prefix-check-not-run'
                    else 'no-listed-tdp-overlap-pairs')
    if check != 'verified':
        return dict(view, state='diagnostics-withheld')

    view.update(select(source, ('state', 'comparedPairs', 'examplesOmitted',
        'prefixWitnessesWithoutComparableSyntaxSamples', 'prefixWitnessesOmitted', 'scope')))
    view['examples'] = []
    for pair in source['examples']:
        row = select(pair, ('pairIndex', 'prefix', 'larger', 'sharedListedSyntaxRows',
            'largerListedSyntaxRowsBeyondPrefix', 'sharedExamples', 'sharedExamplesOmitted'))
        if 'nearestLfSuffixV1' in pair:
            row['nearestLfSuffixV1'] = lf_suffix_handoff(pair['nearestLfSuffixV1'])
        view['examples'].append(row)
    return view


def key_feedback_comparison_handoff(audio, diagnostic):
    view = select(audio, ('inputCount', 'readAndGroupingComplete', 'prefixChecksComplete',
        'verifiedPrefixCoverageV1', 'verifiedReceiptRowCountsV1', 'verifiedIncompleteInputsV1'))
    if diagnostic is not None:
        view.update(select(diagnostic, ('exportWriterListedMemberOverlapV1', 'exportWriterLfPrefixOverlapV1')))
    return view


def key_feedback_failure_evidence(item):
    kinds = item.get('byKind', {})
    asset, output = kinds.get('asset-read'), kinds.get('output')
    if asset is None or output is None:
        return None
    view = dict(searchCoverage=item.get('searchCoverage', 'not-projected'),
                assetReadReceiptState=asset['state'], outputFailureReceiptState=output['state'])
    if asset['state'] == 'export-writer-receipts-retained':
        context = asset.get('exportWriterAssetContextV1', {})
        view['assetNameAndReasonState'] = context.get('state', 'not-projected')
        if 'copiesByNameAndReason' in context:
            view['namedAssetReadCopiesByReason'] = context['copiesByNameAndReason'].get('usable-name', {})
    return view


def named_asset_receipt_copies(inputs):
    buckets = {}
    locator = ('memberSha256', 'line', 'byteOffset', 'byteLength', 'rawLineSha256')
    for item in inputs:
        asset = item.get('byKind', {}).get('asset-read', {})
        if asset.get('state') != 'export-writer-receipts-retained':
            continue
        inventory = asset.get('exportWriterAssetContextV1', {}).get('assetNameIndexV1', {})
        if inventory.get('state') not in ('complete-index', 'partial-index'):
            continue
        for name, evidence in inventory['byAsset'].items():
            row = evidence.get('firstRetainedRow', {})
            writer = row.get('reportedWriter') or {}
            if (row.get('asset') != name or not all(row.get(field) is not None for field in locator) or
                    not row.get('entry') or row.get('archiveEntryOccurrence') is None or
                    writer.get('pid') is None or not writer.get('processCreation100ns')):
                continue
            key = (name, writer['pid'], writer['processCreation100ns'], *(row[field] for field in locator))
            ref = dict(inputIndex=item['inputIndex'], archiveSha256=item['archiveSha256'],
                       **select(row, ('entry', 'archiveEntryOccurrence')))
            buckets.setdefault(key, []).append(ref)
    if not buckets:
        return None
    matches = []
    for (asset, pid, birth, *coords), refs in buckets.items():
        distinct = len({ref['archiveSha256'] for ref in refs})
        if distinct >= 2:
            matches.append(dict(asset=asset, reportedWriter=dict(pid=pid, processCreation100ns=birth),
                                **dict(zip(locator, coords)), distinctArchives=distinct, references=refs))
    return dict(comparedFirstWitnessReferences=sum(map(len, buckets.values())),
                matchingGroups=len(matches), examples=matches[:12], examplesOmitted=max(0, len(matches) - 12))


def other_writer_asset_witness_copies(inputs):
    locator = ('memberSha256', 'line', 'byteOffset', 'byteLength', 'rawLineSha256')
    buckets = {}
    for item in inputs:
        asset = item.get('byKind', {}).get('asset-read', {})
        for relation in ('other-writer', 'same-pid-other-birth'):
            witness = asset.get('notAttributedToExportWriterV1', {}).get(relation, {})
            if witness.get('state') != 'listed-member-witness':
                continue
            row = witness['row']
            if not all(row.get(field) is not None for field in (*locator, 'entry', 'archiveEntryOccurrence')):
                continue
            key = tuple(row[field] for field in locator)
            buckets.setdefault(key, []).append(dict(inputIndex=item['inputIndex'], archiveSha256=item['archiveSha256'],
                writerRelation=relation, **select(row, ('entry', 'archiveEntryOccurrence'))))
    if not buckets:
        return None
    matches = []
    for coords, refs in buckets.items():
        distinct = len({ref['archiveSha256'] for ref in refs})
        if distinct >= 2:
            matches.append(dict(**dict(zip(locator, coords)), distinctArchives=distinct, references=refs))
    return dict(comparedListedWitnessReferences=sum(map(len, buckets.values())),
                matchingGroups=len(matches), examples=matches[:12], examplesOmitted=max(0, len(matches) - 12))


def named_asset_other_writer_retention(inputs, named_copies):
    by_member = {}
    for item in inputs:
        asset = item.get('byKind', {}).get('asset-read', {})
        if (item.get('searchCoverage') != 'all-root-native-lines-inspected' or
                asset.get('state') != 'only-other-writer-receipts-retained'):
            continue
        excluded = asset.get('notAttributedToExportWriterV1', {})
        for relation in ('other-writer', 'same-pid-other-birth'):
            witness = excluded.get(relation, {})
            if witness.get('state') != 'listed-member-witness':
                continue
            row = witness['row']
            if not all(row.get(key) is not None for key in ('memberSha256', 'entry', 'archiveEntryOccurrence')):
                continue
            ref = dict(inputIndex=item['inputIndex'], archiveSha256=item['archiveSha256'],
                       **select(row, ('entry', 'archiveEntryOccurrence')))
            refs = by_member.setdefault(row['memberSha256'], [])
            if ref not in refs:
                refs.append(ref)
    examples = []
    for group in named_copies['examples']:
        sources = {ref['archiveSha256'] for ref in group['references']}
        retained = [ref for ref in by_member.get(group['memberSha256'], ()) if ref['archiveSha256'] not in sources]
        if retained:
            examples.append(dict(select(group, ('asset', 'reportedWriter', 'memberSha256', 'line', 'byteOffset',
                'byteLength', 'rawLineSha256')), otherWriterOnlyReferences=retained))
    return dict(comparedNamedCopyExamples=len(named_copies['examples']), examples=examples)


def capture_diagnostics(row, item, verifier):
    # The outer gate already checked the bound summary, input IDs and report
    # projections. Older replay versions did not verify process-level totals.
    if (verifier.get('archiveIntegrity',{}).get('state') != 'verified' or
            row['laneAssessmentV1']['memberReads'] != 'reported-complete'):
        return
    def checked(key):
        check = verifier.get(key,{})
        return (check.get('state') == 'verified' and type(check.get('replayVersion')) is int
                and check['replayVersion'] == 3)
    samples = verifier.get('periodicSampleCounts',{})
    if samples.get('state') == 'verified':
        counts = samples.get('writersByArchiveV1',{}).get(item.get('archiveSha256'))
        if counts:
            row['periodicWritersV1'] = counts
            health=[w for w in samples.get('writerHealthWindowsV1',())
                    if w['inputIndex']==item['inputIndex'] and w['archiveSha256']==item['archiveSha256']]
            if len(health)==1:
                row['writerHealthV1']=health[0]
            events=samples.get('virtualEventWritersByArchiveV1',{}).get(item.get('archiveSha256'))
            if events:
                row['virtualEventWriterV1']=events
            frames = samples.get('virtualFrameSnapshotsV1',{}).get(item.get('archiveSha256'))
            if frames:
                row['virtualFrameSnapshotsV1'] = frames
    if checked('neptuneStreams'):
        detail_gates=verifier['neptuneStreams'].get('detailGatesByArchiveV1',{}).get(item.get('archiveSha256'))
        if detail_gates:
            row['detailGateReceiptsV1']=detail_gates
            gate_windows=[w for w in verifier['neptuneStreams'].get('detailGateWindowsV1',())
                          if w['inputIndex']==item['inputIndex'] and w['archiveSha256']==item['archiveSha256']]
            if len(gate_windows)==1:
                row['detailGateWindowV1']=gate_windows[0]
        admissions=verifier['neptuneStreams'].get('gyroStatusAdmissionsByArchiveV1',{}).get(item.get('archiveSha256'))
        if admissions:
            row['gyroStatusAdmissionsV1']=admissions
            boundary=verifier['neptuneStreams'].get('gyroAdmissionQueuesV1',{}).get(item.get('archiveSha256'))
            if boundary:
                row['gyroAdmissionQueueV1']=boundary
            conflict=verifier['neptuneStreams'].get('gyroAdmissionConflictsV1',{}).get(item.get('archiveSha256'))
            if conflict and conflict.get('state')==admissions.get('state'):
                row['gyroAdmissionConflictV1']=conflict
            comparison=verifier['neptuneStreams'].get('gyroAdmissionPairsV1')
            if comparison:
                pairs=[p for p in comparison['pairs'] if p['inputIndex']==item['inputIndex']
                       and p['archiveSha256']==item['archiveSha256']]
                if pairs:
                    row['gyroAdmissionPairsV1']=dict(comparison,pairs=pairs)
        volume=verifier['neptuneStreams'].get('captureVolumeByArchiveV1',{}).get(item.get('archiveSha256'))
        if volume:
            row['inputCaptureVolumeV1']=volume
        io_view = verifier['neptuneStreams'].get('captureIoByArchiveV1',{}).get(item.get('archiveSha256'))
        if io_view:
            row['inputCaptureIoV1'] = io_view
            windows=[w for w in verifier['neptuneStreams'].get('captureIoWindowsV1',())
                     if w['inputIndex']==item['inputIndex'] and w['archiveSha256']==item['archiveSha256']]
            if len(windows)==1:
                row['inputCaptureIoProgressV1']=windows[0]['progress']
        notices = verifier['neptuneStreams'].get('captureQueueNoticesV1',{}).get(item.get('archiveSha256'))
        if notices:
            row['captureQueueNoticesV1'] = notices
        queues = [w for w in verifier['neptuneStreams'].get('queueWindowsV1',())
                  if w['inputIndex'] == item['inputIndex'] and w['archiveSha256'] == item['archiveSha256']]
        if len(queues) == 1:
            row['inputCaptureQueueV1'] = select(queues[0], ('snapshot','progress','detailGatesV1','scope'))
    motion = item.get('neptuneMotionV1')
    controller = verifier.get('neptuneStreams',{}).get('controllerSamplesV1',{}).get(item.get('archiveSha256'))
    context = verifier.get('neptuneStreams',{}).get('sampleContextV1',{}).get(item.get('archiveSha256'))
    if (motion or controller or context) and checked('neptuneStreams'):
        motion = motion or {}
        deck = row['neptuneMotionV1'] = select(motion, ('statusRows','selectionRows','motionAndHostRows','exportTimingV1',
            'excludedStatusRowsByWriterV1','incompleteMembersV1','processPackingV1'))
        deck['scope'] = ('Retained capture rows and status rows are different streams. Missing keys do not prove loss. '
                         'Packing counts process queue offers, not file writes or hardware packets. Snapshot attribution is separate.')
        if context:
            deck['sampleContextV1'] = context
        if controller:
            deck['controllerSamplesV1'] = controller
        clock = verifier['neptuneStreams'].get('legacyClockV1',{}).get(item.get('archiveSha256'))
        if clock:
            deck['legacyClockV1'] = clock
        crossing = verifier['neptuneStreams'].get('crossingKeysV1',{}).get(item.get('archiveSha256'))
        if crossing:
            deck['crossingKeysV1'] = crossing
        reasons = verifier['neptuneStreams'].get('selectionByConditionV1',{}).get(item.get('archiveSha256'))
        if reasons:
            deck['selectionByConditionV1'] = reasons
            periods = verifier['neptuneStreams'].get('selectionTimingV1',{}).get(item.get('archiveSha256'))
            if periods:
                deck['selectionTimingV1'] = periods
                deck['scope']+=' Host flags are local handle/run indicators only, not verified OS liveness.'
                binding=verifier['neptuneStreams'].get('gyroHostBindingBySelectionV1',{}).get(item.get('archiveSha256'))
                if binding:
                    deck['gyroHostBindingBySelectionV1']=binding
                triggers=verifier['neptuneStreams'].get('motionTriggerGateBySelectionV1',{}).get(item.get('archiveSha256'))
                if triggers:
                    deck['motionTriggerGateBySelectionV1']=triggers
                    deck['scope']+=' Trigger branches are sampled local decisions, not button edges or output delivery.'
                missing=verifier['neptuneStreams'].get('neptuneNoSnapshotV1',{}).get(item.get('archiveSha256'))
                if missing:
                    deck['neptuneNoSnapshotV1']=missing
                gates=verifier['neptuneStreams'].get('neptunePairGateBySelectionV1',{}).get(item.get('archiveSha256'))
                if gates:
                    deck['neptunePairGateBySelectionV1']=gates
                    deck['scope']+=' Controller pair gate before submission, not delivery or game input.'
                plans = verifier['neptuneStreams'].get('neutralPlanBySelectionV1',{}).get(item.get('archiveSha256'))
                if plans:
                    deck['neutralPlanBySelectionV1'] = plans
                    deck['scope'] += ' Neutral plans are pre-submit flags, not final frames, ACKs or game delivery.'
                deck['scope'] += ' Selection timing uses status ticks versus export start, not copy or completion time.'
        frames = verifier['neptuneStreams'].get('frameMotionSourceV1',{}).get(item.get('archiveSha256'))
        if frames:
            deck['frameMotionSourceV1'] = frames
        sequence = verifier['neptuneStreams'].get('captureSequencesV1',{}).get(item.get('archiveSha256'))
        if sequence:
            deck['captureSequencesV1'] = sequence
        if 'snapshot' in motion:
            deck['snapshot'] = select(motion['snapshot'], ('state','providerKnown','operationBindingV1',
                'writerIdentityVerified','unscopedSampleObserved','captureEpoch','sampleCurrent','rawCurrent',
                'reportsWithMotion','currentZeroRun','lastNonzeroRelationV1'))
            if 'batchMotionV1' in motion['snapshot']:
                deck['snapshot']['batchMotionV1'] = select(motion['snapshot']['batchMotionV1'],
                    ('state','multiReportBatches','earlierValid','earlierInvalid','earlierMotion','motionBeforeZeroTail'))
                deck['scope'] += (' Snapshot counts are session evidence, not status rows. '
                                  'An operation match alone does not verify writer identity.')
        if 'reports' in motion:
            deck['reports'] = select(motion['reports'], ('keyLimitExceeded','captureKeys','statusKeys','matchedKeys',
                'statusKeysWithoutRetainedCapture','retainedRowsV1','captureContextRangeV1','duplicateMembersExcluded'))
            window = verifier['neptuneStreams'].get('statusMatchTimingV1',{}).get(item.get('archiveSha256'))
            if window:
                deck['reports']['statusMatchTimingV1'] = window
            matches = verifier['neptuneStreams'].get('matchedCaptureEvidenceV1',{}).get(item.get('archiveSha256'))
            if matches and matches['matchedKeys'] == deck['reports'].get('matchedKeys'):
                deck['reports']['matchedCaptureEvidenceV1'] = matches
            members = motion['reports'].get('adjacentCaptureBytesV1',{}).get('members',{})
            if members:
                deck['reports']['captureMembersV1'] = {name:select(counts,('rows','packedRows','additionalCopies',
                    'identicalAdjacentRows')) for name,counts in members.items()}
    ops = item.get('monitorWriterV1',{}).get('fileOperations')
    if ops and checked('monitorWriterWitnesses'):
        result = row['monitorFileOperationsV1'] = select(ops, ('status',))
        if ops.get('status') == 'reported':
            result.update(select(ops, ('fileFailures','observed','atomicSnapshot','durableDeliveryProven',
                'written','rotations','accepted','droppedIo','droppedGate','first','last','scope')))
            windows = [w for w in verifier['monitorWriterWitnesses'].get('fileWindowsV1',())
                       if w['inputIndex'] == item['inputIndex'] and w['archiveSha256'] == item['archiveSha256']]
            if len(windows) == 1:
                result['windowV1'] = select(windows[0], ('comparison','ordinal','previousInputIndex',
                    'previousOrdinal','exportStartGapMs','delta','exportOverlapProven',
                    'renameAttemptMsFromExportStart','renameAttemptMsFromPreviousStart'))


def build_handoff(summary_raw, verifier_raw):
    verifier = evidence_json_loads(verifier_raw)
    summary_binding = dict(byteLength=len(summary_raw), sha256=hashlib.sha256(summary_raw).hexdigest())
    if verifier.get('laneInputBindingV1', {}).get('summary') != summary_binding:
        raise ValueError('saved verifier does not bind the supplied summary bytes')
    summary = evidence_json_loads(summary_raw)
    lane = summary['laneAuditDecisionSummary']
    audio = verifier['keyFeedbackComparisonVerification']
    alignment = verifier['keyFeedbackLaneInputAlignmentV1']
    result = dict(schemaVersion=1, summaryBinding=summary_binding,
                  verifierBinding=dict(byteLength=len(verifier_raw), sha256=hashlib.sha256(verifier_raw).hexdigest()),
                  scope='Projection of saved verification, not a fresh ZIP replay or an authenticity check.',
                  inputAlignment=alignment,
                  lane=dict(state=verifier['state'], checks=verifier.get('originalEvidenceCheckStates', {})),
                  keyFeedback=dict(state=audio['state']))
    report_binding = verifier['laneInputBindingV1'].get('report')
    if verifier['state'] == 'verified' and report_binding is not None:
        declared = summary['fullReport']
        if report_binding != select(declared, ('byteLength', 'sha256')):
            raise ValueError('summary and saved verifier bind different full report bytes')
        result['fullReportBinding'] = select(declared, ('fileName', 'schemaVersion', 'byteLength', 'sha256'))
    result['lane']['archiveCoverage'] = archive_coverage_handoff(lane, verifier)
    if verifier['state'] == 'verified' and verifier.get('auditedZipInputs', {}).get('state') == 'verified':
        view = result['lane']
        view.update(coverageState='bound-and-inputs-verified', inputsOmitted=lane['inputsOmitted'], inputs=[])
        view['violations'] = finding_handoff(lane['evidence']['violations'], verifier)
        view['coverageWarnings'] = warning_handoff(lane['evidence']['coverageWarnings'], verifier)
        view['coverageWarnings']['crossArchiveLineMatchesV1'] = cross_archive_warning_matches(
            view['coverageWarnings']['parseWitnesses'])
        view['tdpMalformedPrefixOverlap'] = tdp_overlap_handoff(lane, verifier)
        view['tdpActiveMembers'] = tdp_active_handoff(summary.get('tdpDetailDecisionSummary', {}), verifier)
        view['crossArchiveLfDeltas'] = prefix_delta_handoff(lane, verifier)
        view['rendererDiagnosticDelivery'] = renderer_delivery_handoff(lane, verifier)
        if 'gamepadUiGateSnapshotWitnesses' in verifier:
            view['gamepadUiGateV1'] = gamepad_ui_gate_handoff(lane, verifier)
        if (fallback := verifier.get('gamepadFallbackEdgeWitnesses')) is not None:
            sources = fallback.get('byArchiveSha256', {})
            view['gamepadFallbackEdgesV1'] = dict(select(fallback, ('state', 'scope', 'countsByState')),
                byArchiveSha256={sha: sources[sha] for item in lane['inputs']
                                 if (sha := item.get('archiveSha256')) in sources})
        if (links := verifier.get('uiActionLinkWitnesses')) is not None:
            sources = links.get('byArchiveSha256', {})
            view['uiActionLinksV1'] = dict(select(links, ('state', 'scope', 'countsByState')),
                byArchiveSha256={sha: sources[sha] for item in lane['inputs']
                                 if (sha := item.get('archiveSha256')) in sources})
        if (ipc := verifier.get('activeNativeIpcFailureWitnesses')) is not None:
            active = ipc.get('activeMembersByArchiveSha256', {})
            view['activeNativeIpcFailuresV1'] = dict(select(ipc, ('state', 'scope', 'countsByState')),
                byArchiveSha256={sha: active[sha] for item in lane['inputs']
                                 if (sha := item.get('archiveSha256')) in active})
        if (bus := verifier.get('nativeBusRateWindowWitnesses')) is not None:
            sources = bus.get('byArchiveSha256', {})
            view['nativeBusRateWindowsV1'] = dict(select(bus, ('state', 'scope', 'countsByState')),
                byArchiveSha256={sha: sources[sha] for item in lane['inputs']
                                 if (sha := item.get('archiveSha256')) in sources})
        if (waits := verifier.get('foregroundWaitLaneWitnesses')) is not None:
            sources = waits.get('byArchiveSha256', {})
            view['foregroundWaitLanesV1'] = dict(select(waits, ('state', 'scope', 'countsByState')),
                byArchiveSha256={sha: sources[sha] for item in lane['inputs']
                                 if (sha := item.get('archiveSha256')) in sources})
            if waits.get('state')=='verified' and waits.get('updateRowsByArchiveV1'):
                updates=waits['updateRowsByArchiveV1']
                view['updateWriterRowsV1']={sha:updates[sha] for item in lane['inputs']
                                            if (sha:=item.get('archiveSha256')) in updates}
        if (fan := verifier.get('fanKeepaliveLeaseBoundaryWitnesses')) is not None:
            sources = fan.get('byArchiveSha256', {})
            view['fanKeepaliveLeaseBoundariesV1'] = dict(select(fan, ('state', 'scope', 'countsByState')),
                byArchiveSha256={sha: sources[sha] for item in lane['inputs']
                                 if (sha := item.get('archiveSha256')) in sources})
        if (acl := verifier.get('fanAclRefusalWitnesses', {})).get('state') == 'verified':
            sources = acl.get('byArchiveSha256', {})
            view['fanAclRefusalsV1'] = dict(select(acl, ('state', 'scope', 'countsByState')),
                byArchiveSha256={sha: sources[sha] for item in lane['inputs']
                                 if (sha := item.get('archiveSha256')) in sources})
        view['mouseShortcut'] = mouse_shortcut_handoff(lane, verifier)
        view['steamGameLink'] = steam_game_link_handoff(lane, verifier)
        view['virtualSwitch'] = virtual_switch_handoff(lane, verifier)
        view['ordinaryExportVerification'] = export_check_handoff(verifier)
        guide = verifier.get('win5GuideSlotEncodingWitnesses', {}).get('observationKindsV1')
        if guide is not None:
            view['win5GuideObservationKindsV1'] = guide
        monitor = verifier.get('monitorInventoryFailureEncodingWitnesses', {}).get('outcomesV1')
        monitor_flags = verifier.get('monitorInventoryFallbackFlagsEncodingWitnesses', {}).get('encodingGroupsV1')
        if monitor_flags is not None:
            view['monitorInventoryFallbackFlagsEncodingV1'] = monitor_flags
        if monitor is not None:
            view['monitorInventoryOutcomesV1'] = monitor
        common_hid = verifier.get('commonHidReadScopeEncodingWitnesses', {})
        if 'encodingGroupsV1' in common_hid:
            view['commonHidReadScopeEncodingV1'] = common_hid['encodingGroupsV1']
        if 'readObservationsV1' in common_hid:
            view['commonHidReadObservationsV1'] = common_hid['readObservationsV1']
        sleep_idle = verifier.get('sleepDeviceTreeIdleEncodingWitnesses', {}).get('encodingGroupsV1')
        if sleep_idle is not None:
            view['sleepDeviceTreeIdleEncodingV1'] = sleep_idle
        menu_source = verifier.get('win5MenuSourceLaneWitnesses', {}).get('encodingGroupsV1')
        if menu_source is not None:
            view['win5MenuSourceLaneEvidenceV1'] = menu_source
        for item in lane['inputs']:
            row = select(item, ('inputIndex', 'archiveName', 'archiveSha256', 'violations', 'coverageWarnings',
                                'memberReadCoverageComplete', 'memberReadFailures'))
            if view['archiveCoverage']['reportCoverage']['state'] == 'verified':
                row['laneAssessmentV1'] = archive_lane_assessment(row)
                row['warningProjectionV1'] = input_warning_projection(row, view['coverageWarnings']['parseWitnesses'])
                capture_diagnostics(row,item,verifier)
                replay = verifier['auditedZipInputs'].get('nativeBuildReplayV1',{})
                if (replay.get('state') == 'verified' and verifier.get('archiveIntegrity',{}).get('state') == 'verified'
                        and row['laneAssessmentV1']['memberReads'] == 'reported-complete'):
                    build = replay.get('byArchiveSha256',{}).get(row.get('archiveSha256'))
                    if build and build['running'] == item.get('runningNativeBuildV1'):
                        row['nativeBuildV1'] = build
                        loaders=verifier['auditedZipInputs'].get('deckyLoaderReplayV1',{})
                        if loaders.get('state')=='verified':
                            loader=loaders.get('byArchiveSha256',{}).get(row['archiveSha256'])
                            if loader and loader.get('archiveSha256')==row['archiveSha256']:
                                row['deckyLoaderV1']=loader
                        modes=verifier['auditedZipInputs'].get('deckyModeReadReplayV1',{})
                        if modes.get('state')=='verified':
                            mode_view=modes.get('byArchiveSha256',{}).get(row['archiveSha256'])
                            if mode_view:
                                row['deckyModeReadVolumeV1']=mode_view
                        actions = verifier['auditedZipInputs'].get('losslessActionReplayV1',{})
                        if actions.get('state') == 'verified':
                            action = actions.get('byArchiveSha256',{}).get(row['archiveSha256'])
                            if action:
                                row['losslessActionV1'] = action
            export = item.get('ordinaryExportEvidence')
            if export is not None:
                row['export'] = export_handoff(export, view['ordinaryExportVerification'])
            view['inputs'].append(row)
    else:
        result['lane']['coverageState'] = 'diagnostics-withheld'
    if audio['state'] in ('verified', 'verified-incomplete'):
        view = result['keyFeedback']
        binding = audio['comparisonInputBindingV1']
        ids = binding['orderedArchiveIdentities']
        view['comparisonReportBinding'] = select(binding['report'], ('byteLength', 'sha256'))
        diagnostic = audio.get('verifiedKeyFeedbackDiagnosticCoverageV1')
        view['searchCoverage'] = audio.get('receiptSearchCoverageV1')
        view['receiptComparison'] = key_feedback_comparison_handoff(audio, diagnostic)
        view['coverageState'] = 'retained-evidence-only' if diagnostic is not None else 'per-input-diagnostics-unavailable'
        if diagnostic is not None:
            view.update(inputsOmitted=diagnostic['inputsOmitted'], inputs=[])
            for item in diagnostic['inputs']:
                index = item['inputIndex']
                if type(index) is not int or not 0 <= index < len(ids):
                    raise ValueError('invalid key-feedback input index')
                row = dict(select(item, ('inputIndex', 'inputState', 'searchCoverage', 'byKind',
                    'namedAssetFailureCooccurrenceV1')), archiveSha256=ids[index]['sha256'])
                if (failure := key_feedback_failure_evidence(item)) is not None:
                    row['failureEvidenceV1'] = failure
                view['inputs'].append(row)
            if (copies := named_asset_receipt_copies(view['inputs'])) is not None:
                view['receiptComparison']['namedAssetFirstWitnessCopiesV1'] = copies
                view['receiptComparison']['namedAssetOtherWriterRetentionV1'] = named_asset_other_writer_retention(
                    view['inputs'], copies)
            if (copies := other_writer_asset_witness_copies(view['inputs'])) is not None:
                view['receiptComparison']['otherWriterAssetWitnessCopiesV1'] = copies
    else:
        result['keyFeedback']['coverageState'] = 'diagnostics-withheld'
    result['interpretationLimits'] = [
        'Use ZIP SHA-256 for cross-domain joins. Repeated ZIP identities are not independent observations.',
        'Outer ZIP integrity checks decompression, size and CRC, not nested content or source completeness. '
        'Report counts recount the audit findings, not all events or possible violations.',
        'Per-input laneAssessmentV1 describes the verified report counts and read declarations only. '
        'None reported does not mean clean, and complete member reads do not mean complete parsing or live collection.',
        'Checkpoint-only does not establish export completion. No retained sound failure does not establish playback.',
        'Key-feedback member counts and LF-prefix edge counts have different denominators. '
        'Do not add them together or treat receipt rows as distinct failures or playback attempts.',
        'Export checkpoint lower bounds are elapsed through retained pre-tar work, not total duration. '
        'Receipt and checkpoint verification counts cover their separate listed checks, not distinct exports.',
        'Windows query timeout is not an export result or an internal wait cause. Root signalled is not subtree cleanup.',
        'Shared TDP prefix lines are retained copies, not independent incidents. Zero listed suffix rejects '
        'does not prove a clean suffix. A measured suffix applies only to its exact ZIP member and byte range.',
        'TDP active member counts cover the whole retained root member, not just appended bytes or rotations. '
        'A source-read digest match does not establish live source history or the origin of malformed rows.',
        'LF delta parse results describe only listed, directly measured appended byte ranges. '
        'They do not validate inherited bytes, event semantics, or portions without a matched prefix.',
        'A staged-tail digest match binds retained EOF bytes to a receipt, not to a live source or damage cause. '
        'The root warning omission scan is not a check of nested members or live collection completeness.',
        'Lane finding replay counts distinguish rule-and-byte checks from byte-only checks in aggregate. '
        'Only an explicit per-row replayState gives that row a replay verdict. Neither proves classification completeness.',
        'Do not sum renderer counter snapshots across exports or infer increments from identical values. '
        'A renderer response timeout does not establish a failed Native write or input action.',
        'Mouse shortcut samples are not physical presses or continuous holds. PID-only samples do not identify '
        'the export writer lifetime. Missing retained receipts do not establish the first press outcome.',
        'A retained Steam Game Link publication or state receipt does not establish live binding, '
        'binding at export time, a failed gate, or physical input. Repeated witnesses are not distinct attempts.',
        'Virtual switch local finals and pending candidate outcomes do not prove physical controller return or game input. '
        'No retained request is not proof that no request occurred.',
        'Cold-return row signatures and ZIP references are not operation counts. Historical writer rows cannot settle '
        'requests for the export writer, even when their bytes recur in multiple ZIPs.',
        'Return to the source summary and verifier for detailed evidence and limitations before making row-level claims.',
    ]
    return result


def readback_source(path, binding, label):
    if binding is None:
        return 'no-verified-binding'
    byte_length = 0
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        while block := stream.read(1024 * 1024):
            byte_length += len(block)
            digest.update(block)
    actual = dict(byteLength=byte_length, sha256=digest.hexdigest())
    if actual != select(binding, ('byteLength', 'sha256')):
        raise ValueError(f'{label} bytes do not match the saved binding')
    return 'verified-bytes'


def focus_drain_handoff(paths, result, verifier):
    scope = ('Direct replay of the reported export drain in each original ZIP. A retained match is not proof of '
             'durable writes, input absence, or application delivery. Old sidecars may only identify candidates.')
    if result['inputAlignment']['state'] != 'same-ordered-inputs':
        return dict(state='withheld-unverified-input-alignment', scope=scope)
    identities = verifier['keyFeedbackComparisonVerification']['comparisonInputBindingV1']['orderedArchiveIdentities']
    if len(paths) != len(identities):
        raise ValueError('focus replay ZIP count differs from verified input count')
    inputs = []
    for index, (path, identity) in enumerate(zip(paths, identities)):
        row = audit_focus_export_drain(path, include_activity_lanes=True)
        if row['archiveSha256'] != identity['sha256']:
            raise ValueError(f'focus replay ZIP does not match verified input at index {index}')
        inputs.append(dict(inputIndex=index, **row))
    return dict(state='replayed-verified-inputs', scope=scope, inputs=inputs)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--summary', required=True, type=Path)
    parser.add_argument('--verifier', required=True, type=Path)
    parser.add_argument('--report', type=Path, help='check the full audit report against its saved binding')
    parser.add_argument('--comparison', type=Path, help='check the key-feedback report against its saved binding')
    parser.add_argument('--zip', action='append', type=Path, help='replay focus drains in verified input order')
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    try:
        verifier_raw = args.verifier.read_bytes()
        result = build_handoff(args.summary.read_bytes(), verifier_raw)
        readback = {}
        if args.report is not None:
            readback['fullReport'] = readback_source(args.report, result.get('fullReportBinding'), 'full report')
        if args.comparison is not None:
            readback['keyFeedbackComparison'] = readback_source(args.comparison,
                result['keyFeedback'].get('comparisonReportBinding'), 'key-feedback comparison')
        if readback:
            result['sourceReadback'] = readback
        if args.zip:
            result['focusExportDrainV1'] = focus_drain_handoff(args.zip, result, evidence_json_loads(verifier_raw))
        with args.output.open('x', encoding='utf-8') as stream:
            json.dump(result, stream, ensure_ascii=True, indent=2)
            stream.write('\n')
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as exc:
        parser.error(str(exc))


if __name__ == '__main__':
    main()
