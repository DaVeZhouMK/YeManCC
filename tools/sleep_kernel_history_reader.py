"""Read captured Windows power history in a YeManCC log ZIP; never attribute requests or repair."""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import runpy
import sys
import xml.etree.ElementTree as ET
from typing import BinaryIO
from zipfile import ZipFile

if __name__ == '__main__':
    # The bundled embedded Python does not add the script directory to sys.path.
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).resolve().parent))
from ai_log_reader import evidence_json_loads

MEMBER = 'log-export-availability.json'
PROVIDER = 'Microsoft-Windows-Kernel-Power'
NS = {'e': 'http://schemas.microsoft.com/win/2004/08/events/event'}
EVENT_IDS = {'42', '107', '187', '506', '507'}
EVENT_TIME = re.compile(r'(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.([0-9]{1,7}))?Z', re.ASCII)
WINDOWS_EPOCH = datetime(1601, 1, 1, tzinfo=timezone.utc)
MAX_MEMBER = 8 * 1024 * 1024
LEGACY_MAX_EVENTS = 64
MAX_EVENTS = 128
MAX_XML = 32 * 1024
MAX_ALL_XML = 256 * 1024
HISTORY_EXHAUSTED = {'events-collected', 'no-matching-records'}
HISTORY_PARTIAL = {'checkpoint-budget-reached', 'next-failed', 'invalid-next-result',
                   'event-limit-reached', 'event-xml-limit-reached', 'render-failed',
                   'invalid-render-result', 'xml-conversion-failed', 'total-xml-limit-reached'}
WIN_U64_SENTINEL = (1 << 64) - 1
# Match the shared native diagnostic's duration rule for a closed session.
LONG_SCREEN_OFF_MIN_US = 240_000_000
SCREEN_OFF_MAX_REMAINDER_US = 5_000_000
# Keep the optional counter names aligned with confirmedIdleDisplayWithoutSleep.
DISPLAY_DRIPS_COUNTERS = (
    'DripsResidencyInUs', 'HwDripsResidencyInUs', 'DripsTransitions', 'FirstDripsEntryInUs',
    'ResiliencyDripsTimeInUs', 'ResiliencyHwDripsTimeInUs', 'ScreenOffSwDripsResidencyInUs',
    'ScreenOffHwDripsResidencyInUs', 'SleepSwDripsResidencyInUs', 'SleepHwDripsResidencyInUs',
)


def unsigned(raw):
    if isinstance(raw, str) and re.fullmatch(r'[0-9]{1,20}', raw.strip()):
        number = int(raw.strip())
        if number < WIN_U64_SENTINEL:
            return number
    return None


def boolean(raw):
    if isinstance(raw, str):
        return {'true': True, '1': True, 'false': False, '0': False}.get(raw.strip())
    return None


def utc_100ns(time):
    match = EVENT_TIME.fullmatch(time)
    if not match:
        return None
    try:
        stamp = datetime.fromisoformat(match[1]).replace(tzinfo=timezone.utc)
    except ValueError:
        return None
    delta = stamp - WINDOWS_EPOCH
    value = (delta.days * 86400 + delta.seconds) * 10_000_000 + int((match[2] or '').ljust(7, '0'))
    return value if value > 0 else None


def classic_observation(event_id, fields, counts):
    names = ('TargetState', 'EffectiveState', 'WakeFromState') if event_id == '107' else ('TargetState', 'EffectiveState')
    values = [unsigned(fields.get(name)) for name in names]
    evidence = 'not-confirmed'
    mode = 'unknown'
    target, effective = values[:2]
    if not any(counts[name] > 1 for name in names):
        same_wake_state = event_id != '107' or not counts['WakeFromState'] or values[-1] == target
        if target in (4, 5) and target == effective and same_wake_state:
            mode = 'S3' if target == 4 else 'S4'
            evidence = 'matching-target-and-effective'
        elif event_id == '107' and target == 5 and not counts['EffectiveState'] and same_wake_state:
            # Native accepts this older shape; field acceptance still requires
            # an explicit EffectiveState, so never pair this as confirmed S4.
            evidence = 'legacy-s4-target-only'
    return {'reportedMode': mode, 'evidence': evidence, **dict(zip(names, values))}


