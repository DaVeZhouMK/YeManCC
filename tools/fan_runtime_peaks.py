"""Read retained Fan Host CPU windows from a YMCC diagnostics ZIP, without extraction."""
import argparse
from bisect import bisect_right
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
import hashlib
import json
import math
from pathlib import Path
import re
import statistics
from uuid import UUID
import zipfile

from log_lane_audit import fan_host_runtime_envelope_valid


RUNTIME = re.compile(r'yeman-fan-host-runtime(?:\.\d+\.log|\.log(?:\.\d+)?)')
LOCAL = timezone(timedelta(hours=8))
# An analysis bucket, not a product timeout. Keep early windows separate
# from steady monitoring, including the first two minutes after a wake.
EARLY = timedelta(minutes=2)


def number(value):
    return type(value) in (float, int) and 0 <= value <= 1e15 and math.isfinite(value)


def optional_number(value):
    return value if number(value) else None


def classify(record):
    event = record['eventName']
    detail = record['details']
    # Both legacy begin/return pairs and newer terminal-only logs carry a return.
    if event in ('hc-operation.begin', 'hc-operation.return') and detail.get('operation') == 'heartbeat-session-verify':
        return 'verifyReturn' if event == 'hc-operation.return' else 'verifyBegin'
    if event == 'api.request-success':
        return {'/api/resume': 'resume', '/api/suspend': 'suspend', '/api/enable': 'enable',
                '/api/close': 'close', '/api/disable': 'disable', '/api/restore': 'restore',
                '/api/release-control': 'release', '/api/shutdown': 'shutdown',
                '/api/preset': 'preset', '/api/acquire-control': 'acquire',
                '/api/open': 'open', '/api/handshake': 'handshake'}.get(detail.get('path'))
    if event in ('host.instance-started', 'temperature.monitor-started', 'host.runtime-sample', 'host.identity'):
        return event


def read_rows(archive):
    by_host = defaultdict(list)
    skipped = Counter()
    size = 0
    for info in archive.infolist():
        if not RUNTIME.fullmatch(info.filename):
            continue
        size += info.file_size
        if size > 128 * 1024 * 1024:
            raise ValueError('Fan runtime logs exceed 128 MiB')
        with archive.open(info) as stream:
            for line, raw in enumerate(stream, 1):
                try:
                    row = json.loads(raw)
                    if not isinstance(row, dict) or not fan_host_runtime_envelope_valid(row):
                        skipped['unbound'] += 1
                        continue
                    stamp = datetime.fromisoformat(row['atUtc'].replace('Z', '+00:00'))
                    if (stamp.tzinfo is None or not 1970 <= stamp.year <= 9998
                            or not isinstance(row['details'], dict)):
                        raise ValueError
                    kind = classify(row)
                except (ValueError, TypeError, KeyError, AttributeError, OverflowError, RecursionError):
                    skipped['invalid'] += 1
                    continue
                if kind:
                    payload = row.get('threadId') if kind in ('verifyBegin', 'verifyReturn') else row['details']
                    by_host[row['runId']].append((stamp, kind, payload, f'{info.filename}:{line}'))
    return by_host, skipped


def monitor_receipt(detail):
    monitor = detail.get('temperatureMonitor')
    if not isinstance(monitor, dict) or monitor.get('active') is not True:
        return None
    ticks = monitor.get('healthyPollCount')
    if type(ticks) is not int or ticks < 0:
        return None
    try:
        origin = datetime.fromisoformat(monitor['startedAtUtc'].replace('Z', '+00:00'))
    except (AttributeError, KeyError, ValueError, TypeError, OverflowError):
        return None
    if not origin.tzinfo or not 1970 <= origin.year <= 9998:
        return None
    return origin, ticks


