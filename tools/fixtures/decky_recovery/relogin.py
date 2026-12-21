"""Small in-memory ZIP controls for the same reader used on Win5 logs."""
import argparse
from copy import deepcopy
import datetime
import hashlib
import io
import json
from pathlib import Path
import sys
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from steam_wake_relogin_readback import inspect, prior_loss, require, verified_card
from watch_relogin import events_since, native_primary, verdict as watch_verdict


def exercise(mode, mutate=None):
    def timestamp(seconds):
        return datetime.datetime.fromtimestamp(start + seconds, datetime.timezone.utc).strftime('%Y-%m-%d %H:%M:%S')

    def card(status):
        return dict(appid=app, gameidString=full, appType=0x40000000, overviewAvailable=True,
                    runningAliasMismatch=False, localDisplayStatus=status,
                    localRunning=status in (1, 4), inRunningList=status in (1, 4))

    def state(status):
        ids = [] if status == 11 else [app]
        return dict(overviews=[card(status)], runningAppIDs=ids, rawRunningCount=len(ids), runningTruncated=False,
                    invalidRunningCount=0, ok=True, mutated=False)

    app = 2149811888
    full = str((app << 32) | 0x02000000)
    start = 1797754196
    game = dict(pid=5376, created=str((start-120+11644473600)*10000000), identityMatches=True, powerGenerationMatches=True)
    steam = dict(pid=10432, created='134422276289517382', identityToken='fixture')
    owner = dict(writerPid=9132, writerProcessCreation100ns='134422276289517382')
    launch = timestamp(-120)
    tracker = dict(appid=app, status='tracked', at=launch, gameIdExactString=full)
    row = dict(game=game, steamClient=steam, tracker=tracker)
    observed = []
    for t in (125, 4765, 6546, 8093, 23515, 25046, 26593, 28125, 29671):
        status = 4 if t < 6312 else 11
        if mode == 'no-loss':
            status = 4
        if t >= 23515 and mode not in ('overlay-only','stopped-wire-running') and not mode.startswith('ended-'):
            status = 4
            if mode == 'launching':
                status = 1
            if mode == 'drops-again' and t == 26593:
                status = 11
        observed.append(dict(row, elapsedMs=t, overviews=[card(status)],
                             interactive=dict(available=True, menuOpen=2, windowActivity=dict(gameidString=full))))
    if mode.startswith('menu-'):
        ui = observed[2]['interactive']
        ui['windowKinds'] = dict(gamepadOverlay=True)
        ui['windowActivity'].update(browserPid=12736, browserObserved=True, browserClosed=False,
                                    windowAppid=app, browserAppid=app, documentVisibility='hidden')
        if mode == 'menu-visible':
            ui['windowActivity']['documentVisibility'] = 'visible'
        if mode == 'menu-main':
            ui['windowActivity']['browserPid'] = None
            ui['windowKinds']['gamepadOverlay'] = False
        if mode == 'menu-alias':
            ui['windowActivity']['browserAppid'] = 730
        if mode == 'menu-closed':
            ui['windowActivity']['browserClosed'] = True
    end = state(status)
    linked = status == 4
    after = dict(row, steam=end, steamRecovery=dict(associationVerified=linked))
    history = dict(firstCurrentAssociationElapsedMs=46, firstLossAfterCurrentElapsedMs=6312,
                   lastReliableRecordEpoch=start+29.671, lastReliableElapsedMs=29671)
    wake = dict(owner, before=row, after=after, observations=observed, associationHistory=history,
                generation=185689, currentPowerGeneration=185689, configEpoch=1, currentConfigEpoch=1,
                wakeAdmission=dict(status='admitted'), receipt=dict(reason='steam-association-current'))
    meta = dict(exportOperation=owner, runningNativeBuild=dict(owner, markerKnown=True,
                compiledMarker='YMCC-NATIVE-BUILD:v1:'+'a'*64))
    link = dict(configEpoch='1', fresh=True, verifiedReadAvailable=True, active=True, snapshotAtTick=382484,
                observedAtTick=381859, originalGame=game, steamClient=steam, appid=app, tracker=tracker,
                nativePrimaryExact=True, ymccSinglePidAccepted=True, trackerGameIdExactString=full,
                gameLaunches=0, trackerExact=True, accountMatched=True, gameIdentitySame=True,
                steamIdentitySame=True, steamUI=end, linked=linked, nativeOverviewAssociated=linked)
    resume = f'[{timestamp(-1)}] CCMInterface::OnSystemPowerStateResume -- CM interface reconnecting\n'
    when = -121 if mode == 'before-launch' else -90
    disconnect = f"[{timestamp(when)}] [Logged Off, 4, 0] ConnectionDisconnected('OK') : 'OK'\n"
    note = f'[{timestamp(when)}] ConnectionDisconnected() not auto reconnecting due to suspend\n'
    cm = disconnect+note+resume
    if mode == 'resume-only':
        cm = resume
    if mode == 'comment-only':
        cm = note+resume
    if mode == 'two-disconnects':
        cm = disconnect+cm
    if mode == 'prior-login':
        cm = f'[{timestamp(when)}] RecvMsgClientLogOnResponse() : processing complete\n'+cm
    if mode == 'long-no-resume':
        cm = disconnect+note
    if mode == 'intervening-login':
        cm = disconnect+f'[{timestamp(-50)}] RecvMsgClientLogOnResponse() : processing complete\n'+resume
    login = f'[{timestamp(5)}] RecvMsgClientLogOnResponse() : processing complete\n'
    if mode=='stopped-wire-running':
        wake['receipt']['rescopeContract']=dict(overviewRefresh='complete',overviewTarget='local-4')
    if mode == 'network':
        wake['receipt'] = None
        cm = f'[{timestamp(0)}] ConnectionDisconnected(offline)\n'
    if mode == 'ui-only':
        cm = ''
    if mode == 'no-login':
        login = ''
    games = f'[{launch}] AppID {full} adding PID 5376 as a tracked process\n'
    if mode != 'no-ssgl':
        games += f'[{timestamp(5)}] SSGL: logged on while running\n'
    if mode == 'duplicate-ssgl':
        games += f'[{timestamp(5)}] SSGL: logged on while running\n'
    if mode == 'second-process':
        games += f'[{timestamp(15)}] AppID {full} adding PID 2920 as a tracked process\n'
    if mode == 'retired':
        games += f'[{timestamp(15)}] AppID {full} no longer tracking PID 5376, exit code 0\n'
    if mode == 'stale':
        link['observedAtTick'] -= 26000
    if mode == 'account':
        link['accountMatched'] = False
    if mode == 'different-generation':
        wake['currentPowerGeneration'] += 1
    if mode == 'new-birth':
        observed[3]['game'] = dict(game, created='1')
    if mode == 'wrong-game':
        observed[-2]['overviews'][0]['gameidString'] = str(app)
    if mode == 'independent-list-missing':
        link['steamUI'] = state(4)
        del link['steamUI']['runningAppIDs']
    if mode.startswith('ended-'):
        link = dict(active=False, phase='idle', reason='waiting-unique-original-instance')
        tracker['exactPath'] = True
        history['lastReliableState'] = dict(appid=app)
        after['game'] = dict(game, identityMatches=False)
        wake.update(phase='blocked',reason='original-game-identity-unavailable',recordEpoch=start+36)
        wake['lastCompletedReport'] = dict(owner, available=True, sameGenerationAsCurrent=True,
                                           generation=185689, recordEpoch=start+34)
        if mode == 'ended-wrong-game':
            observed[3]['game'] = dict(game, created='1')
        if mode == 'ended-wrong-power':
            wake['lastCompletedReport']['generation'] += 1
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        for filename, data in [('log-export-availability', meta), ('wake-recovery-current', wake),
                               ('steam-game-link-current', link)]:
            z.writestr(filename+'.json', json.dumps(data))
        if mode.startswith('ended-'):
            last = dict(wake, recordEpoch=start+34)
            if mode == 'ended-conflict':
                last['observations'] = observed[:-1]
            z.writestr('wake-recovery-last.json', json.dumps(last))
        if mode.startswith('split-') or mutate is not None:
            def finish(second, trigger, legs, sequence=None):
                event = '9132-134422276289517382-' + str(sequence or (second if trigger=='wake' else 20))
                routes=[]
                for route in ('legacy-dynamic','semi-static'):
                    if route not in legs:
                        reason = ('public-steam-command-unavailable-before-admit' if second==6
                                  else 'independent-route-admission')
                        routes.append(dict(route=route, engineDispatched=False, result=None, eventId=None, reason=reason))
                        continue
                    if second==7 and mode=='split-event':
                        event += '1'
                    refusal = 'native-compatibility-contract'
                    result = dict(trigger=dict(kind=trigger, id=event, rulesEpoch='2',
                                               generation='185689' if trigger=='wake' else '0'),
                                  recoveryRoute=route, reason=refusal, status='refused',
                                  lifeKey=('d' if second==7 and mode=='split-life' else 'a')*64,
                                  publisherCallsKnown=True, publisherCalls=0, mutationCommitAttempted=False,
                                  consumed=second==7 and mode=='split-consumed', targetGameId=full, targetAppId=app,
                                  failureDiagnostic=dict(beforeMemoryRead=True,clientReason='unknown',uiReason='unknown',
                                                         clientSha256='b'*64,uiSha256='c'*64))
                    routes.append(dict(route=route, result=result, engineDispatched=True, eventId=event,
                                       reason=refusal, phase='refused', lastResultState='returned-terminal',
                                       terminalEvidenceHistorical=False))
                return dict(owner, event='dual-route-finished', routes=routes,
                            atFileTime=(start+second+11644473600)*10000000)
            if mutate is None:
                older = [finish(1, 'wake', {'legacy-dynamic', 'semi-static'}),
                         finish(6, 'running-lost', {'legacy-dynamic'})]
                recent = [finish(7, 'running-lost', {'legacy-dynamic' if mode == 'split-same-route' else 'semi-static'})]
            else:
                older, recent = wake_retry_rows(finish, mutate)
            for suffix, entries in (('.1', older), ('', recent)):
                z.writestr('steam-original-recovery.jsonl'+suffix, '\n'.join(map(json.dumps, entries)))
        z.writestr('steam/logs/connection_log.txt', cm+login)
        z.writestr('steam/logs/gameprocess_log.txt', games)
        who = app if mode == 'launch-action' else 730
        console = ''.join(f'[{timestamp(12)}] GameAction [AppID {who}, ActionID 23] : LaunchApp changed task to {t}\n'
                          for t in ('CreatingProcess','WaitingGameWindow','Completed'))
        # The console can flush before either a launch action or a tracked PID.
        if mode.startswith('primary-'):
            pid = 5376 if mode == 'primary-same' else 32988
            when = -150 if mode == 'primary-old' else 12
            target = 730 if mode == 'primary-other' else app
            console += f'[{timestamp(when)}] Game process updated : AppID {target} ""test.exe"", ProcID {pid}, IP 0.0.0.0:0\n'
        z.writestr('steam/logs/console_log.txt', console)
    with zipfile.ZipFile(buf) as z:
        return inspect(z)


