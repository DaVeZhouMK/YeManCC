"""Offline lossless candidate for four complete zero reason maps in a tick row."""

from ai_log_reader import (TICK_REASON_EVENT as EVENT, TICK_REASON_MARKER as MARKER,
                           TICK_REASON_GROUPS as GROUPS, TICK_REASON_KEYS as REASONS,
                           tick_reason_eligible, tick_reason_projection)


def compact(row):
    if not tick_reason_eligible(row) or MARKER in row:
        return row
    if any(key in row and row[key] is not True for key in ('ok', 'success')):
        return row
    for field, names in GROUPS.items():
        for name in names:
            counts = row[field].get(name)
            if not isinstance(counts, dict) or len(counts) != len(REASONS):
                return row
            for reason in REASONS:
                value = counts.get(reason)
                if type(value) is not int or value != 0:
                    return row
    out = {**row, MARKER: 1}
    for field, names in GROUPS.items():
        out[field] = {k: v for k, v in row[field].items() if k not in names}
    return out


def restore(row):
    """Unknown or contradictory rows are returned intact, never partially filled."""
    projection = tick_reason_projection(row)
    if not projection or projection['state'] != 'restorable':
        return row
    out = row.copy()
    del out[MARKER]
    for field, omitted in projection['omittedFields'].items():
        out[field] = {**row[field], **omitted}
    return out
