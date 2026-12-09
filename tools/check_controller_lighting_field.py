"""Compare retained lighting receipts with a verified local diagnostic ZIP, not lamp behavior."""
import argparse
import hashlib
import json
import stat
import sys
from pathlib import Path
from zipfile import ZipFile

if __name__ == '__main__':
    # The bundled Python's isolated configuration omits the script directory.
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from check_log_field_inputs import (NATIVE_BUILD_MARKER, SHA256, ZIP_READ_ERRORS, export_local_window_check, log_identity, package_identity,
                                    parse_device_local_window, verified_zip_stream)
from ai_log_reader import evidence_json_loads
from controller_lighting_receipt_evidence import EVENT, LOW, requested_color
from native_foreground_admission_evidence import local_stamp
from log_lane_audit import audit_zip, source_policy


REFERENCE_NAMES = {
    'handheldcompanion.dll': 'reportedHcFileSha256',
    'yemanlightdevicecore.dll': 'reportedDeviceCoreFileSha256',
}


# Bound the aggregate decompression and the number of candidates in the report.
MAX_REFERENCE_MEMBERS = 32
MAX_REFERENCE_TOTAL_BYTES = 64 * 1024**2


def read_references(package, expected_sha):
    references = {field: [] for field in REFERENCE_NAMES.values()}
    seen = set()
    candidates = []
    total_bytes = 0
    with verified_zip_stream(package) as (stream, digest):
        if digest != expected_sha:
            raise ValueError('package changed between identity and reference reads')
        with ZipFile(stream) as archive:
            for item in archive.infolist():
                name = item.filename.replace('\\', '/').casefold()
                field = REFERENCE_NAMES.get(name.rsplit('/', 1)[-1])
                if field is None or not (name.startswith('powercontrol/light-setter/') or
                                         name.startswith('powercontrol/handheldcompanion-runtime/')):
                    continue
                if (len(name) > 512 or item.orig_filename.replace('\\', '/').casefold() != name or
                        any(not part or part.endswith(('.', ' ')) for part in name.split('/')) or
                        any(ord(char) < 32 or char in '<>:"|?*' for char in name) or
                        stat.S_ISLNK(item.external_attr >> 16)):
                    raise ValueError('noncanonical package lighting component member')
                if name in seen or item.is_dir() or not 0 < item.file_size <= 16 * 1024**2:
                    raise ValueError(f'ambiguous or oversized package lighting component: {item.filename}')
                total_bytes += item.file_size
                if len(candidates) >= MAX_REFERENCE_MEMBERS or total_bytes > MAX_REFERENCE_TOTAL_BYTES:
                    raise ValueError('package lighting component inventory exceeds its member or byte budget')
                seen.add(name)
                candidates.append((item, field))
            # Do not decompress or compare a partial inventory when preflight fails.
            for item, field in candidates:
                with archive.open(item) as member:
                    sha = hashlib.file_digest(member, 'sha256').hexdigest()
                references[field].append(dict(member=item.filename, sha256=sha, bytes=item.file_size))
    return references


def compare_examples(lighting, references):
    rows = []
    for example in lighting['examples']:
        facts = example.get('reported')
        location = dict(file=example['file'], line=example['line'], locator=example.get('locator'))
        if facts is None or location['locator'] is None:
            state = 'receipt-unqualified' if facts is None else 'raw-line-unqualified'
            rows.append(dict(location, state=state))
            continue
        reported = facts.get('helperReportedComponentFileDigestsV1', {})
        comparisons = {}
        for field, candidates in references.items():
            digest = reported.get(field)
            matches = [row['member'] for row in candidates if row['sha256'] == digest]
            state = ('not-reported-or-invalid' if digest is None else 'no-packaged-reference' if not candidates
                     else 'matches-packaged-candidate' if matches else 'differs-from-all-packaged-candidates')
            comparisons[field] = dict(state=state, reportedSha256=digest, matchingMembers=matches)
        rows.append(dict(location, state='receipt-compared', fields=comparisons))
    return dict(examples=rows, examplesOmitted=lighting['examplesOmitted'],
                scope='Comparison of retained examples only; a packaged byte match does not verify runtime loading.')


