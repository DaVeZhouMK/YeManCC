"""Opt-in Decky recovery tests. No installed services, device I/O or real sleep."""
from __future__ import annotations
import argparse
from contextlib import contextmanager
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT.parents[2]
TESTING = WORK / 'Testing/YMCC'
PWSH = WORK / 'Environment/Toolchains/PowerShell/7.4.6/pwsh.exe'
NODE = WORK / 'Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe'
FIX = Path('tools/fixtures/decky_recovery')
REGISTRY = Path('tools/ymcc_sim/registry.json')
PROFILES = ('quick', 'wake', 'wallpaper', 'browser', 'controls')
ID = 'plugins.decky-reconnect'
WALLPAPER = ('power-ready-first-frame', 'power-ready-held-play', 'hint-before-freeze',
             'hint-before-freeze-host-off', 'late-menu-open', 'context-timeout-reordered-probe',
             'context-timeout-older-probe', 'context-timeout-withdrawn', 'context-timeout-superseded',
             'isolated-context-timeout', 'selection-replaced', 'late-trusted-focus')


def read(file):
    return json.loads(Path(file).read_text('utf-8-sig'))


def digest(file):
    with Path(file).open('rb') as source:
        return hashlib.file_digest(source,'sha256').hexdigest()


def require(ok, message):
    if not ok:
        raise ValueError(message)


def steps(group, out, sim, assets, steam):
    """One producer per step. --plan and actual execution consume this same list."""
    def node(name, script, *args, limit=60):
        return name, limit, [str(NODE), 'tools/'+script, *args]

    def native(name, script, *args, limit=135):
        return name, limit, [sys.executable, '-B', 'tools/'+script, *args]

    if group == 'quick':
        for n in ['hang_recovery', 'client', 'qam_visibility', 'qam_placement', 'connection_probe', 'hud_keepalive']:
            yield node(n, 'decky_sidebar_'+n+'_selftest.mjs')
        yield node('storm', 'fixtures/decky_recovery/storm.mjs')
        yield node('mapping', 'steam_quick_access_receipt_sleep_selftest.mjs')
        yield node('steam-guard', 'steam_sleep_dispatch_guard_selftest.mjs')
        yield node('handoff', 'screen_standalone_special_actions_selftest.mjs', '--case=menu-composition/wake-qam-handoff')
    elif group == 'wake':
        yield node('relogin','steam_sleep_scope_contract_selftest.mjs','--scope-profile','valve-win64-1797451042',
                   '--pinned-december-bundle',steam)
        yield native('relogin-evidence','fixtures/decky_recovery/relogin.py',limit=15)
        yield native('steam-first-binding','steam_original_recovery_identity_ready_selftest.py',
                     '--output',out/'steam-first-binding',limit=120)
        for kind in ('transport', 'recovery'):
            yield node('ui-'+kind, 'ui_power_'+kind+'_selftest.mjs', '--out-dir', out/('ui-'+kind))
        yield node('fan-wake', 'decky_wake_chain_selftest.mjs', '--fan-committed-wake-only')
        yield node('qam-power', 'steam_qam_receipt_power_selftest.mjs', '--receipt-only')
        yield 'menu-native',90,[str(PWSH),'-NoProfile','-File','tools/verify-screen-touchpads-standalone-special.ps1',
            '-MenuPopupContinuationOnly','-MenuPopupContinuationCase','page-held-shortcut','-ValidationRoot',out/'menu-native']
        for name in ('late-wake', 'timeout', 'negative'):
            yield node(name, 'fixtures/decky_recovery/residency.mjs', sys.executable, sim/name, name, limit=130)
        yield native('broadcast', 'sleep_non_user_wake_selftest.py', '--broadcast-consumer-all',
                     '--output', sim/'broadcast', limit=285)
        yield native('classifier', 'sleep_non_user_wake_selftest.py', '--resume-classification-sender-only',
                     '--resume-sender-case', 'win5-open-s0-classifier-handoff', '--output', sim/'classifier', limit=175)
        for mode in ('classifier-handoff','public-dispatch','wake-admission-replay'):
            extra = ['--classifier-log',sim/'classifier/behavior.stdout.log'] if mode == 'classifier-handoff' else []
            yield native(mode,'sleep_wake_resume_selftest.py','--p0-case',mode,'--output',sim/mode,*extra)
        yield native('steam-parent','steam_original_recovery_dual_route_selftest.py',
                     '--scope','public-wake-parent','--out',out/'steam-parent')
        yield native('steam-terminal','steam_original_recovery_dual_route_selftest.py',
                     '--scope','startup-pair','--route-terminal-only','--out',out/'steam-terminal')
    elif group == 'browser':
        for mode,cap in [('dual',146), ('offline',55), ('cpu',110)]:
            yield node(mode,'fixtures/decky_recovery/browser.cjs',mode,assets,limit=cap)
    elif group == 'wallpaper':
        for variant in WALLPAPER:
            yield node('wp-'+variant,'steam_wallpaper_startup_browser_selftest.mjs',
                       out/('wp-'+variant),'win5-wake-no-dom-focus','--single-viewport','--wake-variant='+variant)
    elif group == 'controls':
        for key in ('mainline_controls','controls34','frame_touchpad','game_actions','global_controls',
                    'gyro','monitor_switch','profile','fan_choice_debounce','power_debounce',
                    'lossless_resilience','native_dropdown','slider_drag'):
            yield node(key, 'decky_sidebar_'+key+'_selftest.mjs')
        yield node('console22-speed','decky_sidebar_console22_actions_selftest.mjs','--speed-only')
        yield node('qam-default','decky_sidebar_qam_default_selftest.mjs','--steam-sp',steam)
        for key in ('decky_performance_intent','decky_menu_display','menu_display_session','menu_brightness'):
            yield node(key,key+'_selftest.mjs')
        yield node('controls-browser','decky_menu_controls_browser_selftest.cjs')
        yield node('plugin','build-decky-sidebar-plugin.mjs','--out',out/'plugin')
        yield node('verify','build-decky-sidebar-plugin.mjs','--out',out/'plugin','--check')
        yield 'typecheck',125,[str(NODE),'node_modules/vue-tsc/bin/vue-tsc.js','--noEmit']


def verify_browser_events(mode, rows, result):
    # Check distinct milestones, not timing-sensitive counts of normal traffic.
    def events(key):
        return [r for r in rows if r.get('event') == key]

    def sequence(names):
        require([r.get('event') for r in rows if r.get('event') in names] == names,
                'browser milestone order: '+mode)

    def integer(n):
        return type(n) is int and n >= 0

    require(rows[0].get('event') == 'inputs' and len(events('inputs')) == 1 and
            rows[0].get('router') == read(FIX/'inputs.json')['wsrouter.ts'] and
            rows[0].get('client') == digest(Path('decky-plugin/src/mirrorClient.ts')),
            'browser input identity')
    require(result.get('errors') == [] and integer(result.get('writeCount')) and
            all(integer(result.get(k)) and result[k] >= 2 for k in ('mid','rid')),
            'browser terminal counters')
    if mode == 'offline':
        sequence(['browser-offline-existing','browser-offline-reconnect','PASS'])
        require(result.get('network') == ['offline','online'], 'browser offline sequence')
    elif mode == 'cpu':
        sequence(['busy-recovered']*4+['PASS'])
        stages=[('small',1300),('echo-first',15300),('input-first',15300),('lost-both',6000)]
        for row,(label,minimum) in zip(events('busy-recovered'),stages,strict=True):
            elapsed=row.get('cost',{}).get('elapsed')
            task=row.get('taskSeconds')
            require(row.get('mode') == label and type(elapsed) in (int,float) and minimum <= elapsed < float('inf')
                    and type(task) in (int,float) and 0 < task < float('inf')
                    and integer(row.get('connections')), 'browser busy segment: '+label)
            if label in ('small','lost-both'):
                require(row['connections'] == int(label=='lost-both'),'browser reconnection count')
        mutation=result.get('result',{})
        require(mutation.get('refused') is True and mutation.get('busy') is False,'browser write recovery')
    else:
        sequence(['external-only-pass','official-down-mirror-ok','router-full-sync-pass','mirror-only-pass',
                  'paused','resumed','queued-timeout-pass','paused','resumed','original-10s-observation',
                  'eventual-local','both-disrupted-local-first-pass','both-disrupted-wan-first-pass',
                  *(['paused','resumed']*3),'PASS'])
        freezes=result.get('freezes')
        require(result.get('attempts') == 4 and isinstance(freezes,list) and len(freezes)==10 and
                all(isinstance(pair,list) and len(pair)==2 and pair[0]==('resume' if i%2 else 'freeze')
                    and integer(pair[1]) and (i==0 or pair[1]>=freezes[i-1][1]) for i,pair in enumerate(freezes))
                and freezes[1][1]-freezes[0][1]>=15400,'browser freeze coverage')
        first=events('both-disrupted-local-first-pass')[0]
        last=events('both-disrupted-wan-first-pass')[0]
        require(all(integer(first.get(k)) and first[k]+1==last.get(k)==result[k] for k in ('mid','rid')),
                'browser dual reconnect counters')