def wake_retry_rows(finish, mutate):
    # The waiting semi-static route still displays an unrelated old terminal.
    # Only the legacy slot on subsequent admissions points to the first refusal.
    first = finish(1, 'wake', {'legacy-dynamic'}, 13)
    retry = finish(3, 'wake', {'semi-static'}, 15)
    loss = finish(7, 'running-lost', {'legacy-dynamic', 'semi-static'}, 16)
    legacy, waiting = first['routes']
    retained, semi = retry['routes']
    for route in (legacy, semi):
        route['terminalEvidence'] = dict(route=route['route'], eventId=route['eventId'], status=route['phase'],
                                         reason=route['reason'], engineTerminalObserved=True, publisherCallsKnown=True,
                                         publisherCalls=0, diagnosticOnly=True, actionAuthority=False)
    stale = dict(semi['terminalEvidence'], eventId=semi['eventId'].rsplit('-', 1)[0]+'-11')
    waiting.update(phase='waiting', reason='native-record-ui-identity-unavailable', terminalEvidence=stale,
                   terminalEvidenceHistorical=True, lastResultState='no-current-result-retained-terminal')
    retained.update(phase='route-started', terminalEvidence=legacy['terminalEvidence'].copy(),
                    terminalEvidenceHistorical=True, lastResultState='no-current-result-retained-terminal')
    repeat = finish(2, 'wake', set(), 14)
    repeat['routes'] = deepcopy([retained, waiting])
    older, recent = [first, repeat], [retry, loss]
    mutate(older, recent)
    return older, recent