def read_operator_step(path):
    with path.open('rb') as stream:
        raw = stream.read(4097)
    if len(raw) > 4096:
        raise ValueError('lighting operator step exceeds 4 KiB')
    note = evidence_json_loads(raw)
    keys = {'schemaVersion', 'fieldZipSha256', 'startLocal', 'endLocalExclusive', 'request', 'observations'}
    if not isinstance(note, dict) or note.keys() != keys or type(note['schemaVersion']) is not int or note['schemaVersion'] != 1:
        raise ValueError('expected a schemaVersion=1 lighting operator step')
    sha = note['fieldZipSha256']
    if not isinstance(sha, str) or not SHA256.fullmatch(sha):
        raise ValueError('operator step requires original fieldZipSha256')
    window = (local_stamp(note['startLocal']), local_stamp(note['endLocalExclusive']))
    if None in window or window[0] >= window[1]:
        raise ValueError('operator step requires increasing device-local wall labels')
    request = note['request']
    if request != {'kind': 'off'}:
        if (not isinstance(request, dict) or type(request.get('brightnessPercent')) is not int or
                not 1 <= request['brightnessPercent'] <= 100):
            raise ValueError('operator step requires off or an enabled mode with brightness 1-100')
        if (request.keys() == {'kind', 'color', 'brightnessPercent'} and request['kind'] == 'solid' and
                requested_color(request['color']) is not None):
            request = dict(request, color=requested_color(request['color']))
        elif not (request.keys() == {'kind', 'brightnessPercent', 'speedPercent'} and request['kind'] == 'rainbow' and
                  type(request['speedPercent']) is int and 0 <= request['speedPercent'] <= 100):
            raise ValueError('expected a solid RGB color or rainbow with speed 0-100')
    observations = note['observations']
    if (not isinstance(observations, dict) or observations.keys() != {'left', 'right'} or
            any(x not in ('as-requested', 'not-as-requested', 'changed-then-reverted', 'unknown')
                for x in observations.values())):
        raise ValueError('operator step requires an observation for each side, use unknown when unobserved')
    return dict(note, fieldZipSha256=sha.lower(), request=request), window


def operator_effect_boundary(backend_state, observations):
    """Keep a reported effect or rollback separate from a request receipt."""
    def classify(effect):
        if effect == 'unknown':
            return 'not-observed'
        if backend_state == 'backend-not-ok':
            return 'reported-effect-beside-backend-failure'
        return {'as-requested': 'reported-as-requested-beside-backend-ok',
                'not-as-requested': 'reported-mismatch-beside-backend-ok',
                'changed-then-reverted': 'reported-reversion-beside-backend-ok'}[effect]

    return dict(backendReceiptState=backend_state, sides={side: dict(reported=effect, state=classify(effect))
                for side, effect in observations.items()}, physicalEffectProven=False,
                scope='Independent reported effects beside one exact retained request; no causation or override proof.')