def check(name, log, out, sim):
    """Require actual receipts where the consumer emits structured results."""
    with log.open('rb') as stream:
        data=stream.read(STEP_LOG_LIMIT+1)
    require(len(data)<=STEP_LOG_LIMIT,'oversized step log: '+name)
    text=data.decode('utf-8-sig',errors='replace').strip()
    def unique_fields(pairs):
        obj=dict(pairs)
        require(len(obj)==len(pairs),'duplicate field in '+name)
        return obj
    def control_report(filename):
        with (out/'sidebar/validation'/filename).open('rb') as stream:
            raw=stream.read(65537)
        require(len(raw)<=65536,'oversized '+name+' report')
        obj=json.loads(raw.decode('utf-8-sig'),object_pairs_hook=unique_fields)
        require(isinstance(obj,dict),'invalid '+name+' report')
        return obj
    def tagged(key, content=text):
        values=[json.loads(line[len(key)+1:]) for line in content.splitlines() if line.startswith(key+' ')]
        require(len(values)==1, 'missing or duplicate '+key)
        return values[0]
    if name == 'typecheck':
        return {}
    require(text, 'no output')
    if name=='hud_keepalive':
        r=json.loads(text)
        require(r['passed']>0 and r['failed']==0 and not r['failures'],name)
        return r
    if name=='handoff':
        r=json.loads(text)
        expected={
            'original game wake input must not raise over an open verified game QAM',
            'original game wake input leaves an existing exact game QAM open',
            'ROG two live instances keep the original foreground receiver for Home and QAM',
            'ROG Home uses only the existing active receiver during a stopped shortcut edge',
            'ROG stopped game menu shows the hidden browser and releases it on close',
            'ROG wake returns Steam input after a dropped close without replaying either key',
            'ROG game loses Running between opening and closing the menu',
            'ROG fast repeat waits only before dispatch and cancels on superseding input',
            'BloodySpell running shortcut reopens after a confirmed close without replaying either button',
            'Running reopen waits only for the same close and retires on superseding input',
            'No synthetic wait on unrelated or uncertain running game presses',
            'Win5 held foreground QAM survives missing Running and tracking with no card writes',
            'Held overlay fallback rejects wrong or changing owners without replay or a main window key',
            'Held QAM keeps a verified close through late card publication and a dropped release',
            'An empty Running list with an exact pending card can use only the already active QAM surface',
            'Held QAM accepts one queued WindowStore publication but never a replacement or replay',
            'ROG inactive wake receiver must activate itself before a single delayed QAM dispatch',
            'A confirmed QAM close survives a card and tracker handoff before a fast reopen',
            'Win5 075209 retains both lost-card menus and native Steam repeated opens',
            'Win5 DD2 lost shortcut opens and releases only its held base registration',
            'Win5 background Steam game cannot take the foreground shortcut menu or its release',
            'Win5 two-game exclusion does not authorize ambiguous or other focused browsers',
            'Win5 DD2 split wake refuses a foreign or changed owner without dispatch',
            'Win5 DD2 can ask Steam for its idle game navigation context once before dispatch',
            'Steam Home reports a stopped shortcut before delivery',
        }
        require(r['ok'] and r['caseFilter']=='wake-qam-handoff' and expected.issubset(r['cases'])
                and r['cases']==r['selectedCases'] and r['businessCasesExecuted']==len(r['cases'])
                and r['checks'] and all(c['pass'] for c in r['checks']),name)
        return {'cases':len(r['cases']),'checks':len(r['checks'])}
    if name=='menu-native':
        r=read(out/name/'native-menu-continuation.json')
        require(r['ok'] and not r['systemInputInjected'] and r['selected']=='page-held-shortcut'
                and all(row['ok'] for row in r['cases']),name)
        expected={f'{key}-wake-{host}-{n}' for key in ('home','qam') for host in ('held','empty') for n in range(6)}
        require(expected.issubset(row['name'] for row in r['cases']),name)
        contacts={f'win5-contact-{n}' for n in range(1,28)}
        contacts.update(f'{key}-no-host-contact-{n}' for key in ('home','qam') for n in range(6))
        contacts.update(f'win5-priority-{host}-{ms}' for host in ('held','empty')
                        for ms in (0,2125,2200,3474,5000,7124,7125))
        contacts.update(f'win5-base-home-{mode}-{ms}' for mode in ('held','extra') for ms in (250,3100))
        contacts.update(f'win5-075209-{key}-{n}' for key in ('home','qam') for n in range(1,8))
        contacts.update(f'win5-peer-{state}{key}-{registration}-{birth}' for state in ('','running-')
                        for key in ('home','qam') for registration in ('base','exact') for birth in (8,10))
        require(contacts.issubset(row['name'] for row in r['cases']),name)
        live={f'rog-live-{key}-{host}-{n}' for key in ('home','qam') for host in ('held','empty') for n in range(28,39)}
        require(live.issubset(row['name'] for row in r['cases']),name)
        return {'cases':len(r['cases']),'menuWake':len(expected),'win5Contact':len(contacts),'rogLive':len(live)}
    if name=='steam-disk':
        r=json.loads(text,object_pairs_hook=unique_fields)
        require(set(r['modules'])=={'client','ui'} and r['realSteamRecoveryVerified'] is False and
                all(m['cached'] is True and type(m['accepted']) is bool and re.fullmatch('[a-f0-9]{64}',m['sha256'])
                    for m in r['modules'].values()) and
                r['diskReady'] is all(m['accepted'] for m in r['modules'].values()),name)
        return r
    if name=='steam-first-binding':
        r=json.loads(text)
        cases={row['name']:row for row in r['variants']}
        require(r['passed'] and not r['sourceDrift'] and all(r['callerWiring'].values()) and
                {'FIRST_BINDING','POWER_READY','READY_FORWARD','OWNER_READY'}<=r['productionExtracts'].keys() and
                len(r['variants'])==7 and set(cases)==set(BINDING_CASES) and all(row['passed'] for row in cases.values()) and
                cases['positive']['result']['checks']>=80 and
                r['liveProcessCalls']==r['steamMutations']==r['sleepActions']==0,name)
        return {'checks':cases['positive']['result']['checks'],'variants':len(cases)}
    if name=='relogin-evidence':
        r=json.loads(text)
        require(r['synthetic'] and r['fieldControls']==10 and r['connectionControls']==10 and
                'handoff' in r['nativeReference'] and r['checks']['stable']=='CARD_RECOVERED' and
                all(r['checks'][k]=='RELOGIN_NOT_OBSERVED' for k in ('resume-only','comment-only','two-disconnects')) and
                r['checks']['launch-action']=='LAUNCH_ACTION_OBSERVED' and
                r['checks']['primary-helper']=='PRIMARY_CHANGED' and
                r['checks']['primary-same']=='CARD_RECOVERED' and
                r['checks']['second-process']=='EXTRA_TRACKED_PROCESS' and
                r['checks']['overlay-only']=='CARD_RECOVERY_FAILED' and
                r['checks']['ui-only']=='RELOGIN_NOT_OBSERVED' and
                r['wakeRetries']['across-rotation']==r['wakeRetries']['direct-retry']=='WAKE_AND_LOSS' and
                r['wakeRetries']['loss-before-retry']=='WAKE_ONLY' and all(r['wakeRetries'][k]=='UNMATCHED' for k in ('other-writer','other-admission','wrong-backlink',
                    'generation','rules','life','target-game','first-published','client','ui')),name)
        return r
    if name=='relogin':
        r=json.loads(text)
        require(r['actualValveMethods'] and r['productionScript'] and r['osAndSteamTransportMocked'],name)
        actions=[row for row in r['rows'] if row['case']=='gamepad-action']
        require(len(actions)==6 and all(not row['actualBackendVerified'] for row in actions),name)
        stopped=[row for row in actions if row['status']==11]
        require(len(stopped)==3 and all(row['action']=='Play' and row['runGameMockCalls']==1
                and not row['afterRescope'] and row['temporary']==row['another'] for row in stopped)
                and any(row['another'] for row in stopped),name)
        require({'win5-manual-steam-priority','win5-manual-steam-overlap'}.issubset(
                row['case'] for row in r['rows'] if row.get('sends')==2),name)
        for suffix in ('before','stopped','late'):
            matches=[row for row in r['rows'] if row['case']=='win5-075209-manual-gap-'+suffix]
            require(len(matches)==1 and matches[0]['automatic']==('coalesced' if suffix=='before' else 'complete')
                    and matches[0]['sends']==(3 if suffix=='before' else 4) and matches[0]['lateReads']==[suffix=='late']*5
                    and not matches[0]['actualBackendVerified'],name)
        rows=[row for row in r['rows'] if row['case'].startswith('win5-161035-')]
        expected={'ui-only':True,'relogin-stopped':False,'relogin-late':True,'relogin-lost-again':False,
                  'relogin-launching':False,'relogin-launch-aborted':False,'relogin-launch-complete':True}
        require(len(rows)==len(expected) and {row['case'] for row in rows}=={'win5-161035-'+k for k in expected},name)
        for row in rows:
            stable=expected[row['case'].removeprefix('win5-161035-')]
            require(row['actualOverviewUpdate'] and row['protobufMocked'] and
                    row['partials']==row['completed']==row['sends'] and row['replaced']>=row['sends']+2 and
                    row['lateReads']==[stable]*5 and not row['actualBackendVerified']
                    and row['result']==('running-and-listed' if stable else 'still-disconnected'),name)
        return {'cases':r['cases'],'checks':rows,'realSteamRecoveryVerified':False}
    if name=='steam-guard':
        r=json.loads(text)
        require(r['usesProductionScript'] and r['caseCount']>=17 and not r['expectVulnerable'],name)
    if name=='mapping':
        require('PASS: production mapping receipt consumer' in text,name)
    if name in ('game_actions','power_debounce','fan_choice_debounce','lossless_resilience'):
        if name=='lossless_resilience':
            r=control_report('lossless-resilience-selftest.json')
            count,signature=52,'5fa14c44f076b72a78e40580aeb95f0d4559bcd7fcd83384e47d9a60f2ee95b9'
            titles=r.get('results')
            writes=r.get('hardwareWrites')
            require(text and text.splitlines()[-1]=='Decky Lossless resilience passed 52' and
                    r.get('status')=='passed' and r.get('selection')=='all' and
                    type(r.get('cases')) is int and r['cases']==count and r.get('selectedNames')==titles and
                    r.get('skipped')==[] and r.get('notRunAfterFailure')==[] and
                    r.get('failure',False) is None and r.get('memoryOwnersOnly') is True,name)
            # Virtual clock and trace IDs are fixed. Bind the full wire bytes, including
            # phase, timeout/late delivery, and absence of private exception messages.
            for suffix,size,expected in (
                    ('action-traces',859,'107a69c0aad1381f2dfa5d124efe556c433effca47d9f930955d230e781348a6'),
                    ('failure-receipts',1390,'e60669d223333044d61123e4e49a73f6966f17a486d2591a7e63d9c71577474b')):
                with (out/'sidebar/validation'/f'lossless-{suffix}.jsonl').open('rb') as stream:
                    raw=stream.read(size+1)
                require(len(raw)==size and hashlib.sha256(raw).hexdigest()==expected,'invalid '+suffix)
        elif name=='game_actions':
            r=json.loads(text,object_pairs_hook=unique_fields)
            count,signature=9,'b083880a44bdaa46121176e83373c0962d609989ea4b3e1ea3e52ab5e695cac8'
            titles=r.get('cases')
            writes=r.get('physicalHardwareWrites')
            require(r.get('status')=='passed',name)
        else:
            fan=name=='fan_choice_debounce'
            if fan:
                filename,label='FAN-CHOICE-DEBOUNCE.json','Fan choice debounce'
                count,signature=21,'b54c1ba2db3d8b9db5bb2f4affccfc6313fa7bb3bfe0eb978d278052a53a35f9'
            else:
                filename,label='MAINLINE22-POWER-DEBOUNCE.json','Power debounce'
                count,signature=22,'648dea720b1f0c9bd25c9c05e67f08e277def990bba80cc8383d84426a32bfbe'
            r=control_report(filename)
            titles=r.get('results')
            writes=r.get('realHardwareWrites' if fan else 'hardwareWrites')
            require(text and text.splitlines()[-1]==f'{label} PASS {count}' and
                    type(r.get('cases')) is int and r['cases']==count,name)
            if fan:
                require(r.get('productionScheduler') is True and r.get('status')=='passed' and
                        r.get('selectedCase',False) is None and r.get('omitted')==[],name)
                expected=[dict(name=case,entered=True,passed=True,remainingTimers=0,
                               sendCallbacks=int(i==4),sentRevision=9 if i==4 else None)
                          for i,case in enumerate(('dispose','disconnect','generation','fan permission','harmless revision'))]
                require(json.dumps(r.get('finalAdmissionBoundaries'),sort_keys=True)==json.dumps(expected,sort_keys=True),
                        'fan admission changed')
            else:
                require(r.get('virtualClock') is True,name)
        require(type(writes) is int and writes==0 and isinstance(titles,list) and len(titles)==count and
                all(isinstance(t,str) and t and '\n' not in t for t in titles) and
                hashlib.sha256('\n'.join(titles).encode()).hexdigest()==signature,'incomplete '+name)
        return dict(checks=count,coverageSha256=signature)
    if name=='console22-speed':
        r=control_report('MAINLINE22-ACTIONS.json')
        require(text and text.splitlines()[-1]=='Console22 actions PASS 9' and
                r.get('scope')=='speed-only' and type(r.get('cases')) is int and r['cases']==9 and
                all(r.get(k) is True for k in ('executedThisRun','productionHostRelayAdapters','originalStore')) and
                all(type(r.get(k)) is int and r[k]==0 for k in ('hardwareWrites','realConfigWrites')),
                'incomplete speed-only evidence')
        # Retired six-tier controls are excluded, not successful speed checks.
        for key,count,expected in (
                ('results',9,'4930b8099887e1f38934df9a412c8d6f80c22f7dcbd19ebe2ec6a0b1cc8bfded'),
                ('skippedNames',10,'0c9f4e677f0186dadb8d9844c02e1fa0227ba6efc4352ef87fe500f34eb37100')):
            titles=r.get(key)
            require(isinstance(titles,list) and len(titles)==count and
                    all(isinstance(t,str) and t and '\n' not in t for t in titles) and
                    hashlib.sha256('\n'.join(titles).encode()).hexdigest()==expected,
                    'speed coverage changed: '+key)
        return dict(checks=9,skipped=10,scope='speed-only')
    if name=='profile':
        r=control_report('PROFILE-IMPORT-REMOVE.json')
        titles=r.get('results')
        require(r.get('status')=='passed' and type(r.get('cases')) is int and r['cases']==33 and
                isinstance(titles,list) and len(titles)==33 and
                all(isinstance(t,str) and t and '\n' not in t for t in titles) and
                all(r.get(k) is True for k in ('productionHost','productionRelay',
                    'productionProfileAdapter','productionQueuedStore')) and
                type(r.get('realHardwareWrites')) is int and r['realHardwareWrites']==0,
                'incomplete profile evidence')
        signature=hashlib.sha256('\n'.join(titles).encode()).hexdigest()
        require(signature=='1198142927d57efe60736b0ba85e432cad530a1754805c4721452aeab51780fc',
                'profile coverage changed')
        lines=text.splitlines()
        receipts=[line for line in lines if line.startswith('{"profileAfterSave":')]
        require(len(receipts)==1 and lines[-1]=='Profile import/remove PASS 33','profile receipt missing')
        rows=json.loads(receipts[0])['profileAfterSave']
        expected=[dict(value=v,saved=True,pending=True,restores=0,committed=True)
                  for v in ('dedicated','global')]
        require(json.dumps(rows,sort_keys=True)==json.dumps(expected,sort_keys=True),
                'unexpected profile save or restoration')
        return dict(checks=33,coverageSha256=signature)
    if name=='native_dropdown':
        r=control_report('MAINLINE22-ANCHORED-DROPDOWN.json')
        titles=r.get('results')
        require(bool(text) and
                text.splitlines()[-1]=='Anchored dropdown PASS 20' and
                type(r.get('cases')) is int and r['cases']==20 and
                isinstance(titles,list) and len(titles)==20 and
                all(isinstance(t,str) and t and '\n' not in t for t in titles) and
                r.get('productionComponent') is True and r.get('actualSteamFocus') is False and
                type(r.get('hardwareWrites')) is int and r['hardwareWrites']==0,
                'incomplete dropdown evidence')
        signature=hashlib.sha256('\n'.join(titles).encode()).hexdigest()
        require(signature=='13c367f869579a114b52a8c2ec7145b93d5a367b081c986fd5731e373c65503d',
                'dropdown coverage changed')
        return dict(checks=20,coverageSha256=signature)
    if name=='controls34':
        r=control_report('CONTROLS34-CLIENT-HOST.json')
        titles=r.get('results')
        require(text.splitlines()[-1]=='Controls34 client/host PASS 46' and
                r.get('status')=='passed' and isinstance(titles,list) and len(titles)==r.get('cases')==46 and
                all(isinstance(t,str) and t and '\n' not in t for t in titles) and
                r.get('actualProductionClientHostRelay') is True and r.get('memoryIOOnly') is True and
                all(type(r.get(k)) is int and r[k]==0 for k in ('realFanOrGyroWrites','realConfigurationWrites')),
                'incomplete controls34 evidence')
        signature=hashlib.sha256('\n'.join(titles).encode()).hexdigest()
        require(signature=='efc9fc8acc93076dbc2fe5357753566a09a8978c4beee6c9b04c1e9f71664303' and
                hashlib.sha256('\n'.join(titles[:43]).encode()).hexdigest()=='6647556c01490c51cb0fba18f5e5de27b29b7d2eea7349debb6f2dc9646ee966',
                'controls34 coverage changed')
        return dict(checks=46,coverageSha256=signature)
    if name=='mainline_controls':
        r=control_report('MAINLINE-CONTROLS-COMPATIBILITY.json')
        titles=r.get('results')
        require(text=='Mainline control compatibility PASS 22' and r.get('status')=='passed' and
                isinstance(titles,list) and len(titles)==r.get('cases')==22 and
                all(isinstance(t,str) and t and '\n' not in t for t in titles) and
                all(r.get(k) is True for k in ('productionProjection','productionIntentAdapter','productionBankPatcher'))
                and type(r.get('physicalHardwareWrites')) is int and r['physicalHardwareWrites']==0,
                'incomplete mainline controls evidence')
        signature=hashlib.sha256('\n'.join(titles).encode()).hexdigest()
        require(signature=='82c52c6b0449d783b6a02d80bcdf0b7db30114edca52ced5777ed9c4c68f65d5' and
                hashlib.sha256('\n'.join(titles[:18]).encode()).hexdigest()=='e26fa5c771dff0f35220a1e1e6dffb7c077fc5a7ca8e7b49151baaa37f50afd2',
                'mainline controls coverage changed')
        return dict(checks=22,coverageSha256=signature)
    if name=='gyro':
        r=control_report('MAINLINE21-GYRO-ACTIONS.json')
        lines=text.splitlines()
        titles=r.get('results')
        require(isinstance(titles,list) and len(titles)==r.get('cases')==5 and
                all(isinstance(t,str) and t and '\n' not in t for t in titles) and
                r.get('combinations')==480 and r.get('stage')=='Mainline21' and
                lines[:-1]==['PASS '+t for t in titles] and
                json.dumps(json.loads(lines[-1]),sort_keys=True)==json.dumps(r,sort_keys=True),
                'incomplete gyro evidence')
        require(r.get('retiredGameInputControls') is True and r.get('globalInputOwner') is True and
                r.get('actualSteam') is False and all(type(r.get(k)) is int and r[k]==0
                for k in ('physicalHardwareWrites','realConfigWrites')),'gyro isolation')
        signature=hashlib.sha256('\n'.join(titles).encode()).hexdigest()
        require(signature=='6a3f7162361455f24121fc55d82b0118b9135e44d8dfbb62367e5e1039a1d0b6','gyro coverage changed')
        return dict(checks=len(titles),combinations=r['combinations'],coverageSha256=signature)
    if name=='global_controls':
        r=control_report('GLOBAL-CONTROLS.json')
        lines=text.splitlines()
        require(len(lines)==2 and lines[-1]=='Global controls PASS 36' and
                r.get('cases')==36 and not {'selection','selectedCases'}.intersection(r) and
                all(r.get(k) is True for k in ('pass','actualProductionHostRelayAdapter','memoryIoBoundaries'))
                and all(type(r.get(k)) is int and r[k]==0 for k in ('physicalHardwareWrites','realConfigWrites')),
                'incomplete global controller suite')
        titles=r.get('results')
        require(isinstance(titles,list) and len(titles)==36 and
                all(isinstance(t,str) and t and '\n' not in t for t in titles),'global controller cases')
        signature=hashlib.sha256('\n'.join(titles).encode()).hexdigest()
        prior=[t for t in titles[:35] if not t.startswith('duplicate controller telemetry never extends')]
        require(signature=='7b77b731098995693ac0c059d1c8c7df96f005f5d059e545ab9ed3e2d2dc5768' and
                hashlib.sha256('\n'.join(titles[:35]).encode()).hexdigest()=='e39eb994bdfa187bd80f82f5557affefdd74608240a19d00315b014190e33a58' and
                hashlib.sha256('\n'.join(prior).encode()).hexdigest()=='31df60d299e628fc9b356c793e4607e11a2d21a17de055c28e93e3b6bfd06f49',
                'global controller coverage changed')
        counts=json.loads(lines[0])['controllerPresentationMeasurements']
        sample=dict(samples=120,hostStringifies=0,clockReads=120,extraSnapshots=0,inputSaves=0,timers=0)
        expected=dict(sample,realEdges=3,fresh=sample,blocked=sample)
        require(json.dumps(counts,sort_keys=True)==json.dumps(expected,sort_keys=True),'controller telemetry mismatch')
        return dict(checks=36,coverageSha256=signature,measurements=counts)
    if name=='frame_touchpad':
        r=control_report('MAINLINE23-FRAME-TOUCHPAD.json')
        titles=r.get('results')
        require(text=='Frame/touchpad PASS 49' and r.get('cases')==49 and
                r.get('selection')==[] and r.get('notRun')==[] and isinstance(titles,list)
                and len(titles)==49 and all(isinstance(t,str) and t and '\n' not in t for t in titles),
                'incomplete frame/touchpad suite')
        require(all(r.get(k) is True for k in ('fullOriginalSuiteExecuted','productionHostRelayAdapters',
                'originalStore','independentFrameModel','touchpadsGlobalOnly')) and
                all(type(r.get(k)) is int and r[k]==0 for k in ('realConfigWrites','hardwareWrites')),
                'frame/touchpad isolation')
        signature=hashlib.sha256('\n'.join(titles).encode()).hexdigest()
        require(signature=='bab3493be01c5da96f0474351cd7578aa3369f5ed4f7dcd03d0027801e2fd095' and
                hashlib.sha256('\n'.join(titles[:47]).encode()).hexdigest()==
                'eb2e597c4841413033fa9eced83dc395a95b85667edaccc27e3b1e9527d2144c',
                'frame/touchpad coverage changed')
        return dict(checks=49,coverageSha256=signature)
    if name=='monitor_switch':
        body,_,footer=text.rpartition('\n')
        result=json.loads(body,object_pairs_hook=unique_fields)
        saved=control_report('MONITOR-SWITCH-SELFTEST.json')
        require(json.dumps(result,sort_keys=True)==json.dumps(saved,sort_keys=True),
                'monitor switch report/log mismatch')
        titles=result.get('results')
        require(isinstance(titles,list) and len(titles)==result.get('cases')==21 and
                footer=='Decky monitor switch PASS 21' and
                all(isinstance(t,str) and t and '\n' not in t for t in titles),
                'monitor switch incomplete')
        signature=hashlib.sha256('\n'.join(titles).encode()).hexdigest()
        require(signature=='a01d9ad55549da1bbdad1f6af4bb36d57e05eaac86f2ec3b9ff4316bb4864b70' and
                hashlib.sha256('\n'.join(titles[:19]).encode()).hexdigest()=='02861c91b416ad05b0efe49a62ec6432e4e8fd4e735690f80b14456368498e42',
                'monitor switch coverage changed')
        require(result.get('exactProductionHostRelayAction') is True and
                result.get('originalDisplayIO')=='inert' and
                all(type(result.get(k)) is int and result[k]==0 for k in ('realConfigWrites','hardwareWrites')),
                'monitor switch isolation')
        return dict(checks=len(titles),coverageSha256=signature,hardwareWrites=0,realConfigWrites=0)
    if name=='controls-browser':
        result=json.loads(text)
        require(isinstance(result,dict) and result.get('errors')==[], 'controls browser errors')
        cleanup=result.get('cleanup')
        require(isinstance(cleanup,dict) and cleanup.get('mode')==name and cleanup.get('closed') is True,
                'controls browser cleanup')
        rows=result.get('report')
        require(isinstance(rows,list) and len(rows)==98 and all(
            isinstance(row,list) and len(row)==2 and isinstance(row[0],str) and row[0]
            and '\n' not in row[0] and row[1] is True for row in rows), 'controls browser checks')
        # 94 fixed checks plus two overlay assertions for each of true and false.
        titles={row[0] for row in rows}
        signature=hashlib.sha256('\n'.join(sorted(titles)).encode('utf-8')).hexdigest()
        require(len(titles)==98 and signature=='d03d07f820e9737f8c0e8ed7640d53b2b008c582e685a47fa623d2f3107e306b',
                'controls browser coverage changed')
        return {'checks':len(rows),'coverageSha256':signature,'closed':True}
    if name in ('cpu','dual','offline'):
        rows=[json.loads(line) for line in text.splitlines()]
        proof=[row for row in rows if row.get('event')=='PASS']
        require(len(proof)==1 and not proof[0]['errors'] and proof[0]['writeCount']==int(name=='cpu'),'browser result')
        closed=[row for row in rows if row.get('event')=='cleanup']
        require(len(closed)==1 and rows[-1] is closed[0] and closed[0].get('mode')==name and
                closed[0].get('closed') is True,'browser cleanup missing or inconsistent')
        verify_browser_events(name,rows,proof[0])
        return proof[0]
    if name.startswith('wp-'):
        r=read(out/name/'wallpaper-startup-results.json')
        require(r['ok'] and r['checks']>0 and len(r['results'])==1 and r['results'][0]['variant']==name[3:],name)
        shared=r.get('sharedInputs',False)
        require(type(shared) is bool,'wallpaper input mode')
        retained=r.get('retainedInputs')
        require(type(retained) is bool and shared!=retained,'wallpaper storage selection')
        require(r.get('errors')==[] and r.get('scenarioSelection')=='win5-wake-no-dom-focus' and
                r.get('fixtureSha256')==digest(Path('tools/steam_wallpaper_startup_browser_selftest.mjs')),
                'wallpaper source or page error')
        if shared:
            require(all(not (out/name/leaf).exists() for leaf in
                        ('react.js','react-dom.js','wake-fixture.mp4','wallpaper-startup-bundle.js')),
                    'unexpected duplicate wallpaper artifacts')
        pins=read(FIX/'inputs.json')
        require(r.get('runtimeScripts')==[{'name':n,'sha256':pins[n]} for n in ('react.js','react-dom.js')]
                and r.get('wakeInputSha256')==pins['wake-fixture.mp4'],'wallpaper shared input identity')
        if retained:
            for leaf in ('react.js','react-dom.js','wake-fixture.mp4','wallpaper-startup-bundle.js'):
                expected=r['bundleSha256'] if leaf.endswith('bundle.js') else pins[leaf]
                require(digest(out/name/leaf)==expected,'wallpaper retained input drift: '+leaf)
        if shared:
            folder=out/'wallpaper-tested-source'
            require(r.get('testedSources') and folder.resolve()==folder,'missing wallpaper source evidence')
            for row in r['testedSources']:
                file=folder/hashlib.sha256(row['path'].encode()).hexdigest()
                require(Path(row['snapshot'])==file and file.resolve()==file and file.stat().st_nlink==1
                        and digest(file)==row['sha256'],'wallpaper source evidence drift')
        return {'checks':r['checks'],'sharedInputs':shared}
    if name in ('late-wake','timeout','negative'):
        r=json.loads(text)
        require(r['status']=='passed' and r['sourceIdentityStable'] and r['compileExit']==0 and
                not r['realSleepTriggered'] and r['componentScope']==('timeout' if name=='timeout' else 'late-wake'),name)
        if name=='negative':
            require(r['expectedFaultCaught'] and r['runExit']==1 and r['mutation']=='late-wake-monitor-sender',name)
            return {'faultCaught':True}
        require(r['runExit']==0 and r['mutation']=='none',name)
        return json.loads(r['output'])
    if name=='classifier':
        require(read(sim/'classifier/JOIN-RESULT.json')['pass'],name)
    if name=='broadcast':
        r=read(sim/'broadcast/broadcast-suite-result.json')
        require(r['ok'] and r['matchingNativeBindings'] and r['cases']>=98,name)
        return {'cases':r['cases'],'assertions':r['assertions']}
    if name=='classifier-handoff':
        r=tagged('WIN5_CLASSIFIER_GAME_RELAY')
        require(r['actualSgRealWake'] and r['actualGameLeaseBatch'] and len(r['actualQueueControls'])==2,name)
        return {'arms':len(r['arms'])}
    if name in ('public-dispatch','wake-admission-replay'):
        r=tagged(name.upper().replace('-','_')+'_RESULT')
        require(r['actualPublicDispatch'] and r['cases'],name)
        return {'cases':len(r['cases'])}
    if name=='steam-parent':
        r=tagged('PUBLIC_RUNTIME_PARENT',(out/name/'native.stdout').read_text('utf8'))
        expected={'wake-dynamic-then-semistatic-'+first for first in ('healthy','recovered-native','unqualified')}
        require(not r['failed'] and r['tests']>=26 and expected.issubset(x['name'] for x in r['cases'] if x['pass']),name)
        return {'cases':r['tests'],'checks':r['checks']}
    if name=='steam-terminal':
        r=read(out/name/'native.stdout')
        require(not r['failed'] and len(r['cases'])==r['tests']>=4 and all(x['pass'] for x in r['cases']),name)
        return {'cases':r['tests'],'checks':r['checks']}
    if name in ('storm','fan-wake','hang_recovery','qam_visibility','qam-default'):
        r=json.loads(text.splitlines()[-1])
        if name in ('storm','fan-wake'):
            require(r['passed'] is True,name)
            return r
        if name=='qam_visibility':
            require(len(r['results'])==r['cases']>=49,name)
            return {'cases':r['cases']}
        require(r['status']=='passed',name)
        return {'checks':r.get('mirrorHangCases',r.get('checks'))}
    if name in ('ui-recovery','ui-transport'):
        r=read(out/name/(name.replace('ui-','ui-power-')+'.json'))
        require(r['pass'] and r['cases']>0,name)
        return {'cases':r['cases']}
    if name=='slider_drag':
        r=control_report('SLIDER-DRAG-REGRESSION.json')
        titles=r.get('results')
        require(text.splitlines()[-1]=='Slider drag regression PASS 199' and
                r.get('status')=='passed' and r.get('scope')=='all' and r.get('skippedCases')==8 and
                isinstance(titles,list) and len(titles)==r.get('cases')==199 and
                all(isinstance(t,str) and t and '\n' not in t for t in titles) and
                all(r.get(k) is True for k in ('executedThisRun','productionTsx','strictBrowserTimers','virtualClock'))
                and type(r.get('realHardwareWrites')) is int and r['realHardwareWrites']==0,'slider suite scope')
        signature=hashlib.sha256('\n'.join(titles).encode()).hexdigest()
        require(signature=='aa96a5e1b2b5accc1101175e54ce75d6b7ec66bd99917b8c1731bdfba48cb461',
                'slider coverage changed')
        return dict(checks=len(titles),coverageSha256=signature,skippedCases=8)
    if name in ('client','qam_placement','connection_probe','qam-power'):
        pattern={'client':r'Mirror client tests passed: (\d+)','qam_placement':r'contracts passed: (\d+)',
                 'connection_probe':r'Connection probe PASS (\d+)',
                 'qam-power':r'STEAM_QAM_RECEIPT_POWER_OK cases=(\d+)'}[name]
        match=re.search(pattern,text)
        require(match and int(match[1])>=(20 if name=='qam-power' else 1),name)
        return {'checks':int(match[1])}
    if name=='verify':
        r=json.loads(text)
        require(r['verified'] and r['loaderVersion']==read('decky-plugin/vendor/decky-loader.lock.json')['version']
                and r['buildId']==read(out/'plugin.log')['buildId'] and r['files']
                and all(digest(out/'plugin'/x['name'])==x['sha256'] for x in r['files']),name)
        return {'buildId':r['buildId']}
    return {}


