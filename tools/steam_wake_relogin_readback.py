"""Read-only, offline Win5 SSGL relogin check. Never reads installed Steam or executes archive contents."""
import argparse
import datetime
import json
import re
import zipfile
from pathlib import Path


def require(condition, why):
    if not condition:
        raise ValueError(why)


def identity(value):
    pid, born = value['pid'], value['created']
    require(type(pid) is int and pid > 0 and isinstance(born, str) and born.isdecimal() and int(born) > 0, 'missing birth')
    return pid, born


def verified_card(state, appid, gameid, *, native_reference=False):
    cards = state['overviews']
    require(len(cards) == 1 and cards[0]['appid'] == appid and cards[0]['gameidString'] == gameid, 'different game')
    card = cards[0]
    if native_reference:
        require(type(appid) is int and 0 < appid <= 0xffffff and gameid == str(appid) and
                type(card['appid']) is int and type(card['appType']) is int and card['appType'] == 1,
                'invalid native game reference')
    else:
        require(card['appType'] == 0x40000000, 'ambiguous shortcut')
    require(card['overviewAvailable'] is True and card['runningAliasMismatch'] is False, 'ambiguous overview')
    status = card['localDisplayStatus']
    require(type(status) is int and status in (1, 4, 11) and type(card['inRunningList']) is bool, 'no local verdict')
    require(card['localRunning'] is (status in (1, 4)), 'conflicting local status')
    if 'runningAppIDs' in state:
        ids = state['runningAppIDs']
        require(isinstance(ids, list) and all(type(i) is int and 0 < i <= 0xffffffff for i in ids)
                and state['rawRunningCount'] == len(ids) == len(set(ids)), 'ambiguous running list')
        require(state.get('runningTruncated') is False and state.get('invalidRunningCount') == 0 and
                isinstance(state['runningAppIDs'], list) and card['inRunningList'] is (appid in state['runningAppIDs']),
                'conflicting running list')
    return status == 4 and card['inRunningList']


def primary_conflict(body, appid, pid):
    """Match the native console's local primary, independently of the tracked process list."""
    if not body.startswith(('Game process added : ', 'Game process updated : ', 'Game process removed: ')):
        return False
    action, _, detail = body.partition(': ')
    if not detail.startswith(f'AppID {appid} '):
        return False
    _, sep, tail = detail.rpartition(', ProcID ')
    if not sep or action.endswith('removed'):
        return True
    return tail.rstrip() != f'{pid}, IP 0.0.0.0:0'


def connection_event(body):
    # Steam also logs "ConnectionDisconnected() not auto reconnecting due to ...".
    # That describes the retry policy. Keep each actual reason, even in the same second.
    if re.search(r"(?:^|\s)ConnectionDisconnected\([^)]+\)", body):
        return 'disconnect'
    if 'RecvMsgClientLogOnResponse() : processing complete' in body:
        return 'login'
    if body.startswith('CCMInterface::OnSystemPowerStateResume -- CM interface reconnecting'):
        return 'resume'
    return None


def _sequence(event):
    sequence = event.rpartition('-')[2]
    require(re.fullmatch('[1-9][0-9]{0,19}', sequence) and int(sequence) < 1 << 64, 'invalid event sequence')
    return int(sequence)


def _refusal_identity(route, owner, generation, appid, gameid):
    """Validate a current dispatched refusal independently of any retained terminal."""
    result = route['result']
    trigger = result['trigger']
    d = result['failureDiagnostic']
    kind, event, rules = trigger['kind'], trigger['id'], trigger['rulesEpoch']
    prefix = f"{owner['writerPid']}-{owner['writerProcessCreation100ns']}-"
    # running-lost has generation 0. Only a wake with an explicit power
    # generation can anchor it to this cycle.
    require(((kind == 'wake' and trigger['generation'] == str(generation)) or
             (kind == 'running-lost' and trigger['generation'] == '0')) and
            re.fullmatch('[a-f0-9]{64}', result['lifeKey']) and
            event == route['eventId'] == prefix+str(_sequence(event)) and
            re.fullmatch('[1-9][0-9]*', rules) and
            route['lastResultState'] == 'returned-terminal' and route['engineDispatched'] is True and
            route['terminalEvidenceHistorical'] is False and route['route'] == result['recoveryRoute'] and
            result.get('route', route['route']) == route['route'] and
            result['targetGameId'] == gameid and type(result['targetAppId']) is int and result['targetAppId'] == appid and
            route['phase'] == result['status'] == 'refused' and
            route['reason'] == result['reason'] == 'native-compatibility-contract' and
            d['beforeMemoryRead'] is True and result['publisherCallsKnown'] is True and
            type(result['publisherCalls']) is int and result['publisherCalls'] == 0 and
            result['consumed'] is False and result['mutationCommitAttempted'] is False and
            all(re.fullmatch('[a-f0-9]{64}', d[k]) for k in ('clientSha256', 'uiSha256')) and
            all(isinstance(d[k], str) and d[k] for k in ('clientReason', 'uiReason')), 'unqualified refusal')
    key = result['lifeKey'], rules, d['clientSha256'], d['uiSha256']
    return kind, event, key, (d['clientReason'], d['uiReason'])


