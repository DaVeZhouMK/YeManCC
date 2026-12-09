"""Compare two independently collected desktop and active-path observations."""
import argparse
from datetime import datetime
import hashlib
import json
from pathlib import Path
import re
import sys

if __name__ == '__main__':
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from ai_log_reader import evidence_json_loads


def capture_time(value, field):
    match = re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}'
                         r'(?:\.([0-9]{1,7}))?(?:Z|[+-][0-9]{2}:[0-9]{2})', value) if isinstance(value, str) else None
    if match is None:
        raise ValueError(f'{field} requires a date, time and UTC offset')
    # PowerShell captures seven fractional digits; datetime retains only six.
    return datetime.fromisoformat(value), int((match[1] or '').ljust(7, '0')[-1])


def read_snapshot(path, phase):
    with path.open('rb') as stream:
        raw = stream.read(1024**2 + 1)
    if len(raw) > 1024**2:
        raise ValueError(f'{phase}: snapshot exceeds 1 MiB')
    row = evidence_json_loads(raw.decode('utf-8-sig'))
    if (not isinstance(row, dict) or type(row.get('schemaVersion')) is not int or
            row['schemaVersion'] != 1 or row.get('phase') != phase):
        raise ValueError(f'{phase}: unexpected snapshot phase or schema')
    times = [capture_time(row.get(key), f'{phase}: {key}') for key in ('startedLocal', 'finishedLocal')]
    if times[1] < times[0]:
        raise ValueError(f'{phase}: finish precedes start')
    return row, times, dict(sha256=hashlib.sha256(raw).hexdigest(),
                            startedLocal=row['startedLocal'], finishedLocal=row['finishedLocal'])


def desktop(rows):
    result = []
    for row in rows:
        fields = ('x', 'y', 'width', 'height')
        bounds = row.get('bounds') if isinstance(row, dict) else None
        if (not isinstance(bounds, dict) or not isinstance(row.get('deviceName'), str) or
                not row['deviceName'] or type(row.get('primary')) is not bool or
                any(type(bounds.get(key)) is not int for key in fields) or
                min(bounds['width'], bounds['height']) <= 0):
            raise ValueError('malformed desktop display row')
        result.append((row['deviceName'], row['primary'], *(bounds[key] for key in fields)))
    return sorted(result)


def active_paths(rows):
    result = []
    for row in rows:
        adapters = ('sourceAdapter', 'targetAdapter')
        numbers = ('sourceId', 'targetId', 'outputTechnology', 'pathFlags')
        if (not isinstance(row, dict) or any(not isinstance(row.get(key), str) or re.fullmatch(
                r'[0-9A-Fa-f]{8}:[0-9A-Fa-f]{8}', row[key]) is None for key in adapters) or
                any(type(row.get(key)) is not int or not 0 <= row[key] < 2**32 for key in numbers) or
                type(row.get('targetAvailable')) is not bool):
            raise ValueError('malformed active path row')
        result.append((*(row[key].upper() for key in adapters), *(row[key] for key in numbers),
                       row['targetAvailable']))
    return sorted(result)


def compare_section(before, after, states, rows_key, columns, normalize, *, select=None):
    result = dict(state='not-comparable')
    normalized, issues = [], []
    for phase, snapshot in (('before', before), ('after', after)):
        result[phase + 'State'] = None
        try:
            row = select(snapshot) if select else snapshot
            state = row.get('state')
            if state is not None and not isinstance(state, str):
                raise ValueError('invalid query state')
            result[phase + 'State'] = state
            if state not in states:
                continue
            if select and (type(row.get('win32Result')) is not int or row['win32Result'] != 0):
                raise ValueError('reported active paths require a successful Windows query')
            data = row.get(rows_key)
            if not isinstance(data, list) or (state == states[0]) != bool(data):
                raise ValueError(f'{rows_key}: contradicts reported state')
            rows = normalize(data)
            if len(rows) != len(set(rows)):
                raise ValueError(f'{rows_key}: duplicate observation')
            normalized.append(set(rows))
        except ValueError as exc:
            issues.append(dict(phase=phase, error=str(exc)))
    if issues:
        result['issues'] = issues
    if len(normalized) != 2:
        return result
    left, right = normalized
    result.update(state='unchanged-reported-observation' if left == right else 'changed-reported-observation',
                  beforeCount=len(left), afterCount=len(right),
                  removed=[dict(zip(columns, row)) for row in sorted(left - right)],
                  added=[dict(zip(columns, row)) for row in sorted(right - left)])
    return result


def active_path_view(snapshot):
    row = snapshot.get('activePathReadbackV1', {'state': 'not-recorded'})
    if not isinstance(row, dict):
        raise ValueError('invalid active path view')
    return row


def compare(before_file, after_file, *, action_window=None):
    before, bt, before_ref = read_snapshot(before_file, 'before')
    after, at, after_ref = read_snapshot(after_file, 'after')
    if bt[1] > at[0]:
        raise ValueError('before and after snapshot intervals overlap or are reversed')
    result = dict(schemaVersion=1, before=before_ref, after=after_ref,
                desktop=compare_section(before, after, ('reported-desktop-layout', 'no-desktop-displays-reported'),
                    'displays', ('deviceName', 'primary', 'x', 'y', 'width', 'height'), desktop),
                activePaths=compare_section(before, after, ('reported-active-paths', 'no-active-paths-reported'),
                    'paths', ('sourceAdapter', 'targetAdapter', 'sourceId', 'targetId', 'outputTechnology',
                              'pathFlags', 'targetAvailable'), active_paths, select=active_path_view),
                scope='Operator must confirm same device, interactive Windows session and action timing. '
                      'Not a physical screen observation, named topology, or Native request attribution.')
    if action_window is not None:
        lower, upper = (capture_time(value, f'action window {label}')
                        for value, label in zip(action_window, ('start', 'end'), strict=True))
        if lower >= upper:
            raise ValueError('action window end must follow its start')
        warnings = []
        if bt[1] > lower:
            warnings.append('before-snapshot-finished-after-window-start')
        if at[0] < upper:
            warnings.append('after-snapshot-started-before-window-end')
        result['actionWindowCheckV1'] = dict(state='review-required' if warnings else 'snapshots-bracket-window',
                                             startWithOffset=action_window[0], endWithOffset=action_window[1],
                                             warnings=warnings,
                                             scope='Timestamp ordering only; not clock calibration or request attribution.')
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('before', type=Path)
    parser.add_argument('after', type=Path)
    parser.add_argument('--action-window', nargs=2, metavar=('FROM', 'TO'),
                        help='operator-recorded action window with explicit UTC offsets')
    args = parser.parse_args()
    try:
        result = compare(args.before, args.after, action_window=args.action_window)
    except (ValueError, OSError, RecursionError) as exc:
        parser.error(str(exc))
    print(json.dumps(result, indent=2))
    return 2 if any(result[section].get('issues') for section in ('desktop', 'activePaths')) else 0


if __name__ == '__main__':
    raise SystemExit(main())