def compare_field(modules, field):
    """A historical failure can reproduce a refusal, never qualify this build."""
    require(set(modules)=={'client','ui'} and all(
        type(m.get('accepted')) is bool and re.fullmatch('[a-f0-9]{64}',m.get('sha256',''))
        and isinstance(m.get('reason'),str) and m['reason'] for m in modules.values()),
        'incomplete comparison module pair')
    refusal=field.get('dualRefusal')
    result=dict(archiveVerdict=field['verdict'],build=field.get('build'),power=field.get('power'),
                gamePid=field.get('gamePid'),sameFiles=None,wake=None,runningLost=None)
    if not refusal:
        return result
    result['sameFiles']=all(refusal[k+'Sha256']==m['sha256'] for k,m in modules.items())
    for label,attempt in (('wake',refusal),('runningLost',refusal.get('runningLost'))):
        if attempt:
            result[label]=dict(publisherCalls=attempt['publisherCalls'],
                reproduced=attempt['beforeMemoryRead'] is True and attempt['publisherCalls']==0 and
                all(not m['accepted'] and m['sha256']==attempt[k+'Sha256'] and m['reason']==attempt[k+'Reason']
                    for k,m in modules.items()))
    return result


def comparison_input(path):
    import zipfile
    path=workspace_input(path,'--compare-relogin')
    require(path.is_file(),'missing comparison archive')
    stamp=daily_stamp(path)
    require(0<stamp[2]<=256*1024**2 and zipfile.is_zipfile(path),'invalid or oversized comparison archive')
    return path,stamp