def review_operator_step(note, identity, lighting=None, *, window_ends_after_export=False):
    scope = 'Operator-reported left/right effects beside retained low-frequency receipt candidates; not physical proof.'
    if note['fieldZipSha256'] != identity['zipSha256']:
        return dict(state='field-zip-sha-mismatch', scope=scope)
    result = dict(scope=scope, reportedStep=note)
    if identity.get('runningNativeBuildV1', {}).get('state') != 'matching-same-writer-executing-marker':
        return dict(result, state='field-build-unqualified')
    if lighting is None:
        return dict(result, state='retained-receipts-not-reviewed')
    counts = lighting['deviceLocalWindowV1']['retainedRowsByRelation']
    if counts.get('unqualified-time'):
        return dict(result, state='retained-receipt-time-unqualified')
    count = counts.get('in-window', 0)
    if count != 1:
        detail_count = lighting['deviceLocalWindowV1'].get('sameWriterDetailRowsByRelation', {}).get('in-window', 0)
        if count == 0 and detail_count:
            result['inWindowDetailRows'] = detail_count
        return dict(result, state='no-retained-low-receipt' if count == 0 else 'multiple-retained-low-receipts',
                    inWindowRows=count)
    example, = lighting['examples']
    if example['reported'] is None or example['locator'] is None:
        return dict(result, state='retained-receipt-unqualified')
    facts, request = example['reported'], note['request']
    if request['kind'] == 'off':
        matched = facts['enabled'] is False
    else:
        matched = (facts['enabled'] is True and facts['mode'] == request['kind'] and
                   facts['requestedBrightnessPercent'] == request['brightnessPercent'] and
                   (facts['requestedColor'] == request['color'] if request['kind'] == 'solid' else
                    facts['requestedSpeedPercent'] == request['speedPercent']))
    result.update(state='one-retained-request-matches' if matched else 'retained-request-does-not-match',
                  receipt=dict(locator=example['locator'], state=example['state'], reported=facts))
    if matched:
        if window_ends_after_export:
            return dict(result, state='matching-receipt-with-window-end-after-export')
        result['operatorEffectBoundaryV1'] = operator_effect_boundary(example['state'], note['observations'])
    return result


def check_field(delivery, field, source, *, device_local_window=None, operator_step=None):
    step = read_operator_step(operator_step) if operator_step is not None else None
    return _check_field(delivery, field, source, device_local_window=device_local_window, parsed_step=step)