def captured_transition_order(events):
    # Pair only adjacent captured transition records in the same System log.
    # Other Windows providers and records outside the capture are not covered.
    if any(row['status'] != 'decoded' for row in events):
        return 'event-decode-errors', None
    by_record = {}
    for row in events:
        record = int(row['recordId'])
        if record in by_record:
            return 'duplicate-record-id', None
        if not row['computer']:
            return 'missing-computer', None
        by_record[record] = row
    if len({row['computer'] for row in by_record.values()}) > 1:
        return 'mixed-computers', None
    ordered = [by_record[record] for record in sorted(by_record)]
    times = [utc_100ns(row['timeUtc']) for row in ordered]
    if any(at is None for at in times):
        return 'invalid-record-time', None
    if any(a > b for a, b in zip(times, times[1:])):
        return 'record-time-reversal', None
    # 187 is not an entry/exit. It still must belong to this capture scope.
    timed = [(row, at) for row, at in zip(ordered, times) if row['eventId'] != 187]
    return ('ordered-captured-transitions' if timed else 'no-captured-transitions'), timed


def captured_classic_pairs(timed):
    pairs = []
    for (start, start_at), (end, end_at) in zip(timed, timed[1:]):
        if (start['eventId'], end['eventId']) != (42, 107) or start_at >= end_at:
            continue
        mode = start['classicPowerObservation']['reportedMode']
        if mode == 'unknown' or end['classicPowerObservation']['reportedMode'] != mode:
            continue
        entry_ref, resume_ref = ({key: row[key] for key in ('recordId', 'timeUtc', 'xmlSha256')}
                                 for row in (start, end))
        pairs.append({'reportedMode': mode, 'entry': entry_ref, 'resume': resume_ref,
                      'windowsEventInterval100ns': str(end_at - start_at)})
    return pairs


def modern_segment_identity(start, end):
    # Legacy ScenarioInstanceId can already name the next segment.
    keys = ('bootId', 'scenarioInstanceIdV2')
    identity = tuple(unsigned(start[key]) for key in keys)
    return identity if all(identity) and identity == tuple(unsigned(end[key]) for key in keys) else None


def captured_modern_pairs(timed):
    pairs, unclassified = [], []
    for (start, start_at), (end, end_at) in zip(timed, timed[1:]):
        if ((start['eventId'], end['eventId']) != (506, 507) or start_at >= end_at or
                end['sessionInProgressOnExit'] is not False or end['reason'] in (None, 20)):
            continue
        identity = modern_segment_identity(start, end)
        if identity is None:
            continue
        stage = end['windowsSleepStage']
        total_us, sleep_us = end['sessionDurationUs'], end['sleepDurationUs']
        screen_off_us = end['screenOffDurationUs']
        entry_ref, exit_ref = ({key: row[key] for key in ('recordId', 'timeUtc', 'xmlSha256', 'reason')}
                               for row in (start, end))
        pair = {'reportedMode': 'S0', 'bootId': str(identity[0]), 'scenarioInstanceIdV2': str(identity[1]),
                'entry': entry_ref, 'exit': exit_ref, 'windowsEventInterval100ns': str(end_at - start_at)}
        if stage == 'unknown' or not total_us or sleep_us is None or sleep_us > total_us:
            unclassified.append({**pair, 'windowsSleepStage': 'unknown'})
            continue
        first_drips = end['reportedFirstDripsEntryUs']
        if stage != 'entered' or not first_drips or first_drips > total_us:
            first_drips = None
        # Each Windows counter is reported independently. Phase counters can
        # disagree with one another and with the captured wall-time interval.
        if screen_off_us is not None and screen_off_us > total_us:
            screen_off_us = None
        # Compare the reported offset with the captured wall-time interval before projecting it.
        pairs.append({**pair, 'windowsSleepStage': stage,
                      'reportedSessionDurationUs': str(total_us), 'reportedSleepDurationUs': str(sleep_us),
                      'reportedScreenOffDurationUs': str(screen_off_us) if screen_off_us is not None else None,
                      'reportedFirstDripsEntryUs': str(first_drips) if first_drips is not None else None,
                      'firstDripsOffsetFitsEventWindow': first_drips * 10 < end_at - start_at
                      if first_drips is not None else None})
    return pairs, unclassified