def compare_archive(path, modules):
    import runpy,zipfile
    path,stamp=comparison_input(path)
    # Isolated Python (-I) deliberately excludes tools from sys.path.
    # Load only the adjacent checked-in reader, never a module from the input.
    inspect=runpy.run_path(str(ROOT/'tools/steam_wake_relogin_readback.py'))['inspect']
    with zipfile.ZipFile(path) as archive:
        result=compare_field(modules,inspect(archive))
    require(daily_stamp(path)==stamp,'comparison archive changed during readback')
    return result


# Admission limits, not a filesystem quota. Do not rotate evidence owned by other runs.
MAX_EVIDENCE_BYTES=2*1024**3
MAX_EVIDENCE_ENTRIES=16384
MAX_RUNS=160
RUN_RESERVE=128*1024**2


def storage_gate(base, starting=False, *, stage=None):
    import stat
    # Count simultaneous files: the last success and previous result are
    # still live until atomic replacement. Do not credit them in advance.
    reserve,slots={
        None:(0,0),
        'step':(STEP_LOG_LIMIT+2*REPORT_LIMIT,2),
        'archive':(DAILY_LIMIT+REPORT_LIMIT,2),
        'report':(REPORT_LIMIT,1),
    }[stage]
    if starting:
        reserve,slots=RUN_RESERVE,3
    require(shutil.disk_usage(WORK).free>20*1024**3+reserve,'insufficient G: space')
    require(base.resolve()==base,'redirected Decky evidence root')
    runs=entries=size=0
    pending=[base] if base.exists() else []
    while pending:
        directory=pending.pop()
        with os.scandir(directory) as children:
            for item in children:
                meta=item.stat(follow_symlinks=False)
                require(not getattr(meta,'st_file_attributes',0)&stat.FILE_ATTRIBUTE_REPARSE_POINT,
                        'redirected Decky evidence entry')
                entries+=1
                if stat.S_ISDIR(meta.st_mode):
                    runs+=int(directory==base)
                    pending.append(Path(item.path))
                else:
                    require(stat.S_ISREG(meta.st_mode),'unexpected Decky evidence entry')
                    size+=meta.st_size
                require(entries<=MAX_EVIDENCE_ENTRIES-slots and runs<=MAX_RUNS-int(starting)
                        and size+reserve<=MAX_EVIDENCE_BYTES,
                        f'Decky evidence capacity reached: {runs} directories, {entries} entries, {size} bytes; review {base}')
    return dict(runs=runs,entries=entries,bytes=size)



REPORT_LIMIT=1024**2


def report_pin(path):
    if not os.path.lexists(path):
        return None
    stamp=daily_stamp(path)
    require(stamp[2]<=REPORT_LIMIT,'oversized Decky report')
    with path.open('rb') as stream:
        data=stream.read(REPORT_LIMIT+1)
    require(len(data)==stamp[2] and daily_stamp(path)==stamp,'Decky report changed during read')
    return stamp,hashlib.sha256(data).digest()