def check_wake_retries():
    """Each mutation changes the diagnostic only. All cards stay stopped."""
    checks = {}
    prefix = '9132-134422276289517382-'

    def check(name, mutate, *, waits=None, retry_ms=3000, running_lost=True):
        result = exercise('overlay-only', mutate)
        require(result['verdict'] == 'CARD_RECOVERY_FAILED' and result['cardRecovered'] is False, name)
        anchor = result['dualRefusal']
        if waits is None:
            require(anchor is None, name)
        else:
            require(anchor and anchor['eventId'] == prefix+'13' and anchor['elapsedMs'] == 1000 and
                    anchor['semiStaticEventId'] == prefix+'15' and anchor['semiStaticElapsedMs'] == retry_ms and
                    anchor['splitReceiptMs'] == retry_ms-1000 and anchor['uiIdentityWaitCount'] == waits, name)
            loss = anchor['runningLost']
            require(loss and loss['eventId'] == prefix+'16' if running_lost else loss is None, name)
        checks[name] = 'UNMATCHED' if anchor is None else 'WAKE_AND_LOSS' if anchor['runningLost'] else 'WAKE_ONLY'

    check('across-rotation', lambda old, new: None, waits=2)
    check('direct-retry', lambda old, new: old.pop(), waits=1)
    def no_history(old, new):
        for row in old:
            row['routes'][1].update(terminalEvidenceHistorical=False, lastResultState='no-current-result',
                                    terminalEvidence=None)
    check('no-semi-history', no_history, waits=2)

    def future_history(old, new):
        for row in old:
            row['routes'][1]['terminalEvidence']['eventId'] = prefix+'15'
    check('future-semi-history', future_history)
    check('historical-only', lambda old, new: old.pop(0))
    check('missing-retry', lambda old, new: new.pop(0))
    check('duplicate-start', lambda old, new: old.insert(0, old[0]))
    check('duplicate-retry', lambda old, new: new.insert(0, new[0]))
    check('no-running-loss', lambda old, new: new.pop(), waits=2, running_lost=False)
    check('duplicate-loss', lambda old, new: new.append(new[-1]), waits=2, running_lost=False)
    check('missing-birth', lambda old, new: new[0].update(writerProcessCreation100ns=None))
    check('other-writer', lambda old, new: new[0].update(writerProcessCreation100ns='134422276289517383'))
    check('wait-interrupted', lambda old, new: old[1]['routes'][1].update(reason='unrelated'))
    check('other-admission', lambda old, new: new[0]['routes'][0].update(reason='other'))
    check('first-historical', lambda old, new: old[0]['routes'][0].update(terminalEvidenceHistorical=True))
    check('first-published', lambda old, new: old[0]['routes'][0]['result'].update(publisherCalls=1))
    check('not-waiting', lambda old, new: old[0]['routes'][1].update(phase='refused'))
    check('old-terminal-current', lambda old, new: old[0]['routes'][1].update(terminalEvidenceHistorical=False))
    check('wrong-backlink', lambda old, new: new[0]['routes'][0]['terminalEvidence'].update(eventId=prefix+'11'))
    check('missing-backlink', lambda old, new: new[0]['routes'][0].pop('terminalEvidence'))
    check('changed-wait-backlink', lambda old, new: old[1]['routes'][0]['terminalEvidence'].update(eventId=prefix+'12'))
    check('historical-retry', lambda old, new: new[0]['routes'][1].update(terminalEvidenceHistorical=True))
    check('unobserved-terminal', lambda old, new: new[0]['routes'][1]['terminalEvidence'].update(engineTerminalObserved=False))
    check('out-of-order', lambda old, new: new[0].update(atFileTime=old[0]['atFileTime']))
    check('late-receipt', lambda old, new: new[0].update(atFileTime=new[0]['atFileTime']+300000000))
    check('loss-before-retry', lambda old, new: new[0].update(atFileTime=new[1]['atFileTime']+10000000),
          waits=2, retry_ms=8000, running_lost=False)

    def change_event(row, number):
        for route in row['routes']:
            if route['engineDispatched']:
                event = prefix+str(number)
                route['eventId'] = route['result']['trigger']['id'] = event
                if 'terminalEvidence' in route:
                    route['terminalEvidence']['eventId'] = event
    check('same-event', lambda old, new: change_event(new[0], 13))
    check('earlier-event', lambda old, new: change_event(new[0], 12))
    check('malformed-id', lambda old, new: change_event(new[0], '15-16'))
    check('early-loss-id', lambda old, new: change_event(new[1], 14), waits=2, running_lost=False)
    check('reused-wake-id', lambda old, new: change_event(new[1], 15), waits=2, running_lost=False)

    for name, field, changes in [
            ('generation', 'trigger', dict(generation='185690')),
            ('rules', 'trigger', dict(rulesEpoch='3')),
            ('trigger', 'trigger', dict(kind='running-lost', generation='0')),
            ('bad-id', 'trigger', dict(id=prefix+'16')),
            ('life', None, dict(lifeKey='d'*64)),
            ('target-app', None, dict(targetAppId=730)),
            ('target-game', None, dict(targetGameId='730')),
            ('route', None, dict(recoveryRoute='legacy-dynamic')),
            ('published', None, dict(publisherCalls=1)),
            ('unknown-calls', None, dict(publisherCallsKnown=False)),
            ('consumed', None, dict(consumed=True)),
            ('mutation', None, dict(mutationCommitAttempted=True)),
            ('client', 'failureDiagnostic', dict(clientSha256='d'*64)),
            ('ui', 'failureDiagnostic', dict(uiSha256='d'*64)),
            ('reason', 'failureDiagnostic', dict(clientReason='other')),
            ('already-read', 'failureDiagnostic', dict(beforeMemoryRead=False))]:
        def change_result(old, new):
            result = new[0]['routes'][1]['result']
            (result[field] if field else result).update(changes)
        check(name, change_result)
    return checks