def _check_field(delivery, field, source, *, device_local_window=None, parsed_step=None):
    window = parse_device_local_window(*device_local_window) if device_local_window is not None else None
    note = None
    if parsed_step is not None:
        note, note_window = parsed_step
        if window is not None and window != note_window:
            raise ValueError('operator step and explicitly supplied device-local window differ')
        window = note_window
    receipt = json.loads((delivery / 'DELIVERY-VERIFIED.json').read_bytes())
    build = receipt.get('nativeBuildId') if isinstance(receipt, dict) else None
    if not isinstance(build, str) or not SHA256.fullmatch(build):
        raise ValueError('expected a delivery receipt with nativeBuildId')
    marker = NATIVE_BUILD_MARKER + build.lower()
    markers = dict.fromkeys((marker, EVENT, *REFERENCE_NAMES.values()), False)
    package = delivery / 'YeManCC.zip'
    package_sha, native = package_identity(package, receipt, native_markers=markers)
    if not all(markers.values()):
        raise ValueError('delivery EXE lacks the expected identity or lighting receipt markers')
    identity = log_identity(field, native, expected_running_marker=marker)
    report = dict(schemaVersion=1, state='field-build-unqualified', packageSha256=package_sha,
                  expectedNativeSha256=native, fieldZip=str(field), fieldIdentity=identity,
                  actionWindowProven=False, moduleLoadProven=False, physicalEffectProven=False,
                  scope='Retained receipts from the export writer; no attribution to an operator action window.')
    if note is not None:
        report['operatorStepV1'] = review_operator_step(note, identity)
        if report['operatorStepV1']['state'] == 'field-zip-sha-mismatch':
            # A note for a different archive must not choose this archive's window.
            window = parse_device_local_window(*device_local_window) if device_local_window is not None else None
    if window is not None:
        clock = export_local_window_check(identity, window)
        report['deviceLocalWindowExportClockV1'] = clock
    if identity.get('runningNativeBuildV1', {}).get('state') != 'matching-same-writer-executing-marker':
        return report
    if window is not None and clock['state'] == 'window-start-after-export-stamp':
        state = 'window-start-after-reported-export'
        if note is not None and report['operatorStepV1']['state'] == 'retained-receipts-not-reviewed':
            report['operatorStepV1']['state'] = state
        return dict(report, state=state)
    audit = audit_zip(field, source_policy(source.read_text(encoding='utf-8-sig')), lighting_action_window=window)
    operation = audit['manifestExportOperation'] or {}
    keys = dict(writerPid='writerPid', writerProcessCreation100ns='writerProcessCreation100ns',
                id='exportOperationId', ordinal='exportOrdinal', startedTickMs='exportStartedTickMs')
    if (audit['zipSha256'] != identity['zipSha256'] or audit['zipSizeBytes'] is None or
            any(operation.get(k) != identity[v] for k, v in keys.items())):
        return dict(report, state='archive-or-writer-drift-between-reads')
    report['archiveReadCoverageComplete'] = audit['memberReadCoverageComplete']
    lighting = audit.get('commonEvidence', {}).get('controllerLightingReceiptsV1')
    report['retainedLightingV1'] = lighting
    if not report['archiveReadCoverageComplete']:
        return dict(report, state='archive-read-incomplete')
    warnings = []
    locator_fields = ('line', 'kind', 'byteOffset', 'byteLength', 'rawLineSha256', 'terminatedByLf')
    for row in audit['coverageWarnings']:
        if row.get('containerOnly') or not LOW.fullmatch(row['file']):
            continue
        warning = dict(member=row['file'], archiveEntryOccurrence=row['archiveEntryOccurrence'])
        if evidence := row.get('invalidLineByteEvidence'):
            warning['invalidLineLocatorsV1'] = dict(
                archiveSha256=audit['zipSha256'], rowsNotListed=evidence['rowsNotListed'], spanIncludesLf=False,
                examples=[{key: item[key] for key in locator_fields} for item in evidence['observations']])
        warnings.append(warning)
    if warnings:
        report['nativeLowParseWarningsV1'] = warnings
        if note is not None and report['operatorStepV1']['state'] == 'retained-receipts-not-reviewed':
            report['operatorStepV1']['state'] = 'review-low-frequency-lighting-parse-warnings'
        return dict(report, state='review-low-frequency-lighting-parse-warnings')
    if lighting is None:
        if note is not None and report['operatorStepV1']['state'] == 'retained-receipts-not-reviewed':
            report['operatorStepV1']['state'] = 'no-retained-low-receipt'
        return dict(report, state='lighting-receipts-not-observed')
    if lighting['state'] != 'inspected':
        return dict(report, state=lighting['state'])
    if note is not None and report['operatorStepV1']['state'] == 'retained-receipts-not-reviewed':
        report['operatorStepV1'] = review_operator_step(note, identity, lighting,
            window_ends_after_export=clock['endState'] == 'window-end-beyond-export-stamp-second')
    if not lighting['examples']:
        state = ('same-writer-low-receipts-not-observed-in-window' if window is not None and
                 lighting['exportWriterReceiptStates'] else 'same-writer-low-receipts-not-observed')
        return dict(report, state=state)
    references = read_references(package, package_sha)
    return dict(report, state='retained-examples-reviewed', packagedReferences=references,
                componentComparisonV1=compare_examples(lighting, references))


LIGHTING_CYCLE_STEPS = ('first-solid', 'off', 'same-solid')


def review_cycle_components(reports, labels=LIGHTING_CYCLE_STEPS):
    """Compare reported file digests only for the same component, not loaded images."""
    fields = {}
    for component in REFERENCE_NAMES.values():
        observed, unreported, outside_package = [], [], []
        for step, report in zip(labels, reports, strict=True):
            receipt = report['receipt']
            digest = receipt['reported'].get('helperReportedComponentFileDigestsV1', {}).get(component)
            if digest is None:
                unreported.append(step)
                continue
            observed.append(dict(step=step, sha256=digest, locator=receipt['locator']))
            matches = [x for x in (report.get('componentComparisonV1') or {}).get('examples', ())
                       if x.get('state') == 'receipt-compared' and x.get('locator') == receipt['locator']]
            if len(matches) == 1 and matches[0]['fields'][component]['state'] == 'differs-from-all-packaged-candidates':
                outside_package.append(step)
        unique = {x['sha256'] for x in observed}
        state = ('unreported' if not observed else 'only-one-step-reported' if len(observed)==1 else
                 'reported-digest-changed' if len(unique)>1 else 'matching-reported-digests-partial-coverage' if unreported else
                 'matching-reported-digests-all-steps')
        fields[component] = dict(state=state, observedSteps=[x['step'] for x in observed],
                                 unreportedSteps=unreported, stepsDifferFromAllPackageCandidates=outside_package,
                                 observations=observed)
    return dict(fields=fields, moduleLoadProven=False,
                scope='Helper-reported file digests per component, not runtime loading or uninterrupted ownership.')