def captured_continuing_ac_segments(timed):
    segments = []
    for (start, start_at), (end, end_at) in zip(timed, timed[1:]):
        if ((start['eventId'], end['eventId']) != (506, 507) or start_at >= end_at or
                start['reason'] not in (5, 12) or 'longContinuingAcScreenOff' not in end):
            continue
        identity = modern_segment_identity(start, end)
        durations = end['longContinuingAcScreenOff']
        if identity is None or abs((end_at - start_at) // 10 - durations['sessionDurationUs']) > SCREEN_OFF_MAX_REMAINDER_US:
            continue
        entry_ref, exit_ref = ({key: row[key] for key in ('recordId', 'timeUtc', 'xmlSha256', 'reason')}
                               for row in (start, end))
        segments.append({'bootId': str(identity[0]), 'scenarioInstanceIdV2': str(identity[1]),
                         'entry': entry_ref, 'exit': exit_ref, 'sessionContinues': True,
                         'windowsPowerStateAc': True, 'windowsSleepEntered': False,
                         'reportedSleepDurationUs': 0, **durations})
    return segments


def decode_event(xml):
    original = xml.encode('utf-8')
    event = {'xmlSha256': hashlib.sha256(original).hexdigest(), 'xml': xml}
    try:
        if len(original) > MAX_XML or '<!DOCTYPE' in xml or '<!ENTITY' in xml:
            raise ValueError('xml-size-or-declaration')
        root = ET.fromstring(xml)
        systems = root.findall('e:System', NS)
        if root.tag != f'{{{NS["e"]}}}Event' or len(systems) != 1:
            raise ValueError('event-envelope')
        system, = systems
        # ElementTree.find() otherwise silently picks the first copy. An
        # ambiguous envelope cannot identify a captured event or its scope.
        if (len(root.findall('e:EventData', NS)) > 1 or
                any(len(system.findall(f'e:{name}', NS)) > 1 for name in
                    ('Provider', 'EventID', 'EventRecordID', 'TimeCreated', 'Channel', 'Computer'))):
            raise ValueError('event-envelope-ambiguous')
        provider = system.find('e:Provider', NS)
        event_id = system.findtext('e:EventID', namespaces=NS)
        record_id = system.findtext('e:EventRecordID', namespaces=NS)
        time = system.find('e:TimeCreated', NS)
        if (provider is None or provider.get('Name') != PROVIDER or
                system.findtext('e:Channel', namespaces=NS) != 'System' or event_id not in EVENT_IDS or
                not unsigned(record_id) or time is None or utc_100ns(time.get('SystemTime', '')) is None):
            raise ValueError('event-scope')
    except (ET.ParseError, ValueError) as error:
        return {**event, 'status': 'invalid-event-xml', 'error': str(error)}

    fields = [{'name': data.get('Name'), 'value': data.text} for data in root.findall('e:EventData/e:Data', NS)]
    counts = Counter(field['name'] for field in fields)
    unique = {field['name']: field['value'] for field in fields if counts[field['name']] == 1}
    correlation = system.find('e:Correlation', NS)
    event.update(status='decoded', eventId=int(event_id), recordId=record_id, timeUtc=time.get('SystemTime'),
                 version=system.findtext('e:Version', namespaces=NS),
                 computer=system.findtext('e:Computer', namespaces=NS),
                 correlation=dict(correlation.attrib) if correlation is not None else {}, fields=fields,
                 duplicateFields=sorted(name for name, count in counts.items() if name is not None and count > 1),
                 reason=unsigned(unique.get('Reason')), bootId=unique.get('BootId'),
                 scenarioInstanceId=unique.get('ScenarioInstanceId'), scenarioInstanceIdV2=unique.get('ScenarioInstanceIdV2'))
    if event_id in ('42', '107'):
        event['classicPowerObservation'] = classic_observation(event_id, unique, counts)
    if event_id == '507':
        entered = boolean(unique.get('SleepEntered'))
        open_on_exit = boolean(unique.get('IsCsSessionInProgressOnExit'))
        sleep_us = unsigned(unique.get('SleepDurationInUs'))
        stage = 'unknown'
        if open_on_exit is False:
            if entered is True and sleep_us is not None and sleep_us > 0:
                stage = 'entered'
            elif entered is False and sleep_us == 0:
                stage = 'not-entered'
        event.update(windowsSleepStage=stage, sleepEnteredField=entered, sleepDurationUs=sleep_us,
                     sessionInProgressOnExit=open_on_exit)
        total_us = unsigned(unique.get('DurationInUs'))
        event.update(sessionDurationUs=total_us, reportedFirstDripsEntryUs=unsigned(unique.get('FirstDripsEntryInUs')))
        screen_off_us = unsigned(unique.get('ScreenOffDurationInUs'))
        event['screenOffDurationUs'] = screen_off_us
        reported_drips = {name: unsigned(unique.get(name)) for name in DISPLAY_DRIPS_COUNTERS if name in counts}
        compatible_no_sleep = all(value == 0 for value in reported_drips.values())
        if (stage == 'not-entered' and total_us is not None and screen_off_us is not None and
                1 <= screen_off_us <= total_us and total_us - screen_off_us <= SCREEN_OFF_MAX_REMAINDER_US):
            # This is only the counter portion of Native display-only admission.
            # Do not infer zero, a paired 506, a wake veto, or physical sleep mode.
            # The first two counters must be explicit for the audit's zero label.
            # Any optional counter that is present must also parse as zero.
            counters = [reported_drips.get(name) for index, name in enumerate(DISPLAY_DRIPS_COUNTERS)
                        if index < 2 or name in reported_drips]
            state = ('nonzero-drips' if any(value for value in counters if value is not None) else
                     'missing-or-invalid-drips' if None in counters else 'explicit-zero-drips')
            event['displayOnlyAccounting'] = {'state': state, 'scope': 'closed-507-counters-only'}
        if (total_us is not None and screen_off_us is not None and screen_off_us >= LONG_SCREEN_OFF_MIN_US and
                0 <= total_us - screen_off_us <= SCREEN_OFF_MAX_REMAINDER_US):
            durations = {'sessionDurationUs': total_us, 'screenOffDurationUs': screen_off_us}
            if stage == 'not-entered' and compatible_no_sleep:
                event['longScreenOffWithoutSleep'] = durations
            elif (event['reason'] == 28 and open_on_exit is True and entered is False and sleep_us == 0 and
                  boolean(unique.get('PowerStateAc')) is True):
                event['longContinuingAcScreenOff'] = durations
    return event


def read_archive(path: Path | BinaryIO):
    """Read a ZIP path or seekable binary stream without extracting members."""
    result = {'schemaVersion': 1, 'archive': str(path.resolve()) if isinstance(path, Path) else None, 'member': MEMBER,
              'completeWindowsCoverageProven': False, 'requestAttributionProven': False,
              'transitionTimeline': {'state': 'not-evaluated', 'orderedTransitions': None},
              'automaticRepairAuthorized': False, 'events': []}
    with ZipFile(path) as archive:
        entries = [entry for entry in archive.infolist() if entry.filename == MEMBER]
        if not entries:
            return {**result, 'status': 'availability-member-missing'}
        if len(entries) > 1 or entries[0].file_size > MAX_MEMBER:
            return {**result, 'status': 'availability-member-ambiguous-or-too-large'}
        raw = archive.read(entries[0])
    result['memberSha256'] = hashlib.sha256(raw).hexdigest()
    try:
        availability = evidence_json_loads(raw)
        if not isinstance(availability, dict):
            raise ValueError('availability-object-required')
    except ValueError as error:
        return {**result, 'status': 'invalid-availability', 'error': str(error)}
    history = availability.get('windowsKernelPowerHistory')
    if history is None:
        return {**result, 'status': 'raw-history-absent'}
    if not isinstance(history, dict) or not isinstance(history.get('status'), str):
        return {**result, 'status': 'invalid-history'}
    result['captureStatus'] = history['status']
    result.update(queryExhausted=False, lookbackMs=history.get('lookbackMs'))
    if history['status'] in ('export-power-observation-changed', 'capture-unavailable',
                             'offline-consumer-system-event-read-suppressed'):
        return {**result, 'status': 'capture-unusable'}
    rows = history.get('events')
    # Older v1 producers and fixtures may omit the ceiling; preserve their 64-row contract.
    declared_max = history.get('maxEvents', LEGACY_MAX_EVENTS)
    if (type(declared_max) is not int or declared_max not in (LEGACY_MAX_EVENTS, MAX_EVENTS) or
            history.get('schemaVersion') != 1 or history.get('channel') != 'System' or
            history.get('provider') != PROVIDER or not isinstance(rows, list) or len(rows) > declared_max or
            any(not isinstance(row, dict) or not isinstance(row.get('xml'), str) for row in rows)):
        return {**result, 'status': 'invalid-history'}
    status, exhausted = history['status'], history.get('queryExhausted')
    # A partial capture can carry valid retained records, but a failed query or
    # a no-matches receipt cannot carry any; unknown states grant no evidence.
    if (status not in HISTORY_EXHAUSTED | HISTORY_PARTIAL | {'query-failed'} or
            exhausted is not (status in HISTORY_EXHAUSTED) or
            (status in ('query-failed', 'no-matching-records') and rows) or
            (status == 'events-collected' and not rows) or
            (status == 'event-limit-reached' and len(rows) != declared_max)):
        return {**result, 'status': 'invalid-history', 'error': 'capture-state-contradiction'}
    result['queryExhausted'] = exhausted
    try:
        if sum(len(row['xml'].encode('utf-8')) for row in rows) > MAX_ALL_XML:
            return {**result, 'status': 'xml-total-too-large'}
    except UnicodeEncodeError:
        return {**result, 'status': 'invalid-history-xml-encoding'}
    result['events'] = [decode_event(row['xml']) for row in rows]
    # These are event observations. Missing rows, event limits or a long gap never imply a failed sleep.
    result['windowsExitStages'] = dict(Counter(row['windowsSleepStage'] for row in result['events']
                                               if row.get('eventId') == 507))
    result['longScreenOffWithoutSleepExits'] = [
        {'recordId': row['recordId'], 'timeUtc': row['timeUtc'], 'reason': row['reason'],
         'xmlSha256': row['xmlSha256'], **row['longScreenOffWithoutSleep']}
        for row in result['events'] if 'longScreenOffWithoutSleep' in row
    ]
    result['classicPairScope'] = 'adjacent-captured-windows-records-only;not-button-to-entry-or-residency-time'
    timeline, timed = ('query-failed', None) if status == 'query-failed' else captured_transition_order(result['events'])
    result['transitionTimeline'] = {'state': timeline, 'orderedTransitions': None if timed is None else len(timed)}
    result['classicSleepPairs'] = captured_classic_pairs(timed or ())
    result['modernPairScope'] = ('adjacent-captured-506/507-with-boot-and-v2-identity;'
                                 'windows-reported-intervals-only;not-button-to-entry-or-physical-residency')
    result['modernStandbyPairs'], result['unclassifiedModernStandbyPairs'] = captured_modern_pairs(timed or ())
    result['continuingAcScreenOffScope'] = 'adjacent-captured-506/507-with-boot-and-v2-identity;not-session-end-wake-or-action-authority'
    result['continuingAcScreenOffSegments'] = captured_continuing_ac_segments(timed or ())
    result['invalidEvents'] = sum(row['status'] != 'decoded' for row in result['events'])
    status = 'no-raw-events' if not rows else 'event-decode-errors' if result['invalidEvents'] else 'decoded'
    return {**result, 'status': status}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--output', help='Create a new JSON report in the workspace; defaults to stdout.')
    args = parser.parse_args()
    target = None
    if args.output is not None:
        project = Path(__file__).resolve().parents[1]
        workspace = (project.parents[2] if (project.parent.name.lower(), project.parents[1].name.lower()) ==
                     ('yemancc-source', 'mainline') else project)
        checked = runpy.run_path(str(project/'tools/fixtures/sleep_residency/output_scope.py'))['checked_output']
        target = checked(parser, workspace, args.output, new_file=True)
        if target.suffix.lower() != '.json' or not target.parent.is_dir():
            parser.error('--output requires a .json filename in an existing workspace directory')
    report = json.dumps(read_archive(args.archive), ensure_ascii=True, indent=2) + '\n'
    if target is not None:
        with target.open('x', encoding='utf-8') as output:
            output.write(report)
    else:
        print(report, end='')


if __name__ == '__main__':
    main()