def window_phase(start, stamp, recent, counts, prior, current):
    # Do not use the archive's export PID as evidence of the sampled host.
    if counts.keys() & {'suspend', 'close', 'disable', 'release', 'shutdown', 'restore'}:
        return 'transition'
    if 'resume' in recent:
        return 'resume'
    if 'host.instance-started' in recent:
        return 'host-start'
    if recent.keys() & {'enable', 'open', 'temperature.monitor-started', 'preset', 'acquire'}:
        return 'control-start-or-change'
    if prior and current:
        prior_end, previous = prior
        origin, ticks = current
        if (previous and origin == previous[0] and ticks > previous[1]
                and origin <= start - EARLY and abs(prior_end - start) <= timedelta(seconds=1)
                and counts['verifyReturn'] and not recent.keys() & {'suspend', 'disable', 'release', 'restore', 'close', 'shutdown'}):
            return 'steady-monitor'
    return 'unknown'


def sta_reading(detail):
    sta, cpu = detail.get('hcStaThread'), detail.get('hcStaCpu')
    if not isinstance(sta, dict) or not isinstance(cpu, dict):
        return None
    identity = tuple(sta.get(key) for key in ('osThreadId', 'managedThreadId', 'capturedAtUnixMs'))
    if any(type(value) is not int or value <= 0 for value in identity):
        return None
    total, clock, offset = (cpu.get(key) for key in ('totalMs', 'processSampleMs', 'readOffsetMs'))
    if not all(number(value) for value in (total, clock, offset)):
        return None
    return identity, total, clock, offset


def sta_window(previous, current, duration):
    if not previous or not current or previous[0] != current[0]:
        return None
    elapsed = current[2] - previous[2]
    # Use Host monotonic time. Gated, skipped or lost samples must not be bridged.
    if elapsed <= 0 or abs(elapsed - duration) > .01:
        return None
    delta = current[1] - previous[1]
    interval = elapsed + current[3] - previous[3]
    if delta < 0 or interval <= 0 or max(previous[3], current[3]) >= elapsed:
        return None
    return dict(deltaMs=delta, intervalMs=interval, cpuMsPerSec=delta * 1000 / interval,
                startOffsetMs=previous[3], endOffsetMs=current[3])


def runtime_reading(detail):
    values = tuple(detail.get(key) for key in
                   ('runtimeSampleMonoMs', 'jitTimeTotalMs', 'jitMethodCount', 'gcPauseTotalMs'))
    if not all(number(v) for v in values) or type(values[2]) is not int:
        return None
    return values


def runtime_window(previous, current, duration):
    if previous is None or current is None:
        return None
    elapsed, jit, methods, pause = (b - a for a, b in zip(previous, current))
    if elapsed <= 0 or abs(elapsed - duration) > .01 or min(jit, methods, pause) < 0:
        return None
    # JIT time and GC pause time are not additive process CPU measurements.
    return dict(jitTimeMs=jit, jitMethods=methods, gcPauseMs=pause)


def memory_reading(detail):
    clock = detail.get('runtimeSampleMonoMs')
    counters = tuple(detail.get(key) for key in (
        'gcAllocatedApproxBytes', 'gcGen0Count', 'gcGen1Count', 'gcGen2Count', 'threadPoolCount', 'threadCount'))
    if not number(clock) or clock < 0 or any(type(x) is not int or x < 0 for x in counters):
        return None
    return (clock, *counters)


def memory_window(previous, current, duration):
    if previous is None or current is None:
        return None
    elapsed, allocated, gen0, gen1, gen2, pool, threads = (b - a for a, b in zip(previous, current))
    if elapsed <= 0 or abs(elapsed - duration) > .01 or min(allocated, gen0, gen1, gen2) < 0:
        return None
    # The counters are read sequentially. A changing pool does not identify
    # the lifetime or CPU cost of any particular OS thread.
    return dict(allocatedApproxBytes=allocated, gen0=gen0, gen1=gen1, gen2=gen2,
                poolChange=pool, threadChange=threads)