def check_field_reader():
    records = list(events_since('connection_log.txt', [
        '[2026-12-20 16:27:04] ConnectionDisconnected(offline)',
        '[2026-12-20 16:27:22] RecvMsgClientLogOnResponse() : processing complete'], 42, '123', 5))
    records.extend(events_since('gameprocess_log.txt',
        ['[2026-12-20 16:27:22] SSGL: logged on while running'], 42, '123', 5))
    require([row['event'] for row in records] == ['disconnect','login','ssgl'], 'field events')
    login = records[1]['time']
    def sample(t, state):
        return dict(time=login+t, status=state, listed=state!=11, running=state==4)
    baseline=[sample(-22,4),sample(-10,4)]
    missing=[sample(1,11)]
    late=[sample(t,4) for t in range(3,13,2)]
    success=baseline+missing+late
    action=list(events_since('console_log.txt', [
        '[2026-12-20 16:27:30] GameAction [AppID 42, ActionID 23] : LaunchApp changed task to CreatingProcess'],42,'123',5))
    # Independent test app after SSGL relogin. Its page said Continue while
    # Steam's primary was the helper. Omit the extra-PID and launch rows.
    def primary(pid):
        return list(events_since('console_log.txt', [
            f'[2026-12-20 16:27:28] Game process updated : AppID 3886002810 ""test.exe"", ProcID {pid}, IP 0.0.0.0:0'],
            3886002810,'16690254981147656192',73532))
    controls=[
        (records+primary(32988), success, 'PROCESS_INTERFERENCE'),
        (records+primary(73532), success, 'CARD_RECOVERED'),
        ([], success, 'RELOGIN_NOT_OBSERVED'),
        (records[:-1], success, 'RELOGIN_NOT_OBSERVED'),
        (records, baseline+late, 'LOSS_NOT_OBSERVED_AT_LOGIN'),
        (records, baseline+missing+late[:2], 'INSUFFICIENT_EVIDENCE'),
        (records, baseline+missing+[sample(t,11) for t in range(3,13,2)], 'CARD_RECOVERY_FAILED'),
        (records, baseline+missing+[sample(t,1) for t in range(3,13,2)], 'CARD_RECOVERY_FAILED'),
        (records, success, 'CARD_RECOVERED'),
        (records+action, success, 'PROCESS_INTERFERENCE')]
    for events, samples, expected in controls:
        require(watch_verdict(events,samples)==expected,expected)
    return len(controls)


