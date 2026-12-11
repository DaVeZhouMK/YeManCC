"""Replay the directed switch fixture's original lifecycle log, without a ZIP or writes."""
import hashlib
import json
from pathlib import Path
import sys

# Embedded Python intentionally ignores the script directory via its ._pth file.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from log_lane_audit import foreground_configuration_return_progress


def verify(log):
    with log.open('rb') as file:
        raw = file.read(131073)
    assert 0 < len(raw) <= 131072 and raw.endswith(b'\n'), 'Expected bounded complete switch log'
    lines = raw.split(b'\n')[:-1]
    rows = [(i, json.loads(line)) for i, line in enumerate(lines, 1)]
    event = 'native-foreground-isolation'
    terminals = [(i, row) for i, row in rows if row.get('event') == event and
                 row.get('reason') == 'same-helper-terminal-receipt']
    ((old_line, old), (new_line, new)) = terminals
    birth = old['writerProcessCreation100ns']
    writer = str(old['pid']), birth
    assert int(birth) > 0 and new['pid'] == old['pid'] and new['writerProcessCreation100ns'] == birth

    def replay(data, observed, identity=writer):
        result = foreground_configuration_return_progress(data, event, observed, identity)
        return (result or {}).get('rows', ())

    def leases_with_handoff(progress):
        return [row for row in progress if 'isolationToReturnHandoffV1' in row]

    lease, = leases_with_handoff(replay(raw, rows))
    handoff = lease['isolationToReturnHandoffV1']
    assert handoff['state'] == 'reported-isolation-terminal-before-distinct-return-wait'
    assert not handoff['physicalReturnProven'] and not handoff['causationProven']
    for key, terminal in (('isolation', old), ('return', new)):
        attempt = terminal['nativeRefreshWriter']
        assert handoff[key+'HelperAttempt'] == [attempt['attemptId'], attempt['parentPid'], attempt['childPid']]
        assert handoff[key+'RefreshAttemptEdge'] == terminal['refreshAttemptEdge']
    assert handoff['isolationExitCode'] == old['helperExitCode'] == new['helperExitCode'] == 6
    required = ('configurationReturnedWhileIsolationPending', 'isolationTerminal', 'firstReturnWait')
    witnesses = [handoff[key] for key in required]
    config_line, terminal_line, wait_line = [w['line'] for w in witnesses]
    assert config_line < terminal_line == old_line < wait_line < new_line
    series = lease['portRefreshSeriesEvidence']
    return_attempt, = series['attempts']
    assert return_attempt['outcome'] == 'reported-nonzero-exit'
    assert return_attempt['helperAttempt'] == handoff['returnHelperAttempt']
    assert return_attempt['refreshAttemptEdge'] == handoff['returnRefreshAttemptEdge']
    assert return_attempt['wait'] == handoff['firstReturnWait']
    assert return_attempt['terminal']['line'] == new_line
    assert lease['state']=='port-wait-observed-no-restore-close'
    clock = return_attempt['terminalObservationClockV1']
    old_tick, new_tick = [row['helperTerminalObservedTick'] for row in (old, new)]
    assert all(type(tick) is int and 0 < tick < 1 << 64 for tick in (old_tick, new_tick))
    assert old_tick < new_tick
    assert clock['state'] == 'cache-read-finished-before-native-terminal-observation'
    assert clock['observedTick'] == new_tick
    cache = return_attempt['canonicalCacheComparison']
    assert cache['state'] == 'later-cache-read-at-terminal-receipt'
    assert not cache['afterHelperExitProven'] and not cache['physicalIdentityOrGameConsumptionProven']
    wait_cache, end_cache = cache['wait'], cache['terminal']
    assert (wait_cache['sampleSequence'], end_cache['sampleSequence']) == (19,20)
    assert (end_cache['readStartedTick'], end_cache['readCompletedTick'], end_cache['captureBeginTick']) == (new_tick-2,new_tick-1,new_tick)
    assert not clock['exactProcessExitTimeProven'] and not clock['gameConsumptionProven']
    return_terminal = return_attempt['terminal']
    for w in (*witnesses, return_terminal):
        start, size = w['byteOffset'], w['byteLength']
        original = raw[start:start+size]
        assert original == lines[w['line']-1] + b'\n'
        assert hashlib.sha256(original).hexdigest() == w['rawLineSha256']
    assert not leases_with_handoff(replay(raw, [(i,row) for i,row in rows if i != old_line])), 'Missing terminal borrowed another attempt'
    assert not leases_with_handoff(replay(raw, rows, (writer[0], str(int(birth)+1)))), 'Foreign writer birth was accepted'

    def replay_changed(changed):
        data = b'\n'.join(changed)+b'\n'
        return replay(data, [(i,json.loads(line)) for i,line in enumerate(changed,1)])

    controls = 2
    for after_line, duplicate in ((old_line, dict(old, configurationReturned=False)),
                                  (new_line, dict(new, cycleForRestore=False))):
        changed = lines[:after_line]+[json.dumps(duplicate).encode()]+lines[after_line:]
        replayed = leases_with_handoff(replay_changed(changed))
        if after_line==old_line:
            assert not replayed, 'A conflicting isolation terminal did not revoke handoff evidence'
        else:
            still_retained, = replayed
            attempt, = still_retained['portRefreshSeriesEvidence']['attempts']
            assert still_retained['isolationToReturnHandoffV1'] == handoff
            assert attempt['outcome']=='ambiguous' and attempt['terminal'] is None
            assert not {'refreshAttemptEdge','terminalObservationClockV1','canonicalCacheComparison'} & attempt.keys()
        controls+=1
    for tick, state in ((wait_cache['captureEndTick']-1, 'observation-before-wait-capture-end'),
                        (end_cache['captureBeginTick']+1, 'observation-after-capture-start')):
        changed = lines.copy()
        changed[new_line-1] = json.dumps(dict(new, helperTerminalObservedTick=tick)).encode()
        replayed, = leases_with_handoff(replay_changed(changed))
        attempt, = replayed['portRefreshSeriesEvidence']['attempts']
        assert attempt['terminalObservationClockV1']['state'] == state
        assert attempt['canonicalCacheComparison'] == cache and attempt['outcome'] == 'reported-nonzero-exit'
        controls+=1

    # Inserting before the original wait invalidates first-wait handoff too;
    # inserting after it invalidates only the independent return pairing.
    wait = rows[wait_line-1][1]
    for insertion in (wait_line-1, wait_line):
        bad = json.dumps(dict(wait, helperPending=False)).encode()
        changed = lines[:insertion]+[bad]+lines[insertion:]
        replayed, = replay_changed(changed)
        assert replayed.get('isolationToReturnHandoffV1') == (handoff if insertion==wait_line else None)
        attempt, = replayed['portRefreshSeriesEvidence']['attempts']
        assert attempt['outcome']=='reported-nonzero-exit' and attempt['terminal']['line']==new_line+1
        assert attempt['terminal']['rawLineSha256']==return_terminal['rawLineSha256']
        assert not {'refreshAttemptEdge','terminalObservationClockV1','canonicalCacheComparison'} & attempt.keys()
        assert attempt['conflictingWaitStatusV1'] == dict(line=insertion+1,
            byteOffset=sum(len(line)+1 for line in changed[:insertion]), byteLength=len(bad)+1,
            rawLineSha256=hashlib.sha256(bad+b'\n').hexdigest())
        controls+=1

    def clock_only(tick):
        return dict(captured=True, captureBeginTick=tick, clockCopiesV1=1, live=False)

    # A clock can disprove ordering without a qualified input sample.
    for tick, state in ((new_tick, 'cache-window-not-qualified'),
                        (new_tick-1, 'observation-after-capture-start')):
        changed = lines.copy()
        changed[new_line-1] = json.dumps(dict(new,inputBoundary=clock_only(tick))).encode()
        replayed, = leases_with_handoff(replay_changed(changed))
        attempt, = replayed['portRefreshSeriesEvidence']['attempts']
        assert attempt['terminalObservationClockV1']['state']==state
        assert attempt['canonicalCacheComparison']['state']=='cache-observations-unqualified'
        assert attempt['outcome']=='reported-nonzero-exit'
        controls+=1

    repeat = dict(wait,reason='same-cycle-helper-still-live',inputBoundary=clock_only(new_tick+1))
    for pending, field in ((True,'conflictingWaitCapture'),(False,'conflictingWaitStatusV1')):
        inserted = json.dumps(dict(repeat,helperPending=pending)).encode()
        changed = lines[:wait_line]+[inserted]+lines[wait_line:]
        replayed, = leases_with_handoff(replay_changed(changed))
        assert replayed['isolationToReturnHandoffV1']==handoff
        attempt, = replayed['portRefreshSeriesEvidence']['attempts']
        assert attempt['outcome']=='reported-nonzero-exit'
        assert attempt['terminal']['rawLineSha256']==return_terminal['rawLineSha256']
        if pending:
            observation = attempt['terminalObservationClockV1']
            assert observation['state']=='observation-before-wait-capture-end'
            assert attempt['canonicalCacheComparison']==cache
            witness = observation[field]
        else:
            assert not {'refreshAttemptEdge','terminalObservationClockV1','canonicalCacheComparison'} & attempt.keys()
            witness = attempt[field]
        assert witness == dict(line=wait_line+1,byteOffset=sum(len(line)+1 for line in changed[:wait_line]),
                               byteLength=len(inserted)+1,rawLineSha256=hashlib.sha256(inserted+b'\n').hexdigest())
        controls+=1
    return dict(rawSha256=hashlib.sha256(raw).hexdigest(), witnesses=witnesses, returnTerminal=return_terminal,
                returnObservationClockState=clock['state'], cacheComparisonState=cache['state'],
                negativeControls=controls, physicalReturnProven=False)


if __name__ == '__main__':
    assert len(sys.argv) == 2 and not sys.flags.optimize
    print(json.dumps(verify(Path(sys.argv[1])), separators=(',', ':')))