def power_reading(detail, prefix='powerCurrent'):
    values = tuple(detail.get(key) for key in
                   ('runtimeSampleMonoMs', prefix+'Checks', prefix+'Unconfirmed', prefix+'WallTotalMs'))
    if not all(number(v) for v in values) or not all(type(v) is int for v in values[1:3]):
        return None
    return values if values[2] <= values[1] else None


def power_window(previous, current, duration):
    if previous is None or current is None:
        return None
    elapsed, checks, unconfirmed, wall = (b - a for a, b in zip(previous, current))
    if elapsed <= 0 or abs(elapsed - duration) > .01 or min(checks, unconfirmed, wall) < 0:
        return None
    if unconfirmed > checks or (checks == 0 and wall != 0):
        return None
    return dict(checks=checks, unconfirmed=unconfirmed, wallMs=wall)


def diagnostic_reading(detail):
    clock = detail.get('runtimeSampleMonoMs')
    resources = detail.get('processResourcesWallMs')
    attribution = detail.get('threadAttributionWallMs')
    attributed = detail.get('threadsAttributed')
    source = detail.get('processResourceSource')
    if source not in ('process', 'self-thread-snapshot') or (source == 'self-thread-snapshot' and attributed):
        source = None
    if type(attributed) is not bool or (not attributed and 'threadAttributionWallMs' in detail):
        resources = None
    return (optional_number(clock), optional_number(resources), optional_number(attribution),
            attributed is True, source)


def diagnostic_window(previous, current, duration):
    # The Host reads process CPU before collecting the snapshot. Only the
    # preceding snapshot's probes fall inside this interval. Neither is CPU.
    if previous is None or current is None:
        return None
    start, resources, attribution, attributed, source = previous
    end = current[0]
    if start is None or end is None or resources is None or end <= start or abs(end - start - duration) > .01:
        return None
    if attributed != (attribution is not None) or resources + (attribution or 0) > duration:
        return None
    probes = dict(processResourcesWallMs=resources, threadAttributionWallMs=attribution)
    if source is not None:
        probes['processResourceSource'] = source
    return probes


def delivery_reading(detail):
    clock = detail.get('runtimeSampleMonoMs')
    count = detail.get('heartbeatHttpDelivered')
    wall = detail.get('heartbeatHttpDeliveredWallTotalMs')
    if number(clock) and type(count) is int and number(count) and number(wall) and (count or not wall):
        return clock, count, wall


def delivery_window(previous, current, duration):
    if previous is None or current is None:
        return None
    elapsed, count, wall = (b - a for a, b in zip(previous, current))
    if elapsed <= 0 or abs(elapsed - duration) > .01 or min(count, wall) < 0 or (not count and wall):
        return None
    # Requests may start in an earlier window or overlap. Do not treat as CPU.
    return dict(delivered=count, wallMs=wall)


def origin_reading(detail):
    clock = detail.get('runtimeSampleMonoMs')
    values = tuple(detail.get(k) for k in ('heartbeatNativeRequests', 'heartbeatRendererRequests',
                                          'heartbeatUnmarkedRequests'))
    if number(clock) and all(type(v) is int and number(v) for v in values):
        return (clock, *values)


def origin_window(previous, current, duration):
    if previous is None or current is None:
        return None
    elapsed, native, renderer, unmarked = (b - a for a, b in zip(previous, current))
    if elapsed <= 0 or abs(elapsed - duration) > .01 or min(native, renderer, unmarked) < 0:
        return None
    return dict(native=native, renderer=renderer, unmarked=unmarked)


def verification_reading(detail, total):
    part = power_reading(detail, 'heartbeatVerifyCurrent')
    if not part or not total:
        return None
    if not 0 <= total[2] - part[2] <= total[1] - part[1] or part[3] > total[3]:
        return None
    return part


def verification_window(previous, current, duration, total):
    part = power_window(previous, current, duration)
    if not total or not part:
        return None
    remaining = total['checks'] - part['checks']
    missed = total['unconfirmed'] - part['unconfirmed']
    wall = total['wallMs'] - part['wallMs']
    # Cumulative stopwatch values are converted to floating-point ms by Host.
    if not 0 <= missed <= remaining or wall < -1e-6 or (remaining == 0 and wall > 1e-6):
        return None
    return part