def save(path, report, expected=...):
    # Match the daily reader's limit in actual UTF-8 bytes. Never truncate
    # a receipt or overwrite someone else's interrupted temporary file.
    data=bytearray()
    encoder=json.JSONEncoder(ensure_ascii=False,separators=(',',':'),allow_nan=False)
    for piece in encoder.iterencode(report):
        encoded=piece.encode('utf8')
        require(len(data)+len(encoded)<REPORT_LIMIT,'Decky report exceeds 1 MiB')
        data.extend(encoded)
    data.append(10)
    require(shutil.disk_usage(WORK).free>20*1024**3+len(data),'insufficient G: space for report')
    tmp=path.with_suffix('.tmp')
    require(path.parent.resolve()==path.parent,'redirected Decky report directory')
    prior=report_pin(path)
    require(expected is ... or expected==prior,'Decky report changed between steps')
    wanted=hashlib.sha256(data).digest()
    owned=None
    try:
        with tmp.open('xb') as stream:
            owned=os.fstat(stream.fileno())
            require(stream.write(data)==len(data),'short Decky report write')
        require(os.path.samestat(owned,tmp.lstat()) and report_pin(tmp)[1]==wanted and
                report_pin(path)==prior,'Decky report changed during publication')
        tmp.replace(path)
        published=report_pin(path)
        require(published and published[1]==wanted and os.path.samestat(owned,path.lstat()),
                'Decky report changed after publication')
        return published
    finally:
        if owned is not None and os.path.lexists(tmp) and os.path.samestat(owned,tmp.lstat()):
            tmp.unlink()



STEP_LOG_LIMIT=1024**2


def bounded_child(command,env,timeout,*,cwd=None,stream=None):
    # Only log producers merge stderr. Machine-readable JSON must stay separate.
    import threading
    merged=stream is not None
    child=subprocess.Popen(command,env=env,cwd=cwd,stdout=subprocess.PIPE,
                           stderr=subprocess.STDOUT if merged else subprocess.PIPE,
                           bufsize=0,creationflags=subprocess.CREATE_NO_WINDOW)
    output,diagnostics=bytearray(),bytearray()
    errors=[]
    def drain(pipe,buffer):
        try:
            with pipe:
                while chunk:=pipe.read(65536):
                    remaining=STEP_LOG_LIMIT+1-len(buffer)
                    if remaining>0:
                        buffer.extend(chunk[:remaining])
                    # Continue draining on overflow so a writer can release its lock.
        except Exception as error:
            errors.append(error)
    pipes=[(child.stdout,output)]
    if not merged:
        pipes.append((child.stderr,diagnostics))
    readers=[threading.Thread(target=drain,args=pair,daemon=True) for pair in pipes]
    try:
        for reader in readers:
            reader.start()
        code=child.wait(timeout)
    finally:
        try:
            if child.poll() is None:
                subprocess.run(['taskkill.exe','/pid',str(child.pid),'/t','/f'],timeout=10,
                               stdout=subprocess.DEVNULL,stderr=subprocess.STDOUT)
                child.wait(timeout=5)
        finally:
            for reader,(pipe,_) in zip(readers,pipes):
                if reader.ident is not None:
                    reader.join(5)
                else:
                    pipe.close()
            if merged:
                length=min(len(output),STEP_LOG_LIMIT)
                require(shutil.disk_usage(WORK).free>20*1024**3+length,'insufficient G: space for log')
                require(stream.write(output[:length])==length,'short Decky log write')
    label=Path(stream.name).name if merged else Path(command[0]).name
    require(not any(r.is_alive() for r in readers),'Decky output pipe still held: '+label)
    if errors:
        raise errors[0]
    require(len(output)+len(diagnostics)<=STEP_LOG_LIMIT,'Decky step log exceeded 1 MiB: '+label)
    return code,output,diagnostics


def run_child(command,env,timeout,log,*,cwd=None):
    with log.open('xb') as stream:
        return bounded_child(command,env,timeout,cwd=cwd,stream=stream)[0]


def capture_receipt(command,env,timeout,*,cwd=None):
    code,output,diagnostics=bounded_child(command,env,timeout,cwd=cwd)
    require(code==0,diagnostics[-1200:].decode('utf8','replace') or f'Decky child exit {code}')
    return output.decode('utf8')


DAILY_LIMIT=16*1024**2


class DailyZipSink:
    """Limit the actual ZIP, including central directory and incompressible data."""
    def __init__(self,stream):
        self.stream=stream
        self.seek,self.tell,self.flush=stream.seek,stream.tell,stream.flush

    def write(self,data):
        require(self.tell()+len(data)<=DAILY_LIMIT,'daily ZIP exceeds 16 MiB')
        return self.stream.write(data)


def daily_bytes(file,identity):
    with file.open('rb') as source:
        meta=os.fstat(source.fileno())
        require((meta.st_dev,meta.st_ino,meta.st_size,meta.st_mtime_ns)==identity,
                'daily input replaced')
        data=source.read(meta.st_size+1)
        require(len(data)==meta.st_size,'daily input changed size')
        return data



def daily_stamp(file):
    import stat
    meta=file.lstat()
    require(stat.S_ISREG(meta.st_mode) and meta.st_nlink==1 and file.resolve()==file,'daily link')
    return (meta.st_dev,meta.st_ino,meta.st_size,meta.st_mtime_ns)


QUICK_DETAILS=(
    ('hang_recovery','MIRROR-HANG-RECOVERY.json','cases','results'),
    ('client','MIRROR-CLIENT-SELFTEST.json','cases','results'),
    ('qam_placement','MAINLINE19-QAM-PLACEMENT.json','cases','results'),
    ('connection_probe','CONNECTION-PROBE-SELFTEST.json','passed','tests'),
    ('hud_keepalive','HUD-KEEPALIVE-FIXED.json','passed','cases'))


def verify_daily_members(archive,profile,report,names):
    # A valid result and logs alone do not authorize retiring unrelated files.
    expected={'result.json',*(name+'.log' for name in names)}
    if profile=='quick':
        expected.add('sidebar/Build/hud-owned-child-under-test.cjs')
        expected.update('sidebar/validation/'+leaf for _,leaf,_,_ in QUICK_DETAILS)
    elif profile=='wallpaper':
        hashes={}
        for name in names:
            result=name+'/wallpaper-startup-results.json'
            expected.add(result)
            data=json.loads(archive.read(result))
            require(data.get('ok') is True and data.get('sharedInputs') is True and
                    len(data['results'])==1 and data['results'][0]['variant']==name[3:] and
                    data.get('testedSources'),'daily wallpaper receipt mismatch')
            for row in data['testedSources']:
                member='wallpaper-tested-source/'+hashlib.sha256(row['path'].encode()).hexdigest()
                require(Path(row['snapshot'])==Path(report['evidence'])/member,
                        'daily source path mismatch')
                if member not in hashes:
                    hashes[member]=hashlib.sha256(archive.read(member)).hexdigest()
                require(hashes[member]==row['sha256'],'daily source content mismatch')
        expected.update(hashes)
    require(len(archive.namelist())==len(expected) and set(archive.namelist())==expected,
            'unexpected or missing daily archive members')


def daily_pin(file):
    stamp=daily_stamp(file)
    require(stamp[2]<=DAILY_LIMIT,'oversized prior daily ZIP')
    sha=digest(file)
    require(daily_stamp(file)==stamp,'daily archive changed during hashing')
    return stamp,sha


def daily_report(data):
    def unique(pairs):
        values=dict(pairs)
        require(len(values)==len(pairs),'duplicate daily receipt field')
        return values
    return json.loads(data.decode('utf-8-sig'),object_pairs_hook=unique)


def verify_daily_owner(report,base,profile,names):
    import math
    require(isinstance(report,dict) and report.get('id')==ID and report.get('daily') is True and
            report.get('profile')==profile and report.get('status')=='PASS' and
            all(report.get(k) is False for k in ('realSleep','installedSteam','realSteamRecoveryVerified')) and
            report.get('nativeDiskCompatibility')=='NOT_TESTED','unexpected daily owner or scope')
    started=report.get('started')
    require(type(started) in (int,float) and 0<started<2**63 and math.isfinite(started),
            'invalid daily start')
    # Initial v1 browser reports predate successOutput; their run path and
    # scope must still agree. Never follow a path supplied by the ZIP.
    run=report.get('evidence')
    require(isinstance(run,str) and Path(run).parent==base and
            re.fullmatch(r'D4-\d{8}-\d{6}-[a-f0-9]{8}',Path(run).name) and
            ('successOutput' not in report or report['successOutput']==str(base/f'{profile}-latest.zip')),
            'unexpected daily destination')
    rows=report.get('steps')
    require(isinstance(rows,list) and type(report.get('passed')) is int and
            report['passed']==len(rows)==len(names) and
            all(isinstance(s,dict) and s.get('name')==name and s.get('status')=='PASS' and
                type(s.get('exit')) is int and s['exit']==0 for s,name in zip(rows,names)),
            'invalid daily step coverage')


def daily_destination(base,profile,started):
    import zipfile
    archive=base/f'{profile}-latest.zip'
    tmp=base/f'{profile}-latest.partial'
    marker=f'YMCC-Decky-{profile.title()}-Daily-v1'.encode('ascii')
    require(not os.path.lexists(tmp),'occupied daily staging path: '+str(tmp))
    prior=daily_pin(archive) if os.path.lexists(archive) else None
    if prior is not None:
        with zipfile.ZipFile(archive) as old:
            members=old.infolist()
            require(old.comment==marker and len(members)<=1024 and
                    len({m.filename.casefold() for m in members})==len(members) and
                    all(m.filename==m.orig_filename and m.compress_type in (0,8) and not m.flag_bits&1
                        for m in members) and sum(m.file_size for m in members)<=DAILY_LIMIT and
                    old.getinfo('result.json').file_size<=REPORT_LIMIT,'not a daily archive')
            previous=daily_report(old.read('result.json'))
            names=[step[0] for step in steps(profile,base,None,None,None)]
            verify_daily_owner(previous,base,profile,names)
            require(previous.get('daily') is True and previous.get('profile')==profile and
                    previous['status']=='PASS' and previous['started']<started,'not an older daily run')
            for name,step in zip(names,previous['steps'],strict=True):
                require(step['name']==name and step['status']=='PASS' and step['exit']==0 and
                        old.getinfo(name+'.log').file_size<=STEP_LOG_LIMIT and
                        hashlib.sha256(old.read(name+'.log')).hexdigest()==step['logHash'],
                        'prior daily log mismatch')
            verify_daily_members(old,profile,previous,names)
            require(old.testzip() is None,'prior daily ZIP failed CRC')
        require(daily_pin(archive)==prior,'daily archive changed during admission')
    return archive,tmp,marker,prior