def _current_terminal(route):
    """The retained copy can link attempts only if the original terminal is present."""
    terminal = route['terminalEvidence']
    require(terminal['eventId'] == route['eventId'] and terminal['route'] == route['route'] and
            terminal['status'] == route['phase'] and terminal['reason'] == route['reason'] and
            terminal['engineTerminalObserved'] is True and terminal['diagnosticOnly'] is True and
            terminal['actionAuthority'] is False and terminal['publisherCallsKnown'] is True and
            type(terminal['publisherCalls']) is int and terminal['publisherCalls'] == 0, 'inconsistent terminal')
    return terminal


def _undispatched(route):
    return route['engineDispatched'] is False and route['result'] is None and route['eventId'] is None


def _ui_wait(route, legacy_event):
    if not (_undispatched(route) and route['phase'] == 'waiting' and
            route['reason'] == 'native-record-ui-identity-unavailable'):
        return False
    stale = route['terminalEvidence']
    if stale is None:
        return route['terminalEvidenceHistorical'] is False and route['lastResultState'] == 'no-current-result'
    # A retained semi-static receipt may predate the wake, never complete it.
    return (route['terminalEvidenceHistorical'] is True and
            route['lastResultState'] == 'no-current-result-retained-terminal' and
            stale['route'] == 'semi-static' and stale['eventId'].rpartition('-')[0] == legacy_event.rpartition('-')[0] and
            _sequence(stale['eventId']) < _sequence(legacy_event))


def _retains_legacy(route, terminal):
    return (_undispatched(route) and route['phase'] == 'route-started' and
            route['reason'] == 'independent-route-admission' and route['terminalEvidenceHistorical'] is True and
            route['lastResultState'] == 'no-current-result-retained-terminal' and route['terminalEvidence'] == terminal)