def check_connection_reader():
    args = 42, '123', 5
    drop = "[2026-12-21 00:34:50] [Logged Off, 4, 0] ConnectionDisconnected('OK') : 'OK'"
    note = '[2026-12-21 00:34:50] ConnectionDisconnected() not auto reconnecting due to suspend'
    resume = '[2026-12-21 00:35:29] CCMInterface::OnSystemPowerStateResume -- CM interface reconnecting'
    login = '[2026-12-21 00:35:40] RecvMsgClientLogOnResponse() : processing complete'
    def parse(rows):
        return list(events_since('connection_log.txt',rows,*args))
    events = parse([drop,note,resume,login])
    require([e['event'] for e in events]==['disconnect','resume','login'], 'suspend remark counted twice')
    require(not parse([note.replace('suspend','user initiated logoff')]), 'logoff comment')
    other = list(events_since('gameprocess_log.txt',[
        '[2026-12-21 00:35:40] SSGL: logged on while running',
        '[2026-12-21 00:35:40] SSGL: InternalUpdateClientGame indicates change to games list'],*args))
    require([e['event'] for e in other]==['ssgl','global-list-change'], 'global event')
    def sample(t, state=4):
        return dict(time=events[-1]['time']+t, status=state, listed=state!=11, running=state==4)
    first = [sample(-60),sample(-15)]
    tail = [sample(i) for i in (3,5,7,9,11)]
    stable = first+tail
    back = first+[sample(1,11)]+tail
    rows = [
        (events,stable,True,'NATIVE_NO_LOSS_OBSERVED'),
        (events,stable,False,'LOSS_NOT_OBSERVED_AT_LOGIN'),
        (events,back,True,'NATIVE_LOSS_THEN_RUNNING'),
        (events,back,False,'CARD_RECOVERED'),
        (events,stable[:-1],True,'INSUFFICIENT_EVIDENCE'),
        (events,first+[sample(1,1)]+tail,True,'LOSS_NOT_OBSERVED_AT_LOGIN'),
        (events,back[:-1]+[sample(11,11)],True,'NATIVE_LOSS_UNRESOLVED'),
        (parse([drop,drop,note,resume,login]),back,False,'RELOGIN_NOT_OBSERVED'),
        (parse([note,resume,login]),back,False,'RELOGIN_NOT_OBSERVED'),
        (parse([resume,login]),stable,True,'RELOGIN_NOT_OBSERVED')]
    for cm, samples, native, expected in rows:
        require(watch_verdict(cm+other,samples,native_reference=native)==expected,expected)
    return len(rows)


