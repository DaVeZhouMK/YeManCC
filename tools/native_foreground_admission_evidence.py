"""Read-only Win5/native overlay admission linkage over retained, parsed rows."""
from collections import Counter, defaultdict
from datetime import datetime
import re

ADMISSION_EVENT = 'native-foreground-admission'
OVERLAY_ANCHOR = 'game-overlay-input-admission'
LEASE_EVENTS = ('native-foreground-isolation', 'msi-native-foreground-isolation')
SURFACE_EVENT = 'game-overlay-surface'
SURFACE_PHASES = frozenset((
    'presented', 'hidden', 'surface-return', 'hide-request',
    'display-child-restore-incomplete', 'surface-return-exception',
))
CANDIDATES = (ADMISSION_EVENT, OVERLAY_ANCHOR, SURFACE_EVENT, *LEASE_EVENTS)
LEASE_PHASES = frozenset(('before-hide', 'hide-wait', 'config-cycle-accepted', 'refresh-completed',
    'refresh-failed', 'config-returned', 'restore-failed', 'restored', 'restored-config',
    'restored-old-config', 'handoff-config-returned', 'exit-unverified'))
# These existing nonterminal stages answer where execution paused after
# admission. Keep their display budget separate from the lease receipts.
LEASE_STAGE_ROLES = {'deferred': 'prepare-deferred', 'source-recheck-queued': 'source-recheck-requested',
                     'reader-registration-verified': 'native-reader-registration-readback',
                     'game-source-refresh-wait': 'game-source-refresh-pending',
                     'before-return': 'return-about-to-start', 'restore-wait': 'return-waiting'}
HID_INVENTORY_FAILURE_STAGES = frozenset((
    'hid-source-selector-missing', 'hid-class-enumeration-unavailable', 'hid-enumeration-interrupted',
    'hid-interface-detail-size-unavailable', 'hid-interface-detail-read-failed', 'hid-instance-read-failed',
    'hid-scoped-interface-probe-failed', 'hid-instance-changed-during-probe', 'hid-duplicate-instance',
))
RETURN_DIAGNOSTIC_ROLES = {'configuration-return-retry-exhausted': 'configuration-return-budget-exhausted',
                           'restore-refresh-unverified': 'return-refresh-not-verified'}
# These literals come from actual calls to the lease restore scope. A
# refresh rollback may also mean power deferral, not a failed hardware opcode.
ROLLBACK_CAUSES = frozenset(('hide-refresh-failed', 'game-interface-series-failed',
                            'game-source-refresh-failed', 'hide-failed-or-owner-changed',
                            'game-source-hide-failed-or-owner-changed', 'cloak-enable-failed',
                            'native-hid-reader-permit-unavailable'))
ROLLBACK_CAUSE_PHASES = frozenset(('config-returned', 'restored'))
MAX_JOIN_ROWS = 4096
MAX_EXAMPLES = 24
MAX_WORKER_EXAMPLES = 12
MAX_UI_REQUEST_EXAMPLES = 12
MAX_ROUTE_TARGETS = 12
REASON_FLAG = {
    'cold-target-return-pending': ('coldTargetReturnPending', True),
    'native-visibility-return-pending': ('nativeVisibilityReturnPending', True),
    'input-host-present': ('hostPresent', True),
    'input-host-visibility-journal-active': ('journalActive', True),
    'input-host-release-quarantined': ('quarantined', True),
    'higher-priority-controller-owner': ('borrowBusy', True),
    'observer-inactive-and-no-owner': ('observerActive', False),
    'ui-output-not-owned': ('uiOwned', False),
    'virtual-target-enabled': ('virtualEnabled', True),
    'persona-not-native': ('nativeChoice', False),
    'exit-fenced': ('exitFence', True),
    'power-or-input-not-ready': ('powerReady', False),
}
OVERLAY_SCOPE = 'requested-edge-not-worker-delivery-or-game-input-proof'
WORKER_SCOPE = 'initial-worker-predicate-not-visibility-write-or-game-input-proof'
REASONS = frozenset('''initial-predicate-passed awaiting-light-decision
native-visibility-cold-return-not-ready native-foreground-not-enabled persona-not-native
virtual-target-enabled exit-fenced power-or-input-not-ready power-or-edge-invalid
observer-inactive-and-no-owner ui-output-not-owned input-host-present
input-host-visibility-journal-active input-host-release-quarantined cold-target-return-pending
native-visibility-return-pending host-or-return-not-settled higher-priority-controller-owner unclassified'''.split())
WORKER_FLAGS = tuple('''uiOwned observerActive nativeChoice virtualEnabled powerReady exitFence borrowBusy
hostPresent journalActive quarantined coldTargetReturnPending nativeVisibilityReturnPending'''.split())