def thread_reading(detail):
    if (detail.get('threadsAttributed') is not True or detail.get('threadCpuIdKind') != 'os-thread-id'
            or detail.get('threadCpuIntervalBasis') != 'collection-start-to-start'):
        return None
    clock, offset = detail.get('runtimeSampleMonoMs'), detail.get('threadCpuStartOffsetMs')
    hot = detail.get('hotThreads')
    if not number(clock) or not number(offset) or not isinstance(hot, list) or not 1 <= len(hot) <= 8:
        return None
    seen = {}
    starts = detail.get('peakThreadStarts', [])
    if not isinstance(starts, list) or len(starts) > 56:
        return None
    if starts and (detail.get('threadCpuBaseline') is not True or
                   detail.get('threadCpuCollectionReason') != 'peak-baseline'):
        return None
    for item in hot + starts:
        if not isinstance(item, dict):
            return None
        tid = item.get('tid')
        if type(tid) is not int or tid <= 0 or tid in seen:
            return None
        seen[tid] = (item.get('startedAt'), item.get('cpuTotalMs'))
    return clock, offset, seen


def matched_thread(previous, current, detail, top):
    # Thread collection is intermittent. A valid ranking can cover several
    # process samples, or have no usable baseline for this particular thread.
    if previous is None or current is None or detail.get('threadCpuBaseline') is not False:
        return None, None
    span = detail.get('threadCpuIntervalMs')
    elapsed = current[0] - previous[0]
    # Bound both endpoint offsets to 5% of the process interval. Equal
    # durations alone are not evidence that two measurements overlap.
    if (not number(span) or span <= 0 or elapsed <= 0 or abs(elapsed - detail['intervalMs']) > .01
            or max(previous[1], current[1]) > elapsed * .05
            or abs(elapsed + current[1] - previous[1] - span) > .01):
        return None, None
    tid, delta = top.get('tid'), top.get('cpuDeltaMs')
    birth, total = current[2][tid]
    old_birth, old_total = previous[2].get(tid, (None, None))
    # Host prints local time-of-day to milliseconds, not a full birth ID.
    # All three CPU readings are rounded to tenths of a millisecond.
    if (not isinstance(birth, str) or not re.fullmatch(r'(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]\.[0-9]{3}', birth)
            or birth != old_birth
            or not all(number(x) for x in (old_total, total, delta)) or delta <= 0 or total <= old_total
            or abs(total - old_total - delta) > .151):
        return None, None
    return tid, delta


def verify_log_spans(edges):
    # Legacy STA log spacing only, not CPU or the full HTTP/lease transaction.
    if not edges or len(edges) % 2:
        return None
    spans = []
    for i in range(0, len(edges), 2):
        begin, first, tid = edges[i]
        end, last, other = edges[i + 1]
        if (first != 'verifyBegin' or last != 'verifyReturn' or type(tid) is not int or tid <= 0
                or type(other) is not int or tid != other or tid != edges[0][2]
                or end <= begin or (i and begin <= edges[i - 1][0])):
            return None
        spans.append(round((end - begin).total_seconds() * 1000, 3))
    return spans