def next_lighting_cycle_evidence(reports, continuity, labels=LIGHTING_CYCLE_STEPS):
    base = dict(highFrequency='keep-off', physicalEffectProven=False)
    problems, anomalies, unobserved = [], [], []
    for step, report in zip(labels, reports, strict=True):
        receipt = report['receipt']
        queue = receipt['reported']['queueEvidence']
        if receipt['state'] == 'backend-not-ok' or queue in ('managed-queue-failure-reported','managed-queue-incomplete-reported'):
            problems.append(dict(step=step, backend=receipt['state'], queue=queue))
        for side, effect in report['reportedStep']['observations'].items():
            if effect in ('not-as-requested','changed-then-reverted'):
                anomalies.append(dict(step=step,side=side,reported=effect))
            elif effect == 'unknown':
                unobserved.append(dict(step=step,side=side))
    # Keep independent side reports visible even when a backend issue takes priority.
    base.update(reportedAnomalies=anomalies, unobservedStepSidesV1=unobserved)
    if problems:
        return dict(base,state='review-existing-low-frequency-backend-or-managed-queue',problemSteps=problems)
    suspect = [name for name,field in continuity['fields'].items() if field['state']=='reported-digest-changed' or
               field['stepsDifferFromAllPackageCandidates']]
    if suspect:
        return dict(base,state='review-low-frequency-lighting-component-identity',components=suspect)
    if anomalies:
        return dict(base,state='review-reported-side-effect-beside-low-frequency-request')
    if unobserved:
        return dict(base,state='collect-missing-side-observations-with-detail-off')
    return dict(base,state='no-disagreement-reported-in-retained-steps')