def dual_refusal(raw, names, owner, wake, appid, gameid):
    """Only contemporaneous terminal pairs can explain a disk refusal."""
    if not (type(owner['writerPid']) is int and owner['writerPid'] > 0 and
            isinstance(owner['writerProcessCreation100ns'], str) and
            re.fullmatch('[1-9][0-9]*', owner['writerProcessCreation100ns']) and
            type(wake['generation']) is int and wake['generation'] > 0):
        return None
    pairs = []
    pending = {}
    waiting = split_wake = None
    single_wakes = 0
    history = wake['associationHistory']
    last = history['lastReliableElapsedMs']
    first_loss = history['firstLossAfterCurrentElapsedMs']
    # The wake observer and the running-list observer are independent. The
    # latter may finish in the interval before the first stopped wake sample.
    last_running = max((s['elapsedMs'] for s in wake['observations']
                        if s['elapsedMs'] < first_loss and verified_card(s, appid, gameid)), default=None)
    for name in ('steam-original-recovery.jsonl.1', 'steam-original-recovery.jsonl'):
        if name not in names:
            continue
        for line in raw(name).splitlines():
            if 'dual-route-finished' not in line:
                continue
            try:
                row = json.loads(line)
                if (row.get('event') != 'dual-route-finished' or type(row.get('writerPid')) is not int or
                        row['writerPid'] != owner['writerPid'] or
                        row.get('writerProcessCreation100ns') != owner['writerProcessCreation100ns']):
                    continue
                # Never bridge another operation or a broken row from this writer.
                previous, waiting = waiting, None
                routes = row['routes']
                by_route = {r['route']: r for r in routes}
                if len(routes) != 2 or by_route.keys() != {'legacy-dynamic', 'semi-static'}:
                    continue
                elapsed = round((int(row['atFileTime']) / 10_000_000 - 11644473600
                                 - history['lastReliableRecordEpoch']) * 1000 + last)
                if not 0 <= elapsed <= last:
                    continue
                legacy, semi = by_route['legacy-dynamic'], by_route['semi-static']
                dispatched = [r for r in routes if r['engineDispatched'] is True]
                if not dispatched:
                    # A repeat UI wait has no current event ID or result on either route.
                    if (previous and _retains_legacy(legacy, previous['terminal']) and
                            _ui_wait(semi, previous['terminal']['eventId']) and semi == previous['wait'] and
                            elapsed >= previous['lastMs']):
                        waiting = dict(previous, lastMs=elapsed, waits=previous['waits']+1)
                    continue
                identities = {_refusal_identity(r, owner, wake['generation'], appid, gameid) for r in dispatched}
                if len(identities) != 1:
                    continue
                receipt = identities.pop()
                kind, event, key, reasons = receipt
                detail = dict(eventId=event, elapsedMs=elapsed, clientSha256=key[2], uiSha256=key[3],
                              clientReason=reasons[0], uiReason=reasons[1], publisherCalls=0, beforeMemoryRead=True)
                if len(dispatched) == 2:
                    pairs.append((kind, key, detail))
                    continue
                current = dispatched[0]
                other = semi if current is legacy else legacy
                if not _undispatched(other):
                    continue
                if kind == 'wake':
                    # A requeued wake gets a NEW sequence. Require a direct reference
                    # to the original legacy terminal, plus both independent results.
                    single_wakes += 1
                    terminal = _current_terminal(current)
                    if current is legacy and _ui_wait(semi, event):
                        waiting = dict(terminal=terminal, wait=semi, lastMs=elapsed, waits=1,
                                       key=key, reasons=reasons, detail=detail)
                    elif (current is semi and previous and _retains_legacy(legacy, previous['terminal']) and
                          (key, reasons) == (previous['key'], previous['reasons']) and elapsed > previous['lastMs'] and
                          _sequence(event) > _sequence(previous['terminal']['eventId'])):
                        first = previous['detail']
                        split_wake = (kind, key, dict(first, semiStaticEventId=event, semiStaticElapsedMs=elapsed,
                                                      splitReceiptMs=elapsed-first['elapsedMs'],
                                                      uiIdentityWaitCount=previous['waits']))
                    continue
                # A Busy running-lost command resumes with the SAME event ID.
                if last_running is None or elapsed <= last_running:
                    continue
                if other['reason'] == 'public-steam-command-unavailable-before-admit':
                    pending[receipt] = (current['route'], elapsed)
                    continue
                if other['reason'] != 'independent-route-admission':
                    continue
                first = pending.pop(receipt, None)
                if first is None or first[0] == current['route'] or first[1] > elapsed:
                    continue
                detail['splitReceiptMs'] = elapsed-first[1]
                pairs.append((kind, key, detail))
            except (ValueError, KeyError, AttributeError, TypeError, OverflowError):
                waiting = None
                continue
    if split_wake and single_wakes == 2:
        pairs.append(split_wake)
    anchors = [(key, detail) for kind, key, detail in pairs if kind == 'wake']
    if len(anchors) != 1:
        return None
    key, anchor = anchors[0]
    end = anchor.get('semiStaticElapsedMs', anchor['elapsedMs'])
    # Queued callbacks can arrive late. Neither leg of a running-lost
    # continuation may belong to a request predating the completed wake.
    final_event = anchor.get('semiStaticEventId', anchor['eventId'])
    retries = [detail for kind, other, detail in pairs
               if kind == 'running-lost' and other == key and _sequence(detail['eventId']) > _sequence(final_event)
               and last_running is not None and detail['elapsedMs']-detail.get('splitReceiptMs', 0) > max(last_running, end)]
    anchor['runningLost'] = retries[0] if len(retries) == 1 else None
    return anchor