def summarize(run, rows):
    rows.sort(key=lambda r: r[0])
    events = []
    samples = []
    conflicts = set()
    by_time = {}
    runtime_marks = {}
    unknown = (None,) * 9
    duplicates = invalid = 0
    previous_verify = None
    verify_edges = []
    verify_times = []
    identity_hashes = set()
    module_ids = set()
    for stamp, kind, detail, location in rows:
        if kind in ('host.instance-started', 'host.runtime-sample') and 'loadedHostMvidGuidBytesHexV1' in detail:
            value = detail['loadedHostMvidGuidBytesHexV1']
            module_ids.add(value.lower() if isinstance(value, str) and re.fullmatch(r'[0-9a-fA-F]{32}', value) else None)
        if kind == 'host.identity':
            digest = detail.get('assemblyFileSha256')
            declared = detail.get('payloadDeclaredDllSha256')
            flag = detail.get('assemblyMatchesPayload')
            matched = ((flag is True or flag == 'true') and isinstance(digest, str)
                       and re.fullmatch(r'[0-9a-fA-F]{64}', digest) and isinstance(declared, str)
                       and digest.lower() == declared.lower())
            identity_hashes.add(digest.lower() if matched else None)
            mvid = detail.get('assemblyMvid')
            module_ids.add(mvid.lower() if isinstance(mvid, str) and re.fullmatch(r'[0-9a-fA-F]{32}', mvid) else None)
            continue
        if kind != 'host.runtime-sample':
            if kind in ('verifyBegin', 'verifyReturn'):
                verify_edges.append((stamp, kind, detail))
                verify_times.append(stamp)
                if kind == 'verifyBegin':
                    continue
            if kind == 'verifyReturn':
                if previous_verify and timedelta(0) < stamp - previous_verify <= timedelta(milliseconds=100):
                    events.append((stamp, 'verifyReturnGapAtMost100ms'))
                previous_verify = stamp
            events.append((stamp, kind))
            continue
        cpu, duration = detail.get('cpuMsPerSec'), detail.get('intervalMs')
        # The first process reading has no interval. It can still anchor the
        # first delta, including compilation triggered by startup diagnostics.
        valid = number(cpu) and number(duration) and 0 < duration <= 86400000
        power = power_reading(detail)
        mark = (runtime_reading(detail), sta_reading(detail), power,
                thread_reading(detail), memory_reading(detail), verification_reading(detail, power), origin_reading(detail),
                delivery_reading(detail), diagnostic_reading(detail)
                ) if valid or (cpu is None and duration is None) else unknown
        if stamp in runtime_marks and runtime_marks[stamp] != mark:
            mark = unknown
        runtime_marks[stamp] = mark
        if not valid:
            invalid += 1
            continue
        if stamp in by_time:
            if by_time[stamp] != detail:
                conflicts.add(stamp)
            else:
                duplicates += 1
            continue
        by_time[stamp] = detail
        samples.append((stamp, detail, location))
    times = [time for time, _ in events]
    preceding = {}
    prior_mark = unknown
    for stamp, mark in runtime_marks.items():
        preceding[stamp] = prior_mark
        prior_mark = unknown if stamp in conflicts else mark
    windows = []
    prior = None
    prior_poll_ms = None
    for stamp, detail, location in samples:
        if stamp in conflicts:
            prior = None
            prior_poll_ms = None
            continue
        start = stamp - timedelta(milliseconds=detail['intervalMs'])
        end = bisect_right(times, stamp)
        retained = events[bisect_right(times, start):end]
        counts = Counter(name for _, name in retained)
        returns = [time for time, name in retained if name == 'verifyReturn']
        spans = verify_log_spans(verify_edges[bisect_right(verify_times, start):bisect_right(verify_times, stamp)])
        # Completion spacing only: overlapping rhythms cannot identify callers.
        gaps = [round((b - a).total_seconds() * 1000, 3) for a, b in zip(returns, returns[1:])]
        recent = Counter(name for _, name in events[bisect_right(times, start - EARLY):end])
        current = monitor_receipt(detail)
        phase = window_phase(start, stamp, recent, counts, prior, current)
        prior = (stamp, current)
        monitor = detail.get('temperatureMonitor')
        total = optional_number(monitor.get('totalPollDurationMs')) if current else None
        poll_wall = None
        if phase == 'steady-monitor' and prior_poll_ms is not None and total is not None and total >= prior_poll_ms:
            poll_wall = total - prior_poll_ms
        prior_poll_ms = total
        loops = detail.get('hcLoopStopEvidence')
        sta = detail.get('hcStaThread')
        prior_runtime, prior_sta, prior_power, prior_threads, prior_memory, prior_verify, prior_origin, prior_http, prior_diag = preceding[stamp]
        current_runtime, current_sta, current_power, current_threads, current_memory, current_verify, current_origin, current_http, current_diag = runtime_marks[stamp]
        power = power_window(prior_power, current_power, detail['intervalMs'])
        sta_cpu = sta_window(prior_sta, current_sta, detail['intervalMs'])
        hot = detail.get('hotThreads')
        top = hot[0] if isinstance(hot, list) and hot and isinstance(hot[0], dict) else {}
        tid, delta = matched_thread(prior_threads, current_threads, detail, top)
        reported = None
        if detail.get('threadsAttributed') is True and top:
            reported = dict(tid=optional_number(top.get('tid')), cpuDeltaMs=optional_number(top.get('cpuDeltaMs')),
                            intervalMs=optional_number(detail.get('threadCpuIntervalMs')),
                            startOffsetMs=optional_number(detail.get('threadCpuStartOffsetMs')),
                            baseline=detail.get('threadCpuBaseline') if type(detail.get('threadCpuBaseline')) is bool else None)
        windows.append(dict(end=stamp.astimezone(LOCAL).isoformat(timespec='milliseconds'),
                            intervalMs=detail['intervalMs'], cpuMsPerSec=detail['cpuMsPerSec'],
                            sample=location, retainedEvents=counts, phase=phase,
                            verifyReturnGapsMs=gaps,
                            verifyLogSpansMs=spans,
                            heartbeatRequests=origin_window(prior_origin, current_origin, detail['intervalMs']),
                            heartbeatHttpSuccess=delivery_window(prior_http, current_http, detail['intervalMs']),
                            precedingDiagnosticWall=diagnostic_window(prior_diag, current_diag, detail['intervalMs']),
                            hcStaTid=optional_number(sta.get('osThreadId')) if isinstance(sta, dict) else None,
                            hcStaCpu=sta_cpu,
                            runtime=runtime_window(prior_runtime, current_runtime, detail['intervalMs']),
                            memory=memory_window(prior_memory, current_memory, detail['intervalMs']),
                            powerCurrent=power,
                            heartbeatVerifyCurrent=verification_window(prior_verify, current_verify, detail['intervalMs'], power),
                            threadsAttributed=detail.get('threadsAttributed') is True,
                            reportedTopThread=reported, hottestTid=tid, hottestThreadDeltaMs=delta,
                            lastPollWallMs=optional_number(monitor.get('lastPollDurationMs')) if isinstance(monitor, dict) else None,
                            completedPollWallMs=poll_wall,
                            hcLoopStopActions=optional_number(loops.get('actions')) if isinstance(loops, dict) else None))
    rates = sorted(w['cpuMsPerSec'] for w in windows)
    groups = defaultdict(list)
    for window in windows:
        groups[window['phase']].append(window['cpuMsPerSec'])
    phases = {name: dict(count=len(values), median=statistics.median(values),
                         p95=sorted(values)[math.ceil(len(values)*.95)-1], max=max(values))
              for name, values in groups.items()}
    return dict(run=run, startupDiskSha256=next(iter(identity_hashes)) if len(identity_hashes) == 1 else None,
                loadedMvid=next(iter(module_ids)) if len(module_ids) == 1 else None,
                valid=len(windows), missingOrInvalid=invalid, duplicateSamples=duplicates,
                conflictingTimes=len(conflicts), median=statistics.median(rates) if rates else None,
                p95=rates[math.ceil(len(rates)*.95)-1] if rates else None,
                max=rates[-1] if rates else None,
                phases=phases, windows=sorted(windows, key=lambda w: -w['cpuMsPerSec']))