def check_cycle(delivery, field, source, paths):
    """Review a bounded three-action report without making three receipts a hardware proof."""
    steps = [read_operator_step(path) for path in paths]
    if len(steps) != 3:
        raise ValueError('exactly three lighting operator steps are required')
    notes, windows = zip(*steps)
    first, off, last = (note['request'] for note in notes)
    if first['kind'] not in ('solid', 'rainbow') or off['kind'] != 'off' or first != last:
        raise ValueError('expected solid or rainbow, off, then the same enabled request')
    labels = LIGHTING_CYCLE_STEPS if first['kind'] == 'solid' else ('first-rainbow', 'off', 'same-rainbow')
    if len({note['fieldZipSha256'] for note in notes}) != 1 or any(
            a[1] > b[0] for a,b in zip(windows, windows[1:])):
        raise ValueError('lighting cycle requires one original ZIP and ordered non-overlapping windows')
    result = dict(schemaVersion=1, scope='Three retained request candidates and operator observations, not a '
                  'continuous device state or a physical-effect verdict.', physicalEffectProven=False)
    reports = []
    pins = None
    parse_warnings = None
    for step in steps:
        report = _check_field(delivery, field, source, parsed_step=step)
        identity = report['fieldIdentity']
        current_pins = tuple(identity.get(k) for k in ('zipSha256', 'writerPid', 'writerProcessCreation100ns',
                            'exportOperationId', 'exportOrdinal', 'exportStartedTickMs')) + (report['packageSha256'],)
        if pins is not None and current_pins != pins:
            return dict(result, state='archive-or-delivery-drift-between-steps')
        pins = current_pins
        observation = report['operatorStepV1']
        if observation['state'] in ('field-zip-sha-mismatch', 'field-build-unqualified'):
            return dict(result, state=observation['state'], fieldIdentity=identity)
        parse_warnings = parse_warnings or report.get('nativeLowParseWarningsV1')
        reports.append(dict(observation, archiveState=report['state'],
                            deviceLocalWindowExportClockV1=report.get('deviceLocalWindowExportClockV1'),
                            componentComparisonV1=report.get('componentComparisonV1')))
    result.update(fieldIdentity=identity, packageSha256=report['packageSha256'], steps=reports)
    if parse_warnings:
        state = 'review-low-frequency-lighting-parse-warnings'
        return dict(result, state=state, nativeLowParseWarningsV1=parse_warnings,
                    nextEvidenceDecisionV1=dict(state=state, highFrequency='keep-off', physicalEffectProven=False))
    clock_conflicts = [step for step, view in zip(labels, reports, strict=True)
        if (clock := view.get('deviceLocalWindowExportClockV1') or {}).get('state') == 'window-start-after-export-stamp'
        or clock.get('endState') == 'window-end-beyond-export-stamp-second']
    if clock_conflicts:
        state = 'resolve-lighting-cycle-window-export-clock'
        return dict(result, state=state, nextEvidenceDecisionV1=dict(state=state,
                    affectedSteps=clock_conflicts, highFrequency='keep-off', physicalEffectProven=False))
    if any(x['state'] != 'one-retained-request-matches' or x['archiveState'] != 'retained-examples-reviewed' for x in reports):
        detail_only_steps = [dict(step=step, inWindowDetailRows=view['inWindowDetailRows'])
                             for step, view in zip(labels, reports, strict=True)
                             if view['state'] == 'no-retained-low-receipt' and view.get('inWindowDetailRows')]
        if detail_only_steps:
            result['nextEvidenceDecisionV1'] = dict(state='review-existing-detail-lane-lighting-receipt-routing',
                affectedSteps=detail_only_steps, highFrequency='keep-off', physicalEffectProven=False,
                scope='Same export writer and local window only; detail rows do not qualify a low-frequency receipt.')
        return dict(result, state='incomplete-unique-request-candidates')
    generations = [x['receipt']['reported']['powerGeneration'] for x in reports]
    if None in generations or len(set(generations)) != 1:
        return dict(result, state='power-generation-unqualified-or-changed', reportedPowerGenerations=generations)
    continuity = review_cycle_components(reports, labels)
    return dict(result, state='three-retained-requests-match-same-writer-power', reportedPowerGenerations=generations,
                componentContinuityV1=continuity, nextEvidenceDecisionV1=next_lighting_cycle_evidence(reports, continuity, labels))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--delivery', required=True, type=Path)
    parser.add_argument('--zip', required=True, type=Path)
    parser.add_argument('--source', required=True, type=Path, help='native/main.cpp for advisory lane definitions')
    parser.add_argument('--device-local-window', nargs=2, metavar=('START', 'END_EXCLUSIVE'),
                        help='Filter retained labels: YYYY-MM-DDTHH:MM:SS.mmm device wall time, without offset.')
    sidecar = parser.add_mutually_exclusive_group()
    sidecar.add_argument('--operator-step', type=Path, help='ZIP-bound operator report for one solid, rainbow, or off step.')
    sidecar.add_argument('--operator-cycle', type=Path, nargs=3, metavar=('ON', 'OFF', 'SAME_ON'),
                         help='Review three ordered, non-overlapping step notes for the same original ZIP.')
    args = parser.parse_args()
    try:
        if args.operator_cycle is not None:
            if args.device_local_window is not None:
                raise ValueError('operator cycle supplies each of its own device-local windows')
            report = check_cycle(args.delivery, args.zip, args.source, args.operator_cycle)
        else:
            report = check_field(args.delivery, args.zip, args.source, device_local_window=args.device_local_window,
                                 operator_step=args.operator_step)
    except (ValueError, UnicodeError, NotImplementedError, *ZIP_READ_ERRORS) as error:
        parser.error(str(error))
    print(json.dumps(report, indent=2, ensure_ascii=True))


if __name__ == '__main__':
    main()