def publish_daily(out, report, identity, *, report_identity=None):
    """Only this invocation's successful daily run is disposable after verified packing."""
    import zipfile
    import stat
    base=TESTING/'Evidence/DeckyRecovery'
    require(out.parent==base and out.resolve()==out and os.path.samestat(identity,out.stat())
            and re.fullmatch(r'D4-\d{8}-\d{6}-[a-f0-9]{8}',out.name),'daily output identity')
    pins={}
    def admitted_json(file,limit):
        stamp=daily_stamp(file)
        require(stamp[2]<=limit,'oversized daily JSON')
        with file.open('rb') as stream:
            data=stream.read(stamp[2]+1)
        require(len(data)==stamp[2] and daily_stamp(file)==stamp,'daily JSON changed during admission')
        pins[file]=hashlib.sha256(data).hexdigest()
        return daily_report(data)
    require(report['status']=='PASS' and report['profile'] in ('wallpaper','browser','quick') and report['daily']
            and report['evidence']==str(out) and admitted_json(out/'result.json',REPORT_LIMIT)==report,'daily receipt')
    if report_identity is not None:
        require(report_pin(out/'result.json')==report_identity and
                pins[out/'result.json']==report_identity[1].hex(),'daily report changed before packing')
    storage_gate(base,stage='archive')
    expected={out/'result.json'}
    profile=report['profile']
    folders=set()
    names=[step[0] for step in steps(profile,out,None,None,None)]
    verify_daily_owner(report,base,profile,names)
    for name,step in zip(names,report['steps'],strict=True):
        log=out/(name+'.log')
        require(step['name']==name and step['status']=='PASS' and step['exit']==0 and
                digest(log)==step['logHash'] and check(name,log,out,None)==step['receipt'],
                'daily step identity')
        pins[log]=step['logHash']
        expected.add(log)
        if profile=='wallpaper':
            require(step['receipt']['sharedInputs'],'daily wallpaper requires shared inputs')
            result=out/name/'wallpaper-startup-results.json'
            folders.update((out/'wallpaper-tested-source',result.parent))
            expected.add(result)
            expected.update(Path(row['snapshot']) for row in admitted_json(result,DAILY_LIMIT)['testedSources'])
    if profile=='quick':
        validation=out/'sidebar/validation'
        build=out/'sidebar/Build'
        folders.update((out/'sidebar',validation,build))
        expected.add(build/'hud-owned-child-under-test.cjs')
        receipts={row['name']:row['receipt'] for row in report['steps']}
        for key,leaf,total,rows in QUICK_DETAILS:
            source=validation/leaf
            require(source.resolve()==source and source.stat().st_size<=16*1024**2,'quick evidence path')
            data=admitted_json(source,DAILY_LIMIT)
            count=receipts[key]['passed' if key=='hud_keepalive' else 'checks']
            require(isinstance(data[rows],list) and len(data[rows])==data[total]==count and
                    data.get('failed',0)==0,'quick receipt mismatch: '+key)
            expected.add(source)
    actual=set(out.iterdir())
    for directory in folders:
        require(directory.resolve()==directory and directory.is_dir(),'daily directory identity')
        actual.update(directory.iterdir())
    require(actual==expected|folders,'unexpected daily output; keep original')
    stamps={file:daily_stamp(file) for file in expected}
    require(sum(s[2] for s in stamps.values())<=DAILY_LIMIT,'daily archive too large')
    for file in expected-pins.keys():
        pins[file]=digest(file)
    archive,tmp,marker,prior=daily_destination(base,profile,report['started'])
    require(shutil.disk_usage(WORK).free>20*1024**3+DAILY_LIMIT+REPORT_LIMIT,'insufficient G: space')
    stream=tmp.open('x+b')
    owned=os.fstat(stream.fileno())
    try:
        with zipfile.ZipFile(DailyZipSink(stream),'w',zipfile.ZIP_DEFLATED) as z:
            z.comment=marker
            for file in sorted(expected):
                data=daily_bytes(file,stamps[file])
                require(hashlib.sha256(data).hexdigest()==pins[file],'daily input changed before packing')
                z.writestr(file.relative_to(out).as_posix(),data)
        stream.flush()
        # Bind the verified bytes, not just the file ID and last-write time.
        stream.seek(0)
        archive_hash=hashlib.file_digest(stream,'sha256').hexdigest()
        with zipfile.ZipFile(stream) as z:
            verify_daily_owner(daily_report(z.read('result.json')),base,profile,names)
            verify_daily_members(z,profile,report,names)
            for file in expected:
                data=z.read(file.relative_to(out).as_posix())
                require(daily_stamp(file)==stamps[file] and data==daily_bytes(file,stamps[file]),'daily verification')
                require(hashlib.sha256(data).hexdigest()==pins[file],'daily member changed during verification')
        stream.close()
        require(os.path.samestat(owned,tmp.lstat()) and daily_pin(tmp)[1]==archive_hash,
                'daily staging changed after verification')
        require((daily_pin(archive) if os.path.lexists(archive) else None)==prior,'daily archive changed')
        tmp.replace(archive)
        require(os.path.samestat(owned,archive.lstat()) and daily_pin(archive)[1]==archive_hash,
                'daily publication changed after replacement')
    finally:
        stream.close()
        if tmp.exists() and os.path.samestat(owned,tmp.lstat()):
            tmp.unlink()
    def unchanged(file):
        return (daily_stamp(file)==stamps[file] and digest(file)==pins[file]
                and daily_stamp(file)==stamps[file])
    require(all(unchanged(file) for file in expected),'daily outputs changed before retirement')
    for file in sorted(expected,key=lambda item:item==out/'result.json'):
        require(unchanged(file),'daily output changed')
        file.unlink()
    for directory in sorted(folders,key=lambda p:len(p.parts),reverse=True):
        directory.rmdir()
    out.rmdir()
    return archive



def main():
    os.chdir(ROOT)
    parser=argparse.ArgumentParser(description=__doc__,allow_abbrev=False)
    parser.add_argument('--profile',choices=(*PROFILES,'full'),default='quick')
    retention=parser.add_mutually_exclusive_group()
    retention.add_argument('--daily',action='store_true',default=None,
                           help='replace the last successful ZIP (standalone quick/browser/wallpaper default)')
    retention.add_argument('--keep-run',action='store_false',dest='daily',default=None,
                           help='retain this run directory, including on success')
    parser.add_argument('--plan',action='store_true')
    parser.add_argument('--keep-copies',action='store_true',help='keep successful wake scratch files unpacked')
    parser.add_argument('--assets',type=Path,default=TESTING/'Workspace/DeckyRecoveryInputs/v4.0.0')
    parser.add_argument('--steam-sp',type=Path,default=TESTING/'Workspace/DeckyRecoveryInputs/steamui/chunk~5ad53110ba.js')
    source=parser.add_mutually_exclusive_group()
    source.add_argument('--steam-dir',type=Path,help='Workspace directory containing the archived Steam DLL pair')
    source.add_argument('--simulation-only',action='store_true',help='Explicitly omit real DLL qualification in wake/full')
    parser.add_argument('--compare-relogin',type=Path,help='Compare the disk result with one original wake log ZIP (diagnostic only)')
    parser.add_argument('--budget',type=int,choices=range(1,1801),metavar='1..1800',default=900)
    args=parser.parse_args()
    if args.daily is None:
        args.daily=(args.profile in ('quick','browser','wallpaper') and not args.keep_copies
                    and not os.environ.get('YMCC_SIM_MANAGED_RUN'))
    registry=read(REGISTRY)['tests']['deckyReconnect']
    require(registry['id']==ID and registry['profiles']==list(PROFILES) and
            Path(registry['path'])==Path(__file__).resolve().relative_to(ROOT),'Decky suite registration mismatch')
    selected=PROFILES if args.profile=='full' else [args.profile]
    key='D4-'+time.strftime('%Y%m%d-%H%M%S')+'-'+uuid.uuid4().hex[:8]
    out=TESTING/'Evidence/DeckyRecovery'/key
    sim=TESTING/'Evidence/Build/Sim/Temp'/key
    assets=workspace_input(args.assets,'--assets')
    plan=[]
    if args.steam_dir or args.simulation_only:
        require('wake' in selected, 'Steam qualification options require wake or full')
    if 'controls' in selected or 'wake' in selected:
        args.steam_sp=menu_input_path(args.steam_sp)
    disk='wake' in selected and not args.simulation_only
    if args.compare_relogin:
        require(disk,'--compare-relogin requires wake or full with a disk check')
    if disk:
        report_source='supplied' if args.steam_dir else 'workspace'
        args.steam_dir=workspace_input(args.steam_dir or TESTING/'Workspace/DeckyRecoveryInputs/steam','--steam-dir')
        source_args=[str(args.steam_dir)]
        plan.append(dict(group='wake',name='steam-disk',limit=100,status='NOT_RUN',
                         argv=[sys.executable,'-B',str(FIX/'steam_disk_contract.py'),*source_args]))
    for group in selected:
        for name,limit,cmd in steps(group,out,sim,assets,args.steam_sp if group in ('controls','wake') else None):
            if group=='wallpaper':
                cmd.append(('--decky-copies=' if args.keep_copies else '--decky-shared=')+str(assets))
            plan.append(dict(group=group,name=name,limit=limit,argv=list(map(str,cmd)),status='NOT_RUN'))
    require(plan and len({x['name'] for x in plan})==len(plan),'empty plan or duplicate step')
    report=dict(id=ID,profile=args.profile,budget=args.budget,status='PLAN',steps=plan,realSleep=False,installedSteam=False)
    report['nativeDiskSource']=report_source if disk else 'none'
    report['nativeDiskCompatibility']='PENDING' if disk else 'NOT_TESTED'
    report['simulationOnly']=args.simulation_only
    if args.compare_relogin:
        args.compare_relogin=workspace_input(args.compare_relogin,'--compare-relogin')
        report['comparisonArchive']=str(args.compare_relogin)
    report['realSteamRecoveryVerified']=False
    compact='wake' in selected and not args.keep_copies
    require(not args.daily or (args.profile in ('wallpaper','browser','quick') and not args.keep_copies),'daily requires shared wallpaper, browser or quick')
    report['daily']=args.daily
    report['successOutput']=str(out.parent/f'{args.profile}-latest.zip' if args.daily else out/'result.json')
    report['packWakeOnSuccess']=compact
    if args.plan:
        print(json.dumps(report,indent=2))
        return 0
    require(os.name=='nt' and WORK==Path('G:/YeManCC-Work') and TESTING.is_dir(),'requires YMCC Windows workspace')
    with suite_writer(out.parent):
        return execute_plan(args,selected,plan,report,out,sim,assets,disk,compact)


@contextmanager
def suite_writer(base):
    # Serialize the aggregate capacity check through final publication, not
    # just the ZIP rename. Windows removes this exact file on handle close.
    require(base==TESTING/'Evidence/DeckyRecovery' and base.resolve()==base,'invalid Decky writer root')
    require(shutil.disk_usage(WORK).free>20*1024**3+RUN_RESERVE,'insufficient G: space')
    base.mkdir(parents=True,exist_ok=True)
    require(base.resolve()==base,'redirected Decky writer root')
    flags=os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_TEMPORARY|os.O_NOINHERIT
    try:
        fd=os.open(base/'.suite-writer.lock',flags)
    except (FileExistsError,PermissionError) as error:
        raise RuntimeError('Decky writer busy or unavailable; no run created') from error
    try:
        yield
    finally:
        os.close(fd)


def workspace_input(path,option):
    # Do not resolve a foreign drive or network path even for --plan.
    require(not path.anchor or path.is_absolute(),option+' ambiguous path')
    file=ROOT/path
    require(file.is_relative_to(WORK) and '..' not in file.parts and
            all(':' not in part for part in file.parts[1:]),option+' outside workspace')
    for part in (*reversed(file.parents),file):
        if part.is_relative_to(WORK):
            require(not part.is_symlink() and not part.is_junction(),'linked '+option)
    require(file.resolve()==file,'redirected '+option)
    return file


def menu_input_path(path):
    return workspace_input(path,'--steam-sp')


def steam_modules(folder):
    folder=workspace_input(folder,'--steam-dir')
    files=[workspace_input(folder/name,'--steam-dir') for name in ('steamclient64.dll','SteamUI.dll')]
    for file in files:
        require(file.is_file() and 0<daily_stamp(file)[2]<=256*1024**2,
                'missing or invalid workspace Steam DLL pair: '+str(file))
    return files


