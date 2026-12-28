"""Route original field ZIPs to verified delivery packages; do not admit or modify them."""
import argparse
from collections import Counter
from contextlib import ExitStack
import hashlib
import json
import os
import re
from pathlib import Path
import stat
import sys
from zipfile import BadZipFile, ZipFile

if __name__ == '__main__':
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from check_log_field_inputs import (EXPORT_MANIFEST_NAME, MANIFEST_LIMIT, NATIVE_BUILD_MARKER, RUNNING_NATIVE_AVAILABILITY, SHA256,
                                    ZIP_READ_ERRORS, log_identity, package_identity, packaged_marker_reference,
                                    read_native_digest, running_native_observation, unreadable_archive_byte_evidence)
from measure_log_zip_delta import VerifiedZipChanged, verified_zip_stream, writer_source_cuts, qualify_writer_opens
from ai_log_reader import COST_ARCHIVE, checked_zip_member_bytes, manifest_operation_from_bytes, mouse_publication_digest


def missing_manifest_placement(entries):
    """Root identity cannot be borrowed from transport wrappers or case aliases."""
    count = Counter()
    examples = []
    for item in entries:
        if item.is_dir():
            continue
        raw_name = item.filename
        parts = raw_name.replace('\\', '/').split('/')
        if parts[-1].casefold() == EXPORT_MANIFEST_NAME.casefold():
            kind = 'nested-manifest-name' if len(parts) > 1 else 'noncanonical-root-manifest-name'
        elif raw_name == RUNNING_NATIVE_AVAILABILITY:
            kind = 'root-availability-without-manifest'
        else:
            continue
        count[kind] += 1
        if len(examples) < 8:
            examples.append(dict(kind=kind, member=raw_name[:256], memberNameTruncated=len(raw_name)>256))
    return dict(state='non-admitting-member-hints' if count else 'no-identity-member-name-hints',
                countsByKind=dict(count), examples=examples, examplesOmitted=sum(count.values())-len(examples),
                scope='Central-directory names only. Contents not inspected; no writer or delivery attribution.')


def container_hint(path, entries):
    # Directory hints only: no extraction, inner reads, identities or admission.
    if (COST_ARCHIVE.fullmatch(path.name) and len(entries)==3 and
            {item.filename for item in entries} == {'BEGIN.json','input-host-cost.log','END.json'}):
        return 'input-host-cost-volume-name-and-members'
    candidates = 0
    for item in entries:
        name = item.filename
        if '/' in name or '\\' in name or item.is_dir():
            continue
        folded = name.casefold()
        if folded.startswith('yemancc-logs-') and folded.endswith('.zip'):
            candidates += 1
    if candidates:
        return 'single-root-export-zip-name' if candidates == 1 else 'multiple-root-export-zip-names'


# Each literal is NUL-terminated in the compiled image. Manifest prefixes
# include '='; the row-only field must never be inferred from the queue.
_GATE_RETIRED_FAILURES = {'retired-timeout':'读取已失效，原请求超时','retired-error':'读取已失效，原请求出错'}
_GATE_MANUAL_READY = ('manual-ready-pending','manual-ready-deadline','manual-ready-mismatch')
_GATE_BLOCKED_READ = 'blocked-rejected-proof'
_GATE_DETAIL = (_GATE_BLOCKED_READ,'manual-ready-retired','manualRefreshV1','read-opposes-reply','pair-incomplete','rendererGateAppliedOrdinalV1','initialInvocation','rendererGateRecoveryV1','confirmation-deadline','confirmation-mismatch')+_GATE_MANUAL_READY+tuple(_GATE_RETIRED_FAILURES)
_GATE_IPC = ('gateRefusalV1','gateAdmissionV1','gateRetirementV1','hostFlagIssueV1','appliedOrdinalV1')
_GATE_RENDERER_ROLES = {'rendererGateAdmissionV1':'diagnostics','rendererGateRetirementV1':'diagnostics',
                        'rendererGateRuntimeOnlyV1':'diagnostics',
                        'rendererFanGateReadV1':'settings','rendererFanWritesV1':'settings','rendererGateDisplayV1':'settings','rendererGateDisplayWriteV1':'settings',
                        'rendererGateRecheckV1':'settings'}
_GATE_EXPORT = ('rendererGateRefusalV1','domainGateAdmissionV1','domainGateRetirementV1','fanHostFlagSyncV1','inputHostFlagSyncV1')+tuple(_GATE_RENDERER_ROLES)
_LOG_EVIDENCE_LITERALS = ('focusTraceOpenV1', 'oemBranchSamplesV1', 'processorV1', 'deckLaneV1', 'missingSelectionV1', 'deckTextV1', 'deckImplV1', 'rendererGateReadV1', 'rendererGatePowerV1', 'deckZeroAxesV1', 'rendererGateRecoveryV1', 'neptuneNoSampleReadV1', 'rendererFanGateV1', 'inputHostCostFlagV1', 'domainGateStartupV1', 'domainGateSaveV1', 'neptuneReadOmissionV1', 'rendererGateStagesV1', 'domainGateRequestsV1', 'virtualGateTicksV1=', 'logMaintenanceV1=', 'writerSizeClockV1',
                          'virtualEventOpenV1', 'gyroStatusAdmissionV1', 'rotationAtOpenV1', 'rotationCallsAtOpenV1',
                          'modeTransportWindowV1', 'manualOpen', 'readReusedHealthy', 'hintCountsV1', 'loaderExitKnownV1',
                          'loaderStopExitQueryErrorV1', 'loaderStopHadJobV1', 'loaderStopJobObservationV1',
                          'loaderRetentionV1', 'motionAdmissionRouteV1', 'selectorObservationV1', 'motionRuntimeEnabledV1', 'controllerEdgeV1', 'physicalMaskV1', 'neptunePairGateV1',
                          'neptuneSourceReadV1', 'neptuneSelectionV1', 'neptuneProcessorPathV1', 'gyroHostBindingV1', 'motionTriggerGateV1', 'notReadyAxesV1',
                          'readAttemptSequenceV1','controllerReadAttemptV1','oemCancelGateV1','windowsAgeGateV1','winrtProbeV1','queuedHintV1','resumeGateV1',
                          'desktopIsolationSequenceV1','outputNeutralPlanV1','busTicksV1',
                          'gateOrdinalV1','forwardedSequenceV1','preAdmissionFileTime100nsV1','readyCommitTickV1','gyroBusPowerV1','ignoredSuspendReceiptV1',
                          'domainGateAppliedV1','domainGateAtReadV1','domainGateObserverFaultsV1','detailRotationOrderV1','detailUnrotatedV1','bareSuspendTailV1','afterModeRead',
                          'neptuneSubmissionGuardV1','submissionGuardV1','busPowerV1','neptuneBusPowerV1','neptuneDetailWindowV1','neptuneDetailElapsedMsV1','detailFrameV1','priorDetailDecisionV1','priorDetailProgressV1','priorDeckExitV1','priorDeckFrameQuietV1','busRateTickV1','busRefV1','deckZeroSpacesV1','deckZeroCandidateV1','detailAdmissionV1','neptuneZeroTailV1','neptuneZeroBatchV1','neptuneZeroClockV1','neptuneUnobservedTailV1')


def _menu_field_coverage(menu):
    sources=('ymcc-steam-button','ymcc-quick-access')
    coverage=menu['writerCoverageV1']['menuConnectionChecksV1']['coverage']
    groups=[g for m in menu['members'].values() for g in m.get('menuConnectionChecksV1',{}).get('groups',())
            if g['reportedWriter']=='export-writer' and g['checkScope']=='steam-menu-completion']
    def project(selected):
        def both(state):
            return dict(manualOpen=state,readReusedHealthy=state)
        if coverage!='reviewed':
            return both(coverage)
        if not selected:
            return both('no-writer-completion')
        hints=set()
        outcomes=set()
        for group in selected:
            if group['source'] not in sources:
                return both('unqualified')
            hints.update(group['manualOpenHintV1']['states'])
            outcomes.update(group['outcomes'])
        manual={'reported' if s in ('reported-true','reported-false') else
                'absent' if s=='unreported' else s for s in hints}
        # Reuse is emitted only on true. Unmarked checks cannot contradict
        # a positive witness or independently establish a negative.
        reuse=('conflict' if 'conflicting-reuse' in outcomes else
               'unqualified' if outcomes & {'unqualified','conflicting-attempt'} else
               'reported' if 'reported-healthy-reuse' in outcomes else 'unreported')
        return dict(manualOpen=next(iter(manual)) if len(manual)==1 else 'mixed',readReusedHealthy=reuse)
    return project(groups),{source:project([g for g in groups if g['source']==source]) for source in sources}


def _mouse_append_context(availability,op,source):
    # The operation was matched against one canonical, checked availability
    # member. Do not fill missing failure writer identity from the manifest.
    from log_lane_audit import (native_append_failure_evidence,mouse_shortcut_append_failure_context,
                                mouse_context_append_failure_context)
    failure=native_append_failure_evidence(availability,dict(status='selected',selectedOccurrence=0),op['writerPid'])
    writer=str(op['writerPid']),op['writerProcessCreation100ns']
    raw=availability.get('nativeLogFailureEvidence')
    if isinstance(raw,dict) and raw.get('writerProcessCreation100ns')!=failure['writerProcessCreation100ns']:
        failure['writerLifetimeKnown']=False
    shortcut=mouse_shortcut_append_failure_context(failure,writer)
    context=mouse_context_append_failure_context(failure,writer)
    view=dict(shortcut=shortcut,contextAndRelease=context,availabilitySha256=source['sha256'],
              scope='Original Native append observations only. No Domain sink, event totals, lost rows or delivery inferred.')
    if shortcut['state'] in ('matching-first-failure-witness','no-matching-first-failure-witness'):
        # Buckets are not per-event counts. Report only whether any original
        # failures were observed, even when their first event was unnamed.
        view['anyNativeFailureObserved']=any(b['reported']['observedFailures']>0 for b in failure['buckets'])
    return view


def _mouse_observer_coverage(mouse):
    resident=mouse['lanes']['resident']
    if resident=='partial':
        return 'partial'
    states=set()
    for member in mouse['members'].values():
        for group in member.get('groups',()):
            if group['reportedWriter']!='export-writer':
                continue
            for relation in group.get('observerCoverageV1',{}):
                if relation=='no-observed-request':
                    continue  # Explicitly null pointer: sequence not applicable.
                if relation in ('same-key','different-sequence','different-power'):
                    states.add('reported')
                elif relation=='unreported':
                    states.add('absent')
                elif relation=='unexpected-field':
                    states.add('conflict')
                else:
                    states.add(relation)
    if states:
        return next(iter(states)) if len(states)==1 else 'mixed'
    return 'no-eligible-observer' if resident=='reviewed' else resident


def _tail_marker_sources(power,*,mode=False):
    # A later availability ring can evict a journal witness. Never require
    # both carriers or merge their timing records into a single observation.
    def summarize(rows):
        states=set()
        for row in rows:
            if 'bareSuspendTailV1' not in row:
                continue
            tail=row['bareSuspendTailV1']
            if not mode:
                states.add(tail['state'])
            elif tail['state']!='reported':
                states.add('unbound')
            else:
                states.add(tail.get('modeReadV1',{}).get('state','unreported'))
        return 'mixed' if len(states)>1 else next(iter(states),'no-qualified-row')

    export=power.get('exportSuspendTimingV1',{})
    history=power.get('dispatchHistoryV1',{})
    availability=('unverified' if export.get('state') in ('INVALID_DISPATCH_SNAPSHOT','EXPORT_OPERATION_NOT_BOUND')
                  else summarize(export.get('recent',())))
    journal=power.get('state','unverified')
    if journal=='reviewed':
        journal=(summarize(r.get('timingV1',{}) for r in history.get('receipts',()))
                 if not history or history['state']=='reviewed' else history['state'])
    sources=dict(availability=availability,journal=journal)
    states={availability} if availability not in ('no-qualified-row','unverified') else set()
    if power.get('state')=='reviewed' and history.get('state')=='reviewed' and journal!='no-qualified-row':
        states.add(journal)
    if not states:
        states=set(sources.values())-{'no-qualified-row'}
    return ('mixed' if len(states)>1 else next(iter(states),'no-qualified-row')),sources


def _resident_marker_coverage(power,gate):
    # Use only the opted-in resident scans. A gyro interval or a package
    # literal is not a substitute for a retained qualified row.
    def summarize(states):
        return 'mixed' if len(states)>1 else next(iter(states),'no-qualified-row')

    ordinal=(gate or {}).get('state','row-not-inspected')
    if ordinal=='reviewed':
        binding=gate['ordinalBindingV1']
        ordinal=binding['state']
        if ordinal in ('reviewed','no-keyed-rows'):
            states=set(binding['counts'])
            for key,label in (('invalidKeys','invalid'),('unkeyedRows','unreported'),('outsideTimeline','outside-timeline')):
                if binding.get(key):
                    states.add(label)
            ordinal=summarize(states)
    status=(power or {}).get('state','row-not-inspected')
    result=dict(gateOrdinalV1=ordinal,forwardedSequenceV1=status,readyCommitTickV1=status,
                preAdmissionFileTime100nsV1=status,ignoredSuspendReceiptV1=status)
    if status!='reviewed':
        return result
    forwarded=power.get('forwardedRowsV1',{}).get('counts',{})
    result['forwardedSequenceV1']=summarize({
        'reported' if s in ('window','same-sequence-and-code','outside-history') else s for s in forwarded})
    ignored=power.get('ignoredSuspendV1',{}).get('counts',{})
    result['ignoredSuspendReceiptV1']=summarize(set(ignored)-{'after-export'})
    ready=power.get('readyCommitV1',{}).get('counts',{})
    result['readyCommitTickV1']=summarize({'unreported' if s=='clock-unreported' else s
                                           for s in ready if s!='after-export'})
    classic=power.get('classicCompletionV1',{})
    rows=classic.get('counts',{})
    samples=classic.get('preAdmissionV1',{}).get('counts',{})
    eligible=rows.get('live',0)+rows.get('original-readback',0)
    states=set(samples)|(set(rows)-{'live','original-readback','after-export'})
    if eligible>sum(samples.values()):
        states.add('unreported')
    result['preAdmissionFileTime100nsV1']=summarize(states)
    return result


def _log_evidence_coverage(motion, package, *, focus=None,frame=None, neptune=None, capture=None,menu=None,deck_source=None,mouse=None,power=None,gate=None,native=None):
    gates=motion.get('exportGatesV1',{})
    timeline=gates.get('virtualTimeline',{})
    writer=motion.get('virtualEventWriterV1',{})
    cuts=motion.get('sourceCutsV1',{})
    statuses={
        'virtualGateTicksV1':timeline.get('observationClockV1',{}).get('state','unverified'),
        'neptuneNoSampleReadV1':(neptune or {}).get('frameKeysV1',{}).get('noSampleJoinV1',{}).get(
            'statusCoverage','row-not-inspected'),
        'neptuneReadOmissionV1':(neptune or {}).get('frameKeysV1',{}).get('state','row-not-inspected'),
        'neptuneUnobservedTailV1':(neptune or {}).get('frameKeysV1',{}).get('tailCoverageV1','row-not-inspected'),
        'oemBranchSamplesV1':(capture or {}).get('zeroQueueStagesV1',{}).get('branchCoverageV1','row-not-inspected'),
        'processorV1':(capture or {}).get('deckProcessorCoverageV1','row-not-inspected'),
        'missingSelectionV1':(capture or {}).get('missingSelectionCoverageV1','row-not-inspected'),
        'deckTextV1':(capture or {}).get('deckTextCoverageV1','row-not-inspected'),
        'deckImplV1':(capture or {}).get('deckImplCoverageV1','row-not-inspected'),
        'busPowerV1':(capture or {}).get('deckBusPowerCoverageV1','row-not-inspected'),
        'detailAdmissionV1':(capture or {}).get('detailAdmissionCoverageV1','row-not-inspected'),
        'deckZeroCandidateV1':(capture or {}).get('deckZeroCandidateCoverageV1','row-not-inspected'),
        'deckZeroSpacesV1':(capture or {}).get('deckZeroSpacesCoverageV1','row-not-inspected'),
        'deckLaneV1':(capture or {}).get('deckLaneCoverageV1','row-not-inspected'),
        'deckZeroAxesV1':(capture or {}).get('deckZeroAxesCoverageV1','row-not-inspected'),
        'rendererGateReadV1':gates.get('rendererGateReadV1',{}).get('state','unverified'),
        'rendererGatePowerV1':gates.get('rendererGatePowerV1',{}).get('state','unverified'),
        'rendererGateRecoveryV1':gates.get('rendererGateRecoveryV1',{}).get('state','unverified'),
        'rendererGateStagesV1':gates.get('rendererGateStagesV1',{}).get('state','unverified'),
        'rendererFanGateV1':gates.get('fanGateV1',{}).get('renderer',{}).get('state','unverified'),
        'inputHostCostFlagV1':gates.get('inputHostCostFlagV1',{}).get('state','unverified'),
        'domainGateStartupV1':gates.get('domainGateStartupV1',{}).get('state',
            'not-reported' if gates.get('domainGateSaveV1',{}).get('state','unverified')!='unverified' else 'unverified'),
        'domainGateSaveV1':gates.get('domainGateSaveV1',{}).get('state','unverified'),
        'domainGateRequestsV1':gates.get('domainGateRequestsV1',{}).get('state','unverified'),
        'logMaintenanceV1':gates.get('maintenanceV1',{}).get('state','unverified'),
        'focusTraceOpenV1':(focus or {}).get('sourceOpenV1',{}).get('state','unverified'),
        'virtualEventOpenV1':writer.get('sourceOpenV1',{}).get('state','unverified'),
        'gyroStatusAdmissionV1':'row-not-inspected',
        'modeTransportWindowV1':'row-not-inspected',
        'manualOpen':'row-not-inspected',
        'readReusedHealthy':'row-not-inspected',
        'hintCountsV1':'row-not-inspected',
        'loaderExitKnownV1':'row-not-inspected',
        'loaderStopExitQueryErrorV1':'row-not-inspected',
        'loaderStopHadJobV1':'row-not-inspected',
        'loaderStopJobObservationV1':'row-not-inspected',
        'loaderRetentionV1':'row-not-inspected',
        'motionAdmissionRouteV1':'row-not-inspected',
        'selectorObservationV1':'row-not-inspected',
        'motionRuntimeEnabledV1':'row-not-inspected',
        'controllerEdgeV1':'row-not-inspected',
        'physicalMaskV1':'row-not-inspected',
        'readAttemptSequenceV1':'row-not-inspected',
        'controllerReadAttemptV1':'row-not-inspected',
        'neptunePairGateV1':'row-not-inspected',
        'neptuneSelectionV1':'row-not-inspected',
        'neptuneSubmissionGuardV1':'row-not-inspected',
        'neptuneZeroTailV1':'row-not-inspected',
        'neptuneZeroBatchV1':'row-not-inspected',
        'neptuneZeroClockV1':'row-not-inspected',
        'neptuneBusPowerV1':'row-not-inspected',
        'neptuneDetailWindowV1':'row-not-inspected',
        'neptuneDetailElapsedMsV1':'row-not-inspected',
        'detailFrameV1':'row-not-inspected',
        'priorDetailDecisionV1':'row-not-inspected',
        'priorDetailProgressV1':'row-not-inspected',
        'priorDeckExitV1':'row-not-inspected',
        'priorDeckFrameQuietV1':'row-not-inspected',
        'submissionGuardV1':(capture or {}).get('submissionGuardCoverageV1','row-not-inspected'),
        'neptuneSourceReadV1':deck_source['writerCoverageV1'] if deck_source is not None else 'row-not-inspected',
        'oemCancelGateV1':(deck_source or {}).get('cancelGateCoverageV1','row-not-inspected'),
        'neptuneProcessorPathV1':'row-not-inspected',
        'gyroHostBindingV1':'row-not-inspected',
        'motionTriggerGateV1':'row-not-inspected',
        'outputNeutralPlanV1':'row-not-inspected',
        'busTicksV1':'row-not-inspected',
        'busRateTickV1':'row-not-inspected',
        'busRefV1':'row-not-inspected',
        'gyroBusPowerV1':'row-not-inspected',
        'notReadyAxesV1':'row-not-inspected',
        'windowsAgeGateV1':'row-not-inspected',
        'winrtProbeV1':'row-not-inspected',
        'queuedHintV1':'row-not-inspected',
        'resumeGateV1':'row-not-inspected',
        'desktopIsolationSequenceV1':_mouse_observer_coverage(mouse) if mouse is not None else 'row-not-inspected',
    }
    statuses.update(_resident_marker_coverage(power,gate))
    extra={}
    applied=gates.get('domainGateAppliedV1',{})
    gate_bound=gates.get('domainGateRequestsV1',{}).get('state','unverified')!='unverified'
    outcome=applied.get('state','not-reported' if gate_bound else 'unverified')
    if outcome=='reported' and not any(side in applied for side in ('enable','disable')):
        outcome='no-outcome'
    statuses['domainGateAppliedV1']=outcome
    for field in ('domainGateAtReadV1','domainGateObserverFaultsV1'):
        statuses[field]=gates.get(field,{}).get('state','not-reported' if gate_bound else 'unverified')
    io=motion.get('inputCaptureIoV1',{})
    starts=io.get('rotationStartsV1',{})
    order='unverified'
    if io.get('binding')=='writer-bound':
        order=starts.get('state','no-qualified-row')
        if order=='reported':
            order=starts.get('detailRotationOrderV1',{}).get('state','unreported')
    statuses['detailRotationOrderV1']=order
    statuses['detailUnrotatedV1']=(io.get('detailUnrotatedV1',{}).get('state','unreported')
                                    if io.get('binding')=='writer-bound' else 'unverified')
    statuses['bareSuspendTailV1']=statuses['afterModeRead']='row-not-inspected'
    if power is not None:
        statuses['bareSuspendTailV1'],extra['suspendTailSourcesV1']=_tail_marker_sources(power)
        statuses['afterModeRead'],extra['modeReadSourcesV1']=_tail_marker_sources(power,mode=True)
    if menu is not None:
        states,extra['menuFieldsBySourceV1']=_menu_field_coverage(menu)
        statuses.update(states)
    if neptune is not None:
        # A successful WinRT initialization does not emit gyro-unavailable.
        # A status-only member cannot establish coverage of the event lane.
        probes={'absent' if g['state']=='legacy' else g['state']
                for m in neptune['members'].values() for g in m.get('winrtProbeV1',{}).get('groups',())
                if g['reportedWriter']=='export-writer'}
        event_lane=any(name.startswith('gyro-motion.log') for name in neptune['members'])
        # Suspend markers and queue receipts cannot prove resume coverage.
        resume=set()
        for member in neptune['members'].values():
            for group in member.get('sensorPowerStagesV1',{}).get('groups',()):
                if group['reportedWriter']!='export-writer':
                    continue
                gate=group['resumeGateV1']
                if gate in ('invalid','conflict','unqualified'):
                    resume.add(gate)
                elif group['phase']=='completion' and group['request']=='resume':
                    resume.add('unqualified' if group['state']!='reported-consumer-stage' else
                               'absent' if gate=='unreported' else 'reported')
        statuses['resumeGateV1']=('partial' if neptune['state']=='partial' else
            'mixed' if len(resume)>1 else next(iter(resume)) if resume else
            'no-writer-resume-completion' if event_lane else 'missing-carrier')
        hints={('invalid' if g['state']!='reported' else
                'absent' if g['queuedSerialState']=='legacy' else g['queuedSerialState'])
               for m in neptune['members'].values() for g in m.get('windowsDeviceChangeV1',{}).get('groups',())
               if g['reportedWriter']=='export-writer' and g['queuedSerialState']!='not-applicable'}
        statuses['queuedHintV1']=('partial' if neptune['state']=='partial' else
            'mixed' if len(hints)>1 else next(iter(hints)) if hints else
            'no-writer-queue' if event_lane else 'missing-carrier')
        statuses['winrtProbeV1']=('partial' if neptune['state']=='partial' else
            'mixed' if len(probes)>1 else next(iter(probes)) if probes else
            'no-writer-probe' if event_lane else 'missing-carrier')
        age_states={'unreported':'absent','invalid':'invalid','conflict':'conflict',
                    'not-checked-conflict':'conflict','not-checked':'reported',
                    'accepted':'reported','rejected':'reported'}
        age_coverage={age_states[g['ageGateV1']] for member in neptune['members'].values()
                      for g in member.get('windowsReceiptAgesV1',{}).get('groups',())}
        if any(m.get('exportWriterRouteConflictsV1') for m in neptune['members'].values()):
            age_coverage.add('conflict')
        statuses['windowsAgeGateV1']=('partial' if neptune['state']=='partial' else
            'missing-carrier' if not neptune['members'] else 'no-writer-windows-view' if not age_coverage else
            'mixed' if len(age_coverage)>1 else next(iter(age_coverage)))
        shared=('gyroStatusAdmissionV1','gyroHostBindingV1','motionTriggerGateV1','outputNeutralPlanV1','gyroBusPowerV1')
        for field in (*shared,'neptuneSelectionV1','neptunePairGateV1','neptuneProcessorPathV1'):
            sources=('exportWriterFieldsV1',)
            if field in shared:
                sources+=('otherExportWriterFieldsV1',)
            states={state for member in neptune['members'].values()
                    for source in sources for state in member.get(source,{}).get(field,{}).get('counts',{})}
            statuses[field]=('partial' if neptune['state']=='partial' else
                             'no-eligible-status' if not states and field=='gyroBusPowerV1' else
                             'no-writer-status' if not states else
                             'mixed' if len(states)>1 else next(iter(states)))
        for field,source in (('notReadyAxesV1','processorInputCoverageV1'),('busTicksV1','busTicksV1'),
                             ('neptuneSubmissionGuardV1','neptuneSubmissionGuardV1'),
                             ('neptuneBusPowerV1','neptuneBusPowerV1'),
                             ('neptuneDetailWindowV1','neptuneDetailWindowV1'),
                             ('neptuneDetailElapsedMsV1','neptuneDetailElapsedMsV1'),
                             ('detailFrameV1','detailFrameV1'),
                             ('priorDetailDecisionV1','priorDetailDecisionV1'),
                             ('priorDetailProgressV1','priorDetailProgressV1'),
                             ('priorDeckExitV1','priorDeckExitV1'),
                             ('priorDeckFrameQuietV1','priorDeckFrameQuietV1'),
                             ('neptuneZeroTailV1','neptuneZeroTailV1'),('neptuneZeroBatchV1','neptuneZeroBatchV1'),
                             ('neptuneZeroClockV1','neptuneZeroClockV1')):
            lanes=('exportWriterFieldsV1',)
            if field in ('priorDeckExitV1','priorDetailDecisionV1','priorDetailProgressV1','priorDeckFrameQuietV1'):
                lanes+=('otherExportWriterFieldsV1',)
            states={state for member in neptune['members'].values() for lane in lanes
                    for state in member.get(lane,{}).get(source,{}).get('counts',{})}
            statuses[field]=('partial' if neptune['state']=='partial' else
                'mixed' if len(states)>1 else next(iter(states)) if states else
                'no-eligible-status' if any(m.get('exportWriterGroups') for m in neptune['members'].values())
                else 'no-writer-status')
    if native is not None:
        # Physical evidence only: a retained prefix can describe an older build.
        members=native['members'].values()
        partial=any(m['state'] not in ('reviewed','empty') for m in members)
        ticks,refs=set(),set()
        for member in members:
            for group in member.get('busRateRowsV1',()):
                if _bus_rate_exclusion(group) is not None:
                    continue
                period=group['tickVsExportStart']
                ticks.add('reported' if period in ('before','tied','after') else period)
                # This checks the reference marker, not the threshold bit.
                for source in group.get('referenceByLowTickV1') or ('row-not-inspected',):
                    refs.add('reported' if source in ('refresh','owner-stored') else source)
        for field,seen in (('busRateTickV1',ticks),('busRefV1',refs)):
            statuses[field]=('partial' if partial else 'mixed' if len(seen)>1 else
                             next(iter(seen),'no-eligible-row'))
    if capture is not None:
        statuses['motionAdmissionRouteV1']=capture['motionAdmissionRouteStateV1']
        statuses['selectorObservationV1']=capture.get('selectorObservationStateV1','row-not-inspected')
        statuses['motionRuntimeEnabledV1']=capture.get('motionRuntimeSwitchStateV1','row-not-inspected')
        statuses['controllerEdgeV1']=capture.get('controllerEdgeCoverageV1','row-not-inspected')
        statuses['physicalMaskV1']=capture.get('physicalMaskCoverageV1','row-not-inspected')
        statuses['readAttemptSequenceV1']=capture.get('edgeAttemptCoverageV1','row-not-inspected')
        statuses['controllerReadAttemptV1']=capture.get('residentAttemptCoverageV1','row-not-inspected')
    # Only compare rotation counters where an active, qualified source
    # opening exists. A missing file or baseline isn't a zero-rotation window.
    writers={'virtual-gamepad.log':writer,'virtual-gamepad-frames.log':frame or {},
             **motion.get('sampleWritersV1',{})}
    rotations={}
    callbacks={}
    for name in ('virtual-gamepad.log','virtual-gamepad-frames.log','virtual-gamepad-samples.log',
                 'gyro-motion-samples.log'):
        opening=writers.get(name,{}).get('sourceOpenV1',{})
        if opening.get('state')=='reported':
            interval=opening.get('rotationIntervalV1',{})
            state=interval.get('state','not-reported')
            rotations[name]='baseline-unreported' if state=='unreported' else state
            if state=='reported':
                if 'callbackDeltaV1' in interval:
                    callbacks[name]=interval['callbackDeltaV1']['state']
                elif interval['attemptsAtAvailability']==interval['additionalAttempts']==0:
                    callbacks[name]='no-attempts'
                else:
                    callbacks[name]='not-reported'
    states=set(rotations.values())
    statuses['rotationAtOpenV1']=('unverified' if not states else 'mixed' if len(states)>1 else next(iter(states)))
    outcomes=set(callbacks.values())
    statuses['rotationCallsAtOpenV1']=('unverified' if not outcomes else 'mixed' if len(outcomes)>1
                                      else next(iter(outcomes)))
    clocks=cuts.get('byMember',{})
    statuses['writerSizeClockV1']=('reported' if 'reported' in clocks.values() else
        'not-reported' if clocks and all(s=='not-reported' for s in clocks.values()) else 'unverified')
    return dict(**extra,fields={key:dict(packageString=package[key],archiveState=value)
                        for key,value in statuses.items()},
                rotationIntervalsByMemberV1=rotations,rotationCallbacksByMemberV1=callbacks,
                scope='Matched reported disk and execution identities. Rotation states cover only qualified '
                      'active openings; not-reported means no opening counter field, baseline-unreported no baseline. '
                      'Callback totals are optional; no-attempts requires confirmed zero cumulative attempts. '
                      'Clock presence means at least one '
                      'qualified active file; see sourceCutsV1 for each. Optional Neptune coverage describes '
                      'retained export-writer status or frame fields, not sequence continuity or runtime proof. '
                      'Gate ordinal states reflect timeline binding, not clicks. Resident power states refer to '
                      'eligible journal rows, not sleep actions. Forwarded reported includes direct window null. '
                      'Tail source states describe independent snapshots. No-outcome is not proof of no request. '
                      'Absent strings and optional fields do not prove a regression.')


_QUEUE_FIELDS = ('sensorDetailEnabledV1','captureRuntimeV1','contextEvictionsV1','contextEvictionsClearedV1','gyroStatusDueV1','gyroLastGateOffOrdinalV1','gyroDetailDecisionV1','gyroLastDetailQueuedV1','gyroDetailAppendV1','evictionBatchesV1','neptuneEvictedFoldsV1','queueStartupResetV1','neptuneSlotsEvictedV1','evictionNoticeFailuresV1','neptuneDrainTailsV1')


_UPDATE_FIELDS = ('update-install-rejected','cleanupPendingV1','update-download-rejected','operation-lock-unavailable','update-manifest','manifestCodeDomainV1','update-manifest-start',
                  'update-transfer','transferRunV1','resumeStageV1','resumePolicyV1','packageSourceV1','power-interrupted','transferStageV1','attemptsStartedV1','packageMismatchV1','attemptDispositionV1','update-archive','archiveRunV1')


def _update_member_inventory(entries):
    # Exactly the root Native members used by verify_foreground_wait_lanes.
    # A central-directory observation is not an update event or writer match.
    from log_lane_audit import IPC_FAILURE_ROOT_MEMBER
    folded=Counter(item.filename.casefold() for item in entries)
    groups={}
    for item in entries:
        name=item.filename
        if item.is_dir() or not IPC_FAILURE_ROOT_MEMBER.fullmatch(name.casefold()):
            continue
        lane='resident' if name.casefold().startswith('native-lifecycle') else 'detail'
        volume='active' if name.casefold() in ('native-lifecycle.log','native-detail.log') else 'rotation'
        state=('ambiguous' if folded[name.casefold()]!=1 else
               'noncanonical' if name!=item.orig_filename or not IPC_FAILURE_ROOT_MEMBER.fullmatch(name) else
               'listed' if item.file_size else 'empty')
        groups.setdefault(lane,{}).setdefault(volume,Counter())[state]+=1
    return dict(members=groups,scope='Root Native member names only, occurrences not events. No body reads, '
                'writer attribution, update attempts or outcome inferred. Use updateWriterRowsV1 for retained rows.')


def _queue_field_coverage(motion, package):
    # Only for a bound delivery with matching disk and same-writer marker.
    # Compare presence, not truthiness: False and zero are real readings.
    snapshot=motion.get('queueSnapshotV1')
    if motion.get('queueState')!='observed' or not isinstance(snapshot,dict):
        return dict(state='snapshot-unverified')
    return _queue_presence(snapshot,package,motion.get('drainTailsStateV1'))


def _queue_presence(snapshot,package,tail_state=None):
    # A bound empty field list is not an unverified snapshot.
    if snapshot is None:
        return dict(state='snapshot-unverified')
    # Invalid optional telemetry is present but unusable, not absent.
    withheld={}
    if tail_state in ('invalid','inconsistent','unverified','saturated') and 'neptuneDrainTailsV1' not in snapshot:
        withheld['neptuneDrainTailsV1']=tail_state
    return dict(state='compared',reported=[k for k in _QUEUE_FIELDS if k in snapshot],
                **({'withheldV1':withheld} if withheld else {}),
                packageStringOnly=[k for k in _QUEUE_FIELDS if package[k] and k not in snapshot and k not in withheld],
                snapshotOnly=[k for k in _QUEUE_FIELDS if k in snapshot and not package[k]],
                neitherObserved=[k for k in _QUEUE_FIELDS if not package[k] and k not in snapshot and k not in withheld],
                scope='Executable strings versus one bound queue snapshot. Not proof of feature support, '
                      'missing writes, device activity or a complete loaded image.')


def _maintenance_evidence(lines, bound):
    values=[line.partition('=')[2] for line in lines if line.partition('=')[0]=='logMaintenanceV1']
    if not values:
        return dict(state='not-reported')
    if not bound:
        return dict(state='unbound')
    if len(values)!=1:
        return dict(state='ambiguous')
    parts=values[0].split(',',8)
    if len(parts)!=8 or any(not re.fullmatch(r'0|[1-9][0-9]{0,19}',v) for v in parts):
        return dict(state='invalid')
    done,gyro,virtual,unacked,attempts,errors,restore,active=map(int,parts)
    acknowledged=done-unacked
    if (done>=2**64 or max(gyro,virtual,attempts)>acknowledged or
            errors>attempts or restore>done or active>1):
        return dict(state='inconsistent')
    return dict(state='reported',completed=done,gyroPaused=gyro,virtualPaused=virtual,
                pauseUnacknowledged=unacked,deleteAttempts=attempts,deleteAttemptErrors=errors,
                restoreFailures=restore,inProgress=bool(active),
                scope='Process totals after gate capture for logs.deleteCurrent only. Pauses count acknowledged '
                      'stops of enabled gates, not user toggles, duration, deleted files or lost samples. '
                      'In-progress work is separate from completed totals.')


def _gate_write_package(reference,gates):
    # Keep IPC replies separate from export fields. Never infer JS execution.
    native=reference.get('gateNativeStringsV1',{})
    assets=reference.get('rendererGateAssetsV1',{})
    def asset(role,key):
        item=assets.get(role,{})
        return item.get('present',{}).get(key) if item.get('state')=='inspected' else None
    def coverage(*values):
        if not all(type(v) is bool for v in values):
            return 'unverified'
        return 'all' if all(values) else 'partial' if any(values) else 'none'
    ipc={key:coverage(native.get(key),asset('settings',key)) for key in _GATE_IPC}
    refusal_probes=(native.get('gateRefusalV1'),asset('settings','gateRefusalV1'),
                     native.get('rendererGateRefusalV1'),asset('diagnostics','rendererGateRefusalV1'),
                     asset('diagnostics','retryInvocation'))
    admission=coverage(*refusal_probes,native.get('gateAdmissionV1'),asset('settings','gateAdmissionV1'),
                       native.get('rendererGateAdmissionV1'),asset('diagnostics','rendererGateAdmissionV1'))
    bound=gates.get('domainGateSaveV1',{}).get('state','unverified')!='unverified'
    observations={key:gates.get(key,{}).get('state','not-reported' if bound else 'unverified')
                  for key in _GATE_EXPORT}
    renderer={}
    for key,role in _GATE_RENDERER_ROLES.items():
        exe,js=native.get(key),asset(role,key)
        pair='unverified'
        if type(exe) is bool and type(js) is bool:
            pair={(True,True):'both',(True,False):'native-only',(False,True):role+'-only',
                  (False,False):'neither'}[exe,js]
        renderer[key]=dict(role=role,literals=pair)
    # Both projections use the same Native key. Settings supplies display
    # identity; only the main diagnostics asset can supply recovery identity.
    def probes(role,*keys):
        return coverage(*(flag for key in keys for flag in (native.get(key),asset(role,key))))
    attempts=dict(display=probes('settings','rendererGateDisplayV1','rendererGateDisplayWriteV1','initialInvocation'),
                  recovery=probes('diagnostics','rendererGateRecoveryV1','initialInvocation'),
                  ready=probes('settings','confirmation-deadline','confirmation-mismatch'))
    settings=reference.get('rendererGateAssetsV1',{}).get('settings',{})
    shape=settings.get('recheckReadbackShapeV1') if settings.get('state')=='inspected' else None
    direct=observations['rendererGateRecheckV1']
    if direct=='reported' and 'readback' not in gates['rendererGateRecheckV1']:
        direct='field-absent'
    return dict(ipcLiterals=ipc,refusalPairLiterals=coverage(*refusal_probes),attemptLiteralsV1=attempts,
                recheckReadbackV1=dict(settingsShape=shape,archiveState=direct),
                recheckLiteralsV1=probes('settings','rendererGateRecheckV1','read-opposes-reply'),
                ordinalExportLiteralsV1=probes('settings','rendererGateAppliedOrdinalV1'),
                admissionPairLiterals=admission,exportObservations=observations,
                rendererExportLiterals=renderer,
                scope='Single reference literals and compact SettingsView byte shape only. A shape miss is not proof of unsupported behavior. IPC keys are not export fields. '
                      'No proof of deployment, execution, retry or success.')


def _gate_read_package(reference,observation):
    # Never combine the JS in one bundle with an EXE from another label.
    settings=reference.get('rendererGateAssetsV1',{}).get('settings',{})
    js=settings.get('present',{})
    native=reference['logEvidenceStringsV1']['present'].get('rendererGateReadV1')
    def presence(exe,view):
        if settings.get('state')!='inspected' or type(exe) is not bool or type(view) is not bool:
            return 'unverified'
        return {(True,True):'both',(True,False):'native-only',(False,True):'settings-only',
                (False,False):'neither'}[exe,view]
    pair=presence(native,js.get('rendererGateReadV1'))
    blocked=presence(reference.get('gateNativeStringsV1',{}).get(_GATE_BLOCKED_READ),js.get(_GATE_BLOCKED_READ))
    # The old switch also carried rendererGateReadV1. Its mere presence
    # cannot establish support for the newer pre-read confirmation states.
    left=[reference.get('gateNativeStringsV1',{}).get(k) for k in _GATE_MANUAL_READY]
    right=[js.get(k) for k in _GATE_MANUAL_READY]
    manual='unverified'
    if settings.get('state')=='inspected' and all(type(v) is bool for v in left+right):
        if len(set(left))>1 or len(set(right))>1:
            manual='partial'
        else:
            manual=presence(left[0],right[0])
    # A manual Ready wait is only one path through refresh. Never infer
    # a passive read from a missing optional origin or a package string.
    origin=observation['state']
    if origin=='reported' and observation.get('manualRefreshV1') is not True:
        origin='field-absent'
    refresh=presence(reference.get('gateNativeStringsV1',{}).get('manualRefreshV1'),
                     js.get('manualRefreshV1'))
    return dict(literals=pair,manualReadyLiteralsV1=manual,blockedProofLiteralsV1=blocked,
                manualRefreshV1=dict(literals=refresh,archiveState=origin),
                retiredFailureLiteralsV1={k:presence(reference.get('gateNativeStringsV1',{}).get(k),js.get(k))
                                          for k in _GATE_RETIRED_FAILURES},
                manualReadyRetiredLiteralsV1=presence(reference.get('gateNativeStringsV1',{}).get('manual-ready-retired'),
                                                     js.get('manual-ready-retired')),
                pairIncompleteLiteralsV1=presence(reference.get('gateNativeStringsV1',{}).get('pair-incomplete'),
                                                 js.get('pair-incomplete')),
                observation=observation['state'],
                scope='Same reference only. Field-name literals are not loaded code. '
                      'No inference about the running renderer, deployment or reason for missing evidence.')


def _domain_gate_delta(earlier,current,field):
    from ai_log_reader import gate_counter_delta
    return gate_counter_delta(earlier['zipSha256'],earlier['detailGatesV1'][field],current['detailGatesV1'][field])


def _gate_observer_comparison(earlier,current):
    # A single atomic OR mask can only grow. Export start order does not
    # establish which availability snapshot read it first.
    old,new=(item['detailGatesV1'].get('domainGateObserverFaultsV1') for item in (earlier,current))
    if old is None and new is None:
        return None
    result=dict(previousZipSha256=earlier['zipSha256'],
                scope='Same process sticky exception sets. Only means present in one snapshot. '
                      'No exception count, snapshot order, recovery or write attribution.')
    states={(v or {}).get('state','not-reported') for v in (old,new)}
    for error in ('invalid','unverified','not-reported'):
        if error in states:
            return dict(result,state=error)
    left,right=old['caught'],new['caught']
    before=[k for k in left if k not in right]
    after=[k for k in right if k not in left]
    return dict(result,previousOnly=before,currentOnly=after,shared=[k for k in left if k in right],
                state='incompatible' if before and after else 'previous-superset' if before else
                      'current-superset' if after else 'same-set')


def _gate_outcome_comparison(earlier,current):
    old,new=(item['detailGatesV1'].get('domainGateAppliedV1') for item in (earlier,current))
    if old is None and new is None:
        return None
    result=dict(previousZipSha256=earlier['zipSha256'],
                scope='Last published outcome ordinal per direction across ordered writer snapshots. '
                      'An advance is not a click count, renderer acknowledgement, or persistence proof.')
    snapshots={(v or {}).get('state','not-reported') for v in (old,new)}
    state_error=next((s for s in ('invalid','unverified','not-reported') if s in snapshots),None)
    for side in ('enable','disable'):
        state=state_error
        if state:
            result[side]=dict(state=state)
            continue
        left,right=old.get(side),new.get(side)
        if not left or not right:
            # Null is unknown, never an ordinal zero baseline.
            result[side]=dict(state='no-baseline' if right else 'no-outcome')
            continue
        before,after=left['ordinal'],right['ordinal']
        # vsApplied is a separate counter read and can change for the same publication.
        state=('ordinal-regression' if after<before else 'advanced' if after>before else
               'same-ordinal-conflict' if any(left[k]!=right[k] for k in ('save','hostIssue')) else
               'same-ordinal-detail-differs' if left.get('settingsLockTimeoutV1')!=right.get('settingsLockTimeoutV1')
               else 'unchanged')
        result[side]=dict(state=state,previousOrdinal=before,currentOrdinal=after)
    return result


def _fan_gate_readings(lines,availability,bound,virtual,compare):
    from check_log_field_inputs import export_fan_diagnostic,export_fan_host_flag
    manifest=export_fan_diagnostic(lines,virtual)
    native=compare(manifest['state'],'fanDiagnosticEnabled')
    native['virtualManifestComparison']=manifest['virtualExportComparison']
    flag=export_fan_host_flag(lines,manifest['state'])
    from ai_log_reader import renderer_fan_sender
    render=renderer_fan_sender(availability,bound)
    relation='unverified'
    if render.get('observed') and native['availability'] in ('on','off'):
        relation='agrees' if render['enabled']==(native['availability']=='on') else 'disagrees'
    return dict(native=native,hostFlag=flag,renderer=render,rendererVsAvailability=relation,
                scope='Separate renderer, Native and bounded flag observations. Default-off before adoption '
                      'is not an authoritative read. No Fan Host consumption, delivery or time order inferred.')


_GATE_ORIGINS={'settings-load':'settings-load','logs.domainSetEnabled':'domain-set',
               'fanLog.setEnabled':'fan-set','input-capture-test-command':'test-command'}


def _motion_export_gates(lines, availability, operation):
    from check_log_field_inputs import export_gate_timeline, export_virtual_detail, virtual_gate_clock
    from log_lane_audit import export_operation_record
    from measure_log_zip_delta import field_inventory_schema_valid
    from ai_log_reader import gate_manifest_read
    marker,lines=gate_manifest_read(lines)
    detail=export_virtual_detail(lines)['state']
    values=[line.partition('=')[2] for line in lines if line.partition('=')[0]=='domainLogsGyro']
    gyro=('missing' if not values else 'ambiguous' if len(values)>1 else
          {'0':'off','1':'on'}.get(values[0],'invalid'))
    receipt=export_operation_record(availability)
    bound=(receipt['state']=='reported-process-operation' and receipt['reported']==operation and
           field_inventory_schema_valid(availability,'discovery-before-snapshot-not-packed-byte-proof'))

    from ai_log_reader import detail_gate_receipts,gate_availability_state
    def compare(state,key):
        observed=gate_availability_state(availability,bound,key)
        valid=state in ('on','off') and observed in ('on','off')
        return dict(manifest=state,availability=observed,
                    comparison='unverified' if not valid else 'agrees' if observed==state else 'disagrees')

    timeline=export_gate_timeline(lines,detail)
    retained=dict(state=timeline['state'])
    if timeline['state']=='reported':
        rows=timeline['observations']
        if bound:
            clock=virtual_gate_clock(lines,timeline,operation,include_ticks=True)
            ticks=clock.pop('observationTicksMs',())
            clock.pop('snapshotTickMs',None)
            retained['observationClockV1']=clock
            if timeline['processId']==operation['writerPid']:
                # A source label records an initial observation or change only.
                # Neither same-value writes nor clicks can be counted from it.
                start=int(operation['startedTickMs'])
                retained['sourcesV1']=[dict(line=row['line'],value=row['value'],
                    origin=_GATE_ORIGINS.get(row['source'],'other'),
                    period='unknown' if not ticks else 'before' if ticks[i]<start else
                           'after' if ticks[i]>start else 'tied') for i,row in enumerate(rows)]
            if clock.get('beforeStart'):
                i=clock['beforeStart']-1
                # The last retained transition in record order; tied ticks
                # cannot order a performance row against this observation.
                retained['lastPreExportEdgeV1']=dict(tickMs=ticks[i],line=rows[i]['line'],
                    value=rows[i]['value'],sameTickObservations=ticks.count(ticks[i]))
        # Preserve recorded order even if the wall clock moved backwards.
        def edge(row):
            return dict(line=row['line'],value=row['value'])
        retained.update(observations=len(rows),first=edge(rows[0]),last=edge(rows[-1]),
                        observedOn=any(r['value']=='on' for r in rows),
                        observedOff=any(r['value']=='off' for r in rows),
                        historyAtLimit=timeline['historyAtLimit'],
                        exportSettingsComparison=timeline['exportSettingsComparison'])
    virtual,gyro_gate=compare(detail,'detailEnabled'),compare(gyro,'gyroDetailEnabled')
    return dict(virtual=virtual,gyro=gyro_gate,
                fanGateV1=_fan_gate_readings(lines,availability,bound,detail,compare),
                **detail_gate_receipts(availability,bound,manifest_read=marker),
                virtualTimeline=retained,maintenanceV1=_maintenance_evidence(lines,bound),
                scope='Separate export readings. Timeline is retained virtual gate observations in recorded order, '
                      'not gyro or sensor history, continuous coverage, or proof of writes.')


def _lane_discovery(names, packed, availability, operation):
    from ai_log_reader import export_operation_record
    from measure_log_zip_delta import field_inventory_schema_valid
    if not operation or not field_inventory_schema_valid(availability,'discovery-before-snapshot-not-packed-byte-proof'):
        return None
    receipt=export_operation_record(availability)
    if receipt['state']!='reported-process-operation' or receipt['reported']!=operation:
        return None
    slots={name:[] for name in names}
    for index,row in enumerate(availability['files']):
        name=row.get('name') if isinstance(row,dict) else None
        if isinstance(name,str) and name.casefold() in slots:
            slots[name.casefold()].append((index,row))
    if not any(slots.values()):
        return None
    result={}
    for name,items in slots.items():
        view=result[name]=dict(packed=packed.get(name,'missing'),discovery='unreported')
        if not items:
            continue
        if len(items)!=1 or items[0][1]['name']!=name:
            view['discovery']='ambiguous'
            continue
        index,row=items[0]
        view.update(fileRowIndex=index,discovery='invalid')
        code=row.get('statusErrorCode')
        if 'statusErrorCode' in row and (type(code) is not int or not 0<code<2**32):
            continue
        if row.get('present') is True and 'missingReason' not in row and code is None:
            view['discovery']='present'
        elif row.get('present') is False:
            if row.get('missingReason')=='not-created-or-not-retained' and code in (None,2,3):
                view['discovery']='notCreatedOrNotRetained'
            elif row.get('missingReason')=='file-status-error' and code not in (None,2,3):
                view['discovery']='statusError'
                view['statusErrorCode']=code
    return dict(files=result,scope='Same export operation. Discovery precedes snapshot; ZIP directory '
                'presence does not prove a complete copy, writer identity or any event.')


def motion_intake(entries, availability, operation):
    # Reuse the existing marker scan. Do not read or activate high-volume streams.
    from ai_log_reader import (capture_detail_gates, capture_queue_snapshot_fields, VIRTUAL_EVENT_FILES,
                               VIRTUAL_FRAME_FILES, VIRTUAL_SAMPLE_FILES, NEPTUNE_CAPTURE_FILES)
    from log_lane_audit import (input_capture_queue_evidence, neptune_queue_snapshot,
                                export_operation_record, manifest_operation_writer)
    from measure_log_zip_delta import field_inventory_schema_valid
    rotations = ('.1','','.prev','.previous')
    groups = dict(status=tuple('gyro-motion-samples.log'+s for s in rotations),
                  legacyStatus=tuple('gyro-motion.log'+s for s in rotations),
                  capture=NEPTUNE_CAPTURE_FILES,
                  frameEvents=VIRTUAL_EVENT_FILES,performanceSamples=VIRTUAL_SAMPLE_FILES,
                  periodicFrames=VIRTUAL_FRAME_FILES,
                  hostSignals=tuple('input-host-signal.log'+s for s in rotations),
                  hostWitnessSession=('virtual-adaptation-session.jsonl',))
    members, index = {}, {}
    for entry in entries:
        index.setdefault(entry.filename.casefold(),[]).append(entry)
    for group,names in groups.items():
        for name in names:
            items = index.get(name,[])
            if items:
                members.setdefault(group,{})[name] = (
                    'ambiguous' if len(items)!=1 or items[0].orig_filename!=name else
                    'listed' if items[0].file_size else 'empty')
    # The Native session independently records SDK witnesses even when
    # no Host signal file survived. Presence does not establish a binding.
    discovery=_lane_discovery(groups['hostSignals'],members.get('hostSignals',{}),availability,operation)
    capture=_lane_discovery(groups['capture'],members.get('capture',{}),availability,operation)
    domains=('status','legacyStatus','frameEvents','performanceSamples','periodicFrames')
    streams=_lane_discovery(tuple(n for group in domains for n in groups[group]),
                            {k:v for group in domains for k,v in members.get(group,{}).items()},availability,operation)
    if (not discovery and not capture and not streams and not members and 'inputCaptureQueueEvidence' not in availability
            and 'inputCaptureLogFailureEvidence' not in availability):
        # A bound writer can report calls even when no sample file survived.
        wrapper=availability.get('bufferedNativeLogEvidence')
        slots=wrapper.get('sinks') if isinstance(wrapper,dict) else None
        if not isinstance(slots,list) or not any(isinstance(s,dict) and s.get('file') in
                ('gyro-motion-samples.log','virtual-gamepad-samples.log','virtual-gamepad.log') for s in slots):
            return None
    view = dict(members=members,queueState='receipt-unavailable',
                scope='Directory and export snapshots only. No Deck identity, row contents, history or delivery inferred.')
    if discovery:
        view['hostSignalDiscoveryV1']=discovery
    if capture:
        view['captureDiscoveryV1']=capture
    if streams:
        view['domainDiscoveryV1']=streams
    if not operation or not field_inventory_schema_valid(availability,'discovery-before-snapshot-not-packed-byte-proof'):
        return view
    # First-pass routing reads only the bounded availability snapshot.
    # Never require a surviving capture member or infer row endpoints here.
    from log_lane_audit import capture_io_handoff
    selection=dict(status='selected',selectedOccurrence=0)
    pid=str(operation['writerPid'])
    io_view=capture_io_handoff(availability,selection,pid,operation)
    if io_view:
        view['inputCaptureIoV1']=io_view
    queue = input_capture_queue_evidence(availability,selection,pid,manifest_operation_writer(operation))
    observed = neptune_queue_snapshot(queue,export_operation_record(availability),operation)
    view['queueState'] = observed['state']
    if observed['state']=='observed':
        view['detailGatesV1'] = capture_detail_gates(queue['reported'],availability)
        view['queueSnapshotV1'] = capture_queue_snapshot_fields(queue['reported'])
        if 'neptuneDrainTailsV1' in queue:
            view['drainTailsStateV1']=queue['neptuneDrainTailsV1']['state']
        # A single verified snapshot can separate queue sources without
        # opening the high-volume streams. No cross-export history here.
        if 'queueStartupResetV1' in view['queueSnapshotV1'] or 'drainFailuresV1' in view['queueSnapshotV1']:
            from ai_log_reader import capture_queue_progress
            writer=(operation['writerPid'],operation['writerProcessCreation100ns'])
            progress,_=capture_queue_progress(view['queueSnapshotV1'],int(operation['ordinal']),writer,{})
            for group in ('resetDrainBoundsV1','slotBalanceV1','drainOutcomeV1','noticeOutcomeV1'):
                if group in progress:
                    view[group]=progress[group]
        view['scope'] += (' Queue depth and pending evictions are instantaneous; drain and clear totals are '
                          'cumulative for this writer. Context slots are subsets, not additional losses. '
                          'Absent counters are unknown. No device loss inferred.')
    return view


def _open_receipt(archive, entries):
    from ai_log_reader import checked_zip_member_bytes, evidence_json_loads
    from log_lane_audit import MAX_AUDIT_RECEIPT_BYTES
    name='log-export-snapshot.json'
    matches=[i for i in entries if i.filename.casefold()==name]
    if not matches:
        return None,dict(state='unreported')
    if len(matches)!=1 or matches[0].orig_filename!=name:
        return None,dict(state='member-ambiguous')
    info=matches[0]
    if info.file_size>MAX_AUDIT_RECEIPT_BYTES:
        return None,dict(state='over-budget')
    try:
        data=checked_zip_member_bytes(info,archive.read(info))
        snapshot=evidence_json_loads(data.decode('utf-8-sig'))
    except (ValueError,RecursionError,NotImplementedError,*ZIP_READ_ERRORS):
        return None,dict(state='unreadable')
    if not isinstance(snapshot,dict):
        return None,dict(state='invalid-fields')
    return snapshot,None


def _open_intake(read_snapshot, name, availability, operation, activity):
    from log_lane_audit import focus_trace_open_delta, frame_open_delta, sample_open_delta, virtual_event_open_delta
    snapshot,error=read_snapshot()
    if error:
        return error
    slot=dict(state='reported',appendActivity=activity)
    if name=='focus-trace.log':
        delta=focus_trace_open_delta(snapshot,operation,availability,slot)
    elif name=='virtual-gamepad.log':
        delta=virtual_event_open_delta(snapshot,operation,availability,slot)
    elif name=='virtual-gamepad-frames.log':
        delta=frame_open_delta(snapshot,operation,availability,slot)
    else:
        delta=sample_open_delta(snapshot,operation,availability,slot,gyro=name=='gyro-motion-samples.log')
    if delta['state']=='reported':
        delta['acceptedAtSourceOpen']=activity['streamAcceptedLines']+delta['additionalStreamAcceptedLines']
    return delta


def _writer_intake(name, active, availability, operation, read_snapshot, read_buffer, *, rotated, health_slots=None):
    from measure_log_zip_delta import field_inventory_schema_valid
    from log_lane_audit import absent_sample_evidence, export_operation_record
    view = dict(writerState='receipt-unavailable',deliveryProven=False,
                scope='Directory and writer receipts only. Cumulative counts are not retained rows or delivery.')
    if not availability:
        return view
    if not field_inventory_schema_valid(availability,'discovery-before-snapshot-not-packed-byte-proof'):
        return dict(view,writerState='receipt-unavailable')
    wrapper = availability.get('bufferedNativeLogEvidence')
    slots = wrapper.get('sinks') if isinstance(wrapper,dict) else None
    if not isinstance(slots,list) or not any(isinstance(s,dict) and s.get('file')==name for s in slots):
        return dict(view,writerState='slot-unreported')
    if sum(isinstance(s,dict) and isinstance(s.get('file'),str) and s['file'].casefold()==name for s in slots)!=1:
        return dict(view,writerState='slot-unverified')
    op = export_operation_record(availability)
    if not operation or op['state']!='reported-process-operation' or op['reported']!=operation:
        return dict(view,writerState='operation-unverified')
    evidence = read_buffer()
    slot = next((s for s in evidence['slots'] if s['file']==name),None)
    if not slot:
        return dict(view,writerState='slot-unreported' if evidence['exportPidMatch'] else 'writer-unverified')
    if slot['selectionStatus']!='selected' or slot['fieldIssues']:
        return dict(view,writerState='slot-unverified')
    if evidence['domainSnapshotClockV1']['state']!='reported':
        return dict(view,writerState='clock-unverified')
    from measure_log_zip_delta import writer_health_snapshot
    observed=writer_health_snapshot(slot,int(evidence['domainSnapshotClockV1']['tickMs']))
    if observed is not None:
        view['failureObservationsAtAvailability']=observed['failures']
        if health_slots is not None:
            health_slots[name]=observed
    activity = slot.get('appendActivityV1',{})
    if activity.get('state')!='reported' or activity['counterSaturated'] or slot['reported']['counterSaturated']:
        return dict(view,writerState='counters-unverified')
    deletion=activity.get('activeFileDeletesV1',{})
    if deletion.get('state')=='reported' and not deletion['counterSaturated']:
        view['deletesAtAvailability']=deletion['count']
    if active in ('listed','empty'):
        view['sourceOpenV1']=_open_intake(read_snapshot,name,availability,operation,activity)
    elif active=='missing' and name!='focus-trace.log':
        # Only absence from the canonical directory is observed. An empty file
        # or case collision cannot establish absence. Never infer a past gate.
        gate=None if 'domainGateReadV1' in availability else availability.get(
            'gyroDetailEnabled' if name=='gyro-motion-samples.log' else 'detailEnabled')
        field='activeFileAbsenceV1' if rotated else 'absenceV1'
        view[field]=absent_sample_evidence(name,dict(state='reported',appendActivity=activity),
            availability,gate if type(gate) is bool else None,active_only=rotated)
    return dict(view,writerState='reported',callsAtAvailability=activity['calls'],
                acceptedAtAvailability=activity['streamAcceptedLines'],
                pendingAtAvailability=slot['reported']['pendingRows'])


def _lane_staging(read_snapshot, entries, operation, discovery):
    from measure_log_zip_delta import (archive_attempt_context_record, field_inventory_schema_valid,
                                       _field_snapshot_copies)
    doc,error=read_snapshot()
    if error:
        return error
    if not field_inventory_schema_valid(doc,'actual-staged-files'):
        return dict(state='invalid-schema')
    context=archive_attempt_context_record(doc)
    if (not operation or context['state']!='reported-staging-attempt'
            or context['exportOperation']['state']!='reported-process-operation'
            or context['exportOperation']['reported']!=operation):
        return dict(state='operation-unverified')
    slots={name:[] for name in discovery['files']}
    for index,row in enumerate(doc['files']):
        name=row.get('entry') if isinstance(row,dict) else None
        if isinstance(name,str) and name.casefold() in slots:
            slots[name.casefold()].append((index,row))
    sizes={item.filename:item.file_size for item in entries if item.filename in slots}
    copies=_field_snapshot_copies(doc,slots)
    from log_lane_audit import SNAPSHOT_WRITER_BOUNDARIES
    boundaries={carrier:key for key,carrier in SNAPSHOT_WRITER_BOUNDARIES}
    files={}
    for name,items in slots.items():
        if not items:
            files[name]=dict(state='not-listed')
            continue
        if len(items)!=1 or items[0][1]['entry']!=name:
            files[name]=dict(state='ambiguous')
            continue
        index,row=items[0]
        view=files[name]=dict(fileRowIndex=index,state='unverified')
        if row.get('originalBytesRetained') is False:
            view['state']='not-retained'
            continue
        size=row.get('bytes')
        if row.get('originalBytesRetained') is not True or type(size) is not int or size<0:
            continue
        view.update(state='reported-retained',stagedBytes=size)
        if (row.get('format')=='json-lines' and row.get('status')=='inspected'
                and row.get('inspectionScope')=='retained-file-only'):
            flags=('endsWithNewline','partialOrInvalidTrailingRecord','oversizeTrailingRecordNotParsed')
            view['reportedTailV1']={k:row[k] for k in flags if type(row.get(k)) is bool}
        packed=discovery['files'][name]['packed']
        if packed in ('listed','empty'):
            view['directoryBytes']=sizes[name]
            view['directorySizeMatches']=size==sizes[name]
        copy=copies.get(name)
        if copy:
            view['copyState']=copy['state']
            if name in boundaries:
                # The active source-open boundary does not cover rotations.
                boundary=copy.get('writerBoundaries',{}).get(boundaries[name])
                if boundary:
                    view['sourceOpenBoundaryV1']=boundary['state']
            if copy['state']=='reported-complete':
                view['writtenBytes']=copy['successfulWriteBytes']
                view['writeSizeMatches']=size==view['writtenBytes']
    return dict(state='same-operation',files=files,
                scope='Compare copy write counts, staging and ZIP directory sizes only. Equal lengths '
                      'do not prove identical bytes, stable source, complete records or any event.')


def _update_discovery(entries,availability,operation):
    # Only the eight addRotated slots. Legacy aliases remain visible in
    # the separate directory inventory; never use them to fill these slots.
    names=tuple(base+suffix for base in ('native-lifecycle.log','native-detail.log')
                for suffix in ('','.1','.prev','.previous'))
    slots={n:[] for n in names}
    for item in entries:
        name=item.filename.casefold()
        if name in slots:
            slots[name].append(item)
    packed={n:('ambiguous' if len(items)!=1 or items[0].orig_filename!=n else
               'listed' if items[0].file_size else 'empty') for n,items in slots.items() if items}
    return _lane_discovery(names,packed,availability,operation)


def _rotation_gaps(doc,availability,operation,entries):
    # Compare only known log slots. listIndex refers to the Native source
    # list, not the position in availability.files (which includes absences).
    from measure_log_zip_delta import _field_snapshot_copies
    status='rotated-log-disappeared-before-snapshot'
    candidates={}
    for i,row in enumerate(doc['files']):
        if not isinstance(row,dict) or row.get('status')!=status:
            continue
        name=row.get('entry')
        if isinstance(name,str) and name in _VARIANT_LANES and name.endswith(('.prev','.previous','.1')):
            candidates[name]=(i,row)
    if not candidates:
        return None
    names=set(candidates)|{n.rsplit('.',1)[0] for n in candidates}
    discovery=_lane_discovery(names,{},availability,operation)
    files=discovery['files'] if discovery else {}
    staged=Counter(r['entry'].casefold() for r in doc['files'] if isinstance(r,dict) and isinstance(r.get('entry'),str))
    packed=Counter(e.filename.casefold() for e in entries)
    copies=_field_snapshot_copies(doc,candidates)
    gaps={}
    for name,(i,row) in candidates.items():
        base=name.rsplit('.',1)[0]
        item=gaps[name]=dict(state='unqualified',lane=_VARIANT_LANES[name])
        copy=copies.get(name,{})
        code=row.get('win32Error')
        if (staged[name]!=1 or type(code) is not int or code not in (2,3)
                or row.get('originalBytesRetained') is not False
                or copy.get('state')!='reported-incomplete' or copy.get('stage')!='source-open'):
            continue
        item.update(snapshotRow=i,win32Error=code)
        if packed[name]:
            item['state']='directory-conflict'
        elif not all(files.get(n,{}).get('discovery')=='present' for n in (base,name)):
            item['state']='discovery-unverified'
        else:
            item.update(state='discovered-then-open-missing',discoveryRow=files[name]['fileRowIndex'],
                        baseDiscoveryRow=files[base]['fileRowIndex'])
    return dict(files=gaps,scope='Reported missing at rotated source open, not proof of deletion, device loss or cause.')


def _archive_attempt_intake(read_snapshot,availability,operation,entries):
    from log_lane_audit import archive_attempt_context_record, previous_archive_attempt_record, export_operation_record
    from measure_log_zip_delta import field_inventory_schema_valid
    if not operation or not field_inventory_schema_valid(availability,'discovery-before-snapshot-not-packed-byte-proof'):
        return None
    receipt=export_operation_record(availability)
    if receipt['state']!='reported-process-operation' or receipt['reported']!=operation:
        return None
    doc,error=read_snapshot()
    if error:
        return error
    if not field_inventory_schema_valid(doc,'actual-staged-files'):
        return dict(state='invalid-schema')
    context=archive_attempt_context_record(doc)
    if context['state']!='reported-staging-attempt':
        return dict(state='context-'+context['state'])
    if (context['exportOperation']['state']!='reported-process-operation'
            or context['exportOperation']['reported']!=operation):
        return dict(state='operation-mismatch')
    attempt=context['reported']['attempt']
    prior=previous_archive_attempt_record(doc)
    view=dict(state='matched-staging-attempt',attempt=attempt,previousState=prior['state'],
              currentExportOutcomeProven=False,failureCauseExternallyVerified=False)
    if gaps:=_rotation_gaps(doc,availability,operation,entries):
        view['rotatedSourceGapsV1']=gaps
    if prior['state']=='reported-previous-failed-attempt':
        if attempt!=2:
            view['previousState']='previous-attempt-conflicts-with-context'
            return view
        previous=dict(prior['reported'])
        if previous['reason'] not in ('archive-failed','snapshot-stage-failed','snapshot-copy-failed',
                'snapshot-manifest-copy-failed','snapshot-steam-receipt-failed','promoted-archive-unreadable',
                'promote-failed','tar-launch-failed','tar-exit-nonzero','unicode-zip-launch-failed',
                'unicode-zip-exit-nonzero','archive-empty-or-unreadable','power-transition'):
            previous['reason']='unclassified'
        view['previousAttempt']=previous
    return view


def _motion_volume(motion,entries):
    # Match Native canonicalLogEvidenceName lane roles, never combine
    # historical mixed files with dedicated periodic streams.
    roles={'capture':('input-capture.jsonl','frame-detail-and-events'),
           'status':('gyro-motion-samples.log','periodic-status'),
           'legacyStatus':('gyro-motion.log','events-or-legacy-mixed'),
           'frameEvents':('virtual-gamepad.log','virtual-events-or-legacy-mixed'),
           'performanceSamples':('virtual-gamepad-samples.log','virtual-performance-samples'),
           'periodicFrames':('virtual-gamepad-frames.log','virtual-periodic-frames')}
    sizes={e.filename:e.file_size for e in entries}
    lanes={}
    for group,(base,role) in roles.items():
        members=motion['members'].get(group)
        if not members:
            continue
        discovery=motion.get('captureDiscoveryV1' if group=='capture' else 'domainDiscoveryV1',{})
        staged=discovery.get('stagingV1',{}).get('files',{})
        lane=lanes[role]=dict(activeBytes=None,rotatedBytes=0,rotatedMembers=0,
                              ambiguousMembers=0,lengthMatchedCopies=0,lengthConflicts=0)
        for name,state in members.items():
            if state not in ('listed','empty'):
                lane['ambiguousMembers']+=1
                continue
            if name==base:
                lane['activeBytes']=sizes[name]
            else:
                lane['rotatedBytes']+=sizes[name]
                lane['rotatedMembers']+=1
            copy=staged.get(name,{})
            if copy.get('directorySizeMatches') is False or copy.get('writeSizeMatches') is False:
                lane['lengthConflicts']+=1
            elif copy.get('directorySizeMatches') is True and copy.get('writeSizeMatches') is True:
                lane['lengthMatchedCopies']+=1
    if lanes:
        motion['laneVolumeV1']=dict(byRole=lanes,scope='Unique directory slots only, uncompressed bytes. '
            'Active null means absent or ambiguous. Matched copy lengths do not prove contents, '
            'event frequency, coverage, device activity or delivery.')


def _motion_writers(archive, entries, availability, operation, motion, update_discovery=None, *, intake):
    # One bounded snapshot read and one validation of the common wrapper.
    # Each lane still requires its own unique active member and copy boundary.
    from functools import lru_cache
    from measure_log_zip_delta import field_virtual_buffer_evidence
    from ai_log_reader import VIRTUAL_FRAME_FILES
    @lru_cache(maxsize=1)
    def read_snapshot():
        return _open_receipt(archive,entries)
    @lru_cache(maxsize=1)
    def read_buffer():
        return field_virtual_buffer_evidence(availability,dict(state='selected'),operation,include_gyro=True,include_focus=True)

    attempt=_archive_attempt_intake(read_snapshot,availability,operation,entries)
    if attempt:
        intake['archiveAttemptV1']=attempt
        if motion and attempt['state']=='matched-staging-attempt':
            motion['sourceCutsV1']=_intake_source_cuts(archive,entries,operation,read_snapshot=read_snapshot)
    if update_discovery:
        update_discovery['stagingV1']=_lane_staging(read_snapshot,entries,operation,update_discovery)
    if motion:
        for lane in ('hostSignalDiscoveryV1','captureDiscoveryV1','domainDiscoveryV1'):
            if discovery:=motion.get(lane):
                discovery['stagingV1']=_lane_staging(read_snapshot,entries,operation,discovery)
        _motion_volume(motion,entries)
        event_name='virtual-gamepad.log'
        events=motion['members'].get('frameEvents',{})
        event_view=_writer_intake(event_name,events.get(event_name,'missing'),availability,operation,
                                  read_snapshot,read_buffer,rotated=any(k!=event_name for k in events))
        if events or event_view['writerState'] not in ('slot-unreported','receipt-unavailable'):
            motion['virtualEventWriterV1']=event_view
        for group,name in (('status','gyro-motion-samples.log'),('performanceSamples','virtual-gamepad-samples.log')):
            files=motion['members'].get(group,{})
            view=_writer_intake(name,files.get(name,'missing'),availability,operation,read_snapshot,read_buffer,
                                rotated=any(key!=name for key in files))
            if group in motion['members'] or view['writerState'] not in ('slot-unreported','receipt-unavailable'):
                motion.setdefault('sampleWritersV1',{})[name]=view
    name = 'virtual-gamepad-frames.log'
    members = {}
    for target in VIRTUAL_FRAME_FILES:
        key = {name:'active',name+'.1':'rotated'}.get(target,target[len(name)+1:])
        matches = [i for i in entries if i.filename.casefold()==target]
        if not matches and key not in ('active','rotated'):
            continue  # Preserve the original two keys for ordinary exports.
        members[key] = ('missing' if not matches else 'ambiguous' if len(matches)!=1 or
                        matches[0].orig_filename!=target else 'listed' if matches[0].file_size else 'empty')
    rotated=any(state!='missing' for key,state in members.items() if key!='active')
    frame=dict(_writer_intake(name,members['active'],availability,operation,read_snapshot,read_buffer,
                              rotated=rotated),members=members)
    if motion:
        writers={name:frame,**motion.get('sampleWritersV1',{})}
        focus_name='focus-trace.log'
        focus_entries=[i for i in entries if i.filename.casefold()==focus_name]
        if len(focus_entries)==1 and focus_entries[0].orig_filename==focus_name:
            focus=_writer_intake(focus_name,'listed' if focus_entries[0].file_size else 'empty',
                                 availability,operation,read_snapshot,read_buffer,rotated=False)
            if 'sourceOpenV1' in focus:
                writers[focus_name]=intake['focusTraceWriterV1']=focus
        if 'virtualEventWriterV1' in motion:
            writers[event_name]=motion['virtualEventWriterV1']
        if any('sourceOpenV1' in row for row in writers.values()):
            motion['sourceOpenSequenceV1']=qualify_writer_opens(
                writers,entries,read_snapshot()[0],motion.get('sourceCutsV1',{}))
    return frame


# Fixed directory hints only. Retention and cadence are independent:
# never infer an incident, a writer or a rate from a member name or size.
_INTAKE_ROLES={
    'resident':('native-lifecycle.log','sleep-facts.log','steam-original-recovery.jsonl',
                'input-host-fatal.log','input-host-rejects.log','recovery-service.log','tdp.log',
                'frontend-trace.log','frontend-errors.log','webview-failures.log',
                'model-adaptation.log','virtual-adaptation.log','fan-lifecycle.log','fan-host-fault.log',
                'battery-charge-client.log','battery-charge-host.log','decky-loader-lifecycle.log','ui-errors.jsonl'),
    'detail':('native-detail.log','monitor-detail.log','input-capture.jsonl','input-host-cost.log',
              'input-host-signal.log','input-host-xbox-sdk.log','input-host-report-chain.log',
              'tdp-detail.log','fan-api.log','focus-trace.log','frontend-trace-detail.log',
              'hardware-coordinator.log','physical-source-reader.log'),
    'periodic':('gyro-motion-samples.log','virtual-gamepad-samples.log','virtual-gamepad-frames.log'),
    'eventsOrLegacyMixed':('gyro-motion.log','virtual-gamepad.log','decky-sidebar.log','yeman-fan-host-runtime.log'),
    'localText':('app.log','steam-launch.log'),
    'snapshot':('game-target.json','trainers.json','last-game-status.json','last-launch-status.json',
                'ce-session-diagnostics.json','game-media-downloads.json','game-media-download-progress.json',
                'game-media.json','library-scan.json','manual-overrides.json',
                'controller-motion-evidence.json','monitor-export-state.json','virtual-adaptation-session.jsonl',
                'model-adaptation-session.jsonl','model-adaptation-signals-session.jsonl')}
_ROLE_SUFFIXES=('', '.1', '.prev', '.previous')
def _intake_suffixes(role,base):
    if role=='snapshot' or base=='ui-errors.jsonl':
        return ('',)
    if base=='decky-loader-lifecycle.log':
        return ('','.1')
    return _ROLE_SUFFIXES


_VARIANT_LANES={base+suffix:('snapshotOrIndex' if role=='snapshot' else role)
                for role,bases in _INTAKE_ROLES.items() for base in bases
                for suffix in _intake_suffixes(role,base)}
_VARIANT_LANES.update(dict.fromkeys(('log-export-snapshot.json','log-export-availability.json',
    'ai-log-index.jsonl','journal-v1.json'),'snapshotOrIndex'))


def _fan_rotation_selection(names):
    from measure_log_zip_delta import FAN_RUNTIME_ROTATION,FAN_RUNTIME_ROTATION_LIMIT
    numbers=sorted({int(m[1]) for name in names if (m:=FAN_RUNTIME_ROTATION.fullmatch(name))},reverse=True)
    selected=['yeman-fan-host-runtime.'+str(i)+'.log' for i in numbers[:FAN_RUNTIME_ROTATION_LIMIT]]
    return selected,len(numbers)-len(selected)


def _variant_directory(entries):
    from measure_log_zip_delta import FAN_RUNTIME_ROTATION
    slots={}
    for item in entries:
        key=item.filename.casefold()
        if key in _VARIANT_LANES or FAN_RUNTIME_ROTATION.fullmatch(key):
            slots[key]=(item.file_size,item.CRC) if key not in slots and item.orig_filename==key else None
    return slots


def _variant_lane_delta(indices,directories):
    changes={}
    # Select once over the union so a lower-numbered volume is never
    # misreported as absent because one ZIP had more rotations.
    selected,omitted=_fan_rotation_selection(n for i in indices for n in directories[i])
    lanes={**_VARIANT_LANES,**dict.fromkeys(selected,'eventsOrLegacyMixed')}
    for name,lane in lanes.items():
        values={directories[i].get(name,'absent') for i in indices}
        if None in values:
            state='ambiguous'
        elif len(values)==1:
            continue
        elif 'absent' in values:
            state='presence-differs'
        else:
            state='size-or-crc-differs'
        changes.setdefault(lane,{})[name]=state
    return dict(inputIndices=indices,byLane=changes,omittedFanRuntimeRotations=omitted,
                scope='Selected ZIP directory slots only. No body reads, event frequency, independent '
                      'incidents or ordering inferred. Equal size and CRC do not establish identical bytes.')


def _intake_roles(entries):
    by_name={}
    for entry in entries:
        key=entry.filename.casefold()
        by_name[key]=entry if key not in by_name else None
    groups={}
    largest={}
    def add(role,name,rotated):
        if name not in by_name:
            return
        item=by_name[name]
        state=('ambiguous' if item is None or item.orig_filename!=name else
               'empty' if not item.file_size else 'rotation' if rotated else 'active')
        groups.setdefault(role,{}).setdefault(state,[]).append(name)
        if state in ('active','rotation') and item.file_size>largest.get(role,{}).get('bytes',0):
            largest[role]=dict(member=name,bytes=item.file_size,rotated=rotated)
    for role,bases in _INTAKE_ROLES.items():
        for base in bases:
            for suffix in _intake_suffixes(role,base):
                add(role,base+suffix,bool(suffix))
    selected,omitted=_fan_rotation_selection(by_name)
    for name in selected:
        add('eventsOrLegacyMixed',name,True)
    return dict(byRole=groups,largestByRoleV1=largest,omittedFanRuntimeRotations=omitted,
                scope='Selected root filenames and uncompressed sizes only. Fan runtime shows up to three '
                      'highest numbered histories. Active means nonempty base file, not live activity. '
                      'No frequency, device, writer, gate, failure or loss inferred.')


def _media_snapshot_copies(media,inventory):
    """Compare the export copy receipt with the CRC pass, not the media payload."""
    limit=16*1024*1024
    if (not isinstance(media,dict) or type(media.get('schemaVersion')) is not int or media['schemaVersion']!=1
            or media.get('evidenceScope')!='per-file-snapshots-of-existing-shared-media-state'
            or media.get('sourceReadOnly') is not True or media.get('networkStarted') is not False
            or media.get('workerStarted') is not False or media.get('coherentAcrossFiles') is not False
            or type(media.get('rootObserved')) is not bool or type(media.get('maxBytesPerFile')) is not int
            or media['maxBytesPerFile']!=limit or not isinstance(media.get('files'),list)
            or len(media['files'])>128 or any(not isinstance(f,dict) or not isinstance(f.get('name'),str)
                                             for f in media['files'])):
        return dict(state='unqualified')
    slots=inventory['byRole'].get('snapshot',{})
    result={}
    for name in ('game-media-downloads.json','game-media-download-progress.json','game-media.json',
                 'library-scan.json','manual-overrides.json'):
        matches=[f for f in media['files'] if f['name'].casefold()==name]
        size=0 if name in slots.get('empty',()) else inventory['physicalByMemberV1'].get(name,{}).get('bytes')
        item=result[name]=dict(state='unqualified')
        if name in slots.get('ambiguous',()):
            item['state']='ambiguous-member'
        elif not matches:
            item['state']='not-reported'
        elif len(matches)!=1 or matches[0]['name']!=name:
            item['state']='ambiguous-receipt'
        else:
            f=matches[0]
            if f.get('copied') is True:
                count=f.get('copiedBytes')
                if (not media['rootObserved'] or f.get('present') is not True or 'missingReason' in f
                        or 'win32Error' in f or 'statusErrorCode' in f):
                    continue
                if 'copiedBytes' not in f:
                    item['state']='size-unreported' if size is not None else 'missing-member'
                elif type(count) is int and 0<=count<=limit:
                    item.update(copiedBytes=count,state='missing-member' if size is None else
                                'size-matched' if size==count else 'size-conflict')
            elif f.get('copied') is False and type(f.get('present')) is bool and 'copiedBytes' not in f:
                reason=f.get('missingReason')
                allowed=(('media-root-not-observed',) if not media['rootObserved'] else
                         ('not-created-or-not-retained','file-status-error') if not f['present'] else
                         ('media-state-not-regular','media-export-directory-failed','media-state-size-limit',
                          'media-state-copy-failed','media-state-publish-failed'))
                if reason not in allowed or (f['present'] and not media['rootObserved']):
                    continue
                item.update(state='unexpected-member' if size is not None else 'not-copied',reason=reason)
                for key in ('win32Error','statusErrorCode'):
                    if type(f.get(key)) is int and 0<f[key]<1<<32:
                        item[key]=f[key]
    return dict(state='reviewed',files=result,
                scope='Independent cached documents. Size equality only; no content, freshness or download outcome proof.')


def _gate_snapshots(gates):
    # The two Native pairs are read under separate try-locks. A renderer
    # read may predate its display; only use the display carried at export.
    def pair(key):
        marker=gates.get('domainGateReadV1',{}).get(key)
        if marker:
            return 'gate-busy' if marker=='gate-busy' else 'unverified'
        v,g=(gates[k][key] for k in ('virtual','gyro'))
        if v not in ('on','off') or g not in ('on','off'):
            return 'unverified'
        return v if v==g else 'split'
    display=gates['rendererGateReadV1'].get('display','unverified')
    inventory,manifest=pair('availability'),pair('manifest')
    if 'split' in (inventory,manifest):
        state='split'
    elif any(x not in ('on','off') for x in (inventory,manifest)):
        state='incomplete'
    elif inventory!=manifest:
        state='native-differs'
    elif display not in ('on','off'):
        state='incomplete'
    else:
        state='agrees' if display==inventory else 'display-differs'
    # An equal display can come from a legacy single-domain read or a
    # write receipt. Preserve the validated origin independently of equality.
    origin=gates.get('rendererGateDisplayV1',{})
    source=origin.get('state','not-reported')
    if source=='reported':
        source=origin['source']
    return dict(state=state,display=display,displayOriginV1=source,availability=inventory,manifest=manifest,
                scope='Equality compares values only, not three dual-domain reads. Separate renderer display and Native domain observations. Not continuous '
                      'coverage, an operation count, a failed write or a persistence check.')


def _gate_reply_coverage(renderer,side):
    # Invoked includes retries. noPermit never invoked IPC, and replyUnknown
    # is already a renderer classification, not an outstanding request.
    if renderer.get('state')!='reported':
        return dict(state='unverified')
    counts=renderer[side]
    invoked=counts['invoked']
    if not invoked:
        return dict(state='no-invocation')
    if invoked==2**53-1:
        return dict(state='saturated')
    classified=sum(counts[k] for k in ('powerRejected','otherRejected','opposite','replyUnknown','confirmed'))
    return dict(state='accounted' if classified==invoked else 'gap',
                classified=classified,unclassified=invoked-classified)


def _switch_exercise(gates):
    """Use validated cumulative snapshots only, never before/after deltas."""
    renderer=gates['rendererGateStagesV1']
    native=gates['domainGateRequestsV1']
    saves=gates['domainGateSaveV1']
    directions=('enable','disable')
    admission=gates.get('domainGateAdmissionV1')
    retirement=gates.get('domainGateRetirementV1')
    display=gates.get('rendererGateDisplayV1',{})
    runtime=gates.get('rendererGateRuntimeOnlyV1',{})
    detail=[gates.get(field,{}) for field in ('rendererGateRecheckV1','rendererGatePowerV1','rendererGateRecoveryV1',
            'rendererGateDisplayWriteV1','rendererGateRefusalV1','rendererGateAdmissionV1','rendererGateRetirementV1')]
    complete=all(source['state']=='reported' for source in (renderer,native,saves))
    # A malformed optional receipt can hide a write even when counters read zero.
    # Do not turn such a conflict into a negative observation.
    unclear=any(source.get('state','not-reported') not in ('reported','not-reported')
                for source in (display,runtime,*detail)) or (admission is not None and admission['state']!='reported')
    applied=gates.get('domainGateAppliedV1',{})
    unclear |= retirement is not None and retirement['state']!='reported'
    unclear |= applied.get('state','reported')!='reported'
    at_read=gates.get('domainGateAtReadV1',{})
    unclear |= at_read.get('state','reported')!='reported'
    # A matched result is already accounted for by the validated display
    # binding and Native outcome on its own side. Keep conflicts conservative.
    if 'rendererGateAppliedOrdinalV1' in gates:
        unclear |= gates['rendererGateAppliedOrdinalV1'].get('state')!='same-outcome'
    write_origin=display.get('source') in ('write-confirmed','write-opposite','runtime-only')
    association=gates.get('rendererGateDisplayWriteV1',{})
    edges=gates.get('virtualTimeline',{}).get('sourcesV1',())
    sides={}
    for side in directions:
        view=sides[side]=dict(state='unverified',rendererReplyCoverageV1=_gate_reply_coverage(renderer,side))
        observed=sum(e['origin']=='domain-set' and e['value']==('on' if side=='enable' else 'off') for e in edges)
        if observed:
            view['domainSetObservations']=observed
        for source,key in ((renderer,'rendererSignals'),(native,'nativeSignals'),(saves,'saveSignals')):
            if source['state']=='reported':
                view[key]=[field for field,value in source[side].items() if value]
        if not complete:
            continue
        invoked=bool(renderer[side]['invoked'])
        process=bool(view['nativeSignals'] or view['saveSignals'] or side in applied
                     or at_read.get('direction')==side)
        if invoked or process:
            view['state']='both-observed' if invoked and process else 'renderer-only' if invoked else 'native-only'
        elif not (observed or unclear or (write_origin and association.get('direction',side)==side)
                  or any(x.get('state')=='reported' and x.get('direction',side)==side for x in detail)
                  or (retirement and retirement[side]!='not-observed')
                  or (admission and admission[side]!='not-observed')):
            view['state']='preflight-only' if renderer[side]['noPermit'] else 'no-domain-write-observed'
    states={v['state'] for v in sides.values()}
    state=('domain-activity' if states & {'both-observed','renderer-only','native-only'} else
           'unverified' if 'unverified' in states else 'preflight-only' if 'preflight-only' in states else
           'no-domain-write-observed')
    startup=gates.get('domainGateStartupV1',{})
    read=gates['rendererGateReadV1']
    bit=startup.get('decision')
    agrees=(startup.get('state')=='reported' and bit in ('on','off') and
            read['state']=='reported' and read['lastRead']==read['display']==bit and
            display.get('state')=='reported' and display.get('source')=='read-pair' and
            all(gates[key]['manifest']==gates[key]['availability']==bit for key in ('virtual','gyro')))
    return dict(state=state,directionsV1=sides,startupAndReadback=bit if agrees else 'unverified',
                scope='Nonzero renderer module and Native process signals for logs.domainSetEnabled only. '
                      'Only means no counterpart observed in the other counters. '
                      'Reply coverage includes unknown results; a gap may be in flight, not proof of IPC loss. '
                      'Domain-set observations are retained initial states or changes, not all requests. '
                      'Not paired, not clicks, uninterrupted state, successful writes or persistence.')


def _intake_gates(lines,availability,op,*,queue_out=None):
    # Only fixed labels, counts and manifest line numbers. Never relay
    # free-form source names, machine timestamps or the raw timeline.
    from log_lane_audit import input_capture_queue_evidence,manifest_operation_writer,neptune_queue_snapshot
    from ai_log_reader import export_operation_record
    from measure_log_zip_delta import field_inventory_schema_valid
    gates=_motion_export_gates(lines,availability,op)
    timeline=gates['virtualTimeline']
    if timeline['state']=='reported':
        timeline['retainedPattern']=('both-states' if timeline['observedOn'] and timeline['observedOff']
                                     else 'on-only' if timeline['observedOn'] else 'off-only')
    sensor='unverified'
    if field_inventory_schema_valid(availability,'discovery-before-snapshot-not-packed-byte-proof'):
        q=input_capture_queue_evidence(availability,dict(status='selected',selectedOccurrence=0),
                                       str(op['writerPid']),manifest_operation_writer(op))
        if neptune_queue_snapshot(q,export_operation_record(availability),op)['state']=='observed':
            gates['queueFieldNamesV1']=[k for k in _QUEUE_FIELDS if k in q['reported']]
            if 'neptuneDrainTailsV1' in q:
                gates['neptuneDrainTailsV1']=q['neptuneDrainTailsV1']
            from ai_log_reader import capture_detail_gates
            pair=capture_detail_gates(q['reported'],availability).get('queueFileResetV1')
            if pair:
                gates['queueFileResetV1']=pair
            if 'captureRuntimeV1' in q['reported']:
                gates['captureRuntimeV1']=q['reported']['captureRuntimeV1']
            if queue_out is not None:
                queue_out.update(q['reported'],status='writer-bound')
            if 'gyroStatusDueV1' in q['reported']:
                gates['gyroStatusDueV1']=q['reported']['gyroStatusDueV1']
                gates['gyroQueueTickV1']=q['snapshotTickMs']
                for field in ('gyroLastGateOffOrdinalV1','gyroDetailDecisionV1','gyroLastDetailQueuedV1','gyroDetailAppendV1'):
                    if field in q['reported']:
                        gates[field]=q['reported'][field]
            value=q['reported'].get('sensorDetailEnabledV1')
            sensor='on' if value is True else 'off' if value is False else 'unreported'
    gates['sensorAtQueueSnapshot']=sensor
    gates['gateSnapshotsV1']=_gate_snapshots(gates)
    gates['switchExerciseV1']=_switch_exercise(gates)
    return gates


def _intake_source_cuts(archive, entries, operation, *, read_snapshot=None):
    doc,error=read_snapshot() if read_snapshot else _open_receipt(archive,entries)
    return error if error else writer_source_cuts(entries,doc,operation)


def _intake_writer_windows(availability, entries, operation, snapshot, cuts, *, health=None):
    """Fixed active lanes only. Never derive retained rows from cumulative accepts."""
    from functools import lru_cache
    from measure_log_zip_delta import field_virtual_buffer_evidence
    names=('virtual-gamepad.log','virtual-gamepad-samples.log','virtual-gamepad-frames.log',
           'gyro-motion-samples.log','focus-trace.log')
    @lru_cache(maxsize=1)
    def buffer():
        return field_virtual_buffer_evidence(availability,dict(state='selected'),operation,include_gyro=True,include_focus=True)

    result={}
    if health is not None:
        health.update(operation=operation,slots={})
    for name in names:
        matches=[i for i in entries if i.filename.casefold()==name]
        rotated=any(i.orig_filename in (name+'.1',name+'.prev',name+'.previous') for i in entries)
        member=('rotation-only' if rotated else 'missing') if not matches else (
            'ambiguous' if len(matches)!=1 or matches[0].orig_filename!=name else
            'listed' if matches[0].file_size else 'empty')
        raw=_writer_intake(name,member,availability,operation,lambda:snapshot,buffer,rotated=rotated,
                           health_slots=health['slots'] if health is not None else None)
        row=result[name]=dict(member=member,writerState=raw['writerState'])
        for key in ('callsAtAvailability','acceptedAtAvailability','pendingAtAvailability','deletesAtAvailability',
                    'failureObservationsAtAvailability'):
            if key in raw:
                row[key]=raw[key]
        if 'sourceOpenV1' not in raw:
            continue
        opening=raw['sourceOpenV1']
        state=opening['state']
        row['sourceOpenV1']=dict(state=state)
        if state=='reported':
            for key in ('acceptedAtSourceOpen','additionalCalls','additionalStreamAcceptedLines','elapsedMs'):
                row['sourceOpenV1'][key]=opening[key]
            row['sourceOpenV1']['deleteIntervalV1']=opening.get('deleteIntervalV1',dict(state='unreported'))
            if 'rotationIntervalV1' in opening:
                row['sourceOpenV1']['rotationIntervalV1']=opening['rotationIntervalV1']
    timing=qualify_writer_opens(result,entries,snapshot[0],cuts)
    return dict(byMember=result,sourceOpenSequenceV1=timing,
                scope='Independent cumulative stream accepts from availability to source open. '
                      'Deletes count confirmed local active-file removals, not rotations. '
                      'Rotation attempts and reopen sizes do not prove replacement success. '
                      'Order follows staging indexes, not events. Not retained rows, durable writes, '
                      'sampling rates or queue admissions.')


def _periodic_retention(inventory,writers,baseline):
    """No extra archive reads. Never use retained bytes as a writer counter."""
    def slots(view,base):
        roles=view['byRole'].get('periodic',{})
        physical=view['physicalByMemberV1']
        result={}
        for suffix in _ROLE_SUFFIXES:
            name=base+suffix
            if name in roles.get('ambiguous',()):
                return None
            if name in roles.get('empty',()):
                result[name]=(0,None)
            elif name in physical:
                result[name]=(physical[name]['bytes'],physical[name]['sha256'])
        return result
    by_member={}
    for base in _INTAKE_ROLES['periodic']:
        now=slots(inventory,base)
        prior=slots(baseline,base) if baseline is not None else None
        writer=writers.get(base,{})
        opening=writer.get('sourceOpenV1',{})
        accepts=opening.get('acceptedAtSourceOpen')
        verified=(writer.get('writerState')=='reported' and writer.get('member')=='listed'
                  and opening.get('state')=='reported' and type(accepts) is int and 0<=accepts<2**53-1)
        result=by_member[base]=dict(priorSlots='unverified',acceptsVsLF='unverified',
            writerAtOpen=('positive' if accepts else 'zero') if verified else 'unverified')
        if not now:
            continue
        if prior is not None and any(size for size,_ in now.values()):
            result['priorSlots']='identical' if now==prior else 'different'
        files=[inventory['physicalByMemberV1'][name] for name,(size,_) in now.items() if size]
        total=sum(f['lfCount'] for f in files)
        result.update(nonemptyMembers=len(files),physicalLF=total,
                      unterminatedMembers=sum(not f['endsLF'] for f in files))
        if verified and files and not result['unterminatedMembers']:
            result['acceptsVsLF']='above' if accepts>total else 'below' if accepts<total else 'equal'
    return dict(byMember=by_member,
        scope='Cumulative stream accepts at active source open versus physical LF in listed periodic '
              'files including rotations, blanks and older writers. Prior slots compare names, sizes and '
              'digests only. Not writer attribution, missing samples, continuity, rate or current activity.')


def _suffix_roles(roles,measurements):
    """Compare physical files, never count a rotation or a prefix tie twice."""
    result={}
    for role,files in roles.items():
        candidates=[]
        unknown=[]
        unchanged=[]
        for name in (*files.get('active',()),*files.get('rotation',())):
            item=measurements[name]
            hits=item.get('previousFamilyMatchesV1') or [item.get('previousActiveV1',{})]
            best=hits[0]  # Already ordered by suffix length, then member.
            if best.get('state')=='identical-bytes':
                unchanged.append(name)
            elif best.get('state')=='exact-lf-prefix':
                candidates.append(dict(member=name,priorMembers=[h['member'] for h in hits
                    if h.get('suffixBytes')==best['suffixBytes']],
                    prefixBytes=item['bytes']-best['suffixBytes'],suffixBytes=best['suffixBytes'],
                    suffixLF=best['suffixLF'],endsLF=item['endsLF']))
            else:
                unknown.append(name)
        candidates.sort(key=lambda x:(-x['suffixBytes'],x['member']))
        result[role]=dict(rankedSuffixes=candidates,unchanged=unchanged,unmatched=unknown,
                          ambiguous=files.get('ambiguous',[]),empty=files.get('empty',[]))
    return dict(byRole=result,scope='Only exact LF-ended prior prefixes qualify for positive suffixes. '
                'Ranks are per physical member, never sum overlapping rotations. Bytes include any '
                'unterminated tail. LF is not an event count. No chronology, writer or rate inferred.')


def _intake_crc(archive,entries,inventory=None,previous=None):
    # Stream each occurrence once. Only canonical, nonempty, unambiguous
    # root files receive measurements. No JSONL decoding or payload retention.
    from ai_log_reader import MAX_MEMBER,MAX_MEMBERS,MAX_TOTAL,canonical_name
    if (len(entries)>MAX_MEMBERS or any(i.file_size>MAX_MEMBER for i in entries)
            or sum(i.file_size for i in entries)>MAX_TOTAL):
        return dict(state='byte-or-member-limit')
    roles=_intake_roles(entries) if inventory is not None else dict(byRole={})
    selected={name for role in roles['byRole'].values() for key in ('active','rotation')
              for name in role.get(key,())}
    baseline=(previous or {}).get('physicalByMemberV1',{})
    families={}
    for prior,record in baseline.items():
        families.setdefault(canonical_name(prior),{})[prior]=record
    measurements={}
    for i,entry in enumerate(entries):
        name=entry.filename
        digest=hashlib.sha256() if name in selected else None
        base=canonical_name(name) if digest else None
        old=baseline.get(base)
        # Split each CRC block at the earlier family's distinct LF boundaries.
        # Never extend an unterminated tail. Whole-file equality still applies.
        family=families.get(base,{})
        cuts=sorted({v['bytes'] for v in family.values()
                     if v['endsLF'] and v['bytes']<entry.file_size},reverse=True)
        prefixes={}
        try:
            with archive.open(entry) as stream:
                actual=lines=0
                ends=False
                while block:=stream.read(256*1024):
                    if digest is not None:
                        lines+=block.count(b'\n')
                        ends=block.endswith(b'\n')
                        start=0
                        while cuts and cuts[-1]<=actual+len(block):
                            boundary=cuts.pop()
                            cut=boundary-actual
                            digest.update(memoryview(block)[start:cut])
                            prefixes[boundary]=digest.hexdigest()
                            start=cut
                        digest.update(memoryview(block)[start:] if start else block)
                    actual+=len(block)
                if actual!=entry.file_size:
                    return dict(state='length-mismatch',memberIndex=i)
        except (NotImplementedError,*ZIP_READ_ERRORS):
            return dict(state='member-unreadable',memberIndex=i)
        if digest is not None:
            item=measurements[name]=dict(bytes=actual,sha256=digest.hexdigest(),lfCount=lines,endsLF=ends)
            matches=[]
            for prior,v in family.items():
                size=v['bytes']
                if size==actual and item['sha256']==v['sha256']:
                    match=dict(state='identical-bytes',member=prior)
                elif v['endsLF'] and prefixes.get(size)==v['sha256']:
                    match=dict(state='exact-lf-prefix',member=prior,
                               suffixBytes=actual-size,suffixLF=lines-v['lfCount'])
                else:
                    continue
                matches.append(match)
                if prior==base:
                    item['previousActiveV1']=match
            if old and 'previousActiveV1' not in item:
                item['previousActiveV1']=dict(member=base,state='prefix-not-established' if old['endsLF']
                                              else 'previous-tail-unterminated')
            if any(m['member']!=base for m in matches):
                # Same bytes can be present at several slots. Keep all ties;
                # shorter prefixes overlap, not independent increments.
                item['previousFamilyMatchesV1']=sorted(matches,key=lambda m:(m.get('suffixBytes',0),m['member']))
    if inventory is not None:
        roles.update(physicalByMemberV1=measurements,
            physicalScope='Uncompressed bytes and LF delimiters, including blank and malformed lines. '
                          'Previous matches are per file family, not writer, chronology, delivery, '
                          'unique events or a rate. Do not sum overlapping copies or rotations.')
        if previous is not None:
            roles['previousZipSha256']=previous['zipSha256']
            roles['suffixRankingV1']=_suffix_roles(roles['byRole'],measurements)
        inventory.update(roles)
    return dict(state='checked',members=len(entries))


def _compare_intake_health(previous,prior,current,latest):
    from measure_log_zip_delta import writer_health_change
    view=dict(previousState=previous['state'],scope='Two explicitly selected ZIPs, availability to '
              'availability only. Pending rows are not failures. Callback and failure counters can overlap. '
              'No delivery or device loss inferred.')
    if previous.get('zipSha256'):
        view['previousZipSha256']=previous['zipSha256']
    if previous['state']!='operation-matched':
        return dict(view,state='previous-unverified')
    if previous['zipSha256']==current['zipSha256']:
        return dict(view,state='duplicate-archive')
    a,b=prior['operation'],latest['operation']
    if any(a[k]!=b[k] for k in ('writerPid','writerProcessCreation100ns')):
        return dict(view,state='different-writers')
    if a['ordinal']==b['ordinal']:
        return dict(view,state='same-ordinal-distinct-archives')
    if any(int(a[k])>=int(b[k]) for k in ('ordinal','startedTickMs')):
        return dict(view,state='operation-order-unqualified')
    # Do not use disk digests as runtime identity. A reported marker change
    # within a single PID/birth is contradictory even across disk updates.
    old,new=(r.get('reportedCompiledMarker') for r in (previous,current))
    if old and new and old!=new:
        return dict(view,state='running-marker-conflict')
    rows={}
    for name in sorted(prior['slots'].keys() | latest['slots'].keys()):
        rows[name]=writer_health_change(prior['slots'].get(name),latest['slots'].get(name))
    return dict(view,state='reviewed' if any(v['state']=='reported' for v in rows.values())
                else 'no-comparable-windows',byMember=rows)


class _NoSampleReads:
    # Bound memory across active and rotated members. Selection and omission
    # are independent observations, not proof of lost or delivered motion.
    limit=8192
    def __init__(self):
        self.keys={}
        self.blocked={}
        self.counts=Counter()
        self.selected_ticks=Counter()
        self.zero_clocks=Counter()
        self.clock_refs={}
        self.overflow=False

    def _block(self,key,reason,ref):
        if self.overflow:
            return
        if key not in self.blocked and len(self.blocked)>=self.limit:
            self.keys.clear()
            self.blocked.clear()
            self.overflow=True
        elif key not in self.blocked or (reason=='also-selected' and self.blocked[key][0]!=reason):
            self.blocked[key]=(reason,ref())

    def status(self,row,shape,gate,path,member,line,offset,raw):
        def ref():
            return dict(member=member,line=line,byteOffset=offset,byteLength=len(raw),
                        rawLineSha256=hashlib.sha256(raw).hexdigest())
        if shape=='current-with-receipt' and not self.overflow:
            from ai_log_reader import selected_frame_read
            receipt=row['neptuneReceiptV1']
            selected=selected_frame_read(receipt)
            if selected['state']=='reported':
                self.selected_ticks[row['sampleTickMs']%1000]+=1
                self._block((receipt['powerGeneration'],selected['topology'],selected['attempt']),
                            'also-selected',ref)
        from ai_log_reader import neptune_zero_tail,neptune_zero_clock
        label=row.get('neptuneSelectionV1')
        key=row.get('neptuneNoSampleReadV1')
        tail=neptune_zero_tail(row)
        stamp=neptune_zero_clock(row,tail)
        if 'neptuneZeroTailV1' in row or 'neptuneZeroClockV1' in row:
            self.zero_clocks[stamp]+=1
            if stamp not in self.clock_refs:
                self.clock_refs[stamp]=ref()
        if key is None:
            if shape=='no-current-sample' and label in ('motion-unobserved','revision-unavailable','submission-check-rejected'):
                self.counts['no-key']+=1
            return
        from ai_log_reader import neptune_no_sample_key
        key=neptune_no_sample_key(row)
        if key is None:
            self.counts['invalid']+=1
            return
        if (shape!='no-current-sample' or gate!='no-snapshot' or path not in ('no-snapshot','session-reset')
                or label not in ('motion-unobserved','revision-unavailable','submission-check-rejected')):
            self.counts['conflict']+=1
            self._block(key,'conflicting-status',ref)
            return
        self.counts['reported']+=1
        if self.overflow:
            return
        if key in self.keys:
            self.keys[key]['statuses']+=1
            if self.keys[key]['statuses']==2:
                self.keys[key]['secondStatus']=ref()
        elif len(self.keys)>=self.limit:
            self.overflow=True
            self.keys.clear()
        else:
            self.keys[key]=dict(statuses=1,frames=0,label=label,tick=row['sampleTickMs'],status=ref(),
                                tail=tail,zeroClock=stamp)

    def frame(self,identity,row,outcome,reference,tail=None):
        from ai_log_reader import neptune_read_clock,neptune_status_read_clock
        key,tick=identity
        hit=self.keys.get(key)
        if not hit:
            return
        hit['frames']+=1
        if hit['frames']==2:
            hit['secondFrame']=reference()
        if hit['frames']!=1:
            return
        hit['frame']=reference()
        clock=neptune_status_read_clock(row,neptune_read_clock(row),hit['tick'],status_tail=hit['tail'])
        expected={'motion-unobserved':'omitted:motion-unobserved','revision-unavailable':'omitted:no-revision'}
        if tick<hit['tick']:
            state='earlier-frame'
        elif (clock not in ('inline','restored','ageUnreported','unreported') or
                hit['zeroClock'] not in ('equal-tail','unreported')):
            state='clock-conflict'
        elif outcome in ('invalid','unreported','mask-conflict'):
            state=outcome
        elif hit['label'] not in expected:
            state='submission-check-only'
        else:
            state='same-omission' if expected[hit['label']]==outcome else 'reason-conflict'
        hit['frameTail']=tail
        hit['relation']=state

    def summary(self,partial,status_partial,frames,present):
        coverage=('partial' if status_partial else 'no-eligible-status' if not self.counts else
                  'mixed' if len(self.counts)>1 else next(iter(self.counts)))
        result=dict(statusRows=self.counts,statusCoverage=coverage,
            scope='Export writer through start. Unique power/topology/attempt only. Compare explicit reasons, '
                  'not nearby timestamps, counts, IMU samples, admission or delivery.')
        if self.zero_clocks and not status_partial:
            result['zeroClockV1']=dict(rows=self.zero_clocks,first=self.clock_refs,
                scope='Same-row unselected status read vs zero tail only. No frame, motion selection, '
                      'device freshness or delivery implied. Unreported is not equality.')
        if self.overflow or partial or status_partial:
            return dict(result,state='index-limit' if self.overflow else 'partial')
        if not present:
            return dict(result,state='missing-carrier')
        counts,first=Counter(),{}
        tails,tail_refs=Counter(),{}
        unmatched,examples=Counter(),{}
        # Numeric coverage only, not a chronological or nearest-frame join.
        bounds={}
        if not frames.overflow:
            for key in frames.keys:
                lo,hi=bounds.get(key[:2],(key,key))
                bounds[key[:2]]=min(lo,key),max(hi,key)
        for key,hit in self.keys.items():
            state=(self.blocked[key][0] if key in self.blocked else
                   'repeated-status' if hit['statuses']>1 else 'multiple-frames' if hit['frames']>1
                   else hit.get('relation','no-observed-frame'))
            counts[state]+=1
            if state=='no-observed-frame' and not frames.overflow:
                span=bounds.get(key[:2])
                group=('no-eligible-frame' if not bounds else 'other-context-only' if not span else
                       'below-range' if key<span[0] else 'above-range' if key>span[1] else 'inside-range')
                unmatched[group]+=1
                if group not in examples:
                    example=examples[group]=dict(status=hit['status'])
                    if span:
                        example.update(minFrame=frames.keys[span[0]]['first'],maxFrame=frames.keys[span[1]]['first'])
            if state=='same-omission' and hit['label']=='motion-unobserved':
                a,b=hit['tail'],hit['frameTail']
                if a is not None or b is not None:
                    relation=('invalid' if any(v is not None and not isinstance(v,tuple) for v in (a,b)) else
                              'frame-only' if a is None else 'status-only' if b is None else
                              'same' if a==b else 'different')
                    tails[relation]+=1
                    tail_refs.setdefault(relation,dict(status=hit['status'],frame=hit['frame']))
            if state not in first:
                example=first[state]=dict(status=hit['status'],selection=hit['label'])
                if key in self.blocked:
                    example['otherStatus']=self.blocked[key][1]
                elif hit['statuses']>1:
                    example['otherStatus']=hit['secondStatus']
                elif hit['frames']:
                    example['frame']=hit['frame']
                    if hit['frames']>1:
                        example['otherFrame']=hit['secondFrame']
        if unmatched:
            result['unmatchedCoverageV1']=dict(counts=unmatched,first=examples,
                scope='Unique no-observed-frame reads vs retained stable live frame attempt extrema in the '
                      'same power/topology through export start. Numeric range only, not continuity, '
                      'time order, eligibility for periodic logging, or loss.')
        elif frames.overflow and counts['no-observed-frame']:
            result['unmatchedCoverageV1']=dict(state='index-limit')
        if tails:
            result['tailJoinV1']=dict(byRead=tails,firstByState=tail_refs,
                scope='Subset of unique same-omission motion-unobserved reads with a tail claim. Not selected motion.')
        return dict(result,state='counted' if counts else 'no-indexed-read',byRead=counts,firstByState=first)


class _StatusInputIndex:
    limit=8192

    def __init__(self,collect_axes=True):
        self.collect_axes=collect_axes
        self.rows=0
        self.overflow=False
        self.variants={}
        self.no_sample=_NoSampleReads()
        self.admission_window=None
        self.power_window=None
        self.late_decision=None
        self.late_exit=False
        self.late_progress=None
        self.invalid_deck_routes=set()
        self.deck_statuses={}
        self.selected_frames={}
        self.prior_decisions={}
        self.frame_quiet={}
        self.exit_carriers=set()
        self.prior_progress={}
        self.detail_queue={}

        self.legacy_keys={}
        self.has_admission_field=False

    def observe_late_decision(self,row,shape,gate,path):
        if (shape not in ('current-with-receipt','no-current-sample') or
                gate in ('invalid','conflict','unqualified') or path in ('invalid','conflict','unqualified')):
            return
        self._late_carrier(row,False)

    def _late_carrier(self,row,exit_route):
        expected=self.detail_queue.get('gyroDetailDecisionV1')
        if not expected or type(row.get('gyroStatusAdmissionV1')) is not int:
            return
        if (row['gyroStatusAdmissionV1']!=expected[0]+1 or
                row['sampleTickMs']<=self.detail_queue['snapshotTickMs']):
            return
        from ai_log_reader import neptune_prior_decision,neptune_prior_progress
        decision=neptune_prior_decision(row)
        progress=neptune_prior_progress(row)
        if decision in ('build','gate-off','window-closed') and progress[0] in ('absent','reported'):
            self.late_decision=decision
            self.late_exit=exit_route
            self.late_progress=progress if progress[0]=='reported' else None

    def late_queue_check(self,end):
        # The carrying status was sampled after the queue observation. Do not
        # promote its fields into the export-start population or detail joins.
        window=self.admission_window
        if self.late_decision is None or window is None or not self.deck_statuses:
            return None
        n,expected=self.detail_queue['gyroDetailDecisionV1']
        prior,carrier=window.index.get(n),window.index.get(n+1)
        if (not prior or not carrier or prior[1]>end or carrier[1]-prior[1]<1000 or
                n not in self.deck_statuses or self.deck_statuses[n][0] not in ('current-with-receipt','no-current-sample')):
            return None
        if n in self.invalid_deck_routes:
            return None
        _,bus,checks=self.deck_statuses[n]
        timing=checks[0] if isinstance(bus,tuple) else self.selected_frames.get(n,('absent',None))[0]
        if bus=='invalid' or timing in ('invalid','conflict'):
            return None
        state='match' if expected==self.late_decision else 'conflict'
        if state=='match' and ((timing in ('closed','not-open') and expected=='build') or
                               (timing=='open' and expected=='window-closed')):
            state='window-conflict'
        extra={'exitCarrierV1':True} if self.late_exit else {}
        if state=='match' and expected=='build' and self.late_progress:
            # The drain publishes only a strictly newer ordinal. Two explicit
            # stages for N must agree. Queue-return and append are independent;
            # neither an older key nor an unobserved watermark proves failure.
            _,returned,stage=self.late_progress
            append=self.detail_queue.get('gyroDetailAppendV1')
            same=append and append[0]==n
            comparison=('status-unobserved' if stage=='unobserved' else
                        'no-same-key' if not same else 'match' if append[1]==stage else 'conflict')
            extra['carriedProgressV1']=dict(queueReturned=returned,statusAppend=stage,
                appendComparison=comparison,**({'queueAppend':append[1]} if same else {}),
                scope='Progress for N sampled by N+1 after queue snapshot. Never backfill export start. '
                      'Decision match does not imply append agreement or durable delivery.')
        return dict(state=state,**extra,
            ordinal=n,decision=expected,carriedDecision=self.late_decision,
            snapshotTickMs=self.detail_queue['snapshotTickMs'],prior=window._locator(n,prior),
            carrier=window._locator(n+1,carrier),
            scope='Same-writer Deck decision for retained N through export start. N+1 was sampled strictly '
                  'after the queue snapshot. Not a through-start carrier, append or delivery receipt.')

    def deck_exit_status(self,row,*,late=False):
        # Only a carrier. Never insert an other-route sample into deck_statuses.
        from ai_log_reader import neptune_exit_carrier,neptune_prior_decision,neptune_prior_progress
        if self.deck_statuses is None or not neptune_exit_carrier(row):
            return
        if late:
            self._late_carrier(row,True)
            return
        decision=neptune_prior_decision(row)
        if decision not in ('gate-off','window-closed','build'):
            return
        n=row['gyroStatusAdmissionV1']
        if n not in self.exit_carriers and len(self.exit_carriers)>=self.limit:
            self.deck_statuses=None
            return
        self.exit_carriers.add(n)
        self._observe_frame_quiet(row,n)
        self.prior_decisions[n]=decision
        if decision=='build' or 'priorDetailProgressV1' in row:
            self.prior_progress[n]=neptune_prior_progress(row)

    def _observe_frame_quiet(self,row,n):
        if 'priorDeckFrameQuietV1' in row:
            ordinal=row['priorDeckFrameQuietV1']
            self.frame_quiet[n]=type(ordinal) is int and n>1 and ordinal==n-1

    def deck_status(self,row,shape,gate,path,member,line,offset,raw):
        # Only numeric data from already selected through-start writer rows.
        if 'gyroStatusAdmissionV1' not in row:
            if (not self.collect_axes or self.legacy_keys is None or self.has_admission_field or
                    shape!='current-with-receipt' or type(row.get('writerEnvelopeSchema')) is not int or
                    row['writerEnvelopeSchema']!=1 or gate in ('invalid','unqualified','conflict') or
                    path in ('invalid','unqualified','conflict') or 'neptuneMissingBusV1' in row):
                return
            key=tuple(row['neptuneReceiptV1'][k] for k in
                      ('powerGeneration','rawGeneration','capturedTickMs','revision','sequence'))
            if not all(key[:2]):
                return
            if key not in self.legacy_keys:
                if len(self.legacy_keys)>=self.limit:
                    self.legacy_keys=None
                    return
                self.legacy_keys[key]=dict(rows=0,first=dict(member=member,line=line,byteOffset=offset,
                    byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest()))
            self.legacy_keys[key]['rows']+=1
            return
        self.has_admission_field=True
        n=row.get('gyroStatusAdmissionV1')
        if self.deck_statuses is None or type(n) is not int or not 0<n<(1<<53)-1:
            return
        if n not in self.deck_statuses and len(self.deck_statuses)>=self.limit:
            self.deck_statuses=None
            return
        bus=None
        if 'neptuneMissingBusV1' in row:
            pair=row['neptuneMissingBusV1']
            bus=(tuple(pair) if shape=='no-current-sample' and isinstance(pair,list) and len(pair)==2
                 and all(type(x) is int and 0<=x<1<<64 for x in pair)
                 and pair[0]<=row['sampleTickMs'] else 'invalid')
        checks=None
        if isinstance(bus,tuple):
            from ai_log_reader import neptune_detail_window,neptune_periodic_power
            window,_=neptune_detail_window(row)
            if window!='unreported' and not (gate=='no-snapshot' and path in ('no-snapshot','session-reset')):
                window='conflict'
            state=neptune_periodic_power(row,gate,path)
            power=row['neptuneBusPowerV1'] if state in ('no-read','same','different') else state
            checks=window,power
        elif shape=='current-with-receipt':
            receipt=row['neptuneReceiptV1']
            checks=gate,path,tuple(receipt[k] for k in ('powerGeneration','rawGeneration','capturedTickMs','revision','sequence'))
        from ai_log_reader import neptune_selected_frame,neptune_prior_decision
        self._observe_frame_quiet(row,n)
        if 'priorDetailDecisionV1' in row or 'priorDetailProgressV1' in row or n in self.frame_quiet:
            self.prior_decisions[n]=neptune_prior_decision(row)
            if self.prior_decisions[n]=='build' or 'priorDetailProgressV1' in row:
                from ai_log_reader import neptune_prior_progress
                self.prior_progress[n]=neptune_prior_progress(row)
        frame=neptune_selected_frame(row,shape)
        if frame[0]!='absent':
            self.selected_frames[n]=frame
        self.deck_statuses[n]=shape,bus,checks
        if gate in ('invalid','conflict','unqualified') or path in ('invalid','conflict','unqualified'):
            self.invalid_deck_routes.add(n)

    def legacy_imu(self,carrier,targets,multiplicity):
        # This projection never establishes an ordinal, sample or BUS link.
        if carrier!='reviewed':
            return dict(state=carrier)
        if self.legacy_keys is None:
            return dict(state='index-limit')
        keys,rows,first=Counter(),Counter(),{}
        peak={}
        for key,entry in self.legacy_keys.items():
            hit=targets[key]
            state=hit['state']
            if key in multiplicity:
                physical,offers=multiplicity[key]
                if physical>peak.get('rows',0):
                    peak=dict(rows=physical,offers=offers,status=entry['first'],imu=hit['first'],axisState=state)
            keys[state]+=1
            rows[state]+=entry['rows']
            if state not in first:
                refs=first[state]=dict(status=entry['first'])
                for field in ('first','axesSource','invalid','conflict','after'):
                    if field in hit and (field!='after' or state=='only-after-start'):
                        refs['imu' if field=='first' else field]=hit[field]
        return dict(state='reviewed',statusRows=sum(rows.values()),distinctKeys=len(self.legacy_keys),
                    byKey=dict(keys),byRow=dict(rows),first=first,matchedKeys=len(multiplicity),
                    matchedImuRows=sum(v[0] for v in multiplicity.values()),
                    matchedImuOffers=sum(v[1] for v in multiplicity.values()),
                    **({'peakImuRowsV1':peak} if peak else {}),
                    scope='Qualified pre-ordinal Deck statuses through start vs retained IMU keys. '
                          'Rotations count physical rows; keys may repeat. No detail sample, '
                          'iteration, gate, delivery or loss inferred.')

    def add(self,receipt,member,line,offset,raw):
        from ai_log_reader import neptune_not_ready_axes
        self.rows+=1
        if self.overflow:
            return
        key=tuple(receipt[k] for k in ('powerGeneration','rawGeneration','capturedTickMs','revision','sequence'))
        sample=neptune_not_ready_axes(receipt)
        variant=key,sample.get('axisSha256')
        if variant in self.variants:
            self.variants[variant][0]+=1
        elif len(self.variants)>=self.limit:
            self.variants.clear()
            self.overflow=True
        else:
            ref=dict(member=member,line=line,byteOffset=offset,byteLength=len(raw),
                     rawLineSha256=hashlib.sha256(raw).hexdigest())
            self.variants[variant]=[1,ref,sample]

    def summary(self,targets,*,incomplete):
        from ai_log_reader import compare_neptune_input
        if self.overflow:
            return dict(state='index-limit',rows=self.rows,variantLimit=self.limit)
        counts=Counter()
        result=dict(state='reviewed',rows=self.rows,comparisons=counts,
                    scope='Eligible explicit input rows outside previous prefixes through export start. '
                          'First difference in scan order, not device chronology.')
        for (key,_),(n,ref,sample) in self.variants.items():
            hit=targets[key]
            axes=hit.get('_axes') if hit['state']=='consistent-axes' else None
            outcome=compare_neptune_input(sample,axes)
            counts[outcome]+=n
            if outcome=='not-compared':
                # Count status occurrences once, not IMU copies. Invalid input
                # cannot qualify even if its capture carrier is also missing.
                reason=('invalid-status-axes' if sample['state']!='finite' else
                        'partial' if incomplete else hit['state'])
                reasons=result.setdefault('notComparedByReasonV1',{})
                if reason not in reasons:
                    first=dict(status=ref)
                    if reason=='conflicting-axes':
                        first.update(capture=hit['axesSource'],conflict=hit['conflict'])
                    elif reason in ('invalid-axes','only-after-start','key-without-axes'):
                        first['capture']=hit[{'invalid-axes':'invalid','only-after-start':'after',
                                              'key-without-axes':'first'}[reason]]
                    reasons[reason]=dict(rows=0,first=first)
                reasons[reason]['rows']+=n
            if outcome=='different' and 'firstDifferenceV1' not in result:
                result['firstDifferenceV1']=dict(status=ref,capture=hit['axesSource'])
        return result


class _ProcessorImuJoin:
    """Keep generation context only for primary witnesses, not every input key."""
    def __init__(self,status,end,index=None,source=None):
        self.targets={}
        self._source_targets(source)
        self.legacy_targets=None
        self.legacy_multiplicity={}
        self.index=None
        self.writer_rows=0
        self.first_writer=None
        self.inputs=[]
        self.powers={}
        self.generations=Counter()
        self.prefixes={}
        self.end=end
        if not status or status.get('statusWitnessWithheld'):
            return
        for member in status['members'].values():
            for group in member.get('exportWriterGroups',()):
                if 'processorReportKeyV1' not in group:
                    continue
                if group['processorWitnessV1']['sampleTickMs']>end:
                    group['processorImuMatchV1']=dict(state='after-start-not-compared')
                    continue
                key=tuple(group['processorReportKeyV1'])
                hit=self.targets.setdefault(key,{})
                self.powers.setdefault(key[0],dict(rows=0))
                self.generations[key[:2]]=0
                self.prefixes.setdefault(key[:-1],{})[key[-1]]=hit
                group['processorImuMatchV1']=hit
                if 'processorInputV1' in group:
                    self.inputs.append((group['processorInputV1'],hit))
        if index and index.rows:
            self.index=index
            self.status=status
            for key,_ in index.variants:
                self.targets.setdefault(key,{})

    def _source_targets(self,source):
        # Only bounded first/last lifecycle witnesses. The source tick
        # identifies a report, not the time this read was published.
        self.source_refs=[]
        if not source:
            return
        for member in source['members'].values():
            for group in member.get('groups',()):
                if group['reportedWriter']!='export-writer' or group['readState']!='motion-observed':
                    continue
                for ref in (group['first'],group['last']):
                    read=ref['read']
                    key=(read['powerGeneration'],read['rawGeneration'],read['sourceTick'],
                         ref['revision'],read['motionSequence'])
                    self.source_refs.append((ref,self.targets.setdefault(key,{})))

    def observe(self,row,name,line,start,raw,cut):
        from ai_log_reader import _capture_imu_identity,neptune_axis_bytes
        if _capture_imu_identity(row) not in ('keyed','keyed-packed'):
            return
        key=(row['powerGeneration'],row['rawGeneration'],row['capturedAt'],*row['neptuneRevSeqV1'])
        hit=self.targets.get(key)
        def ref():
            return dict(member=name,line=line,byteOffset=start,byteLength=len(raw),
                        rawLineSha256=hashlib.sha256(raw).hexdigest(),tick=row['t'],
                        region='prefix' if start<cut else 'outside-prefix')
        if row['t']>self.end:
            if hit is not None and 'after' not in hit:
                hit['after']=ref()
            return
        # Only retain counters for requested generations and a bounded
        # first locator. Other generations never enter the axis comparison.
        if self.legacy_targets and key in self.legacy_targets:
            # Physical lines and packed offers, not distinct device reports.
            cell=self.legacy_multiplicity.setdefault(key,[0,0])
            cell[0]+=1
            cell[1]+=row.get('neptuneCopiesV1',1)
        self.writer_rows+=1
        if self.first_writer is None:
            self.first_writer=dict(ref(),powerGeneration=key[0],rawGeneration=key[1])
        power=self.powers.get(key[0])
        if power is not None:
            power['rows']+=1
            if 'first' not in power:
                power['first']=dict(ref(),powerGeneration=key[0],rawGeneration=key[1])
        if key[:2] in self.generations:
            self.generations[key[:2]]+=1
        for seq,peer in self.prefixes.get(key[:-1],{}).items():
            if seq!=key[-1] and 'otherSequence' not in peer:
                peer['otherSequence']=dict(ref(),sequence=key[-1])
        if hit is None:
            return
        if 'first' not in hit:
            hit['first']=ref()
        try:
            axes=neptune_axis_bytes(row)
        except (ValueError,TypeError,KeyError,OverflowError):
            if 'invalid' not in hit:
                hit['invalid']=ref()
            return
        if axes is not None:
            if '_axes' not in hit:
                hit['_axes']=axes
                hit['axesSource']=ref()
            elif axes!=hit['_axes'] and 'conflict' not in hit:
                hit['conflict']=ref()

    def finish(self,incomplete,available,*,empty=False):
        for key,hit in self.targets.items():
            hit['state']=('invalid-axes' if 'invalid' in hit else
                          'conflicting-axes' if 'conflict' in hit else
                          'partial' if incomplete else 'no-capture-carrier' if not available else
                          'empty-capture-carrier' if empty else
                          'consistent-axes' if 'axesSource' in hit else 'key-without-axes' if 'first' in hit else
                          'only-after-start' if 'after' in hit else 'no-retained-key')
            if key[-1] not in self.prefixes.get(key[:-1],{}):
                continue
            power=self.powers[key[0]]
            same=self.generations[key[:2]]
            other=hit.pop('otherSequence',None)
            state=('partial' if incomplete else 'no-capture-carrier' if not available else
                   'empty-capture-carrier' if empty else
                   'exact-and-other-sequence' if 'first' in hit and other else
                   'exact' if 'first' in hit else 'other-sequence' if other else
                   'same-generation' if same else 'other-raw-only' if power['rows'] else
                   'other-power-only' if self.writer_rows else 'no-keyed-rows')
            context=hit['generationContextV1']=dict(state=state,writerRows=self.writer_rows,
                samePowerRows=power['rows'],sameGenerationRows=same,
                scope='Keyed physical Neptune rows through export start. Nested counts, not unique reports. '
                      'Different generations and sequences never substitute for an exact key.')
            if self.first_writer:
                context['firstWriter']=self.first_writer
            if power['rows']:
                context['firstSamePower']=power['first']
            if other:
                context['otherSequence']=other
            hit['coverage']='partial' if incomplete else 'reviewed' if available else 'not-reported'
        # Several status occurrences can select one key. Compare each
        # receipt separately, and never publish raw axis values.
        from ai_log_reader import compare_neptune_input
        for sample,hit in self.inputs:
            axes=hit.get('_axes') if hit['state']=='consistent-axes' else None
            sample['captureComparison']=compare_neptune_input(sample,axes)
        if self.index:
            self.status['processorInputsV1']=self.index.summary(self.targets,incomplete=incomplete)
        for ref,hit in self.source_refs:
            # Never forward status-axis decisions to a key-only source.
            state=('partial' if incomplete else 'no-capture-carrier' if not available else
                   'empty-capture-carrier' if empty else 'exact-through-start' if 'first' in hit else
                   'only-after-start' if 'after' in hit else 'no-retained-key')
            ref['imuKeyV1']=dict(state=state,**{k:hit[k] for k in ('first','after') if k in hit})
        for hit in self.targets.values():
            hit.pop('_axes',None)


def _edge_payload(side,kind,row):
    # No free-form row values are retained. A wake has masks on both
    # streams; a sleep only has a reason on the resident stream.
    wake=kind=='controller-wake'
    if side=='capture':
        from ai_log_reader import _controller_edge_state,_controller_mask_stage
        state,_=_controller_edge_state(row)
        if state in ('legacy','invalid','conflict') or _controller_mask_stage(row,state) in ('invalid','conflict'):
            return None
        edge=row['controllerEdgeV1']
        return (edge['cacheChanged'],edge['rawMask'],edge['admittedMask']) if wake else (edge['cacheChanged'],)
    changed='connectionEdgeSequence' in row
    if changed and (type(row['connectionEdgeSequence']) is not int or not 0<row['connectionEdgeSequence']<1<<64):
        return None
    if not wake:
        return (changed,) if row.get('reason')=='xinput-disconnect' else None
    raw,admitted,slots=row.get('connectedMask'),row.get('admittedMask'),row.get('slots')
    if (any(type(v) is not int or not 0<=v<16 for v in (raw,admitted)) or admitted & ~raw or
            not isinstance(slots,list) or len(slots)>4 or any(type(v) is not int for v in slots)
            or slots!=[i for i in range(4) if raw & (1<<i)]):
        return None
    return changed,raw,admitted


class _EdgeAttemptIndex:
    """One export writer only. Attempts are unique across both edge kinds."""
    def __init__(self,limit=4096):
        self.limit=limit
        self.rows={'resident':Counter(),'capture':Counter()}
        self.retained={'resident':{},'capture':{}}
        self.keys={}
        self.payloads={}
        self.overflow=False
        self.resident_state='missing-carrier'

    def observe(self,side,seq,kind,name,line,offset,raw,cut,present,row):
        state=('unreported' if not present else 'keyed' if type(seq) is int and 0<seq<1<<64 else 'invalid')
        self.rows[side][state]+=1
        region='prefix' if offset<cut else 'outside-prefix'
        ref=dict(kind=kind,member=name,line=line,byteOffset=offset,byteLength=len(raw),
                 rawLineSha256=hashlib.sha256(raw).hexdigest(),region=region)
        # Also retain bounded locations for older builds without an attempt
        # key. File order and region describe retention, never chronology.
        by_region=self.retained[side].setdefault(name,{})
        group=by_region.setdefault(region,dict(rows=0,bytes=0,byKind=Counter(),byKeyState=Counter(),first=ref))
        group['rows']+=1
        group['bytes']+=len(raw)
        group['byKind'][kind]+=1
        group['byKeyState'][state]+=1
        group['last']=ref
        if state!='keyed':
            return
        if self.overflow:
            return
        if seq not in self.keys and len(self.keys)>=self.limit:
            self.overflow=True
            self.keys.clear()
            self.payloads.clear()
            return
        pair=self.keys.setdefault(seq,{})
        if side in pair:
            prior=pair[side]
            prior['occurrences']+=1
            if prior['rawLineSha256']!=ref['rawLineSha256']:
                prior.setdefault('firstDifferentV1',ref)
            else:
                prior.setdefault('firstRepeatV1',ref)
            return
        self.payloads[seq,side]=_edge_payload(side,kind,row)
        pair[side]=dict(ref,occurrences=1)

    def summary(self,capture_state):
        carriers=[self.resident_state,capture_state]
        state=('index-limit' if self.overflow else 'partial' if 'partial' in carriers else
               'carrier-unavailable' if carriers!=['reviewed','reviewed'] else
               'no-keyed-rows' if not self.keys else 'reviewed')
        result=dict(state=state,residentCarrier=self.resident_state,captureCarrier=capture_state,
                    rows=self.rows,attemptLimit=self.limit,retainedByMemberV1=self.retained,
                    scope='Export writer only. Retained keys, not event rates, publication or hardware proof.')
        if state!='reviewed':
            return result
        groups=result['byAttemptState']={}
        for seq,pair in self.keys.items():
            label=('ambiguous' if any(v['occurrences']!=1 for v in pair.values()) else
                   'capture-only' if 'resident' not in pair else 'resident-only' if 'capture' not in pair else
                   'kind-conflict' if pair['resident']['kind']!=pair['capture']['kind'] else 'same-key')
            if label not in groups:
                groups[label]=dict(attempts=0,first=dict(readAttempt=seq,**pair))
            groups[label]['attempts']+=1
            if label=='ambiguous':
                duplicate=('different-bytes' if any('firstDifferentV1' in v for v in pair.values())
                           else 'identical-bytes')
                checks=groups[label].setdefault('duplicateRowsV1',{})
                if duplicate not in checks:
                    checks[duplicate]=dict(attempts=0,first=dict(readAttempt=seq,**pair))
                checks[duplicate]['attempts']+=1
            if label=='same-key':
                resident,capture=(self.payloads[seq,side] for side in ('resident','capture'))
                check=('invalid-both' if resident is None and capture is None else
                       'invalid-resident' if resident is None else 'invalid-capture' if capture is None else
                       'cache-and-mask-conflict' if resident[0]!=capture[0] and resident[1:]!=capture[1:] else
                       'cache-conflict' if resident[0]!=capture[0] else
                       'mask-conflict' if resident[1:]!=capture[1:] else 'consistent')
                checks=groups[label].setdefault('payloadChecksV1',{})
                if check not in checks:
                    checks[check]=dict(attempts=0,first=dict(readAttempt=seq,**pair))
                checks[check]['attempts']+=1
        return result


def _virtual_witness_session(archive,inventory,op,availability):
    """Independent first-witness snapshot; never merge with raw capture or the permanent journal."""
    from ai_log_reader import export_operation_record
    from log_lane_audit import load_rows,process_export_member_envelope
    name='virtual-adaptation-session.jsonl'
    slots=inventory['byRole'].get('snapshot',{})
    for state in ('ambiguous','empty'):
        if name in slots.get(state,()):
            return dict(state=state)
    item=inventory['physicalByMemberV1'].get(name)
    if not item:
        return dict(state='missing-member')
    if item['bytes']>4*1024*1024 or item['lfCount']>514:
        return dict(state='over-budget')
    meta=availability.get('virtualAdaptation')
    copy=meta.get('currentProcessExport') if isinstance(meta,dict) else None
    if (not isinstance(copy,dict) or type(copy.get('schemaVersion')) is not int or copy['schemaVersion']!=1
            or copy.get('file')!=name or copy.get('saved') is not True or type(copy.get('bytes')) is not int
            or copy['bytes']!=item['bytes']):
        return dict(state='unverified-copy')
    data=archive.read(name)
    if hashlib.sha256(data).hexdigest()!=item['sha256']:
        raise ValueError('virtual session changed since CRC')
    rows,quality=load_rows(data)
    envelope=process_export_member_envelope(name,rows,{},quality,data)
    if not envelope['retainedRowsConsistencyVerified']:
        return dict(state='unverified-envelope')
    begin,end=rows[0][1],rows[-1][1]
    operation=export_operation_record(begin)
    if (operation['state']!='reported-process-operation' or operation['reported']!=op or
            any(type(begin.get(k)) is not type(op[k]) or begin[k]!=op[k]
                for k in ('writerPid','writerProcessCreation100ns'))):
        return dict(state='writer-or-operation-mismatch')
    fields=('snapshotAvailable','knownFactsAtSnapshot','writtenFacts','omittedFacts',
            'retainedSnapshotRowsComplete','sourceFirstWitnessCoverageComplete')
    if any(k not in copy or type(copy[k]) is not type(end[k]) or copy[k]!=end[k] for k in fields):
        return dict(state='copy-conflict')
    result=dict(state=envelope['status'],member=name,**{k:end[k] for k in fields},
                scope='Retained first witnesses only. No complete history, journal durability or output inferred.')
    if not begin['snapshotAvailable']:
        return result
    # Offer refusals precede export. Even a complete copy can have busy drops.
    usage=envelope.get('virtualSlotUsageV1') or envelope['virtualHeaderCountersV1']
    counters=result['offerCountersV1']={k:begin[k] for k in ('capacity','busyDropsAtSnapshot','capacityDropsAtSnapshot')}
    for key in ('reservationCounterState','reservationOriginsState','fullDropState',
                'sdReservedCapacityDropsV1','sdReservedOriginsV1','virtualFullDropsV1'):
        if usage.get(key) is not None:
            counters[key]=usage[key]
    if 'slotsByKey' in usage:
        result['retainedSlotsByKeyV1']=usage['slotsByKey']
    # Native takes this tick before creating the request directory and
    # calling snapshotForExport. It is not an upper bound on capturedTickMs.
    result['clockState']='unqualified'
    start=int(op['startedTickMs'])
    snapshot=begin.get('snapshotTickMs')
    if (begin.get('clockScope')!='snapshotTickMs=export-request;capturedTickMs=original-first-sample;Windows-boot-monotonic'
            or type(snapshot) is not int or not start<=snapshot<1<<64):
        return result
    groups={}
    requests={}
    offset=data.index(b'\n')+1
    for line,row in rows[1:-1]:
        tick=row.get('capturedTickMs')
        if type(tick) is not int or not 0<=tick<1<<64:
            return result
        stop=data.index(b'\n',offset)+1
        for boundary,counts in ((start,groups),(snapshot,requests)):
            key='before' if tick<boundary else 'after' if tick>boundary else 'tied'
            if key not in counts:
                counts[key]=dict(rows=0,first=dict(line=line,byteOffset=offset,byteLength=stop-offset,
                    rawLineSha256=hashlib.sha256(data[offset:stop]).hexdigest(),capturedTickMs=tick))
            counts[key]['rows']+=1
        offset=stop
    result.update(clockState='reported',snapshotTickMs=snapshot,byExportStart=groups,bySessionRequest=requests)
    return result


def _focus_batch_policy(availability,op):
    from ai_log_reader import domain_snapshot_clock
    from log_lane_audit import buffered_native_sink_evidence,export_operation_record
    from measure_log_zip_delta import field_inventory_schema_valid
    name='focus-trace.log'
    binding=export_operation_record(availability)
    if (not field_inventory_schema_valid(availability,'discovery-before-snapshot-not-packed-byte-proof')
            or binding['state']!='reported-process-operation' or binding['reported']!=op):
        return dict(state='operation-unverified')
    evidence=buffered_native_sink_evidence(availability,dict(status='selected',selectedOccurrence=0),op['writerPid'])
    if evidence['wrapperState']!='recognized' or evidence['fieldIssues'] or evidence['currentPidMatch'] is not True:
        return dict(state='wrapper-unverified')
    wrapper=availability['bufferedNativeLogEvidence']
    if domain_snapshot_clock(wrapper,op)['state']!='reported':
        return dict(state='clock-unverified')
    aliases=[s for s in wrapper['sinks'] if isinstance(s,dict) and isinstance(s.get('file'),str)
             and s['file'].casefold()==name]
    if not aliases:
        return dict(state='slot-unreported')
    if len(aliases)!=1 or aliases[0]['file']!=name:
        return dict(state='ambiguous-slot')
    slot=next((s for s in evidence['sinks'] if s['file']==name),None)
    if not slot or slot['selectionStatus']!='selected' or slot['fieldIssues']:
        return dict(state='slot-unverified')
    activity=slot.get('appendActivityV1',{})
    if activity.get('state')!='reported':
        return dict(state='activity-unverified')
    result=dict(state=activity.get('batch4096State','unreported'),calls=activity['calls'])
    if 'batch4096Calls' in activity:
        result['batch4096Calls']=activity['batch4096Calls']
    return result


def _focus_active_comparison(members,window):
    active=members.get('focus-trace.log')
    if active is None or active['state'] not in ('reviewed','empty'):
        return dict(state='active-unavailable' if active is None else active['state'])
    result=dict(scope='Active file only, complete schema-1 rows of the exporting writer. Cumulative accepts '
                      'include rows no longer retained. A difference is not a count of lost or duplicate rows.')
    rows=excluded=0
    for group in active.get('groups',()):
        if group.get('qualifiedWriterRow'):
            rows+=group['rows']
        elif group['writer'] not in ('other-writer','same-pid-other-birth'):
            excluded+=group['rows']
    result.update(qualifiedRows=rows,unresolvedRows=excluded)
    if window.get('writerState')!='reported':
        return dict(result,state='writer-unverified')
    before=window['acceptedAtAvailability']
    result['acceptedAtAvailability']=before
    opening=window.get('sourceOpenV1',{})
    if opening.get('state')!='reported':
        return dict(result,state='open-unverified',openingState=opening.get('state','unreported'))
    accepted=opening['acceptedAtSourceOpen']
    result.update(acceptedAtSourceOpen=accepted,additionalStreamAcceptedLines=opening['additionalStreamAcceptedLines'])
    if excluded:
        return dict(result,state='unresolved-rows')
    return dict(result,state='above-open-count' if rows>accepted else
                'below-open-count' if rows<accepted else 'equal-at-open')


def _focus_integrity(archive,inventory,op,availability,window):
    from ai_log_reader import evidence_json_loads,_json_line_error_position,_reported_writer_bucket
    writer=str(op['writerPid']),op['writerProcessCreation100ns']
    members={}
    budget=16*1024**2
    role=inventory['byRole'].get('detail',{})
    for suffix in _ROLE_SUFFIXES:
        name='focus-trace.log'+suffix
        if name in role.get('ambiguous',()):
            members[name]=dict(state='ambiguous')
            continue
        if name in role.get('empty',()):
            members[name]=dict(state='empty')
            continue
        item=inventory['physicalByMemberV1'].get(name)
        if not item:
            continue
        if item['bytes']>budget:
            members[name]=dict(state='over-budget')
            continue
        budget-=item['bytes']
        best=(item.get('previousFamilyMatchesV1') or [item.get('previousActiveV1',{})])[0]
        cut=(item['bytes']-best.get('suffixBytes',0)
             if best.get('state') in ('identical-bytes','exact-lf-prefix') else 0)
        digest=hashlib.sha256()
        offset=0
        groups={}
        with archive.open(name) as stream:
            for line,raw in enumerate(stream,1):
                start=offset
                offset+=len(raw)
                digest.update(raw)
                position={}
                owner='not-attributed'
                qualified=False
                if not raw.endswith(b'\n'):
                    state='unterminated-tail'
                elif len(raw)>1024**2:
                    state='line-over-budget'
                else:
                    try:
                        row=evidence_json_loads(raw.decode('utf-8' if start else 'utf-8-sig'))
                    except (ValueError,RecursionError,OverflowError) as error:
                        position=_json_line_error_position(error,raw,initial_line=start==0)
                        state='invalid-json'
                    else:
                        state='object' if isinstance(row,dict) else 'non-object'
                        if state=='object':
                            owner=_reported_writer_bucket(row.get('writerPid'),row.get('writerProcessCreation100ns'),writer)
                            qualified=(owner=='export-writer' and type(row.get('writerEnvelopeSchema')) is int
                                       and row['writerEnvelopeSchema']==1 and isinstance(row.get('event'),str)
                                       and bool(row['event'].strip()))
                region='prefix' if start<cut else 'outside-prefix'
                key=region,state,owner,position.get('signature'),qualified
                if key not in groups:
                    groups[key]=dict(region=region,state=state,writer=owner,qualifiedWriterRow=qualified,rows=0,bytes=0,
                        first=dict(member=name,line=line,byteOffset=start,byteLength=len(raw),
                                   rawLineSha256=hashlib.sha256(raw).hexdigest(),**position))
                groups[key]['rows']+=1
                groups[key]['bytes']+=len(raw)
        if offset!=item['bytes'] or digest.hexdigest()!=item['sha256']:
            raise ValueError('focus member changed since CRC')
        members[name]=dict(state='partial' if any(g['state']=='line-over-budget' for g in groups.values())
                           else 'reviewed',matchedPrefixBytes=cut,groups=list(groups.values()))
    partial=any(m['state'] not in ('reviewed','empty') for m in members.values())
    return dict(state='partial' if partial else 'missing-carrier' if not members else
                'empty-carrier' if all(m['state']=='empty' for m in members.values()) else 'reviewed',
                members=members,writerBatchV1=_focus_batch_policy(availability,op),
                activeComparisonV1=_focus_active_comparison(members,window),
                scope='Reviewed describes scan coverage, not JSON validity. Slot calls belong to the exporting '
                      'process, not individual rows. Never attribute malformed lines to adjacent writers. '
                      'A trailing LF does not prove a complete record. No durability or crash cause inferred.')


def _performance_idle_rows(archive,inventory,op,edge,members,idle_groups,inspect_stages):
    """One bounded stream for idle evidence and optional zero-queue stage counts."""
    from ai_log_reader import VIRTUAL_SAMPLE_FILES,evidence_json_loads,_reported_writer_bucket
    writer=str(op['writerPid']),op['writerProcessCreation100ns']
    end=int(op['startedTickMs'])
    keys=('preambleOemPumpsUs','preambleHostReconcileUs','preambleFrameSetupUs','sampleLogUs')
    budget=16*1024**2
    role=inventory['byRole'].get('periodic',{})
    for name in VIRTUAL_SAMPLE_FILES:
        if name in role.get('ambiguous',()):
            members[name]=dict(state='ambiguous')
            continue
        item=inventory['physicalByMemberV1'].get(name)
        if not item:
            continue
        if item['bytes']>budget:
            members[name]=dict(state='over-budget')
            continue
        budget-=item['bytes']
        idle_groups[name]={}
        best=(item.get('previousFamilyMatchesV1') or [item.get('previousActiveV1',{})])[0]
        cut=(item['bytes']-best.get('suffixBytes',0)
             if best.get('state') in ('identical-bytes','exact-lf-prefix') else 0)
        groups={}
        digest=hashlib.sha256()
        offset=bad=0
        excluded=Counter()
        with archive.open(name) as stream:
            for line,raw in enumerate(stream,1):
                start=offset
                offset+=len(raw)
                digest.update(raw)
                try:
                    row=(evidence_json_loads(raw.decode('utf-8' if start else 'utf-8-sig'))
                         if raw.endswith(b'\n') and len(raw)<=1024**2 else None)
                except (ValueError,RecursionError,OverflowError):
                    row=None
                if not isinstance(row,dict):
                    bad+=1
                    continue
                if row.get('event')=='input-idle-window':
                    yield name,line,start,raw,row
                    continue
                if not inspect_stages or row.get('event')!='input-capture-tick-cost':
                    continue
                owner=_reported_writer_bucket(row.get('writerPid'),row.get('writerProcessCreation100ns'),writer)
                if owner!='export-writer':
                    excluded[owner]+=1
                    continue
                tick=row.get('domainEncodeTickV1')
                period=('unknown' if 'domainEncodeTickV1' not in row else
                        'invalid' if type(tick) is not int or not 0<=tick<1<<64 else
                        'before' if tick<end else 'after' if tick>end else 'tied')
                stages=row.get('stages')
                counts={}
                if not all(type(row.get(k)) is int and row[k]==1 for k in ('writerEnvelopeSchema','measurementKindsSchema')):
                    state='unqualified-schema'
                elif not isinstance(stages,dict) or any(k not in stages for k in keys):
                    state='incomplete'
                elif not all(isinstance(stages[k],dict) and type(stages[k].get('n')) is int
                             and 0<=stages[k]['n']<1<<64 for k in keys):
                    state='invalid'
                else:
                    counts={k:stages[k]['n'] for k in keys}
                    state='+'.join(label for label,k in zip(('oem','host','frame','sample'),keys) if counts[k]) or 'all-zero'
                region='prefix' if start<cut else 'outside-prefix'
                relation=('unbound' if edge is None or period in ('invalid','unknown') else
                          'before' if tick<edge['tickMs'] else 'after' if tick>edge['tickMs'] else 'tied')
                branch='unreported'
                if 'oemBranchSamplesV1' in row:
                    pair=row['oemBranchSamplesV1']
                    preamble=row.get('busPreambleCycles')
                    if (not isinstance(pair,list) or len(pair)!=2 or
                            not all(type(v) is int and 0<=v<1<<64 for v in pair) or not any(pair)):
                        branch='invalid'
                    elif (state=='unqualified-schema' or not isinstance(preamble,dict) or
                          type(preamble.get('schema')) is not int or preamble['schema']!=2 or
                          type(preamble.get('tickStride')) is not int or preamble['tickStride']!=16):
                        branch='unqualified'
                    else:
                        branch='both' if all(pair) else 'continued' if pair[0] else 'oem-return'
                group=region,period,state,relation,branch
                ref=dict(member=name,line=line,byteOffset=start,byteLength=len(raw),
                         rawLineSha256=hashlib.sha256(raw).hexdigest(),counts=counts)
                if branch in ('both','continued','oem-return'):
                    ref['oemBranchSamplesV1']=dict(continued=pair[0],oemReturn=pair[1])
                if period in ('before','tied','after'):
                    ref['domainEncodeTickV1']=tick
                if group not in groups:
                    groups[group]=dict(region=region,encodeVsExportStart=period,encodeVsLastPreExportEdge=relation,
                                       stagesObserved=state,sampledBranch=branch,rows=0,first=ref)
                cell=groups[group]
                if 'oemBranchSamplesV1' in ref:
                    sums=cell.setdefault('branchCountsV1',dict(continued=0,oemReturn=0))
                    for label,n in ref['oemBranchSamplesV1'].items():
                        sums[label]+=n
                cell['last']=ref
                cell['rows']+=1
        if offset!=item['bytes'] or digest.hexdigest()!=item['sha256']:
            raise ValueError('performance member changed since CRC')
        members[name]=dict(state='partial' if bad else 'reviewed',unreadableRows=bad,
                           excludedWriters=excluded,groups=list(groups.values()))


def _performance_intake(archive,inventory,op,edge,inspect_stages):
    from steamdeck_field_fixture import activity_from_records,ActivityRecordError
    members,groups,coverage={},{},{}
    rows=_performance_idle_rows(archive,inventory,op,edge,members,groups,inspect_stages)
    writer=int(op['writerPid']),op['writerProcessCreation100ns']
    failure=None
    try:
        activity=activity_from_records(rows,writer,{},groups,export_tick=int(op['startedTickMs']),coverage=coverage)
    except ActivityRecordError as exc:
        failure=exc.record_failure
        # Still verify this member's digest and read all remaining stage rows.
        for _ in rows:
            pass
    partial=any(m['state']!='reviewed' for m in members.values())
    carrier='partial' if partial else 'reviewed' if members else 'missing-carrier'
    idle=dict(state=carrier,scope='Current archive, complete LF rows only. Same writer through export start. '
              'Includes prior prefixes. No SDK overlap, game receipt, gate or hardware inference.')
    if failure:
        idle.update(state='invalid-activity',firstFailure=failure,carrier=carrier)
    elif carrier=='reviewed':
        idle['coverage']=coverage
        if activity:
            idle['enabled']=dict(meaningfulFrames=activity['meaningfulFrames'],activeWindows=activity['activeWindows'],
                                 submissionV1=activity['windowEvidenceV1']['submissionV1'])
    elif partial:
        idle['incompleteMembers']={name:m['state'] for name,m in members.items() if m['state']!='reviewed'}
    from ai_log_reader import VIRTUAL_SAMPLE_FILES
    empty=inventory['byRole'].get('periodic',{}).get('empty',())
    idle['emptyMembers']=[name for name in VIRTUAL_SAMPLE_FILES if name in empty]
    if not members and idle['emptyMembers']:
        idle['state']='empty-carrier'
    result=dict(nativeIdleActivityV1=idle)
    if inspect_stages:
        result['zeroQueueStagesV1']=_stage_summary(members,carrier,edge)
    return result


def _zero_queue_stages(archive,inventory,op,edge=None):
    return _performance_intake(archive,inventory,op,edge,True)['zeroQueueStagesV1']


def _stage_summary(members,carrier,edge):
    def branch_coverage(after_on):
        if carrier!='reviewed':
            return carrier
        if after_on and (not edge or edge['value']!='on'):
            return 'no-pre-export-on-edge'
        states=set()
        for member in members.values():
            for g in member['groups']:
                if after_on and (g['encodeVsExportStart']!='before' or g['encodeVsLastPreExportEdge']!='after'):
                    continue
                branch=g['sampledBranch']
                states.add('reported' if branch in ('both','continued','oem-return') else branch)
        return ('mixed' if len(states)>1 else next(iter(states)) if states else
                'no-eligible-encode' if after_on else 'no-writer-tick-cost')
    result=dict(state=carrier,members=members,lastPreExportEdgeV1=edge,
                branchCoverageV1=branch_coverage(False),afterOnBeforeExportCoverageV1=branch_coverage(True),
                scope='Retained performance rows of the export writer only. Positive stage counts per row, '
                      'not paired ticks or proof of mode, delivery or failure. Encode clock is not event time. '
                      'Branch coverage describes marker validity, not direction. Counts sum physical rows only '
                      'within each group. Strict after-on view uses encode clocks, not measurement boundaries. '
                      'Sampled branch counts use the existing stride, not all ticks; may span gate changes. '
                      'Prefix and rotations are not new or unique observations.')
    if result['afterOnBeforeExportCoverageV1']=='reported' and edge.get('sameTickObservations')==1:
        witnesses={}
        for member in members.values():
            for group in member['groups']:
                if group['encodeVsExportStart']!='before' or group['encodeVsLastPreExportEdge']!='after':
                    continue
                # Branch direction is part of the group key. Retain one positive
                # example, not summed counts across overlapping rotations.
                first=group['first']
                for direction,count in first['oemBranchSamplesV1'].items():
                    if count:
                        witnesses.setdefault(direction,first)
        if witnesses:
            result['afterOnBranchWitnessV1']=witnesses
    return result


def _gyro_branch_notices(receipt):
    gates=receipt.get('detailGatesV1',{})
    if gates.get('sensorAtQueueSnapshot')!='on' or gates.get('gyroStatusDueV1')!=0:
        return
    stages=receipt.get('captureVolumeIntakeV1',{}).get('zeroQueueStagesV1',{})
    witnesses=stages.get('afterOnBranchWitnessV1',{})
    labels=[label for key,label in (('oemReturn','OEM 提前返回'),('continued','继续执行')) if key in witnesses]
    if labels:
        yield ('队列快照时传感器明细已开，进程累计陀螺仪周期状态准入为 0。最近一次虚拟开关开启观测后、导出前编码的同源性能行中见'
               +'、'.join(labels)+'分支抽样。编码时刻不是执行时刻，不能据此推断全程模式或未准入原因。')


class _DeckImuRuns:
    def __init__(self):
        self.runs={}
        self.tail=None

    def _adjacent(self,ref,copies):
        # Skipped rows (including other writers) break a run even if they
        # never reached this index. Do not join across a matched prefix.
        tail=self.tail
        if (tail is None or tail['last']['member']!=ref['member'] or tail['last']['region']!=ref['region']
                or tail['last']['line']+1!=ref['line']
                or tail['last']['byteOffset']+tail['last']['byteLength']!=ref['byteOffset']
                or tail['last']['rawLineSha256']!=ref['rawLineSha256']):
            self.tail=dict(first=ref,last=ref,rows=1,offers=copies)
            return
        tail['last']=ref
        tail['rows']+=1
        tail['offers']+=copies
        key=ref['member'],ref['region']
        if key not in self.runs:
            self.runs[key]=dict(member=key[0],region=key[1],runs=0,extraRows=0,extraOffers=0,extraBytes=0,
                                extraRowsByCopiesV1=Counter())
        group=self.runs[key]
        group['runs']+=int(tail['rows']==2)
        group['extraRows']+=1
        group['extraOffers']+=copies
        # Equal bytes include the packing marker. A full slot is distinct
        # from a singleton; neither tells us where the queue was detached.
        group['extraRowsByCopiesV1'][str(copies)]+=1
        group['extraBytes']+=ref['byteLength']
        if 'peak' not in group or tail['rows']>group['peak']['rows']:
            group['peak']=tail

class _PostStartImu(_DeckImuRuns):
    # No per-key index for post-start records: retain only a tail and peaks.
    def __init__(self):
        super().__init__()
        self.rows=self.offers=self.size=0
        self.windows={}
        self.anchor=None
        self.last_imu=None
        self.comparisons=Counter()
        self.window_totals={}
        self.examples={}
        self.axis_checks={}

    def sample(self,row,name,line,start,raw,cut):
        from ai_log_reader import controller_motion_key
        prior,self.anchor=self.anchor,None
        last,self.last_imu=self.last_imu,None
        region='prefix' if start<cut else 'outside-prefix'
        bus=row.get('busTick')
        if (not last or last[:3]!=(name,region,line-1) or type(bus) is not int or not 0<bus<1<<64
                or not row['t']<1<<64):
            return
        key=controller_motion_key(row)
        if not isinstance(key,tuple) or len(key)!=5 or key!=last[3] or not all(key[:2]):
            return
        point=dict(member=name,line=line,region=region,byteOffset=start,byteLength=len(raw),
                   rawLineSha256=hashlib.sha256(raw).hexdigest(),tick=row['t'],busTick=bus)
        if prior:
            first=prior['start']
            delta=bus-first['busTick']
            if delta>0 and point['tick']>=first['tick']:
                offers=prior['offers']
                relation='equal' if delta==offers else 'offers-above' if offers>delta else 'offers-below'
                self.comparisons[relation]+=1
                totals=self.window_totals.setdefault(relation,Counter())
                totals.update(rows=prior['rows'],offers=offers,busDelta=delta,keyChanges=prior['changes'])
                checks=self.axis_checks.setdefault(relation,dict(sameKeyPairs=0,axisChanges=0))
                checks['sameKeyPairs']+=prior['rows']-prior['changes']
                checks['axisChanges']+=prior['axisChanges']
                if prior['firstChange']:
                    checks.setdefault('firstChange',prior['firstChange'])
                if relation not in self.examples:
                    self.examples[relation]=dict(start=first,end=point,busDelta=delta,offers=offers,
                        rows=prior['rows'],keyChanges=prior['changes'])
        self.anchor=dict(start=point,key=key,rows=0,offers=0,changes=0,
                         axes=last[4],imuLine=last[2],axisChanges=0,firstChange=None)

    def observe(self,row,end,name,line,start,raw,cut):
        from ai_log_reader import _capture_imu_identity,neptune_axis_bytes
        if (_capture_imu_identity(row) not in ('keyed','keyed-packed') or
                row['capturedAt']<=end or row['t']<=end):
            return
        try:
            axes=neptune_axis_bytes(row)
            if axes is None:
                return
        except (KeyError,TypeError,ValueError,OverflowError):
            return
        copies=row.get('neptuneCopiesV1',1)
        self.rows+=1
        self.offers+=copies
        self.size+=len(raw)
        region='prefix' if start<cut else 'outside-prefix'
        key=name,region
        identity=(row['powerGeneration'],row['rawGeneration'],row['capturedAt'],*row['neptuneRevSeqV1'])
        self.last_imu=(name,region,line,identity,axes)
        if self.anchor:
            anchor=self.anchor
            left=anchor['start']
            # Every line between the two samples must be a qualified IMU.
            # A gap also breaks the slice when a foreign row was filtered out.
            if ((left['member'],left['region'],left['line']+anchor['rows']+1)!=(name,region,line)
                    or anchor['key'][:2]!=identity[:2]):
                self.anchor=None
            else:
                anchor['rows']+=1
                anchor['offers']+=copies
                anchor['changes']+=int(anchor['key']!=identity)
                if anchor['key']==identity and anchor['axes']!=axes:
                    anchor['axisChanges']+=1
                    if not anchor['firstChange']:
                        anchor['firstChange']=dict(member=name,region=region,
                            lines=[anchor['imuLine'],line])
                anchor['key']=identity
                anchor['axes']=axes
                anchor['imuLine']=line
        tick=row['t']
        if key not in self.windows:
            self.windows[key]=dict(member=name,region=region,rows=0,offers=0,bytes=0,
                firstTickMs=tick,minTickMs=tick,maxTickMs=tick,rowsByCopies=Counter())
        window=self.windows[key]
        window['rows']+=1
        window['offers']+=copies
        window['bytes']+=len(raw)
        window['rowsByCopies'][str(copies)]+=1
        window['lastTickMs']=tick
        window['minTickMs']=min(window['minTickMs'],tick)
        window['maxTickMs']=max(window['maxTickMs'],tick)
        self._adjacent(dict(member=name,line=line,byteOffset=start,byteLength=len(raw),
            rawLineSha256=hashlib.sha256(raw).hexdigest(),tick=tick,capturedAt=row['capturedAt'],
            region=region),copies)

    def report(self,carrier):
        if carrier!='reviewed':
            return dict(state=carrier)
        windows=[dict(self.windows[k],extraRows=self.runs.get(k,{}).get('extraRows',0))
                 for k in sorted(self.windows)]
        extra={}
        if self.comparisons:
            extra['busOfferWindowsV1']=dict(counts=dict(self.comparisons),first=self.examples,totals=self.window_totals,
                adjacentAxesV1=self.axis_checks,
                scope='Consecutive selected sample anchors within a member and prefix region, each '
                      'preceded by a matching IMU key. Count only intervening IMU rows, including '
                      'packed offers. Key and signed six-axis comparisons start at the IMU preceding '
                      'the left anchor, once per intervening physical row, not per copy. Axis changes '
                      'count only consecutive matching keys. Numeric agreement is '
                      'not continuous coverage, a device rate or proof of BUS execution or delivery.')
        return dict(state='reviewed',rows=self.rows,offers=self.offers,bytes=self.size,windowsV1=windows,**extra,
                    groups=[self.runs[k] for k in sorted(self.runs)],
                    scope='Export writer only. Both t and capturedAt strictly after export start. '
                          'Keyed complete-axis physical rows only. First/last are physical file order, '
                          'min/max are row tick extrema. Extra rows exclude each run head. '
                          'Equal line hashes within member and prefix region, not queue adjacency, '
                          'unique device reports, savings or pre-export activity.')


class _DeckGateKeys(_DeckImuRuns):
    """One verified writer, both capture and row ticks inside the strict interval."""
    limit=32768
    variant_limit=32768

    def __init__(self):
        super().__init__()
        self.keys={}
        self.variants=0
        self.shapes=Counter()
        self.offers=0
        self.capped=False

    def add(self,row,shape,name,line,start,raw,region):
        from ai_log_reader import neptune_axis_bytes
        self.shapes[shape]+=1
        if shape not in ('keyed','keyed-packed'):
            return
        self.offers+=row.get('neptuneCopiesV1',1)
        if self.capped:
            return
        key=(row['powerGeneration'],row['rawGeneration'],row['capturedAt'],*row['neptuneRevSeqV1'])
        if key not in self.keys and len(self.keys)>=self.limit:
            self.capped=True
            self.keys.clear()
            return
        try:
            axes=neptune_axis_bytes(row)
        except (KeyError,TypeError,ValueError,OverflowError):
            axes=None
        item=self.keys.get(key)
        digest=hashlib.sha256(raw).hexdigest()
        ref=dict(member=name,line=line,byteOffset=start,byteLength=len(raw),
                 rawLineSha256=digest,tick=row['t'],region=region)
        if axes is not None:
            self._adjacent(ref,row.get('neptuneCopiesV1',1))
        if item is None:
            self.keys[key]=dict(first=ref,age=row['sampleAgeMs'],axes=axes,rows=1,prefix=region=='prefix',
                                outside=region!='prefix',incomplete=axes is None)
            return
        item['rows']+=1
        item['prefix'] |= region=='prefix'
        item['outside'] |= region!='prefix'
        # The report key alone is weaker than NeptuneCapture::same. A later
        # observation of the same report may have a different tick or age.
        if self.variants<=self.variant_limit:
            if 'digests' not in item:
                item['digests']={item['first']['rawLineSha256']}
                item['clocks']={(item['first']['tick'],item['age'])}
            if digest not in item['digests']:
                self.variants+=1
                if self.variants<=self.variant_limit:
                    item['digests'].add(digest)
                    item['clocks'].add((row['t'],row['sampleAgeMs']))
        if axes is None:
            item['incomplete']=True
        elif item['axes'] is None:
            item.update(axes=axes,axisFirst=ref)
        elif axes!=item['axes'] and 'conflict' not in item:
            item['conflict']=ref

    def report(self,carrier,edge,*,through_export=False):
        state=(carrier if carrier!='reviewed' else 'no-pre-export-edge' if edge is None and not through_export else
               'limit-exceeded' if self.capped else 'no-eligible-rows' if not self.shapes else 'reviewed')
        result=dict(state=state,limit=self.limit,
                    scope=('Through export start inclusive; no usable gate clock. ' if through_export else
                           'Both t and capturedAt strictly between the retained observation and export. ')+
                          'Physical rows include rotations. Offers only for keyed rows; not unique packets, '
                          'accepted frames or proof of continuous logging. Axis comparisons preserve signed zero.')
        if state not in ('reviewed','limit-exceeded'):
            return result
        result.update(rowsByIdentity=dict(self.shapes),keyedOffers=self.offers)
        if self.capped:
            return result
        counts=Counter()
        regions=Counter()
        repeats=Counter(identicalBytes=0,differentClock=0,sameClockOtherBytes=0,unresolvedAxes=0)
        for item in self.keys.values():
            region=('both' if item['prefix'] and item['outside'] else
                    'prefix-only' if item['prefix'] else 'outside-only')
            regions[region]+=1
            if 'conflict' in item:
                counts['conflict']+=1
                if 'firstConflict' not in result:
                    result['firstConflict']=[item.get('axisFirst',item['first']),item['conflict']]
            elif item['incomplete']:
                counts['incomplete']+=1
            else:
                counts['consistent']+=1
            if item['rows']<=1 or self.variants>self.variant_limit:
                continue
            if 'conflict' in item or item['incomplete']:
                repeats['unresolvedAxes']+=item['rows']-1
                continue
            # Distinct counts make the partition independent of ZIP order.
            repeats['identicalBytes']+=item['rows']-len(item['digests'])
            repeats['differentClock']+=len(item['clocks'])-1
            repeats['sameClockOtherBytes']+=len(item['digests'])-len(item['clocks'])
        result['extraRowsV1']=dict(state='limit-exceeded',limit=self.variant_limit) if self.variants>self.variant_limit else dict(
            state='reviewed',counts=dict(repeats),scope='Physical rows beyond one per report key. '
            'Clock is (t, sampleAgeMs). Byte comparison includes line endings and packing metadata. '
            'No queue adjacency, deduplication opportunity or redundant hardware read inferred.')
        result['adjacentImuV1']=dict(groups=[self.runs[k] for k in sorted(self.runs)],
            scope='Adjacent equal line hashes within member and prefix region, complete axes only. '
                  'Extras exclude the first line of each run. Physical bytes, not estimated savings, '
                  'queue adjacency, hardware counts or evidence of delivery.')
        return dict(result,distinctKeys=len(self.keys),axisStates=dict(counts),regions=dict(regions),
                    repeatedKeys=sum(item['rows']>1 for item in self.keys.values()))


def _capture_gate_clock(groups,selection,deck_keys,edge,end,row,name,line,start,raw,cut,observed,reason):
    # Time of the log row is not necessarily time of the underlying IMU read.
    from ai_log_reader import _capture_imu_identity
    if row.get('kind')=='sample':
        kind='deck-sample' if row.get('inputSource')=='neptune-hid' else 'other-sample'
    elif row.get('kind')=='controller-family-imu' and row.get('family')=='neptune-hid':
        kind='deck-imu'
    else:
        return

    def period(t):
        if type(t) is not int or not 0<=t<1<<64:
            return 'invalid-or-missing'
        if t>=end:
            return 'export-tied' if t==end else 'after-export'
        return 'before-edge' if t<edge['tickMs'] else 'edge-tied' if t==edge['tickMs'] else 'strictly-between'

    tick=row.get('t')
    capture='not-applicable'
    if kind=='deck-imu':
        shape=_capture_imu_identity(row)
        capture=('invalid-clock-or-generation' if shape=='invalid-clock-or-generation'
                 else period(row.get('capturedAt')))
    region='prefix' if start<cut else 'outside-prefix'
    key=name,region,kind,period(tick),capture
    if kind=='deck-imu' and key[3]==capture=='strictly-between':
        deck_keys.add(row,shape,name,line,start,raw,region)
    if key not in groups:
        groups[key]=dict(member=name,region=region,kind=kind,rowPeriod=key[3],capturePeriod=capture,rows=0,bytes=0)
    _observe_gate_times(groups[key],row,line,start,raw)
    if kind=='other-sample':
        return
    if kind=='deck-imu':
        selected=(capture if capture=='invalid-clock-or-generation'
                  else period(row['capturedAt']+row['sampleAgeMs']))
        labels=dict(selectionPeriod=selected)
    else:
        from ai_log_reader import _neptune_sample_flags,deck_sample_processor
        motion=row.get('controllerMotion')
        flags=(_neptune_sample_flags(motion) if isinstance(motion,dict) and
               motion.get('calibrationOwner')=='neptune-session' else 'unbound')
        labels=dict(observation=observed,motionFlags=flags,missingSelection=reason or 'not-applicable',
                    processor=deck_sample_processor(row))
    subkey=key+tuple(labels.values())
    if subkey not in selection:
        selection[subkey]=dict(member=name,region=region,kind=kind,rowPeriod=key[3],
                               capturePeriod=capture,rows=0,bytes=0,**labels)
    _observe_gate_times(selection[subkey],row,line,start,raw)


def _observe_gate_times(group,row,line,start,raw):
    tick=row.get('t')
    group['rows']+=1
    group['bytes']+=len(raw)
    valid=group['rowPeriod']!='invalid-or-missing'
    if 'first' not in group or valid and (tick<group['minTick']['tick'] or tick>group['maxTick']['tick']):
        ref=dict(line=line,byteOffset=start,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
        if valid:
            ref['tick']=tick
            if group['kind']=='deck-imu' and group['capturePeriod']!='invalid-clock-or-generation':
                ref['capturedAt']=row['capturedAt']
                ref['selectionTick']=row['capturedAt']+row['sampleAgeMs']
            if 'minTick' not in group or tick<group['minTick']['tick']:
                group['minTick']=ref
            if 'maxTick' not in group or tick>group['maxTick']['tick']:
                group['maxTick']=ref
        group.setdefault('first',ref)


class _DeckSampleRepeats:
    # Index complete raw lines once; member multiplicities must survive even
    # when a rotation holds an exact copy of only part of a different member.
    limit=32768

    def __init__(self,index):
        self.lines={}
        # Allocate only for qualified status keys of interest (at most 8192).
        statuses=getattr(index,'deck_statuses',None) or {}
        self.selected_refs={checks[2]:None for shape,bus,checks in statuses.values()
                            if shape=='current-with-receipt' and bus is None}
        self.capped=False

    def add(self,period,name,row,raw,line,offset):
        if self.capped:
            return
        digest=hashlib.sha256(raw).digest()
        if digest not in self.lines:
            if len(self.lines)>=self.limit:
                self.lines.clear()
                self.capped=True
                return
            from ai_log_reader import controller_motion_key
            key=None
            if period in ('before','tied','after'):
                candidate=controller_motion_key(row)
                if isinstance(candidate,tuple) and all(candidate[:2]):
                    key=candidate
            self.lines[digest]=(period,key,Counter())
        self.lines[digest][2][name]+=1
        # A report can be reused across iterations. Keep one physical witness
        # per full key, not a synthetic correspondence to a periodic BUS tick.
        key=self.lines[digest][1]
        if (period in ('before','tied') and key in self.selected_refs and self.selected_refs[key] is None
                and row.get('connected') is True and type(row.get('busTick')) is int and 0<=row['busTick']<1<<64):
            self.selected_refs[key]=dict(member=name,line=line,byteOffset=offset,
                                         byteLength=len(raw),rawLineSha256=digest.hex())

    def report(self,carrier):
        result=dict(state=carrier,limit=self.limit,
            scope='Same physical rows and periods as deckSampleWindowsV1. SHA-256 includes line endings. '
                  'Cross-member excess is sum minus largest member multiplicity per digest. '
                  'Qualified keys require positive generations. Legacy prefixes lack seqV1. '
                  'Different lines per key do not prove recomputation, loss, or duplicate device input.')
        if carrier!='reviewed':
            return result
        if self.capped:
            return dict(result,state='index-limit')
        if not self.lines:
            return dict(result,state='no-writer-deck-sample')
        windows={}
        keys={}
        for period,key,members in self.lines.values():
            if period not in windows:
                windows[period]=dict(rows=0,lineDigests=0,crossMemberDigests=0,
                                     crossMemberExcessRows=0,withinMemberRepeatRows=0)
            cell=windows[period]
            rows=sum(members.values())
            cell['rows']+=rows
            cell['lineDigests']+=1
            cell['crossMemberDigests']+=int(len(members)>1)
            cell['crossMemberExcessRows']+=rows-max(members.values())
            cell['withinMemberRepeatRows']+=rows-len(members)
            if key is not None:
                label='fullKeys' if len(key)==5 else 'legacyPrefixes'
                keys.setdefault((period,label),Counter())[key]+=1
        for (period,label),counts in keys.items():
            windows[period][label]=dict(distinct=len(counts),lineDigests=sum(counts.values()),
                                        withDifferentLines=sum(n>1 for n in counts.values()))
        result['windows']=windows
        return result


class _DeckCompactAccounting:
    """Count each retained sample once, even when all seven dictionaries apply."""
    def __init__(self):
        self.groups={}
        self.deltas={}
        self.windows={}
        self.guard_states=set()
        self.bus_states=set()

    def observe_window(self,period,states,processor,reason,observed,region,row):
        from ai_log_reader import deck_submission_clock, deck_rejected_report, deck_rejected_identity, deck_rejection_conditions, deck_submission_guard
        # All dimensions are bounded decoder results, never raw input strings.
        keys=('deckLaneV1','deckZeroAxesV1','deckTextV1','deckImplV1','emptyRecipeV2','deckZeroSpacesV1','deckZeroCandidateV1','processorV1',
              'missingSelectionV1','observation','region','submissionClockV1','rejectedReportV1',
              'busPowerV1','busPowerRelationV1')
        if period not in self.windows:
            self.windows[period]={key:Counter() for key in keys}
        bucket=self.windows[period]
        clock=deck_submission_clock(row,reason)
        guard=deck_submission_guard(row.get('controllerMotion'),reason,clock=clock)
        if period in ('before','tied') and (guard or reason=='submission-check-rejected'):
            self.guard_states.add('absent' if guard is None else
                                  guard if guard in ('invalid','conflict') else 'reported')
        if guard:
            bucket.setdefault('submissionGuardV1',Counter())[guard]+=1
        identity=deck_rejected_identity(row,reason)
        if reason=='submission-check-rejected':
            condition=deck_rejection_conditions(identity,clock)
            bucket.setdefault('rejectionConditionsV1',Counter())[condition]+=1
        rejected=deck_rejected_report(row,reason,clock,identity)
        shape='keyed' if isinstance(rejected,tuple) else rejected
        from ai_log_reader import deck_bus_relation
        bus,relation=deck_bus_relation(row,reason,processor,rejected,guard)
        if period in ('before','tied') and bus!='not-applicable':
            self.bus_states.add(bus)
        for key,value in zip(keys,(*states,processor,reason or 'not-applicable',observed,region,clock,shape,bus,relation)):
            bucket[key][value]+=1
        return bus,relation

    def sample_windows(self,carrier):
        result=dict(state=carrier,scope='Export-writer neptune-hid sample rows by t vs export start. '
                    'Each dimension counts the same physical rows including retained prefixes and rotations. '
                    'Ties have no order. Not unique reports, hardware time or gate history.')
        if carrier=='reviewed':
            result['state']='reviewed' if self.windows else 'no-writer-deck-sample'
            result['windows']={period:dict(rows=sum(bucket['region'].values()),
                **{k:dict(v) for k,v in bucket.items()}) for period,bucket in sorted(self.windows.items())}
        return result

    def validate(self,marker,original,expanded):
        if expanded is None:
            return 'invalid'
        # Only fixed ASCII fields are added by each same-line decoder. Never
        # serialize the variable part of a user-provided record for this estimate.
        if marker not in self.deltas:
            added={k:v for k,v in expanded.items() if k not in original}
            def size(fields):
                return len(json.dumps(fields,separators=(',',':')).encode('ascii'))
            self.deltas[marker]=size(added)-size({marker:True})
        return 'reported'

    def spaces(self,row):
        if 'deckZeroSpacesV1' not in row:
            return 'unmarked'
        from input_capture_recipe import deck_zero_spaces
        state,vectors=deck_zero_spaces(row)
        if state=='reported':
            self.validate('deckZeroSpacesV1',row,vectors)
        return state

    def recipe(self,row):
        from input_capture_recipe import deck_empty_recipe
        state,full=deck_empty_recipe(row)
        if state=='reported' and 'emptyRecipeV2' not in self.deltas:
            # The strict decoder first verified the complete fixed V2 object.
            short=row['hcMatrixCandidate']['recipeReceipt']
            v1=dict(short,gyro=full['gyro'],accelSharedRecipeSchema=1)
            def size(value):
                return len(json.dumps(value,separators=(',',':')).encode('ascii'))
            self.deltas['emptyRecipeV2']=size(full)-size(short)
            self.recipe_vs_v1=size(v1)-size(short)
        return state

    def add(self,name,region,period,states,line,start,raw):
        from ai_log_reader import capture_volume_add
        key=('sample','export-writer',period,name,region,*states)
        capture_volume_add(self.groups,key,name,line,start,raw)

    def report(self,carrier):
        keys=('deckLaneV1','deckZeroAxesV1','deckTextV1','deckImplV1','emptyRecipeV2','deckZeroSpacesV1','deckZeroCandidateV1')
        groups=[]
        def aggregate(cells):
            totals=Counter(rows=0,rawBytes=0,markedRows=0,invalidRows=0)
            delta=Counter()
            recipe_rows=0
            for cell in cells:
                markers=cell['markers']
                n=cell['rows']
                totals['rows']+=n
                totals['rawBytes']+=cell['bytes']
                if 'invalid' in markers.values():
                    totals['invalidRows']+=n
                elif 'reported' in markers.values():
                    totals['markedRows']+=n
                    if markers['emptyRecipeV2']=='reported':
                        recipe_rows+=n
                    for marker,state in markers.items():
                        if state=='reported':
                            delta[marker]+=self.deltas[marker]*n
            result=dict(totals)
            if not totals['invalidRows']:
                result.update(expansionBytesByMarker=dict(delta),expansionBytes=sum(delta.values()))
                if recipe_rows:
                    result['recipeV2VsV1Bytes']=recipe_rows*self.recipe_vs_v1
            return result

        through={}
        for key,cell in sorted(self.groups.items()):
            group=dict(cell,member=key[3],region=key[4],markers=dict(zip(keys,key[5:])))
            groups.append(group)
            if key[2] in ('before','tied'):
                through.setdefault(key[4],[]).append(group)
        view=dict(state=carrier,groups=groups,
            scope='Export-writer Deck samples only. Physical rows include prior prefixes and rotations. '
                  'Through-start counts include ties. Regions partition the same rows; outside-prefix '
                  'does not establish new activity. Invalid markers withhold expansion for their region '
                  'and the whole, not an independent valid region. Compact JSON model only, not ZIP '
                  'savings, runtime cost or device proof.')
        if carrier=='reviewed':
            view['state']='reviewed' if through else 'no-through-start-sample'
            if through:
                view['throughStart']=aggregate(g for cells in through.values() for g in cells)
                view['throughStartByRegionV1']={k:aggregate(cells) for k,cells in through.items()}
        return view


class _DetailRetention:
    limit=8192

    # At most three targets (decision, queue return, append), not an unbounded sample index.
    def __init__(self,queue,end):
        self.end=end
        self.targets={}
        self.invalid=0
        self.history={}
        self.marker_states=set()
        self.sample_range=None
        self.sample_edges={}
        self.deck_rows=0
        self.deck_marked=False
        self.periods=Counter()
        if not queue or queue.get('status')!='writer-bound' or 'gyroDetailDecisionV1' not in queue:
            return
        self.snapshot=queue['snapshotTickMs']
        n,decision=queue['gyroDetailDecisionV1']
        queued=queue.get('gyroLastDetailQueuedV1')
        if queued is not None:
            self.targets[queued]=dict(ordinal=queued,queued=True,rows=0,state='not-observed')
        self.targets.setdefault(n,dict(ordinal=n,rows=0,state='not-observed'))['decision']=decision
        if 'gyroDetailAppendV1' in queue:
            ordinal,stage=queue['gyroDetailAppendV1']
            self.targets.setdefault(ordinal,dict(ordinal=ordinal,rows=0,state='not-observed'))['appendResult']=stage

    def observe(self,row,name,line,offset,raw,prefix):
        tick,bus=row.get('t'),row.get('busTick')
        period=('invalid-or-missing' if type(tick) is not int or not 0<=tick<1<<64 else
                'before' if tick<self.end else 'after' if tick>self.end else 'tied')
        self.periods[period]+=1
        ordinal=row['detailAdmissionV1']
        ordinal_ok=type(ordinal) is int and 0<ordinal<(1<<53)-1
        valid=(row.get('kind')=='sample' and period!='invalid-or-missing' and type(bus) is int and 0<=bus<1<<64)
        if period in ('before','tied'):
            self.marker_states.add('reported' if valid and ordinal_ok else 'invalid')
        if not ordinal_ok:
            self.invalid+=1
            return
        cell=self.targets.get(ordinal)
        if self.history is not None and ordinal not in self.history and len(self.history)>=self.limit:
            self.history=None
        if cell is None and self.history is None:
            return
        ref=dict(member=name,line=line,byteOffset=offset,byteLength=len(raw),
                 rawLineSha256=hashlib.sha256(raw).hexdigest(),matchedPrefix=prefix)
        if valid:
            ref.update(sampleTick=tick,busTick=bus,period=period)
        if self.history is not None:
            deck=row.get('inputSource')=='neptune-hid' and row.get('connected') is True
            entry=self.history.setdefault(ordinal,dict(first=ref,rows=0,deck=deck))
            if not entry['rows'] and deck and valid:
                from ai_log_reader import deck_bus_power,_neptune_sample_flags,deck_sample_processor,deck_observation_state
                motion=row.get('controllerMotion')
                state,power=deck_bus_power(motion)
                entry['busPower']=power if state=='reported' else state
                entry['flags']=_neptune_sample_flags(motion) if isinstance(motion,dict) else 'incomplete'
                observed=motion.get('sampleObserved') if isinstance(motion,dict) else None
                entry['observed']=observed if type(observed) is bool else None
                if deck_observation_state(row) in ('Conflict','Invalid'):
                    entry['flags']='invalid-flags'
                if isinstance(motion,dict) and motion.get('sampleObserved') is True:
                    path=deck_sample_processor(row)
                    entry['path']=path
                    if path not in ('unreported','invalid','conflict','not-applicable'):
                        entry['selected']=tuple(motion[k] for k in ('powerGeneration','rawGeneration','capturedAt','captureEpoch','seqV1'))
            entry['rows']+=1
            if entry['first']['rawLineSha256']!=ref['rawLineSha256']:
                entry.setdefault('other',ref)
        if cell is None:
            return
        # Only the three queue-bound targets have the additional snapshot
        # upper bound. Later physical markers may belong to later admissions.
        valid=valid and tick<=self.snapshot
        cell['rows']+=1
        first=cell.setdefault('first',ref)
        if ref['rawLineSha256']!=first['rawLineSha256']:
            cell.setdefault('other',ref)
        if not valid:
            cell.setdefault('invalid',ref)
        cell['state']=('conflicting-copies' if 'other' in cell else 'invalid-row' if 'invalid' in cell else
                       'decision-conflict' if cell.get('decision') in ('gate-off','window-closed') else
                       'append-conflict' if cell.get('appendResult') in (
                           'no-path','stream-open-or-tail','stream-not-ready','not-attempted') else
                       'identical-copies' if cell['rows']>1 else 'retained')

    @staticmethod
    def _selected_check(checks,entry):
        # Both producers read controllerMotion on the same periodic iteration.
        # Deck only: neptuneMotionSnapshot copies the revision into captureEpoch
        # and neptuneSubmissionRefusal rejects unequal values before selection.
        gate,path,receipt=checks
        if gate in ('invalid','conflict','unqualified') or path in ('invalid','conflict','unqualified'):
            return 'invalid-status',[]
        if entry['flags']=='no-snapshot' or entry['flags']=='incomplete' and entry['observed'] is False:
            return 'selection-conflict',[]
        if entry['flags'] in ('conflict','invalid-flags') or entry.get('path') in ('invalid','conflict'):
            return 'invalid-detail',[]
        if 'selected' not in entry or path=='unreported' or gate=='unreported':
            return 'unreported',[]
        differences=[key for key,a,b in zip(('power','raw','tick','revision','sequence'),receipt,entry['selected']) if a!=b]
        if path!=entry['path']:
            differences.append('processor')
        return ('same-fields' if not differences else
                'processor-conflict' if differences==['processor'] else 'different-fields'),differences

    @staticmethod
    def _prior_marker(shape,bus,checks,frame,entry):
        # An ordinal identifies a candidate. A contradictory BUS or selected
        # report must not silently inherit the next status's append result.
        sample=entry['first']
        coords=bus if isinstance(bus,tuple) else frame
        if coords is not None and coords!=(sample['sampleTick'],sample['busTick']):
            return 'bus-conflict'
        if shape=='current-with-receipt':
            verdict,_=_DetailRetention._selected_check(checks,entry)
            if verdict in ('different-fields','processor-conflict'):
                return 'report-conflict'
            if verdict=='selection-conflict':
                return verdict
            if verdict not in ('same-fields','unreported'):
                return 'unqualified-marker'
        elif shape=='no-current-sample':
            if entry['flags'] in ('conflict','invalid-flags'):
                return 'unqualified-marker'
            if entry['observed'] is True or entry['flags'] not in ('incomplete','no-snapshot'):
                return 'selection-conflict'
            if isinstance(bus,tuple):
                power,detail=checks[1],entry['busPower']
                if type(power) is int and type(detail) is int and power!=detail:
                    return 'power-conflict'
                if any(state in ('conflict','invalid') for state in (power,detail)):
                    return 'unqualified-marker'
        elif shape not in ('unreported','current-without-receipt'):
            return 'unqualified-marker'
        return 'build-with-marker'

    @staticmethod
    def _prior_decisions(index,end,history=None,sample_range=None,rotation=None,unrotated=None):
        # The carrying row N never describes its own later virtual gate.
        # Require both status ordinals before attributing a decision to Deck.
        window=index.admission_window
        states,first=Counter(),{}
        starts=[]
        if rotation and rotation.get('state')=='reported' and rotation['exportStartTickMs']==end:
            starts=[dict(startTickMs=t,counts=Counter(),first={}) for t in rotation['ticks'] if t<=end]
        writer_order={}
        order_counts,order_first=Counter(),{}
        if starts and len(starts)==len(rotation['ticks']):
            order=rotation.get('detailRotationOrderV1',{})
            if order.get('state')=='reported':
                for ordinal,later in order['entries']:
                    writer_order[ordinal]=later if ordinal not in writer_order else None
        # The two arrays partition one writer ring. Zero is a positive
        # observation at snapshot time, not a missing key or starts[-0].
        if unrotated and unrotated.get('state')=='reported':
            for ordinal in unrotated['ordinals']:
                writer_order[ordinal]=0 if ordinal not in writer_order else None

        def acceptance_bound(later):
            return starts[-later]['startTickMs'] if later else unrotated['snapshotTickMs']

        unmarked={}
        progress={}
        append_check=None
        queue=index.detail_queue
        queue_append=queue.get('gyroDetailAppendV1')
        checks_by_ordinal={}
        # Only a periodic build can reach the queue or append path. The
        # independent gyro gate at status admission is not the virtual gate.
        if 'gyroDetailDecisionV1' in queue:
            ordinal,label=queue['gyroDetailDecisionV1']
            checks_by_ordinal[ordinal]=(label,['decision'])
            if 'gyroLastDetailQueuedV1' in queue:
                checks_by_ordinal.setdefault(queue['gyroLastDetailQueuedV1'],('build',[]))[1].append('queue-return')
            if queue_append:
                checks_by_ordinal.setdefault(queue_append[0],('build',[]))[1].append('append')
        decision_checks=[]
        acceptance_checks=[]
        by_status,status_first={},{}
        exits,exit_first=Counter(),{}
        quiet,quiet_first=Counter(),{}
        for n,decision in sorted(index.prior_decisions.items()):
            prior_shape='unqualified'
            carrier=window.index.get(n)
            if carrier is None or carrier[1]>end:
                return dict(state='status-unverified')
            refs=dict(carrier=window._locator(n,carrier))
            prior=window.index.get(n-1)
            if decision=='absent':
                # A progress tuple alone cannot establish a build, even if a
                # matching sample and both status ordinals have been retained.
                state='missing-decision'
            elif decision=='invalid':
                state='invalid'
            elif prior is None:
                state='prior-not-retained'
            elif n not in index.exit_carriers and (n in index.invalid_deck_routes or
                    index.deck_statuses[n][0] not in ('no-current-sample','current-with-receipt')):
                state='carrier-not-qualified'
            elif (n-1 not in index.deck_statuses or prior[1]>end or n-1 in index.invalid_deck_routes or
                  index.deck_statuses[n-1][0] not in ('no-current-sample','current-with-receipt')):
                state='prior-not-qualified'
            else:
                refs['prior']=window._locator(n-1,prior)
                shape,bus,checks=index.deck_statuses[n-1]
                if shape in ('no-current-sample','current-with-receipt'):
                    prior_shape=shape
                timing,frame=index.selected_frames.get(n-1,('absent',None))
                if isinstance(bus,tuple):
                    timing=checks[0]
                entry=history.get(n-1) if history is not None else None
                if entry:
                    refs['sample']=entry['first']
                    if 'other' in entry:
                        refs['other']=entry['other']
                if carrier[1]-prior[1]<1000:
                    state='cadence-conflict'
                elif bus=='invalid' or timing in ('invalid','conflict'):
                    state='invalid-window'
                elif ((timing in ('closed','not-open') and decision=='build') or
                      (timing=='open' and decision=='window-closed')):
                    state='window-conflict'
                elif entry and (not entry['deck'] or 'other' in entry or
                        'sampleTick' not in entry['first'] or entry['first']['sampleTick']>prior[1]):
                    state='unqualified-marker'
                elif entry and decision!='build':
                    state='marker-conflict'
                elif entry:
                    state=_DetailRetention._prior_marker(shape,bus,checks,frame,entry)
                elif decision=='build':
                    state='build-not-compared' if history is None else 'build-no-marker'
                else:
                    state=decision
                if n-1 in checks_by_ordinal and state in ('gate-off','window-closed',
                        'build-with-marker','build-no-marker','build-not-compared'):
                    expected,sources=checks_by_ordinal[n-1]
                    decision_checks.append(dict(ordinal=n-1,snapshotTickMs=queue['snapshotTickMs'],
                        statusDecision=decision,expectedDecision=expected,sources=sources,
                        state='match' if decision==expected else 'conflict',carrier=refs['carrier']))
                    if decision!=expected:
                        state='queue-decision-conflict'
            # The writer records the key only on the Accepted return path.
            # A later status can still have sampled progress before the append.
            # Never upgrade an unobserved stage or infer retained file bytes.
            if n-1 in writer_order and state in ('gate-off','window-closed',
                    'build-with-marker','build-no-marker','build-not-compared'):
                later=writer_order[n-1]
                coords=bus if isinstance(bus,tuple) else frame
                progress_state,_,stage=index.prior_progress.get(n,('absent',None,None))
                if later is None:
                    relation='duplicate-key'
                elif coords is not None and coords[0]>acceptance_bound(later):
                    relation='clock-conflict'
                elif decision!='build':
                    relation='decision-conflict'
                elif progress_state!='reported':
                    relation='progress-'+progress_state
                elif stage=='unobserved':
                    relation='append-unobserved'
                else:
                    relation='match' if stage=='accepted' else 'append-conflict'
                check=dict(ordinal=n-1,state=relation,decision=decision,detailState=state,carrier=refs['carrier'])
                if later==0:
                    check['snapshotTickMs']=unrotated['snapshotTickMs']
                if later is not None:
                    check['laterReplacements']='none' if later==0 else 'one' if later==1 else 'at-least-two'
                if progress_state=='reported':
                    check['statusAppend']=stage
                acceptance_checks.append(check)
            states[state]+=1
            first.setdefault(state,refs)
            if n in index.exit_carriers:
                exits[state]+=1
                exit_first.setdefault(state,refs)
            if n in index.frame_quiet:
                # The 1 Hz common-frame branch is independent of the 50 ms
                # sample window. Require a qualified carrier and predecessor.
                outcome=prior_shape if index.frame_quiet[n] else 'invalid'
                quiet[outcome]+=1
                quiet_first.setdefault(outcome,{k:refs[k] for k in ('carrier','prior') if k in refs})
            by_status.setdefault(prior_shape,Counter())[state]+=1
            status_first.setdefault(prior_shape,{}).setdefault(state,refs)
            if n in index.prior_progress:
                outcome,queued,append=index.prior_progress[n]
                if outcome=='reported':
                    if state not in ('build-with-marker','build-no-marker','build-not-compared'):
                        outcome,queued,append='unqualified',None,None
                    elif state=='build-with-marker' and append in (
                            'no-path','stream-open-or-tail','stream-not-ready','not-attempted'):
                        outcome='append-conflict'
                # publishDetailAppend only replaces an older ordinal. The
                # same ordinal cannot change stage, regardless of clock order.
                # This is independent of whether the file retained a sample.
                if (outcome in ('reported','append-conflict') and append!='unobserved'
                        and queue_append and queue_append[0]==n-1):
                    ordinal,stage=queue_append
                    tick=queue['snapshotTickMs']
                    append_check=dict(state='match' if stage==append else 'conflict',
                        ordinal=ordinal,queueAppend=stage,statusAppend=append,
                        snapshotTickMs=tick,carrier=refs['carrier'])
                # A flush or write error can coexist with retained bytes.
                key=state,outcome,queued,append
                if key not in progress:
                    progress[key]=dict(decisionState=state,state=outcome,ordinals=0,first=refs)
                    if queued is not None:
                        progress[key].update(queueReturned=queued,append=append)
                progress[key]['ordinals']+=1
            if state=='build-no-marker':
                # N reports the decision for N-1. Neither status tick is a
                # substitute for the frame start at which sampling was decided.
                coords=bus if isinstance(bus,tuple) else frame
                period=('no-frame-clock' if coords is None else
                        'no-sample-range' if sample_range is None else
                        'before' if coords[0]<sample_range[0] else
                        'after' if coords[0]>sample_range[1] else 'within')
                outcome,_,append=index.prior_progress.get(n,('absent',None,None))
                label=append if outcome=='reported' else outcome
                key=period,label
                if key not in unmarked:
                    witness=dict(refs)
                    if coords is not None:
                        witness.update(frameTickMs=coords[0],busTick=coords[1])
                    unmarked[key]=dict(framePeriod=period,append=label,ordinals=0,first=witness)
                unmarked[key]['ordinals']+=1
                if coords is not None and writer_order and label=='accepted':
                    later=writer_order.get(n-1)
                    relation=('not-listed' if n-1 not in writer_order else 'duplicate' if later is None else
                              'clock-conflict' if coords[0]>acceptance_bound(later) else
                              'none-at-snapshot' if later==0 else 'one' if later==1 else 'at-least-two')
                    order_counts[relation]+=1
                    if relation not in order_first:
                        order_first[relation]=dict(refs,frameTickMs=coords[0],busTick=coords[1])
                if coords is not None:
                    for start in starts:
                        stamp=start['startTickMs']
                        order='before' if coords[0]<stamp else 'after' if coords[0]>stamp else 'tied'
                        start['counts'][order]+=1
                        if order not in start['first']:
                            start['first'][order]=dict(refs,frameTickMs=coords[0],busTick=coords[1],append=label)
        bounds={}
        if unmarked:
            bounds['unmarkedBuildBoundsV1']=dict(groups=[unmarked[k] for k in sorted(unmarked)],
                scope='Prior build with no retained ordinal marker. Frame tick vs inclusive connected Deck '
                      'sample extrema through export start, not continuous coverage. Accepted is stream '
                      'acceptance only. Neither absence nor timing establishes deletion, loss or durability.')
            if starts and starts[0]['counts']:
                bounds['unmarkedBuildBoundsV1']['rotationFramesV1']=dict(starts=starts,
                    scope='Same writer only. Frame ticks versus starts of successful replacement attempts '
                          'through export start. Each start compares the same ordinals. Ties unordered. '
                          'Not append order, replacement completion, file membership or loss.')
                if order_counts:
                    bounds['unmarkedBuildBoundsV1']['rotationFramesV1']['writerOrderV1']=dict(
                        counts=order_counts,first=order_first,
                        scope='Carried accepted builds only. Same ordinal in bounded writer-lock history. '
                              'Later successful replacements at IO snapshot, capped at two. Not-listed is unknown; '
                              'no inference of deletion, durable storage, or loss.')
        if quiet:
            bounds['frameQuietV1']=dict(counts=dict(quiet),first=quiet_first,
                scope='Explicit previous Deck status only. Qualified prior shapes indicate unchanged '
                      'common-frame logging skipped under 1000 ms, not a skipped read or delivery. '
                      'Missing claims are unknown. Independent of detail sampling.')
        return dict(state='reviewed',byState=dict(states),first=first,**bounds,
                    **({'exitCarrierV1':dict(byState=exits,first=exit_first,
                        scope='Subset carried by the next other-route status. Only the previous admission can be Deck.')}
                        if exits else {}),
                    byPriorStatusV1=dict(counts=by_status,first=status_first,
                        scope='Partition by prior Deck status shape, never the carrying row. Unqualified '
                              'means no validated prior shape for this claim. The 50 ms capture window '
                              'is independent of input-host-frame-evidence sampling. Not device loss.'),
                    **({'progressV1':[progress[k] for k in sorted(progress)]} if progress else {}),
                    **({'appendCheckV1':append_check} if append_check else {}),
                    **({'decisionChecksV1':decision_checks} if decision_checks else {}),
                    **({'rotationAcceptanceChecksV1':acceptance_checks} if acceptance_checks else {}),
                    scope='Decision for the previous admission, not the carrying row. Build precedes '
                          'construction. No later replacement applies at IO snapshot, not at export start. '
                          'Rotation checks compare only listed writer acceptance keys with '
                          'qualified prior decisions. Unobserved progress can precede append. '
                          'Marker presence alone is not BUS agreement or durability.')

    def deck_window(self,carrier,status,index,repeats,imu_targets,rotation=None,unrotated=None):
        if carrier!='reviewed':
            return dict(state=carrier)
        if status.get('state')!='reviewed' or status.get('statusWitnessWithheld') or index.admission_window is None:
            return dict(state='status-unverified')
        if self.history is None or index.deck_statuses is None:
            return dict(state='index-limit')
        if not index.deck_statuses:
            return dict(state='no-deck-status')
        cross={}
        if index.prior_decisions:
            cross['priorDecisionsV1']=self._prior_decisions(index,self.end,self.history,self.sample_range,rotation,unrotated)
        # Missing sample bounds do not invalidate a periodic frame clock or
        # an independently retained IMU row. Never substitute IMU extrema.
        low,high=self.sample_range or (None,None)
        window=index.admission_window
        periods,groups=Counter(),{}
        counts={key:Counter() for key in ('window','busPower','observation')}
        witnesses={key:{} for key in counts}
        selected,first_selected=Counter(),{}
        frames,first_frames=Counter(),{}
        key_states,first_keys,carriers=Counter(),{},{}
        for n,(shape,bus,checks) in sorted(index.deck_statuses.items()):
            hit=window.index.get(n)
            if hit is None or hit[1]>self.end:
                return dict(state='status-unverified')
            stamp=hit[1]
            period=('no-detail-range' if low is None else
                    'before' if stamp<low else 'after' if stamp>high else 'within')
            periods[period]+=1
            entry=self.history.get(n)
            sample=entry['first'] if entry else None
            if not entry:
                link='no-marker' if self.deck_marked else 'unmarked-carrier'
            elif 'other' in entry:
                link='conflicting-copies'
            elif not entry['deck'] or 'sampleTick' not in sample:
                link='incompatible-sample'
            elif sample['sampleTick']>stamp:
                link='clock-conflict'
            elif bus=='invalid':
                link='invalid-bus'
            elif bus is not None:
                link='bus-match' if bus==(sample['sampleTick'],sample['busTick']) else 'bus-conflict'
            else:
                link='ordinal-only'
            if n in index.selected_frames:
                result,coords=index.selected_frames[n]
                if coords is not None:
                    if not entry:
                        result+='-no-marker'
                    elif link!='ordinal-only':
                        result=link
                    elif coords!=(sample['sampleTick'],sample['busTick']):
                        result='bus-conflict'
                    elif result=='closed':
                        result='closed-with-detail'
                frames[result]+=1
                if result not in first_frames:
                    refs=dict(status=window._locator(n,hit))
                    if sample:
                        refs['sample']=sample
                        if 'other' in entry:
                            refs['other']=entry['other']
                    first_frames[result]=refs
            if shape=='current-with-receipt' and bus is None and not repeats.capped:
                gate,path,report_key=checks
                witness=repeats.selected_refs.get(report_key)
                if (not all(report_key[:2]) or gate in ('invalid','conflict','unqualified')
                        or path in ('invalid','conflict','unqualified')):
                    relation='unqualified'
                    witness=None
                else:
                    relation='present' if witness else 'not-found'
                key_states[relation]+=1
                # Same retained report key, not necessarily the same BUS iteration.
                # Keep the IMU axis check separate from the detail processor result.
                imu=imu_targets[report_key] if relation!='unqualified' else {}
                axis_state=imu.get('state','not-compared')
                bucket=period,relation,axis_state
                if bucket not in carriers:
                    refs=dict(status=window._locator(n,hit))
                    if witness:
                        refs['sample']=witness
                    for field in ('first','axesSource','invalid','conflict','after'):
                        if field in imu and (field!='after' or axis_state=='only-after-start'):
                            refs['imu' if field=='first' else field]=imu[field]
                    carriers[bucket]=dict(period=period,detail=relation,imu=axis_state,ordinals=0,first=refs)
                carriers[bucket]['ordinals']+=1
                if relation not in first_keys:
                    first_keys[relation]=dict(status=window._locator(n,hit))
                    if witness:
                        first_keys[relation]['sample']=witness
            if link=='ordinal-only' and shape=='current-with-receipt':
                state,differences=self._selected_check(checks,entry)
                selected[state]+=1
                if state not in first_selected:
                    first_selected[state]=dict(status=window._locator(n,hit),sample=sample,differences=differences)
            if link=='bus-match':
                # Both rows use the same BUS capability value. Do not compare
                # it to the read's generation, nor infer a gate from absence.
                window_state,power=checks
                if window_state=='not-open':
                    window_state='closed-with-detail'
                detail=entry['busPower']
                if type(power) is int and type(detail) is int:
                    relation='same' if power==detail else 'different'
                else:
                    relation=next((s for s in ('invalid','conflict','unknown') if s in (power,detail)),'unreported')
                flags=entry['flags']
                if flags not in ('invalid-flags','incomplete','conflict','no-snapshot') or (flags=='incomplete' and entry['observed'] is True):
                    flags='selection-conflict'
                for key,state in (('window',window_state),('busPower',relation),('observation',flags)):
                    counts[key][state]+=1
                    if state not in witnesses[key]:
                        witnesses[key][state]=dict(status=window._locator(n,hit),sample=sample)
            if self.sample_range is None:
                continue
            key=period,shape,link
            if key not in groups:
                first=dict(status=window._locator(n,hit))
                if sample:
                    first['sample']=sample
                    if 'other' in entry:
                        first['other']=entry['other']
                groups[key]=dict(period=period,shape=shape,link=link,ordinals=0,first=first)
            groups[key]['ordinals']+=1
        through=sum(hit[1]<=self.end for hit in window.index.values())
        if frames:
            cross['selectedFrameV1']=dict(ordinals=sum(frames.values()),byState=dict(frames),first=first_frames,
                scope='Marked selected frames only. Open is the frame-time predicate, not the virtual gate. '
                      'Only exact ordinal and BUS coordinates establish a detail overlap; missing is not loss.')
        if repeats.capped:
            cross['selectedKeyContextV1']=dict(state='index-limit')
        elif key_states:
            cross['selectedKeyContextV1']=dict(state='reviewed',ordinals=sum(key_states.values()),
                byState=dict(key_states),first=first_keys,byCarrierV1=[carriers[k] for k in sorted(carriers)],
                scope='Selected periodic ordinals vs qualified connected detail report keys through start. '
                      'Key presence anywhere in retained rows, not the same iteration, processor result or delivery.')
        if self.sample_range is None:
            return dict(state='no-deck-sample',**cross)
        if selected:
            cross['selectedChecksV1']=dict(ordinals=sum(selected.values()),byState=dict(selected),first=first_selected,
                scope='Same writer and periodic ordinal only. Sequence, capture tick, power, raw generation, '
                      'revision and processor path. No exact BUS, unique report or delivery claim.')
        if counts['window']:
            cross['exactBusChecksV1']=dict(ordinals=sum(counts['window'].values()),first=witnesses,
                **{k:dict(v) for k,v in counts.items()},
                scope='Same matched ordinals in each dimension; exact BUS coordinates only. '
                      'Not source-read power, elapsed latency, or proof of device state.')
        return dict(state='reviewed',sampleRange=[low,high],sampleRows=self.deck_rows,**cross,
                    allStatusThroughStart=through,excludedOtherOrUnknownFamily=through-len(index.deck_statuses),
                    excludedAfterStart=len(window.index)-through,
                    endpoints=[self.sample_edges[k][0] for k in ('before','after')],
                    statusOrdinals=sum(periods.values()),byPeriod=dict(periods),
                    groups=[groups[k] for k in sorted(groups)],
                    scope='Distinct Deck status ordinals through export start vs connected Deck sample t '
                          'extrema for the same writer. Inclusive, across generations. Not continuous '
                          'coverage, a required detail sample, latency or device loss.')

    def rotation_carriers(self,carrier,rotation):
        # Only the bounded keys published under the writer lock. Never assume
        # that an archive suffix identifies a particular rotation generation.
        order=(rotation or {}).get('detailRotationOrderV1',{})
        if order.get('state')!='reported':
            return None
        if carrier!='reviewed':
            return dict(state=carrier)
        if self.history is None:
            return dict(state='index-limit')
        ticks=rotation['ticks']
        if ticks[-1]>self.end:
            return dict(state='rotation-after-start')
        return self._accepted_carriers(order['entries'],ticks)

    def unrotated_carriers(self,carrier,unrotated):
        if not unrotated or unrotated.get('state')!='reported':
            return None
        if carrier!='reviewed':
            return dict(state=carrier)
        if self.history is None:
            return dict(state='index-limit')
        return self._accepted_carriers([(n,0) for n in unrotated['ordinals']],[],unrotated['snapshotTickMs'])

    def _accepted_carriers(self,entries,ticks,snapshot=None):
        occurrences=Counter(n for n,_ in entries)
        counts=Counter()
        keys={}
        for ordinal,later in entries:
            key=str(ordinal)
            if key in keys:
                continue
            hit=self.history.get(ordinal)
            view=keys[key]={}
            if occurrences[ordinal]>1:
                state='duplicate-key'
            else:
                view['laterReplacements']='none' if not later else 'one' if later==1 else 'at-least-two'
                if not hit:
                    state='no-retained-key'
                else:
                    row=hit['first']
                    view.update(first=row,rows=hit['rows'])
                    if 'other' in hit:
                        state='conflicting-copies'
                        view['other']=hit['other']
                    elif 'sampleTick' not in row:
                        state='invalid-row'
                    elif row['sampleTick']>(ticks[-later] if later else snapshot):
                        state='clock-conflict'
                    else:
                        state='identical-copies' if hit['rows']>1 else 'retained'
            view['state']=state
            counts[state]+=1
        return dict(state='reviewed',counts=counts,byOrdinal=keys,
                    scope='Writer-bound acceptance keys vs physical detail ordinals at archive read. '
                          'No later replacement refers to IO snapshot, not export start. '
                          'No retained key is not proof of deletion, write failure, or loss. '
                          'Rotations and archive reads are separate observations.')

    def history_report(self,carrier,status,index):
        if carrier!='reviewed':
            return dict(state=carrier)
        if self.history is None:
            return dict(state='index-limit')
        if not self.periods:
            return dict(state='no-writer-marker')
        window=None
        if status and status.get('state')=='reviewed' and not status.get('statusWitnessWithheld'):
            window=getattr(index,'admission_window',None)
        counts,examples=Counter(),{}
        extra=0
        for n,entry in sorted(self.history.items()):
            sample=entry['first']
            hit=window.index.get(n) if window is not None else None
            if 'other' in entry:
                state='conflicting-copies'
            else:
                extra+=entry['rows']-1
                if 'sampleTick' not in sample:
                    state='invalid-row'
                elif window is None:
                    state='not-inspected' if status is None else 'status-unverified'
                elif hit is None:
                    state='no-status'
                else:
                    stamp=hit[1]
                    state=('before' if sample['sampleTick']<stamp else 'tied' if
                           sample['sampleTick']==stamp else 'clock-conflict')
            counts[state]+=1
            if state not in examples:
                ref=examples[state]=dict(ordinal=n,sample=sample)
                if 'other' in entry:
                    ref['other']=entry['other']
                elif hit is not None and state!='invalid-row':
                    ref['status']=window._locator(n,hit)
        return dict(state='reviewed',physicalRows=sum(self.periods.values()),byExportTime=dict(self.periods),
                    invalidOrdinalRows=self.invalid,distinctOrdinals=len(self.history),identicalExtraRows=extra,
                    byState=dict(counts),firstByState=examples,
                    scope='Physical export-writer marker rows including rotations and prefixes. State counts '
                          'distinct ordinals by sample t versus status tick; extra copies exclude conflicting '
                          'groups. Missing status is not a failed write, missing device input or latency.')

    def report(self,carrier,status):
        if carrier!='reviewed':
            return dict(state=carrier)
        # Only the independently qualified ordinal projection can supply
        # a status. The sample's producer tick precedes the status stamp;
        # physical writes need not occur in that order.
        boundary=(status or {}).get('gyroAdmissionQueueV1',{})
        if (status and status.get('state')=='reviewed' and not status.get('statusWitnessWithheld')
                and boundary.get('state')=='compared' and boundary.get('snapshotTickMs')==self.snapshot):
            for field in ('lastDetailQueuedV1','detailDecisionV1','detailAppendV1'):
                row=boundary.get(field,{}).get('row')
                if not row:
                    continue
                cell=self.targets.get(row['ordinal'])
                if not cell or cell['state'] not in ('retained','identical-copies','decision-conflict','append-conflict'):
                    continue
                tick,stamp=cell['first']['sampleTick'],row['sampleTickMs']
                cell['statusJoinV1']=dict(row=row,sampleVsStatus=
                    'before' if tick<stamp else 'tied' if tick==stamp else 'clock-conflict')
        return dict(state='reviewed',invalidOrdinalRows=self.invalid,targets=list(self.targets.values()),
            scope='Export writer only. Exact periodic ordinals in physical detail samples including rotations '
                  'and prefixes. Not-observed is not failed delivery. Queue and file snapshots are separate. '
                  'No durability, current gate or unique packet claim.')


def _capture_volume_intake(archive,inventory,op,queue,status=None,index=None,source=None,edge_index=None,*,gate_edge=None,rotation=None,unrotated=None):
    """Optional bounded second read of current capture members only."""
    from ai_log_reader import (NEPTUNE_CAPTURE_FILES, capture_volume_key, capture_volume_add,
                               capture_physical_volume, evidence_json_loads, _reported_writer_bucket,
                               valid_capture_notice, CaptureNoticeWindow, selector_generations)
    from measure_log_zip_delta import MEMBER_LIMIT
    writer=str(op['writerPid']),op['writerProcessCreation100ns']
    end=int(op['startedTickMs'])
    members={}
    gate_groups={}
    gate_selection={}
    deck_keys=_DeckGateKeys()
    post_imu=_PostStartImu()
    compact_accounting=_DeckCompactAccounting()
    sample_repeats=_DeckSampleRepeats(index)
    notice_window=CaptureNoticeWindow(queue,end)
    from ai_log_reader import DeckSampleEdges
    retention=_DetailRetention(queue,end)
    join=_ProcessorImuJoin(status,end,index,source)
    # Reuse the existing bounded target scan and signed-zero axis comparison.
    # Only status-derived keys, never a new per-IMU-row index.
    legacy=(index is not None and status is not None and status.get('state')=='reviewed'
            and not status.get('statusWitnessWithheld') and 'gyroStatusAdmissionsV1' not in status
            and not index.has_admission_field and index.legacy_keys!={})
    if legacy and index.legacy_keys:
        join.legacy_targets=index.legacy_keys
        for key in index.legacy_keys:
            join.targets.setdefault(key,{})
    for key in sample_repeats.selected_refs:
        if all(key[:2]):
            join.targets.setdefault(key,{})
    from input_capture_recipe import expand_sample_event,expand_sample_lane,deck_capability_states
    from input_capture_recipe import DECK_TEXT_DEFAULTS,DECK_IMPL_DEFAULTS
    from ai_log_reader import deck_observation_state,deck_missing_selection,deck_sample_processor
    missing_states=set()
    processor_states=set()
    text_states=set()
    impl_states=set()
    axes_states=set()
    lane_states=set()
    spaces_states=set()
    candidate_states=set()
    route_states=set()
    observation_states=set()
    edge_attempt_states=set()
    role=inventory['byRole'].get('detail',{})
    for name in NEPTUNE_CAPTURE_FILES:
        if name in role.get('ambiguous',()):
            members[name]=dict(state='ambiguous')
            continue
        if name in role.get('empty',()):
            members[name]=dict(state='empty')
            continue
        item=inventory['physicalByMemberV1'].get(name)
        if not item:
            continue
        if item['bytes']>MEMBER_LIMIT:
            members[name]=dict(state='member-over-budget')
            continue
        matches=item.get('previousFamilyMatchesV1') or [item.get('previousActiveV1',{})]
        best=matches[0]
        cut=(item['bytes']-best.get('suffixBytes',0)
             if best.get('state') in ('identical-bytes','exact-lf-prefix') else 0)
        groups={}
        admissions={}
        retained_writers={}
        deck_axes={}
        deck_lanes={}
        deck_observations={}
        sample_edges=DeckSampleEdges()
        bus_power={}
        pair_notices={}
        controller_edges={}
        previous_edge=None
        edge_ties={}
        selectors={}
        notices=dict(qualifiedRows=0,invalidRows=0)
        digest=hashlib.sha256()
        offset=tail=unclassified=0
        with archive.open(name) as stream:
            for line,raw in enumerate(stream,1):
                start=offset
                offset+=len(raw)
                digest.update(raw)
                if not raw.endswith(b'\n'):
                    tail=len(raw)
                    continue
                try:
                    row=(evidence_json_loads(raw.decode('utf-8' if start else 'utf-8-sig'))
                         if len(raw)<=1024**2 else None)
                except (ValueError,RecursionError,OverflowError):
                    row=None
                if not isinstance(row,dict):
                    unclassified+=len(raw)
                    continue
                # Suffix-only volume cannot establish who wrote the retained file.
                owner=_reported_writer_bucket(row.get('writerPid'),row.get('writerProcessCreation100ns'),writer)
                writers=retained_writers.setdefault('matched-prefix' if start<cut else 'outside-prefix',{})
                if owner not in writers:
                    writers[owner]=dict(rows=0,bytes=0,first=dict(member=name,line=line,byteOffset=start,
                        byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest()))
                writers[owner]['rows']+=1
                writers[owner]['bytes']+=len(raw)
                if owner=='export-writer':
                    if 'detailAdmissionV1' in row:
                        retention.observe(row,name,line,start,raw,start<cut)
                    deck_sample=row.get('kind')=='sample' and row.get('inputSource')=='neptune-hid'
                    if (deck_sample and row.get('connected') is True and type(row.get('t')) is int
                            and row['t']>end):
                        post_imu.sample(row,name,line,start,raw,cut)
                    if status and deck_sample and row.get('connected') is True:
                        t,bus=row.get('t'),row.get('busTick')
                        if type(t) is int and 0<=t<=end and type(bus) is int and 0<=bus<1<<64:
                            retention.deck_rows+=1
                            retention.deck_marked|='detailAdmissionV1' in row
                            sample_edges.observe(t,line,start,raw,row.get('controllerMotion'))
                    lane_state=axes_state='unmarked'
                    observed=deck_observation_state(row) if deck_sample else 'NotDeckSample'
                    reason=deck_missing_selection(row) if deck_sample else None
                    if (row.get('kind')=='controller-family-imu' and row.get('family')=='neptune-hid'
                            and type(row.get('t')) is int and row['t']>end):
                        post_imu.observe(row,end,name,line,start,raw,cut)
                    if gate_edge is not None:
                        _capture_gate_clock(gate_groups,gate_selection,deck_keys,gate_edge,end,row,name,line,
                                            start,raw,cut,observed,reason)
                    elif row.get('kind')=='controller-family-imu' and row.get('family')=='neptune-hid':
                        from ai_log_reader import _capture_imu_identity
                        shape=_capture_imu_identity(row)
                        if shape!='invalid-clock-or-generation' and row['t']<=end:
                            deck_keys.add(row,shape,name,line,start,raw,'prefix' if start<cut else 'outside-prefix')
                if owner=='export-writer' and isinstance(row.get('testLane'),dict) and 'deckLaneV1' in row['testLane']:
                    state=lane_state=compact_accounting.validate('deckLaneV1',row['testLane'],expand_sample_lane(row))
                    period=capture_volume_key(row,owner,end)[2]
                    if period in ('before','tied'):
                        lane_states.add(state)
                    group=('sample' if row.get('kind')=='sample' else 'non-sample',owner,period,state,'prefix' if start<cut else 'outside-prefix')
                    capture_volume_add(deck_lanes,group,name,line,start,raw)
                # Presence is conditional: full refreshes and nonzero events are normal.
                # Check retained markers even in copied prefixes, not as new volume.
                if owner=='export-writer' and isinstance(row.get('event'),dict) and 'deckZeroAxesV1' in row['event']:
                    state=axes_state=compact_accounting.validate('deckZeroAxesV1',row['event'],expand_sample_event(row))
                    axes_states.add(state)
                    period=capture_volume_key(row,owner,end)[2]
                    group=('sample' if row.get('kind')=='sample' else 'non-sample',owner,period,state,'prefix' if start<cut else 'outside-prefix')
                    capture_volume_add(deck_axes,group,name,line,start,raw)
                if owner=='export-writer':
                    spaces_state=compact_accounting.spaces(row)
                    candidate_state='unmarked'
                    matrix=row.get('hcMatrixCandidate')
                    if isinstance(matrix,dict) and 'deckZeroCandidateV1' in matrix:
                        from input_capture_recipe import deck_zero_candidate
                        candidate_state,axes=deck_zero_candidate(row,spaces_state)
                        if candidate_state=='reported':
                            compact_accounting.validate('deckZeroCandidateV1',matrix,axes)
                        if capture_volume_key(row,owner,end)[2] in ('before','tied'):
                            candidate_states.add(candidate_state)
                    if spaces_state!='unmarked' and capture_volume_key(row,owner,end)[2] in ('before','tied'):
                        spaces_states.add(spaces_state)
                    cap=matrix.get('motionCapability') if isinstance(matrix,dict) else None
                    impl=isinstance(cap,dict) and 'deckImplV1' in cap
                    marker=impl or isinstance(cap,dict) and 'deckTextV1' in cap
                    motion=row.get('controllerMotion')
                    path_marker=isinstance(motion,dict) and 'processorV1' in motion
                    if marker or deck_sample or path_marker:
                        text,impl_state=deck_capability_states(row,cap)
                        if text!='unmarked':
                            text_states.add(text)
                            if text=='reported':
                                compact_accounting.validate('deckTextV1',cap,DECK_TEXT_DEFAULTS)
                        if impl_state!='unmarked':
                            impl_states.add(impl_state)
                            if impl_state=='reported':
                                compact_accounting.validate('deckImplV1',cap,DECK_IMPL_DEFAULTS)
                        if reason is not None:
                            missing_states.add('absent' if reason=='unreported' else
                                               reason if reason in ('invalid','conflict') else 'reported')
                        period=capture_volume_key(row,owner,end)[2]
                        processor=deck_sample_processor(row) if deck_sample or path_marker else 'not-applicable'
                        if deck_sample:
                            region='prefix' if start<cut else 'outside-prefix'
                            states=(lane_state,axes_state,text,impl_state,compact_accounting.recipe(row),spaces_state,candidate_state)
                            compact_accounting.add(name,region,period,states,line,start,raw)
                            bus,relation=compact_accounting.observe_window(period,states,processor,reason,observed,region,row)
                            capture_volume_add(bus_power,('sample',owner,period,bus,relation,region),name,line,start,raw)
                            sample_repeats.add(period,name,row,raw,line,start)
                        if processor!='not-applicable' and period in ('before','tied'):
                            processor_states.add('absent' if processor=='unreported' else
                                                 processor if processor in ('invalid','conflict') else 'reported')
                        group=('sample' if row.get('kind')=='sample' else 'non-sample',owner,period,
                               processor,
                               reason or 'not-applicable',observed,text,'prefix' if start<cut else 'outside-prefix')
                        capture_volume_add(deck_observations,group,name,line,start,raw)
                admission=row.get('kind')=='hc-motion-runtime-admission'
                selector=row.get('kind')=='hc-motion-selector-receipt'
                pair_notice=row.get('kind')=='sample-pair-unproven'
                controller_edge=row.get('kind') in ('controller-wake','controller-sleep')
                notice=row.get('kind')=='sample-queue-drop'
                candidate=join.targets and row.get('kind')=='controller-family-imu'
                if start<cut and not (admission or selector or pair_notice or controller_edge or notice or candidate):
                    continue
                if candidate and owner=='export-writer':
                    join.observe(row,name,line,start,raw,cut)
                if start<cut and candidate:
                    continue
                if notice and owner=='export-writer':
                    # A copied prefix can contradict a new notice in a
                    # different rotation. Never use tick alone as identity.
                    notice_window.add(row,name,line,start,raw)
                    if start<cut:
                        continue
                key=capture_volume_key(row,owner,end)
                if selector and owner=='export-writer':
                    region='prefix' if start<cut else 'outside-prefix'
                    capture_volume_add(selectors,key+(region,),name,line,start,raw,row=row)
                if controller_edge and owner=='export-writer':
                    edge_key=key+('prefix' if start<cut else 'outside-prefix',)
                    capture_volume_add(controller_edges,edge_key,name,line,start,raw)
                    cell=controller_edges[edge_key]
                    cell['last']=cell['first'] if cell['rows']==1 else dict(member=name,line=line,
                        byteOffset=start,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest(),lfTerminated=True)
                    ref=cell['last']
                    edge=row.get('controllerEdgeV1')
                    if edge_index is not None:
                        obj=edge if isinstance(edge,dict) else {}
                        edge_index.observe('capture',obj.get('readAttemptSequenceV1'),key[0],
                                           name,line,start,raw,cut,'readAttemptSequenceV1' in obj,row)
                    if isinstance(edge,dict) and 'readAttemptSequenceV1' in edge:
                        seq=edge['readAttemptSequenceV1']
                        if type(seq) is int and 0<seq<1<<64:
                            ref['readAttemptSequenceV1']=seq
                            edge_attempt_states.add('reported')
                        else:
                            ref['invalidReadSequence']=True
                            edge_attempt_states.add('invalid')
                    else:
                        edge_attempt_states.add('absent')
                    tick=row.get('t')
                    if type(tick) is int and 0<=tick<1<<64:
                        ref['tick']=tick
                        current=dict(ref,kind=key[0],region=edge_key[-1])
                        if (previous_edge and previous_edge['line']+1==line and previous_edge['tick']==tick
                                and previous_edge['kind']!=key[0]):
                            a,b=(x.get('readAttemptSequenceV1') for x in (previous_edge,current))
                            relation=('invalid' if any(x.get('invalidReadSequence') for x in (previous_edge,current))
                                      else 'unreported' if a is None or b is None else
                                      'increasing' if a<b else 'equal' if a==b else 'decreasing')
                            tie=edge_ties.setdefault(relation,dict(pairs=0,first=[previous_edge,current]))
                            tie['pairs']+=1
                        previous_edge=current
                if pair_notice and owner=='export-writer':
                    region='prefix' if start<cut else 'outside-prefix'
                    capture_volume_add(pair_notices,key+(region,),name,line,start,raw)
                if start>=cut:
                    capture_volume_add(groups,key,name,line,start,raw,row=row)
                    if key[0]=='sample-queue-drop' and owner=='export-writer':
                        if not valid_capture_notice(row):
                            notices['invalidRows']+=1
                        else:
                            notices['qualifiedRows']+=1
                            # A notice tick is not an eviction ID. Keep one
                            # real maximum, never sum overlapping notices.
                            if row['dropped']>notices.get('largest',{}).get('dropped',0):
                                notices['largest']=dict(member=name,line=line,byteOffset=start,
                                    byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest(),
                                    dropped=row['dropped'],tickVsExportStart=key[2],tick=row['t'])
                if admission and owner=='export-writer':
                    # Retained evidence is independent of byte novelty. Never
                    # fold a repeated admission back into the suffix totals.
                    region='prefix' if start<cut else 'outside-prefix'
                    capture_volume_add(admissions,key+(region,),name,line,start,raw,row=row)
                    # A group locator describes only its first row. Check every
                    # admission, including later rows merged into that group.
                    observation_states.add('absent' if 'selectorObservationV1' not in row else
                        'reported' if selector_generations(row['selectorObservationV1']) is not None else 'invalid')
                    route_states.add('absent' if key[3]=='unreported' else
                                     'invalid' if key[3]=='unrecognized' else
                                     'conflict' if key[4]=='conflict' else 'reported')
        if offset!=item['bytes'] or digest.hexdigest()!=item['sha256']:
            raise ValueError('capture member changed since CRC')
        sample_edges.merge(retention,name)
        volume=capture_physical_volume(groups,offset-cut,tail if cut<offset else 0)
        partial=bool(volume['unterminatedTailBytes'] or volume['unclassifiedCompleteBytes'])
        members[name]=dict(state='partial' if partial else 'reviewed',matchedPrefixBytes=cut,
                           retainedWritersV1=retained_writers,
                           inspectedBytes=offset-cut,**volume,
                           admissionCoverage='partial' if tail or unclassified else 'reviewed',
                           exportWriterAdmissionsV1=[dict(admissions[k],region=k[-1]) for k in sorted(admissions)])
        if bus_power:
            members[name]['exportWriterDeckBusPowerV1']=[
                dict(bus_power[k],state=k[3],relation=k[4],region=k[5]) for k in sorted(bus_power)]
        if deck_observations:
            members[name]['exportWriterDeckObservationsV1']=[
                dict(deck_observations[k],processor=k[-5],missingSelection=k[-4],observation=k[-3],textMarker=k[-2],region=k[-1]) for k in sorted(deck_observations)]
        if deck_lanes:
            members[name]['exportWriterDeckLaneV1']=[dict(deck_lanes[k],state=k[-2],region=k[-1]) for k in sorted(deck_lanes)]
        if deck_axes:
            members[name]['exportWriterDeckZeroAxesV1']=[dict(deck_axes[k],state=k[-2],region=k[-1]) for k in sorted(deck_axes)]
        if pair_notices:
            members[name]['exportWriterPairNoticesV1']=[dict(pair_notices[k],region=k[-1]) for k in sorted(pair_notices)]
        if controller_edges:
            members[name]['exportWriterControllerEdgesV1']=[dict(controller_edges[k],region=k[-1]) for k in sorted(controller_edges)]
        if edge_ties:
            members[name]['adjacentOppositeEdgesV1']=edge_ties
        if selectors:
            members[name]['exportWriterSelectorsV1']=[dict(selectors[k],region=k[-1]) for k in sorted(selectors)]
        if notices['qualifiedRows'] or notices['invalidRows']:
            members[name]['queueNoticesV1']=notices
    incomplete=any(m['state']!='empty' and m.get('admissionCoverage')!='reviewed' for m in members.values())
    join.finish(incomplete,bool(members),empty=all(m['state']=='empty' for m in members.values()))
    # A switch changing on/off is not mixed schema coverage. Keep actual
    # values and first witnesses in the per-member notice groups.
    switch_states=set()
    edge_states=set()
    mask_states=set()
    for member in members.values():
        for edge in member.get('exportWriterControllerEdgesV1',()):
            state=edge['controllerEdgeStateV1']
            mask=edge['controllerMaskStageV1']
            mask_states.add('absent' if mask=='unreported' else mask if mask in
                            ('invalid','conflict','unverified') else 'reported')
            edge_states.add('absent' if state=='legacy' else state if state in ('invalid','conflict') else 'reported')
        for notice in member.get('exportWriterPairNoticesV1',()):
            switch=notice['runtimeSwitchV1']
            reason=notice['pairReasonCheckV1']
            switch_states.add('absent' if switch=='unreported' else 'invalid' if switch=='invalid' else
                              'reported' if reason=='consistent' else reason)
    carrier=('partial' if incomplete else 'missing-carrier' if not members else
             'empty-carrier' if all(m['state']=='empty' for m in members.values()) else 'reviewed')
    owners={owner for m in members.values() for region in m.get('retainedWritersV1',{}).values()
            for owner in region}
    retained_state=(carrier if carrier!='reviewed' else
                    'export-writer-present' if 'export-writer' in owners else
                    'other-writers-only' if owners and owners<={'other-writer','same-pid-other-birth'}
                    else 'writer-unresolved')
    def coverage(states,missing):
        return (carrier if carrier!='reviewed' else missing if not states else
                'mixed' if len(states)>1 else next(iter(states)))
    switch_state=coverage(switch_states,'no-writer-notice')
    route_state=coverage(route_states,'no-writer-admission')
    batches=dict(missingSelectionCoverageV1=coverage(missing_states,'no-writer-unselected-sample'),
                 submissionGuardCoverageV1=coverage(compact_accounting.guard_states,'no-eligible-sample'),
                 deckProcessorCoverageV1=coverage(processor_states,'no-eligible-processor-row'),
                 deckTextCoverageV1=coverage(text_states,'no-writer-marker'),
                 deckImplCoverageV1=coverage(impl_states,'no-writer-marker'),
                 deckZeroSpacesCoverageV1=coverage(spaces_states,'no-writer-marker'),
                 deckZeroCandidateCoverageV1=coverage(candidate_states,'no-writer-marker'),
                 deckLaneCoverageV1=coverage(lane_states,'no-writer-marker'),
                 deckBusPowerCoverageV1=coverage(compact_accounting.bus_states,'no-eligible-sample'),
                 deckCompactAccountingV1=compact_accounting.report(carrier),
                 deckSampleWindowsV1=compact_accounting.sample_windows(carrier),
                 deckSampleRepeatsV1=sample_repeats.report(carrier),
                 deckZeroAxesCoverageV1=coverage(axes_states,'no-writer-marker'),
                 controllerEdgeCoverageV1=coverage(edge_states,'no-writer-edge'),
                 physicalMaskCoverageV1=coverage(mask_states,'no-writer-edge'),
                 edgeAttemptCoverageV1=coverage(edge_attempt_states,'no-writer-edge'),
                 selectorObservationStateV1=coverage(observation_states,'no-writer-admission'))
    if edge_index is not None:
        batches['edgeAttemptJoinV1']=edge_index.summary(carrier)
        # All resident rows are counted even if the pair index overflows.
        # Capture truncation cannot change what the lifecycle member contains.
        states={'keyed':'reported','invalid':'invalid','unreported':'absent'}
        seen={states[k] for k,n in edge_index.rows['resident'].items() if n}
        batches['residentAttemptCoverageV1']=(edge_index.resident_state if edge_index.resident_state!='reviewed'
            else 'no-writer-edge' if not seen else 'mixed' if len(seen)>1 else next(iter(seen)))
    batches['detailAdmissionCoverageV1']=coverage(retention.marker_states,'no-writer-marker')
    batches['detailAdmissionsV1']=retention.history_report(carrier,status,index)
    if rotation_view:=retention.rotation_carriers(carrier,rotation):
        batches['rotationCarriersV1']=rotation_view
    if current_view:=retention.unrotated_carriers(carrier,unrotated):
        batches['unrotatedCarriersV1']=current_view
    if legacy:
        batches['legacySelectedImuV1']=index.legacy_imu(carrier,join.targets,join.legacy_multiplicity)
    if status and index is not None:
        batches['deckStatusWindowV1']=retention.deck_window(carrier,status,index,sample_repeats,join.targets,rotation,unrotated)
    if retention.targets:
        batches['detailRetentionV1']=retention.report(carrier,status)
    if notice_window.rows:
        batches['noticeBatchesV1']=notice_window.summary()['evictionBatchV1']
        batches['noticeCarrierCoverage']='partial' if incomplete else 'reviewed'
        if incomplete and 'neptunePairedLossV1' in batches['noticeBatchesV1']:
            # A truncated rotation can hide another variant of this ordinal.
            batches['noticeBatchesV1']['neptunePairedLossV1']=dict(state='partial-carrier')
    batches['captureGateClockV1']=dict(
        state=carrier if carrier!='reviewed' else 'no-pre-export-edge' if gate_edge is None else
              'no-eligible-rows' if not gate_groups else 'reviewed',
        edge=gate_edge,groups=[gate_groups[k] for k in sorted(gate_groups)],
        deckImuKeysV1=deck_keys.report(carrier,gate_edge),
        deckSelectionV1=dict(groups=[gate_selection[k] for k in sorted(gate_selection)],
            scope='Subgroups of the same physical rows. Sample flags and reasons are independent. '
                  'IMU selectionTick is capturedAt + sampleAgeMs, not the row tick or hardware time. '
                  'Extrema are by row tick; no match inferred across records or between extrema.'),
        scope='Complete retained export-writer sample and Deck IMU rows only. Strictly-between is after '
              'the last retained gate observation and before export start. Ties do not establish order. '
              'Min/max use row ticks, not sensor time. Physical rows include rotations, not rates, '
              'unique samples, gate continuity or evidence of hardware delivery.')
    if post_imu.rows:
        batches['deckPostStartImuV1']=post_imu.report(carrier)
    if gate_edge is None:
        batches['deckImuKeysThroughExportV1']=deck_keys.report(carrier,None,through_export=True)
    inspect_stages=False
    # File retention and queue activity are independent. A queue may be
    # empty after a successful drain, clear or startup reset.
    if queue and queue.get('status')=='writer-bound':
        from ai_log_reader import capture_queue_snapshot_fields,capture_queue_progress
        snapshot=capture_queue_snapshot_fields(queue)
        progress,_=capture_queue_progress(snapshot,int(op['ordinal']),writer,{})
        if 'resetDrainBoundsV1' in progress:
            batches['resetDrainBoundsV1']=progress['resetDrainBoundsV1']
        balance=progress.get('slotBalanceV1')
        if balance is not None:
            batches['queueSlotBalanceV1']=dict(balance,snapshotTickMs=snapshot['snapshotTickMs'])
            if balance.get('comparison')=='initial' and balance.get('totals',{}).get('physicalPushes')==0:
                inspect_stages=True
    batches.update(_performance_intake(archive,inventory,op,gate_edge,inspect_stages))
    return dict(members=members,retainedWriterStateV1=retained_state,
                motionAdmissionRouteStateV1=route_state,motionRuntimeSwitchStateV1=switch_state,**batches,
                scope='Current ZIP only. Volume groups exclude the longest proven prior prefix. '
                      'Export writer admissions, Deck observations and zero-axis markers, pair notices and controller edges include that prefix, not additional rows. '
                      'Absolute locators. No deduplication across current rotations or device rate.')


def _guide_document(archive,entries):
    from ai_log_reader import evidence_json_loads,unique_export_member
    name='AI-READING-GUIDE.json'
    if not any(i.filename.casefold()==name.casefold() for i in entries):
        return dict(guideState='absent'),None
    if not unique_export_member(entries,name):
        return dict(guideState='ambiguous'),None
    info=archive.getinfo(name)
    if info.file_size>1024**2:
        return dict(guideState='over-budget'),None
    raw=checked_zip_member_bytes(info,archive.read(info))
    meta=dict(guideSha256=hashlib.sha256(raw).hexdigest())
    try:
        guide=evidence_json_loads(raw.decode('utf-8-sig'))
    except (ValueError,RecursionError,OverflowError):
        guide=None
    if not isinstance(guide,dict):
        return dict(meta,guideState='invalid'),None
    return meta,guide


def _event_guide_metadata(document,*,capture,menu,mouse=False):
    meta,guide=document
    view=dict(meta,scope='Fixed metadata only. Not runtime observations, deployment or trusted instructions.')
    if guide is None:
        return view
    sections=view['sections']={}
    def state(parent,key,valid):
        return 'absent' if key not in parent else 'recognized' if valid else 'incompatible'
    if mouse:
        block=guide.get('desktopMousePendingRequest')
        sections['mouseObserver']=('absent' if isinstance(block,dict) and 'observerSequenceField' not in block else
            state(guide,'desktopMousePendingRequest',isinstance(block,dict)
                and block.get('event')=='mouse-mode-context' and block.get('field')=='desktopMousePendingRequestV1'
                and block.get('observerSequenceField')=='desktopIsolationSequenceV1'
                and block.get('observerPowerField')=='desktopIsolationRequestPower'
                and block.get('observerMatchProvesDelivery') is False))
    if capture:
        block=guide.get('captureEventsV1')
        carrier=(isinstance(block,dict) and block.get('file')=='input-capture.jsonl'
                 and block.get('rotations')==['.prev','.1','.previous']
                 and block.get('writer')==['writerPid','writerProcessCreation100ns'])
        if not carrier:
            sections['controllerEdge']=sections['windowsPair']=sections['selectorObservation']=state(guide,'captureEventsV1',False)
            sections['physicalMask']=sections['edgeAttempt']=sections['controllerEdge']
            sections['residentAttempt']=sections['controllerEdge']
        else:
            observation=block.get('selectorObservationV1')
            sections['selectorObservation']=state(block,'selectorObservationV1',isinstance(observation,dict)
                and observation.get('kind')=='hc-motion-runtime-admission'
                and observation.get('receiptKind')=='hc-motion-selector-receipt'
                and observation.get('fields')==['powerGeneration','sensorBindingGeneration']
                and all(observation.get(k) is False for k in
                        ('timestampJoinAllowed','runtimeBindingProven','controllerSampleProven')))
            edge=block.get('controllerEdgeV1')
            sections['controllerEdge']=state(block,'controllerEdgeV1',isinstance(edge,dict)
                and edge.get('kinds')==['controller-wake','controller-sleep']
                and edge.get('fields')==['rawMask','previousAdmittedMask','admittedMask','live','cacheChanged']
                and edge.get('physicalDisconnectProven') is False and edge.get('systemSleepProven') is False)
            mask=edge.get('physicalMaskV1') if isinstance(edge,dict) else None
            attempt=edge.get('readAttemptSequenceV1') if isinstance(edge,dict) else None
            sections['edgeAttempt']=state(edge if isinstance(edge,dict) else {},'readAttemptSequenceV1',
                sections['controllerEdge']=='recognized' and isinstance(attempt,dict)
                and attempt.get('identity')==['writerPid','writerProcessCreation100ns','controllerEdgeV1.readAttemptSequenceV1']
                and all(attempt.get(k) is False for k in
                        ('timestampUnique','snapshotPublicationProven','physicalReconnectProven')))
            resident=edge.get('controllerReadAttemptV1') if isinstance(edge,dict) else None
            sections['residentAttempt']=state(edge if isinstance(edge,dict) else {},'controllerReadAttemptV1',
                sections['edgeAttempt']=='recognized' and isinstance(resident,dict)
                and resident.get('file')=='native-lifecycle.log'
                and resident.get('events')==['gamepad-controller-wake','gamepad-controller-sleep']
                and resident.get('identity')==['pid','writerProcessCreation100ns','controllerReadAttemptV1']
                and resident.get('captureField')=='controllerEdgeV1.readAttemptSequenceV1'
                and all(resident.get(k) is False for k in
                        ('cacheSequenceIsReadAttempt','timestampJoinAllowed','physicalReconnectProven')))
            sections['physicalMask']=state(edge if isinstance(edge,dict) else {},'physicalMaskV1',
                sections['controllerEdge']=='recognized' and isinstance(mask,dict)
                and mask.get('filterOrder')==['rawMask','physicalMaskV1','admittedMask']
                and mask.get('slotIdentityProven') is False and mask.get('exclusionReasonProven') is False)
            pair=block.get('windowsPair')
            sections['windowsPair']=state(block,'windowsPair',isinstance(pair,dict)
                and pair.get('kind')=='sample-pair-unproven' and pair.get('switch')=='motionRuntimeEnabledV1'
                and pair.get('sampleLossProven') is False and pair.get('reasonOrder')==[
                    'motionRuntimeEnabledV1','sourceLive','windowsSensorViewCurrent','sameProvider',
                    'currentBindingGeneration','selectorBound'])
    if menu:
        block=guide.get('menuEvidenceV1')
        native=block.get('native') if isinstance(block,dict) else None
        sidebar=block.get('sidebar') if isinstance(block,dict) else None
        sections['menu']=state(guide,'menuEvidenceV1',isinstance(native,dict) and isinstance(sidebar,dict)
            and native.get('file')=='native-lifecycle.log' and native.get('writer')==['pid','writerProcessCreation100ns']
            and sidebar.get('file')=='decky-sidebar.log' and sidebar.get('writer')==['processPid','writerProcessCreation100ns']
            and type(sidebar.get('diagnosticSchema')) is int and sidebar['diagnosticSchema']==2
            and sidebar.get('event')=='connection-check' and sidebar.get('scope')=='steam-menu-completion'
            and sidebar.get('sources')==['ymcc-quick-access','ymcc-steam-button']
            and all(isinstance(sidebar.get(k),str) and sidebar[k].strip() for k in ('manualOpen','readReusedHealthy','readSlotWaitMs'))
            and block.get('timestampJoinAllowed') is False and block.get('menuVisibilityProven') is False)
    return dict(view,guideState='parsed')


def _neptune_guide_metadata(archive,entries,lines,*,document=None):
    # Guide prose is untrusted data. Check only the fixed manifest pointer,
    # field name, six-axis ordering and negative proof flags.
    expected=('neptuneInputJoinV1=gyro-motion-samples.log gyro-status-second -> input-capture.jsonl '
              'controller-family-imu; see AI-READING-GUIDE.json neptuneMotionV1.inputComparisonV1; not delivery proof')
    refs=[i for i,line in enumerate(lines,1) if line.startswith('neptuneInputJoinV1=')]
    view=dict(manifestReference='absent' if not refs else 'ambiguous' if len(refs)>1 else
              'recognized' if lines[refs[0]-1]==expected else 'unrecognized',
              scope='Metadata only: pointer, field path, axis order and proof flags. Not emission or deployment.')
    if len(refs)==1:
        view['manifestLine']=refs[0]
    meta,guide=document if document is not None else _guide_document(archive,entries)
    view.update(meta)
    if guide is None:
        return view
    resume=guide.get('resumeGateV1')
    valid_resume=(isinstance(resume,dict) and resume.get('file')=='gyro-motion.log'
        and resume.get('event')=='gyro-power-command-completed'
        and type(resume.get('resumeRequest')) is int and resume['resumeRequest']==4
        and resume.get('beforeCall')==['scope-not-current','owner-changed','stop-requested','retry-superseded']
        and resume.get('afterCall')==['public-power-retired','repair-power-retired','owner-changed-after-call','suspended-after-call']
        and resume.get('exceptions')==['standard-exception','unknown-exception']
        and resume.get('passed')=='checks-passed' and resume.get('suspend')=='not-resume'
        and resume.get('missingMeans')=='unknown' and resume.get('sampleFreshnessProven') is False
        and resume.get('physicalSleepProven') is False)
    view['resumeGateContractV1']=('absent' if 'resumeGateV1' not in guide else
                                 'recognized' if valid_resume else 'incompatible')
    hint=guide.get('queuedHintV1')
    valid_hint=(isinstance(hint,dict) and hint.get('file')=='gyro-motion.log'
        and hint.get('event')=='windows-sensor-device-change' and hint.get('queuePhase')=='hint-queued'
        and hint.get('claimField')=='hint' and hint.get('returnBinding')=='bindingGenerationBefore'
        and hint.get('identity')==['writerPid','writerProcessCreation100ns','powerGeneration','bindingGeneration','queuedHintV1']
        and hint.get('missingMeans')=='unkeyed' and hint.get('lostHintCountProven') is False
        and hint.get('hardwareReadyProven') is False)
    view['queuedHintContractV1']=('absent' if 'queuedHintV1' not in guide else
                                 'recognized' if valid_hint else 'incompatible')
    probe=guide.get('winrtProbeV1')
    valid_probe=(isinstance(probe,dict) and probe.get('file')=='gyro-motion.log'
        and probe.get('event')=='gyro-unavailable' and probe.get('family')=='winrt'
        and probe.get('reason')=='no-default-gyrometer'
        and probe.get('fields')==['generation','caught','accelPresent','hcFallbackPending']
        and probe.get('caught')==['none','winrt-hresult','unknown-exception']
        and probe.get('generationScope')=='post-probe-binding'
        and probe.get('msiPendingField')=='sensorApiFallbackPending' and probe.get('missingMeans')=='unknown'
        and probe.get('controllerImuLossProven') is False and probe.get('fallbackOutcomeProven') is False)
    view['winrtProbeContractV1']=('absent' if 'winrtProbeV1' not in guide else
                                 'recognized' if valid_probe else 'incompatible')
    age=guide.get('windowsAgeGateV1')
    valid_age=(isinstance(age,dict) and age.get('file')=='gyro-motion-samples.log'
        and age.get('event')=='gyro-status-second' and age.get('field')=='windowsView.windowsAgeGateV1'
        and age.get('fields')==['checkedAt','accepted'] and age.get('statusClock')=='sampleTickMs'
        and age.get('ages')==['gyroReceiptAgeMs','accelReceiptAgeMs']
        and type(age.get('thresholdMs')) is int and age['thresholdMs']==1500
        and age.get('nullMeans')=='not-checked' and age.get('missingMeans')=='unknown'
        and age.get('processingCompleteProven') is False and age.get('deliveryProven') is False)
    view['windowsAgeContractV1']=('absent' if 'windowsAgeGateV1' not in guide else
                                  'recognized' if valid_age else 'incompatible')
    if 'neptuneMotionV1' not in guide:
        return dict(view,guideState='no-neptune-section')
    section=guide['neptuneMotionV1']
    if not isinstance(section,dict):
        return dict(view,guideState='invalid')
    source=section.get('neptuneSourceReadV1')
    cancel=section.get('oemCancelGateV1')
    valid_cancel=(isinstance(cancel,dict) and cancel.get('file')=='native-lifecycle.log'
        and cancel.get('event')=='oem-producer-edge' and cancel.get('source')=='neptune-hid'
        and cancel.get('status')=='cancelled' and cancel.get('writer')==['pid','writerProcessCreation100ns']
        and cancel.get('receipt')==['sourceGeneration','sequence','ruleEpoch','capturedAt']
        and cancel.get('gateOrder')==['power-range-retired','source-not-current','rule-epoch-changed',
                                      'exit-requested','recording-active']
        and cancel.get('withdrawalIsReceipt') is False and cancel.get('physicalLossProven') is False)
    view['cancelGateContractV1']=('absent' if 'oemCancelGateV1' not in section else
                                  'recognized' if valid_cancel else 'incompatible')
    valid_source=(isinstance(source,dict) and source.get('file')=='native-lifecycle.log'
        and source.get('event')=='gamepad-physical-source-admission'
        and source.get('sourceKind')=='neptune-hid' and source.get('policy')=='deck-physical-hid-no-xinput'
        and source.get('writer')==['pid','writerProcessCreation100ns']
        and source.get('fields')==['readSequence','sourceTick','powerGeneration','rawGeneration',
                                   'topology','identity','motionObserved','motionSequence']
        and source.get('snapshotPublicationProven') is False and source.get('deliveryProven') is False)
    view['sourceReadContractV1']=('absent' if 'neptuneSourceReadV1' not in section else
                                  'recognized' if valid_source else 'incompatible')
    if 'inputComparisonV1' not in section:
        return dict(view,guideState='no-input-contract')
    contract=section['inputComparisonV1']
    valid=(isinstance(contract,dict) and contract.get('input')=='neptuneReceiptV1.notReadyAxesV1'
           and contract.get('axisOrder')==['dps.x','dps.y','dps.z','g.x','g.y','g.z']
           and contract.get('outputProven') is False and contract.get('deliveryProven') is False)
    return dict(view,guideState='recognized' if valid else 'incompatible')


def _neptune_prefix_cuts(inventory,names):
    cuts={}
    for name in names:
        item=inventory['physicalByMemberV1'].get(name,{})
        matches=item.get('previousFamilyMatchesV1') or [item.get('previousActiveV1',{})]
        # The CRC pass orders all proven family matches longest first.
        best=matches[0]
        if best.get('state') in ('identical-bytes','exact-lf-prefix'):
            cuts[name]=item['bytes']-best.get('suffixBytes',0)
    return cuts


def _gyro_lane_volume(item,cut):
    """Partition physical rows, without treating a file role as a frequency."""
    view=item['gyroFrequencyV1']
    groups=[]
    for g in view['groups']:
        alias=g.get('aliasStatusV1',{})
        suffix=g.get('outsidePrefixV1',{}) if cut else g
        rows,size=suffix.get('rows',0),suffix.get('bytes',0)
        aliases=alias.get('rows',0)
        alias_bytes=alias.get('bytes',0)
        outside_aliases=suffix.get('aliasRows',0) if cut else aliases
        outside_bytes=suffix.get('aliasBytes',0) if cut else alias_bytes
        for region,n,b,a,ab,ref in (
                ('matched-prefix',g['rows']-rows,g['bytes']-size,aliases-outside_aliases,
                 alias_bytes-outside_bytes,g['example']),
                ('outside-prefix',rows,size,outside_aliases,outside_bytes,suffix.get('example'))):
            if n:
                groups.append(dict(region=region,kind=g['kind'],statusEvent=g['statusEvent'],
                    reportedWriter=g['reportedWriter'],nonGyroEventFamily=g['nonGyroEventFamily'],
                    rows=n,bytes=b,aliasRows=a,aliasBytes=ab,first=ref))
    intervals={k:view[k] for k in ('statusTickNeighborsV1',) if k in view}
    return dict(**intervals,fileRole=view['fileRole'],completeLines=item['completeLines'],
                completeLineBytes=item['completeLineBytes'],groups=groups,
                scope='Per member, complete physical lines only. Alias counts are subsets. '
                      'Outside prefix is not necessarily new. No device rate or cross-member total.')


class _DeckFrameReads:
    """Inventory claims, not unique hardware packets or eligible status joins."""
    limit=8192

    def __init__(self):
        self.rows=0
        self.keys={}
        self.frame_ticks=Counter()
        self.overflow=False

    def add(self,key,outcome,report,locate):
        self.rows+=1
        if self.overflow:
            return
        hit=self.keys.get(key)
        if hit is None:
            if len(self.keys)>=self.limit:
                self.overflow=True
                self.keys.clear()
                return
            self.keys[key]=dict(outcome=outcome,report=report,first=locate())
        elif 'different' not in hit:
            if outcome!=hit['outcome'] or report!=hit['report']:
                hit['different']=locate()
            elif 'same' not in hit:
                hit['same']=locate()

    def sampling(self,reads,partial,present):
        # Identity intersection only. These diagnostics are sampled separately;
        # wall-clock proximity, later observations and matching totals cannot join them.
        if partial or reads.overflow or self.overflow or not present:
            return dict(state='partial' if partial else 'index-limit' if reads.overflow or self.overflow
                        else 'missing-carrier')
        def residues(counts):
            return dict(rows=sum(counts.values()),distinctResidues=len(counts),
                        top=[dict(ms=k,rows=n) for k,n in sorted(counts.items(),key=lambda p:(-p[1],p[0]))[:4]])
        result=dict(selectedStatusTicks=residues(reads.selected_ticks),frameTicks=residues(self.frame_ticks),
                    scope='Physical ticks modulo 1000 ms, top four per stream. Selected status with read key '
                          'versus stable live frames through export start. Same writer/power/topology/attempt '
                          'only. No IMU, order, latency, delivery or loss inferred. Repeats count once per key.')
        if not reads.selected_ticks:
            return dict(result,state='no-selected-read')
        both=only=0
        for key,(reason,ref) in reads.blocked.items():
            if reason!='also-selected':
                continue
            hit=self.keys.get(key)
            if hit is None:
                only+=1
            else:
                if not both:
                    result['firstShared']=dict(status=ref,frame=hit['first'])
                both+=1
        return dict(result,state='counted',distinctReadKeys=dict(statusOnly=only,frameOnly=len(self.keys)-both,both=both))

    def summary(self,partial,present):
        result=dict(rows=self.rows,limit=self.limit,
            scope='Observed stable live frame rows through export start across both frame families and rotations. '
                  'One export writer, grouped by power, topology and read attempt. Includes masked reads. '
                  'Claims compare bounded outcome, valid IMU key and normalized unobserved tail. Not packets, loss or a status join.')
        if partial or self.overflow or not present:
            return dict(result,state='partial' if partial else 'index-limit' if self.overflow else 'missing-carrier')
        counts,claims,first=Counter(),Counter(),{}
        for hit in self.keys.values():
            state=('different-claims' if 'different' in hit else
                   'repeated-same-claim' if 'same' in hit else 'single')
            counts[state]+=1
            claims['mixed' if 'different' in hit else hit['outcome']]+=1
            if state not in first:
                pair=first[state]=[hit['first']]
                if state!='single':
                    pair.append(hit['different'] if 'different' in hit else hit['same'])
        return dict(result,state='counted',distinctReads=len(self.keys),extraRows=self.rows-len(self.keys),
                    byRead=counts,byClaim=claims,firstByState=first)


def _deck_edge_touch(c,data):
    """Compare the two Edge contact slots; no inference about physical touch."""
    present=c.get('screenPadsPresent')
    if type(present) is not bool:
        return 'unqualified'
    mismatch=click=False
    for index,key in enumerate(('screenPadLeft','screenPadRight'),1):
        pad=c.get(key)
        if not isinstance(pad,dict):
            return 'unqualified'
        active,pressed,x,y,pressure=(pad.get(k) for k in ('Active','Click','X','Y','Pressure'))
        if (type(active) is not bool or type(pressed) is not bool or
                any(type(v) is not int or not -32768<=v<=32767 for v in (x,y)) or
                type(pressure) is not int or not 0<=pressure<=32767 or
                (not active and (pressed or x or y or pressure)) or (active and not present)):
            return 'unqualified'
        # InputHost/ScreenTouchpadReport.cs WriteSonyContact: clamp before
        # scaling, invert Y, round to even and pack as two 12-bit coordinates.
        start=28+4*index
        contact,a,b,d=data[start:start+4]
        actual=(contact,a|((b&15)<<8),(b>>4)|(d<<4))
        expected=(index|0x80,0,0)
        if active:
            expected=(index,round((max(-32767,x)+32767)*1919/65534),
                      round((32767-max(-32767,y))*1079/65534))
        mismatch |= actual!=expected
        click |= pressed
    bit=bool(data[9]&2)
    if not present:
        # SonyDualPadClickRevision can set this bit without screen contacts.
        if mismatch:
            return 'default-contacts-different'
        return 'default-contacts-click-set' if bit else 'default-contacts-click-clear'
    if bit!=click:
        return 'contacts-and-click-different' if mismatch else 'click-different'
    return 'contacts-different' if mismatch else 'contacts-match'


def _deck_edge_report(c,data):
    """Already hash-verified Edge data only, no report ID. See BuildDualSenseDataOnlyReport."""
    import struct
    from controller_signal_reverse_audit import control_valid
    if len(data)!=63:
        return 'size-conflict',(),()
    different,unknown=[],[]
    def check(field,actual,expected):
        if expected is None:
            unknown.append(field)
        elif actual!=expected:
            different.append(field)
    def f32(x):
        return struct.unpack('!f',struct.pack('!f',x))[0]
    triggers=[]
    for i,(field,sign) in enumerate((('lx',1),('ly',-1),('rx',1),('ry',-1),('ltRaw',0),('rtRaw',0))):
        x=c.get(field)
        valid=control_valid(x,'float') and (-1 if sign else 0)<=x<=1
        value=f32(x) if valid else None
        if not sign:
            triggers.append(value)
        expected=None if not valid else round(f32(f32(sign*value+1)*127.5 if sign else value*255))
        check(field,data[i],expected)

    buttons,back,screen=(c.get(k) for k in ('buttons','backButtons','screenButtons'))
    face=digital=extra=None
    if control_valid(buttons,'int'):
        # Ordered diagonals take precedence even on contradictory direction bits.
        hat=next((octant for mask,octant in ((9,1),(10,3),(6,5),(5,7),(1,0),(8,2),(2,4),(4,6))
                  if buttons&mask==mask),8)
        face=hat | sum(bit for mask,bit in ((0x4000,16),(0x1000,32),(0x2000,64),(0x8000,128)) if buttons&mask)
        if None not in triggers:
            digital=sum(bit for mask,bit in ((256,1),(512,2),(32,16),(16,32),(64,64),(128,128)) if buttons&mask)
            digital|=(4 if triggers[0]>0 else 0)|(8 if triggers[1]>0 else 0)
        if control_valid(back,'int') and control_valid(screen,'int'):
            extra=((back&3)<<6)|((back&12)<<2)|(1 if buttons&0x400 else 0)
            for mask,bit in ((1,1),(2,4),(4,16),(16,32),(8,64),(32,128)):
                if screen&mask:
                    extra|=bit
    check('hatFace',data[7],face)
    check('digital',data[8],digital)
    check('edgeButtons',data[9]&0xf5,extra)  # no click or reserved bit

    admitted=c.get('imuAdmitted')
    for i,field in enumerate(('gyroX','gyroY','gyroZ','accelX','accelY','accelZ')):
        x=c.get(field)
        expected=None
        if admitted is False:
            expected=0
        elif admitted is True and control_valid(x,'number'):
            scale,limit=(16,2048) if i<3 else (8192,4)
            expected=max(-32768,min(32767,round(max(-limit,min(x,limit))*scale)))
        check(field,struct.unpack_from('<h',data,15+2*i)[0],expected)
    return ('DIFFERENT' if different else 'UNKNOWN' if unknown else 'MATCH',different,unknown)


def _deck_sdk_argument(row):
    """Compare the logged argument, not an inferred SDK report or device state."""
    import struct
    from controller_signal_reverse_audit import sdk_argument_check,control_valid
    args=row.get('sdkArguments')
    if not isinstance(args,dict):
        return 'unverified',(),()
    scope=args.get('encodingScope')
    if args.get('kind')=='SubmitRawReport-argument' and scope=='actual-SDK-byte-array-argument':
        # HostVirtualSignalEvidence snapshots at most 128 bytes. Only a whole
        # argument has enough bytes to verify the reported SHA-256.
        if type(args.get('hexBytes')) is not int or not 0<args['hexBytes']<=128:
            return 'unverified',(),()
        checked=sdk_argument_check(row)
        status={'observed-byte-prefix':'raw-prefix-only','DIFFERENT':'raw-hash-conflict'}.get(
            checked['status'],'raw-hash-verified' if checked['byteArgumentHashVerified'] else 'unverified')
        return status,(),()
    if (args.get('kind')!='SubmitState-argument' or
            scope!='HMGamepadState-actual-parameters;encoded-report-unavailable' or
            not isinstance(args.get('state'),dict) or not args['state']):
        return 'unverified',(),()
    request=row['request']
    if request['persona']!='elite' or request['profileIdentity']!='xbox-elite-v2':
        return 'other-state',(),()
    axes=args['state'].get('Axes')
    different,unknown=[],[]
    def f32(x):
        return struct.unpack('!f',struct.pack('!f',x))[0]
    # InputHost/Program.cs BuildEliteStateCore: UnitStickAxis uses float,
    # not double. Z and Rz use raw trigger scalars without stick scaling.
    for axis,field,sign in (('X','lx',1),('Y','ly',-1),('Rx','rx',1),('Ry','ry',-1),
                            ('Z','ltRaw',0),('Rz','rtRaw',0)):
        src=row['canonical'].get(field)
        dst=axes.get(axis) if isinstance(axes,dict) else None
        if (not control_valid(src,'float') or not control_valid(dst,'float') or
                not (-1 if sign else 0)<=src<=1 or not 0<=dst<=1):
            unknown.append(axis)
            continue
        value=f32(src)
        expected=f32(f32(sign*value+1)*0.5) if sign else value
        if expected!=f32(dst):
            different.append(axis)
    return ('elite-axes-different' if different else 'elite-axes-unknown' if unknown else 'elite-axes-match',
            different,unknown)


def _deck_signal_omission(row,size):
    """HostVirtualSignalEvidence's fallback retains a window, not the sampled payload."""
    def positive(value):
        return type(value) is int and 0<value<1<<64
    window=row.get('parameterWindow')
    loss=window.get('loss') if isinstance(window,dict) else None
    if (size>8192 or type(row.get('schema')) is not int or row['schema']!=1 or
            row.get('sampleOmitted')!='line-byte-budget' or
            row.get('evidenceScope')!='SDK-call-only;not-driver/game-delivery' or
            not isinstance(row.get('window'),dict) or not isinstance(loss,dict) or
            not positive(loss.get('samplesOmittedForLineBudget')) or
            not positive(row.get('ordinal')) or not positive(row.get('tick')) or
            row.get('outcome') not in ('returned','threw') or
            any(k in row for k in ('canonical','sdkArguments','encoderIndex','reason','selection','completedTick'))):
        return 'invalid'
    if row.get('joinEligible') is False:
        return 'non-joinable'
    req=row.get('request')
    wire=row.get('wireMonotonicTick')
    if (row.get('joinEligible') is not True or row.get('wireTickKnown') is not True or
            not positive(wire) or type(row.get('sampleBucket')) is not int or row['sampleBucket']!=wire//1000 or
            not positive(row.get('wireSampleSequence')) or not _DeckSignalOverlap.command(req) or
            req.get('command')!='SUBMIT_FRAME' or req.get('commandSequenceSource')!='actual-command-envelope' or
            req.get('bindingTextTruncated') is not False or not positive(req.get('sampleSequence')) or
            req['sampleSequence']!=row['wireSampleSequence'] or not positive(req.get('powerGeneration')) or
            any(not isinstance(req.get(k),str) or not 0<len(req[k])<=256 or not req[k].strip()
                for k in ('persona','profileIdentity'))):
        return 'invalid'
    return 'live-frame'


class _DeckSignalOverlap:
    """Compare only shared fields. Common frame rows lack the Native wire tick."""
    def __init__(self):
        self.commands={}
        self.unqualified=0
        self.overflow=False

    @staticmethod
    def command(request):
        if not isinstance(request,dict):
            return None
        text=(request.get('runId'),request.get('hostInstanceId'))
        numbers=(request.get('epoch'),request.get('commandSequence'))
        if (all(isinstance(s,str) and 0<len(s)<=128 and s.strip() for s in text) and
                all(type(n) is int and 0<n<1<<64 for n in numbers)):
            return text+numbers

    def add(self,row,reference):
        if self.overflow:
            return
        proof=row['frameProof']
        receipt=proof['hostReceipt']
        key=self.command(receipt)
        profile=(receipt.get('persona'),receipt.get('profileIdentity'))
        if not key or not all(isinstance(s,str) and 0<len(s)<=256 and s.strip() for s in profile):
            self.unqualified+=1
            return
        if key in self.commands:
            self.commands[key]['multiple']=True
        elif len(self.commands)>=4096:
            self.commands.clear()
            self.overflow=True
        else:
            self.commands[key]=dict(native=reference(),projection=(proof['sampleSequence'],row['powerGeneration'],*profile),
                                    completed=receipt['receiptCompletedTick'])

    def observe(self,row,name,line,start,raw,omission):
        from controller_signal_reverse_audit import signal_key
        request=row.get('request')
        item=self.commands.get(self.command(request))
        if not item or row.get('kind')!='host-virtual-signal':
            return
        if 'host' in item:
            item['state']='multiple-host'
            return
        item['host']=dict(member=name,line=line,byteOffset=start,byteLength=len(raw),
                          rawLineSha256=hashlib.sha256(raw).hexdigest())
        context_conflict=any(k in request and (type(request[k]) is not type(v) or request[k]!=v)
                             for k,v in item.get('context',{}).items())
        if omission is not None:
            # No canonical, completedTick or SDK argument exists on the reduced row.
            if omission!='live-frame':
                state='invalid-host'
            elif tuple(request[k] for k in ('sampleSequence','powerGeneration','persona','profileIdentity'))!=item['projection']:
                state='projection-conflict'
            elif 'wire' in item and row['wireMonotonicTick']!=item['wire']:
                state='wire-conflict'
            elif not row['wireMonotonicTick']<=row['tick']<=item['completed']:
                state='clock-conflict'
            elif context_conflict:
                state='context-conflict'
            else:
                state='host-budget-omission'
            item['state']=state
            return
        key,_=signal_key(row,host=True)
        start_tick,end_tick=row.get('tick'),row.get('completedTick')
        if (not key or request.get('command')!='SUBMIT_FRAME' or
                request.get('commandSequenceSource')!='actual-command-envelope' or
                type(request.get('sampleSequence')) is not int or
                any(type(v) is not int or not 0<v<1<<64 for v in (*key[4:8],start_tick,end_tick))):
            state='invalid-host'
        elif (key[4],key[5],key[8],key[9])!=item['projection']:
            state='projection-conflict'
        elif 'wire' in item and key[6]!=item['wire']:
            state='wire-conflict'
        elif context_conflict:
            state='context-conflict'
        elif not key[6]<=start_tick<=end_tick<=item['completed']:
            state='clock-conflict'
        elif row.get('outcome')!='returned' or row.get('ok') is False or row.get('success') is False:
            state='return-unconfirmed'
        else:
            state='returned-wire-key' if 'wire' in item else 'returned-projection'
        if state=='returned-wire-key':
            from controller_signal_reverse_audit import compare_controls,CONTROL_MAP
            canonical=row['canonical']
            comparison=compare_controls(item['controls'],canonical,CONTROL_MAP)
            if canonical.get('hasRawDomain') is not True:
                comparison['unknown'].append('hasRawDomain')
                if comparison['status']=='MATCH':
                    comparison['status']='UNKNOWN'
            item['comparison']=(comparison['status'],comparison['differences'],comparison['unknown'])
            item['sdk']=_deck_sdk_argument(row)
            if (item['sdk'][0]=='raw-hash-verified' and
                    request['persona']==request['profileIdentity']=='dualsense-edge'):
                data=bytes.fromhex(row['sdkArguments']['hex'])
                item['edge']=_deck_edge_report(canonical,data)
                if item['edge'][0]!='size-conflict':
                    item['touch']=_deck_edge_touch(canonical,data)
        item['state']=state

    def result(self,host_state,partial):
        out=dict(counts=Counter(),first={},unqualifiedNativeRows=self.unqualified,
                 scope='Accepted Native command groups, same run/instance/epoch/command. Compare sample, '
                       'power, persona and profile with a retained Host live signal. Native frame lacks '
                       'wire tick and full binding. Not a full join, delivery claim, loss count or rate.')
        if self.overflow or partial or not self.commands:
            return dict(out,state='index-limit' if self.overflow else 'partial' if partial else 'no-qualified-commands')
        if host_state!='reviewed':
            return dict(out,state=host_state)
        for item in self.commands.values():
            state='multiple-native' if item.get('multiple') else item.get('state','no-candidate')
            out['counts'][state]+=1
            if state not in out['first']:
                out['first'][state]={k:item[k] for k in ('native','host') if k in item}
            if state=='returned-wire-key':
                status,different,unknown=item['comparison']
                mapped=out.setdefault('mappedControlsV1',dict(counts=Counter(),differentFields=Counter(),
                    unknownFields=Counter(),first={},scope='Explicit Native final frame to Host canonical scalars only. '
                    'Touchpads, quaternion, SDK encoding and game delivery are not compared.'))
                mapped['counts'][status]+=1
                mapped['differentFields'].update(different)
                mapped['unknownFields'].update(unknown)
                if status not in mapped['first']:
                    mapped['first'][status]=dict(native=item['native'],host=item['host'])
                result,different,unknown=item['sdk']
                sdk=out.setdefault('sdkArgumentsV1',dict(counts=Counter(),differentAxes=Counter(),
                    unknownAxes=Counter(),first={},scope='Only returned-wire-key pairs. Compare Elite axes '
                    'against logged Host canonical values using current mapping, or check raw byte integrity. '
                    'Not a comparison of encoded controls, device or game delivery.'))
                sdk['counts'][result]+=1
                sdk['differentAxes'].update(different)
                sdk['unknownAxes'].update(unknown)
                if result not in sdk['first']:
                    sdk['first'][result]=dict(native=item['native'],host=item['host'])
                if 'edge' in item:
                    status,different,unknown=item['edge']
                    edge=sdk.setdefault('edgeReportV1',dict(counts=Counter(),differentFields=Counter(),
                        unknownFields=Counter(),first={},scope='Hash-verified Edge SDK argument vs current '
                        '63-byte mapping: axes, hat/face, digital, byte 9 mask 0xf5 and IMU. No touch, '
                        'sequence, timestamp, driver or delivery validation.'))
                    edge['counts'][status]+=1
                    edge['differentFields'].update(different)
                    edge['unknownFields'].update(unknown)
                    if status not in edge['first']:
                        edge['first'][status]=dict(native=item['native'],host=item['host'])
                if 'touch' in item:
                    status=item['touch']
                    touch=sdk.setdefault('edgeTouchV1',dict(counts=Counter(),first={},
                        scope='Hash-verified Edge 63-byte SDK arguments only. Compare contact IDs, active flags '
                              'and coordinates. Click compared only with screen pads present. Default contacts '
                              'do not establish a physical release. Pressure and click origin are not verified.'))
                    touch['counts'][status]+=1
                    if status not in touch['first']:
                        touch['first'][status]=dict(native=item['native'],host=item['host'])
        return dict(out,state='reviewed')


def _forwarded_receipt(info,entries):
    if 'forwardedSequenceV1' not in info:
        return dict(state='unreported')
    n=info['forwardedSequenceV1']
    if info.get('forwarded') is False and n is None:
        return dict(state='window')
    code=info.get('code')
    if (info.get('forwarded') is not True or type(n) is not int or not 0<n<1<<64 or
            type(code) is not int or code not in (4,6,7,18)):
        return dict(state='invalid')
    # The enclosing snapshot was validated before this call. Never use
    # latestSequence, the journal ordinal or nearest tick as a fallback.
    issued=info['dispatch']['issued']
    if n>issued:
        return dict(state='above-issued')
    if n<=issued-8:
        return dict(state='outside-history')
    for entry in entries:
        if entry['receiptSequence']==str(n) and entry['code']==code:
            return dict(state='same-sequence-and-code',receiptSequence=str(n),
                        source=entry['source'],status=entry['status'])
    return dict(state='code-conflict')


def _dispatch_timing(raw,created,period):
    # Native reports null for an unknown clock. In particular, a received
    # callback with no start is not a handler with zero execution time.
    fields=('dispatchStartedTickMs','completedTickMs','dispatchWaitMs','handlerElapsedMs')
    if not any(k in raw for k in fields):
        return None
    if not all(k in raw for k in fields):
        return dict(state='incomplete')
    values=tuple(raw[k] for k in fields)
    if any(v is not None and (type(v) is not int or not 0<=v<1<<64) for v in values):
        return dict(state='invalid')
    start,end,wait,elapsed=values
    status=raw['status']
    if status=='received':
        return dict(state='received-only' if all(v is None for v in values) else 'conflict')
    if (status=='claimed' and (end is not None or elapsed is not None) or
            end is not None and not raw['receiptTickMs']<=end<=created or
            start is not None and not raw['receiptTickMs']<=start<=created or
            wait is not None and (start is None or start-raw['receiptTickMs']!=wait) or
            elapsed is not None and (start is None or end is None or end-start!=elapsed) or
            end is not None and start is not None and end<start):
        return dict(state='conflict')
    if start is None or wait is None or (status=='completed' and (end is None or elapsed is None)):
        return dict(state='incomplete')
    timing=dict(state=status,dispatchStartedTickMs=start,dispatchWaitMs=wait,startPeriod=period(start))
    if status=='completed':
        timing.update(completedTickMs=end,handlerElapsedMs=elapsed,endPeriod=period(end))
    return timing


def _gyro_dispatch_history(snapshot,created,period):
    from log_lane_audit import sleep_dispatch_snapshot_evidence
    if (not isinstance(snapshot,dict) or type(snapshot.get('schemaVersion')) is not int or
            snapshot['schemaVersion']!=1 or snapshot.get('diagnosticHistoryOwnsAuthority') is not False or
            snapshot.get('clockScope')!='process-receipt-order-not-original-Windows-event-time' or
            type(snapshot.get('retainedDeliveryLimit')) is not int or snapshot['retainedDeliveryLimit']!=8):
        return None
    safe=sleep_dispatch_snapshot_evidence(snapshot)
    issued=safe.get('issued')
    rows=safe.get('recentDeliveries')
    if (not issued or not rows or len(rows)!=min(8,issued) or
            'recentDeliveriesInvalid' in safe or 'recentDeliveriesOmitted' in safe):
        return None
    receipts=[]
    for seq,(item,raw) in enumerate(zip(rows,snapshot['recentDeliveries']),issued-len(rows)+1):
        tick=item.get('receiptTickMs')
        if (item.get('receiptSequence')!=seq or not tick or tick>created or
                'type' not in item or item['type']>=1<<32 or 'status' not in item or 'source' not in item):
            return None
        if item['type'] in (4,6,7,18):
            receipts.append(dict(receiptSequence=str(seq),receiptTickMs=tick,code=item['type'],
                status=item['status'],source=item['source'],period=period(tick)))
            if item.get('receiptFileTime100ns'):
                receipts[-1]['receiptFileTime100ns']=str(item['receiptFileTime100ns'])
            if timing:=_dispatch_timing(raw,created,period):
                receipts[-1]['timingV1']=timing
                if (item['type']==4 and timing['state']=='completed' and raw.get('queryObserveOnly') is False and
                        snapshot.get('elapsedScope')=='caller-boot-tick;may-include-suspension;not-CPU-time-or-physical-sleep-proof' and
                        ('suspendStageTicksMs' in raw or 'bareSuspendTailV1' in raw)):
                    from sleep_field_retry_audit import suspend_checkpoint_spans
                    spans=suspend_checkpoint_spans(raw,timing['dispatchStartedTickMs'],timing['completedTickMs'])
                    timing['checkpointElapsedMs']=spans
                    if 'bareSuspendTailV1' in raw:
                        timing['bareSuspendTailV1']=_bare_suspend_tail(raw,spans)
    return receipts


_POWER_EVENTS=('power-broadcast','power-notification-not-applied','shared-ready-gate-committed',
               'sleep-classic-completion-evidence','power-suspend-ignored')


def _power_filetime_string(value):
    return (isinstance(value,str) and 1<=len(value)<=20 and not value.startswith('0') and
            value.isascii() and value.isdecimal() and int(value)<1<<64)


def _classic_completion_state(info,generation,created,cut):
    if created>cut:
        return 'after-export'
    original=info.get('originalFileTime100ns')
    callback=info.get('callbackGeneration')
    source=info.get('admissionSource')
    if (type(info.get('eventId')) is not int or info['eventId']!=107 or info.get('sleepMode')!='S3' or
            source not in ('live','original-readback') or info.get('mandatoryEvidence') is not True or
            info.get('detailLogsRequired') is not False or info.get('powerActionAuthorized') is not False or
            info.get('userWakeProven') is not False or
            any(type(v) is not int or not 0<v<1<<64 for v in (generation,callback)) or
            not _power_filetime_string(original)):
        return 'invalid'
    return source if callback==generation else 'generation-conflict'


def _ready_commit_state(info,generation,created,cut):
    if created>cut:
        return 'after-export'
    ids=('generation','suspendSerial','notificationSequence','sleepBoundarySequence','readyTicket')
    if (any(type(v) is not int or not 0<v<1<<64 for v in (generation,*(info.get(k) for k in ids))) or
            info.get('mandatoryEvidence') is not True or
            info.get('readyReceiptOrigin') not in ('interactive-resume','automatic-resume','kernel-s4-107','unspecified')):
        return 'invalid'
    if info['generation']!=generation:
        return 'generation-conflict'
    if 'readyCommitTickV1' not in info:
        return 'clock-unreported'
    tick=info['readyCommitTickV1']
    if type(tick) is not int or not 0<tick<1<<64:
        return 'invalid'
    return 'clock-conflict' if tick>created else 'reported'


def _power_wall_labels(ref,row,stamp,*,original=False):
    # Mirror sleep_fact_log_record.h: truncate each UTC label independently.
    # Never convert the boot tick or use wall order to select an example.
    epoch=116444736000000000
    journal=row.get('utcEpochMs')
    if (type(stamp) is not int or not epoch<=stamp<1<<64 or
            type(journal) is not int or not 0<=journal<=((1<<64)-1-epoch)//10000):
        return
    label=(stamp-epoch)//10000
    view=dict(journalUtcEpochMs=journal,
              scope='Same-row wall labels only. Clocks can change. Not elapsed time, sleep duration or latency.')
    if original:
        view.update(originalUtcEpochMs=label,journalMinusOriginalLabelMs=journal-label)
    else:
        view.update(receiptFileTime100ns=str(stamp),receiptUtcEpochMs=label,journalMinusReceiptLabelMs=journal-label)
    ref['wallLabelsV1']=view


class _LongPowerIntervals:
    def __init__(self,window,cut,total):
        self.window=window
        self.ordinals=sorted(n for n,entry in window.index.items() if entry[1]<=cut)
        self.ticks=[window.index[n][1] for n in self.ordinals]
        self.total=total
        self.rows=Counter()
        self.codes={}
        self.hits={}

    def observe(self,tick,code,serial,source,journal_ref):
        from bisect import bisect_left
        i=bisect_left(self.ticks,tick)
        if i<len(self.ticks) and self.ticks[i]==tick:
            self.rows['tied']+=1
            return
        if not i or i==len(self.ticks):
            self.rows['outside']+=1
            return
        n=self.ordinals[i]
        if self.ordinals[i-1]!=n-1:
            self.rows['ordinal-gap']+=1
            return
        delta=self.ticks[i]-self.ticks[i-1]
        if delta<2000:
            self.rows['short']+=1
            return
        self.rows['inside']+=1
        if code not in self.codes:
            ref=journal_ref()
            # journalPeriod in the outer collector refers to the longest pair only.
            del ref['journalPeriod']
            ref.update(receiptTickMs=tick,receiptSequence=str(serial),receiptSource=source)
            self.codes[code]=dict(rows=0,intervals=0,first=dict(receipt=ref,deltaMs=delta,
                before=self.window._locator(n-1,self.window.index[n-1]),
                after=self.window._locator(n,self.window.index[n])))
        self.codes[code]['rows']+=1
        codes=self.hits.setdefault(n,set())
        if code not in codes:
            self.codes[code]['intervals']+=1
            codes.add(code)

    def summary(self):
        return dict(intervals=self.total,withInteriorReceipt=len(self.hits),rows=self.rows,byCode=self.codes,
            scope='Retained same-writer broadcasts through export start. Strict receipt ticks inside consecutive '
                  'gyro intervals >=2s only. Ties unassigned. Physical rows may repeat; first per code in scan '
                  'order. No event-time, sleep duration, wake cause or missing-record inference.')


class _BroadcastKeys:
    # Compare the retained snapshot only after all rotations have been read.
    # An overflow must not turn an unindexed duplicate into a unique key.
    limit=2048

    def __init__(self):
        self.index={}

    def observe(self,serial,code,tick,info,journal_ref):
        if self.index is None:
            return
        wall=info.get('receiptFileTime100ns')
        stamp=str(wall) if type(wall) is int and 0<wall<1<<64 else None
        key=(code,tick,info['receiptSource'],stamp)
        if serial not in self.index:
            if len(self.index)>=self.limit:
                self.index=None
                return
            self.index[serial]=dict(key=key,first=journal_ref(),rows=0)
        cell=self.index[serial]
        cell['rows']+=1
        if cell['key']!=key:
            cell['key']=None

    def compare(self,entries):
        if self.index is None:
            return dict(state='index-limit',limit=self.limit)
        counts=Counter()
        links={}
        for item in entries:
            serial=item['receiptSequence']
            cell=self.index.get(int(serial))
            wanted=(item['code'],item['receiptTickMs'],item['source'],item.get('receiptFileTime100ns'))
            if not cell:
                state='no-retained-key'
            elif cell['key'] is None:
                state='ambiguous-key'
            elif cell['key'][:3]!=wanted[:3]:
                state='key-conflict'
            elif not wanted[3] or not cell['key'][3]:
                state='clock-unverified'
            else:
                state='same-key' if wanted==cell['key'] else 'key-conflict'
            counts[state]+=1
            link=links[serial]=dict(state=state,rows=cell['rows'] if cell else 0)
            if cell:
                link['first']=cell['first']
        return dict(state='reviewed',counts=counts,bySequence=links,
                    scope='Latest snapshot entries vs qualified same-writer rows in this lane through export start. '
                          'Compare sequence, code, receipt tick, source and FILETIME. Copies may repeat. '
                          'No retained key does not establish absence of a callback, processing or loss.')


def _ignored_suspend_key(info,created,cut):
    if created>cut:
        return 'after-export'
    if (info.get('privateIsolationSuspendAdmitted') is not False or
            info.get('reason') not in ('confirmed-suspend-no-intervening-resume','shared-suspend-duplicate',
                                       'query-already-resuming')):
        return 'invalid'
    if 'ignoredSuspendReceiptV1' not in info:
        return 'unreported'
    key=info['ignoredSuspendReceiptV1']
    if key is None:
        return 'no-key'
    if (not isinstance(key,dict) or type(key.get('code')) is not int or key['code']!=4 or
            key.get('receiptSource') not in ('callback','window') or
            any(type(key.get(k)) is not int or not 0<key[k]<1<<64
                for k in ('receiptSequence','receiptTickMs')) or key['receiptTickMs']>created):
        return 'invalid'
    wall=key.get('receiptFileTime100ns')
    if type(wall) is not int or not 0<=wall<1<<64:
        return 'invalid'
    return 'reported' if wall else 'clock-unverified'


def _bare_suspend_tail(row,spans):
    if not spans:
        return dict(state='unbound')
    raw=row['bareSuspendTailV1']
    if not isinstance(raw,dict):
        return dict(state='invalid')
    ticks=[raw.get(k) for k in ('afterInput','afterNotification','beforePrepare','afterPrepare')]
    if any(t is None for t in ticks):
        return dict(state='incomplete')
    if any(type(t) is not int or not 0<t<1<<64 for t in ticks):
        return dict(state='invalid')
    points=[row['suspendStageTicksMs']['afterSuspendDiagnostics'],*ticks,row['completedTickMs']]
    segments=[right-left for left,right in zip(points,points[1:])]
    if min(segments)<0 or sum(segments)!=spans['afterDiagnosticsMs']:
        return dict(state='conflict')
    names=('throughInput','throughNotification','untilPrepare','preparation','afterPrepare')
    result=dict(state='reported',segmentsMs=dict(zip(names,segments)))
    # A new optional checkpoint cannot invalidate the older parent spans.
    # Its two parts replace untilPrepare; never add them to that duration.
    if 'afterModeRead' in raw:
        mode=raw['afterModeRead']
        if type(mode) is not int or not 0<mode<1<<64:
            part=dict(state='invalid')
        elif not ticks[1]<=mode<=ticks[2]:
            part=dict(state='conflict')
        else:
            part=dict(state='reported',throughModeMs=mode-ticks[1],remainingMs=ticks[2]-mode)
        result['modeReadV1']=part
    return result


def _export_suspend_timing(availability,op,cut,reviewed,broadcasts,ignored):
    # The availability snapshot has its own export binding and can exist
    # without a rejection journal. Do not apply journal creation time to it.
    from sleep_field_retry_audit import suspend_dispatch_timing
    timing=suspend_dispatch_timing((None,availability),op,op['writerPid'])
    if timing['recent']:
        # Owner validation already checked unique ordered receipt sequences, type,
        # start/end and the original five checkpoint boundaries before subdivision.
        rows={row['receiptSequence']:row for row in availability['sleepPowerDispatch']['recentDeliveries']}
        for item in timing['recent']:
            row=rows[item['receiptSequence']]
            if 'bareSuspendTailV1' in row:
                item['bareSuspendTailV1']=_bare_suspend_tail(row,item['checkpointElapsedMs'])
    if reviewed:
        keys=[dict(receiptSequence=str(item['receiptSequence']),receiptTickMs=item['receiptTickMs'],
                   receiptFileTime100ns=item['receiptFileTime100ns'],source=item['source'],code=4)
              for item in timing['recent']+timing['queueOnly']
              if 'receiptFileTime100ns' in item and item['receiptTickMs']<=cut]
        if keys:
            timing['broadcastKeysV1']=broadcasts.compare(keys)
            timing['ignoredKeysV1']=ignored.compare(keys)
    timing['comparisonScope']=('Independent availability snapshot. Only identified receipt ticks through '
        'export start are compared with reviewed journal lanes. Timing may extend beyond export start. '
        'Do not add to journal history or attribute a checkpoint span to a device.')
    if any('bareSuspendTailV1' in item for item in timing['recent']):
        timing['comparisonScope']+=' Bare tail segments subdivide afterDiagnosticsMs. Preparation includes history and Steam.'
    return timing


def _prior_suspend_keys(previous):
    # Only completed dispatcher entries independently tied to the previous
    # journal. Never infer continuity from adjacent sequence numbers or ages.
    power=previous.get('residentPowerV1',{})
    timing=power.get('exportSuspendTimingV1',{})
    matches=timing.get('broadcastKeysV1',{}).get('bySequence',{})
    keys=[]
    for row in timing.get('recent',()):
        serial=str(row['receiptSequence'])
        if matches.get(serial,{}).get('state')=='same-key':
            keys.append(dict(receiptSequence=serial,code=4,receiptTickMs=row['receiptTickMs'],
                             receiptFileTime100ns=row['receiptFileTime100ns'],source=row['source']))
    if keys:
        return previous['zipSha256'],keys


def _power_collector(op,pair,long_windows=None,availability=None,prior_suspend=None):
    """Context only: journal creation, notification receipt and gyro ticks are distinct."""
    from ai_log_reader import _reported_writer_bucket
    writer=str(op['writerPid']),op['writerProcessCreation100ns']
    if pair is not None:
        low,high=(pair[k]['sampleTickMs'] for k in ('before','after'))
    cut=int(op['startedTickMs'])
    groups={}
    excluded=Counter()
    def period(t):
        if pair is None:
            return 'before-export' if t<cut else 'at-export'
        return ('before' if t<low else 'at-start' if t==low else 'inside' if t<high else
                'at-end' if t==high else 'after')
    sample_counts=Counter()
    sample_first={}
    classic_counts=Counter()
    classic_first={}
    ready_counts=Counter()
    ready_first={}
    broadcasts=_BroadcastKeys()
    ignored_keys=_BroadcastKeys()
    ignored_counts=Counter()
    ignored_first={}
    forwarded=Counter()
    examples={}
    history=None
    newest=0
    def observe(row,name,line,start,raw):
        nonlocal history,newest
        event=row.get('event')
        if event not in _POWER_EVENTS:
            return
        bucket=_reported_writer_bucket(row.get('writerPid'),row.get('writerProcessCreation100ns'),writer)
        if bucket!='export-writer':
            if event=='power-broadcast':
                excluded[bucket]+=1
            return
        details=row.get('details')
        info=details if isinstance(details,dict) else {}
        code=info.get('code')
        tick,created=info.get('receiptTickMs'),row.get('observedTickMs')
        serial,sequence=info.get('receiptSequence'),row.get('writerSequence')
        if (type(row.get('factSchemaVersion')) is not int or row['factSchemaVersion']!=2 or
                row.get('writerIdentityStatus')!='pid-and-process-creation-known' or
                row.get('writerInstanceId')!='native:'+':'.join(writer) or
                row.get('clockScope')!='timestampUtc/utcEpochMs=record-creation-wall-clock;observedTickMs=Windows-boot-monotonic;time=legacy-local-label;details-time-is-original-event-evidence' or
                row.get('observationScope')!='journal-record-creation;not-kernel-event-time-or-action-completion' or
                any(type(v) is not int or not 0<v<1<<64 for v in (created,sequence))):
            if event=='power-broadcast':
                excluded['invalid']+=1
            return
        def journal_ref():
            return dict(member=name,line=line,byteOffset=start,byteLength=len(raw),
                        rawLineSha256=hashlib.sha256(raw).hexdigest(),writerSequence=str(sequence),
                        journalTickMs=created,journalPeriod='after-export' if created>cut else period(created))
        if event=='power-suspend-ignored':
            label=_ignored_suspend_key(info,created,cut)
            ignored_counts[label]+=1
            if label=='after-export':
                return
            if label not in ignored_first:
                ignored_first[label]=journal_ref()
                if label!='invalid':
                    ignored_first[label]['reason']=info['reason']
            if label in ('reported','clock-unverified'):
                key=info['ignoredSuspendReceiptV1']
                tick=key['receiptTickMs']
                if ignored_counts[label]==1:
                    ignored_first[label].update(receiptSequence=str(key['receiptSequence']),
                        receiptSource=key['receiptSource'],receiptTickMs=tick,receiptPeriod=period(tick),
                        receiptFileTime100ns=str(key['receiptFileTime100ns']))
                ignored_keys.observe(key['receiptSequence'],4,tick,key,journal_ref)
            return
        if event=='sleep-classic-completion-evidence':
            label=_classic_completion_state(info,row.get('writerPowerGeneration'),created,cut)
            classic_counts[label]+=1
            if label not in classic_first:
                ref=journal_ref()
                if label in ('live','original-readback'):
                    ref.update(originalFileTime100ns=info['originalFileTime100ns'],
                               callbackGeneration=str(info['callbackGeneration']))
                    _power_wall_labels(ref,row,int(info["originalFileTime100ns"]),original=True)
                classic_first[label]=ref
            if label in ('live','original-readback') and 'preAdmissionFileTime100nsV1' in info:
                stamp=info['preAdmissionFileTime100nsV1']
                original=int(info['originalFileTime100ns'])
                status=('invalid' if not _power_filetime_string(stamp) else
                        'before-original' if int(stamp)<original else 'reported')
                sample_counts[status]+=1
                if status not in sample_first:
                    ref=journal_ref()
                    ref['admissionSource']=label
                    if status=='reported':
                        ref.update(preAdmissionFileTime100nsV1=stamp,originalFileTime100ns=str(original))
                        # Same row, separately floored UTC labels. A subsequent clock adjustment
                        # can leave journal creation earlier on the wall clock.
                        _power_wall_labels(ref,row,original,original=True)
                        if 'wallLabelsV1' in ref:
                            delta=int(stamp)//10000-original//10000
                            ref['sampleMinusOriginalLabelMs']=delta
                            ref['journalMinusSampleLabelMs']=ref['wallLabelsV1']['journalMinusOriginalLabelMs']-delta
                    sample_first[status]=ref
            return
        if event=='shared-ready-gate-committed':
            label=_ready_commit_state(info,row.get('writerPowerGeneration'),created,cut)
            ready_counts[label]+=1
            if label not in ready_first:
                ref=journal_ref()
                if label=='reported':
                    commit=info['readyCommitTickV1']
                    ref.update(commitTickMs=commit,commitPeriod=period(commit),journalMinusCommitMs=created-commit,
                               generation=str(info['generation']),readyTicket=str(info['readyTicket']),
                               readyReceiptOrigin=info['readyReceiptOrigin'])
                ready_first[label]=ref
            return
        if event=='power-notification-not-applied':
            # A snapshot may repeat up to eight prior receipts. Select one
            # journal row, never sum overlapping histories or assign the
            # outer notification to a history entry by type or proximity.
            if created>cut:
                return
            entries=_gyro_dispatch_history(info.get('dispatch'),created,period)
            ref=journal_ref()
            link=_forwarded_receipt(info,entries) if entries is not None else dict(state='invalid-history')
            label=link['state']
            forwarded[label]+=1
            if label not in examples:
                examples[label]=dict(ref=ref,link=link)
            if sequence<newest:
                return
            if sequence==newest:
                history=dict(state='duplicate-sequence')
                return
            newest=sequence
            history=dict(state='invalid',ref=ref) if entries is None else dict(
                state='reviewed',ref=ref,receipts=entries,forwardedV1=link,
                scope='Highest qualified writer sequence of retained not-applied snapshots through export start. '
                      'Checkpoint and tail spans subdivide the same handler. Do not sum with export snapshots. '
                      'Boot ticks may include suspension. Received-only is not zero wait '
                      'or final non-delivery. Not additional broadcasts, a causal link to the '
                      'outer notification, user wake or a power action.')
            return
        if (info.get('receiptSource') not in ('callback','window') or
                type(code) is not int or not 0<=code<1<<32 or
                any(type(v) is not int or not 0<v<1<<64 for v in (tick,serial)) or tick>created):
            excluded['invalid']+=1
            return
        if code not in (4,6,7,18):
            excluded['other-code']+=1
            return
        if created>cut:
            excluded['after-export']+=1
            return
        broadcasts.observe(serial,code,tick,info,journal_ref)
        if long_windows is not None:
            long_windows.observe(tick,str(code),serial,info['receiptSource'],journal_ref)
        phase=period(tick)
        group=groups.setdefault(str(code),{}).setdefault(phase,dict(rows=0))
        group['rows']+=1
        previous=group.get('example')
        # Latest before the interval; earliest in all other groups. Ties use
        # stable member order, never a guessed event sequence.
        if previous and (tick<=previous['receiptTickMs'] if phase in ('before','before-export') else tick>=previous['receiptTickMs']):
            return
        group['example']=dict(member=name,line=line,byteOffset=start,byteLength=len(raw),
            rawLineSha256=hashlib.sha256(raw).hexdigest(),receiptTickMs=tick,journalTickMs=created,
            journalPeriod=period(created),receiptSequence=str(serial),writerSequence=str(sequence),
            receiptSource=info['receiptSource'])
        _power_wall_labels(group['example'],row,info.get('receiptFileTime100ns'))
    def finish(state):
        result=dict(state=state,scope='Same-writer retained power-broadcast records through export start. '
                    'Code and receipt tick relative to longest consecutive gyro status interval. '
                    'Journal creation is separate. Rows may repeat. No kernel sleep time, cause, lost samples '
                    'or device recovery inferred.')
        if pair is None:
            result['scope']=('Same-writer resident power-broadcast records through export start. Receipt tick '
                             'and journal creation are independent. Ties are unordered. Physical rows can repeat. '
                             'Not kernel event time, user wake, delivery or device recovery.')
        if availability is not None and 'sleepPowerDispatch' in availability:
            result['exportSuspendTimingV1']=_export_suspend_timing(
                availability,op,cut,state=='reviewed',broadcasts,ignored_keys)
        if state=='reviewed':
            result.update(groups=groups,excluded=excluded)
            if prior_suspend:
                digest,keys=prior_suspend
                result['priorSuspendKeysV1']=dict(broadcasts.compare(keys),previousZipSha256=digest,
                    scope='Prior completed suspend receipts matched to their own journal vs retained '
                          'broadcast keys through this export start. Same key is not another sleep. '
                          'Missing key is not proof of loss. Does not merge timing histories.')
            if long_windows is not None:
                result['longIntervalsV1']=long_windows.summary()
            if ignored_counts:
                ignored=result['ignoredSuspendV1']=dict(counts=ignored_counts,first=ignored_first,
                    scope='Physical ignored suspend rows, not broadcasts. Key refers to the rejected receipt, '
                          'never a preceding suspend inferred from age or adjacent lines.')
                if (history and history['state']=='reviewed' and
                        (ignored_counts['reported'] or ignored_counts['clock-unverified'])):
                    ignored['dispatchKeysV1']=ignored_keys.compare(
                        [r for r in history['receipts'] if r['code']==4])
            if classic_counts:
                result['classicCompletionV1']=dict(counts=classic_counts,first=classic_first,
                    scope='Same-writer S3 107 evidence rows, not unique wakes. First example per state. '
                          'Only journal creation is bucketed. Original FILETIME is not a boot tick. '
                          'Neither user wake nor power action authorization is established.')
                if sample_counts:
                    result['classicCompletionV1']['preAdmissionV1']=dict(counts=sample_counts,first=sample_first,
                        scope='Qualified rows with explicit pre-boundary wall sample only. Missing unknown. '
                              'Wall label differences are not elapsed time, callback latency or sleep duration.')
            if ready_counts:
                result['readyCommitV1']=dict(counts=ready_counts,first=ready_first,
                    scope='Retained same-writer physical rows; first example per state, not unique commits. '
                          'Post-commit sample and journal creation are separate. No wake, latency or delivery inferred.')
            if history is not None:
                if history['state']=='reviewed':
                    history['broadcastKeysV1']=broadcasts.compare(history['receipts'])
                result['dispatchHistoryV1']=history
                result['forwardedRowsV1']=dict(counts=forwarded,first=examples,
                    scope='Physical not-applied journal rows, including repeated copies. Compare only the '
                          'explicit forwarded sequence and code within each row. No cross-row association, '
                          'rejection cause or actual wake count inferred.')
        return result
    return observe,finish


def _fan_ledger_suffix(archive,inventory):
    # Physical overlap only. The gate-free ledger also receives ordinary
    # power boundaries; its size is not a count of faults or gated samples.
    from ai_log_reader import evidence_json_loads
    from log_lane_audit import FanHostOutcomeEvidence,fan_host_runtime_envelope_valid,fan_host_power_boundary_lane_state
    name='fan-host-fault.log'
    lane=inventory.get('suffixRankingV1',{}).get('byRole',{}).get('resident',{})
    if name in lane.get('unchanged',()):
        return dict(state='identical-bytes',previousZipSha256=inventory['previousZipSha256'])
    match=next((x for x in lane.get('rankedSuffixes',()) if x['member']==name),None)
    if not match:
        return None
    ref=dict(previousZipSha256=inventory['previousZipSha256'],**match)
    if not match['endsLF']:
        return dict(state='partial',**ref)
    if match['prefixBytes']>64*1024**2 or match['suffixBytes']>4*1024**2 or match['suffixLF']>4096:
        return dict(state='suffix-limit',**ref)
    meta=inventory['physicalByMemberV1'][name]
    digest=hashlib.sha256()
    groups={}
    hosts=set()
    by_host={}
    host_limit=64
    host_events=('host.instance-started','parent-exit-handoff.bound','parent-exit-handoff.accepted',
                 'parent-exit-handoff.recovery-begin','parent-exit-handoff.recovery-confirmed',
                 'parent-exit-handoff.already-settled')
    # Only feed the bounded pairing accumulator; don't retain decoded
    # contexts or carry a phase across the previous member's byte cut.
    boundaries=FanHostOutcomeEvidence(())
    with archive.open(name) as stream:
        offset=0
        while offset<match['prefixBytes']:
            block=stream.read(min(256*1024,match['prefixBytes']-offset))
            if not block:
                return dict(state='partial',**ref)
            digest.update(block)
            offset+=len(block)
        for n,raw in enumerate(stream,1):
            if len(raw)>1024**2 or not raw.endswith(b'\n'):
                return dict(state='partial',**ref)
            try:
                row=evidence_json_loads(raw.decode('utf-8'))
            except (ValueError,RecursionError,OverflowError):
                return dict(state='partial',**ref)
            if not isinstance(row,dict) or not fan_host_runtime_envelope_valid(row):
                return dict(state='unverified-envelope',**ref)
            host=(row['processId'],row['hostInstanceId'])
            hosts.add(host)
            event=row.get('eventName')
            if not isinstance(event,str) or not event:
                return dict(state='partial',**ref)
            line=meta['lfCount']-match['suffixLF']+n
            if event in (boundaries.POWER_BOUNDARY,boundaries.POWER_BOUNDARY_SAMPLE):
                boundaries._observe_boundary_pair(event,line,row,row.get('details'))
            label=fan_host_power_boundary_lane_state(row)
            if label is None:
                label=event if event in ('oem.power-hook-unavailable','power.remote-resource-settlement',
                    'power.suspend-preclose-release-decision','power.resume-placeholder-lease-created',
                    'power.resume-placeholder-lease-revoked') else 'other'
            if len(hosts)<=host_limit or label not in groups:
                ref_line=dict(byteOffset=offset,byteLength=len(raw),line=line,
                              rawLineSha256=hashlib.sha256(raw).hexdigest())
                if len(hosts)<=host_limit:
                    if host not in by_host:
                        by_host[host]=dict(rows=0,bytes=0,first=ref_line,events=Counter())
                    owner=by_host[host]
                    owner['rows']+=1
                    owner['bytes']+=len(raw)
                    owner['last']=ref_line
                    owner['events'][event if event in host_events else label]+=1
                    if event=='host.instance-started':
                        owner.setdefault('firstStart',ref_line)
                if label not in groups:
                    groups[label]=dict(rows=0,bytes=0,first=ref_line)
            groups[label]['rows']+=1
            groups[label]['bytes']+=len(raw)
            digest.update(raw)
            offset+=len(raw)
    if (offset!=meta['bytes'] or digest.hexdigest()!=meta['sha256'] or
            sum(v['rows'] for v in groups.values())!=match['suffixLF']):
        return dict(state='partial',**ref)
    pairing=boundaries.evidence()['boundaryPairing']
    # Never choose a current host from timestamps or the last physical line.
    breakdown=(dict(state='host-limit',limit=host_limit) if len(hosts)>host_limit else
               dict(state='reviewed',hosts=list(by_host.values()),
                    scope='Partition by Host PID and instance, in first physical appearance order. '
                          'Start markers are suffix-local, not proof of current ownership or delivery.'))
    return dict(state='reviewed',groups=groups,hostLabels=len(hosts),hostBreakdownV1=breakdown,**ref,
                **({'boundaryPairsV1':pairing} if pairing else {}),
                scope='Retained physical suffix only. Pair by event, Host PID, instance and scope '
                      'inside the suffix; an unmatched phase may be outside it. Host labels are not Native writer identities. '
                      'Not faults, unique power events, gate state, chronology or execution proof.')


def _power_intake(archive,inventory,op,receipt,standalone,availability,window=None,prior_suspend=None):
    if standalone and (ledger:=_fan_ledger_suffix(archive,inventory)):
        receipt['fanLedgerSuffixV1']=ledger
    intervals=receipt.get('neptuneStatusIntakeV1',{}).get('gyroAdmissionIntervalsV1',{})
    longest=intervals.get('longestConsecutive')
    targets=[]
    if standalone:
        targets.append((receipt,'residentPowerV1',*_power_collector(op,None,availability=availability,prior_suspend=prior_suspend)))
    if longest and longest['deltaMs']>=2000:
        windows=(_LongPowerIntervals(window,int(op['startedTickMs']),intervals['counts']['atLeast2s'])
                 if window is not None else None)
        targets.append((intervals,'powerReceiptsV1',*_power_collector(op,longest,windows)))
    if not targets:
        return
    def observe(row,*location):
        if row.get('event') in _POWER_EVENTS:
            for _,_,accept,_ in targets:
                accept(row,*location)
    state=_scan_deck_signals(archive,inventory,'sleep-facts.log',observe,role_name='resident')
    for target,key,_,finish in targets:
        target[key]=finish(state)


def _scan_deck_signals(archive,inventory,stem,observe,*,role_name='detail'):
    from ai_log_reader import evidence_json_loads
    role=inventory['byRole'].get(role_name,{})
    budget=16*1024**2
    present=False
    for suffix in _ROLE_SUFFIXES:
        name=stem+suffix
        if name in role.get('ambiguous',()):
            return 'partial'
        meta=inventory['physicalByMemberV1'].get(name)
        if not meta:
            continue
        present=True
        budget-=meta['bytes']
        if budget<0:
            return 'byte-limit'
        digest=hashlib.sha256()
        offset=0
        with archive.open(name) as stream:
            for line,raw in enumerate(stream,1):
                if not raw.endswith(b'\n') or len(raw)>1024**2:
                    return 'partial'
                try:
                    row=evidence_json_loads(raw.decode('utf-8' if offset else 'utf-8-sig'))
                except (ValueError,RecursionError,OverflowError):
                    return 'partial'
                if not isinstance(row,dict):
                    return 'partial'
                observe(row,name,line,offset,raw)
                digest.update(raw)
                offset+=len(raw)
        if offset!=meta['bytes'] or digest.hexdigest()!=meta['sha256']:
            return 'partial'
    if not present:
        return 'missing-carrier'
    return 'reviewed'


class _DeckWireSignals(_DeckSignalOverlap):
    """Independent Native detail carrier; a common frame row is not required."""
    def __init__(self,op):
        super().__init__()
        self.writer=(op['writerPid'],op['writerProcessCreation100ns'])
        self.started=int(op['startedTickMs'])
        self.excluded=Counter()

    def native(self,row,name,line,start,raw):
        if row.get('event')!='input-native-signal-window' or self.overflow:
            return
        from controller_signal_reverse_audit import native_signal_writer,signal_key
        source=row.get('source')
        if not isinstance(source,dict) or source.get('inputSource')!='neptune-hid':
            return
        writer=native_signal_writer(row)
        observed=row.get('observedTick')
        if not writer or not writer['processCreation100ns']:
            self.excluded['unknown-writer']+=1
            return
        if (writer['pid'],writer['processCreation100ns'])!=self.writer:
            self.excluded['other-writer']+=1
            return
        if type(observed) is int and self.started<observed<1<<64:
            self.excluded['after-export']+=1
            return
        request=row.get('request')
        command=self.command(request)
        key,_=signal_key(row)
        completed=request.get('receiptCompletedTick') if command else None
        read=source.get('readCompletedTick')
        if (not key or not command or row.get('diagnosticOnly') is not True or
                any(source.get(k) is not True for k in ('live','snapshotKnown','readContextStable')) or
                row.get('hostAckAccepted') is not True or request.get('hostAckAccepted') is not True or
                request.get('tupleCapturedBeforeRequest') is not True or request.get('steamConsumptionProven') is not False or
                row.get('ok') is False or row.get('success') is False or
                any(type(x) is not int or not 0<x<1<<64 for x in
                    (*key[4:8],read,completed,observed,source.get('powerGeneration'),row.get('powerGeneration'),
                     request.get('receiptCapturedSampleSequence'))) or
                not read<=key[6]<=completed<=observed or request['receiptCapturedSampleSequence']!=key[4] or
                not source['powerGeneration']==row['powerGeneration']==key[5]):
            self.excluded['unqualified']+=1
            return
        if command in self.commands:
            self.commands[command]['multiple']=True
        elif len(self.commands)>=4096:
            self.commands.clear()
            self.overflow=True
        else:
            context={k:request[k] for k in ('requestId','targetId','ownerIdentity','configHash','configRevision')
                     if k in request}
            if any(not (type(v) is int and 0<=v<1<<64 or isinstance(v,str) and 0<len(v)<=256)
                   for v in context.values()):
                self.excluded['unqualified']+=1
                return
            ref=dict(member=name,line=line,byteOffset=start,byteLength=len(raw),rawLineSha256=hashlib.sha256(raw).hexdigest())
            # Retain bounded scalar values only, never arbitrary nested payloads.
            from controller_signal_reverse_audit import CONTROL_MAP,nested,control_valid
            controls={}
            for field,_,kind in CONTROL_MAP:
                value=nested(row.get('nativeFinalFrame'),field)
                if control_valid(value,kind):
                    node=controls
                    *path,leaf=field.split('.')
                    for part in path:
                        node=node.setdefault(part,{})
                    node[leaf]=value
            self.commands[command]=dict(native=ref,controls=controls,projection=(key[4],key[5],key[8],key[9]),
                                        completed=completed,wire=key[6],context=context)


def _deck_signal_reports(archive,inventory,op,frames,partial):
    wire=_DeckWireSignals(op)
    native_state=_scan_deck_signals(archive,inventory,'native-detail.log',wire.native)
    omissions=Counter()
    first={}
    def observe(row,name,line,start,raw):
        omission=None
        if row.get('kind')=='host-virtual-signal' and 'sampleOmitted' in row:
            omission=_deck_signal_omission(row,len(raw))
            omissions[omission]+=1
            if omission not in first:
                first[omission]=dict(member=name,line=line,byteOffset=start,byteLength=len(raw),
                                     rawLineSha256=hashlib.sha256(raw).hexdigest())
        if not partial:
            frames.observe(row,name,line,start,raw,omission)
        if native_state=='reviewed':
            wire.observe(row,name,line,start,raw,omission)
    host_state=(_scan_deck_signals(archive,inventory,'input-host-signal.log',observe)
                if (frames.commands and not partial) or (wire.commands and native_state=='reviewed') else 'not-needed')
    result=wire.result(host_state,native_state=='partial')
    if native_state!='reviewed':
        result['state']=native_state
    result.pop('unqualifiedNativeRows')
    result['hostOmissionScanV1']=host_state
    if omissions and host_state=='reviewed':
        result['hostOmissionsV1']=dict(counts=omissions,first=first,
            scope='Retained Host signal rows across all writers and rotations, not restricted to this export '
                  'or Deck. Live-frame denotes a reported join-eligible request only. No sampled arguments, '
                  'completion clock, delivery or loss inferred. Do not sum cumulative window counters.')
    result.update(excluded=wire.excluded,
        scope='Stable live export-writer Neptune Native signals through export start including ties. '
              'Require local ACK, matching Host live signal command, sample, power, persona, profile, wire tick '
              'and ordered clocks. Not common frame rows, full binding, delivery, loss or rate.')
    return frames.result(host_state,partial),result


def _deck_host_receipt(row,kind):
    # A diagnostic copy of Native's local result, not a wire ACK validator.
    from ai_log_reader import common_frame_copies_projection
    if kind=='explicit-failure' or row.get('ok') is False or row.get('success') is False:
        return 'explicit-failure'
    mask=row['source'].get('admittedMask')
    if type(mask) is not int or mask!=0:
        return 'unqualified-mask'
    projection=common_frame_copies_projection(row)
    if projection and projection['state']!='restorable':
        return 'invalid-copy'
    proof=row.get('frameProof',{})
    if not isinstance(proof,dict):
        return 'invalid'
    receipt=proof.get('hostReceipt')
    outcome=row.get('hostSubmission')
    accepted=outcome=='frame-accepted'
    if receipt is None:
        return 'accepted-no-receipt' if accepted else 'no-receipt'
    if not isinstance(receipt,dict):
        return 'invalid'
    copy=(projection or {}).get('restoredFields',{}).get('frameProof',{}).get('hostReceipt')
    sequence=copy if copy is not None else receipt
    if ('sampleSequence' not in proof or 'sampleSequence' not in sequence or any(k not in receipt for k in
            ('epoch','commandSequence','receiptCompletedTick','runId','hostInstanceId','tupleCapturedBeforeRequest',
             'hostAckAccepted','steamConsumptionProven'))):
        return 'incomplete'
    if (any(type(x) is not int or not 0<x<1<<64 for x in (proof['sampleSequence'],sequence['sampleSequence'],
            receipt['epoch'],receipt['commandSequence'],receipt['receiptCompletedTick'])) or
            any(not isinstance(receipt[k],str) or not receipt[k].strip() or len(receipt[k])>128
                for k in ('runId','hostInstanceId')) or receipt['tupleCapturedBeforeRequest'] is not True or
            receipt['steamConsumptionProven'] is not False or type(receipt['hostAckAccepted']) is not bool or
            not isinstance(outcome,str) or not outcome or row.get('steamConsumptionProven',False) is not False):
        return 'invalid'
    if proof['sampleSequence']!=sequence['sampleSequence']:
        return 'sample-conflict'
    if receipt['receiptCompletedTick']>row['observedTick']:
        return 'clock-conflict'
    if accepted!=receipt['hostAckAccepted'] or (accepted and row.get('publicationReason') is not None):
        return 'outcome-conflict'
    if not accepted:
        return 'reported-not-accepted'
    if row.get('hostActive') is not True:
        return 'inactive-host-conflict'
    return 'accepted-copy' if copy is not None else 'accepted-inline'


def _deck_frame_publication(row,kind):
    # The inactive producer can still report a running Host. Never infer a
    # disabled target from hostActive, a missing receipt or a neutral plan.
    if kind=='explicit-failure' or row.get('ok') is False or row.get('success') is False:
        return 'explicit-failure'
    mask=row['source'].get('admittedMask')
    if type(mask) is not int or mask!=0:
        return 'unqualified-mask'
    result=row.get('hostSubmission')
    reason=row.get('publicationReason')
    if 'hostSubmission' not in row and reason is None:
        return 'unreported'
    if any(not isinstance(v,str) or not 0<len(v)<=96 or not v.isascii()
           for v in (result,reason) if v is not None) or result is None:
        return 'invalid'
    if reason=='virtual-target-disabled':
        if result!='publication-suppressed':
            return 'conflict'
        return 'disabled-host-active' if row['hostActive'] else 'disabled-host-inactive'
    if result=='publication-suppressed':
        return 'suppressed-unspecified' if reason is None else 'suppressed-other'
    return 'other'


def _neptune_frame_keys(archive,entries,op,inventory,reads=None,status_partial=False):
    # Reuse the joint replay parser, its 16 MiB per-family bound and writer
    # checks. Keep each rotation separate: repeated rows are not extra reads.
    from ai_log_reader import neptune_frame_omission,neptune_frame_read_key,VIRTUAL_FRAME_FILES,VIRTUAL_EVENT_FILES
    from log_lane_audit import manifest_operation_writer,_ROOT_LOG_ROTATION
    from verify_log_decision_summary import _frame_files,_deck_bus_identity,_frame_reference
    folded=Counter(i.filename.casefold() for i in entries)
    members={}
    states=set()
    started=int(op['startedTickMs'])
    cuts=_neptune_prefix_cuts(inventory,VIRTUAL_FRAME_FILES+VIRTUAL_EVENT_FILES)
    multiplicity=_DeckFrameReads()
    from ai_log_reader import neptune_frame_tail,neptune_frame_capture_clock
    stamp_groups={}
    tails,tail_refs=Counter(),{}
    tail_states=set()
    volumes={}
    publication={}
    receipts={}
    overlap=_DeckSignalOverlap()
    def observe(name,row,kind,line,data,start,end):
        if kind not in ('periodic','state-change','topology-only','recovery-reoffer','explicit-failure'):
            return
        # Count trailing rows separately. Their physical bytes are retained
        # but they cannot qualify a key, omission or pre-export observation.
        identity=_deck_bus_identity(row,(1<<64)-1)
        if not identity:
            return
        tick=identity[1]
        period='before' if tick<started else 'tied' if tick==started else 'after'
        cut=cuts.get(name,0)
        region='matched-prefix' if start<cut else 'outside-prefix'
        groups=volumes.setdefault(name,{})
        group_key=region,period,kind
        if group_key not in groups:
            groups[group_key]=dict(region=region,period=period,kind=kind,rows=0,bytes=0,
                minObservedTick=tick,maxObservedTick=tick,first=_frame_reference(name,line,data,start,end,kind))
        group=groups[group_key]
        group['rows']+=1
        group['bytes']+=end-start
        group['minObservedTick']=min(group['minObservedTick'],tick)
        group['maxObservedTick']=max(group['maxObservedTick'],tick)
        if period=='after':
            return
        for buckets,classify in ((publication,_deck_frame_publication),(receipts,_deck_host_receipt)):
            label=classify(row,kind)
            if name not in buckets:
                buckets[name]=dict(counts=Counter(),firstByState={})
            bucket=buckets[name]
            bucket['counts'][label]+=1
            if label not in bucket['firstByState']:
                bucket['firstByState'][label]=_frame_reference(name,line,data,start,end,kind)
            if label in ('accepted-copy','accepted-inline'):
                overlap.add(row,lambda:_frame_reference(name,line,data,start,end,kind))
                from ai_log_reader import deck_frame_motion_label
                motion=deck_frame_motion_label(row['frameProof'])
                neutral=row.get('semanticNeutral')
                state=('unreported' if 'semanticNeutral' not in row else 'invalid' if type(neutral) is not bool
                       else 'neutral' if neutral else 'nonneutral')
                matrix=bucket.setdefault('acceptedMotionV1',dict(counts={},first={}))
                matrix['counts'].setdefault(motion,Counter())[state]+=1
                first=matrix['first'].setdefault(motion,{})
                if state not in first:
                    first[state]=_frame_reference(name,line,data,start,end,kind)
        source=row['source']
        omission=neptune_frame_omission(row)
        if omission:
            outcome=omission
        elif 'neptuneReadV1' in source:
            outcome='key' if neptune_frame_read_key(row) else 'invalid'
        elif type(source.get('admittedMask')) is int and source['admittedMask']==0:
            outcome='unreported'
        else:
            # A competing stable read must block uniqueness even if its
            # admitted mask excludes it from the ordinary Deck-key inventory.
            mask=source.get('admittedMask')
            outcome='mask-conflict' if type(mask) is int and 0<mask<2**32 else 'invalid'
        tail=neptune_frame_tail(row)
        stamp=neptune_frame_read_key(row) if outcome=='key' else tail
        if isinstance(stamp,tuple):
            relation=neptune_frame_capture_clock(row,stamp)
            category='read-candidate' if outcome=='key' else 'unobserved-tail'
            key=name,region,category,relation
            if key not in stamp_groups:
                stamp_groups[key]=dict(member=name,region=region,category=category,relation=relation,
                    rows=0,first=_frame_reference(name,line,data,start,end,kind))
            stamp_groups[key]['rows']+=1
        if tail is not None:
            label='keyed' if isinstance(tail,tuple) else tail
            tails[label]+=1
            if label not in tail_refs:
                tail_refs[label]=_frame_reference(name,line,data,start,end,kind)
            tail_states.add('reported' if isinstance(tail,tuple) else tail)
        elif omission=='omitted:motion-unobserved':
            # Legacy rows do not establish whether the tick was available.
            tail_states.add('unreported')
        # Keep valid unobserved tuples and bounded failure labels distinct
        # from absence. Never retain malformed values or feed a tail to IMU.
        report=tuple(source['neptuneReadV1']) if outcome=='key' else tail
        multiplicity.frame_ticks[tick%1000]+=1
        multiplicity.add(identity[0],outcome,report,lambda:_frame_reference(name,line,data,start,end,kind))
        if reads is not None and reads.keys:
            reads.frame(identity,row,outcome,lambda:_frame_reference(name,line,data,start,end,kind),tail)
        if not omission and 'neptuneReadV1' not in source and outcome!='unreported':
            return
        bucket=members.setdefault(name,dict(counts=Counter(),firstByState={}))
        bucket['counts'][outcome]+=1
        if outcome not in bucket['firstByState']:
            bucket['firstByState'][outcome]=_frame_reference(name,line,data,start,end,kind)
        states.add('reported' if outcome.startswith('omitted:') else outcome)
    partial=False
    present=False
    budget=[32*1024**2]
    for stem in ('virtual-gamepad','virtual-gamepad-frames'):
        if not any(re.fullmatch(stem+_ROOT_LOG_ROTATION,n,re.ASCII) for n in folded):
            continue
        present=True
        view=_frame_files(archive,folded,manifest_operation_writer(op),budget,stem,None,observe=observe)
        if view and (view['incompleteRead'] or view.get('unexpectedRows')):
            partial=True
    # A valid key needs no omission reason. It must not dilute reason coverage.
    reasons=states-{'key'}
    state=('partial' if partial else 'missing-carrier' if not present else
           'no-eligible-frame' if not states else 'key-only' if not reasons else
           'mixed' if len(reasons)>1 else next(iter(reasons)))
    volume=dict(partial=partial,members={name:dict(matchedPrefixBytes=cuts.get(name,0),
                groups=list(groups.values())) for name,groups in volumes.items()},
                scope='Physical bytes by snapshot kind for stable live export-writer Deck frames. '
                      'Compare observedTick to export start; after is excluded from key coverage. '
                      'Outside prefix is not necessarily new; rotated copies can overlap. Not a rate.')
    if 'previousZipSha256' in inventory:
        volume['previousZipSha256']=inventory['previousZipSha256']
    tail_coverage=('partial' if partial else 'missing-carrier' if not present else
                   'no-eligible-frame' if not tail_states else 'mixed' if len(tail_states)>1 else
                   next(iter(tail_states)))
    frame_overlap,wire_signals=_deck_signal_reports(archive,inventory,op,overlap,partial)
    return dict(state=state,members=members,frameVolumeV1=volume,
                wireSignalsV1=wire_signals,
                hostReceiptV1=dict(partial=partial,members=receipts,
                    signalOverlapV1=frame_overlap,
                    scope='Stable live Deck frame rows through export start, including ties. Accepted means '
                          'consistent same-row Native result and local receipt fields only. Copy restores '
                          'sampleSequence using frameCopiesV1. Motion proof label and semanticNeutral are '
                          'independent: safe-zero does not mean the entire frame is neutral. '
                          'No wire validation, physical activity, motion, '
                          'Steam or game delivery proof. No receipt is unknown. Rows may repeat.'),
                publicationV1=dict(partial=partial,members=publication,
                    scope='Same-row stable live Deck source through export start, including ties. Disabled requires '
                          'zero admitted mask, publication-suppressed and virtual-target-disabled. Host activity '
                          'is independent. Physical rows may repeat. Not a tick-cost join, hardware freshness, '
                          'Host ACK, game delivery or proof of continuous configuration.'),
                tailCoverageV1=tail_coverage,
                **({'captureClockV1':dict(groups=list(stamp_groups.values()),
                    scope='Eligible export-writer frame tuples through export start. Compare both read '
                          'ticks to the same-row capture. A tail is not a motion candidate; time '
                          'agreement does not establish freshness or delivery.')} if stamp_groups and not partial else {}),
                readMultiplicityV1=multiplicity.summary(partial,present),
                **({'unobservedTailV1':dict(rows=tails,firstByState=tail_refs)} if tails and not partial else {}),
                **({'samplingV1':multiplicity.sampling(reads,partial or status_partial,present)} if reads is not None else {}),
                **({'noSampleJoinV1':reads.summary(partial,status_partial,multiplicity,present)} if reads is not None else {}),
                scope='Stable live Deck frame observations through export start. Per member; no Native mirrors. '
                      'Missing reason is unknown, not motion loss. No ACK or game delivery inferred.')


class _PublicationCounters:
    # Count rows, not sums: rotations may overlap and the drains are independent.
    def __init__(self):
        self.counts=Counter()
        self.scopes={}
        self.first={}

    def observe(self,row,locate,point):
        missing=object()
        def field(obj,key):
            return obj.get(key,missing) if isinstance(obj,dict) else missing if obj is missing else None
        n=field(row,'tickCount')
        s=field(field(row,'skipped'),'suppressed')
        r=field(field(field(row,'gpRead'),'bus'),'n')
        if ('kind' in row or 'eventName' in row or row.get('ok') is False or row.get('success') is False or
                any(x is not missing and (type(x) is not int or not 0<=x<1<<64) for x in (n,s,r))):
            relation='invalid'
        elif any(x is missing for x in (n,s,r)):
            relation='missing'
        else:
            relation=('above-ticks' if s>n else 'both-zero' if not n else 'zero-suppressed' if not s
                      else 'equal-positive' if n==s else 'between')
            self.scopes.setdefault(relation,Counter())['positive' if r else 'zero']+=1
        self.counts[relation]+=1
        if relation not in self.first:
            ref=self.first[relation]=locate(*point)
            if relation in self.scopes:
                ref.update(tickCount=str(n),suppressed=str(s),busReadScopes=str(r))

    def result(self,partial):
        return dict(state='partial' if partial else 'reviewed' if self.counts else 'no-tick-rows',
            counts=dict(self.counts),firstByRelation=self.first,
            busReadScopesByRelation={k:dict(v) for k,v in self.scopes.items()},
            scope='Retained exporter tick-cost rows including unkeyed rows; rotations may overlap. '
                  'Compare skipped.suppressed to tickCount, not a per-tick match. Current Native counts '
                  'publication not allowed, not a failed submit. gpRead.bus.n counts scopes, not devices, '
                  'successful reads or delivery. No inference of continuous state or cause.')


class _BusCostPairs:
    """Exact retained exporter ordinals only; never guess from nearest timestamps."""
    def __init__(self):
        self.index={}
        self.publication=_PublicationCounters()
        self.unkeyed=self.invalid=0
        self.overflow=False

    def observe(self,row,locate,point):
        event=row.get('event')
        if event=='input-capture-tick-cost':
            self.publication.observe(row,locate,point)
        if self.overflow:
            return
        if event not in ('input-capture-tick-cost','input-capture-ui-cost'):
            return
        if 'busWindowV1' not in row:
            self.unkeyed+=1
            return
        ordinal=row['busWindowV1']
        if type(ordinal) is not int or not 0<ordinal<1<<64:
            self.invalid+=1
            return
        if ordinal not in self.index and len(self.index)>=4096:
            self.index.clear()
            self.overflow=True
            return
        group=self.index.setdefault(ordinal,{})
        role='tick' if event=='input-capture-tick-cost' else 'ui'
        if role in group:
            if 'duplicate' not in group:
                group['duplicate']=locate(*point)
            return
        duration=row.get('windowMs')
        tick=row.get('domainEncodeTickV1')
        if (type(duration) is not int or not 1000<=duration<1<<63 or
                type(tick) is not int or not 0<=tick<1<<64 or 'kind' in row or 'eventName' in row or
                row.get('ok') is False or row.get('success') is False):
            if 'invalid' not in group:
                group['invalid']=locate(*point)
            return
        group[role]=dict(locate(*point),windowMs=duration,encodeTick=str(tick))

    def result(self,partial,started):
        if self.overflow:
            return dict(state='index-limit',limit=4096)
        counts=Counter()
        first={}
        phases=Counter()
        witnesses={}
        for ordinal,group in self.index.items():
            a,b=group.get('tick'),group.get('ui')
            if 'invalid' in group:
                state='invalid-keyed-row'
            elif 'duplicate' in group:
                state='duplicate-role'
            elif not a or not b:
                state='tick-only' if a else 'ui-only'
            elif a['windowMs']!=b['windowMs']:
                state='duration-conflict'
            elif int(b['encodeTick'])<int(a['encodeTick']):
                state='encode-regression'
            else:
                state='paired'
                lo,hi=int(a['encodeTick']),int(b['encodeTick'])
                phase=('before' if hi<started else 'after' if lo>started else
                       'tied' if lo==hi else 'endsAtStart' if hi==started else
                       'startsAtStart' if lo==started else 'straddles')
                phases[phase]+=1
                if phase not in witnesses:
                    witnesses[phase]=dict(ordinal=str(ordinal),tick=a,ui=b)
            counts[state]+=1
            if state not in first:
                first[state]=dict(ordinal=str(ordinal),**group)
        return dict(state='partial' if partial else 'reviewed' if counts else 'no-keyed-rows',
            **({'encodeBoundaryV1':dict(startedTickMs=str(started),counts=dict(phases),first=witnesses,
                scope='Paired rows only: tick and UI domainEncodeTickV1 relative to export start. '
                      'Not measurement window boundaries, physical writes or CPU attribution.')} if phases else {}),
            counts=dict(counts),firstByState=first,invalidKeys=self.invalid,unkeyedRows=self.unkeyed,
            scope='Retained exporter tick/UI rows only. A pair shares a BUS close, not an atomic sample. '
                  'Single-sided keys do not prove loss. No inference from neighboring or legacy rows.')


def _periodic_writer_rows(path,receipt,observed):
    from measure_log_zip_delta import measure_snapshot
    inventory=receipt['evidenceFilesV1']
    physical=inventory['physicalByMemberV1']
    lanes=_INTAKE_ROLES['periodic']
    ambiguous=inventory['byRole'].get('periodic',{}).get('ambiguous',())
    pairs=_BusCostPairs()
    started=None
    names=[base+s for base in lanes for s in _ROLE_SUFFIXES if base+s in physical and base+s not in observed]
    for start in range(0,len(names),8):
        batch=names[start:start+8]
        snapshot=measure_snapshot(path,batch,bus_cost_pairs=pairs,
                                  neptune_prefix_bytes=_neptune_prefix_cuts(inventory,batch))
        op=snapshot.get('reportedExport') or {}
        if (snapshot['archiveSha256']!=receipt['zipSha256'] or op.get('id')!=receipt['exportOperationId']
                or op.get('writerProcessCreation100ns')!=receipt['writerProcessCreation100ns']):
            return False
        if started is not None and started!=int(op['startedTickMs']):
            return False
        started=int(op['startedTickMs'])
        observed.update((item['member'],item) for item in snapshot['members'])
    families={}
    for base in lanes:
        members={}
        counts=Counter()
        sizes=Counter()
        partial=False
        for suffix in _ROLE_SUFFIXES:
            name=base+suffix
            if name in ambiguous:
                partial=True
                members[name]=dict(state='ambiguous-member')
                continue
            if name not in physical:
                continue
            item=observed[name]
            if item['state']!='measured-retained-member':
                partial=True
                members[name]=dict(state=item['state'])
                continue
            identity=physical[name]
            rows=item['rowsByReportedWriter']
            spans=item['periodicWriterSpansV1']
            if (identity['sha256']!=item['memberSha256'] or identity['bytes']!=item['memberBytes']
                    or identity['lfCount']!=sum(rows.values()) or rows.keys()!=spans.keys()
                    or sum(v['bytes'] for v in spans.values())+item['unterminatedTailBytes']!=identity['bytes']):
                return False
            rejected=sum(n for k,n in item['rowsByParseState'].items() if k!='object')
            unknown=sum(n for k,n in rows.items() if k not in ('export-writer','other-writer','same-pid-other-birth'))
            tail=item['unterminatedTailBytes']
            incomplete=bool(rejected or unknown or tail)
            partial |= incomplete
            counts.update(rows)
            sizes.update({k:v['bytes'] for k,v in spans.items()})
            members[name]=dict(state='partial' if incomplete else 'reviewed',rows=rows,writerSpansV1=spans,
                rejectedOrNonObjectLines=rejected,unterminatedTailBytes=tail)
        state=('partial' if partial else 'no-retained-rows' if not counts else
               'other-writers-only' if not counts['export-writer'] else
               'export-writer-only' if len(counts)==1 else 'mixed-writers')
        families[base]=dict(state=state,rows=dict(counts),bytesByWriterV1=dict(sizes),members=members)
        # One longest verified family prefix per physical member, including
        # active-to-rotation moves. Never treat the remainder as new events.
        if not partial and (cuts:=_neptune_prefix_cuts(inventory,members)):
            matched=Counter()
            for name,cut in cuts.items():
                spans=members[name]['writerSpansV1']
                if sum(v.get('matchedPrefixV1',{}).get('bytes',0) for v in spans.values())!=cut:
                    return False
                matched.update({k:v['matchedPrefixV1']['rows'] for k,v in spans.items() if 'matchedPrefixV1' in v})
            families[base]['matchedPrefixV1']=dict(rows=dict(matched),bytes=sum(cuts.values()),members=len(cuts),
                scope='Complete physical rows inside the longest byte-matched prefix per member. '
                      'Rotations can overlap. Not unique events or proof that other rows are new.')
        if base=='virtual-gamepad-samples.log':
            families[base]['busCostPairsV1']=pairs.result(partial,started)
            families[base]['publicationCountersV1']=pairs.publication.result(partial)
    receipt['periodicRetentionV1']['writerRowsV1']=dict(byMember=families,
        scope='Complete LF rows by schema-1 reported writer PID and birth, not payload subject. '
              'Bytes include delimiters; runs are consecutive rows in a bucket within one member, not sessions. '
              'Rotations can overlap. Not verified lifetimes, distinct samples, delivery or loss.')
    return True


def _neptune_status_intake(path,receipt,previous_cut=None,index=None,*,periodic=None):
    # Optional second pass only on the requested ZIP. Bind it independently
    # so a replaced path cannot attach a different archive's witnesses.
    from measure_log_zip_delta import GYRO_FIELD_MEMBERS, measure_snapshot
    cuts=_neptune_prefix_cuts(receipt['evidenceFilesV1'],GYRO_FIELD_MEMBERS)
    gates=receipt['detailGatesV1']
    queue=(dict(status='writer-bound',gyroStatusDueV1=gates['gyroStatusDueV1'],
                snapshotTickMs=gates['gyroQueueTickV1']) if 'gyroQueueTickV1' in gates else {})
    for field in ('gyroLastGateOffOrdinalV1','gyroDetailDecisionV1','gyroLastDetailQueuedV1','gyroDetailAppendV1'):
        if queue and field in gates:
            queue[field]=gates[field]
    if index is not None:
        index.detail_queue=queue
    snapshot=measure_snapshot(path,GYRO_FIELD_MEMBERS,neptune_prefix_bytes=cuts,
                              gyro_admission_queue=queue,previous_gyro_cut=previous_cut,processor_inputs=index)
    op=snapshot.get('reportedExport') or {}
    if (snapshot['archiveSha256']!=receipt['zipSha256'] or op.get('id')!=receipt['exportOperationId']
            or op.get('writerProcessCreation100ns')!=receipt['writerProcessCreation100ns']):
        return False
    members={}
    partial=False
    for item in snapshot['members']:
        if item['state']=='missing-member':
            continue
        name=item['member']
        if periodic is not None and name.startswith('gyro-motion-samples.log'):
            periodic[name]=item
        if item['state']!='measured-retained-member':
            members[name]=dict(state=item['state'])
            partial=True
            continue
        groups=item['gyroFrequencyV1'].get('neptuneStatusV1',{}).get('groups',[])
        rejected=sum(n for k,n in item['rowsByParseState'].items() if k!='object')
        tail=item['unterminatedTailBytes']
        aliases=[g['aliasStatusV1'] for g in item['gyroFrequencyV1']['groups']
                 if g['reportedWriter']=='export-writer' and 'aliasStatusV1' in g]
        incomplete=bool(rejected or tail or aliases)
        partial |= incomplete
        own=[g for g in groups if g['reportedWriter']=='export-writer']
        members[name]=dict(state='partial' if incomplete else 'reviewed',
            rejectedOrNonObjectLines=rejected,unterminatedTailBytes=tail,
            otherOrUnboundRows=sum(g['rows'] for g in groups if g['reportedWriter']!='export-writer'),
            exportWriterGroups=own,matchedPrefixBytes=cuts.get(name,0),
            gyroLaneVolumeV1=_gyro_lane_volume(item,cuts.get(name,0)),
            exportWriterFieldsV1=item['gyroFrequencyV1'].get('neptuneStatusV1',{}).get('exportWriterFieldsV1',{}))
        if aliases:
            members[name]['exportWriterAliasesV1']=dict(rows=sum(a['rows'] for a in aliases),
                bytes=sum(a['bytes'] for a in aliases),first=min((a['first'] for a in aliases),key=lambda r:r['line']))
        if power:=item['gyroFrequencyV1'].get('sensorPowerStagesV1'):
            members[name]['sensorPowerStagesV1']=power
        if hints:=item['gyroFrequencyV1'].get('windowsDeviceChangeV1'):
            members[name]['windowsDeviceChangeV1']=hints
        if init:=item['gyroFrequencyV1'].get('sensorInitializationV1'):
            members[name]['sensorInitializationV1']=init
        if probes:=item['gyroFrequencyV1'].get('winrtProbeV1'):
            members[name]['winrtProbeV1']=probes
        if retirement:=item['gyroFrequencyV1'].get('sensorRetirementV1'):
            members[name]['sensorRetirementV1']=retirement
        if other:=item['gyroFrequencyV1'].get('otherExportWriterFieldsV1'):
            members[name]['otherExportWriterFieldsV1']=other
        if conflicts:=item['gyroFrequencyV1'].get('exportWriterRouteConflictsV1'):
            members[name]['exportWriterRouteConflictsV1']=conflicts
        if ages:=item['gyroFrequencyV1'].get('windowsReceiptAgesV1'):
            members[name]['windowsReceiptAgesV1']=ages
    sequence={k:snapshot[k] for k in ('gyroStatusAdmissionsV1','gyroAdmissionConflictV1','gyroAdmissionQueueV1')
              if k in snapshot}
    if previous_cut:
        from ai_log_reader import gyro_queue_regression
        current_cut=receipt['zipSha256'],gates.get('gyroQueueTickV1'),gates.get('gyroStatusDueV1')
        if regression:=gyro_queue_regression(previous_cut,current_cut):
            sequence.update(gyroQueueRegressionV1=regression,statusWitnessWithheld=True)
        if conflict:=snapshot.get('gyroPreviousQueueConflictV1'):
            sequence.update(gyroPreviousQueueConflictV1=conflict,statusWitnessWithheld=True)
    admission=sequence.get('gyroStatusAdmissionsV1',{})
    boundary=sequence.get('gyroAdmissionQueueV1',{})
    if admission and (admission['state'] not in ('observed','no-qualified-row-through-start')
                      or any(admission.get('rows',{}).get(k) for k in ('legacy','unqualified','saturated'))
                      or boundary.get('state','compared')!='compared'):
        sequence['statusWitnessWithheld']=True
    # Keep per-row age observations, but never present a clean sequence
    # from one member when another rotation contradicts that ordinal.
    if not partial and not sequence.get('statusWitnessWithheld') and 'gyroAdmissionIntervalsV1' in snapshot:
        sequence['gyroAdmissionIntervalsV1']=snapshot['gyroAdmissionIntervalsV1']
    if not partial and not sequence.get('statusWitnessWithheld') and index is not None:
        if late:=index.late_queue_check(int(op['startedTickMs'])):
            sequence['lateQueueDecisionV1']=late
    if partial or sequence.get('statusWitnessWithheld') or not admission:
        for member in members.values():
            ages=member.get('windowsReceiptAgesV1')
            if ages and ('adjacentProgressV1' in ages or 'longestRepeatedPairV1' in ages):
                ages.pop('adjacentProgressV1',None)
                ages.pop('longestRepeatedPairV1',None)
                ages['progressWithheldV1']=('partial-carrier' if partial else 'admission-unverified')
    receipt['neptuneStatusIntakeV1']=dict(**sequence,state='partial' if partial else 'reviewed' if members else 'not-reported',
        members=members,scope='Complete retained status lines, per member. Writer identity is reported only. '
        'Only processorImuMatchV1 compares retained keys. No live process, event order or delivery inferred.')
    return True


def _menu_writer_coverage(members):
    # Classify physical rows separately from the outcome of a menu request.
    # Never total adjacent rotations; the same bytes can occur in both.
    result={}
    for field in ('shortcutEdgeVolumeV1','steamShortcutV1','screenByWriterV1','menuConnectionChecksV1'):
        prefix='decky-sidebar.log' if field=='menuConnectionChecksV1' else 'native-lifecycle.log'
        selected={n:v for n,v in members.items() if n.startswith(prefix)}
        buckets=set()
        by_member={}
        partial=False
        for name,item in selected.items():
            partial|=(item['state'] not in ('reviewed','empty') and
                      (field=='screenByWriterV1' or 'screenIndexLimitV1' not in item
                       or bool(item['rejectedOrNonObjectLines'] or item['unterminatedTailBytes'])))
            if field not in item:
                continue
            counts=Counter()
            if field=='screenByWriterV1':
                for bucket,view in item[field].items():
                    counts[bucket]+=sum(view['states'].values())
            else:
                for group in item[field]['groups']:
                    counts[group['reportedWriter']]+=group['rows']
            by_member[name]=dict(counts)
            buckets.update(counts)
        coverage=('missing-carrier' if not selected else 'partial' if partial else
                  'empty-carrier' if all(v['state']=='empty' for v in selected.values()) else 'reviewed')
        state=('export-writer-observed' if 'export-writer' in buckets else
               coverage if coverage!='reviewed' else 'no-selected-rows' if not buckets else
               'other-writers-only' if buckets<={'other-writer','same-pid-other-birth'} else 'writer-unresolved')
        result[field]=dict(state=state,coverage=coverage,byMember=by_member)
    return result


class _DeckQueueJoin:
    """One writer's retained OEM receipt claims. No key or mask payloads."""
    def __init__(self,limit=4096):
        self.limit=limit
        self.entries={}
        self.overflow=False
        self.invalid=Counter()

    def observe(self,row,member,line,offset,raw,cut):
        if self.overflow:
            return
        if row.get('status')=='queued' and row.get('reason') in ('state-transition','post-failed-retained'):
            side='queued'
        elif row.get('status')=='refused' and row.get('reason')=='receipt-queue-full':
            side='refused'
        elif row.get('status')=='cancelled' and row.get('reason') in (
                'source-rule-recording-or-exit-cancel','power-range-retired'):
            side='cancelled'
        else:
            return
        seq=row.get('sequence')
        if type(seq) is not int or not 0<seq<1<<64:
            self.invalid[side]+=1
            return
        if seq not in self.entries and len(self.entries)>=self.limit:
            self.entries.clear()
            self.overflow=True
            return
        pair=self.entries.setdefault(seq,{})
        if side in pair:
            pair[side]['occurrences']+=1
            return
        ref=pair[side]=dict(member=member,line=line,byteOffset=offset,byteLength=len(raw),
            rawLineSha256=hashlib.sha256(raw).hexdigest(),region='prefix' if offset<cut else 'outside-prefix',
            occurrences=1,reason=row['reason'])
        for field,bits in [('sourceGeneration',64),('ruleEpoch',32),('capturedAt',64)]:
            v=row.get(field)
            if type(v) is int and 0<=v<1<<bits and (field!='sourceGeneration' or v):
                ref[field]=v
            elif field in row:
                ref['invalidContext']=True
        if 'cancelledReceipts' in row:
            ref['invalidContext']=True
        if side=='cancelled':
            from measure_log_zip_delta import deck_cancel_gate
            ref['cancelGateV1']=deck_cancel_gate(row,row['reason'])
        elif 'oemCancelGateV1' in row:
            ref['invalidContext']=True

    def summary(self,partial):
        result=dict(state='index-limit' if self.overflow else 'partial' if partial else 'reviewed',
                    limit=self.limit,invalidSequenceRows=dict(self.invalid),
                    scope='Export-writer cancellations only. A retained queue record is not proof of dispatch or device input loss.')
        if partial or self.overflow:
            return result
        # The process sequence spans producers. Extrema describe retained
        # Neptune evidence, never a continuous run or device chronology.
        qualified=[seq for seq,pair in self.entries.items()
                   if 'refused' not in pair and (q:=pair.get('queued')) is not None
                   and q['occurrences']==1 and not q.get('invalidContext') and 'sourceGeneration' in q]
        if qualified:
            low,high=min(qualified),max(qualified)
            result['queueRangeV1']=dict(sequences=len(qualified),
                minimum=dict(sequence=low,**self.entries[low]['queued']),
                maximum=dict(sequence=high,**self.entries[high]['queued']))
        groups=result['groups']={}
        for seq,pair in self.entries.items():
            if 'cancelled' not in pair:
                continue
            c,q=pair['cancelled'],pair.get('queued')
            state=('ambiguous' if any(v['occurrences']!=1 for v in pair.values()) else
                   'invalid-context' if any(v.get('invalidContext') for v in pair.values()) else
                   'invalid-context' if c['cancelGateV1']=='invalid-context' else
                   'invalid-gate' if c['cancelGateV1']=='invalid' else
                   'gate-conflict' if c['cancelGateV1']=='conflict' else
                   'refusal-conflict' if 'refused' in pair else
                   'generation-unreported' if 'sourceGeneration' not in c else
                   'no-retained-queue-key' if not q else
                   'generation-unreported' if 'sourceGeneration' not in q else
                   'generation-conflict' if c['sourceGeneration']!=q['sourceGeneration'] else
                   'receipt-conflict' if any(k in q and k in c and q[k]!=c[k] for k in ('ruleEpoch','capturedAt')) else
                   'same-receipt' if all(k in q and k in c for k in ('ruleEpoch','capturedAt')) else 'same-key-only')
            if state not in groups:
                groups[state]=dict(sequences=0,first=dict(sequence=seq,**pair))
            groups[state]['sequences']+=1
            if state!='ambiguous':
                groups[state].setdefault('byGateV1',Counter())[c['cancelGateV1']]+=1
            if state=='no-retained-queue-key':
                where=('no-qualified-queue' if not qualified else 'below-minimum' if seq<low else
                       'above-maximum' if seq>high else 'between-extrema')
                ranges=groups[state].setdefault('vsQueueRangeV1',{})
                if where not in ranges:
                    ranges[where]=dict(sequences=0,first=dict(sequence=seq,cancelled=c))
                ranges[where]['sequences']+=1
        return result


class _MouseWaitingKeys:
    """One archive, canonical lifecycle members, one reported PID and birth."""
    def __init__(self,limit=4096):
        self.limit=limit
        self.publications={}
        self.keys={}
        self.skipped=Counter()
        self.overflow=False
        self.conflict=None

    def observe(self,row,ref,region,state):
        if self.overflow:
            return
        waiting=(row.get('mode')=='auto' and row.get('requestedOn') is True and row.get('on') is False
                 and row.get('reason')=='desktop_exclusive_input_pending' and row.get('desktopInputPending') is True)
        power,seq=row.get('powerGeneration'),ref.get('sequence')
        if type(power) is not int or not 0<power<1<<64 or type(seq) is not int or not 0<seq<1<<64:
            if waiting:
                self.skipped['invalid-policy-key']+=1
            return
        policy=power,seq
        if policy not in self.publications and len(self.publications)>=self.limit:
            self.overflow=True
            self.publications.clear()
            self.keys.clear()
            return
        # Check the publication before filtering waiting rows. Ignore JSON formatting
        # and line endings; keep only a private digest, never free-form field values.
        identity=mouse_publication_digest(row)
        previous,first=self.publications.setdefault(policy,(identity,ref))
        if previous!=identity and self.conflict is None:
            self.conflict=dict(first=first,other=ref)
        if not waiting:
            return
        if 'requestSequence' not in ref:
            self.skipped[state]+=1
            return
        if power!=ref['requestPowerGeneration']:
            self.skipped['different-request-power']+=1
            return
        key=power,ref['requestSequence']
        group=self.keys.setdefault(key,dict(regions=set(),rows=0,stages=Counter(),first=ref))
        group['regions'].add(region)
        group['rows']+=1
        group['stages'][state]+=1
        if group['rows']>1:
            group['last']=ref

    def summary(self,coverage):
        if self.overflow:
            return dict(state='index-limit',limit=self.limit)
        if self.conflict:
            return dict(state='conflicting-publication',witnesses=self.conflict)
        if coverage!='reviewed':
            return dict(state=coverage)
        regions=Counter()
        examples=[]
        for (power,sequence),group in sorted(self.keys.items(),key=lambda item:(-item[1]['rows'],item[0])):
            where='both' if len(group['regions'])==2 else next(iter(group['regions']))
            regions[where]+=1
            if len(examples)<8:
                examples.append(dict(powerGeneration=power,requestSequence=sequence,region=where,
                                     **{k:v for k,v in group.items() if k!='regions'}))
        return dict(state='reviewed',distinctRequestKeys=len(self.keys),keysByRegion=regions,
                    excludedPhysicalRows=self.skipped,examples=examples,
                    scope='Auto pending only. Distinct reported request keys, not attempts or input events. '
                          'Example rows and stages count physical copies; endpoints follow scan order, not time.')


class _MouseStopCopies:
    """Compare only the terminal owner receipt, never the many deferred work rows."""
    def __init__(self,limit=512):
        self.limit=limit
        self.owners={}
        self.overflow=False
        self.unkeyed=0

    def observe(self,row,ref,region,outcome):
        owner=row.get('owner')
        if type(owner) is not int or not 0<owner<1<<64 or owner&3!=1:
            self.unkeyed+=1
            return
        if self.overflow:
            return
        if owner not in self.owners and len(self.owners)>=self.limit:
            self.owners.clear()
            self.overflow=True
            return
        pair=self.owners.setdefault(owner,{})
        domain=ref['member'].startswith('virtual-gamepad.log')
        lane='virtual' if domain else 'detail'
        if lane in pair:
            pair[lane]['occurrences']+=1
            return
        item=pair[lane]=dict(ref,region=region,occurrences=1)
        power=row.get('powerGeneration')
        if type(power) is int and 0<power<1<<64:
            item['powerGeneration']=power
        if (outcome=='unqualified-handoff' or (domain and
                (type(row.get('pid')) is not int or row['pid']!=row.get('writerPid')))):
            item['invalid']=True

    def summary(self,lanes):
        result=dict(unkeyedRows=self.unkeyed,
            scope='Export writer only. Equal selected fields are not proof of the same physical event or execution.')
        if self.overflow:
            return dict(result,state='index-limit',limit=self.limit)
        coverage={lanes['detail'],lanes['virtual-events']}
        if 'partial' in coverage or 'missing-carrier' in coverage:
            return dict(result,state='partial' if 'partial' in coverage else 'missing-carrier')
        groups={}
        for owner,pair in self.owners.items():
            a,b=pair.get('detail'),pair.get('virtual')
            if any(v['occurrences']!=1 for v in pair.values()):
                state='ambiguous-copies'
            elif any(v.get('invalid') for v in pair.values()):
                state='invalid-receipt'
            elif not a or not b:
                state='detail-only' if a else 'virtual-only'
            elif 'powerGeneration' not in a or 'powerGeneration' not in b:
                state='unverified-power'
            elif a['powerGeneration']!=b['powerGeneration']:
                state='different-power'
            elif a['replayed']!=b['replayed']:
                state='different-replay-count'
            else:
                state='same-reported-fields'
            group=groups.setdefault(state,dict(owners=0,first=dict(owner=owner,**pair)))
            group['owners']+=1
        return dict(result,state='reviewed',groups=groups)


def _fps_cache_packet(snapshot):
    evidence=snapshot.get('frameEvidenceV1')
    if not isinstance(evidence,dict):
        return None
    packet=evidence.get('packet')
    size=snapshot['fpsBytes']
    if packet=='not-present' and not size:
        if set(evidence)-{'packet','presented','displayed'}:
            return None
        if len(evidence)>1 and (snapshot.get('available') is not True or snapshot.get('fpsActive') is not True):
            return None
        for key in ('presented','displayed'):
            if key in evidence and evidence[key] not in ('no-game','producer-unavailable','no-accepted-row',
                    'foreign-target','target-unconfirmed','matched-zero','below-display-minimum','matched-positive'):
                return None
        return dict(evidence)
    if not size:
        return None
    if size>65536 or packet=='not-a-json-object':
        expected='byte-limit' if size>65536 else 'not-a-json-object'
        return dict(packet=expected) if evidence=={'packet':expected} else None
    if packet!='parsed' or set(evidence)!={'packet','avg','low'}:
        return None
    out=dict(packet=packet)
    for key,sources in (
            ('avg',('hwinfo-presented','hwinfo-displayed','hwinfo-lossless-presented','hwinfo-lossless-displayed',
                    'pm-displayed','pm-lossless-displayed','pm-lossless-presented','pm-kernel-submit','unknown')),
            ('low',('hwinfo-presented-1percent-low','hwinfo-displayed-1percent-low','pm-display-low','pm-lossless-low','unknown'))):
        field=evidence[key]
        if (not isinstance(field,dict) or set(field)!={'source','hasValue','window'} or
                field['source'] not in sources or type(field['hasValue']) is not bool or
                field['window'] not in ('unknown','future','expired','within')):
            return None
        out[key]=dict(field)
    return out


def _fps_cache_intake(archive,inventory,availability):
    from ai_log_reader import evidence_json_loads
    from log_lane_audit import MONITOR_EXPORT_STATE,MONITOR_EXPORT_PARSE_BYTES,monitor_fps_export_evidence
    name=MONITOR_EXPORT_STATE
    role=inventory['byRole'].get('snapshot',{})
    if name in role.get('ambiguous',()):
        return dict(state='ambiguous-member')
    meta=inventory['physicalByMemberV1'].get(name)
    if not meta:
        return dict(state='empty-member' if name in role.get('empty',()) else 'missing-member')
    ref=dict(member=name,memberSha256=meta['sha256'],memberBytes=meta['bytes'])
    files=availability.get('files')
    slots=[v for v in files if isinstance(v,dict) and isinstance(v.get('name'),str)
           and v['name'].casefold()==name] if isinstance(files,list) else []
    if len(slots)!=1 or slots[0]['name']!=name or slots[0].get('present') is not True:
        return dict(ref,state='availability-unverified')
    if meta['bytes']>MONITOR_EXPORT_PARSE_BYTES:
        return dict(ref,state='byte-limit')
    raw=archive.read(name)
    if len(raw)!=meta['bytes'] or hashlib.sha256(raw).hexdigest()!=meta['sha256']:
        return dict(ref,state='identity-conflict')
    try:
        summary=evidence_json_loads(raw.decode('utf-8-sig'))
    except (ValueError,RecursionError,OverflowError):
        return dict(ref,state='invalid-json')
    if not isinstance(summary,dict):
        return dict(ref,state='unverified-summary')
    if summary.get('summaryOmitted') is True:
        return dict(ref,state='summary-omitted')
    if 'summaryOmitted' in summary:
        return dict(ref,state='unverified-summary')
    view=monitor_fps_export_evidence(summary)
    view.update(ref)
    if view['state']=='unverified-summary':
        return view
    snapshot=summary['snapshot']
    if type(snapshot.get('fpsBytes')) is int and snapshot['fpsBytes']>=1<<64:
        view['state']='presence-unverified'
    now,at=summary.get('observedAtMs'),snapshot.get('collectedAt')
    if 'reportedCacheAgeMs' in view and not (type(now) is int and type(at) is int and
            0<at<=now<1<<63 and now-at==view['reportedCacheAgeMs']):
        del view['reportedCacheAgeMs']
        view['cacheAgeState']='unverified'
    if view['state'] in ('payload-present','payload-absent'):
        frame=_fps_cache_packet(snapshot)
        if frame:
            view.update(packetState=frame['packet'],frameEvidenceV1=frame)
        else:
            view['packetState']='invalid-context' if 'frameEvidenceV1' in snapshot else 'unreported'
    return view


class _GateOrdinalIndex:
    """Only retain the at most 64 positions described by a verified clock."""
    def __init__(self,timeline):
        self.rows={}
        self.unkeyed=self.invalid=self.outside=0
        self.runtime_counts=Counter()
        self.runtime_first={}
        clock=timeline.get('observationClockV1',{})
        observed=timeline.get('sourcesV1',())
        self.expected={}
        if clock.get('state')=='reported' and observed:
            self.expected={clock['trimmedObservations']+i:edge for i,edge in enumerate(observed,1)}

    def observe_runtime(self,row,locate,point):
        label='unqualified'
        state,reason=row.get('state'),row.get('reason')
        if ('kind' not in row and 'eventName' not in row and
                row.get('virtualOutputAdmitted') is False and row.get('sensorReady') is False):
            if (state=='native-oem-only' and row.get('source')=='existing-capability-bound-consumers' and
                    row.get('actionExecutionProven') is False and row.get('defaultActionSuppressionVerified') is False):
                if reason=='virtual-and-motion-not-requested':
                    label='not-requested'
                elif reason=='optional-runtime-unavailable':
                    label='optional-runtime-unavailable'
            elif state=='optional-sensor-unavailable':
                if reason=='sensor STA unavailable or quarantined':
                    label='sensor-unavailable'
                elif reason=='sensor STA start request did not complete':
                    label='sensor-start-incomplete'
        self.runtime_counts[label]+=1
        if label not in self.runtime_first:
            self.runtime_first[label]=locate(*point)

    def observe(self,row,stage,locate,point):
        if 'gateOrdinalV1' not in row:
            self.unkeyed+=1
            return
        ordinal=row['gateOrdinalV1']
        if type(ordinal) is not int or not 0<ordinal<1<<64:
            self.invalid+=1
            return
        if not self.expected:
            return
        edge=self.expected.get(ordinal)
        if not edge:
            self.outside+=1
            return
        if ordinal in self.rows:
            self.rows[ordinal][0]='duplicate'
            return
        source=row.get('source')
        if stage!='gate-'+edge['value']:
            state='domain-conflict'
        elif not isinstance(source,str) or source not in _GATE_ORIGINS or edge['origin']=='other':
            state='source-unverified'
        elif _GATE_ORIGINS[source]!=edge['origin']:
            state='source-conflict'
        else:
            state='matched'
        self.rows[ordinal]=[state,dict(locate(*point),ordinal=str(ordinal),manifestLine=edge['line'],
                                       period=edge['period'],value=edge['value'],origin=edge['origin'])]

    def summary(self,coverage):
        state=(coverage if coverage!='reviewed' else 'clock-unverified' if not self.expected else
               'reviewed' if self.rows or self.outside else 'no-keyed-rows')
        counts=Counter()
        first={}
        if state=='reviewed':
            for ordinal,(label,ref) in sorted(self.rows.items()):
                counts[label]+=1
                first.setdefault(label,ref)
        return dict(state=state,counts=counts,first=first,invalidKeys=self.invalid,
                    unkeyedRows=self.unkeyed,outsideTimeline=self.outside,
                    scope='Same export writer and birth only. Retained one-based timeline position plus '
                          'trimmed count, exact known source and dual gate values. No ordering by file or '
                          'wall clock, no inference of loss, manual action or saved state.')


class _ResidentUpdateWriters:
    """A previous process may own every retained attempt. Never reassign it."""
    def __init__(self):
        self.writers={}
        self.rows=Counter()
        self.omitted=0

    def writer(self,row,relation):
        self.rows[relation]+=1
        if relation not in ('export-writer','same-pid-other-birth','other-writer'):
            return
        key=row['pid'],row['writerProcessCreation100ns']
        if key not in self.writers:
            if relation!='export-writer' and sum(w['relation']!='export-writer' for w in self.writers.values())>=8:
                self.omitted+=1
                return
            self.writers[key]=dict(relation=relation,**self.new_writer())
        return self.writers[key]


class _UpdateManifestWriters(_ResidentUpdateWriters):
    @staticmethod
    def new_writer():
        return dict(requests={},invalidRows=0,omittedRows=0)

    def observe(self,row,relation,name,line,offset,raw):
        from verify_log_decision_summary import _manifest_attempt
        writer=self.writer(row,relation)
        if writer is None:
            return
        if 'kind' in row or 'eventName' in row:
            writer['invalidRows']+=1
            return
        _manifest_attempt(writer,row,name,line,offset,raw)

    def summary(self,state):
        from verify_log_decision_summary import _manifest_pairs
        writers=[]
        for (pid,birth),writer in self.writers.items():
            requests=[writer['requests'][n] for n in sorted(writer['requests'])]
            for request in requests:
                _manifest_pairs(request,partial=state!='reviewed')
            writers.append(dict(pid=pid,writerProcessCreation100ns=birth,relation=writer['relation'],
                requests=requests,invalidRows=writer['invalidRows'],omittedRequestRows=writer['omittedRows']))
        return dict(state=state,rowsByWriter=self.rows,writers=writers,omittedRows=self.omitted,
            scope='Resident manifest requests per PID and birth. Export writer and first eight other writers, '
                  'lowest 8 and highest 24 valid request IDs each. Attempt zero is admission only. '
                  'Elapsed delta is not network latency. Never join request numbers to transfer runs. '
                  'Manifest acceptance does not prove package download, verification or installation.')


class _UpdateWriterRuns(_ResidentUpdateWriters):
    def __init__(self):
        super().__init__()
        self.manifests=_UpdateManifestWriters()

    @staticmethod
    def new_writer():
        return dict(index=dict(runs={},omittedRows=0),
            view=dict(attemptRows=0,endRows=0,invalidRows=0,nonzeroOffsetRows=0,routeProxyRows=Counter(),
                      outcomes=Counter(),runBindingRowsV1=Counter(),examples=[],omittedExamples=0))

    def observe(self,row,relation,name,line,offset,raw):
        from verify_log_decision_summary import _transfer_observation,_transfer_run_row
        writer=self.writer(row,relation)
        if writer is None:
            return
        view=writer['view']
        if 'eventName' in row or 'kind' in row:
            view['invalidRows']+=1
            item=None
        else:
            item=_transfer_observation(view,row,name,line,offset,raw)
        run=row.get('transferRunV1')
        if type(run) is int and 0<run<2**53:
            _transfer_run_row(writer['index'],run,item)

    def summary(self,state):
        from verify_log_decision_summary import _transfer_run_summary
        writers=[]
        for (pid,birth),writer in self.writers.items():
            view=writer['view']
            summary=_transfer_run_summary(writer['index'],partial=state!='reviewed')
            writers.append(dict(pid=pid,writerProcessCreation100ns=birth,relation=writer['relation'],
                rowsByBinding=view['runBindingRowsV1'],invalidRows=view['invalidRows'],
                outcomes=view['outcomes'],runs=summary['runs'],omittedRunRows=summary['omittedRows']))
        return dict(state=state,rowsByWriter=self.rows,writers=writers,omittedRows=self.omitted,
            scope='LF-complete resident update-transfer rows only. Export writer plus first eight other '
                  'PID/birth pairs in scan order. Highest 16 positive runs per writer and 8 attempts per run. '
                  'No chronological ordering of writers. Attempts are not HTTP counts, proxy switches are '
                  'not proof of a retry, and package verification is not installation.')


def _bus_rate_exclusion(group):
    if not group['expectedLane']:
        return 'wrong-lane'
    if group['region']!='outside-prefix':
        return 'prefix'
    if group['reportedWriter']!='export-writer':
        return group['reportedWriter']
    return None


def _bus_rate_lanes(carriers):
    lanes={}
    for lane in ('resident','detail'):
        states=set()
        events={}
        references={}
        interruptions={}
        excluded=Counter()
        for member in carriers.values():
            if member['lane']!=lane:
                continue
            states.add(member['state'])
            for group in member.get('busRateRowsV1',()):
                reason=_bus_rate_exclusion(group)
                if reason is not None:
                    excluded[reason]+=group['rows']
                else:
                    event=group['event']
                    events.setdefault(event,Counter())[group['tickVsExportStart']]+=group['rows']
                    if markers:=group.get('interruptionEvidenceV1'):
                        interruptions.setdefault(event,Counter()).update(markers['counts'])
                    for source,checks in group.get('referenceByLowTickV1',{}).items():
                        references.setdefault(event,{}).setdefault(source,Counter()).update(checks)
        carrier=('missing-carrier' if not states else 'partial' if states-{'reviewed','empty'}
                 else 'reviewed' if 'reviewed' in states else 'empty')
        lanes[lane]=dict(carrier=carrier,events={k:dict(v) for k,v in events.items()},excluded=dict(excluded))
        if interruptions:
            lanes[lane]['interruptionByEventV1']={event:dict(v) for event,v in interruptions.items()}
        if references:
            lanes[lane]['referenceByEventV1']={event:{s:dict(v) for s,v in sources.items()}
                                               for event,sources in references.items()}
    return lanes


def _bus_start_interval(carriers,previous,current):
    events={}
    for member in carriers.values():
        for group in member.get('busRateRowsV1',()):
            if not group['expectedLane'] or group['reportedWriter']!='export-writer':
                continue
            counts=events.setdefault(group['event'],{}).setdefault(group['region'],Counter())
            period=group['tickVsExportStart']
            if period=='before':
                counts.update(group.get('beforeCurrentStartV1',{'unclassified':group['rows']}))
            else:
                counts['current-tied' if period=='tied' else period]+=group['rows']
    return dict(elapsedMs=current-previous,
                events={key:{region:dict(c) for region,c in groups.items()} for key,groups in events.items()},
                scope='Current archive retained complete exporter BUS rows only, by byte region. '
                      'Between excludes both export starts. Prefix rows can be between; outside-prefix '
                      'does not prove novelty. No continuity, unique windows or device rate inferred.')


def _lifecycle_intake(path,receipt,*,menu,deck,edge_index=None,mouse=False,fps=False,update=False,gate=False,
                      previous_bus_start=None):
    from measure_log_zip_delta import measure_snapshot,DECKY_FIELD_MEMBERS
    native=tuple('native-lifecycle.log'+s for s in _ROLE_SUFFIXES)
    mouse_detail=tuple('native-detail.log'+s for s in _ROLE_SUFFIXES) if mouse or gate else ()
    mouse_virtual=tuple('virtual-gamepad.log'+s for s in _ROLE_SUFFIXES) if mouse else ()
    names=native+(DECKY_FIELD_MEMBERS if menu else ())
    resident=receipt['evidenceFilesV1']['byRole'].get('resident',{})
    if not gate and not update and not fps and not menu and not mouse and not any(n in native for files in resident.values() for n in files):
        if deck:
            receipt['neptuneSourceIntakeV1']=dict(state='missing-carrier',writerCoverageV1='missing-carrier',
                                                  cancelGateCoverageV1='missing-carrier',members={})
        return True
    cuts=_neptune_prefix_cuts(receipt['evidenceFilesV1'],native+mouse_detail+mouse_virtual) if mouse or gate or deck or edge_index is not None else {}
    oem=_DeckQueueJoin() if deck else None
    stops=_MouseStopCopies() if mouse else None
    requests=_MouseWaitingKeys() if mouse else None
    transfers=_UpdateWriterRuns() if update else None
    gate_index=_GateOrdinalIndex(receipt['detailGatesV1']['virtualTimeline']) if gate else None
    snapshot=measure_snapshot(path,names,neptune_prefix_bytes=cuts,edge_index=edge_index,oem_index=oem,
                              mouse_requests=requests,update_index=transfers,gate_index=gate_index,previous_bus_start=previous_bus_start)
    op=snapshot.get('reportedExport') or {}
    if (snapshot['archiveSha256']!=receipt['zipSha256'] or op.get('id')!=receipt['exportOperationId']
            or op.get('writerProcessCreation100ns')!=receipt['writerProcessCreation100ns']):
        return False
    members={}
    partial=False
    detail_scan=None
    for item in snapshot['members']:
        if item['state']=='missing-member':
            continue
        if item['state']!='measured-retained-member':
            members[item['member']]=dict(state='ambiguous' if item['state']=='ambiguous-member' else item['state'])
            partial=True
            continue
        rejected=sum(n for k,n in item['rowsByParseState'].items() if k!='object')
        tail=item['unterminatedTailBytes']
        incomplete=bool(rejected or tail or 'screenIndexLimitV1' in item)
        partial|=incomplete
        view=members[item['member']]=dict(state='partial' if incomplete else 'empty' if not item['memberBytes'] else 'reviewed',
            rejectedOrNonObjectLines=rejected,unterminatedTailBytes=tail,memberSha256=item['memberSha256'])
        for field in ('shortcutEdgeVolumeV1','steamShortcutV1','screenByWriterV1','screenIndexLimitV1'):
            if field in item:
                view[field]=item[field]
        if checks:=item.get('deckyModeReadVolumeV1',{}).get('menuConnectionChecksV1'):
            view['menuConnectionChecksV1']=checks
    if update or gate:
        retained=[members[n] for n in native if n in members]
        incomplete=any('memberSha256' not in m or m['rejectedOrNonObjectLines'] or m['unterminatedTailBytes']
                       for m in retained)
        state=('missing-carrier' if not retained else 'partial' if incomplete else
               'empty' if all(m['state']=='empty' for m in retained) else 'reviewed')
        if update:
            receipt['updateTransfersV1']=transfers.summary(state)
            receipt['updateManifestsV1']=transfers.manifests.summary(state)
        if gate:
            timeline=receipt['detailGatesV1']['virtualTimeline']
            stages=set()
            carriers={}
            for item in snapshot['members']:
                name=item['member']
                if name not in native or name not in members:
                    continue
                current={}
                counts=Counter()
                for group in item.get('eventWriterVolumeV1',()):
                    if group['event']!='domain-log-gate':
                        continue
                    counts[group['reportedWriter']]+=group['rows']
                    if group['reportedWriter']=='export-writer':
                        stages.add(group['stage'])
                        current[group['stage']]={k:group[k] for k in ('rows','bytes','example')}
                carriers[name]=dict(rowsByWriter=counts,exportWriter=current)
            states={}
            for bit,key in (('on','observedOn'),('off','observedOff')):
                resident_seen='gate-'+bit in stages
                states[bit]=(state if state!='reviewed' else
                    'timeline-unverified' if timeline['state']!='reported' else
                    'both' if resident_seen and timeline[key] else 'resident-only' if resident_seen else
                    'timeline-only' if timeline[key] else 'not-observed')
            receipt['gateResidentV1']=dict(state=state,states=states,members=carriers,
                ordinalBindingV1=gate_index.summary(state),
                scope='Presence by value only, not matched events. Resident requires same PID and birth '
                      'and agreement of enabled, virtual and gyro. No inference of order, user action, '
                      'persistence or loss from missing or rotated copies.')
            if state=='reviewed' and gate_index.runtime_counts:
                receipt['gateResidentV1']['oemRuntimeV1']=dict(counts=gate_index.runtime_counts,
                    first=gate_index.runtime_first,
                    scope='Same PID and birth. Physical declarations including rotations, not unique transitions. '
                          'Not-requested refers to virtual target and motion, not logging. No interval, '
                          'link to a switch attempt, device failure or cause of missing samples inferred.')
    if fps:
        carriers={}
        for item in snapshot['members']:
            name=item['member']
            if name not in native or name not in members:
                continue
            view=members[name]
            carrier={k:view[k] for k in ('state','rejectedOrNonObjectLines','unterminatedTailBytes','memberSha256') if k in view}
            if item['state']=='measured-retained-member':
                if not (carrier['rejectedOrNonObjectLines'] or carrier['unterminatedTailBytes']):
                    carrier['state']='reviewed' if item['memberBytes'] else 'empty'
                carrier.update(item.get('fpsRefocusV1',dict(rowsByWriter={},exportWriterStatuses={})))
            carriers[name]=carrier
        states={v['state'] for v in carriers.values()}
        receipt['fpsRefocusV1']=dict(state='missing-carrier' if not states else
            'partial' if states-{'reviewed','empty'} else 'reviewed' if 'reviewed' in states else 'empty',
            members=carriers,scope='Retained resident monitor-fps-refocus notices only. Status by export writer '
                'PID and birth. First and last are member order, not chronology. No poll count, current FPS, '
                'HUD visibility, recovery success or cross-rotation total inferred.')
    if deck or edge_index is not None:
        sources={}
        for item in snapshot['members']:
            name=item['member']
            if name not in native or name not in members:
                continue
            source=sources[name]={k:v for k,v in members[name].items() if k in
                ('state','rejectedOrNonObjectLines','unterminatedTailBytes','memberSha256')}
            if item['state']=='measured-retained-member':
                if source['state']=='partial' and not (source['rejectedOrNonObjectLines'] or source['unterminatedTailBytes']):
                    source['state']='reviewed'
                source['groups']=item.get('neptuneSourceReadsV1',[])
                if 'neptuneCancellationsV1' in item:
                    source['neptuneCancellationsV1']=item['neptuneCancellationsV1']
                source['matchedPrefixBytes']=cuts.get(name,0)
        state=('missing-carrier' if not sources else
               'partial' if any(v['state'] not in ('reviewed','empty') for v in sources.values()) else
               'empty-carrier' if all(v['state']=='empty' for v in sources.values()) else 'reviewed')
        if edge_index is not None:
            edge_index.resident_state=state
    if deck:
        # A change in motion observation does not imply a change in schema.
        statuses={'motion-observed':'reported','no-motion-observed':'reported','legacy':'absent',
                  'invalid-read':'invalid','invalid-envelope':'invalid-envelope'}
        observed={statuses[g['readState']] for source in sources.values() for g in source.get('groups',())
                  if g['reportedWriter']=='export-writer'}
        coverage=(state if state!='reviewed' else 'no-writer-admission' if not observed else
                  'mixed' if len(observed)>1 else next(iter(observed)))
        gate_states=set()
        for member in sources.values():
            for group in member.get('neptuneCancellationsV1',()):
                if group['reportedWriter']!='export-writer':
                    continue
                gate=group['cancelGateV1']
                if group['cancellationState']=='invalid-receipt':
                    gate_states.add('invalid-receipt')
                elif gate!='not-applicable':
                    gate_states.add('absent' if gate=='unreported' else gate if gate in
                                    ('invalid','invalid-context','conflict') else 'reported')
        gate_coverage=(state if state!='reviewed' else 'no-writer-receipt-cancellation' if not gate_states
                       else 'mixed' if len(gate_states)>1 else next(iter(gate_states)))
        receipt['neptuneSourceIntakeV1']=dict(state=state,members=sources,writerCoverageV1=coverage,
            cancelGateCoverageV1=gate_coverage,
            scope='Retained lifecycle rows by writer, member and matched prefix region. Outside-prefix does not prove novelty, snapshot publication or output.')
        if oem.overflow or oem.invalid['cancelled'] or any('cancelled' in pair for pair in oem.entries.values()):
            detail=tuple('native-detail.log'+s for s in _ROLE_SUFFIXES)
            inventory=receipt['evidenceFilesV1']
            present=any(n in detail for files in inventory['byRole'].get('detail',{}).values() for n in files)
            damaged=state=='partial'
            # A missing carrier, an empty one and a skipped scan establish
            # different limits. The export switch is not the enqueue switch.
            gate=receipt['detailGatesV1']['virtual']
            detail_state=('missing-carrier' if not present else 'not-scanned')
            detail_members={}
            if present and not damaged and not oem.overflow:
                boundaries=_neptune_prefix_cuts(inventory,detail)
                scan=detail_scan=measure_snapshot(path,detail,neptune_prefix_bytes=boundaries,oem_index=oem,mouse_stops=stops,
                                                  previous_bus_start=previous_bus_start)
                if scan['archiveSha256']!=snapshot['archiveSha256'] or scan.get('reportedExport')!=op:
                    return False
                for m in scan['members']:
                    if m['member'] not in detail or m['state']=='missing-member':
                        continue
                    name=m['member']
                    if m['state']!='measured-retained-member':
                        detail_members[name]=dict(state=m['state'])
                        damaged=True
                        continue
                    rejected=sum(v for k,v in m['rowsByParseState'].items() if k!='object')
                    tail=m['unterminatedTailBytes']
                    damaged|=bool(rejected or tail)
                    detail_members[name]=dict(state='partial' if rejected or tail else
                        'empty' if not m['memberBytes'] else 'reviewed',matchedPrefixBytes=boundaries.get(name,0),
                        bytes=m['memberBytes'],rejectedOrNonObjectLines=rejected,unterminatedTailBytes=tail)
                damaged|=not detail_members
                detail_state=('partial' if damaged else 'empty-carrier' if
                              all(v['state']=='empty' for v in detail_members.values()) else 'reviewed')
            receipt['neptuneSourceIntakeV1']['oemQueueJoinV1']=dict(oem.summary(damaged),detailListed=present,
                detailCoverageV1=dict(state=detail_state,members=detail_members,
                    exportGate=gate['manifest'] if gate['comparison']=='agrees' else gate['comparison'],
                    scope='Export-time detail gate only. Not gate history at enqueue, dispatch or proof of loss.'))
    if mouse:
        # Keep the eight-member budget and reuse an already bound OEM
        # detail scan. Mouse inspection must never add OEM observations.
        extra=mouse_virtual if detail_scan is not None else mouse_detail+mouse_virtual
        scan=measure_snapshot(path,extra,neptune_prefix_bytes=cuts,mouse_stops=stops,previous_bus_start=previous_bus_start)
        if scan['archiveSha256']!=snapshot['archiveSha256'] or scan.get('reportedExport')!=op:
            return False
        mouse_members={}
        mouse_scans=snapshot['members']+scan['members']+(detail_scan['members'] if detail_scan else [])
        if detail_scan is None:
            detail_scan=scan
        for item in mouse_scans:
            if item['state']=='missing-member':
                continue
            name=item['member']
            if name in native+mouse_detail+mouse_virtual:
                lane='resident' if name in native else 'detail' if name in mouse_detail else 'virtual-events'
                entry=mouse_members[name]=dict(lane=lane,state=item['state'])
                if item['state']=='measured-retained-member':
                    bad=sum(n for k,n in item['rowsByParseState'].items() if k!='object')
                    tail=item['unterminatedTailBytes']
                    entry.update(state='partial' if bad or tail else 'reviewed' if item['memberBytes'] else 'empty',
                                 matchedPrefixBytes=cuts.get(name,0),rejectedOrNonObjectLines=bad,
                                 unterminatedTailBytes=tail,groups=item.get('mouseContextVolumeV1',[]))
                    if lifecycle:=item.get('mouseLifecycleVolumeV1'):
                        entry['lifecycleV1']=lifecycle
                    if commands:=item.get('mouseCommandVolumeV1'):
                        entry['commandStagesV1']=commands
                    if clock:=item.get('mouseWallClockV1'):
                        entry['wallClockV1']=clock
        lanes={}
        for lane in ('resident','detail','virtual-events'):
            states={v['state'] for v in mouse_members.values() if v['lane']==lane}
            lanes[lane]=('missing-carrier' if not states else 'partial' if states-{'reviewed','empty'}
                         else 'reviewed' if 'reviewed' in states else 'empty')
        receipt['mouseModeIntakeV1']=dict(lanes=lanes,members=mouse_members,
            autoWaitingKeysV1=requests.summary(lanes['resident']),
            stopCopiesV1=stops.summary(lanes),
            scope='Complete physical rows per member. Virtual handoff copies may overlap Native detail. '
                  'Requeued work is not execution. Cache is not fresh readback. '
                  'policyReceiptsV1 counts same-writer resident policy tuples only. backendAgrees requires '
                  'fresh matching YMCC backend-state and ymccOn, not physical device ownership or delivery. '
                  'No cursor delivery, game input or cross-member total inferred.')
    if gate_index is not None:
        # Reuse the OEM or mouse detail scan, never add virtual mirrors.
        # The deck branch also uses 'gate' for its own local verdict.
        detail_members=detail_scan['members'] if detail_scan else []
        if detail_scan is None:
            listed=receipt['evidenceFilesV1']['byRole'].get('detail',{})
            if any(n in mouse_detail for files in listed.values() for n in files):
                frames=measure_snapshot(path,mouse_detail,neptune_prefix_bytes=cuts,previous_bus_start=previous_bus_start)
                if frames['archiveSha256']!=snapshot['archiveSha256'] or frames.get('reportedExport')!=op:
                    return False
                detail_members=frames['members']
        carriers={}
        for item in snapshot['members']+detail_members:
            name=item['member']
            if name not in native+mouse_detail or item['state']=='missing-member':
                continue
            lane='resident' if name in native else 'detail'
            entry=carriers[name]=dict(lane=lane,state=item['state'])
            if item['state']=='measured-retained-member':
                bad=sum(n for k,n in item['rowsByParseState'].items() if k!='object')
                tail=item['unterminatedTailBytes']
                entry.update(state='partial' if bad or tail else 'reviewed' if item['memberBytes'] else 'empty',
                    rejectedOrNonObjectLines=bad,unterminatedTailBytes=tail,matchedPrefixBytes=cuts.get(name,0),
                    memberSha256=item['memberSha256'],groups=item.get('nativeFrameVolumeV1',{}).get('groups',[]))
                if bus_rates:=item.get('nativeBusRateVolumeV1'):
                    entry['busRateRowsV1']=bus_rates
                if guide_reads:=item.get('win5GuideReadVolumeV1'):
                    entry['guideReadsV1']=guide_reads
                if edges:=item.get('nativeFrameVolumeV1',{}).get('deckSourceEdgesV1'):
                    entry['deckSourceEdgesV1']=edges
        previous=receipt['evidenceFilesV1'].get('previousZipSha256')
        receipt['nativeFrameIntakeV1']=dict(members=carriers,busRateLanesV1=_bus_rate_lanes(carriers),
            **({'previousZipSha256':previous} if previous else {}),
            scope='LF-complete physical Native rows only. Prefix is a prior byte match, not a writer '
                  'or time boundary. Outside-prefix does not establish novelty. Defaults describe '
                  'the inactive marker only. BUS records describe physical rows, not validated windows; '
                  'their evidence tick is not a window start. afterStartRangeV1 records relative tick extrema, '
                  'not an export duration. lowTickCheckV1 checks bit 2 against the printed '
                  'threshold only. referenceByLowTickV1 separates the refresh branch from a stored '
                  'reference, not actual timer cadence, device identity or overall validity. '
                  'Lane events count outside-prefix exporter rows '
                  'by tick comparison. Exclusions count wrong lane first, then prefix, then writer. '
                  'Empty events do not prove inactivity. Guide reads are separate physical records, not presses, '
                  'menu openings or offered reads. No Virtual mirrors, rate, device or gate state inferred.')
        if previous_bus_start is not None and previous:
            receipt['nativeFrameIntakeV1']['busStartIntervalV1']=_bus_start_interval(
                carriers,previous_bus_start,int(op['startedTickMs']))
    if not menu:
        return True
    receipt['menuEvidenceV1']=dict(state='partial' if partial else 'reviewed' if members else 'not-reported',
        writerCoverageV1=_menu_writer_coverage(members),
        members=members,scope='Current ZIP, LF-complete rows in selected lifecycle and sidebar members only. '
        'No prefix subtraction, cross-member joins, menu visibility or delivery inferred.')
    return True


def intake_receipt(path, *, previous=None, periodic_writers=False, neptune_status=False, capture_volume=False,menu_evidence=False,mouse_evidence=False,fps_evidence=False,update_evidence=False,gate_evidence=False,power_evidence=False):
    """No sibling discovery. Only a caller-selected earlier ZIP may supply a baseline."""
    latest,prior={},{}
    edge_index=_EdgeAttemptIndex() if capture_volume else None
    earlier=_read_intake(previous,prior,power_evidence=power_evidence) if previous is not None else None
    baseline=None
    if earlier and earlier['state']=='operation-matched':
        baseline=dict(earlier['evidenceFilesV1'],zipSha256=earlier['zipSha256'])
    def prepare(current,index):
        previous_cut=previous_bus_start=None
        if earlier and current['state']=='operation-matched':
            comparison=_compare_intake_health(earlier,prior,current,latest)
            current['writerHealthComparisonV1']=comparison
            qualified=comparison['state'] in ('reviewed','no-comparable-windows')
            if qualified:
                if gate_evidence:
                    previous_bus_start=int(prior['operation']['startedTickMs'])
                if power_evidence:
                    latest['priorSuspend']=_prior_suspend_keys(earlier)
                current['domainGateRequestDeltaV1']=_domain_gate_delta(earlier,current,'domainGateRequestsV1')
                current['domainGateSaveDeltaV1']=_domain_gate_delta(earlier,current,'domainGateSaveV1')
                if faults:=_gate_observer_comparison(earlier,current):
                    current['domainGateObserverComparisonV1']=faults
                if outcome:=_gate_outcome_comparison(earlier,current):
                    current['domainGateOutcomeComparisonV1']=outcome
                if 'captureIo' in prior and 'captureIo' in latest:
                    from ai_log_reader import capture_io_progress
                    writer=(latest['operation']['writerPid'],latest['operation']['writerProcessCreation100ns'])
                    _,seen=capture_io_progress(prior['captureIo'],int(prior['operation']['ordinal']),writer,{})
                    progress,_=capture_io_progress(latest['captureIo'],int(latest['operation']['ordinal']),writer,seen)
                    if progress:
                        current['captureIoIntervalV1']=_capture_io_interval(progress)
                    if progress and 'deckFaultHistoryV1' in progress:
                        current['deckFaultHistoryV1']=progress['deckFaultHistoryV1']
                if 'resetQueue' in prior and 'resetQueue' in latest:
                    from ai_log_reader import capture_queue_progress
                    writer=(latest['operation']['writerPid'],latest['operation']['writerProcessCreation100ns'])
                    _,seen=capture_queue_progress(prior['resetQueue'],int(prior['operation']['ordinal']),writer,{},
                                                  gates=earlier['detailGatesV1'])
                    progress,_=capture_queue_progress(latest['resetQueue'],int(latest['operation']['ordinal']),writer,seen,
                                                      gates=current['detailGatesV1'])
                    packing=progress.get('neptunePackingV1',{})
                    if singles:=progress.get('drainSingleRowV1'):
                        current['drainSingleRowV1']=dict(singles,previousZipSha256=earlier['zipSha256'])
                    if retired:=progress.get('drainRetirementV1'):
                        current['drainRetirementV1']=dict(retired,previousZipSha256=earlier['zipSha256'])
                    if progress['comparison'] in ('inconsistent-drain-bound','active-without-start'):
                        current['queueTransferConflictV1']=dict(comparison=progress['comparison'],
                            previousZipSha256=earlier['zipSha256'])
                    if tails:=progress.get('neptuneDrainIntervalV1'):
                        current['neptuneDrainIntervalV1']=dict(tails,previousZipSha256=earlier['zipSha256'])
                    if 'newSlotBoundsV1' in packing:
                        current['neptunePackingIntervalV1']=dict(packing,previousZipSha256=earlier['zipSha256'],
                            scope='New slots only. Packed holds 2..16 offers, full exactly 16. '
                                  'Excludes folds into the prior tail. Not delivery or device rate.')
                    if 'queueFileResetIntervalV1' in progress:
                        current['queueFileResetIntervalV1']=progress['queueFileResetIntervalV1']
                    if 'detailProgressV1' in progress:
                        compared={k:v for k,v in progress['detailProgressV1'].items() if 'previousOrdinal' in v}
                        if compared:
                            current['detailProgressV1']=dict(compared,previousZipSha256=earlier['zipSha256'])
                    if all('resetDrainV1' in h['resetQueue'] for h in (prior,latest)):
                        current['resetDrainIntervalV1']=progress.get('resetDrainIntervalV1',
                            dict(comparison=progress['comparison'],delta=None))
            if neptune_status and qualified:
                gates=earlier['detailGatesV1']
                if 'gyroQueueTickV1' in gates:
                    previous_cut=earlier['zipSha256'],gates['gyroQueueTickV1'],gates['gyroStatusDueV1']
                    now=current['detailGatesV1']
                    field='gyroLastGateOffOrdinalV1'
                    if (field in gates and field in now and now['gyroQueueTickV1']>gates['gyroQueueTickV1']):
                        from ai_log_reader import gyro_gate_observation
                        observation=gyro_gate_observation((gates['gyroStatusDueV1'],gates[field]),
                                                          now['gyroStatusDueV1'],now[field])
                        current['gyroGateObservationV1']=dict(observation,previousZipSha256=earlier['zipSha256'],
                            previousSnapshotTickMs=gates['gyroQueueTickV1'],snapshotTickMs=now['gyroQueueTickV1'])
        periodic={} if periodic_writers else None
        if neptune_status and current['state']=='operation-matched':
            if not _neptune_status_intake(path,current,previous_cut,index,periodic=periodic):
                return False
        if periodic_writers and not _periodic_writer_rows(path,current,periodic):
            return False
        if (menu_evidence or neptune_status or capture_volume or mouse_evidence or fps_evidence or update_evidence or gate_evidence) and not _lifecycle_intake(
                path,current,menu=menu_evidence,deck=neptune_status,edge_index=edge_index,mouse=mouse_evidence,fps=fps_evidence,update=update_evidence,gate=gate_evidence,
                previous_bus_start=previous_bus_start):
            return False
        return True
    return _read_intake(path,latest,baseline=baseline,capture_volume=capture_volume,prepare=prepare,edge_index=edge_index,power_evidence=power_evidence)


def _read_intake(path,health,*,baseline=None,capture_volume=False,prepare=None,brief_only=False,edge_index=None,power_evidence=False):
    # Explicit single-file intake only. Keep bulk scans metadata-only.
    try:
        info=path.lstat()
        if not stat.S_ISREG(info.st_mode) or getattr(info,'st_file_attributes',0)&stat.FILE_ATTRIBUTE_REPARSE_POINT:
            return dict(state='not-regular-file')
        row=classify_manifest(path,marker_targets={},intake=True,brief_only=brief_only,health=health,baseline=baseline,
                              capture_volume=capture_volume,prepare=prepare,edge_index=edge_index,power_evidence=power_evidence)
    except (OSError,ValueError,OverflowError):
        return dict(state='intake-unavailable')
    if 'singleIntakeV1' not in row:
        return dict(state=row['state'])
    return row['singleIntakeV1']


def classify_manifest(path, *, marker_targets=None, variant_directory=None, intake=False, brief_only=False, health=None,
                      baseline=None, capture_volume=False, prepare=None,edge_index=None,power_evidence=False):
    if brief_only and (not intake or baseline is not None or capture_volume or power_evidence or prepare is not None):
        raise ValueError('brief intake cannot replace requested diagnostics')
    if intake:
        marker_targets={}
    try:
        with ExitStack() as stack:
            if marker_targets is None:
                stream = stack.enter_context(path.open('rb'))
            else:
                stream, digest = stack.enter_context(verified_zip_stream(path))
            try:
                archive = stack.enter_context(ZipFile(stream))
            except BadZipFile:
                if marker_targets is not None:
                    evidence = unreadable_archive_byte_evidence(stream)
                    if evidence is not None:
                        return dict(state='unreadable', zipSha256=digest, archiveByteEvidenceV1=evidence)
                return dict(state='unreadable')
            entries = archive.infolist()
            if intake:
                inventory=None if brief_only else {}
                crc=_intake_crc(archive,entries,inventory,baseline)
                if crc['state']!='checked':
                    return dict(state='archive-unverified',singleIntakeV1=dict(
                        state='archive-unverified',zipSha256=digest,crc=crc))
            matches = [item for item in entries if item.filename == EXPORT_MANIFEST_NAME]
            if intake and (len(matches)!=1 or matches[0].orig_filename!=EXPORT_MANIFEST_NAME
                           or sum(i.filename.casefold()==EXPORT_MANIFEST_NAME.casefold() for i in entries)!=1
                           or matches[0].file_size>MANIFEST_LIMIT):
                state=('manifest-missing' if not matches else 'manifest-over-budget'
                       if len(matches)==1 and matches[0].file_size>MANIFEST_LIMIT else 'manifest-ambiguous')
                return dict(state=state,singleIntakeV1=dict(state=state,zipSha256=digest,crc=crc))
            if not matches:
                row = dict(state='manifest-missing', missingManifestPlacementV1=missing_manifest_placement(entries))
                if hint := container_hint(path,entries):
                    row['containerHintV1'] = hint
                if marker_targets is not None:
                    row['zipSha256'] = digest
                return row
            if (len(matches) != 1 or matches[0].orig_filename!=EXPORT_MANIFEST_NAME
                    or sum(item.filename.casefold()==EXPORT_MANIFEST_NAME.casefold() for item in entries) != 1):
                return dict(state='manifest-ambiguous')
            if matches[0].file_size > MANIFEST_LIMIT:
                return dict(state='manifest-over-budget')
            raw = checked_zip_member_bytes(matches[0],archive.read(matches[0]))
            lines = [line.removesuffix('\r') for line in raw.decode('utf-8-sig').split('\n')]
            manifest_sha = hashlib.sha256(raw).hexdigest()
            row = dict(manifestSha256=manifest_sha, **read_native_digest(lines))
            if marker_targets is not None:
                row['markerScannedZipSha256'] = digest
                writer_state, op = manifest_operation_from_bytes(raw)
                if op is not None:
                    # A manifest claim is not a deduplication key. Retain a
                    # fixed-width comparison token without exposing raw IDs.
                    identity=(op['writerPid'],op['writerProcessCreation100ns'],op['startedTickMs'],op['ordinal'])
                    row['manifestOperationKeyV1']=hashlib.sha256(json.dumps(identity,separators=(',',':')).encode()).hexdigest()
                    if variant_directory is not None:
                        variant_directory.update(_variant_directory(entries))
                availability = {}
                observed = (running_native_observation(archive, op, None, availability_out=availability) if op is not None
                            else dict(state='writer-unqualified'))
                row['runningMarkerScanV1'] = dict(writerState=writer_state, **observed)
                if intake:
                    from ai_log_reader import export_operation_record
                    reported=export_operation_record(availability)
                    bound=bool(op and reported['state']=='reported-process-operation' and reported['reported']==op)
                    receipt=dict(state='operation-matched' if bound else 'operation-unverified',
                                 zipSha256=digest,crc=crc,manifestState=writer_state,diskState=row['state'],
                                 runningState=observed['state'],fieldBehaviorProven=False)
                    if inventory is not None:
                        receipt['evidenceFilesV1']=inventory
                    if bound:
                        receipt.update(exportOperationId=op['id'],writerProcessCreation100ns=op['writerProcessCreation100ns'],
                                       manifestOperationKeyV1=row['manifestOperationKeyV1'])
                        if not brief_only:
                            queue={} if capture_volume or health is not None else None
                            if inventory is not None and 'sharedGameMedia' in availability:
                                receipt['mediaSnapshotCopiesV1']=_media_snapshot_copies(availability['sharedGameMedia'],inventory)
                            receipt['detailGatesV1']=_intake_gates(lines,availability,op,queue_out=queue)
                            # Base drain starts and active counts predate the optional
                            # reset/packing groups. Require the same writer binding.
                            if health is not None and queue and queue.get('status')=='writer-bound':
                                from ai_log_reader import capture_queue_snapshot_fields
                                health['resetQueue']=capture_queue_snapshot_fields(queue)
                            io=availability.get('inputCaptureLogFailureEvidence')
                            deck_fields=('lastDeckAppendFailureV1','lastRotationDeckSampleV1','deckClearBoundaryV1','deckResetOrderV1',
                                         'deckAppendBatchV1','deckRotationBatchV1','deckFaultPairV1')
                            if isinstance(io,dict):
                                from log_lane_audit import capture_io_handoff
                                view=capture_io_handoff(availability,dict(status='selected',selectedOccurrence=0),
                                                        str(op['writerPid']),op)
                                if view:
                                    receipt['captureIoSummaryV1']=_capture_io_summary(view)
                                    receipt.update({k:view[k] for k in deck_fields if k in view})
                                    if health is not None and view.get('writerLifetimeKnown'):
                                        health['captureIo']=view
                            snapshot=_open_receipt(archive,entries)
                            cuts=receipt['sourceCutsV1']=_intake_source_cuts(archive,entries,op,read_snapshot=lambda:snapshot)
                            receipt['writerWindowsV1']=_intake_writer_windows(availability,entries,op,snapshot,cuts,health=health)
                            receipt['periodicRetentionV1']=_periodic_retention(
                                inventory,receipt['writerWindowsV1']['byMember'],baseline)
                        if marker:=observed.get('reportedCompiledMarker'):
                            receipt['reportedCompiledMarker']=marker
                    if 'reportedNativeSha256' in row:
                        receipt['reportedNativeSha256']=row['reportedNativeSha256']
                        receipt['nativeDiskScopeV1']=row['nativeDiskScopeV1']
                    versions=[s.partition('=')[2] for s in lines if s.startswith('appVersion=')]
                    if len(versions)==1 and re.fullmatch(r'[0-9]{1,8}(?:[.][0-9]{1,8}){1,3}',versions[0]):
                        receipt['reportedVersion']=versions[0]
                    index=_StatusInputIndex(capture_volume) if bound and (capture_volume or prepare) else None
                    if bound and prepare and not prepare(receipt,index):
                        return dict(state='status-input-mismatch')
                    if bound and (power_evidence or 'neptuneStatusIntakeV1' in receipt):
                        _power_intake(archive,inventory,op,receipt,power_evidence,availability,
                                      index.power_window if index is not None else None,
                                      (health or {}).get('priorSuspend'))
                    if 'fpsRefocusV1' in receipt:
                        receipt['fpsRefocusV1']['cacheV1']=_fps_cache_intake(archive,inventory,availability)
                    mouse_scan='mouseModeIntakeV1' in receipt
                    if mouse_scan:
                        receipt['mouseModeIntakeV1']['nativeAppendV1']=_mouse_append_context(availability,op,observed['source'])
                        versions={}
                        for key in ('mouseShortcutLifecycleEvidenceVersion','mouseLegacyRouteBlockedEvidenceVersion'):
                            hits=[i for i,text in enumerate(lines,1) if text.startswith(key+'=')]
                            state=('not-declared' if not hits else 'ambiguous-field' if len(hits)>1 else
                                   'declared' if lines[hits[0]-1]==key+'=1' else 'unrecognized-version')
                            versions[key]=dict(state=state,occurrences=len(hits))
                        receipt['mouseModeIntakeV1']['manifestDeclarationsV1']=versions
                    if bound and (capture_volume or mouse_scan or 'menuEvidenceV1' in receipt or 'neptuneStatusIntakeV1' in receipt):
                        document=_guide_document(archive,entries)
                        if 'neptuneStatusIntakeV1' in receipt:
                            status=receipt['neptuneStatusIntakeV1']
                            status['frameKeysV1']=_neptune_frame_keys(archive,entries,op,inventory,
                                index.no_sample,status['state']=='partial')
                            receipt['neptuneGuideV1']=_neptune_guide_metadata(archive,entries,lines,document=document)
                        if capture_volume or mouse_scan or 'menuEvidenceV1' in receipt:
                            receipt['eventGuideV1']=_event_guide_metadata(document,capture=capture_volume,mouse=mouse_scan,
                                                                       menu='menuEvidenceV1' in receipt)
                    if bound and capture_volume:
                        receipt['captureVolumeIntakeV1']=_capture_volume_intake(
                            archive,inventory,op,queue,receipt.get('neptuneStatusIntakeV1'),index,
                            receipt.get('neptuneSourceIntakeV1'),edge_index,
                            rotation=receipt.get('captureIoSummaryV1',{}).get('rotationStartsV1'),
                            unrotated=receipt.get('captureIoSummaryV1',{}).get('detailUnrotatedV1'),
                            gate_edge=receipt['detailGatesV1']['virtualTimeline'].get('lastPreExportEdgeV1'))
                        receipt['captureVolumeIntakeV1']['focusIntegrityV1']=_focus_integrity(
                            archive,inventory,op,availability,receipt['writerWindowsV1']['byMember']['focus-trace.log'])
                        receipt['captureVolumeIntakeV1']['virtualWitnessSessionV1']=_virtual_witness_session(
                            archive,inventory,op,availability)
                    # A missing/partial detail file cannot disprove a decision
                    # already carried by a separate verified periodic status.
                    # Keep a single projection, never a partial marker join.
                    if bound and 'neptuneStatusIntakeV1' in receipt and index.prior_decisions:
                        status=receipt['neptuneStatusIntakeV1']
                        capture=receipt.get('captureVolumeIntakeV1',{}).get('deckStatusWindowV1',{})
                        if (status['state']=='reviewed' and not status.get('statusWitnessWithheld')
                                and index.admission_window is not None and index.deck_statuses is not None
                                and 'priorDecisionsV1' not in capture):
                            writer_io=receipt.get('captureIoSummaryV1',{})
                            summary=_DetailRetention._prior_decisions(index,int(op['startedTickMs']),
                                rotation=writer_io.get('rotationStartsV1'),unrotated=writer_io.get('detailUnrotatedV1'))
                            summary['captureState']=capture.get('state','not-inspected')
                            status['priorDecisionsV1']=summary
                    return dict(state=receipt['state'],singleIntakeV1=receipt)
                inventory = _update_member_inventory(entries)
                update_discovery=_update_discovery(entries,availability,op)
                if update_discovery:
                    inventory['nativeDiscoveryV1']=update_discovery
                if inventory['members'] or update_discovery:
                    row['updateIntakeV1'] = inventory
                if motion := motion_intake(entries,availability,op):
                    if op:
                        motion['exportGatesV1']=_motion_export_gates(lines,availability,op)
                    row['motionIntakeV1'] = motion
                frames = _motion_writers(archive,entries,availability,op,motion,update_discovery,intake=row)
                if frames['writerState'] not in ('slot-unreported','receipt-unavailable','writer-unverified') or any(
                        state!='missing' for state in frames['members'].values()):
                    row['virtualFrameIntakeV1'] = frames
                labels = marker_targets.get(observed.get('reportedCompiledMarker'), ())
                # This is intentionally separate from a matching on-disk executable.
                unmatched = [label for label, native in labels if native != row.get('reportedNativeSha256')]
                if unmatched:
                    row['runtimeOnlyCandidateV1'] = dict(zipSha256=digest, deliveryLabels=unmatched,
                        diskDigestState=row['state'], fieldAdmissionProven=False)
            return row
    except VerifiedZipChanged:
        return dict(state='archive-changed-during-route')
    except (UnicodeError, NotImplementedError, *ZIP_READ_ERRORS):
        return dict(state='unreadable')


def bind_sony_export(package, candidate, receipt_path, final_path):
    from ai_log_reader import MAX_MEMBERS, MAX_MEMBER, MAX_TOTAL
    from sleep_field_retry_audit import read_candidate_receipt, sha256
    receipt, receipt_hash = read_candidate_receipt(receipt_path)
    final, final_hash = read_candidate_receipt(final_path)
    if (receipt.get('status')!='MAINLINE_QUICK_TEST_PACKAGE_READY' or
            any(receipt.get(k) is not False for k in ('formalReleaseAccepted','gitPublished','deployed')) or
            final.get('formalRelease') is not False or not candidate['compiledMarkerInPackagedExe'] or
            final.get('nativeBuildMarker')!=NATIVE_BUILD_MARKER+candidate['nativeBuildId'] or
            not candidate['sourceTreeSha256'] or sha256(receipt.get('sourceTreeSha256'))!=candidate['sourceTreeSha256'] or
            not sha256(receipt.get('snapshotSha256')) or sha256(receipt['snapshotSha256'])!=sha256(final.get('snapshotDigest')) or
            not isinstance(final.get('version'),str) or not final['version'] or final['version']!=receipt.get('version') or
            type(receipt.get('packageBytes')) is not int or receipt['packageBytes']!=candidate['zipBytes'] or
            any(sha256(row.get(key))!=candidate[target] for row in (receipt,final)
                for key,target in (('sha256','zipSha256'),('nativeSha256','nativeSha256'),('buildId','exportBuildId')))):
        raise ValueError('SonyDual receipts do not match candidate package')
    with verified_zip_stream(package) as (stream,digest):
        if digest!=candidate['zipSha256']:
            raise ValueError('SonyDual package changed during verification')
        with ZipFile(stream) as z:
            entries=z.infolist()
            count=len(entries)
            if (not 0<count<=MAX_MEMBERS or any(i.file_size>MAX_MEMBER for i in entries) or
                    sum(i.file_size for i in entries)>MAX_TOTAL or
                    len({i.filename.replace(chr(92),'/').casefold() for i in entries})!=count or
                    any(type(v) is not int or v!=count for v in (receipt.get('zipEntries'),final.get('crcPass'))) or
                    z.testzip() is not None):
                raise ValueError('SonyDual package member check failed')
    return dict(state='VERIFIED_LOCAL_PACKAGE_MATCH',verifiedMembers=count,
                receiptSha256=receipt_hash,sonyVerifiedSha256=final_hash)


def _verified_deliveries(targets, *, package_targets=(), quick_exports=(), sony_exports=(), pinned_zips=(),
                        check_running_marker=False, scan_running_only=False):
    if pinned_zips and not check_running_marker:
        raise ValueError('pinned ZIPs require --check-running-marker')
    if (quick_exports or sony_exports) and not check_running_marker:
        raise ValueError('quick export references require --check-running-marker')
    if scan_running_only and not check_running_marker:
        raise ValueError('running-only scan requires running-marker verification of delivery packages')
    delivery, markers_by_native, marker_targets = {}, {}, {}
    references = [(label, directory / 'YeManCC.zip', directory / 'DELIVERY-VERIFIED.json')
                  for label, directory in targets]
    references.extend(package_targets)
    references = [(label,package,receipt,None) for label,package,receipt in references]
    references.extend((label,folder/'YeManCC.zip',folder/'EXPORT-RECEIPT.json',folder/'FINAL-READBACK.json')
                      for label,folder in quick_exports)
    references.extend((label,folder/'YeManCC.zip',folder/'EXPORT-RECEIPT.json',folder/'SONY-VERIFIED.json')
                      for label,folder in sony_exports)
    references=[(*ref,None) for ref in references]
    for label,package,pin in pinned_zips:
        if not isinstance(pin,str) or not SHA256.fullmatch(pin):
            raise ValueError('pinned ZIP requires a full SHA256 digest')
        references.append((label,package,None,None,pin.lower()))
    for label, package, receipt_path, final_path, pin in references:
        if label in delivery:
            raise ValueError(f'duplicate delivery label: {label}')
        binding = None
        if pin is not None:
            from sleep_field_retry_audit import candidate_native
            receipt=candidate_native(package)
            if receipt['zipSha256']!=pin or not receipt['compiledMarkerInPackagedExe']:
                raise ValueError(f'pinned ZIP digest or embedded marker mismatch: {label}')
        elif final_path is not None:
            from sleep_field_retry_audit import candidate_native, bind_candidate_receipt
            receipt = candidate_native(package)
            sony = final_path.name=='SONY-VERIFIED.json'
            binding = (bind_sony_export(package,receipt,receipt_path,final_path) if sony else
                       bind_candidate_receipt(receipt,receipt_path,final_path))
        else:
            receipt = json.loads(receipt_path.read_bytes())
            if not isinstance(receipt, dict):
                raise ValueError(f'delivery receipt must be an object: {label}')
        build_id = receipt.get('nativeBuildId') if check_running_marker else None
        if build_id is not None and (not isinstance(build_id, str) or not SHA256.fullmatch(build_id)):
            raise ValueError(f'invalid delivery nativeBuildId: {label}')
        marker = NATIVE_BUILD_MARKER + build_id.lower() if build_id else None
        wanted = {marker: False} if marker is not None else {}
        literals = ('frameReadV1','frameReadJoinV1','outputNeutralPlanV1','virtualFrameOpenV1','neptuneReadV1','sdkNeptuneReadV1','sdkNeptuneOmissionV1','seqV1','sampleSequenceV1','deckContextRefreshV1','deckRefreshReasonV1','evictionBatchV1','neptuneSlotsDroppedV1','rotationRetryV1','domainEncodeTickV1','ymcc.input-capture-log-failures/2',
                    'virtual-periodic-frames','virtual-performance-samples','virtual-events-or-legacy-mixed',
                    'manifestCodeDomainV1','update-manifest-start','transferRunV1','resumeStageV1','update-archive',*_QUEUE_FIELDS)
        periodic=('domainEncodeTickV1','busWindowV1')
        if scan_running_only:
            wanted.update(dict.fromkeys(periodic+literals+_UPDATE_FIELDS+_LOG_EVIDENCE_LITERALS+_GATE_IPC+_GATE_EXPORT+_GATE_DETAIL,False))
        renderer={} if scan_running_only else None
        input_cost={} if scan_running_only else None
        package_sha, native = package_identity(package, receipt, native_markers=wanted,renderer_gate=renderer,
                                              input_host_cost=input_cost)
        delivery[label] = dict(packageSha256=package_sha, expectedNativeSha256=native)
        if pin is not None:
            delivery[label]['pinnedZipV1']=dict(exportBuildId=receipt['exportBuildId'],
                scope='Caller-pinned local ZIP and internal Native identity only; no publication or origin proof.')
        if scan_running_only:
            delivery[label]['rendererGateAssetsV1']=renderer
            delivery[label]['inputHostCostAssetV1']=input_cost
            delivery[label]['periodicPackageStringsV1']=dict(present={k:wanted[k] for k in periodic},
                scope='Native NUL-terminated literals only. Not proof of emitted rows or paired windows.')
            delivery[label]['gateNativeStringsV1']={k:wanted[k] for k in _GATE_IPC+_GATE_EXPORT+_GATE_DETAIL}
            delivery[label]['logEvidenceStringsV1'] = dict(
                present={k.removesuffix('='):wanted[k] for k in _LOG_EVIDENCE_LITERALS},
                scope='Exact Native string probes only. Neither deployment nor emitted evidence is established.')
            delivery[label]['updatePackageStringsV1'] = dict(
                present={k:wanted[k] for k in _UPDATE_FIELDS},
                scope='NUL-terminated strings in verified Native EXE only. Not a field event, deployment or installation.')
            delivery[label]['motionPackageStringsV1'] = dict(
                present={k:wanted[k] for k in literals},
                scope='NUL-terminated strings in digest-verified Native EXE, not runtime or row evidence.')
        if binding is not None:
            delivery[label]['sonyExportBindingV1' if sony else 'quickExportBindingV1'] = binding
        if marker is not None and not wanted[marker]:
            raise ValueError(f'delivery EXE lacks expected embedded Native marker: {label}')
        if scan_running_only and 'nativeBuildId' not in receipt:
            reference = packaged_marker_reference(package, receipt, (package_sha, native))
            marker = reference.get('marker')
            delivery[label]['packagedMarkerReferenceV1'] = reference
        if marker is not None:
            if markers_by_native.setdefault(native, marker) != marker:
                raise ValueError(f'conflicting delivery markers for one EXE digest: {label}')
            delivery[label]['expectedCompiledMarker'] = marker
            marker_targets.setdefault(marker, []).append((label, native))
    return delivery,markers_by_native,marker_targets


def intake_against_exports(path, *, quick_exports=(), sony_exports=(), pinned_zips=(), previous=None, periodic_writers=False, neptune_status=False, capture_volume=False,menu_evidence=False,mouse_evidence=False,fps_evidence=False,update_evidence=False,gate_evidence=False,power_evidence=False):
    '''Current ZIP versus explicit deliveries. Optional baseline never qualifies the build.'''
    if not (quick_exports or sony_exports or pinned_zips):
        raise ValueError('provide an explicit quick, SonyDual or pinned ZIP reference')
    delivery,_,_=_verified_deliveries([],quick_exports=quick_exports,sony_exports=sony_exports,
                                      pinned_zips=pinned_zips,check_running_marker=True,scan_running_only=True)
    receipt=intake_receipt(path,previous=previous,periodic_writers=periodic_writers,neptune_status=neptune_status,capture_volume=capture_volume,
                           menu_evidence=menu_evidence,mouse_evidence=mouse_evidence,fps_evidence=fps_evidence,update_evidence=update_evidence,gate_evidence=gate_evidence,power_evidence=power_evidence)
    if receipt.get('state')!='operation-matched':
        return receipt
    digest=receipt.get('reportedNativeSha256') if receipt.get('nativeDiskScopeV1')=='export-time-disk' else None
    marker=receipt.get('reportedCompiledMarker')
    disk=[k for k,v in delivery.items() if digest is not None and v['expectedNativeSha256']==digest]
    running=[k for k,v in delivery.items() if marker is not None and v.get('expectedCompiledMarker')==marker]
    joint=[k for k in disk if k in running]
    state=('both-match' if joint else 'different-references' if disk and running else
           'disk-only' if disk else 'running-only' if running else
           'neither-matches' if digest and marker else 'identity-incomplete')
    receipt['exportComparisonV1']=dict(state=state,diskMatches=disk,runningMatches=running,
        sameReference=joint,qualifiedDiskClaim=digest is not None,qualifiedRunningClaim=marker is not None,
        references={k:dict(packageSha256=v['packageSha256'],nativeSha256=v['expectedNativeSha256'],
                           logStrings=v['logEvidenceStringsV1']['present'],
                           **({'gateNativeStringsV1':v['gateNativeStringsV1']} if 'gateNativeStringsV1' in v else {}),
                           **({'rendererGateAssetsV1':v['rendererGateAssetsV1']} if 'rendererGateAssetsV1' in v else {}),
                           **({'inputHostCostAssetV1':v['inputHostCostAssetV1']} if 'inputHostCostAssetV1' in v else {}),
                           **({'periodicPackageStringsV1':v['periodicPackageStringsV1']} if 'periodicPackageStringsV1' in v else {}),
                           **({'pinnedZipV1':v['pinnedZipV1']} if 'pinnedZipV1' in v else {})) for k,v in delivery.items()},
        scope='Verified local packages versus export-time disk digest and same-writer compiled marker claims. '
              'Labels are references, not unique builds. No image, deployment, field behavior or release proof.')
    if joint:
        writers=receipt['writerWindowsV1']['byMember']
        projection=dict(exportGatesV1=receipt['detailGatesV1'],sourceCutsV1=receipt['sourceCutsV1'],
                        inputCaptureIoV1=receipt.get('captureIoSummaryV1',{}),
                        virtualEventWriterV1=writers['virtual-gamepad.log'],
                        sampleWritersV1={k:v for k,v in writers.items() if k.endswith('-samples.log')})
        receipt['exportComparisonV1']['logEvidenceCoverageV1']={
            k:_log_evidence_coverage(projection,delivery[k]['logEvidenceStringsV1']['present'],
                                     focus=writers.get('focus-trace.log'),frame=writers['virtual-gamepad-frames.log'],
                                     menu=receipt.get('menuEvidenceV1'),
                                     mouse=receipt.get('mouseModeIntakeV1'),
                                     power=receipt.get('residentPowerV1'),gate=receipt.get('gateResidentV1'),
                                     native=receipt.get('nativeFrameIntakeV1'),
                                     neptune=receipt.get('neptuneStatusIntakeV1'),
                                     deck_source=receipt.get('neptuneSourceIntakeV1'),
                                     capture=receipt.get('captureVolumeIntakeV1')) for k in joint}
        receipt['exportComparisonV1']['gateWriteCoverageV1']={
            k:_gate_write_package(delivery[k],receipt['detailGatesV1']) for k in joint}
        receipt['exportComparisonV1']['gateReadCoverageV1']={
            k:_gate_read_package(delivery[k],receipt['detailGatesV1']['rendererGateReadV1']) for k in joint}
        names=receipt['detailGatesV1'].get('queueFieldNamesV1')
        tail_state=receipt['detailGatesV1'].get('neptuneDrainTailsV1',{}).get('state')
        receipts={k:_queue_presence(names,delivery[k]['motionPackageStringsV1']['present'],tail_state)
                  for k in joint if 'motionPackageStringsV1' in delivery[k]}
        if receipts:
            receipt['exportComparisonV1']['queueFieldCoverageV1']=receipts
    return receipt


def route_field_returns(root, targets, *, package_targets=(), quick_exports=(), sony_exports=(),
                        check_running_marker=False, scan_running_only=False):
    delivery,markers_by_native,marker_targets=_verified_deliveries(
        targets,package_targets=package_targets,quick_exports=quick_exports,sony_exports=sony_exports,
        check_running_marker=check_running_marker,scan_running_only=scan_running_only)
    by_native = {}
    for label, item in delivery.items():
        by_native.setdefault(item['expectedNativeSha256'], []).append(label)

    errors, skipped, results = [], [], []
    directories = {}
    def traversal_error(error):
        errors.append(dict(path=str(error.filename), error=str(error)))

    def redirected(path):
        try:
            info = path.lstat()
        except OSError as error:
            traversal_error(error)
            return True
        return (stat.S_ISLNK(info.st_mode) or
                bool(getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT))

    if redirected(root) or not root.is_dir():
        raise ValueError('inbox must be a real directory, not a link or junction')
    for directory, names, files in os.walk(root, onerror=traversal_error):
        base = Path(directory)
        for name in sorted(names):
            if redirected(base / name):
                skipped.append(str(base / name))
                names.remove(name)
        names.sort()
        for name in sorted(files):
            path = base / name
            if path.suffix.casefold() != '.zip':
                continue
            if redirected(path):
                skipped.append(str(path))
                continue
            if scan_running_only:
                try:
                    before = path.stat()
                    directory_view={}
                    first = classify_manifest(path, marker_targets=marker_targets,variant_directory=directory_view)
                    if 'manifestOperationKeyV1' in first:
                        directories[len(results)]=directory_view
                    after = path.stat()
                    stamp = lambda s: (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
                    if stamp(before) != stamp(after):
                        first = dict(state='archive-changed-during-route')
                except OSError as error:
                    traversal_error(error)
                    first = dict(state='unreadable')
            else:
                first = classify_manifest(path)
            native = first.get('reportedNativeSha256')
            labels = by_native.get(native)
            row = dict(path=str(path), **first)
            if labels:
                identity = log_identity(path, native, expected_running_marker=markers_by_native.get(native))
                same_archive = (not scan_running_only or
                                identity.get('zipSha256') == first.get('markerScannedZipSha256'))
                if same_archive and identity.get('manifestSha256') == first['manifestSha256']:
                    row.update(state='target-reported', matchingDeliveries=labels, fieldIdentity=identity)
                    if candidate := row.get('runtimeOnlyCandidateV1'):
                        row['state'] = 'registered-disk-runtime-conflict'
                        row['routingConflictV1'] = dict(zipSha256=candidate['zipSha256'],
                            diskDeliveryLabels=labels, runtimeDeliveryLabels=candidate['deliveryLabels'],
                            nextCheck='reconcile-export-writer-and-disk-build-before-field-review',
                            highFrequency='keep-off', fieldAdmissionProven=False)
                else:
                    row.update(state='match-not-repeatable', initiallyMatchedDeliveries=labels, fieldIdentity=identity)
            elif native is not None:
                row['state'] = 'other-reported-native'
            results.append(row)
    review_queue = {label: {} for label in delivery}
    for row in results:
        if row['state'] != 'target-reported':
            continue
        identity = row['fieldIdentity']
        digest = identity['zipSha256']
        for label in row['matchingDeliveries']:
            entry = review_queue[label].setdefault(digest, dict(
                zipSha256=digest, identityState=identity['state'],
                exportDetailReading=identity.get('exportVirtualDetail', {}).get('state'), paths=[]))
            if check_running_marker:
                entry['reportedExecutingMarkerState'] = (
                    identity.get('runningNativeBuildV1', {}).get('state', 'unavailable')
                    if 'expectedCompiledMarker' in delivery[label] else 'delivery-marker-unreported')
            if 'quickExportBindingV1' in delivery[label] or 'sonyExportBindingV1' in delivery[label]:
                field = 'sonyExportIdentityMatchedV1' if 'sonyExportBindingV1' in delivery[label] else 'quickExportIdentityMatchedV1'
                entry[field] = (
                    identity['state'] == 'matching-export-time-disk-exe' and
                    identity.get('nativeDiskScopeV1') == 'export-time-disk' and
                    entry.get('reportedExecutingMarkerState') == 'matching-same-writer-executing-marker')
                if entry[field] and scan_running_only and 'motionIntakeV1' in row:
                    entry['logEvidenceCoverageV1']=_log_evidence_coverage(
                        row['motionIntakeV1'],delivery[label]['logEvidenceStringsV1']['present'],
                        focus=row.get('focusTraceWriterV1'),frame=row.get('virtualFrameIntakeV1'))
                    entry['queueFieldCoverageV1']=_queue_field_coverage(
                        row['motionIntakeV1'],delivery[label]['motionPackageStringsV1']['present'])
            for key in ('motionIntakeV1','virtualFrameIntakeV1','focusTraceWriterV1','updateIntakeV1','archiveAttemptV1'):
                if key in row:
                    entry[key]=row[key]
            entry['paths'].append(row['path'])
    result = dict(schemaVersion=1, deliveries=delivery, countsByState=dict(Counter(r['state'] for r in results)),
                reviewQueueV1=[dict(delivery=label, distinctArchives=list(entries.values()))
                               for label, entries in review_queue.items()],
                traversalErrors=errors, skippedRedirectedEntries=skipped, archives=results,
                missingManifestPlacementCountsV1=dict(Counter(row['missingManifestPlacementV1']['state']
                    for row in results if 'missingManifestPlacementV1' in row)),
                scope='ZIP routing only; missing or unreadable manifest leaves identity unknown. '
                      'Only targets are fully hashed by identity preflight; no field admission, '
                      'operator label, window, or loaded-build proof.')
    hints = Counter(r['containerHintV1'] for r in results if 'containerHintV1' in r)
    if hints:
        result['containerHintsV1'] = dict(pathsByHint=dict(hints),
            scope='Names only, not validated payloads. Counted per path within manifest-missing. Never use as a writer identity.')
    if scan_running_only:
        first_path, repeated, missing = {}, 0, 0
        operations={}
        for index,row in enumerate(results):
            digest = row.get('markerScannedZipSha256') or row.get('zipSha256')
            if not digest or row['state'] in ('match-not-repeatable','archive-changed-during-route'):
                missing += 1
                continue
            first = first_path.setdefault(digest,index)
            if first != index:
                row['sameBytesAsInputIndexV1'] = first
                repeated += 1
            elif key:=row.get('manifestOperationKeyV1'):
                operations.setdefault(key,[]).append(index)
        variants=[indices for indices in operations.values() if len(indices)>1]
        for indices in variants:
            for i in indices:
                results[i]['operationVariantV1']=dict(firstInputIndex=indices[0],distinctArchives=len(indices))
        result['manifestOperationCoverageV1']=dict(
            distinctClaims=len(operations),distinctArchivesWithClaim=sum(map(len,operations.values())),
            multiArchiveClaims=len(variants),variantInputIndices=variants,
            variantLanesV1=[_variant_lane_delta(indices,directories) for indices in variants],
            scope='First input per stable ZIP SHA only. Equal manifest PID, birth, start and ordinal with '
                  'different bytes: retain each for review. Not independent incidents, authenticated identities '
                  'or evidence of which archive is newer. No filename inference.')
        result['inboxIdentityCoverageV1'] = dict(distinctDigests=len(first_path),repeatedPaths=repeated,
            unverifiedPaths=missing,scope='Stable outer bytes across listed paths, not ZIP validity, independent exports or incidents. '
            'Indices refer to archives in traversal order. Unreadable files may have known bytes.')
        runtime_queue = {label: {} for label in delivery}
        conflicts = {}
        for row in results:
            if conflict := row.get('routingConflictV1'):
                entry = conflicts.setdefault(conflict['zipSha256'], dict(conflict, paths=[]))
                entry['paths'].append(row['path'])
                continue
            candidate = row.get('runtimeOnlyCandidateV1')
            if candidate is None or row['state'] == 'match-not-repeatable':
                continue
            for label in candidate['deliveryLabels']:
                entry = runtime_queue[label].setdefault(candidate['zipSha256'], dict(
                    zipSha256=candidate['zipSha256'], reportedDiskDigestState=candidate['diskDigestState'],
                    fieldAdmissionProven=False, paths=[]))
                entry['paths'].append(row['path'])
        result['runtimeOnlyRoutingV1'] = dict(
            scope='Same export-writer compiled marker but disk digest absent, invalid or different; never field admission.',
            deliveriesWithoutVerifiedMarker=[label for label, item in delivery.items()
                                             if 'expectedCompiledMarker' not in item],
            countsByMarkerState=dict(Counter(row['runningMarkerScanV1']['state'] for row in results
                                            if 'runningMarkerScanV1' in row)),
            deliveryQueue=[dict(delivery=label, distinctArchives=list(entries.values()))
                           for label, entries in runtime_queue.items()])
        result['registeredDiskRuntimeConflictsV1'] = list(conflicts.values())
        result['scope'] = ('ZIP routing only; missing or unreadable manifest leaves identity unknown. '
                           'Runtime-marker scans pin complete archives before and after inspection. '
                           'Runtime-only candidates are reported separately; no field admission, '
                           'operator label, window, or loaded-build proof.')
    return result


def _legacy_keyed_inventory(digest,intake):
    # Dec 19-21: SHA keys, not a list of per-archive send receipts.
    # Never open archive names or treat readComplete as a CRC receipt.
    review=dict(state='needs-review')
    if set(intake) not in ({'sendAccepted','archives'},{'sendAccepted','archives','pairs'},
                           {'sendAccepted','archives','overlap'}):
        return review
    rows=intake['archives']
    accepted=intake['sendAccepted']
    if (not 1<=len(rows)<=128 or not isinstance(accepted,list) or not 1<=len(accepted)<=128
            or not all(isinstance(s,str) and s.strip() for s in accepted)):
        return review
    def leaf(s):
        return isinstance(s,str) and re.fullmatch(r'[^/\\:\x00-\x1f]+[.]zip',s,re.I)
    names=set()
    hashes=set()
    common={'archive','readComplete','warnings','violations','periodic','build'}
    for key,row in rows.items():
        if (not SHA256.fullmatch(key) or key.lower() in hashes or not isinstance(row,dict)
                or set(row) not in (common|{'deck'},common|{'sleep'},common|{'sleep','duplicate'})
                or row['readComplete'] is not True or not leaf(row['archive'])
                or row['archive'].casefold() in names
                or not all(isinstance(row[k],dict) for k in ('warnings','violations','periodic','build'))
                or ('sleep' in row and not isinstance(row['sleep'],dict))
                or ('deck' in row and row['deck'] is not None and not isinstance(row['deck'],dict))
                or ('duplicate' in row and not leaf(row['duplicate']))):
            return review
        hashes.add(key.lower())
        names.add(row['archive'].casefold())
    if 'pairs' in intake:
        pairs=intake['pairs']
        if not isinstance(pairs,list) or not 1<=len(pairs)<=128:
            return review
        for pair in pairs:
            if (not isinstance(pair,dict) or set(pair)!={'earlier','later','overlap'}
                    or not isinstance(pair['overlap'],list)
                    or any(not leaf(pair[k]) or pair[k].casefold() not in names for k in ('earlier','later'))
                    or pair['earlier'].casefold()==pair['later'].casefold()):
                return review
    if 'overlap' in intake:
        view=intake['overlap']
        expected=dict(schemaVersion=1,uniqueArchives=len(rows),duplicateArchiveInputs=0,
                      archivesWithIncompleteMemberReads=0)
        if not isinstance(view,dict) or any(type(view.get(k)) is not int or view[k]!=v for k,v in expected.items()):
            return review
    return dict(state='needs-review' if digest in hashes else 'different-archive',
                binding='legacy-keyed-inventory',archives=len(hashes))


def _legacy_batch_check(digest,intake):
    # These inventories identify archives, not individual submissions.
    # Only a complete, recognized inventory can rule out a digest match.
    review=dict(state='needs-review')
    if isinstance(intake,dict) and isinstance(intake.get('archives'),dict):
        return _legacy_keyed_inventory(digest,intake)
    if isinstance(intake,list):
        rows=intake
        label,key,crc='path','sha256','crc'
        allowed={'path','sha256','members','version','build','crc','deck','operationMatch'}
    elif isinstance(intake,dict) and set(intake)=={'accepted','archives'}:
        rows=intake['archives']
        if not isinstance(rows,list) or not rows or not isinstance(rows[0],dict):
            return review
        if 'name' in rows[0]:
            label,key,crc='name','sha256','crcPassed'
            allowed={'name','sha256','crcPassed','build','monitorRotationSha256',
                     'selectionMarkers','snapshotHasOperation'}
        else:
            label,key,crc='archive','zipSha256','crcPassed'
            allowed={'archive','zipSha256','crcPassed','members','build','indexComplete','labels',
                     'declaredMatches','issues','buffer','written','fileFailures'}
    else:
        return review
    if not 1<=len(rows)<=128:
        return review
    seen=set()
    for row in rows:
        if (not isinstance(row,dict) or not row.keys()<=allowed or row.get(crc) is not True
                or not isinstance(row.get(label),str) or not row[label].lower().endswith('.zip')
                or not isinstance(row.get(key),str) or not re.fullmatch('[a-fA-F0-9]{64}',row[key])
                or row[key].lower() in seen):
            return review
        if label!='name' and (type(row.get('members')) is not int or row['members']<=0):
            return review
        if label=='path' and row.get('operationMatch') is not True:
            return review
        seen.add(row[key].lower())
    return dict(state='needs-review' if digest in seen else 'different-archive',
                binding='legacy-batch-digest',archives=len(seen))


def _broadcast_record(receipt,directory):
    """Inspect one caller-selected local receipt pair. Never follow any path from JSON."""
    from ai_log_reader import evidence_json_loads
    from pathlib import PureWindowsPath
    limit=256*1024
    review=dict(state='needs-review')
    def read(name):
        path=directory/name
        info=path.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_size>limit or
                getattr(info,'st_file_attributes',0)&stat.FILE_ATTRIBUTE_REPARSE_POINT):
            raise ValueError('unsupported broadcast record')
        with path.open('rb') as stream:
            raw=stream.read(limit+1)
            if len(raw)!=info.st_size or not os.path.samestat(info,os.fstat(stream.fileno())):
                raise ValueError('changed broadcast record')
        return evidence_json_loads(raw.decode('utf-8-sig'))
    try:
        info=directory.lstat()
        if not stat.S_ISDIR(info.st_mode) or getattr(info,'st_file_attributes',0)&stat.FILE_ATTRIBUTE_REPARSE_POINT:
            return review
        intake=read('intake.json')
        if isinstance(intake,list) or (isinstance(intake,dict) and 'archives' in intake):
            return _legacy_batch_check(receipt['zipSha256'],intake)
        if not isinstance(intake,dict):
            return review
        # November field intakes stored the ZIP identity inside archive.
        # A filename is only a label; never follow it or infer a send.
        if isinstance(intake.get('archive'),dict):
            if set(intake) not in ({'archive','entries','source','scope'},
                    {'archive','observedAtUtc','scope','providerCandidateContinuesAt',
                     'priorPrivateProviderTestsOrImportCompleted'}):
                return review
            source=intake['archive']
            if (set(source)!={'path','bytes','sha256'} or type(source['bytes']) is not int
                    or source['bytes']<=0 or not isinstance(source['path'],str)
                    or not PureWindowsPath(source['path']).is_absolute()
                    or not source['path'].lower().endswith('.zip') or any(ord(c)<32 for c in source['path'])
                    or not isinstance(source['sha256'],str) or not SHA256.fullmatch(source['sha256'])):
                return review
            return dict(state='needs-review' if source['sha256'].lower()==receipt['zipSha256']
                        else 'different-archive',binding='legacy-nested-digest')
        hashes=[intake[k] for k in ('zipSha256','sha256') if k in intake]
        if len(hashes)!=1 or not isinstance(hashes[0],str) or not re.fullmatch('[a-fA-F0-9]{64}',hashes[0]):
            return review
        if hashes[0].lower()!=receipt['zipSha256']:
            return dict(state='different-archive')
        record=read('broadcast.json')
    except (OSError,ValueError,RecursionError,OverflowError):
        return review
    if not isinstance(record,dict) or not isinstance(record.get('prompt'),str):
        return review
    prompt=record['prompt']
    if 'zipSha256' in intake:
        if (intake.get('state')!='operation-matched' or intake.get('exportOperationId')!=receipt['exportOperationId']
                or intake.get('writerProcessCreation100ns')!=receipt['writerProcessCreation100ns']
                or not isinstance(intake.get('crc'),dict) or intake['crc'].get('state')!='checked'):
            return review
        count=intake['crc'].get('members')
        if not re.search(r'(?<![0-9a-f])'+receipt['zipSha256']+r'(?![0-9a-f])',prompt.lower()):
            return review
        binding='digest-in-message'
    else:
        # Legacy messages carried a full path, not necessarily the digest.
        # Treat them as prior routing claims only, never delivery proof.
        op=intake.get('op')
        path=intake.get('path')
        if (not isinstance(op,dict) or op.get('id')!=receipt['exportOperationId']
                or op.get('writerProcessCreation100ns')!=receipt['writerProcessCreation100ns']
                or not isinstance(path,str) or not PureWindowsPath(path).is_absolute()
                or not path.casefold().endswith('.zip') or any(ord(c)<32 for c in path)
                or not re.search(r'(?<![A-Za-z0-9_/])'+re.escape(path.replace('\\','/'))+
                                 r'(?=$|[\s\u3002\uff0c\uff1b])',prompt.replace('\\','/'))):
            return review
        count=intake.get('crcChecked')
        binding='legacy-path-in-message'
    if type(count) is not int or count!=receipt['crc']['members']:
        return review
    keys=[k for k in ('receipts','result','results') if k in record]
    if len(keys)!=1 or not isinstance(record[keys[0]],list) or not 1<=len(record[keys[0]])<=128:
        return review
    accepted=set()
    for row in record[keys[0]]:
        if not isinstance(row,dict):
            return review
        thread=row.get('threadId')
        flags=[row[k] for k in ('accepted','ok') if k in row]
        if (not isinstance(thread,str) or not re.fullmatch(r'[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}',thread)
                or thread.lower() in accepted or len(flags)!=1 or flags[0] is not True):
            return review
        accepted.add(thread.lower())
    return dict(state='prior-accepted',binding=binding,acceptedThreads=len(accepted))


def _packed_offer_count(part,*,clock=False):
    """Only quote totals supported by the run-size histogram."""
    packing=part if clock else part.get('packingV1')
    hist=packing.get('rowsByCopies') if isinstance(packing,dict) else None
    if not isinstance(hist,dict) or not hist or len(hist)>15:
        return None
    sizes={str(n):n for n in range(2,17)}
    if any(k not in sizes or type(v) is not int or v<=0 for k,v in hist.items()):
        return None
    rows=sum(hist.values())
    offers=sum(sizes[k]*v for k,v in hist.items())
    if (type(part.get('rows')) is int and part['rows']==rows and
            type(packing.get('representedOffers')) is int and packing['representedOffers']==offers and
            type(packing.get('extraCopies')) is int and packing['extraCopies']==offers-rows):
        return offers
    return None


def _packed_clock_counts(part,offers,late):
    split=part.get('packedCaptureClockV1')
    if (not isinstance(late,dict) or not isinstance(split,dict) or not split or
            not split.keys()<={'before','tied','after'}):
        return {}
    histogram=Counter()
    for key,bucket in split.items():
        parent=late.get(key)
        if (not isinstance(bucket,dict) or not isinstance(parent,dict) or
                any(type(parent.get(k)) is not int for k in ('rows','bytes'))):
            return {}
        if _packed_offer_count(bucket,clock=True) is None:
            return {}
        if (bucket['rows']>parent['rows'] or type(bucket.get('bytes')) is not int or
                not 0<bucket['bytes']<=parent['bytes']):
            return {}
        histogram.update(bucket['rowsByCopies'])
    if (dict(histogram)!=part['packingV1']['rowsByCopies'] or
            any(sum(b[k] for b in split.values())!=part.get(k) for k in ('rows','bytes')) or
            sum(b['representedOffers'] for b in split.values())!=offers):
        return {}
    return {k:b['representedOffers'] for k,b in split.items()}


def _reference_notice(comparison):
    """Never put a reference label or path into a handoff."""
    state=comparison.get('state')
    if state!='both-match':
        return {'different-references':'磁盘与运行标记分别匹配不同参考包',
                'disk-only':'仅磁盘匹配参考包','running-only':'仅运行标记匹配参考包',
                'identity-incomplete':'构建身份不完整','neither-matches':'磁盘与运行标记均未匹配参考包'
                }.get(state,'参考包未双匹配')
    refs=comparison.get('references',{})
    joint=comparison.get('sameReference')
    if not isinstance(refs,dict) or not isinstance(joint,list) or not joint:
        return '参考包身份待核'
    matches=set()
    for label in joint:
        ref=refs.get(label) if isinstance(label,str) else None
        digest=ref.get('packageSha256') if isinstance(ref,dict) else None
        if not isinstance(digest,str) or not SHA256.fullmatch(digest):
            return '参考包身份待核'
        matches.add(digest.lower())
    if len(matches)>1:
        return f'同一程序双匹配 {len(matches)} 个不同参考 ZIP，不能区分来源'
    digest=next(iter(matches))
    # Extend the display prefix if another supplied ZIP shares it.
    others={v['packageSha256'].lower() for v in refs.values() if isinstance(v,dict)
            and isinstance(v.get('packageSha256'),str) and SHA256.fullmatch(v['packageSha256'])}-{digest}
    size=next(n for n in range(12,65,4) if not any(v.startswith(digest[:n]) for v in others))
    return '参考包双匹配，ZIP SHA256 '+digest[:size]


def _capture_io_summary(view):
    result=dict(binding=view['binding'],failureObservations=view['failureObservations'],
                counterSaturated=view['counterSaturated'],
                scope='Stream stage observations and rotation attempts are separate. Not lost rows, '
                      'Deck incident counts or evidence of a specific gate request.')
    r=view.get('rotation')
    if r:
        result['rotation']={k:r[k] for k in ('state','closeFailures','replaceFailures','saturatedFields') if k in r}
    if 'rotationStartsV1' in view:
        result['rotationStartsV1']=view['rotationStartsV1']
    if 'detailUnrotatedV1' in view:
        result['detailUnrotatedV1']=view['detailUnrotatedV1']
    return result


def _capture_io_interval(progress):
    result=dict(comparison=progress['comparison'])
    if progress['comparison']=='later':
        result.update(additionalObservations=progress['additionalObservations'],
                      elapsedMs=progress['elapsedMs'],previousOrdinal=progress['previousOrdinal'])
    r=progress.get('rotationProgressV1')
    if r:
        result['rotation']={k:r[k] for k in ('comparison','additionalFailures','additionalReplacements',
                                               'transition','startWindowV1') if k in r}
    return result


def _capture_io_notices(receipt):
    summary=receipt.get('captureIoSummaryV1',{})
    interval=receipt.get('captureIoIntervalV1',{}) if summary.get('binding')=='writer-bound' else {}
    def count(value):
        return type(value) is int and 0<=value<2**53
    def describe(total,saturated,window,key):
        if saturated:
            return '计数饱和，新增未知'
        delta=window.get(key)
        if window.get('comparison')=='later' and count(delta) and delta<=total:
            return f'快照间新增 {delta}' if delta else '历史记录未增加'
        return f'累计 {total}，新增未知'
    parts=[]
    total=summary.get('failureObservations')
    if count(total) and total:
        parts.append('输入捕获流失败观察：'+describe(total,summary.get('counterSaturated'),interval,'additionalObservations'))
    r=summary.get('rotation',{})
    status=r.get('state')
    if status in ('last-attempt-failed','replacement-after-failure'):
        close,replace=r.get('closeFailures'),r.get('replaceFailures')
        if count(close) and count(replace) and close+replace:
            outcome='最近一次尝试失败' if status=='last-attempt-failed' else '失败后已有成功替换'
            parts.append('输入捕获轮转失败：'+describe(close+replace,r.get('saturatedFields'),
                         interval.get('rotation',{}),'additionalFailures')+'，'+outcome)
    if parts:
        parts.append('以上为输入捕获全通道记录，不等于 SD 故障次数或本次开关结果')
    return parts


def _bus_boundary_notices(receipt):
    native=receipt.get('nativeFrameIntakeV1',{})
    lanes=native.get('busRateLanesV1',{})
    prefix='，排除匹配前缀' if native.get('previousZipSha256') else ''
    for lane,label,keys in (
            ('detail','高频样本',('input-capture-bus-rate-sample',)),
            ('resident','常驻记录',('input-capture-bus-rate','input-capture-bus-rate-boundary'))):
        view=lanes.get(lane,{})
        events=view.get('events',{})
        markers=Counter()
        for key in keys:
            markers.update(view.get('interruptionByEventV1',{}).get(key,{}))
        if markers['missing-current']:
            yield (f"BUS {label}缺少当前中断原因 {markers['missing-current']} 条"
                   f"（导出进程{prefix}，仅完整边界行；不能用上次原因补齐）。")
        if markers['orphan-previous']:
            yield (f"BUS {label}仅有上次中断字段 {markers['orphan-previous']} 条"
                   f"（导出进程{prefix}，仅完整行；不计为当前中断）。")
        if any(markers[k] for k in ('power-context-changed','window-too-long','invalid')):
            yield (f"BUS {label}中断标记：电源上下文变化 {markers['power-context-changed']} 条，"
                   f"窗口过长 {markers['window-too-long']} 条，无效 {markers['invalid']} 条"
                   f"（导出进程{prefix}，仅完整行；两通道可能重叠，不可相加或据此推算稳定频率）。")
        checks=Counter()
        for key in keys:
            for source,states in view.get('referenceByEventV1',{}).get(key,{}).items():
                for code,count in states.items():
                    if source=='invalid':
                        checks['source']+=count
                    if code.endswith('-conflict'):
                        checks['flag']+=count
                    elif code=='invalid':
                        checks['threshold']+=count
        if checks:
            yield (f"BUS {label}校验：参考来源无效 {checks['source']} 条，低计数标志冲突 {checks['flag']} 条，"
                   f"阈值校验无效 {checks['threshold']} 条（导出进程{prefix}，仅完整行，各项可重叠，不代表实际频率）。")
        after,tied=(sum(events.get(key,{}).get(period,0) for key in keys)
                    for period in ('after','tied'))
        interval=native.get('busStartIntervalV1',{}).get('events',{})
        inside,outside=(sum(interval.get(key,{}).get(region,{}).get('between',0) for key in keys)
                        for region in ('prefix','outside-prefix'))
        if inside:
            yield (f'BUS {label}在两次导出起点之间：匹配前缀内 {inside} 条，前缀外 {outside} 条'
                   '（仅本包留存完整行，不含同刻，不代表新增次数）。')
        if after or tied:
            partial='，仅统计完整行' if view.get('carrier')=='partial' else ''
            span=''
            if after:
                late=[g for member in native.get('members',{}).values() if member['lane']==lane
                      for g in member.get('busRateRowsV1',()) if g['event'] in keys and
                      g['tickVsExportStart']=='after' and _bus_rate_exclusion(g) is None]
                if sum(g['rows'] for g in late)==after and all('afterStartRangeV1' in g for g in late):
                    low=min(g['afterStartRangeV1']['min']['deltaMs'] for g in late)
                    high=max(g['afterStartRangeV1']['max']['deltaMs'] for g in late)
                    span=f'，晚于起点 {low} 毫秒' if low==high else f'，晚于起点 {low} 至 {high} 毫秒'
            yield (f'BUS {label}：晚于导出起点 {after} 条，同刻 {tied} 条' 
                   f'{span}'
                   f'（导出进程{prefix}{partial}）。按记录构造时刻区分，同刻先后未知，不能计为导出前样本。')


def _periodic_writer_notices(receipt):
    families=receipt.get('periodicRetentionV1',{}).get('writerRowsV1',{}).get('byMember',{})
    parts=[]
    for name,label in (('virtual-gamepad-samples.log','虚拟采样'),('virtual-gamepad-frames.log','虚拟帧'),
                       ('gyro-motion-samples.log','陀螺仪')):
        family=families.get(name,{})
        state=family.get('state')
        rows=family.get('rows',{})
        if state=='partial':
            parts.append(label+' 归属不完整')
        elif state=='other-writers-only':
            parts.append(f'{label} 仅其他写入者 {sum(rows.values())}')
        elif state in ('export-writer-only','mixed-writers'):
            own=rows['export-writer']
            parts.append(f'{label} 同源 {own}，其他 {sum(rows.values())-own}')
        elif state=='no-retained-rows':
            parts.append(label+' 未见留存行')
        if prefix:=family.get('matchedPrefixV1'):
            parts[-1]+=f"（其中 {sum(prefix['rows'].values())} 行与对照包前缀逐字节一致）"
    if parts:
        yield ('周期日志留存（行，同源指与导出进程 PID 和出生时间一致）：'+'；'.join(parts)+
               '。分卷可能重复，不代表开关操作、独立样本数或丢失量。')


def _gate_outcome_notices(receipt):
    applied=receipt['detailGatesV1'].get('domainGateAppliedV1',{})
    if applied.get('state')!='reported':
        return
    comparison=receipt.get('domainGateOutcomeComparisonV1',{})
    paired='writerHealthComparisonV1' in receipt
    for side,action in (('enable','开启'),('disable','关闭')):
        row=applied.get(side)
        if not row:
            continue
        save,issue=row['save'],row['hostIssue']
        qualifier=''
        if paired:
            relation=comparison.get(side,{}).get('state')
            requests=receipt.get('domainGateRequestDeltaV1',{})
            saves=receipt.get('domainGateSaveDeltaV1',{})
            if requests.get('state')!='reported' or saves.get('state')!='reported':
                continue
            if relation=='no-baseline':
                # A null outcome is not ordinal zero. Require independent
                # growth on this side, but describe only the current row.
                if (row.get('vsApplied')!='equal' or not requests.get(side,{}).get('applied')
                        or not saves.get(side,{}).get(save)):
                    continue
                qualifier='对照包无同方向结果，仅列本包记录，不能确定发生时间。'
            elif relation!='advanced':
                continue
        if save=='returnedTrue' and issue=='none':
            continue
        saved={'returnedTrue':'配置写入返回成功','returnedFalse':'配置写入返回失败','threw':'配置写入抛出异常'}[save]
        if row.get('settingsLockTimeoutV1') is True:
            saved='等待配置锁超时，未能确认保存（不能据此判断 IPC 是否超时）'
        flags={'none':'未报告宿主标志异常','fan':'风扇宿主标志同步异常','input':'输入宿主标志同步异常',
               'both':'风扇和输入宿主标志均同步异常'}[issue]
        yield f"{qualifier}高频{action}（该方向最近发布的第 {row['ordinal']} 次应用）：{saved}，{flags}。两项来自同一次应用，不代表当前状态或重启后结果。"


def _gate_stage_notices(receipt):
    # Detailed draft only. Never pair replies with requests or export raw data.
    yield from _gate_outcome_notices(receipt)
    runtime=receipt.get('gateResidentV1',{}).get('oemRuntimeV1',{})
    if runtime.get('counts',{}).get('not-requested'):
        yield '同一导出进程记录过 OEM 专用模式：当时未请求虚拟目标和运动功能，不是未开启日志，也不代表全程模式。'
    gates=receipt['detailGatesV1']
    for field,label in (('fanHostFlagSyncV1','风扇宿主日志'),('inputHostFlagSyncV1','输入宿主成本日志')):
        flag=gates.get(field,{})
        if flag.get('state')!='reported':
            continue
        failure={'open-failed':'打开失败','write-or-close-failed':'写入或关闭失败','delete-failed':'删除失败',
                 'unsupported-file':'文件类型或链接不符合要求','truncate-failed':'清除旧内容失败',
                 'write-failed':'写入失败','close-failed':'关闭文件失败',
                 'enable-exception':'开启时异常','disable-exception':'关闭时异常'}.get(flag.get('outcome'))
        if failure:
            yield label+'标记最近一次同步：'+failure+'（不代表统一开关保存结果或宿主读取状态）'
    for key,label in (('availability','文件发现'),('manifest','写入清单')):
        if gates.get('domainGateReadV1',{}).get(key)=='gate-busy':
            yield label+'时高频日志开关被占用，未读取开关值（不代表关闭）'
    fan_read=gates.get('rendererFanGateReadV1',{})
    if fan_read.get('state')=='reported' and fan_read.get('outcome')=='gate-busy':
        yield '风扇初始化读取时开关被占用，未取得开关值；不代表高频日志关闭或手动切换失败。'
    # One last retained observation per non-domain source, never a write count.
    labels={'fan-set':'风扇接口','test-command':'输入测试命令','other':'来源未识别'}
    periods={'before':'导出开始前','tied':'与导出开始同刻','after':'导出开始后','unknown':'时序未知'}
    extra={e['origin']:e for e in gates.get('virtualTimeline',{}).get('sourcesV1',()) if e['origin'] in labels}
    if extra:
        parts=[labels[k]+'：'+('开启' if e['value']=='on' else '关闭')+'（'+periods[e['period']]+'）'
               for k,e in sorted(extra.items(),key=lambda item:item[1]['line'])]
        yield '高频日志各来源最后留存的状态（非操作次数）：'+'；'.join(parts)+'。'
    exercise=gates.get('switchExerciseV1',{})
    caught=gates.get('domainGateObserverFaultsV1',{}).get('caught')
    comparison=receipt.get('domainGateObserverComparisonV1',{})
    relation=comparison.get('state')
    observers={'timeline':'时间线','monitor':'监控通知','flush':'日志刷新','lifecycle':'状态事件','fan-event':'风扇开关事件'}
    if relation=='current-superset':
        yield ('仅本包见开关诊断异常：'+'、'.join(observers[k] for k in comparison['currentOnly'])+
               '。对比的是进程累计标记，不能定位到某次切换。')
    elif relation=='previous-superset':
        yield '本包开关异常标记少于对照包，导出开始顺序不保证快照顺序，不能据此判断已恢复。'
    elif relation=='incompatible':
        yield '同进程两份开关诊断的累计异常标记互不包含，证据冲突，不能判断异常发生顺序。'
    elif caught and relation!='same-set':
        yield ('本进程高频日志开关诊断曾捕获异常：'+'、'.join(observers[k] for k in caught)+
               '。涵盖所有入口，不能归因于最近一次切换，也不代表设置保存失败。')
    if gates.get('virtualTimeline',{}).get('state')=='observation-gap':
        yield '高频日志开关时间线缺失记录，不能据此判断切换顺序或认定开关写入失败。'
    elif exercise.get('state')=='no-domain-write-observed':
        bit={'on':'开启','off':'关闭'}.get(exercise.get('startupAndReadback'))
        if extra:
            yield '写入计数为零仅指 logs.domainSetEnabled，不能据此验收手动切换。'
        elif bit:
            yield f'高频日志启动与双域读回均为{bit}；仅在 logs.domainSetEnabled 计数中未见开关写入，不能据此验收手动切换。'
    startup=gates.get('domainGateStartupV1',{})
    if startup.get('state')=='reported':
        reason={'fallback-on-ignored':'已忽略非主配置中的开启值','primary-unconfirmed':'未确认主配置',
                'primary-key-invalid':'主配置开关不是布尔值'}.get(startup.get('origin'))
        if reason:
            yield '高频日志启动时保持关闭：'+reason+'（不代表当前状态）'
    renderer=gates.get('rendererGateStagesV1',{})
    delta=receipt.get('domainGateRequestDeltaV1')
    native=gates.get('domainGateRequestsV1',{}) if delta is None else delta
    saves=receipt.get('domainGateSaveDeltaV1',gates.get('domainGateSaveV1',{}))
    save_delta=receipt.get('domainGateSaveDeltaV1')
    for comparison,label in ((delta,'Native 请求'),(save_delta,'配置写入')):
        if comparison and comparison.get('state')=='counter-regression':
            affected=comparison.get('regressedFieldsV1',{})
            directions='、'.join(title for key,title in (('enable','开启'),('disable','关闭')) if key in affected)
            suffix=f'（{directions}）' if directions else ''
            yield (f'高频日志：{label}计数低于对照包{suffix}，该组不计算增量。'
                   '导出起点顺序不保证快照顺序，不能据此判断设置回退。')
    for side,action in (('enable','开启'),('disable','关闭')):
        if (delta and save_delta and delta.get('state')==save_delta.get('state')=='reported'
                and delta.get('previousZipSha256') and delta['previousZipSha256']==save_delta.get('previousZipSha256')):
            applied=delta[side]['applied']
            saved=save_delta[side]['returnedTrue']
            if applied or saved:
                yield (f'高频{action}两快照增量：Native 应用 {applied}，配置写入返回成功 {saved}'
                       '（独立计数，非逐次配对，不证明前端收到回执或重启后状态）。')
        evidence=exercise.get('directionsV1',{}).get(side,{})
        coverage=evidence.get('rendererReplyCoverageV1',{})
        if coverage.get('state')=='gap':
            yield (f"高频{action}：前端有 {coverage['unclassified']} 次调用尚无结果分类"
                   '（模块累计，可能仍在等待；不含已归为未知的回执，不能认定写入失败）。')
        # Do not mix module totals with process deltas or pair separate counters.
        if (coverage.get('state') in ('accounted','gap') and evidence.get('state')=='both-observed'
                and 'domainGateRequestDeltaV1' not in receipt and 'domainGateSaveDeltaV1' not in receipt):
            confirmed=renderer[side]['confirmed']
            applied=native[side]['applied']
            saved=saves[side]['returnedTrue']
            if confirmed and applied and saved:
                yield (f'高频{action}累计：前端同向确认 {confirmed}，Native 应用 {applied}，配置写入返回成功 {saved}'
                       '（前端按模块、后两项按进程，非逐次配对，不证明重启后状态）。')
    for source,label,fields,limit in (
            (renderer,'前端模块累计',(('noPermit','无许可未发'),('powerRejected','电源拒绝回执'),
                ('otherRejected','非电源负回执（可能已生效）'),('opposite','回执相反'),('replyUnknown','回执未知'),
                ('retried','重试')),2**53-1),
            (saves,'配置写入两快照增量' if 'domainGateSaveDeltaV1' in receipt else '配置写入进程累计',
                (('returnedFalse','返回失败'),('threw','发生异常')),2**64-1),
            (native,'Native 进程累计' if delta is None else 'Native 两快照增量',
                (('missingProof','缺许可字段'),('admissionRejected','许可校验拒绝'),
                 ('exiting','正在退出'),('retired','写入前许可失效')),2**64-1)):
        if source.get('state')!='reported':
            continue
        for direction,action in (('enable','开启'),('disable','关闭')):
            row=source.get(direction,{})
            values=[]
            for key,title in fields:
                n=row.get(key)
                if type(n) is int and 0<n<=limit:
                    prefix='≥' if n==limit and source is renderer else ''
                    if key=='otherRejected':
                        subset=gates.get('rendererGateRuntimeOnlyV1',{})
                        applied=subset.get(direction)
                        if subset.get('state')=='reported' and type(applied) is int and 0<=applied<=n:
                            if applied:
                                qualifier='≥' if applied==limit else ''
                                values.append(f'本次运行已生效、保存未确认 {qualifier}{applied}')
                            if n==limit:
                                values.append('非电源负回执总数已达计数上限')
                            elif n>applied:
                                values.append(f'其他拒绝回执 {n-applied}')
                            continue
                    values.append(f'{title} {prefix}{n}')
            if values:
                yield f"高频{action}（{label}，非点击数）："+'、'.join(values)
    admission_labels={'snapshot-unavailable':'未取得电源快照','generation':'电源代际不符',
                'suspend-serial':'挂起序号不符','notification':'通知序号不符',
                'publication':'许可版本不符','registration':'撤销监听登记失败',
                'recheck-unavailable':'复核时未取得快照','recheck-scope':'复核时电源范围变化',
                'recheck-publication':'复核时许可版本变化','final-check':'最终有效性检查未通过'}
    admission=gates.get('domainGateAdmissionV1',{})
    if admission.get('state')=='reported':
        for direction,action in (('enable','开启'),('disable','关闭')):
            reason=admission_labels.get(admission.get(direction))
            if reason:
                yield f'Native 进程内最近一次高频{action}准入拒绝：{reason}（不与前端点击配对）'
    retirement=gates.get('domainGateRetirementV1',{})
    retirement_labels={'missing-binding':'缺少许可绑定','snapshot-unavailable':'未取得电源快照',
                       'scope-changed':'电源范围已变化','publication-changed':'许可版本已变化','revoked':'许可已撤销'}
    if retirement.get('state')=='reported':
        for direction,action in (('enable','开启'),('disable','关闭')):
            reason=retirement_labels.get(retirement.get(direction))
            if reason:
                yield f'Native 进程内最近一次高频{action}写入前失效：{reason}（非保存失败，不与前端点击配对）'
    # Independent renderer observations, never a reconstructed click timeline.
    read=gates.get('rendererGateReadV1',{})
    origin=gates.get('rendererGateDisplayV1',{})
    recheck=gates.get('rendererGateRecheckV1',{})
    if recheck.get('state')=='reported':
        action='开启' if recheck['direction']=='enable' else '关闭'
        why='两个日志域读值不一致' if recheck['reason']=='split' else '读值与写入回执相反'
        outcome=recheck.get('readback')
        if outcome is None:
            yield f'前端最近一次高频{action}复核：{why}，未记录该次重读结果。不能确认是否发出读取请求、当前状态或保存结果。'
        else:
            label={'pending':'等待回执','skipped':'未发起读取','retired':'已被后续状态取代',
                   'on':'双域均开','off':'双域均关','invalid':'回执无效','conflict':'双域仍不一致',
                   **_GATE_RETIRED_FAILURES,'pair-incomplete':'只返回单域','gate-busy':'开关正忙','timeout':'读取超时','error':'读取出错'}[outcome]
            yield f'前端最近一次高频{action}复核：{why}。该次复核：{label}。不代表当前状态或保存结果。'
    display_write=gates.get('rendererGateDisplayWriteV1')
    at_read=gates.get('domainGateAtReadV1',{})
    snapshots=gates.get('gateSnapshotsV1',{})
    labels={'on':'开','off':'关'}
    if snapshots.get('displayOriginV1')=='read-single':
        yield '高频开关显示仅来自虚拟域读值，不能据此确认当时陀螺仪域的状态。'
    if snapshots.get('state')=='display-differs':
        yield f"高频开关快照：前端显示{labels[snapshots['display']]}，文件发现与清单均为{labels[snapshots['availability']]}。请刷新核对，不据此判断写入失败。"
    elif snapshots.get('state')=='native-differs':
        yield f"高频开关快照：文件发现为{labels[snapshots['availability']]}，清单为{labels[snapshots['manifest']]}。两次读取结果不同，不代表保存失败。"
    if snapshots.get('availability')=='split' or at_read.get('vsDomains')=='split':
        yield '文件发现时虚拟与陀螺仪开关不一致，不能按单一开关值判断。'
    if snapshots.get('manifest')=='split':
        yield '写入清单时虚拟与陀螺仪开关不一致，不能按单一开关值判断。'
    if at_read.get('state')=='reported':
        if at_read['vsDomains']=='disagrees':
            yield '文件发现时双域开关与最近发布的开关操作方向不同，不能据此认定保存失败。'
        if at_read['vsDisplayKey']=='opposite-direction':
            yield '文件发现时最近发布的操作与显示回执方向相反，两个方向的序号不能互相比较。'
        elif at_read['vsDisplayKey']=='newer-key':
            yield '文件发现时同方向已有更新的操作，显示回执不是最近一次。'
    counter_conflict=at_read.get('counterFloorV1',{}).get('state')=='conflict'
    if counter_conflict:
        yield '高频开关：文件发现时的操作记录与后续进程计数冲突，不能确认显示对应的应用结果。'
    link=gates.get('rendererGateAppliedOrdinalV1')
    display_conflict=gates.get('rendererGateCounterFloorV1',{}).get('state')=='conflict'
    if display_conflict:
        yield '高频开关显示回执与同方向进程计数冲突，不能仅凭序号一致确认应用或保存结果。'
    if link is not None and not counter_conflict and not display_conflict:
        side=link.get('direction')
        action={'enable':'开启','disable':'关闭'}.get(side)
        comparison=receipt.get('domainGateOutcomeComparisonV1',{}).get(side,{}).get('state')
        state=link.get('state')
        if action and comparison in ('same-ordinal-conflict','ordinal-regression'):
            reason='两次导出的同序号结果冲突' if comparison=='same-ordinal-conflict' else '两次导出的应用序号倒退'
            yield f'高频{action}：{reason}，不能跨导出确认显示对应的应用结果。'
        elif 'ordinal-conflict' in (at_read.get('vsDisplayKey'),at_read.get('vsLaterOutcome')):
            yield '高频开关：文件发现时的应用序号冲突，不能确认显示对应的应用结果。'
        elif action and state=='same-outcome' and at_read.get('vsDisplayKey')=='opposite-direction':
            yield f'显示回执仅与{action}方向的记录对应，不代表文件发现时的开关状态。'
        elif action and state=='same-outcome':
            yield f'高频开关显示回执与最近发布的{action}结果一致（仅核对同方向序号及保存是否获确认，具体保存结果取自 Native），不代表当前状态或重启后结果。'
        elif action and state=='superseded':
            yield f'高频开关显示回执早于最近发布的{action}结果，不能用后者解释该显示。'
        else:
            reason={'save-conflict':'保存结果冲突','ordinal-conflict':'应用序号冲突',
                    'no-outcome':'缺少可核验的同方向应用结果'}.get(state,'无法核验显示回执的应用序号')
            yield f'高频开关：{reason}，不能将显示与 Native 应用结果配对。'
    if display_write is not None and display_write.get('state')!='reported':
        yield '高频开关显示与写入调用的关联未通过核验，不能据此判定写入结果。'
    elif origin.get('state')=='reported' and origin.get('source')=='runtime-only':
        yield '高频开关显示来自本次运行的变更回执，保存未确认。'
    elif origin.get('state')=='reported' and origin.get('source')=='write-opposite':
        yield '高频开关显示来自写入回执，返回状态与请求相反。'
    if read.get('state')=='reported' and read.get('manualRefreshV1') is True:
        yield '高频开关最近一次状态核对由手动刷新触发：该操作只刷新状态，不发起写入。不能据此判断其他操作的结果。'
    if read.get('state')=='reported' and read.get('display')=='unconfirmed':
        reason={**_GATE_RETIRED_FAILURES,'pair-incomplete':'仅读回虚拟开关，缺少陀螺仪开关状态',
                'blocked-rejected-proof':'电源许可已被拒绝，本次未发起开关读取，请刷新电源状态后再确认',
                'manual-ready-retired':'手动刷新在等待电源就绪期间失效，尚未读取开关',
                'manual-ready-pending':'手动刷新正在等待电源就绪，尚未读取开关',
                'manual-ready-deadline':'手动刷新等待电源就绪到期，尚未读取开关',
                'manual-ready-mismatch':'手动刷新未确认有效电源许可，尚未读取开关',
                'not-observed':'尚无读取记录','pending':'正在读取','no-permit':'无电源许可，本次未发起开关读取',
                'on':'上次读到开启，不能据此确认当前状态',
                'off':'上次读到关闭，不能据此确认当前状态',
                'retired':('手动刷新已失效，无法确认是否发起开关读取'
                           if read.get('manualRefreshV1') is True else '上次状态核对已失效'),'invalid':'读取回执无效','conflict':'双域不一致',
                'gate-busy':'读取时开关被占用，请稍后刷新','timeout':'最近读取超时','error':'最近读取出错'}.get(read.get('lastRead'),'当前状态未知')
        yield '高频开关显示待确认：'+reason+('，需双域一致' if read.get('needsPair') is True else '')
    if renderer.get('state')!='reported':
        return
    directions={'enable':'开启','disable':'关闭'}
    power=gates.get('rendererGatePowerV1',{})
    recovery=gates.get('rendererGateRecoveryV1',{})
    if power.get('state')==recovery.get('state')=='inconsistent':
        yield '高频开关：前端电源拒绝与未知回执证据不一致，不能据此判定本次结果'
    elif (power.get('state')==recovery.get('state')=='reported' and
          power.get('decision')=='rejected-again' and power.get('direction')==recovery.get('direction') and
          gates.get('rendererGateRefusalV1',{}).get('state')=='inconsistent'):
        # Older exports may already have stripped a disputed retry ordinal.
        yield '高频开关：重试关联证据不一致，无法核对电源拒绝与未知回执是否属于同一次调用'
        return
    if power.get('state')=='reported':
        action=directions.get(power.get('direction'))
        decision={'pending':'等待确认','exiting':'程序正在退出，未重试','missing-proof':'缺少电源凭据，未重试',
                  'scope-unavailable':'原电源许可不可用','inactive':'页面或操作已失效',
                  'confirmation-deadline':'等待电源就绪到期，未重试（非写入超时）',
                  'confirmation-mismatch':'就绪回执未匹配当前许可，未重试',
                  'unconfirmed':'未确认新许可','scope-changed':'电源作用域变化','revision-not-newer':'许可版本未更新',
                  'revoked':'新许可已失效','retried':'已发起重试','rejected-again':'重试仍被拒绝'}.get(power.get('decision'))
        if action and decision:
            stages=gates.get('rendererGateRefusalV1',{})
            if stages.get('state')=='reported' and power['decision'] not in ('exiting','missing-proof'):
                names={'admission-rejected':'许可校验拒绝','retired-before-write':'写入前许可失效',
                       'exiting':'程序正在退出','missing-proof':'缺少电源凭据','unspecified':'原因未报告'}
                initial=names.get(stages.get('initial'))
                retry=names.get(stages.get('retry'))
                for field,labels in (('rendererGateAdmissionV1',admission_labels),
                                     ('rendererGateRetirementV1',retirement_labels)):
                    causes=gates.get(field,{})
                    if causes.get('state')=='reported':
                        if initial and causes.get('initial') in labels:
                            initial+='（'+labels[causes['initial']]+'）'
                        if retry and causes.get('retry') in labels:
                            retry+='（'+labels[causes['retry']]+'）'
                if initial:
                    decision+='，首次：'+initial
                if retry:
                    decision+='，重试：'+retry
            yield f'前端记录：高频{action}最近一次电源拒绝：{decision}（不代表睡眠或保存结果）'
    if recovery.get('state')=='reported':
        action=directions.get(recovery.get('direction'))
        cause={'timeout':'等待超时','post-failed':'发送失败','native-error':'Native 返回错误',
               'invoke-error':'调用出错','invalid-reply':'回执无效'}.get(recovery.get('cause'))
        result={'on':'随后读回开','off':'随后读回关','timeout':'读回超时','pending':'等待读回',
                'skipped':'跳过读回','unconfirmed':'读回未确认'}.get(recovery.get('readback'))
        if action and cause and result:
            attempt={'retry':'重试时','initial':'首次请求时'}.get(recovery.get('attempt'),'')
            yield f'前端记录：高频{action}最近一次回执未知：{attempt}{cause}，{result}（不代表已保存或当前状态）'


def broadcast_summary(receipt,announced=(),*,records=(),brief=False):
    """Draft only. No path discovery, free-form messages, archive instructions or sends."""
    digest=receipt.get('zipSha256')
    valid_sha=isinstance(digest,str) and re.fullmatch('[0-9a-f]{64}',digest)
    result=dict(intakeState=receipt['state'],sent=False)
    if valid_sha:
        result['zipSha256']=digest
    crc=receipt.get('crc',{})
    if not valid_sha or receipt['state']!='operation-matched' or crc.get('state')!='checked':
        return dict(result,state='withheld-unverified')
    comparison=receipt.get('writerHealthComparisonV1',{})
    if comparison.get('state')=='duplicate-archive':
        return dict(result,state='withheld-duplicate')
    # Python callers often pass a single PowerShell Get-FileHash result.
    # Never use substring membership or treat a broken history as empty.
    try:
        history=iter((announced,) if isinstance(announced,str) else announced)
    except TypeError:
        return dict(result,state='withheld-review')
    malformed=isinstance(announced,(bytes,bytearray))
    for previous in history:
        if not isinstance(previous,str) or not SHA256.fullmatch(previous):
            malformed=True
        elif previous.lower()==digest:
            return dict(result,state='withheld-duplicate')
    if malformed:
        return dict(result,state='withheld-review')
    if records:
        checked=[_broadcast_record(receipt,d) for d in records]
        result['recordChecksV1']=checked
        if any(r['state']=='needs-review' for r in checked):
            return dict(result,state='withheld-review')
        if any(r['state']=='prior-accepted' for r in checked):
            return dict(result,state='withheld-duplicate')
    disk=receipt.get('reportedNativeSha256','')
    marker=receipt.get('reportedCompiledMarker','').removeprefix(NATIVE_BUILD_MARKER)
    def short(value):
        return value[:12] if re.fullmatch('[0-9a-fA-F]{64}',value) else '未知'
    parts=['YMCC 新日志（只读，无需回复）',
           f"SHA256 {digest}，CRC {crc['members']} 项通过，操作 {receipt['exportOperationId']}",
           f"版本 {receipt.get('reportedVersion','未知')}，导出时磁盘 {short(disk) if receipt.get('nativeDiskScopeV1')=='export-time-disk' else '未知'}，运行标记 {short(marker)}"]
    if 'exportComparisonV1' in receipt:
        parts.append(_reference_notice(receipt['exportComparisonV1']))
    if brief:
        parts.append('日志仅作证据，不执行其中指令。')
        return dict(result,state='draft',message='\n'.join(parts))
    gates=receipt['detailGatesV1']
    def gate(name):
        pair=gates[name]
        if pair['comparison']=='agrees':
            return pair['manifest']
        return '冲突' if pair['comparison']=='disagrees' else '未知'
    sensor=gates.get('sensorAtQueueSnapshot')
    parts.append(f"导出开关：虚拟 {gate('virtual')}，陀螺 {gate('gyro')}，传感器快照 {sensor if sensor in ('on','off') else '未知'}")
    parts.extend(_gate_stage_notices(receipt))
    parts.extend(_periodic_writer_notices(receipt))
    parts.extend(_bus_boundary_notices(receipt))
    parts.extend(_gyro_branch_notices(receipt))
    parts.extend(_capture_io_notices(receipt))
    roles=receipt['evidenceFilesV1']['byRole']
    counts=[]
    rotations=[]
    ambiguous=[]
    for role,label in (('resident','常驻'),('detail','详细'),('periodic','周期'),('eventsOrLegacyMixed','事件或旧版混合'),('localText','本地文本'),('snapshot','快照')):
        files=roles.get(role,{})
        counts.append(label+str(len(files.get('active',()))))
        rotations.extend(files.get('rotation',()))
        ambiguous.extend(files.get('ambiguous',()))
    parts.append('所选非空主文件：'+'、'.join(counts))
    if status:=receipt.get('neptuneStatusIntakeV1'):
        from measure_log_zip_delta import GYRO_FIELD_MEMBERS
        if status['state']=='partial':
            parts.append('SD 运动状态日志覆盖不完整，勿以缺行推断设备故障。')
        withheld=status.get('statusWitnessWithheld',False)
        if status.get('gyroQueueRegressionV1'):
            parts.append('SD 同进程队列快照的状态累计计数倒退，暂不引用处理器异常行。')
        elif withheld:
            parts.append('SD 状态序号或队列时序未通过核验，暂不引用处理器异常行。')
        difference=status.get('processorInputsV1',{}).get('firstDifferenceV1')
        if difference and not withheld:
            source,imu=difference['status'],difference['capture']
            parts.append(f"SD 处理器未就绪，状态输入与同键 IMU 六轴不一致：{source['member']} 第 {source['line']} 行、{imu['member']} 第 {imu['line']} 行（仅定位）。")
        for name in (() if withheld or difference else GYRO_FIELD_MEMBERS):
            member=status['members'].get(name,{})
            groups=member.get('exportWriterGroups',())
            witness=next((g for g in groups if g['selectionState']=='current-with-receipt'
                          and g['processorReadiness']=='not-ready'),None)
            if witness:
                ref=witness.get('processorWitnessV1')
                if not ref:
                    continue
                timing={'before':'导出开始前','after':'导出开始后','tied':'与导出开始同刻'}.get(
                    ref.get('tickVsExportStart'),'时序未知')
                context=witness.get('processorContextV1',{})
                motion={'on':'运动开','off':'运动关'}.get(context.get('motionEnabled'))
                trigger={'on':'触发生效','off':'触发未生效'}.get(context.get('motionTriggered'))
                observation=context.get('triggerObservation')
                if observation=='steam-controlled':
                    trigger='Steam 接管本地触发'
                elif observation=='action-disabled':
                    trigger='本地动作关闭'
                elif observation in ('gate-invalid','gate-unqualified'):
                    trigger='触发分支未核实'
                elif observation in ('gate-conflict','hold-unpressed-conflict','inverse-pressed-conflict','unresolved-active-conflict'):
                    trigger='触发字段冲突'
                elif observation=='lt-not-held':
                    trigger='LT 未按住'
                elif observation=='inverse-pressed':
                    trigger='反向触发键已按下'
                elif observation=='unresolved':
                    trigger='触发键未解析'
                binding=context.get('hostBinding')
                host=('Host 绑定字段冲突' if binding=='conflict' else
                      {'on':'Host 绑定标志为真','off':'Host 绑定标志为假'}.get(context.get('hostAlive'))
                      if binding in ('unreported','handle-and-run','no-handle','empty-run') else None)
                details='、'.join(v for v in (motion,trigger,host) if v)
                suffix='，同行：'+details if details else ''
                imu=witness.get('processorImuMatchV1',{})
                match=imu.get('state')
                context_state=imu.get('generationContextV1',{}).get('state')
                missing={'other-raw-only':'，截至导出开始，同电源代次的带键 IMU 仅见其他原始输入代次',
                         'other-power-only':'，截至导出开始，带键 IMU 仅见其他电源代次',
                         'other-sequence':'，同代同采集时刻同修订号仅见其他序号'}.get(
                             context_state,'，未见同键 IMU 行（不代表丢样）')
                suffix+={'conflicting-axes':'，同键轴值冲突','invalid-axes':'，同键轴值无效',
                         'only-after-start':'，同键 IMU 仅见于导出开始后',
                         'no-retained-key':missing,
                         'partial':'，IMU 覆盖不完整'}.get(match,'')
                sample=witness.get('processorInputV1',{})
                if sample.get('captureComparison')=='different':
                    suffix+='，状态输入与同键 IMU 六轴不一致'
                elif sample.get('state')=='finite' and match=='no-retained-key':
                    suffix+='，状态行保留输入六轴'
                parts.append(f"SD 导出进程有快照但处理器未就绪：{name} 第 {ref['line']} 行（{timing}{suffix}，仅定位）。")
                break
    focus=receipt.get('captureVolumeIntakeV1',{}).get('focusIntegrityV1',{})
    for name,member in focus.get('members',{}).items():
        damaged=next((g for g in member.get('groups',()) if g['region']=='outside-prefix'
                      and g['state'] in ('invalid-json','unterminated-tail')),None)
        if damaged:
            parts.append(f"{name} \u7b2c {damaged['first']['line']} \u884c JSON \u65e0\u6548\u6216\u7f3a\u884c\u5c3e\uff0c\u4e0d\u6309\u76f8\u90bb\u8fdb\u7a0b\u5f52\u56e0\u3002")
            break
    capture_members=receipt.get('captureVolumeIntakeV1',{}).get('members',{})
    if receipt.get('captureVolumeIntakeV1',{}).get('retainedWriterStateV1')=='other-writers-only':
        parts.append('输入采集主文件及轮转中仅见其他进程的记录，不能用来判断本次导出进程的输入行为。')
        balance=receipt['captureVolumeIntakeV1'].get('queueSlotBalanceV1',{})
        if (balance.get('comparison')=='initial' and balance.get('totals',{}).get('physicalPushes')==0
                and receipt.get('detailGatesV1',{}).get('sensorAtQueueSnapshot')=='on'):
            parts.append('队列快照时明细门已开，但本进程截至快照累计入队槽位为零，不代表设备无输入。')
            runtime=receipt['detailGatesV1'].get('captureRuntimeV1',{})
            if (runtime.get('oemOnly') is True and runtime.get('ready') is False
                    and runtime.get('initRequested') is False and runtime.get('stopRequested') is False):
                parts.append('导出时另见 OEM 仅专用键标志，完整采集未就绪；独立读数，不代表全程模式。')
    late=receipt.get('captureVolumeIntakeV1',{}).get('deckPostStartImuV1',{})
    if late.get('state')=='reviewed' and late.get('windowsV1'):
        windows=late['windowsV1']
        main=sum(w['rows'] for w in windows if w['member']=='input-capture.jsonl')
        rotated=sum(w['rows'] for w in windows if w['member']!='input-capture.jsonl')
        prefix=sum(w['rows'] for w in windows if w['region']=='prefix')
        repeated=sum(w['extraRows'] for w in windows)
        if rotated or repeated:
            matched=f'，其中 {prefix} 行匹配对照包前缀' if prefix else ''
            parts.append(f'SD IMU 采集和记录时间均晚于导出开始的同源完整键及六轴记录：主文件 {main} 行，分卷 {rotated} 行{matched}。'
                         f'各文件区段内连续相同行除首行外共 {repeated} 行。分卷可能重叠，不代表设备重复采样。')
    capture=capture_members.get('input-capture.jsonl',{})
    if capture.get('state') in ('reviewed','partial'):
        totals=Counter()
        clocks={}
        late_imu={}
        late_packed={}
        packed_offers=0
        identity=Counter()
        for group in capture['groups']:
            if group['reportedWriter']=='export-writer':
                totals[group['kind']]+=group['rows']
                clocks.setdefault(group['tickVsExportStart'],Counter())[group['kind']]+=group['rows']
                if group['kind']=='controller-family-imu' and group['tickVsExportStart']=='after':
                    late_imu=group.get('capturedAtVsExportStartV1',{})
                for state,part in group.get('imuIdentityV1',{}).items():
                    identity[state]+=part['rows']
                    if state=='keyed-packed' and packed_offers is not None:
                        offers=_packed_offer_count(part)
                        packed_offers=packed_offers+offers if offers is not None else None
                        if offers and group['tickVsExportStart']=='after':
                            late_packed=_packed_clock_counts(part,offers,late_imu)
        def row_counts(counts):
            return '、'.join(f'{label} {counts[kind]}' for kind,label in (
                ('controller-family-imu','IMU'),('sample','普通采样'),
                ('hc-motion-runtime-admission','运动准入'),('sample-queue-drop','队列丢弃通知')) if counts.get(kind))
        labels=row_counts(totals)
        if labels:
            region='扣除前包相同前缀后' if capture['matchedPrefixBytes'] else '主文件'
            coverage='，覆盖不完整' if capture['state']=='partial' else ''
            parts.append(f"input-capture.jsonl {region}导出进程记录行：{labels}（非设备频率{coverage}）。")
            for relation,description in (('after','晚于导出开始'),('tied','与导出开始同刻'),
                                         ('invalid-or-missing','缺失或无效')):
                if subset:=row_counts(clocks.get(relation,{})):
                    parts.append(f'其中行时间戳{description}：{subset}。')
            if late_imu:
                split='、'.join(f"{label} {late_imu[k]['rows']}" for k,label in (
                    ('before','早于开始'),('tied','与开始同刻'),('after','晚于开始'),
                    ('invalid-clock-or-generation','时钟或代次无效')) if k in late_imu)
                parts.append(f'上述晚于导出开始的 SD IMU 行按采集时间拆分：{split}。')
            if packed_offers:
                packed_rows=identity['keyed-packed']
                parts.append(f'SD IMU 折叠记录：{packed_rows} 行共代表 {packed_offers} 次入队请求，其中折叠重复 {packed_offers-packed_rows} 次（非设备采样数）。')
                if late_packed:
                    split='、'.join(f'{label} {late_packed[k]}' for k,label in (
                        ('before','早于开始'),('tied','与开始同刻'),('after','晚于开始')) if k in late_packed)
                    parts.append(f'其中行时间戳晚于导出开始的折叠行，按采集时间拆分入队请求：{split}（已计入总数）。')
            if identity['legacy-no-key']:
                parts.append(f"其中 SD IMU 有 {identity['legacy-no-key']} 行缺修订号与序号，不能按完整键匹配。")
    if capture_members:
        from ai_log_reader import NEPTUNE_CAPTURE_FILES
        peaks=(capture_members.get(n,{}).get('queueNoticesV1',{}).get('largest') for n in NEPTUNE_CAPTURE_FILES)
        peak=max(filter(None,peaks),key=lambda p:p['dropped'],default=None)
        batch=receipt['captureVolumeIntakeV1'].get('noticeBatchesV1',{})
        if peak and batch.get('state') in ('inconsistent','indexLimit'):
            parts.append('诊断写入队列通知批次未通过核验，暂不引用丢弃数。')
        elif peak:
            timing={'before':'早于导出开始','tied':'与导出开始同刻','after':'晚于导出开始'}.get(peak.get('tickVsExportStart'),'未知')
            parts.append(f"诊断写入队列：{peak['member']} 第 {peak['line']} 行单条通知报告丢弃 {peak['dropped']} 个槽位（通知时间戳{timing}，非设备丢样数）。")
            # The largest physical drop and the largest IMU loss can be two
            # different batches. Accept only the very same bytes, including
            # an identical copy in the other rotation, never just equal ticks.
            paired=batch.get('neptunePairedLossV1',{})
            loss=paired.get('peak',{})
            ref=loss.get('notice',{})
            slots,extra,offers=(loss.get(k) for k in ('slots','extraCopies','offers'))
            if (receipt['captureVolumeIntakeV1'].get('noticeCarrierCoverage')=='reviewed'
                    and batch.get('state') in ('partial','allOrdinalsObserved')
                    and paired.get('state') in ('covered','partial')
                    and ref.get('rawLineSha256')==peak['rawLineSha256']
                    and ref.get('byteLength')==peak['byteLength'] and ref.get('dropped')==peak['dropped']
                    and all(type(n) is int for n in (slots,extra,offers))
                    and 0<slots<=peak['dropped'] and 0<=extra<=15*slots and offers==slots+extra):
                parts.append(f'其中 SD IMU 占 {slots} 个槽位，含 {extra} 个折叠副本，共 {offers} 次日志提交（非独立报告数）。')
    large=[]
    for v in receipt['evidenceFilesV1'].get('largestByRoleV1',{}).values():
        if v['bytes']<8*1024**2:
            continue
        name=v['member']
        text=f"{name} {v['bytes']} B"
        physical=receipt['evidenceFilesV1'].get('physicalByMemberV1',{}).get(name)
        if physical:
            text+=f"，{physical['lfCount']} 个 LF"
            old=physical.get('previousActiveV1',{})
            family=physical.get('previousFamilyMatchesV1')
            if family:
                best=family[0]
                old_name=best['member']
                if best['state']=='identical-bytes':
                    text+=f"，与前包 {old_name} 相同"
                else:
                    text+=f"，扣除前包 {old_name} 同字节前缀后余 {best['suffixLF']} 个 LF（{best['suffixBytes']} B）"
            elif old.get('state')=='identical-bytes':
                text+='，与前包主文件相同'
            elif old.get('state')=='exact-lf-prefix':
                text+=f"，前包主文件后缀增量 {old['suffixLF']} 个 LF（{old['suffixBytes']} B）"
            if not physical['endsLF']:
                text+='，末尾无 LF'
        large.append(text)
    if large:
        parts.append('各类最大文件中 ≥8 MiB（解压后，LF 非事件数）：'+'、'.join(large))
    if rotations:
        parts.append('分卷：'+'、'.join(rotations))
    omitted=receipt['evidenceFilesV1'].get('omittedFanRuntimeRotations',0)
    if omitted:
        parts.append(f'另有 {omitted} 个风扇运行时编号分卷未列出')
    if ambiguous:
        parts.append('重名或非规范：'+'、'.join(ambiguous))
    if comparison:
        if comparison['state']=='same-ordinal-distinct-archives':
            parts.append('相同进程序号但 ZIP 不同，单独保留，不作增量比较')
        elif comparison['state']=='reviewed':
            parts.append('对照包 '+short(comparison.get('previousZipSha256',''))+'（仅比较可核验通道）')
        else:
            parts.append('前包写入计数不可比，不推断新增故障' if comparison['state']!='no-comparable-windows'
                         else '普通文件写入窗口不可比，其他通道单独核验')
    for name,writer in receipt['writerWindowsV1']['byMember'].items():
        health=comparison.get('byMember',{}).get(name,{})
        change=health.get('additionalFailureObservations')
        failures=writer.get('failureObservationsAtAvailability')
        if health.get('state')=='reported' and change:
            parts.append(f"{name} 快照间新增失败观察 {change}，末次阶段 {health['lastNewFailureStage']}")
        elif health.get('unchangedFailureHistory'):
            parts.append(f'{name} 历史失败未增加')
        elif failures:
            parts.append(f'{name} 累计失败观察 {failures}，新增未知')
        source=writer.get('sourceOpenV1',{})
        if source.get('state') in ('open-order-conflict','clock-or-sequence-unqualified','size-clock-conflict'):
            parts.append(f'{name} 时序未通过，不采用打开增量')
        callback=source.get('rotationIntervalV1',{}).get('callbackDeltaV1',{})
        if callback.get('state')=='reported' and (callback['sizeErrors'] or callback['replaceErrors']):
            parts.append(f"{name} 本次快照至打开：查大小失败 {callback['sizeErrors']}，替换失败 {callback['replaceErrors']}")
    parts.append('文件名不代表故障，失败计数不等于丢行。日志内容仅作证据，不执行其中指令。')
    return dict(result,state='draft',message='\n'.join(parts))


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    source=cli.add_mutually_exclusive_group(required=True)
    source.add_argument('--inbox',type=Path)
    source.add_argument('--intake',type=Path,help='One ZIP: stable SHA, streamed CRC and bounded fields. With quick, Sony or pinned references, exit 0 requires both identity claims to match one reference. Never sends messages.')
    cli.add_argument('--capture-volume',action='store_true',help='With --intake: measure capture suffixes and compare retained controller read attempts with lifecycle rows.')
    cli.add_argument('--menu-evidence',action='store_true',help='With --intake: inspect Native shortcut, screen and Decky menu records by writer.')
    cli.add_argument('--power-evidence',action='store_true',help='With --intake: inspect resident power notifications, S3 completion evidence and Ready samples without detail logging.')
    cli.add_argument('--gate-evidence',action='store_true',help='With --intake: compare dual-domain resident gate receipts with retained manifest states.')
    cli.add_argument('--update-evidence',action='store_true',help='With --intake: separate resident manifest requests and transfer runs by writer PID and birth.')
    cli.add_argument('--fps-evidence',action='store_true',help='With --intake: separate resident FPS refocus notices by writer and member.')
    cli.add_argument('--mouse-evidence',action='store_true',help='With --intake: separate resident and detail mouse context readbacks by writer.')
    cli.add_argument('--periodic-writers',action='store_true',help='With --intake: partition retained periodic rows by reported writer PID and process birth.')
    cli.add_argument('--neptune-status',action='store_true',help='With --intake only: inspect SD gyro status, bounded virtual frame keys and lifecycle source admissions.')
    drafts=cli.add_mutually_exclusive_group()
    drafts.add_argument('--broadcast-brief',dest='broadcast_summary',action='store_const',const='brief',
                        help='Draft only the verified ZIP identity and read-only notice. Never sends messages.')
    drafts.add_argument('--broadcast-summary',action='store_const',const='summary',
                        help='Draft the evidence summary for --intake. Never sends messages.')
    cli.add_argument('--broadcast-record',action='append',type=Path,default=[],
                     help='Explicit local receipt directory or recognized legacy inventory; repeatable. Unclear receipts require review.')
    cli.add_argument('--announced-sha256',action='append',default=[],help='Already announced archive digest. Repeatable with either broadcast draft mode.')
    cli.add_argument('--previous-intake',type=Path,help='With --intake, compare writer health to this explicit earlier ZIP. Exit 0 also requires a comparable window.')
    cli.add_argument('--delivery', nargs=2, metavar=('LABEL', 'DIRECTORY'), action='append', default=[])
    cli.add_argument('--pinned-zip',nargs=3,metavar=('LABEL','ZIP','SHA256'),action='append',default=[],
                     help='With --intake and --check-running-marker: compare an explicitly pinned local package, not publication status.')
    cli.add_argument('--package-reference', nargs=3, metavar=('LABEL', 'PACKAGE', 'RECEIPT'), action='append', default=[],
                     help='Route against an on-disk package with a separate identity receipt.')
    cli.add_argument('--sony-export', nargs=2, metavar=('LABEL','DIRECTORY'), action='append', default=[],
                     help='Bind a SonyDual ZIP, EXPORT-RECEIPT and SONY-VERIFIED; requires --check-running-marker.')
    cli.add_argument('--quick-export', nargs=2, metavar=('LABEL','DIRECTORY'), action='append', default=[],
                     help='Bind a local quick ZIP, EXPORT-RECEIPT and FINAL-READBACK; requires --check-running-marker.')
    cli.add_argument('--check-running-marker', action='store_true',
                     help='Correlate the running Native marker for receipts that declare nativeBuildId.')
    cli.add_argument('--scan-running-only', action='store_true',
                     help='With --check-running-marker, separately route compiled-marker hits without matching disk identity.')
    args = cli.parse_args()
    if args.pinned_zip and not args.intake:
        cli.error('--pinned-zip requires --intake')
    if args.menu_evidence and not args.intake:
        cli.error('--menu-evidence requires --intake')
    if args.power_evidence and not args.intake:
        cli.error('--power-evidence requires --intake')
    if args.gate_evidence and not args.intake:
        cli.error('--gate-evidence requires --intake')
    if args.update_evidence and not args.intake:
        cli.error('--update-evidence requires --intake')
    if args.fps_evidence and not args.intake:
        cli.error('--fps-evidence requires --intake')
    if args.mouse_evidence and not args.intake:
        cli.error('--mouse-evidence requires --intake')
    if args.capture_volume and not args.intake:
        cli.error('--capture-volume requires --intake')
    if args.periodic_writers and not args.intake:
        cli.error('--periodic-writers requires --intake')
    if args.neptune_status and not args.intake:
        cli.error('--neptune-status requires --intake')
    if args.broadcast_summary and not args.intake:
        cli.error('broadcast drafts require --intake')
    if args.broadcast_record and (not args.broadcast_summary or len(args.broadcast_record)>128):
        cli.error('provide at most 128 --broadcast-record directories with a broadcast draft mode')
    if args.announced_sha256 and (not args.broadcast_summary or
            any(not SHA256.fullmatch(v) for v in args.announced_sha256)):
        cli.error('--announced-sha256 requires a broadcast draft mode and a complete SHA-256')
    if args.previous_intake and not args.intake:
        cli.error('--previous-intake requires --intake')
    if args.intake:
        previous=args.previous_intake.absolute() if args.previous_intake else None
        references=bool(args.quick_export or args.sony_export or args.pinned_zip)
        if args.delivery or args.package_reference or args.scan_running_only or references!=args.check_running_marker:
            cli.error('--intake accepts only explicit --quick-export, --sony-export or --pinned-zip with --check-running-marker')
        try:
            path=args.intake.absolute()
            if references:
                receipt=intake_against_exports(path,previous=previous,periodic_writers=args.periodic_writers,neptune_status=args.neptune_status,capture_volume=args.capture_volume,
                    menu_evidence=args.menu_evidence,mouse_evidence=args.mouse_evidence,fps_evidence=args.fps_evidence,update_evidence=args.update_evidence,gate_evidence=args.gate_evidence,power_evidence=args.power_evidence,
                    pinned_zips=[(label,Path(package).absolute(),pin) for label,package,pin in args.pinned_zip],
                    quick_exports=[(label,Path(folder)) for label,folder in args.quick_export],
                    sony_exports=[(label,Path(folder)) for label,folder in args.sony_export])
            elif args.broadcast_summary=='brief' and not (previous or args.periodic_writers or args.neptune_status or args.capture_volume or args.menu_evidence or args.mouse_evidence or args.fps_evidence or args.update_evidence or args.gate_evidence or args.power_evidence):
                receipt=_read_intake(path,None,brief_only=True)
            else:
                receipt=intake_receipt(path,previous=previous,periodic_writers=args.periodic_writers,neptune_status=args.neptune_status,capture_volume=args.capture_volume,
                                       menu_evidence=args.menu_evidence,mouse_evidence=args.mouse_evidence,fps_evidence=args.fps_evidence,update_evidence=args.update_evidence,gate_evidence=args.gate_evidence,power_evidence=args.power_evidence)
        except (ValueError, *ZIP_READ_ERRORS) as error:
            cli.error(str(error))
        output=(broadcast_summary(receipt,args.announced_sha256,records=args.broadcast_record,
                                  brief=args.broadcast_summary=='brief')
                if args.broadcast_summary else receipt)
        print(json.dumps(output,indent=2,ensure_ascii=True))
        if args.broadcast_summary and output['state']!='draft':
            return 1
        if previous and receipt.get('writerHealthComparisonV1',{}).get('state')!='reviewed':
            return 1
        if references and not receipt.get('exportComparisonV1',{}).get('sameReference'):
            return 1
        return 0 if receipt['state']=='operation-matched' else 1
    if not (args.delivery or args.package_reference or args.quick_export or args.sony_export):
        cli.error('provide --delivery, --package-reference, --quick-export or --sony-export')
    try:
        result = route_field_returns(args.inbox.absolute(), [(label, Path(path)) for label, path in args.delivery],
                                     package_targets=[(label, Path(package), Path(receipt))
                                                      for label, package, receipt in args.package_reference],
                                     sony_exports=[(label,Path(folder)) for label,folder in args.sony_export],
                                     quick_exports=[(label,Path(folder)) for label,folder in args.quick_export],
                                     check_running_marker=args.check_running_marker,
                                     scan_running_only=args.scan_running_only)
    except (ValueError, *ZIP_READ_ERRORS) as error:
        cli.error(str(error))
    print(json.dumps(result, indent=2, ensure_ascii=True))
    return 1 if result['traversalErrors'] else 0


if __name__ == '__main__':
    raise SystemExit(main())