def native_reference_controls():
    # Real launch order: the launcher's label persists across both updates.
    app, pid = 2288340, 46756
    rows = [
        '[2026-12-21 00:21:15] Game process added : AppID 2288340 "launcher", ProcID 8372, IP 0.0.0.0:0',
        '[2026-12-21 00:21:16] Game process updated : AppID 2288340 "launcher", ProcID 46756, IP 0.0.0.0:0',
        '[2026-12-21 00:21:20] Game process updated : AppID 2288340 "launcher", ProcID 46756, IP 0.0.0.0:0']
    launch = datetime.datetime(2026,12,21,0,21,15).timestamp()
    checked = []
    def reject(name, fn):
        try:
            fn()
        except ValueError:
            checked.append(name)
            return
        raise ValueError(name)
    witness = native_primary(rows,app,pid,launch)
    require(witness['updated'] and witness['time']==launch+5, 'native handoff')
    checked.append('handoff')
    reject('old-launcher',lambda: native_primary(rows,app,8372,launch))
    reject('prior-cycle',lambda: native_primary(rows,app,pid,launch+6))
    reject('different-app',lambda: native_primary(rows,app+1,pid,launch))
    for name, change in [('new-pid',rows[-1].replace('46756','42')),
                         ('removed',rows[-1].replace('updated :','removed:')),
                         ('remote',rows[-1].replace('0.0.0.0:0','127.0.0.1:1'))]:
        reject(name,lambda: native_primary(rows+[change],app,pid,launch))
    events=list(events_since('console_log.txt',rows[1:],app,str(app),pid))
    require([e['event'] for e in events]==['primary-updated']*2,'missing process updates')
    require(watch_verdict(events,[])=='INSUFFICIENT_EVIDENCE','update alone cannot prove recovery')
    checked.append('event-only')
    card=dict(appid=app,gameidString=str(app),appType=1,localDisplayStatus=4,localRunning=True,
              inRunningList=True,runningAliasMismatch=False,overviewAvailable=True,windowIDs=[])
    state=dict(overviews=[card],runningAppIDs=[app],rawRunningCount=1,runningTruncated=False,invalidRunningCount=0)
    require(verified_card(state,app,str(app),native_reference=True),'native empty window list')
    checked.append('empty-windows')
    reject('default-remains-shortcut',lambda: verified_card(state,app,str(app)))
    for name,changes in [('shortcut',dict(appType=0x40000000)),('alias',dict(runningAliasMismatch=True)),
                         ('mismatched-list',dict(inRunningList=False)),('wrong-full-id',dict(gameidString=str((app<<32)|0x02000000)))]:
        reject(name,lambda: verified_card(dict(state,overviews=[dict(card,**changes)]),app,str(app),native_reference=True))
    require(not verified_card(dict(state,overviews=[dict(card,localDisplayStatus=1)]),app,str(app),native_reference=True),
            'launching is not running')
    checked.append('launching')
    return checked