QAM_UI=WORK/'Archives/Steam-QAM-YMCC-Wishlist-20261009/downloads/decky--ui--4.12.1.tgz'
QAM_UI_SHA='1ba1c43d93cdf83add882afe0dd62c7b017468197e006564ab65c0bf3e3778de'


def preflight_inputs(selected,assets,steam_sp):
    # Reject missing or oversized menu sources before any evidence directory exists.
    verified={}
    if 'controls' in selected or 'wake' in selected:
        file=menu_input_path(steam_sp)
        require(file.is_file(),'supply --steam-sp with Steam menu source')
        before=daily_stamp(file)
        require(0<before[2]<=32*1024**2,'empty or oversized --steam-sp')
        verified[file]=digest(file)
        require(daily_stamp(file)==before,'--steam-sp changed during admission')
    if 'controls' in selected:
        archive=workspace_input(QAM_UI,'Decky UI archive')
        require(archive.is_file() and daily_stamp(archive)[2]==177808 and digest(archive)==QAM_UI_SHA,
                'missing or changed Decky UI archive')
        verified[archive]=QAM_UI_SHA
    groups={'browser':('logger.ts','wsrouter.ts'),
            'wallpaper':('react.js','react-dom.js','wake-fixture.mp4')}
    if not groups.keys() & set(selected):
        return verified
    pins=read(FIX/'inputs.json')
    require(set(pins)=={leaf for leaves in groups.values() for leaf in leaves},'Decky input list changed')
    require(assets.is_relative_to(WORK),'Decky assets outside workspace')
    for group,leaves in groups.items():
        if group not in selected:
            continue
        for leaf in leaves:
            file=assets/leaf
            require(file.resolve()==file and file.is_file() and digest(file)==pins[leaf],
                    'missing or changed fixture input '+str(file))
            verified[file]=pins[leaf]
    return verified


def browser_inputs(selected,assets,env,parent,budget):
    # Resolve from the actual requiring file, including Playwright's own core.
    owners={'browser':FIX/'browser.cjs',
            'wallpaper':Path('tools/steam_wallpaper_startup_browser_selftest.mjs'),
            'controls':Path('tools/decky_menu_controls_browser_selftest.cjs')}
    requests={str(file.resolve()):group for group,file in owners.items() if group in selected}
    if not requests:
        return set()
    modules=assets/'node_modules'
    require(modules.is_relative_to(WORK) and modules.resolve()==modules,'redirected Decky modules')
    code="""
    const req=require('module').createRequire, path=require('path'), rows=[];
    function record(owner,name){
      const r=req(owner), main=r.resolve(name), manifest=r.resolve(name+'/package.json');
      rows.push([name,manifest,main]);return main;
    }
    for(const [owner,group] of Object.entries(JSON.parse(process.argv[1]))){
      const pw=record(owner,'playwright');
      record(pw,'playwright-core');
      if(group==='browser')record(owner,'playwright-core');
      if(group==='controls'){record(owner,'react');record(owner,'react-dom');}
      record(group==='browser'?owner:path.resolve('package.json'),'esbuild');
    }
    console.log(JSON.stringify(rows));
    """
    raw=capture_receipt([str(NODE),'-e',code,json.dumps(requests)],timeout=min(10,budget),
        env=dict(env,TEMP=str(parent),TMP=str(parent),TMPDIR=str(parent)))
    files=set()
    rows=json.loads(raw)
    expected=[]
    for group in requests.values():
        expected.extend(('playwright','playwright-core'))
        if group=='browser':
            expected.append('playwright-core')
        if group=='controls':
            expected.extend(('react','react-dom'))
        expected.append('esbuild')
    require([row[0] for row in rows]==expected,'incomplete Decky module resolution')
    for name,manifest,main in rows:
        root=Path(manifest).parent
        if name=='esbuild':
            require(root.is_relative_to(ROOT/'node_modules'),'unexpected esbuild source')
        else:
            require(root==modules/name,'unexpected Decky module source: '+name)
        require(Path(main).is_relative_to(root),'module entry outside package')
        files.update((Path(manifest),Path(main)))
        if name in ('react','react-dom'):
            files.add(root/'umd'/(name+'.production.min.js'))
        if name=='playwright-core':
            files.add(root/'lib/utilsBundle.js')
    require(files and all(f.is_file() and f.resolve()==f for f in files),'missing or redirected module input')
    return files


def prepare_run(args,selected,plan,report,out,assets,disk,compact,verified):
    require(NODE.is_file() and NODE.resolve()==NODE,'missing or redirected workspace Node')
    tools={sys.executable,str(NODE)}
    for step in plan:
        argv=step['argv']
        if argv[0]==str(PWSH):
            require(PWSH.is_file() and PWSH.resolve()==PWSH,'missing or redirected workspace PowerShell')
            tools.add(str(PWSH))
            source=Path(argv[3])
        else:
            source=Path(argv[2] if argv[0]==sys.executable else argv[1])
        require(source.is_file(),'missing Decky step source: '+str(source))
    env=os.environ.copy()
    env['PATH']=str(NODE.parent)+os.pathsep+env.get('PATH','')
    env['YMCC_DECKY_DAILY_WAIT']='1' if args.daily else '0'
    for k in env:
        require(not (k.startswith('YMCC_') and k.endswith('_OVERRIDE')),f'unexpected override {k}')
    if 'wake' in selected:
        # Keep SDK discovery local to these children, including menu-native.
        sdk=WORK/'Environment/Toolchains/SleepSdk6'
        if not sdk.is_dir():
            sdk=WORK/'Temp/SleepSdk6'
        include=sdk/'sdk/Include/10.0.26100.0'
        libs=sdk/'sdk/Lib/10.0.26100.0'
        if (include/'um/windows.h').is_file():
            for name,dirs in [('INCLUDE',[include/d for d in ('ucrt','shared','um','winrt','cppwinrt')]+[sdk/'vc/include']),
                              ('LIB',[libs/'ucrt/x64',libs/'um/x64',sdk/'vc/lib/x64'])]:
                require(all(d.is_dir() for d in dirs),'missing local SDK '+name)
                env[name]=os.pathsep.join(map(str,dirs))
            report['wakeSdk']=str(sdk)
    env.update(TEMP=str(out),TMP=str(out),TMPDIR=str(out),PYTHONDONTWRITEBYTECODE='1',
               YMCC_DECKY_ARTIFACT_ROOT=str(out/'sidebar'))
    if any(group in selected for group in ('browser','wallpaper','controls')):
        module_dir=str(assets/'node_modules')
        env['NODE_PATH']=module_dir
    files={Path('tools/decky_recovery_suite.py'),REGISTRY,Path('decky-plugin/vendor/decky-loader.lock.json'),
           Path('src/bridge/deckyMirrorHost.ts'),Path('src/bridge/powerLifecycleState.ts'),Path('native/steam_live.js')}
    files.update(p for p in Path('decky-plugin/src').rglob('*') if p.suffix in ('.ts','.tsx'))
    files.update(p for p in FIX.glob('*') if p.suffix in ('.json','.mjs','.cjs'))
    files.update(Path(arg) for step in plan for arg in step['argv'][1:] if not arg.startswith('-') and Path(arg).is_file())
    if disk:
        files.update({FIX/'steam_disk_contract.cpp',Path('native/steam_import_target_win32.h')})
        files.update(Path('native').glob('steam_compatibility*.h'))
        files.update(Path('native').glob('steam_reference*.h'))
    if compact:
        files.update((FIX/'pack_wake.py',FIX/'pack_wake.mjs',Path('tools/fixtures/hwinfo_fixture_output.mjs'),
                      Path('tools/ymcc_sim/optimization/fixture-storage.ps1')))
    if 'wake' in selected:
        files.update(map(Path,['native/main.cpp','native/sleep_resume_classification_native.inc',
            'native/steam_menu_game_runtime.h','native/shortcut_steam_buttons.h','native/decky_sidebar_runtime.h',
            'native/sleep_steam_recovery.h','native/sleep_steam_tracking.h','native/steam_game_link_runtime.h','native/steam_live_script.h',
            'tools/steam_wake_relogin_readback.py',FIX/'watch_relogin.py',
            'tools/steam_original_recovery_authority_selftest.py','native/steam_original_recovery_policy.h',
            'native/steam_game_link_state.h','native/steam_native_record_identity.h','deps/json/json.hpp',
            'tools/fixtures/steam_menu_native_page_cases.inc','tools/steam_original_recovery_dual_route_terminal_cases.inc',
            'tools/steam_original_recovery_dual_route_fixture.cpp.in',
            'native/steam_original_recovery_runtime.h','tools/sleep_residency_evidence_selftest.py']))
    if 'quick' in selected:
        files.add(Path('tools/fixtures/steam_menu_composition/cases.mjs'))
        files.update(map(Path,['tools/decky_wake_chain_selftest.mjs','tools/fixtures/decky_mirror_host_fixture.mjs']))
    if 'wallpaper' in selected:
        files.add(Path('tools/steam_wallpaper_wake_browser_case.mjs'))
    files.update(verified)
    if 'controls' in selected or 'browser' in selected or 'wallpaper' in selected:
        files.update(map(Path,['tools/boot_modes_fixture/harness.mjs','tools/fixtures/browser_fixture_output.mjs',
            'tools/fixtures/hwinfo_fixture_output.mjs','tools/fixtures/fixture_failure_budget.mjs',
            'tools/ymcc_sim/optimization/fixture-storage.ps1']))
    if 'controls' in selected:
        files.update(map(Path,['src/locale/status.ts','src/locale/english.ts','src/locale/japanese.ts',
                               'src/locale/en.json','src/locale/ja.json','src/bridge/performanceControls.ts','src/bridge/deckyPerformanceActions.ts',
                               'src/bridge/deckyGyroDefaults.ts','src/bridge/gameInputOverride.ts',
                               'src/bridge/deckyGameActions.ts','src/bridge/gamePolicyHysteresis.ts',
                               'src/bridge/virtualStartProtectionView.ts','src/bridge/virtualOutputStatus.ts',
                               'src/bridge/gyroPresetModel.ts','src/bridge/deckyGlobalActions.ts','tools/fixtures/decky_mirror_host_fixture.mjs',
                               'tools/fixtures/decky_game_memory_store.mjs','tools/fixtures/decky_task_paths.mjs']))
        files.update(map(Path,['native/GameMenuTools.h','src/bridge/gameMenuTools.ts','src/bridge/deckyMenuControls.ts',
            'src/bridge/gameSpeedPresentation.ts','src/bridge/gameQuickSession.ts','src/bridge/speedhack.ts',
            'src/bridge/deckySpeedActions.ts','src/components/GameQuickActions.vue','tools/fixtures/decky_lossless_memory_owner.mjs',
            'src/bridge/deckyMenuPage.ts','src/bridge/deckyMonitorMenu.ts','src/bridge/deckyQuickMenu.ts',
            'src/bridge/api.ts','src/bridge/menuDisplay.ts','native/GameMenuDisplay.h',
            'src/bridge/quickAppIcons.ts','src/bridge/quickAppDefaults.ts','src/bridge/quickAppGlyphs.ts',
            'src/components/QuickAppIcon.vue','src/bridge/yeman.ts','src/bridge/settingsRepository.ts',
            'src/bridge/deckyRumbleMenu.ts','src/bridge/deckyMusicMenu.ts','src/bridge/music.ts','src/bridge/fxSound.ts',
            'src/bridge/bootModes.ts','src/bridge/bootModeModel.ts','src/components/BootLaunchApps.vue','src/components/BootModesPanel.vue',
            'src/bridge/monitorOverview.ts','src/bridge/monitorOutput.ts','src/bridge/monitorHudModel.ts',
            'src/bridge/losslessScaling.ts','src/components/yLosslessOptions.ts','src/components/applyYSettings.ts',
            'src/components/GameLosslessSettings.vue','src/components/MonitorOutputSettings.vue',
            'tools/fixtures/decky_mirror_host_fixture.mjs']))
        require(args.steam_sp.is_file(),'supply --steam-sp with Steam menu source')
    if any(group in selected for group in ('browser','wallpaper','controls')):
        files.update(browser_inputs(selected,assets,env,out.parent,args.budget))
    files.add(Path('package.json'))
    report['inputs']={str(p):digest(p) for p in sorted(files)}
    require(all(report['inputs'][str(file)]==sha for file,sha in verified.items()),'Decky input changed after admission')
    report['tools']={exe:digest(exe) for exe in sorted(tools)}
    return env