LOCAL_STAMP = re.compile(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?')


def local_stamp(value):
    if isinstance(value, str) and LOCAL_STAMP.fullmatch(value):
        try:
            return datetime.fromisoformat(value)
        except ValueError:
            pass
    return None


def reported_local(row):
    value = row.get('time')
    return value if local_stamp(value) is not None else None


def member_window_presence(rows, start, end, writer_relation, *, operator_clock=(), include_overlay_routes=False,
                           include_detail_witnesses=False):
    """Describe exact-writer retained labels; no inference over intervals between rows."""
    counts = Counter()
    operator_counts = Counter()
    detail_witnesses = {}
    endpoint = {}
    relations = Counter()
    ui_request_counts = Counter()
    ui_requests = []
    main_window_rows = 0
    main_window_examples = []
    route_flags = Counter()
    route_targets = {}
    unresolved_targets = unindexed_targets = 0
    for line, row in rows:
        writer = writer_relation(row)
        relations[writer] += 1
        if writer != 'export-writer':
            continue
        time = reported_local(row)
        stamp = local_stamp(time)
        if stamp is None:
            counts['unqualified-time'] += 1
            if include_detail_witnesses:
                detail_witnesses.setdefault('unqualified-time', dict(line=line))
            continue
        group = 'before' if stamp < start else 'at-or-after' if stamp >= end else 'in-window'
        counts[group] += 1
        if group == 'in-window':
            relation = receipt_wall_relation(stamp, operator_clock) if operator_clock else 'in-window'
            if operator_clock:
                operator_counts[relation] += 1
            if include_detail_witnesses:
                detail_witnesses.setdefault(relation, dict(line=line, timeLocal=time))
        if (include_overlay_routes and group == 'in-window' and row.get('event') == 'summon-isolation-selected' and
                row.get('entrypoint') == 'foreground-main-window' and row.get('mode') == 'light-no-game'):
            main_window_rows += 1
            if len(main_window_examples) < MAX_UI_REQUEST_EXAMPLES:
                main_window_examples.append(dict(line=line, timeLocal=time))
        if group == 'in-window' and row.get('event') == OVERLAY_ANCHOR:
            kind = row_kind(row)
            ui_request_counts[kind] += 1
            if len(ui_requests) < MAX_UI_REQUEST_EXAMPLES:
                fields = {key: row[key] for key in ('pointerRequested', 'controllerRequested', 'configurationChanged')
                          if type(row.get(key)) is bool}
                ui_requests.append(dict(line=line, timeLocal=time, shape=kind, **fields))
        if include_overlay_routes and group == 'in-window' and row.get('event') == 'game-overlay-decision':
            fse = row.get('fse')
            flag = ('reported-true' if fse else 'reported-false') if (
                row.get('fseKnown') is True and type(fse) is bool) else 'unqualified'
            route_flags[flag] += 1
            pid, birth = row.get('targetPid'), row.get('targetCreated')
            if (not positive(pid) or pid > 0xffffffff or not isinstance(birth, str) or
                    not re.fullmatch(r'[1-9][0-9]{0,19}', birth) or int(birth) >= 1 << 64):
                unresolved_targets += 1
            elif (pid, birth) not in route_targets and len(route_targets) == MAX_ROUTE_TARGETS:
                unindexed_targets += 1
            else:
                target = route_targets.setdefault((pid, birth), dict(
                    targetPid=pid, targetBirth100ns=birth, rowsByFse={},
                    example=dict(line=line, timeLocal=time)))
                target['rowsByFse'][flag] = target['rowsByFse'].get(flag, 0) + 1
        if group not in endpoint:
            endpoint[group] = [(stamp, time, line), (stamp, time, line)]
        else:
            key = stamp, time, line
            endpoint[group] = [min(endpoint[group][0], key), max(endpoint[group][1], key)]
    result = dict(parsedRowsByWriterRelation=dict(relations), exportWriterRowsByLocalWindow=dict(counts),
                **({'exportWriterInWindowRowsByOperatorClockV1': dict(operator_counts)} if operator_clock else {}),
                exportWriterLocalLabelExtrema={key: dict(earliest=dict(timeLocal=a[1], line=a[2]),
                                                         latest=dict(timeLocal=b[1], line=b[2]))
                                               for key, (a,b) in endpoint.items()},
                overlayUiRequestContextV1=dict(event=OVERLAY_ANCHOR, rowsByShape=dict(ui_request_counts),
                    examples=ui_requests, examplesOmitted=sum(ui_request_counts.values())-len(ui_requests),
                    scope='Per-member UI request context only, including legacy rows without a join key. '
                          'Not a worker decision, configuration readback, game-input or return receipt.'))
    if detail_witnesses:
        result['detailPresenceWitnessesV1'] = [dict(operatorClockRelation=relation, **example)
                                              for relation, example in detail_witnesses.items()]
    if main_window_rows:
        result['mainWindowSelectionContextV1'] = dict(rows=main_window_rows, examples=main_window_examples,
            examplesOmitted=main_window_rows-len(main_window_examples),
            scope='Exact-writer low-lane rows reporting foreground-main-window and light-no-game. '
                  'Not a game-overlay anchor, press attribution, or proof that no overlay occurred.')
    if include_overlay_routes and route_flags:
        result['overlayRouteDecisionContextV1'] = dict(
            rowsByFse=dict(route_flags), targets=list(route_targets.values()),
            rowsWithoutQualifiedTarget=unresolved_targets, rowsBeyondTargetIndex=unindexed_targets,
            scope='Retained route decisions, not verified exclusive mode, isolation edges, or game input receipts.')
    return result


def admission_local_window(evidence, start, end):
    """Select one retained join by both original action anchors, not by proximity."""
    result = dict(state='no-retained-admission-evidence', startLocal=start.isoformat(),
                  endLocalExclusive=end.isoformat(), scope='device-wall-clock-only;not-input-or-terminal-proof')
    if evidence is None:
        return result
    if evidence['state'] in ('export-writer-unresolved', 'ambiguous-native-low-members',
                             'join-budget-exceeded', 'byte-location-unresolved'):
        return dict(result, state=evidence['state'], indexCoverageV1={
            key: evidence[key] for key in ('rowLimit', 'rowsOverLimit', 'rowsWithoutByteLocator',
                                           'duplicateLowMembers') if key in evidence})
    result['leaseStageCoverage'] = dict(rowsOverLimit=evidence.get('leaseStageRowsOverLimit', 0),
                                        rowsWithoutByteLocator=evidence.get('leaseStageRowsWithoutByteLocator', 0))

    def relation(value):
        stamp = local_stamp(value)
        return ('unqualified-time' if stamp is None else 'before' if stamp < start else
                'at-or-after' if stamp >= end else 'in-window')

    unlinked = evidence.get('unlinkedWorkerEvidenceV1')
    if unlinked is not None:
        result['unlinkedWorkerEvidenceV1'] = dict(unlinked, examples=[
            dict(row, windowRelation=relation(row['reportedTimeLocal'])) for row in unlinked['examples']])

    bounds = dict(startLocal=result['startLocal'], endLocalExclusive=result['endLocalExclusive'])
    for name in ('surfaceSessionContextV1', 'indexedUnlinkedWorkerWindowV1', 'unjoinedHidInventoryStagesV1',
                 'unjoinedNativeSourceStagesV1'):
        context = evidence.get(name)
        if context is not None and context['actionWindow'] == bounds:
            result[name] = context
    scoped = evidence.get('actionWindowEdgesV1')
    exact_scope = scoped is not None and (scoped['startLocal'], scoped['endLocalExclusive']) == (
        result['startLocal'], result['endLocalExclusive'])
    unlinked_leases = evidence.get('unlinkedLeaseReceiptsV1')
    if unlinked_leases is not None and unlinked_leases.get('actionWindow') == (
            {'startLocal': result['startLocal'], 'endLocalExclusive': result['endLocalExclusive']} if exact_scope else None):
        result['unlinkedLeaseReceiptsV1'] = unlinked_leases
    if exact_scope:
        result.update(edgesTouchingWindow=scoped['edgesTouchingWindow'], edgeSelection='full-retained-index',
                      edgesWithUnqualifiedOverlayTime=scoped['edgesWithUnqualifiedOverlayTime'])
        orphan = scoped.get('unlinkedUiRequestsV1')
        if orphan is not None:
            result['unlinkedUiRequestsV1'] = orphan
            if orphan['rowsByRelation'].get('in-window'):
                return dict(result, state='unlinked-ui-request-in-window')
            if orphan['rowsByRelation'].get('unqualified-time'):
                return dict(result, state='unlinked-ui-request-time-unqualified')
    elif evidence.get('unlinkedUiRequestRowsV1'):
        return dict(result, state='unlinked-ui-request-requires-window-index')
    if evidence['state'] != 'inspected':
        return dict(result, state=evidence['state'])
    if exact_scope:
        candidates = scoped['examples']
        unknown_edges = scoped['edgesWithUnqualifiedOverlayTime']
    else:
        if evidence['examplesOmitted']:
            return dict(result, state='edge-examples-incomplete')
        candidates = [x for x in evidence['examples'] if relation(x['overlayTimeLocal']) == 'in-window'
                      or relation(x['anchorTimeLocal']) == 'in-window']
        unknown_edges = sum(relation(x['overlayTimeLocal']) == 'unqualified-time' for x in evidence['examples'])
        result.update(edgesTouchingWindow=len(candidates), edgesWithUnqualifiedOverlayTime=unknown_edges)

    # A clock gap at an edge could hide a second action.
    if unknown_edges:
        return dict(result, state='edge-time-coverage-incomplete')
    if result['edgesTouchingWindow'] != 1:
        return dict(result, state='multiple-edges-touch-window' if result['edgesTouchingWindow'] else 'no-edge-in-window')
    x = candidates[0]
    result['candidate'] = dict(summonGeneration=x['summonGeneration'], isolationPower=x['isolationPower'], edge=x['edge'],
                               anchor=x['anchor'], overlay=x['overlay'], anchorTimeLocal=x['anchorTimeLocal'],
                               overlayTimeLocal=x['overlayTimeLocal'], linkState=x['state'])
    if relation(x['overlayTimeLocal']) != 'in-window' or relation(x['anchorTimeLocal']) != 'in-window':
        return dict(result, state='both-action-anchors-not-in-window')
    if x['state'] not in ('linked-worker-decisions', 'worker-decision-not-retained'):
        return dict(result, state=x['state'])
    if exact_scope and 'surfaceSessionV1' in x:
        result['candidate']['surfaceSessionV1'] = x['surfaceSessionV1']
    result['candidate']['leaseLinkStateV1'] = x.get('leaseLinkStateV1', 'not-reported')
    for name in ('workers', 'leaseObservations', 'leaseStageObservations', 'returnDiagnosticObservationsV1'):
        result['candidate'][name] = [dict(row, windowRelation=relation(row['reportedTimeLocal'])) for row in x.get(name, ())]
    result['returnDiagnosticCoverageV1'] = dict(rowsOverLimit=evidence.get('returnDiagnosticRowsOverLimitV1', 0),
                                                rowsWithoutByteLocator=evidence.get('returnDiagnosticRowsWithoutByteLocatorV1', 0))
    result['candidate'].update(returnDiagnosticRowsV1=x.get('returnDiagnosticRowsV1', 0),
                               returnDiagnosticExamplesOmittedV1=x.get('returnDiagnosticExamplesOmittedV1', 0),
                               workerExamplesOmitted=x['workerExamplesOmitted'],
                               leaseExamplesOmitted=x['leaseExamplesOmitted'],
                               leaseStageExamplesOmitted=x['leaseStageExamplesOmitted'])
    if 'gameSourceRefreshAttemptsV1' in x:
        result['candidate']['gameSourceRefreshAttemptsV1'] = x['gameSourceRefreshAttemptsV1']
    if exact_scope and 'leasePhaseWindowEvidenceV1' in x:
        phase_evidence = x['leasePhaseWindowEvidenceV1']
        # The field reader releases these only once the operator and overlay anchors join.
        result['candidate']['leasePhaseWindowEvidenceV1'] = {
            key: val for key, val in phase_evidence.items() if key != 'operatorClockGroupsV1'}
        if 'operatorClockGroupsV1' in phase_evidence:
            result['candidate']['operatorClockLeaseGroupsV1'] = phase_evidence['operatorClockGroupsV1']
    for key in ('operatorWindowWorkerVirtualFactsV1', 'operatorClockWorkerGroupsV1'):
        if exact_scope and key in x:
            result['candidate'][key] = x[key]
    if x['state'] == 'worker-decision-not-retained':
        return dict(result, state=x['state'])
    return dict(result, state='linked-retained-edge-in-window')


def reported_refresh_attempt(row):
    fields = {}
    if uint64(row.get('refreshAttemptEdge')):
        fields['refreshAttemptEdge'] = row['refreshAttemptEdge']
    writer = row.get('nativeRefreshWriter')
    attempt = writer.get('attemptId') if isinstance(writer, dict) else None
    if (type(attempt) is str and 0 < len(attempt) <= 100 and attempt not in ('.', '..')
            and re.fullmatch(r'[A-Za-z0-9_{}:.\-]+', attempt)):
        fields['refreshAttemptId'] = attempt
    return fields


def uint64(value):
    return type(value) is int and 0 <= value < (1 << 64)


def positive(value):
    return uint64(value) and value > 0


def reported_stage_token(value):
    return value if isinstance(value, str) and re.fullmatch(r'[a-z][a-z0-9-]{0,95}', value) else None


def hid_inventory_blocker(row):
    blocker = reported_stage_token(row.get('admissionBlocker'))
    if (row.get('reason') == 'game-interface-inventory-incomplete' and row.get('phase') == 'deferred'
            and blocker in HID_INVENTORY_FAILURE_STAGES):
        return blocker
    return None


def native_source_blocker(row):
    if row.get('phase') == 'deferred':
        reason = row.get('reason')
        blocker = reported_stage_token(row.get('admissionBlocker'))
        if reason == 'native-source-not-unique' and blocker in (
                'no-native-game-source', 'native-root-not-unique-or-unrecognized'):
            return blocker
        if reason == blocker == 'mixed-msi-native-and-dinput-sources':
            return blocker
    return None


def lease_stage_blocker(row):
    if row.get('reason') == 'native-visibility-contract-not-admitted':
        return reported_stage_token(row.get('admissionBlocker'))
    return native_source_blocker(row) or hid_inventory_blocker(row)


def native_source_discovery_state(row):
    if row.get('event') != 'native-foreground-isolation' or 'nativeSourceDiscoveryCompleteV1' not in row:
        return 'not-reported'
    complete = row['nativeSourceDiscoveryCompleteV1']
    return 'reported-complete' if complete is True else 'reported-incomplete' if complete is False else 'unverified'


def source_refusal_cache_state(row):
    if 'inputBoundary' not in row:
        return 'not-reported'
    cache = row['inputBoundary']
    if not isinstance(cache, dict):
        return 'unverified'
    if cache.get('captured') is False:
        return 'reported-not-captured'
    if (cache.get('captured') is True and cache.get('readContextStable') is True and
            cache.get('readWindowCurrent') is True and uint64(cache.get('readAgeMs')) and
            cache.get('inputSource') == 'none' and uint64(cache.get('connectedMask')) and
            cache['connectedMask'] == 0 and cache.get('live') is False):
        return 'reported-current-empty-cache'
    return 'unverified'


def native_source_evaluation_state(row):
    if 'nativeSourceEvaluationV1' not in row:
        return 'not-reported'
    value = row['nativeSourceEvaluationV1']
    if row.get('event') == 'native-foreground-isolation' and value in ('regular', 'same-edge-rescan'):
        return value
    return 'unverified'


def count_blocker(group, field, blocker, witness, row):
    counted = group.setdefault(field, {}).setdefault(blocker,
        dict(rows=0, firstEncountered=witness))
    counted['rows'] += 1
    if field != 'nativeSourceBlockersV1':
        return
    state = native_source_discovery_state(row)
    if (evaluation := native_source_evaluation_state(row)) != 'not-reported':
        sample = counted.setdefault('sourceEvaluationV1', {}).setdefault(evaluation,
            dict(rows=0, firstEncountered=witness))
        sample['rows'] += 1
    if state != 'not-reported':
        scan = counted.setdefault('discoveryCompletenessV1', {}).setdefault(state,
            dict(rows=0, firstEncountered=witness))
        scan['rows'] += 1
    if blocker == 'no-native-game-source':
        cache_state = source_refusal_cache_state(row)
        pair = counted.setdefault('sameRowByDiscoveryAndCacheV1', {}).setdefault(state, {}).setdefault(
            cache_state, dict(rows=0, firstEncountered=witness))
        pair['rows'] += 1


def indexed_lease_stage_blockers(row):
    for field, classify in (('hidInventoryBlockersV1', hid_inventory_blocker),
                            ('nativeSourceBlockersV1', native_source_blocker)):
        blocker = classify(row)
        if blocker is not None:
            yield field, blocker


def row_kind(row):
    """Validate only the producer's known shape; never infer missing fields."""
    if row.get('event') in LEASE_EVENTS:
        phase = row.get('phase')
        if not isinstance(phase, str) or (phase not in LEASE_PHASES and
                                         phase not in LEASE_STAGE_ROLES and phase not in RETURN_DIAGNOSTIC_ROLES):
            return 'lease-phase-out-of-scope'
        if (row.get('verificationScope') != 'config-and-cycle-command-only' or
                row.get('externalInputBlocked') != 'unverified' or row.get('desktopMouse') is True or
                row.get('helperOperation') in ('selected-xusb-cold-return-port-cycle', 'selected-xusb-post-hide-port-cycle') or
                not positive(row.get('edge')) or not positive(row.get('producerPowerGeneration'))):
            return 'lease-correlation-unverified'
        # This GPD repair receipt reads back the current application's
        # registration before the hide. It does not read game input or prove
        # either a visibility write or a post-close controller restore.
        if phase == 'reader-registration-verified' and (
                row.get('event') != 'native-foreground-isolation' or row.get('family') != 'gpd' or
                row.get('reason') != 'current-native-reader-restored'):
            return 'lease-correlation-unverified'
        if (phase == 'game-source-refresh-wait' and
                row.get('reason') != 'current-same-root-game-interface'):
            return 'lease-correlation-unverified'
        if phase in RETURN_DIAGNOSTIC_ROLES:
            return 'return-diagnostic'
        return 'lease-stage' if phase in LEASE_STAGE_ROLES else 'lease-observation'
    if row.get('event') == OVERLAY_ANCHOR:
        if 'summonGeneration' not in row:
            return 'legacy-anchor'
        if (row.get('inputMechanism') == 'original-native-ui' and
                row.get('isolationMode') in ('original', 'light-no-game') and
                positive(row.get('summonGeneration')) and positive(row.get('powerGeneration'))):
            return 'anchor'
        return 'invalid-anchor'
    if not uint64(row.get('schema')) or row['schema'] != 1:
        return 'unrecognized-schema'
    if not positive(row.get('edge')) or not positive(row.get('isolationPower')):
        return 'invalid-admission'
    if row.get('phase') == 'overlay-edge':
        if (positive(row.get('summonGeneration')) and type(row.get('uiOutputOwnedAtEdge')) is bool and
                row.get('scope') == OVERLAY_SCOPE):
            return 'overlay-edge'
    if row.get('phase') == 'worker-decision':
        reason = row.get('reason')
        if (isinstance(reason, str) and reason in REASONS and uint64(row.get('suspendSerial')) and
                row.get('scope') == WORKER_SCOPE and all(type(row.get(k)) is bool for k in WORKER_FLAGS)):
            if reason == 'initial-predicate-passed' and (
                    not all(row[k] for k in ('uiOwned', 'nativeChoice', 'powerReady')) or
                    any(row[k] for k in ('virtualEnabled', 'exitFence', 'borrowBusy', 'hostPresent',
                                         'journalActive', 'quarantined', 'coldTargetReturnPending',
                                         'nativeVisibilityReturnPending'))):
                return 'invalid-admission'
            flag = REASON_FLAG.get(reason)
            if flag is not None and row[flag[0]] is not flag[1]:
                return 'invalid-admission'
            return 'worker-decision'
    return 'invalid-admission'


def return_diagnostic_examples(rows):
    """First and last encountered witnesses per fixed event/phase; not a clock sort or terminal proof."""
    slots = {}
    for row, locator in rows:
        phase = row['phase']
        example = dict(event=row['event'], phase=phase, role=RETURN_DIAGNOSTIC_ROLES[phase],
                       reason=reported_stage_token(row.get('reason')), reportedTimeLocal=reported_local(row), locator=locator)
        key = row['event'], phase
        if key not in slots:
            slots[key] = [example, None]
        else:
            slots[key][1] = example
    return [example for pair in slots.values() for example in pair if example is not None]


def receipt_wall_relation(stamp, operator_clock):
    if stamp is None:
        return 'unqualified-local-time'
    # Two-field clocks are exact; field notes carry the reported label's precision.
    equal = [key for key, boundary, *precision in operator_clock
             if stamp >= boundary and (stamp - boundary).total_seconds() < (precision[0] if precision else 1) / 1_000_000]
    if equal:
        return 'same-local-label-as-' + '-and-'.join(equal)
    previous = None
    for key, boundary, *_ in operator_clock:
        if stamp < boundary:
            return 'before-' + key if previous is None else 'between-' + previous + '-and-' + key
        previous = key
    return 'after-' + previous


def operator_worker_evidence(records, operator_clock):
    overlay_bounds = tuple(entry for entry in operator_clock if entry[0] in ('overlayOpen', 'overlayClose'))
    buckets = {}
    virtual_facts = Counter()
    for row, locator in records:
        time = reported_local(row)
        stamp = local_stamp(time)
        overlay_relation = receipt_wall_relation(stamp, overlay_bounds)
        intent = 'enabled' if row['virtualEnabled'] else 'disabled'
        if overlay_relation == 'between-overlayOpen-and-overlayClose':
            virtual_facts[intent] += 1
        elif overlay_relation.startswith('same-local-label-as-') or overlay_relation == 'unqualified-local-time':
            virtual_facts[intent + 'Unordered'] += 1
        reason, relation = row['reason'], receipt_wall_relation(stamp, operator_clock)
        group = buckets.setdefault((reason, relation),
            dict(reason=reason, operatorClockRelation=relation, rows=0, examples=[]))
        witness = dict(reportedTimeLocal=time, locator=locator)
        group['rows'] += 1
        if len(group['examples']) < 2:
            group['examples'].append(witness)
        else:
            group['examples'][1] = witness
    for group in buckets.values():
        group['examplesOmitted'] = group['rows'] - len(group['examples'])
    return [buckets[key] for key in sorted(buckets)], dict(virtual_facts)


def game_source_refresh_attempts(stages, leases):
    """Pair retained receipts within one qualified lease and physical member."""
    attempts = defaultdict(lambda: ([], []))
    for slot, records in enumerate((stages, leases)):
        for row, locator in records:
            if row.get('helperOperation') != 'game-interface-refresh':
                continue
            if slot == 0:
                if row['phase'] != 'game-source-refresh-wait':
                    continue
            elif (row['phase'] not in ('refresh-completed', 'refresh-failed') or
                    row.get('reason') != 'same-helper-terminal-receipt'):
                continue
            identity = reported_refresh_attempt(row)
            if 'refreshAttemptId' not in identity or not positive(identity.get('refreshAttemptEdge')):
                continue
            key = row['event'], identity['refreshAttemptEdge'], identity['refreshAttemptId']
            attempts[key][slot].append(dict(phase=row['phase'], reportedTimeLocal=reported_local(row), locator=locator))
    counts, examples = Counter(), []
    for (event, edge, attempt), (waits, terminals) in attempts.items():
        if not waits:
            continue
        if len(waits) > 1 or len(terminals) > 1:
            state = 'ambiguous-retained-receipts'
        elif not terminals:
            state = 'terminal-not-retained-for-pair'
        else:
            start, end = waits[0]['locator'], terminals[0]['locator']
            member_fields = ('archiveSha256', 'member', 'archiveEntryOccurrence')
            if any(start[field] != end[field] for field in member_fields):
                state = 'different-retained-members'
            elif start['byteOffset'] >= end['byteOffset']:
                state = 'terminal-not-after-wait-in-member'
            else:
                state = terminals[0]['phase']
        counts[state] += 1
        if len(examples) < MAX_WORKER_EXAMPLES:
            examples.append(dict(event=event, refreshAttemptEdge=edge, refreshAttemptId=attempt, state=state,
                                 waitRows=len(waits), terminalRows=len(terminals), wait=waits[0],
                                 terminal=terminals[0] if len(terminals) == 1 else None))
    if counts:
        return dict(scope='retained same-lease helper receipts; pair requires matching attempt and physical member order',
                    countsByState=dict(counts), examples=examples, examplesOmitted=sum(counts.values())-len(examples))
    return None


def scoped_lease_phase_evidence(lease_groups, action_window, operator_clock=()):
    """Count every indexed qualified record; display at most two witnesses per bucket."""
    start, end = action_window
    groups = {}
    operator_groups = {}
    for kind, records in lease_groups:
        for row, locator in records:
            time = reported_local(row)
            stamp = local_stamp(time)
            relation = ('unqualified-time' if stamp is None else 'before' if stamp < start else
                        'at-or-after' if stamp >= end else 'in-window')
            event, phase = row['event'], row['phase']
            group = groups.setdefault((kind, event, phase, relation),
                                      dict(kind=kind, event=event, phase=phase, windowRelation=relation,
                                           rows=0, examples=[]))
            witness = dict(reportedTimeLocal=time, locator=locator,
                           reason=reported_stage_token(row.get('reason')), **reported_refresh_attempt(row))
            blockers = tuple(indexed_lease_stage_blockers(row)) if kind == 'lease-stage' else ()
            buckets = [group]
            if operator_clock:
                label = receipt_wall_relation(stamp, operator_clock)
                buckets.append(operator_groups.setdefault((kind, event, phase, label),
                    dict(kind=kind, event=event, phase=phase, operatorClockRelation=label, rows=0, examples=[])))
            for bucket in buckets:
                bucket['rows'] += 1
                for field, blocker in blockers:
                    count_blocker(bucket, field, blocker, witness, row)
                cause = witness['reason']
                if phase in ROLLBACK_CAUSE_PHASES and cause in ROLLBACK_CAUSES:
                    counted = bucket.setdefault('rollbackCausesV1', {}).setdefault(cause,
                        dict(rows=0, firstEncountered=witness))
                    counted['rows'] += 1
                if len(bucket['examples']) < 2:
                    bucket['examples'].append(witness)
                else:
                    bucket['examples'][1] = witness
    for group in (*groups.values(), *operator_groups.values()):
        group['examplesOmitted'] = group['rows'] - len(group['examples'])
    result = dict(scope='Exact producer-power/edge indexed low-lane records. First/last encountered per '
                      'event, phase and window relation; not clock order, continuous state, or physical outcome.',
                groups=[groups[key] for key in sorted(groups)])
    if operator_clock:
        result['operatorClockGroupsV1'] = [operator_groups[key] for key in sorted(operator_groups)]
    return result


def unlinked_worker_window(records, window):
    """Index unmatched worker receipts before applying display-example limits."""
    start, end = window
    row_counts, groups = Counter(), {}
    for (power, edge), row, locator in records:
        label = reported_local(row)
        stamp = local_stamp(label)
        relation = ('unqualified-time' if stamp is None else 'before' if stamp < start else
                    'at-or-after' if stamp >= end else 'in-window')
        reason = row['reason']
        row_counts[relation] += 1
        group = groups.setdefault((relation, reason), dict(windowRelation=relation, reason=reason, rows=0, examples=[]))
        group['rows'] += 1
        example = dict(isolationPower=power, edge=edge, suspendSerial=row['suspendSerial'],
                       reportedTimeLocal=label, locator=locator)
        if len(group['examples']) < 2:
            group['examples'].append(example)
        else:
            group['examples'][1] = example
    return dict(actionWindow=dict(startLocal=start.isoformat(), endLocalExclusive=end.isoformat()),
                rowsByRelation=dict(row_counts), groups=[group for _, group in sorted(groups.items())],
                scope='All indexed same-writer low-lane worker rows without a retained qualified overlay edge. '
                      'Window tags are context only, not action linkage, causation, or hardware evidence.')


def lease_window_relation(label, action_window):
    if action_window is None:
        return 'whole-retained-index'
    stamp = local_stamp(label)
    return ('unqualified-time' if stamp is None else 'before' if stamp < action_window[0] else
            'at-or-after' if stamp >= action_window[1] else 'in-window')


def unlinked_lease_receipts(edges, lease_groups, action_window):
    """Keep isolated downstream evidence without assigning it to a UI action."""
    groups = {}
    for kind, by_key in lease_groups:
        for (power, edge), records in by_key.items():
            if (power, edge) in edges:
                continue
            for row, locator in records:
                label = reported_local(row)
                relation = lease_window_relation(label, action_window)
                group = groups.setdefault((kind, relation), dict(kind=kind, windowRelation=relation, rows=0,
                                                                  rowsByPhase=Counter(), exampleSlots={}))
                phase, event = row['phase'], row['event']
                group['rows'] += 1
                group['rowsByPhase'][phase] += 1
                # Finite event/phase tokens are validated before insertion; a flood
                # of preparation rows must not hide a different failure phase.
                example = dict(edge=edge, producerPowerGeneration=power, event=event, phase=phase,
                               reason=reported_stage_token(row.get('reason')), reportedTimeLocal=label, locator=locator)
                if kind == 'lease-stage':
                    for field, blocker in indexed_lease_stage_blockers(row):
                        count_blocker(group, field, blocker, example, row)
                slot = group['exampleSlots'].get((event, phase))
                if slot is None:
                    group['exampleSlots'][event, phase] = [example, None]
                else:
                    slot[1] = example
    if not groups:
        return None
    published = []
    for _, group in sorted(groups.items()):
        examples = [example for pair in group.pop('exampleSlots').values() for example in pair if example is not None]
        published.append(dict(group, examples=examples, examplesOmitted=group['rows']-len(examples)))
    return dict(actionWindow=None if action_window is None else dict(startLocal=action_window[0].isoformat(),
                    endLocalExclusive=action_window[1].isoformat()), groups=published,
                scope='Exact export-writer low-frequency lease receipts without a retained overlay edge of the same '
                      'producer power and edge. Witnesses are first/last encountered per event and phase, not clock order. '
                      'No operator attribution, worker or physical outcome proof.')


def unjoined_lease_stage_blockers(rejected_edges, stages, action_window):
    groups_by_field = defaultdict(dict)
    for (power, edge), state in rejected_edges.items():
        for row, locator in stages[power, edge]:
            for field, blocker in indexed_lease_stage_blockers(row):
                label = reported_local(row)
                relation = lease_window_relation(label, action_window)
                group = groups_by_field[field].setdefault((state, relation),
                    dict(linkState=state, windowRelation=relation))
                count_blocker(group, field, blocker, dict(edge=edge, producerPowerGeneration=power,
                    event=row['event'], reportedTimeLocal=label, locator=locator), row)
    return {field: dict(actionWindow=None if action_window is None else dict(startLocal=action_window[0].isoformat(),
                    endLocalExclusive=action_window[1].isoformat()), groups=[g for _, g in sorted(groups.items())],
                scope='Same export writer and low-frequency lease stage. A same-key overlay edge exists but the '
                      'overlay join was rejected. Window labels are context only, not action linkage or physical proof.')
            for field, groups in groups_by_field.items()}


def annotate_surface_export_overlap(admission, renderer):
    """Attach positive late/same-tick renderer witnesses; never infer a cutoff."""
    if not admission:
        return
    view = renderer.get('exportWriterEvidenceV1', {}).get('exportStartRelationV1', {})
    if view.get('state') != 'indexed-retained-probe-key-ticks':
        return
    by_binding = defaultdict(list)
    for example in view['sameOrLaterExamples']:
        request = example['request'] or {}
        witness = request.get('witness', {})
        if (example['pairState'] == 'ambiguous-or-conflicting' or not positive(request.get('observedPowerGeneration')) or
                not re.fullmatch(r'native-lifecycle\.log(?:\.(?:prev|previous|[0-9]+))?', witness.get('file', '')) or
                not uint64(witness.get('byteOffset')) or not positive(witness.get('byteLength')) or
                not re.fullmatch(r'[a-f0-9]{64}', witness.get('rawLineSha256', ''))):
            continue
        by_binding[request['observedPowerGeneration'], example['session']].append(dict(
            relation=example['relation'], requestedTick=example['requestedTick'],
            requestTickMinusExportStartMs=example['requestTickMinusExportStartMs'], witness=witness))
    surfaces = admission.get('surfaceSessionContextV1', {}).get('examples', [])
    edge_examples = admission.get('actionWindowEdgesV1', {}).get('examples', [])
    for binding in (*surfaces, *(x.get('surfaceSessionV1', {}) for x in edge_examples)):
        if binding.get('state') != 'binding-receipts-retained':
            continue
        matched = by_binding.get((binding['bindingPower'], binding['session']))
        if not matched:
            continue
        binding['rendererExportOverlapWitnessesV1'] = dict(exportStartedTickMs=view['exportStartedTickMs'],
            probeRequests=matched, scope='Positive retained same-writer/power/session probe examples only. '
                  'Probe tick is not the summon, input, close or export cutoff time; absence is uninformative.')


def surface_identity(row):
    """The binding power is not necessarily the writer's power at close."""
    presentation = row.get('presentation')
    binding = presentation.get('overlay') if isinstance(presentation, dict) else None
    if not isinstance(binding, dict) or not all(positive(binding.get(k)) for k in ('power', 'session')):
        return None
    power, session = binding['power'], binding['session']
    if row['phase'] == 'hide-request':
        return (power, session, None) if row.get('recordedAfterDispatch') is True else None
    if (binding.get('originalUiInput') is not True or binding.get('visualProbe') is not False or
            not positive(binding.get('originalUiToken'))):
        return None
    return power, session, binding['originalUiToken']


class SurfaceEvidence:
    """Independent low-lane index; surface overload never invalidates worker joins."""
    def __init__(self, limit):
        self.limit = limit
        self.rows = []
        self.overflow = 0
        self.index = defaultdict(list)
        self.sessions = defaultdict(set)
        self.actions = defaultdict(set)
        self.state = None

    def select(self, row, low, writer):
        phase = row.get('phase')
        if not low or writer != 'export-writer' or not isinstance(phase, str) or phase not in SURFACE_PHASES:
            return None
        key = surface_identity(row)
        if key is None:
            return None
        if len(self.rows) >= self.limit:
            self.overflow += 1
            return None
        selected = [key, row, None]
        self.rows.append(selected)
        return selected

    def summarize(self, writer_known, duplicate, window):
        self.index.clear()
        self.sessions.clear()
        self.actions.clear()
        no_locator = sum(not loc for _, _, loc in self.rows)
        self.state = ('export-writer-unresolved' if not writer_known else
                      'ambiguous-native-low-members' if duplicate else
                      'surface-index-budget-exceeded' if self.overflow else
                      'surface-byte-location-unresolved' if no_locator else 'inspected')
        scope = ('Existing surface receipts only; no new sampling. Binding power/token identifies the summon; '
                 'binding power/session identifies a hide request. Not worker delivery, visibility to the user, '
                 'isolation, or game input return proof.')
        result = dict(state=self.state, rowsOverLimit=self.overflow, rowsWithoutByteLocator=no_locator, scope=scope,
                      actionWindow=None if window is None else
                      dict(startLocal=window[0].isoformat(), endLocalExclusive=window[1].isoformat()))
        if self.state != 'inspected':
            return result
        phase_counts = Counter()
        touching = set()
        for (power, session, token), row, loc in self.rows:
            key = power, session
            self.index[key].append((row, loc))
            if token is not None:
                self.sessions[key].add(token)
                self.actions[power, token].add(key)
            stamp = local_stamp(reported_local(row))
            if window is None or (stamp is not None and window[0] <= stamp < window[1]):
                phase_counts[row['phase']] += 1
                touching.add(key)
        # Include by exact key, even when a receipt has a wall label outside
        # the requested window. The summary counts above are in-window only.
        keys = sorted(touching & self.sessions.keys())
        result.update(rowsByPhase=dict(phase_counts), bindingSessionsTouchingWindow=len(keys),
                      examples=[self.binding(key, window) for key in keys[:MAX_EXAMPLES]],
                      examplesOmitted=max(0, len(keys)-MAX_EXAMPLES))
        return result

    def binding(self, key, window, operator_clock=()):
        power, session = key
        tokens = self.sessions[key]
        if len(tokens) != 1:
            return dict(state='ambiguous-surface-session', bindingPower=power, session=session)
        token = next(iter(tokens))
        bucket = defaultdict(list)
        counts = Counter()
        clock_groups = {}
        targets = {}
        unqualified_target_rows = 0
        for row, loc in self.index[key]:
            phase = row['phase']
            counts[phase] += 1
            if phase != 'hide-request':
                # The producer intentionally emits only session/power for a
                # hide request. Never fill another receipt's target from it,
                # writer identity, row proximity, or a recycled window handle.
                binding = row['presentation']['overlay']
                pid, birth = binding.get('targetPid'), binding.get('targetBirth')
                if positive(pid) and pid <= 0xffffffff and positive(birth):
                    target = targets.setdefault((pid,birth),dict(targetPid=pid,targetBirth100ns=str(birth),
                        rows=0,firstEncounteredLocator=loc))
                    target['rows'] += 1
                else:
                    unqualified_target_rows += 1
            if len(bucket[phase]) >= 2 and not operator_clock:
                continue
            time = reported_local(row)
            stamp = local_stamp(time)
            relation = ('unqualified-time' if stamp is None else 'whole-retained-index' if window is None else
                        'before' if stamp < window[0] else 'at-or-after' if stamp >= window[1] else 'in-window')
            facts = {k: row[k] for k in ('carrierVisible', 'originalParentRestored') if type(row.get(k)) is bool}
            observed_power = row['powerGeneration'] if positive(row.get('powerGeneration')) else None
            example = dict(phase=phase, locator=loc, reportedTimeLocal=time, windowRelation=relation,
                           reason=reported_stage_token(row.get('reason')), observedPowerGeneration=observed_power,
                           **facts)
            if phase == 'hide-request':
                example['recordedAfterDispatch'] = True
                entrypoint = reported_stage_token(row.get('entrypoint'))
                if entrypoint is not None:
                    example['reportedEntrypoint'] = entrypoint
                dismiss_us = row.get('dismissUs')
                if uint64(dismiss_us):
                    example['reportedDismissUs'] = dismiss_us
            if phase == 'surface-return':
                hresult = row.get('hresult')
                if type(hresult) is int and -(1 << 31) <= hresult < (1 << 31):
                    example['reportedRetargetHresult'] = hresult
                for source, output in (('prepareReturnUs', 'reportedPrepareReturnUs'),
                                       ('retargetUs', 'reportedRetargetUs')):
                    value = row.get(source)
                    if uint64(value):
                        example[output] = value
            if len(bucket[phase]) < 2:
                bucket[phase].append(example)
            if operator_clock:
                clock_relation = receipt_wall_relation(stamp, operator_clock)
                power_relation = ('unreported' if observed_power is None else
                                  'same-binding-power' if observed_power == power else 'different-binding-power')
                group = clock_groups.setdefault((phase, clock_relation, power_relation),
                    dict(phase=phase, operatorClockRelation=clock_relation, observedPowerRelation=power_relation,
                         rows=0, examples=[]))
                group['rows'] += 1
                if len(group['examples']) < 2:
                    group['examples'].append(example)
                else:
                    group['examples'][1] = example
        target_state = ('target-identity-conflict' if len(targets) > 1 else
                        'target-identity-unreported-or-invalid' if not targets else
                        'one-target-reported-incomplete' if unqualified_target_rows else 'one-target-reported')
        target_identity = dict(state=target_state, distinctQualifiedTargetIdentities=len(targets),
                               rowsWithoutQualifiedIdentity=unqualified_target_rows,
                               targetIdentities=list(targets.values())[:4],
                               targetIdentitiesOmitted=max(0,len(targets)-4),
                               scope='Reported captured target PID and creation time for retained binding receipts; '
                                     'not live foreground continuity or game input proof.')
        result = dict(state='binding-receipts-retained', bindingPower=power, session=session, summonGeneration=token,
                      rowsByPhase=dict(counts), receiptExamplesByPhase=dict(bucket), retainedTargetIdentityV1=target_identity)
        if operator_clock:
            result['indexedOperatorClockV1'] = dict(
                scope='All retained receipts for this exact binding, including out-of-window labels. Equal labels do not '
                      'establish order; neither carrier visibility nor parent restore proves physical game input return.',
                groups=[group for _, group in sorted(clock_groups.items())])
        return result

    def for_summon(self, power, token, window, operator_clock=()):
        if self.state != 'inspected':
            return dict(state=self.state)
        keys = self.actions.get((power, token), ())
        if len(keys) != 1:
            return dict(state='ambiguous-surface-summon' if keys else 'surface-binding-not-retained')
        return self.binding(next(iter(keys)), window, operator_clock)


class AdmissionEvidence:
    def __init__(self, *, duplicate_low_members=False, row_limit=MAX_JOIN_ROWS):
        self.counts = Counter()
        self.rows = []
        self.row_limit = row_limit
        self.overflow = 0
        self.stage_rows = []
        self.stage_overflow = 0
        self.return_rows = []
        self.return_overflow = 0
        self.duplicate_low_members = duplicate_low_members
        self.surface = SurfaceEvidence(self.row_limit)

    def select(self, row, *, low, writer_relation):
        if row.get('event') == SURFACE_EVENT:
            return self.surface.select(row, low, writer_relation)
        kind = row_kind(row)
        self.counts[(kind, writer_relation, 'native-low' if low else 'native-detail')] += 1
        if not low or writer_relation != 'export-writer' or kind not in ('anchor', 'overlay-edge', 'worker-decision', 'lease-observation', 'lease-stage', 'return-diagnostic'):
            return None
        if kind == 'return-diagnostic':
            if len(self.return_rows) >= self.row_limit:
                self.return_overflow += 1
                return None
            selected = [kind, row, None]
            self.return_rows.append(selected)
            return selected
        if kind == 'lease-stage':
            if len(self.stage_rows) >= self.row_limit:
                self.stage_overflow += 1
                return None
            selected = [kind, row, None]
            self.stage_rows.append(selected)
            return selected
        if len(self.rows) >= self.row_limit:
            self.overflow += 1
            return None
        selected = [kind, row, None]
        self.rows.append(selected)
        return selected

    def summarize(self, *, export_writer_known, action_window=None, operator_clock=()):
        if (not self.counts and not self.surface.rows and not self.surface.overflow and
                not (action_window is not None and self.duplicate_low_members)):
            return None
        result = dict(schemaVersion=1, scope='retained-export-writer-native-lifecycle;exact-key-join-not-hardware-proof',
                      state='inspected', rowLimit=self.row_limit, rowsOverLimit=self.overflow,
                      retainedRecordCounts=[dict(kind=k, writerRelation=w, lane=l, rows=n)
                                            for (k,w,l),n in sorted(self.counts.items())],
                      duplicateLowMembers=self.duplicate_low_members, workerRowsWithoutOverlayEdge=None,
                      linksByState={}, reasonsOnLinkedEdges={}, unlinkedWorkerReasonCounts={},
                      examples=[], examplesOmitted=0, leasePhasesOnLinkedEdges={}, leaseStagesOnLinkedEdges={},
                      leaseStageRowsOverLimit=self.stage_overflow, leaseStageRowsWithoutByteLocator=0,
                      returnDiagnosticRowsOverLimitV1=self.return_overflow, returnDiagnosticRowsWithoutByteLocatorV1=0,
                      leasePhasesOnAnchoredEdgesWithoutWorkerV1={}, leaseStagesOnAnchoredEdgesWithoutWorkerV1={},
                      workerTerminalProven=False, gameInputProven=False, candidateDeliveriesProven=False)
        surface = self.surface.summarize(export_writer_known, self.duplicate_low_members, action_window)
        result['surfaceSessionContextV1'] = surface
        if not export_writer_known or self.duplicate_low_members or self.overflow:
            result['state'] = ('export-writer-unresolved' if not export_writer_known else
                               'ambiguous-native-low-members' if self.duplicate_low_members else 'join-budget-exceeded')
            return result
        anchors, edges, workers, leases, stages, returns = (defaultdict(list) for _ in range(6))
        for _, row, loc in self.return_rows:
            if loc:
                returns[row['producerPowerGeneration'], row['edge']].append((row, loc))
            else:
                result['returnDiagnosticRowsWithoutByteLocatorV1'] += 1
        discovery_counts, discovery_examples = defaultdict(Counter), {}
        evaluation_counts, evaluation_examples = defaultdict(Counter), {}
        cache_counts, cache_examples = Counter(), {}
        paired_counts, paired_examples = defaultdict(Counter), {}
        for _, row, loc in self.stage_rows:
            if loc:
                stages[row['producerPowerGeneration'], row['edge']].append((row, loc))
                if row['event'] == 'native-foreground-isolation' and (blocker := native_source_blocker(row)):
                    state = native_source_discovery_state(row)
                    discovery_counts[blocker][state] += 1
                    discovery_examples.setdefault(blocker, {}).setdefault(state, loc)
                    evaluation = native_source_evaluation_state(row)
                    evaluation_counts[blocker][evaluation] += 1
                    evaluation_examples.setdefault(blocker, {}).setdefault(evaluation, loc)
                    if blocker == 'no-native-game-source':
                        cache = source_refusal_cache_state(row)
                        cache_counts[cache] += 1
                        cache_examples.setdefault(cache, loc)
                        paired_counts[state][cache] += 1
                        paired_examples.setdefault(state, {}).setdefault(cache, loc)
            else:
                result['leaseStageRowsWithoutByteLocator'] += 1
        if discovery_counts:
            result['nativeSourceDiscoveryIntakeV1'] = dict(
                scope='Byte-located retained low-frequency source refusals by the export writer; '
                      'not unique attempts, an action-window match, device absence or isolation proof.',
                rowsByBlockerAndState={blocker: dict(counts) for blocker, counts in discovery_counts.items()},
                firstLocationByBlockerAndState=discovery_examples,
                sourceEvaluationV1=dict(
                    rowsByBlockerAndState={blocker: dict(counts) for blocker, counts in evaluation_counts.items()},
                    firstLocationByBlockerAndState=evaluation_examples),
                leaseStageRowsOverLimit=self.stage_overflow,
                leaseStageRowsWithoutByteLocator=result['leaseStageRowsWithoutByteLocator'])
            if cache_counts:
                result['nativeSourceDiscoveryIntakeV1']['noNativeGameSourceCacheV1'] = dict(
                    rowsByState=dict(cache_counts), firstLocationByState=cache_examples,
                    sameRowByDiscoveryAndCacheV1=dict(
                        rowsByState={state: dict(counts) for state, counts in paired_counts.items()},
                        firstLocationByState=paired_examples,
                        scope='Same retained refusal row only; not a same-action or physical-device conclusion.'),
                    scope='Existing input cache observations on the same retained refusal rows; '
                          'not HID enumeration, device absence, game input, or a capture recommendation.')
        unresolved_locator = 0
        for kind, row, loc in self.rows:
            # A non-byte-backed row cannot silently supply a join key.
            if not loc:
                unresolved_locator += 1
                continue
            if kind == 'anchor':
                anchors[row['powerGeneration'], row['summonGeneration']].append((reported_local(row), loc))
            elif kind == 'overlay-edge':
                edges[row['isolationPower'], row['edge']].append((row,loc))
            elif kind == 'worker-decision':
                workers[row['isolationPower'], row['edge']].append((row,loc))
            else:
                leases[row['producerPowerGeneration'], row['edge']].append((row,loc))
        result['rowsWithoutByteLocator'] = unresolved_locator
        if unresolved_locator:
            result['state'] = 'byte-location-unresolved'
            return result
        unlinked_leases = unlinked_lease_receipts(edges, (
            ('lease-observation', leases), ('lease-stage', stages), ('return-diagnostic', returns)), action_window)
        if unlinked_leases is not None:
            result['unlinkedLeaseReceiptsV1'] = unlinked_leases
        if not edges and not workers:
            result['state'] = ('unlinked-lease-receipts-retained' if unlinked_leases is not None else
                               'no-new-admission-receipts-retained')
        states, reasons, phases, stage_counts = Counter(), Counter(), Counter(), Counter()
        without_worker_phases, without_worker_stages = Counter(), Counter()
        unlinked = [(key, w, where) for key, values in workers.items() if key not in edges for w, where in values]
        result['workerRowsWithoutOverlayEdge'] = len(unlinked)
        result['unlinkedWorkerReasonCounts'] = dict(Counter(w['reason'] for _, w, _ in unlinked))
        if unlinked:
            if action_window is not None:
                result['indexedUnlinkedWorkerWindowV1'] = unlinked_worker_window(unlinked, action_window)
            result['unlinkedWorkerEvidenceV1'] = dict(
                scope='Same writer and valid low lane; exact edge key has no retained qualified overlay-edge. '
                      'Examples are not joined to an operator action even if local wall-clock labels overlap.',
                examples=[dict(isolationPower=key[0], edge=key[1], reason=w['reason'],
                               suspendSerial=w['suspendSerial'], reportedTimeLocal=reported_local(w), locator=where)
                          for key, w, where in unlinked[:MAX_WORKER_EXAMPLES]],
                examplesOmitted=max(0,len(unlinked)-MAX_WORKER_EXAMPLES))
        edges_for_summon = Counter((row['isolationPower'], row['summonGeneration'])
                                   for edge_rows in edges.values() for row,_ in edge_rows)
        # Count action anchors with no edge separately. A different, successful
        # edge in the same window cannot explain these UI requests.
        unlinked_requests = [(power, summon, time, loc) for (power, summon), entries in anchors.items()
                             if (power, summon) not in edges_for_summon for time, loc in entries]
        result['unlinkedUiRequestRowsV1'] = len(unlinked_requests)
        scoped = None
        if action_window is not None:
            start, end = action_window
            scoped = dict(startLocal=start.isoformat(), endLocalExclusive=end.isoformat(),
                          edgesWithUnqualifiedOverlayTime=0, edgesTouchingWindow=0, examples=[], examplesOmitted=0)
            result['actionWindowEdgesV1'] = scoped

            def inside(stamp):
                return stamp is not None and start <= stamp < end

            counts = Counter()
            examples = defaultdict(list)
            for power, summon, time, loc in unlinked_requests:
                stamp = local_stamp(time)
                relation = ('unqualified-time' if stamp is None else 'in-window' if inside(stamp) else 'outside-window')
                counts[relation] += 1
                if relation != 'outside-window' and len(examples[relation]) < MAX_UI_REQUEST_EXAMPLES:
                    examples[relation].append(dict(isolationPower=power, summonGeneration=summon,
                                                   reportedTimeLocal=time, windowRelation=relation, locator=loc))
            items = examples['in-window'] + examples['unqualified-time']
            if counts:
                scoped['unlinkedUiRequestsV1'] = dict(
                    rowsByRelation=dict(counts), examples=items,
                    examplesOmitted=counts['in-window'] + counts['unqualified-time'] - len(items),
                    scope='Exact low-frequency UI anchors without a retained same-key overlay edge. '
                          'Does not prove the worker did not run or the edge was never emitted.')

        rejected_stage_edges = {}
        for key, edge_rows in edges.items():
            power, edge = key
            related = workers.get(key, ())
            matching_leases = leases.get(key, ())
            matching_stages = stages.get(key, ())
            matching_returns = returns.get(key, ())
            for row, loc in edge_rows:
                summon = row['summonGeneration']
                candidates = anchors.get((power,summon), ())
                worker_serials = {w['suspendSerial'] for w,_ in related}
                if len(edge_rows) != 1:
                    state = 'ambiguous-overlay-edge'
                elif edges_for_summon[power,summon] > 1:
                    state = 'ambiguous-edges-for-summon'
                elif len(candidates) > 1:
                    state = 'ambiguous-summon-anchor'
                elif not candidates:
                    state = 'summon-anchor-not-retained'
                elif len(worker_serials) > 1:
                    state = 'ambiguous-worker-suspend-serial'
                elif not related:
                    state = 'worker-decision-not-retained'
                else:
                    state = 'linked-worker-decisions'
                states[state] += 1
                lease_link_qualified = state in ('linked-worker-decisions', 'worker-decision-not-retained')
                if state == 'linked-worker-decisions':
                    reasons.update(w['reason'] for w,_ in related)
                    phases.update(w['phase'] for w,_ in matching_leases)
                    stage_counts.update(w['phase'] for w,_ in matching_stages)
                elif state == 'worker-decision-not-retained':
                    without_worker_phases.update(w['phase'] for w,_ in matching_leases)
                    without_worker_stages.update(w['phase'] for w,_ in matching_stages)
                elif matching_stages:
                    # Multiple rejected overlay rows must not multiply a single stage receipt.
                    rejected_stage_edges.setdefault(key, state)
                overlay_time = reported_local(row)
                keep_overview = len(result['examples']) < MAX_EXAMPLES
                keep_scoped = False
                if scoped is not None:
                    overlay_stamp = local_stamp(overlay_time)
                    scoped['edgesWithUnqualifiedOverlayTime'] += overlay_stamp is None
                    # Any exact-key anchor can touch the window, even when its identity is ambiguous.
                    if inside(overlay_stamp) or any(inside(local_stamp(t)) for t, _ in candidates):
                        scoped['edgesTouchingWindow'] += 1
                        keep_scoped = len(scoped['examples']) < MAX_EXAMPLES
                        scoped['examplesOmitted'] += not keep_scoped
                if keep_overview or keep_scoped:
                    diagnostics = return_diagnostic_examples(matching_returns) if lease_link_qualified else []
                    example = dict(returnDiagnosticObservationsV1=diagnostics,
                        returnDiagnosticRowsV1=len(matching_returns) if lease_link_qualified else 0,
                        returnDiagnosticExamplesOmittedV1=len(matching_returns)-len(diagnostics) if lease_link_qualified else 0,state=state, isolationPower=power, edge=edge, summonGeneration=summon,
                        overlay=loc, overlayTimeLocal=overlay_time, uiOutputOwnedAtEdge=row['uiOutputOwnedAtEdge'],
                        anchorCandidates=len(candidates), anchor=candidates[0][1] if len(candidates)==1 else None,
                        anchorTimeLocal=candidates[0][0] if len(candidates)==1 else None,
                        workerCandidates=len(related), workers=[dict(reason=w['reason'], suspendSerial=w['suspendSerial'],
                            facts={k:w[k] for k in WORKER_FLAGS}, reportedTimeLocal=reported_local(w), locator=where)
                            for w,where in related[:MAX_WORKER_EXAMPLES]] if state=='linked-worker-decisions' else [],
                        workerExamplesOmitted=max(0,len(related)-MAX_WORKER_EXAMPLES) if state=='linked-worker-decisions' else 0,
                        leaseLinkStateV1=(
                            'with-retained-worker' if state=='linked-worker-decisions' else
                            'anchored-edge-without-retained-worker' if lease_link_qualified else 'ambiguous-or-missing-anchor'),
                        leaseObservations=[dict(event=w['event'], phase=w['phase'], reportedTimeLocal=reported_local(w), locator=where,
                            **reported_refresh_attempt(w))
                            for w,where in matching_leases[:MAX_WORKER_EXAMPLES]] if lease_link_qualified else [],
                        leaseExamplesOmitted=max(0,len(matching_leases)-MAX_WORKER_EXAMPLES) if lease_link_qualified else 0,
                        leaseStageObservations=[dict(event=w['event'], phase=w['phase'],
                            role=LEASE_STAGE_ROLES[w['phase']], reason=reported_stage_token(w.get('reason')),
                            admissionBlocker=lease_stage_blocker(w),
                            reportedTimeLocal=reported_local(w), locator=where,
                            **reported_refresh_attempt(w))
                            for w,where in matching_stages[:MAX_WORKER_EXAMPLES]] if lease_link_qualified else [],
                        leaseStageExamplesOmitted=max(0,len(matching_stages)-MAX_WORKER_EXAMPLES)
                            if lease_link_qualified else 0)
                    if (lease_link_qualified and not self.stage_overflow and
                            not result['rowsWithoutByteLocator'] and not result['leaseStageRowsWithoutByteLocator']):
                        attempts = game_source_refresh_attempts(matching_stages, matching_leases)
                        if attempts is not None:
                            example['gameSourceRefreshAttemptsV1'] = attempts
                    if keep_overview:
                        if lease_link_qualified:
                            example['surfaceSessionV1'] = self.surface.for_summon(power, summon, None)
                        result['examples'].append(example)
                    if keep_scoped:
                        scoped_example = dict(example)
                        if lease_link_qualified:
                            scoped_example['surfaceSessionV1'] = self.surface.for_summon(
                                power, summon, action_window, operator_clock)
                            scoped_example['leasePhaseWindowEvidenceV1'] = scoped_lease_phase_evidence((
                                ('lease-observation', matching_leases), ('lease-stage', matching_stages),
                                ('return-diagnostic', matching_returns)), action_window, operator_clock)
                        if operator_clock and state == 'linked-worker-decisions':
                            worker_groups, virtual_facts = operator_worker_evidence(related, operator_clock)
                            scoped_example['operatorWindowWorkerVirtualFactsV1'] = virtual_facts
                            scoped_example['operatorClockWorkerGroupsV1'] = worker_groups
                        scoped['examples'].append(scoped_example)
        rejected_blockers = unjoined_lease_stage_blockers(rejected_stage_edges, stages, action_window)
        for field, name in (('hidInventoryBlockersV1', 'unjoinedHidInventoryStagesV1'),
                            ('nativeSourceBlockersV1', 'unjoinedNativeSourceStagesV1')):
            if field in rejected_blockers:
                result[name] = rejected_blockers[field]
        result['linksByState'] = dict(states)
        result['reasonsOnLinkedEdges'] = dict(reasons)
        result['leasePhasesOnLinkedEdges'] = dict(phases)
        result['leaseStagesOnLinkedEdges'] = dict(stage_counts)
        result['leasePhasesOnAnchoredEdgesWithoutWorkerV1'] = dict(without_worker_phases)
        result['leaseStagesOnAnchoredEdgesWithoutWorkerV1'] = dict(without_worker_stages)
        result['examplesOmitted'] = sum(states.values())-len(result['examples'])
        return result