def inspect(z):
    def raw(name):
        require(z.namelist().count(name) == 1 and z.getinfo(name).file_size <= 32*1024*1024, 'missing, duplicate or large '+name)
        return z.read(name).decode('utf-8-sig')

    meta = json.loads(raw('log-export-availability.json'))
    wake = json.loads(raw('wake-recovery-current.json'))
    link = json.loads(raw('steam-game-link-current.json'))
    owner = meta['exportOperation']
    build = meta['runningNativeBuild']
    require(build['markerKnown'] is True and re.fullmatch('YMCC-NATIVE-BUILD:v1:[0-9a-f]{64}',build['compiledMarker']),
            'unknown build')
    for field in ('writerPid', 'writerProcessCreation100ns'):
        require(owner[field] == wake[field] == build[field], 'different export owner')
    power = wake['generation']
    require(type(power) is int and power > 0 and power == wake['currentPowerGeneration'] and wake['wakeAdmission']['status'] == 'admitted',
            'wake unavailable or retired')
    if (link.get('active') is False and link.get('phase') == 'idle' and
            link.get('reason') == 'waiting-unique-original-instance' and
            wake.get('phase') == 'blocked' and wake.get('reason') == 'original-game-identity-unavailable'):
        # Export after the game has exited: use only the completed observations.
        last = json.loads(raw('wake-recovery-last.json'))
        ref = wake.get('lastCompletedReport') or {}
        require(ref.get('available') is True and ref.get('sameGenerationAsCurrent') is True and
                ref.get('generation') == last.get('generation') == power and
                last['recordEpoch'] == ref.get('recordEpoch') <= wake['recordEpoch'] and
                wake['currentConfigEpoch'] == wake['configEpoch'] == last['configEpoch'] and
                all(owner[k] == last[k] == ref[k] for k in ('writerPid','writerProcessCreation100ns')) and
                all(wake[k] == last[k] for k in ('before','observations','associationHistory','after','wakeAdmission')) and
                last['after']['game']['identityMatches'] is False and
                identity(last['before']['game']) == identity(last['after']['game']), 'changed retired report')
        return dict(retired_loss(raw,z,owner,last), build=build['compiledMarker'].split(':')[-1][:8],
                    pid=owner['writerPid'], continueButtonVerified=False)
    require(wake['configEpoch'] == wake['currentConfigEpoch'] and str(wake['configEpoch']) == link.get('configEpoch'),
            'different settings generation')
    require(link['fresh'] is True and link['verifiedReadAvailable'] is True and link['active'] is True and
            0 <= link['snapshotAtTick']-link['observedAtTick'] <= 30000, 'stale running link')
    game, steam = identity(link['originalGame']), identity(link['steamClient'])
    appid = link['appid']
    require(type(appid) is int and 0 < appid <= 0xffffffff, 'invalid AppID')
    gameid = str((appid << 32) | 0x02000000)
    require(link['nativePrimaryExact'] is True and link['ymccSinglePidAccepted'] is True and
            link['trackerGameIdExactString'] == gameid and link['gameLaunches'] == 0, 'unconfirmed original process')
    require(link['tracker']['gameIdExactString'] == gameid and link['trackerExact'] is True and
            link['accountMatched'] is True and link['gameIdentitySame'] is True and link['steamIdentitySame'] is True,
            'unstable tracking')
    def same(row):
        require(identity(row['game']) == game and identity(row['steamClient']) == steam and
                row['steamClient']['identityToken'] == link['steamClient']['identityToken'] and
                row['game']['identityMatches'] is True and row['game']['powerGenerationMatches'] is True and
                row['tracker']['status'] == 'tracked' and row['tracker']['appid'] == appid, 'changed target')
    for sample in (wake['before'], wake['after']):
        same(sample)
    hist = wake['associationHistory']
    first, loss = hist['firstCurrentAssociationElapsedMs'], hist['firstLossAfterCurrentElapsedMs']
    require(type(first) is int and type(loss) is int and 0 <= first < loss, 'no late disconnect observed')
    start = hist['lastReliableRecordEpoch'] - hist['lastReliableElapsedMs']/1000
    # Both log strings use the device's local time. Derive the zone from the
    # exact process launch row and process birth instead of the reader machine.
    def second(s):
        return datetime.datetime.strptime(s,'%Y-%m-%d %H:%M:%S').replace(tzinfo=datetime.timezone.utc).timestamp()
    born = int(game[1])/10_000_000 - 11644473600
    tracked = wake['before']['tracker']['at']
    zone = round((second(tracked) - born)/900)*900
    require(abs(zone)<=14*3600 and abs(second(tracked)-zone-born)<=4, 'clock or game identity mismatch')
    games = raw('steam/logs/gameprocess_log.txt')
    require(f'[{tracked}] AppID {gameid} adding PID {game[0]} ' in games, 'no tracked launch')
    def times(source, text):
        return [round((second(line[1:20])-zone-start)*1000) for line in source.splitlines()
                if line.startswith('[') and text in line and len(line)>21]
    connection = raw('steam/logs/connection_log.txt')
    # Preserve file order. A preceding login and the next suspend may share a second.
    cm = [(round((second(line[1:20])-zone-start)*1000), kind) for line in connection.splitlines()
          if line.startswith('[') and line[20:22] == '] ' and (kind := connection_event(line[22:]))]
    relogged = times(games, 'SSGL: logged on while running')
    nearby = [t for t in relogged if -1000 <= t <= loss+1000 and abs(t-loss) <= 5000]
    matched = [i for i, (t, kind) in enumerate(cm) if kind == 'login' and
               any(abs(t-ssgl) <= 1000 for ssgl in nearby)]
    if len(nearby) != 1 or len(matched) != 1:
        return dict(verdict='RELOGIN_NOT_OBSERVED',cardRecovered=None,firstLossMs=loss)
    index = matched[0]
    logged_on = cm[index][0]
    begin = max((i+1 for i, (_, kind) in enumerate(cm[:index]) if kind == 'login'), default=0)
    cycle = cm[begin:index]
    drops = [t for t, kind in cycle if kind == 'disconnect']
    # Long sleeps may start well before the wake window. Require the actual
    # disconnect since the tracked launch and a recent resume for those cycles.
    if len(drops) != 1 or not round((second(tracked)-zone-start)*1000) <= drops[0] < logged_on:
        return dict(verdict='RELOGIN_NOT_OBSERVED',cardRecovered=None,firstLossMs=loss)
    disconnected = drops[0]
    resumed = max((t for t, kind in cycle if kind == 'resume' and
                   max(disconnected, -60000) <= t <= logged_on), default=None)
    if disconnected < -60000 and resumed is None:
        return dict(verdict='RELOGIN_NOT_OBSERVED',cardRecovered=None,firstLossMs=loss)
    # The original may remain alive while a second process restores the
    # colour of the card. Never certify recovery during that experiment.
    added = times(games, f'] AppID {gameid} adding PID ')
    ended = times(games, f'] AppID {gameid} no longer tracking PID {game[0]},')
    require(not any(t >= -1000 for t in ended), 'Steam stopped tracking original PID')
    new_pids = sum(t >= -1000 for t in added)
    # Console and gameprocess logs can flush in different orders. A second
    # LaunchApp request can already be in flight before a PID is recorded.
    console = raw('steam/logs/console_log.txt')
    action = re.compile(r'^\[.{19}\] GameAction \[AppID '+str(appid)+
                        r', ActionID (\d+)\] : LaunchApp changed task to (\w+)')
    launches = set()
    primary_changed = False
    for line in console.splitlines():
        if line.startswith('[') and line[20:22] == '] ' and primary_conflict(line[22:], appid, game[0]):
            if second(line[1:20])-zone >= start-1:
                primary_changed = True
        match = action.match(line)
        if match and second(line[1:20])-zone >= start-1:
            launches.add(match[1])
    last_read = hist['lastReliableElapsedMs']
    require(not any(t <= last_read and kind in ('disconnect','login') for t,kind in cm[index+1:]),
            'multiple connection episodes')
    # Menu state, browser document visibility and real game association are
    # independent. Never infer visibility from the menu or another browser.
    documents = []
    history, stopped, menus = [], [], set()
    for sample in wake['observations']:
        same(sample)
        elapsed = sample['elapsedMs']
        require(type(elapsed) is int and (not history or elapsed > history[-1][0]), 'unordered observations')
        running = verified_card(sample, appid, gameid)
        history.append((elapsed, running))
        card = sample['overviews'][0]
        if elapsed >= loss and card['localDisplayStatus'] == 11 and not card['inRunningList']:
            stopped.append(elapsed)
            ui = sample.get('interactive') or {}
            window = ui.get('windowActivity') or {}
            if ui.get('available') is True and window.get('gameidString') == gameid and ui.get('menuOpen') in (1,2):
                menus.add(ui['menuOpen'])
                pid = window.get('browserPid')
                visibility = window.get('documentVisibility')
                kinds = ui.get('windowKinds')
                if (isinstance(kinds, dict) and kinds.get('gamepadOverlay') is True and
                        type(pid) is int and 0 < pid <= 0xffffffff and
                        window.get('browserObserved') is True and window.get('browserClosed') is False and
                        window.get('windowAppid') == appid == window.get('browserAppid') and
                        visibility in ('visible', 'hidden')):
                    documents.append(dict(menu=ui['menuOpen'], elapsedMs=elapsed, browserPid=pid, visibility=visibility))
    require(any(t < loss and ok for t, ok in history) and stopped and stopped[0]-loss <= 5000,
            'missing running to stopped transition')
    tail = history[-5:]
    require(len(tail)==5 and tail[0][0]>=loss and tail[-1][0]-tail[0][0]>=5000 and
            all(b[0]-a[0] <= 5000 for a,b in zip(tail, tail[1:])), 'insufficient late samples')
    age_at_export_ms = link['snapshotAtTick']-link['observedAtTick']
    require(abs(tail[-1][0]-hist['lastReliableElapsedMs'])<=1500 and
            age_at_export_ms < tail[-1][0]-loss, 'link may predate the loss')
    for state in (link['steamUI'], wake['after']['steam']):
        require(state['ok'] is True and state['mutated'] is False and 'runningAppIDs' in state, 'missing independent list')
    linked = verified_card(link['steamUI'], appid, gameid)
    after = verified_card(wake['after']['steam'], appid, gameid)
    require(link['nativeOverviewAssociated'] is linked and link['linked'] is linked and
            wake['after']['steamRecovery']['associationVerified'] is after,
            'conflicting Steam and YMCC verdicts')
    restored = linked and after and all(ok for _,ok in tail) and not new_pids and not launches and not primary_changed
    verdict = 'CARD_RECOVERED' if restored else 'CARD_RECOVERY_FAILED'
    if new_pids or launches:
        verdict = 'EXTRA_TRACKED_PROCESS' if new_pids else 'LAUNCH_ACTION_OBSERVED'
    elif primary_changed:
        verdict = 'PRIMARY_CHANGED'
    # The independent native recovery may succeed without a JS repair.
    # An absent JS receipt has no authority over the observed state.
    receipt = wake.get('receipt') or {}
    # Report actual dispatch evidence separately from the outcome. Reappearance
    # in the list cannot tell us who restored the card. An absent receipt is unknown.
    refusal = dual_refusal(raw,z.namelist(),owner,wake,appid,gameid)
    final_card = link['steamUI']['overviews'][0]
    observed = dict(nativePrimaryExact=link['nativePrimaryExact'], firstStoppedSampleMs=stopped[0],
                    local=final_card['localDisplayStatus'], selected=final_card.get('selectedDisplayStatus'),
                    mostAvailable=final_card.get('mostAvailableDisplayStatus'), listed=final_card['inRunningList'],
                    wakePublisherCalls=refusal['publisherCalls'] if refusal else None,
                    runningLostPublisherCalls=(refusal.get('runningLost') or {}).get('publisherCalls') if refusal else None)
    return dict(verdict=verdict, appid=appid, gamePid=game[0], observation=observed,
                dualRefusal=refusal, disconnectMs=disconnected,
                resumeMs=resumed, reloginMs=logged_on, extraTrackedProcesses=new_pids,
                stoppedMenuDocuments=documents,
                menuObservedWhileStopped=sorted(menus), launchActionCount=len(launches), primaryConflict=primary_changed,
                build=build['compiledMarker'].split(':')[-1][:8], power=power, pid=owner['writerPid'],
                firstRunningMs=first, firstLossMs=loss, loggedOnWhileRunning=True, lateReadbacks=tail,
                linkVerified=linked, afterRunning=after, cardRecovered=restored, continueButtonVerified=False,
                overviewTarget=(receipt.get('rescopeContract') or {}).get('overviewTarget'),
                steamReply=receipt.get('reason'), overview=(receipt.get('rescopeContract') or {}).get('overviewRefresh'))