def analyze(path):
    with path.open('rb') as stream:
        digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        stream.seek(0)
        with zipfile.ZipFile(stream) as archive:
            hosts, skipped = read_rows(archive)
    return dict(archiveSha256=digest, skipped=skipped,
                scope='Fan Host process CPU ms/s over reported intervals. Approximate wall-clock overlap '
                      'with retained events only; not per-operation CPU or instantaneous peaks.',
                hosts=[summarize(key, rows) for key, rows in sorted(hosts.items())])


def compare_candidate(report, inspection):
    if inspection.get('status') != 'PE_PDB_AND_CURRENT_SOURCE_MATCH':
        raise ValueError('Expected qualified fan inspection')
    module, = [m for m in inspection['modules'] if m['name'] == 'YeManFanHost']
    digest = module['dllSha256'].lower()
    mvid = UUID(module['mvid']).bytes_le.hex()
    if not re.fullmatch('[0-9a-f]{64}', digest) or mvid == '0'*32:
        raise ValueError('Invalid candidate identity')
    report['candidate'] = dict(loadedMvid=mvid, startupDiskSha256=digest)
    for host in report['hosts']:
        host['candidateMatch'] = {
            key: None if host[key] is None else host[key] == expected
            for key, expected in report['candidate'].items()
        }


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--inspection', type=Path, help='Compare with local fan candidate inspection.json')
    parser.add_argument('--output', type=Path, help='Write full JSON to a new file')
    args = parser.parse_args()
    report = analyze(args.archive)
    if args.inspection:
        compare_candidate(report, json.loads(args.inspection.read_text(encoding='utf-8-sig')))
    if args.output:
        with args.output.open('x', encoding='utf-8') as stream:
            json.dump(report, stream, indent=2, allow_nan=False)
    print(report['scope'])
    for host in report['hosts']:
        if args.inspection:
            print(host['run'], 'candidate match:', host['candidateMatch'])
        print(host['run'], 'loaded MVID:', host['loadedMvid'] or 'unknown',
              'startup disk SHA256:', host['startupDiskSha256'] or 'unknown',
              'n=', host['valid'], 'median=', host['median'], 'p95=', host['p95'], 'max=', host['max'])
        for w in host['windows'][:5]:
            sta = w['hcStaCpu']
            runtime = w['runtime']
            memory = w['memory']
            power = w['powerCurrent']
            verify = w['heartbeatVerifyCurrent']
            print(' ', w['end'], w['cpuMsPerSec'], w['phase'], w['sample'], dict(w['retainedEvents']),
                  'STA ms/s:', round(sta['cpuMsPerSec'], 3) if sta else 'unknown',
                  'legacy verify log spans ms:', w['verifyLogSpansMs'] or 'unknown',
                  'heartbeat HTTP delivered/wall ms:', w['heartbeatHttpSuccess'] or 'unknown',
                  'previous diagnostic probes (wall ms, not CPU):', w['precedingDiagnosticWall'] or 'unknown',
                  'aligned top tid/ms:', (w['hottestTid'], w['hottestThreadDeltaMs']) if w['hottestTid'] else 'unknown',
                  'poll wall ms:', w['completedPollWallMs'] if w['completedPollWallMs'] is not None else 'unknown',
                  'JIT ms/methods, GC pause ms:',
                  (round(runtime['jitTimeMs'], 2), runtime['jitMethods'], round(runtime['gcPauseMs'], 2))
                  if runtime else 'unknown',
                  'allocated approx B, GC 0/1/2, pool/all thread changes:',
                  (memory['allocatedApproxBytes'], memory['gen0'], memory['gen1'], memory['gen2'],
                   memory['poolChange'], memory['threadChange']) if memory else 'unknown',
                  'reported heartbeat requests:', w['heartbeatRequests'] or 'unknown',
                  'power checks/unconfirmed/wall ms:',
                  (power['checks'], power['unconfirmed'], round(power['wallMs'], 2)) if power else 'unknown',
                  'of which heartbeat verification:',
                  (verify['checks'], verify['unconfirmed'], round(verify['wallMs'], 2)) if verify else 'unknown')
    if not any(h['valid'] for h in report['hosts']):
        parser.error('No qualified Fan Host CPU window in the retained runtime logs')