DISK_FILES={'disk-contract/check.exe','disk-contract/steam_disk_contract.obj'}
BINDING_CASES=('positive','old-missing-forward','ignore-account','ignore-full-id',
               'owner-ignore-epoch','owner-ignore-owned','refund-consumed')
BINDING_FILES={f'steam-first-binding/{case}/fixture{ext}' for case in BINDING_CASES for ext in ('.exe','.obj')}


WAKE_RECEIPTS={
    'classifier':'JOIN-RESULT.json','broadcast':'broadcast-suite-result.json',
    **dict.fromkeys(('late-wake','negative','timeout'),'receipt.json'),
    **dict.fromkeys(('classifier-handoff','public-dispatch','wake-admission-replay'),'wake-recovery-selftest.log')
}


def wake_evidence(file):
    identity=daily_stamp(file)
    require(0<identity[2]<=256*1024**2,'invalid wake receipt size')
    digest_value=digest(file)
    require(daily_stamp(file)==identity,'wake receipt changed during hashing')
    return digest_value


def verify_wake_pair(receipt,sim,out,pins,binding,disk_files=None):
    """Bind the child receipt to both final files, without extraction."""
    import zipfile
    require(isinstance(receipt,dict) and isinstance(receipt.get('compiler'),dict),
            'missing wake archive pair')
    total=0
    for part,path,limit in ((receipt,sim/'native-cases.zip',256*1024**2),
                           (receipt['compiler'],out/'compiler-artifacts.zip',288*1024**2)):
        require(part.get('archive')==str(path) and
                all(type(part.get(k)) is int for k in ('bytes','originalBytes','files')) and
                0<part['bytes']<=DAILY_LIMIT and 0<part['files']<=2048 and
                0<=part['originalBytes']<=limit,'invalid wake archive receipt')
        total+=part['bytes']
        require(total<=DAILY_LIMIT,'combined wake archive size')
        identity=daily_stamp(path)
        require(identity[2]==part['bytes'],'wake archive size mismatch')
        raw=daily_bytes(path,identity)
        require(hashlib.sha256(raw).hexdigest()==part.get('sha256'),'wake archive digest mismatch')
        import io
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            members=archive.infolist()
            require(len(members)<=2048 and len({m.filename.casefold() for m in members})==len(members)
                    and sum(not m.is_dir() for m in members)==part['files']
                    and sum(m.file_size for m in members)==part['originalBytes'],'wake member totals')
            if part is receipt:
                roots={'late-wake','timeout','negative','broadcast','classifier','classifier-handoff',
                       'public-dispatch','wake-admission-replay'}
                require({m.filename for m in members if m.is_dir() and m.filename.count('/')==1}
                        =={root+'/' for root in roots} and all(m.filename.split('/')[0] in roots and
                        '/' in m.filename and not set(m.filename.rstrip('/').split('/')) & {'','.','..'}
                        and not any(c in m.filename for c in (chr(92),':')) for m in members),
                        'wake native layout')
                evidence={m.filename for m in members if not m.is_dir() and m.file_size>0}
                required={f'{name}/{leaf}' for name,leaf in WAKE_RECEIPTS.items()}
                require(set(pins)==required and required<=evidence,'missing wake evidence')
                for name in required:
                    with archive.open(name) as stream:
                        require(hashlib.file_digest(stream,'sha256').hexdigest()==pins[name],
                                'archived wake evidence changed: '+name)
                require(type(part.get('entriesRecovered')) is int and part['entriesRecovered']==len(members)-1,
                        'wake retirement count')
            else:
                expected={stem+ext for stem in ('menu-native/native-menu-continuation',
                          'steam-parent/Fixture','steam-terminal/Fixture') for ext in ('.exe','.obj')}
                require(set(binding)==BINDING_FILES,'missing first-binding hashes')
                expected.update(BINDING_FILES)
                if disk_files is not None:
                    require(set(disk_files)==DISK_FILES,'missing disk-contract hashes')
                    expected.update(DISK_FILES)
                require(set(archive.namelist())==expected and all(0<m.file_size<=48*1024**2 for m in members),
                        'wake compiler layout')
                for name,expected_hash in {**binding,**(disk_files or {})}.items():
                    with archive.open(name) as stream:
                        require(hashlib.file_digest(stream,'sha256').hexdigest()==expected_hash,
                                'compiler archive content mismatch')
                require(not any(os.path.lexists(out/name) for name in expected),'loose compiler artifact remains')
        require(daily_stamp(path)==identity,'wake archive changed during readback')
    require(list(sim.iterdir())==[sim/'native-cases.zip'],'unexpected loose wake artifacts')
    return receipt


def execute_plan(args,selected,plan,report,out,sim,assets,disk,compact):
    key=out.name
    report['storageBefore']=storage_gate(out.parent,starting=True)
    start=time.monotonic()
    started=time.time()
    if report.get('daily'):
        daily_destination(out.parent,args.profile,started)
    verified=preflight_inputs(selected,assets,args.steam_sp)
    if disk:
        if args.compare_relogin:
            file,before=comparison_input(args.compare_relogin)
            verified[file]=digest(file)
            require(daily_stamp(file)==before,'comparison archive changed during admission')
        for file in steam_modules(args.steam_dir):
            before=daily_stamp(file)
            verified[file]=digest(file)
            require(daily_stamp(file)==before,'Steam DLL changed during admission')
    env=prepare_run(args,selected,plan,report,out,assets,disk,compact,verified)
    require(time.monotonic()-start<args.budget,'budget exhausted during Decky preflight')
    out.mkdir(parents=True)
    identity=out.stat()
    print(out,flush=True)
    target=out/'result.json'
    report.update(status='RUNNING',started=started,evidence=str(out))
    last_report=save(target,report,None)
    try:
        for step in plan:
            storage_gate(out.parent,stage='step')
            name=step['name']
            step['status']='RUNNING'
            tick=time.monotonic()
            last_report=save(target,report,last_report)
            try:
                if name.startswith('wp-'):
                    dest=out/name
                    dest.mkdir()
                if name in ('classifier','broadcast'):
                    (sim/name).mkdir(parents=True)
                log=out/(name+'.log')
                step['timeout']=min(step['limit'],args.budget-(time.monotonic()-start))
                if step['timeout']<=0:
                    raise TimeoutError('budget exhausted')
                code=run_child(step['argv'],env,step['timeout'],log)
                step.update(exit=code,logHash=digest(log))
                if name=='steam-disk' and code in (0,1):
                    step['receipt']=check(name,log,out,sim)
                    ready=step['receipt']['diskReady']
                    report['nativeDiskCompatibility']='MATCHED' if ready else 'REFUSED'
                    if args.compare_relogin:
                        try:
                            comparison=compare_archive(args.compare_relogin,step['receipt']['modules'])
                            require(digest(args.compare_relogin)==verified[args.compare_relogin],
                                    'comparison archive differs from admitted input')
                            report['archiveComparison']=comparison
                            print('archive',json.dumps(comparison),flush=True)
                        except Exception as error:
                            report['comparisonError']=str(error)
                    require(code==0 and ready,f'Steam disk contract rejected, see {log}')
                    if compact:
                        report['diskFiles']={key:wake_evidence(out/key) for key in sorted(DISK_FILES)}
                    require('comparisonError' not in report,report.get('comparisonError'))
                else:
                    require(code==0,f'{name} exit {code}, see {log}')
                    if name=='steam-first-binding' and compact:
                        report['bindingFiles']={key:wake_evidence(out/key) for key in sorted(BINDING_FILES)}
                    leaf=WAKE_RECEIPTS.get(name)
                    if leaf:
                        evidence=sim/name/leaf
                        pin=wake_evidence(evidence)
                    step['receipt']=check(name,log,out,sim)
                    if leaf:
                        require(wake_evidence(evidence)==pin,'wake evidence changed during step')
                        report.setdefault('wakeEvidence',{})[name+'/'+leaf]=pin
                if name.startswith('wp-'):
                    require(step['receipt']['sharedInputs']==(not args.keep_copies),'wallpaper storage mode mismatch')
                step['status']='PASS'
            except (TimeoutError,subprocess.TimeoutExpired):
                step['status']='TIMEOUT'
                raise
            except BaseException:
                step['status']='FAIL'
                raise
            finally:
                step['seconds']=round(time.monotonic()-tick,3)
                last_report=save(target,report,last_report)
                print(name,step['status'],step['seconds'],flush=True)
        for file,sha in report['inputs'].items():
            require(digest(file)==sha,'source changed during run '+file)
        for exe,sha in report['tools'].items():
            require(digest(exe)==sha,'tool changed during run '+exe)
        report['storageBeforeArchive']=storage_gate(out.parent,stage='archive' if args.daily or compact else 'report')
        require(all(x['status']=='PASS' for x in plan),'incomplete suite')
        report['status']='PASS'
    except BaseException as exc:
        if report['nativeDiskCompatibility']=='PENDING':
            report['nativeDiskCompatibility']='UNKNOWN'
        report.update(status='FAIL',error=str(exc))
        print(str(exc),file=sys.stderr)
    finally:
        report['seconds']=round(time.monotonic()-start,3)
        report['passed']=sum(x['status']=='PASS' for x in plan)
        last_report=save(target,report,last_report)
    # Archive after all native consumers and their log checks have finished.
    # Preserve the test outcome separately from storage failures.
    if compact and report['status']=='PASS':
        try:
            runner=WORK/'Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe'
            # Do not kill a snapshot writer midway through verified retirement.
            raw=capture_receipt([runner,FIX/'pack_wake.mjs',key],env,None,cwd=ROOT)
            report['nativeArchive']=verify_wake_pair(json.loads(raw),sim,out,report['wakeEvidence'],report['bindingFiles'],
                                                       report['diskFiles'] if disk else None)
        except Exception as error:
            report['nativeArchiveError']=str(error)
            print('Wake archive failed:',error,file=sys.stderr)
        report['includingArchiveSeconds']=round(time.monotonic()-start,3)
        last_report=save(target,report,last_report)
    if args.daily and report['status']=='PASS':
        try:
            target=publish_daily(out,report,identity,report_identity=last_report)
        except Exception as error:
            # Do not reconstruct a partially retired run or overwrite a changed receipt.
            if (target.is_file() and target.resolve()==target and target.stat().st_nlink==1 and
                    os.path.samestat(identity,out.stat()) and report_pin(target)==last_report and
                    not os.path.lexists(target.with_suffix('.tmp'))):
                report.update(status='FAIL',dailyError=str(error))
                last_report=save(target,report,last_report)
            raise
    print(args.profile,report['status'],report['passed'],'/',len(plan),
          'nativeDisk='+report['nativeDiskCompatibility'],'realRecovery=NOT_TESTED',target)
    return 0 if report['status']=='PASS' and 'nativeArchiveError' not in report else 1


if __name__=='__main__':
    sys.exit(main())