def prior_loss(z):
    """A retired game has no current link. Report an observed loss only, never a recovery."""
    def raw(name):
        require(z.namelist().count(name)==1 and z.getinfo(name).file_size<=32*1024*1024, 'invalid '+name)
        return z.read(name).decode('utf-8-sig')
    owner=json.loads(raw('log-export-availability.json'))['exportOperation']
    current=json.loads(raw('wake-recovery-current.json'))
    wake=json.loads(raw('wake-recovery-last.json'))
    ref=current['lastCompletedReport']
    require(ref['available'] is True and ref['sameGenerationAsCurrent'] is False and
            ref['generation']==wake['generation']<current['generation'] and
            ref['recordEpoch']==wake['recordEpoch']<current['recordEpoch'] and
            wake['wakeAdmission']['status']=='admitted' and
            all(owner[k]==current[k]==ref[k]==wake[k] for k in ('writerPid','writerProcessCreation100ns')),
            'retired report does not belong to this writer')
    return retired_loss(raw,z,owner,wake)


def retired_loss(raw,z,owner,wake):
    first=wake['before']
    game,steam=identity(first['game']),identity(first['steamClient'])
    appid=first['tracker']['appid']
    require(type(appid) is int and 0<appid<=0xffffffff,'invalid retired AppID')
    full=str((appid<<32)|0x02000000)
    hist=wake['associationHistory']
    loss=hist['firstLossAfterCurrentElapsedMs']
    require(0<=hist['firstCurrentAssociationElapsedMs']<loss and
            hist['lastReliableState']['appid']==appid,'missing retired transition')
    seen=[]
    for row in wake['observations']:
        require(identity(row['game'])==game and identity(row['steamClient'])==steam and
                row['steamClient']['identityToken']==first['steamClient']['identityToken'] and
                row['game']['identityMatches'] is True and row['game']['powerGenerationMatches'] is True and
                row['tracker']['status']=='tracked' and row['tracker']['appid']==appid and
                row['tracker']['exactPath'] is True,'retired identity changed')
        running=verified_card(row,appid,full)
        ms=row['elapsedMs']
        require(type(ms) is int and (not seen or ms>seen[-1][0]),'unordered retired observations')
        seen.append((ms,running,row['overviews'][0]['localDisplayStatus'],row['overviews'][0]['inRunningList']))
    tail=seen[-5:]
    require(any(ms<loss and running for ms,running,_,_ in seen) and len(tail)==5 and
            all(ms>=loss and status==11 and not listed for ms,_,status,listed in tail) and
            tail[-1][0]==hist['lastReliableElapsedMs'] and tail[-1][0]-tail[0][0]>=5000 and
            all(b[0]-a[0]<=5000 for a,b in zip(tail,tail[1:])), 'no sustained loss on prior game')
    return dict(power=wake['generation'],appid=appid,gamePid=game[0],firstLossMs=loss,lateStatus=[v[2] for v in tail],
                verdict='OBSERVED_STOPPED_BEFORE_RETIREMENT',cardRecovered=None,
                dualRefusal=dual_refusal(raw,z.namelist(),owner,wake,appid,full))


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--prior-loss',action='store_true',help='Require evidence for a separate prior loss in this export')
    args=parser.parse_args()
    try:
        with zipfile.ZipFile(args.archive) as z:
            result=inspect(z)
            if args.prior_loss:
                result['priorLoss']=prior_loss(z)
    except (OSError, TypeError, KeyError, IndexError, ValueError, AttributeError, OverflowError, RuntimeError, zipfile.BadZipFile) as error:
        print(json.dumps(dict(verdict='UNKNOWN', reason=str(error))))
        raise SystemExit(2)
    print(json.dumps(result, indent=2))
    raise SystemExit(2 if result['cardRecovered'] is None else 0 if result['cardRecovered'] else 1)