def compare_archives(directory):
    pins=json.loads(Path(__file__).with_name('win5_relogin.json').read_text('utf-8-sig'))
    results={}
    for pin in pins:
        stamp=pin['archive']
        files=list(directory.glob('YeManCC-logs-'+stamp+'-*.zip'))
        require(len(files)==1 and stamp not in results, 'missing or ambiguous archive '+stamp)
        with files[0].open('rb') as stream:
            h=hashlib.sha256()
            for data in iter(lambda:stream.read(1024*1024),b''):
                h.update(data)
            require(h.hexdigest()==pin['sha'], 'archive hash changed '+stamp)
            stream.seek(0)
            with zipfile.ZipFile(stream) as z:
                result=inspect(z)
                if 'priorPower' in pin:
                    previous=prior_loss(z)
                    require(previous['power']==pin['priorPower'] and previous['cardRecovered'] is None and
                            previous['appid']==2149811888 and previous['gamePid']==12048 and
                            result['appid']==2505537436 and result['gamePid']==10100 and
                            previous['dualRefusal'] and result['dualRefusal'] and
                            previous['dualRefusal']['eventId']!=result['dualRefusal']['eventId'] and
                            all(previous['dualRefusal'][k]==result['dualRefusal'][k] for k in ('clientSha256','uiSha256')),
                            'expected independent disk refusals '+stamp)
                    for sample, expected in ((previous, (8,11)), (result, (19,21))):
                        first = sample['dualRefusal']
                        retry = first['runningLost']
                        require(retry and (first['eventId'],retry['eventId'])==tuple(
                            f"14216-134422360778859674-{n}" for n in expected) and
                            all(d['clientReason']==d['uiReason']=='compatibility-contract-unrecognized'
                                for d in (first,retry)), 'expected separate wake and running-lost refusals '+stamp)
                    result['priorLoss']=previous
        require(result['verdict']==pin['expected'] and result['build']==pin['nativeBuild'] and
                result['power']==pin['power'] and not result['extraTrackedProcesses'] and
                not result['launchActionCount'], 'unexpected historical result '+stamp)
        if pin['expected']=='CARD_RECOVERY_FAILED':
            observed=result['observation']
            require(observed['nativePrimaryExact'] and not observed['listed'] and
                    observed['local']==observed['selected']==observed['mostAvailable']==11 and
                    observed['wakePublisherCalls']==observed['runningLostPublisherCalls']==0 and
                    observed['firstStoppedSampleMs']>=result['firstLossMs'], 'expected original stopped shortcut '+stamp)
        results[stamp]=result
    require(len(results)==6,'expected six independent archives')
    return results


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--win5-archive-dir',type=Path,help='Also check the pinned original archives offline')
    args=parser.parse_args()
    checks = {}
    for verdict, modes in [
        ('CARD_RECOVERED', ['menu-hidden','menu-visible','menu-main','menu-alias','menu-closed',
                            'stable','network','prior-login','primary-same','primary-other','primary-old',
                            'split-valid','split-life','split-event','split-consumed','split-same-route']),
        ('OBSERVED_STOPPED_BEFORE_RETIREMENT',['ended-stopped']),
        ('PRIMARY_CHANGED',['primary-helper']),
        ('RELOGIN_NOT_OBSERVED',['ui-only','no-login','no-ssgl','resume-only','comment-only','two-disconnects',
                                 'before-launch','long-no-resume','intervening-login','duplicate-ssgl']),
        ('CARD_RECOVERY_FAILED',['overlay-only','launching','drops-again','stopped-wire-running']),
        ('EXTRA_TRACKED_PROCESS',['second-process']),
        ('LAUNCH_ACTION_OBSERVED',['launch-action']),
        ('UNKNOWN',['ended-wrong-game','ended-wrong-power','ended-conflict','stale','account','new-birth','retired','different-generation','wrong-game',
                    'no-loss','independent-list-missing'])]:
        for mode in modes:
            try:
                result = exercise(mode)
            except ValueError:
                if verdict != 'UNKNOWN':
                    raise
                checks[mode] = 'UNKNOWN'
                continue
            require(result['verdict']==verdict and result['cardRecovered'] is
                    (None if verdict in ('RELOGIN_NOT_OBSERVED','OBSERVED_STOPPED_BEFORE_RETIREMENT') else verdict=='CARD_RECOVERED'), mode)
            if mode in ('stable','prior-login','network'):
                expected = (0,None) if mode=='network' else (-90000,-1000)
                require((result['disconnectMs'],result['resumeMs'])==expected, mode)
            if mode.startswith('split-'):
                loss=result['dualRefusal']['runningLost']
                require(loss['splitReceiptMs']==1000 if mode=='split-valid' else loss is None, mode)
            if mode in ('stable','split-valid','split-consumed'):
                evidence=result['observation']
                require(evidence['wakePublisherCalls']==(None if mode=='stable' else 0) and
                        evidence['runningLostPublisherCalls']==(0 if mode=='split-valid' else None), mode)
            if mode in ('overlay-only','stopped-wire-running'):
                require(result['overviewTarget']==('local-4' if mode=='stopped-wire-running' else None)
                        and not result['afterRunning'] and not result['cardRecovered'], mode)
            if mode == 'launch-action':
                require(result['launchActionCount']==1 and not result['extraTrackedProcesses'], mode)
            if mode == 'overlay-only':
                require(result['menuObservedWhileStopped']==[2] and not result['stoppedMenuDocuments'],mode)
            if mode.startswith('menu-'):
                expected = [dict(menu=2, elapsedMs=6546, browserPid=12736, visibility=mode[5:])] if mode in ('menu-visible','menu-hidden') else []
                require(result['stoppedMenuDocuments'] == expected, mode)
            checks[mode] = result['verdict']
    report=dict(synthetic=True, checks=checks, fieldControls=check_field_reader(), wakeRetries=check_wake_retries(),
                nativeReference=native_reference_controls(), connectionControls=check_connection_reader())
    if args.win5_archive_dir:
        report['archives']=compare_archives(args.win5_archive_dir)
    print(json.dumps(report))
